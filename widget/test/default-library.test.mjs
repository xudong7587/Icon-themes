import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {canonical} from '../../scripts/catalog-market.mjs';
import {adoptedKeys,editorItems} from '../src/private-theme.js';
import {checkProject,checkWebP,dailyLibrary,githubRoot,librarySync,syncWindow} from '../src/default-library.js';

const json=name=>JSON.parse(readFileSync(new URL('../'+name,import.meta.url),'utf8'));
const x=json('library/x.json'),baseline=json('library-index.json');
const themes=Object.keys(x.icons).map(id=>({id}));
const hash=row=>createHash('sha256').update(canonical(row)).digest('hex');
const repo='fixture/market';
function memory(){
  const data=new Map();
  return {data,get:async key=>structuredClone(data.get(key)),set:async(k,v)=>data.set(k,structuredClone(v))};
}
test('按本地日历每天凌晨 3 点检查一次，跨页复用记录，错过后仅补当天',async()=>{
  const time=(day,hour,min=0)=>new Date(2026,11,day,hour,min).getTime();
  let now=time(16,2,59),count=0;
  const cache=memory();
  const open=()=>dailyLibrary({restore:async()=>{},refresh:async()=>{count++},close(){}},repo,cache,()=>now);
  assert.equal(syncWindow(now).next,time(16,3));
  const a=open();
  await a.check();assert.equal(count,0);
  now=time(16,3);
  assert.equal(syncWindow(now).next,time(17,3));
  await Promise.all([a.check(),a.check(),a.check()]);
  assert.equal(count,1);
  now=time(16,23);await open().check();await a.check();assert.equal(count,1);
  now=time(17,1);await open().check();assert.equal(count,1);
  now=time(19,6);await open().check();await open().check();assert.equal(count,2);
  a.close();now=time(20,5);await a.check();assert.equal(count,2);
});
test('同日网络失败、刷新和切回前台不会重复拉取，次日重试',async()=>{
  let now=new Date(2026,11,16,12).getTime(),count=0;
  const cache=memory();
  const open=()=>dailyLibrary({restore:async()=>{},refresh:async()=>{count++;throw Error('offline')}},repo,cache,()=>now);
  await assert.rejects(open().check(),/offline/);
  await open().check();assert.equal(count,1);
  now=new Date(2026,11,17,3).getTime();
  await assert.rejects(open().check(),/offline/);assert.equal(count,2);
});
test('七套 X 保留各自的正选和两张备选，旧的自定义项目标识可沿用',async()=>{
  assert.equal(themes.length,7);
  assert.equal(hash(x),baseline.projects.x);
  const ids=new Set(themes.map(t=>t.id));
  const decode=async(b64,edge)=>{
    const raw=Buffer.from(b64,'base64');
    const {default:sharp}=await import('sharp');
    const {width,height,format}=await sharp(raw).metadata();
    assert.deepEqual([width,height,format],[edge,edge,'webp']);
    return raw;
  };
  assert.equal(await checkProject(x,'x',hash(x),ids,decode),canonical(x).length);
  for(const rows of Object.values(x.icons))assert.equal(rows.length,3);
  const [old]=await editorItems([{name:'X',src:'icons/old.webp'}],new Map(),[null],new Set(['icons/old.webp']));
  assert.equal(adoptedKeys(new Map([['x',x]])).get(old.key),'x');
  await assert.rejects(checkWebP(x.icons['sun-ios4'][0].preview,256));
});
test('只下载变更的项目，坏分片不覆盖，断网可恢复，拒绝回滚和未知路径',async()=>{
  const cached=memory(),calls=[],seen=[];
  const next={...x,key:'fixture',title:'Fixture',aliases:['测试项目']};
  let index=baseline,body=next;
  const decode=async b64=>Buffer.from(b64,'base64');
  function open(){
    const network={async request({request:{targetUrl,method}}){
      assert.equal(method,'GET');
      assert.ok(targetUrl.startsWith('https://icon-themes.dunn.fun/icon-library/'));
      calls.push(targetUrl);
      return {status:200,data:JSON.stringify(targetUrl.endsWith('index.json')?index:body)};
    }};
    return librarySync({repo,baseline,cache:cached,network,themes,decode,publish:rows=>seen.push(rows)});
  }
  const client=open();
  await client.refresh();assert.equal(calls.length,1);assert.equal(seen.length,0);
  index={...baseline,version:2,projects:{...baseline.projects,fixture:hash(next)}};
  await client.refresh();
  assert.equal(calls.length,2,'new index must not eagerly download projects');
  await Promise.all([client.project('fixture'),client.project('fixture')]);
  assert.equal(calls.length,3);assert.ok(calls.at(-1).endsWith('/projects/'+hash(next)+'.json'));
  assert.deepEqual(seen.at(-1),[next]);
  await client.refresh();assert.equal(calls.length,4);
  index={...index,version:3,projects:{...index.projects,x:hash({...x,title:'X updated'})}};
  await client.refresh();
  assert.equal(await client.project('x'),undefined);
  assert.equal(seen.length,1);
  const restored=open();
  await restored.restore();
  await restored.project('fixture');
  assert.equal(calls.length,6);
  assert.deepEqual(seen.at(-1),[next]);
  const last=seen.length;
  index=baseline;await client.refresh();assert.equal(seen.length,last);
  index={...index,version:4,projects:{...index.projects,abc:'../untrusted'}};
  await assert.rejects(client.refresh());assert.equal(calls.length,8);
});

