// Incoming packages contain data only. Rebuild every accepted image from
// decoded pixels so the database never stores or serves the upload bytes.
import {createHash} from 'node:crypto';
import sharp from 'sharp';
import {keywords} from '../scripts/catalog.mjs';
import {standardFrame} from '../scripts/catalog-quality.mjs';
import {checkedWebp} from '../scripts/catalog-variants.mjs';

export const maxBytes=4*1024*1024;
export const digest=bytes=>createHash('sha256').update(bytes).digest('hex');
const keys=keywords();
const required=[...keys.values()].filter(app=>app.required).map(app=>app.key);
if(required.length<48)throw Error('缺失投稿关键词');
sharp.cache(false);
sharp.concurrency(1);

export class Fault extends Error {
  constructor(status,code,message){
    super(message);
    this.status=status;
    this.code=code;
  }
}
export function check(ok,message='请检查提交的数据',status=400,code='INVALID_DATA'){
  if(!ok)throw new Fault(status,code,message);
}
export function fields(data,must,optional=[]){
  check(data && typeof data==='object' && !Array.isArray(data) &&
    must.every(key=>Object.hasOwn(data,key)) &&
    Object.keys(data).every(key=>must.includes(key) || optional.includes(key)),'提交字段不匹配');
}
export function username(s){
  check(typeof s==='string' && s.length<=64);
  const name=s.normalize('NFKC').trim();
  check(/^[\p{Script=Han}a-zA-Z0-9_-]{2,24}$/u.test(name),
    '用户名限 2 到 24 个中英文、数字、下划线或连字符');
  const folded=name.toUpperCase().toLowerCase().normalize('NFKC');
  return {name,folded};
}
export function plain(s,max){
  check(typeof s==='string' && s.length<=max*2 && s===s.trim() && [...s].length<=max);
  const text=s.normalize('NFKC');
  check(/[\p{L}\p{N}]/u.test(text) && /^[\p{L}\p{N}\p{M} ，。、！？!?,.·…“”‘’《》【】—_+-]+$/u.test(text) &&
    !/(?:\b[a-z0-9-]+\.)+[a-z]{2,}\b|(?:\d{1,3}\.){3}\d{1,3}|[a-z0-9_-]{40}|github_pat_|gh[pousr]_|sk-[\w-]{10,}/i.test(text),
    '请只填写简短的公开文字，勿含链接、代码或敏感内容');
  return s;
}
export function themeId(id){
  check(typeof id==='string' && /^sun-[a-f0-9]{24}$/.test(id),'主题标识无效');
  return id;
}
export function userId(id){
  check(typeof id==='string' && /^\d{5}$/.test(id) && Number(id)>0,'用户编号无效');
  return Number(id);
}

