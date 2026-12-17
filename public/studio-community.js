'use strict';
const studioCommunity=(()=>{
 const enabled=document.body.dataset.cloud==='on';
 const ask=(op,data)=>request('/community/'+op,data);
 const account=$('cloudProfile'),publish=$('cloudPublish'),history=$('cloudMine'),review=$('cloudReview');
 const avatar=src=>'data:image/webp;base64,'+src;
 function portrait(user){
  if(!user?.avatar)return el('span',user?.username?.slice(0,1)||'＋','cloud-avatar');
  const image=el('img',undefined,'cloud-avatar');image.alt='';image.src=avatar(user.avatar);return image;
 }
 function line(...children){const row=el('div',undefined,'cloud-row');row.append(...children);return row}
 function field(label,input){const row=el('label',label);row.append(input);return row}
 function feedback(){
  const msg=el('output',undefined,'cloud-warning');msg.setAttribute('role','status');return msg;
 }
 function pane(title){
  const wrap=el('div',undefined,'cloud-pane');
  dialog(title).append(wrap);return wrap;
 }
 function shown(wrap){return wrap.isConnected&&$('sheet').open}
 function profile(info,done){
  const host=pane('市场账号'),user=info.user,name=el('input'),message=feedback(),check=feedback();
  name.value=user?.username||info.username||'';name.placeholder='2–24 个字符';name.autocomplete='off';name.autocapitalize='none';
  name.spellcheck=false;name.required=true;
  const canvas=el('canvas'),file=el('input'),zoom=el('input');
  file.type='file';file.accept='image/png,image/jpeg,image/webp';file.hidden=true;
  canvas.width=canvas.height=100;canvas.setAttribute('aria-label','头像预览');
  zoom.type='range';zoom.min='1';zoom.max='4';zoom.step='0.01';zoom.value='1';
  const pick=button(user?.avatar?'更换头像':'选择头像',()=>file.click());
  const size=field('缩放',zoom);size.hidden=true;
  const tools=el('div',undefined,'cloud-crop');
  tools.append(pick,file,el('small','100 × 100 · WebP','muted'),size);
  const holder=el('div',undefined,'cloud-face');holder.append(portrait(user));
  const ctx=canvas.getContext('2d');
  let picture,start,x=0,y=0,scale,sequence=0,timer,saving=false,valid=!!user;
  function paint(){
   scale=Math.max(100/picture.width,100/picture.height)*Number(zoom.value);
   const w=picture.width*scale,h=picture.height*scale;
   x=Math.min((w-100)/2,Math.max((100-w)/2,x));
   y=Math.min((h-100)/2,Math.max((100-h)/2,y));
   ctx.clearRect(0,0,100,100);ctx.drawImage(picture,x+(100-w)/2,y+(100-h)/2,w,h);
  }
  file.onchange=async()=>{
   const selected=file.files[0];if(!selected)return;
   file.value='';message.textContent='';
   try{
    if(!['image/png','image/jpeg','image/webp'].includes(selected.type)||selected.size>8*1024*1024)throw Error('请选择 8 MB 以内的 PNG、JPEG 或 WebP');
    const next=await createImageBitmap(selected);
    if(!shown(host)){next.close();return}
    picture?.close();picture=next;zoom.value='1';x=y=0;
    holder.replaceChildren(canvas);size.hidden=false;paint();
    pick.textContent='更换头像';update();
   }catch(e){message.textContent=e.name==='Error'?e.message:'图片无法读取，请换一张'}
  };
  zoom.oninput=paint;
  canvas.onpointerdown=e=>{
   canvas.setPointerCapture(e.pointerId);start={left:e.clientX,top:e.clientY,x,y};
  };
  canvas.onpointermove=e=>{
   if(!start||!canvas.hasPointerCapture(e.pointerId))return;
   x=start.x+(e.clientX-start.left)*100/canvas.clientWidth;y=start.y+(e.clientY-start.top)*100/canvas.clientHeight;paint();
  };
  canvas.tabIndex=0;
  canvas.onkeydown=e=>{
   const delta={ArrowLeft:[-2,0],ArrowRight:[2,0],ArrowUp:[0,-2],ArrowDown:[0,2]}[e.key];
   if(delta){e.preventDefault();x+=delta[0];y+=delta[1];paint()}
  };
  const save=button(user?'保存账号':'登记账号',async()=>{
   if(saving||!valid)return;
   saving=true;update();message.textContent='正在保存…';
   try{
    const next=await ask('profile',{username:name.value.trim(),avatar:picture?canvas.toDataURL('image/png'):undefined});
    refresh(next);
    if(shown(host)){picture?.close();if(done)done();else $('sheet').close()}
   }catch(e){message.textContent=e.message}
   finally{saving=false;update()}
  },'mini-btn primary');
  function update(){
   save.disabled=saving||!valid||(!user?.avatar&&!picture&&!!done);
   name.disabled=saving||user?.role==='owner';pick.disabled=saving;
  }
  function validate(){
   const id=++sequence,text=name.value.normalize('NFKC').trim();
   clearTimeout(timer);
   valid=!!user&&text===user.username;check.textContent='';update();
   if(valid||!text)return;
   if(!/^[\p{Script=Han}a-zA-Z0-9_-]{2,24}$/u.test(text)){
    check.textContent='用户名限 2 至 24 个中英文字符、数字、下划线或短横线';return;
   }
   check.textContent='正在检查用户名…';
   timer=setTimeout(async()=>{
    try{
     const result=await ask('available',{username:text});
     if(id!==sequence)return;
     valid=result.available;check.textContent=valid?'用户名可用':'用户名已被使用，请换一个';
     check.dataset.ok=String(valid);update();
    }catch(e){if(id===sequence){check.textContent=e.message;check.dataset.ok='false'}}
   },330);
  }
  name.oninput=()=>{message.textContent='';check.dataset.ok='false';validate()};
  const fields=el('div',undefined,'cloud-profile');
  fields.append(holder,tools);
  host.append(fields,field('用户名'+(user?' · '+user.id:''),name),check,
   el('p','用户名用于登录和公开署名。头像保存在本机，投稿时随作品发送。','muted'),message,line(save));
  if(info.conflict){check.textContent='用户名已被使用，请换一个';valid=false;name.select()}
  else validate();
  $('sheet').addEventListener('close',()=>{clearTimeout(timer);picture?.close()},{once:true});
  update();
 }
 function editProfile(){ask('status').then(info=>profile(info)).catch(fail)}
 function identity(info){
  const u=info.user;
  const who=el('div',undefined,'cloud-id');
  who.append(el('strong',u.username),el('small',u.id+' · '+({owner:'作者',admin:'管理员',user:'普通用户'}[u.role]),'muted'));
  const row=line(portrait(u),who,el('span','本周上传 '+info.quota.used+'/'+info.quota.limit,'cloud-quota'));
  return row;
 }
 async function load(title,render,again){
  const host=pane(title),message=feedback();
  host.append(message);message.textContent='正在读取账号…';
  try{
   const info=await ask('me');
   if(!shown(host))return;
   refresh(info);
   if(!info.user||(!info.user.avatar&&again!==mine))return profile(info,again);
   host.replaceChildren();await render(host,info);
  }catch(e){
   if(!shown(host))return;
   host.replaceChildren(message,line(button('重试',again),button('编辑账号',editProfile)));message.textContent=e.message;
  }
 }
 function mine(){
  return load('我的投稿',(host,info)=>{
   const id=identity(info);id.append(button('编辑账号',()=>profile(info,mine)));
   host.append(id);
   if(info.user.blocked)host.append(el('p','当前账号已暂停投稿','cloud-warning'));
   if(!info.submissions.length)host.append(el('p','还没有提交过主题。','muted'));
   for(const t of info.submissions){
    const row=el('article',undefined,'cloud-submission'),message=feedback();
    const change=button('替换',()=>submit(t));
    change.disabled=info.user.blocked;
    const remove=button('删除',async()=>{
     if(!confirm('删除「'+t.name+'」？已发布的版本也会从市场下架。'))return;
     remove.disabled=change.disabled=true;
     try{await ask('delete',{id:t.id});if(shown(host))mine()}
     catch(e){message.textContent=e.message;remove.disabled=false;change.disabled=info.user.blocked}
    });
    const status=el('span',({pending:'待审核',approved:'已通过',rejected:'已退回'}[t.status]||t.status),'cloud-status');
    row.append(line(el('strong',t.name),status,el('small',t.downloads+' 次下载','muted')));
    if(t.reason)row.append(el('p',t.reason,'cloud-warning'));
    row.append(line(change,remove),message);host.append(row);
   }
   const add=button('提交新主题',()=>submit(),'mini-btn primary');
   add.disabled=info.user.blocked;host.append(line(add));
  },mine);
 }
 function submit(replace){
  const title=replace?'替换已投稿主题':'提交到主题市场';
  return load(title,async(host,info)=>{
   const {themes}=await request('/sun/folders',{browse:true});
   if(!shown(host))return;
   const source=el('select'),name=el('input'),desc=el('textarea'),message=feedback(),summary=el('div',undefined,'cloud-summary');
   source.add(new Option('请选择本机主题',''));
   for(const t of themes)source.add(new Option(t.name+' · '+t.entries.length,t.id));
   name.value=replace?.name||'';desc.value=replace?.description||'';
   name.maxLength=40;name.placeholder='公开名称，最多 40 字';desc.rows=3;desc.maxLength=200;desc.placeholder='简单介绍这套图标，最多 200 字';
   const captcha=el('div',undefined,'cloud-challenge'),image=el('img'),answer=el('input');
   const reload=button('换一张',()=>challenge(true));
   image.alt='算式验证码';image.width=150;image.height=40;
   answer.inputMode='numeric';answer.placeholder='结果';answer.maxLength=2;answer.autocomplete='off';
   answer.setAttribute('aria-label','算式结果');
   captcha.append(image,answer,reload);
   let challengeId='',received=0;
   async function challenge(focus){
    challengeId='';answer.value='';reload.disabled=true;image.removeAttribute('src');
    image.alt='加载中…';update();
    try{
     const result=await ask('challenge',{});
     if(!shown(host))return;
     challengeId=result.id;received=Date.now();
     image.alt='算式验证码';image.src='data:image/png;base64,'+result.image;
    }catch(e){image.alt='加载失败';message.textContent=e.message}
    finally{reload.disabled=false;update()}
    if(focus&&challengeId)answer.focus();
   }
   const submitter=button(replace?'提交替换':'提交审核',async()=>{
    if(!draft||busy||!challengeId)return;
    if(Date.now()-received>170000){
     message.textContent='验证码已过期，请重新计算';
     return challenge(true);
    }
    busy=true;update();message.textContent='正在处理图标…';
    try{
     await ask('submit',{theme:Number(source.value),version:draft.version,replaceId:replace?.id,name:name.value.trim(),description:desc.value.trim(),challengeId,answer:answer.value});
     if(shown(host))mine();
    }catch(e){
     message.textContent=e.message;
     busy=false;
     if(shown(host))await challenge(true);
    }finally{busy=false;update()}
   },'mini-btn primary');
   const limit=info.quota.limit!=null&&info.quota.used>=info.quota.limit;
   let draft,busy=false,sequence=0;
   function update(){
    submitter.disabled=busy||!draft||!!draft.missing.length||!name.value.trim()||!desc.value.trim()||limit||info.user.blocked||
      !challengeId||!/^\d{1,2}$/.test(answer.value);
    answer.disabled=busy||!challengeId;
    source.disabled=name.disabled=desc.disabled=busy;
    if(challengeId)reload.disabled=busy;
   }
   source.onchange=async()=>{
    const id=++sequence;
    draft=null;summary.replaceChildren();message.textContent='';update();
    if(!source.value)return;
    try{
     const d=await ask('draft',{theme:Number(source.value)});
     if(id!==sequence||!shown(host))return;
     draft=d;
     const details=el('details'),grid=el('div',undefined,'cloud-icons');
     details.append(el('summary','公开 '+d.rows.length+' 枚图标'+(d.skipped?'，已跳过 '+d.skipped+' 枚未登记图标':'')),grid);
     for(const row of d.rows){
      const icon=el('img');icon.loading='lazy';icon.alt=row.name;icon.title=row.name;icon.src='/sun-asset/'+row.hash;grid.append(icon);
     }
     summary.append(details);
     if(d.missing.length)summary.append(el('p','还需补齐 '+d.missing.length+' 个必备应用 · '+d.missing.join('、'),'cloud-warning'));
     update();
    }catch(e){if(id===sequence)message.textContent=e.message}
   };
   name.oninput=desc.oninput=update;
   answer.oninput=()=>{
    answer.value=answer.value.normalize('NFKC').replace(/\D/g,'').slice(0,2);
    update();
   };
   answer.onkeydown=e=>{if(e.key==='Enter'&&!e.isComposing)submitter.click()};
   const author=identity(info);
   host.append(author,field('本机主题',source),summary,field('主题名称',name),field('描述',desc));
   if(replace)host.append(el('small','替换也占用一次投稿额度。审核通过前保留已发布的版本。','muted'));
   host.append(captcha,el('p','提交后将发送作者名、头像、名称、描述和上列图标，审核通过后公开。','muted'),message,line(submitter));
   captcha.hidden=info.user.blocked||limit;
   if(captcha.hidden)message.textContent=info.user.blocked?'当前账号已暂停投稿':'本周上传额度已用完';
   else challenge(false);
   update();
   source.focus();
  },()=>submit(replace));
 }
 async function reviewPage(){
  const root=page('主题审批','market');
  root.className='market-panel panel';root.id='reviewRoot';
  window.history.replaceState(null,'','#review');
  const back=button('‹ 返回市场',()=>market().catch(fail)),body=el('section');
  root.append(back,body);
  const info=await ask('me');
  if(!root.isConnected)return;
  if(!['owner','admin'].includes(info.user?.role)){body.textContent='没有主题审批权限';return}
  await window.mountReview(body,{request:(path,data)=>ask('admin',{path,data})});
 }
 function refresh(info){
  account.hidden=!(info.conflict||info.issue&&!info.user);
  account.textContent=info.conflict?'用户名重复，重新登记':'检查市场账号';
  review.hidden=view!=='market'||!['owner','admin'].includes(info.user?.role);
 }
 async function toolbar(mode){
  const gallery=mode==='gallery'&&scope==='sun';
  $('communityTools').hidden=!enabled||!gallery&&mode!=='market';
  publish.hidden=!gallery;review.hidden=account.hidden=true;
  if(!enabled||!gallery&&mode!=='market')return;
  try{
   const info=await ask('status');
   if(view!==mode)return;
   refresh(info);
   if(info.registering||mode==='market'&&info.user){
    try{refresh(await ask('me'))}catch{refresh(await ask('status'))}
   }
  }catch{/* Local browsing is always available. */}
 }
 publish.onclick=()=>submit();history.onclick=mine;account.onclick=editProfile;
 review.onclick=()=>reviewPage().catch(fail);
 return {enabled,toolbar,editProfile,reviewPage};
})();
