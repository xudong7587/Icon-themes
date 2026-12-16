import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import test from 'node:test';
import {fileURLToPath} from 'node:url';
import {crc32} from 'node:zlib';
import {PNG} from 'pngjs';
import {assetPath, keywords, loadCatalog, matchSuggestions, readManifest} from '../scripts/catalog.mjs';
import {packTheme} from '../scripts/catalog-pack.mjs';

const command = fileURLToPath(new URL('../scripts/catalog-export.mjs', import.meta.url));
const themes = loadCatalog();
const source = themes.find(t => t.id === 'sun-frosted');
const standIns = themes.find(t => t.id === 'sun-ios4').icons;
const apps = keywords();
const firstBatch = matchSuggestions(apps).filter(i => i.batch === 1);
const base = ['--id','sun-teal','--name','碧海','--author','公开署名','--category','玻璃'];
const hash = bytes => createHash('sha256').update(bytes).digest('hex');

// A public checkout deliberately has no 640px masters. Generate temporary,
// distinct test images for the private backup tests without shipping any.
const standInMasters = new Map();
function masterBytes(icon) {
  if (icon.master !== icon.small) return readFileSync(assetPath(icon.master));
  if (!standInMasters.has(icon.small)) {
    const png = new PNG({width:640,height:640,fill:true});
    Buffer.from(icon.small,'hex').copy(png.data);
    png.data[3] = 255;
    standInMasters.set(icon.small, PNG.sync.write(png));
  }
  return standInMasters.get(icon.small);
}

function fixture(t, {full = false, legacy = false, style = '本地风格', duplicate = false, smallOnly = false} = {}) {
  const root = mkdtempSync(join(tmpdir(), 'studio-export-'));
  t.after(() => rmSync(root, {recursive:true,force:true}));
  const data = join(root,'data'), dir = join(data,'images','sunpanel','library');
  const out = join(root,'export'), path = join(data,'sunpanel.db');
  mkdirSync(dir, {recursive:true});
  writeFileSync(join(data,'.env'), 'OPENAI_KEYS=PrivateMarker');
  const db = new DatabaseSync(path);
  db.exec(`CREATE TABLE themes(id INTEGER PRIMARY KEY,name TEXT,icons TEXT,editor TEXT);
    CREATE TABLE items(id INTEGER PRIMARY KEY,title TEXT,ref TEXT);
    CREATE TABLE shape_smalls(master TEXT PRIMARY KEY,small TEXT);
    CREATE TABLE theme_small_cache(master TEXT PRIMARY KEY,small TEXT);
    CREATE TABLE icon_masters(small TEXT PRIMARY KEY,master TEXT);
    CREATE TABLE catalog_keys(key TEXT PRIMARY KEY,item INTEGER);`);
  const icons = {};
  const add = (id,title,icon,table = 'shape_smalls') => {
    const {small} = icon;
    const bytes = smallOnly ? null : masterBytes(icon);
    const master = bytes ? hash(bytes) : small;
    icons[id] = master;
    db.prepare('INSERT INTO items VALUES(?,?,?)').run(id, title, 'PrivateMarker-token');
    db.prepare('INSERT INTO ' + table + ' (master,small) VALUES(?,?)').run(master,small);
    writeFileSync(join(dir,small + '.png'),readFileSync(assetPath(small)));
    if (bytes) writeFileSync(join(dir,master + '.png'),bytes);
  };
  add(1,'PrivateMarker 主机',source.icons[0]);
  db.exec("INSERT INTO catalog_keys VALUES('emby',1)");
  add(2,'  Ｏpen-WRT ',source.icons[1], 'theme_small_cache');
  add(3,'https://private.example.invalid',source.icons[2],'icon_masters');
  if (duplicate) add(4,'OpenWrt',source.icons[3]);
  if (full || legacy) {
    for (const [index,icon] of source.icons.entries()) {
      if (index > 1 && apps.get(icon.key).required && !firstBatch.some(a => a.key === icon.key)) add(index + 10, icon.title, icon);
    }
  }
  if (full) {
    for (const [i,app] of firstBatch.entries()) add(i+1000, app.aliases[0] || app.title, standIns[i]);
  }
  db.prepare('INSERT INTO themes VALUES(?,?,?,?)').run(7,'PrivateMarker 主题',JSON.stringify(icons),
    JSON.stringify({style, details:{1:{description:'PrivateMarker 说明',file:'PrivateMarker 参考图'}}}));
  db.close();
  const call = (...args) => {
    const before = hash(readFileSync(path));
    const result = spawnSync(process.execPath, [command,'--data',data,...args], {encoding:'utf8'});
    assert.equal(hash(readFileSync(path)), before);
    assert.doesNotMatch(result.stderr + result.stdout, /PrivateMarker|private\.example|本地风格/);
    return result;
  };
  const run = (...args) => call('--theme','7','--out',out,...args);
  return {root,path,dir,out,run,call};
}

