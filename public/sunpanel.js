'use strict';
const themePages=new Map();
// Use alpha bounds so transparent padding does not change the displayed size.
async function themeImages(src,uniformInset=false){
 const img=new Image();img.src=src;await img.decode();
 const side=640,source=el('canvas');source.width=source.height=side;
 const ctx=source.getContext('2d'),fit=side/Math.max(img.naturalWidth,img.naturalHeight);
 const w=img.naturalWidth*fit,h=img.naturalHeight*fit;ctx.drawImage(img,(side-w)/2,(side-h)/2,w,h);
 const raster=ctx.getImageData(0,0,side,side),pixels=raster.data;
 const {left,right,top,bottom}=cleanIconPixels(pixels,side,side);ctx.putImageData(raster,0,0);
 const cw=right-left+1,ch=bottom-top+1;
 // Compare a sampled alpha silhouette with rounded squares of several corner radii.
 let tile=false;
 if(Math.min(cw,ch)/Math.max(cw,ch)>=0.94){
  for(const radius of [0,.08,.14,.2,.26,.32]){
   let errors=0;
   for(let y=0;y<40;y++)for(let x=0;x<40;x++){
    const dx=Math.max(0,Math.abs((x+.5)/40-.5)-(.5-radius));
    const dy=Math.max(0,Math.abs((y+.5)/40-.5)-(.5-radius));
    const offset=(top+Math.floor((y+.5)*ch/40))*side+left+Math.floor((x+.5)*cw/40);
    if((pixels[offset*4+3]>=32)!==(dx*dx+dy*dy<=radius*radius))errors++;
   }
   if(errors<=24){tile=true;break}
  }
 }
 function render(size,longEdge){
  const scale=longEdge/Math.max(cw,ch);
  const dw=Math.max(1,Math.round(cw*scale)),dh=Math.max(1,Math.round(ch*scale));
  const out=el('canvas');out.width=out.height=size;
  const paint=out.getContext('2d');paint.imageSmoothingQuality='high';
  paint.drawImage(source,left,top,cw,ch,Math.floor((size-dw)/2),Math.floor((size-dh)/2),dw,dh);
  return out;
 }
 return {tile,master:render(640,tile&&!uniformInset?640:615),small:render(256,tile&&!uniformInset?256:246)};
}
async function fitThemeSelection(call,scope,selected,onProgress){
 const unique=[...new Set(Object.values(selected))],replacements=new Map();
 let mixed=false;
 for(const id of unique){if(!(await themeImages('/'+scope+'-asset/'+id)).tile){mixed=true;break}}
 for(const id of unique){
  const {master,small}=await themeImages('/'+scope+'-asset/'+id,mixed),png=master.toDataURL('image/png');
  const {image}=await call('stageIcon',{png});
  await call('stageIcon',{layoutSource:image,layoutVersion:3,png});
  await call('stageIcon',{masterId:image,layoutVersion:3,png:small.toDataURL('image/png')});
  replacements.set(id,image);onProgress?.(replacements.size,unique.length);
 }
 return Object.fromEntries(Object.entries(selected).map(([id,image])=>[id,replacements.get(image)]));
}
async function prepareThemeLayout(call,scope,images){
 const {missing}=await call('themeSources',images?{images}:{});
 for(const source of missing){
  const {master,small}=await themeImages('/'+scope+'-asset/'+source);
  const {image}=await call('stageIcon',{layoutVersion:3,layoutSource:source,png:master.toDataURL('image/png')});
  await call('stageIcon',{layoutVersion:3,masterId:image,png:small.toDataURL('image/png')});
 }
}
async function openIconPage(local,applyThemeId){
 const scope=local==='nas'?'nas':local?'panel':'sun',prefix='/'+scope;
 const sunCall=async(op,data={})=>JSON.parse(await api(prefix+'/'+op,data));
 if(!themePages.has(scope))themePages.set(scope,{drafts:new Map(),checked:new Set()});
 const {drafts,checked}=themePages.get(scope);
 view=local?'panelicons':'sunpanel';render();for(const id of ['system','all','watch','preferences','gallery'])$(id)?.setAttribute('aria-pressed','false');
 $('heading').textContent='图标生成';$('count').textContent='';$('notice').textContent='';$('refresh').hidden=true;document.querySelector('.view-modes').hidden=true;
 const page=el('div',undefined,'sun-page');$('grid').classList.add('listing');$('grid').replaceChildren(page);
 const note=el('output');note.setAttribute('role','status');page.append(note);
 try{
 const state=await sunCall('list');if(!page.isConnected)return;
 $('count').textContent=state.items.length+' 个图标';
 const action=(label,fn)=>button(label,async e=>{const b=e.currentTarget;b.disabled=true;try{await fn()}catch(err){note.textContent=err.message}finally{b.disabled=false}});
 const field=(tag,value,label)=>{const n=el(tag);n.value=value;n.setAttribute('aria-label',label);return n};
 const panel=el('section',undefined,'panel sun-settings'),style=field('textarea',state.style,'统一提示词');style.rows=3;
 const section=(name,...children)=>{const box=el('details',undefined,'work-section');box.append(el('summary',name),...children);return box};
 const top=el('header',undefined,'prompt-head'),tools=el('div',undefined,'prompt-tools');top.append(el('h2','提示词'),tools);panel.append(top);
 const columns=el('div',undefined,'prompt-columns'),baseBox=el('section'),promptSection=el('section');
 columns.append(baseBox,promptSection);panel.append(columns);
 const baseText=el('p',state.base,'base-preview'),baseHead=el('header');
 function editBase(){
  if(!confirm('编辑默认构图规则？保存后会用于这个页面之后的图标生成。'))return;
  const content=dialog('编辑默认提示词'),editor=field('textarea',state.base,'默认提示词');editor.rows=7;editor.maxLength=2000;
  content.append(editor,action('保存',async()=>{state.base=(await sunCall('basePrompt',{value:editor.value})).base;baseText.textContent=state.base;$('sheet').close()}));
 }
 baseHead.append(el('h3','默认构图'),action('编辑',editBase),action('重置',async()=>{if(confirm('恢复初始构图规则？')){state.base=(await sunCall('basePrompt',{reset:true})).base;baseText.textContent=state.base}}));
 baseBox.append(baseHead,baseText);
 const updateSaved=mountStudioStyles({state,scope,style,section:promptSection,tools,call:sunCall});
 const effectiveStyle=()=>[state.base,style.value.trim()].join('\n\n');
 const result=el('output'),details=el('div',undefined,'connection-form'),url=field('input',state.url,'SunPanel 地址'),token=field('input','','API Token');url.placeholder='SunPanel 地址';token.type='password';token.placeholder=state.configured?'Token 已配置，留空沿用':'API Token';
 details.append(url,token,action('保存连接',async()=>{await sunCall('settings',{url:url.value,token:token.value});token.value='';result.textContent='连接设置已保存'}));if(!local){
  result.setAttribute('role','status');
  details.append(action('刷新图标列表',async()=>{
   result.textContent='正在同步 SunPanel 图标…';
   try{const catalog=await sunCall('refreshCatalog');for(const item of catalog.items){if(!rows.has(item.id))addRow(item);else rows.get(item.id).title.textContent=item.title}
    state.items=catalog.items;$('count').textContent=state.items.length+' 个图标';all.checked=checked.size===rows.size;
    result.textContent='新增 '+catalog.added+' 个 · 共 '+state.items.length+' 个图标';
   }catch(e){result.textContent=e.message}
  }),result);tools.append(action('连接设置',()=>dialog('SunPanel 连接设置').append(details)))
 }page.prepend(panel);
 if(!local)tools.append(action('日志',async()=>{const area=dialog('图标应用日志'),list=el('div',undefined,'icon-history');area.append(list);try{const {entries}=await sunCall('applyLog');for(const e of entries){const line=el('p');line.append(el('time',new Date(e.at).toLocaleString()),el('strong',e.title),el('span',e.result));list.append(line)}if(!entries.length)list.textContent='暂无应用记录'}catch(e){list.textContent=e.message}}));
 const bar=el('div',undefined,'sun-bar'),themes=el('select');themes.setAttribute('aria-label','选择主题');const options=rows=>{themes.replaceChildren(new Option('选择主题',''));for(const t of rows)themes.add(new Option(t.name,t.id))};options(state.themes);
 const themeName=field('input','','主题名（同名覆盖）');themeName.placeholder='主题名（同名覆盖）';
 const table=el('div',undefined,'panel sun-table'),rows=new Map();let batch=false,stopCount=0;
 const descriptionOf=d=>d.description.trim().slice(0,300);
 const references=state.references;
 const refFor=id=>references&&(references.rows[id]??references.all)?rows.get(id)?.current.src:'';
 function switchFor(label,id){
  const wrap=el('label',label,'reference-switch'),input=el('input');input.type='checkbox';input.setAttribute('role','switch');wrap.append(input);
  input.checked=id?(references.rows[id]??references.all):references.all;
  input.onchange=async()=>{input.disabled=true;try{Object.assign(references,await sunCall('reference',{id,all:!id,enabled:input.checked}));for(const [key,r] of rows)if(r.ref)r.ref.checked=references.rows[key]??references.all}catch(e){input.checked=!input.checked;note.textContent=e.message}finally{input.disabled=false}};
  return wrap;
 }

 const groupFor=id=>{const text=descriptionOf(rows.get(id).draft);return text?[...rows].filter(([key,r])=>descriptionOf(r.draft)===text&&refFor(key)===refFor(id)):[[id,rows.get(id)]]};
 const selectionKey=id=>'theme-selection:'+scope+':'+id;
 function remember(id,d){
  if(d.choice==null){localStorage.removeItem(selectionKey(id));return}
  localStorage.setItem(selectionKey(id),JSON.stringify({generation:state.drafts.find(r=>r.item===id)?.file||null,choice:d.choice,file:d.file||null,picked:d.choice===-2?d.picked:null,theme:d.choice===-1?d.theme:null}));
 }
 function choose(id,choice,source){
  for(const [key,r] of (choice===-1?[[id,rows.get(id)]]:groupFor(id))){
   r.draft.choice=choice;
   if(choice>=0){r.draft.file=source;delete r.draft.picked}
   if(choice===-2)r.draft.picked=source;
   if(choice===-1)r.draft.theme=source;
   remember(key,r.draft);r.paint();
  }
 }
 const run=async(fn,ids)=>{if(batch)return;if(!ids.length)throw Error('请先勾选图标');batch=true;const started=stopCount;let ok=0;try{if(fn==='generate')state.generationId=(await sunCall('generationState')).generationId;const queue=[...ids];const worker=async()=>{while(queue.length&&started===stopCount){const id=queue.shift();try{await rows.get(id)[fn]();ok++}catch(e){rows.get(id).status.textContent=e.message}}};await Promise.all(Array.from({length:fn==='generate'?Math.max(1,state.workers):1},worker));if(started===stopCount)note.textContent='完成 '+ok+' / '+ids.length+' 项'}finally{batch=false}};
 const applyThemeButton=action('应用整套主题',applySelectedTheme);
 bar.append(themes,action('载入主题',async()=>{if(!themes.value)throw Error('请先选择主题');const icons=await sunCall('theme',{theme:Number(themes.value)});for(const [id,img] of Object.entries(icons)){const row=rows.get(+id);if(row){row.draft.theme=img;row.draft.choice=-1;remember(+id,row.draft);row.paint()}}note.textContent='主题已载入，可逐项或整套应用'}),applyThemeButton,themeName,action('保存当前主题',async()=>{
  const name=(themeName.value.trim()||prompt('保存当前主题的名称')||'').trim();if(!name)return;themeName.value=name;note.textContent='正在保存当前主题…';
  const previous=state.themes.find(t=>t.name===name),base=previous?await sunCall('openTheme',{theme:previous.id}):null;
  if(previous&&!confirm('已存在「'+name+'」。覆盖会替换这套主题的图标，确定覆盖吗？')){note.textContent='已取消覆盖，可修改名称另存';themeName.focus();return}
  const selected={},snapshot=[...rows].map(([id,r])=>[id,{...r.draft}]);
  for(const [id,d] of snapshot){
   if(d.choice==null){
    if(base?.icons[id]){selected[id]=base.icons[id];continue}
    const current=rows.get(id).current.src.split('/').pop();selected[id]=(state.items.find(i=>i.id===id&&i.image===current)?.master)||current;continue;
   }
   if(d.choice===-1){selected[id]=d.theme;continue}
   if(d.choice===-2&&d.picked.startsWith(prefix+'-asset/')){selected[id]=d.picked.split('/').pop();continue}
   const src=d.choice===-2?d.picked:(await sheetChoices(prefix+'-draft/'+d.file))[d.choice].toDataURL('image/png');
   selected[id]=(await sunCall('stageIcon',{png:src})).image;
  }
  const fitted=await fitThemeSelection(sunCall,scope,selected);
  const saved=await sunCall('save',{selected:fitted,setLayout:1,complete:true,confirmOverwrite:!!previous,version:base?.version||null,name,style:style.value,descriptions:Object.fromEntries(snapshot.map(([id,d])=>[id,d.description]))});
  state.themes=(await sunCall('list')).themes;options(state.themes);themes.value=String(saved.id);note.textContent=saved.updated?'已覆盖同名主题':'已保存新主题'}));
 async function applySelectedTheme(){if(!themes.value)throw Error('请先选择主题');if(!confirm('将所选主题应用到对应的全部图标？'))return;
 const theme=+themes.value;
 if(scope==='nas'||scope==='sun'){
  note.textContent='正在切换主题…';
  const stored=await sunCall('openTheme',{theme});
  if(stored.setLayout!==1){
   const fitted=await fitThemeSelection(sunCall,scope,stored.icons);
   await sunCall('editTheme',{theme,version:stored.version,name:stored.name,style:stored.style,setLayout:1,rows:Object.fromEntries(Object.entries(fitted).map(([id,image])=>[id,{...stored.details[id],image}]))});
  }
  let result=await sunCall('applyTheme',{theme});
  if(result.missing){
   note.textContent='正在统一图标尺寸…';
   await prepareThemeLayout(sunCall,scope,result.missing);
   result=await sunCall('applyTheme',{theme});
  }
  if(!result.applied)throw Error('主题已变更，请重试');
  for(const [id,image] of Object.entries(result.applied)){const row=rows.get(+id);if(row){row.current.src=prefix+'-asset/'+image;row.status.textContent='已应用主题'}}
  note.textContent='主题已应用 · 更新 '+result.changed+' 个图标';return;
 }
 const icons=await sunCall('theme',{theme});const ids=Object.keys(icons).map(Number).filter(id=>rows.has(id));for(const id of ids){rows.get(id).draft.theme=icons[id];rows.get(id).draft.choice=-1;rows.get(id).paint()}await run('apply',ids)}
 const bulk=el('div',undefined,'sun-bar'),all=el('input');all.type='checkbox';const label=el('label');label.append(all,' 全选');all.onchange=()=>{for(const [id,r] of rows){r.check.checked=all.checked;all.checked?checked.add(id):checked.delete(id)}};
 bulk.append(label,action('生成所选',()=>{if(!checked.size)throw Error('请先勾选图标');const grouped=new Map();for(const id of checked){const d=rows.get(id).draft,key=JSON.stringify([descriptionOf(d)||id,refFor(id)]);const members=groupFor(id);if(members.some(([,r])=>!r.draft.file||r.draft.generatedDescription!==descriptionOf(r.draft)||r.draft.generatedStyle!==(refFor(r.id)?JSON.stringify([effectiveStyle(),refFor(r.id).split('/').pop()]):effectiveStyle())))grouped.set(key,id)}if(!grouped.size){note.textContent='所选图标已有候选。需要换一组时，点该行刷新。';return}return run('generate',[...grouped.values()])}),action('应用所选',()=>run('apply',[...checked])));
 bulk.append(action('全部停止',async()=>{stopCount++;const stopped=await sunCall('stop');state.generationId=stopped.generationId;note.textContent='已停止派发任务，并取消当前生成请求'}));
 bulk.append(action('清空全部候选',async()=>{if(!confirm('清空所有图标的候选图？'))return;await sunCall('clear',{all:true});for(const r of rows.values())r.reset()}));
 bulk.append(action('保存补充说明',async()=>{const values=Object.fromEntries([...rows].map(([id,r])=>[id,r.draft.description]));await sunCall('saveDescriptions',{values});for(const [id,r] of rows)r.markSaved(values[id]);note.textContent='全部图标的补充说明已保存'}));
 const commandBar=el('div',undefined,'command-bar');commandBar.append(bulk);if(references){const refBar=el('div',undefined,'reference-bar');refBar.append(switchFor('统一参考现有图标'),el('small','应用到本列表全部图标，仍可逐项调整。'));commandBar.append(refBar)}
 page.append(section('主题管理',bar),commandBar,table);const head=el('div',undefined,'sun-row sun-head');for(const h of ['图标 / 描述','候选图 · 三选一','操作'])head.append(el('strong',h));table.append(head);
 for(const item of state.items)addRow(item);
 arrangeWorkspace({page,table,rows,checked,all,panel,bar,bulk,commandBar,note,scope});
 if(applyThemeId){themes.value=String(applyThemeId);await applySelectedTheme()}
 function addRow(item){
 const draft=drafts.get(item.id)||{description:'',choices:[],choice:null};const saved=state.drafts.find(r=>r.item===item.id);if(draft.file!==saved?.file){draft.choice=null;draft.file=saved?.file}const last=JSON.parse(localStorage.getItem(selectionKey(item.id))||'null');if(last&&(last.generation??last.file??null)===(saved?.file||null))Object.assign(draft,last);const cacheKey='icon-description:'+scope+':'+item.id;
 draft.description=localStorage.getItem(cacheKey)??state.descriptions?.[item.id]??saved?.description??'';draft.generatedDescription=saved?.description||'';draft.generatedStyle=saved?.style||'';drafts.set(item.id,draft);
 const row=el('div',undefined,'sun-row'),identity=el('div',undefined,'sun-identity'),check=el('input'),current=el('img');check.type='checkbox';check.checked=checked.has(item.id);check.setAttribute('aria-label','选择 '+item.title);check.onchange=()=>{check.checked?checked.add(item.id):checked.delete(item.id);all.checked=checked.size===rows.size};current.src=prefix+'-asset/'+item.image;current.alt='';current.loading='lazy';const info=el('div'),description=field('input',draft.description,item.title+' 的描述');description.placeholder='补充图标描述';description.maxLength=300;
 let committed=state.descriptions?.[item.id]??saved?.description??'';
 const wrap=el('div',undefined,'description-input'),save=button('',async()=>{
  const value=description.value;save.disabled=true;
  try{await sunCall('description',{id:item.id,value});markSaved(value)}catch(e){note.textContent=e.message}finally{paintSave()}
 },'desc-save');
 save.title='保存补充说明';save.setAttribute('aria-label','保存 '+item.title+' 的补充说明');
 save.innerHTML='<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 4h13l3 3v13H4z M8 4v6h8V4 M8 20v-7h8v7"/></svg>';
 function paintSave(){save.disabled=description.value===committed}
 function markSaved(value){committed=value;if(description.value===value)localStorage.removeItem(cacheKey);paintSave()}
 description.oninput=()=>{draft.description=description.value;localStorage.setItem(cacheKey,description.value);paintSave()};paintSave();
 wrap.append(description,save);info.append(el('strong',item.title),wrap);identity.append(check,current,info);
 const picks=el('div',undefined,'sun-picks'),ops=el('div',undefined,'sun-ops'),status=el('small');const paint=()=>{generateButton.textContent=draft.file?'刷新':'生成';picks.replaceChildren();const variants=draft.file?[0,1,2].map(i=>[i,prefix+'-draft/'+draft.file]):[];if(draft.picked)variants.push([-2,draft.picked]);if(draft.theme)variants.push([-1,prefix+'-asset/'+draft.theme]);if(!variants.length)picks.append(el('span','待生成','muted'));for(const [i,src] of variants){const pick=button('',()=>choose(item.id,i,i===-2?draft.picked:i===-1?draft.theme:draft.file));pick.setAttribute('aria-label',i===-2?'图库图标':i===-1?'主题图标':'候选 '+(i+1));pick.setAttribute('aria-pressed',String(draft.choice===i));const img=el('img');img.alt='';if(i>=0){img.style.objectFit='cover';img.style.objectPosition=['left','center','right'][i]}img.src=src;pick.append(img);picks.append(pick)}};
 let working=false;
 const work=async(fn)=>{if(working)throw Error('此项正在处理');working=true;try{await fn()}catch(e){status.textContent=e.message;throw e}finally{working=false}};
 const generate=(refresh=false)=>work(async()=>{
  const started=stopCount,generationId=batch?state.generationId:(await sunCall('generationState')).generationId,members=groupFor(item.id),text=descriptionOf(draft),requestedStyle=style.value.trim(),signature=effectiveStyle();status.textContent='正在生成…';
  await sunCall('style',{style:requestedStyle});updateSaved(requestedStyle);if(started!==stopCount)throw Error('生成已停止');const result=await sunCall('generate',{generationId,id:item.id,ids:members.map(([id])=>id),description:text,refresh});
  for(const id of result.ids){const r=rows.get(id);Object.assign(r.draft,{file:result.file,choice:null,generatedDescription:text,generatedStyle:refFor(id)?JSON.stringify([signature,refFor(id).split('/').pop()]):signature});delete r.draft.theme;delete r.draft.picked;remember(id,r.draft);r.paint();r.status.textContent='请选择一张'}
 });
 const pickLibrary=()=>galleryGrid(dialog('从图库选择 · '+item.title),async src=>{const {image}=await sunCall('stageIcon',{png:src});choose(item.id,-2,prefix+'-asset/'+image);$('sheet').close()});
 const apply=()=>work(async()=>{
  if(draft.choice==null)throw Error('请先选择候选图');
  status.textContent='正在应用…';
  const master=draft.choice===-1?prefix+'-asset/'+draft.theme:draft.choice===-2?draft.picked:(await sheetChoices(prefix+'-draft/'+draft.file))[draft.choice].toDataURL('image/png');
  const {master:img,small}=await themeImages(master);
  const result=await sunCall('apply',{id:item.id,layoutVersion:3,png:small.toDataURL('image/png'),master:img.toDataURL('image/png')});
  current.src=prefix+'-asset/'+result.image;status.textContent=result.skipped?'已是当前图标，已跳过':'已应用'});
 const reset=()=>{draft.file=null;draft.choice=null;delete draft.theme;delete draft.picked;status.textContent='';remember(item.id,draft);paint()};
 const generateButton=action('生成',()=>generate(!!draft.file));
 const refControl=references?switchFor('参考现有图标',item.id):null;if(refControl)info.append(refControl);
 ops.append(generateButton,action('沿用当前',()=>choose(item.id,-1,current.src.split('/').pop())),action('图库',pickLibrary),action('应用',apply),action('清空',async()=>{await sunCall('clear',{id:item.id});reset()}),status);row.append(identity,picks,ops);table.append(row);paint();rows.set(item.id,{id:item.id,ref:refControl?.lastChild,generate,apply,status,check,paint,draft,reset,current,markSaved,title:info.firstChild});
 }
 }catch(e){note.textContent=e.message}
};

