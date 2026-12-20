// All widget requests go through the host's allowlisted SDK. Public browsing
// never sends a Studio credential or a search term.
import {checkIndex,readParts,readPreview} from '../../scripts/catalog-market.mjs';
import {marketOrigin} from '../../scripts/catalog-official.mjs';
import {validTheme,validKey} from '../../scripts/catalog-binding.mjs';
import {checkWebP} from './default-library.js';
import {sha256} from './library-hash.js';
export const enabled=Boolean(__MARKET_REPO__);
export const registry=new Map(__MARKET_KEYS__);
const api=marketOrigin+'/api/v1/';
const limit=4*1024*1024;
export const bandwidth='个人开发者带宽有限，每个 IP 每天限下载 10 次';
const hash=text=>sha256(new TextEncoder().encode(text));
const src=data=>'data:image/webp;base64,'+data;
import {guardedGet,paused,quota} from './transfer-guard.js';
function check(ok){
  if(!ok)throw Error('主题校验失败');
}
function text(value,max){
  return typeof value==='string' && value.trim() && value.length<=max &&
    !/[<>\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/u.test(value);
}
async function read(network,path,cache){
  let timer;
  try{
    const timeout=new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('请求超时')),20000)});
    const response=await Promise.race([guardedGet(network,api+path,cache),timeout]);
    if(typeof response?.status==='number')check(response.status===200);
    const body=response?.data??response?.body??response;
    const json=typeof body==='string'?body:JSON.stringify(body);
    check(json.length<=limit);
    const data=JSON.parse(json);
    if(data?.code==='DOWNLOAD_LIMIT')throw Error(quota);
    return data;
  }catch(e){
    if(paused(e))throw e;
    if(e?.message===quota || e?.code==='DOWNLOAD_LIMIT')throw Error(quota);
    throw Error('暂时无法读取主题');
  }finally{clearTimeout(timer)}
}
function service(key){
  const app=registry.get(key);
  return {key,name:app?.title||key,aliases:app?.aliases||[]};
}
function describe(entry,reserved,creator){
  const {id,keys,version,author,authorId,name,description,count,status}=entry;
  check(validTheme(id) && !reserved.has(id) && status==='approved' &&
    Number.isSafeInteger(version) && version>0 && text(name,40) && text(description,200) &&
    text(author,64) && typeof authorId==='string' && /^\d{5,16}$/.test(authorId));
  check(Array.isArray(keys) && keys.length<=200 && keys.length===count &&
    keys.every(validKey) && new Set(keys).size===count &&
    [...registry].every(([key,row])=>!row.required || keys.includes(key)));
  reserved.add(id);
  return {id,version,name,description,author,entry,category:'社区',creator,items:keys.map(service)};
}
export async function catalog(network,builtins,cache){
  if(!enabled)return [];
  const {themes,authors}=await read(network,'market',cache);
  check(Array.isArray(themes) && themes.length<=1000 && Array.isArray(authors) && authors.length<=1000);
  const creators=new Map();
  for(const {id,username,avatar} of authors){
    check(typeof id==='string' && /^\d{5,16}$/.test(id) && !creators.has(id) && text(username,64));
    const creator={id,name:username};
    if(avatar){
      try{
        check(avatar.length<=65536);
        await checkWebP(avatar,100);
        creator.avatar=src(avatar);
      }catch{ /* A damaged avatar does not make a public theme unusable. */ }
    }
    creators.set(id,creator);
  }
  const reserved=new Set(builtins.map(t=>t.id));
  return themes.map(entry=>{
    const creator=creators.get(entry.authorId);
    check(creator);
    return describe(entry,reserved,creator);
  });
}

async function rows(entry,data,preview){
  check(entry.id===data.id && entry.version===data.version && Array.isArray(data.icons));
  const expected=entry.keys;
  check(data.icons.length===(preview?4:expected.length));
  const items=new Map();
  for(let i=0;i<data.icons.length;i+=6)await Promise.all(data.icons.slice(i,i+6).map(async icon=>{
    const {key,image,preview:thumb}=icon;
    check(expected.includes(key) && !items.has(key) &&
      Object.keys(icon).sort().join()===(preview?'key,preview':'image,key,preview'));
    items.set(key,{...service(key),src:src(preview?thumb:image)});
    await checkWebP(thumb,64);
    if(!preview)await checkWebP(image,256);
  }));
  return preview?[...items.values()]:expected.map(k=>items.get(k));
}

export async function preview(t,network,cache){
  if(!t.samples){
    t.pending??=read(network,'preview/'+t.id,cache).then(async data=>{
      const items=await rows(t.entry,data,true);
      if(data.cover){
        await checkWebP(data.cover,768,192);
        t.cover=src(data.cover);
      }
      return items;
    })
      .then(items=>{t.samples=items;t.failed=false})
      .finally(()=>{t.pending=undefined});
    await t.pending;
  }
  return {...t,items:t.samples};
}

