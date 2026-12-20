import fs from 'node:fs';
import path from 'node:path';
import {randomBytes} from 'node:crypto';
import {checkedWebp} from './scripts/catalog-variants.mjs';
import {validTheme} from './scripts/catalog-binding.mjs';
import {marketOrigin} from './scripts/catalog-official.mjs';
import {marketBoards,approvedKeys,cropAvatar,describeArtwork,importArtwork,submissionDraft,submissionImages} from './studio-artwork.mjs';

const marketAPI=marketOrigin+'/api/v1';
function validName(value){
  const name=typeof value==='string'?value.normalize('NFKC').trim():'';
  if(!/^[\p{Script=Han}a-zA-Z0-9_-]{2,24}$/u.test(name))throw Error('用户名限 2 至 24 个中英文字符、数字、下划线或短横线');
  return name;
}
const maxBytes=4*1024*1024;
const roles=new Set(['user','owner','admin']);
const canReview=user=>user?.role==='owner'||user?.role==='admin';
const visibleUser=u=>{
  if(!u||typeof u.id!=='string'||!/^\d{5}$/.test(u.id)||!roles.has(u.role)||validName(u.username)!==u.username)throw Error('无法验证市场账号');
  if(u.avatar)checkedWebp(u.avatar,100);
  return {id:u.id,username:u.username,role:u.role,avatar:u.avatar||'',blocked:u.blocked===true};
};
const title=(value,max,label)=>{
  const text=typeof value==='string'?value.trim():'';
  if(!text||[...text].length>max)throw Error(label+'须为 1 至 '+max+' 个字符');
  const normalized=text.normalize('NFKC');
  if(!/[\p{L}\p{N}]/u.test(normalized)||!/^[\p{L}\p{N}\p{M} ，。、！？!?,.·…“”‘’《》【】—_+-]+$/u.test(normalized)||
    /(?:\b[a-z0-9-]+\.)+[a-z]{2,}\b|(?:\d{1,3}\.){3}\d{1,3}|[a-z0-9_-]{40}|github_pat_|gh[pousr]_|sk-[\w-]{10,}/i.test(normalized))
    throw Error(label+'只允许简短的公开文字，请移除链接、代码或敏感内容');
  return text;
};

function credential(dir,source){
  const file=path.join(dir,'market-token');
  if(!fs.existsSync(file)){
    const token=source?fs.readFileSync(source,'utf8').trim():randomBytes(32).toString('hex');
    if(!/^[0-9a-f]{64}$/.test(token))throw Error('市场身份密钥格式有误');
    fs.writeFileSync(file,token+'\n',{flag:'wx',mode:0o600});
  }
  const stat=fs.lstatSync(file);
  if(!stat.isFile())throw Error('市场身份文件无效');
  // A pre-provisioned identity may be mounted read-only with mode 0600.
  if((stat.mode&0o7777)!==0o600)fs.chmodSync(file,0o600);
  const token=fs.readFileSync(file,'utf8').trim();
  if(!/^[0-9a-f]{64}$/.test(token))throw Error('市场身份文件受损，请从备份恢复');
  return token;
}

