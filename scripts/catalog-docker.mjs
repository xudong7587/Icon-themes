// The build stage can read public PNG thumbnails, never private masters.
// Only this output directory is copied into the final image.
import {createHash} from 'node:crypto';
import {mkdirSync, writeFileSync} from 'node:fs';
import {join} from 'node:path';
import sharp from 'sharp';
import {assetBytes, checkCatalog, loadCatalog, readManifest, webpCatalog} from './catalog.mjs';
import {studioThumbnail} from './catalog-frame.mjs';
import {standardFrame} from './catalog-quality.mjs';
import {logoBytes} from './catalog-logos.mjs';
import {checkedWebp} from './catalog-variants.mjs';

const target=process.argv[2], verify=target==='--verify';
if(!target || webpCatalog!==verify)throw Error('请指定新的 WebP 输出目录，或在发行包内使用 --verify');
if(verify)checkCatalog({publicOnly:true});
const ids=new Set(loadCatalog().flatMap(t=>t.icons.map(i=>i.small)));
const hashes=new Map(),written=new Set();
if(!verify){
  mkdirSync(target);
  mkdirSync(join(target,'icons256'));
}
let size=0;
const entries=[...ids];
for(let i=0;i<entries.length;i+=4){
  const batch=await Promise.all(entries.slice(i,i+4).map(async id=>{
    const input=assetBytes(id,256);
    const bytes=verify?input:await sharp(studioThumbnail(id,input),{limitInputPixels:256*256,failOn:'error'})
      .webp({quality:88,alphaQuality:100,effort:4}).toBuffer();
    checkedWebp(bytes.toString('base64'),256);
    if(verify){
      const {data,info}=await sharp(bytes,{limitInputPixels:256*256,failOn:'error'}).ensureAlpha().raw().toBuffer({resolveWithObject:true});
      if(!standardFrame({...info,data}))throw Error('默认图标留白、居中或边缘检查未通过 '+id);
    }
    return {id,bytes,hash:createHash('sha256').update(bytes).digest('hex')};
  }));
  for(const {id,bytes,hash} of batch){
    hashes.set(id,hash);
    if(written.has(hash))continue;
    written.add(hash);
    size+=bytes.length;
    if(!verify)writeFileSync(join(target,'icons256',hash+'.webp'),bytes,{flag:'wx'});
  }
}
if(!verify)writeFileSync(join(target,'webp.json'),JSON.stringify(Object.fromEntries(hashes)),{flag:'wx'});
console.log('Docker default artwork',JSON.stringify({source:ids.size,webp:written.size,bytes:size}));

// Optional reference logos are a separate cache. Only package registered,
// digest-checked files, never the local high-resolution PNGs or stray files.
const logos=readManifest(new URL('../catalog/logos/index.json',import.meta.url));
if(!verify)mkdirSync(join(target,'logos'));
for(const [key,entry] of Object.entries(logos)){
  const input=logoBytes(key,entry.sha256);
  if(!input)continue;
  const bytes=verify?input:await sharp(input,{limitInputPixels:2048*2048,failOn:'error'})
    .resize(256,256,{fit:'contain',background:'#00000000'})
    .webp({quality:90,alphaQuality:100,effort:4}).toBuffer();
  checkedWebp(bytes.toString('base64'),256);
  if(!verify){
    entry.format='webp';
    entry.sha256=createHash('sha256').update(bytes).digest('hex');
    writeFileSync(join(target,'logos',key+'.webp'),bytes,{flag:'wx'});
  }
}
if(!verify)writeFileSync(join(target,'logos','index.json'),JSON.stringify(logos),{flag:'wx'});