// Only visible market cards load thumbnail data. Opening a preview or an
// author's page costs no downloads. The separate Apply action obtains art.
export function observePreviews(panel) {
  panel.observerCards?.disconnect();
  if(!enabled || panel.detail)return;
  if(!panel.market){
    const cards=panel.root.querySelectorAll('[data-installed-preview]');
    if(!cards.length)return;
    panel.observerCards=new IntersectionObserver((entries,observer)=>{
      if(panel.destroyed || panel.market || panel.observerCards!==observer)return;
      for(const {target,isIntersecting} of entries){
        if(isIntersecting && target.isConnected)panel.downloads.preview(target.dataset.installedPreview);
      }
    },{root:panel.root.querySelector('.books'),rootMargin:'100px 0px'});
    for(const card of cards)panel.observerCards.observe(card);
    return;
  }
  if(!panel.community?.length)return;
  panel.observerCards=new IntersectionObserver(entries=>{
    for(const item of entries){
      if(!item.isIntersecting)continue;
      const t=panel.community?.find(t=>t.id===item.target.dataset.preview);
      if(!t || t.pending || t.samples || t.failed)continue;
      void preview(t,panel.network,panel.cache).catch(()=>{t.failed=true}).finally(()=>{
        if(!panel.destroyed && panel.market && panel.community?.includes(t))panel.draw();
      });
    }
  },{root:panel.root.querySelector('.books')});
  for(const card of panel.root.querySelectorAll('[data-preview]'))panel.observerCards.observe(card);
}
async function materialize(theme,data){
  const {entry}=theme;
  const items=await rows(entry,data,false);
  return {...theme,items,saved:{entry,data}};
}
export async function download(theme,network,cache) {
  if(theme.saved)return theme;
  const key='community-v1:'+theme.id;
  try{
    const prior=await cache?.get(key);
    if(prior?.version===theme.version)return await materialize(theme,prior);
  }catch{ /* Ignore stale or corrupt local data. */ }
  if(!confirm(bandwidth+'。下载并应用「'+theme.name+'」？'))return;
  const data=await read(network,'download/'+theme.id,cache);
  const ready=await materialize(theme,data);
  try{await cache?.set(key,data)}catch{ /* Applying is still possible. */ }
  return ready;
}
export async function restore(saved,builtins){
  if(!enabled || !saved?.entry)return;
  const ids=builtins.map(t=>t.id);
  if(saved.data){
    check(JSON.stringify(saved.data).length<=limit);
    return materialize(describe(saved.entry,new Set(ids)),saved.data);
  }
  // Restore legacy GitHub market choices entirely from the trusted user
  // cache. No legacy host is contacted and no new download is consumed.
  if(!Array.isArray(saved.parts))return;
  const [entry]=checkIndex({schema:1,themes:[saved.entry]},registry,ids);
  const manifest=await readPreview(entry,()=>saved.manifest,hash);
  const images=await readParts(entry,manifest,(_,n)=>saved.parts[n],hash);
  const items=entry.keys.map((key,i)=>({...service(key),src:'data:image/png;base64,'+images[i]}));
  return {...entry,entry,items,saved};
}

export async function example(t,network,cache){
  const sample=await preview(t,network,cache);
  if(!t.cover)return sample;
  if(!t.sheet){
    const data=await read(network,'sheet/'+t.id,cache);
    check(data.id===t.id && data.version===t.version);
    await checkWebP(data.sheet,576,432);
    t.sheet=src(data.sheet);
  }
  return {...sample,sheet:t.sheet};
}

