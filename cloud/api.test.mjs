import assert from 'node:assert/strict';
import {createHash,randomBytes} from 'node:crypto';
import {once} from 'node:events';
import {mkdtempSync,readdirSync,readFileSync,rmSync} from 'node:fs';
import {createServer,request as send} from 'node:http';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {DatabaseSync} from 'node:sqlite';
import sharp from 'sharp';
import {keywords} from '../scripts/catalog.mjs';
import {createMarket} from './api.mjs';
import {backfill} from '../studio-backfill.mjs';

const secret=()=>randomBytes(32).toString('hex');
const hash=s=>createHash('sha256').update(s).digest('hex');
const owner=secret(),a=secret(),b=secret(),c=secret();
const required=[...keywords().values()].filter(row=>row.required).map(row=>row.key);
const ip1='192.0.2.1',ip2='192.0.2.2';
const tile=(edge,n)=>sharp({create:{width:edge,height:edge,channels:4,
  background:{r:30*(n%8),g:35*Math.floor(n/8),b:166,alpha:1}}});
const b64=async source=>(await source.webp({quality:62}).toBuffer()).toString('base64');
const avatar=await b64(tile(100,3));
const icons=[];
for(const [n,key] of required.entries()){
  const source=tile(240,n).extend({top:8,bottom:8,left:8,right:8,background:{r:0,g:0,b:0,alpha:0}});
  const image=await b64(source);
  const preview=await b64(sharp(Buffer.from(image,'base64')).resize(64,64));
  icons.push({key,image,preview});
}
const theme={name:'晴屿',description:'晴天里的小岛。',icons,avatar};

async function fixture(t,trustProxy=false){
  const dataDir=mkdtempSync(join(tmpdir(),'market-api-'));
  let time=Date.parse('2026-12-20T15:59:58Z'); // Sunday at 23:59:58 in China
  const open=ownerHash=>createMarket({dataDir,ownerHash,now:()=>time,trustProxy,challenge:()=>({left:8,right:3,operator:'+'})});
  let api=open(hash(owner));
  const started=Promise.withResolvers();
  const server=createServer((req,res)=>{
    if(req.url.endsWith('/submit'))req.once('end',started.resolve);
    api.handle(req,res);
  });
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  t.after(async()=>{
    server.close();
    server.closeAllConnections();
    await once(server,'close');
    api.close();
    rmSync(dataDir,{recursive:true,force:true});
  });
  const url='http://127.0.0.1:'+server.address().port+'/api/v1/';
  async function request(path,token,data,ip=ip1,extra={}){
    if(path==='submit'){
      const quiz=await raw('challenge',token,undefined,ip);
      if(quiz.status!==200)return quiz;
      extra={'x-icon-challenge':quiz.body.id,'x-icon-answer':'11',...extra};
    }
    return raw(path,token,data,ip,extra);
  }
  async function raw(path,token,data,ip=ip1,extra={}){
    const response=await fetch(url+path,{method:data===undefined?'GET':'POST',
      headers:{'content-type':'application/json','x-forwarded-proto':'https','x-real-ip':ip,
        ...(token?{authorization:'Bearer '+token}:{}),...extra},
      body:typeof data==='string'?data:JSON.stringify(data)});
    assert.equal(response.headers.get('cache-control'),'private, no-store');
    const body=await response.json();
    if(!response.ok){
      assert.deepEqual(Object.keys(body).sort(),['code','error']);
      assert.ok(!token || !JSON.stringify(body).includes(token));
    }
    return {status:response.status,body};
  }
  async function ok(...args){
    const {status,body}=await request(...args);
    assert.equal(status,200,JSON.stringify(body).slice(0,200));
    return body;
  }
  async function fails(expect,...args){
    const {status,body}=await request(...args);
    assert.equal(typeof expect==='string'?body.code:status,expect);
  }
  const register=async(token,username)=>(await ok('register',token,{username})).user;
  return {request,raw,url,ok,fails,register,dataDir,started:started.promise,tick:ms=>time+=ms,rotate(token){api.close();api=open(hash(token))}};
}

