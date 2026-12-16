// Offline author tool. Read only Studio's installed SunPanel receipts and
// generated candidates. Do not acquire a Studio session or touch Git refs.
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {lstatSync,mkdirSync,mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {fileURLToPath} from 'node:url';
import {parseArgs} from 'node:util';
import {PNG} from 'pngjs';
import {prepareIcon} from '../match.mjs';
import {checkPng,keywords,normalizeKeyword,sunThemeOrder} from '../scripts/catalog.mjs';
import {validKey} from '../scripts/catalog-binding.mjs';
import {canonical} from '../scripts/catalog-market.mjs';

const digest=bytes=>createHash('sha256').update(bytes).digest('hex');
const hex=value=>typeof value==='string' && /^[a-f0-9]{64}$/.test(value);
const usage='node widget/from-studio.mjs <工作室数据目录> <已有图库目录> [--images <SunPanel 图片目录>] [--only key1,key2] [--dry-run]';
function check(ok){if(!ok)throw Error('校验失败')}
function directory(path){check(lstatSync(path).isDirectory());return path}
function read(path,max=1048576){
  const stat=lstatSync(path);
  check(stat.isFile() && stat.size>0 && stat.size<=max);
  return readFileSync(path);
}

function knownNames(dir){
  const names=new Map(),bundled=keywords();
  function add({key,title,aliases,tags,icons}){
    // null permanently excludes bundled names, including legacy aliases.
    const project=bundled.has(key)?null:{meta:{key,title,aliases,tags},published:new Set(Object.keys(icons))};
    for(const term of [key,title,...aliases]){
      const name=normalizeKeyword(term),prior=names.get(name);
      names.set(name,prior!==undefined && prior!==project?null:project);
    }
  }
  for(const app of bundled.values())add(app);
  const index=JSON.parse(read(join(dir,'index.json')));
  check(index.schema===1 && Number.isSafeInteger(index.version) && index.version>0 &&
    index.projects && Object.keys(index.projects).length<=1000);
  const docs=directory(join(dir,'projects'));
  for(const [key,id] of Object.entries(index.projects)){
    check(validKey(key) && hex(id));
    const p=JSON.parse(read(join(docs,id+'.json')));
    check(p.key===key && digest(canonical(p))===id);
    add(p);
  }
  return names;
}

// Use a conservative subset of the public key format. Never infer metadata
// from refs, service addresses, account details, descriptions or prompts.
function keyFor(title){
  if(typeof title!=='string' || title.length>32 || !/[a-z\p{Script=Han}]/iu.test(title) ||
     !/^[a-z0-9\p{Script=Han}]+(?:[ _-][a-z0-9\p{Script=Han}]+)*$/iu.test(title) ||
     /账号|帐号|账户|用户|密码|私有|个人|私密|地址|备份|密钥|令牌|电话|手机号码|邮箱|内网|本机|本地/.test(title))return;
  const key=title.toLowerCase().replace(/[ _]/g,'-');
  if(!validKey(key) && !/\p{Script=Han}/u.test(key))return;
  if(Object.hasOwn(Object.prototype,key) || /\d{7}|[a-f0-9]{16}|[a-z0-9]{24}/.test(key) ||
    /(?:^|-)(?:admin|user|account|private|backup|localhost|local|http|https|token|password|secret|api-?key|github-pat|gh[pousr]|sk)(?:-|$)/.test(key))return;
  return /\p{Script=Han}/u.test(key)?'zh-'+digest(normalizeKeyword(key)).slice(0,16):key;
}

function discover(data,known,only){
  const path=join(data,'sunpanel.db');
  check(lstatSync(path).isFile());
  const db=new DatabaseSync(path,{readOnly:true});
  const groups=new Map(),duplicates=new Set();
  try{
    db.exec('PRAGMA query_only=ON; PRAGMA trusted_schema=OFF; BEGIN');
    // A theme name is editable. Only the sole receipt for this ID counts.
    const rows=db.prepare(`
      SELECT i.id,i.title,json_extract(t.icons,'$."'||i.id||'"') AS master,
        json_extract(t.editor,'$.details."'||i.id||'".file') AS file
      FROM catalog_installs c JOIN themes t ON t.id=c.theme CROSS JOIN items i
      WHERE c.slug=? AND NOT EXISTS(SELECT 1 FROM catalog_installs x WHERE x.theme=t.id AND x.slug<>c.slug)
        AND i.ref GLOB 'custom:?*'
        AND master IS NOT NULL AND file IS NOT NULL`);
    const bindings=db.prepare('SELECT key FROM catalog_keys WHERE item=?');
    const thumb=db.prepare('SELECT small FROM shape_smalls WHERE master=?');
    for(const slug of sunThemeOrder)for(const {id,title,master,file} of rows.iterate(slug)){
      const guessed=keyFor(title);
      if(!guessed)continue;
      const prior=known.get(normalizeKeyword(title));
      if(prior===null || (!prior && known.has(normalizeKeyword(guessed))))continue;
      const meta=prior?.meta??{key:guessed,title,aliases:[],tags:[title]};
      const {key}=meta;
      if((only && !only.has(key)) || bindings.all(id).some(b=>b.key!==prior?.meta.key))continue;
      const name=normalizeKeyword(key);
      if(!groups.has(name))groups.set(name,{id,meta,themes:[]});
      const group=groups.get(name);
      if(group.id!==id)duplicates.add(name);
      if(!prior?.published.has(slug))group.themes.push({slug,master,file,small:thumb.get(master)?.small});
    }
  }finally{db.close()}
  return [...groups].filter(([name,p])=>p.themes.length && !duplicates.has(name)).map(([,p])=>p);
}

// Studio match saves the source sheet ID and both approved PNG digests.
// Reproduce that decision before exposing any candidates from a sheet.
function choices(images,{master,small,file}){
  check(hex(master) && hex(small) && typeof file==='string' && /^[a-f0-9]{32}$/.test(file));
  const dir=directory(join(images,'生成候选'));
  const seen=new Set(),alternates=[];
  let selected;
  for(const i of [1,2,3]){
    const source=read(join(dir,file+'-'+i+'.png'),8*1048576);
    const edge=source.readUInt32BE(16);
    check(edge>=16 && edge<=2048 && source.readUInt32BE(20)===edge);
    const image=prepareIcon(source);
    const id=checkPng(image.small,256,'候选图',true);
    const pixels=digest(PNG.sync.read(image.small).data);
    if(id===small && digest(image.master)===master)selected={pixels,bytes:image.small};
    else if(!seen.has(pixels))alternates.push({pixels,bytes:image.small});
    seen.add(pixels);
  }
  check(selected);
  return [selected.bytes,...alternates.filter(a=>a.pixels!==selected.pixels).map(a=>a.bytes)];
}

function run(){
  const {positionals,values}=parseArgs({allowPositionals:true,options:{
    images:{type:'string'},only:{type:'string'},'dry-run':{type:'boolean'}
  }});
  check(positionals.length===2 && positionals.every(Boolean));
  const only=values.only===undefined?null:new Set(values.only.split(','));
  check(!only || [...only].every(validKey));
  const [data,dir]=positionals.map(p=>directory(resolve(p)));
  const images=directory(values.images?resolve(values.images):join(directory(join(data,'images')),'sunpanel'));
  const entries=discover(data,knownNames(dir),only);
  const temp=mkdtempSync(join(tmpdir(),'studio-to-library-'));
  try{
    const ready=[];
    for(const {meta,themes} of entries){
      const {key}=meta;
      const input=join(temp,key);
      mkdirSync(input);
      writeFileSync(join(input,'project.json'),JSON.stringify(meta));
      let count=0;
      for(const theme of themes){
        const dest=join(input,theme.slug);
        mkdirSync(dest);
        const icons=choices(images,theme);
        icons.forEach((bytes,i)=>writeFileSync(join(dest,i?i+'.png':'default.png'),bytes));
        count+=icons.length;
      }
      ready.push({key,input});
      console.log(key,themes.length+' 套主题，'+count+' 张');
    }
    if(!values['dry-run'])for(const {input} of ready){
      execFileSync(process.execPath,[fileURLToPath(new URL('./library.mjs',import.meta.url)),'put',dir,input],{stdio:'pipe'});
    }
    console.log(values['dry-run']?'预览，未写入图库':'本地已加入',ready.length+' 个新增或补全的项目');
  }finally{rmSync(temp,{recursive:true,force:true})}
}

try{run()}catch{
  // SQLite, filesystem and subprocess errors may include private data.
  console.error('请核对参数、工作室数据库、独立图库与三张候选图。只处理能核对正选的生成项目。');
  console.error(usage);
  process.exitCode=1;
}
