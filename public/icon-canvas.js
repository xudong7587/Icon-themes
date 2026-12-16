'use strict';
// Fit four straight sides and four curved corners before cutting a rounded app tile.
// Work on the whole sheet: a tile can extend past the nominal one-third boundary.
function roundedTileBounds(data,index){
 const unit=192,width=unit*3,origin=index*unit;
 function pixel(x,y){
  x=Math.round(x)+origin;y=Math.round(y);
  if(x<0||x>=width||y<0||y>=unit)return [0,0,0,0];
  const i=(y*width+x)*4,a=data[i+3]/255;
  return [data[i]*a,data[i+1]*a,data[i+2]*a,255*a];
 }
 function edge(x,y,nx,ny){
  const a=pixel(x-nx,y-ny),b=pixel(x+nx,y+ny);
  return Math.max(...a.map((v,i)=>Math.abs(v-b[i])));
 }
 function side(vertical,far){
  let best=0,pos=0;
  const crossesCell=vertical&&(far?index<2:index>0);
  for(let inset=crossesCell?-7:0;inset<33;inset++){
   const v=far?unit-1-inset:inset,values=[];
   for(let t=54;t<=138;t+=4)values.push(vertical?edge(v,t,1,0):edge(t,v,0,1));
   values.sort((a,b)=>a-b);const score=values[7];
   if(score>best){best=score;pos=v}
  }
  return {pos,score:best};
 }
 const sides=[side(true,false),side(false,false),side(true,true),side(false,true)];
 if(sides.some(s=>s.score<9))return null;
 const [l,t,r,b]=sides.map(s=>s.pos);
 if(Math.abs((r-l)-(b-t))>15)return null;
 const radii=[];
 for(const [cx,cy,dx,dy] of [[l,t,1,1],[r,t,-1,1],[r,b,-1,-1],[l,b,1,-1]]){
  let best=0,radius=0;
  for(let rad=16;rad<=56;rad++){
   const values=[];
   for(let angle=15;angle<=75;angle+=5){
    const c=Math.cos(angle*Math.PI/180),s=Math.sin(angle*Math.PI/180);
    values.push(edge(cx+dx*rad*(1-c),cy+dy*rad*(1-s),dx*c,dy*s));
   }
   values.sort((a,b)=>a-b);const score=values[4];
   if(score>best){best=score;radius=rad}
  }
  if(best<9)return null;
  radii.push(radius);
 }
 if(Math.max(...radii)-Math.min(...radii)>13)return null;
 return {l:l+origin+.5,t:t+.5,r:r+origin+.5,b:b+.5,radii};
}

async function sheetChoices(src){
 const sheet=new Image();sheet.src=src;await sheet.decode();
 const width=sheet.width/3,height=sheet.height;
 let samples;
 if(typeof studioExactCandidates==='undefined'&&/^\/(sun|nas)-draft\//.test(src)){
  const probe=el('canvas');probe.width=576;probe.height=192;
  const ctx=probe.getContext('2d');ctx.drawImage(sheet,0,0,576,192);samples=ctx.getImageData(0,0,576,192).data;
 }
 return Array.from({length:3},(_,index)=>{
  const canvas=el('canvas');canvas.width=iconSize;canvas.height=iconSize;
  const left=index*width;
  const ctx=canvas.getContext('2d'),tile=samples&&roundedTileBounds(samples,index);
  if(tile){
   const w=tile.r-tile.l,h=tile.b-tile.t,scale=iconSize/Math.max(w,h);
   const x=(iconSize-w*scale)/2,y=(iconSize-h*scale)/2;
   ctx.beginPath();ctx.roundRect(x,y,w*scale,h*scale,tile.radii.map(r=>r*scale));ctx.clip();
   ctx.imageSmoothingQuality='high';
   ctx.drawImage(sheet,tile.l*width/192,tile.t*height/192,w*width/192,h*height/192,x,y,w*scale,h*scale);
  }else ctx.drawImage(sheet,left,0,width,height,0,0,iconSize,iconSize);
  canvas.style.cssText='display:block;width:100%;height:auto;border-radius:inherit';
  return canvas;
 });
}