test('owner is reserved, user names are normalized, tokens are never persisted, roles require the owner',async t=>{
  const {ok,fails,register,dataDir,rotate}=await fixture(t);
  assert.throws(()=>createMarket({dataDir,ownerHash:hash(owner),ownerToken:owner}));
  assert.throws(()=>createMarket({dataDir,ownerHash:'short'}));
  await fails(401,'register',null,{username:'NewUser'});
  assert.equal((await ok('available?username=Sunny')).available,false);
  await fails('USERNAME_TAKEN','register',a,{username:'ＳＵＮＮＹ'});
  const first=await register(a,'Ａｒｔ－１');
  assert.deepEqual(first,{id:'00002',username:'Art-1',role:'user',avatar:'',blocked:false});
  assert.deepEqual(await register(a,'AnotherName'),first);
  assert.equal((await ok('available?username=art-1',a)).available,true);
  assert.equal((await ok('available?username=art-1',b)).available,false);
  await fails('USERNAME_TAKEN','register',b,{username:'ART-1'});
  await fails(400,'register',b,{username:'name',password:'never'});
  await fails(400,'register',b,{username:'名'});
  await fails(400,'register',b,{username:'a@b.com'});
  await fails(400,'register',b,'{"username":"aa","user\\u006eame":"bb"}');
  await fails(400,'register',b,'{"username":"other","__proto__":{"role":"owner"}}');
  await fails(415,'register',b,{username:'name'},ip1,{'content-type':'text/plain'});
  const second=await register(b,'晴天');
  assert.equal((await ok('me',owner)).user.id,'00001');
  await fails(403,'profile',owner,{username:'Another'});
  await fails('USERNAME_TAKEN','profile',a,{username:'Sunny'});
  await fails(403,'admin',a);
  await fails(401,'admin',secret());
  await fails(400,'admin?token=never',owner);
  await ok('admin/role',owner,{userId:second.id,role:'admin'});
  await fails(403,'admin/role',b,{userId:first.id,role:'admin'});
  await fails(403,'admin/block',b,{userId:'00001',blocked:true});
  await fails(403,'admin/block',b,{userId:second.id,blocked:true});
  await ok('admin/block',b,{userId:first.id,blocked:true});
  await fails('UPLOAD_BLOCKED','submit',a,theme);
  await ok('admin/block',owner,{userId:first.id,blocked:false});
  const renamed=await ok('profile',a,{username:'海岛',avatar});
  assert.equal(renamed.user.username,'海岛');
  assert.notEqual(renamed.user.avatar,avatar);
  const admin=await ok('admin',b);
  assert.equal(admin.users.length,3);
  assert.ok(!JSON.stringify(admin).includes(hash(a)));
  const replacement=secret();
  rotate(replacement);
  await fails(401,'admin',owner);
  assert.equal((await ok('admin',replacement)).user.username,'Sunny');
  assert.equal((await ok('me',a)).user.username,'海岛');
  for(const filename of readdirSync(dataDir)){
    const bytes=readFileSync(join(dataDir,filename));
    for(const value of [owner,a,b,replacement])assert.ok(!bytes.includes(value));
  }
});

