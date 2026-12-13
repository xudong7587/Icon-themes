import {enhanceLiquidGlass} from './picker-glass.js';
const glass=e=>enhanceLiquidGlass(e,{variant:'glass'});
const element=(tag,text)=>{const e=document.createElement(tag);if(text)e.textContent=text;return e};
const compact=new URLSearchParams(location.search).has('card');
document.documentElement.classList.toggle('compact',compact);
let fullPanel=false;
function showOverview(name,figures){
 const dialog=element('dialog'),header=element('header'),close=element('button','×'),grid=element('div');
 dialog.className='overview';dialog.setAttribute('aria-label',name+'全部图标');
 close.setAttribute('aria-label','返回主题列表');close.onclick=()=>dialog.close();
 header.append(element('h2',name+' · '+figures.length+' 个图标'),close);
 grid.className='overview-grid';
 for(const figure of figures)grid.append(figure.cloneNode(true));
 dialog.append(header,grid);document.body.append(dialog);dialog.showModal();
 function fit(){
  const gap=4,caption=document.documentElement.classList.contains('names')?14:0;
  let best=0,columns=1;
  for(let n=1;n<=figures.length;n++){
   const rows=Math.ceil(figures.length/n);
   const side=Math.min((grid.clientWidth-gap*(n-1))/n,(grid.clientHeight-gap*(rows-1))/rows-caption);
   if(side>best){best=side;columns=n}
  }
  const size=Math.max(30,Math.floor(best));
  columns=Math.min(columns,Math.max(1,Math.floor((grid.clientWidth+gap)/(size+gap))));
  grid.style.gridTemplateColumns='repeat('+columns+','+size+'px)';
 }
 fit();const resize=new ResizeObserver(fit);resize.observe(grid);
 const names=new MutationObserver(fit);names.observe(document.documentElement,{attributes:true,attributeFilter:['class']});
 dialog.onclose=()=>{resize.disconnect();names.disconnect();dialog.remove()};
}
const profile=/^#[0-9a-f]{32}$/.test(location.hash)?location.hash:'';
const orderKey='sunny-picker-order-v1'+profile;
const tokenKey='sun-picker'+profile;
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
try { token=localStorage.getItem(tokenKey)||''; } catch {}
function announce(message) {
  if (parent!==window) parent.postMessage(message,parentOrigin);
}
async function call(op,data={}) {
  const res=await fetch('/picker/'+op,{
    method:'POST', credentials: op==='approve'?'same-origin':'omit',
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
    if (data?.type==='picker-full') {
      fullPanel=data.full===true;
      if (!fullPanel) document.querySelector('dialog.overview[open]')?.close();
    }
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
    if (!document.hidden && !market.open && !document.querySelector('.sorting')) load().catch(report);
  };
  refresh();
  window.addEventListener('focus',refresh);
  document.addEventListener('visibilitychange',refresh);
  setInterval(refresh,30000);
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
  token=next;
  try {
    if (next) localStorage.setItem(tokenKey,next);
    else localStorage.removeItem(tokenKey);
  } catch {}
}
async function unpair() {
  try {await call('unpair');} catch (err) {if (err.status!==401) throw err;}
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
  if (!compact) {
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
  for (const theme of result.themes) renderCard(theme);
  signature=next;
}

function renderCard(theme) {
  const card=element('article'), icons=element('div'), status=element('output');
  const more=element('button'),apply=element('button'),handle=element('button'),count=element('small');
  actionIcon(more,'查看更多图标','<path d="M3 3h6v6H3zM15 3h6v6h-6zM3 15h6v6H3zM15 15h6v6h-6z"/>');
  actionIcon(apply,'应用主题','<path d="M20 9a8 8 0 1 0 .2 5M20 3v6h-6"/>');
  actionIcon(handle,'拖动排序','<path d="M12 2v20M2 12h20M9 5l3-3 3 3M9 19l3 3 3-3M5 9l-3 3 3 3m14-6 3 3-3 3"/>');
  handle.className='sort';
  card.dataset.theme=String(theme.id);
  apply.className='apply';
  icons.className='icons';
  const header=element('header'), title=element('h2',theme.name);
  title.title=theme.name;
  header.append(title,count);
  if (compact) {
    card.onclick=()=>announce('open-theme-picker');
  } else {
    header.append(more,handle,apply);
    enableSorting(handle,card);
  }
  card.append(header,icons,status);
  themes.append(card);
  disposers.push(glass(card));
  let total=Infinity, limit=compact?8:12, expanded=false, fetching;
  const tiles=[];
  function update() {
    const visible=expanded?total:limit;
    for (let i=0;i<tiles.length;i++) tiles[i].hidden=i>=visible;
    count.textContent=Number.isFinite(total)?String(total):'';
    more.hidden=total<=limit && !(fullPanel && total);
    more.setAttribute('aria-expanded',String(expanded));
    more.title=expanded?'收起图标':'查看更多图标';
    more.setAttribute('aria-label',more.title);
  }
  async function fill() {
    if (fetching) return fetching;
    const run=async()=>{
      while (card.isConnected && tiles.length<Math.min(total,expanded?Infinity:limit)) {
        const page=await call('preview',{theme:theme.id,offset:tiles.length});
        total=page.total;
        for (const entry of page.icons) {
          const img=element('img');
          img.alt=entry.name;img.title=entry.name;
          if (entry.src) img.src=entry.src;
          const tile=element('figure');
          tile.append(img,element('figcaption',entry.name));
          icons.append(tile);tiles.push(tile);
        }
        update();
        if (!page.icons.length) break;
      }
    };
    fetching=run().finally(()=>{fetching=null});
    return fetching;
  }
  let visible=false;
  const observer=new IntersectionObserver(entries=>{
    visible=entries.some(e=>e.isIntersecting);
    if (visible) fill().catch(err=>status.textContent=err.message);
  },{rootMargin:'220px'});
  observer.observe(card);
  const resize=new ResizeObserver(([entry])=>{
    const cols=compact?4:Math.max(4,Math.floor((entry.contentRect.width+5)/66));
    limit=compact?8:cols*3;
    icons.style.setProperty('--columns',cols);
    update();
    if (visible) fill().catch(err=>status.textContent=err.message);
  });
  resize.observe(icons);
  disposers.push(()=>{resize.disconnect();observer.disconnect()});
  more.onclick=async()=>{
    more.disabled=true;
    try {
      expanded=fullPanel || !expanded;
      await fill();
      if (fullPanel) {
        showOverview(theme.name,tiles);
        expanded=false;
      }
    } catch (err) {status.textContent=err.message; expanded=false;}
    finally {more.disabled=false;update();}
  };
  apply.onclick=async()=>{
    const buttons=themes.querySelectorAll('.apply');
    buttons.forEach(b=>b.disabled=true);
    status.textContent='正在应用…';
    try {
      const result=await call('apply',{theme:theme.id});
      status.textContent='已应用 '+result.applied+' 个图标，刷新 SunPanel 查看';
      if (result.changed) announce('sunny-theme-applied');
    } catch (err) {status.textContent=err.message;}
    finally {buttons.forEach(b=>b.disabled=false);}
  };
}
