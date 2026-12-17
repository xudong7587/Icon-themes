import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {sharedLibrary} from '../scripts/catalog-library.mjs';
import {canonical} from '../scripts/catalog-market.mjs';
import {assetBytes,loadCatalog} from '../scripts/catalog.mjs';
import {library} from '../library.mjs';
const sha=b=>createHash('sha256').update(b).digest('hex');
const base=JSON.parse(readFileSync('widget/library-index.json'));
const x=JSON.parse(readFileSync('widget/library/x.json'));
const slug='sun-ios4',key='new-waves';
const art=x.icons[slug];
function setup(t){
  const db=new DatabaseSync(':memory:');
  t.after(()=>db.close());
  db.exec(`CREATE TABLE items(id INTEGER PRIMARY KEY,title TEXT,ref TEXT UNIQUE,image TEXT);
    CREATE TABLE themes(id INTEGER PRIMARY KEY,name TEXT,icons TEXT,editor TEXT);
    CREATE TABLE settings(k TEXT PRIMARY KEY,v TEXT);
    CREATE TABLE shape_icons(source TEXT PRIMARY KEY,image TEXT);
    CREATE TABLE shape_smalls(master TEXT PRIMARY KEY,small TEXT);
    CREATE TABLE icon_masters(small TEXT PRIMARY KEY,master TEXT);`);
  const files=new Map(),calls=[],searchApps=new Map();
  function storeFile(b){files.set(sha(b),b);return sha(b)}
  const items=()=>db.prepare('SELECT * FROM items').all();
  const opts={db,items,storeFile,picture:id=>({bytes:files.get(id)}),searchApps};
  const {resolveItem}=library({...opts,bundles:loadCatalog().filter(t=>t.id===slug),marketRepo:''});
  const state={index:base,clock:1,bad:false};
  const input={...opts,resolveItem,enabled:true,repo:'alternate/catalog',now:()=>state.clock,read:async url=>{
    calls.push(url);
    return url.endsWith('index.json')?state.index:state.p;
  },download:async url=>{
    calls.push(url);
    return assetBytes(state.bad?x.icons['sun-macos'][0].id:url.split('/').pop().slice(0,-4),256);
  }};
  function change(p){
    state.index={...base,version:state.index.version+1,projects:{...base.projects,[p.key]:sha(canonical(p))}};
    state.p=p;state.clock+=300001;
  }
  const row=()=>JSON.parse(db.prepare('SELECT icons FROM themes').get().icons);
  const set=row=>db.prepare('UPDATE themes SET icons=?').run(JSON.stringify(row));
  return {client:sharedLibrary(input),input,calls,row,set,state,change,resolveItem};
}
test('独立分支只下载新项目和变更 PNG，校验失败不入库，离线重启可查备选，用户选图和删除不被覆盖',async t=>{
  const {input,client,calls,row,set,state,change,resolveItem}=setup(t);
  const p={schema:1,key,title:'New Waves',aliases:['新电台'],tags:['广播'],icons:{[slug]:art}};
  const initial=row();
  assert.equal(await client.sync(),0);assert.equal(calls.length,1);
  change(p);state.bad=true;
  await assert.rejects(client.sync());assert.deepEqual(row(),initial);
  state.bad=false;state.clock+=300001;
  const task=client.sync();assert.equal(task,client.sync());assert.equal(await task,1);
  const id=resolveItem('New Waves').id;
  assert.equal(row()[id],art[0].id);
  assert.equal(client.revised(slug,key,art[0].id),false);
  assert.equal(client.revised(slug,key,'personal'),true);
  assert.equal(client.revised('sun-original',key,'personal'),true);
  assert.equal(client.revised('',key,'personal'),false);
  assert.equal(client.revised(slug,null,'personal'),false);
  assert.deepEqual(client.variants(slug,key),art.slice(1).map(v=>v.id));
  const restored=sharedLibrary({...input,enabled:false,searchApps:new Map()});
  assert.equal(sha(restored.variant(art[2].id)),art[2].id);
  assert.equal(restored.revised(slug,key,art[0].id),false);
  assert.equal(await restored.sync(),0);
  assert.equal(input.searchApps.get('新电台').key,key);
  const count=calls.length;
  change({...p,aliases:['新广播']});
  assert.equal(await client.sync(),1);assert.equal(calls.length,count+2);
  change({...p,icons:{[slug]:x.icons['sun-macos']}});
  assert.equal(await client.sync(),1);assert.equal(row()[id],x.icons['sun-macos'][0].id);
  set({...row(),[id]:'personal'});
  change(p);await client.sync();assert.equal(row()[id],'personal');
  set(initial);
  change({...p,icons:{[slug]:x.icons['sun-macos']}});
  await client.sync();assert.deepEqual(row(),initial);
  assert.ok(calls.every(url=>url.startsWith('https://icon-themes.dunn.fun/icon-library/')));
});
test('内置项目别名更新复用现有正选，自建市场不能改变官方来源，拒绝损坏的备选和回退',async t=>{
  const {input,client,calls,row,state,change}=setup(t);
  const initial=row();
  change({...x,aliases:[...x.aliases,'test-sky']});
  assert.equal(await sharedLibrary({...input,enabled:false}).sync(),0);
  assert.equal(calls.length,0);
  assert.equal(await client.sync(),1);assert.equal(calls.length,2);
  assert.deepEqual(row(),initial);
  const bad=structuredClone(x);bad.icons[slug][1].id='a'.repeat(64);
  change(bad);await assert.rejects(client.sync());
  state.clock+=300001;state.index=base;
  assert.equal(await client.sync(),0);
  assert.deepEqual(client.variants(slug,'x'),art.slice(1).map(a=>a.id));
});