async function editGalleryTheme(scope,theme){
 const call=async(op,data={})=>JSON.parse(await api('/'+scope+'/'+op,{theme,...data}));
 const page=el('div',undefined,'sun-page'),notice=el('output'),grid=$('grid');
 grid.replaceChildren(page);page.append(notice);notice.setAttribute('role','status');
 try{
  const [t,state]=await Promise.all([call('openTheme'),call('list')]);if(!page.isConnected)return;
  $('heading').textContent='编辑主题';$('count').textContent=t.name;
  const panel=el('section',undefined,'panel sun-settings'),name=el('input'),style=el('textarea'),table=el('div',undefined,'panel sun-table'),rows=new Map();
  name.value=t.name;name.maxLength=80;style.value=t.style;style.rows=3;style.maxLength=2000;
  const field=(label,input)=>{const node=el('label',label);node.append(input);return node};
  const section=el('section');
  panel.append(field('主题名称',name),section);page.prepend(panel);
  mountStudioStyles({state,scope,style,section,call,theme:t});
  if(t.legacy)notice.textContent='此主题未记录风格，已填入当前生成风格。保存主题后生效。';
  let pending=0;
  const act=(label,fn)=>button(label,async e=>{const b=e.currentTarget;b.disabled=true;pending++;try{await fn()}catch(err){notice.textContent=err.message}finally{pending--;b.disabled=false}});
  const actions=el('div',undefined,'sun-bar');
  async function saveEdits(copy){
   if(pending>1)throw Error('请等待当前图标操作完成');
   const title=copy?prompt('新主题名称',name.value===t.name?t.name.slice(0,76)+'（副本）':name.value):name.value;
   if(title===null)return;
   if(!title.trim()||title.trim().length>80)throw Error('主题名称为 1–80 字');
   if(!copy&&!confirm('确定保存修改并覆盖主题「'+t.name+'」吗？'))return;
   const selected=Object.fromEntries([...rows].map(([id,row])=>[id,row.image]));
   const unchanged=t.setLayout===1&&Object.keys(selected).length===Object.keys(t.icons).length&&Object.entries(selected).every(([id,image])=>t.icons[id]===image);
   const fitted=unchanged?selected:await fitThemeSelection(call,scope,selected);
   await call(copy?'copyTheme':'editTheme',{version:t.version,name:title.trim(),style:style.value,setLayout:1,rows:Object.fromEntries([...rows].map(([id,row])=>[id,{...row,image:fitted[id]}]))});
   $('gallery').click();
  }
  actions.append(act('保存主题',()=>saveEdits(false)),act('保存为新主题',()=>saveEdits(true)),button('返回图库',()=>$('gallery').click()));page.append(actions,table);
  for(const [id,image] of Object.entries(t.icons)){
   const item=state.items.find(i=>String(i.id)===id),title=item?.title||id,detail=t.details[id]||{};
   const model={image,description:detail.description||'',file:detail.file||null};rows.set(id,model);
   const row=el('div',undefined,'sun-row'),identity=el('div',undefined,'sun-identity'),preview=el('img'),info=el('div'),description=el('input'),picks=el('div',undefined,'sun-picks'),ops=el('div',undefined,'sun-ops');
   description.placeholder='补充图标描述';description.maxLength=300;description.value=model.description;description.oninput=()=>model.description=description.value;description.setAttribute('aria-label',title+' 的补充描述');
   preview.src='/'+scope+'-asset/'+image;preview.alt='已选图标';info.append(el('strong',title),description);identity.append(preview,info);
   async function select(src){const staged=await call('stageIcon',{png:src});model.image=staged.image;preview.src='/'+scope+'-asset/'+model.image}
   function paint(){picks.replaceChildren();if(!model.file)return;
    const src='/'+scope+'-draft/'+model.file;
    for(let i=0;i<3;i++){const b=act('',async()=>{await select((await sheetChoices(src))[i].toDataURL('image/png'));for(const p of picks.children)p.setAttribute('aria-pressed',String(p===b))});b.setAttribute('aria-label',title+' 候选 '+(i+1));const img=el('img');img.src=src;img.alt='';img.style.objectFit='cover';img.style.objectPosition=['left','center','right'][i];b.append(img);picks.append(b)}
   }
   ops.append(act('生成三张',async()=>{const result=await call('themeGenerate',{version:t.version,id:Number(id),style:style.value,description:model.description});model.file=result.file;paint()}),act('从图库选择',()=>galleryGrid(dialog('选择图标'),async src=>{await select(src);$('sheet').close()})),button('移出主题',()=>{rows.delete(id);row.remove()}));
   row.append(identity,picks,ops);table.append(row);paint();
  }
 }catch(e){notice.textContent=e.message}
}

