import {enhanceLiquidGlass} from './picker-glass.js';
const glass=e=>enhanceLiquidGlass(e,{variant:'glass'});
const element=(tag,text)=>{const e=document.createElement(tag);if(text)e.textContent=text;return e};
const compact=new URLSearchParams(location.search).has('card');
document.documentElement.classList.toggle('compact',compact);
// Keep only the visible list tiles in the background. The overview uses the
// same thumbnail URLs and never expands or clones the underlying card.
function paintIcons(grid,entries,size) {
  const count=Math.min(entries.length,size);
  while (grid.childElementCount>count) grid.lastElementChild.remove();
  if (grid.childElementCount===count) return;
  const batch=document.createDocumentFragment();
  for (let i=grid.childElementCount;i<count;i++) {
    const entry=entries[i],img=element('img'),tile=element('figure');
    img.alt=entry.name;img.title=entry.name;img.decoding='async';
    if (entry.src) img.src=entry.src;
    tile.append(img,element('figcaption',entry.name));
    batch.append(tile);
  }
  grid.append(batch);
}
function showOverview(name,grid,onClose) {
  const list=document.querySelector('#picker'),top=scrollY;
  // Keep the list at its original width while the outer panel fills the
  // screen. Otherwise every hidden card would request a new row of previews.
  list.style.width=list.offsetWidth+'px';
  const dialog=element('dialog'),header=element('header'),close=element('button','×');
  const title=element('h2',name),progress=element('output');
  dialog.className='overview';dialog.setAttribute('aria-label',name+'全部图标');
  close.setAttribute('aria-label','返回主题列表');close.onclick=()=>dialog.close();
  header.append(title,progress,close);
  grid.className='overview-grid';
  dialog.append(header,grid);document.body.append(dialog);dialog.showModal();grid.scrollTop=0;
  announce({type:'picker-overview',open:true});
  let total;
  function fit() {
    if (!total) return;
    const gap=4,caption=document.documentElement.classList.contains('names')?14:0;
    const width=grid.clientWidth,height=grid.clientHeight;
    let best=0,columns=1;
    for (let n=1;n<=Math.min(total,Math.ceil((width+gap)/34));n++) {
      const rows=Math.ceil(total/n);
      const side=Math.min((width-gap*(n-1))/n,(height-gap*(rows-1))/rows-caption);
      if (side>best) {best=side;columns=n;}
    }
    const size=Math.max(30,Math.floor(best));
    columns=Math.min(columns,Math.max(1,Math.floor((width+gap)/(size+gap))));
    grid.style.gridTemplateColumns='repeat('+columns+','+size+'px)';
  }
  const resize=new ResizeObserver(fit);resize.observe(grid);
  const names=new MutationObserver(fit);names.observe(document.documentElement,{attributes:true,attributeFilter:['class']});
  dialog.onclose=()=>{
    resize.disconnect();names.disconnect();dialog.remove();if(grid.parentNode===dialog)grid.remove();onClose();
    if (!document.querySelector('dialog.overview[open]')) {
      announce({type:'picker-overview',open:false});
      list.style.width='';
      scrollTo(0,top);
    }
  };
  return {
    dialog,
    update(entries,count) {
      if (!dialog.open) return;
      if (Number.isFinite(count) && total!==count) {
        total=count;
        title.textContent=name+' · '+total+' 个图标';
        fit();
      }
      progress.textContent=total==null?'正在载入…':entries.length<total?entries.length+' / '+total:'';
      paintIcons(grid,entries,entries.length);
    },
    error(message) {progress.textContent=message;}
  };
}
const profile=/^#[0-9a-f]{32}$/.test(location.hash)?location.hash:'';
const orderKey='sunny-picker-order-v1'+profile;
const tokenKey='sun-picker'+profile;
// Cross-frame cache for paired 96px previews only. Re-check the pairing and
// revision before every read. Never cache a pairing credential or originals.
const previewDB='sun-picker-previews';
let cachePromise;
async function openCache(session){
  if(!session || !globalThis.indexedDB || !crypto.subtle)return;
  const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode('thumbs:'+session+profile));
  const scope=Array.from(new Uint8Array(bytes),b=>b.toString(16).padStart(2,'0')).join('');
  const db=await new Promise((resolve,reject)=>{
    const request=indexedDB.open(previewDB,1);
    request.onupgradeneeded=()=>request.result.createObjectStore('pages').createIndex('recent',['time','size']);
    request.onsuccess=()=>resolve(request.result);
    request.onerror=request.onblocked=()=>reject();
  });
  db.onversionchange=()=>db.close();
  const store=mode=>db.transaction('pages',mode).objectStore('pages');
  const prefix=scope+':';
  function prune(st,ids){
    let sum=0;
    // Count bytes via the index without loading or decoding the image data.
    const cursor=st.index('recent').openKeyCursor(null,'prev');
    cursor.onsuccess=()=>{
      const c=cursor.result;
      if(!c)return;
      const [time,size]=c.key,key=c.primaryKey;
      if(Date.now()-time>86400000 || (ids && key.startsWith(prefix)&&!ids.has(key)) ||
          sum+size>32*1024*1024)st.delete(key);
      else sum+=size;
      c.continue();
    };
  }
  return {
    get(theme){
      return new Promise(resolve=>{
        const read=store('readonly').get(prefix+theme.id);
        read.onerror=()=>resolve();
        read.onsuccess=()=>{
          const row=read.result;
          if(!row || row.revision!==theme.revision || Date.now()-row.time>86400000 ||
            !Array.isArray(row.entries) || !Number.isSafeInteger(row.total) || row.entries.length>row.total ||
            !row.entries.every(i=>typeof i?.name==='string' && typeof i.src==='string' && i.src.startsWith('data:image/png;base64,')))return resolve();
          resolve(row);
        };
      });
    },
    put(theme,total,entries){
      if(session!==token || !entries.length || entries.length>512 || !entries.every(i=>i.src?.startsWith('data:image/png;base64,')))return;
      const size=entries.reduce((n,i)=>n+i.src.length,0);
      if(size>8*1024*1024)return;
      const st=store('readwrite');
      st.put({revision:theme.revision,total,entries,time:Date.now(),size},prefix+theme.id);
      st.transaction.onabort=e=>e.preventDefault();
      prune(st);
    },
    // Read keys and metadata at most once per changed list, never per icon.
    retain(themes){prune(store('readwrite'),new Set(themes.map(t=>prefix+t.id)))}
  };
}
function cachedPreviews(){
  return cachePromise??=openCache(token).catch(()=>undefined);
}
function saveOrder(){
 try{localStorage.setItem(orderKey,JSON.stringify([...themes.children].map(card=>card.dataset.theme)))}catch{}
}
function moveCard(card,target,after){
 if(!target||target===card)return;
 const before=new Map([...themes.children].map(e=>[e,e.getBoundingClientRect()]));
 target[after?'after':'before'](card);
 if(matchMedia('(prefers-reduced-motion:reduce)').matches)return;
 for(const [el,r] of before){
  const now=el.getBoundingClientRect(),dx=r.left-now.left,dy=r.top-now.top;
  if(dx||dy)el.animate([{transform:`translate(${dx}px,${dy}px)`},{transform:'none'}],{duration:180,easing:'ease-out'});
 }
}
function enableSorting(handle,card){
 handle.onkeydown=e=>{
  const down=e.key==='ArrowDown';
  if(!down&&e.key!=='ArrowUp')return;
  e.preventDefault();moveCard(card,down?card.nextElementSibling:card.previousElementSibling,down);handle.focus();saveOrder();
 };
 handle.onpointerdown=e=>{
  if(e.button!==0)return;
  e.preventDefault();const id=e.pointerId;
  handle.setPointerCapture(id);card.classList.add('sorting');
  let x=e.clientX,y=e.clientY,lastTarget=null,frame;
  const track=()=>{
   const edge=44;
   if(y<edge||y>innerHeight-edge)window.scrollBy(0,y<edge?-7:7);
   const target=document.elementFromPoint(x,y)?.closest('#themes > article');
   if(target&&target!==card&&target!==lastTarget){
    const after=Boolean(card.compareDocumentPosition(target)&Node.DOCUMENT_POSITION_FOLLOWING);
    moveCard(card,target,after);handle.setPointerCapture(id);lastTarget=target;
   }else if(target===card)lastTarget=null;
   frame=requestAnimationFrame(track);
  };
  const move=ev=>{if(ev.pointerId===id){x=ev.clientX;y=ev.clientY}};
  const stop=ev=>{if(ev.pointerId!==id)return;cancelAnimationFrame(frame);card.classList.remove('sorting');saveOrder();window.removeEventListener('pointermove',move);window.removeEventListener('pointerup',stop);window.removeEventListener('pointercancel',stop)};
  window.addEventListener('pointermove',move);window.addEventListener('pointerup',stop);window.addEventListener('pointercancel',stop);frame=requestAnimationFrame(track);
 };
}
function actionIcon(button,label,shape){
   button.title=label;button.setAttribute('aria-label',label);
   button.innerHTML='<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round" stroke-linecap="round" aria-hidden="true">'+shape+'</svg>';
  }