test('新版本首次打开立即同步，凌晨三点后正常补查，忽略旧版本检查记录',async()=>{
  let time=new Date(2026,11,16,1,17).getTime(),count=0;
  const cache=memory();
  await cache.set('default-library-check-v1:'+repo,time);
  const open=()=>dailyLibrary({immediate:true,restore:async()=>{},refresh:async()=>{count++}},repo,cache,()=>time);
  await open().check();await open().check();assert.equal(count,1);
  time=new Date(2026,11,16,3).getTime();
  await open().check();await open().check();assert.equal(count,2);
});

test('清单换版时保留旧的有效图标，已请求的项目更新失败不影响其他新增图标',async()=>{
  const row={...x,key:'another',title:'Another'};
  let index=baseline;
  const bodies=new Map([[hash(x),x],[hash(row),row]]);
  let last=[];
  const client=librarySync({baseline,themes,cache:memory(),decode:async b64=>Buffer.from(b64,'base64'),
    network:{async request({request:{targetUrl}}){
      if(targetUrl.endsWith('/index.json'))return index;
      return bodies.get(targetUrl.split('/').at(-1).slice(0,-5)) || {status:503};
    }},publish:rows=>{last=rows}});
  await client.project('x');
  assert.deepEqual(last,[x]);
  index={...index,version:index.version+1,projects:{...index.projects,x:hash({...x,title:'Unavailable'}),another:hash(row)}};
  await client.refresh();
  await client.project('another');
  assert.deepEqual(last,[x,row]);
  client.close();
});

