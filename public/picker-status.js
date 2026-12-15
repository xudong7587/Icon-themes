// Short-lived paired frame. The parent can check the last write or request
// a newer revision of its grant. It never sees the picker credential.
window.addEventListener('message',async function receive(event){
  if(parent===window || event.source!==parent || !/^https?:\/\//.test(event.origin) ||
    !/^#[a-f0-9]{32}$/.test(location.hash))return;
  const data=event.data, sync=data?.type==='picker-sync';
  if(sync){
    if(Object.keys(data).length!==3 || typeof data.id!=='string' || !/^[a-f0-9]{32}$/.test(data.id) ||
        typeof data.revision!=='string' || !/^[a-f0-9]{64}$/.test(data.revision))return;
  }else if(data!=='picker-check')return;
  window.removeEventListener('message',receive);
  const reply=sync?{type:'picker-synced',id:data.id,write:undefined}:{type:'picker-status',write:undefined};
  try{
    const profile=location.hash, key='sun-picker'+profile, token=localStorage.getItem(key);
    const active=()=>location.hash===profile && localStorage.getItem(key)===token;
    async function call(op,body){
      const response=await fetch('/picker/'+op,{method:'POST',credentials:'omit',body:JSON.stringify(body),
        headers:{'Content-Type':'application/json',Authorization:'Bearer '+token}});
      if(!response.ok)throw Error();
      return response.json();
    }
    if(token && !sync)reply.write=(await call('status',{})).write;
    if(token && sync){
      const request={id:data.id,revision:data.revision,origin:event.origin,profile:profile.slice(1)};
      const first=await call('sync',request);
      reply.write=first.write;
      if(first.theme && first.theme.revision!==data.revision){
        const {readLocalTheme}=await import('./picker-local.js');
        const pageAt=offset=>offset?call('sync',{...request,offset,expected:first.theme.revision}):first;
        const payload=await readLocalTheme(first.theme,token,pageAt,active,true);
        if(payload && active())Object.assign(reply,payload);
      }
    }
  }catch{}
  parent.postMessage(reply,event.origin);
});