test('列出 ID 与公共关键词，跳过未知或重名项，不显示本机应用名', t => {
  const {call,run,out} = fixture(t, {duplicate:true});
  assert.match(call('--list').stdout, /7\s+4 个图标/);
  const list = call('--list','--theme','7');
  assert.equal(list.status,0);
  assert.match(list.stdout,/1\s+emby/);
  assert.match(list.stdout,/2\s+未映射/);
  const result = run(...base,'--style','公开说明');
  assert.equal(result.status,0,result.stderr);
  assert.match(result.stderr,/跳过 3 个未知或重名应用/);
  assert.match(result.stdout,/1\/48 个必备应用/);
  assert.match(result.stderr,/补齐 47 项/);
  assert.deepEqual(readdirSync(join(out,'icons')).sort(),['emby.png','emby@256.png']);
});

test('只含原有 24 项时允许导出草稿，完整投稿仍需补齐首批应用', t => {
  const {root,run,out} = fixture(t, {legacy:true});
  const result = run(...base,'--style','公开说明');
  assert.equal(result.status,0,result.stderr);
  assert.match(result.stdout,/24\/48 个必备应用/);
  assert.match(result.stderr,/补齐 24 项，包括 immich/);
  assert.throws(()=>packTheme(out,join(root,'catalog')),/缺少必备图标 immich/);
  assert.ok(!existsSync(join(root,'catalog')));
});

test('双尺寸本地备份可传给旧整理工具，只写指定字段与静态 PNG', t => {
  const {root,run,out} = fixture(t, {full:true,style:'PrivateMarker private.example.invalid'});
  const result = run(...base,'--style','手写公开说明');
  assert.equal(result.status,0,result.stderr);
  assert.match(result.stdout,/48\/48 个必备应用/);
  assert.match(result.stdout,/仅供本地备份/);
  assert.doesNotMatch(result.stderr,/补齐/);
  assert.deepEqual(readdirSync(out).sort(),['icons','theme.json']);
  const metadata = readManifest(join(out,'theme.json'));
  assert.deepEqual(metadata,{id:'sun-teal',name:'碧海',author:'公开署名',category:'玻璃',version:1,style:'手写公开说明'});
  const dir = join(root,'catalog');
  for (const name of ['themes','assets']) mkdirSync(join(dir,name), {recursive:true});
  const theme = packTheme(out,dir);
  assert.equal(theme.icons.length,48);
  assert.equal(theme.icons.find(i => i.key === 'immich').small,standIns[0].small);
  assert.equal(theme.icons.find(i => i.key === 'openwrt').small,source.icons[1].small);
});

