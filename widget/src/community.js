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
const quota='今日下载次数已用完，明天再试';
function check(ok){
  if(!ok)throw Error('主题校验失败');
}
function text(value,max){
  return typeof value==='string' && value.trim() && value.length<=max &&
    !/[<>\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/u.test(value);
}
async function read(network,path){
  let timer;
  try{
    const timeout=new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('请求超时')),20000)});
    const response=await Promise.race([network.request({request:{targetUrl:api+path,method:'GET'}}),timeout]);
    if(response?.status===429 || response?.code==='DOWNLOAD_LIMIT')throw Error(quota);
    if(typeof response?.status==='number')check(response.status===200);
    const body=response?.data??response?.body??response;
    const json=typeof body==='string'?body:JSON.stringify(body);
    check(json.length<=limit);
    const data=JSON.parse(json);
    if(data?.code==='DOWNLOAD_LIMIT')throw Error(quota);
    return data;
  }catch(e){
    if(e?.message===quota || e?.status===429 || e?.code==='DOWNLOAD_LIMIT')throw Error(quota);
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
export async function catalog(network,builtins){
  if(!enabled)return [];
  const {themes,authors}=await read(network,'market');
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

export async function preview(t,network){
  if(!t.samples){
    t.pending??=read(network,'preview/'+t.id).then(data=>rows(t.entry,data,true))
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
  if(!enabled || !panel.market || panel.detail || !panel.community?.length)return;
  panel.observerCards=new IntersectionObserver(entries=>{
    for(const item of entries){
      if(!item.isIntersecting)continue;
      const t=panel.community?.find(t=>t.id===item.target.dataset.preview);
      if(!t || t.pending || t.samples || t.failed)continue;
      void preview(t,panel.network).catch(()=>{t.failed=true}).finally(()=>{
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
  const data=await read(network,'download/'+theme.id);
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
