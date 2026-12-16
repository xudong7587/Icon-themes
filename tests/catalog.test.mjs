import test from 'node:test';
import assert from 'node:assert/strict';
import {copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {DatabaseSync} from 'node:sqlite';
import {PNG} from 'pngjs';
import {library} from '../library.mjs';
import {assetPath, checkPng, keywords, loadCatalog, matchSuggestions, normalizeKeyword, readAsset, readManifest, requiredCoverage, validateTheme} from '../scripts/catalog.mjs';
import {packTheme} from '../scripts/catalog-pack.mjs';

const path = fileURLToPath(new URL('../catalog/', import.meta.url));
const source = readManifest(join(path, 'themes/sun-macos.json'));
const registry = keywords();
const baseline = 'emby openwrt lucky navidrome jellyfin webdav filebrowser openlist moviepilot komga fnos deepseek kimi zhihu 1panel halo quark baidu bitwarden photoview brave gemini chatgpt github'.split(' ');
const suggestions = matchSuggestions(registry);
const firstBatch = suggestions.filter(i => i.batch === 1).map(i => i.key);
const legacyKeys = new Set(suggestions.filter(i=>i.batch===0).map(i=>i.key));
const legacyIcons = source.icons.filter(i=>legacyKeys.has(i.key));
const original = source.icons.filter(i => baseline.includes(i.key));
const additions = firstBatch.map(key=>source.icons.find(icon=>icon.key===key));
const required = [...original, ...additions];
const contribution = {
  id: 'sun-example', name: '本地示例', author: 'Example', category: '玻璃', version: 1, style: '图标使用蓝色透明玻璃，四周留白。'
};
const draft = {...contribution, platform: 'sun', builtin: false, setLayout: 1, icons: required};

// A public checkout has no full-size artwork. Use synthetic test pixels only
// for exercising the local legacy importer, never for a packaged theme.
function writeFixturePair(dir, icon, includeSmall=true) {
  const {key, master, small} = icon;
  const original = assetPath(master, 640), target = join(dir, key + '.png');
  if (includeSmall) copyFileSync(assetPath(small, 256), join(dir, key + '@256.png'));
  if (existsSync(original)) {
    copyFileSync(original, target);
    return icon;
  }
  const png = new PNG({width:640, height:640, fill:true});
  Buffer.from(master,'hex').copy(png.data);
  png.data[3] = 255;
  const bytes = PNG.sync.write(png);
  writeFileSync(target, bytes);
  return {...icon,master:checkPng(bytes,640,key)};
}

test('补图顺序与已发布图稿分开，公共关键词、说明和别名可用于新主题',()=>{
  const plan=matchSuggestions(registry);
  assert.deepEqual([0,1,2,3,4].map(batch=>plan.filter(i=>i.batch===batch).length),[67,24,9,28,34]);
  assert.deepEqual(new Set(plan.map(i=>i.key)),new Set(registry.keys()));
  assert.equal(registry.size,162);
  assert.equal(required.length,48);
  assert.deepEqual(new Set(plan.filter(i=>i.required).map(i=>i.key)), new Set([...baseline, ...firstBatch]));
  assert.equal(legacyIcons.filter(i=>!registry.get(i.key).required).length,43);
  assert.equal(new Set([...legacyKeys, ...required.map(i=>i.key)]).size,91);
  assert.ok(plan.every(i=>i.description.trim() && i.description.length<=300));
  assert.equal(plan[0].title,'Immich');
  assert.ok(plan[0].aliases.includes('Immich Photos'));
  const x=plan.find(i=>i.key==='x');
  assert.ok(!x.required && x.batch===4 && x.aliases.includes('X.com') && x.aliases.includes('Twitter'));
  const studio=plan.find(i=>i.key==='icon-themes');
  assert.equal(studio.title,'主题工作室');
  assert.ok(studio.tags.includes('图标设计') && studio.aliases.includes('Icon-themes'));
  assert.ok(!studio.required && studio.batch===4 && studio.description.includes('调色板'));
  const rows=readManifest(join(path,'suggestions.json')), row=rows[0];
  assert.throws(()=>matchSuggestions(registry,rows.filter(i=>i.key!=='icon-themes')),/缺少补图建议 icon-themes/);
  assert.throws(()=>matchSuggestions(registry,[row,row]),/重复/);
  assert.throws(()=>matchSuggestions(registry,[{...row,key:'non-existent'}]),/未知/);
  assert.throws(()=>matchSuggestions(registry,[{...row,description:''}]),/补充说明/);
});

test('内置清单完整，绿联单独提供且保留真实文件标识', () => {
  const themes = loadCatalog();
  assert.equal(themes.filter(t => t.platform === 'sun' && t.builtin).length, 7);
  assert.equal(themes.filter(t => t.platform === 'nas' && t.builtin).length, 5);
  for (const app of baseline) assert.ok(registry.get(app)?.required, '缺少基线关键词 ' + app);
  for (const t of themes) {
    if (t.builtin && t.platform==='sun') {
      const x=t.icons.find(i=>i.key==='x');
      assert.equal(x.title,'X');
      assert.equal(checkPng(readFileSync(assetPath(x.small,256)),256,t.id+'/x',true),x.small);
      if (t.id==='sun-original') {
        assert.ok(t.icons.length>=120);
        assert.ok(t.icons.every(i=>i.master===i.small));
        assert.ok(!t.icons.some(i=>['sunnytv','icon-themes','mediaindex','ds-api','studio'].includes(i.key)));
      } else assert.deepEqual(new Set(t.icons.map(i=>i.key)),new Set(registry.keys()),t.id);
      assert.deepEqual(requiredCoverage(t.icons),{total:48,covered:48,missing:[]});
    }
    assert.ok(t.icons.every(i=>i.tags.length),t.id);
    if (t.platform === 'nas') {
      assert.ok(t.icons.length>=62);
      const manager=t.icons.find(i=>i.title==='com.ugreen.filemgr');
      assert.ok(manager.tags.includes('文件管理'));
      assert.deepEqual(manager.aliases,[]);
      assert.deepEqual(t.icons.find(i=>i.key==='com.ugreen.docker.qbittorrent').tags,registry.get('qbittorrent').tags);
    } else {
      assert.ok(t.icons.find(i => i.key === 'zhihu').aliases.includes('Zhihu'));
      if (t.builtin) for (const tag of ['音乐播放器','搜索','视频播放器','数据库管理','网络服务']) {
        assert.ok(t.icons.some(i=>i.tags.includes(tag)),t.id+' 缺少 '+tag);
      }
    }
  }
});

test('功能标签用于推荐，可跨应用共享，不能作为自动匹配名称',()=>{
  const plan=matchSuggestions(registry);
  assert.ok(plan.every(i=>i.tags.some(t=>/\p{Script=Han}/u.test(t)) && i.tags.some(t=>/[a-z]/i.test(t))));
  for (const key of ['emby','jellyfin','plex']) {
    const row=registry.get(key);
    assert.ok(row.tags.includes('视频播放器'));
    assert.ok(!row.aliases.includes('视频播放器'));
  }
  assert.ok(registry.get('navidrome').tags.includes('music player'));
  assert.ok(registry.get('phpmyadmin').tags.includes('数据库管理'));
  assert.ok(registry.get('pgadmin').tags.includes('数据库管理'));
  assert.ok(validateTheme(draft).icons.every(i=>i.tags.length));
});

test('必备、内置、待补应用都须有功能标签，拒绝空值、重复、超长与疑似私有内容',()=>{
  const rows=readManifest(join(path,'keywords.json'));
  for (const key of ['emby','immich','metaso','ntfy']) {
    const row=rows.find(i=>i.key===key), saved=row.tags;
    delete row.tags;
    assert.throws(()=>keywords(rows),/tags/);
    for (const invalid of [[], '搜索', [null], ['  '], ['-'], ['音乐',' 音乐'], ['SQL','ＳＱＬ'],
      ['a'.repeat(33)], Array.from({length:17},(_,i)=>'功能'+i), ['音\u200B乐'], ['搜索\u202E'],
      ['https://example.org'], ['ｈｔｔｐｓ：／／example.org']]) {
      row.tags=invalid;
      assert.throws(()=>keywords(rows),/功能标签/);
    }
    row.tags=saved;
  }
  const broken=new Map(registry);
  broken.set('emby',{...registry.get('emby'),tags:[]});
  assert.throws(()=>validateTheme(draft,broken),/emby.*功能标签/);
});

test('名称兼容全角和普通分隔符，拒绝不同应用抢占同一别名', () => {
  assert.equal(normalizeKeyword('  Ｏpen-Wrt '), normalizeKeyword('open_wrt'));
  assert.notEqual(normalizeKeyword('C++'), normalizeKeyword('C'));
  const rows = readManifest(join(path, 'keywords.json'));
  rows[1].aliases.push('Em By');
  assert.throws(() => keywords(rows), /冲突/);
});

test('48 个必备标识不可删减、降级或用其他应用顶替', () => {
  const rows = readManifest(join(path, 'keywords.json'));
  assert.throws(() => keywords(rows.filter(i=>i.key!=='immich')), /48 项/);
  rows.find(i => i.key === 'nas').required = true;
  for (const key of [...baseline, ...firstBatch]) {
    const message = new RegExp('必须保留 '+key+'$');
    assert.throws(() => keywords(rows.filter(i => i.key !== key)), message);
    assert.throws(() => keywords(rows.map(i => i.key === key ? {...i, required:false} : i)), message);
  }
  const swapped = new Map(registry);
  swapped.set('immich', {...swapped.get('immich'),required:false});
  swapped.set('nas', {...swapped.get('nas'),required:true});
  assert.throws(() => requiredCoverage(required,swapped), /必须保留 immich/);
});

test('允许增加必备图标，新投稿按扩展清单校验，原内置包仍兼容最初的 24 项', () => {
  const rows = readManifest(join(path, 'keywords.json')).reverse();
  rows.find(i => i.key === 'nas').required = true;
  const extended = keywords(rows);
  assert.deepEqual(requiredCoverage(required,extended), {total:49,covered:48,missing:['nas']});
  assert.throws(()=>validateTheme(draft,extended), /缺少必备图标 nas/);
  const extra=source.icons.find(i=>i.key==='nas');
  assert.equal(validateTheme({...draft,icons:[...required,extra]},extended).icons.length,49);
  assert.equal(validateTheme({...source,icons:original},extended).icons.length,24);
  assert.throws(()=>validateTheme({...source,icons:original.slice(1)},extended), /缺少必备图标/);
});

test('真实清单首次导入、重启幂等性与市场升级后的本地修改保留', () => {
  const bundles = loadCatalog();
  for (const nas of [false, true]) {
    const db = new DatabaseSync(':memory:');
    try {
      db.exec(`CREATE TABLE items(id INTEGER PRIMARY KEY,title TEXT,ref TEXT UNIQUE,image TEXT);
        CREATE TABLE themes(id INTEGER PRIMARY KEY,name TEXT,icons TEXT,editor TEXT);
        CREATE TABLE shape_icons(source TEXT PRIMARY KEY,image TEXT);
        CREATE TABLE shape_smalls(master TEXT PRIMARY KEY,small TEXT);
        CREATE TABLE icon_masters(small TEXT PRIMARY KEY,master TEXT);`);
      let writes = 0;
      const config = {db, nas, bundles, items: () => db.prepare('SELECT * FROM items').all(),
        storeFile: () => { writes++; }};
      const first = library(config);
      const initial = writes;
      assert.ok(initial > 0);
      const second = library(config);
      assert.equal(writes, initial);
      assert.equal(db.prepare('SELECT count(*) AS n FROM themes').get().n, nas ? 5 : 7);
      if (nas) {
        assert.throws(() => second.market('market'), /SunPanel/);
        continue;
      }
      assert.equal(first.resolveItem('Ｅｍｂｙ 影视').title, 'Emby');
      assert.equal(second.resolveItem('Zhihu').title, '知乎');
      assert.equal(second.resolveItem('Icon-themes').title, '主题工作室');
      assert.equal(second.resolveItem('Studio').title, '开发工作室');
      assert.equal(config.items().length,registry.size);
      const old = second.market('market').themes.find(t => t.builtin);
      db.prepare('UPDATE themes SET name=? WHERE id=?').run('我的定制版', old.installed);
      const updated = library({...config, bundles: bundles.map(t =>
        t.id === old.slug ? {...t, version: t.version + 1} : t)});
      assert.ok(updated.market('market').themes.find(t => t.slug === old.slug).update);
      const next = updated.market('install', {slug: old.slug});
      assert.notEqual(next.id, old.installed);
      assert.equal(db.prepare('SELECT name FROM themes WHERE id=?').get(old.installed).name, '我的定制版');
    } finally {
      db.close();
    }
  }
});

test('社区新增可以只含必备项，可再加应用，不能少项或复制必备图标凑数', () => {
  assert.equal(validateTheme(draft).icons.length, 48);
  assert.equal(validateTheme({...draft, icons: [...legacyIcons, ...additions]}).icons.length, 91);
  assert.throws(() => validateTheme({...draft, icons: legacyIcons}), /缺少必备图标 immich/);
  assert.throws(() => validateTheme({...draft, icons: required.filter(i=>i.key!=='immich')}), /缺少必备图标 immich/);
  const other = source.icons.find(i => !registry.get(i.key).required);
  assert.throws(() => validateTheme({...draft, icons: [...required.slice(1), other]}), /缺少必备图标 emby/);
  assert.throws(() => validateTheme({...draft, icons: [...required, required[0]]}), /重复图标/);
  assert.throws(() => validateTheme({...draft, icons: [{...required[0], small: required[1].small}, ...required.slice(1)]}), /独立的图标/);
  assert.throws(() => validateTheme({...draft, icons: required.map(i=>i.key==='immich'?{...i,master:required[0].master}:i)}), /独立的图标/);
  assert.throws(() => validateTheme({...draft, icons: [...required, {...other, key: 'undefined-app'}]}), /未知的应用/);
});

test('旧内置主题保留原要求，可以单独补一枚新增必备图标', t => {
  const legacy = {...source, icons:legacyIcons};
  assert.equal(validateTheme(legacy).icons.length,legacyKeys.size);
  assert.throws(() => validateTheme({...legacy, icons:legacy.icons.slice(1)}), /缺少必备图标 emby/);
  assert.throws(() => validateTheme({...legacy, id:'sun-forged'}), /非内置/);
  const tmp = mkdtempSync(join(tmpdir(), 'studio-legacy-'));
  t.after(() => rmSync(tmp, {recursive:true,force:true}));
  for (const dir of ['themes','assets','icons']) mkdirSync(join(tmp,dir));
  const file = join(tmp,'themes',legacy.id+'.json');
  writeFileSync(file, JSON.stringify(legacy));
  const extra = writeFixturePair(join(tmp,'icons'), additions[0]);
  const added = packTheme(tmp,tmp,legacy.id);
  assert.deepEqual(added.icons,[...legacy.icons,extra]);
  assert.equal(added.version,legacy.version+1);
  assert.equal(requiredCoverage(added.icons).covered,25);
  assert.throws(() => packTheme(tmp,tmp,legacy.id), /重复图标/);
  assert.deepEqual(readManifest(file),added);
  writeFileSync(join(tmp,'theme.json'), JSON.stringify({...contribution,builtin:true,id:legacy.id}));
  assert.throws(() => packTheme(tmp,tmp), /内置/);
});

test('拒绝冒充内置、绿联投稿、路径穿越及夹带 URL、密钥和未知字段', () => {
  for (const invalid of [
    {builtin: true}, {platform: 'nas', id: 'nas-example'}, {id: '../sun-example'},
    {id: 'sun-macos'}, {name: 'https://example.org'}, {style: 'token = example'},
    {author: '<img src=x>'}, {secretField: true}, {version: 0}, {style: ''},
    {icons: [{...required[0], master: '../../file'}, ...required.slice(1)]}
  ]) assert.throws(() => validateTheme({...draft, ...invalid}), JSON.stringify(invalid));
  assert.throws(() => assetPath('../outside'), /SHA-256/);
});

test('图标须符合尺寸、PNG 解码和校验和要求，不接受尾部夹带数据', () => {
  const {master, small} = required[0];
  const bytes = readFileSync(assetPath(small));
  assert.equal(checkPng(bytes, 256, small), small);
  assert.throws(() => readAsset(assetPath(small), 256, master), /SHA-256/);
  assert.throws(() => checkPng(bytes, 640, small), /640/);
  assert.throws(() => checkPng(Buffer.concat([bytes, Buffer.from('extra')]), 256, small), /尾部/);
  const damaged = Buffer.from(bytes);
  damaged[damaged.length - 1] ^= 1;
  assert.throws(() => checkPng(damaged, 256, small), /CRC/i);
});

test('投稿工具只复制显式的 PNG，不覆盖原清单，不读取本地私有配置', t => {
  const temp = mkdtempSync(join(tmpdir(), 'studio-market-'));
  t.after(() => rmSync(temp, {recursive: true, force: true}));
  const icons = join(temp, 'icons'), out = join(temp, 'out'), manifest = join(out, 'themes/sun-example.json');
  for (const dir of [icons, join(out, 'themes'), join(out, 'assets')]) mkdirSync(dir, {recursive: true});
  writeFileSync(join(temp, 'theme.json'), JSON.stringify(contribution));
  writeFileSync(join(temp, '.env'), 'LOCAL=private');
  const prepared = {...draft, icons:required.map(icon => writeFixturePair(icons,icon))};
  packTheme(temp, out);
  assert.deepEqual(readManifest(manifest), prepared);
  assert.equal(readdirSync(join(out, 'assets')).length, required.length * 2);
  assert.deepEqual(readdirSync(join(out, 'icons256')).sort(), required.map(i=>i.small+'.png').sort());
  assert.ok(!existsSync(join(out, '.env')));
  assert.throws(() => packTheme(temp, out), /已经存在/);
  assert.deepEqual(readManifest(manifest), prepared);
  const extra = join(temp, 'extra');
  mkdirSync(join(extra, 'icons'), {recursive: true});
  const addition = writeFixturePair(join(extra,'icons'), source.icons.find(i => !registry.get(i.key).required), false);
  assert.throws(() => packTheme(extra, out, draft.id), /一对尺寸/);
  copyFileSync(assetPath(addition.small), join(extra, 'icons', addition.key + '@256.png'));
  const appended = packTheme(extra, out, draft.id);
  assert.deepEqual(appended, {...prepared, version: 2, icons: [...prepared.icons, addition]});
  assert.throws(() => packTheme(extra, out, draft.id), /重复图标/);
  assert.throws(() => packTheme(extra, out, 'nas-macos'), /只能给已有 SunPanel 主题/);
  assert.deepEqual(readManifest(manifest), appended);
});

test('默认主题按收据排序，旧 iOS4 只修订原装图稿，保留删除、定制和改名', async () => {
  const {previousIos4} = await import('../scripts/catalog-ios4.mjs');
  const bundles = loadCatalog().filter(t => t.platform==='sun');
  const expected = ['Macos','光感玻璃','iOS4','拟物','磨砂玻璃','新拟态','项目原标'];
  assert.deepEqual(bundles.map(t=>t.name),expected);
  const ios = bundles.find(t=>t.id==='sun-ios4');
  const db = new DatabaseSync(':memory:');
  try {
    db.exec(`CREATE TABLE items(id INTEGER PRIMARY KEY,title TEXT,ref TEXT UNIQUE,image TEXT);
      CREATE TABLE themes(id INTEGER PRIMARY KEY,name TEXT,icons TEXT,editor TEXT);
      CREATE TABLE shape_icons(source TEXT PRIMARY KEY,image TEXT);
      CREATE TABLE shape_smalls(master TEXT PRIMARY KEY,small TEXT);
      CREATE TABLE icon_masters(small TEXT PRIMARY KEY,master TEXT);`);
    const cfg = {db, nas:false, marketRepo:'', bundles,
      items:()=>db.prepare('SELECT * FROM items').all(), storeFile:()=>{}};
    const api=library(cfg);
    const id=api.market('market').themes.find(t=>t.slug===ios.id).installed;
    const read=()=>db.prepare('SELECT * FROM themes WHERE id=?').get(id);
    const list=()=>db.prepare('SELECT * FROM themes ORDER BY id DESC').all();
    assert.deepEqual(api.orderThemes(list()).map(t=>t.name),expected);
    const item=key=>api.byIconKey(key).id;
    const icons=JSON.parse(read().icons);
    for(const [key,[master,small]] of previousIos4)icons[item(key)]=key==='brave'?master:small;
    icons[item('lidarr')]='user-art';
    delete icons[item('ntfy')];
    db.prepare('UPDATE themes SET name=?,icons=? WHERE id=?').run('我喜欢的图标',JSON.stringify(icons),id);
    db.prepare('UPDATE catalog_installs SET version=1 WHERE slug=?').run(ios.id);
    db.prepare("INSERT INTO themes(name,icons) VALUES('iOS4',?)").run(JSON.stringify(icons));
    const updated=library(cfg);
    const corrected=JSON.parse(read().icons);
    for(const key of previousIos4.keys()){
      if(key==='lidarr'||key==='ntfy')continue;
      assert.equal(corrected[item(key)],ios.icons.find(i=>i.key===key).master);
    }
    assert.equal(corrected[item('lidarr')],'user-art');
    assert.equal(corrected[item('ntfy')],undefined);
    assert.equal(read().name,'我喜欢的图标');
    const rows=updated.orderThemes(list());
    assert.equal(rows[3].id,id);
    assert.deepEqual(JSON.parse(rows[0].icons),icons);
    assert.equal(updated.market('market').themes.find(t=>t.slug===ios.id).update,false);
    assert.equal(updated.market('install',{slug:ios.id}).id,id);
    // A very early Studio stored this icon against a live card ID and
    // never wrote its catalog_keys row, even after the first migration.
    const studio=item('icon-themes');
    db.prepare('UPDATE items SET ref=? WHERE id=?').run('card:legacy',studio);
    db.prepare('DELETE FROM catalog_keys WHERE item=?').run(studio);
    corrected[studio]=previousIos4.get('icon-themes')[0];
    db.prepare('UPDATE themes SET icons=? WHERE id=?').run(JSON.stringify(corrected),id);
    const duplicate=db.prepare('INSERT INTO items(title,ref) VALUES(?,?)').run('主题工作室','custom:duplicate').lastInsertRowid;
    library(cfg);
    assert.equal(JSON.parse(read().icons)[studio],corrected[studio]);
    db.prepare('DELETE FROM items WHERE id=?').run(duplicate);
    const recovered=library(cfg);
    assert.equal(recovered.byIconKey('icon-themes').id,studio);
    assert.equal(JSON.parse(read().icons)[studio],ios.icons.find(i=>i.key==='icon-themes').master);
    updated.remove(id);
    db.prepare('DELETE FROM themes WHERE id=?').run(id);
    library(cfg);
    assert.equal(read(),undefined);
  } finally {db.close()}
});

test('iOS4 修订图标均使用一致的透明圆角和居中边距', async () => {
  const {previousIos4} = await import('../scripts/catalog-ios4.mjs');
  const ios = loadCatalog().find(t=>t.id==='sun-ios4');
  let alpha;
  for (const key of previousIos4.keys()) {
    const {small}=ios.icons.find(i=>i.key===key);
    const {data}=PNG.sync.read(readFileSync(assetPath(small,256)));
    const mask=data.filter((_,i)=>i%4===3);
    alpha??=mask;
    assert.ok(mask.equals(alpha),key);
    assert.equal(mask[20*256+20],0);
    assert.equal(mask[128*256+128],255);
    for (const j of [7,248])assert.equal(mask[j*256+128]+mask[128*256+j],0);
    for (const j of [8,247])assert.equal(mask[j*256+128]+mask[128*256+j],510);
  }
});
