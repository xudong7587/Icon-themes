import {html,render,nothing} from 'lit';
import {libraryImage,onLibraryChange,requestProject,requestPreview} from './default-library.js';
import {editorChoices,findChoice,watchCatalog} from './studio-catalog.js';
import {rankIcons,lookupService} from './recommend.js';
import {registry} from './community.js';
import {themes,canonicalKey,appliedTheme,subscribe,projectAliases,unmatchedCards,chooseIcon} from './local-theme.js';
import {revisedAlternate,writtenTheme,singlePrompt} from './chooser-state.js';
import {close as closeIcon,icon} from './icons.js';
import styles from './chooser.css?inline';

const repository='https://github.com/xudong7587/Icon-themes';
const installURL=repository+'#从源码安装';
const guide=html`<section class="pick-guide" aria-label="参与 SunPanel 图标开发">
  <h4>图标怎样跟着主题切换？</h4>
  <p>每个应用都有固定标识，例如 Gitea 的标识是 gitea。搜索时可用名称、别名或功能。保存后，切换主题会按标识找图，切回时还会记住你选的备选图。</p>
  <ol>
    <li><strong>选项目。</strong>在贡献指南里查应用标识。只补一个常用别名也可以参与。</li>
    <li><strong>做图标。</strong>选好主题，输入项目名，复制提示词绘图，或在 Docker 工作室生成候选。清理轮廓，主体长边缩放到 240 像素，居中导出 256 × 256 透明 PNG，在深浅背景检查杂边和光晕。</li>
    <li><strong>交作品。</strong>单图连同标识、来源和授权交给主题作者。新主题需覆盖 48 个必备应用。在工作室提交作品，审核通过后进入主题市场。</li>
  </ol>
  <a target="_blank" rel="noopener noreferrer" href=${repository+'/blob/main/CONTRIBUTING.md'}>贡献指南 ↗</a>
  <a target="_blank" rel="noopener noreferrer" href=${repository+'/blob/main/docs/prompts.md'}>提示词体系 ↗</a>
</section>`;
const searchIcon=icon('M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0M15 15l6 6');
const copyIcon=icon('M9 8h11v13H9zM5 16H3V3h11v2');
const allExamples=['音乐播放器','搜索','视频播放器','数据库管理','网络服务'];
const imageURL=(item,asset,alternate)=>!alternate && item.src || new URL(asset(alternate || item.file),location.href).href;
const tagsFor=item=>registry.get(item.key)?.tags || item.tags || [];
const stateFor=(theme,name,projects=projectAliases())=>({theme,name,projects,query:'',more:false,copy:'',message:'',fallback:''});

