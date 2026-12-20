import {guardedGet,githubRoot,paused} from './transfer-guard.js';
// The official library contains public artwork only. Each SHA addresses one
// complete project across themes. It never supplies a URL or executable code.
import {libraryRoot as root} from '../../scripts/catalog-official.mjs';
import {canonical} from '../../scripts/catalog-market.mjs';
import {validKey,validTheme} from '../../scripts/catalog-binding.mjs';
import {sha256} from './library-hash.js';

const hex=value=>typeof value==='string' && /^[a-f0-9]{64}$/.test(value);
const utf8=new TextEncoder();
const prefix='data:image/webp;base64,';
const limit=1024*1024;
const changed=new Set();
const resources=new Map();
const path=id=>'icons/'+id+'.webp';
export const libraryImage=(file,preview=false)=>resources.get(file)?.[preview?'preview':'image'];
export function onLibraryChange(listener){
  changed.add(listener);
  return ()=>changed.delete(listener);
}
function check(value){
  if(!value)throw Error('图标库校验失败');
}
function exact(value,names){
  check(value && typeof value==='object' && !Array.isArray(value) &&
    Object.keys(value).length===names.length && names.every(key=>Object.hasOwn(value,key)));
}
function label(s,n){
  return typeof s==='string' && s.length>0 && s.length<=n && s.trim()===s &&
    !/[<>\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]|\/\/|(?:data|blob|file):/iu.test(s);
}
function projectKey(key){
  return validKey(key) && !Object.hasOwn(Object.prototype,key);
}
function indexEntries(index){
  exact(index,['schema','version','projects']);
  check(index.schema===1 && Number.isSafeInteger(index.version) && index.version>=1);
  check(index.projects && typeof index.projects==='object' && !Array.isArray(index.projects));
  const entries=Object.entries(index.projects);
  check(entries.length && entries.length<=2048 && entries.every(([k,h])=>projectKey(k)&&hex(h)));
  return entries;
}
export async function checkWebP(value,edge,height=edge) {
  check(typeof value==='string' && value.length>=32 && value.length<=(edge===64?32768:393216) &&
    value.length%4===0 && /^[a-zA-Z0-9+/]+=*$/.test(value));
  const raw=atob(value);
  check(raw.slice(0,4)==='RIFF' && raw.slice(8,12)==='WEBP' && btoa(raw)===value);
  const bytes=new Uint8Array(raw.length);
  for(let i=0;i<raw.length;i++)bytes[i]=raw.charCodeAt(i);
  const view=new DataView(bytes.buffer);
  check(view.getUint32(4,true)+8===bytes.length);
  const frame=raw.slice(12,16);
  if(frame==='VP8X'){
    check(!(bytes[20]&2) && view.getUint32(24,true)%16777216===edge-1 &&
      view.getUint16(27,true)===height-1 && bytes[29]===0);
  }else if(frame==='VP8 '){
    check(view.getUint16(26,true)===edge && view.getUint16(28,true)===height);
  }else{
    check(frame==='VP8L' && bytes[20]===47);
    const size=view.getUint32(21,true);
    check((size&16383)===edge-1 && ((size>>>14)&16383)===height-1);
  }
  if(typeof createImageBitmap==='function'){
    const bitmap=await createImageBitmap(new Blob([bytes],{type:'image/webp'}));
    try{check(bitmap.width===edge && bitmap.height===height)}finally{bitmap.close()}
  }else{
    const img=new Image();
    img.src=prefix+value;
    await img.decode();
    check(img.naturalWidth===edge && img.naturalHeight===height);
  }
  return bytes;
}
export async function checkProject(row,key,digest,themeIds,decode=checkWebP){
  exact(row,['schema','key','title','aliases','tags','icons']);
  check(row.schema===1 && row.key===key && projectKey(key) && label(row.title,64));
  check(Array.isArray(row.aliases) && row.aliases.length<=32 && row.aliases.every(s=>label(s,64)));
  check(Array.isArray(row.tags) && row.tags.length<=16 && row.tags.every(s=>label(s,32)));
  check(row.icons && typeof row.icons==='object' && !Array.isArray(row.icons));
  const text=canonical(row);
  check(text.length<=limit && await sha256(utf8.encode(text))===digest);
  const icons=Object.entries(row.icons);
  check(icons.length && icons.length<=32);
  for(const [theme,images] of icons){
    check(validTheme(theme) && themeIds.has(theme) && Array.isArray(images) && images.length && images.length<=8);
    const used=new Set();
    for(const [i,image] of images.entries()){
      exact(image,['id','image','preview']);
      check(hex(image.id) && !used.has(image.id));
      used.add(image.id);
      const bytes=await decode(image.image,256);
      // A default keeps Studio's PNG ID. Alternate IDs identify the WebP itself.
      if(i)check(await sha256(bytes)===image.id);
      await decode(image.preview,64);
    }
  }
  return text.length;
}

