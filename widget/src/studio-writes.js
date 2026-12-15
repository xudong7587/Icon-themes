// The SDK has no card refresh event. On returning to an idle dashboard,
// ask only a Studio which has already confirmed pairing for this profile.
// A local/GitHub-only user never opens a frame or contacts another host.
const statusKey='paired-write-v1';
const panels=new Set();
export function observePanel(panel){
  panels.add(panel);
  return ()=>panels.delete(panel);
}
const matches=(status,source)=>source?.mode==='studio' && status?.studio===source.studio && status.profile===source.profile;
export function rememberPair(cache,studio,profile,write){
  const status=Number.isSafeInteger(write) && write>=0 ? {studio,profile,write} : null;
  cache?.set(statusKey,status).catch(()=>{});
}

function idle() {
  if(document.hidden || document.querySelector('dialog[open],.n-modal,.n-drawer,.free-layer-container,.item-card-move,[role=dialog]'))return false;
  for(const panel of panels)if(panel.settings || panel.busy || panel.drag || panel.market || panel.expanded || panel.checking)return false;
  if(document.activeElement?.matches('input,textarea,select,[contenteditable=true]'))return false;
  return ![...document.querySelectorAll('.sun-main input:not([type]),.sun-main input:is([type=text],[type=search]),.sun-main textarea')]
    .some(field=>field.value);
}

function frameRequest(studio,profile,request,live,signal) {
  const sync=request.type==='picker-sync';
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
      if(sync ? data?.type==='picker-synced' && data.id===request.id : data?.type==='picker-status')finish(data);
    }
    const cancel=()=>finish();
    const timer=setTimeout(cancel,sync?60000:4500);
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

export function watchStudioWrites(cache,latestWrite,current,update) {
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
      const [source,status]=await Promise.all([cache.get('panel-v2'),cache.get(statusKey)]);
      if(signal.aborted || !status || !matches(status,source) || !idle())return;
      const {studio,profile}=status;
      const url=new URL(studio);
      if(url.origin!==studio || url.origin===location.origin || !['https:','http:'].includes(url.protocol) ||
        (location.protocol==='https:'&&url.protocol!=='https:') || !/^[a-f0-9]{32}$/.test(profile))return;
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
      if(!follow || !matches(previous.source,source) || !compatible())return;
      const request={type:'picker-sync',id:follow.id,revision:previous.revision};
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
  const timer=setInterval(refresh,15000);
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