// A mutable GitHub market or a browser-supplied URL cannot redirect a Studio
// credential. Only loopback fixtures may override the official endpoint.
export function studioCloud({dir,config,saveConfig,env=process.env,transport=fetch}){
  const supplied=(env.STUDIO_USERNAME||'').trim().normalize('NFKC');
  if(supplied&&!config.STUDIO_USERNAME)saveConfig({STUDIO_USERNAME:supplied});
  const root=env.STUDIO_CLOUD_URL??marketAPI;
  if(!root)return null;
  if(root!==marketAPI&&!/^http:\/\/(?:127\.0\.0\.1|localhost|\[::1\]):[0-9]{1,5}\/api\/v1$/.test(root))
    throw Error('市场服务地址无效');
  const token=credential(dir,env.STUDIO_MARKET_TOKEN_FILE);
  let supportsBoards=false,supportsCode=false;
  let user,registering,conflict=false,issue='',uploading=false,editing=false;
  async function call(route,payload,authorized=true,proof){
    const headers={Accept:'application/json'};
    if(authorized)headers.Authorization='Bearer '+token;
    if(route==='/submit'){
      headers['x-icon-challenge']=proof.id;
      headers['x-icon-answer']=proof.answer;
    }
    const body=payload===undefined?undefined:JSON.stringify(payload);
    if(body!==undefined){
      if(Buffer.byteLength(body)>maxBytes+(route==='/submit'?1024*1024:0))throw Error('主题图包超过 4 MB');
      headers['Content-Type']='application/json';
    }
    let result,response;
    try{
      response=await transport(root+route,{method:body===undefined?'GET':'POST',headers,body,
        signal:AbortSignal.timeout(route==='/market'?3500:route==='/submit'?60000:15000),
        credentials:'omit',redirect:'error',cache:'no-store'});
      const parts=[];let bytes=0;
      for await(const chunk of response.body){
        bytes+=chunk.length;
        if(bytes>(route==='/market'||route==='/admin'?16:5)*1024*1024)throw Error();
        parts.push(chunk);
      }
      const text=Buffer.concat(parts).toString('utf8');
      if(text.includes(token))throw Error();
      result=JSON.parse(text);
    }catch{throw Error('暂时无法连接主题市场，请稍后重试')}
    if(!response.ok){
      const error=Error(typeof result?.error==='string'?result.error.slice(0,180):'市场请求失败');
      error.code=result?.code;
      throw error;
    }
    return result;
  }
  function remember(value){
    const next=visibleUser(value.user);
    if(config.MARKET_USER_ID&&next.id!==config.MARKET_USER_ID)throw Error('市场身份与数据卷不符，请恢复原密钥');
    if(next.username!==config.STUDIO_USERNAME||next.id!==config.MARKET_USER_ID)
      saveConfig({STUDIO_USERNAME:next.username,MARKET_USER_ID:next.id});
    user=next;issue='';conflict=false;
  }
  function register(username){
    if(registering)return registering;
    registering=Promise.resolve().then(()=>call('/register',{username:validName(username)})).then(remember).catch(e=>{
      conflict=e.code==='USERNAME_TAKEN';issue=e.message;
      throw e;
    }).finally(()=>{registering=null});
    return registering;
  }
  // Registration must never block local login, the health check or a paired
  // picker. Retry after outages without fighting a pending manual rename.
  async function start(){
    if(!config.STUDIO_USERNAME||user||conflict||editing)return;
    try{await register(config.STUDIO_USERNAME)}
    catch{if(!conflict)setTimeout(start,60000).unref()}
  }
  void start();
  const status=()=>({username:config.STUDIO_USERNAME||'',user:user?{...user,avatar:config.MARKET_AVATAR||user.avatar}:null,conflict,issue,registering:!!registering});
  async function profile(data){
    if(editing)throw Error('账号正在更新，请稍后重试');
    editing=true;
    try{
      if(registering)await registering.catch(()=>{});
      const username=validName(data.username??config.STUDIO_USERNAME);
      const avatar=data.avatar?await cropAvatar(data.avatar):undefined;
      if(!user)await register(username);
      if(user.username!==username)remember(await call('/profile',{username}));
      if(avatar)saveConfig({MARKET_AVATAR:avatar});
      return status();
    }finally{editing=false}
  }
  async function me(){
    if(!user&&config.STUDIO_USERNAME&&!conflict)await register(config.STUDIO_USERNAME).catch(e=>{
      if(!conflict)throw e;
    });
    if(!user)return status();
    const result=await call('/me');
    remember(result);
    return {...status(),quota:result.quota,submissions:result.submissions};
  }
  async function admin({path:route,data}){
    if(!canReview(user))throw Error('没有主题审批权限');
    if(typeof route==='string'&&route.startsWith('/admin?')){
      const query=new URLSearchParams(route.slice(7));
      if([...query.keys()].some(key=>!['page','q'].includes(key)||query.getAll(key).length!==1)||
        query.has('page')&&!/^[1-9]\d{0,4}$/.test(query.get('page'))||(query.get('q')||'').length>64)
        throw Error('无效的审批操作');
      return call('/admin?'+query.toString());
    }
    if(route==='/admin'||typeof route==='string'&&/^\/admin\/preview\/sun-[a-f0-9]{24}$/.test(route))return call(route);
    if(route==='/admin/review'){
      const {id,version,decision,reason}=data;
      return call(route,{id,version,decision,reason});
    }
    if(route==='/admin/block')return call(route,{userId:data.userId,blocked:data.blocked});
    if(route==='/admin/role'&&user.role==='owner')return call(route,{userId:data.userId,role:data.role});
    throw Error('无效的审批操作');
  }
  async function action(op,data,sun){
    if(op==='status')return status();
    if(op==='me')return me();
    if(op==='profile')return profile(data);
    if(op==='available'){
      const name=validName(data.username);
      return {available:(await call('/available?username='+encodeURIComponent(name))).available===true};
    }
    if(op==='admin')return admin(data);
    if(op==='draft')return submissionDraft(sun,data.theme);
    if(!user)throw Error('请先登记用户名');
    if(op==='challenge'){
      const {id,image,expiresAt,boards,themeCode}=await call('/challenge');
      supportsBoards=boards===1;
      supportsCode=themeCode===1;
      if(typeof id!=='string'||!/^[a-f0-9]{32}$/.test(id)||typeof image!=='string'||image.length>65536||
        !/^[a-zA-Z0-9+/]+={0,2}$/.test(image)||!Number.isFinite(Date.parse(expiresAt)))throw Error('验证码无效，请换一张');
      const png=Buffer.from(image,'base64');
      if(png.length<33||png.toString('hex',0,8)!=='89504e470d0a1a0a'||png.readUInt32BE(16)!==240||
        png.readUInt32BE(20)!==64)throw Error('验证码图片无效，请换一张');
      return {id,image,expiresAt};
    }
    if(op==='delete'&&validTheme(data.id))return call('/delete',{id:data.id});
    if(op==='submit'){
      if(uploading)throw Error('已有投稿正在处理');
      uploading=true;
      try{
        const name=title(data.name,40,'主题名称'),description=title(data.description,200,'主题描述');
        const {user:author,submissions}=await me();
        if(!author.avatar)throw Error('投稿前请设置头像');
        if(author.blocked)throw Error('当前账号已暂停投稿');
        const replaceId=data.replaceId;
        if(replaceId!==undefined&&(!validTheme(replaceId)||!submissions.some(row=>row.id===replaceId)))throw Error('找不到要替换的投稿');
        if(typeof data.challengeId!=='string'||!/^[a-f0-9]{32}$/.test(data.challengeId)||
          typeof data.answer!=='string'||!/^\d{1,2}$/.test(data.answer))throw Error('请输入算式结果');
        const proof={id:data.challengeId,answer:String(Number(data.answer))};
        const identity=sun.themeCode(data.theme);
        const icons=await submissionImages(sun,data.theme,data.version);
        if(sun.themeCode(data.theme)!==identity)throw Error('主题已变化，请重新选择');
        const response=await call('/submit',{name,description,icons,themeCode:supportsCode?identity:undefined,
          boards:supportsBoards?await marketBoards(icons):undefined,avatar:author.avatar,replaceId},true,proof);
        // Legacy servers assign their own IDs. An explicit replacement also
        // retains its original listing ID and download history.
        if(response.entry?.id)sun.linkMarket(data.theme,identity,response.entry.id);
        return response;
      }finally{uploading=false}
    }
    throw Error('未知的市场操作');
  }

  // The public picker gets only the approved index, never account data or
  // pending submissions. No complete artwork is fetched for a preview.
  let latest=new Map(),loading;
  async function index(){
    if(loading)return loading;
    loading=call('/market',undefined,false).then(({themes,authors})=>{
      const creators=new Map(authors.map(({id,username,avatar})=>[id,{id,name:username,avatar:avatar||''}]));
      const rows=new Map();
      for(const entry of themes){
        const {id,name,description,author,authorId,version,keys,downloads,status}=entry;
        if(status!=='approved'||!validTheme(id)||!approvedKeys(keys)||!Number.isSafeInteger(version)||version<1)continue;
        const creator=creators.get(authorId);
        if(!creator||!(/^[0-9]{5,18}$/.test(authorId)))continue;
        if(creator.avatar)checkedWebp(creator.avatar,100);
        const slug='cloud:'+id;
        rows.set(slug,{id:slug,name,description,author,creator,version,downloads,keys,cloud:true,category:'社区'});
      }
      latest=rows;
      return [...rows.values()];
    }).finally(()=>{loading=null});
    return loading;
  }
  async function find(slug){
    if(!latest.has(slug))await index();
    const row=latest.get(slug);
    if(!row)throw Error('主题已下架，请刷新市场');
    return row;
  }
  async function artwork(row,preview,detail=false){
    const id=row.id.slice(6);
    const response=await call((preview?'/preview/':'/download/')+id,undefined,!preview&&!!user);
    if(response.id!==id||response.version!==row.version)throw Error('作品已更新，请刷新市场');
    if(!preview)return importArtwork(response.icons,row.keys);
    if(response.cover){
      let data=response.cover,kind='cover';
      checkedWebp(data,768,192);
      if(detail){
        const result=await call('/sheet/'+id,undefined,false);
        if(result.id!==id||result.version!==row.version)throw Error('作品已更新，请刷新市场');
        checkedWebp(result.sheet,576,432);
        data=result.sheet;kind='sheet';
      }
      return [{kind,name:detail?'48 枚必备图标':'主题预览',src:'data:image/webp;base64,'+data}];
    }
    if(!Array.isArray(response.icons)||response.icons.length>4)throw Error('预览图数量异常');
    return response.icons.map(({key,preview})=>{
      if(!row.keys.includes(key))throw Error('预览项目未登记');
      checkedWebp(preview,64);
      return {...describeArtwork(key),src:'data:image/webp;base64,'+preview};
    });
  }
  return {action,index,find,artwork,get unlimited(){return user?.role==='owner'&&user.id==='00001'}};
}