function staticImage(data,edge){
  try{
    if(edge===100)check(typeof data==='string' && data.length<=65536);
    const bytes=checkedWebp(data,edge);
    // Also reject nonzero padding, reserved flags and disguised active content.
    for(let i=12;i<bytes.length;){
      const tag=bytes.toString('latin1',i,i+4),n=bytes.readUInt32LE(i+4);
      i+=8;
      if(tag==='VP8L')check((bytes[i+4]&224)===0);
      if(tag==='ALPH')check((bytes[i]&192)===0 && (bytes[i]&3)<=1 && (bytes[i]&48)<=16);
      if(n&1)check(bytes[i+n]===0);
      i+=n+(n&1);
    }
    check(!/<(?:script|html|iframe|svg|!doctype)|javascript:|data:text|%PDF-|PK\x03\x04\x14\x00|document\.|window\.|eval\(/i.test(bytes.toString('latin1')));
    return bytes;
  }catch{
    throw new Fault(400,'INVALID_IMAGE','请使用无附加数据的 '+edge+' × '+edge+' 静态 WebP 图标');
  }
}
async function pixels(bytes,edge){
  const {data,info}=await sharp(bytes,{limitInputPixels:edge*edge,failOn:'warning',pages:1})
    .toColourspace('srgb').ensureAlpha().raw().toBuffer({resolveWithObject:true});
  check(info.width===edge && info.height===edge && info.channels===4);
  let visible=false;
  for(let i=0;i<data.length;i+=4){
    if(data[i+3]===0)data[i]=data[i+1]=data[i+2]=0;
    if(data[i+3]>127)visible=true;
  }
  check(visible,'图标不能是空白图片');
  return data;
}
const raw=(data,side)=>sharp(data,{raw:{width:side,height:side,channels:4}});
const encode=source=>source.webp({quality:82,alphaQuality:100,effort:2}).toBuffer();
async function decoded(bytes,edge){
  try{return await pixels(bytes,edge)}
  catch{throw new Fault(400,'INVALID_IMAGE','图标损坏或没有可见内容')}
}
export async function avatar(data){
  const result=await encode(raw(await decoded(staticImage(data,100),100),100));
  check(result.length<=24576,'头像过大');
  return result.toString('base64');
}

// Uploaded artwork is untrusted. Only accept bounded, static raster images.
export async function validateBoards(boards){
  if(boards===undefined)return;
  fields(boards,['cover','sheet']);
  const result={};
  for(const [key,w,h] of [['cover',768,192],['sheet',576,432]]){
    try{
      const bytes=checkedWebp(boards[key],w,h);
      const source=sharp(bytes,{limitInputPixels:w*h,failOn:'warning'});
      const clean=await source.webp({quality:key==='cover'?94:86,alphaQuality:100}).toBuffer();
      result[key]=clean.toString('base64');
      checkedWebp(result[key],w,h);
    }catch{throw new Fault(400,'INVALID_IMAGE','预览图格式或尺寸错误')}
  }
  return result;
}

export function submission(data){
  fields(data,['name','description','icons'],['replaceId','avatar','boards','themeCode']);
  const name=plain(data.name,40),description=plain(data.description,200);
  if(Object.hasOwn(data,'replaceId'))themeId(data.replaceId);
  check(Array.isArray(data.icons) && data.icons.length>=required.length && data.icons.length<=200,
    '主题必须包含全部 48 个必备项目，最多 200 个项目');
  const seen=new Set();
  const icons=data.icons.map(icon=>{
    fields(icon,['key','image','preview']);
    check(keys.has(icon.key) && !seen.has(icon.key),'项目重复或未收录');
    seen.add(icon.key);
    return {key:icon.key,image:staticImage(icon.image,256),preview:staticImage(icon.preview,64)};
  });
  check(required.every(key=>seen.has(key)),'主题缺少必备项目');
  return {name,description,replaceId:data.replaceId,themeCode:data.themeCode===undefined?undefined:themeId(data.themeCode),icons};
}

export async function sanitize(input,active){
  const icons=[],seen=new Set(),standard=new Set();
  let size=0;
  for(const icon of input){
    check(active(),'上传已取消',408,'TIMEOUT');
    const data=await decoded(icon.image,256);
    check(standardFrame({data,width:256,height:256}),'图标需透明留边、居中且无杂边');
    await decoded(icon.preview,64);
    const image=await encode(raw(data,256));
    const fingerprint=digest(image);
    if(required.includes(icon.key)){
      check(!standard.has(fingerprint),'每个必备应用都需要独立绘制的图标');
      standard.add(fingerprint);
    }
    seen.add(fingerprint);
    const preview=await encode(raw(data,256).resize(64,64));
    const row={key:icon.key,image:image.toString('base64'),preview:preview.toString('base64')};
    // Keep the canonical output within the same WebP bounds clients accept.
    staticImage(row.image,256);
    staticImage(row.preview,64);
    size+=JSON.stringify(row).length+1;
    check(size<=maxBytes-128,'图标包超过 4 MiB',413,'TOO_LARGE');
    icons.push(row);
  }
  check(icons.length-seen.size<=Math.floor(icons.length/10),'主题内存在过多重复图标');
  return icons;
}