// Ignore disconnected crop fragments when measuring the visible silhouette.
function cleanIconPixels(data,width,height){
 const count=width*height,labels=new Int32Array(count),queue=new Int32Array(count),parts=[];
 const alpha=i=>data[4*i+3];
 let solid=0,visible=0,peak=0;
 for(let i=0;i<count;i++){
  const a=alpha(i);
  if(a>=230)solid++;
  if(a>=128)visible++;
  peak=Math.max(peak,a);
 }
 if(peak<32)throw Error('图标没有可见主体');
 // Only suppress a translucent exterior on predominantly opaque artwork.
 // Flood from outside so enclosed glass, shading and engraved details survive.
 if(solid>visible*.7&&solid>count*.02){
  let end=0;
  function add(i){if(!labels[i]&&alpha(i)<246){labels[i]=1;queue[end++]=i}}
  for(let x=0;x<width;x++){add(x);add(count-width+x)}
  for(let i=0;i<count;i+=width){add(i);add(i+width-1)}
  for(let j=0;j<end;j++){
   const i=queue[j],x=i%width;
   data[4*i+3]=Math.max(0,Math.round((alpha(i)-186)*246/60));
   if(x)add(i-1);if(x<width-1)add(i+1);
   if(i>=width)add(i-width);if(i<count-width)add(i+width);
  }
  labels.fill(0);
 }
 const level=Math.min(48,peak);
 for(let i=0;i<count;i++){
  if(labels[i]||alpha(i)<level)continue;
  const id=parts.length+1;let n=1,x0=width,x1=0,y0=height,y1=0;queue[0]=i;labels[i]=id;
  for(let j=0;j<n;j++){
   const k=queue[j],x=k%width,y=Math.floor(k/width);
   x0=Math.min(x0,x);x1=Math.max(x1,x);y0=Math.min(y0,y);y1=Math.max(y1,y);
   for(let yy=Math.max(0,y-1);yy<=Math.min(height-1,y+1);yy++)for(let xx=Math.max(0,x-1);xx<=Math.min(width-1,x+1);xx++){
    const next=yy*width+xx;if(!labels[next]&&alpha(next)>=level){labels[next]=id;queue[n++]=next}
   }
  }
  parts.push({id,n,x0,x1,y0,y1});
 }
 if(!parts.length)throw Error('图标没有可见主体');
 const main=parts.reduce((a,b)=>a.n>b.n?a:b),kept=new Set();
 let left=width,right=0,top=height,bottom=0;
 for(const p of parts){
  const gap=Math.max(0,main.x0-p.x1,p.x0-main.x1,main.y0-p.y1,p.y0-main.y1);
  const edge=p.x0<3||p.y0<3||p.x1>=width-3||p.y1>=height-3;
  const sliver=Math.min(p.x1-p.x0+1,p.y1-p.y0+1)<Math.max(2,width*.012);
  if(p!==main&&p.n<main.n*.1&&(p.n<6||(gap>3&&sliver)||(gap>5&&edge&&p.n<main.n*.02)))continue;
  kept.add(p.id);left=Math.min(left,p.x0);right=Math.max(right,p.x1);top=Math.min(top,p.y0);bottom=Math.max(bottom,p.y1);
 }
 // Remove faint remnants too. Keep a narrow antialiasing fringe only
 // where a retained component actually touches it.
 for(let i=0;i<count;i++){
  if(!alpha(i)||kept.has(labels[i]))continue;
  if(!labels[i]){
   const x=i%width;
   if((x&&kept.has(labels[i-1]))||(x<width-1&&kept.has(labels[i+1]))||
      kept.has(labels[i-width])||kept.has(labels[i+width]))continue;
  }
  data[i*4+3]=0;
 }
 return {left,right,top,bottom};
}
// The server applies the same edge cleanup to selected matching candidates.
if(typeof module==='object')module.exports={cleanIconPixels};