test('closed package schema, required artwork, dimensions, real WebP decode and quota rollback',async t=>{
  const {ok,fails,register,tick}=await fixture(t);
  await register(a,'绘图');
  const {avatar:unused,...without}=theme;
  await fails('AVATAR_REQUIRED','submit',a,without);
  await fails(413,'profile',a,{avatar:'X'.repeat(70000)});
  const metadata=await b64(tile(256,2).withMetadata());
  const bytes=Buffer.from(icons[0].image,'base64');
  const animation=Buffer.from(bytes);
  animation[20]|=2;
  const extra=Buffer.concat([bytes,Buffer.from('ignored payload')]);
  const broken=Buffer.from(bytes);
  broken.fill(0,broken.indexOf('VP8 ')+18);
  const wrongKey=[...keywords().keys()].find(key=>!required.includes(key));
  const altered=change=>[{...icons[0],...change},...icons.slice(1)];
  for(const bad of [
    {code:'other'},{author:'Sunny'},{authorId:'00001'},{status:'approved'},
    {name:'<script>'},{description:'function test() { }'},{description:'https://invalid.example'},
    {description:'不可见\u2066文字'},{description:'192.0.2.1'},{description:'信息'.repeat(101)},
    {boards:{cover:icons[0].image,sheet:icons[1].preview}},
    {avatar:icons[0].preview},{avatar:''},{icons:icons.slice(1)},
    {icons:altered({key:wrongKey})},{icons:altered({key:icons[1].key})},
    {icons:altered({image:icons[1].image})},{icons:altered({script:'injected'})},
    {icons:altered({image:'data:image/webp;base64,'+icons[0].image})},
    {icons:altered({preview:icons[0].image})},{icons:altered({image:metadata})},
    {icons:altered({image:extra.toString('base64')})},{icons:altered({image:animation.toString('base64')})},
    {icons:altered({image:broken.toString('base64')})},{icons:altered({image:await b64(tile(256,1))})}
  ]){
    await fails(400,'submit',a,{...theme,...bad});
    tick(60000);
  }
  const state=await ok('me',a);
  assert.equal(state.user.avatar,'');
  assert.equal(state.quota.used,0);
  assert.deepEqual(state.submissions,[]);
});

test('review and versioned replacement keep a published copy until approval, deletion removes all versions',async t=>{
  const {ok,fails,register,tick}=await fixture(t,true);
  const user=await register(a,'晴屿画师');
  const mod=await register(b,'审核员');
  const other=await register(c,'另一个用户');
  await ok('admin/role',owner,{userId:mod.id,role:'admin'});
  await ok('admin/role',owner,{userId:user.id,role:'admin'});
  const {entry}=await ok('submit',a,theme);
  assert.equal(entry.authorId,user.id);
  assert.equal(entry.author,user.username);
  assert.equal(entry.status,'pending');
  assert.equal(entry.count,48);
  assert.equal(entry.version,1);
  const {id}=entry;
  const review=(version,decision='approve')=>({id,version,decision});
  const updated={...theme,replaceId:id,name:'新版'};
  assert.deepEqual(await ok('market'),{themes:[],authors:[]});
  await fails(404,'preview/'+id);
  await fails(404,'download/'+id);
  await fails(403,'admin/preview/'+id,c);
  await fails(403,'admin/review',a,review(1));
  await fails(403,'submit',c,updated);
  await fails(404,'delete',c,{id});
  await fails(404,'sheet/'+id);
  const pending=await ok('admin/preview/'+id,b);
  assert.equal(pending.icons.length,48);
  assert.notEqual(pending.icons[0].image,icons[0].image);
  assert.notEqual(pending.icons[0].preview,icons[0].preview);
  assert.equal((await sharp(Buffer.from(pending.icons[0].image,'base64')).metadata()).width,256);
  assert.equal((await sharp(Buffer.from(pending.icons[0].preview,'base64')).metadata()).width,64);
  await ok('admin/review',b,review(1));
  await fails('VERSION_CONFLICT','admin/review',owner,review(1));
  await fails(404,'admin/preview/'+id,owner);
  const market=await ok('market');
  assert.equal(market.themes[0].status,'approved');
  assert.deepEqual(Object.keys(market.authors[0]).sort(),['avatar','id','username']);
  assert.equal(market.authors[0].id,user.id);
  assert.notEqual(market.authors[0].id,other.id);
  assert.equal((await ok('submit',a,updated)).entry.version,2);
  assert.equal((await ok('market')).themes[0].version,1);
  await fails('VERSION_CONFLICT','admin/review',b,review(1));
  await ok('admin/review',owner,{...review(2,'reject'),reason:'请检查轮廓'});
  const rejected=(await ok('me',a)).submissions[0];
  assert.equal(rejected.reason,'请检查轮廓');
  assert.equal(rejected.status,'rejected');
  assert.equal((await ok('download/'+id)).version,1);
  assert.equal((await ok('submit',a,updated)).entry.version,3);
  await ok('admin/review',b,review(3));
  assert.equal((await ok('download/'+id)).version,3);
  assert.equal((await ok('market')).themes[0].downloads,2);
  assert.deepEqual((await ok('me',a)).quota,{used:3,limit:3,resetAt:'2026-12-20T16:00:00.000Z'});
  await fails('UPLOAD_LIMIT','submit',a,theme,ip2);
  await fails('UPLOAD_LIMIT','submit',c,theme);
  tick(2000);
  assert.equal((await ok('me',a)).quota.used,0);
  await ok('submit',a,updated);
  await ok('delete',a,{id});
  assert.deepEqual(await ok('market'),{themes:[],authors:[]});
  await fails(404,'download/'+id);
  await fails(404,'admin/preview/'+id,owner);
  assert.equal((await ok('me',a)).quota.used,1);
});