// One picker for the local theme and the native Sun-Panel icon editor.
// The picker ranks the combined inventory locally. Search text stays on this device.
function results(state,asset,draw,pick,editor=false,connection,theme=state.theme) {
  const {name,query}=state;
  const update=(value,fromChip=false)=>{
    Object.assign(state,{query:value,fromChip,more:false,guide:false,copy:'',fallback:'',message:''});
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
  const ranked=rankIcons(inventory,query.trim()||name,registry,state.projects);
  const matches=ranked.filter(row=>row.exact);
  const local=themes.find(t=>t.id===(theme.base||theme.id));
  if(local)void requestPreview(local.id);
  else if(editor && searching && (theme.remote || theme.private))void requestPreview(themes[0].id);
  if(editor && (local || theme.remote || theme.private)){
    const text=query.trim()||name;
    const key=matches[0]?.item.key || selected?.key || lookupService(registry,text)?.key ||
      text.includes('.') && rankIcons([...registry.values()],text,registry).find(r=>r.exact)?.item.key;
    if(key)void requestProject(key);
  }
  const others=ranked.filter(row=>!row.exact);
  const hits=new Set(ranked.map(row=>row.item));
  const unranked=inventory.filter(item=>!hits.has(item));
  const total=6;
  const empty=!ranked.length;
  // Rank each project once. Only the native editor can save a particular
  // image. Manual matching continues to choose the service across themes.
  const tile=({item,reason},caption,alternate)=>{
    const label=alternate?item.name+' '+caption:item.name;
    return html`<button type="button" class="pick-tile" aria-label=${'选用 '+label}
      aria-pressed=${String(state.chosen===item.key && state.alternate===alternate)}
      title=${[label,...tagsFor(item)].join(' · ')} ?disabled=${state.busy}
      @click=${()=>pick(item,alternate)}>
      <img alt="" src=${!alternate && item.thumb || (!item.src || alternate) && libraryImage(alternate||item.file) || imageURL(item,asset,alternate)} loading="lazy" decoding="async" draggable="false">
      ${caption?nothing:html`<strong>${item.name}</strong>`}<small>${caption || item.ownerName || reason || tagsFor(item)[0]}</small>
    </button>`;
  };
  const tiles=(label,rows)=>{
    if(!rows.length)return nothing;
    const grouped=editor && rows.some(row=>row.item.alternatives?.length);
    const layout=grouped?'variants':editor && searching && ranked.length<=3?'few':'';
    return html`<h4>${label}</h4>
      <div class=${'pick-grid '+layout}>${rows.map(row=>{
        if(!grouped || !row.item.alternatives?.length)return tile(row);
        const {item,reason}=row;
        return html`<div class="pick-project" role="group" aria-label=${item.name}>
          <div><strong>${item.name}</strong><small>${reason || tagsFor(item)[0]}</small></div>
          <div class="pick-choices">
            ${tile(row,'默认')}
            ${item.alternatives.map((file,i)=>tile(row,'备选 '+(i+1),file))}
          </div>
        </div>`;
      })}</div>`;
  };
  const copy=async event=>{
    const value=singlePrompt(state,registry,themes);
    if(!value) {
      state.message=query.trim()||name?'请只输入图标名称，去掉地址和敏感内容':'请先在搜索框输入要生成的图标名称';
      event.currentTarget.closest('.pick-box').querySelector('.pick-search input').focus();
      draw();
      return;
    }
    state.message='';
    try{
      await navigator.clipboard.writeText(value);
      if(state.query!==query)return;
      state.fallback='';
      state.copy='已复制提示词';
    }catch{
      if(state.query!==query)return;
      state.fallback=value;
      state.copy='请选中并复制';
    }
    draw();
  };
  const showAll=editor||state.more;
  return html`
    <div class="pick-search">
      ${searchIcon}
      <input aria-label="按功能或名称推荐图标" placeholder="搜索项目名、别名或功能" maxlength="96" type="text"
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
      <button type="button" aria-pressed=${String(query===word)} @click=${()=>update(word,true)}>${word}</button>`)}</div>
    <div class="pick-links">
      ${connection?html`<span role="status">${connection.label}</span>`:
        html`<a target="_blank" rel="noopener noreferrer" href=${installURL}>${editor?'安装 Docker 工作室 ↗':'不想凑合？安装 Docker 自己设计 ↗'}</a>`}
      ${editor?html`<button type="button" aria-expanded=${String(!!state.guide)}
        @click=${()=>{state.guide=!state.guide;draw()}}>参与图标开发${icon(state.guide?'M6 15l6-6 6 6':'M6 9l6 6 6-6')}</button>`:nothing}
      <button type="button" @click=${copy} aria-live="polite">${copyIcon}${state.copy||'自己去别的 AI 生成 · 复制提示词'}</button>
    </div>
    ${state.fallback?html`<textarea readonly rows="4" aria-label="单枚图标提示词" @focus=${e=>e.target.select()} .value=${state.fallback}></textarea>`:nothing}
    ${state.message?html`<div class="pick-message" role="status">${state.message}</div>`:nothing}
    <div class="pick-results">
      ${state.guide?guide:nothing}
      ${theme.note?html`<div class="pick-note" role="status">${theme.note}</div>`:nothing}
      ${empty && searching && !theme.note?html`<div class="pick-note" role="status">${connection?.hint || (editor?'没有找到相关图标，换个关键词或清空搜索。':'没有找到相关图标，换个关键词或从下方挑选。')}</div>`:nothing}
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
  if(!panel.match || !theme || panel.match.theme.id!==theme.id || !cards.length)return nothing;
  panel.match.theme=theme;
  const waiting=cards.filter(c=>!c.key);
  let target=cards.find(c=>c.id===panel.match.id);
  if(!target){
    target=waiting[0]||cards[0];
    openTarget(panel,theme,target);
  }
  const state=panel.match;
  state.chosen=target.key;
  const draw=()=>{if(!panel.destroyed)panel.draw()};
  const close=()=>toggleMatches(panel,false);
  const pick=async item=>{
    if(state.busy)return;
    state.busy=true;
    panel.localError='';
    try{
      await chooseIcon(theme,target.id,item?.key,panel.cache);
      if(panel.destroyed || panel.match!==state)return;
      if(item)panel.match=undefined;
    }catch(e){panel.localError=e.message}
    finally{
      state.busy=false;draw();
      if(!panel.destroyed){
        const books=panel.root.querySelector('.books');
        if(books)books.scrollTop=0;
        if(!matchMedia('(pointer:coarse)').matches)panel.root.querySelector('.pick-search input, .settings')?.focus({preventScroll:true});
      }
    }
  };
  const choice=theme.items.find(i=>i.key===target.key);
  return html`<div class="pick-box assist" role="region" aria-label="匹配替代图标">
    <div class="pick-heading">
      <h3>调整图标匹配</h3>
      <button type="button" @click=${close}>完成</button>
    </div>
    <div class="pick-target">
      <label>导航卡片</label>
      <select aria-label="选择导航卡片" @change=${e=>{
        openTarget(panel,theme,cards[e.target.selectedIndex]);draw();
      }}>${cards.map(c=>html`<option .selected=${c.id===state.id}>${c.name}${c.group?' · '+c.group:''}${c.count>1?' × '+c.count:''}${c.key?' ✓':''}</option>`)}</select>
      ${choice?html`<button type="button" aria-label="撤销此项匹配" @click=${()=>pick()}>撤销 ${choice.name}</button>`:nothing}
    </div>
    ${results(state,panel.asset,draw,pick)}
  </div>`;
}