const approve=document.querySelector('#approve'), themes=document.querySelector('#themes');
const notice=document.querySelector('#notice'), gaps=document.querySelector('#gaps');
const market=document.querySelector('#marketWindow'), root=document.querySelector('#marketRoot');
const shortCode=code=>code.slice(0,8).toUpperCase();
const disposers=[];
const report=error=>{notice.textContent=error.message};
let token='', paired=false, signature='', pending=null, parentOrigin='*';
let supportsLocal=false, applying=false;
try { token=localStorage.getItem(tokenKey)||''; } catch {}
function announce(message) {
  if (parent!==window) parent.postMessage(message,parentOrigin);
}
async function call(op,data={},signal) {
  const res=await fetch('/picker/'+op,{
    method:'POST', signal, credentials: op==='approve'?'same-origin':'omit',
    headers:{'Content-Type':'application/json', ...(token?{Authorization:'Bearer '+token}:{})},
    body:JSON.stringify(data)
  });
  const result=await res.json();
  if (!res.ok) throw Object.assign(Error(result.error||'需要连接主题工作室'),{status:res.status});
  return result;
}

if (approve) {
  glass(approve.parentElement);
  const code=location.hash.slice(1);
  document.querySelector('#shortCode').textContent=shortCode(code);
  approve.onclick=async()=>{
    const status=document.querySelector('output');
    approve.disabled=true;
    try {
      await call('approve',{code});
      status.textContent='已连接，可以返回 SunPanel。';
      window.close();
    } catch(err) { status.textContent=err.message; approve.disabled=false; }
  };
} else {
  window.addEventListener('message',event=>{
    if (event.source!==parent || parent===window || !event.origin || event.origin==='null') return;
    if (parentOrigin!=='*' && event.origin!==parentOrigin) return;
    parentOrigin=event.origin;
    const data=event.data;
    if (data?.type==='picker-supports-local' && !compact && /^https?:\/\//.test(parentOrigin)) {
      supportsLocal=true;
      if (paired) themes.querySelectorAll('.apply-local').forEach(button=>button.hidden=false);
    }
    if (data?.type==='picker-overview' && data.open===false) document.querySelector('dialog.overview[open]')?.close();
    if (data?.type==='picker-names') document.documentElement.classList.toggle('names',data.show===true);
    if (data?.type==='picker-market' && paired) {
      if (data.open===true) openMarket();
      else market.close();
    }
    if (data?.type==='picker-unpair' && paired) unpair().catch(report);
  });
  market.querySelector('header button').onclick=()=>market.close();
  market.onclose=()=>{
    root.replaceChildren();
    announce({type:'picker-market',open:false});
  };
  const refresh=()=>{
    if (!document.hidden && !applying && !market.open && !document.querySelector('.sorting,dialog.overview[open]')) load().catch(report);
  };
  refresh();
  window.addEventListener('focus',refresh);
  document.addEventListener('visibilitychange',refresh);
  setInterval(refresh,5000);
}

