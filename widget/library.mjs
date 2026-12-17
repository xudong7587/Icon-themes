// The library branch contains only small, content-addressed projects. This
// tool never contacts a network, writes Git refs, or reads Studio profiles.
import {createHash,randomUUID} from 'node:crypto';
import {existsSync,lstatSync,mkdirSync,readdirSync,readFileSync,renameSync,unlinkSync,writeFileSync} from 'node:fs';
import {dirname,join,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import AdmZip from 'adm-zip';
import sharp from 'sharp';
import {PNG} from 'pngjs';
import {assetBytes,checkPng,keywords,loadCatalog,sunThemeOrder} from '../scripts/catalog.mjs';
import {canonical} from '../scripts/catalog-market.mjs';
import {checkedWebp} from '../scripts/catalog-variants.mjs';
import {standardFrame} from '../scripts/catalog-quality.mjs';
import {trimSource} from './trim.mjs';

const here=dirname(fileURLToPath(import.meta.url));
const digest=bytes=>createHash('sha256').update(bytes).digest('hex');
const hex=/^[a-f0-9]{64}$/;
const limit=1024*1024;
function check(ok,msg){if(!ok)throw Error(msg)}
function fields(row,names){
  check(row && typeof row==='object' && !Array.isArray(row) &&
    Object.keys(row).length===names.length && names.every(n=>Object.hasOwn(row,n)),
    '只允许以下字段且不可缺少 '+names.join('、'));
}
function read(path,max=limit){
  const stat=lstatSync(path);
  check(stat.isFile() && stat.size>0 && stat.size<=max,'文件不存在、不是普通文件或过大 '+path);
  return readFileSync(path);
}
function validKey(key){
  return typeof key==='string' && key.length<=64 && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(key) &&
    !Object.hasOwn(Object.prototype,key);
}
function details({key,title,aliases,tags}){
  check(validKey(key),'应用标识应为小写字母、数字和连字符');
  check(Array.isArray(aliases) && aliases.length<=32 && Array.isArray(tags) && tags.length && tags.length<=16,'别名最多 32 条，标签至少 1 条且最多 16 条');
  for(const [list,max] of [[[key,title,...aliases],64],[tags,32]])for(const s of list){
    check(typeof s==='string' && s.trim()===s && s.length>0 && s.length<=max &&
      !/[\p{C}<>@\\:=?#%]|\/\/|(?:\d{1,3}\.){3}\d{1,3}|github_pat_|gh[pousr]_|sk-[\w-]{10,}|(?:api[ _-]?key|password|secret|token)\s+\S{12,}/iu.test(s.normalize('NFKC')),
      '请检查名称、别名、标签长度，请勿使用地址、密钥、隐形字符或个人信息');
  }
  return {key,title,aliases,tags};
}
function verify(p){
  fields(p,['schema','key','title','aliases','tags','icons']);
  details(p);
  check(p.schema===1 && p.icons && Object.keys(p.icons).length && Buffer.byteLength(canonical(p))<limit,'项目包为空、版本不兼容或过大');
  for(const [theme,pics] of Object.entries(p.icons)){
    check(sunThemeOrder.includes(theme) && Array.isArray(pics) && pics.length && pics.length<=8,'每套 SunPanel 主题应有 1 至 8 张图');
    const ids=new Set(),images=new Set();
    for(const [i,pic] of pics.entries()){
      fields(pic,['id','image','preview']);
      const webp=checkedWebp(pic.image,256);
      checkedWebp(pic.preview,64);
      check(typeof pic.id==='string' && hex.test(pic.id) && (!i || digest(webp)===pic.id) &&
        !ids.has(pic.id) && !images.has(pic.image),'图像重复或摘要错误 '+p.key+'/'+theme);
      ids.add(pic.id);images.add(pic.image);
    }
  }
  return p;
}
function bundledProjects(){
  const dir=join(here,'library');
  return readdirSync(dir).sort().map(name=>{
    const p=verify(JSON.parse(read(join(dir,name))));
    check(name===p.key+'.json','项目文件名与标识不一致 '+name);
    return p;
  });
}

// Called by build.mjs after converting the original PNGs to WebP.
export function addProjects(bundled,assets,registry){
  const projects=bundledProjects();
  const known=new Map(registry);
  for(const p of projects){
    const app=known.get(p.key);
    if(app)check(canonical(details(app))===canonical(details(p)),'项目与工作室关键词不一致 '+p.key);
    else registry.push([p.key,{...details(p),required:false}]);
    for(const [theme,pics] of Object.entries(p.icons)){
      const t=bundled.find(row=>row.id===theme);
      check(t,'未知的主题 '+theme);
      const item=t.items.find(row=>row.key===p.key);
      if(item)check(item.file==='icons/'+pics[0].id+'.webp' && assets.has(item.file),
        '正选与工作室 PNG 摘要不一致 '+theme+'/'+p.key);
      const [file,...alternatives]=pics.map(({id,image})=>{
        const path='icons/'+id+'.webp',bytes=Buffer.from(image,'base64');
        check(!assets.has(path) || bytes.equals(assets.get(path)),'重复图像标识 '+id);
        assets.set(path,bytes);
        return path;
      });
      if(item){
        if(item.alternatives)check(canonical(item.alternatives)===canonical(alternatives),'同一项目的备选不一致 '+p.key);
        item.alternatives=alternatives;
      }else t.items.push({key:p.key,name:p.title,aliases:p.aliases,file,alternatives});
    }
  }
  keywords(registry.map(([,row])=>row));
}

function checkNames(projects){
  keywords(projects.map(p=>({...details(p),required:baseline.get(p.key)?.required ?? false})));
}
const baseline=keywords();

async function picture(id,bytes){
  const image=bytes.toString('base64');
  checkedWebp(image,256);
  const thumb=await sharp(bytes).resize(64,64).webp({quality:70,alphaQuality:100,effort:4}).toBuffer();
  return {id,image,preview:thumb.toString('base64')};
}
function directory(path){
  check(lstatSync(path).isDirectory(),'目录无效或指向符号链接 '+path);
}
function publish(dir,index,projects,primaries=new Map()){
  // Never mutate an old project file. Cached indexes still reference it.
  const out=join(dir,'projects');
  if(!existsSync(out))mkdirSync(out);
  directory(out);
  const changed={};
  for(const p of projects){
    const body=canonical(verify(p)),id=digest(body);
    if(index.projects[p.key]!==id)changed[p.key]={id,body};
  }
  if(!Object.keys(changed).length){console.log('项目未变，保留版本',index.version);return}
  check(index.version<Number.MAX_SAFE_INTEGER,'版本号已达上限');
  const path=join(dir,'index.json'),temp=path+'.'+randomUUID()+'.tmp';
  const next={schema:1,version:index.version+1,projects:{...index.projects}};
  const writes=new Map();
  for(const [key,{id,body}] of Object.entries(changed)){
    const file=join(out,id+'.json');
    if(existsSync(file))check(read(file).toString().trim()===body,'项目摘要与文件不符 '+id);
    else writes.set(file,body+'\n');
    next.projects[key]=id;
  }
  const json=canonical(next);
  check(Object.keys(next.projects).length<=1000 && Buffer.byteLength(json)<=limit,'项目总数或索引过大');
  // Studio consumes the approved PNG, not a lossy WebP decoded as PNG.
  // Check all paths before writing. A stale file must never replace the
  // original digest or leave the index pointing at an incomplete project.
  if(primaries.size){
    const folder=join(dir,'icons256');
    if(!existsSync(folder))mkdirSync(folder);
    directory(folder);
    for(const [id,bytes] of primaries){
      check(checkPng(bytes,256,id,true)===id,'正选 PNG 与图标摘要不符');
      const file=join(folder,id+'.png');
      if(existsSync(file))check(read(file).equals(bytes),'已有正选 PNG 与摘要不符 '+id);
      else writes.set(file,bytes);
    }
  }
  for(const [file,data] of writes)writeFileSync(file,data,{flag:'wx'});
  try{
    writeFileSync(temp,json+'\n',{flag:'wx'});
    renameSync(temp,path);
  }finally{if(existsSync(temp))unlinkSync(temp)}
  console.log('图库版本',next.version,'项目',Object.keys(next.projects).length,'变更',Object.keys(changed).length);
}

// Read the exact WebP bytes that users already have. PNG digests identify
// primary choices, whereas alternative IDs are the WebP digests themselves.
async function seed(dir,archive){
  check(readdirSync(dir).every(f=>f==='.git'||f==='.icon-library.lock'),'初始化需要空目录，更新单个项目请用 put');
  const zip=new AdmZip(read(archive,64*limit));
  const app=zip.getEntry('app.json');
  check(app && app.header.size<=65536 && JSON.parse(app.getData()).microAppId==='sunny-icon-themes','请选择标准版 ZIP');
  const {version}=JSON.parse(app.getData());
  const slim=/^1\.(?:[89]|[1-9]\d+)\./.test(version);
  const macOnly=/^1\.8\.[01]$/.test(version);
  const entries=zip.getEntries().filter(e=>e.entryName.startsWith('icons/'));
  const files=new Map(entries.map(e=>[e.entryName,e]));
  check(files.size===entries.length,'ZIP 图标文件名重复');
  const projects=new Map([...baseline].map(([key,row])=>[key,{schema:1,...details(row),icons:{}}]));
  const alternatives=JSON.parse(read(join(here,'alternatives.json'),4*limit));
  const extras=bundledProjects();
  const extensions=new Map(extras.map(p=>[p.key,p]));
  const images=new Map(),pending=[];
  for(const theme of loadCatalog().filter(t=>t.platform==='sun' && t.builtin)){
    for(const {key,small} of theme.icons){
      const extra=extensions.get(key)?.icons[theme.id];
      if(extra){
        check(extra[0].id===small,'正选与工作室 PNG 摘要不一致 '+theme.id+'/'+key);
        const prior=alternatives[theme.id]?.[key];
        if(prior)check(canonical(prior)===canonical(extra.slice(1).map(p=>p.id)),'同一项目的备选不一致 '+key);
        pending.push(async()=>{
          const primary=await sharp(assetBytes(small,256)).webp({quality:57,alphaQuality:100,effort:4}).toBuffer();
          check(primary.toString('base64')===extra[0].image,'图库与工作室正选内容不一致 '+theme.id+'/'+key);
        });
        continue;
      }
      const pics=projects.get(key).icons[theme.id]=[];
      for(const id of [small,...(alternatives[theme.id]?.[key]??[])]){
        if(!images.has(id)){
          const file='icons/'+id+'.webp',entry=files.get(file);
          check(entry?entry.header.size<=295000:slim && ((macOnly && theme.id!=='sun-macos') || id!==small || !baseline.get(key).required),
            'ZIP 缺少图像或图像过大 '+file);
          files.delete(file);
          images.set(id,{});
          pending.push(async()=>{
            const bytes=entry?entry.getData():id===small
              ?await sharp(assetBytes(small,256)).webp({quality:57,alphaQuality:100,effort:4}).toBuffer()
              :read(join(here,'alternatives',id+'.webp'),295000);
            check(id===small || digest(bytes)===id,'备选图像摘要错误 '+file);
            Object.assign(images.get(id),await picture(id,bytes));
          });
        }
        pics.push(images.get(id));
      }
    }
  }
  // An older verified ZIP may predate the optional library projects.
  for(const p of extras){
    const old=projects.get(p.key);
    if(old){
      check(canonical(details(old))===canonical(details(p)),'项目与工作室关键词不一致 '+p.key);
      Object.assign(old.icons,p.icons);
    }else projects.set(p.key,p);
    for(const pic of Object.values(p.icons).flat()){
      const file='icons/'+pic.id+'.webp',entry=files.get(file);
      if(entry){
        check(entry.header.size<=295000 && entry.getData().toString('base64')===pic.image,'ZIP 扩展项目与源码不一致 '+file);
        files.delete(file);
      }
    }
  }
  if(slim){
    const logos=JSON.parse(read(join(here,'cloud-icons.json')));
    for(const [key,pic] of Object.entries(logos)){
      check(validKey(key) && projects.has(key),'未知的云端原标项目 '+key);
      const file='icons/'+pic.id+'.webp';
      check(!files.has(file) || files.get(file).getData().toString('base64')===pic.image,'ZIP 项目原标与源码不符 '+key);
      projects.get(key).icons['sun-original']=[pic];
      files.delete(file);
    }
  }
  check(!files.size,'ZIP 中有未登记的图标');
  const all=[...projects.values()];
  checkNames(all);
  await Promise.all(Array.from({length:4},async()=>{while(pending.length)await pending.pop()()}));
  publish(dir,{schema:1,version:0,projects:{}},all);
}

function readLibrary(dir){
  const index=JSON.parse(read(join(dir,'index.json')));
  fields(index,['schema','version','projects']);
  check(index.schema===1 && Number.isSafeInteger(index.version) && index.version>=1 &&
    index.projects && typeof index.projects==='object' && !Array.isArray(index.projects) &&
    Object.keys(index.projects).length<=1000,'索引无效，请确认选择了 icon-library 分支目录');
  const root=join(dir,'projects');
  directory(root);
  const all=new Map();
  for(const [key,hash] of Object.entries(index.projects)){
    check(validKey(key) && typeof hash==='string' && hex.test(hash),'索引存在无效键或摘要');
    const p=verify(JSON.parse(read(join(root,hash+'.json'))));
    check(p.key===key && digest(canonical(p))===hash,'项目与索引不一致 '+key);
    all.set(key,p);
  }
  return {index,all};
}

// Convert artist files locally. Only the checked 256/64 WebP pair is
// serialized. The PNG digest remains stable for already approved artwork.
async function convert(path,theme,key,alternate,seen){
  const bytes=read(path,8*limit);
  const png=path.endsWith('.png');
  check(png ? bytes.subarray(0,8).toString('hex')==='89504e470d0a1a0a' :
    bytes.toString('latin1',0,4)==='RIFF' && bytes.toString('latin1',8,12)==='WEBP','扩展名与图片格式不符');
  const source=sharp(bytes,{limitInputPixels:2048**2});
  const {width,height,pages=1}=await source.metadata();
  check(pages===1 && Math.min(width,height)>=16 && Math.max(width,height)<=2048,'请提供单帧 16 至 2048 像素 PNG 或 WebP');
  let tile;
  if(width===256 && height===256){
    const decoded=await source.ensureAlpha().toColourspace('srgb').raw().toBuffer();
    if(standardFrame({width,height,data:decoded})){
      if(png){checkPng(bytes,256,path,true);tile=bytes}
      else tile=PNG.sync.write({data:decoded,width,height});
    }
  }
  let packed;
  if(tile && !png){
    checkedWebp(bytes.toString('base64'),256);
    packed=bytes;
  }else{
    if(!tile)tile=await (await trimSource(bytes,{theme,key,alternate}))(256);
    checkPng(tile,256,path,true);
    packed=await sharp(tile).webp({quality:alternate?56:57,alphaQuality:100,effort:4}).toBuffer();
  }
  const fingerprint=digest(PNG.sync.read(tile).data);
  check(!seen.has(fingerprint),'同一主题内有重复图像 '+path);
  seen.add(fingerprint);
  return {picture:await picture(digest(alternate?packed:tile),packed),tile};
}

async function put(dir,input,replace){
  directory(input);
  const meta=JSON.parse(read(join(input,'project.json'),16384));
  fields(meta,['key','title','aliases','tags']);
  const {key}=details(meta);
  const themes=readdirSync(input).filter(s=>s!=='project.json').sort();
  check(themes.length && themes.every(s=>sunThemeOrder.includes(s)),'只允许 project.json 和 SunPanel 主题目录');
  const {index,all}=readLibrary(dir);
  const prior=all.get(key);
  const p={schema:1,...meta,icons:{...prior?.icons}};
  const primaries=new Map();
  all.set(key,p);
  checkNames([...all.values()]);
  let replacing=prior && canonical(details(prior))!==canonical(meta);
  for(const theme of themes){
    const root=join(input,theme);
    directory(root);
    const files=readdirSync(root).filter(f=>f!=='default.png').sort();
    check(files.length<8 && files.every(f=>/^[\w-]+\.(png|webp)$/.test(f)),
      '主题目录需要 default.png，最多 7 张 PNG 或 WebP 备选，文件名限英文、数字、下划线和连字符');
    const pics=[],seen=new Set();
    for(const file of ['default.png',...files]){
      const {picture,tile}=await convert(join(root,file),theme,key,file!=='default.png',seen);
      if(file==='default.png')primaries.set(picture.id,tile);
      pics.push(picture);
    }
    if(p.icons[theme] && canonical(p.icons[theme])!==canonical(pics))replacing=true;
    p.icons[theme]=pics;
  }
  check(!replacing || replace,'将替换已有项目信息或同名主题的正选和备选，请确认内容后加 --replace');
  publish(dir,index,[p],primaries);
}

if(import.meta.main || resolve(process.argv[1]??'')===fileURLToPath(import.meta.url)){
  try{
    const [cmd,output,input,...flags]=process.argv.slice(2);
    check(output && input && (cmd==='seed' && !flags.length ||
      cmd==='put' && (!flags.length || flags.length===1 && flags[0]==='--replace')),
      'node widget/library.mjs seed <空图库目录> <标准版 ZIP> 或 put <已有图库目录> <单项目输入目录> [--replace]');
    const dir=resolve(output);
    directory(dir);
    const lock=join(dir,'.icon-library.lock');
    writeFileSync(lock,String(process.pid),{flag:'wx'});
    try{
      if(cmd==='seed')await seed(dir,input);
      else await put(dir,resolve(input),flags.includes('--replace'));
    }finally{unlinkSync(lock)}
  }catch(error){console.error(error.message);process.exitCode=1}
}
