// A one-way local exporter. No imports from the server, no network and no
// database migration. In particular, never serialize a DB row into a PR.
import {createHash} from 'node:crypto';
import {lstatSync, mkdirSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {join, resolve} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {parseArgs} from 'node:util';
import {checkDraft, checkPng, keywords, normalizeKeyword, requiredCoverage} from './catalog.mjs';
import {writeTheme} from './catalog-share.mjs';
import {pngPicture} from './catalog-webp.mjs';

const usage = `用法（--data 默认使用 DATA_DIR 或 /data）
  node scripts/catalog-export.mjs --list [--theme 7]
  node scripts/catalog-export.mjs --market --theme 7 --out /tmp/tide --id sun-tide --name 潮汐 --author 作者 --category 玻璃 [--version 1] [--bio 作者简介]
  node scripts/catalog-export.mjs --market --theme 7 --item 88 --key immich --out /tmp/immich
市场模式只读取 256 × 256 图稿，整套需覆盖全部必备应用。单图仅写一个 PNG。
省略 --market 的双尺寸导出仅限本地备份，整套备份需指定 --style 或 --include-style。
请使用新目录，公开前人工检查图稿和署名。`;
class PrivateExportError extends Error {}
function requireSafe(condition, message) {
  if (!condition) throw new PrivateExportError(message);
}
function safeId(id) {
  return /^[1-9]\d*$/.test(id) && Number.isSafeInteger(Number(id));
}
function publicText(value, max = 64) {
  // These are only common leak patterns. The author still reviews the art
  // and the exact text they explicitly decided to share.
  const privateData = /@|<|:\/\/|(?:^|\s)\/(?:Users|home|root|data|volume\d*|Volumes)\/|\b(?:localhost|[\w-]+(?:\.[\w-]+)*\.[a-z]{2,})\b|(?:\d{1,3}\.){3}\d{1,3}|(?:[0-9a-f]{2}:){5}[0-9a-f]{2}|sk-[\w-]{10,}|(?:key|token|password|secret|密钥|密码)\s*[=:：]|(?:gh[pousr]_|github_pat_|Bearer\s+)[\w.-]+|[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/iu;
  requireSafe(typeof value === 'string' && value.trim() && value.length <= max &&
    !privateData.test(value) && (max > 64 || !/[\r\n\t>]/.test(value)),
    '缺少公开信息或字段过长、疑似包含私人信息。请改用明确的公开署名、名称、分类和风格说明。');
  return value.trim();
}
function options() {
  const words = ['data','theme','out','id','name','author','bio','category','style','item','key','version'];
  const flags = ['market','include-style','list','help'];
  const {values: opt} = parseArgs({
    options: Object.fromEntries([...words, ...flags].map(k => [k, {type: words.includes(k) ? 'string' : 'boolean'}]))
  });
  if (opt.help) return opt;
  if (opt.list) {
    requireSafe(Object.keys(opt).every(k => ['data','list','theme'].includes(k)) &&
      (opt.theme === undefined || safeId(opt.theme)), usage);
    return opt;
  }
  requireSafe(opt.out && safeId(opt.theme), usage);
  if (opt.item !== undefined || opt.key !== undefined) {
    opt.key = publicText(opt.key);
    requireSafe(safeId(opt.item) && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(opt.key) &&
      Object.keys(opt).every(k => ['data','theme','out','item','key','market'].includes(k)), usage);
  } else {
    for (const k of ['id','name','author','category']) opt[k] = publicText(opt[k]);
    requireSafe(/^sun-[a-z0-9]+(?:-[a-z0-9]+)*$/.test(opt.id), usage);
    if (opt.bio!==undefined) {requireSafe(opt.market,usage);opt.bio=publicText(opt.bio,160)}
    if (opt.market) {
      requireSafe(opt.style === undefined && !opt['include-style'] && safeId(opt.version ?? '1'), usage);
    } else {
      requireSafe(opt.version === undefined && (opt.style !== undefined) !== Boolean(opt['include-style']), usage);
    }
  }
  return opt;
}

// Export only the image stream. Browser encoders may include text or profile
// chunks. Do not copy them, the original path, timestamps or filesystem tags.
async function imageBytes(dir, hash, size) {
  if (typeof hash !== 'string' || !/^[a-f0-9]{64}$/.test(hash)) throw Error();
  // Only a small drawing can be WebP. Never synthesize a missing master.
  const png = join(dir, hash + '.png');
  const webp = size===256 && !lstatSync(png,{throwIfNoEntry:false});
  const path = webp ? join(dir, hash + '.webp') : png;
  const stat = lstatSync(path);
  if (!stat.isFile() || stat.size > 3 * 1024 * 1024) throw Error();
  const source = readFileSync(path);
  if (createHash('sha256').update(source).digest('hex') !== hash) throw Error();
  const bytes = webp ? (await pngPicture({mime:'image/webp',bytes:source})).bytes : source;
  const chunks = [bytes.subarray(0, 8)];
  for (let i = 8; i < bytes.length;) {
    const end = i + bytes.readUInt32BE(i) + 12, type = bytes.toString('latin1', i + 4, i + 8);
    if (end > bytes.length || (type === 'IEND' && end !== bytes.length)) throw Error();
    if (['IHDR','IDAT','IEND'].includes(type)) chunks.push(bytes.subarray(i,end));
    else if (!/^[a-z][A-Za-z]{3}$/.test(type)) throw Error();
    i = end;
  }
  const clean = Buffer.concat(chunks);
  return {bytes:clean, hash:checkPng(clean, size, 'PNG')};
}

function selection(db, opt) {
  const fields = opt['include-style'] ? "icons, json_extract(editor,'$.style') AS style" : 'icons';
  const row = db.prepare('SELECT '+fields+' FROM themes WHERE id=?').get(Number(opt.theme));
  requireSafe(row, '找不到指定的 SunPanel 主题。');
  const icons = JSON.parse(row.icons);
  const registry = keywords(), byWord = new Map();
  for (const app of registry.values()) {
    for (const word of [app.key,app.title,...app.aliases]) byWord.set(normalizeKeyword(word), app.key);
  }
  const tables = new Set(db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map(r => r.name));
  const byItem = tables.has('catalog_keys') && db.prepare('SELECT key FROM catalog_keys WHERE item=?');
  const byTitle = db.prepare('SELECT title FROM items WHERE id=?');
  const caches = ['shape_smalls','theme_small_cache','icon_masters'].filter(t => tables.has(t))
    .map(t => db.prepare('SELECT small FROM '+t+' WHERE master=? ORDER BY rowid DESC LIMIT 1'));
  const selected = [], counts = new Map();
  if (opt.item) requireSafe(Object.hasOwn(icons,opt.item), '指定图标不在这套主题中。');
  for (const [id,master] of Object.entries(icons)) {
    if (!safeId(id) || (opt.item && id !== opt.item)) continue;
    let key = opt.key;
    if (!key) {
      const links = byItem ? byItem.all(Number(id)) : [];
      if (links.length === 1 && registry.has(links[0].key)) key = links[0].key;
      if (!links.length) key = byWord.get(normalizeKeyword(byTitle.get(Number(id))?.title));
    }
    counts.set(key,(counts.get(key)||0)+1);
    const small = caches.map(stmt => stmt.get(master)?.small).find(Boolean);
    selected.push({id,master,small,key});
  }
  for (const item of selected) if (item.key && counts.get(item.key) > 1) {
    requireSafe(!opt.market, '多个图标对应同一公开应用，请先解除重复映射。');
    item.key = undefined;
  }
  return {selected, registry, style: row.style};
}

function createDirectory(out) {
  try {mkdirSync(out, {mode:0o700});}
  catch {throw new PrivateExportError('请提供尚不存在的新导出目录，确保上级目录存在且可写。');}
}

async function exportMarket(opt, library, out, selected, registry) {
  const known = selected.filter(item => item.key);
  if (known.length < selected.length) console.warn(`跳过 ${selected.length - known.length} 个未映射的应用，未公开私人信息。`);
  if (!opt.item) {
    const {covered, total, missing} = requiredCoverage(known, registry);
    requireSafe(!missing.length, `只覆盖 ${covered}/${total} 个必备应用，还需补齐 ${missing.join(', ')}。`);
  }
  const required = new Set();
  const icons = [];
  for (const {key,small} of known) {
    let image;
    try {image = await imageBytes(library,small,256);}
    catch {throw new PrivateExportError('缺少 256 × 256 图稿或校验不通过，请在工作室重新保存。');}
    if (registry.get(key)?.required) {
      requireSafe(!required.has(image.hash), '必备应用不可重复使用同一图稿。');
      required.add(image.hash);
    }
    icons.push({key,bytes:image.bytes});
  }
  if (opt.item) {
    requireSafe(icons.length === 1, '没有可导出的单图。');
    createDirectory(out);
    try {writeFileSync(join(out,opt.key+'.png'), icons[0].bytes, {flag:'wx',mode:0o600});}
    catch (error) {
      rmSync(out,{recursive:true,force:true});
      throw error;
    }
  } else {
    const {id,name,author,category} = opt;
    writeTheme(out,{id,name,author,bio:opt.bio,category,version:Number(opt.version ?? 1)},icons);
  }
  console.log(`已导出 ${icons.length} 枚 256 × 256 图标。请检查图稿、授权和署名后再公开。`);
}

async function run(opt) {
  if (opt.help) return console.log(usage);
  const data = resolve(opt.data || process.env.DATA_DIR || '/data');
  const path = join(data,'sunpanel.db');
  requireSafe(lstatSync(path).isFile(), '需要工作室数据目录中的 SunPanel 数据库。');
  const db = new DatabaseSync(path, {readOnly: true});
  let plan;
  try {
    db.exec('PRAGMA query_only=ON; BEGIN');
    if (!opt.theme) {
      for (const t of db.prepare('SELECT id,icons FROM themes ORDER BY id').all()) {
        console.log(t.id + '\t' + Object.keys(JSON.parse(t.icons)).length + ' 个图标');
      }
      return;
    }
    plan = selection(db, opt);
  } finally {db.close();}
  const {selected, registry, style} = plan;
  if (opt.list) {
    for (const item of selected) console.log(item.id + '\t' + (item.key || '未映射，请勿公开私人信息'));
    return;
  }
  const library = join(data,'images','sunpanel','library');
  requireSafe(lstatSync(library).isDirectory(), '无法读取 SunPanel 图库。');
  const out = resolve(opt.out);
  if (opt.market) return exportMarket(opt,library,out,selected,registry);
  let metadata;
  if (!opt.item) {
    metadata = {id:opt.id, name:opt.name, author:opt.author, category:opt.category,
      version:1, style:publicText(opt['include-style'] ? style : opt.style, 2000)};
  }
  const dir = join(out,'icons'), exported = [];
  createDirectory(out);
  try {
    mkdirSync(dir, {mode:0o700});
    let unavailable = 0, unknown = 0;
    for (const {master,small,key} of selected) {
      if (!key) {unknown++;continue;}
      let big, thumb;
      try {
        big = await imageBytes(library,master,640);
        thumb = await imageBytes(library,small,256);
      } catch {unavailable++;continue;}
      writeFileSync(join(dir,key+'.png'), big.bytes, {flag:'wx',mode:0o600});
      writeFileSync(join(dir,key+'@256.png'), thumb.bytes, {flag:'wx',mode:0o600});
      exported.push({key, master:big.hash, small:thumb.hash});
    }
    if (unknown) console.warn(`跳过 ${unknown} 个未知或重名应用，不要提交私人信息。可用 --item 和 --key 指定公开标识。`);
    if (unavailable) console.warn(`跳过 ${unavailable} 个图片缺失或校验不通过的应用，请在工作室重新保存完整图标。`);
    requireSafe(exported.length, '没有可导出的完整 PNG 图标。');
    if (metadata) {
      const {covered, total, missing} = checkDraft(metadata, exported, registry);
      console.log(`已覆盖 ${covered}/${total} 个必备应用。`);
      if (missing.length) console.warn(`整套投稿前还需补齐 ${missing.length} 项，包括 ${missing.join(', ')}。`);
      writeFileSync(join(out,'theme.json'), JSON.stringify(metadata,null,2)+'\n', {flag:'wx',mode:0o600});
    }
    console.log('已导出 ' + exported.length + ' 对 PNG。双尺寸文件仅供本地备份，请用 --market 导出公开图稿。');
  } catch (error) {
    rmSync(out, {recursive:true,force:true});
    throw error;
  }
}

try {await run(options());}
catch (error) {
  // Do not echo SQLite, JSON, PNG or filesystem errors with local content.
  console.error(error instanceof PrivateExportError ? error.message :
    '无法导出，请检查参数、目录权限和数据格式。运行 --help 查看用法。');
  process.exitCode = 1;
}
