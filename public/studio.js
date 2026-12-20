'use strict';
const request=async(route,data)=>JSON.parse(await api(route,data));
function fail(err){$('notice').textContent=err.message}
function action(label,fn){return button(label,async e=>{const b=e.currentTarget;b.disabled=true;try{await fn()}catch(err){fail(err)}finally{b.disabled=false}})}
let stopGallery;
function page(title,mode){
 if(location.hash==='#review'&&$('reviewRoot'))window.history.replaceState(null,'',location.pathname+location.search);
 stopGallery?.();view=mode;render();studioCommunity.toolbar(mode);$('heading').textContent=title;$('notice').textContent='';$('count').textContent='';$('grid').className='listing';const box=el('div',undefined,'sun-page');$('grid').replaceChildren(box);return box}
function inspectIcon(entries,index){
 const viewer=el('dialog',undefined,'detail icon-viewer'),title=el('h2'),position=el('span'),stage=el('div',undefined,'icon-stage'),img=el('img');
 const top=el('header',undefined,'sheet-head'),bottom=el('footer'),download=el('a','下载原图','inline-link');
 viewer.setAttribute('aria-label','图标大图');position.setAttribute('aria-live','polite');img.draggable=false;
 function show(next){
  index=next;const entry=entries[index];img.src=entry.src;img.alt=entry.name;title.textContent=entry.name;
  download.href=entry.src;download.download=entry.filename||entry.name+'.png';
  position.textContent=(index+1)+' / '+entries.length;prev.disabled=index===0;nextButton.disabled=index===entries.length-1;
 }
 function step(n){if(index+n>=0&&index+n<entries.length)show(index+n)}
 const prev=button('上一个',()=>step(-1)),nextButton=button('下一个',()=>step(1));
 top.append(title,button('关闭大图',()=>viewer.close()));stage.append(img);bottom.append(prev,position,nextButton,download);viewer.append(top,stage,bottom);
 viewer.onkeydown=e=>{if(e.key==='ArrowLeft'||e.key==='ArrowRight'){e.preventDefault();step(e.key==='ArrowLeft'?-1:1)}};
 let start;
 stage.onpointerdown=e=>{if(e.isPrimary){start=[e.clientX,e.clientY];stage.setPointerCapture(e.pointerId)}};
 stage.onpointercancel=()=>{start=null};
 stage.onpointerup=e=>{if(!start)return;const dx=e.clientX-start[0],dy=e.clientY-start[1];start=null;if(Math.abs(dx)>40&&Math.abs(dx)>1.4*Math.abs(dy))step(dx<0?1:-1)};
 document.body.append(viewer);viewer.onclose=()=>viewer.remove();show(index);viewer.showModal();
}
const iconTerm=text=>String(text||'').normalize('NFKC').toLowerCase().replace(/[\s._·‐‑–—-]/gu,'')
 .replace(/網絡|網路|网路/g,'网络').replace(/服務/g,'服务').replace(/音樂/g,'音乐')
 .replace(/視頻|影片/g,'视频').replace(/資料庫/g,'数据库').replace(/搜尋/g,'搜索');
