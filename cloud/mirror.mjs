// Only the owner's data branch can supply default icons. Nothing from the
// submission database is ever copied into this directory.
import {createHash,randomUUID} from 'node:crypto';
import {pipeline} from 'node:stream/promises';
import {createGzip} from 'node:zlib';
import {createWriteStream,existsSync,lstatSync,mkdirSync,readdirSync,readFileSync,renameSync,unlinkSync,writeFileSync} from 'node:fs';
import {dirname,join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {checkPng,sunThemeOrder} from '../scripts/catalog.mjs';
import {canonical} from '../scripts/catalog-market.mjs';
import {validKey} from '../scripts/catalog-binding.mjs';
import {checkedWebp} from '../scripts/catalog-variants.mjs';
import {officialRepo,libraryBranch} from '../scripts/catalog-official.mjs';

const hash=b=>createHash('sha256').update(b).digest('hex');
const hex=s=>typeof s==='string' && /^[0-9a-f]{64}$/.test(s);
const github='https://raw.githubusercontent.com/'+officialRepo+'/'+libraryBranch+'/';
const max=1048576;
const json=relative=>JSON.parse(readFileSync(new URL(relative,import.meta.url)));
const logos=json('../widget/cloud-icons.json');
const baseline=json('../widget/library-index.json');
function check(ok){if(!ok)throw Error('官方图库校验失败，保留上一版')}
function exact(o,shape){
  check(o && typeof o==='object' && !Array.isArray(o) && Object.keys(o).sort().join(' ')===(shape.split(' ').sort().join(' ')));
}
function read(path){
  const stat=lstatSync(path);
  check(stat.isFile() && stat.size>0 && stat.size<=max);
  return readFileSync(path);
}
async function remote(file){
  let r;
  try{
    r=await fetch(github+file,{redirect:'error',signal:AbortSignal.timeout(12000)});
  }catch(error){
    // The raw host can reset connections from this region. Keep the same owner and branch.
    if(error.name!=='TimeoutError' && !['ECONNRESET','ECONNREFUSED','ETIMEDOUT','ENOTFOUND','EAI_AGAIN','UND_ERR_CONNECT_TIMEOUT','UND_ERR_SOCKET'].includes(error.cause?.code))throw error;
    const url='https://api.github.com/repos/'+officialRepo+'/contents/'+file+'?ref='+libraryBranch;
    r=await fetch(url,{headers:{accept:'application/vnd.github.raw+json','user-agent':'Icon-themes-mirror'},redirect:'error',signal:AbortSignal.timeout(18000)});
  }
  check(r.ok);
  const chunks=[];
  let size=0;
  for await(const part of r.body){
    size+=part.length;
    check(size<=max);
    chunks.push(part);
  }
  return Buffer.concat(chunks);
}
function validate(p,key){
  exact(p,'schema key title aliases tags icons');
  check(p.key===key && p.schema===1 && Array.isArray(p.aliases) && p.aliases.length<=32 &&
    Array.isArray(p.tags) && p.tags.length>0 && p.tags.length<=16);
  for(const s of [p.title,...p.aliases,...p.tags])
    check(typeof s==='string' && s.trim()===s && s.length && s.length<=64 && !/[\p{C}<>]/u.test(s));
  check(p.icons && Object.keys(p.icons).length);
  for(const [slug,items] of Object.entries(p.icons)){
    check(sunThemeOrder.includes(slug) && Array.isArray(items) && items.length>0 && items.length<=8);
    const seen=new Set();
    for(const [i,item] of items.entries()){
      exact(item,'id image preview');
      check(hex(item.id) && !seen.has(item.id));
      seen.add(item.id);
      const image=checkedWebp(item.image,256);
      checkedWebp(item.preview,64);
      if(i)check(hash(image)===item.id);
    }
  }
}
function save(path,text,immutable=true){
  const b=Buffer.from(text);
  check(b.length<=max);
  if(existsSync(path)){
    if(read(path).equals(b))return;
    check(!immutable);
  }
  mkdirSync(dirname(path),{recursive:true});
  const temp=path+'.'+randomUUID();
  writeFileSync(temp,b,{flag:'wx',mode:0o640});
  renameSync(temp,path);
}
// Offer small hash-addressed parts for hosts with a response limit or an
// interrupted download. The normal first install needs just one archive.
async function snapshot(dir,{version,projects}){
  const full=join(dir,'full'),parts=[];
  const overhead=Buffer.byteLength(canonical({schema:1,projects:[]}));
  let size=overhead,group=[];
  function flush(){
    if(!group.length)return;
    const body=canonical({schema:1,projects:group});
    check(Buffer.byteLength(body)===size && size<=max);
    const sha256=hash(body);
    save(join(full,sha256+'.json'),body);
    parts.push({sha256,keys:group.map(p=>p.key)});
    group=[];
    size=overhead;
  }
  // Additions should not shift the boundaries of the original library.
  const base=Object.keys(baseline.projects).sort();
  const extra=Object.keys(projects).filter(k=>!Object.hasOwn(baseline.projects,k)).sort();
  check(base.length+extra.length===Object.keys(projects).length);
  for(const key of [...base,...extra]){
    const digest=projects[key];
    check(hex(digest));
    const data=read(join(dir,'projects',digest+'.json'));
    const project=JSON.parse(data);
    check(project.key===key && hash(data)===digest && canonical(project)===data.toString('utf8'));
    if(size+data.length+1>960*1024)flush();
    size+=data.length+(group.length?1:0);
    group.push(project);
  }
  flush();
  const folder=join(full,String(version));
  save(join(folder,'manifest.json'),canonical({schema:1,version,parts}));
  // Precompress once during mirroring. Stream one canonical project at a
  // time so a background refresh fits in the small service's memory limit.
  function* documents(){
    yield '{"projects":[';
    let first=true;
    for(const {keys} of parts)for(const key of keys){
      const data=read(join(dir,'projects',projects[key]+'.json'));
      check(hash(data)===projects[key]);
      if(!first)yield ',';
      yield data;
      first=false;
    }
    yield '],"schema":1,"version":'+version+'}';
  }
  const destination=join(folder,'library.json.gz'),temp=destination+'.'+randomUUID();
  try{
    await pipeline(documents(),createGzip({level:3}),createWriteStream(temp,{flags:'wx',mode:0o640}));
    renameSync(temp,destination);
  }finally{
    if(existsSync(temp))unlinkSync(temp);
  }
}
// Only generated archives expire. Keep the current and previous downloads,
// all small parts, manifests and the immutable project files.
function pruneArchives(dir,version){
  const full=join(dir,'full');
  const older=readdirSync(full,{withFileTypes:true}).filter(d=>d.isDirectory() &&
    /^[1-9][0-9]{0,9}$/.test(d.name) && Number(d.name)<version).sort((a,b)=>Number(b.name)-Number(a.name));
  for(const item of older.slice(1)){
    const folder=join(full,item.name),file=join(folder,'library.json.gz');
    if(!lstatSync(file,{throwIfNoEntry:false})?.isFile())continue;
    const manifest=JSON.parse(read(join(folder,'manifest.json')));
    if(manifest.schema===1 && manifest.version===Number(item.name) && Array.isArray(manifest.parts))unlinkSync(file);
  }
}
export async function mirror({dir,source=remote}){
  save(join(dir,'previous-alternatives.json'),readFileSync(new URL('../widget/src/previous-alternatives.json',import.meta.url)));
  const index=JSON.parse(await source('index.json'));
  exact(index,'schema version projects');
  check(index.schema===1 && Number.isSafeInteger(index.version) && index.version>=1 && index.version<1e9);
  // Three revisions of original project artwork augment the upstream release.
  const version=index.version+3,projectList=Object.entries(index.projects);
  const current=join(dir,'index.json');
  const previous=existsSync(current)?JSON.parse(read(current)):null;
  const old=previous??baseline;
  check(projectList.length<=2048 && Object.keys(old.projects).every(k=>Object.hasOwn(index.projects,k)));
  if(previous && version<=previous.version){
    // Backfill an existing mirror when installing this version of the service.
    check(Number.isSafeInteger(previous.version) && previous.version>0);
    const folder=join(dir,'full',String(previous.version));
    if(!existsSync(join(folder,'manifest.json')) || !existsSync(join(folder,'library.json.gz')))
      await snapshot(dir,previous);
    return {version:previous.version,changed:false};
  }
  const previews=new Map(sunThemeOrder.map(slug=>[slug,{}]));
  const projects={};
  let size=0;
  for(const [key,id] of projectList){
    check(validKey(key) && !Object.hasOwn(Object.prototype,key) && hex(id));
    const path='projects/'+id+'.json',local=join(dir,path);
    const project=JSON.parse(existsSync(local)?read(local):await source(path));
    check(hash(canonical(project))===id);
    validate(project,key);
    const logo=logos[key];
    if(logo && !project.icons['sun-original']){
      project.icons['sun-original']=[logo];
      validate(project,key);
    }
    const content=canonical(project);
    size+=Buffer.byteLength(content);
    check(size<=max*48);
    const digest=hash(content);
    projects[key]=digest;
    save(join(dir,'projects',digest+'.json'),content);
    const prior=previous?.projects[key];
    const oldIcons=prior && prior!==digest?JSON.parse(read(join(dir,'projects',prior+'.json'))).icons:null;
    const {title,tags,aliases}=project;
    for(const [slug,[pic]] of Object.entries(project.icons)){
      previews.get(slug)[key]={title,tags,aliases,id:pic.id,preview:pic.preview};
      // The original release already supplies every baseline master. Studio
      // needs a lossless PNG only when a primary drawing actually changes.
      const extra=logo && pic.id===logo.id;
      if(prior===digest || oldIcons?.[slug]?.[0]?.id===pic.id || (!extra && id===baseline.projects[key]))continue;
      const pngPath='icons256/'+pic.id+'.png',file=join(dir,pngPath);
      const png=extra?readFileSync(new URL('./art/'+key+'.png',import.meta.url)):
        existsSync(file)?read(file):await source(pngPath);
      check(png.length<=393216 && checkPng(png,256,key,true)===pic.id);
      save(file,png);
    }
  }
  for(const [theme,icons] of previews){
    check(Object.keys(icons).length>=50);
    save(join(dir,'previews',String(version),theme+'.json'),canonical({schema:1,version,theme,icons}));
  }
  await snapshot(dir,{version,projects});
  // Commit last. Old readers can finish using their immutable URLs.
  save(current,canonical({schema:1,version,projects}),false);
  try{pruneArchives(dir,version)}catch{console.warn('上版全量包暂未清理')}
  return {version,changed:true,projects:projectList.length,size};
}
if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href){
  const [dir,src]=process.argv.slice(2);
  if(!dir)throw Error('请指定官方图库目录');
  console.log(await mirror({dir:resolve(dir),source:src?file=>read(join(src,file)):remote}));
}
