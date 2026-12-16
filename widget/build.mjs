import {build} from 'vite';
import AdmZip from 'adm-zip';
import {readFileSync, readdirSync, mkdirSync, chmodSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {resolve} from 'node:path';
import {appConfig} from './config/app.config.js';
import {components} from './config/components.config.js';
import sharp from 'sharp';
import {assetBytes, loadCatalog, keywords} from '../scripts/catalog.mjs';
import {indexURL} from '../scripts/catalog-market.mjs';
import {previousBuiltins,earlierBuiltins} from '../scripts/catalog-previous.mjs';

const apiVersion = JSON.parse(readFileSync('node_modules/@sun-panel/micro-app/package.json')).version;
const repo=process.env.MARKET_REPO || '';
if(repo)indexURL(repo);
// An optional shortcut for a private deployment. It never configures the
// iframe, makes a request or changes the user's selected theme source.
const shortcut=[process.env.WIDGET_PANEL_ORIGIN,process.env.WIDGET_STUDIO_ORIGIN];
if(shortcut.some(Boolean)){
  if(!shortcut.every(value=>{
    if(!value)return false;
    const url=new URL(value);
    return url.protocol==='https:' && url.origin===value;
  }) || shortcut[0]===shortcut[1])throw Error('导航页与工作室须分别指定不同的 HTTPS 来源');
}
// Account sharing is opt-in for private installations. Public builds never
// request a data node or transmit a directory grant.
const share=process.env.WIDGET_ACCOUNT_CATALOG==='1';
const destination=process.env.WIDGET_OUTPUT || (repo?'packages/online':'packages');
mkdirSync(destination, {recursive: true});
// Package only SunPanel artwork. Never include the prompts, private Studio
// configuration, admin session, or any copy of the NAS asset catalog.
// The offline package also needs the full vocabulary. A missing application
// may be described by a known name even if its drawing isn't in this theme.
const registry=[...keywords()];
const assets = new Map();
const bundled = loadCatalog().filter(t=>t.platform==='sun' && t.builtin).map(t=>({
  id:t.id, name:t.name, author:t.author, category:t.category,
  items:t.icons.map(({key,title,aliases,small}) => {
    const file='icons/'+small+'.webp';
    assets.set(file, small);
    const previous=[previousBuiltins[t.id]?.icons[key]?.[1],earlierBuiltins[t.id]?.get(key)?.[1]]
      .filter(hash=>hash && hash!==small);
    return {key,name:title,aliases,file,previous:previous.length?previous:undefined};
  })
}));
const queue=[...assets];
// Only the native picker uses these pre-encoded files. Keep a single primary
// item per service for the gallery, automatic matching and preview preloads.
const alternatives=JSON.parse(readFileSync('alternatives.json','utf8'));
// Look up the previous WebP by the revised asset hash at build time.
// Reordering alternatives later must never redirect a saved choice.
const previous=JSON.parse(readFileSync('src/previous-alternatives.json','utf8'));
for(const [id,old] of Object.entries(previous)){
  if(!/^[a-f0-9]{64}$/.test(id) || typeof old!=='string' || !/^[a-f0-9]{64}$/.test(old) || id===old)
    throw Error('备选图历史摘要无效');
}
const files=new Set(readdirSync('alternatives',{withFileTypes:true}).map(entry=>{
  if(!entry.isFile())throw Error('备选图目录只能包含普通文件');
  return entry.name;
}));
for(const [slug,rows] of Object.entries(alternatives)){
  const theme=bundled.find(t=>t.id===slug);
  if(!theme || slug==='sun-original')throw Error('未知的备选图主题 '+slug);
  for(const [key,ids] of Object.entries(rows)){
    const item=theme.items.find(i=>i.key===key);
    if(!item || !Array.isArray(ids) || !ids.length || new Set(ids).size!==ids.length)
      throw Error('备选图项目无效或重复 '+slug+'/'+key);
    const prior=ids.map(id=>previous[id] || null);
    const known=prior.filter(Boolean);
    if(known.length){
      if(new Set([...ids,...known]).size!==ids.length+known.length)throw Error('备选图历史摘要冲突 '+slug+'/'+key);
      item.previousAlternatives=prior;
    }
    item.alternatives=ids.map(id=>{
      if(typeof id!=='string' || !/^[a-f0-9]{64}$/.test(id))throw Error('备选图标识无效');
      const file='icons/'+id+'.webp';
      if(!assets.has(file)){
        const data=readFileSync('alternatives/'+id+'.webp');
        if(createHash('sha256').update(data).digest('hex')!==id)throw Error('备选图摘要不符 '+id);
        assets.set(file,data);
        files.delete(id+'.webp');
      }
      return file;
    });
  }
}
if(files.size)throw Error('备选图目录有未登记的文件 '+[...files][0]);
await Promise.all(Array.from({length:4}, async()=>{
  while(queue.length){
    const [name,id]=queue.pop(),bytes=assetBytes(id,256);
    assets.set(name, await sharp(bytes).webp({quality:57,alphaQuality:100,effort:4}).toBuffer());
  }
}));
for (const dock of [false, true]) {
  const manifest = {...appConfig(dock,repo,share), apiVersion, components};
  const {output} = await build({
    configFile: false, publicDir: false,
    resolve: {alias: {'@launcher': resolve(dock ? 'src/dock.js' : 'src/card.js')}},
    define: {__ACCOUNT_CATALOG__:String(share),__DOCK__: String(dock),__LOCAL_THEMES__:JSON.stringify(bundled),
      __STUDIO_SHORTCUT__:JSON.stringify(shortcut[0]?shortcut:null),
      __MARKET_REPO__:JSON.stringify(repo),__MARKET_KEYS__:JSON.stringify(registry)},
    build: {
      write: false, target: 'es2020',
      lib: {entry: 'src/main.js', formats: ['es'], fileName: () => 'main.js'}
    }
  }).then(([result]) => result);
  if (output.length !== 1 || output[0].type !== 'chunk' || output[0].imports.length) throw Error('插件必须为独立入口');
  // Audit the final bundle, including bundled dependencies, for both launchers.
  if (/\b(?:indexedDB|localStorage|sessionStorage|caches|openDatabase)\b/i.test(output[0].code))
    throw Error('微应用存储必须使用 Sun-Panel 官方接口');
  const zip = new AdmZip();
  const add = (name, data) => {
    const entry = zip.addFile(name, Buffer.from(data));
    entry.header.time = new Date(2026, 0, 1);
  };
  add('app.json', JSON.stringify(manifest, null, 2));
  add('main.js', output[0].code);
  add('icon.png', readFileSync('icon.png'));
  for (const [name,data] of assets) add(name,data);
  add('LICENSE.txt', readFileSync('../LICENSE'));
  add('sun-panel-LICENSE.txt', readFileSync('node_modules/@sun-panel/micro-app/TYPES_LICENSE.md'));
  add('lit-LICENSE.txt', readFileSync('node_modules/lit/LICENSE'));
  const file = destination+'/' + manifest.microAppId + '-' + manifest.version + '.zip';
  zip.writeZip(file);
  chmodSync(file, 0o644);
  console.log(file);
}
