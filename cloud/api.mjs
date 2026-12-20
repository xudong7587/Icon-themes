import {createHmac} from 'node:crypto';
import {isIP} from 'node:net';
import {challenges} from './challenge.mjs';
import {openStore} from './store.mjs';
import {validateBoards,Fault,avatar,check,digest,fields,maxBytes,sanitize,submission,themeId} from './validation.mjs';

const writes=new Set(['register','profile','submit','delete','admin/review','admin/block','admin/role']);
const token=/^[a-f0-9]{64}$/;
const large=()=>check(false,'请求内容过大',413,'TOO_LARGE');
const notFound=()=>check(false,'接口不存在',404,'NOT_FOUND');
const busy=ok=>check(ok,'服务繁忙，请稍后再试',503,'BUSY');

function address(value){
  const family=typeof value==='string' && !value.includes('%') && isIP(value);
  check(family,'无法验证请求来源',403,'BAD_PROXY');
  if(family===4)return value;
  const ip=new URL('http://['+value+']/').hostname.slice(1,-1);
  const mapped=/^::ffff:([0-9a-f]+):([0-9a-f]+)$/.exec(ip);
  return mapped?mapped.slice(1).flatMap(s=>[parseInt(s,16)>>8,parseInt(s,16)&255]).join('.'):ip;
}
function origin(req,proxy){
  const peer=address(req.socket.remoteAddress);
  if(!proxy)return peer;
  check((peer==='127.0.0.1' || peer==='::1') && req.headers['x-forwarded-proto']==='https',
    '仅允许本机 HTTPS 反向代理',403,'BAD_PROXY');
  return address(req.headers['x-real-ip']);
}
function identity(req){
  if(!req.headers.authorization)return;
  const match=/^Bearer ([a-f0-9]{64})$/.exec(req.headers.authorization);
  check(match && req.headersDistinct.authorization.length===1,'身份凭证格式不正确',401,'UNAUTHORIZED');
  return digest(match[1]);
}

// Reject duplicate JSON fields (including escaped spellings). JSON.parse
// alone would silently discard the earlier value. Bound nesting before parse.
function parse(bytes){
  try{
    const text=new TextDecoder('utf-8',{fatal:true}).decode(bytes);
    const stack=[];
    let objects=0,commas=0;
    for(let i=0;i<text.length;i++){
      const ch=text[i];
      if(ch===',')check(++commas<=1200);
      if(ch==='"'){
        const start=i;
        while(++i<text.length && text[i]!=='"')if(text[i]==='\\')i++;
        let next=i+1;
        while(next<text.length && /\s/.test(text[next]))next++;
        if(text[next]===':'){
          check(i-start<64);
          const name=JSON.parse(text.slice(start,i+1)),keys=stack.at(-1);
          check(keys && !keys.has(name) && keys.size<10);
          keys.add(name);
        }
      }else if(ch==='{' || ch==='['){
        check(++objects<=210 && stack.length<5);
        stack.push(ch==='{'?new Set():null);
      }else if(ch==='}' || ch===']')stack.pop();
    }
    return JSON.parse(text);
  }catch{throw new Fault(400,'INVALID_JSON','请提交字段不重复的 UTF-8 JSON')}
}

async function readBody(req,limit){
  check(/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(req.headers['content-type']||'') &&
    !req.headers['content-encoding'],'仅接受未压缩的 JSON',415,'BAD_CONTENT_TYPE');
  if(Number(req.headers['content-length'])>limit)large();
  const chunks=[];
  let size=0;
  const timer=setTimeout(()=>req.destroy(),20000);
  try{
    for await(const chunk of req.iterator({destroyOnReturn:false})){
      size+=chunk.length;
      if(size>limit)large();
      chunks.push(chunk);
    }
    return parse(Buffer.concat(chunks,size));
  }finally{clearTimeout(timer)}
}

