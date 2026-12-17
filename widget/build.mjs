import {coreCatalog} from './core.mjs';
import {createHash} from 'node:crypto';
import {canonical} from '../scripts/catalog-market.mjs';
import {build} from 'vite';
import AdmZip from 'adm-zip';
import {readFileSync, mkdirSync, chmodSync, statSync} from 'node:fs';
import {resolve} from 'node:path';
import {appConfig} from './config/app.config.js';
import {components} from './config/components.config.js';
import sharp from 'sharp';
import {assetBytes, keywords} from '../scripts/catalog.mjs';
import {officialRepo} from '../scripts/catalog-official.mjs';
import {previousBuiltins,earlierBuiltins} from '../scripts/catalog-previous.mjs';

const apiVersion = JSON.parse(readFileSync('node_modules/@sun-panel/micro-app/package.json')).version;
const repo=process.argv.includes('--offline')?'':officialRepo;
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
const destination=process.env.WIDGET_OUTPUT || (repo?'packages/online':'packages');
mkdirSync(destination, {recursive: true});
// Package only SunPanel artwork. Never include the prompts, private Studio
// configuration, admin session, or any copy of the NAS asset catalog.
// The offline package also needs the full vocabulary. A missing application
// may be described by a known name even if its drawing isn't in this theme.
const registry=[...keywords()];
const historyHash=createHash('sha256').update(canonical(JSON.parse(readFileSync('src/previous-alternatives.json')))).digest('hex');
const assets = new Map();
const bundled = coreCatalog().map(t=>({
  id:t.id, name:t.name, author:t.author, category:t.category,
  items:t.icons.map(({key,title,aliases,small}) => {
    const file='icons/'+small+'.webp';
    assets.set(file,small);
    const previous=[previousBuiltins[t.id]?.icons[key]?.[1],earlierBuiltins[t.id]?.get(key)?.[1]]
      .filter(hash=>hash && hash!==small);
    return {key,name:title,aliases,file,previous:previous.length?previous:undefined};
  })
}));
const queue=[...assets];
const badge=await sharp('icon.png').png({palette:true,quality:95,effort:8}).toBuffer();
await Promise.all(Array.from({length:4}, async()=>{
  while(queue.length){
    const [name,id]=queue.pop(),bytes=assetBytes(id,256);
    assets.set(name, await sharp(bytes).webp({quality:57,alphaQuality:100,effort:4}).toBuffer());
  }
}));
for (const dock of [false, true]) {
  const manifest = {...appConfig(dock,repo), apiVersion, components};
  const {output} = await build({
    configFile: false, publicDir: false,
    resolve: {alias: {'@launcher': resolve(dock ? 'src/dock.js' : 'src/card.js')}},
    define: {__WIDGET_VERSION__:JSON.stringify(manifest.version),__DOCK__: String(dock),__HISTORY_DIGEST__:JSON.stringify(historyHash),__LOCAL_THEMES__:JSON.stringify(bundled),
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
  add('icon.png',badge);
  for (const [name,data] of assets) add(name,data);
  add('LICENSE.txt', readFileSync('../LICENSE'));
  add('sun-panel-LICENSE.txt', readFileSync('node_modules/@sun-panel/micro-app/TYPES_LICENSE.md'));
  add('lit-LICENSE.txt', readFileSync('node_modules/lit/LICENSE'));
  const file = destination+'/' + manifest.microAppId + '-' + manifest.version + '.zip';
  zip.writeZip(file);
  chmodSync(file, 0o644);
  const size=statSync(file).size;
  if(size>=2_000_000)throw Error(file+' 超出微应用大小限制 '+size);
  console.log(file,size);
}
