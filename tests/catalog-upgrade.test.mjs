import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import test from 'node:test';
import {library} from '../library.mjs';
import {keywords,loadCatalog,matchSuggestions} from '../scripts/catalog.mjs';
import {earlierBuiltins,previousBuiltins} from '../scripts/catalog-previous.mjs';
import {hash} from '../scripts/catalog-share.mjs';

function installed(t) {
  const db=new DatabaseSync(':memory:');
  t.after(()=>db.close());
  db.exec(`CREATE TABLE items(id INTEGER PRIMARY KEY,title TEXT,ref TEXT UNIQUE,image TEXT);
    CREATE TABLE themes(id INTEGER PRIMARY KEY,name TEXT,icons TEXT,editor TEXT);
    CREATE TABLE shape_icons(source TEXT PRIMARY KEY,image TEXT);
    CREATE TABLE shape_smalls(master TEXT PRIMARY KEY,small TEXT);
    CREATE TABLE icon_masters(small TEXT PRIMARY KEY,master TEXT);`);
  const stored=new Set();
  const config={db,nas:false,marketRepo:'',items:()=>db.prepare('SELECT * FROM items').all(),
    storeFile:bytes=>stored.add(hash(bytes)),bundles:[]};
  library(config);
  const ids={};
  const shipped=new Set(Object.values(previousBuiltins).flatMap(t=>Object.keys(t.icons)));
  for(const {key,title} of keywords().values()){
    if(!shipped.has(key))continue;
    const id=db.prepare('INSERT INTO items(title,ref,image) VALUES(?,?,?) RETURNING id')
      .get(title,key==='dpanel'?'card:legacy':'catalog:'+key,'device-image').id;
    ids[key]=id;
    if(key!=='dpanel')db.prepare('INSERT INTO catalog_keys VALUES(?,?)').run(key,id);
  }
  config.bundles=loadCatalog().filter(t=>t.platform==='sun'&&t.builtin);
  for(const bundle of config.bundles){
    const {id,name,version}=bundle, prior=previousBuiltins[id];
    assert.equal(version,prior.version+1);
    const icons={};
    for(const [key,pair] of Object.entries(prior.icons)){
      const old=earlierBuiltins[id]?.get(key);
      // Include old public (256 px) and private (640 px) installations.
      icons[ids[key]]=(old&&id!=='sun-ios4'?old:pair)[ids[key]%2];
    }
    const row=db.prepare('INSERT INTO themes(name,icons,editor) VALUES(?,?,?) RETURNING id')
      .get(name,JSON.stringify(icons),JSON.stringify({style:'保留提示词',details:{}}));
    db.prepare('INSERT INTO catalog_installs VALUES(?,?,?)').run(id,id==='sun-ios4'?2:1,row.id);
  }
  const read=slug=>db.prepare(`SELECT t.*,c.version FROM catalog_installs c
    JOIN themes t ON c.theme=t.id WHERE c.slug=?`).get(slug);
  const save=(slug,icons)=>db.prepare('UPDATE themes SET icons=? WHERE id=?').run(JSON.stringify(icons),read(slug).id);
  return {db,config,stored,ids,read,save};
}