test('已上架旧投稿可独立补齐两张预览，重复执行、下载量和版本不受影响',async t=>{
  const {ok,register,dataDir,fails}=await fixture(t);
  await register(a,'原创者');
  const {entry:{id}}=await ok('submit',a,theme);
  const db=join(dataDir,'market.db');
  assert.equal(await backfill(db),0);
  await ok('admin/review',owner,{id,version:1,decision:'approve'});
  await fails(404,'sheet/'+id);
  assert.equal(await backfill(db),1);
  assert.equal(await backfill(db),0);
  for(const [op,key,width,height] of [['preview','cover',768,192],['sheet','sheet',576,432]]){
    const result=await ok(op+'/'+id);
    assert.equal(result.version,1);
    const info=await sharp(Buffer.from(result[key],'base64')).metadata();
    assert.deepEqual([info.width,info.height],[width,height]);
    if(op==='sheet')assert.deepEqual(Object.keys(result).sort(),['id','sheet','version']);
  }
  assert.equal((await ok('market')).themes[0].downloads,0);
});

test('preview is free, only the owner bypasses per-IP daily downloads; proxy is explicit and canonicalized',async t=>{
  const {ok,fails,register,tick,request,rotate}=await fixture(t,true);
  await fails('BAD_PROXY','market',null,undefined,ip1,{'x-forwarded-proto':'http'});
  await fails('BAD_PROXY','market',null,undefined,ip1+', '+ip2);
  const user=await register(a,'绘图员');
  const {entry:{id}}=await ok('submit',a,theme);
  await ok('admin/review',owner,{id,version:1,decision:'approve'});
  await ok('admin/role',owner,{userId:user.id,role:'admin'});
  for(let i=0;i<15;i++){
    const previews=(await ok('preview/'+id)).icons;
    assert.equal(previews.length,4);
    assert.ok(previews.every(icon=>Object.keys(icon).sort().join()==='key,preview'));
  }
  const path='download/'+id;
  assert.equal((await ok('market')).themes[0].downloads,0);
  const results=await Promise.all(Array.from({length:11},(_,i)=>request(path,i%2?a:null,undefined,ip1,{'x-forwarded-for':ip2})));
  assert.equal(results.filter(r=>r.status===200).length,10);
  assert.equal(results.filter(r=>r.body.code==='DOWNLOAD_LIMIT').length,1);
  await fails('DOWNLOAD_LIMIT',path,a,undefined,'::ffff:'+ip1);
  await ok(path,a,undefined,ip2);
  await ok(path,owner);
  await ok(path,owner);
  rotate(secret());
  await fails('DOWNLOAD_LIMIT',path);
  assert.equal((await ok('market')).themes[0].downloads,13);
  tick(2000);
  await ok(path);
});

