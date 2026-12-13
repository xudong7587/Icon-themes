'use strict';
const request=async(route,data)=>JSON.parse(await api(route,data));
function fail(err){$('notice').textContent=err.message}
function action(label,fn){return button(label,async e=>{const b=e.currentTarget;b.disabled=true;try{await fn()}catch(err){fail(err)}finally{b.disabled=false}})}
function page(title,mode){view=mode;render();$('heading').textContent=title;$('notice').textContent='';$('count').textContent='';$('grid').className='listing';const box=el('div',undefined,'sun-page');$('grid').replaceChildren(box);return box}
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
function browseTheme(theme){
 const content=dialog(theme.name+' · '+theme.entries.length+' 个图标');
 const icons=el('ul',undefined,'theme-icons');
 const toggle=button('名称',()=>{
  const visible=icons.classList.toggle('show-names');toggle.setAttribute('aria-pressed',String(visible));
 });
 toggle.setAttribute('aria-label','显示图标名称');toggle.setAttribute('aria-pressed','false');toggle.classList.add('theme-name-toggle');
 $('closeSheet').before(toggle);
 $('sheet').addEventListener('close',()=>toggle.remove(),{once:true});
 for(const [index,entry] of theme.entries.entries()){
  const tile=el('li'),img=el('img');img.src=entry.src;img.alt='';img.loading='lazy';img.decoding='async';
  const open=button('',()=>inspectIcon(theme.entries,index),'icon-zoom');open.setAttribute('aria-label','放大 '+entry.name);open.append(img,el('span',entry.name));tile.append(open);icons.append(tile);
 }
 content.append(button('匹配新图标',()=>{$('sheet').close();matchIcon({theme:theme.id})}),icons);
 if(!theme.entries.length)content.append(el('p','这个主题还没有图标。','muted'));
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
  show('已应用 · '+(result.individual?Object.keys(stored.icons).length:Object.keys(result.applied).length)+' 个图标',1,1);
 }finally{polling=false}
}
async function themes(openId){
 const box=page('我的主题','gallery'),current=scope;
 box.append(el('p','正在读取主题…','muted'));
 const list=await request('/'+current+'/folders').catch(err=>{box.replaceChildren();throw err});
 if(!box.isConnected)return;
 const gaps=el('section',undefined,'panel theme-gaps');gaps.hidden=true;
 showGaps(current,gaps,list).catch(err=>{gaps.hidden=false;gaps.textContent=err.message});
 if(!box.isConnected)return;
 $('count').textContent=(current==='sun'?'SunPanel':'绿联 NAS')+' · '+list.length+' 套主题';
 const grid=el('div',undefined,'theme-cards'),empty=el('div',undefined,'panel blank');
 box.replaceChildren(gaps,grid,empty);
 if(!list.length){
  grid.hidden=true;empty.append(el('h2','还没有保存的主题'),el('p','生成一组图标后，就可以在这里预览和应用。'),action('前往图标生成',generate));return;
 }
 const addMissing=button('匹配新图标',()=>matchIcon({name:$('themeSearch').value.trim()}));
 empty.append(el('p','没有找到匹配的主题或图标'),addMissing,button('清除搜索',()=>{$('themeSearch').value='';filter();$('themeSearch').focus()}));
 const icon=id=>$(id).content.cloneNode(true);
 const cards=list.map((t,index)=>{
  const card=el('article',undefined,'panel theme-card'),preview=el('div',undefined,'theme-preview'),ops=el('div',undefined,'theme-actions');
  preview.dataset.tint=index%6;
  for(const e of t.entries.slice(0,8)){
   const im=el('img');im.src=e.src;im.alt='';im.loading='lazy';im.decoding='async';preview.append(im);
  }
  if(!t.entries.length)preview.append(el('span','暂无图标'));
  const progress=el('progress'),label=el('output');progress.hidden=true;progress.setAttribute('aria-label','主题应用进度');label.setAttribute('role','status');
  const apply=action('应用',async()=>{
   if(!confirm('将「'+t.name+'」应用到 '+(current==='sun'?'SunPanel':'绿联 NAS')+'？只会替换已匹配的图标，其他图标保持原样。'))return;
   try{await applyGalleryTheme(current,t,progress,label)}catch(e){progress.hidden=true;label.textContent='应用失败：'+e.message}
  });
  apply.classList.add('apply-theme');apply.disabled=!t.entries.length;
  const edit=action('',()=>{
   document.querySelector('main').dataset.view='edit';
   $('themeLookup').hidden=$('createIcons').hidden=$('targets').hidden=true;
   window.scrollTo(0,0);return editGalleryTheme(current,t.id);
  }),remove=action('',async()=>{
   if(!confirm('删除主题「'+t.name+'」？'))return;
   const {version}=await request('/'+current+'/openTheme',{theme:t.id});
   await request('/'+current+'/deleteTheme',{theme:t.id,version});
   if(box.isConnected)await themes();
  });
  for(const [b,title,symbol] of [[edit,'编辑','editMark'],[remove,'删除','trashMark']]){
   b.className='theme-tool';b.title=title;b.setAttribute('aria-label',title+'主题 '+t.name);b.append(icon(symbol));
  }
  ops.append(edit,remove,apply);
  const line=el('div',undefined,'theme-meta'),summary=el('div'),title=el('h2'),open=button(t.name,()=>browseTheme(t),'theme-open');
  open.setAttribute('aria-label','浏览主题：'+t.name);open.setAttribute('aria-haspopup','dialog');open.title=t.name;title.append(open);
  summary.append(title,el('p',t.entries.length+' 个图标','muted'));line.append(summary,ops);
  card.append(preview,line,progress,label);grid.append(card);return card;
 });
 function filter(){
  const query=$('themeSearch').value.toLowerCase().trim();
  let matches=0;
  list.forEach((t,i)=>{
   const show=!query||t.name.toLowerCase().includes(query)||t.entries.some(e=>e.name?.toLowerCase().includes(query));
   cards[i].hidden=!show;if(show)matches++;
  });
  grid.hidden=!matches;empty.hidden=!!matches;
 }
 $('themeSearch').oninput=filter;filter();
 if(openId){
  const t=list.find(t=>t.id===Number(openId));
  if(t)browseTheme(t);else fail(Error('主题已被删除'));
 }
}
function generate(prefill){return generationMode==='match'?openMatchPage(scope,prefill):openIconPage(scope==='nas'?'nas':false)}
function matchIcon(prefill={}){generationMode='match';return generate(prefill).catch(fail)}
async function showGaps(current,gaps,list){
 const info=await request('/'+current+'/coverage');
 if(!info.missing.length||!gaps.isConnected)return;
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
async function market(){
 const box=page('主题市场','market');box.className='market-panel panel';
 await mountMarket(box,{request:(op,data)=>request('/sun/'+op,data),onOpen:id=>{scope='sun';return themes(id)}});
}
function tutorial(){
 const content=dialog('第一次制作图标');
 const steps=el('ol',undefined,'tutorial-steps');
 const topics=[
  ['先看看内置主题','打开「我的主题」预览图标。要应用到 SunPanel，先在系统设置连接并同步应用列表。已有主题可以直接使用。'],
  ['配置图片服务','在「系统设置 → 图片服务」填写自己的 API Key。生成时会把名称、功能、提示词和所选参考图发送给 OpenAI，可能产生费用。'],
  ['选择生成方式','制作新风格选「生成整套主题」。已有主题缺少应用时选「匹配新图标」，填名称和功能，按需上传参考图。'],
  ['每套挑一张','选择一个或多个主题。每套得到 3 个候选，选好后保存到原主题。回到「我的主题」点应用，才会替换设备图标。']
 ];
 topics.forEach(([title,text],i)=>{
  const row=el('li'),details=el('div');
  details.append(el('strong',title),el('p',text));row.append(el('span',String(i+1)),details);steps.append(row);
 });
 const actions=el('div',undefined,'guide-actions');
 const next=fn=>()=>{$('sheet').close();fn?.()};
 actions.append(button('先看主题',next(()=>$('gallery').click())),button('匹配新图标',next(()=>matchIcon())),button('配置图片服务',next(()=>{settingsSection='image';$('preferences').click()}),'mini-btn primary'));
 content.append(steps,actions);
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
 const storage=section('nas','绿联 NAS'),disk=card(storage,'nas','系统图标目录',info.nas.path);
 const enabled=row(disk,'启用本机目录',input('checkbox'),'已识别 '+info.nas.count+' 个应用');enabled.checked=info.nas.enabled;if(info.nas.error)disk.body.append(el('p',info.nas.error));if(!info.nas.mounted){enabled.disabled=!enabled.checked;disk.body.append(el('p','未挂载绿联图标目录。仍可制作和浏览主题。'))}enabled.setAttribute('role','switch');
 command(disk,'保存 NAS 设置',async()=>{await request('/settings/nas',{enabled:enabled.checked});info.nas.enabled=enabled.checked;return '目录设置已保存'},()=>enabled.checked!==info.nas.enabled);
 const account=section('account','账号'),session=card(account,'account','登录有效期','当前浏览器保存后立即生效');
 const days=row(session,'有效天数',input('number',info.days),'可设置 1 至 365 天');days.min=1;days.max=365;
 command(session,'保存有效期',async()=>{const n=Number(days.value);await request('/settings/session',{days:n});info.days=n;return '登录有效期已更新'},()=>Number(days.value)!==info.days);
 const pw=card(account,'account','修改登录密码','保存后，其他浏览器需要重新登录。');
 const current=row(pw,'当前密码',input('password')),next=row(pw,'新密码',input('password'),'至少 10 个字符'),repeat=row(pw,'确认新密码',input('password'));current.autocomplete='current-password';next.autocomplete=repeat.autocomplete='new-password';
 command(pw,'更新密码',async()=>{if(next.value!==repeat.value)throw Error('两次填写的新密码不一致');await request('/settings/password',{current:current.value,next:next.value});current.value=next.value=repeat.value='';return '密码已更新'},()=>!!(current.value&&next.value&&repeat.value));
 const logout=action('退出当前账号',async()=>{await request('/logout');location.reload()});account.append(logout);select(settingsSection);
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
 $(id).onclick=()=>{
  if(scope===target)return;
  scope=target;(view==='gallery'?themes():generate()).catch(fail);
 };
}
function start(){
 const params=new URLSearchParams(location.hash.slice(1));
 if(params.has('market'))return market();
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
