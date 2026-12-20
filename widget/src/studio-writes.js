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
// The card, settings and native editor may receive different wrappers for
// the same SDK cache. Cancel the old requests at the click, before the
// asynchronous panel-v2 write (and before loading the new Studio frame).
const changes=new Set(),requests=new Set();
let changing,epoch=0;
export function onStudioChange(fn){
  changes.add(fn);
  return ()=>changes.delete(fn);
}
function changed(reset){
  if(reset){
    epoch++;
    for(const cancel of requests)cancel();
  }
  for(const fn of [...changes])fn(reset);
}
export function selectStudio(cache,studio,profile,disconnect=false){
  changing={studio,profile,disconnect};
  changed(true);
  if(disconnect){
    const disabled={studio,profile,disabled:true};
    void cache?.set(statusKey,disabled).catch(()=>{});
  }
}
export async function studioChanged(cache){
  const next=changing;
  if(!next || next.disconnect)return;
  const source=await cache?.get('panel-v2');
  if(changing===next && sameAccount(next,source)){
    changing=undefined;
    changed(false);
  }
}

export async function rememberPair(cache,studio,profile,write,node){
  const target={studio,profile},start=epoch;
  try{
    const [source,previous]=await Promise.all([cache?.get('panel-v2'),cache?.get(statusKey)]);
    if(start!==epoch || !sameAccount(target,source) || changing && !sameAccount(target,changing))return;
    const disconnect=changing?.disconnect;
    const paired=!disconnect && Number.isSafeInteger(write) && write>=0;
    const disabled=disconnect || previous?.disabled && sameAccount(target,previous);
    const status=paired?{studio,profile,write}:disabled?{studio,profile,disabled:true}:null;
    await cache.set(statusKey,status);
    if(start!==epoch)return;
    changing=undefined;
    const renew=paired && (!sameAccount(status,previous) || previous.disabled);
    const lost=!paired && sameAccount(target,previous) && !previous.disabled;
    if(lost)changed(true);
    if(renew || lost)changed(false);
    if(paired && node)await shareCatalog(cache,node,new AbortController().signal,status,renew);
    if(disconnect && node){
      const reader=await accountReader(node,studio);
      if(start===epoch && sameAccount(reader,target))await node.setByKey('iconCatalog','reader','');
    }
  }catch{ /* A later dashboard load or picker open can retry registration. */ }
}

// A new, verified local pairing can move the shared reader to another
// container. Merely loading a previously paired device cannot move it back.
async function shareCatalog(cache,node,signal,paired,renew=false){
  if(!node || signal.aborted)return;
  const status=paired || (await studioSettings(cache)).status;
  if(!status || signal.aborted)return;
  const {studio,profile}=status;
  if(!renew && await accountReader(node))return;
  await readCatalog(cache,{studio,profile,share:true},{},signal,node);
}

