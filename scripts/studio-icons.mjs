// Compile browser assets from the actual masthead. Reuse the widget's pinned
// build dependency, so the production server needs no renderer or browser.
import {createRequire} from 'node:module';
import {readFileSync,writeFileSync} from 'node:fs';
import assert from 'node:assert/strict';

const sharp=createRequire(new URL('../widget/package.json',import.meta.url))('sharp');
const asset=name=>new URL('../public/'+name,import.meta.url);
const read=name=>readFileSync(asset(name),'utf8');
const defaults=read('studio.css').match(/html\[data-color=blue\]\[data-theme=light\] \.studio\{([^}]+)\}/)[1];
const colors=new Map(defaults.split(';').map(pair=>pair.split(':')));
const mark=read('studio.html').match(/<svg class="emblem" (.*?)<\/svg>/s)[0];
const svg=mark.replace('class="emblem"','xmlns="http://www.w3.org/2000/svg"').replace(' aria-hidden="true"','')
  .replace(/var\((--[\w-]+)\)/g,(_,key)=>{
    const color=colors.get(key);
    assert.match(color,/^#[0-9a-f]{6}$/i);
    return color;
  })+'\n';
writeFileSync(asset('studio-icon.svg'),svg);
const render=size=>sharp(Buffer.from(svg),{density:Math.ceil(72*size/48)}).resize(size,size).png().toBuffer();
for(const size of [180,192,512]){
  const name=size===180?'apple-touch-icon.png':'studio-icon-'+size+'.png';
  writeFileSync(asset(name),await render(size));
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
writeFileSync(asset('favicon.ico'),Buffer.concat([header,...frames]));
