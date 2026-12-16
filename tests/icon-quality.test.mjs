import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {PNG} from 'pngjs';
import {sunPanel} from '../sunpanel.mjs';

// A small off-centre L, a faint square matte, a stray edge and a speck
// inside the L's bounding box. Cropping to its bounds alone leaves debris.
function upload(channel,vertical=false){
  const png=new PNG({width:128,height:128,fill:true});
  function paint(x,y,alpha){
    const i=(y*128+x)*4;
    png.data[i+channel]=255;
    png.data[i+3]=alpha;
  }
  if(channel!==undefined){
    const [w,h]=vertical?[36,72]:[72,36];
    for(let y=4;y<124;y++)for(let x=4;x<124;x++)paint(x,y,9);
    for(let y=0;y<h;y++)for(let x=0;x<w;x++)if(x<12||y>=h-12)paint(x+18,y+27,255);
    for(let y=6;y<17;y++)paint(1,y,200);
    paint(18+w-5,32,255);
  }
  return 'data:image/png;base64,'+PNG.sync.write(png).toString('base64');
}

function checkPair(studio,master,channel,vertical=false){
  const small=studio.smallFor(master);
  assert.ok(small);
  for(const [image,size,edge] of [[master,640,600],[small,256,240]]){
    const {width,height,data}=PNG.sync.read(studio.picture(image).bytes);
    assert.deepEqual([width,height],[size,size]);
    const [w,h]=vertical?[edge/2,edge]:[edge,edge/2];
    const left=(size-w)/2,top=(size-h)/2;
    let x0=size,y0=size,x1=-1,y1=-1;
    for(let y=0;y<size;y++)for(let x=0;x<size;x++){
      if(!data[4*(y*size+x)+3])continue;
      x0=Math.min(x0,x);x1=Math.max(x1,x);
      y0=Math.min(y0,y);y1=Math.max(y1,y);
      if(x>=size/2&&y<size/2)assert.fail(`${size}px 右上空白区仍有残片或蒙层 (${x},${y})`);
    }
    assert.deepEqual([x0,y0,x1+1,y1+1],[left,top,left+w,top+h]);
    for(const [x,y] of [[left+3,top+3],[left+w-4,top+h-4]]){
      const i=4*(y*size+x);
      assert.equal(data[i+channel],255);
      assert.equal(data[i+3],255);
    }
  }
  return small;
}

for(const nas of [false,true])test((nas?'绿联':'SunPanel')+' 保存、编辑和另存时清理图标，重复保存不重切，拒绝全透明图',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'studio-icon-quality-'));
  const studio=sunPanel(dir,null,nas?{scope:'nas',devices:()=>[]}:null);
  t.after(()=>{studio.close();rmSync(dir,{recursive:true,force:true})});
  const {action}=studio;
  const {items}=await action('list',{});
  const item=items[0].id;
  const stage=async png=>(await action('stageIcon',{png})).image;
  const open=theme=>action('openTheme',{theme});
  const selected=Object.fromEntries(items.map(i=>[i.id,i.master]));
  selected[item]=await stage(upload(0));
  const params={name:'图标检查',style:'保持原色',complete:true,setLayout:1};
  const {id}=await action('save',{...params,selected,version:null});
  const saved=await open(id), small=checkPair(studio,saved.icons[item],0);
  const overwrite={...params,confirmOverwrite:true,version:saved.version};
  await action('save',{...overwrite,selected:saved.icons});
  const again=await open(id);
  assert.deepEqual(again.icons,saved.icons);
  assert.equal(studio.smallFor(again.icons[item]),small);
  await assert.rejects(async()=>action('save',{
    ...overwrite,version:again.version,selected:{...again.icons,[item]:await stage(upload())}
  }));
  assert.deepEqual(await open(id),again);
  assert.equal(studio.smallFor(again.icons[item]),small);

  const change=(op,theme,source,image,name=source.name)=>action(op,{
    theme,version:source.version,name,style:source.style,setLayout:1,
    rows:{[item]:{image}}
  });
  await change('editTheme',id,again,await stage(upload(1,true)));
  const edited=await open(id), editedSmall=checkPair(studio,edited.icons[item],1,true);
  await change('editTheme',id,edited,edited.icons[item]);
  const unchanged=await open(id);
  assert.deepEqual(unchanged.icons,edited.icons);
  assert.equal(studio.smallFor(unchanged.icons[item]),editedSmall);

  const copy=await change('copyTheme',id,unchanged,await stage(upload(2)),'独立副本');
  checkPair(studio,(await open(copy.id)).icons[item],2);
  assert.deepEqual(await open(id),unchanged);
  await assert.rejects(async()=>change('editTheme',id,unchanged,await stage(upload())));
  assert.deepEqual(await open(id),unchanged);
  assert.equal(studio.smallFor(unchanged.icons[item]),editedSmall);
});
