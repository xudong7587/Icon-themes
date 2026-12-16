import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {defaultUpdates} from '../scripts/catalog-updates.mjs';
import {assetBytes,loadCatalog} from '../scripts/catalog.mjs';
import {library} from '../library.mjs';

test('仅跟随官方已发布的内置图稿，校验图片后追加，重试和再次发布都不覆盖用户修改',async t=>{
  const db=database(t);
  const repo='xudong7587/Icon-themes', searchApps=new Map();
  const bundle=loadCatalog().find(t=>t.id==='sun-ios4');
  const items=()=>db.prepare('SELECT * FROM items').all();
  const storeFile=()=>{};
  const {resolveItem}=library({db,nas:false,bundles:[bundle],storeFile,items});
  const registry=JSON.parse(readFileSync('catalog/keywords.json'));
  const key='new-station';
  registry.push({key,title:'新电台',required:false,aliases:['New Station','My Waves'],tags:['网络电台','音乐播放器','音频播放']});
  const remote=JSON.parse(readFileSync('catalog/themes/sun-ios4.json'));
  const fresh=loadCatalog().find(t=>t.id==='sun-macos').icons[0].small;
  remote.icons.push({key,small:fresh,master:'f'.repeat(64)});
  const urls=[];
  let clock=1,bad=true;
  const opts={db,repo,storeFile,resolveItem,searchApps,now:()=>clock,read:async url=>{
    urls.push(url);return url.endsWith('keywords.json')?registry:remote;
  },download:async url=>{
    urls.push(url);return assetBytes(bad?bundle.icons[1].small:fresh,256);
  }};
  assert.equal(defaultUpdates({...opts,repo:'untrusted/catalog'}),undefined);
  const sync=defaultUpdates(opts);
  const row=()=>JSON.parse(db.prepare('SELECT icons FROM themes').get().icons);
  const initial=row();
  assert.equal(await sync(),0);
  assert.deepEqual(row(),initial);
  assert.equal(urls.length,3);
  assert.equal(await sync(),0);
  assert.equal(urls.length,3);
  bad=false;clock+=300001;
  const inflight=sync();assert.equal(inflight,sync());
  assert.equal(await inflight,1);
  assert.equal(searchApps.get('newstation').title,'新电台');
  assert.equal(searchApps.get('mywaves').key,key);
  assert.equal(searchApps.get('新电台').key,key);
  const offline=new Map();
  assert.equal(defaultUpdates({...opts,repo:'',searchApps:offline}),undefined);
  assert.equal(offline.get('mywaves').key,key);
  const id=resolveItem('新电台').id;
  assert.deepEqual(row(),{...initial,[id]:fresh});
  db.prepare('UPDATE themes SET icons=?').run(JSON.stringify({...initial,[id]:'mine'}));
  clock+=300001;assert.equal(await sync(),0);
  assert.equal(row()[id],'mine');
  db.prepare('UPDATE themes SET icons=?').run(JSON.stringify(initial));
  clock+=300001;assert.equal(await sync(),0);assert.deepEqual(row(),initial);
  assert.ok(urls.every(s=>s.startsWith('https://raw.githubusercontent.com/xudong7587/Icon-themes/main/catalog/')));
});

function database(t){
  const db=new DatabaseSync(':memory:');
  t.after(()=>db.close());
  db.exec(`CREATE TABLE items(id INTEGER PRIMARY KEY,title TEXT,ref TEXT UNIQUE,image TEXT);
    CREATE TABLE themes(id INTEGER PRIMARY KEY,name TEXT,icons TEXT,editor TEXT);
    CREATE TABLE shape_icons(source TEXT PRIMARY KEY,image TEXT);
    CREATE TABLE shape_smalls(master TEXT PRIMARY KEY,small TEXT);
    CREATE TABLE icon_masters(small TEXT PRIMARY KEY,master TEXT);`);
  return db;
}

function installed(t,prior=true){
  const db=database(t);
  const bundles=loadCatalog().filter(t=>t.platform==='sun'&&t.builtin);
  const old=bundles.map(t=>({...t,icons:t.icons.filter(i=>i.key!=='x')}));
  const config={db,nas:false,marketRepo:'',bundles,items:()=>db.prepare('SELECT * FROM items').all(),
    storeFile:()=>{},read:()=>assert.fail('离线迁移不能访问仓库')};
  const api=library({...config,bundles:prior?old:bundles});
  const rows=()=>db.prepare('SELECT * FROM themes ORDER BY id').all();
  const receipts=()=>db.prepare("SELECT * FROM catalog_additions WHERE key='x' ORDER BY theme").all();
  const erase=(theme,item)=>{
    const path='$."'+item+'"';
    db.prepare("UPDATE themes SET icons=json_remove(icons,?),editor=json_remove(editor,'$.details'||substr(?,2)) WHERE id=?")
      .run(path,path,theme);
  };
  return {db,config,api,rows,receipts,erase};
}