async function read(network,cache,targetUrl,max=limit) {
  let timer;
  try{
    const res=await Promise.race([guardedGet(network,targetUrl,cache),
      new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('图标库请求超时')),max>limit?60000:15000)})]);
    check(res && (res.status==null || res.status===200));
    const value=res.schema?res:res.data??res.body??res;
    check((typeof value==='string'?value:JSON.stringify(value)).length<=max);
    return typeof value==='string'?JSON.parse(value):value;
  }finally{clearTimeout(timer)}
}

// Only public, fixed HTTPS endpoints are allowed. The raw mirror is read
// anonymously and only for the original repository's index and hashed files.
export {githubRoot};
const namespace='official-v2:'+root;
const parallel=async(rows,work)=>{
  const queue=rows.slice();
  await Promise.all(Array.from({length:Math.min(4,queue.length)},async()=>{
    while(queue.length)await work(queue.shift());
  }));
};
export function librarySync({baseline,cache,network,themes,publish,decode=checkWebP}){
  const indexKey=namespace+'index',themeIds=new Set(themes.map(t=>t.id));
  const bundled=indexEntries(baseline);
  const projects=new Map(),previews=new Map(),pending=new Map(),failed=new Map();
  const digests=new Map(),versions=new Map();
  let current=baseline,checking,history,closed=false,origin=root,known=false;
  let dirty=false,reading=false,completeJob;
  const online=()=>!closed && network?.request && globalThis.navigator?.onLine!==false;
  const entries=()=>Object.entries(current.projects);
  const missing=()=>entries().filter(([key,hash])=>digests.get(key)!==hash).map(([key])=>key);
  function emit(){
    if(closed)return;
    if(reading){dirty=true;return}
    dirty=false;
    publish([...projects.values()],previews,history);
  }
  async function save(key,data){
    if(!closed)try{await cache?.set(key,data)}catch{ /* Keep the in-memory copy. */ }
  }
  async function cached(key,validate,url){
    try{
      const value=await cache?.get(namespace+key);
      if(value)return await validate(value);
    }catch{ /* Retry damaged or outdated entries from the official host. */ }
    if(!online())throw Error();
    const result=await validate(await read(network,cache,url));
    await save(namespace+key,result);
    return result;
  }
  function once(key,job){
    if(closed || failed.get(key)>Date.now())return Promise.resolve();
    if(!pending.has(key))pending.set(key,job().catch(()=>{
      failed.set(key,Date.now()+30000);
    }).finally(()=>pending.delete(key)));
    return pending.get(key);
  }
  async function accept(key,digest,row,local=false){
    if(closed || current.projects[key]!==digest)return;
    // An SDK cache record was already decoded and validated on admission.
    // Rehash its complete canonical JSON before reusing it. Avoid decoding
    // over 6,000 images each time the user opens the dashboard.
    if(local){
      check(row?.key===key && await sha256(utf8.encode(canonical(row)))===digest);
    }else{
      await checkProject(row,key,digest,themeIds,decode);
    }
    if(closed || current.projects[key]!==digest)return;
    if(!local)await save(namespace+'project:'+key,row);
    digests.set(key,digest);
    projects.set(key,row);
    emit();
    return row;
  }
  async function stored(key,digest){
    try{
      const row=await cache?.get(namespace+'project:'+key);
      if(row)return await accept(key,digest,row,true);
    }catch{ /* Damaged or stale cache. Repair only this project. */ }
  }
  function project(key){
    if(!projectKey(key) || !Object.hasOwn(current.projects,key))return;
    const digest=current.projects[key];
    if(digests.get(key)===digest)return projects.get(key);
    if(!digests.has(key))digests.set(key,null);
    return once('p:'+digest,async()=>{
      const saved=await stored(key,digest);
      if(saved || !online())return saved;
      const file='projects/'+digest+'.json';
      try{return await accept(key,digest,await read(network,cache,origin+file))}
      catch(error){
        if(paused(error))throw error;
        if(!online() || origin===githubRoot || baseline.projects[key]!==digest)throw Error();
        return accept(key,digest,await read(network,cache,githubRoot+file));
      }
    });
  }
  function preview(id){
    if(!themeIds.has(id) || !missing().length || versions.get(id)===current.version || origin===githubRoot || !known)return;
    if(!versions.has(id))versions.set(id,null);
    const index=current,version=index.version;
    return once('t:'+version+':'+id,async()=>{
      const data=await cached('preview:'+id,async data=>{
        exact(data,['schema','version','theme','icons']);
        check(data.schema===1 && data.version===version && data.theme===id);
        const rows=Object.entries(data.icons);
        check(rows.length>0 && rows.length<=512);
        for(let i=0;i<rows.length;i+=6)await Promise.all(rows.slice(i,i+6).map(async([key,item])=>{
          check(Object.hasOwn(index.projects,key));
          exact(item,['id','preview','title','aliases','tags']);
          check(hex(item.id) && label(item.title,64) && Array.isArray(item.aliases) &&
            item.aliases.length<=32 && item.aliases.every(s=>label(s,64)) &&
            Array.isArray(item.tags) && item.tags.length<=16 && item.tags.every(s=>label(s,32)));
          await decode(item.preview,64);
        }));
        return data;
      },root+'previews/'+version+'/'+id+'.json');
      if(!closed && current===index){
        versions.set(id,version);
        previews.set(id,data.icons);
        emit();
      }
    });
  }
  function previous(){
    if(history)return;
    return once('previous',async()=>{
      history=await cached('previous',async table=>{
        check(await sha256(utf8.encode(canonical(table)))===__HISTORY_DIGEST__);
        return table;
      },root+'previous-alternatives.json');
      emit();
    });
  }
  function valid(index){
    indexEntries(index);
    check(bundled.every(([key])=>Object.hasOwn(index.projects,key)));
    if(index.version===baseline.version)check(canonical(index)===canonical(baseline));
    return index;
  }
  async function apply(index,local){
    valid(index);
    if(closed || index.version<current.version)return;
    const same=index.version===current.version;
    if(same)check(canonical(index)===canonical(current));
    if(!local)await save(indexKey,index);
    if(local && index.version===baseline.version)origin=githubRoot;
    if(closed || index.version<current.version)return;
    known=true;
    if(same)return;
    current=index;
    failed.clear();
    if(local)return;
    // An install fetches all projects. Later indexes only replace changed
    // artwork. Keep the old copy visible until its successor has validated.
    const changed=[...digests.keys()].filter(key=>index.projects[key]!==digests.get(key));
    const visible=[...versions.keys()];
    reading=true;
    try{await parallel(changed,project)}finally{reading=false;if(dirty)emit()}
    if(missing().length)await Promise.all(visible.map(preview));
  }
  async function restore(){
    try{
      const saved=await cache?.get(indexKey);
      if(saved)await apply(saved,true);
    }catch{ /* Keep the ZIP baseline if the SDK copy was damaged. */ }
  }
  async function run(){
    if(!online())return;
    let index;
    try{
      index=await read(network,cache,root+'index.json');
      // A proxy or an unconfigured site may return an HTML / JSON landing
      // page with HTTP 200. It cannot act as the official project index.
      if(index?.schema!==1 || !index.projects)throw Error();
      origin=root;
    }catch(error){
      if(paused(error))throw error;
      if(!online())throw Error();
      index=await read(network,cache,githubRoot+'index.json');
      origin=githubRoot;
    }
    await apply(index,false);
  }
  async function snapshot(index,partial){
    const keys=Object.keys(index.projects);
    const base=root+'full/',url=base+index.version+'/';
    async function acceptRows(rows,expected){
      check(Array.isArray(rows) && rows.length===expected.length);
      const byKey=new Map(rows.map(p=>[p.key,p]));
      check(byKey.size===expected.length && expected.every(key=>byKey.has(key)));
      await parallel(expected,async key=>{
        if(closed || current!==index || digests.get(key)===index.projects[key])return;
        try{await accept(key,index.projects[key],byKey.get(key))}
        catch{ /* Repair an invalid record via its own hashed endpoint. */ }
      });
    }
    if(!partial)try{
      const data=await read(network,cache,url+'library.json',32*limit);
      exact(data,['schema','version','projects']);
      check(data.schema===1 && data.version===index.version);
      await acceptRows(data.projects,keys);
      return;
    }catch(error){if(paused(error))throw error; /* A smaller response may fit the host or proxy's limits. */ }
    if(!online() || current!==index)return;
    const manifest=await read(network,cache,url+'manifest.json');
    exact(manifest,['schema','version','parts']);
    check(manifest.schema===1 && manifest.version===index.version &&
      Array.isArray(manifest.parts) && manifest.parts.length<=keys.length);
    const seen=new Set();
    for(const part of manifest.parts){
      exact(part,['sha256','keys']);
      check(hex(part.sha256) && Array.isArray(part.keys) && part.keys.length);
      for(const key of part.keys){
        check(projectKey(key) && Object.hasOwn(index.projects,key) && !seen.has(key));
        seen.add(key);
      }
    }
    check(seen.size===keys.length);
    for(const part of manifest.parts){
      if(!online() || current!==index)return;
      if(part.keys.every(k=>digests.get(k)===index.projects[k]))continue;
      const data=await read(network,cache,base+part.sha256+'.json');
      exact(data,['schema','projects']);
      check(data.schema===1 && await sha256(utf8.encode(canonical(data)))===part.sha256);
      check(data.projects.every((p,i)=>p.key===part.keys[i]));
      await acceptRows(data.projects,part.keys);
    }
  }
  async function fill(){
    if(closed)return;
    reading=true;
    try{
      // Re-read the SDK after acquiring the cross-tab lock. Another tab may
      // already have completed a download while this one was waiting.
      await restore();
      await parallel(missing(),key=>stored(key,current.projects[key]));
      if(!online() || !known)return;
      // Resume an interrupted install using only missing chunks. A small
      // delta needs no manifest and goes straight to the individual hashes.
      if(origin===root && (!projects.size || missing().length>20)){
        try{await snapshot(current,projects.size>0)}catch(error){if(paused(error))return; /* Fall through to individual files. */ }
      }
      let errors=0;
      await parallel(missing(),async key=>{
        if(!online() || errors>=4)return;
        if(!await project(key))errors++;
      });
    }finally{
      reading=false;
      if(dirty)emit();
    }
  }
  function complete(){
    if(!completeJob){
      const locks=globalThis.navigator?.locks;
      const job=locks?locks.request(namespace+'full',fill):fill();
      completeJob=job.finally(()=>{completeJob=undefined});
    }
    return completeJob;
  }
  return {restore,project,preview,previous,complete,immediate:true,
    get indexed(){return known},get ready(){return known && missing().length===0},
    refresh(){return checking??=run().finally(()=>{checking=undefined})},
    close(){closed=true}};
}

