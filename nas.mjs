import fs from 'node:fs';
import path from 'node:path';
import {createHash,randomUUID} from 'node:crypto';
import {PNG} from 'pngjs';

const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
const sizes=['','min','normal','max'];
export function resized(bytes,width,height){
 const image=PNG.sync.read(bytes);
 const out=new PNG({width,height});
 // Area average in premultiplied alpha to preserve soft transparent edges.
 for(let y=0;y<height;y++)for(let x=0;x<width;x++){
  const x0=x*image.width/width,x1=(x+1)*image.width/width;
  const y0=y*image.height/height,y1=(y+1)*image.height/height;
  let a=0,r=0,g=0,b=0;
  for(let sy=Math.floor(y0);sy<Math.ceil(y1);sy++)for(let sx=Math.floor(x0);sx<Math.ceil(x1);sx++){
   const i=4*(sy*image.width+sx),w=(Math.min(x1,sx+1)-Math.max(x0,sx))*(Math.min(y1,sy+1)-Math.max(y0,sy))*image.data[i+3];
   a+=w;r+=w*image.data[i];g+=w*image.data[i+1];b+=w*image.data[i+2];
  }
  const j=4*(y*width+x);if(a){out.data[j]=Math.round(r/a);out.data[j+1]=Math.round(g/a);out.data[j+2]=Math.round(b/a);out.data[j+3]=Math.round(a/((x1-x0)*(y1-y0)))}
 }
 return PNG.sync.write(out);
}
export function nasAdapter(root,data){
 root=fs.existsSync(root)?fs.realpathSync(root):path.resolve(root);
 const settings=path.join(data,'nas.json'),backup=process.env.NAS_BACKUPS||path.join(data,'nas-originals');
 const read=()=>fs.existsSync(settings)?JSON.parse(fs.readFileSync(settings)):{enabled:false,applied:{}};
 function originalFile(file){
  const saved=path.join(backup,path.relative(root,file));
  return fs.existsSync(saved)?saved:file;
 }
 function scan(cfg=read()){
  if(!cfg.enabled)return [];
  if(!fs.existsSync(root))throw Error('请重新挂载绿联图标目录');
  const entries=new Map();
  for(const size of sizes){
   const dir=path.join(root,size);if(!fs.existsSync(dir))continue;
   if(fs.realpathSync(dir)!==dir)throw Error('图标目录包含符号链接');
   for(const f of fs.readdirSync(dir,{withFileTypes:true})){
    if(!f.isFile()||!f.name.endsWith('.png'))continue;
    if(!entries.has(f.name))entries.set(f.name,[]);
    entries.get(f.name).push(path.join(dir,f.name));
   }
  }
  // Use first-write backups for identity: two independent icons can share theme artwork.
  function originalDigest(file){
   return hash(fs.readFileSync(originalFile(file)));
  }
  for(const [name,files] of entries){
   const full='com.ugreen.'+name,other=entries.get(full);
   if(other&&!cfg.applied[name]&&originalDigest(files[0])===originalDigest(other[0])){other.push(...files);entries.delete(name)}
  }
  return [...entries].map(([name,files])=>({mac:name,name:name.slice(0,-4),files,bytes:fs.readFileSync(files[0])}));
 }
 function write(cfg){fs.writeFileSync(settings+'.tmp',JSON.stringify(cfg),{mode:0o600});fs.renameSync(settings+'.tmp',settings)}
 let applying=false;
 async function applyMany(changes,onProgress){
  if(applying)throw Error('已有图标正在应用，请稍后再试');
  const cfg=read(),catalog=new Map(scan().map(d=>[d.mac,d])),staged=[],done=[];
  applying=true;
  try{
   const changed=[];let prepared=0;
   for(const c of changes){
    const item=catalog.get(c.ref);if(!item)throw Error('目标图标已变更，请刷新列表');
    let different=false;const variants=new Map();
    for(const file of item.files){
     const original=fs.readFileSync(file),w=original.readUInt32BE(16),h=original.readUInt32BE(20);
     if(!w||!h||w>1024||h>1024)throw Error('图标尺寸异常');
     const exact=c.smallBytes&&w===256&&h===256&&c.smallBytes.readUInt32BE(16)===256&&c.smallBytes.readUInt32BE(20)===256;
     const key=w+'x'+h;
     if(!variants.has(key))variants.set(key,exact?c.smallBytes:resized(c.bytes,w,h));
     const after=variants.get(key),digest=hash(after);
     if(file===item.files[0])cfg.applied[c.ref]={digest,id:c.id};
     if(original.equals(after))continue;
     different=true;
     const saved=path.join(backup,path.relative(root,file));fs.mkdirSync(path.dirname(saved),{recursive:true});
     if(!fs.existsSync(saved))fs.copyFileSync(file,saved,fs.constants.COPYFILE_EXCL);
     const tmp=file+'.'+randomUUID()+'.tmp',mode=fs.statSync(file).mode;
     fs.writeFileSync(tmp,after,{mode});fs.chmodSync(tmp,mode);staged.push({file,tmp,original,mode});
    }
    if(different)changed.push(c.ref);
    onProgress?.(++prepared);
    await new Promise(resolve=>setImmediate(resolve));
   }
   for(const row of staged){fs.renameSync(row.tmp,row.file);done.push(row)}
   write(cfg);return changed;
  }catch(error){for(const row of done.reverse()){fs.writeFileSync(row.tmp,row.original,{mode:row.mode});fs.renameSync(row.tmp,row.file)}throw error}
  finally{applying=false;for(const row of staged)fs.rmSync(row.tmp,{force:true})}
 }
 return {scope:'nas',applyMany,devices(withOriginals=false){
   const cfg=read();
   return scan(cfg).map(d=>{
    const applied=cfg.applied[d.mac]?.digest===hash(d.bytes)?cfg.applied[d.mac].id:undefined;
    if(!withOriginals)return {...d,applied};
    const original=originalFile(d.files[0]);
    // A missing backup of an already replaced file is not a device original.
    const originalBytes=original!==d.files[0]?fs.readFileSync(original):!applied?d.bytes:null;
    return {...d,applied,originalBytes};
   });
  },
  settings(){
   const info={enabled:read().enabled,path:root,mounted:fs.existsSync(root),count:0};
   try{info.count=scan().length}catch{info.error='无法读取绿联目录，请检查挂载、权限和符号链接，或停用该目录'}
   return info;
  },
  configure(enabled){if(enabled&&!fs.existsSync(root))throw Error('请先挂载绿联图标目录，再启用');if(applying)throw Error('正在应用主题，请稍后再试');const next={...read(),enabled:enabled===true};scan(next);write(next);return this.settings()}};
}
