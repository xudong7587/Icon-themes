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

export function watchStudioWrites(cache,latestWrite) {
  if(!cache)return;
  let disposed=false,away=false,serial=0,cancel;
  const check=async()=>{
    if(!away || !idle())return;
    // Closing a focused picker can return focus just before the frame is
    // removed. A later return must not wait for that dead frame to reply.
    away=false;
    const ticket=++serial;
    cancel?.();
    try{
      const [source,status]=await Promise.all([cache.get('panel-v2'),cache.get(statusKey)]);
      if(disposed||ticket!==serial||!status||!matches(status,source)||!idle())return;
      const {studio,profile}=status;
      const url=new URL(studio);
      if(url.origin!==studio || url.origin===location.origin || !['https:','http:'].includes(url.protocol) ||
        (location.protocol==='https:'&&url.protocol!=='https:') || !/^[a-f0-9]{32}$/.test(profile))return;
      const live=[...panels].find(p=>p.ready&&!p.local&&p.studio===studio&&p.profile===profile)?.frame;
      if(panels.size&&!live)return;
      const write=await new Promise(resolve=>{
        const frame=live||document.createElement('iframe');
        const finish=value=>{
          clearTimeout(timer);window.removeEventListener('message',receive);
          if(!live)frame.remove();
          cancel=undefined;resolve(value);
        };
        const receive=event=>{
          if(event.source===frame.contentWindow && event.origin===studio && event.data?.type==='picker-status')
            finish(event.data.write);
        };
        cancel=()=>finish();
        const timer=setTimeout(cancel,4500);
        const ask=()=>frame.contentWindow?.postMessage('picker-check',studio);
        window.addEventListener('message',receive);
        if(live)return ask();
        frame.hidden=true;frame.referrerPolicy='no-referrer';
        frame.sandbox='allow-scripts allow-same-origin';
        frame.src=studio+'/widget-status#'+profile;
        frame.onload=ask;
        document.body.append(frame);
      });
      if(disposed || !Number.isSafeInteger(write) || write<=status.write || !idle() ||
          !matches(status,await cache.get('panel-v2')) || ticket!==serial)return;
      // Remember the check even if only another group has a matching
      // card. Never loop if the dashboard has no stamped images.
      await cache.set(statusKey,{...status,write});
      if(!disposed && ticket===serial && idle() && write>latestWrite())location.reload();
    }catch{}
  };
  const leave=()=>{away=true};
  const visibility=()=>document.hidden?leave():check();
  document.addEventListener('visibilitychange',visibility);
  window.addEventListener('blur',leave);
  window.addEventListener('focus',check);
  return ()=>{
    disposed=true;cancel?.();
    document.removeEventListener('visibilitychange',visibility);
    window.removeEventListener('blur',leave);
    window.removeEventListener('focus',check);
  };
}
