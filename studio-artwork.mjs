import {createHash} from 'node:crypto';
import sharp from 'sharp';
import {standardFrame} from './scripts/catalog-quality.mjs';
import {prepareIcon} from './match.mjs';
import {keywords,requiredCoverage} from './scripts/catalog.mjs';
import {checkedWebp} from './scripts/catalog-variants.mjs';
import {pngPicture} from './scripts/catalog-webp.mjs';

const registry=keywords();
const digest=bytes=>createHash('sha256').update(bytes).digest('hex');
const webp=(picture,edge)=>picture.clone().resize(edge,edge,{fit:'cover'}).webp({quality:edge===64?82:90,effort:4}).toBuffer();

export async function cropAvatar(input){
  // Disallow SVG, multi-frame images and enormous rasters. Decode and
  // re-encode to remove EXIF, original filenames, location and text chunks.
  if(typeof input!=='string'||input.length>11000000||!/^data:image\/(?:jpeg|png|webp);base64,/.test(input))
    throw Error('请选择 8 MB 以内的 PNG、JPEG 或 WebP 头像');
  const bytes=Buffer.from(input.slice(input.indexOf(',')+1),'base64');
  try{
    if(!['89504e47','52494646'].includes(bytes.toString('hex',0,4))&&bytes.toString('hex',0,3)!=='ffd8ff')throw Error();
    const image=sharp(bytes,{limitInputPixels:24_000_000,failOn:'error'});
    const info=await image.metadata();
    if(!['png','jpeg','webp'].includes(info.format)||(info.pages??1)!==1)throw Error();
    const avatar=await webp(image.autoOrient(),100);
    checkedWebp(avatar.toString('base64'),100);
    return avatar.toString('base64');
  }catch{throw Error('头像无法读取，请选择单张静态图片')}
}

export async function submissionDraft(sun,theme){
  if(!Number.isSafeInteger(theme)||theme<1)throw Error('请选择本机的 SunPanel 主题');
  const saved=await sun.action('openTheme',{theme});
  // pickerItems(true) checks the binding and rejects ambiguous keys. Never
  // match by title, accept an image ID from the request or read a draft.
  const rows=[],seen=new Set();
  for(const {id,key} of sun.pickerItems(true)){
    if(!registry.has(key)||!Object.hasOwn(saved.icons,id))continue;
    if(seen.has(key))throw Error('同一应用有多个图标，请检查主题的项目绑定');
    seen.add(key);
    const master=saved.icons[id],hash=sun.smallFor(master)||master;
    if(!/^[a-f0-9]{64}$/.test(hash))throw Error('图标数据异常，请重新保存主题');
    rows.push({key,name:registry.get(key).title,hash});
  }
  const {missing,total}=requiredCoverage(rows,registry);
  return {
    version:digest(JSON.stringify([saved.version,rows])),rows,
    skipped:Object.keys(saved.icons).length-rows.length,
    required:total,missing:missing.map(key=>registry.get(key).title)
  };
}

export async function submissionImages(sun,theme,version){
  const draft=await submissionDraft(sun,theme);
  if(version!==draft.version)throw Error('主题已更新，请核对后再提交');
  if(draft.missing.length)throw Error('请先补齐必备图标');
  if(draft.rows.length>200)throw Error('一套主题最多提交 200 枚图标');
  const icons=[],required=new Set();
  let size=0;
  for(const {key,name,hash} of draft.rows){
    let image,preview;
    try{
      const source=sun.picture(hash);
      if(!source||digest(source.bytes)!==hash)throw Error();
      const file=await pngPicture(source);
      if(file.mime!=='image/png'||file.bytes.toString('hex',0,8)!=='89504e470d0a1a0a')throw Error();
      let picture=sharp(file.bytes,{limitInputPixels:640*640,failOn:'error'});
      const {width,height,pages}=await picture.metadata();
      if(width!==height||![256,640].includes(width)||(pages??1)!==1)throw Error();
      // Normalize only the outgoing copy. Never rewrite the local selection.
      picture=sharp(prepareIcon(file.bytes,file.bytes).small);
      [image,preview]=await Promise.all([256,64].map(async edge=>{
        const encoded=(await webp(picture,edge)).toString('base64');
        checkedWebp(encoded,edge);
        return encoded;
      }));
    }catch{throw Error('请重新保存「'+name+'」的图标')}
    if(registry.get(key).required){
      const hash=digest(image);
      if(required.has(hash))throw Error('必备应用不能共用同一张图，请检查「'+name+'」');
      required.add(hash);
    }
    size+=image.length+preview.length;
    if(size>4*1024*1024)throw Error('主题图包超过 4 MB，请减少非必备图标');
    icons.push({key,image,preview});
  }
  if((await submissionDraft(sun,theme)).version!==version)throw Error('主题已更新，请核对后再提交');
  return icons;
}

// Render once in Studio. No private drawings or original filenames enter the sheets.
export async function marketBoards(icons){
  const byKey=new Map(icons.map(icon=>[icon.key,icon]));
  const required=[...registry.values()].filter(row=>row.required).slice(0,48).map(row=>byKey.get(row.key));
  if(required.length!==48 || required.some(row=>!row))throw Error('缺少必备图标');
  async function board(rows,columns,cell,edge,quality){
    const layers=[];
    for(const [i,row] of rows.entries()){
      const bytes=checkedWebp(row.image,256);
      const input=await sharp(bytes).resize(edge,edge,{kernel:'lanczos3'}).png().toBuffer();
      layers.push({input,left:i%columns*cell+(cell-edge)/2,top:Math.floor(i/columns)*cell+(cell-edge)/2});
    }
    const width=columns*cell,height=rows.length/columns*cell;
    const bytes=await sharp({create:{width,height,channels:4,background:'#00000000'}})
      .composite(layers).webp({quality,alphaQuality:100,effort:4}).toBuffer();
    const data=bytes.toString('base64');
    checkedWebp(data,width,height);
    return data;
  }
  return {cover:await board(icons.slice(0,4),4,192,176,93),sheet:await board(required,8,72,64,84)};
}

export function describeArtwork(key){
  const app=registry.get(key);
  if(!app)throw Error('市场作品包含未登记的项目');
  return {key,name:app.title,aliases:app.aliases};
}

export function approvedKeys(keys){
  return Array.isArray(keys)&&keys.length<=200&&keys.every(key=>registry.has(key))&&
    new Set(keys).size===keys.length&&!requiredCoverage(keys.map(key=>({key})),registry).missing.length;
}

export async function importArtwork(icons,keys){
  if(!approvedKeys(keys)||!Array.isArray(icons)||icons.length!==keys.length)throw Error('市场图包不完整');
  const remaining=new Set(keys),drawings=[];
  for(const {key,image} of icons){
    if(!remaining.delete(key))throw Error('市场图包的项目与清单不符');
    const webp=checkedWebp(image,256);
    const bytes=await sharp(webp,{limitInputPixels:256*256,failOn:'error'}).ensureAlpha().png().toBuffer();
    const frame=await sharp(bytes).ensureAlpha().raw().toBuffer();
    if(!standardFrame({data:frame,width:256,height:256}))throw Error('图标留白或边缘不合格');
    const small=digest(bytes);
    drawings.push({...registry.get(key),small,master:small,bytes});
  }
  return drawings;
}
