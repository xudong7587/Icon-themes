import {libraryImage,requestPreview,requestProject} from './default-library.js';
import {html,nothing} from 'lit';
import {cache} from 'lit/directives/cache.js';
import {repeat} from 'lit/directives/repeat.js';
import * as icons from './icons.js';
import {quota,slowDown} from './transfer-guard.js';
import {guard} from 'lit/directives/guard.js';
import {themes,appliedTheme,changeTheme,unmatchedCards,projectAliases} from './local-theme.js';
import {matchView,toggleMatches} from './chooser.js';
import {enabled,download,example,registry} from './community.js';
import {distinctThemes} from './studio-catalog.js';
import {rankIcons} from './recommend.js';

const fold = t => t.normalize('NFKC').toLowerCase().trim().replace(/[\s._·‐‑–—-]/gu,'');
const previewLimit=24;
let previewRoot;
const board=(src,alt)=>html`<img class="market-board" src=${src} alt=${alt} decoding="async">`;
const previews=new Map(),recent=new Map(),thumbs=new WeakMap();
// Generate small WebP samples from the local primary once, without adding
// a second copy to the ZIP or needing a server when the dashboard opens.
function small(item,img,replace=true){
  try{
    const canvas=document.createElement('canvas');
    canvas.width=canvas.height=64;
    canvas.getContext('2d').drawImage(img,0,0,64,64);
    const thumb=canvas.toDataURL('image/webp',.76);
    if(thumb.startsWith('data:image/webp;base64,')){
      thumbs.set(item,thumb);
      if(replace)img.src=thumb;
    }
  }catch{ /* Fall back to the packaged 256px artwork. */ }
}
function imageFor(item) {
  const img=new Image(256,256);
  img.decoding='async';
  img.draggable=false;
  img.alt=item.name;
  return img;
}
// Retain only local preview rows and the last open built-in theme.
// Preload in small batches so the navigation page's own icons load first.
export function warmPreviews(asset) {
  const root=asset('icon.png');
  if (root===previewRoot || navigator.connection?.saveData) return;
  previewRoot=root;
  previews.clear();recent.clear();
  const queue=themes.flatMap(t=>t.items.slice(0,previewLimit));
  for (const item of queue) previews.set(item,imageFor(item));
  function next() {
    if (previewRoot!==root) return;
    const item=queue.shift();
    if (!item) return;
    const img=previews.get(item);
    if(!img || img.hasAttribute('src'))return next();
    img.fetchPriority='low';
    img.onload=img.onerror=()=>{
      img.onload=img.onerror=null;
      if(img.naturalWidth && !item.thumb && !libraryImage(item.file))small(item,img);
      if (!img.naturalWidth && previews.get(item)===img) previews.delete(item);
      next();
    };
    img.src=libraryImage(item.file,true) || asset(item.file);
  }
  for(let i=0;i<4;i++)next();
}
// Borrow the actual image node. A new <img> can trigger another request when
// the host disables its HTTP cache. Never move nodes between open panels.
function builtinImage(panel,theme,item,src,preview) {
  if (!preview && panel.lastTheme!==theme){
    panel.lastTheme=theme;
    panel.detailIcons=new Map();
  }
  const icons=preview?(panel.previewIcons??=new Map()):panel.detailIcons;
  if (icons.has(item)) return icons.get(item);
  const pool=preview?previews:recent;
  const img=pool.get(item)||imageFor(item);
  pool.delete(item);
  if(!preview && !item.thumb && !item.owner && !thumbs.has(item) && !libraryImage(item.file))
    img.addEventListener('load',()=>small(item,img,false),{once:true});
  if (img.getAttribute('src')!==src) img.src=src;
  icons.set(item,img);
  return img;
}
export function releaseIcons(panel) {
  if(panel.detailIcons)recent.clear();
  for(const [icons,pool] of [[panel.previewIcons,previews],[panel.detailIcons,recent]]){
    for(const [item,img] of icons||[]){
      img.remove();
      if(img.naturalWidth && !item.owner)pool.set(item,img);
    }
  }
}
async function choose(panel,theme) {
  panel.busy=panel.match=undefined;
  panel.localError='';
  try {await changeTheme(theme?.id||'',panel.cache,theme,true,panel.inventory)}
  catch(e){panel.localError=e.message}
  if(!panel.destroyed)panel.draw();
}

