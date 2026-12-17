// Market files are part of the image. Runtime loading checks the schema, while
// the CLI also decodes and verifies every asset before the image is built.
import {createHash} from 'node:crypto';
import {lstatSync, mkdirSync, readFileSync, readdirSync, writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {PNG} from 'pngjs';
import {standardFrame} from './catalog-quality.mjs';
import {checkLogos} from './catalog-logos.mjs';

const root = fileURLToPath(new URL('../catalog/', import.meta.url));
// Shared by the Studio market, existing installations and both widget builds.
export const sunThemeOrder = Object.freeze([
  'sun-macos', 'sun-luminous', 'sun-ios4', 'sun-skeuomorphic', 'sun-frosted', 'sun-neumorphic', 'sun-original'
]);
const builtins = new Set([
  ...sunThemeOrder,
  'nas-macos', 'nas-skeuomorphic', 'nas-liquid-rich', 'nas-liquid-fresh', 'nas-luminous'
]);
// Keep legacy imports compatible while the bundled packs cover the full
// registry. The submission minimum is independent of the drawing queue.
const originalRequired = new Set([
  'emby', 'openwrt', 'lucky', 'navidrome', 'jellyfin', 'webdav', 'filebrowser', 'openlist',
  'moviepilot', 'komga', 'fnos', 'deepseek', 'kimi', 'zhihu', '1panel', 'halo', 'quark',
  'baidu', 'bitwarden', 'photoview', 'brave', 'gemini', 'chatgpt', 'github'
]);
// The public minimum is tied to service IDs. Promoting additional services
// must never allow a contributor to remove or demote an existing one.
const standardRequired = [
  ...originalRequired,
  'immich', 'home-assistant', 'qbittorrent', 'plex', 'nextcloud', 'vaultwarden',
  'syncthing', 'audiobookshelf', 'paperless-ngx', 'transmission', 'sonarr', 'radarr',
  'prowlarr', 'seerr', 'docker', 'sun-panel', 'portainer', 'ddns-go',
  'nginx-proxy-manager', 'adguard-home', 'uptime-kuma', '115-drive', 'aliyun-drive', 'synology-dsm'
];
const hashPattern = /^[0-9a-f]{64}$/;
const slug = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const sensitive = /(?:https?:\/\/|@|<|(?:\d{1,3}\.){3}\d{1,3}|sk-[\w-]{10,}|(?:api[ _-]?key|token|password|secret)\s*[:=]|[\x00-\x08\x0B\x0C\x0E-\x1F\x7F])/iu;
const check = (ok, message) => { if (!ok) throw new Error(message); };

export function normalizeKeyword(text) {
  return String(text ?? '').normalize('NFKC').trim().toLowerCase().replace(/[\s._·‐‑–—-]/gu, '');
}

function checkHash(hash) {
  check(typeof hash === 'string' && hashPattern.test(hash), '图标必须使用完整的小写 SHA-256');
}

// Docker ships only immutable 256px WebPs. Keep the upstream PNG IDs in
// the manifest to recognize earlier installs and official project updates.
const mapFile = join(root, 'webp.json');
export const webpCatalog = Boolean(lstatSync(mapFile, {throwIfNoEntry:false}));
const webpMap = new Map(webpCatalog ? Object.entries(readManifest(mapFile)) : []);
const webpIds = new Set(webpMap.values());
for (const [from,to] of webpMap) { checkHash(from); checkHash(to); }
export const assetMime = hash => webpIds.has(hash) ? 'image/webp' : 'image/png';

export function assetPath(hash, edge) {
  checkHash(hash);
  if (webpCatalog) {
    check((edge === undefined || edge === 256) && webpIds.has(hash), '未登记的 WebP 图标');
    return join(root, 'icons256', hash + '.webp');
  }
  const publicFile = join(root, 'icons256', hash + '.png');
  if (edge === 256 || (edge === undefined && lstatSync(publicFile, {throwIfNoEntry:false}))) return publicFile;
  return join(root, 'assets', hash + '.png');
}

function fields(obj, keys, where) {
  check(obj && typeof obj === 'object' && !Array.isArray(obj) &&
    Object.keys(obj).length === keys.length && keys.every(key => Object.hasOwn(obj, key)),
    where + ' 字段不完整或含多余字段，允许 ' + keys.join(', '));
}

function text(value, label, max = 64) {
  check(typeof value === 'string' && value.trim() && value === value.trim() &&
    value.length <= max && !sensitive.test(value) &&
    (label === 'style' || !/[\r\n\t>]/.test(value)),
    label + ' 为空、过长或含疑似隐私信息和特殊字符');
}

function regularFile(path, limit) {
  const info = lstatSync(path);
  check(info.isFile() && info.size > 0 && info.size <= limit, path + ' 必须为指定大小内的普通文件');
  return readFileSync(path);
}

export function assetBytes(hash, edge) {
  const bytes = regularFile(assetPath(hash, edge), 3 * 1024 * 1024);
  check(createHash('sha256').update(bytes).digest('hex') === hash &&
    bytes.length >= 24 && (webpCatalog
      ? bytes.toString('ascii',0,4)==='RIFF' && bytes.toString('ascii',8,12)==='WEBP'
      : bytes.readUInt32BE(16) === edge && bytes.readUInt32BE(20) === edge),
    '市场图片校验失败，请恢复完整安装包');
  return bytes;
}

export function readManifest(path) {
  return JSON.parse(regularFile(path, 2 * 1024 * 1024).toString('utf8'));
}

// Functions are shared by many apps. Keep them out of the unique alias map:
// a functional match is a suggestion, never permission to replace a card.
function functionalTags(key, tags) {
  check(Array.isArray(tags) && tags.length > 0 && tags.length <= 16, key + ' 需要 1–16 个功能标签');
  const seen = new Set();
  for (const tag of tags) {
    text(tag, key + ' 功能标签', 32);
    check(!/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(tag) && !sensitive.test(tag.normalize('NFKC')),
      key + ' 的功能标签含不可见字符或疑似隐私信息');
    const normalized = normalizeKeyword(tag);
    check(/[\p{L}\p{N}]/u.test(normalized) && !seen.has(normalized), key + ' 的功能标签无效或重复');
    seen.add(normalized);
  }
  return [...tags];
}

function requiredApps(registry) {
  const required = [...registry.values()].filter(app => app.required);
  check(required.length >= standardRequired.length, '必备关键词不得少于 ' + standardRequired.length + ' 项');
  for (const key of standardRequired) {
    const app = registry.get(key);
    check(app?.required === true && app.key === key, '必备关键词必须保留 ' + key);
  }
  return required;
}

export function keywords(rows = readManifest(join(root, 'keywords.json'))) {
  check(Array.isArray(rows), '关键词表必须是数组');
  const byKey = new Map(), used = new Map();
  for (const row of rows) {
    fields(row, ['key', 'title', 'aliases', 'required', 'tags'], '关键词');
    const {key, title, aliases, required} = row;
    text(key, 'key');
    check(slug.test(key) && !byKey.has(key), '无效或重复的关键词 ' + key);
    check(Array.isArray(aliases) && aliases.length <= 32 && typeof required === 'boolean', '无效关键词配置 ' + key);
    const names = new Map();
    for (const name of [title, ...aliases, key]) {
      text(name, key + ' 名称');
      const value = normalizeKeyword(name);
      check(value && (!used.has(value) || used.get(value) === key),
        '关键词冲突 ' + name + '，请核对 ' + used.get(value) + ' 和 ' + key);
      used.set(value, key);
      if (!names.has(value)) names.set(value, name);
    }
    names.delete(normalizeKeyword(title));
    byKey.set(key, {key, title, aliases: [...names.values()], required, tags: functionalTags(key, row.tags)});
  }
  requiredApps(byKey);
  return byKey;
}

// The drawing queue is independent of installed artwork and the PR minimum.
export function matchSuggestions(registry = keywords(), rows = readManifest(join(root,'suggestions.json'))) {
  check(Array.isArray(rows), '补图建议必须是数组');
  const used = new Set();
  const plan = rows.map(row => {
    fields(row, ['key','batch','category','description'], '补图建议');
    const {key,batch,category,description}=row;
    check(registry.has(key) && !used.has(key), '未知或重复的补图建议 '+key);
    check(Number.isSafeInteger(batch) && batch >= 0 && batch <= 4, '补图批次无效 '+key);
    text(category, '分类');
    text(description, '补充说明', 300);
    used.add(key);
    return {...registry.get(key),batch,category,description};
  });
  for (const key of registry.keys()) check(used.has(key), '缺少补图建议 ' + key);
  return plan;
}

export function requiredCoverage(icons, registry = keywords()) {
  const present = new Set(icons.map(i => i.key));
  const required = requiredApps(registry);
  const missing = required.filter(app => !present.has(app.key)).map(app => app.key);
  return {total: required.length, covered: required.length - missing.length, missing};
}

// UGREEN filenames do not participate in the SunPanel keyword or submission
// namespace. Reuse tags for shared apps without changing either set of names.
const nasApps = new Map([
  ['docker.easynvr', ['视频监控', '网络录像', '摄像头', 'NVR', 'camera']],
  ['docker.qbittorrent', 'qbittorrent'], ['docker.siyuan', 'siyuan'],
  ['docker_default', 'docker'], ['home-assistantan', 'home-assistant'], ['thundermgr', 'xunlei'],
  ['aiconsole', ['AI助手', '模型管理', '智能服务', 'AI', 'model']],
  ['antivirus', ['病毒查杀', '安全扫描', '恶意软件防护', 'antivirus', 'security']],
  ['appmgr', ['应用管理', '应用中心', '安装', '更新', 'app store', 'packages']],
  ['cameramgr', ['摄像头', '视频监控', '录像管理', 'camera', 'surveillance']],
  ['comic', ['漫画阅读器', '书架', '在线阅读', 'comics', 'manga', 'reader']],
  ['contact', ['通讯录', '联系人', '电话簿', 'contacts', 'address book']],
  ['ctlmgr.index', ['控制面板', '设置首页', '系统管理', 'control panel', 'settings']],
  ['ctlmgr', ['控制面板', '系统设置', '设备管理', 'control panel', 'settings']],
  ['display.desktop', ['桌面设置', '个性化', '外观', '壁纸', 'desktop', 'appearance']],
  ['dlna', ['媒体共享', '局域网', '投屏', '影音串流', 'DLNA', 'streaming']],
  ['downloadmgr', ['下载管理', '下载队列', '文件下载', 'download manager', 'queue']],
  ['ebookmgr', ['电子书阅读器', '书库', '图书管理', 'ebook reader', 'library']],
  ['editor', ['文本编辑器', '文档编辑', '纯文本', 'text editor', 'TXT']],
  ['filemgr.filetrash', ['回收站', '文件恢复', '删除', 'trash', 'restore']],
  ['filemgr.imageviewer', ['图片查看器', '看图', '照片预览', 'image viewer', 'photos']],
  ['filemgr.musicplayer', ['音乐播放器', '音频播放', '听歌', 'music player', 'audio']],
  ['filemgr', ['文件管理', '文件浏览器', '目录', '文件共享', 'file manager', 'folder']],
  ['filemgr.smartfileorg', ['智能整理', '文件管理', '自动分类', 'file organizer', 'automation']],
  ['filemgr.videoplayer', ['视频播放器', '影片播放', '影音', 'video player', 'movie']],
  ['globalsearch', ['搜索', '全局搜索', '文件检索', '应用查找', 'search', 'find']],
  ['helpmgr', ['帮助中心', '使用说明', '指南', 'help', 'guide']],
  ['iscsi', ['网络存储', '块存储', '网络服务', '虚拟磁盘', 'iSCSI', 'storage']],
  ['kvm', ['虚拟机', '虚拟化', '运行环境', 'KVM', 'VM', 'virtualization']],
  ['logmgr', ['日志管理', '系统日志', '事件记录', 'logs', 'events']],
  ['music', ['音乐播放器', '音乐库', '歌曲', '专辑', '歌单', 'music player', 'playlist']],
  ['netdisk', ['网盘', '云盘', '云存储', '文件管理', 'cloud drive', 'storage']],
  ['note', ['笔记', '记录', '便签', 'notes', 'memo']],
  ['office', ['办公套件', '文档', '表格', '演示文稿', 'office', 'document', 'spreadsheet']],
  ['photo', ['相册', '照片管理', '图片浏览', '图库', 'photos', 'album', 'gallery']],
  ['snapshot', ['快照', '存储管理', '数据恢复', 'snapshot', 'restore']],
  ['storagemgr', ['存储管理', '硬盘', '磁盘阵列', '存储池', 'disk', 'storage', 'RAID']],
  ['syncbackup', ['文件同步', '数据备份', '恢复', 'sync', 'backup', 'restore']],
  ['taskmgr', ['任务管理', '进程管理', '资源监控', 'task manager', 'process', 'monitoring']],
  ['thumb', ['缩略图', '图片预览', '缩略图管理', 'thumbnail', 'preview']],
  ['vault', ['保险箱', '私密文件', '加密存储', 'vault', 'encryption']],
  ['versionmgr', ['版本管理', '文件历史', '版本恢复', 'version history', 'restore']],
  ['videomgr', ['视频播放器', '影视库', '电影', '剧集', 'video player', 'media library']],
  ['default', ['默认图标', '通用应用', '应用程序', 'app', 'default']],
  ['firefox', ['浏览器', '网页浏览', '上网', 'browser', 'web']],
  ['kodi', ['视频播放器', '家庭影院', '媒体中心', '音乐', 'media player', 'home theater']],
  ['lobechat', ['AI助手', '大模型', '对话', '智能问答', 'AI', 'LLM', 'chat']]
]);

function nasTags(key, registry) {
  const suffix = key.replace(/^com\.ugreen\./, '');
  const entry = nasApps.get(suffix) ?? suffix;
  return functionalTags(key, Array.isArray(entry) ? entry : registry.get(entry)?.tags);
}

function inspectTheme(theme, registry) {
  fields(theme, ['id', 'platform', 'name', 'author', 'category', 'version', 'builtin', 'style', 'setLayout', 'icons'], '主题');
  const {id, platform, icons} = theme;
  text(id, 'id');
  check(slug.test(id) && ['sun', 'nas'].includes(platform) && id.startsWith(platform + '-'), '主题 ID 与平台不匹配');
  check(theme.builtin === builtins.has(id) && (platform === 'sun' || theme.builtin), '社区市场仅接收非内置 SunPanel 主题');
  for (const label of ['name', 'author', 'category']) text(theme[label], label);
  text(theme.style, 'style', 2000);
  check(Number.isSafeInteger(theme.version) && theme.version >= 1 && theme.setLayout === 1,
    id + ' 版本应为正整数，排版须使用已完成的原图');
  check(Array.isArray(icons) && icons.length > 0, id + ' 图标列表为空');
  const seen = new Set(), masters = new Set(), smalls = new Set();
  const resolved = icons.map(icon => {
    fields(icon, ['key', 'master', 'small'], '图标');
    const {key, master, small} = icon;
    text(key, '应用标识');
    check(!seen.has(key), id + ' 重复图标 ' + key);
    seen.add(key);
    checkHash(master);
    checkHash(small);
    // Original marks are distributed as single 256px assets. Other designs
    // retain the separate source and thumbnail identifiers for private edits.
    if(id==='sun-original')check(master===small,'项目原标只接受 256 像素图标 '+key);
    else check(master !== small, id + ' 大图和小图相同 ' + key);
    if (platform === 'nas') {
      check(/^[a-z0-9][a-z0-9_-]*(?:\.[a-z0-9_-]+)*$/.test(key), '绿联文件标识不合法 ' + key);
      return {...icon, title: key, aliases: [], tags: nasTags(key, registry)};
    }
    const app = registry.get(key);
    check(app, id + ' 未知的应用标识 ' + key);
    if (app.required) {
      check(!masters.has(master) && !smalls.has(small), id + ' 必备应用需各自提供独立的图标 ' + key);
      masters.add(master);
      smalls.add(small);
    }
    return {...icon, title: app.title, aliases: [...app.aliases], tags: functionalTags(key, app.tags)};
  });
  return {...theme, icons: resolved};
}

// Exporting a work in progress is allowed. Packaging and loading always
// go through validateTheme, including extensions to an existing theme.
export function checkDraft(metadata, icons, registry = keywords()) {
  inspectTheme({...metadata, platform:'sun', builtin:false, setLayout:1, icons}, registry);
  return requiredCoverage(icons, registry);
}

export function validateTheme(theme, registry = keywords()) {
  const resolved = inspectTheme(theme, registry);
  if (resolved.platform === 'sun') {
    const {missing} = requiredCoverage(resolved.icons, registry);
    const needed = resolved.builtin && resolved.id!=='sun-original' ? missing.filter(key => originalRequired.has(key)) : missing;
    check(!needed.length, resolved.id + ' 缺少必备图标 ' + needed.join(', '));
  }
  return resolved;
}

function readThemes() {
  const registry = keywords(), names = new Set(), ids = new Set();
  const dir = join(root, 'themes');
  const themes = readdirSync(dir).sort().map(file => {
    const theme = validateTheme(readManifest(join(dir, file)), registry);
    const label = theme.platform + ':' + normalizeKeyword(theme.name);
    check(file === theme.id + '.json', file + ' 文件名和主题 ID 不一致');
    check(!names.has(label), file + ' 同一平台存在重名主题');
    names.add(label);
    ids.add(theme.id);
    return theme;
  });
  for (const id of builtins) check(ids.has(id), '缺少内置主题 ' + id);
  const rank = t => {
    const i = sunThemeOrder.indexOf(t.id);
    return i < 0 ? sunThemeOrder.length : i;
  };
  return themes.sort((a,b) => rank(a) - rank(b));
}

function directoryFiles(dir, optional = false) {
  const info = lstatSync(dir, {throwIfNoEntry:false});
  if (!info && optional) return new Set();
  check(info?.isDirectory(), '主题图稿目录不存在或非普通目录 ' + dir);
  return new Set(readdirSync(dir));
}

// The public set is mandatory. Only the private, pre-existing pair may be
// absent. Never hide a half-missing pair by silently switching resolutions.
export function loadCatalog() {
  const themes = readThemes();
  const local = directoryFiles(join(root, 'assets'), true);
  const published = directoryFiles(join(root, 'icons256'));
  if (webpCatalog) {
    check(!lstatSync(join(root,'assets'), {throwIfNoEntry:false}), '发行包不得包含本地图稿目录');
    const expected = new Set(themes.flatMap(t => t.icons.map(i => i.small)));
    check(expected.size === webpMap.size && published.size === webpIds.size, 'WebP 目录与主题清单不一致');
    for (const {icons} of themes) for (const icon of icons) {
      const id = webpMap.get(icon.small);
      check(id && published.has(id + '.webp'), '缺少 WebP 小图 ' + icon.key);
      icon.sourceSmall = icon.small;
      icon.sourceMaster = icon.master;
      icon.master = icon.small = id;
    }
    return themes;
  }
  for (const {icons} of themes) {
    for (const icon of icons) {
      const small = icon.small + '.png';
      const hasMaster = local.has(icon.master + '.png');
      check(hasMaster === local.has(small), '本地图稿缺少一对尺寸 ' + icon.key);
      check(published.has(small), '缺少公开小图，请运行 node scripts/catalog-sync.mjs ' + icon.key);
      if (!hasMaster) icon.master = icon.small;
    }
  }
  return themes;
}

export function checkPng(bytes, edge, label, checkFrame = false) {
  check(bytes.length >= 57 && bytes.length <= 3 * 1024 * 1024 &&
    bytes.subarray(0, 8).toString('hex') === '89504e470d0a1a0a' &&
    bytes.readUInt32BE(8) === 13 && bytes.toString('latin1', 12, 16) === 'IHDR' &&
    bytes.readUInt32BE(16) === edge && bytes.readUInt32BE(20) === edge &&
    bytes.subarray(24, 29).toString('hex') === '0806000000',
    label + ' 需要 ' + edge + ' × ' + edge + ' 的 8 位 RGBA PNG，最大 3 MiB');
  let end = false, payload = 0;
  for (let i = 33; i < bytes.length;) {
    check(i + 12 <= bytes.length, label + ' PNG 块不完整');
    const len = bytes.readUInt32BE(i), type = bytes.toString('latin1', i + 4, i + 8);
    i += len + 12;
    check(i <= bytes.length && (type === 'IDAT' || type === 'IEND'),
      label + ' 含附加信息或 PNG 块不合法，请无元数据导出');
    if (type === 'IDAT') payload += len;
    if (type === 'IEND') {
      check(i === bytes.length && !len, label + ' PNG 尾部存在多余数据');
      end = true;
    }
  }
  check(end && payload, label + ' PNG 不完整');
  const png = PNG.sync.read(bytes, {checkCRC: true});
  if (checkFrame) check(standardFrame(png), label + ' 请检查图标杂边、主体大小和居中留白');
  const {data} = png;
  let transparent = false, visible = false;
  for (let i = 3; i < data.length && !(transparent && visible); i += 4) {
    // Existing glass icons retain a faint edge glow after downsampling.
    transparent ||= data[i] <= 25;
    visible ||= data[i] >= 128;
  }
  check(transparent && visible, label + ' 应有可见内容与透明背景');
  return createHash('sha256').update(bytes).digest('hex');
}

export function readAsset(path, edge, hash, checkFrame = false) {
  const digest = checkPng(regularFile(path, 3 * 1024 * 1024), edge, path, checkFrame);
  check(!hash || digest === hash, '图标内容与 SHA-256 不符 ' + path);
  return digest;
}

export function checkCatalog({sync = false, publicOnly = false} = {}) {
  check(!sync || !publicOnly, '同步和检查公开包不能同时进行');
  if (webpCatalog) {
    check(!sync, '发行包内不可覆写官方图稿');
    const themes = loadCatalog();
    for (const id of webpIds) assetBytes(id,256);
    return {themes:themes.length, icons:themes.reduce((n,t)=>n+t.icons.length,0),
      assets:webpIds.size, published:webpIds.size, copied:0};
  }
  const suggestions = matchSuggestions();
  if (!sync && !publicOnly) checkLogos(suggestions);
  const themes = readThemes();
  const privateDir = join(root, 'assets'), publicDir = join(root, 'icons256');
  if (publicOnly) check(!lstatSync(privateDir, {throwIfNoEntry:false}), '发布包不得包含本地图稿目录');
  const local = directoryFiles(privateDir, true);
  const published = directoryFiles(publicDir, sync);
  const assets = new Map(), pairs = new Map(), nas = new Set();
  for (const theme of themes) {
    for (const {master, small} of theme.icons) {
      check(!pairs.has(master) || pairs.get(master) === small, '同一原图对应多张小图 ' + master);
      pairs.set(master, small);
      for (const [hash, edge] of master===small ? [[small,256]] : [[master, 640], [small, 256]]) {
        check(!assets.has(hash) || assets.get(hash) === edge, '同一文件不能兼用两种尺寸 ' + hash);
        assets.set(hash, edge);
        if (theme.platform === 'nas') nas.add(hash);
      }
    }
  }
  const smalls = new Set([...pairs.values()].map(hash => hash + '.png'));
  for (const file of published) check(smalls.has(file), '公开目录中存在未登记的小图或其他文件 ' + file);
  for (const [master, small] of pairs) {
    check(local.has(master + '.png') === local.has(small + '.png'), '本地图稿缺少一对尺寸 ' + small);
  }
  for (const file of local) {
    const hash = file.slice(0, -4);
    check(file.endsWith('.png') && assets.has(hash), '未引用的本地图稿 ' + file);
    readAsset(join(privateDir, file), assets.get(hash), hash, nas.has(hash));
  }
  for (const file of published) readAsset(join(publicDir, file), 256, file.slice(0, -4), nas.has(file.slice(0, -4)));
  const pending = [...smalls].filter(file => !published.has(file));
  check(!pending.length || sync, '缺少公开小图，请运行 node scripts/catalog-sync.mjs');
  for (const file of pending) check(local.has(file), '缺少本地 256 图稿 ' + file);
  if (pending.length) mkdirSync(publicDir, {recursive:true});
  for (const file of pending) {
    const bytes = regularFile(join(privateDir, file), 3 * 1024 * 1024);
    check(createHash('sha256').update(bytes).digest('hex') + '.png' === file, '同步前图稿发生变化 ' + file);
    writeFileSync(join(publicDir, file), bytes, {flag:'wx'});
  }
  return {themes: themes.length, icons: themes.reduce((n, t) => n + t.icons.length, 0),
    assets: new Set([...smalls, ...local]).size, published: smalls.size, copied: pending.length};
}

if (import.meta.main || fileURLToPath(import.meta.url) === process.argv[1]) {
  if (process.argv.includes('--required')) {
    for (const app of keywords().values()) if (app.required) console.log(app.key + '\t' + app.title);
  } else {
    const {themes, icons, assets, published} = checkCatalog({publicOnly:process.argv.includes('--public')});
    console.log(`主题检查通过，共 ${themes} 套、${icons} 条图标、${assets} 个独立 ${webpCatalog?"WebP":"PNG"} 文件，其中公开 256 小图 ${published} 张。`);
  }
}
