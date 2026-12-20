import test from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {createServer} from 'node:http';
import {once} from 'node:events';
import {mkdtempSync,readFileSync,writeFileSync,statSync,mkdirSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {DatabaseSync} from 'node:sqlite';
import sharp from 'sharp';
import {createMarket} from '../cloud/api.mjs';
import {studioCloud} from '../studio-cloud.mjs';
import {sunPanel} from '../sunpanel.mjs';
import {checkedWebp} from '../scripts/catalog-variants.mjs';

function temp(t){
  const path=mkdtempSync(join(tmpdir(),'studio-identity-'));
  t.after(()=>rmSync(path,{recursive:true,force:true}));
  return path;
}

test('匿名浏览、离线和无效市场地址都不泄露管理凭据',async t=>{
  const dir=temp(t),config={ADMIN_HASH:'private',OPENAI_KEYS:['secret']},saveConfig=patch=>Object.assign(config,patch);
  assert.equal(studioCloud({dir,config,saveConfig,env:{STUDIO_CLOUD_URL:'',STUDIO_USERNAME:'离线账号'}}),null);
  assert.equal(config.STUDIO_USERNAME,'离线账号');
  assert.throws(()=>studioCloud({dir,config,saveConfig,env:{STUDIO_CLOUD_URL:'https://example.invalid'}}),/地址/);
  const requests=[];
  const cloud=studioCloud({dir,config:{},saveConfig,env:{},transport:async(url,request)=>{
    requests.push({url,request});
    return Response.json({themes:[],authors:[]});
  }});
  assert.deepEqual(await cloud.index(),[]);
  assert.equal(requests.length,1);
  assert.equal(requests[0].request.headers.Authorization,undefined);
  assert.equal(requests[0].request.credentials,'omit');
  assert.equal(requests[0].request.redirect,'error');
  assert.equal(requests[0].request.body,undefined);
  await assert.rejects(cloud.action('admin',{path:'/admin'}),/没有主题审批权限/);
});

test('容器身份和稿件从登记到审核、预览、下载、删除完整闭环',async t=>{
  const dir=temp(t),ownerToken=randomBytes(32).toString('hex');
  const market=createMarket({dataDir:join(dir,'market'),ownerToken,challenge:()=>({left:8,right:3,operator:'+'})});
  const server=createServer(market.handle).listen(0,'127.0.0.1');
  await once(server,'listening');
  t.after(()=>{server.close();market.close()});
  const endpoint='http://127.0.0.1:'+server.address().port+'/api/v1';
  const calls=[];
  const transport=(url,req)=>{
    calls.push({path:url.slice(endpoint.length),body:req.body&&JSON.parse(req.body),
      challenge:req.headers['x-icon-challenge'],answer:req.headers['x-icon-answer']});
    return fetch(url,req);
  };
  const profile=(folder,initial,secret)=>{
    const dataDir=join(dir,folder),env={STUDIO_CLOUD_URL:endpoint,STUDIO_USERNAME:initial};
    mkdirSync(dataDir,{recursive:true});
    if(secret){
      env.STUDIO_MARKET_TOKEN_FILE=join(dir,'owner-token');
      writeFileSync(env.STUDIO_MARKET_TOKEN_FILE,secret,{mode:0o600});
    }
    const config={ADMIN_HASH:'local-only',SUNPANEL_TOKEN:'not-shared'};
    const start=()=>studioCloud({dir:dataDir,config,saveConfig:patch=>Object.assign(config,patch),env,transport});
    return {config,start,dataDir,studio:start()};
  };
  const owner=profile('owner','Sunny',ownerToken);
  const reviewer=owner.studio.action;
  assert.equal((await reviewer('me')).user.id,'00001');
  assert.equal(owner.studio.unlimited,true);
  const {studio,config,start,dataDir}=profile('artist','Ｓｕｎｎｙ');
  assert.equal((await studio.action('me')).conflict,true);
  assert.deepEqual(await studio.action('available',{username:'SUNNY'}),{available:false});
  assert.deepEqual(await studio.action('available',{username:'青瓷'}),{available:true});
  assert.equal((await studio.action('profile',{username:'青瓷'})).user.id,'00002');
  assert.equal(studio.unlimited,false);
  await assert.rejects(studio.action('submit',{name:'示例',description:'示例主题'}),/头像/);
  const tokenFile=join(dataDir,'market-token');
  assert.equal(statSync(tokenFile).mode&0o777,0o600);
  const token=readFileSync(tokenFile,'utf8');
  const avatar=await sharp({create:{width:225,height:160,channels:3,background:'#25a6ac'}}).png().toBuffer();
  await studio.action('profile',{username:'青瓷',avatar:'data:image/png;base64,'+avatar.toString('base64')});
  checkedWebp(config.MARKET_AVATAR,100);
  assert.equal((await reviewer('admin',{path:'/admin'})).users.find(v=>v.id==='00002').avatar,'');
  assert.equal((await start().action('me')).user.username,'青瓷');
  assert.equal(readFileSync(tokenFile,'utf8'),token);
  await assert.rejects(reviewer('admin',{path:'/admin/../me'}),/无效的审批操作/);
  await assert.rejects(reviewer('admin',{path:'/admin?url=invalid'}),/无效的审批操作/);
  const sun=sunPanel(dataDir,null,null,null,null,null,studio);
  t.after(()=>sun.close());
  const db=new DatabaseSync(join(dataDir,'sunpanel.db'));
  t.after(()=>db.close());
  const theme=(await sun.action('folders',{})).find(t=>t.name==='拟物').id;
  const {icons}=await sun.action('openTheme',{theme});
  const ref='custom:'+randomBytes(8).toString('hex');
  const id=db.prepare("insert into items(title,ref,image) values('PRIVATE-MARKER',?,?)").run(ref,Object.values(icons)[0]).lastInsertRowid;
  db.prepare('update themes set icons=?,editor=? where id=?').run(JSON.stringify({...icons,[id]:Object.values(icons)[0]}),JSON.stringify({style:'PRIVATE-PROMPT'}),theme);
  const draft=await studio.action('draft',{theme},sun);
  assert.equal(draft.skipped,1);assert.equal(draft.rows.length,162);assert.deepEqual(draft.missing,[]);
  const input={name:'海风',description:'清透玻璃',theme,version:draft.version,author:'伪造',url:'https://example.invalid',icons:[]};
  await assert.rejects(studio.action('submit',{...input,name:'private.example.com'},sun),/公开文字/);
  await assert.rejects(studio.action('submit',input,sun),/算式结果/);
  const task=await studio.action('challenge',{});
  assert.deepEqual(Object.keys(task).sort(),['expiresAt','id','image']);
  assert.equal((await sharp(Buffer.from(task.image,'base64')).metadata()).width,240);
  const proof={...input,challengeId:task.id,answer:'11'};
  await assert.rejects(studio.action('submit',{...proof,answer:'11\\n'},sun),/算式结果/);
  await assert.rejects(studio.action('submit',{...proof,version:'bad'},sun),/主题已更新/);
  const {entry}=await studio.action('submit',proof,sun);
  assert.equal(entry.author,'青瓷');assert.equal(entry.status,'pending');
  const post=calls.find(c=>c.path==='/submit'),body=post.body;
  assert.equal(post.challenge,task.id);assert.equal(post.answer,'11');
  assert.ok(calls.filter(c=>c.path!=='/submit').every(c=>!c.challenge&&!c.answer));
  assert.deepEqual(Object.keys(body).sort(),['avatar','boards','description','icons','name']);
  checkedWebp(body.boards.cover,768,192);
  checkedWebp(body.boards.sheet,576,432);
  assert.equal((await fetch(endpoint+'/sheet/'+entry.id)).status,404);
  assert.ok(body.icons.every(i=>Object.keys(i).sort().join()==='image,key,preview'));
  assert.doesNotMatch(JSON.stringify(calls),/PRIVATE-MARKER|PRIVATE-PROMPT|local-only|not-shared|example\.invalid/);
  assert.equal((await studio.index()).length,0);
  assert.equal((await studio.action('me')).quota.used,1);
  await reviewer('admin',{path:'/admin/review',data:{id:entry.id,version:entry.version,decision:'approve'}});
  const {themes}=await sun.action('market',{});
  const cloud=themes.find(t=>t.cloud);assert.equal(cloud.creator.id,'00002');
  const {samples}=await sun.action('market',{slug:cloud.slug,preview:true});
  assert.equal(samples.length,1);assert.equal(samples[0].kind,'cover');
  const detail=await sun.action('market',{slug:cloud.slug});
  assert.equal(detail.entries[0].kind,'sheet');assert.ok(samples.every(i=>i.src.startsWith('data:image/webp;base64,')));
  assert.equal(calls.some(c=>c.path.startsWith('/download/')),false);
  const [first,second]=await Promise.all([sun.action('install',{slug:cloud.slug}),sun.action('install',{slug:cloud.slug})]);
  assert.equal(first.id,second.id);assert.notEqual(first.id,theme);
  assert.equal(calls.filter(c=>c.path.startsWith('/download/')).length,1);
  assert.equal(Object.keys((await sun.action('openTheme',{theme:first.id})).icons).length,162);
  const info=await studio.action('me');
  assert.equal(info.submissions[0].downloads,1);
  assert.ok(!JSON.stringify(info).includes(token.trim()));
  await studio.action('delete',{id:entry.id});
  assert.equal((await studio.index()).length,0);
});
