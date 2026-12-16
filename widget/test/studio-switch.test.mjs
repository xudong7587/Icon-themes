import test from 'node:test';
import assert from 'node:assert/strict';
import {studioIdentifier} from '../src/private-theme.js';
import {watchCatalog} from '../src/studio-catalog.js';
import {catalogAccess,readCatalog,rememberPair,selectStudio,studioChanged} from '../src/studio-writes.js';
import {readStudio,saveStudio} from '../src/studio-cache.js';

const A='https://a.example',B='https://b.example',profile='1'.repeat(32);
const origin='https://panel.example',mode='studio',hash='9'.repeat(64);
const source=studio=>({studio,profile,mode});
const reader=studio=>({studio,profile,grant:(studio===A?'a':'b').repeat(64)});
const tick=()=>new Promise(done=>setImmediate(done));

function fixture(t){
  globalThis.location={origin,protocol:'https:'};
  globalThis.document=new EventTarget();
  globalThis.window=new EventTarget();
  const data=new Map(),requests=[],frames=new Set();
  const cache={get:async key=>data.get(key),set:async(key,value)=>{data.set(key,value)}};
  const account={reads:0,saved:JSON.stringify({origin,...reader(A)})};
  const node={
    getByKey:async()=>{account.reads++;return account.saved},
    setByKey:async(name,key,value)=>{account.saved=value}
  };
  const published=[];
  const bundled=[{id:'sun-demo',items:[{key:'demo',file:'icons/'+hash+'.webp'}]}];
  let observer;
  const watch=()=>observer=watchCatalog(cache,bundled,new Map(),(list,reset)=>{
    published.push({list,reset});
  },undefined,node);
  document.createElement=()=>({
    remove(){frames.delete(this)},
    contentWindow:{postMessage(body,studio){
      const reply=data=>window.dispatchEvent(Object.assign(new Event('message'),{
        source:this,origin:studio,data:{type:'picker-inventory',...data}
      }));
      requests.push({studio,body,reply});
      if(body.share)reply({themes:[],grant:reader(studio).grant});
    }}
  });
  document.body={append(frame){frames.add(frame);frame.onload()}};
  t.after(()=>{
    observer?.close();
    delete globalThis.document;
    delete globalThis.window;
    delete globalThis.location;
  });
  return {data,cache,account,node,watch,requests,frames,published};
}

test('已连接的本机容器直接读本机，未配对的指定地址只接受匹配的只读授权',async t=>{
  const {data,cache,node,account,requests}=fixture(t);
  data.set('panel-v2',source(B));
  data.set('paired-write-v1',{studio:B,profile,write:11});
  assert.deepEqual(await catalogAccess(cache,node),{...source(B),share:false});
  assert.equal(account.reads,0);
  data.set('paired-write-v1',null);
  assert.equal(await catalogAccess(cache,node),undefined);
  const signal=new AbortController().signal;
  assert.equal((await readCatalog(cache,reader(A),{},signal,node)).unpaired,true);
  account.saved=JSON.stringify({origin,...reader(B)});
  assert.deepEqual(await catalogAccess(cache,node),reader(B));
  data.delete('panel-v2');
  assert.equal((await readCatalog(cache,reader(A),{},signal,node)).unpaired,true);
  assert.equal(requests.length,0);
  data.set('panel-v2',source('http://a.example'));
  assert.equal(await catalogAccess(cache,node),undefined);
});

test('A 切 B 立即清空旧目录、取消图片请求，迟到的 A 不会覆盖 B，取消配对后不复用缓存',async t=>{
  const {data,cache,node,account,requests,frames,published,watch}=fixture(t);
  data.set('panel-v2',source(A));
  data.set('paired-write-v1',{studio:A,profile,write:42});
  const key='builtin-theme-v1';
  const old={kind:'studio',id:studioIdentifier(A,profile,1),payload:{id:1}};
  await saveStudio(cache,key,old);
  const observer=watch();
  observer.all();
  await tick();
  const themes=[{id:1,name:'Private',revision:hash}];
  assert.equal(requests[0].studio,A);
  requests[0].reply({themes});
  await tick();
  const late=requests.at(-1);
  assert.equal(late.body.theme,1);
  assert.equal(frames.size,1);
  selectStudio(cache,B,profile);
  assert.equal(frames.size,0);
  assert.deepEqual(observer.all(),[]);
  assert.equal(await catalogAccess(cache,node),undefined);
  data.set('panel-v2',source(B));
  await studioChanged(cache);
  await tick();
  assert.equal(requests.length,2);
  await assert.rejects(readStudio(cache,key));
  await rememberPair(cache,B,profile,0,node);
  await tick();
  assert.deepEqual(JSON.parse(account.saved),{origin,...reader(B)});
  await rememberPair(cache,A,profile,43,node);
  assert.equal(data.get('paired-write-v1').studio,B);
  assert.deepEqual(await catalogAccess({get:async()=>undefined},node),reader(B));
  const next=requests.find(r=>r.studio===B && !r.body.share);
  next.reply({themes});
  await tick();
  requests.at(-1).reply({items:[{name:'Project B',hash,key:null}]});
  late.reply({items:[{name:'Project A',hash,key:null}]});
  await tick();
  const [theme]=observer.all();
  assert.equal(theme.id,studioIdentifier(B,profile,1));
  assert.equal(theme.items[0].name,'Project B');
  assert.ok(requests.slice(2).every(r=>r.studio===B && !r.body.grant));
  assert.ok(!published.some(({list})=>list.some(t=>t.items.some(i=>i.name==='Project A'))));
  const saved={...old,id:theme.id};
  await saveStudio(cache,key,saved);
  selectStudio(cache,B,profile,true);
  await rememberPair(cache,B,profile,undefined,node);
  assert.deepEqual(observer.all(),[]);
  assert.equal(account.saved,'');
  assert.equal(await catalogAccess(cache,node),undefined);
  await assert.rejects(readStudio(cache,key));
  await assert.rejects(saveStudio(cache,key,saved));
  assert.equal(frames.size,0);
});

test('另一设备更新同账号只读指向时，长轮询丢弃旧结果并重新读取新容器',async t=>{
  const {watch,account,requests,published}=fixture(t);
  const observer=watch();
  await tick();
  const themes=[{id:1,name:'Private',revision:hash}];
  const first=requests.at(-1);
  assert.equal(first.body.grant,reader(A).grant);
  account.saved=JSON.stringify({origin,...reader(B)});
  first.reply({themes});
  await tick();
  assert.equal(requests.length,2);
  const next=requests[1];
  assert.equal(next.studio,B);
  assert.equal(next.body.grant,reader(B).grant);
  next.reply({themes});
  await tick();
  assert.equal(published.at(-1).list[0].id,studioIdentifier(B,profile,1));
  assert.ok(!published.some(({list})=>list.some(t=>t.id===studioIdentifier(A,profile,1))));
});
