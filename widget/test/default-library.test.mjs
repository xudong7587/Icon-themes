import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {canonical} from '../../scripts/catalog-market.mjs';
import {adoptedKeys,editorItems} from '../src/private-theme.js';
import {checkProject,checkWebP,dailyLibrary,librarySync,syncWindow} from '../src/default-library.js';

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
      assert.ok(targetUrl.startsWith('https://raw.githubusercontent.com/xudong7587/Icon-themes/icon-library/'));
      calls.push(targetUrl);
      return {status:200,data:JSON.stringify(targetUrl.endsWith('index.json')?index:body)};
    }};
    return librarySync({repo,baseline,cache:cached,network,themes,decode,publish:rows=>seen.push(rows)});
  }
  const client=open();
  await client.refresh();assert.equal(calls.length,1);assert.equal(seen.length,0);
  index={...baseline,version:2,projects:{...baseline.projects,fixture:hash(next)}};
  await client.refresh();
  assert.ok(cached.data.has('default-library-v1:xudong7587/Icon-themes'));
  assert.equal(calls.length,3);assert.ok(calls.at(-1).endsWith('/projects/'+hash(next)+'.json'));
  assert.deepEqual(seen.at(-1),[next]);
  await client.refresh();assert.equal(calls.length,4);
  index={...index,version:3,projects:{...index.projects,x:hash({...x,title:'X updated'})}};
  await assert.rejects(client.refresh());assert.equal(seen.length,1);
  await open().restore();
  assert.equal(calls.length,6);
  assert.deepEqual(seen.at(-1),[next]);
  const last=seen.length;
  index=baseline;await client.refresh();assert.equal(seen.length,last);
  index={...index,version:4,projects:{...index.projects,abc:'../untrusted'}};
  await assert.rejects(client.refresh());assert.equal(calls.length,8);
});
