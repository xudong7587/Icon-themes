// This short-lived paired frame never starts pairing, loads previews or
// exposes the bearer to the embedding page. Its CSP is the picker's CSP.
window.addEventListener('message',async event=>{
  if(parent===window || event.source!==parent || !/^https?:\/\//.test(event.origin) ||
    event.data!=='picker-check' || !/^#[a-f0-9]{32}$/.test(location.hash))return;
  let write;
  try{
    const token=localStorage.getItem('sun-picker'+location.hash);
    if(token){
      const response=await fetch('/picker/status',{method:'POST',credentials:'omit',body:'{}',
        headers:{'Content-Type':'application/json',Authorization:'Bearer '+token}});
      if(response.ok)write=(await response.json()).write;
    }
  }catch{}
  parent.postMessage({type:'picker-status',write},event.origin);
},{once:true});
