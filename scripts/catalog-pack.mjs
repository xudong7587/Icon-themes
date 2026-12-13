// Convert a local dual-resolution export into a manifest and public thumbnails.
// No studio database, settings or network connection are needed.
import {constants, copyFileSync, existsSync, lstatSync, mkdirSync, readdirSync, renameSync, writeFileSync} from 'node:fs';
import {join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {keywords, loadCatalog, normalizeKeyword, readAsset, readManifest, requiredCoverage, validateTheme} from './catalog.mjs';

const catalog = fileURLToPath(new URL('../catalog/', import.meta.url));
function newTheme(input) {
  const metadata = readManifest(join(input, 'theme.json'));
  const reserved = ['platform', 'builtin', 'icons', 'setLayout'];
  if (reserved.some(key => Object.hasOwn(metadata, key))) throw Error('theme.json 不需要平台、内置、图标或排版字段');
  return {...metadata, platform: 'sun', builtin: false, setLayout: 1, icons: []};
}

export function packTheme(input, destination = catalog, extend = '') {
  if (extend && !/^sun-[a-z0-9]+(?:-[a-z0-9]+)*$/.test(extend)) throw Error('只能给已有 SunPanel 主题补图');
  const previous = extend && readManifest(join(destination, 'themes', extend + '.json'));
  if (previous && (previous.id !== extend || previous.platform !== 'sun')) throw Error('原主题 ID 或平台无效');
  const theme = previous ? {...previous, icons: [...previous.icons], version: previous.version + 1} : newTheme(input);
  const registry = keywords(), dir = join(input, 'icons');
  if (!lstatSync(dir).isDirectory()) throw Error('请提供 icons 目录');
  const files = new Set(readdirSync(dir));
  const assets = new Map();
  for (const key of registry.keys()) {
    const masterName = key + '.png', smallName = key + '@256.png';
    if (!files.has(masterName) && !files.has(smallName)) continue;
    if (!files.delete(masterName) || !files.delete(smallName)) throw Error('缺少一对尺寸 ' + key);
    const add = (name, edge) => {
      const path = join(dir, name), hash = readAsset(path, edge);
      assets.set(hash, {path, edge});
      return hash;
    };
    theme.icons.push({key, master: add(masterName, 640), small: add(smallName, 256)});
  }
  if (files.size) throw Error('图标目录存在未知文件 ' + [...files].join(', '));
  if (!assets.size) throw Error('没有找到可用的图标');
  validateTheme(theme, registry);
  const manifest = join(destination, 'themes', theme.id + '.json');
  if (!previous) {
    const released = loadCatalog().filter(t => t.platform === 'sun');
    if (released.some(t => t.id === theme.id || normalizeKeyword(t.name) === normalizeKeyword(theme.name)))
      throw Error('该主题 ID 或名称已经存在，补图请用 --extend');
    if (existsSync(manifest)) throw Error('清单已经存在，未覆盖');
  }
  for (const folder of ['assets', 'icons256']) {
    const dir = join(destination, folder);
    mkdirSync(dir,{recursive:true});
    if (!lstatSync(dir).isDirectory()) throw Error('图稿目录不能是符号链接');
    for (const [hash, {path, edge}] of assets) {
      if (folder === 'icons256' && edge !== 256) continue;
      const target = join(dir, hash + '.png');
      if (!existsSync(target)) copyFileSync(path, target, constants.COPYFILE_EXCL);
      readAsset(target, edge, hash);
    }
  }
  if (previous && JSON.stringify(previous) !== JSON.stringify(readManifest(manifest)))
    throw Error('清单已修改，请重新运行补图');
  const target = previous ? manifest + '.tmp' : manifest;
  writeFileSync(target, JSON.stringify(theme, null, 2) + '\n', {flag: 'wx'});
  if (previous) renameSync(target, manifest);
  return theme;
}

if (import.meta.main || fileURLToPath(import.meta.url) === process.argv[1]) {
  if (!(process.argv.length === 3 || (process.argv.length === 5 && process.argv[3] === '--extend' && process.argv[4])))
    throw Error('用法：node scripts/catalog-pack.mjs <投稿目录> [--extend sun-xxx]');
  const theme = packTheme(resolve(process.argv[2]), catalog, process.argv[4]);
  const {covered, total} = requiredCoverage(theme.icons);
  console.log(`已整理 ${theme.icons.length} 枚图标，覆盖 ${covered}/${total} 个必备应用。请检查 catalog/themes/${theme.id}.json 与 catalog/icons256/ 并运行 node scripts/catalog.mjs。catalog/assets/ 仅供本地保留。`);
}