const host='https://icon-themes.dunn.fun/icon-library/';
const one={schema:1,version:1,projects:{x:hash(x)}};
const other={...x,key:'fixture',title:'Fixture'};
const two={...one,version:2,projects:{...one.projects,fixture:hash(other)}};
const webp=async b64=>Buffer.from(b64,'base64');
function clientFor(network,cache=memory()){
  return librarySync({baseline:one,cache,network,themes,decode:webp,publish(){}});
}
test('安装仅取一次全量包，缓存复用，凌晨增量与缓存损坏只补单项',async()=>{
  const cache=memory(),requests=[];
  let index=two;
  const update={...other,title:'Updated'};
  const network={async request(msg){
    const url=msg.request.targetUrl;
    assert.deepEqual(msg,{request:{targetUrl:url,method:'GET'}});
    requests.push(url);
    if(url===host+'index.json')return index;
    if(url===host+'full/2/library.json')return {schema:1,version:2,projects:[x,other]};
    if(url===host+'projects/'+hash(update)+'.json')return update;
    if(url===host+'projects/'+hash(x)+'.json')return x;
    throw Error('unexpected request');
  }};
  const a=clientFor(network,cache);
  await a.refresh();
  await Promise.all([a.complete(),a.complete()]);
  assert.ok(a.ready);
  a.close();
  const b=clientFor(network,cache);
  await b.complete();
  assert.ok(b.ready);
  assert.equal(requests.length,2);
  index={...two,version:3,projects:{x:hash(x),fixture:hash(update)}};
  await b.refresh();
  assert.equal((await b.project('fixture')).title,'Updated');
  assert.deepEqual(requests.slice(2),[host+'index.json',host+'projects/'+hash(update)+'.json']);
  b.close();
  cache.data.set([...cache.data.keys()].find(k=>k.endsWith('project:x')),{...x,title:'Damaged'});
  const c=clientFor(network,cache);
  await c.complete();
  assert.ok(c.ready);
  assert.deepEqual(requests.slice(4),[host+'projects/'+hash(x)+'.json']);
});
test('整包超限回退已验证的分块，无需请求第三方下载接口',async()=>{
  const part={schema:1,projects:[x,other]},digest=hash(part);
  const paths=[];
  const c=clientFor({async request({request:{targetUrl}}){
    paths.push(targetUrl);
    if(targetUrl===host+'index.json')return two;
    if(targetUrl===host+'full/2/library.json')return {status:413};
    if(targetUrl===host+'full/2/manifest.json')return {schema:1,version:2,parts:[{sha256:digest,keys:['x','fixture']}]};
    if(targetUrl===host+'full/'+digest+'.json')return part;
    throw Error();
  }});
  await c.refresh();await c.complete();
  assert.ok(c.ready);
  assert.equal(paths.length,4);
  assert.ok(paths.every(path=>path.startsWith(host)));
});
test('官方域名未就绪时只对原仓库固定地址匿名 GET，校验原版摘要',async()=>{
  const paths=[];
  const c=clientFor({async request(arg){
    const url=arg.request.targetUrl;
    paths.push(url);
    assert.deepEqual(arg,{request:{targetUrl:url,method:'GET'}});
    if(url===host+'index.json')return {status:200,data:{error:'unconfigured'}};
    if(url===githubRoot+'index.json')return one;
    if(url===githubRoot+'projects/'+one.projects.x+'.json')return x;
    throw Error();
  }});
  await c.refresh();await c.complete();
  assert.ok(c.ready);
  assert.deepEqual(paths,[host+'index.json',githubRoot+'index.json',githubRoot+'projects/'+one.projects.x+'.json']);
});

test('官方整包 429 只退避，刷新不会继续走分块、单项或备用仓库',async t=>{
  let now=1788000000000;
  t.mock.method(Date,'now',()=>now);
  const cache=memory(),requests=[];
  function open(){
    return clientFor({async request({request:{targetUrl}}){
      requests.push(targetUrl);
      if(targetUrl===host+'index.json')return two;
      return {status:429,data:'{"code":"RATE_LIMIT"}'};
    }},cache);
  }
  const a=open();
  await a.refresh();await a.complete();
  assert.equal(a.ready,false);
  assert.deepEqual(requests,[host+'index.json',host+'full/2/library.json']);
  const b=open();
  await assert.rejects(b.refresh(),{code:'RATE_LIMIT'});
  await b.restore();await b.complete();await b.project('x');
  assert.equal(requests.length,2);
  now+=60001;
  await b.refresh();
  assert.equal(requests.at(-1),host+'index.json');
});
