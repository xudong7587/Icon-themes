(()=>{
  const $=s=>document.querySelector(s);
  const login=$('#review-login'),board=$('#review-board'),logout=$('#exit-review');
  const input=$('#review-key'),form=$('form'),message=$('output');
  let secret='',timer,session=0;
  function reset(text=''){
    secret='';
    session++;
    clearTimeout(timer);
    board.replaceChildren();
    board.hidden=logout.hidden=true;
    login.hidden=false;
    message.textContent=text;
    form.reset();
    input.focus();
  }
  function touch(){
    if(!secret)return;
    clearTimeout(timer);
    timer=setTimeout(()=>reset('登录已过期'),15*60*1000);
  }
  async function request(path,data){
    if(!secret || !/^\/admin(?:[/?]|$)/.test(path))throw Error('请重新登录');
    const auth=session;
    const headers={Authorization:'Bearer '+secret};
    if(data)headers['Content-Type']='application/json';
    const res=await fetch('/api/v1'+path,{headers,method:data?'POST':'GET',body:data?JSON.stringify(data):undefined,
      credentials:'omit',redirect:'error',cache:'no-store',signal:AbortSignal.timeout(20000)});
    const result=await res.json();
    if(auth!==session)throw Error('请重新登录');
    if(!res.ok){
      if([401,403].includes(res.status) && path==='/admin')reset('请核对令牌和审批权限');
      throw Error(result.error||'请求失败');
    }
    return result;
  }
  logout.onclick=()=>reset();
  window.addEventListener('pagehide',()=>reset());
  for(const event of ['pointerdown','keydown'])window.addEventListener(event,touch);
  form.onsubmit=async event=>{
    event.preventDefault();
    if(!globalThis.isSecureContext){message.textContent='请通过 HTTPS 打开审批页';return}
    secret=input.value;
    input.value='';
    message.textContent='登录中…';
    const btn=form.querySelector('button');
    btn.disabled=true;
    const current=++session;
    try{
      const initial=await request('/admin');
      if(current!==session)return;
      touch();
      login.hidden=true;
      board.hidden=logout.hidden=false;
      await window.mountReview(board,{request,initial});
    }catch(e){
      if(current===session)reset(e instanceof TypeError?'暂时无法连接审批服务':e.message);
    }finally{btn.disabled=false}
  };
})();
