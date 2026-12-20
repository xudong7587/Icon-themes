import {createHash} from 'node:crypto';
import {lstatSync,readFileSync,readdirSync} from 'node:fs';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {readManifest,sunThemeOrder} from './catalog.mjs';
import {canonical} from './catalog-market.mjs';
import {validKey} from './catalog-binding.mjs';

const root=fileURLToPath(new URL('../widget/',import.meta.url));
const idPattern=/^[a-f0-9]{64}$/;
const digest=bytes=>createHash('sha256').update(bytes).digest('hex');
function check(ok,message='内置备选图校验失败'){
  if(!ok)throw Error(message);
}

// Check the complete static WebP container synchronously, including the
// dimensions of the underlying bitstream. No metadata or animation chunks.
export function checkedWebp(base64,edge,height=edge){
  check(typeof base64==='string' && base64.length<=(edge===64?32768:393216),'WebP 超过大小限制');
  const b=Buffer.from(base64,'base64');
  const fail='仅接受无元数据的 '+edge+' 像素静态 WebP';
  check(b.toString('base64')===base64 && b.length>=24 && b.toString('latin1',0,4)==='RIFF' &&
    b.readUInt32LE(4)===b.length-8 && b.toString('latin1',8,12)==='WEBP',fail);
  let chunks='';
  for(let i=12;i<b.length;){
    check(i+8<=b.length,fail);
    const type=b.toString('latin1',i,i+4),len=b.readUInt32LE(i+4);
    i+=8;
    check(i+len+(len&1)<=b.length,fail);
    if(type==='VP8X')check(len===10 && b.readUInt32LE(i)===16 &&
      b.readUIntLE(i+4,3)+1===edge && b.readUIntLE(i+7,3)+1===height,fail);
    else if(type==='VP8 ')check(len>=10 && b.readUIntLE(i+3,3)===0x2a019d &&
      b.readUInt16LE(i+6)===edge && b.readUInt16LE(i+8)===height,fail);
    else if(type==='VP8L')check(len>=5 && b[i]===0x2f &&
      (b.readUInt32LE(i+1)&0xfffffff)===(edge-1)+(height-1)*16384,fail);
    else check(type==='ALPH' && len>0,fail);
    chunks+=type;
    i+=len+(len&1);
  }
  check(['VP8XALPHVP8 ','VP8 ','VP8L'].includes(chunks),fail);
  return b;
}

// Build a fixed allowlist from the public widget files. The first image of
// each project is Studio's default, never an alternate. No local drafts or
// full-resolution images belong in this index.
let index;
function load(){
  if(index)return index;
  const themes=new Map(sunThemeOrder.map(slug=>[slug,new Map()]));
  const files=new Map();
  function add(slug,key,ids){
    const rows=themes.get(slug);
    check(rows && validKey(key) && Array.isArray(ids) && ids.length<=7 &&
      ids.every(id=>typeof id==='string' && idPattern.test(id)) && new Set(ids).size===ids.length);
    const prior=rows.get(key);
    check(!prior || prior.join()===ids.join());
    rows.set(key,ids);
  }
  for(const [slug,rows] of Object.entries(readManifest(join(root,'alternatives.json')))){
    for(const [key,ids] of Object.entries(rows)){
      add(slug,key,ids);
      for(const id of ids)files.set(id,null);
    }
  }
  const library=join(root,'library'),catalog=readManifest(join(root,'library-index.json'));
  check(lstatSync(library).isDirectory() && lstatSync(join(root,'alternatives')).isDirectory());
  for(const name of readdirSync(library)){
    if(name.startsWith('._') || !name.endsWith('.json'))continue;
    const project=readManifest(join(library,name));
    check(catalog.schema===1 && project.schema===1 && name===project.key+'.json' &&
      Object.hasOwn(catalog.projects,project.key) && digest(canonical(project))===catalog.projects[project.key]);
    for(const [slug,pictures] of Object.entries(project.icons)){
      check(Array.isArray(pictures) && pictures.length>0);
      const alts=pictures.slice(1);
      add(slug,project.key,alts.map(pic=>pic.id));
      for(const {id,image} of alts){
        const bytes=checkedWebp(image,256);
        check(digest(bytes)===id);
        files.set(id,bytes);
      }
    }
  }
  return index={themes,files};
}

// The caller resolves the sole installation receipt and unambiguous item
// keys in the current database. Display names and row positions can change.
export function publishedVariants(slug,items,icons,dynamicLookup){
  const out={};
  if(!sunThemeOrder.includes(slug))return out;
  const rows=load().themes.get(slug);
  for(const {id,key} of items){
    if(!key || !Object.hasOwn(icons,id))continue;
    const alternatives=dynamicLookup?.(slug,key)??rows.get(key);
    if(alternatives?.length)out[id]=alternatives;
  }
  return out;
}

export function publishedVariant(id){
  if(typeof id!=='string' || !idPattern.test(id))return;
  const {files}=load();
  if(!files.has(id))return;
  const embedded=files.get(id);
  if(embedded)return embedded;
  const file=join(root,'alternatives',id+'.webp');
  const stat=lstatSync(file);
  check(stat.isFile() && stat.size>0 && stat.size<=294912);
  const bytes=readFileSync(file);
  check(digest(bytes)===id);
  return checkedWebp(bytes.toString('base64'),256);
}

if(import.meta.main || fileURLToPath(import.meta.url)===process.argv[1]){
  const {files}=load();
  for(const id of files.keys())publishedVariant(id);
  console.log('已校验 '+files.size+' 张独立的 256 像素备选图');
}
