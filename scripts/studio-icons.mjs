// public/studio-icon.svg is the single master for the website and installed app.
import {createHash} from 'node:crypto';
import {chmodSync,readFileSync,writeFileSync} from 'node:fs';
import assert from 'node:assert/strict';
import sharp from 'sharp';

const asset=name=>new URL('../public/'+name,import.meta.url);
const read=name=>readFileSync(asset(name),'utf8');
// Docker serves these files as the unprivileged node user, even if the
// maintainer regenerated them from a shell with a restrictive umask.
function writeAsset(name,bytes){
  const path=asset(name);
  writeFileSync(path,bytes);
  chmodSync(path,0o644);
}
const svg=read('studio-icon.svg');
const revision=createHash('sha256').update(svg).digest('hex').slice(0,12);
const raster=source=>sharp(Buffer.from(source),{density:216}).resize(512,512).png().toBuffer();
const master=await raster(svg);
const render=size=>sharp(master).resize(size,size).png().toBuffer();

// Let the OS apply its own mask. Extend just the four background gradients
// into the corners and omit the rounded outer highlight, keeping the mark intact.
const square=svg.replace(/<rect width="512" height="512" rx="150" /g,'<rect width="512" height="512" ')
  .replace(/<rect [^>]*stroke="url\(#gloss\)"[^>]*\/>/,'');
const maskable=await raster(square);
assert.ok((await sharp(maskable).stats()).isOpaque,'Maskable icon needs a full-bleed background');
writeAsset('studio-icon-maskable-512.png',maskable);
writeAsset('studio-icon-512.png',master);
writeAsset('studio-icon-192.png',await render(192));
writeAsset('apple-touch-icon.png',await render(180));

// Chrome compares the icon URLs in the manifest before downloading new artwork.
for(const name of ['studio.html','signin.html','widget.html','widget-connect.html','manifest.webmanifest']){
  const text=read(name);
  const next=text.replace(/\/(studio-icon\.svg|studio-icon-(?:maskable-)?(?:192|512)\.png|favicon\.ico|apple-touch-icon\.png)(?:\?v=[0-9a-f]+)?(?=")/g,
    (_,file)=>'/'+file+'?v='+revision);
  if(next!==text)writeAsset(name,next);
}

// A multi-resolution ICO stores a directory followed by the individual PNGs.
const sizes=[16,32,48];
const frames=await Promise.all(sizes.map(render));
const header=Buffer.alloc(6+16*sizes.length);
header.writeUInt16LE(1,2);
header.writeUInt16LE(sizes.length,4);
let offset=header.length;
frames.forEach((frame,i)=>{
  const pos=6+16*i;
  header[pos]=header[pos+1]=sizes[i];
  header.writeUInt16LE(1,pos+4);
  header.writeUInt16LE(32,pos+6);
  header.writeUInt32LE(frame.length,pos+8);
  header.writeUInt32LE(offset,pos+12);
  offset+=frame.length;
});
writeAsset('favicon.ico',Buffer.concat([header,...frames]));
