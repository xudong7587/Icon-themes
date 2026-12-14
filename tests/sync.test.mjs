import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {PNG} from 'pngjs';
import {library} from '../library.mjs';
import {keywords} from '../scripts/catalog.mjs';
import {canonical,indexURL} from '../scripts/catalog-market.mjs';
import {hash} from '../scripts/catalog-share.mjs';

// An in-memory, pinned market. Neither URLs nor drawings come from the network.
const repo='fixture/market',index=indexURL(repo),slug='sun-harbor';
const apps=[...keywords().values()];
const required=apps.filter(a=>a.required).map(a=>a.key);
const [first,second,third,fourth]=apps.filter(a=>!a.required).map(a=>a.key);
const pngs=new Map();
function image(color,size=256){
  const id=color+'-'+size;
  if(!pngs.has(id)){
    const png=new PNG({width:size,height:size,fill:true});
    for(let i=size*4;i<png.data.length;i+=4){png.data[i]=color;png.data[i+3]=255}
    pngs.set(id,PNG.sync.write(png).toString('base64'));
  }
  return pngs.get(id);
}
async function fixture(t){
  let now=Date.now();
  t.mock.method(Date,'now',()=>now);
  const advance=()=>{now+=300001};
  const db=new DatabaseSync(':memory:');
  t.after(()=>db.close());
  db.exec(`CREATE TABLE items(id INTEGER PRIMARY KEY,title TEXT,ref TEXT UNIQUE,image TEXT);
    CREATE TABLE themes(id INTEGER PRIMARY KEY,name TEXT,icons TEXT,editor TEXT);
    CREATE TABLE shape_icons(source TEXT PRIMARY KEY,image TEXT);
    CREATE TABLE shape_smalls(master TEXT PRIMARY KEY,small TEXT);
    CREATE TABLE icon_masters(small TEXT PRIMARY KEY,master TEXT);`);
  const files=new Map(),calls=[],stored=[],state={};
  function publish(version,extra=[],change={}){
    const base='https://raw.githubusercontent.com/fixture/harbor/'+String(version).padStart(40,'a')+'/';
    const keys=[...required,...extra];
    const info={id:slug,name:'海港',author:'作者',category:'玻璃',version,keys};
    const data=keys.map(k=>image(change[k]??apps.findIndex(a=>a.key===k)));
    const parts=[];
    for(let n=0;n<data.length;n+=12){
      const part=data.slice(n,n+12);
      files.set(base+'part-'+parts.length+'.json',part);
      parts.push(hash(canonical(part)));
    }
    const manifest={...info,schema:1,preview:[1,2,3,4].map(i=>image(i,64)),parts};
    const entry={...info,url:base+'theme.json',sha256:hash(canonical(manifest))};
    files.set(entry.url,manifest);
    files.set(index,{schema:1,themes:[entry]});
    return entry;
  }
  const options={db,nas:false,bundles:[],marketRepo:repo,
    items:()=>db.prepare('SELECT * FROM items').all(),
    storeFile:bytes=>stored.push(hash(bytes)),
    read:async url=>{
      assert.ok(!db.isTransaction);
      calls.push(url);
      await state.delay?.(url);
      if(!files.has(url))throw Error('offline');
      return structuredClone(files.get(url));
    }};
  const api=library(options);
  assert.equal((await api.syncCommunity()).added,0);
  assert.equal(calls.length,0);
  publish(1);
  const {id}=await api.market('install',{slug});
  const row=()=>db.prepare('SELECT * FROM themes WHERE id=?').get(id);
  const item=key=>db.prepare('SELECT item FROM catalog_keys WHERE key=?').get(key)?.item;
  const count=()=>db.prepare('SELECT count(*) n FROM themes').get().n;
  return {...api,options,db,advance,files,calls,state,stored,publish,id,row,item,count};
}

test('只追加新键，保留用户改图、删除记录和编辑内容，合并并发检查并限流 5 分钟',async t=>{
  const {db,id,item,row,count,advance,publish,market,calls,syncCommunity,stored}=await fixture(t);
  const icons=JSON.parse(row().icons),editor=JSON.parse(row().editor);
  delete icons[item(required[0])];
  icons[item(required[1])]='local-art';
  editor.style='个人提示词';editor.details[item(required[1])].description='自绘备注';
  db.prepare('UPDATE themes SET name=?,icons=?,editor=? WHERE id=?')
    .run('私人副本',JSON.stringify(icons),JSON.stringify(editor),id);
  publish(2,[first]);advance();
  const job=syncCommunity();
  assert.equal(job,syncCommunity());
  assert.deepEqual(await job,{added:1,themes:[id],failed:0});
  assert.equal(calls.filter(url=>url===index).length,2);
  assert.equal(stored.length,required.length+1);
  assert.equal(count(),1);
  assert.equal(row().name,'私人副本');
  assert.deepEqual(JSON.parse(row().icons),{...icons,[item(first)]:stored.at(-1)});
  assert.deepEqual(JSON.parse(row().editor),{...editor,details:{...editor.details,[item(first)]:{description:'',file:null}}});
  const n=calls.length;
  assert.equal((await syncCommunity()).added,0);
  assert.equal(calls.length,n);
  assert.equal((await market('market')).themes[0].update,false);
  assert.equal((await market('install',{slug})).id,id);
  // A later version omits and then reintroduces first. Never revive it.
  const edited=JSON.parse(row().icons);delete edited[item(first)];
  db.prepare('UPDATE themes SET icons=? WHERE id=?').run(JSON.stringify(edited),id);
  publish(3,[second]);advance();
  assert.equal((await syncCommunity()).added,1);
  publish(4,[first,second,third]);advance();
  assert.equal((await syncCommunity()).added,1);
  assert.ok(!Object.hasOwn(JSON.parse(row().icons),item(first)));
  assert.equal((await market('market')).themes[0].update,true);
});