async function openMarket() {
  if (market.open) return;
  document.querySelector('dialog.overview[open]')?.close();
  market.showModal();
  announce({type:'picker-market',open:true});
  try {
    await window.mountMarket(root,{
      request: call,
      onInstalled:()=>load().catch(report),
      onOpen:async id=>{
        market.close();
        try {
          await load();
          const card=[...themes.children].find(c=>c.dataset.theme===String(id));
          card?.scrollIntoView({block:'center'});
          card?.querySelector('.apply')?.focus({preventScroll:true});
        } catch (err) {report(err);}
      }
    });
  } catch (err) {root.textContent=err.message;}
}

function clearCards() {
  for (const dispose of disposers.splice(0)) dispose();
  themes.replaceChildren();
  gaps.replaceChildren();
  signature='';
}
function storeToken(next) {
  if(token && token!==next){
    cachedPreviews().then(db=>db?.retain([])).catch(()=>{});
    cachePromise=undefined;
  }
  token=next;
  try {
    if (next) localStorage.setItem(tokenKey,next);
    else localStorage.removeItem(tokenKey);
  } catch {}
}
async function unpair() {
  paired=false;
  try {await call('unpair');} catch (err) {
    if (err.status!==401) {paired=!!token;throw err;}
  }
  storeToken('');
  location.reload();
}
async function connect() {
  paired=false;
  clearCards();
  announce({type:'picker-ready',paired:false});
  if (compact) {notice.textContent='图标主题'; return;}
  const {code,proof}=await call('pair');
  const section=element('section'), link=element('a','连接主题工作室');
  link.href='/widget-connect#'+code;
  link.target='_blank';
  link.rel='noopener noreferrer';
  section.append(element('p','在工作室核对配对码'),element('strong',shortCode(code)),link);
  themes.append(section);
  disposers.push(glass(section));
  for (;;) {
    await new Promise(resolve=>setTimeout(resolve,1600));
    try {
      const result=await call('exchange',{code,proof});
      if (result.token) {
        storeToken(result.token);
        return renderThemes();
      }
    } catch (err) {
      notice.textContent=err.message;
      link.textContent='重新连接';
      link.onclick=e=>{e.preventDefault();location.reload()};
      return;
    }
  }
}
function load() {
  if (!pending) pending=renderThemes().finally(()=>{pending=null});
  return pending;
}
let coverageChecked=0;
async function renderThemes() {
  if (!token) return connect();
  let result;
  try {result=await call('list');}
  catch (err) {
    if (err.status!==401) throw err;
    storeToken('');
    return connect();
  }
  if (!paired) {
    paired=true;
    announce({type:'picker-ready',paired:true});
  }
  const next=JSON.stringify(result.themes);
  notice.textContent=result.themes.length?'':'暂无主题，打开右上角的主题市场安装';
  if (!compact && (next!==signature || Date.now()-coverageChecked>=60000)) {
    coverageChecked=Date.now();
    try {
      const {missing}=await call('coverage');
      gaps.replaceChildren();
      for (const entry of (missing||[]).slice(0,3)) {
        const link=element('a','补齐 '+entry.name);
        link.href='/#match='+encodeURIComponent(entry.name)+(entry.themes?.length===1?'&theme='+entry.themes[0]:'');
        link.target='_blank';link.rel='noopener noreferrer';
        gaps.append(link);
      }
      if (missing?.length>3) {
        const link=element('a','查看全部 '+missing.length+' 项');
        link.href='/';link.target='_blank';link.rel='noopener noreferrer';
        gaps.append(link);
      }
    } catch (err) {
      gaps.textContent='暂时无法检查缺少的图标';
    }
  }
  if (next===signature) return;
  const gapNodes=[...gaps.childNodes];
  clearCards();
  gaps.append(...gapNodes);
  let order=[];
  try {order=JSON.parse(localStorage.getItem(orderKey)||'[]')} catch {}
  const rank=id=>{const n=order.indexOf(String(id));return n<0?Infinity:n};
  result.themes.sort((a,b)=>rank(a.id)-rank(b.id));
  result.themes.forEach((theme,index)=>renderCard(theme,index<8));
  cachedPreviews().then(db=>db?.retain(result.themes)).catch(()=>{});
  signature=next;
}

