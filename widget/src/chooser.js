import {html,render,nothing} from 'lit';
import {rankIcons,lookupService} from './recommend.js';
import {registry} from './community.js';
import {themes,appliedTheme,unmatchedCards,chooseIcon,dismissMatches} from './local-theme.js';
import {close as closeIcon,icon} from './icons.js';
import styles from './chooser.css?inline';

const installURL='https://github.com/xudong7587/Icon-themes#从源码安装';
const searchIcon=icon('M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0M15 15l6 6');
const copyIcon=icon('M9 8h11v13H9zM5 16H3V3h11v2');
// Short, single-image directions for public designs. Never expose a Studio
// draft, editor settings or an author's private generation prompt.
const directions={
  'sun-original':'项目原标。保持项目原有标识的轮廓、比例、负空间和品牌原色，居中留白，不加底板、徽章或光效。',
  'sun-ios4':'iOS 4 复古拟物。让实物的机身或外壳构成圆角正方形，材质有细微纹理，左上柔光、精细倒角和短接触阴影。只在物件本来有标记的位置嵌入一枚同材质小徽记。',
  'sun-frosted':'磨砂玻璃材质。用有厚度的半透圆角玻璃外壳包裹一件色彩清晰的实物，通过折射与遮挡表现层次。外壳保留留白，光线柔和。',
  'sun-luminous':'光感玻璃。正视圆角方形玻璃面板，中央主图形如透光树脂，品牌原色从底缘透出，轮廓与负空间清楚，高光克制。',
  'sun-macos':'macOS Dock 风格。圆角方形底板，细腻柔光，品牌主图形以薄浮雕嵌入，轻微边缘高光与短阴影。保持原标志的轮廓、比例和负空间。',
  'sun-neumorphic':'新拟态风格。圆角方形底板搭配半透明磨砂材质，用浅浮雕与内凹阴影表现一个简洁主图形，光影干净。',
  'sun-skeuomorphic':'精致写实拟物。用一件最能表达功能的实物作主体，表现材质纹理、结构与自然接触阴影。让品牌配色融入物件本身。'
};
function singlePrompt(theme,name,query) {
  const purpose=query.trim() || lookupService(registry,name)?.tags.slice(0,3).join('、');
  const style=directions[theme.id] || '参照「'+theme.name+'」的现有图标，保持其视角、轮廓、用色、材质和光照一致。';
  return '为「'+(name||'我的应用')+'」设计一枚应用图标。'+(purpose?'主要功能或关键词为「'+purpose+'」。':'')+
    style+'正面居中，画布 1:1，背景透明，导出 256 × 256 PNG。只画一个清晰主体，在合适的位置融入原 Logo 元素和品牌色。不要文字、水印、附加角标、悬浮按钮或多张拼图。';
}
const allExamples=['音乐播放器','搜索','视频播放器','数据库管理','网络服务'];
const imageURL=(item,asset)=>item.src || new URL(asset(item.file),location.href).href;
const tagsFor=item=>registry.get(item.key)?.tags || item.tags || [];
const stateFor=(theme,name)=>({theme,name,query:'',more:false,copy:'',message:'',fallback:''});