test('七套重切只升级对应旧图，保留另存、改图、改名、私人增删、设备原状和备份',t=>{
  const {db,config,stored,ids,read,save}=installed(t);
  const slug='sun-macos', mac=read(slug), icons=JSON.parse(mac.icons);
  const extra=db.prepare("INSERT INTO items(title,ref) VALUES('私人电台','mine') RETURNING id").get().id;
  const devices=config.items();
  icons[extra]='mine';
  icons[ids.emby]=previousBuiltins[slug].icons.github[1];
  delete icons[ids.lucky];
  save(slug,icons);
  const ios=JSON.parse(read('sun-ios4').icons);
  ios[ids.brave]=earlierBuiltins['sun-ios4'].get('brave')[1];
  save('sun-ios4',ios);
  db.prepare('UPDATE themes SET name=? WHERE id=?').run('自用',mac.id);
  db.prepare('INSERT INTO themes(name,icons) VALUES(?,?)').run(mac.name,mac.icons);
  // Deleting all icons added after the initial 67 must not trigger the
  // old importer's one-time expansion.
  const initial=matchSuggestions().filter(i=>i.batch===0).map(i=>ids[i.key]);
  const subset=JSON.parse(read('sun-frosted').icons);
  save('sun-frosted',Object.fromEntries(initial.map(id=>[id,subset[id]])));
  const before=new Map(config.bundles.map(t=>[t.id,read(t.id)]));
  const api=library(config);
  assert.equal(api.byIconKey('dpanel').id,ids.dpanel);
  assert.equal(ids.x,undefined);
  ids.x=api.byIconKey('x').id;
  assert.deepEqual(config.items().filter(i=>i.id!==ids.x),devices);
  assert.equal(db.prepare('SELECT icons FROM themes WHERE name=?').get(mac.name).icons,mac.icons);
  for(const bundle of config.bundles){
    const row=read(bundle.id), old=before.get(bundle.id);
    const expected=Object.fromEntries(bundle.icons
      .filter(i=>bundle.id!=='sun-frosted'||i.key==='x'||initial.includes(ids[i.key])).map(i=>[ids[i.key],i.master]));
    if(bundle.id===slug){
      expected[extra]='mine';
      expected[ids.emby]=icons[ids.emby];
      delete expected[ids.lucky];
    }
    if(bundle.id==='sun-ios4')expected[ids.brave]=ios[ids.brave];
    assert.deepEqual(JSON.parse(row.icons),expected,bundle.id);
    const editor=JSON.parse(old.editor);
    editor.details[ids.x]={description:'',file:null};
    assert.deepEqual({...row},{...old,version:bundle.version,icons:JSON.stringify(expected),editor:JSON.stringify(editor)});
    const backup=db.prepare('SELECT icons FROM catalog_outline_backups WHERE slug=? AND theme=? AND version=?')
      .get(bundle.id,row.id,old.version);
    assert.equal(backup.icons,old.icons);
    const prior=JSON.parse(old.icons);
    for(const i of bundle.icons){
      if(expected[ids[i.key]]!==i.master||prior[ids[i.key]]===i.master)continue;
      assert.ok(stored.has(i.master)&&stored.has(i.small));
      assert.equal(db.prepare('SELECT small FROM shape_smalls WHERE master=?').get(i.master).small,i.small);
    }
  }
  // A deliberate restoration of old artwork after the upgrade is final.
  save(slug,icons);
  const snapshot=read(slug);
  stored.clear();
  library(config);
  assert.deepEqual(read(slug),snapshot);
  assert.equal(stored.size,0);
});

test('重切写入失败回滚，跳过共享收据、错误映射和原文件被改写的项目',t=>{
  const {db,config,read,ids}=installed(t);
  const slug='sun-macos', old=read(slug);
  config.bundles=config.bundles.filter(b=>b.id===slug);
  db.exec("CREATE TRIGGER stop BEFORE UPDATE ON themes BEGIN SELECT RAISE(ABORT,'failed'); END;");
  assert.throws(()=>library(config),/failed/);
  assert.deepEqual(read(slug),old);
  assert.equal(db.prepare("SELECT * FROM catalog_keys WHERE key='dpanel'").get(),undefined);
  assert.equal(db.prepare('SELECT count(*) n FROM shape_smalls').get().n,0);
  db.exec('DROP TRIGGER stop');
  db.prepare("INSERT INTO catalog_installs VALUES('sun-custom',1,?)").run(old.id);
  library(config);
  assert.deepEqual(read(slug),old);
  db.exec("DELETE FROM catalog_installs WHERE slug='sun-custom'");
  db.prepare("INSERT INTO catalog_keys VALUES('conflict',?)").run(ids.gitea);
  const watched=JSON.parse(old.icons)[ids.gitea], checked=[];
  library({...config,picture:id=>{
    checked.push(id);
    return {bytes:Buffer.from('manually changed')};
  }});
  assert.ok(checked.length>0&&!checked.includes(watched));
  const x=db.prepare("SELECT item FROM catalog_keys WHERE key='x'").get().item;
  assert.deepEqual(JSON.parse(read(slug).icons),{...JSON.parse(old.icons),
    [x]:config.bundles[0].icons.find(i=>i.key==='x').master});
});