// Share the controls across the board and the standalone studio. The existing
// handlers still own generation, image processing, storage and application.
function arrangeWorkspace({page,table,rows,checked,all,panel,bar,bulk,commandBar,note,scope}){
 const title=$('heading'),prompt=panel.querySelector('.prompt-head');
 if($('targets'))title.textContent='图标生成';
 const caption=prompt.querySelector('h2');
 const disclosure=button('生成设置',()=>setExpanded(form.hidden),'prompt-toggle');
 caption.replaceChildren(disclosure);
 // Keep SunPanel tools accessible alongside the collapsed library on phones.
 for(const [i,b] of [...prompt.querySelectorAll('.prompt-tools .mini-btn')].entries()){
  const label=el('span',b.textContent);
  b.title=label.textContent;b.setAttribute('aria-label',label.textContent);
  const mark=studioStyleIcon(i===0?'M9 15l6-6M10 7l2-2a5 5 0 0 1 7 7l-2 2M14 17l-2 2a5 5 0 0 1-7-7l2-2':'M4 11a8 8 0 1 1 2 7M4 5v6h6M12 8v5l3 2');
  b.replaceChildren(mark,label);
 }
 const form=panel.querySelector('.prompt-columns');
 const [base,style]=form.children;
 base.querySelector('.base-preview').classList.add('sunny-scroll-area');
 const editor=style.querySelector('textarea');
 editor.placeholder='描述图标的材质、配色和光影…';
 editor.rows=3;
 form.prepend(style);
 const manager=bar.closest('details');
 manager.classList.add('theme-manager');
 panel.append(manager);
 function setExpanded(expanded){
  disclosure.setAttribute('aria-expanded',String(expanded));form.hidden=!expanded;
 }
 form.id='promptOptions';disclosure.setAttribute('aria-controls',form.id);
 setExpanded(!!themePages.get(scope)?.styleDraft||!matchMedia('(max-width:580px)').matches);
 const tool=el('div',undefined,'batch-tools'),lookup=el('label',undefined,'search-field');
 const search=el('input');search.type='search';search.placeholder='搜索图标';search.setAttribute('aria-label','按名称搜索图标');
 const magnifier=document.createElementNS('http://www.w3.org/2000/svg','svg');
 magnifier.setAttribute('viewBox','0 0 24 24');magnifier.setAttribute('class','glyph');magnifier.setAttribute('aria-hidden','true');
 const path=document.createElementNS(magnifier.namespaceURI,'path');
 path.setAttribute('d','M18 10.5a7.5 7.5 0 1 1-15 0 7.5 7.5 0 1 1 15 0ZM16 16l5 5');magnifier.append(path);
 lookup.append(magnifier,search);
 const [label,generate,apply,stop,clear,save]=bulk.children;
 for(const task of [generate,apply]){
  task.addEventListener('click',event=>{
   const hidden=[...checked].filter(id=>rows.get(id)?.check.closest('.sun-row').hidden).length;
   if(hidden&&!confirm('已选 '+checked.size+' 个图标，其中 '+hidden+' 个在当前筛选之外。仍要'+task.textContent+'吗？'))event.stopImmediatePropagation();
  },true);
 }
 generate.classList.add('primary');stop.classList.add('stop');clear.classList.add('danger');
 const selection=el('span',undefined,'selection-count');selection.setAttribute('aria-live','polite');
 const reset=button('取消选择',()=>{checked.clear();for(const r of rows.values())r.check.checked=false;update()},'inline-link');
 tool.append(lookup,label,selection,reset);
 const more=el('details',undefined,'extra-actions'),menu=el('div',undefined,'sun-bar');
 menu.append(save,clear);more.append(el('summary','更多操作'),menu);
 bulk.append(more);bulk.prepend(tool);
 commandBar.classList.add('panel');commandBar.append(note);
 const empty=el('p','','blank');table.append(empty);
 const noItems=scope==='sun'?'尚未读取到应用，请在连接设置中刷新图标列表。':'暂时没有可用的图标。';
 function update(){
  const term=search.value.trim().toLowerCase();
  let selected=0,visible=0;
  for(const id of checked)if(!rows.has(id))checked.delete(id);
  for(const r of rows.values()){
   const row=r.check.closest('.sun-row');
   row.hidden=!!term&&!r.title.textContent.toLowerCase().includes(term);
   if(row.hidden)continue;
   visible++;
   if(r.check.checked)selected++;
  }
  all.checked=visible>0&&visible===selected;all.indeterminate=selected>0&&selected<visible;all.disabled=!visible;
  label.lastChild.textContent=term?' 全选结果':' 全选';
  const outside=checked.size-selected;
  selection.textContent='已选 '+checked.size+(outside?'（含筛选外 '+outside+' 项）':'');
  reset.hidden=!checked.size;
  empty.hidden=visible>0;empty.textContent=rows.size?'没有匹配的图标':noItems;
 }
 all.onchange=()=>{
  for(const [id,r] of rows){
   if(r.check.closest('.sun-row').hidden)continue;
   r.check.checked=all.checked;if(all.checked)checked.add(id);else checked.delete(id);
  }
  update();
 };
 search.oninput=update;
 table.addEventListener('change',e=>{if(e.target.matches('.sun-identity > input[type=checkbox]'))update()});
 // A catalog refresh can add rows without navigating away from this page.
 new MutationObserver(update).observe(table,{childList:true});
 const closeMenu=()=>{more.open=false};
 more.onkeydown=e=>{if(e.key==='Escape'){closeMenu();more.firstChild.focus()}};
 menu.onclick=closeMenu;
 more.addEventListener('focusout',e=>{if(e.relatedTarget&&!more.contains(e.relatedTarget))closeMenu()});
 page.addEventListener('pointerdown',e=>{if(!more.contains(e.target))closeMenu()});
 update();
}

