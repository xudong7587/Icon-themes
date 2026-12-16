import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import test from 'node:test';
import {library} from '../library.mjs';
import {loadCatalog} from '../scripts/catalog.mjs';
import {previousBuiltins} from '../scripts/catalog-previous.mjs';
import {hash} from '../scripts/catalog-share.mjs';

function installed(t,slug){
  const db=new DatabaseSync(':memory:');
  t.after(()=>db.close());
  db.exec(`CREATE TABLE items(id INTEGER PRIMARY KEY,title TEXT,ref TEXT UNIQUE,image TEXT);
    CREATE TABLE themes(id INTEGER PRIMARY KEY,name TEXT,icons TEXT,editor TEXT);
    CREATE TABLE shape_icons(source TEXT PRIMARY KEY,image TEXT);
    CREATE TABLE shape_smalls(master TEXT PRIMARY KEY,small TEXT);
    CREATE TABLE icon_masters(small TEXT PRIMARY KEY,master TEXT);`);
  const stored=new Set(), ids={};
  const config={db,nas:true,bundles:[],items:()=>db.prepare('SELECT * FROM items ORDER BY id').all(),
    storeFile:bytes=>stored.add(hash(bytes))};
  library(config);
  config.bundles=loadCatalog().filter(b=>b.platform==='nas'&&b.builtin&&(!slug||b.id===slug));
  const add=db.prepare('INSERT INTO items(title,ref,image) VALUES(?,?,?) RETURNING id');
  for(const bundle of config.bundles){
    const prior=previousBuiltins[bundle.id], icons={};
    assert.equal(prior.version,1);
    assert.equal(bundle.version,prior.version+1);
    for(const [key,pair] of Object.entries(prior.icons)){
      if(!ids[key]){
        ids[key]=add.get(key==='alist'?'本机重命名':key,key+'.png','device:'+key).id;
        if(key!=='alist')db.prepare('INSERT INTO catalog_keys VALUES(?,?)').run(key,ids[key]);
      }
      // Both the private master and the public 256 px image were shipped.
      icons[ids[key]]=pair[ids[key]%2];
    }
    const row=db.prepare('INSERT INTO themes(name,icons,editor) VALUES(?,?,?) RETURNING id')
      .get(bundle.name,JSON.stringify(icons),JSON.stringify({style:'私人提示词',setLayout:1}));
    db.prepare('INSERT INTO catalog_installs VALUES(?,?,?)').run(bundle.id,prior.version,row.id);
  }
  const read=slug=>db.prepare(`SELECT t.*,c.version FROM catalog_installs c
    JOIN themes t ON t.id=c.theme WHERE c.slug=?`).get(slug);
  return {db,config,ids,read,stored};
}

