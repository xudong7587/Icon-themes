// Read-only requests from the paired panel. Browsing an editor inventory
// never creates or replaces a dashboard follow grant.
window.addEventListener('message',async function receive(event){
  if(parent===window || event.source!==parent || !/^https?:\/\//.test(event.origin) ||
    !/^#[a-f0-9]{32}$/.test(location.hash))return;
  const data=event.data, sync=data?.type==='picker-sync';
  const catalog=data?.type==='picker-catalog';
  if(sync){
    if(Object.keys(data).some(key=>!['type','id','revision','defaults'].includes(key)) ||
        (data.defaults!==undefined && (!Array.isArray(data.defaults) || data.defaults.length>512 ||
          data.defaults.some(key=>typeof key!=='string' || key.length>64 || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(key)))) ||
        typeof data.id!=='string' || !/^[a-f0-9]{32}$/.test(data.id) ||
        typeof data.revision!=='string' || !/^[a-f0-9]{64}$/.test(data.revision))return;
  }else if(!catalog && data!=='picker-check')return;
  window.removeEventListener('message',receive);
  const reply=catalog?{type:'picker-inventory'}:sync?{type:'picker-synced',id:data.id,write:undefined}:{type:'picker-status',write:undefined};
  try{
    const profile=location.hash, key='sun-picker'+profile;
    // A secondary browser needs no access to this frame's storage. Never
    // promote a reader to the local pairing, even if both are available.
    const shared=catalog && data.grant!==undefined;
    if(shared && (typeof data.grant!=='string' || !/^[a-f0-9]{64}$/.test(data.grant)))throw Error();
    const token=shared?'catalog-'+data.grant:localStorage.getItem(key);
    const active=()=>location.hash===profile && (shared || localStorage.getItem(key)===token);
    async function call(op,body){
      const response=await fetch('/picker/'+op,{method:'POST',credentials:'omit',body:JSON.stringify(body),
        headers:{'Content-Type':'application/json',Authorization:'Bearer '+token}});
      if(!response.ok){
        if(catalog && response.status===401)reply.unpaired=true;
        throw Error();
      }
      return response.json();
    }
    if(catalog){
      if(!token)reply.unpaired=true;
      else {
        const {editorCatalog}=await import('./picker-local.js');
        const context={origin:event.origin,profile:profile.slice(1)};
        const result=await editorCatalog(data,context,token,active,call);
        if(!shared && data.share===true && result.themes && active()){
          const {grant}=await call('catalog-share',context);
          if(/^[a-f0-9]{64}$/.test(grant))result.grant=grant;
        }
        if(active())Object.assign(reply,result);
        else reply.unpaired=true;
      }
    }else if(token && !sync){
      const {write,activation}=await call('status',{origin:event.origin,profile:profile.slice(1)});
      if(active())Object.assign(reply,{write,activation});
    }
    if(token && sync){
      const request={id:data.id,revision:data.revision,origin:event.origin,profile:profile.slice(1)};
      if(data.defaults?.length)request.defaults=data.defaults;
      const first=await call('sync',request);
      reply.write=first.write;
      if(first.theme && first.theme.revision!==data.revision){
        const {readLocalTheme}=await import('./picker-local.js');
        const pageAt=offset=>offset?call('sync',{...request,offset,expected:first.theme.revision}):first;
        const payload=first.total===0 && request.defaults && first.keys?.length===0 && first.icons?.length===0
          ? {theme:{...first.theme,items:[]},keys:[]}
          : await readLocalTheme(first.theme,token,pageAt,active,true);
        if(payload && active())Object.assign(reply,{revised:[]},payload);
      }
    }
  }catch{}
  parent.postMessage(reply,event.origin);
});
