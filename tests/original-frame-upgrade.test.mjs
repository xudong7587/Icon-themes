import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {cpSync,mkdirSync,mkdtempSync,rmSync,symlinkSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import sharp from 'sharp';
import {studioThumbnail} from '../scripts/catalog-frame.mjs';
import {originalFrames,standardFrame} from '../scripts/catalog-quality.mjs';
import {assetBytes,loadCatalog} from '../scripts/catalog.mjs';
import {hash} from '../scripts/catalog-share.mjs';

test('三枚原标通过成品留白检查，保留 SongLoft 两侧音符，不改动其他图稿',async()=>{
  for(const [key,[id,previousWebp]] of originalFrames){
    const source=assetBytes(id,256);
    const fixed=studioThumbnail(id,source);
    const bytes=await sharp(fixed).webp({quality:88,alphaQuality:100,effort:4}).toBuffer();
    assert.notEqual(hash(bytes),previousWebp);
    assert.equal(hash(source),id);
    const {info,data}=await sharp(bytes).ensureAlpha().raw().toBuffer({resolveWithObject:true});
    assert.ok(standardFrame({...info,data}),key);
    if(key==='songloft'){
      const colored=(x,y)=>data[(y*256+x)*4+3]>200;
      assert.ok(colored(15,108)&&colored(218,80));
    }
    assert.equal(studioThumbnail('custom',source),source);
  }
});

// Give the real importer a private Docker-style manifest.
async function fixture(t){
  const root=fileURLToPath(new URL('../',import.meta.url));
  const dir=mkdtempSync(join(tmpdir(),'studio-v2-frames-'));
  const db=new DatabaseSync(':memory:');
  t.after(()=>{db.close();rmSync(dir,{recursive:true,force:true})});
  for(const file of ['library.mjs','scripts','catalog/logos/index.json','catalog/keywords.json','catalog/suggestions.json'])
    cpSync(join(root,file),join(dir,file),{recursive:true});
  symlinkSync(join(root,'node_modules'),join(dir,'node_modules'),'junction');
  const out=join(dir,'catalog/icons256');
  mkdirSync(out);
  const theme=loadCatalog().find(t=>t.id==='sun-original');
  const keys=['dashy','dockercopilot','songloft','emby'];
  const files=new Map(),manifest={},old={},next={},icons=[];
  for(const [index,key] of keys.entries()){
    const icon=theme.icons.find(i=>i.key===key),png=assetBytes(icon.small,256);
    const before=index===1?await sharp(png).webp({quality:88,alphaQuality:100,effort:4}).toBuffer():png;
    const current=await sharp(studioThumbnail(icon.small,png)).webp({quality:88,alphaQuality:100,effort:4}).toBuffer();
    const id=hash(current);
    writeFileSync(join(out,id+'.webp'),current);
    files.set(hash(before),before);
    old[index+1]=hash(before);
    next[index+1]=index===3?old[index+1]:id;
    manifest[icon.small]=id;
    icons.push({...icon,sourceSmall:icon.small,master:id,small:id});
  }
  writeFileSync(join(dir,'catalog/webp.json'),JSON.stringify(manifest));
  const {library}=await import(pathToFileURL(join(dir,'library.mjs')));
  db.exec(`CREATE TABLE items(id INTEGER PRIMARY KEY,title TEXT,ref TEXT UNIQUE,image TEXT);
    CREATE TABLE themes(id INTEGER PRIMARY KEY,name TEXT,icons TEXT,editor TEXT);
    CREATE TABLE shape_icons(source TEXT PRIMARY KEY,image TEXT);
    CREATE TABLE shape_smalls(master TEXT PRIMARY KEY,small TEXT);
    CREATE TABLE icon_masters(small TEXT PRIMARY KEY,master TEXT);`);
  const config={db,items:()=>db.prepare('SELECT * FROM items').all(),marketRepo:'',
    picture:id=>({bytes:files.get(id)}),storeFile:(bytes,mime)=>{
      assert.equal(mime,'image/webp');
      files.set(hash(bytes),bytes);
      return hash(bytes);
    }};
  library({...config,bundles:[]});
  for(const [index,key] of keys.entries()){
    db.prepare("INSERT INTO items VALUES(?,?,?,'active')").run(index+1,key,'catalog:'+key);
    db.prepare('INSERT INTO catalog_keys VALUES(?,?)').run(key,index+1);
  }
  db.prepare("INSERT INTO themes VALUES(1,'我的原标',?,?)").run(JSON.stringify(old),JSON.stringify({style:'我的设置'}));
  db.prepare('INSERT INTO themes VALUES(2,?,?,NULL)').run(theme.name,JSON.stringify(old));
  db.prepare('INSERT INTO catalog_installs VALUES(?,?,1)').run(theme.id,theme.version);
  const run=()=>library({...config,bundles:[{...theme,icons}]});
  const row=(id=1)=>db.prepare('SELECT * FROM themes WHERE id=?').get(id);
  const save=v=>db.prepare('UPDATE themes SET icons=? WHERE id=1').run(JSON.stringify(v));
  return {db,old,next,files,row,run,save};
}

test('原标 v2 只修复目标 PNG 和旧 WebP，保留同名副本和恢复前快照',async t=>{
  const {db,old,next,files,row,run,save}=await fixture(t);
  const before=row(),copy=row(2);
  run();
  assert.deepEqual({...row()},{...before,icons:JSON.stringify(next)});
  assert.deepEqual(row(2),copy);
  assert.equal(db.prepare('SELECT icons FROM catalog_original_frame_backups WHERE theme=1').get().icons,before.icons);
  assert.equal(db.prepare("SELECT count(*) n FROM items WHERE image='active'").get().n,4);
  for(const id of [...Object.values(old),...Object.values(next)])assert.equal(hash(files.get(id)),id);
  save(old);
  run();
  assert.deepEqual(row(),before);
});

test('原标修复保留用户选图、已删项目、候选、手工修改的文件和冲突绑定',async t=>{
  const {db,old,files,row,run,save}=await fixture(t);
  const user={...old,1:old[3]};
  delete user[2];
  save(user);
  db.prepare('UPDATE themes SET editor=? WHERE id=1').run(JSON.stringify({details:{3:{file:'candidate'}}}));
  const before=row();
  run();
  assert.deepEqual(row(),before);
  save(old);
  const snapshot=row();
  files.set(old[1],Buffer.from('external edit'));
  db.prepare("INSERT INTO catalog_keys VALUES('conflict',2)").run();
  run();
  assert.deepEqual(row(),snapshot);
  db.prepare('UPDATE themes SET editor=NULL WHERE id=1').run();
  db.prepare("INSERT INTO shape_smalls VALUES(?,'private-thumbnail')").run(old[3]);
  run();
  assert.deepEqual(JSON.parse(row().icons),old);
});

test('收据不唯一时保留原标，事务回滚后能重试，删除后的原标主题不会重建',async t=>{
  const {db,old,next,row,run}=await fixture(t);
  db.exec("INSERT INTO catalog_installs VALUES('other',2,1)");
  run();
  assert.deepEqual(JSON.parse(row().icons),old);
  db.exec("DELETE FROM catalog_installs WHERE slug='other'; CREATE TRIGGER stop BEFORE UPDATE ON themes BEGIN SELECT RAISE(ABORT,'stop'); END");
  assert.throws(run,/stop/);
  assert.deepEqual(JSON.parse(row().icons),old);
  assert.equal(db.prepare('SELECT count(*) n FROM shape_smalls').get().n,0);
  db.exec('DROP TRIGGER stop');
  const api=run();
  assert.deepEqual(JSON.parse(row().icons),next);
  api.remove(1);
  db.exec('DELETE FROM themes WHERE id=1');
  run();
  assert.equal(db.prepare('SELECT count(*) n FROM themes').get().n,1);
  assert.deepEqual(JSON.parse(row(2).icons),old);
});

test('早期自建项目后绑定为原标时，需唯一绑定、原名称和原图内容同时匹配',async t=>{
  const {db,old,next,row,run}=await fixture(t);
  db.exec(`UPDATE items SET ref='custom:fixture',title='Dashy' WHERE id=1;
    UPDATE items SET ref='custom:other',title='我的 Docker' WHERE id=2;
    UPDATE items SET ref='catalog:unrelated' WHERE id=3`);
  run();
  assert.deepEqual(JSON.parse(row().icons),{...old,1:next[1]});
});