// One picker for the local theme and the native Sun-Panel icon editor.
// Results are computed entirely from the theme's own inventory.
function results(state,asset,draw,pick,editor=false) {
  const {theme,name,query}=state;
  const update=value=>{
    Object.assign(state,{query:value,more:false,copy:'',fallback:'',message:''});
    draw();
  };
  const tags=new Set(theme.items.flatMap(tagsFor));
  const examples=allExamples.filter(s=>tags.has(s));
  if(examples.length<3)for(const tag of tags) {
    if(examples.length===5)break;
    if(/^[\u3400-\u9fff]{2,6}$/.test(tag)&&!examples.includes(tag))examples.push(tag);
  }
  const searching=!!query.trim();
  const selected=editor && !searching && state.chosen && theme.items.find(item=>item.key===state.chosen);
  const inventory=selected?theme.items.filter(item=>item!==selected):theme.items;
  const ranked=rankIcons(inventory,query.trim()||name,registry);
  const matches=ranked.filter(row=>row.exact);
  const others=ranked.filter(row=>!row.exact);
  const hits=new Set(ranked.map(row=>row.item));
  const unranked=inventory.filter(item=>!hits.has(item));
  const total=6;
  const empty=!ranked.length;
  const tiles=(label,rows)=>rows.length?html`
    <h4>${label}</h4>
    <div class=${editor && searching && ranked.length<=3?'pick-grid few':'pick-grid'}>${rows.map(({item,reason})=>{
      const tag=reason || tagsFor(item)[0];
      return html`<button type="button" class="pick-tile" aria-label=${'选用 '+item.name}
        aria-pressed=${String(state.chosen===item.key)}
        title=${[item.name,...tagsFor(item)].join(' · ')} ?disabled=${state.busy}
        @click=${()=>pick(item)}>
        <img alt="" src=${imageURL(item,asset)} loading="lazy" decoding="async" draggable="false">
        <strong>${item.name}</strong><small>${tag}</small>
      </button>`;
    })}</div>`:nothing;
  const copy=async()=>{
    const value=singlePrompt(theme,name,query);
    try{
      await navigator.clipboard.writeText(value);
      state.copy='已复制提示词';
    }catch{
      state.fallback=value;
      state.copy='请选中并复制';
    }
    draw();
  };
  const showAll=editor||state.more;
  return html`
    <div class="pick-search">
      ${searchIcon}
      <input aria-label="按功能或名称推荐图标" placeholder="搜索名称、别名或功能" maxlength="96" type="text"
        autocomplete="off" .value=${query} @input=${e=>update(e.target.value)}
        @keydown=${e=>{
          if(editor && e.key==='Enter' && !e.isComposing && searching && ranked.length){
            e.preventDefault();pick(ranked[0].item);
          }
        }}>
      ${query?html`<button type="button" aria-label="清空关键词" @click=${e=>{
        e.currentTarget.previousElementSibling.focus();update('');
      }}>${closeIcon}</button>`:nothing}
    </div>
    <div class="pick-examples" aria-label="常用关键词">${examples.map(word=>html`
      <button type="button" aria-pressed=${String(query===word)} @click=${()=>update(word)}>${word}</button>`)}</div>
    <div class="pick-links">
      <a target="_blank" rel="noopener noreferrer" href=${installURL}>不想凑合？安装 Docker 自己设计 ↗</a>
      <button type="button" @click=${copy}>${copyIcon}${state.copy||'复制提示词'}</button>
    </div>
    ${state.fallback?html`<textarea readonly rows="4" aria-label="单枚图标提示词" @focus=${e=>e.target.select()} .value=${state.fallback}></textarea>`:nothing}
    ${state.message?html`<div class="pick-message" role="status">${state.message}</div>`:nothing}
    <div class="pick-results">
      ${empty && searching?html`<div class="pick-note" role="status">${editor?'没有找到相关图标，换个关键词或清空搜索。':'没有找到相关图标，换个关键词或从下方挑选。'}</div>`:nothing}
      ${selected?tiles('当前选择',[{item:selected}]):nothing}
      ${tiles('本主题匹配',matches)}
      ${tiles(!query.trim()&&!name?'全部图标':matches.length?'其他推荐':'推荐图标',showAll?others:others.slice(0,total))}
      ${editor && searching?nothing:tiles(ranked.length?'其余图标':'本主题图标',(showAll?unranked:empty?unranked.slice(0,total):[]).map(item=>({item})))}
      ${!editor && (unranked.length+others.length>total || (!empty && unranked.length))?
        html`<button type="button" class="pick-expand" @click=${()=>{state.more=!state.more;draw()}}>${state.more?'收起图标':'浏览全部 '+theme.items.length+' 枚'}</button>`:nothing}
    </div>`;
}

function openTarget(panel,theme,target) {
  panel.match={...stateFor(theme,target.name),id:target.id};
}
export function toggleMatches(panel,show) {
  const cards=unmatchedCards();
  const target=cards.find(c=>!c.key)||cards[0];
  if(show&&target)openTarget(panel,appliedTheme(),target);
  else panel.match=undefined;
  panel.draw();
  const books=panel.root.querySelector('.books');
  if(books)books.scrollTop=0;
  if(show && !matchMedia('(pointer:coarse)').matches)panel.root.querySelector('.pick-search input')?.focus({preventScroll:true});
}
export function matchView(panel) {
  const theme=appliedTheme(), cards=unmatchedCards();
  if(!panel.match || panel.match.theme!==theme || !theme || !cards.length)return nothing;
  const waiting=cards.filter(c=>!c.key);
  let target=cards.find(c=>c.id===panel.match.id);
  if(!target){
    target=waiting[0]||cards[0];
    openTarget(panel,theme,target);
  }
  const state=panel.match;
  state.chosen=target.key;
  const draw=()=>{if(!panel.destroyed)panel.draw()};
  const close=async()=>{
    toggleMatches(panel,false);
    try{await dismissMatches(panel.cache)}
    catch(e){panel.localError=e.message;draw()}
  };
  const pick=async item=>{
    if(state.busy)return;
    state.busy=true;
    panel.localError='';
    try{
      await chooseIcon(theme,target.id,item?.key,panel.cache);
      if(panel.destroyed || panel.match!==state)return;
      panel.matchNotice=item?'已为「'+target.name+'」选用 '+item.name:'已撤销「'+target.name+'」的匹配';
      const next=unmatchedCards().find(c=>!c.key);
      if(item && !next)panel.match=undefined;
      else if(next)openTarget(panel,theme,next);
    }catch(e){panel.localError=e.message}
    finally{
      state.busy=false;draw();
      if(!panel.destroyed){
        const books=panel.root.querySelector('.books');
        if(books)books.scrollTop=0;
        if(!matchMedia('(pointer:coarse)').matches)panel.root.querySelector('.pick-search input, .match-toggle:not([aria-expanded=true])')?.focus({preventScroll:true});
      }
    }
  };
  const choice=theme.items.find(i=>i.key===target.key);
  return html`<div class="pick-box assist" role="region" aria-label="匹配替代图标">
    <div class="pick-heading">
      <h3>${waiting.length?'还有 '+waiting.length+' 个图标未匹配':'调整图标匹配'}</h3>
      <button type="button" @click=${close}>${waiting.length?'稍后':'完成'}</button>
    </div>
    <div class="pick-target">
      <label>导航卡片</label>
      <select aria-label="选择待匹配卡片" @change=${e=>{
        openTarget(panel,theme,cards[e.target.selectedIndex]);draw();
      }}>${cards.map(c=>html`<option .selected=${c.id===state.id}>${c.name}${c.group?' · '+c.group:''}${c.count>1?' × '+c.count:''}${c.key?' ✓':''}</option>`)}</select>
      ${choice?html`<button type="button" aria-label="撤销此项匹配" @click=${()=>pick()}>撤销 ${choice.name}</button>`:nothing}
    </div>
    ${results(state,panel.asset,draw,pick)}
  </div>`;
}

