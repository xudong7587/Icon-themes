// The widget only reads and writes the Sun-Panel user cache. One SDK write
// commits the entire selection, including the server-write watermark.
import {studioIdentifier} from './private-theme.js';

const choice=value=>value?.choice??value;
const lockName='sunny-icon-studio-v1';
export class StudioChanged extends Error {}
async function owner(cache,theme) {
  const [settings,pair]=await Promise.all([cache.get('panel-v2'),cache.get('paired-write-v1')]);
  const profile=settings?.profile;
  if(!/^[a-f0-9]{32}$/.test(profile) || !settings.studio ||
    pair!==undefined && (!pair || pair.disabled || pair.studio!==settings.studio || pair.profile!==profile) ||
    studioIdentifier(new URL(settings.studio).origin,profile,theme.payload?.id)!==theme.id)
    throw new StudioChanged('工作室账号已切换');
}

// Serialize across tabs when possible. HTTP LANs may only support a local
// queue. Never retry a task that acquired its lock but failed to commit.
let pending=Promise.resolve();
async function ordered(task) {
  let acquired=false;
  try {
    if(globalThis.navigator?.locks)return await navigator.locks.request(lockName,()=>{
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
    const value=await cache?.get(key), item=choice(value);
    if(item?.kind==='studio-ref-v1'){
      // Old pointers contain no artwork or sync grant. Show a reapply hint
      // only to the original profile, without opening any external store.
      const profile=(await cache.get('panel-v2'))?.profile;
      if(typeof profile!=='string' || !/^[a-f0-9]{32}$/.test(profile) || item.profile!==profile)return;
      return {kind:'studio-ref-v1',profile,afterWrite:value.afterWrite};
    }
    if(item?.kind==='studio' || item?.kind==='studio-shelf')await owner(cache,item);
    return value;
  });
}

export async function saveStudio(cache,key,value) {
  return ordered(async()=>{
    const item=choice(value);
    if(item?.kind==='studio' || item?.kind==='studio-shelf')await owner(cache,item);
    await cache.set(key,value);
  });
}