export function openEditorPicker({name,anchor,onSelect,binding},asset,cache,node) {
  const sources=[],projects=projectAliases(sources);
  let current=appliedTheme()||writtenTheme(themes,sources);
  let catalog=[],available=editorChoices(themes,current,catalog);
  const mount=document.createElement('div');
  (anchor.closest('.n-modal')||document.body).append(mount);
  const root=mount.attachShadow({mode:'open'});
  const modal=document.createElement('dialog');
  modal.setAttribute('aria-label','从 Icon-themes 获取');
  const style=document.createElement('style');
  style.textContent=styles;
  root.append(style,modal);
  const initial=current?.items.length && current || available.find(theme=>theme.id===binding?.themeId) || available[0];
  const editorState=(theme,{query='',fromChip=false}={})=>({...stateFor(theme,name.trim(),projects),
    chosen:canonicalKey(binding?.key),query,fromChip,
    alternate:binding?.alt && (theme.id===binding.themeId || theme.base===binding.themeId)?
      revisedAlternate(theme.items.find(item=>item.key===binding.key),binding.alt) || 'icons/'+binding.alt+'.webp':undefined});
  let state=editorState(initial);
  // Restoring a saved Studio or market theme validates the PNGs asynchronously.
  // Follow that choice even if the native form opened first, but don't undo a
  // manual change or replace an image while it is being written into the form.
  let manual=false;
  const status={
    checking:{label:'正在读取工作室…',hint:'正在读取工作室图标…'},
    ready:{label:'工作室已连接'},
    shared:{label:'工作室 · 账号只读'},
    localOnly:{label:'工作室已连接 · 账号共享暂不可用'},
    offline:{label:'工作室暂时不可用',hint:'暂时无法同步最新图标，连接恢复后会自动重试。'}
  };
  let connection,sourceVersion=0;
  const sync=watchCatalog(cache,themes,registry,(list,reset)=>{
    catalog=list;
    if(reset){
      sourceVersion++;
      current=themes.find(t=>t.id===(current?.base||current?.id)) || writtenTheme(themes,sources);
      const base=themes.find(t=>t.id===(state.theme.base||state.theme.id));
      state=editorState(base || current || themes[0],state);
    }
    if(!state.busy && mount.isConnected)refresh(true);
  },key=>{
    if(connection===status[key])return;
    connection=status[key];
    if(mount.isConnected)draw();
  },node);
  function refresh(inventoryChanged=false){
    const options=editorChoices(themes,current,catalog);
    const preferred=manual?state.theme.id:current?.id||binding?.themeId;
    const option=findChoice(options,preferred) || findChoice(options,state.theme.id) ||
      findChoice(options,state.theme.base) || options[0];
    const selected=sync.select(option,state.theme);
    const previous=state.theme;
    const same=options.length===available.length && options.every((t,i)=>t===available[i]);
    available=options;
    if(previous.id!==selected.id || previous.items!==selected.items || previous.name!==selected.name || previous.note!==selected.note){
      const {chosen,alternate}=editorState(selected,state);
      Object.assign(state,{theme:selected,chosen,alternate});
    }else if(same && !inventoryChanged)return;
    draw();
  }
  const changed=onLibraryChange(()=>{if(!state.busy && mount.isConnected)refresh(true)});
  const unsubscribe=subscribe(()=>{
    const restored=appliedTheme();
    if(restored===current || state.busy)return;
    current=restored || writtenTheme(themes,sources);
    refresh();
  });
  const resetScroll=()=>{
    modal.scrollTop=0;
    modal.querySelector('.pick-results').scrollTop=0;
  };
  const close=()=>{
    changed();unsubscribe();sync.close();
    if(!mount.isConnected)return;
    modal.close();mount.remove();
    if(anchor.isConnected)anchor.focus({preventScroll:true});
  };
  const pick=async (item,alternate)=>{
    if(state.busy)return;
    const start=sourceVersion;
    state.busy=true;state.message='正在上传到 Sun-Panel…';draw();
    try{
      if(item.thumb){
        await requestProject(item.key);
        if(start!==sourceVersion || !mount.isConnected)return;
        if(!libraryImage(item.file))throw Error('图标暂不可用，请稍后再试');
      }
      await onSelect({src:imageURL(item,asset,alternate),alternate:!!alternate,key:item.key,name:item.name,
        themeId:alternate && state.theme.base || item.owner || state.theme.base || state.theme.id,isOpen:()=>start===sourceVersion&&mount.isConnected&&modal.open});
      if(start===sourceVersion)close();
    }catch(error){
      if(start!==sourceVersion)return;
      state.busy=false;
      state.message=error.message||'无法填入图标，请重新选择';
      if(mount.isConnected){refresh();draw()}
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
          manual=true;
          state=editorState(sync.select(available[e.target.selectedIndex]),state);draw();resetScroll();
        }}>${available.map(t=>html`<option .selected=${state.theme.id===t.id}>${t.name}${t.remote?' · 工作室':''}${current && (t.id===current.id || t.base===current.id)?' · 使用中':''}</option>`)}</select>
        ${name?html`<span title=${name}>${name}</span>`:nothing}
      </div>
      <p class="pick-note">选图后上传到当前 Sun-Panel，点原窗口的「保存」后生效。</p>
      ${results(state,asset,()=>{draw();resetScroll()},pick,true,connection,sync.all(state.theme,state.query))}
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
