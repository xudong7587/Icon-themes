// These reference images are independent of the editable library and of the
// market. The browser never supplies a path or URL to download.
import {createHash} from 'node:crypto';
import {existsSync, lstatSync, readFileSync, readdirSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {join} from 'node:path';
import {PNG} from 'pngjs';

const folder = fileURLToPath(new URL('../catalog/logos/', import.meta.url));
const index = new Map();
for (const [key,entry] of Object.entries(JSON.parse(readFileSync(join(folder,'index.json'),'utf8')))) {
  if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(key) || !/^[a-f0-9]{64}$/.test(entry.sha256) ||
      typeof entry.official !== 'boolean' || typeof entry.source !== 'string' || !entry.source.trim() ||
      !entry.license || ![entry.page,entry.url].every(link => {
        const url = new URL(link);
        return url.protocol === 'https:' && !url.username && !url.password;
      })) throw Error('Logo 清单有误 '+key);
  index.set(key,entry);
}

export const logoFormat = key => index.get(key)?.format==='webp'?'webp':'png';
const logoPath = key => join(folder,key+'.'+logoFormat(key));

export function logoInfo(key) {
  const item = index.get(key);
  if (!item || !existsSync(logoPath(key))) return;
  const {sha256,source,official,page} = item;
  return {sha256,source,official,page,format:logoFormat(key)};
}

export function logoBytes(key,hash) {
  const item = index.get(key);
  if (!item || hash !== item.sha256 || !existsSync(logoPath(key))) return;
  const path = logoPath(key);
  const info = lstatSync(path);
  if (!info.isFile() || info.size > 4*1024*1024) throw Error('Logo 图片文件异常');
  const bytes = readFileSync(path);
  if (createHash('sha256').update(bytes).digest('hex') !== hash) throw Error('Logo 图片校验失败');
  return bytes;
}

export function checkLogos(apps) {
  const allowed = new Set(apps.map(row=>row.key));
  for (const [key,item] of index) {
    if (!allowed.has(key)) throw Error('Logo 未关联应用 '+key);
    const bytes = logoBytes(key,item.sha256);
    if (!bytes) throw Error('缺少参考图 '+key+'，请运行 npm run logos');
    const edges = [bytes.readUInt32BE(16), bytes.readUInt32BE(20)];
    if (Math.max(...edges)>2048 || Math.min(...edges)<32) throw Error('Logo 尺寸无效 '+key);
    const png = PNG.sync.read(bytes,{checkCRC:true});
    if (!png.data.some((v,i)=>i%4===3 && v>64)) throw Error('Logo 内容为空 '+key);
  }
  for (const file of readdirSync(folder)) {
    if (file.endsWith('.png') && !index.has(file.slice(0,-4))) throw Error('未登记的 Logo '+file);
  }
  return index.size;
}
