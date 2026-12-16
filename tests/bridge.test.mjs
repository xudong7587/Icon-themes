import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,symlinkSync,renameSync,rmSync,realpathSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {DatabaseSync} from 'node:sqlite';
import {sunBridge} from '../bridge.mjs';
import {nasAdapter} from '../nas.mjs';
import {library} from '../library.mjs';
import {loadCatalog} from '../scripts/catalog.mjs';

function fixture(t){
 const dir=mkdtempSync(join(realpathSync(tmpdir()),'studio-bridge-'));
 t.after(()=>rmSync(dir,{recursive:true,force:true}));
 return dir;
}
test('连接验证检查 V2，跨账号、标识冲突、链接复用都不能覆盖未选卡片',t=>{
 const base=fixture(t);
 mkdirSync(join(base,'database'));
 const history=new DatabaseSync(':memory:'), db=new DatabaseSync(join(base,'database/database.db'));
 t.after(()=>{db.close();history.close()});
 const bridge=sunBridge(base,history,()=>null);
 db.exec("CREATE TABLE open_api_token(token TEXT,user_id INTEGER,deleted_at TEXT);INSERT INTO open_api_token VALUES('a',1,NULL),('b',2,NULL),('c',1,'removed')");
 assert.throws(()=>bridge({operation:'validate',token:'c'}),/Token/);
 assert.throws(()=>bridge({operation:'validate',token:'a'}),/V2/);
 db.exec('CREATE TABLE item_card(id INTEGER PRIMARY KEY,user_id INTEGER,micro_app_id TEXT,title TEXT,only_name TEXT,card_data TEXT,deleted_at TEXT,updated_at TEXT)');
 bridge({operation:'validate',token:'a'});
 const add=db.prepare('INSERT INTO item_card VALUES(?,?,?,?,?,?,NULL,NULL)');
 for(const id of [1,2])add.run(id,id,'0','测试','catalog:emby',JSON.stringify({url:'https://example.org/1'}));
 const read=token=>bridge({token,operation:'read',select:cards=>cards});
 const [first]=read('a'),[second]=read('b');
 assert.notEqual(first.ref,'catalog:emby');
 assert.notEqual(first.ref,second.ref);
 db.prepare('UPDATE item_card SET card_data=? WHERE id=1').run(JSON.stringify({url:'https://example.org/2'}));
 const [third]=read('a');assert.notEqual(third.ref,first.ref);
 assert.deepEqual(third.previous,[]);
 db.exec("UPDATE item_card SET deleted_at='deleted' WHERE id=1");
 add.run(3,1,'0','迁移后','new',JSON.stringify({url:'https://example.org/1'}));
 assert.deepEqual(read('a')[0].previous,[first.ref]);
 assert.throws(()=>bridge({token:'b',operation:'apply',select:()=>[{target:first,image:'invalid'}]}),/变化/);
});

test('挂载损坏不会卡死系统设置，也不会持久化失败的启用操作',t=>{
 const base=fixture(t),root=join(base,'icons');
 mkdirSync(root);symlinkSync(base,join(root,'normal'));
 const nas=nasAdapter(root,base);
 assert.throws(()=>nas.configure(true),/符号链接/);
 assert.equal(nas.settings().enabled,false);
 renameSync(join(root,'normal'),join(root,'discard'));
 nas.configure(true);
 renameSync(root,join(base,'offline'));
 assert.match(nas.settings().error,/挂载/);
 assert.equal(nas.configure(false).enabled,false);
});

test('旧应用按唯一别名合并，同名自建主题保留且内置设计独立安装',()=>{
 const db=new DatabaseSync(':memory:');
 try{
  db.exec(`CREATE TABLE items(id INTEGER PRIMARY KEY,title TEXT,ref TEXT UNIQUE,image TEXT);
    CREATE TABLE themes(id INTEGER PRIMARY KEY,name TEXT,icons TEXT,editor TEXT);
    CREATE TABLE shape_icons(source TEXT PRIMARY KEY,image TEXT);
    CREATE TABLE shape_smalls(master TEXT PRIMARY KEY,small TEXT);
    CREATE TABLE icon_masters(small TEXT PRIMARY KEY,master TEXT);
    INSERT INTO items VALUES(7,'软路由','old-id','image');
    INSERT INTO themes VALUES(9,'Macos','{}',NULL);`);
  const bundle=loadCatalog().find(t=>t.name==='Macos');
  const items=()=>db.prepare('SELECT * FROM items').all();
  const lib=library({db,nas:false,storeFile:()=>{},items,bundles:[bundle]});
  assert.equal(items().length,bundle.icons.length);
  assert.equal(lib.resolveItem('open-wrt').id,7);
  assert.equal(lib.resolveItem('X.com').id,lib.byIconKey('x').id);
  assert.equal(lib.resolveItem('推特').id,lib.byIconKey('x').id);
  assert.equal(db.prepare('SELECT icons FROM themes WHERE id=9').get().icons,'{}');
  const installed=lib.market('market').themes[0].installed;
  assert.notEqual(installed,9);
  assert.equal(JSON.parse(db.prepare('SELECT icons FROM themes WHERE id=?').get(installed).icons)[7],bundle.icons.find(i=>i.key==='openwrt').master);
 }finally{db.close()}
});

test('旧版内置 67 枚补至 162 枚，只补缺项，保留自绘图、提示词和主动删除记录',()=>{
 const db=new DatabaseSync(':memory:');
 try{
  db.exec(`CREATE TABLE items(id INTEGER PRIMARY KEY,title TEXT,ref TEXT UNIQUE,image TEXT);
    CREATE TABLE themes(id INTEGER PRIMARY KEY,name TEXT,icons TEXT,editor TEXT);
    CREATE TABLE shape_icons(source TEXT PRIMARY KEY,image TEXT);
    CREATE TABLE shape_smalls(master TEXT PRIMARY KEY,small TEXT);
    CREATE TABLE icon_masters(small TEXT PRIMARY KEY,master TEXT);`);
  const bundles=loadCatalog().filter(t=>t.platform==='sun').slice(0,2);
  const opts={db,nas:false,storeFile:()=>{},items:()=>db.prepare('SELECT * FROM items').all()};
  const prior=library({...opts,bundles:bundles.map(t=>({...t,icons:t.icons.slice(0,67)}))});
  const [first,second]=prior.market('market').themes;
  const row=()=>db.prepare('SELECT * FROM themes WHERE id=?').get(first.installed);
  const icons=JSON.parse(row().icons),id=Object.keys(icons)[0];
  icons[id]='custom';
  const editor={style:'定制提示词',details:{[id]:{description:'私人说明'}}};
  db.prepare('UPDATE themes SET icons=?,editor=? WHERE id=?').run(JSON.stringify(icons),JSON.stringify(editor),first.installed);
  prior.remove(second.installed);
  db.prepare('DELETE FROM themes WHERE id=?').run(second.installed);
  library({...opts,bundles});
  const updated=row(),after=JSON.parse(updated.editor);
  assert.equal(Object.keys(JSON.parse(updated.icons)).length,162);
  assert.equal(JSON.parse(updated.icons)[id],'custom');
  assert.equal(after.style,editor.style);assert.deepEqual(after.details[id],editor.details[id]);
  library({...opts,bundles});
  assert.deepEqual(row(),updated);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM themes').get().n,1);
 }finally{db.close()}
});