function studioStyleIcon(path){
 const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');
 const shape=document.createElementNS(svg.namespaceURI,'path');
 shape.setAttribute('d',path);
 svg.setAttribute('viewBox','0 0 24 24');svg.setAttribute('class','glyph');svg.setAttribute('aria-hidden','true');
 svg.append(shape);return svg;
}

// The library is shared. Only the generator writes the current style.
function mountStudioStyles({state,scope,style,section,tools,call,theme}){
 const header=el('header'),icon=studioStyleIcon;
 const presets=new Map((state.presets||[]).map(p=>[p.name,p.style]));
 const sheet=$('sheet');
 const pageState=theme?null:themePages.get(scope);
 if(pageState?.styleDraft?.text.trim()===state.style.trim())delete pageState.styleDraft;
 const draft=pageState?.styleDraft;
 if(draft)style.value=draft.text;
 let saved=(theme?.style??state.style).trim(),undoValue=draft?.undo??null;
 let selected=draft?.selected||'',source=draft?.source||'',saving=false;
 const value=()=>style.value.trim();
 const mark=name=>{
  const swatch=el('span',undefined,'style-swatch');
  let hash=57;
  for(const ch of name)hash=(Math.imul(hash,59)+ch.codePointAt(0))>>>0;
  swatch.style.setProperty('--swatch',String(hash%360));
  if(!name)swatch.classList.add('original');
  swatch.setAttribute('aria-hidden','true');
  return swatch;
 };
 const library=button('',openLibrary,'style-switch');
 const shortcut=button('',openLibrary,'style-shortcut');
 for(const b of [library,shortcut])b.setAttribute('aria-haspopup','dialog');
 tools?.append(shortcut);
 const store=button('',openSave,'style-store');
 store.append(icon('M6 21V5a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v16l-6-4zM9 10h6M12 7v6'),el('span','存为预设'));
 store.setAttribute('aria-haspopup','dialog');
 header.append(el('h3','风格提示词'),store);
 section.classList.add('style-editor');
 style.setAttribute('aria-label','风格提示词');
 style.maxLength=2000;
 style.classList.add('sunny-scroll-area');
 const foot=el('div',undefined,'style-actions');
 const count=el('span',undefined,'style-count');
 const expand=button('',()=>{
  const large=style.classList.toggle('style-large');
  expand.setAttribute('aria-expanded',String(large));
  expand.title=large?'收起编辑区':'展开编辑区';
  expand.setAttribute('aria-label',expand.title);
  if(!large)style.scrollIntoView({block:'nearest'});
 },'style-expand');
 expand.append(icon('M9 4H4v5M15 4h5v5M20 15v5h-5M9 20H4v-5'));
 style.id='studioStylePrompt';
 style.placeholder='描述图标的材质、配色和光影…';
 expand.setAttribute('aria-controls',style.id);
 expand.setAttribute('aria-expanded','false');
 expand.title='展开编辑区';expand.setAttribute('aria-label',expand.title);
 const status=el('output',undefined,'style-message');
 status.setAttribute('role','status');
 const undo=button('撤销',()=>{
  if(undoValue===null)return;
  style.value=undoValue.text;selected=undoValue.selected;source=undoValue.source;undoValue=null;
  refresh('已恢复上一次编辑');style.focus({preventScroll:true});
 },'style-undo');
 const save=theme?el('span',undefined,'style-hint'):button('保存风格',async()=>{
  const text=value();
  if(!text||saving)return;
  saving=true;refresh();
  try{await call('style',{style:text});setSaved(text)}
  catch(e){refresh(e.message,true)}
  finally{saving=false;refresh(status.textContent,status.classList.contains('error'))}
 },'mini-btn primary');
 foot.append(expand,count,undo,save);
 section.append(header,library,style,foot,status);
 function setSaved(text){
  saved=text;
  if(pageState?.styleDraft?.text.trim()===text)delete pageState.styleDraft;
  if(text===value())undoValue=null;
  refresh(text===value()?'已保存当前风格':'');
 }
 function refresh(message='',error=false){
  const text=value();
  if(!selected||presets.get(selected)!==text)
   selected=[...presets].find(([,s])=>s===text)?.[0]||'';
  const title=selected||source||(theme&&text===saved&&!theme.legacy?'主题原风格':text?'自定义风格':'选择风格');
  const total=presets.size+' 款';
  library.replaceChildren(mark(selected||source),el('strong',title),el('small','风格库 · '+total),icon('m9 5 7 7-7 7'));
  library.setAttribute('aria-label','风格库，'+title+'，'+total);
  shortcut.replaceChildren(icon('m3 8 9-5 9 5-9 5zM3 12l9 5 9-5M3 16l9 5 9-5'),el('span','风格库'),el('small',String(presets.size)));
  shortcut.setAttribute('aria-label','风格库，'+total);
  count.textContent=style.value.length+' / 2000';
  store.disabled=!text||saving;
  if(theme){
   save.textContent='随主题保存';
  }else{
   save.disabled=!text||saving||text===saved;
   save.textContent=saving?'保存中…':text===saved?'已保存':'保存风格';
   if(section.isConnected){
    if(text===saved)delete pageState.styleDraft;
    else pageState.styleDraft={text:style.value,undo:undoValue,source,selected};
   }
  }
  undo.hidden=!undoValue||undoValue.text===style.value;
  status.classList.toggle('error',error);status.textContent=message;
 }
 function openLibrary(){
  const content=dialog('风格库');
  const wrap=el('div',undefined,'style-library');
  const finder=el('div',undefined,'style-search');
  const search=el('input');search.type='search';search.setAttribute('aria-label','搜索风格');
  finder.append(icon('M18 10.5a7.5 7.5 0 1 1-15 0 7.5 7.5 0 0 1 15 0ZM16 16l5 5'),search);
  const list=el('div',undefined,'style-options sunny-scroll-area');
  const tabs=el('div',undefined,'switcher style-tabs');
  tabs.setAttribute('role','group');tabs.setAttribute('aria-label','风格来源');
  let fromThemes=false,requestId=0;
  const savedTab=button('我的预设',()=>switchTab(false),'style-tab');
  const themeTab=button('从主题取用',()=>switchTab(true),'style-tab');
  tabs.append(savedTab,themeTab);
  const feedback=el('output',undefined,'style-feedback');feedback.setAttribute('role','status');
  const platform=scope==='nas'?'绿联 NAS':'SunPanel';
  function switchTab(useThemes){
   fromThemes=useThemes;search.value='';
   savedTab.setAttribute('aria-pressed',String(!useThemes));
   themeTab.setAttribute('aria-pressed',String(useThemes));
   search.placeholder=useThemes?'搜索'+platform+'主题名称':'搜索名称或提示词';
   show();
  }
  function applyText(text,key,origin){
   if(text!==style.value){
    undoValue={text:style.value,selected,source};
    style.value=text;
   }
   selected=key;source=origin;style.scrollTop=0;
   const toggle=section.closest('.sun-settings').querySelector('.prompt-toggle');
   if(toggle?.getAttribute('aria-expanded')==='false')toggle.click();
   sheet.close();refresh();library.focus({preventScroll:true});
   library.scrollIntoView({block:'nearest'});
  }
  function show(){
   requestId++;feedback.textContent='';
   const q=search.value.trim().toLowerCase();
   list.replaceChildren();
   const entries=fromThemes?state.themes:[...presets].map(([name,style])=>({name,style}));
   const rows=entries.filter(r=>r.name.toLowerCase().includes(q)||(!fromThemes&&r.style.toLowerCase().includes(q)));
   if(!fromThemes)rows.sort((a,b)=>Number(b.name===selected)-Number(a.name===selected)||a.name.localeCompare(b.name,'zh-CN'));
   for(const {id,name,style:text} of rows){
    const active=!fromThemes&&name===selected;
    const pick=button('',async()=>{
     if(!fromThemes){applyText(text,name,'');return}
     // Fetch only the selected theme. Never replace images or the current theme's version.
     const token=++requestId;
     feedback.textContent='正在读取风格…';pick.disabled=true;
     try{
      const data=await call('openTheme',{theme:id});
      if(token!==requestId||!sheet.open||!wrap.isConnected||!section.isConnected)return;
      // The original NAS icon set used its own title as a placeholder.
      if(data.legacy||!data.style?.trim()||(scope==='nas'&&data.name==='绿联原始图标'&&data.style.trim()===data.name))
       throw Error('该主题没有单独保存风格提示词。');
      applyText(data.style,'',data.name);
     }catch(e){if(token===requestId)feedback.textContent=e.message}
     finally{pick.disabled=false}
    },'style-option');
    if(!fromThemes)pick.setAttribute('aria-pressed',String(active));
    pick.setAttribute('aria-label',name);
    const copy=el('span',undefined,'style-option-text');
    copy.append(el('strong',name),el('small',fromThemes?platform:text.length+' 字'));
    pick.append(mark(name),copy);
    if(active)pick.append(icon('m5 12 4 4L19 6'));
    if(fromThemes)pick.append(icon('m9 5 7 7-7 7'));
    list.append(pick);
   }
   if(!rows.length)list.append(el('p',q?'没有匹配项，换个关键词试试。':fromThemes?'当前平台还没有保存的主题。':'暂无预设，编辑提示词后可存为预设。','muted'));
   list.scrollTop=0;
  }
  search.oninput=show;
  search.onkeydown=e=>{
   if(e.key==='ArrowDown'&&!e.isComposing){e.preventDefault();list.querySelector('button')?.focus()}
  };
  wrap.append(tabs,finder,feedback,list);content.append(wrap);
  switchTab(!presets.size&&state.themes.length>0);
  if(matchMedia('(pointer:fine)').matches)search.focus();
 }
 function openSave(){
  const text=value();
  if(!text)return;
  const content=dialog('存为预设');
  const form=el('form',undefined,'style-save-form');
  const name=el('input');name.type='text';name.value=selected||source||theme?.name||'';name.maxLength=80;name.required=true;
  name.placeholder='给这套风格起个名字';name.autocomplete='off';
  const message=el('output');message.setAttribute('role','status');
  const cancel=button('取消',()=>sheet.close());
  const confirm=el('button','保存预设','mini-btn primary');confirm.type='submit';
  const actions=el('div',undefined,'style-save-actions');actions.append(cancel,confirm);
  const label=el('label','预设名称');label.append(name);
  form.append(label,el('p','预设可在 SunPanel 和绿联 NAS 中共用。','muted'),message,actions);content.append(form);
  let approvedName='';
  name.oninput=()=>{approvedName='';message.textContent='';confirm.textContent='保存预设'};
  form.onsubmit=async e=>{
   e.preventDefault();
   if(confirm.disabled)return;
   const key=name.value.trim();
   if(!key){message.textContent='请输入预设名称';name.focus();return}
   if(presets.has(key)&&presets.get(key)!==text&&approvedName!==key){
    approvedName=key;message.textContent='同名预设已存在。可修改名称或确认覆盖。';
    confirm.textContent='确认覆盖';return;
   }
   name.disabled=confirm.disabled=cancel.disabled=true;
   confirm.textContent='保存中…';
   try{
    if(presets.get(key)!==text)await call('savePreset',{name:key,style:text});
    presets.set(key,text);selected=key;source='';
    if(form.isConnected&&sheet.open)sheet.close();
    refresh('已存入风格库');
   }catch(e){message.textContent=e.message}
   finally{
    name.disabled=confirm.disabled=cancel.disabled=false;
    confirm.textContent=approvedName===key?'确认覆盖':'保存预设';
   }
  };
  name.focus();name.select();
 }
 style.addEventListener('input',()=>{undoValue=null;source='';refresh()});
 refresh();
 return setSaved;
}