function localName(value,max) {
  if (typeof value!=='string' || !value.trim() || value.length>max || value.includes(token) ||
      /[<>\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]|\/\/|(?:data|blob|file):|(?:github_pat_|gh[pousr]_|sk-[\w-]{10,})|(?:api[ _-]?key|password|token|secret)\s*[:=]/i.test(value)) {
    throw Error('请在工作室检查主题和图标名称，移除网址或密钥后重试');
  }
  return value.trim();
}

// A capability message only reveals the button. Never accept a theme ID or
// a request to transfer artwork from the embedding page.
async function shareLocal({id,name,revision},status) {
  const origin=parentOrigin, session=token;
  const active=()=>paired && session && token===session && status.isConnected &&
    supportsLocal && parent!==window && origin!=='*' && parentOrigin===origin;
  if (!active() || !Number.isSafeInteger(id) || id<=0 || typeof revision!=='string' ||
      !/^[a-f0-9]{64}$/.test(revision)) throw Error('无法读取主题，请重新连接');
  const theme={id,name:localName(name,80),revision,items:[]};
  const message={type:'picker-local-theme',theme}, encoder=new TextEncoder();
  let total, bytes=encoder.encode(JSON.stringify(message)).length;
  do {
    const offset=theme.items.length;
    const page=await call('preview',{theme:id,revision,offset});
    if (!active()) return;
    if (!Number.isInteger(page.total) || page.total<1 || page.total>512) throw Error('本机应用支持 1–512 个图标');
    total??=page.total;
    if (page.revision!==revision || page.total!==total || !Array.isArray(page.icons) ||
        page.icons.length!==Math.min(8,total-offset)) throw Error('主题已更新，请刷新后重试');
    for (const {name,src} of page.icons) {
      if (typeof src!=='string' || src.length>393216+22 || !/^data:image\/png;base64,[A-Za-z0-9+/]+={0,2}$/.test(src)) {
        throw Error('预览图标无效，请在工作室重新保存');
      }
      const item={name:localName(name,256),src};
      bytes+=src.length+encoder.encode(JSON.stringify({name:item.name,src:''})).length+(theme.items.length?1:0);
      if (bytes>64*1024*1024) throw Error('主题超过本机应用的 64 MiB 上限');
      theme.items.push(item);
    }
    status.textContent='正在读取图标 '+theme.items.length+' / '+total;
  } while (theme.items.length<total);
  parent.postMessage(message,origin);
  status.textContent='已发送到本机插件';
}