test('必须提供公开署名和明确风格选择，显式授权只导出风格', t => {
  const {run,out} = fixture(t);
  for (const args of [base,[...base,'--style','文字','--include-style'],[...base.slice(0,4),'--include-style']]) {
    assert.equal(run(...args).status,1);
    assert.ok(!existsSync(out));
  }
  assert.equal(run(...base,'--include-style').status,0);
  const metadata = readManifest(join(out,'theme.json'));
  assert.equal(metadata.style,'本地风格');
  assert.doesNotMatch(JSON.stringify(metadata), /PrivateMarker/);
  assert.equal(run(...base,'--style','另一份说明').status,1);
  assert.deepEqual(readManifest(join(out,'theme.json')),metadata);
});

test('不允许输出可疑的风格内容、目录穿越、无关项目或覆盖现有文件', t => {
  const {run,out} = fixture(t, {style:'PrivateMarker https://private.example.invalid'});
  for (const args of [
    [...base,'--include-style'],[...base,'--style','password=PrivateMarker'],
    ['--item','3','--key','../private'],['--item','3','--key','sk-PrivateMarker'],
    ['--item','3','--key','immich','--include-style'],['--item','100','--key','immich']
  ]) {
    assert.equal(run(...args).status,1);
    assert.ok(!existsSync(out));
  }
});

function tagSmallImage(path, dir) {
  const {small} = source.icons[2], bytes = readFileSync(assetPath(small));
  const payload = Buffer.from('tEXtNote\0PrivateMarker');
  const block = Buffer.alloc(payload.length + 8);
  block.writeUInt32BE(payload.length - 4);
  payload.copy(block,4);
  block.writeUInt32BE(crc32(payload),block.length - 4);
  const tagged = Buffer.concat([bytes.subarray(0,33),block,bytes.subarray(33)]);
  writeFileSync(join(dir,hash(tagged)+'.png'), tagged);
  const db = new DatabaseSync(path);
  db.prepare('UPDATE icon_masters SET small=? WHERE small=?').run(hash(tagged),small);
  db.close();
  return bytes;
}

test('单图允许新公共标识，去除私有 PNG 文本，不导出主题属性', t => {
  const {path,dir,run,out} = fixture(t);
  const bytes = tagSmallImage(path,dir);
  const result = run('--item','3','--key','immich');
  assert.equal(result.status,0,result.stderr);
  assert.deepEqual(readdirSync(out),['icons']);
  assert.deepEqual(readdirSync(join(out,'icons')).sort(),['immich.png','immich@256.png']);
  assert.deepEqual(readFileSync(join(out,'icons/immich@256.png')),bytes);
});

test('图片校验失败时不遗留半套输出', t => {
  const {dir,run,out} = fixture(t);
  writeFileSync(join(dir,source.icons[2].small+'.png'), 'PrivateMarker');
  const result = run('--item','3','--key','immich');
  assert.equal(result.status,1);
  assert.match(result.stderr,/校验不通过/);
  assert.ok(!existsSync(out));
});

test('工作室仅有小图时也能导出整套市场文件，48 项齐全，排除所有私有字段', t => {
  const {run,out,dir} = fixture(t, {full:true,smallOnly:true,style:'PrivateMarker 私人提示词'});
  const result = run('--market',...base,'--version','2');
  assert.equal(result.status,0,result.stderr);
  const theme = readManifest(join(out,'theme.json'));
  assert.equal(theme.id,'sun-teal');
  assert.equal(theme.name,'碧海');
  assert.equal(theme.author,'公开署名');
  assert.equal(theme.category,'玻璃');
  assert.equal(theme.version,2);
  assert.deepEqual(new Set(theme.keys),new Set([...apps.values()].filter(a=>a.required).map(a=>a.key)));
  assert.doesNotMatch(JSON.stringify(theme),/PrivateMarker|私人提示词|private\.example|"(?:style|master|editor|details)"/);
  const dimensions = b => [b.readUInt32BE(16),b.readUInt32BE(20)];
  assert.equal(theme.preview.length,4);
  for (const sample of theme.preview) assert.deepEqual(dimensions(Buffer.from(sample,'base64')),[64,64]);
  const filenames = theme.parts.map((_,i)=>'part-'+i+'.json');
  assert.deepEqual(readdirSync(out).sort(),[...filenames,'theme.json'].sort());
  const icons = filenames.flatMap(name=>readManifest(join(out,name)));
  assert.equal(icons.length,48);
  for (const value of icons) {
    const png = Buffer.from(value,'base64');
    assert.deepEqual(dimensions(png),[256,256]);
    assert.deepEqual(png,readFileSync(join(dir,hash(png)+'.png')));
  }
  const original = hash(readFileSync(join(out,'theme.json')));
  assert.equal(run('--market',...base,'--version','3').status,1);
  assert.equal(hash(readFileSync(join(out,'theme.json'))),original);
});