let service;
export const requestProject=key=>service?.project(key);
export const requestPreview=id=>service?.preview(id);
export const requestHistory=()=>service?.previous();

// Use the dashboard device's wall clock, including local DST changes.
export function syncWindow(now){
  const due=new Date(now);
  due.setHours(3,0,0,0);
  const next=new Date(due);
  if(now>=due.getTime())next.setDate(next.getDate()+1);
  return {due:due.getTime(),next:next.getTime()};
}

// Check the SDK cache before contacting the official host. Reserve today's check
// before issuing the GET, so even a failed request cannot cause reload loops.
export function dailyLibrary(sync,repo,cache,now=Date.now){
  const key='default-library-check-v2:'+repo;
  let checked=0,pending,closed=false;
  async function reserve(){
    const time=now(),{due}=syncWindow(time);
    const first=sync.immediate && time<due;
    if(closed || (!first && time<due) || checked && (first || checked>=due) || globalThis.navigator?.onLine===false)return;
    try{
      const value=await cache?.get(key);
      if(Number.isSafeInteger(value) && value>0 && (first || value>=due) && value<=time){
        // A different tab may have committed a newer revision. A stamp
        // alone does not mean installation finished or even got the index.
        await sync.restore();
        if(sync.indexed!==false){checked=value;return}
      }
    }catch{ /* No persistent storage on this host. */ }
    if(closed)return;
    checked=time;
    try{await cache?.set(key,time)}catch{ /* Limit this page in memory. */ }
    if(!closed)await sync.refresh();
  }
  let loaded;
  async function check(){
    await (loaded??=sync.restore());
    if(closed || checked>=syncWindow(now()).due)return;
    const locks=globalThis.navigator?.locks;
    if(locks)return locks.request(key,reserve);
    return reserve();
  }
  return {check(){
    return pending??=check().finally(()=>{pending=undefined});
  },close(){closed=true;sync.close()}};
}

