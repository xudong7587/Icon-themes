// The SDK has no card refresh event. On returning to an idle dashboard,
// ask only a Studio which has already confirmed pairing for this profile.
// A local/GitHub-only user never opens a frame or contacts another host.
const statusKey='paired-write-v1';
const panels=new Set();
export function observePanel(panel){
  panels.add(panel);
  return ()=>panels.delete(panel);
}
const sameAccount=(a,b)=>!!a && !!b && a.studio===b.studio && a.profile===b.profile;
const matches=(status,source)=>source?.mode==='studio' && sameAccount(status,source);
export function studioOrigin(value){
  try{
    const url=new URL(value);
    if(url.origin===value && url.origin!==location.origin && ['https:','http:'].includes(url.protocol) &&
       (location.protocol!=='https:'||url.protocol==='https:'))return value;
  }catch{}
}
export async function rememberPair(cache,studio,profile,write,node){
  const status=Number.isSafeInteger(write) && write>=0 ? {studio,profile,write} : null;
  try{
    await cache?.set(statusKey,status);
    if(!status || !node)return;
    // Publish read-only access at pairing time, even if this device never
    // opens a native card editor. Never replace a different Studio's node.
    const reader=await accountReader(node);
    if(reader && (reader.studio!==studio || reader.profile===profile))return;
    await readCatalog(cache,{studio,profile,share:true},{},new AbortController().signal,node);
  }catch{ /* The native picker retries a failed registration on next open. */ }
}

// A local dashboard can still have an authorized Studio. Only the native
// picker uses this link independently of the dashboard's theme source.
// A missing write watermark on a configured Studio is recoverable. The
// Studio frame still verifies the browser's session before returning data.
export async function studioSettings(cache){
  const [source,status]=await Promise.all([cache?.get('panel-v2'),cache?.get(statusKey)]);
  const studio=studioOrigin(source?.studio);
  const valid=studio && /^[a-f0-9]{32}$/.test(source.profile);
  const paired=valid && sameAccount(status,source);
  const probe=valid && source.mode==='studio' && status===undefined;
  const account=paired || probe ? {studio,profile:source.profile,mode:source.mode} : undefined;
  return {source,studio,account,status:paired?status:undefined};
}

export async function pairedStudio(cache){
  const {account,status}=await studioSettings(cache);
  if(matches(status,account))return {...status,mode:account.mode};
}

function idle() {
  if(document.hidden || document.querySelector('dialog[open],.n-modal,.n-drawer,.free-layer-container,.item-card-move,[role=dialog]'))return false;
  for(const panel of panels)if(panel.settings || panel.busy || panel.drag || panel.market || panel.expanded || panel.checking)return false;
  if(document.activeElement?.matches('input,textarea,select,[contenteditable=true]'))return false;
  return ![...document.querySelectorAll('.sun-main input:not([type]),.sun-main input:is([type=text],[type=search]),.sun-main textarea')]
    .some(field=>field.value);
}

function frameRequest(studio,profile,request,live,signal) {
  const sync=request.type==='picker-sync',catalog=request.type==='picker-catalog';
  return new Promise(resolve=>{
    const frame=live||document.createElement('iframe');
    function finish(value) {
      clearTimeout(timer);
      window.removeEventListener('message',receive);
      signal.removeEventListener('abort',cancel);
      if(!live)frame.remove();
      resolve(value);
    }
    function receive({source,origin,data}) {
      if(source!==frame.contentWindow || origin!==studio)return;
      if(catalog ? data?.type==='picker-inventory' :
        sync ? data?.type==='picker-synced' && data.id===request.id : data?.type==='picker-status')finish(data);
    }
    const cancel=()=>finish();
    const timeout=sync || request.theme?60000:catalog?8000:4500;
    const timer=setTimeout(cancel,timeout);
    const ask=()=>frame.contentWindow?.postMessage(request,studio);
    signal.addEventListener('abort',cancel,{once:true});
    window.addEventListener('message',receive);
    if(live)return ask();
    frame.hidden=true;
    frame.referrerPolicy='no-referrer';
    frame.sandbox='allow-scripts allow-same-origin';
    frame.onerror=cancel;
    frame.onload=ask;
    frame.src=studio+'/widget-status#'+profile;
    document.body.append(frame);
  });
}

// Use only the login-scoped, non-public node. It holds a separate catalog
// capability, never a pairing token. Do not send it to a different Studio.
export async function accountReader(node,studio) {
  if(!node)return;
  const raw=await node.getByKey('iconCatalog','reader');
  if(!raw)return;
  const value=typeof raw==='string'?JSON.parse(raw):raw;
  if(!studioOrigin(value?.studio) || (studio && value.studio!==studio) ||
      value.origin!==location.origin || !/^[a-f0-9]{32}$/.test(value.profile) ||
      !/^[a-f0-9]{64}$/.test(value.grant))return;
  return {studio:value.studio,profile:value.profile,grant:value.grant};
}