test('only reviewed identity snapshots are public, unpublishing invalidates replacements and records moderation',async t=>{
  const {ok,fails,register,dataDir}=await fixture(t);
  const user=await register(a,'初稿作者');
  const moderator=await register(b,'复审');
  await ok('admin/role',owner,{userId:moderator.id,role:'admin'});
  const {entry:{id}}=await ok('submit',a,theme);
  const first=await ok('admin/preview/'+id,b);
  const newAvatar=await b64(tile(100,35));
  const update=await ok('profile',a,{username:'新署名',avatar:newAvatar});
  assert.notEqual(first.avatar,update.user.avatar);
  await fails('USERNAME_TAKEN','register',c,{username:'初稿作者'});
  await ok('admin/review',b,{id,version:1,decision:'approve'});
  const live=await ok('market');
  assert.equal(live.authors[0].username,'初稿作者');
  assert.equal(live.authors[0].avatar,first.avatar);
  assert.ok(!('publishedVersion' in live.themes[0]));
  const next=await ok('submit',a,{...theme,replaceId:id,avatar:newAvatar});
  assert.equal(next.entry.publishedVersion,1);
  assert.deepEqual(await ok('market'),live);
  await ok('admin/block',owner,{userId:moderator.id,blocked:true});
  await fails(403,'admin',b);
  await fails(403,'admin/preview/'+id,b);
  await fails(403,'admin/review',b,{id,version:2,decision:'approve'});
  await fails(403,'admin/block',b,{userId:user.id,blocked:true});
  await fails('VERSION_CONFLICT','admin/review',owner,{id,version:2,decision:'unpublish'});
  await ok('admin/review',owner,{id,version:1,decision:'unpublish',reason:'不再上架'});
  await fails(404,'preview/'+id);
  await fails(404,'download/'+id);
  await fails('VERSION_CONFLICT','admin/review',owner,{id,version:2,decision:'approve'});
  assert.deepEqual(await ok('market'),{themes:[],authors:[]});
  const {submissions}=await ok('me',a);
  assert.equal(submissions[0].publishedVersion,null);
  assert.equal(submissions[0].reason,'不再上架');
  const db=new DatabaseSync(join(dataDir,'market.db'),{readOnly:true});
  try{
    assert.deepEqual(db.prepare('SELECT action FROM moderation ORDER BY id').all().map(row=>row.action),
      ['role:admin','approve','block','unpublish']);
    assert.equal(db.prepare('SELECT count(*) AS n FROM packages').get().n,0);
  }finally{db.close()}
});

test('user dashboard bounds and filters results, network quotas ignore untrusted forwarded addresses',async t=>{
  const {ok,fails,tick}=await fixture(t);
  for(let i=0;i<101;i++){
    if(i && i%12===0){
      await fails('REGISTER_LIMIT','register',secret(),{username:'超过上限'},ip2);
      tick(86400000);
    }
    await ok('register',secret(),{username:'User_'+i},ip1);
  }
  const page=await ok('admin',owner);
  assert.equal(page.users.length,100);
  assert.equal(page.pages,2);
  assert.equal((await ok('admin?page=2',owner)).users.length,2);
  assert.equal((await ok('admin?q=00001',owner)).users[0].username,'Sunny');
  assert.equal((await ok('admin?q=sUnNy&page=1',owner)).users.length,1);
  await fails(400,'admin?page=1&page=2',owner);
});

test('a block applied during decoding prevents the outstanding upload from committing',async t=>{
  const {request,started,ok,register}=await fixture(t);
  const user=await register(a,'在途稿件');
  const upload=request('submit',a,theme);
  await started;
  await ok('admin/block',owner,{userId:user.id,blocked:true});
  assert.equal((await upload).body.code,'UPLOAD_BLOCKED');
  const {quota,submissions}=await ok('me',a);
  assert.equal(quota.used,0);
  assert.deepEqual(submissions,[]);
});

