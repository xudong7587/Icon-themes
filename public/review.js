// Shared by Studio (server-side credentials) and the standalone approval page.
(()=>{
  const node=(tag,text,cls)=>{
    const el=document.createElement(tag);
    if(text!==undefined)el.textContent=text;
    if(cls)el.className=cls;
    return el;
  };
  const status={pending:'待审批',approved:'已上架',rejected:'已退回',users:'用户'};
  const roles={owner:'作者',admin:'管理员',user:'普通用户'};
  const date=new Intl.DateTimeFormat('zh-CN',{dateStyle:'medium',timeStyle:'short'});
  window.mountReview=async function(root,{request,initial}){
    const page=node('section',undefined,'review-panel');
    const banner=node('div',undefined,'rv-line');
    const nav=node('nav'),filter=node('input'),list=node('div'),notice=node('output');
    root.replaceChildren(page);
    notice.setAttribute('role','status');
    let info=initial,tab='pending',epoch=0,busy=false,searchTimer,userPage=1;
    function button(label,action,cls){
      const btn=node('button',label,cls);
      btn.type='button';
      btn.onclick=async()=>{
        if(btn.disabled || busy)return;
        btn.disabled=true;
        notice.textContent='';
        try{await action()}
        catch(e){notice.textContent=e.message||'操作失败，请重试'}
        finally{btn.disabled=false}
      };
      return btn;
    }
    const refresh=async()=>{
      const stamp=++epoch;
      const query=tab==='users'?'?page='+userPage+'&q='+encodeURIComponent(filter.value.trim()):'';
      const result=await request('/admin'+query);
      if(stamp!==epoch || page.parentNode!==root)return;
      info=result;
      draw();
    };
    async function send(route,data,success){
      busy=true;
      try{
        await request('/admin/'+route,data);
        await refresh();
        notice.textContent=success;
      }finally{busy=false}
    }
    const menu=()=>{
      banner.replaceChildren(node('h2','主题审批'),node('span',info.user.username+' · '+roles[info.user.role]),button('刷新',refresh));
      nav.replaceChildren();
      for(const [key,label] of Object.entries(status)){
        const quantity=key==='pending'?info.submissions.filter(r=>r.status==='pending').length:0;
        const btn=button(label+(quantity?' '+quantity:''),()=>{
          filter.value='';
          tab=key;
          clearTimeout(searchTimer);
          userPage=1;
          return tab==='users'?refresh():draw();
        });
        btn.setAttribute('aria-pressed',String(key===tab));
        nav.append(btn);
      }
    };
    filter.type='search';
    filter.placeholder='搜索主题、作者或编号';
    filter.setAttribute('aria-label',filter.placeholder);
    filter.maxLength=64;
    filter.oninput=()=>{
      if(tab!=='users')return draw();
      ++epoch;
      userPage=1;
      clearTimeout(searchTimer);
      searchTimer=setTimeout(()=>refresh().catch(e=>{notice.textContent=e.message}),300);
    };
    page.append(banner,nav,filter,notice,list);
    function userRow(u){
      const row=node('article',undefined,'rv-row');
      const block=node('div',undefined,'rv-name');
      if(u.avatar){
        const img=node('img');
        img.alt='';
        img.loading='lazy';
        img.src='data:image/webp;base64,'+u.avatar;
        block.append(img);
      }
      const name=node('div');
      name.append(node('b',u.username),node('small',u.id+' · '+roles[u.role]+(u.blocked?' · 已禁止投稿':'')));
      block.append(name);
      row.append(block);
      const controls=node('div',undefined,'rv-actions');
      function change(label,op,data){
        controls.append(button(label,async()=>{
          if(confirm('确认对 '+u.username+'（'+u.id+'）执行「'+label+'」？'))
            await send(op,{userId:u.id,...data},'已更新用户权限');
        }));
      }
      if(u.role!=='owner'){
        if(u.role==='user'||info.user.role==='owner')
          change(u.blocked?'恢复投稿':'禁止投稿','block',{blocked:!u.blocked});
        if(info.user.role==='owner' && (!u.blocked || u.role==='admin'))
          change(u.role==='admin'?'撤销管理员':'设为管理员','role',{role:u.role==='admin'?'user':'admin'});
      }
      row.append(controls);
      return row;
    }
    async function inspect(item){
      const stamp=++epoch;
      const {icons,version,id,avatar,cover,sheet}=await request('/admin/preview/'+item.id);
      if(stamp!==epoch || page.parentNode!==root)return;
      if(version!==item.version || id!==item.id || icons.length!==item.count)throw Error('版本已变化，请刷新');
      const back=button('‹ 返回列表',draw);
      const head=node('div',undefined,'rv-line');
      if(avatar){
        const portrait=node('img');
        portrait.width=portrait.height=44;
        portrait.alt='作者头像';
        portrait.src='data:image/webp;base64,'+avatar;
        head.append(portrait);
      }
      head.append(back,node('h3',item.name),node('span',item.author+' · '+item.count+' 枚'));
      const grid=node('div',undefined,'rv-grid'),full=node('dialog');
      const zoom=node('img'),caption=node('p');
      zoom.alt='';
      full.append(zoom,caption,button('关闭',()=>full.close()));
      for(const icon of icons){
        const btn=button('',()=>{
          caption.textContent=icon.key;
          zoom.src='data:image/webp;base64,'+icon.image;
          full.showModal();
        });
        const img=node('img');
        img.alt='';
        img.src='data:image/webp;base64,'+icon.preview;
        btn.append(img,node('small',icon.key));
        btn.title=icon.key;
        grid.append(btn);
      }
      nav.hidden=filter.hidden=true;
      const boards=[];
      for(const data of [cover,sheet])if(data){
        const img=node('img');
        img.src='data:image/webp;base64,'+data;
        img.alt=data===cover?'市场封面':'48 枚必备图标总览';
        img.style.maxWidth='100%';
        boards.push(img);
      }
      list.replaceChildren(head,node('p',item.description),...boards,grid,full);
      if(item.authorId===info.user.id && info.user.role!=='owner'){
        list.append(node('p','自己的投稿由其他管理员审批'));
        return;
      }
      const actions=node('div',undefined,'rv-actions');
      const reason=node('textarea');
      reason.rows=2;
      reason.maxLength=200;
      reason.placeholder='填写退回原因';
      reason.setAttribute('aria-label',reason.placeholder);
      reason.hidden=true;
      const review=(decision)=>send('review',{id,version,decision,...(decision==='reject'?{reason:reason.value.trim()}:{})},
        decision==='reject'?'已退回':'已上架');
      const reject=button('退回',async()=>{
        if(reason.hidden){
          reason.hidden=false;
          reject.textContent='确认退回';
          reason.focus();
        }else if(!reason.value.trim())reason.focus();
        else await review('reject');
      });
      actions.append(reject,button('批准上架',()=>review('approve'),'rv-primary'));
      list.append(reason,actions);
    }
    function themeRow(r){
      const row=node('article',undefined,'rv-row');
      const label=node('div');
      label.append(node('b',r.name),node('small',r.author+' · '+r.authorId+' · '+r.count+' 枚 · '+date.format(new Date(r.createdAt))),node('p',r.description));
      if(r.reason)label.append(node('p','退回原因　'+r.reason));
      row.append(label);
      const actions=node('div',undefined,'rv-actions');
      if(r.status==='pending')actions.append(button('查看图标',()=>inspect(r),'rv-primary'));
      else actions.append(node('small','下载 '+r.downloads));
      if(r.publishedVersion && (info.user.role==='owner'||r.authorId!==info.user.id))
        actions.append(button('下架',()=>{
          const reason=prompt('下架后将停止提供下载，同时退回替换稿。请填写原因');
          if(reason?.trim())return send('review',{id:r.id,version:r.publishedVersion,decision:'unpublish',reason:reason.trim()},'已下架');
        }));
      row.append(actions);
      return row;
    }
    function draw(){
      ++epoch;
      menu();
      nav.hidden=filter.hidden=false;
      const needle=filter.value.trim().toLowerCase();
      const people=tab==='users';
      const items=(people?info.users:info.submissions.filter(r=>r.status===tab))
        .filter(r=>(people?[r.username,r.id]:[r.name,r.author,r.authorId]).join(' ').toLowerCase().includes(needle));
      list.replaceChildren();
      if(!items.length)list.append(node('p',needle?'没有匹配结果':tab==='pending'?'暂无待审批主题':'暂无记录','rv-empty'));
      let offset=0;
      function next(){
        more.remove();
        for(const row of items.slice(offset,offset+30))list.append(people?userRow(row):themeRow(row));
        offset+=30;
        if(offset<items.length)list.append(more);
      }
      const more=button('显示更多',next);
      next();
      if(people && info.pages>1){
        const controls=node('div',undefined,'rv-actions');
        function to(n){userPage=n;return refresh()}
        if(info.page>1)controls.append(button('上一页',()=>to(info.page-1)));
        controls.append(node('span',info.page+' / '+info.pages));
        if(info.page<info.pages)controls.append(button('下一页',()=>to(info.page+1)));
        list.append(controls);
      }
    }
    if(info)draw();
    else try{await refresh()}catch(e){notice.textContent=e.message;banner.append(button('重试',refresh))}
  };
})();
