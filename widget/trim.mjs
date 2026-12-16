// Rebuild a single tile from an isolated, transparent source. The public build
// consumes the results, so it never requires an artist's original files.
import sharp from 'sharp';
import {PNG} from 'pngjs';
import {readFileSync,writeFileSync} from 'node:fs';
import {previousIos4} from '../scripts/catalog-ios4.mjs';

const clamp = n => Math.round(Math.min(255,Math.max(0,n)));
const plates = new Set(['sun-macos','sun-neumorphic','sun-luminous',
  'nas-macos','nas-liquid-fresh','nas-liquid-rich','nas-luminous']);

// Never apply the high-opacity artwork threshold to original brand marks.
// A real logo may be translucent throughout and can contain detached lettering.
function measure(data,width,height,original) {
  let solid=0,matte=0;
  for(let i=3;i<data.length;i+=4) {
    if(data[i]>=215)solid++;
    else if(data[i]>=2)matte++;
  }
  const level=original ? 40 : matte>solid*.12 ? 230 : 186;
  const xs=new Uint32Array(width),ys=new Uint32Array(height);
  for(let i=3,y=0;y<height;y++)for(let x=0;x<width;x++,i+=4) {
    if(data[i]>=level){xs[x]++;ys[y]++}
    // Remove exterior haze in source coordinates. Downsampling the transparent
    // result with premultiplied alpha then produces its own antialiased edge.
    if(!original)data[i]=clamp(255*(data[i]-2*level+246)/(492-2*level));
  }
  const seen=n=>n>=(original?1:3);
  const left=xs.findIndex(seen),top=ys.findIndex(seen);
  if(left<0 || top<0)throw Error('源图中没有可辨认的主体');
  return {left,top,width:xs.findLastIndex(seen)-left+1,height:ys.findLastIndex(seen)-top+1};
}

function round(data,edge,radius,fill) {
  const mid=edge/2,offset=mid-radius;
  for(let y=0,i=3;y<edge;y++)for(let x=0;x<edge;x++,i+=4) {
    const dx=Math.max(0,Math.abs(x+.5-mid)-offset),dy=Math.max(0,Math.abs(y+.5-mid)-offset);
    const coverage=clamp(255*(radius+.5-Math.sqrt(dx*dx+dy*dy)));
    data[i]=fill ? coverage : Math.min(data[i],coverage);
  }
}

export async function trimSource(bytes,{theme,key,alternate=false}) {
  const {data,info}=await sharp(bytes,{limitInputPixels:4096**2}).ensureAlpha().toColourspace('srgb').raw().toBuffer({resolveWithObject:true});
  const {width,height}=info;
  const original=theme==='sun-original',ring=theme==='sun-frosted' && key==='qinglong';
  const fixed=theme==='sun-ios4' && !alternate && previousIos4.has(key);
  const tile=plates.has(theme);
  const seal=ring?Buffer.from(data):null;
  const rect=measure(data,width,height,original);
  // Translucent lighting can cover the entire plate, including the design.
  // Use the measured outline for the opaque face, keeping the original RGB.
  const greenTile=theme==='sun-macos' && key==='gitea';
  if(greenTile)for(let i=3;i<data.length;i+=4)data[i]=255;
  if(ring) {
    // The glass seal has an engraved transparent centre and a circular rim.
    const diameter=Math.floor(Math.min(rect.width,rect.height)*.933);
    rect.left+=Math.round((rect.width-diameter)/2);
    rect.top+=Math.round((rect.height-diameter)/2);
    rect.width=rect.height=diameter;
    for(let i=3;i<data.length;i+=4)data[i]=seal[i];
  }
  if(tile || fixed) {
    // Exclude the last partial source pixel before fitting the tile face.
    rect.left++;rect.top++;rect.width-=2;rect.height-=2;
  }
  return async size=>{
    if(![256,640].includes(size))throw Error('只支持 256 或 640 像素');
    const edge=size*15/16,inset=(size-edge)/2;
    const raw={width,height,channels:4};
    const crop=await sharp(data,{raw}).extract(rect)
      .resize(edge,edge,{fit:tile||fixed?'fill':'contain',background:'#00000000'}).raw().toBuffer();
    if(tile || fixed || ring)round(crop,edge,edge*(ring ? .5 : fixed ? .22 : theme==='sun-neumorphic' ? .29 : .27),fixed || greenTile);
    const canvas=Buffer.alloc(size*size*4);
    for(let y=0;y<edge;y++){
      const start=y*edge*4;
      crop.copy(canvas,4*((inset+y)*size+inset),start,start+edge*4);
    }
    for(let i=3;i<canvas.length;i+=4) {
      if(!original&&canvas[i]<9)canvas[i]=0;
      if(!original&&canvas[i]>246)canvas[i]=255;
      if(!canvas[i])canvas[i-3]=canvas[i-2]=canvas[i-1]=0;
    }
    return PNG.sync.write({width:size,height:size,data:canvas},{deflateLevel:7,filterType:4});
  };
}

if(import.meta.main) {
  const [theme,key,input,output,mode]=process.argv.slice(2);
  if(!/^(sun-(macos|neumorphic|luminous|ios4|frosted|skeuomorphic|original)|nas-(macos|liquid-fresh|liquid-rich|luminous|skeuomorphic))$/.test(theme)||!input||!output)
    throw Error('node widget/trim.mjs sun-macos gitea source.png output.png [alternate]');
  const make=await trimSource(readFileSync(input),{theme,key,alternate:mode==='alternate'});
  writeFileSync(output,await make(256),{flag:'wx'});
}