export function createMarket({dataDir,ownerToken,ownerHash,trustProxy=false,now=Date.now,challenge}){
  const configured=ownerHash??ownerToken;
  if((ownerHash===undefined)===(ownerToken===undefined) || typeof configured!=='string' ||
    !token.test(configured) || typeof trustProxy!=='boolean')
    throw Error('请检查作者令牌与本机反代配置');
  const store=openStore(dataDir,ownerHash??digest(ownerToken),now);
  const captcha=challenges(now,challenge);
  const peers=new Map();
  let decoding=false,uploads=0,pending=0,lists=0;
  function throttle(ip,cost){
    const minute=Math.floor(now()/60000);
    let record=peers.get(ip);
    if(record?.minute!==minute){
      if(peers.size>=8192){
        for(const [key,value] of peers)if(value.minute!==minute)peers.delete(key);
        busy(peers.size<8192);
      }
      record={minute,used:0};
      peers.set(ip,record);
    }
    record.used+=cost;
    check(record.used<=360,'操作过于频繁，请稍后重试',429,'RATE_LIMIT');
  }
  async function write(action,hash,ip,req,res){
    check(hash,'缺少身份凭证',401,'UNAUTHORIZED');
    const upload=action==='submit';
    if(action.startsWith('admin/'))store.reviewer(hash);
    else if(upload){
      const user=store.authenticated(hash);
      captcha.consume(user,ip,req.headers);
      store.eligible(user,ip,undefined,true);
    }else if(action!=='register')store.authenticated(hash);
    const transform=upload || action==='profile';
    const data=await readBody(req,upload?maxBytes+1024*1024:transform?69632:4096);
    if(action==='register')return store.register(hash,ip,data);
    if(action==='delete')return store.remove(hash,data);
    if(action==='admin/review')return store.review(hash,data);
    if(action==='admin/block' || action==='admin/role')return store.moderate(hash,action.slice(6),data);
    busy(!decoding);
    decoding=true;
    try{
      const deadline=Date.now()+30000;
      const active=()=>!res.destroyed && Date.now()<deadline;
      if(action==='profile'){
        fields(data,[],['username','avatar']);
        check(Object.keys(data).length>0);
        const image=data.avatar===undefined?undefined:await avatar(data.avatar);
        return store.profile(hash,data,image);
      }
      const user=store.authenticated(hash);
      store.eligible(user,ip,undefined,data?.avatar!==undefined);
      const theme=submission(data);
      if(theme.replaceId)store.eligible(user,ip,theme.replaceId,data.avatar!==undefined);
      const image=data.avatar===undefined?undefined:await avatar(data.avatar);
      theme.boards=await validateBoards(data.boards);
      const icons=await sanitize(theme.icons,active);
      check(active(),'提交已超时',408,'TIMEOUT');
      return store.submit(hash,ip,theme,icons,image);
    }finally{decoding=false}
  }
  async function route(req,res){
    const ip=createHmac('sha256',store.ipKey).update(origin(req,trustProxy)).digest('hex');
    const hash=identity(req);
    const url=req.url;
    if(!url.startsWith('/api/v1/') || url.includes('#') || url.length>512)notFound();
    const [action,query,...extra]=url.slice(8).split('?');
    if(extra.length || query!==undefined && action!=='available' && action!=='admin')notFound();
    throttle(ip,action==='submit'?12:action==='profile'?5:1);
    if(req.method==='POST'){
      if(!writes.has(action))notFound();
      busy(uploads<4);
      uploads++;
      try{return await write(action,hash,ip,req,res)}finally{uploads--}
    }
    check(req.method==='GET' && !req.headers['transfer-encoding'] && !Number(req.headers['content-length']),
      '请求方法不正确',405,'BAD_METHOD');
    if(action==='challenge'){
      const user=store.authenticated(hash);
      store.eligible(user,ip,undefined,true);
      return {...captcha.issue(user,ip),boards:1,themeCode:1};
    }
    if(action==='available'){
      const params=new URLSearchParams(query);
      check(params.size===1 && params.has('username'));
      return {available:store.checkName(params.get('username'),hash)};
    }
    if(action==='market')return store.publicCatalog();
    if(action==='admin')return store.dashboard(hash,new URLSearchParams(query));
    if(action==='me')return store.me(hash,ip);
    const match=/^(preview|sheet|download|admin\/preview)\/([^/]+)$/.exec(action);
    if(match)return store.pack(themeId(match[2]),match[1],hash,ip);
    notFound();
  }

  async function handle(req,res){
    let status=200,result;
    res.setHeader('Content-Type','application/json; charset=utf-8');
    res.setHeader('Cache-Control','private, no-store');
    res.setHeader('X-Content-Type-Options','nosniff');
    res.setHeader('Content-Security-Policy',"default-src 'none'");
    try{
      busy(pending<24);
      pending++;
      res.once('close',()=>pending--);
      if(req.url==='/api/v1/market' || req.url.split('?')[0]==='/api/v1/admin'){
        busy(lists<3);
        lists++;
        res.once('close',()=>lists--);
      }
      result=await route(req,res);
    }catch(error){
      const fault=error instanceof Fault?error:new Fault(500,'INTERNAL','服务暂不可用，请稍后再试');
      status=fault.status;
      result={error:fault.message,code:fault.code};
      if(!req.complete || !req.readableEnded)res.setHeader('Connection','close');
    }
    if(!res.destroyed){
      res.statusCode=status;
      res.end(Buffer.isBuffer(result)?result:JSON.stringify(result));
    }
  }
  return {handle,close:store.close};
}