// A local dashboard can still have an authorized Studio. Reading the
// inventory is independent of the dashboard's theme source.
export async function studioSettings(cache){
  const [source,status]=await Promise.all([cache?.get('panel-v2'),cache?.get(statusKey)]);
  const studio=studioOrigin(source?.studio);
  const valid=studio && /^[a-f0-9]{32}$/.test(source.profile);
  const disabled=!!(changing || source?.studio && !studio || status?.disabled && sameAccount(source,status));
  const paired=!disabled && valid && sameAccount(status,source);
  const probe=!disabled && valid && source.mode==='studio' && status===undefined;
  const account=paired || probe ? {studio,profile:source.profile,mode:source.mode} : undefined;
  return {source,studio,account,status:paired?status:undefined,disabled};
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
      requests.delete(cancel);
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
    requests.add(cancel);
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

export async function catalogAccess(cache,node){
  const {studio,account,disabled}=await studioSettings(cache);
  if(disabled)return;
  // A verified local session needs neither a shared-node round trip nor
  // another browser's grant, even when both point at the same hostname.
  if(account)return {...account,share:false};
  return accountReader(node,studio);
}

let publishing=Promise.resolve();
export async function readCatalog(cache,pair,params,signal,node){
  const {studio,profile,grant}=pair,start=epoch;
  const cancelled=()=>signal.aborted || start!==epoch;
  const validGrant=async()=>{
    const reader=await accountReader(node,studio);
    return !!reader && reader.grant===grant && reader.profile===profile;
  };
  const allowed=async()=>{
    const settings=await studioSettings(cache);
    if(cancelled() || settings.disabled)return false;
    if(!grant)return sameAccount(pair,settings.account);
    return !settings.account && (!settings.studio || settings.studio===studio);
  };
  if(cancelled() || !await allowed() || grant && !await validGrant())return {unpaired:true,changed:true};
  if(cancelled())return;
  const share=!!pair.share && !params.theme && !params.since;
  const reply=await frameRequest(studio,profile,{type:'picker-catalog',...params,
    ...(grant?{grant}:share?{share:true}:{})},null,signal);
  if(cancelled())return;
  if(!await allowed())return {unpaired:true,changed:true};
  if(grant){
    // Recheck after a network wait before publishing any private data.
    if(!await validGrant())return {unpaired:true,changed:true};
  }else if(!share && reply?.unpaired){
    // The frame no longer has this session. A matching reader can still
    // supply the catalog, never the revoked write/follow permissions.
    if(!cancelled())await rememberPair(cache,studio,profile,undefined,node);
  }else if(share && /^[a-f0-9]{64}$/.test(reply?.grant)){
    // Always commit the newer grant last if an earlier SDK write was slow.
    publishing=publishing.then(async()=>{
      if(!await allowed() || cancelled())return;
      await node.setByKey('iconCatalog','reader',JSON.stringify({
        origin:location.origin,studio,profile,grant:reply.grant
      }));
      pair.share=false;
    }).catch(()=>{});
    await publishing;
  }
  if(!cancelled())return reply;
}

export function watchStudioWrites(cache,latestWrite,current,update,defaultKeys,node,activate) {
  if(!cache)return;
  let disposed=false,away=false,inFlight,registration;
  function register(){
    if(!node || disposed)return;
    registration?.abort();
    registration=new AbortController();
    void shareCatalog(cache,node,registration.signal).catch(()=>{});
  }
  register();
  const unsubscribe=onStudioChange(reset=>{
    if(reset){
      registration?.abort();
      inFlight?.abort();
    }
  });
  async function check(returning=false){
    const previous=current(),follow=previous?.saved?.follow;
    if(disposed || !idle() || (!returning && (inFlight || (!activate && !follow))))return;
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
          if(compatible() && write===latestWrite()){
            status.write=write;
            return false;
          }
          if(compatible() && write>latestWrite())location.reload();
        }
        return true;
      }
      if(!compatible())return;
      if(returning || activate){
        const read=()=>frameRequest(studio,profile,'picker-check',null,signal);
        const result=await read();
        if(!result)return;
        const command=result.activation;
        // Periodic delivery polling must never reload unrelated dashboards.
        // Preserve the legacy foreground check for older Studio installations.
        if(!command && !returning && !follow)return;
        if(await newer(result.write))return;
        if(activate && command && command.write===result.write && result.write===latestWrite() &&
          Number.isSafeInteger(command.theme) && command.theme>0 && /^[a-f0-9]{64}$/.test(command.revision)){
          const consumed=await cache.get('studio-applied-write-v1');
          if(consumed?.studio!==studio || consumed.profile!==profile || consumed.write<command.write){
            const latest=async()=>{
              if(!await valid())return false;
              const next=(await read())?.activation;
              return next?.write===command.write && next.theme===command.theme &&
                next.revision===command.revision && latestWrite()===command.write && await valid();
            };
            await activate(command,status,signal,latest);
            return;
          }
        }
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
  const refresh=()=>{if(activate || current()?.saved?.follow)void check()};
  const reconnect=()=>{register();if(activate || current()?.saved?.follow)void check(true)};
  const timer=setInterval(refresh,5000);
  document.addEventListener('visibilitychange',visibility);
  window.addEventListener('blur',leave);
  window.addEventListener('focus',focus);
  window.addEventListener('online',reconnect);
  return Object.assign(()=>{
    disposed=true;
    unsubscribe();
    registration?.abort();
    inFlight?.abort();
    clearInterval(timer);
    document.removeEventListener('visibilitychange',visibility);
    window.removeEventListener('blur',leave);
    window.removeEventListener('focus',focus);
    window.removeEventListener('online',reconnect);
  },{refresh});
}