export function openEditorPicker({name,anchor,onSelect,binding},asset) {
  const current=appliedTheme();
  const available=current?[current,...themes.filter(t=>t!==current)]:themes;
  const mount=document.createElement('div');
  (anchor.closest('.n-modal')||document.body).append(mount);
  const root=mount.attachShadow({mode:'open'});
  const modal=document.createElement('dialog');
  modal.setAttribute('aria-label','从 Icon-themes 获取');
  const style=document.createElement('style');
  style.textContent=styles;
  root.append(style,modal);
  const initial=current || available.find(theme=>theme.id===binding?.themeId) || available[0];
  const editorState=(theme,query='')=>({...stateFor(theme,name.trim()),chosen:binding?.key,query});
  let state=editorState(initial);
  const resetScroll=()=>{
    modal.scrollTop=0;
    modal.querySelector('.pick-results').scrollTop=0;
  };
  const close=()=>{
    if(!mount.isConnected)return;
    modal.close();mount.remove();
    if(anchor.isConnected)anchor.focus({preventScroll:true});
  };
  const pick=async item=>{
    if(state.busy)return;
    state.busy=true;state.message='正在填入图标…';draw();
    try{
      await onSelect({src:imageURL(item,asset),key:item.key,name:item.name,themeId:state.theme.id,isOpen:()=>mount.isConnected&&modal.open});
      close();
    }catch(error){
      state.busy=false;
      state.message=error.message||'无法填入图标，请重新选择';
      draw();
    }
  };
  function draw(){
    if(!mount.isConnected)return;
    render(html`<div class="pick-box editor">
      <div class="pick-heading"><h3>从 Icon-themes 获取</h3>
        <button type="button" aria-label="关闭图标选择" @click=${close}>${closeIcon}</button>
      </div>
      <div class="pick-target">
        <label>图标主题</label>
        <select aria-label="选择图标主题" ?disabled=${state.busy} @change=${e=>{
          state=editorState(available[e.target.selectedIndex],state.query);draw();resetScroll();
        }}>${available.map(t=>html`<option .selected=${state.theme===t}>${t.name}${t===current?' · 使用中':''}</option>`)}</select>
        ${name?html`<span title=${name}>${name}</span>`:nothing}
      </div>
      <p class="pick-note">选图后在原窗口保存。切换主题时沿用所选项目，缺图时保留原图。</p>
      ${results(state,asset,()=>{draw();resetScroll()},pick,true)}
    </div>`,modal);
  }
  modal.addEventListener('cancel',e=>{e.preventDefault();close()});
  // Search and theme changes must not mark the surrounding editor as dirty.
  for(const type of ['input','change'])modal.addEventListener(type,e=>e.stopPropagation());
  modal.addEventListener('keydown',e=>{
    e.stopPropagation();
    if(e.key==='Escape'&&!e.isComposing){e.preventDefault();close()}
  });
  modal.addEventListener('click',e=>{e.stopPropagation();if(e.target===modal)close()});
  draw();modal.showModal();
  if(!matchMedia('(pointer:coarse)').matches)modal.querySelector('.pick-search input').focus({preventScroll:true});
  return close;
}
