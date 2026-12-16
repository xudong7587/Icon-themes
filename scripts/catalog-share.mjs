// Public submissions are data only. Keep source art and the entire Studio DB out of this format.
import {createHash} from 'node:crypto';
import {mkdirSync,rmSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {PNG} from 'pngjs';
import {keywords,checkPng,loadCatalog,readManifest} from './catalog.mjs';
import {authorBio,readAuthor} from './catalog-authors.mjs';
import {canonical,checkIndex,checkSummary,imageBytes,pinnedURL,readParts,readPreview,summary} from './catalog-market.mjs';

export {hash,readGitHub,validateArtwork};

const hash=value=>createHash('sha256').update(value).digest('hex');
const contentHash=value=>hash(canonical(value));
function thumbnail(bytes) {
  const source=PNG.sync.read(bytes).data;
  const dest=new PNG({width:64,height:64});
  for(let y=0;y<64;y++)for(let x=0;x<64;x++){
    const at=(y*64+x)*4;
    const sum=[0,0,0,0];
    for(let dy=0;dy<4;dy++)for(let dx=0;dx<4;dx++){
      const i=((4*y+dy)*256+4*x+dx)*4;
      const a=source[i+3];
      sum[3]+=a;
      for(let c=0;c<3;c++)sum[c]+=a*source[i+c];
    }
    for(let c=0;c<3;c++)dest.data[at+c]=sum[3]?Math.round(sum[c]/sum[3]):0;
    dest.data[at+3]=Math.round(sum[3]/16);
  }
  return PNG.sync.write(dest).toString('base64');
}
function validateArtwork(keys,bytes,registry) {
  const required=new Set();
  for(const [i,key] of keys.entries()){
    const data=bytes[i];
    const digest=checkPng(data,256,key);
    if(data.length>294912)throw Error('图标文件过大');
    if(!registry.get(key).required)continue;
    if(required.has(digest))throw Error('必备图标不得重复');
    required.add(digest);
  }
}
export function writeTheme(out,metadata,icons){
  const registry=keywords();
  const info=summary({...metadata,keys:icons.map(i=>i.key)});
  checkSummary(info,registry);
  if(loadCatalog().some(t=>t.id===info.id))throw Error('主题 ID 已被占用');
  const bytes=icons.map(i=>i.bytes);
  validateArtwork(info.keys,bytes,registry);
  const parts=[];
  let part=[],size=0;
  for(const data of bytes){
    const png=data.toString('base64');
    if(part.length===12 || size+png.length>720000){parts.push(part);part=[];size=0;}
    part.push(png);size+=png.length;
  }
  if(part.length)parts.push(part);
  const manifest={schema:1,...info,preview:bytes.slice(0,4).map(thumbnail),parts:parts.map(contentHash)};
  const save=(name,value)=>writeFileSync(join(out,name),JSON.stringify(value)+'\n',{flag:'wx',mode:0o600});
  mkdirSync(out,{mode:0o700});
  try{
    parts.forEach((p,n)=>save('part-'+n+'.json',p));
    save('theme.json',manifest);
    if(metadata.bio!==undefined)save('author.json',{schema:1,bio:authorBio(metadata.bio)});
  }catch(e){rmSync(out,{recursive:true,force:true});throw e;}
  return manifest;
}
async function readGitHub(url){
  const response=await fetch(url,{redirect:'error',credentials:'omit',signal:AbortSignal.timeout(15000)});
  if(!response.ok)throw Error('无法读取指定的公开文件');
  const chunks=[];
  let size=0;
  for await(const chunk of response.body){
    size+=chunk.length;
    if(size>800000)throw Error('投稿文件超出限制');
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}
// Only create a proposal. No branch, issue, or live directory is changed by review.
export async function review(url,read=readGitHub,out) {
  url=pinnedURL(url);
  const registry=keywords(), data=await read(url);
  checkSummary(data,registry);
  const entry={...summary(data),url,sha256:contentHash(data)};
  checkIndex({schema:1,themes:[entry]},registry,loadCatalog().map(t=>t.id));
  const manifest=await readPreview(entry,()=>data,hash);
  const icons=await readParts(entry,manifest,read,hash);
  const bytes=icons.map(png=>Buffer.from(imageBytes(png,256)));
  validateArtwork(entry.keys,bytes,registry);
  for(let i=0;i<4;i++){
    const expected=PNG.sync.read(Buffer.from(thumbnail(bytes[i]),'base64')).data;
    const actual=PNG.sync.read(Buffer.from(manifest.preview[i],'base64')).data;
    if(!expected.equals(actual))throw Error('预览与图稿不一致');
  }
  if(out){
    // Save only checked pixels, public keys and the proposed index entry. No active content.
    const tiles=entry.keys.map((key,i)=>'<figure><img width="96" height="96" src="data:image/png;base64,'+
      icons[i]+'"><figcaption>'+key+'</figcaption></figure>').join('');
    const html='<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" '+
      'content="default-src \'none\'; img-src data:; style-src \'unsafe-inline\'">'+
      '<title>主题审核</title><style>body{font:15px system-ui;margin:4%;color:#15243d;background:#edf1f6}'+
      'main{display:grid;grid-template-columns:repeat(auto-fill,minmax(148px,1fr));gap:20px 8px}'+
      'figure{text-align:center;overflow-wrap:anywhere;margin:0}img{display:block;margin:auto auto 8px}'+
      '@media(prefers-color-scheme:dark){body{background:#132032;color:white}}</style>'+
      '<h1>'+entry.name.replaceAll('&','&amp;')+'</h1><p>'+entry.author.replaceAll('&','&amp;')+
      ' · v'+entry.version+' · '+entry.keys.length+' 枚</p><main>'+tiles+'</main>';
    mkdirSync(out,{mode:0o700});
    writeFileSync(join(out,'preview.html'),html,{flag:'wx',mode:0o600});
    writeFileSync(join(out,'entry.json'),JSON.stringify(entry,null,2)+'\n',{flag:'wx',mode:0o600});
  }
  return entry;
}
if(import.meta.main || fileURLToPath(import.meta.url)===process.argv[1]){
  const [action,url,out]=process.argv.slice(2);
  if(action==='--review' && url && process.argv.length<=5) {
    const entry=await review(url,readGitHub,out);
    const profile=await readAuthor(entry,readGitHub);
    console.error('作者仓库',profile.repo,profile.bio);
    console.log(JSON.stringify(entry,null,2));
  } else if(action==='--check' && !url){
    const index=readManifest(fileURLToPath(new URL('../market/index.json',import.meta.url)));
    const entries=checkIndex(index,keywords(),loadCatalog().map(t=>t.id));
    console.log('市场目录通过校验，共 '+entries.length+' 套社区主题');
  } else throw Error('请使用 --check 或 --review <固定提交的 theme.json 链接> [新的本地审核目录]');
}
