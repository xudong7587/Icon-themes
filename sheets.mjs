import fs from 'node:fs';
import path from 'node:path';
import {PNG} from 'pngjs';

export function candidateSheets(root){
 const dir=path.join(root,'生成候选');fs.mkdirSync(dir,{recursive:true});
 function files(id){if(!/^[a-f0-9]{32}$/.test(id))throw Error('无效候选');return [1,2,3].map(i=>path.join(dir,id+'-'+i+'.png'))}
 return {
  size(id){return files(id).reduce((n,f)=>n+fs.statSync(f).size,0)},
  remove(id){for(const f of files(id))fs.rmSync(f,{force:true})},
  choice(id,index){
   if(![0,1,2].includes(index))throw Error('无效候选序号');
   const file=files(id)[index];
   if(!fs.existsSync(file))throw Error('候选文件缺失，请重新生成');
   return fs.readFileSync(file);
  },
  save(id,bytes){
   const src=PNG.sync.read(bytes),targets=files(id);
   try{
    for(const [i,f] of targets.entries()){
     const left=Math.round(i*src.width/3),right=Math.round((i+1)*src.width/3),width=right-left;
     const out=new PNG({width,height:src.height});
     PNG.bitblt(src,out,left,0,width,src.height,0,0);
     fs.writeFileSync(f+'.tmp',PNG.sync.write(out),{mode:0o640});
    }
    for(const f of targets)fs.renameSync(f+'.tmp',f);
   }finally{for(const f of targets)fs.rmSync(f+'.tmp',{force:true})}
  },
  read(id){
   const targets=files(id);if(!targets.every(f=>fs.existsSync(f)))return;
   const parts=targets.map(f=>PNG.sync.read(fs.readFileSync(f)));
   const out=new PNG({width:parts.reduce((s,p)=>s+p.width,0),height:parts[0].height});let x=0;
   for(const p of parts){PNG.bitblt(p,out,0,0,p.width,p.height,x,0);x+=p.width}
   return PNG.sync.write(out);
  }
 };
}