// Permit one edit in longer English names, keeping short IDs and numbers precise.
function similarWord(a,b){
 if(Math.abs(a.length-b.length)>1||!/^[a-z]{4,32}$/.test(a)||!/^[a-z]{4,32}$/.test(b))return false;
 if(a.length>b.length)[a,b]=[b,a];
 let i=0;while(i<a.length&&a[i]===b[i])i++;
 if(a.length!==b.length)return a.slice(i)===b.slice(i+1);
 return a.slice(i+1)===b.slice(i+1)||(a[i]===b[i+1]&&a[i+1]===b[i]&&a.slice(i+2)===b.slice(i+2));
}
function iconWords(query){
 return [...new Set(query.slice(0,160).split(/[\s,，、;/；|]+/u).map(iconTerm).filter(Boolean))];
}
function iconMatch(entry,words){
 return words.every(word=>entry.terms.some(term=>term.includes(word)||similarWord(term,word)));
}
function iconThumbnail(entry){
 const img=el('img');img.alt='';img.loading='lazy';img.decoding='async';
 if(entry.thumbnail)img.onerror=()=>{img.onerror=null;img.src=entry.src};
 img.src=entry.thumbnail||entry.src;return img;
}
// Keep unchanged nodes attached. Recreating a no-store image reloads it,
// and replacing a whole grid would drop focus and reset its scroll area.
function syncChildren(parent,nodes){
 const keep=new Set(nodes);
 for(const child of [...parent.children])if(!keep.has(child))child.remove();
 nodes.forEach((node,i)=>{
  const at=parent.children[i];
  if(node!==at)parent.insertBefore(node,at||null);
 });
}
function browseTheme(theme,onClose){
 const content=dialog(theme.name),icons=el('ul',undefined,'theme-icons sunny-scroll-area');
 const tools=el('div',undefined,'theme-browse-tools'),field=el('label',undefined,'search-field'),search=el('input');
 const views=el('div',undefined,'theme-browse-views'),counter=el('output'),empty=el('div',undefined,'blank');
 const add=button('匹配新图标',()=>{$('sheet').close();matchIcon({theme:theme.id,name:search.value.trim()})},'inline-link');
 $('closeSheet').before(add);
 $('sheet').addEventListener('close',()=>{add.remove();onClose()},{once:true});
 search.type='search';search.maxLength=160;search.placeholder='搜索名称或功能';search.setAttribute('aria-label',search.placeholder);
 field.append($('themeLookup').querySelector('svg').cloneNode(true),search,counter);
 views.setAttribute('role','group');views.setAttribute('aria-label','图标视图');
 const modes=[
  ['large','大图标','M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z'],
  ['small','小图标','M3 3h4v4H3zM10 3h4v4h-4zM17 3h4v4h-4zM3 10h4v4H3zM10 10h4v4h-4zM17 10h4v4h-4zM3 17h4v4H3zM10 17h4v4h-4zM17 17h4v4h-4z'],
  ['list','列表','M3 5h2m4 0h12M3 12h2m4 0h12M3 19h2m4 0h12']
 ];
 let mode='large',names=false;
 try{
  const saved=localStorage.getItem('studio-icon-view');
  if(modes.some(([id])=>id===saved))mode=saved;
  names=localStorage.getItem('studio-icon-names')==='true';
 }catch{}
 const toggle=button('名称',()=>{names=!names;layout()},'theme-name-toggle');
 toggle.setAttribute('aria-label','显示图标名称');
 for(const [id,label,path] of modes){
  const b=button('',()=>{mode=id;layout()},'theme-view');b.dataset.mode=id;b.title=label;b.setAttribute('aria-label',label);
  b.innerHTML='<svg class="glyph" viewBox="0 0 24 24" aria-hidden="true"><path d="'+path+'"/></svg>';
  b.append(el('span',label));views.append(b);
 }
 function layout(){
  const anchor=[...icons.children].find(li=>li.offsetTop+li.offsetHeight>icons.scrollTop);
  icons.dataset.mode=mode;icons.classList.toggle('show-names',names||mode==='list');
  for(const b of views.children)b.setAttribute('aria-pressed',String(b.dataset.mode===mode));
  toggle.disabled=mode==='list';toggle.setAttribute('aria-pressed',String(names||toggle.disabled));
  if(anchor)icons.scrollTop=anchor.offsetTop;
  try{localStorage.setItem('studio-icon-view',mode);localStorage.setItem('studio-icon-names',String(names))}catch{}
 }
 // Reuse the actual images during filtering. Studio serves private artwork
 // with no-store, so rebuilding the nodes would fetch it again per keystroke.
 const tiles=new WeakMap();
 let shown;
 function tile(entry){
  let li=tiles.get(entry);
  if(!li){
   li=el('li');
   const open=button('',()=>inspectIcon(shown,shown.indexOf(entry)),'icon-zoom');
   open.append(iconThumbnail(entry),el('span'),el('small'));li.append(open);
   tiles.set(entry,li);
  }
  const open=li.firstElementChild;
  if(open.title!==entry.name){
   open.setAttribute('aria-label','放大 '+entry.name);open.title=entry.name;
   open.children[1].textContent=entry.name;
  }
  if(open.lastElementChild.textContent!==entry.summary)open.lastElementChild.textContent=entry.summary;
  return li;
 }
 function filter(preserve=false){
  const top=preserve?icons.scrollTop:0;
  const words=iconWords(search.value);
  shown=theme.entries.filter(entry=>iconMatch(entry,words));
  counter.textContent=words.length?shown.length+' / '+theme.entries.length:theme.entries.length+' 个图标';
  syncChildren(icons,shown.map(tile));
  icons.hidden=!shown.length;empty.hidden=!!shown.length;icons.scrollTop=top;
 }
 const initial=$('themeSearch').value.trim(),initialWords=iconWords(initial);
 if(initial&&theme.entries.some(entry=>iconMatch(entry,initialWords)))search.value=initial;
 search.oninput=()=>filter();
 search.onkeydown=e=>{
  if(e.key==='Escape'&&!e.isComposing&&search.value){e.preventDefault();search.value='';filter()}
 };
 const message=el('p'),clear=button('清除搜索',()=>{search.value='';filter();search.focus()});
 empty.append(message,clear);
 function update(next){
  theme=next||{id:theme.id,name:theme.name,entries:[]};
  if($('sheetTitle').textContent!==theme.name)$('sheetTitle').textContent=theme.name;
  message.textContent=!next?'此主题已删除':theme.entries.length?'没有匹配的图标':'这个主题还没有图标。';
  add.disabled=!next;clear.hidden=!theme.entries.length;
  filter(true);
 }
 tools.append(field,views,toggle);content.append(tools,icons,empty);layout();update(theme);
 return {id:theme.id,update,visible:()=>$('sheet').open&&icons.isConnected};
}
async function applyGalleryTheme(scope,theme,progress,label){
 const call=(op,data={})=>request('/'+scope+'/'+op,{theme:theme.id,...data});
 function show(text,count,total){
  progress.hidden=false;label.textContent=text;
  if(total){progress.max=total;progress.value=count}else progress.removeAttribute('value');
 }
 show('正在读取主题…');
 const stored=await call('openTheme');
 if(stored.setLayout!==1){
  const fitted=await fitThemeSelection(call,scope,stored.icons,(n,total)=>show('整理图标 '+n+' / '+total,n,total));
  await call('editTheme',{version:stored.version,name:stored.name,style:stored.style,setLayout:1,rows:Object.fromEntries(Object.entries(fitted).map(([id,image])=>[id,{...stored.details[id],image}]))});
  stored.icons=fitted;
 }
 const key=Array.from(crypto.getRandomValues(new Uint32Array(4))).join("-");let polling=true;
 async function poll(){
  while(polling){
   try{const p=await call('applyProgress',{key});if(polling&&p.total)show('准备替换 '+p.prepared+' / '+p.total,p.prepared,p.total)}catch{}
   if(polling)await new Promise(resolve=>setTimeout(resolve,450));
  }
 }
 show('正在应用主题…');void poll();
 try{
  let result=await call('applyTheme',{key});
  if(result.missing){
   let n=0;
   for(const id of result.missing){
    const {small}=await themeImages('/'+scope+'-asset/'+id);
    await call('stageIcon',{masterId:id,layoutVersion:3,png:small.toDataURL('image/png')});
    show('准备尺寸 '+(++n)+' / '+result.missing.length,n,result.missing.length);
   }
   result=await call('applyTheme',{key});
  }
  if(result.individual){
   const entries=Object.entries(stored.icons);let n=0;
   for(const [id,masterId] of entries){
    const {small}=await themeImages('/'+scope+'-asset/'+masterId);
    await call('apply',{id:Number(id),masterId,png:small.toDataURL('image/png')});
    show('已应用 '+(++n)+' / '+entries.length,n,entries.length);
   }
  }else if(!result.applied)throw Error('主题应用未完成，请重试');
  show('已应用 · '+(result.individual?Object.keys(stored.icons).length:Object.keys(result.applied).length)+' 个图标'+(scope==='sun'?(result.overlay==='pending'?'，底图已写入，等待配对面板同步':result.overlay==='unpaired'?'，底图已写入，请用本浏览器配对后重试同步':'，底图已写入，请刷新面板并重试同步'):''),1,1);
 }finally{polling=false}
}
async function themes(openId){
 const box=page('我的主题','gallery'),current=scope;
 box.append(el('p','正在读取主题…','muted'));
 const result=await request('/'+current+'/folders',{browse:true}).catch(err=>{box.replaceChildren();throw err});
 if(!box.isConnected)return;
 const gaps=el('section',undefined,'panel theme-gaps');gaps.hidden=true;
 const grid=el('div',undefined,'theme-cards'),empty=el('div',undefined,'panel blank');
 const noThemes=el('div',undefined,'panel blank');
 noThemes.append(el('h2','还没有保存的主题'),el('p','生成一组图标后，就可以在这里预览和应用。'),action('前往图标生成',generate));
 box.replaceChildren(gaps,grid,empty,noThemes);
 const addMissing=button('匹配新图标',()=>matchIcon({name:$('themeSearch').value.trim()}));
 empty.append(el('p','没有找到匹配的主题或图标'),addMissing,button('清除搜索',()=>{$('themeSearch').value='';filter();$('themeSearch').focus()}));
 const icon=id=>$(id).content.cloneNode(true);
 const cards=new Map();
 let browser,busy=0,checking=false,revision=result.revision||'';
 function browse(theme){
  const opened=browseTheme(theme,()=>{if(browser===opened)browser=null});
  browser=opened;
 }
 function operation(title,run){
  return action(title,async()=>{busy++;try{await run()}finally{busy--}});
 }
 function createCard(id){
  const t={id,entries:[]},images=new WeakMap(),placeholder=el('span','暂无图标');
  const card=el('article',undefined,'panel theme-card'),preview=el('div',undefined,'theme-preview'),ops=el('div',undefined,'theme-actions');
  const progress=el('progress'),label=el('output');progress.hidden=true;progress.setAttribute('aria-label','主题应用进度');label.setAttribute('role','status');
  const apply=operation('应用',async()=>{
   if(!confirm('将「'+t.name+'」应用到 '+(current==='sun'?'SunPanel':'绿联 NAS')+'？只会替换已匹配的图标，其他图标保持原样。'))return;
   try{await applyGalleryTheme(current,t,progress,label)}catch(e){progress.hidden=true;label.textContent='应用失败：'+e.message}
  });
  apply.classList.add('apply-theme');
  const edit=action('',()=>{
   stopGallery?.();
   document.querySelector('main').dataset.view='edit';
   $('themeLookup').hidden=$('createIcons').hidden=$('targets').hidden=true;
   window.scrollTo(0,0);return editGalleryTheme(current,t.id);
  }),remove=operation('',async()=>{
   if(!confirm('删除主题「'+t.name+'」？'))return;
   const {version}=await request('/'+current+'/openTheme',{theme:t.id});
   await request('/'+current+'/deleteTheme',{theme:t.id,version});
   if(box.isConnected)await themes();
  });
  for(const [b,title,symbol] of [[edit,'编辑','editMark'],[remove,'删除','trashMark']]){
   b.className='theme-tool';b.title=title;b.setAttribute('aria-label',title+'主题 '+t.name);b.append(icon(symbol));
  }
  ops.append(edit,remove,apply);
  const line=el('div',undefined,'theme-meta'),summary=el('div'),title=el('h2'),open=button('',()=>browse(t),'theme-open');
  const count=el('p',undefined,'muted');
  open.setAttribute('aria-haspopup','dialog');title.append(open);
  summary.append(title,count);line.append(summary,ops);
  card.append(preview,line,progress,label);
  function update(next,index,metadata){
   if(next.name!==t.name){
    t.name=next.name;
    open.title=open.textContent=t.name;open.setAttribute('aria-label','浏览主题：'+t.name);
    for(const b of [edit,remove])b.setAttribute('aria-label',b.title+'主题 '+t.name);
   }
   // An item's ID survives title, tag and keyword edits. Only replacing its
   // artwork should replace its cached thumbnail in either view.
   const previous=new Map(t.entries.map(entry=>[entry.item,entry]));
   t.entries=next.entries.map(entry=>{
    const prior=previous.get(entry.item);
    const {aliases=[],tags=[],description=''}=metadata?.[entry.item]||{};
    entry.terms=[...new Set([entry.name,...aliases,...tags,description].map(iconTerm).filter(Boolean))];
    entry.summary=tags.slice(0,3).join(' · ')||description.split('。')[0];
    return prior && entry.item!=null && prior.src===entry.src && prior.thumbnail===entry.thumbnail ?
     Object.assign(prior,entry):entry;
   });
   if(preview.dataset.tint!==String(index%6))preview.dataset.tint=index%6;
   const thumbs=t.entries.slice(0,8).map(entry=>{
    if(!images.has(entry))images.set(entry,iconThumbnail(entry));
    return images.get(entry);
   });
   syncChildren(preview,thumbs.length?thumbs:[placeholder]);
   const text=t.entries.length+' 个图标';
   if(count.textContent!==text)count.textContent=text;
   apply.disabled=!t.entries.length;
  }
  return {theme:t,card,update};
 }
 function filter(){
  const query=$('themeSearch').value.toLowerCase().trim(),words=iconWords(query);
  let matches=0;
  for(const {theme:t,card} of cards.values()){
   const show=!query||t.name.toLowerCase().includes(query)||t.entries.some(e=>iconMatch(e,words));
   if(card.hidden===show)card.hidden=!show;
   if(show)matches++;
  }
  grid.hidden=!matches;empty.hidden=!!matches||!cards.size;noThemes.hidden=!!cards.size;
 }
 function refresh(data,initial=false){
  const top=window.scrollY,list=data.themes||data;
  const ids=new Set(list.map(t=>t.id));
  for(const id of cards.keys())if(!ids.has(id))cards.delete(id);
  const nodes=list.map((t,i)=>{
   if(!cards.has(t.id))cards.set(t.id,createCard(t.id));
   const entry=cards.get(t.id);
   entry.update(t,i,data.metadata);
   return entry.card;
  });
  syncChildren(grid,nodes);
  $('count').textContent=(current==='sun'?'SunPanel':'绿联 NAS')+' · '+list.length+' 套主题';
  filter();
  if(browser?.visible())browser.update(cards.get(browser.id)?.theme);
  if(!initial&&window.scrollY!==top)window.scrollTo(0,top);
  showGaps(current,gaps,list).catch(err=>{
   if(initial&&gaps.isConnected){gaps.hidden=false;gaps.textContent=err.message}
  });
 }
 const canCheck=()=>box.isConnected && scope===current && view==='gallery' && !document.hidden && !busy &&
  (!$('sheet').open||browser?.visible()) && !document.querySelector('dialog[open]:not(#sheet)');
 async function check(){
  if(checking||!canCheck())return;
  checking=true;
  try{
   const state=await request('/'+current+'/themeChanges',{revision});
   if(!canCheck())return;
   if(!revision||!state.changed){revision=state.revision;return}
   const data=await request('/'+current+'/folders',{browse:true});
   if(!canCheck())return;
   refresh(data);
   revision=data.revision||state.revision;
  }catch{/* Keep the last good snapshot and retry at the next visible check. */}
  finally{checking=false}
 }
 $('themeSearch').oninput=filter;refresh(result,true);
 if(openId){
  const entry=cards.get(Number(openId));
  if(entry)browse(entry.theme);else fail(Error('主题已被删除'));
 }
 const timer=setInterval(check,5000);
 window.addEventListener('focus',check);
 document.addEventListener('visibilitychange',check);
 stopGallery=()=>{
  clearInterval(timer);
  window.removeEventListener('focus',check);
  document.removeEventListener('visibilitychange',check);
  $('themeSearch').oninput=null;
  stopGallery=null;
 };
 if(!revision)void check();
}
function generate(prefill){stopGallery?.();return generationMode==='match'?openMatchPage(scope,prefill):openIconPage(scope==='nas'?'nas':false)}
function matchIcon(prefill={}){generationMode='match';return generate(prefill).catch(fail)}
async function showGaps(current,gaps,list){
 const info=await request('/'+current+'/coverage');
 if(!gaps.isConnected)return;
 gaps.replaceChildren();gaps.hidden=!info.missing.length;
 if(!info.missing.length)return;
 // Private backups do not have a style prompt and cannot be extended.
 const count=info.missing.length;
 const line=el('p'),first=info.missing[0];
 line.append(el('strong',count+' 个应用缺少图标'),'　'+info.missing.slice(0,3).map(i=>i.name).join('、')+(count>3?' 等':''));
 const fill=i=>{$('sheet').close();matchIcon({name:i.name,themes:i.themes})};
 const open=button(count>1?'查看缺少的图标':'去匹配',()=>{
  if(count===1)return fill(first);
  const content=dialog('缺少的图标 · '+count);
  for(const row of info.missing){
   const wrap=el('div',undefined,'gap-actions'),title=el('div');
   title.append(el('strong',row.name),el('p',list.filter(t=>row.themes.includes(t.id)).map(t=>t.name).join('、'),'muted'));
   wrap.append(title,button('去匹配',()=>fill(row)));content.append(wrap);
  }
 });
 gaps.append(line,open);gaps.hidden=false;
}
async function market(authorId){
 const box=page('主题市场','market');box.className='market-panel panel';
 await mountMarket(box,{authorId,request:(op,data)=>request('/sun/'+op,data),onOpen:id=>{scope='sun';return themes(id)}});
}
function contributionGuide(){
 const guide=el('details',undefined,'contribution-guide');
 guide.append(el('summary','参与 SunPanel 图标开发'));
 for(const [title,text] of [
  ['图标怎样匹配','同一应用在各套主题里共用一个标识，例如 Gitea 对应 gitea。微应用按标识换图，别名帮助识别项目，功能标签帮助搜索。'],
  ['制作与检查','缺图时用「匹配新图标」。重画已有图时，在「我的主题」编辑并点「生成三张」。三选一后保存。导出 256 × 256 透明 PNG，在深浅背景检查白边、光晕和残片。'],
  ['补一枚图','为内置主题补图时，将主体按比例缩放到长边 240 像素并居中。把 PNG、目标主题、应用标识、来源和授权发给主题作者，注明用作默认图或备选。'],
  ['发布整套主题',studioCommunity.enabled?'为 48 个必备应用分别绘图。在「我的主题」选择 SunPanel，点「提交到主题市场」。审核结果和下载量可在「我的投稿」查看。':'为 48 个必备应用分别绘图。按投稿指南导出清单和分片，放入自己的公开仓库。在「主题市场 → 投稿主题」粘贴固定提交的 theme.json 链接，到 GitHub 确认创建 Issue。']
 ]){
  const line=el('p');line.append(el('strong',title),text);guide.append(line);
 }
 const links=el('div',undefined,'guide-links');
 for(const [title,path] of [['投稿指南','CONTRIBUTING.md'],['提示词体系','docs/prompts.md']]){
  const link=el('a',title+' ↗','inline-link');
  link.href='https://github.com/xudong7587/Icon-themes/blob/main/'+path;
  link.target='_blank';link.rel='noopener noreferrer';links.append(link);
 }
 guide.append(links);
 return guide;
}
function tutorial(){
 const content=dialog('第一次制作图标');
 const steps=el('ol',undefined,'tutorial-steps');
 const topics=[
  ['先看看内置主题','打开「我的主题」预览图标。工作室升级时会更新未经修改的 SunPanel 内置图标，保留你的修改，跳过已删除的图标。'],
  ['配置图片服务','在「系统设置 → 图片服务」填写自己的 API Key。生成时会把名称、功能、提示词和所选参考图发送给 OpenAI，可能产生费用。'],
  ['选择生成方式','制作新风格选「生成整套主题」。已有主题缺少应用时选「匹配新图标」，填名称和功能，按需上传参考图。'],
  ['每套挑一张','每套生成 3 个候选，选好后保存。要写入 SunPanel，请先在系统设置连接并同步应用列表，再到「我的主题」点「应用」并确认。']
 ];
 topics.forEach(([title,text],i)=>{
  const row=el('li'),details=el('div');
  details.append(el('strong',title),el('p',text));row.append(el('span',String(i+1)),details);steps.append(row);
 });
 const actions=el('div',undefined,'guide-actions');
 const next=fn=>()=>{$('sheet').close();fn?.()};
 actions.append(button('先看主题',next(()=>$('gallery').click())),button('匹配新图标',next(()=>matchIcon())),button('配置图片服务',next(()=>{settingsSection='image';$('preferences').click()}),'mini-btn primary'));
 content.append(steps,contributionGuide(),actions);
}