function setApplying(value) {
  applying=value;
  themes.querySelectorAll('.apply,.apply-local').forEach(button=>button.disabled=value);
}

function renderCard(theme,warm) {
  const card=element('article'), icons=element('div'), status=element('output');
  const more=element('button'),apply=element('button'),handle=element('button'),count=element('small');
  actionIcon(more,'查看更多图标','<path d="M3 3h6v6H3zM15 3h6v6h-6zM3 15h6v6H3zM15 15h6v6h-6z"/>');
  actionIcon(apply,'写入 SunPanel','<path d="M20 9a8 8 0 1 0 .2 5M20 3v6h-6"/>');
  actionIcon(handle,'拖动排序','<path d="M12 2v20M2 12h20M9 5l3-3 3 3M9 19l3 3 3-3M5 9l-3 3 3 3m14-6 3 3-3 3"/>');
  handle.className='sort';
  more.setAttribute('aria-haspopup','dialog');
  card.dataset.theme=String(theme.id);
  apply.className='apply';
  icons.className='icons';
  const header=element('header'), title=element('h2',theme.name);
  title.title=theme.name;
  const label=element('div');
  label.className='theme-label';
  label.append(title,count);
  header.append(label);
  if (compact) {
    card.onclick=()=>announce('open-theme-picker');
  } else {
    const local=element('button','本机应用');
    local.className='apply-local';
    local.title='仅在当前浏览器使用这套图标';
    local.hidden=!supportsLocal || !paired;
    local.disabled=apply.disabled=applying;
    local.onclick=async event=>{
      if (!event.isTrusted || applying || !paired || !supportsLocal) return;
      setApplying(true);
      status.textContent='正在读取图标…';
      try {await shareLocal(theme,status);}
      catch (err) {status.textContent=err.message;}
      finally {setApplying(false);}
    };
    header.append(more,handle,local,apply);
    enableSorting(handle,card);
  }
  card.append(header,icons,status);
  themes.append(card);
  // The frame is transparent. The parent already renders its glass surface;
  // generating a displacement canvas per card on every resize adds no detail.
  card.dataset.sunnyGlass='glass';
  let total=Infinity,limit=compact?8:12,visible=false,request,overview,restoring=true;
  const grid=element('div');
  const entries=[];
  const needed=()=>overview?.dialog.open ? total : Math.min(total,limit);
  function update() {
    card.classList.toggle('empty',total===0);
    paintIcons(icons,entries,limit);
    overview?.update(entries,total);
    const number=Number.isFinite(total)?String(total):'';
    if (count.textContent!==number) {
      count.textContent=number;
      count.title=number+' 个图标';
    }
    more.hidden=total===0;
  }
  async function fill() {
    if (restoring || request || entries.length>=needed()) return;
    const active=request=new AbortController();
    try {
      while (card.isConnected && entries.length<needed()) {
        const page=await call('preview',{theme:theme.id,offset:entries.length,compact:true,ifRevision:theme.revision},active.signal);
        if (request!==active) return;
        total=page.total;
        entries.push(...page.icons);
        update();
        if(entries.length>=needed())cachedPreviews().then(db=>{
          if(card.isConnected)db?.put(theme,total,entries);
        }).catch(()=>{});
        if (!page.icons.length) break;
      }
    } catch (err) {
      if (request!==active) return;
      if (overview?.dialog.open) overview.error(err.message);
      else status.textContent=err.message;
    } finally {
      if (request===active) request=null;
    }
  }
  function stop() {
    request?.abort();
    request=null;
  }
  const observer=new IntersectionObserver(entries=>{
    visible=entries.some(e=>e.isIntersecting);
    if (visible) fill();
  },{rootMargin:'140px'});
  observer.observe(card);
  // A blocked storage backend must not delay showing the first row.
  Promise.race([cachedPreviews().then(db=>db?.get(theme)),new Promise(done=>setTimeout(done,120))])
    .catch(()=>undefined).then(row=>{
      if(!card.isConnected)return;
      restoring=false;
      if(row){total=row.total;entries.push(...row.entries);update();}
      if(visible || overview?.dialog.open || warm)fill();
    });
  let columns;
  const resize=new ResizeObserver(([entry])=>{
    const cols=compact?4:Math.max(4,Math.floor((entry.contentRect.width+5)/66));
    if (columns===cols) return;
    columns=cols;
    limit=compact?8:cols*3;
    icons.style.setProperty('--columns',cols);
    update();
    if (visible) fill();
  });
  resize.observe(icons);
  disposers.push(()=>{
    resize.disconnect();observer.disconnect();
    stop();overview?.dialog.close();
  });
  more.onclick=()=>{
    if (overview?.dialog.open) return;
    const next=showOverview(theme.name,grid,()=>{
      if (overview!==next) return;
      overview=null;
      if (entries.length>=needed()) stop();
    });
    overview=next;
    update();
    fill();
  };
  if(!compact){
    card.onclick=event=>{
      if(event.target.closest('button,a,output') || card.classList.contains('sorting') || more.hidden)return;
      more.click();
    };
  }
  apply.onclick=async()=>{
    if (applying) return;
    setApplying(true);
    status.textContent='正在应用…';
    try {
      const result=await call('apply',{theme:theme.id});
      status.textContent='已应用 '+result.applied+' 个图标，刷新 SunPanel 查看';
      if (result.changed) announce('sunny-theme-applied');
    } catch (err) {status.textContent=err.message;}
    finally {setApplying(false);}
  };
}
