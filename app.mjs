import {studioCloud} from './studio-cloud.mjs';
import {marketImage} from './library.mjs';
import {assetMime} from './scripts/catalog.mjs';
import {publishedVariant,publishedVariants} from './scripts/catalog-variants.mjs';
import {logoBytes,logoFormat} from './scripts/catalog-logos.mjs';
import {sunBridge} from './bridge.mjs';
import {createPicker} from './picker.mjs';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import {DatabaseSync} from 'node:sqlite';
import {randomBytes,createHash,scryptSync,timingSafeEqual} from 'node:crypto';
import {sunPanel} from './sunpanel.mjs';
import {ProxyAgent} from 'undici';
import {candidateSheets} from './sheets.mjs';
import {nasAdapter} from './nas.mjs';

const dir=process.env.DATA_DIR||'./data',origin=new URL(process.env.PUBLIC_ORIGIN||'http://localhost:18780').origin;
fs.mkdirSync(dir,{recursive:true,mode:0o700});
const envFile=path.join(dir,'.env');
const config=Object.fromEntries((fs.existsSync(envFile)?fs.readFileSync(envFile,'utf8'):'').split('\n').filter(Boolean).map(line=>{
 const split=line.indexOf('=');return [line.slice(0,split),JSON.parse(line.slice(split+1))]}));
