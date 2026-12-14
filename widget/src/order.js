const orderKey='builtin-theme-order-v1';
const cards=shelf=>[...shelf.querySelectorAll('article[data-theme]')];

// Only the built-in shelf is ordered. Keep the catalog immutable and append
// newly bundled themes in catalog order, ignoring deleted or repeated IDs.
export function makeOrder(panel){
  let ids=[], drag, clicks, destroyed=false, writes=Promise.resolve();
  async function load(){
    try{
      const saved=await panel.cache?.get(orderKey);
      if(Array.isArray(saved))ids=saved;
    }catch{}
  }
  function list(themes){
    const byId=new Map(themes.map(t=>[t.id,t]));
    ids=[...new Set([...ids.filter(id=>byId.has(id)),...byId.keys()])];
    return ids.map(id=>byId.get(id));
  }
  function save(){
    const value=ids.slice();
    writes=writes.then(()=>panel.cache?.set(orderKey,value)).catch(()=>{
      if(destroyed)return;
      panel.localError='顺序已调整，浏览器未能保存';
      panel.draw();
    });
  }
  function move(id,to){
    const from=ids.indexOf(id);
    if(from<0 || to<0 || to>=ids.length || from===to)return false;
    ids.splice(from,1);
    ids.splice(to,0,id);
    panel.draw();
    return true;
  }
  function key(e,theme){
    if(destroyed || drag || e.altKey || e.ctrlKey || e.metaKey)return;
    const handle=e.currentTarget, row=cards(handle.closest('.shelves'));
    const i=ids.indexOf(theme.id);
    const columns=row.findIndex(el=>el.offsetTop!==row[0].offsetTop);
    const step=columns<0?row.length:columns;
    const last=row.length-1;
    const to={ArrowLeft:i-1,ArrowRight:i+1,ArrowUp:i-step,
      ArrowDown:i-i%step+step<=last?Math.min(last,i+step):i,Home:0,End:last}[e.key];
    if(to===undefined)return;
    e.preventDefault();e.stopPropagation();
    if(move(theme.id,to)){
      save();
      handle.focus({preventScroll:true});
      handle.scrollIntoView({block:'nearest',inline:'nearest'});
    }
  }
  function start(e,theme){
    if(destroyed || drag || panel.drag || e.button!==0 || e.isPrimary===false)return;
    e.preventDefault();e.stopPropagation();
    const id=e.pointerId, handle=e.currentTarget, card=handle.closest('article');
    const shelf=card.closest('.shelves'), books=shelf.closest('.books');
    const original=ids.slice(), listeners=new AbortController();
    const options={capture:true,signal:listeners.signal};
    let x=e.clientX,y=e.clientY,frame,moved=false;
    // When capture fails or Escape releases it before pointerup, a click
    // can still land on the common article of the handle and preview.
    clicks?.abort();
    clicks=new AbortController();
    const guard={capture:true,signal:clicks.signal};
    shelf.addEventListener('pointerdown',()=>clicks.abort(),guard);
    shelf.addEventListener('click',ev=>{
      if(!ev.detail)return;
      ev.preventDefault();ev.stopPropagation();
      clicks.abort();
    },guard);
    // Capture on the stable grid. Keyed card moves can detach the handle
    // and release its capture, turning the final click into a preview.
    try{shelf.setPointerCapture(id)}catch{}
    shelf.classList.add('sorting');
    card.classList.add('sorting');
    drag={cancel:()=>end(false)};
    function place(){
      let distance=Infinity, target=-1;
      for(const [index,el] of cards(shelf).entries()){
        const r=el.getBoundingClientRect();
        const dx=Math.max(0,r.left-x,x-r.right),dy=Math.max(0,r.top-y,y-r.bottom);
        const d=dx*dx+dy*dy;
        if(d<distance){distance=d;target=index}
      }
      move(theme.id,target);
    }
    function tick(){
      frame=undefined;
      if(!shelf.isConnected)return end(false);
      const box=books.getBoundingClientRect(),before=books.scrollTop;
      const edge=Math.min(44,box.height/4);
      if(y<box.top+edge)books.scrollTop-=10;
      else if(y>box.bottom-edge)books.scrollTop+=10;
      place();
      if(before!==books.scrollTop)frame=requestAnimationFrame(tick);
    }
    function track(ev){
      if(ev.pointerId!==id)return;
      x=ev.clientX;y=ev.clientY;
      if(!moved && Math.hypot(x-e.clientX,y-e.clientY)<4)return;
      moved=true;
      frame??=requestAnimationFrame(tick);
    }
    function end(commit){
      listeners.abort();
      cancelAnimationFrame(frame);
      drag=undefined;
      shelf.classList.remove('sorting');
      card.classList.remove('sorting');
      if(shelf.hasPointerCapture?.(id))shelf.releasePointerCapture(id);
      if(!commit){
        ids=original;
        if(!destroyed && moved)panel.draw();
      }else if(ids.some((id,i)=>id!==original[i]))save();
    }
    window.addEventListener('pointermove',track,options);
    window.addEventListener('pointerup',ev=>{
      if(ev.pointerId!==id)return;
      track(ev);
      if(moved)place();
      end(true);
    },options);
    window.addEventListener('pointercancel',ev=>{if(ev.pointerId===id)end(false)},options);
    shelf.addEventListener('lostpointercapture',ev=>{if(ev.pointerId===id)end(false)},options);
    window.addEventListener('blur',()=>end(false),{signal:listeners.signal});
    window.addEventListener('keydown',ev=>{
      if(ev.key==='Escape'){ev.preventDefault();ev.stopPropagation();end(false)}
    },options);
  }
  return {load,list,start,key,get active(){return !!drag},
    destroy(){destroyed=true;drag?.cancel();clicks?.abort()}};
}