export function themeControls(panel) {
  if(!appliedTheme())return nothing;
  return html`<div class="theme-controls">
    ${unmatchedCards().length?html`<button type="button" @click=${()=>{
      panel.settings=false;
      toggleMatches(panel,true);
    }}>${icons.match}调整匹配</button>`:nothing}
    <button type="button" @click=${async()=>{
      panel.settings=false;
      await choose(panel);
    }}>${icons.undo}恢复原图</button>
  </div>`;
}

function downloadCount(entry) {
  const n=entry?.downloads;
  if(!Number.isSafeInteger(n) || n<0)return nothing;
  const label='下载 '+n+' 次';
  return html`<span class="download-count" role="img" aria-label=${label} title=${label}>${icons.download}${n}</span>`;
}

export function gallery(panel) {
  const selected = appliedTheme();
  const isSelected=t=>(selected?.base||selected?.id)===t.id && selected.entry?.version===t.entry?.version && selected.entry?.sha256===t.entry?.sha256;
  const inventory=panel.inventory?.shelf() || [];
  const local=panel.market?themes:panel.order.list(themes);
  const creator=panel.market && panel.author?.creator;
  const entries=creator?panel.community.filter(t=>t.creator.id===creator.id):panel.market?[...themes.filter(t=>t.items.some(i=>!i.thumb)),...(panel.community||[])]:distinctThemes([
    ...local.map(t=>{
      const version=inventory.find(r=>r.base===t.id);
      return version?{...t,themeCode:version.themeCode,items:version.ready?version.items:t.items}:t;
    }),
    ...panel.downloads.entries(selected),
    ...inventory.filter(t=>!t.base).map(t=>!t.ready && selected?.id===t.id && selected.revision===t.revision && selected.items.length
      ? {...t,ready:true,items:selected.items} : t)
  ].filter(t=>t.installedRow || t.remote || t.items.some(i=>!i.thumb)),selected?.base||selected?.id,panel.detail?.id,t=>panel.inventory?.failed(t));
  const query=fold(panel.query || '');
  const update=(name,value)=>{
    panel[name]=value;panel.draw();
    const body=panel.root.querySelector('.books');
    if (body) body.scrollTop=0;
  };
  const detail=panel.review || (panel.detail?.entry?panel.detail:entries.find(t=>t.id===panel.detail?.id));
  if(detail && !detail.entry && !detail.remote){
    void requestPreview(detail.id);
    // The view may open while the paired manifest is still loading.
    const overlay=inventory.find(r=>r.base===detail.id && !r.ready);
    if(overlay && !panel.inventory.failed(overlay))void panel.inventory.materialize(overlay);
  }
  const open=async (t,apply=false)=>{
    if(panel.busy)return;
    panel.localError='';
    if(t.remote && !t.ready){
      const reader=panel.inventory,job={id:t.id};
      panel.busy=job;
      panel.draw();
      t=await reader.materialize(t);
      if(panel.destroyed || panel.busy!==job)return;
      panel.busy=undefined;
      if(reader!==panel.inventory || !t){
        panel.localError='工作室主题已变化或图标读取失败，请重新选择';
        panel.draw();
        return;
      }
    }
    if(t.installedRow){
      const job=panel.busy={id:t.id};
      panel.draw();
      try{t=await panel.downloads.load(t.installedRow)}
      catch{panel.localError='未能读取已下载的图包，请重试';t=undefined}
      if(panel.destroyed || panel.busy!==job)return;
      panel.busy=undefined;
      if(!t || panel.market){panel.draw();return}
    }
    if(t.entry && !t.saved){
      const job={id:t.id};
      panel.busy=job;
      panel.draw();
      try{
        const installed=apply && await panel.downloads.find(t);
        if(!apply)t=await example(t,panel.network,panel.cache);
        else if(installed)t=await panel.downloads.load(installed);
        else{
          t=isSelected(t)?selected:await download(t,panel.network,panel.cache);
          panel.syncWarning='';
          if(t && !await panel.downloads.remember(t))panel.syncWarning='图包已在本机保存，暂未同步到 Sun-Panel';
        }
      }catch(error){
        if(!panel.destroyed && panel.busy===job){
          panel.localError=[quota,slowDown].includes(error.message)?error.message:'主题暂不可用，原图标已保留';
          panel.busy=undefined;
          panel.draw();
        }
        return;
      }
      if(panel.destroyed || panel.busy!==job || !panel.market)return;
      panel.busy=undefined;
      if(!t){panel.draw();return}
    }
    return apply?choose(panel,t):panel.inspect(t);
  };
  const pieces=(theme,items,preview=false)=>html`
    <div class="pieces ${preview?'compact':''}" ?data-labels=${panel.names}>
      ${items.map(i=>{
        const src=i.src || i.thumb || libraryImage(i.file,preview) || preview && thumbs.get(i) || panel.asset(i.file);
        const image=i.file && !i.src && (!preview || !panel.market)
          ? builtinImage(panel,theme,i,src,preview)
          : html`<img src=${src} alt=${i.name} width="256" height="256" loading=${preview?'lazy':'eager'} decoding="async" draggable="false">`;
        const tile=html`${image}
          ${panel.names ? html`<span>${i.name}</span>` : nothing}`;
        return preview || theme.entry && !theme.saved ? html`<div title=${i.name}>${tile}</div>`
          : html`<a href=${src} download=${theme.name+'-'+i.key+(i.src?.startsWith('data:image/png')?'.png':'.webp')}
              @click=${async event=>{
                if(!i.thumb)return;
                event.preventDefault();
                const name=event.currentTarget.download;
                await requestProject(i.key);
                const full=libraryImage(i.file);
                if(!full){panel.localError='图标暂不可用，请稍后再试';panel.draw();return}
                const link=document.createElement('a');
                link.download=name;link.href=full;link.click();
              }} title=${'下载 '+i.name}>${tile}</a>`;
      })}
    </div>`;
  const action=t=>html`<button class="use" aria-label=${'应用 '+t.name}
    title=${isSelected(t)?'使用中':'应用主题'} aria-pressed=${String(isSelected(t))}
    ?disabled=${isSelected(t)||!!panel.busy} @click=${()=>open(t,true)}>${isSelected(t)?icons.check:icons.apply}</button>`;
  const tools=t=>html`
    <button title="查看更多图标" aria-label=${'查看更多图标 '+t.name} aria-haspopup="dialog" @click=${()=>open(t)}>${icons.grid}</button>
    <button class="sort" title="拖动排序" aria-label=${'拖动排序 '+t.name}
      aria-keyshortcuts="ArrowUp ArrowDown ArrowLeft ArrowRight Home End"
      @pointerdown=${e=>panel.order.start(e,t)} @keydown=${e=>panel.order.key(e,t)}
      @click=${e=>e.stopPropagation()}>${icons.move}</button>`;
  const visible=[];
  // Snapshot bound titles once per search, not on each keystroke or for each
  // theme in the market. Browsing must not suggest unrelated alternatives.
  if(!query)panel.projects=undefined;
  else panel.projects??=projectAliases();
  for(const t of detail?[detail]:entries){
    if(!detail && panel.category && panel.category!==t.category)continue;
    const matches=!query || [t.name,t.author,t.category,t.creator?.repo].some(s=>s && fold(s).includes(query))
      ? t.items : rankIcons(t.items,panel.query,registry,panel.projects,{suggest:false}).map(hit=>hit.item);
    if(matches.length || t===detail || t.installedRow || t.remote && !t.ready && (!query || fold(t.name).includes(query)))visible.push({t,matches});
  }
  const status=panel.localError || (panel.busy?'正在下载并校验主题':panel.syncWarning);
  const profile=creator && !detail;
  return html`<div class="library" ?data-market=${panel.market && !detail} ?data-author=${profile}
    aria-label=${detail?.name || creator?.name || (panel.market?'主题市场':'内置主题')}>
    ${detail || panel.market ? html`<div class="lead">
      <div class="lead-title">
        ${detail || profile?html`<button class="back" @click=${()=>detail?panel.inspect():panel.visitAuthor()}>‹ 返回</button>`:nothing}
        <h2>${detail?.name || creator?.name || '主题市场'}</h2>
        <small>${detail?detail.entry?.count??detail.items.length:profile?entries.length+' 套主题':entries.length}</small>
        ${detail&&!panel.review?action(detail):nothing}
        ${enabled && panel.market && !detail && !profile ? html`<button ?disabled=${panel.refreshing||!!panel.busy}
          @click=${panel.refreshMarket}>${panel.refreshing?'更新中':'刷新市场'}</button>`:nothing}
        ${panel.review?themeControls(panel):nothing}
      </div>
      <div class="filter">
        ${detail || profile?nothing:html`<div role="group" aria-label="分类">
          ${['',...new Set(entries.map(t=>t.category))].map(c=>html`<button aria-pressed=${String(c===(panel.category||''))} @click=${()=>update('category',c)}>${c||'全部'}</button>`)}
        </div>`}
        ${detail?.sheet?nothing:html`<input type="search" aria-label="搜索主题或应用" placeholder="搜索主题、项目名或功能" .value=${panel.query||''}
          @input=${e=>update('query',e.currentTarget.value)}>`}
      </div>
    </div>`:nothing}
    ${status?html`<aside role="status">${status}</aside>`:nothing}
    <div class="books" tabindex="0">
      ${profile?html`<div class="creator-info">
        ${creator.avatar?html`<img width="48" height="48" alt="" src=${creator.avatar}>`:nothing}
        <span>ID ${creator.id}</span>
      </div>`:nothing}
      ${detail?.entry?.description?html`<p class="creator-info">${detail.entry.description}</p>`:nothing}
      ${matchView(panel)}
      ${cache(detail ? html`${detail.sheet && !query ? board(detail.sheet,'48 枚必备图标总览') : guard([detail.items,query,panel.names],()=>pieces(detail,visible[0].matches))}` :
        html`<div class="shelves">${repeat(visible,({t})=>t.id,({t,matches})=>html`
          <article data-theme=${t.id}
            data-installed-preview=${t.installedRow && !t.failed?t.installedRow.sha:nothing}
            ?data-studio-preview=${!!t.remote && !t.ready && !panel.inventory.failed(t)} ?data-selected=${isSelected(t)} data-preview=${t.entry?t.id:nothing}
            @click=${e=>{if(!e.target.closest('button'))open(t)}}>
            <div class="book-title"><button class="title" @click=${()=>open(t)}><span>${t.name}</span>
              ${panel.market || t.remote && !t.ready?nothing:html`<small title=${(t.count||t.items.length)+' 个图标'}>${t.count||t.items.length}</small>`}</button>
              ${panel.market && !creator && t.creator?html`
                <button class="creator-link" data-theme=${t.id} title=${t.creator.name+' · @'+t.creator.id}
                  ?disabled=${!!panel.busy || panel.refreshing} @click=${()=>panel.visitAuthor(t)}><span>${t.creator.name}</span></button>`:nothing}
              ${panel.market?downloadCount(t.entry):nothing}
              ${panel.market || t.remote || t.entry || t.installedRow?nothing:tools(t)}${action(t)}</div>
            <button class="sample" data-theme=${t.id} aria-label=${'预览 '+t.name} @click=${()=>open(t)}>
              ${t.remote && !t.ready ? html`<span>${panel.inventory.failed(t)?'图标读取失败，点击重试':'正在加载工作室预览…'}</span>`
                : t.installedRow ? html`<span>${t.failed?'图包读取失败，点击重试':'正在加载图标…'}</span>`
                : !panel.market && t.saved ? pieces(t,matches.slice(0,previewLimit),true)
                : t.cover ? board(t.cover,t.name+' 预览')
                : t.entry ? (t.samples ? pieces(t,t.samples,true) : html`<span>${t.failed?'预览不可用':'载入预览…'}</span>`)
                : pieces(t,matches.slice(0,panel.market ? 4 : previewLimit),true)}
            </button>
          </article>`)}</div>`)}
      ${(!detail&&!visible.length)||(detail&&!visible.find(v=>v.t===detail).matches.length)
        ?html`<div class="empty">未找到对应图标<button @click=${()=>{panel.category='';update('query','')}}>清除筛选</button></div>` : nothing}
    </div></div>`;
}