// The private SDK node is scoped to this micro-app and signed-in Sun-Panel user.
// Publish an index entry only after all chunks have been written. Never share
// the selected theme, Studio pairing, or a private Studio snapshot.
const nodeName='iconCatalog', shelfKey='communityShelfV1', partSize=48000;
const chunk=(digest,i)=>'art'+digest.slice(0,32)+'x'+i;
const metadata=({id,name,version,count,sha,parts})=>({id,name,version,count,sha,parts});
function index(value){
  if(!value)return [];
  const list=typeof value==='string'?JSON.parse(value):value;
  check(Array.isArray(list) && list.length<=1000);
  return list.filter(r=>validTheme(r?.id) && text(r.name,40) && Number.isSafeInteger(r.version) &&
    r.version>0 && Number.isInteger(r.count) && r.count>=48 && r.count<=200 &&
    /^[a-f0-9]{64}$/.test(r.sha) && Number.isInteger(r.parts) && r.parts>=1 && r.parts<=90).map(metadata);
}
async function manifest(node){
  return index(await node?.getByKey(nodeName,shelfKey));
}
function merge(...lists){
  const byId=new Map();
  for(const r of lists.flat())if(!(byId.get(r.id)?.version>=r.version))byId.set(r.id,r);
  return [...byId.values()];
}
async function transfer(node,row,body){
  const parts=[];
  for(let offset=0;offset<row.parts;offset+=4){
    const keys=Array.from({length:Math.min(4,row.parts-offset)},(_,n)=>chunk(row.sha,n+offset));
    if(body){
      const batch=Object.fromEntries(keys.map((key,n)=>[key,body.slice((offset+n)*partSize,(offset+n+1)*partSize)]));
      if(node.setByKeys)await node.setByKeys(nodeName,batch);
      else for(const key of keys)await node.setByKey(nodeName,key,batch[key]);
    }else{
      const batch=node.getByKeys?await node.getByKeys(nodeName,keys):null;
      for(const key of keys){
        const part=batch?batch[key]:await node.getByKey(nodeName,key);
        check(typeof part==='string' && part.length<=partSize);
        parts.push(part);
      }
    }
  }
  if(!body){
    const value=parts.join('');
    check(await hash(value)===row.sha);
    return JSON.parse(value);
  }
}
export function communityShelf(cache,node,builtins,draw){
  const reserved=new Set(builtins.map(t=>t.id));
  const ready=new Map();
  let list=[],queue=Promise.resolve(),started;
  function publish(rows){
    list=merge(rows,list).filter(r=>!reserved.has(r.id));
    draw();
  }
  async function save(theme){
    if(!theme?.saved?.data || !theme.entry || theme.private)return;
    const {id,version,name,count,author,authorId,description,keys,status}=theme.entry;
    const entry={id,version,name,count,author,authorId,description,keys,status};
    const data={id,version,icons:theme.saved.data.icons.map(({key,image,preview})=>({key,image,preview}))};
    const body=JSON.stringify({entry,data});
    check(body.length<=limit+65536);
    const row={id,name,count,version,sha:await hash(body),parts:Math.ceil(body.length/partSize)};
    ready.set(row.sha,theme);
    publish([row]);
    try{
      await cache.set('community-v1:'+id,data);
      await cache.set(shelfKey,merge([row],index(await cache.get(shelfKey))));
      await cache.set('communityEntry:'+id,entry);
    }catch{}
    if(!node)return false;
    const prior=(await manifest(node)).find(r=>r.id===id);
    if(prior?.version>version || prior?.sha===row.sha)return true;
    await transfer(node,row,body);
    const current=await manifest(node);
    if(current.some(r=>r.id===id && (r.version>version || r.sha===row.sha)))return true;
    await node.setByKey(nodeName,shelfKey,JSON.stringify(merge([row],current)));
    return true;
  }
  function remember(theme){
    queue=queue.then(()=>save(theme)).catch(()=>false);
    return queue;
  }
  // A shelf record is metadata only. Resolve visible rows from this user's
  // validated cache or private node, never from the public download API.
  const pending=new Map(),failed=new Set();
  function load(row){
    if(!pending.has(row.sha)){
      failed.delete(row.sha);
      const job=readPack(row).catch(error=>{
        failed.add(row.sha);
        throw error;
      }).finally(()=>pending.delete(row.sha));
      pending.set(row.sha,job);
    }
    return pending.get(row.sha);
  }
  function preview(sha){
    const row=list.find(r=>r.sha===sha);
    if(!row || pending.has(sha) || failed.has(sha) || ready.has(sha))return;
    void load(row).then(draw,draw);
  }
  async function readPack(row){
    if(ready.has(row.sha))return ready.get(row.sha);
    let saved;
    try{
      const data=await cache.get('community-v1:'+row.id),entry=await cache.get('communityEntry:'+row.id);
      if(data && entry && await hash(JSON.stringify({entry,data}))===row.sha)saved={entry,data};
    }catch{}
    if(!saved)saved=await transfer(node,row);
    check(saved.entry?.id===row.id && saved.entry.version===row.version && saved.entry.name===row.name);
    const theme=await restore(saved,builtins);
    check(theme?.saved?.data);
    ready.set(row.sha,theme);
    try{
      await cache.set('community-v1:'+row.id,saved.data);
      await cache.set('communityEntry:'+row.id,saved.entry);
      await cache.set(shelfKey,merge([row],index(await cache.get(shelfKey))));
    }catch{}
    return theme;
  }
  async function initialize(active){
    if(!enabled)return;
    try{publish(index(await cache?.get(shelfKey)))}catch{}
    let shared=[];
    try{shared=await manifest(node);publish(shared)}catch{}
    // A 1.8.7 selection has no index. Migrate only a verified community pack.
    if(active?.saved?.data && !shared.some(r=>r.id===active.id && r.version>=active.version))await remember(active);
    for(const row of list){
      if(!node || active?.id===row.id || shared.some(r=>r.id===row.id && r.version>=row.version))continue;
      try{await remember(await load(row))}catch{}
    }
  }
  function start(active){
    started=initialize(active);
    return started;
  }
  async function migrate(catalog){
    await started;
    for(const theme of catalog){
      if(list.some(r=>r.id===theme.id))continue;
      try{
        const data=await cache?.get('community-v1:'+theme.id);
        if(data?.version===theme.version)await remember(await materialize(theme,data));
      }catch{}
    }
  }
  return {start,remember,migrate,load,preview,
    async find(t){
      await started;
      const match=()=>list.find(r=>r.id===t.id && t.version===r.version);
      if(!match() && node){
        try{publish(await manifest(node))}catch{}
      }
      return match();
    },
    entries:active=>list.map(r=>{
      if(active?.saved?.data && active.id===r.id && active.version===r.version && active.items?.length)return active;
      return ready.get(r.sha)||{...r,installedRow:r,failed:failed.has(r.sha),items:[]};
    })};
}