test('绿联五套按真实文件名升级，保留改名、另存、增删、自定义图和设备状态',t=>{
  const {db,config,ids,read,stored}=installed(t);
  assert.equal(config.bundles.length,5);
  const slug='nas-macos', original=read(slug), edited=JSON.parse(original.icons);
  const extra=db.prepare("INSERT INTO items(title,ref) VALUES('alist','personal.png') RETURNING id").get().id;
  edited[extra]='mine';
  edited[ids.filemgr]=edited[ids['com.ugreen.filemgr']];
  edited[ids.gitea]='custom';
  delete edited[ids.qbittorrent];
  db.prepare('UPDATE themes SET name=?,icons=? WHERE id=?').run('工作用',JSON.stringify(edited),original.id);
  db.prepare('INSERT INTO themes(name,icons) VALUES(?,?)').run(original.name,original.icons);
  const before=new Map(config.bundles.map(b=>[b.id,read(b.id)])), devices=config.items();
  const api=library(config);
  assert.equal(api.byIconKey('alist').id,ids.alist);
  assert.deepEqual(config.items(),devices);
  assert.equal(db.prepare('SELECT icons FROM themes WHERE name=?').get(original.name).icons,original.icons);
  for(const bundle of config.bundles){
    const old=before.get(bundle.id), row=read(bundle.id);
    const expected=Object.fromEntries(bundle.icons.map(i=>[ids[i.key],i.master]));
    if(bundle.id===slug){
      for(const id of [extra,ids.filemgr,ids.gitea])expected[id]=edited[id];
      delete expected[ids.qbittorrent];
    }
    assert.deepEqual({...row},{...old,icons:JSON.stringify(expected),version:bundle.version},bundle.id);
    const backup=db.prepare('SELECT icons FROM catalog_outline_backups WHERE slug=? AND theme=? AND version=?')
      .get(bundle.id,row.id,old.version);
    assert.equal(backup.icons,old.icons);
    const prior=JSON.parse(old.icons);
    for(const {key,master,small} of bundle.icons){
      if(expected[ids[key]]!==master||prior[ids[key]]===master)continue;
      assert.ok(stored.has(master)&&stored.has(small));
      assert.equal(db.prepare('SELECT small FROM shape_smalls WHERE master=?').get(master).small,small);
      assert.equal(db.prepare('SELECT master FROM icon_masters WHERE small=?').get(small).master,master);
    }
  }
  db.prepare('UPDATE themes SET icons=? WHERE id=?').run(original.icons,original.id);
  stored.clear();
  library(config);
  assert.equal(read(slug).icons,original.icons);
  assert.equal(stored.size,0);
});

test('绿联升级拒绝冲突绑定、文件名错配、共享收据及已被用户改写的原文件',t=>{
  const slug='nas-macos', {db,config,ids,read}=installed(t,slug);
  const before=read(slug), icons=JSON.parse(before.icons);
  db.prepare("INSERT INTO catalog_installs VALUES('other',1,?)").run(before.id);
  library(config);
  assert.deepEqual(read(slug),before);
  db.exec("DELETE FROM catalog_installs WHERE slug='other'");
  db.prepare("UPDATE items SET ref='wrong.png' WHERE id=?").run(ids.filemgr);
  db.prepare("INSERT INTO catalog_keys VALUES('wrong-key',?)").run(ids.gitea);
  db.prepare("INSERT INTO catalog_keys VALUES('alist',?)").run(ids.qbittorrent);
  const checked=new Set();
  library({...config,picture:id=>{
    checked.add(id);
    return {bytes:Buffer.from('edited via hard link')};
  }});
  assert.ok(checked.has(icons[ids['com.ugreen.filemgr']]));
  for(const key of ['filemgr','gitea','alist','qbittorrent'])assert.ok(!checked.has(icons[ids[key]]),key);
  assert.equal(read(slug).icons,before.icons);
});

test('绿联升级写入失败回滚，删除的主题不会在重启后复活',t=>{
  const slug='nas-macos', {db,config,read}=installed(t,slug);
  const before=read(slug);
  db.exec("CREATE TRIGGER stop BEFORE UPDATE ON catalog_installs BEGIN SELECT RAISE(ABORT,'failed'); END;");
  assert.throws(()=>library(config),/failed/);
  assert.deepEqual(read(slug),before);
  assert.equal(db.prepare("SELECT * FROM catalog_keys WHERE key='alist'").get(),undefined);
  for(const table of ['shape_icons','shape_smalls','icon_masters'])
    assert.equal(db.prepare('SELECT count(*) n FROM '+table).get().n,0);
  assert.equal(db.prepare("SELECT name FROM sqlite_master WHERE name='catalog_outline_backups'").get(),undefined);
  db.exec('DROP TRIGGER stop');
  library({...config,bundles:[]}).remove(before.id);
  db.prepare('DELETE FROM themes WHERE id=?').run(before.id);
  library(config);
  assert.equal(read(slug),undefined);
  assert.equal(db.prepare('SELECT count(*) n FROM themes').get().n,0);
});