export async function catalogAccess(cache,node,skipShared=false){
  const {studio,account}=await studioSettings(cache).catch(()=>({}));
  if(node && !skipShared){
    try{
      const reader=await accountReader(node,studio);
      if(reader)return reader;
    }catch{if(!account)throw Error('无法读取账号的图标目录')}
  }
  if(account)return {...account,share:!!node};
}

export async function readCatalog(cache,pair,params,signal,node){
  const {studio,profile,grant}=pair;
  const local=async()=>sameAccount(pair,(await studioSettings(cache)).account);
  if(signal.aborted || (!grant && !await local()))return {unpaired:true};
  if(signal.aborted)return;
  const share=!!pair.share && !params.theme && !params.since;
  const reply=await frameRequest(studio,profile,{type:'picker-catalog',...params,
    ...(grant?{grant}:share?{share:true}:{})},null,signal);
  if(signal.aborted)return;
  if(grant){
    // Recheck the user-scoped capability after a network wait, before
    // making any private data visible. A removed node invalidates the view.
    const reader=await accountReader(node,studio);
    if(reader?.grant!==grant || reader.profile!==profile)return {unpaired:true};
  }else{
    if(!await local())return {unpaired:true};
    if(share && /^[a-f0-9]{64}$/.test(reply?.grant) && !signal.aborted){
      try{
        await node.setByKey('iconCatalog','reader',JSON.stringify({
          origin:location.origin,studio,profile,grant:reply.grant
        }));
        pair.share=false;
      }catch{ /* The local pairing remains usable if the account is offline. */ }
    }
  }
  return reply;
}

export function watchStudioWrites(cache,latestWrite,current,update,defaultKeys) {
  if(!cache)return;
  let disposed=false,away=false,inFlight;
  async function check(returning=false){
    const previous=current(),follow=previous?.saved?.follow;
    if(disposed || !idle() || (!returning && (!follow || inFlight)))return;
    // A foreground change supersedes an old poll. Only one check may
    // publish artwork or reload a dashboard for a new server-side write.
    inFlight?.abort();
    const controller=inFlight=new AbortController();
    const {signal}=controller;
    try{
      const status=await pairedStudio(cache);
      if(signal.aborted || !status || !idle())return;
      const {studio,profile}=status;
      const compatible=()=>!signal.aborted && idle() && current()===previous &&
        [...panels].every(p=>!p.local && p.ready && p.studio===studio && p.profile===profile);
      const valid=async()=>{
        if(!compatible())return false;
        const [settings,pair]=await Promise.all([cache.get('panel-v2'),cache.get(statusKey)]);
        return compatible() && matches(status,settings) && matches(pair,settings) && pair.write===status.write;
      };
      async function newer(write){
        if(!Number.isSafeInteger(write) || write<=status.write)return false;
        if(await valid()){
          await cache.set(statusKey,{...status,write});
          if(compatible() && write>latestWrite())location.reload();
        }
        return true;
      }
      if(!compatible())return;
      if(returning){
        const live=[...panels][0]?.frame;
        const result=await frameRequest(studio,profile,'picker-check',live,signal);
        if(!result || await newer(result.write))return;
      }
      if(!follow || !matches(previous.source,status) || !compatible())return;
      const request={type:'picker-sync',id:follow.id,revision:previous.revision};
      const defaults=defaultKeys?.(follow.base);
      if(defaults?.length)request.defaults=defaults;
      const result=await frameRequest(studio,profile,request,null,signal);
      if(!result || await newer(result.write) || !result.theme || !await valid())return;
      await update(previous,result,valid);
    }catch{ /* Offline or stale: retain the last validated theme. */ }
    finally{if(inFlight===controller)inFlight=undefined}
  }
  const leave=()=>{away=true};
  const focus=()=>{
    if(away && idle()){away=false;void check(true)}
  };
  const visibility=()=>document.hidden?leave():focus();
  const refresh=()=>{if(current()?.saved?.follow)void check()};
  const reconnect=()=>{if(current()?.saved?.follow)void check(true)};
  const timer=setInterval(refresh,5000);
  document.addEventListener('visibilitychange',visibility);
  window.addEventListener('blur',leave);
  window.addEventListener('focus',focus);
  window.addEventListener('online',reconnect);
  return Object.assign(()=>{
    disposed=true;
    inFlight?.abort();
    clearInterval(timer);
    document.removeEventListener('visibilitychange',visibility);
    window.removeEventListener('blur',leave);
    window.removeEventListener('focus',focus);
    window.removeEventListener('online',reconnect);
  },{refresh});
}
