// Optional, explicit build step. No web server or client can supply a URL.
import {createHash, randomUUID} from 'node:crypto';
import {closeSync, constants, fstatSync, linkSync, lstatSync, openSync, readFileSync,
  unlinkSync, writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {PNG} from 'pngjs';

const catalog = fileURLToPath(new URL('../catalog', import.meta.url));
const folder = join(catalog, 'logos');
const limit = 4 * 1024 * 1024;
const hosts = new Set([
  'raw.githubusercontent.com', 'www.plex.tv', '115.com', 'img.alicdn.com',
  'www.ugnas.com', 'statics.123957.com', 'www.qnap.com', 'cloud.dlife.cn',
  'yun.139.com', 'img.weiyun.com', 'www.xunlei.com', 's1.music.126.net',
  'static.zhihu.com', 'image.quark.cn', 'nd-static.bdstatic.com'
]);
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const isHash = value => typeof value === 'string' && /^[0-9a-f]{64}$/.test(value);
const isPNG = bytes => bytes.toString('hex', 0, 8) === '89504e470d0a1a0a';

function approved(url) {
  if (url.protocol !== 'https:' || url.username || url.password || url.port || url.hash ||
      !hosts.has(url.hostname)) throw Error('来源不在允许范围内');
  if (url.hostname === 'raw.githubusercontent.com' &&
      !/^\/[\w.-]+\/[\w.-]+\/[a-f0-9]{40}\/.+\.png$/i.test(url.pathname)) {
    throw Error('请使用固定提交的上游 PNG 地址');
  }
  return url;
}

async function download(url) {
  const signal = AbortSignal.timeout(20000);
  for (let redirects = 0; redirects <= 3; redirects++) {
    const res = await fetch(url, {signal, redirect:'manual', credentials:'omit'});
    if ([301,302,303,307,308].includes(res.status) && res.headers.has('location')) {
      await res.body?.cancel();
      const next = approved(new URL(res.headers.get('location'), url));
      if (next.origin !== url.origin) throw Error('拒绝跨站跳转');
      url = next;
      continue;
    }
    if (res.status !== 200 || !res.body || Number(res.headers.get('content-length')) > limit) {
      await res.body?.cancel();
      throw Error('来源响应异常或文件超过 4 MB，HTTP ' + res.status);
    }
    let size = 0;
    const chunks = [];
    for await (const chunk of res.body) {
      size += chunk.byteLength;
      if (size > limit) throw Error('下载文件超过 4 MB');
      chunks.push(chunk);
    }
    return Buffer.concat(chunks, size);
  }
  throw Error('跳转过多');
}

// Only the single-frame PNG and bottom-up 32-bit BGRA files pinned by this
// catalogue are supported. Check the raw SHA-256 before entering this decoder.
function unpackIcon(raw) {
  if (raw.length < 22 || raw.readUInt32LE() !== 65536 || raw.readUInt16LE(4) !== 1)
    throw Error('需要单帧 ICO');
  const start = raw.readUInt32LE(18), length = raw.readUInt32LE(14);
  if (start < 22 || start + length !== raw.length) throw Error('ICO 帧范围有误');
  const frame = raw.subarray(start);
  if (isPNG(frame)) return frame;
  const w = raw[6] || 256, h = raw[7] || 256;
  if (length < 40 + w*h*4 || frame.readUInt32LE() !== 40 ||
      frame.readUInt32LE(4) !== w || frame.readUInt32LE(8) !== h*2 ||
      frame.readUInt16LE(12) !== 1 || frame.readUInt16LE(14) !== 32 ||
      frame.readUInt32LE(16) !== 0) throw Error('不支持该 ICO 像素格式');
  const out = new PNG({width:w, height:h});
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const src = 40 + ((h-1-y)*w+x)*4, dst = (y*w+x)*4;
    out.data[dst] = frame[src+2];
    out.data[dst+1] = frame[src+1];
    out.data[dst+2] = frame[src];
    out.data[dst+3] = frame[src+3];
  }
  return PNG.sync.write(out);
}

function verify(bytes, expected) {
  if (bytes.length < 45 || bytes.length > limit || !isPNG(bytes) ||
      digest(bytes) !== expected) throw Error('PNG 格式、大小或 SHA-256 不符');
  if (bytes.toString('ascii',12,16) !== 'IHDR' ||
      [16,20].some(i => bytes.readUInt32BE(i) < 32 || bytes.readUInt32BE(i) > 2048))
    throw Error('PNG 尺寸无效');
  const {data} = PNG.sync.read(bytes, {checkCRC:true});
  if (!data.some((v,i) => i%4 === 3 && v > 64)) throw Error('PNG 内容为空');
}

function readRegular(path) {
  if (!lstatSync(path).isFile()) throw Error('需要普通文件，拒绝符号链接');
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const info = fstatSync(fd);
    if (!info.isFile() || info.size > limit) throw Error('文件类型或大小异常');
    return readFileSync(fd);
  } finally { closeSync(fd); }
}

async function prepare([key, item]) {
  const path = join(folder, key + '.png');
  if (lstatSync(path, {throwIfNoEntry:false})) {
    verify(readRegular(path), item.sha256);
    return false;
  }
  const raw = await download(new URL(item.url));
  if (digest(raw) !== (item.sourceSha256 ?? item.sha256)) throw Error('源文件 SHA-256 不符');
  const bytes = isPNG(raw) ? raw : unpackIcon(raw);
  verify(bytes, item.sha256);
  // Publish only complete, verified files. linkSync never replaces a concurrent
  // writer's destination, including a symlink or an invalid local cache entry.
  const tmp = join(folder, '.' + randomUUID() + '.tmp');
  const fd = openSync(tmp, 'wx');
  try {
    try { writeFileSync(fd, bytes); } finally { closeSync(fd); }
    try { linkSync(tmp, path); }
    catch (error) {
      if (error.code !== 'EEXIST') throw error;
      verify(readRegular(path), item.sha256);
      return false;
    }
  } finally { unlinkSync(tmp); }
  return true;
}

for (const dir of [catalog,folder]) {
  if (!lstatSync(dir).isDirectory()) throw Error('Logo 目录异常，拒绝符号链接');
}
const index = JSON.parse(readRegular(join(folder,'index.json')).toString('utf8'));
if (!index || typeof index !== 'object' || Array.isArray(index)) throw Error('Logo 清单格式错误');
const queue = Object.entries(index);
for (const [key,item] of queue) {
  if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(key) || !isHash(item?.sha256) ||
      (item.sourceSha256 !== undefined && !isHash(item.sourceSha256)) ||
      typeof item.url !== 'string') throw Error('Logo 标识或摘要无效');
  approved(new URL(item.url));
}
let added = 0, existing = 0, failed = 0;
async function worker() {
  while (queue.length) {
    const entry = queue.shift();
    try {
      if (await prepare(entry)) added++;
      else existing++;
    } catch (error) {
      failed++;
      console.error(entry[0], error.message);
    }
  }
}
await Promise.all(Array.from({length:4}, worker));
console.log('Logo 新增 %d 项，已有 %d 项，失败 %d 项', added, existing, failed);
if (failed) process.exitCode = 1;
