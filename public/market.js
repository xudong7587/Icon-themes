'use strict';
// Shared view for the full Studio and the paired SunPanel window. All API
// operations go through the host so the iframe never needs an admin session.
window.mountMarket=async function mountMarket(root,{request,onInstalled,onOpen,authorId}){
  const node=(tag,cls,text)=>{
    const n=document.createElement(tag);
    if(cls)n.className=cls;
    if(text!==undefined)n.textContent=text;
    return n;
  };
  const btn=(text,cls,click)=>{
    const n=node('button',cls,text);
    n.type='button';n.onclick=click;return n;
  };
  function image(entry){
    if(entry.kind==='cover'||entry.kind==='sheet'){
      const img=node('img','market-board');
      img.src=entry.src;img.alt=entry.name;
      return img;
    }
    const img=node('img');
    img.alt='';img.loading='lazy';img.decoding='async';img.src=entry.src;
    return img;
  }
  const screen=node('div','market-view');
  const status=node('p','market-status','正在加载主题…');
  status.setAttribute('role','status');screen.append(status);root.replaceChildren(screen);
  let themes,marketRepo,marketWarning,downloadUnlimited;
  try{({themes,marketRepo,marketWarning,downloadUnlimited}=await request('market',{}))}
  catch(e){status.textContent=e.message;screen.append(btn('重新加载','market-cta',()=>mountMarket(root,{request,onInstalled,onOpen,authorId})));return}
  status.textContent=marketWarning||'';
  const downloads=downloadUnlimited?'作者下载不限次数':'每个 IP 每天可下载 10 次';
  const detailQuota=downloads+(downloadUnlimited?'':'，预览不计入');
  const index=node('div','market-index'),bar=node('header','market-bar'),list=node('div','market-list');
  const filters=node('div','market-filters'),search=node('input'),count=node('output','market-count');
  const label=node('label','market-search');
  label.innerHTML='<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><circle cx="10" cy="10" r="7"/><path d="m15 15 6 6"/></svg>';
  search.type='search';search.placeholder='搜索主题、作者或应用';search.setAttribute('aria-label',search.placeholder);
  filters.setAttribute('role','group');filters.setAttribute('aria-label','市场分类');
  const tools=node('div','market-tools');
  label.append(search);tools.append(label);bar.append(filters,tools);index.append(bar,count,list);screen.append(index);
  const repository=/^[a-zA-Z0-9][a-zA-Z0-9-]{0,38}\/[a-zA-Z0-9_-][a-zA-Z0-9_.-]{0,99}$/;
  let submitToggle;
  // Only the full Studio provides onOpen without the paired window's onInstalled.
  if(onOpen && !onInstalled && repository.test(marketRepo)){
    const submit=node('section','market-submit'),input=node('input'),link=node('a','','去 GitHub 确认 ↗');
    const field=node('label','','公开主题清单链接'),hint=node('p'),notice=node('p');
    submit.id='market-submit';submit.hidden=true;
    const toggle=btn(document.body.dataset.cloud==='on'?'GitHub 投稿':'投稿主题','market-filter market-toggle',()=>{
      submit.hidden=!submit.hidden;
      toggle.setAttribute('aria-expanded',String(!submit.hidden));
      (submit.hidden?toggle:input).focus();
    });
    toggle.setAttribute('aria-expanded','false');toggle.setAttribute('aria-controls',submit.id);
    submitToggle=toggle;tools.append(toggle);
    field.htmlFor='market-manifest';input.id=field.htmlFor;
    input.type='url';input.autocomplete='off';input.spellcheck=false;
    input.placeholder='https://github.com/…/theme.json';
    hint.id='market-hint';hint.setAttribute('role','status');input.setAttribute('aria-describedby',hint.id);
    link.target='_blank';link.rel='noopener noreferrer';
    const mention=marketRepo.toLowerCase()==='xudong7587/icon-themes'?'@xudong7587 ':'';
    notice.textContent='尚未发送。请在 GitHub 确认创建公开 Issue，通知 '+(mention.trim()||marketRepo+' 的维护者')+'。无需填写 Token。';
    submit.append(field,input,link,hint,notice);bar.after(submit);
    function prepare(){
      const url=input.value.trim();
      // Match the original string before URL parsing can normalize traversal or credentials.
      const match=/^https:\/\/(github\.com|raw\.githubusercontent\.com)\/([^/]+\/[^/]+)\/(blob\/)?[a-f0-9]{40}\/(?:[A-Za-z0-9_-]{1,64}\/){0,5}theme\.json$/.exec(url);
      const valid=!!match && repository.test(match[2]) && (match[1]==='github.com')===!!match[3];
      input.setAttribute('aria-invalid',String(!!url&&!valid));
      link.setAttribute('aria-disabled',String(!valid));
      if(!valid){
        link.removeAttribute('href');
        hint.textContent=url?'请使用 GitHub 上含 40 位提交编号的 theme.json 链接，去掉参数和锚点。':'在 GitHub 打开公开仓库的 theme.json，按 Y 固定版本，再复制地址。';
        return;
      }
      const issue=new URL('https://github.com/'+marketRepo+'/issues/new');
      issue.searchParams.set('title','[主题投稿] '+match[2]);
      issue.searchParams.set('body',mention+'请审核这份 SunPanel 主题清单。\n\n'+url);
      link.href=issue.href;hint.textContent='';
    }
    input.oninput=prepare;prepare();
    submit.onkeydown=e=>{
      if(e.key==='Escape'){e.preventDefault();toggle.click()}
      if(e.target===input && e.key==='Enter' && !e.isComposing && link.hasAttribute('href'))link.click();
    };
  }
  let category='',detail;
  for(const name of ['',...new Set(themes.map(t=>t.category))]){
    const b=btn(name||'全部','market-filter',()=>{category=name;filter()});
    b.dataset.category=name;filters.append(b);
  }
  const authorHeader=node('section','market-author');
  authorHeader.hidden=true;
  index.prepend(authorHeader);
  let author;
  function openAuthor(t,trigger){
    if(author||detail||!t.creator)return;
    const creator=t.creator,scrollHost=root.closest('dialog');
    const state=author={id:creator.id,cloud:!!t.cloud,query:search.value,category,top:scrollHost?.scrollTop??window.scrollY};
    const back=btn('‹  返回市场','market-filter',()=>{
      if(detail||state!==author)return;
      author=undefined;
      authorHeader.hidden=true;
      authorHeader.replaceChildren();
      category=state.category;search.value=state.query;
      filters.hidden=false;
      for(const b of filters.children)b.hidden=false;
      if(submitToggle)submitToggle.hidden=false;
      filter();
      trigger.focus({preventScroll:true});
      if(scrollHost)scrollHost.scrollTop=state.top;else window.scrollTo(0,state.top);
    });
    const row=node('div','market-author-title'),links=node('div','market-repos'),bio=node('p');
    const matches=themes.filter(v=>v.creator?.id===creator.id&&!!v.cloud===state.cloud);
    row.append(node('h2','',creator.name),node('span','','@'+creator.id));
    if(creator.avatar)row.prepend(authorAvatar(creator));
    for(const [repo,url] of new Map(matches.filter(v=>v.creator.repo&&v.creator.url).map(v=>[v.creator.repo,v.creator.url]))){
      const link=node('a','',repo+' ↗');
      link.target='_blank';link.rel='noopener noreferrer';link.href=url;
      links.append(link);
    }
    authorHeader.replaceChildren(back,row,bio,links);
    authorHeader.hidden=false;
    if(submitToggle){
      const form=screen.querySelector('.market-submit');
      if(!form.hidden)submitToggle.click();
      submitToggle.hidden=true;
    }
    const categories=new Set(matches.map(v=>v.category));
    filters.hidden=categories.size<2;
    for(const b of filters.children)b.hidden=!!b.dataset.category&&!categories.has(b.dataset.category);
    category=search.value='';status.textContent='';
    filter();back.focus({preventScroll:true});screen.scrollIntoView({block:'start'});
    index.onkeydown=e=>{
      if(e.key==='Escape'&&!search.value&&state===author){e.preventDefault();e.stopPropagation();back.click()}
    };
    request('market',{slug:t.slug,profile:true}).then(({profile})=>{
      if(author===state && profile?.id===state.id)bio.textContent=profile.bio;
    }).catch(()=>{ /* The theme list is available even without a profile. */ });
  }
  function authorAvatar(creator){
    const img=node('img','market-avatar');
    img.alt='';img.src='data:image/webp;base64,'+creator.avatar;return img;
  }
  function command(t){
    const open=t.installed&&!t.update;
    const b=btn(open?'已添加':t.update?'另存新版':t.cloud?'下载到我的主题':'添加到我的主题','market-cta',async()=>{
      status.textContent='';b.disabled=true;
      try{
        if(open){await onOpen?.(t.installed);return}
        const result=await request('install',{slug:t.slug});
        t.installed=result.id;t.update=false;
        for(const child of screen.querySelectorAll('.market-cta'))if(child.dataset.slug===t.slug)child.replaceWith(command(t));
        status.textContent='「'+t.name+'」已添加到我的主题';
        await onInstalled?.(result.id);
      }catch(e){status.textContent=e.message}
      finally{b.disabled=false}
    });
    if(open){
      b.dataset.added='true';
      b.title='在我的主题中查看'+(t.localName||t.name);
      if(!onOpen)b.disabled=true;
    }
    if(!open&&t.cloud)b.title=detailQuota;
    b.dataset.slug=t.slug;
    b.setAttribute('aria-label',open?'查看已添加的主题 '+t.name:b.textContent+' '+t.name);
    return b;
  }
  async function show(t,trigger){
    if(detail)return;
    let entries=t.entries;
    if(t.community){
      trigger.disabled=true;status.textContent='正在校验「'+t.name+'」…';
      try{({entries}=await request('market',{slug:t.slug}));}
      catch(e){status.textContent=e.message;return;}
      finally{trigger.disabled=false;}
      if(detail||!screen.isConnected)return;
    }
    const top=window.scrollY,scrollHost=root.closest('dialog');
    const scroll=scrollHost?.scrollTop;
    index.hidden=true;status.textContent='';
    detail=node('section','market-detail');
    const header=node('header','market-bar');
    const back=btn(author?'‹  返回作者页':'‹  返回市场','market-filter',()=>{
      detail.remove();detail=null;index.hidden=false;status.textContent='';
      trigger.focus({preventScroll:true});if(scrollHost)scrollHost.scrollTop=scroll;else window.scrollTo(0,top);
    });
    header.append(back,command(t));
    const icons=node('div','market-icons');
    for(const entry of entries){
      if(entry.kind==='sheet'){icons.append(image(entry));continue}
      const figure=node('figure');figure.append(image(entry),node('figcaption','',entry.name));icons.append(figure);
    }
    detail.append(header,node('h2','',t.name),node('p','market-count',meta(t)));
    if(t.cloud)detail.append(node('p','market-description',t.description),
      node('p','market-count',detailQuota));
    detail.append(icons);screen.append(detail);
    back.focus({preventScroll:true});screen.scrollIntoView({block:'start'});
    detail.onkeydown=e=>{if(e.key==='Escape'){e.preventDefault();e.stopPropagation();back.click()}};
  }
  const meta=t=>t.author+' · '+t.category+' · '+t.entries.length+' 个图标';
  const previews=new IntersectionObserver(changes=>{
    for(const {target,isIntersecting} of changes){
      if(!isIntersecting)continue;
      previews.unobserve(target);
      request('market',{slug:target.dataset.slug,preview:true}).then(({samples})=>{
        target.replaceChildren(...samples.map(image));
      }).catch(()=>{target.textContent='预览暂不可用';});
    }
  });
  const cards=themes.map((t,n)=>{
    const card=node('article','market-item'),preview=btn('','market-preview',()=>show(t,preview));
    preview.setAttribute('aria-label','预览市场主题 '+t.name);
    preview.style.setProperty('--hue',String([212,262,24,163,332,216][n%6]));
    const samples=t.community?[]:t.entries.slice(0,4);
    if(t.community){
      preview.textContent='载入预览…';preview.dataset.slug=t.slug;
      previews.observe(preview);
    }else for(const entry of samples)preview.append(image(entry));
    const caption=node('div','market-info');
    caption.append(node('h3','',t.name),command(t));card.append(preview,caption);list.append(card);
    let by;
    if(t.community&&t.creator){
      by=btn(t.author+' · @'+t.creator.id,'market-by',()=>openAuthor(t,by));
      by.setAttribute('aria-label','查看作者 '+t.author+' @'+t.creator.id);
      if(t.creator.avatar)by.prepend(authorAvatar(t.creator));
      card.append(by);
      if(t.cloud)card.append(node('small','market-stat',t.downloads+' 次下载'));
    }
    return {card,t,preview,by,samples,keywords:t.entries.map(i=>[i.name,i.key,...i.aliases].join(' ').toLowerCase())};
  });
  const empty=node('div','market-empty');
  empty.append(node('p','','没有找到匹配的主题'),btn('清除筛选','market-filter',()=>{category=search.value='';filter();search.focus()}));
  index.append(empty);
  function filter(){
    const q=search.value.trim().toLowerCase();let matches=0;
    for(const b of filters.children)b.setAttribute('aria-pressed',String(category===b.dataset.category));
    for(const {card,t,preview,samples,keywords,by} of cards){
      if(by)by.hidden=!!author;
      const hit=q?keywords.findIndex(w=>w.includes(q)):-1;
      card.hidden=!!((author&&(t.creator?.id!==author.id||!!t.cloud!==author.cloud))||(category&&t.category!==category)||(q&&hit<0&&![t.name,t.author,t.category,t.creator?.repo,t.creator?.id&&'@'+t.creator.id].join(' ').toLowerCase().includes(q)));
      if(card.hidden)continue;
      matches++;
      if(t.community)continue;
      const first=t.entries[hit]||samples[0];
      if(first&&preview.firstChild?.getAttribute('src')!==first.src){
        const entries=[first,...samples.filter(i=>i!==first)].slice(0,samples.length);
        preview.replaceChildren(...entries.map(image));
      }
    }
    count.textContent=(author?'':'SunPanel · ')+matches+' 套主题'+(themes.some(t=>t.cloud)?' · '+downloads:'');
    empty.hidden=!!matches;list.hidden=!matches;
  }
  search.oninput=filter;filter();
  if(authorId)cards.find(c=>c.t.creator?.id===authorId.toLowerCase())?.by?.click();
};