function saveConfig(patch){
 const next={...config,...patch};fs.writeFileSync(envFile+'.tmp',Object.entries(next).map(([k,v])=>k+'='+JSON.stringify(v)).join('\n')+'\n',{mode:0o600});fs.renameSync(envFile+'.tmp',envFile);Object.assign(config,next);
}
const secure=origin.startsWith('https:')?'; Secure':'';
const passwd=path.join(dir,'admin-password');
const supplied=process.env.STUDIO_ADMIN_PASSWORD;
function passwordMatches(value){
 return typeof value==='string'&&value.length<=256&&timingSafeEqual(scryptSync(value,config.ADMIN_SALT,32),Buffer.from(config.ADMIN_HASH,'hex'));
}
function passwordPatch(value){
 const salt=randomBytes(16).toString('hex');
 return {ADMIN_SALT:salt,ADMIN_HASH:scryptSync(value,salt,32).toString('hex')};
}
if(supplied){
 if(supplied.length<10||supplied.length>256)throw Error('STUDIO_ADMIN_PASSWORD 需为 10 至 256 字符');
 const salt=config.COMPOSE_SALT||randomBytes(16).toString('hex'),marker=scryptSync(supplied,salt,32).toString('hex');
 if(marker!==config.COMPOSE_MARKER)saveConfig({...(!config.ADMIN_HASH||!passwordMatches(supplied)?passwordPatch(supplied):{}),COMPOSE_SALT:salt,COMPOSE_MARKER:marker});
}else if(!config.ADMIN_HASH){
 const secret=fs.existsSync(passwd)?fs.readFileSync(passwd,'utf8').trim():randomBytes(24).toString('base64url');
 fs.writeFileSync(passwd,secret+'\n',{mode:0o600});saveConfig(passwordPatch(secret));
}
const attempts=new Map(),sessionDb=new DatabaseSync(path.join(dir,'sessions.db'));
sessionDb.exec('CREATE TABLE IF NOT EXISTS sessions(id TEXT PRIMARY KEY,expires INTEGER NOT NULL,revision TEXT NOT NULL)');
const lifetime=()=>config.SESSION_DAYS||30;
function issueSession(res){
 const sid=randomBytes(32).toString('hex'),seconds=lifetime()*86400;
 sessionDb.prepare('DELETE FROM sessions WHERE expires<=? OR revision<>?').run(Date.now(),config.ADMIN_SALT);
 sessionDb.prepare('INSERT INTO sessions VALUES(?,?,?)').run(digest(sid),Date.now()+seconds*1000,config.ADMIN_SALT);
 res.setHeader('Set-Cookie','studio='+sid+secure+'; HttpOnly; SameSite=Lax; Path=/; Max-Age='+seconds);
}
const digest=b=>createHash('sha256').update(b).digest('hex');
// A previous volume may contain NAS settings even when the device was removed.
// Only a configured directory should open the NAS database or expose its routes.
const nasRoot=process.env.NAS_ROOT||'/ugreen/static/icons';
function hasNasDirectory(){
 try{return fs.statSync(nasRoot).isDirectory()}catch{return false}
}
const nas=hasNasDirectory()?nasAdapter(nasRoot,dir):null;
const nasAvailable=()=>nas!==null&&hasNasDirectory();
const conf=process.env.SUN_CONF||'/sunpanel';
const proxy=config.IMAGE_PROXY;
const dispatcher=proxy?new ProxyAgent({uri:proxy.url,token:'Basic '+Buffer.from(proxy.username+':'+proxy.password).toString('base64')}):undefined;
let active=0,turn=0;
async function generate(name,description,style,signal,reference,direction){
 const keys=config.OPENAI_KEYS||[];if(!keys.length)throw Error('请先在系统设置中填写图片 API Key');
 if(active>=10)throw Error('生成任务已满');active++;
 try{
  const params={model:config.IMAGE_MODEL||'gpt-image-2.5-flare',size:'1920x640',quality:'auto',output_format:'png',background:'transparent',n:1,prompt:style+'\n应用名称：'+name+'\n补充说明：'+description+'\n输出要求优先于风格描述中的构图指令：请横向均分三格，三格均为同一应用的不同设计，透明背景，每格只有一枚完整图标。'};
  params.prompt+='\n'+(direction||'每格只设一个视觉主体，通过轮廓、结构或材质区分三款。功能描述用于理解用途，省去附加角标、悬浮按钮、装饰贴纸和重复的小图标。');
  let body=JSON.stringify(params),headers={'Content-Type':'application/json'};
  if(reference){
   if(!['image/png','image/jpeg','image/webp'].includes(reference.mime))throw Error('当前参考图需要 PNG、JPEG 或 WebP 格式');
   if(!direction)params.prompt+='\n保留参考图的识别特征，按指定风格绘制三个候选。';
   body=new FormData();for(const [key,value] of Object.entries(params))body.append(key,String(value));
   body.append('image',new Blob([reference.bytes],{type:reference.mime}),'reference.'+reference.mime.split('/')[1]);headers={};
  }
  const res=await fetch('https://api.openai.com/v1/images/'+(reference?'edits':'generations'),{dispatcher,method:'POST',headers:{Authorization:'Bearer '+keys[turn++%keys.length],...headers},signal:AbortSignal.any([AbortSignal.timeout(240000),...(signal?[signal]:[])]),body});
  if(!res.ok)throw Error('OpenAI 图片请求失败，HTTP '+res.status);
  const bytes=(await res.json()).data?.[0]?.b64_json;if(!bytes)throw Error('图片服务返回空结果');
  return {sheet:'data:image/png;base64,'+bytes};
 }finally{active--}
}
const cloud=studioCloud({dir,config,saveConfig});
function studioPage(){
 const html=fs.readFileSync('public/studio.html','utf8').replace('data-cloud="off"',cloud?'data-cloud="on"':'data-cloud="off"');
 return nasAvailable()?html:html.replace(/<!-- ugreen -->[\s\S]*?<!-- \/ugreen -->/,'');
}
function loginPage(){
 const html=fs.readFileSync('public/signin.html','utf8');
 return config.STUDIO_USERNAME?html:html.replace(/<label id="usernameField">.*?<\/label>/,'');
}
const bridge=sunBridge(conf,sessionDb,id=>sun.picture(id));
const sun=sunPanel(dir,generate,null,bridge,{read:()=>config.SUNPANEL_TOKEN||'',save:value=>saveConfig({SUNPANEL_TOKEN:value})},candidateSheets(dir+'/images/sunpanel'),cloud);
const ug=nas&&sunPanel(dir,generate,nas,null,null,candidateSheets(dir+'/images/nas-icons'));
const stores={sun,nas:ug};
const mime={'.js':'text/javascript','.css':'text/css','.png':'image/png','.svg':'image/svg+xml','.html':'text/html; charset=utf-8','.webp':'image/webp'};
// The browser fetches these even before sign-in, sometimes without cookies.
const studioIcons=new Set(['/favicon.ico','/studio-icon.svg','/apple-touch-icon.png','/studio-icon-192.png','/studio-icon-512.png','/studio-icon-maskable-512.png']);
async function payload(req){
 let size=0;const chunks=[];for await(const chunk of req){size+=chunk.length;if(size>12000000)throw Error('请求过大');chunks.push(chunk)}return JSON.parse(Buffer.concat(chunks).toString()||'{}');
}
const port=Number(process.env.PORT||18780);
const pickerOrigins=[process.env.SUNPANEL_WIDGET_ORIGIN,process.env.SUNPANEL_WIDGET_PUBLIC_ORIGIN].filter(Boolean).map(value=>{
 const u=new URL(value);if(!['http:','https:'].includes(u.protocol))throw Error('请检查插件的来源地址');return u.origin;
});
const frameOrigins=pickerOrigins.join(' ')||"'self'";
const picker=createPicker(sun,sessionDb,()=>config.ADMIN_SALT,lifetime,pickerOrigins.length?pickerOrigins:[origin]);
// Wake open editors after a successful save. The stamp is only a wake-up
// hint. Recheck the session and fetch a fresh snapshot after every wait.
let catalogStamp=randomBytes(12).toString('hex');
const waiting=new Set();
function catalogChanged(){
 catalogStamp=randomBytes(12).toString('hex');
 for(const wake of waiting)wake();
}
function untilChange(res){
 return new Promise(resolve=>{
  const wake=()=>{
   waiting.delete(wake);
   clearTimeout(timer);
   res.off('close',wake);
   resolve();
  };
  const timer=setTimeout(wake,2800);
  res.once('close',wake);
  waiting.add(wake);
 });
}
http.createServer(async(req,res)=>{
 let route;try{route=new URL(req.url,'http://localhost').pathname}catch{res.writeHead(400);return res.end()}
 const widgetPage=route==='/widget'||route==='/widget-status';
 const send=(status,data,type='application/json',cache='no-store')=>{res.writeHead(status,{'Content-Type':type,'Cache-Control':cache,'X-Content-Type-Options':'nosniff',...(widgetPage?{}:{'X-Frame-Options':'DENY'}),'Referrer-Policy':'no-referrer','Content-Security-Policy':"default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; object-src 'none'; frame-ancestors "+(widgetPage?frameOrigins:"'none'")});res.end(type==='application/json'?JSON.stringify(data):data)};
 const token=req.headers.cookie?.match(/(?:^|; )studio=([a-f0-9]{64})(?:;|$)/)?.[1],auth=token&&sessionDb.prepare('SELECT 1 FROM sessions WHERE id=? AND expires>? AND revision=?').get(digest(token),Date.now(),config.ADMIN_SALT);
 try{
  if(req.method==='GET'||req.method==='HEAD'){
   if(route==='/manifest.webmanifest')return send(200,fs.readFileSync('public'+route),'application/manifest+json','no-cache');
   if(studioIcons.has(route))return send(200,fs.readFileSync('public'+route),route==='/favicon.ico'?'image/x-icon':mime[path.extname(route)],'public, max-age=86400');
  }
  if(req.method==='GET'){
   if(route==='/health')return send(200,{ok:true});
   if(route==='/widget-status')return send(200,'<!doctype html><meta charset="utf-8"><script src="/picker-status.js"></script>',mime['.html']);
   if(widgetPage)return send(200,fs.readFileSync('public/widget.html'),mime['.html']);
   if(route==='/widget-connect')return send(200,auth?fs.readFileSync('public/widget-connect.html'):loginPage(),mime['.html']);
   if(['/picker.js','/picker-status.js','/picker-local.js','/picker-glass.js','/market.css','/market.js'].includes(route))return send(200,fs.readFileSync('public'+route),mime[path.extname(route)]);
   const asset=route.match(/^\/market-asset\/([a-f0-9]{64})$/);
   if(asset){const bytes=marketImage(asset[1]);return bytes?send(200,bytes,assetMime(asset[1])):send(404,{})}
   if(route==='/')return send(200,auth?studioPage():loginPage(),mime['.html']);
   if(route==='/signin.js'||/^\/appearance\/[\w-]+\.css$/.test(route)||(auth&&(/^\/(studio|studio-community|review|helpers|sunpanel|icon-canvas|appearance-ui|match)\.js$/.test(route)||(route==='/board.css'||route==='/studio.css'||route==='/match.css'||route==='/studio-community.css'||route==='/review.css')||/^\/appearance\/textures\/[\w.-]+$/.test(route)))){
    const file='public'+route;return fs.existsSync(file)?send(200,fs.readFileSync(file),mime[path.extname(file)]||'application/octet-stream'):send(404,{});
   }
   if(!auth)return send(401,{error:'请登录'});
   const variant=route.match(/^\/sun-variant\/([a-f0-9]{64})\.webp$/);
   if(variant){
    const id=variant[1],bytes=sun.libraryVariant?.(id)??publishedVariant(id);
    return bytes?send(200,bytes,mime['.webp']):send(404,{});
   }
   const logo=route.match(/^\/logo\/([a-z0-9-]+)\/([a-f0-9]{64})\.(png|webp)$/);
   if(logo && logo[3]===logoFormat(logo[1])){
    const data=logoBytes(logo[1],logo[2]);
    return data?send(200,data,mime['.'+logo[3]]):send(404,{});
   }
   const match=route.match(/^\/(sun|nas)-(asset|draft)\/([a-f0-9]{32,64})$/);
   if(match?.[1]==='nas'&&!nasAvailable())return send(404,{});
   if(match){const store=stores[match[1]],image=match[2]==='asset'?store.picture(match[3]):{bytes:store.draftImage(match[3]),mime:'image/png'};return image?.bytes?send(200,image.bytes,image.mime):send(404,{})}
   return send(404,{});
  }
  if(req.method!=='POST'||req.headers.origin!==origin||req.headers['content-type']!=='application/json')return send(403,{error:'请求来源无效'});
  const data=await payload(req);
  if(/^\/picker\/(pair|approve|exchange|list|catalog|catalog-share|status|preview|follow|sync|apply|market|install|coverage|unpair)$/.test(route)){
   const bearer=(req.headers.authorization||'').replace(/^Bearer /,'');
   const inventory=route==='/picker/catalog' && data.theme===undefined;
   if(inventory && data.since!==undefined){
    if(data.since===catalogStamp && waiting.size<128){
     if(!picker.canReadCatalog(data,bearer))return send(401,{unauthorized:true});
     await untilChange(res);
     if(res.destroyed)return;
    }
    delete data.since;
   }
   const stamp=catalogStamp;
   const result=await picker(route.slice(8),data,auth && {browser:digest(token)},bearer);
   if(result.unauthorized)return send(401,result);
   if(route==='/picker/install')catalogChanged();
   return send(200,inventory?{...result,stamp}:result);
  }
  if(route==='/login'){
   const ip=req.socket.remoteAddress,now=Date.now(),recent=(attempts.get(ip)||[]).filter(t=>t>now-60000);
   if(recent.length>=8)return send(429,{error:'一分钟后重试'});
   const username=typeof data?.username==='string'?data.username.trim().normalize('NFKC').toLowerCase():'';
   if(!passwordMatches(data?.password)||(config.STUDIO_USERNAME&&username!==config.STUDIO_USERNAME.toLowerCase())){
    attempts.set(ip,[...recent,now]);return send(401,{error:config.STUDIO_USERNAME?'用户名或密码错误':'密码错误'});
   }
   attempts.delete(ip);issueSession(res);return send(200,{});
  }
  if(!auth)return send(401,{error:'请登录'});
  const community=route.match(/^\/community\/(status|me|profile|available|admin|challenge|draft|submit|delete)$/);
  if(community){
   if(!cloud)return send(404,{error:'云端主题市场未启用'});
   return send(200,await cloud.action(community[1],data,sun));
  }
  if(route==='/logout'){sessionDb.prepare('DELETE FROM sessions WHERE id=?').run(digest(token));res.setHeader('Set-Cookie','studio='+secure+'; HttpOnly; SameSite=Strict; Path=/; Max-Age=0');return send(200,{})}
  if(route==='/settings/session'){
   if(!Number.isInteger(data.days)||data.days<1||data.days>365)throw Error('有效期须为 1 至 365 天');
   saveConfig({SESSION_DAYS:data.days});sessionDb.prepare('UPDATE picker_sessions SET expires=min(expires,?)').run(Date.now()+data.days*86400000);sessionDb.prepare('UPDATE sessions SET expires=min(expires,?)').run(Date.now()+data.days*86400000);
   sessionDb.prepare('DELETE FROM sessions WHERE id=?').run(digest(token));issueSession(res);return send(200,{});
  }
  if(route==='/settings/password'){
   if(!passwordMatches(data.current))throw Error('当前密码不正确');
   if(typeof data.next!=='string'||data.next.length<10||data.next.length>256)throw Error('新密码长度须为 10 至 256 个字符');
   saveConfig(passwordPatch(data.next));issueSession(res);return send(200,{});
  }
  if(route==='/settings')return send(200,{frames:frameOrigins,days:lifetime(),model:config.IMAGE_MODEL,keys:config.OPENAI_KEYS?.length||0,nas:nasAvailable()?nas.settings():undefined});
  if(route==='/settings/api'){if(typeof data.model!=='string'||!/^gpt-image-[\w.-]+$/.test(data.model))throw Error('图片模型无效');const keys=String(data.keys||'').split(/\s+/).filter(Boolean);if(keys.length>10||keys.some(k=>k.length>1024))throw Error('Key 格式无效');saveConfig({IMAGE_MODEL:data.model,...(keys.length?{OPENAI_KEYS:keys}:{})});return send(200,{})}
  if((route==='/settings/nas'||route.startsWith('/nas/'))&&!nasAvailable())return send(404,{});
  if(route==='/settings/nas')return send(200,nas.configure(data.enabled));
  const match=route.match(/^\/(nas|sun)\/([a-zA-Z]+)$/);if(!match)return send(404,{});
  let receipt;
  const result=await stores[match[1]].action(match[2],data,undefined,write=>{receipt=write});
  if(receipt && match[1]==='sun'){
   result.overlay='retry';
   try{
    if(receipt.write===sun.lastWrite()){
     const {write,hashes}=receipt;
     const {theme,revision}=receipt.item?sun.writtenProject(receipt):receipt;
     catalogChanged();
     result.overlay=picker.deliver(digest(token),{write,hashes,theme,revision})?'pending':'unpaired';
    }
   }catch{ /* A committed native write must never be reported as rolled back. */ }
  }
  if(route==='/sun/market'&&data.slug===undefined&&cloud?.unlimited)result.downloadUnlimited=true;
  if(route==='/sun/openTheme'){
   const slug=sun.pickerBase(data.theme);
   if(slug)result.variants=publishedVariants(slug,sun.pickerItems(true),result.icons,sun.libraryVariants);
  }
  if(match[1]==='sun' && ['matchSave','save','editTheme','copyTheme','deleteTheme','install'].includes(match[2]))catalogChanged();
  return send(200,match[2]==='list'?{...result,workers:10}:result);
 }catch(e){return send(400,{error:e.code==='EACCES'||e.code==='EROFS'?'目录不可写，请检查挂载权限':String(e.message).slice(0,200)})}
}).listen(port,process.env.LISTEN_HOST||'0.0.0.0');