test('离线旧库按内置收据补 X，保留改名、删图和另存，失败回滚后可重试',t=>{
  const {db,config,api,rows,receipts,erase}=installed(t);
  assert.equal(config.items().length,161);
  assert.equal(api.byIconKey('x'),undefined);
  db.exec('DROP TABLE catalog_additions');
  const [first,removed]=rows();
  const lucky=api.byIconKey('lucky').id;
  erase(first.id,lucky);
  db.prepare("UPDATE themes SET name='自用' WHERE id=?").run(first.id);
  db.prepare('INSERT INTO themes(name,icons,editor) VALUES(?,?,?)').run(first.name,first.icons,first.editor);
  api.remove(removed.id);
  db.prepare('DELETE FROM themes WHERE id=?').run(removed.id);
  const before=rows();
  db.exec("CREATE TRIGGER stop BEFORE UPDATE ON themes WHEN old.id=3 BEGIN SELECT RAISE(ABORT,'failed'); END");
  assert.throws(()=>library(config),/failed/);
  assert.deepEqual(rows(),before);
  assert.equal(receipts().length,0);
  assert.equal(api.byIconKey('x'),undefined);
  db.exec('DROP TRIGGER stop');
  const updated=library(config),id=updated.byIconKey('x').id;
  assert.equal(updated.resolveItem('Twitter.com').id,id);
  assert.equal(config.items().length,162);
  assert.equal(receipts().length,6);
  assert.deepEqual(rows().at(-1),before.at(-1));
  for(const {slug,theme} of receipts()){
    const expected=config.bundles.find(t=>t.id===slug).icons.find(i=>i.key==='x');
    const row=rows().find(r=>r.id===theme),previous=before.find(r=>r.id===theme);
    assert.equal(row.name,previous.name);
    assert.deepEqual(JSON.parse(row.icons),{...JSON.parse(previous.icons),[id]:expected.master});
    assert.equal(db.prepare('SELECT small FROM shape_smalls WHERE master=?').get(expected.master).small,expected.small);
  }
  erase(first.id,id);
  const after=rows();
  library(config);
  assert.deepEqual(rows(),after);
});

test('自定义 X 通过唯一别名绑定，七套正选、原候选、原图备份保持不变',t=>{
  const {db,config,rows,receipts}=installed(t);
  db.exec("INSERT INTO items VALUES(342,'Ｘ.com','custom:mine','mine'); INSERT INTO themes(name,icons) VALUES('原始图标','{}')");
  const change=db.prepare('UPDATE themes SET editor=?,icons=? WHERE id=?');
  for(const row of rows()){
    const editor=JSON.parse(row.editor||'{"details":{}}');
    editor.details[342]={file:'a'.repeat(32),description:'我的候选'};
    change.run(JSON.stringify(editor),JSON.stringify({...JSON.parse(row.icons),342:'pick'+row.id}),row.id);
  }
  const before=rows(),devices=config.items();
  const api=library(config);
  assert.equal(api.byIconKey('x').id,342);
  assert.equal(api.resolveItem('推特').id,342);
  assert.deepEqual(rows(),before);
  assert.deepEqual(config.items(),devices);
  assert.equal(receipts().length,7);
});

test('新库和动态获取过 X 的主题保留删除记录，未收到的旧主题仍能补图',t=>{
  const fresh=installed(t,false);
  assert.equal(fresh.receipts().length,7);
  fresh.erase(fresh.rows()[0].id,fresh.api.byIconKey('x').id);
  const before=fresh.rows();
  library(fresh.config);
  assert.deepEqual(fresh.rows(),before);

  const {db,config,rows,receipts}=installed(t);
  const id=db.prepare("INSERT INTO items(title,ref,image) VALUES('X','catalog:x','downloaded') RETURNING id").get().id;
  db.prepare("INSERT INTO catalog_keys VALUES('x',?)").run(id);
  const first=rows()[0];
  db.prepare("INSERT INTO catalog_additions VALUES('sun-macos',?,'x','old receipt')").run(first.id);
  library(config);
  assert.deepEqual(rows()[0],first);
  assert.equal(receipts().length,7);
  assert.equal(receipts()[0].meta,'old receipt');
  assert.ok(rows().slice(1).every(row=>JSON.parse(row.icons)[id]));
});

test('同名项目有歧义时不新建 X，不覆盖已有的其他标准绑定',t=>{
  const {db,config,rows,receipts}=installed(t);
  db.exec("INSERT INTO items(title,ref) VALUES('X','custom:mine'),('Twitter','custom:other')");
  const before=rows();
  library(config);
  assert.equal(receipts().length,0);
  assert.equal(config.items().length,163);
  db.exec("DELETE FROM items WHERE ref='custom:other'; INSERT INTO catalog_keys SELECT 'other',id FROM items WHERE ref='custom:mine'");
  library(config);
  assert.equal(receipts().length,0);
  assert.equal(config.items().length,162);
  assert.deepEqual(rows(),before);
});