let settingsSection='image';
const settingIcons={
 image:'M3 5h18v14H3z M3 16l5-5 4 4 3-3 6 5 M16 8h.01',
 sun:'M3 4h18v13H3z M8 21h8 M12 17v4',
 nas:'M4 4h16v7H4z M4 13h16v7H4z M7 8h.01 M7 17h.01',
 account:'M12 3l8 3v6c0 5-5 8-8 10-3-2-8-5-8-10V6z M9 12l2 2 4-5'
};
function settingIcon(key){
 const ns='http://www.w3.org/2000/svg',svg=document.createElementNS(ns,'svg'),path=document.createElementNS(ns,'path');
 svg.setAttribute('viewBox','0 0 24 24');svg.setAttribute('aria-hidden','true');path.setAttribute('d',settingIcons[key]);svg.append(path);return svg;
}
async function settings(){
 const box=page('系统设置','settings');
 const [info,sun]=await Promise.all([request('/settings'),request('/sun/list')]);if(!box.isConnected)return;
 box.className='settings-hub';
 const tabs=el('div',undefined,'settings-subnav');tabs.setAttribute('aria-label','设置分类');tabs.setAttribute('role','group');box.append(tabs);
 const pages=new Map();
 function select(key){
  settingsSection=key;
  for(const [id,{tab,pane}] of pages){tab.setAttribute('aria-pressed',String(id===key));pane.hidden=id!==key}
 }
 function section(key,name){
  const tab=button('',()=>select(key),'settings-tab');tab.append(settingIcon(key),name);tabs.append(tab);
  const pane=el('div',undefined,'settings-pane');box.append(pane);pages.set(key,{tab,pane});return pane;
 }
 function card(pane,key,title,subtitle){
  const panel=el('section',undefined,'panel setting-card'),head=el('header'),mark=el('span',undefined,'setting-mark'),titles=el('div');
  mark.append(settingIcon(key));titles.append(el('h2',title),el('p',subtitle));head.append(mark,titles);
  const body=el('div',undefined,'setting-body'),foot=el('footer'),msg=el('output');msg.setAttribute('role','status');foot.append(msg);
  panel.append(head,body,foot);pane.append(panel);return {body,foot,msg};
 }
 function row(c,title,input,hint){
  const label=el('label',undefined,'setting-row'),name=el('span');name.append(el('strong',title));if(hint)name.append(el('small',hint));label.append(name,input);c.body.append(label);return input;
 }
 function input(type,value=''){const n=el('input');n.type=type;n.value=value;return n}
 function command(c,title,run,dirty){
  const b=button(title,async()=>{b.disabled=true;c.msg.textContent='处理中…';try{c.msg.textContent=await run()}catch(e){c.msg.textContent=e.message}finally{update()}});
  function update(){b.disabled=dirty?!dirty():false}
  c.body.addEventListener('input',()=>{c.msg.textContent='';update()});update();c.foot.append(b);return b;
 }
 const images=section('image','图片服务'),image=card(images,'image','OpenAI 图片服务','模型与生成凭据');
 const model=row(image,'图片模型',input('text',info.model||'gpt-image-2.5-flare')),keys=row(image,'API Key',input('password'),'多个 Key 用空格分隔');let savedModel=model.value;
 keys.placeholder='已配置 '+info.keys+' 个 · 留空沿用';keys.autocomplete='off';
 command(image,'保存图片设置',async()=>{await request('/settings/api',{model:model.value.trim(),keys:keys.value});if(keys.value.trim())keys.placeholder='已配置 '+keys.value.trim().split(/\s+/).length+' 个 · 留空沿用';savedModel=model.value=model.value.trim();keys.value='';return '图片设置已保存'},()=>model.value!==savedModel||!!keys.value);
 const sp=section('sun','SunPanel'),conn=card(sp,'sun','SunPanel 连接','应用目录与图标同步');
 conn.body.append(el('p','先挂载 SunPanel 的 database 和 uploads，再填写实例根地址和 OpenAPI Token。保存后刷新应用列表。'));
 conn.body.append(el('p',info.frames==="'self'"?'使用插件时，在容器环境变量 SUNPANEL_WIDGET_ORIGIN 填写 SunPanel 的浏览器访问地址。':'允许嵌入插件的来源 · '+info.frames));
 const url=row(conn,'服务地址',input('url',sun.url)),token=row(conn,'应用 Token',input('password'));let savedUrl=url.value;
 url.placeholder='https://panel.example.com';token.placeholder=sun.configured?'已配置 · 留空沿用':'输入应用 Token';token.autocomplete='off';
 command(conn,'刷新应用列表',async()=>{const r=await request('/sun/refreshCatalog');return '已同步 '+r.count+' 个应用，新增 '+r.added+' 个'});
 command(conn,'保存连接',async()=>{await request('/sun/settings',{url:url.value.trim(),token:token.value});savedUrl=url.value=url.value.trim();token.value='';token.placeholder='已配置 · 留空沿用';return '连接设置已保存'},()=>url.value!==savedUrl||!!token.value);
 if(info.nas?.mounted){
  const storage=section('nas','绿联 NAS'),disk=card(storage,'nas','系统图标目录',info.nas.path);
  const enabled=row(disk,'启用本机目录',input('checkbox'),'已识别 '+info.nas.count+' 个应用');
  enabled.checked=info.nas.enabled;
  if(info.nas.error)disk.body.append(el('p',info.nas.error));
  enabled.setAttribute('role','switch');
  command(disk,'保存 NAS 设置',async()=>{await request('/settings/nas',{enabled:enabled.checked});info.nas.enabled=enabled.checked;return '目录设置已保存'},()=>enabled.checked!==info.nas.enabled);
 }
 const account=section('account','账号'),session=card(account,'account','登录有效期','当前浏览器保存后立即生效');
 if(studioCommunity.enabled){
  const accountCard=card(account,'account','市场账号','用户名与作者头像');
  accountCard.foot.append(button('编辑账号',studioCommunity.editProfile));
  account.insertBefore(accountCard.body.closest('section'),session.body.closest('section'));
 }
 const days=row(session,'有效天数',input('number',info.days),'可设置 1 至 365 天');days.min=1;days.max=365;
 command(session,'保存有效期',async()=>{const n=Number(days.value);await request('/settings/session',{days:n});info.days=n;return '登录有效期已更新'},()=>Number(days.value)!==info.days);
 const pw=card(account,'account','修改登录密码','保存后，其他浏览器需要重新登录。');
 const current=row(pw,'当前密码',input('password')),next=row(pw,'新密码',input('password'),'至少 10 个字符'),repeat=row(pw,'确认新密码',input('password'));current.autocomplete='current-password';next.autocomplete=repeat.autocomplete='new-password';
 command(pw,'更新密码',async()=>{if(next.value!==repeat.value)throw Error('两次填写的新密码不一致');await request('/settings/password',{current:current.value,next:next.value});current.value=next.value=repeat.value='';return '密码已更新'},()=>!!(current.value&&next.value&&repeat.value));
 const logout=action('退出当前账号',async()=>{await request('/logout');location.reload()});account.append(logout);select(pages.has(settingsSection)?settingsSection:'image');
}
$('createIcons').onclick=()=>{generationMode='whole';generate().catch(fail)};
$('gallery').onclick=()=>themes().catch(fail);
$('marketPage').onclick=()=>market().catch(fail);
$('generatePage').onclick=()=>generate().catch(fail);
$('preferences').onclick=()=>settings().catch(fail);
$('tutorial').onclick=tutorial;
$('closeSheet').onclick=()=>$('sheet').close();
for(const [id,mode] of [['wholeMode','whole'],['matchMode','match']]){
 $(id).onclick=()=>{if(mode!==generationMode){generationMode=mode;generate().catch(fail)}};
}
for(const [id,target] of [['targetSun','sun'],['targetNas','nas']]){
 if(!$(id))continue;
 $(id).onclick=()=>{
  if(scope===target)return;
  scope=target;(view==='gallery'?themes():generate()).catch(fail);
 };
}
function start(){
 const params=new URLSearchParams(location.hash.slice(1));
 if(params.has('review')&&studioCommunity.enabled)return studioCommunity.reviewPage();
 if(params.has('market'))return market(params.get('author'));
 if(params.has('match'))return matchIcon({name:params.get('match'),theme:Number(params.get('theme'))});
 if(params.has('theme'))return themes(params.get('theme'));
 const loaded=themes();
 try{
  if(!localStorage.getItem('studio-tutorial-v1')){
   tutorial();localStorage.setItem('studio-tutorial-v1','seen');
  }
 }catch{/* The tutorial also has a persistent help button. */}
 return loaded;
}
start().catch(fail);