test('challenge is authenticated, short-lived and tied to account and address, including failed attempts',async t=>{
  const {raw,ok,fails,register,tick}=await fixture(t,true);
  await fails(401,'challenge');
  await fails(401,'challenge',a);
  await register(a,'投稿画师');
  await register(b,'另位画师');
  const issue=()=>ok('challenge',a);
  const attempt=(id,answer='11',actor=a,ip=ip1)=>raw('submit',actor,theme,ip,
    {'x-icon-challenge':id,'x-icon-answer':answer});
  const first=await issue();
  assert.deepEqual(Object.keys(first).sort(),['boards','expiresAt','id','image','themeCode']);
  assert.equal(first.expiresAt,'2026-12-20T16:02:58.000Z');
  assert.match(first.id,/^[a-f0-9]{32}$/);
  const image=Buffer.from(first.image,'base64');
  const info=await sharp(image).metadata();
  assert.equal(info.format,'png');
  assert.equal(info.width,240);assert.equal(info.height,64);
  for(let i=8;i<image.length;i+=image.readUInt32BE(i)+12)
    assert.ok(['IHDR','IDAT','IEND'].includes(image.toString('ascii',i+4,i+8)));
  assert.equal((await attempt(first.id,'10')).body.code,'CHALLENGE_INVALID');
  assert.equal((await attempt(first.id)).body.code,'CHALLENGE_INVALID');
  const different=await issue();
  assert.equal((await attempt(different.id,'11',b)).body.code,'CHALLENGE_INVALID');
  assert.equal((await attempt(different.id)).body.code,'CHALLENGE_INVALID');
  const moved=await issue();
  assert.equal((await attempt(moved.id,'11',a,ip2)).body.code,'CHALLENGE_INVALID');
  const refreshed=await issue(),current=await issue();
  assert.equal((await attempt(refreshed.id)).body.code,'CHALLENGE_INVALID');
  tick(180000);
  assert.equal((await attempt(current.id)).body.code,'CHALLENGE_INVALID');
  assert.equal((await ok('me',a)).quota.used,0);
  const live=await issue();
  const results=await Promise.all([attempt(live.id),attempt(live.id)]);
  assert.deepEqual(results.map(r=>r.status).sort(),[200,400]);
  assert.equal((await ok('me',a)).quota.used,1);
  assert.equal((await raw('submit',owner,theme)).body.code,'CHALLENGE_INVALID');
});

test('reject unsolved challenges before reading the body, even on a declared full-sized request',async t=>{
  const {url,register,raw,ok,fails,tick}=await fixture(t,true);
  await register(a,'图标作者');
  await register(b,'画家');
  const response=await new Promise((resolve,reject)=>{
    const req=send(url+'submit',{method:'POST',headers:{
      'x-forwarded-proto':'https','x-real-ip':ip1,'content-length':4*1024*1024,
      authorization:'Bearer '+a,'content-type':'application/json'
    }},res=>{
      let data='';
      res.on('data',chunk=>data+=chunk);
      res.once('end',()=>{resolve({status:res.statusCode,...JSON.parse(data)});req.destroy()});
    });
    req.setTimeout(3000,()=>req.destroy(Error('waiting for a body before validating the challenge')));
    req.once('error',reject);
    req.flushHeaders();
  });
  assert.equal(response.status,400);
  assert.equal(response.code,'CHALLENGE_INVALID');
  for(let i=0;i<8;i++)await ok('challenge',a);
  await fails('RATE_LIMIT','challenge',b);
  await fails('RATE_LIMIT','challenge',a,undefined,ip2);
  tick(60000);
  const {id}=await ok('challenge',a);
  const headers={'x-icon-challenge':id,'x-icon-answer':'11'};
  assert.equal((await raw('submit',a,'not json',ip1,headers)).body.code,'INVALID_JSON');
  assert.equal((await raw('submit',a,theme,ip1,headers)).body.code,'CHALLENGE_INVALID');
});