export function maintainLibrary(api,enabled,baseline,themes,registry,refresh) {
  if(!enabled || !api?.network?.request && !api?.localCache?.user)return;
  const defaults=themes.map(t=>({...t,items:t.items.slice()}));
  const names=new Map(registry);
  function replace(projects,previews=[],history){
    resources.clear();
    registry.clear();
    for(const [key,value] of names)registry.set(key,value);
    const rows=new Map(defaults.map(t=>[t.id,new Map(t.items.map(row=>[row.key,row]))]));
    for(const [id,data] of previews){
      const target=rows.get(id);
      for(const [key,art] of Object.entries(data)){
        const {title,aliases,tags}=art;
        registry.set(key,{...names.get(key),key,title,aliases,tags});
        if(target.get(key)?.file===path(art.id))continue;
        target.set(key,{key,name:title,aliases,file:path(art.id),thumb:prefix+art.preview});
      }
    }
    for(const {key,title,aliases,tags,icons} of projects){
      registry.set(key,{...names.get(key),key,title,aliases,tags});
      for(const [id,images] of Object.entries(icons)){
        const target=rows.get(id);
        const original=target.get(key);
        const files=images.map(art=>{
          const file=path(art.id);
          if(original?.file!==file || original.thumb)resources.set(file,{image:prefix+art.image,preview:prefix+art.preview});
          return file;
        });
        target.set(key,{key,name:title,aliases,file:files[0],
          previous:original && [original.file,...(original.previous||[]).map(path)]
            .filter(f=>f!==files[0]).map(f=>f.slice(6,-5)),
          previousAlternatives:history && images.slice(1).map(i=>history[i.id]||null),
          alternatives:files.length>1?files.slice(1):undefined});
      }
    }
    for(const theme of themes)theme.items=[...rows.get(theme.id).values()];
    refresh();
    for(const listener of changed)listener();
  }
  const sync=librarySync({baseline,cache:api?.localCache?.user,network:api?.network,themes,publish:replace});
  const daily=dailyLibrary(sync,namespace+':'+__WIDGET_VERSION__,api?.localCache?.user);
  let timer,job,closed=false,attempt=0,retryAt=0;
  function checkNow(event){
    if(closed || job)return job;
    clearTimeout(timer);
    const now=Date.now();
    const retry=!!attempt && (now>=retryAt || event?.type==='online');
    job=(async()=>{
      // Restore the local copy immediately even if today's index is slow.
      await sync.restore();
      if(sync.indexed && !sync.ready && !attempt)await sync.complete();
      try{
        if(retry && !sync.indexed)await sync.refresh();
        else await daily.check();
      }catch{ /* Keep last-known-good artwork and retry an incomplete install. */ }
      if(!sync.ready && (!attempt || retry))await sync.complete();
    })().catch(()=>{}).finally(()=>{
      job=undefined;
      if(closed)return;
      const time=Date.now();
      if(sync.ready){attempt=0;retryAt=0}
      else if(!attempt || retry){
        retryAt=time+Math.min(3600000,45000*2**Math.min(7,attempt++));
      }
      timer=setTimeout(checkNow,Math.max(50,Math.min(syncWindow(time).next,retryAt||Infinity)-time+50));
    });
    return job;
  }
  const first=checkNow();
  service={
    project:key=>first.then(()=>sync.project(key)),
    previous:()=>first.then(()=>sync.previous()),
    preview:id=>first.then(()=>sync.preview(id))
  };
  window.addEventListener('online',checkNow);
  window.addEventListener('focus',checkNow);
  document.addEventListener('visibilitychange',checkNow);
  return ()=>{
    closed=true;
    service=undefined;
    daily.close();
    clearTimeout(timer);
    window.removeEventListener('online',checkNow);
    window.removeEventListener('focus',checkNow);
    document.removeEventListener('visibilitychange',checkNow);
    replace([]);
  };
}
