import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {constants, cpSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';

// Exercise the layout of a clean checkout without modifying the author's
// actual artwork. Copy-on-write where the filesystem supports it.
test('公开主题只依赖缩图，拒绝错误尺寸、缺图、未登记文件和损坏的本地原图', async t => {
  const source = fileURLToPath(new URL('../', import.meta.url));
  const dir = mkdtempSync(join(tmpdir(), 'studio-public-'));
  t.after(() => rmSync(dir, {recursive:true,force:true}));
  for (const name of ['library.mjs','scripts','catalog/logos/index.json',
    'catalog/themes','catalog/keywords.json','catalog/suggestions.json','catalog/icons256']) {
    cpSync(join(source,name), join(dir,name), {recursive:true,mode:constants.COPYFILE_FICLONE});
  }
  symlinkSync(join(source,'node_modules'), join(dir,'node_modules'), 'junction');
  const {loadCatalog, readManifest, assetBytes, checkCatalog} =
    await import(pathToFileURL(join(dir,'scripts/catalog.mjs')));
  const icons = loadCatalog().flatMap(theme=>theme.icons);
  assert.ok(icons.length > 0 && icons.every(i=>i.master===i.small));
  const {master,small} = readManifest(join(dir,'catalog/themes/sun-macos.json')).icons[0];
  const file = join(dir,'catalog/icons256',small+'.png');
  const original = readFileSync(file);
  assert.deepEqual(assetBytes(small,256),original);
  assert.throws(()=>assetBytes(small,640),/ENOENT/);

  // Use the actual importer's mapping when exporting without a large source.
  const {library} = await import(pathToFileURL(join(dir,'library.mjs')));
  const images = join(dir,'images/sunpanel/library');
  mkdirSync(images,{recursive:true});
  const db = new DatabaseSync(join(dir,'sunpanel.db'));
  let target, item;
  try {
    db.exec(`CREATE TABLE items(id INTEGER PRIMARY KEY,title TEXT,ref TEXT UNIQUE,image TEXT);
      CREATE TABLE themes(id INTEGER PRIMARY KEY,name TEXT,icons TEXT,editor TEXT);
      CREATE TABLE shape_icons(source TEXT PRIMARY KEY,image TEXT);
      CREATE TABLE shape_smalls(master TEXT PRIMARY KEY,small TEXT);
      CREATE TABLE icon_masters(small TEXT PRIMARY KEY,master TEXT);`);
    const bundle = loadCatalog().find(t=>t.id==='sun-macos');
    const api = library({db,nas:false,bundles:[bundle],items:()=>db.prepare('SELECT * FROM items').all(),
      storeFile:bytes=>writeFileSync(join(images,createHash('sha256').update(bytes).digest('hex')+'.png'),bytes)});
    target=api.market('market').themes[0].installed;
    item=api.resolveItem(bundle.icons[0].key);
    assert.equal(item.image,small);
    assert.equal(db.prepare('SELECT small FROM shape_smalls WHERE master=?').get(small).small,small);
  } finally {
    db.close();
  }
  execFileSync(process.execPath,['scripts/catalog-export.mjs','--market','--data',dir,
    '--out',join(dir,'out'),'--theme',String(target),'--item',String(item.id),'--key','emby'],{cwd:dir});
  assert.deepEqual(readFileSync(join(dir,'out/emby.png')),original);

  renameSync(file,file+'.extra');
  assert.throws(()=>loadCatalog(),/缺少公开小图/);
  assert.throws(()=>checkCatalog({publicOnly:true}),/未登记/);
  renameSync(file+'.extra',file);
  const wrong = Buffer.from(original);
  wrong.writeUInt32BE(640,16);
  writeFileSync(file,wrong);
  assert.throws(()=>assetBytes(small,256),/校验失败/);
  writeFileSync(file,original);
  const privateDir = join(dir,'catalog/assets');
  mkdirSync(privateDir);
  assert.throws(()=>checkCatalog({publicOnly:true}),/不得包含/);
  writeFileSync(join(privateDir,small+'.png'),original);
  assert.throws(()=>loadCatalog(),/缺少一对尺寸/);
  writeFileSync(join(privateDir,master+'.png'),original);
  assert.throws(()=>assetBytes(master,640),/校验失败/);
  assert.throws(()=>checkCatalog({sync:true}),/640/);
  assert.deepEqual(readFileSync(file),original);
});
