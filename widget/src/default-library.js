// The library branch contains public artwork only. Each SHA addresses one
// complete project across themes. It never supplies a URL or executable code.
import {libraryRoot as root,officialRepo} from '../../scripts/catalog-official.mjs';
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
export async function checkWebP(value,edge) {
  check(typeof value==='string' && value.length>=32 && value.length<=393216 &&
    value.length%4===0 && /^[a-zA-Z0-9+/]+=*$/.test(value));
  const raw=atob(value);
  check(raw.slice(0,4)==='RIFF' && raw.slice(8,12)==='WEBP' && btoa(raw)===value);
  const bytes=Uint8Array.from(raw,c=>c.charCodeAt(0));
  const view=new DataView(bytes.buffer);
  check(view.getUint32(4,true)+8===bytes.length);
  const frame=raw.slice(12,16);
  if(frame==='VP8X'){
    check(!(bytes[20]&2) && view.getUint32(24,true)%16777216===edge-1 &&
      view.getUint16(27,true)===edge-1 && bytes[29]===0);
  }else if(frame==='VP8 '){
    check(view.getUint16(26,true)===edge && view.getUint16(28,true)===edge);
  }else{
    check(frame==='VP8L' && bytes[20]===47);
    const size=view.getUint32(21,true);
    check((size&16383)===edge-1 && ((size>>>14)&16383)===edge-1);
  }
  if(typeof createImageBitmap==='function'){
    const bitmap=await createImageBitmap(new Blob([bytes],{type:'image/webp'}));
    try{check(bitmap.width===edge && bitmap.height===edge)}finally{bitmap.close()}
  }else{
    const img=new Image();
    img.src=prefix+value;
    await img.decode();
    check(img.naturalWidth===edge && img.naturalHeight===edge);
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

async function read(network,targetUrl) {
  let timer;
  try{
    const res=await Promise.race([network.request({request:{targetUrl,method:'GET'}}),
      new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('图标库请求超时')),15000)})]);
    check(res && (res.status==null || res.status===200));
    const value=res.schema?res:res.data??res.body??res;
    const text=typeof value==='string'?value:JSON.stringify(value);
    check(text.length<=limit);
    return JSON.parse(text);
  }finally{clearTimeout(timer)}
}

// Keep just the delta from this ZIP in the official, user-scoped SDK cache.
// A single set replaces it only after the entire next revision is readable.
export function librarySync({baseline,cache,network,themes,publish,decode}){
  const cacheKey='default-library-v1:'+officialRepo;
  const themeIds=new Set(themes.map(t=>t.id));
  const bundled=indexEntries(baseline);
  let current=baseline,projects={},pending,closed=false;
  async function apply(index,cached){
    const entries=indexEntries(index);
    if(index.version<=current.version)return;
    check(bundled.every(([key])=>Object.hasOwn(index.projects,key)));
    const updates=entries.filter(([key,hash])=>baseline.projects[key]!==hash);
    const next=Object.create(null);
    let size=0;
    const queue=updates.slice();
    await Promise.all(Array.from({length:3},async()=>{
      while(queue.length && !closed){
        const [key,hash]=queue.shift();
        const reuse=current.projects[key]===hash && projects[key];
        const item=reuse || (cached ? cached[key] : await read(network,root+'projects/'+hash+'.json'));
        size+=reuse?canonical(item).length:await checkProject(item,key,hash,themeIds,decode);
        check(size<=48*limit);
        next[key]=item;
      }
    }));
    if(closed)return;
    const ordered=Object.fromEntries(updates.map(([key])=>[key,next[key]]));
    if(!cached){
      try{await cache?.set(cacheKey,{index,projects:ordered})}catch{ /* Still usable in memory. */ }
    }
    if(closed)return;
    current=index;
    projects=ordered;
    publish(Object.values(ordered));
  }
  async function restore(){
    try{
      const saved=await cache?.get(cacheKey);
      if(saved?.projects)await apply(saved.index,saved.projects);
    }catch{ /* Never render a partial or damaged snapshot. */ }
  }
  async function run(){
    if(!closed && network?.request)await apply(await read(network,root+'index.json'));
  }
  return {restore,refresh(){
    return pending??=run().finally(()=>{pending=undefined});
  },close(){closed=true}};
}

// Use the dashboard device's wall clock, including local DST changes.
export function syncWindow(now){
  const due=new Date(now);
  due.setHours(3,0,0,0);
  const next=new Date(due);
  if(now>=due.getTime())next.setDate(next.getDate()+1);
  return {due:due.getTime(),next:next.getTime()};
}

// Check the SDK cache before contacting GitHub. Reserve today's check
// before issuing the GET, so even a failed request cannot cause reload loops.
export function dailyLibrary(sync,repo,cache,now=Date.now){
  const key='default-library-check-v1:'+repo;
  let checked=0,pending,closed=false;
  async function reserve(){
    const time=now(),{due}=syncWindow(time);
    if(closed || time<due || checked>=due || globalThis.navigator?.onLine===false)return;
    try{
      const value=await cache?.get(key);
      if(Number.isSafeInteger(value) && value>=due && value<=time){
        checked=value;
        // A different tab may have committed a newer revision.
        return sync.restore();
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
  if(!enabled || !api?.network?.request)return;
  const defaults=themes.map(t=>({...t,items:t.items.slice()}));
  const names=new Map(registry);
  function replace(projects){
    resources.clear();
    registry.clear();
    for(const [key,value] of names)registry.set(key,value);
    const rows=new Map(defaults.map(t=>[t.id,new Map(t.items.map(row=>[row.key,row]))]));
    for(const {key,title,aliases,tags,icons} of projects){
      registry.set(key,{...names.get(key),key,title,aliases,tags});
      for(const [id,images] of Object.entries(icons)){
        const target=rows.get(id);
        const original=target.get(key);
        const files=images.map(art=>{
          const file=path(art.id);
          resources.set(file,{image:prefix+art.image,preview:prefix+art.preview});
          return file;
        });
        target.set(key,{key,name:title,aliases,file:files[0],
          previous:original && [original.file,...(original.previous||[]).map(path)]
            .filter(f=>f!==files[0]).map(f=>f.slice(6,-5)),
          alternatives:files.length>1?files.slice(1):undefined});
      }
    }
    for(const theme of themes)theme.items=[...rows.get(theme.id).values()];
    refresh();
    for(const listener of changed)listener();
  }
  const sync=librarySync({baseline,cache:api?.localCache?.user,network:api?.network,themes,publish:replace});
  const daily=dailyLibrary(sync,officialRepo,api?.localCache?.user);
  let timer;
  function checkNow(){
    clearTimeout(timer);
    const time=Date.now();
    timer=setTimeout(checkNow,syncWindow(time).next-time+50);
    void daily.check().catch(()=>{ /* Keep the last complete library. */ });
  }
  window.addEventListener('online',checkNow);
  window.addEventListener('focus',checkNow);
  document.addEventListener('visibilitychange',checkNow);
  checkNow();
  return ()=>{
    daily.close();
    clearTimeout(timer);
    window.removeEventListener('online',checkNow);
    window.removeEventListener('focus',checkNow);
    document.removeEventListener('visibilitychange',checkNow);
    if(resources.size)replace([]);
  };
}