test('单图市场导出只读取指定的 256 图稿，去除 PNG 文本，不输出名称或提示词', t => {
  const {path,dir,run,out} = fixture(t, {smallOnly:true});
  const bytes = tagSmallImage(path,dir);
  rmSync(join(dir,source.icons[2].small+'.png'));
  const args = ['--market','--item','3','--key','immich'];
  const result = run(...args);
  assert.equal(result.status,0,result.stderr);
  assert.deepEqual(readdirSync(out),['immich.png']);
  assert.deepEqual(readFileSync(join(out,'immich.png')),bytes);
  assert.equal(run(...args).status,1);
  assert.deepEqual(readFileSync(join(out,'immich.png')),bytes);
});

test('市场公开模式拒绝缺必备项、重名、错误版本、私有信息和提示词', t => {
  const {run,out} = fixture(t, {legacy:true,smallOnly:true});
  assert.match(run('--market',...base).stderr,/24\/48/);
  const dup = fixture(t, {duplicate:true,smallOnly:true});
  assert.match(dup.run('--market',...base).stderr,/重复映射/);
  assert.ok(!existsSync(dup.out));
  const full = fixture(t, {full:true,smallOnly:true});
  for (const args of [
    [...base,'--include-style'],[...base,'--style','公开风格'],[...base,'--version','0'],
    [...base,'--version','01'],[...base,'--version','1.2'],[...base,'--author','private.example.invalid'],
    ['--item','3','--key','../immich'],['--item','3','--key','immich','--include-style']
  ]) {
    assert.equal(full.run('--market',...args).status,1);
    assert.ok(!existsSync(full.out));
  }
  assert.ok(!existsSync(out));
});

test('市场公开模式拒绝必备图稿重复或损坏，不得退回原图，也不遗留半套文件', t => {
  const {run,path,out,dir} = fixture(t, {full:true});
  const db = new DatabaseSync(path);
  const replace = db.prepare('UPDATE theme_small_cache SET small=?');
  replace.run(source.icons[0].small);
  assert.match(run('--market',...base).stderr,/重复使用同一图稿/);
  assert.ok(!existsSync(out));
  replace.run(source.icons[1].small);
  db.close();
  writeFileSync(join(dir,source.icons[1].small+'.png'),'PrivateMarker');
  assert.match(run('--market',...base).stderr,/校验不通过/);
  assert.ok(!existsSync(out));
});

test('作者简介可独立发布，旧版清单保持兼容，拒绝附带外部链接的简介', t => {
  const {run,out} = fixture(t,{full:true,smallOnly:true});
  for(const bad of ['<img src=x>', 'https://example.invalid', 'a'.repeat(161)]) {
    assert.equal(run('--market',...base,'--bio',bad).status,1);
    assert.ok(!existsSync(out));
  }
  const result=run('--market',...base,'--bio','纸与光的图标集');
  assert.equal(result.status,0,result.stderr);
  assert.deepEqual(readManifest(join(out,'author.json')),{schema:1,bio:'纸与光的图标集'});
  assert.equal(Object.hasOwn(readManifest(join(out,'theme.json')),'bio'),false);
});
