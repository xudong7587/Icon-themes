// A full Studio theme can exceed the SDK's per-user storage limit. Keep the
// active pointer in that user cache and never enumerate another profile's data.
const database='sunny-icon-studio-v1', kind='studio-ref-v1';
const choice=value=>value?.choice??value;
const wrap=(value,item)=>value?.choice?{afterWrite:value.afterWrite,choice:item}:item;
const valid=value=>typeof value==='string' && /^[a-f0-9]{32}$/.test(value);
const profile=async cache=>(await cache.get('panel-v2'))?.profile;
const owns=(ref,user)=>ref?.kind===kind && valid(user) && ref.profile===user &&
  valid(ref.handle) && typeof ref.id==='string' && !!ref.id;

// Wait for transaction completion, not just request success. Quota failures
// can abort a write after the browser has accepted the add request.
async function record(key,ref,action,value) {
  const db=await new Promise((resolve,reject)=>{
    const request=indexedDB.open(database,1);
    let blocked=false;
    request.onupgradeneeded=()=>request.result.createObjectStore('themes');
    request.onblocked=()=>{blocked=true;reject(Error('主题缓存暂不可用'))};
    request.onerror=()=>reject(request.error);
    request.onsuccess=()=>blocked?request.result.close():resolve(request.result);
  });
  try {
    return await new Promise((resolve,reject)=>{
      const tx=db.transaction('themes',action==='get'?'readonly':'readwrite');
      const store=tx.objectStore('themes'), index=[ref.profile,key,ref.id,ref.handle];
      const request=action==='add'?store.add(value,index):store[action](index);
      tx.oncomplete=()=>resolve(request.result);
      tx.onabort=()=>reject(tx.error);
    });
  } finally {db.close()}
}

// Serialize across tabs when possible. HTTP LANs may only support a local
// queue. Never retry a task that acquired its lock but failed to commit.
let pending=Promise.resolve();
async function ordered(task) {
  let acquired=false;
  try {
    if(globalThis.navigator?.locks)return await navigator.locks.request(database,()=>{
      acquired=true;
      return task();
    });
  } catch(error) {if(acquired)throw error}
  const result=pending.then(task);
  pending=result.then(()=>{},()=>{});
  return result;
}

export async function readStudio(cache,key) {
  return ordered(async()=>{
    const value=await cache?.get(key), ref=choice(value);
    if(ref?.kind!==kind)return value; // Built-in, market or pre-migration data.
    if(!owns(ref,await profile(cache)))return;
    const item=await record(key,ref,'get').catch(()=>undefined);
    if(item?.kind==='studio' && item.id===ref.id && ref.profile===await profile(cache))
      return wrap(value,item);
  });
}

export async function saveStudio(cache,key,value) {
  return ordered(async()=>{
    const item=choice(value);
    let previous,user,ref;
    try {
      previous=choice(await cache.get(key));
      if(item?.kind==='studio' || previous?.kind===kind)user=await profile(cache);
      if(item?.kind==='studio' && valid(user)){
        const bytes=crypto.getRandomValues(new Uint8Array(16));
        const handle=Array.from(bytes,b=>b.toString(16).padStart(2,'0')).join('');
        const next={kind,profile:user,id:item.id,handle};
        await record(key,next,'add',item);
        ref=next;
      }
    } catch { /* Restricted storage or quota: try the original SDK format. */ }
    try {
      if(item?.kind==='studio' && valid(user) && user!==await profile(cache))
        throw Error('工作室账号已切换');
      await cache.set(key,ref?wrap(value,ref):value);
    } catch(error) {
      if(ref)await record(key,ref,'delete').catch(()=>{});
      throw error;
    }
    // Publish the new pointer before removing the previously committed copy.
    if(owns(previous,user))await record(key,previous,'delete').catch(()=>{});
  });
}