test('同键换图和自绘冲突留给另存新版，重启后不重复导入，下载时用户编辑不丢失',async t=>{
  const {db,item,options,id,row,count,advance,publish,market,syncCommunity,state}=await fixture(t);
  const key=required[0],original=JSON.parse(row().icons)[item(key)];
  publish(2,[first,second],{[key]:220});advance();
  state.delay=url=>{
    if(!url.endsWith('part-0.json'))return;
    const local=db.prepare('INSERT INTO items(title,ref,image) VALUES(?,?,?) RETURNING id').get(first,'my-ref','my-art');
    const icons=JSON.parse(row().icons);icons[local.id]='my-art';
    db.prepare('UPDATE themes SET icons=? WHERE id=?').run(JSON.stringify(icons),id);
    state.delay=null;
  };
  assert.equal((await syncCommunity()).added,1);
  assert.equal(count(),1);
  assert.ok(Object.values(JSON.parse(row().icons)).includes('my-art'));
  assert.equal(JSON.parse(row().icons)[item(key)],original);
  assert.ok(item(second));
  const saved=row();
  assert.equal((await library(options).syncCommunity()).added,0);
  assert.deepEqual(row(),saved);
  assert.equal((await market('market')).themes[0].update,true);
  assert.notEqual((await market('install',{slug})).id,id);
  assert.deepEqual(row(),saved);
  assert.equal(count(),2);
});

test('拒绝不可信来源、同版换包、撤审、损坏内容及无安装清单的旧绑定',async t=>{
  const {db,options,row,advance,publish,files,calls,state,market,syncCommunity}=await fixture(t);
  const before=row();
  for(const patch of [{author:'另一个作者'},{version:1},{id:'sun-other'},{url:'https://raw.githubusercontent.com/impostor/fake/'+'a'.repeat(40)+'/theme.json'}]){
    Object.assign(publish(2,[first]),patch);advance();
    const n=calls.length;
    assert.equal((await syncCommunity()).added,0);
    assert.deepEqual(calls.slice(n),[index]);
  }
  const entry=publish(2,[first]);advance();
  files.get(entry.url.replace('theme.json','part-0.json')).reverse();
  assert.equal((await syncCommunity()).failed,1);
  files.delete(index);advance();
  assert.equal((await syncCommunity()).failed,1);
  publish(3,[second]);advance();
  const ready=Promise.withResolvers(),resume=Promise.withResolvers();
  state.delay=async url=>{if(url.endsWith('part-0.json')){ready.resolve();await resume.promise}};
  const job=syncCommunity();await ready.promise;
  files.set(index,{schema:1,themes:[]});await market('market');
  resume.resolve();assert.equal((await job).failed,1);
  const n=calls.length;
  publish(4,[third]);advance();
  assert.equal((await library({...options,marketRepo:'other/repo'}).syncCommunity()).added,0);
  db.exec('DELETE FROM community_sources');
  assert.equal((await syncCommunity()).added,0);
  assert.equal(calls.length,n);assert.deepEqual(row(),before);
});

test('写库失败整批回退，可在下次检查重试，下载中删除主题不重建副本',async t=>{
  const {db,id,row,advance,publish,state,syncCommunity,remove,count,item}=await fixture(t);
  const before=row();
  publish(2,[first,second]);advance();
  db.exec("CREATE TRIGGER stop BEFORE UPDATE ON themes BEGIN SELECT RAISE(ABORT,'failed'); END;");
  assert.equal((await syncCommunity()).failed,1);
  assert.deepEqual(row(),before);assert.equal(item(first),undefined);
  db.exec('DROP TRIGGER stop');advance();
  assert.equal((await syncCommunity()).added,2);
  publish(3,[first,second,third,fourth]);advance();
  state.delay=url=>{
    if(!url.endsWith('part-0.json'))return;
    remove(id);db.prepare('DELETE FROM themes WHERE id=?').run(id);
  };
  assert.equal((await syncCommunity()).added,0);
  assert.equal(count(),0);assert.equal(item(third),undefined);
});
