import {html,nothing} from 'lit';
import {themes,appliedTheme,changeTheme,countPainted} from './local-theme.js';
import {enabled,download} from './community.js';

const fold = t => t.normalize('NFKC').toLowerCase().trim().replace(/[\s._·‐‑–—-]/gu,'');
export function gallery(panel) {
  const selected = appliedTheme();
  const isSelected=t=>selected?.id===t.id && selected.entry?.sha256===t.entry?.sha256;
  const entries=panel.market?[...themes,...(panel.community||[])]:themes;
  const categories=['',...new Set(entries.map(t=>t.category))];
  const count=countPainted();
  const query=fold(panel.query || '');
  const choose=async theme=>{
    panel.busy=undefined;
    panel.localError='';
    try { await changeTheme(theme?.id||'',panel.cache,theme); }
    catch(e) {panel.localError=e.message;}
    if (!panel.destroyed) panel.draw();
  };
  const update=(name,value)=>{
    panel[name]=value;panel.draw();
    const body=panel.root.querySelector('.books');
    if (body) body.scrollTop=0;
  };
  const detail=panel.detail;
  const inspect=t=>{
    panel.detail=t;
    panel.draw();
    panel.root.querySelector('.books').scrollTop=0;
    panel.root.querySelector(t?'.back':'.filter input')?.focus();
  };
  const open=async (t,apply=false)=>{
    if(panel.busy)return;
    panel.localError='';
    if(t.entry && !t.saved){
      const job={id:t.id};
      panel.busy=job;
      panel.draw();
      try{
        t=isSelected(t)?selected:await download(t,panel.network);
      }catch{
        if(!panel.destroyed && panel.busy===job){
          panel.localError='主题无法下载或未通过校验，原图标已保留';
          panel.busy=undefined;
          panel.draw();
        }
        return;
      }
      if(panel.destroyed || panel.busy!==job || !panel.market)return;
      panel.busy=undefined;
    }
    return apply?choose(t):inspect(t);
  };
  const pieces=(theme,items,preview=false)=>html`
    <div class="pieces ${preview?'compact':''}" ?data-labels=${panel.names || !preview}>
      ${items.map(i=>{
        const src=i.src || panel.asset(i.file);
        const tile=html`<img src=${src} alt=${i.name} loading="lazy" decoding="async" draggable="false">
          ${panel.names || !preview ? html`<span>${i.name}</span>` : nothing}`;
        return preview ? html`<div title=${i.name}>${tile}</div>`
          : html`<a href=${src} download=${theme.name+'-'+i.key+(i.src?'.png':'.webp')} title=${'下载 '+i.name}>${tile}</a>`;
      })}
    </div>`;
  const action=t=>html`<button class="use" aria-label=${'应用 '+t.name}
    ?disabled=${isSelected(t)||!!panel.busy} @click=${()=>open(t,true)}>${isSelected(t)?'使用中':panel.busy?.id===t.id?'下载中':'应用'}</button>`;
  const visible=[];
  for(const t of detail?[detail]:entries){
    if(!detail && panel.category && panel.category!==t.category)continue;
    const matches=!query || [t.name,t.author,t.category].some(s=>fold(s).includes(query))
      ? t.items : t.items.filter(i=>[i.key,i.name,...i.aliases].some(s=>fold(s).includes(query)));
    if(matches.length || t===detail)visible.push({t,matches});
  }
  return html`<div class="library" ?data-market=${panel.market && !detail}>
    <div class="lead">
      <div class="lead-title">${detail ? html`<button class="back" @click=${()=>inspect()}>‹ 返回</button>` : nothing}
        <h2>${detail?.name || (panel.market?'主题市场':'内置主题')}</h2>
        ${detail ? action(detail) : html`<small>${entries.length} 套</small>`}
        ${enabled && panel.market && !detail ? html`<button ?disabled=${panel.refreshing||!!panel.busy}
          @click=${panel.refreshMarket}>${panel.refreshing?'更新中':'刷新市场'}</button>`:nothing}
      </div>
      <div class="hint" role="status">
        <span>${panel.localError || (panel.busy?'正在下载并校验主题':selected
          ? selected.name+' · '+(count?'已替换 '+count+' 个图标':'当前页面未匹配，检查卡片名称')+' · 仅本浏览器'
          : '按导航卡片名称匹配，仅在本浏览器生效。')}</span>
        ${selected?html`<button @click=${()=>choose()}>恢复原图</button>`:nothing}
      </div>
      <div class="filter" ?hidden=${!detail&&!panel.market}>
        ${detail?html`<small>${detail.author} · ${detail.category} · ${detail.items.length} 枚 · 点击图标下载</small>` : html`<div role="group" aria-label="分类">
          ${categories.map(c=>html`<button aria-pressed=${String(c===(panel.category||''))} @click=${()=>update('category',c)}>${c||'全部'}</button>`)}
        </div>`}
        <input type="search" aria-label="搜索主题或应用" placeholder="搜索主题或应用" .value=${panel.query||''}
          @input=${e=>update('query',e.currentTarget.value)}>
      </div>
    </div>
    <div class="books" tabindex="0">
      ${detail ? pieces(detail,visible.find(v=>v.t===detail).matches) :
        html`<div class="shelves">${visible.map(({t,matches})=>html`
          <article ?data-selected=${isSelected(t)} data-preview=${t.entry?t.id:nothing}>
            <div class="book-title"><button class="title" @click=${()=>open(t)}>${t.name}
              ${panel.market?nothing:html`<small>${t.items.length} 枚 ›</small>`}</button>${action(t)}</div>
            <button class="sample" aria-label=${'预览 '+t.name} @click=${()=>open(t)}>
              ${t.entry ? (t.samples ? pieces(t,t.samples,true) : html`<span>${t.failed?'预览不可用':'载入预览…'}</span>`)
                : pieces(t,matches.slice(0,panel.market ? 4 : 24),true)}
            </button>
          </article>`)}</div>`}
      ${(!detail&&!visible.length)||(detail&&!visible.find(v=>v.t===detail).matches.length)
        ?html`<div class="empty">未找到对应图标<button @click=${()=>{panel.category='';update('query','')}}>清除筛选</button></div>` : nothing}
    </div></div>`;
}
