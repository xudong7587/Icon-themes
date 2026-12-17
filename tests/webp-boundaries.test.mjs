import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {mkdirSync,mkdtempSync,readFileSync,readdirSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {fileURLToPath} from 'node:url';
import sharp from 'sharp';
import {PNG} from 'pngjs';
import {createPicker} from '../picker.mjs';
import {editorReference} from '../match.mjs';
import {submissionDraft,submissionImages} from '../studio-artwork.mjs';
import {assetBytes,assetMime,checkPng,keywords,loadCatalog} from '../scripts/catalog.mjs';
import {checkedWebp} from '../scripts/catalog-variants.mjs';

const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
async function drawing(edge=256){
  const bytes=await sharp({create:{width:edge-16,height:edge-16,channels:4,background:'#ff0000'}})
    .extend({top:8,bottom:8,left:8,right:8,background:'#00000000'}).webp({lossless:true}).toBuffer();
  return {mime:'image/webp',bytes};
}
function assertRedIcon(src,edge){
  assert.match(src,/^data:image\/png;base64,/);
  const bytes=Buffer.from(src.split(',')[1],'base64');
  checkPng(bytes,edge,'预览');
  const {data}=PNG.sync.read(bytes);
  assert.equal(data[3],0);
  const center=(edge/2*edge+edge/2)*4;
  assert.deepEqual([...data.subarray(center,center+4)],[255,0,0,255]);
}

test('工作室 WebP 在已配对预览、目录和跟随同步中保留内容标识，返回静态 PNG',async t=>{
  const db=new DatabaseSync(':memory:');
  t.after(()=>db.close());
  const picture=await drawing(),hash=sha(picture.bytes),icons={1:hash};
  const revision=sha(JSON.stringify(icons)),origin='https://panel.example',context={origin,profile:'1'.repeat(32)};
  const sun={
    action:op=>op==='theme'?icons:{icons},
    picture:id=>id===hash?picture:null,
    pickerItems:()=>[{id:1,key:'x',title:'X',hash,revised:true}],
    followingPicker:()=>({id:1,name:'本地',icons}),
    lastWrite:()=>0
  };
  const picker=createPicker(sun,db,()=>1,()=>7,[origin]);
  const credentials=await picker('pair',{});
  await picker('approve',credentials,true);
  const {token}=await picker('exchange',{...context,...credentials});
  const ask=(route,options)=>picker(route,{...context,...options},false,token);
  const read={theme:1,revision};
  assert.equal((await ask('catalog',read)).items[0].hash,hash);
  const {grant}=await ask('catalog-share',{});
  const shared=await picker('catalog',{...context,...read,indices:[0]},false,'catalog-'+grant);
  assertRedIcon(shared.icons[0],256);
  assertRedIcon((await ask('preview',{theme:1,compact:true})).icons[0].src,96);
  assertRedIcon((await ask('preview',read)).icons[0].src,256);
  const changed=await ask('sync',{id:'0'.repeat(32),revision:'0'.repeat(64),defaults:['x']});
  assert.equal(changed.icons[0].revised,true);
  assertRedIcon(changed.icons[0].src,256);
  assert.equal(sha(picture.bytes),hash);
  picture.bytes=(await drawing(128)).bytes;
  await assert.rejects(ask('catalog',{...read,indices:[0]}),/摘要/);
});

test('WebP 参考图仅取色时不上传图片，保留轮廓时沿用同一张图',async()=>{
  const file=await drawing();
  const result=await editorReference('palette',file,'玻璃');
  assert.equal(result.reference,null);
  assert.match(result.direction,/#ff0000/);
  assert.equal((await editorReference('shape',file,'玻璃')).reference,file);
  await assert.rejects(editorReference('palette',await drawing(128),'玻璃'),/取色/);
  await assert.rejects(editorReference('palette',{...file,bytes:Buffer.concat([file.bytes,Buffer.alloc(1)])},'玻璃'),/取色/);
});

test('混合本地图稿与内置 WebP 的主题可投稿，校验原始摘要，保留本机文件',async()=>{
  const files=new Map(),items=[],icons={},registry=keywords();
  for(const {key,small} of loadCatalog().find(theme=>theme.id==='sun-ios4').icons){
    if(!registry.get(key).required)continue;
    const id=items.length+1;
    const file=id===1?await drawing():{mime:assetMime(small),bytes:assetBytes(small,256)};
    const hash=sha(file.bytes);
    items.push({id,key});files.set(hash,file);icons[id]=hash;
  }
  const sun={action:()=>({version:'v1',icons}),pickerItems:()=>items,smallFor:id=>id,picture:id=>files.get(id)};
  const draft=await submissionDraft(sun,1);
  const result=await submissionImages(sun,1,draft.version);
  assert.equal(result.length,draft.required);
  checkedWebp(result[0].image,256);
  checkedWebp(result[0].preview,64);
  const original=files.get(icons[1]);
  assert.equal(original.mime,'image/webp');
  assert.equal(sha(original.bytes),icons[1]);
  files.set(icons[1],files.get(icons[2]));
  await assert.rejects(submissionImages(sun,1,draft.version),/请重新保存/);
});

test('旧市场导出从 WebP 写 256 PNG，不放大为母版或改写本地文件',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'studio-webp-export-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const lib=join(dir,'images/sunpanel/library');
  mkdirSync(lib,{recursive:true});
  const {bytes}=await drawing(),id=sha(bytes),file=join(lib,id+'.webp');
  writeFileSync(file,bytes);
  const db=new DatabaseSync(join(dir,'sunpanel.db'));
  db.exec('CREATE TABLE items(id INTEGER PRIMARY KEY,title TEXT); CREATE TABLE themes(id INTEGER PRIMARY KEY,icons TEXT); CREATE TABLE shape_smalls(master TEXT,small TEXT)');
  db.prepare('INSERT INTO themes VALUES(1,?)').run(JSON.stringify({1:id}));
  db.prepare('INSERT INTO shape_smalls VALUES(?,?)').run(id,id);
  db.close();
  const cli=fileURLToPath(new URL('../scripts/catalog-export.mjs',import.meta.url));
  function run(out,...args){
    return spawnSync(process.execPath,[cli,'--data',dir,'--theme','1','--item','1','--key','emby','--out',join(dir,out),...args],{encoding:'utf8'});
  }
  const result=run('public','--market');
  assert.equal(result.status,0,result.stderr);
  checkPng(readFileSync(join(dir,'public/emby.png')),256,'投稿',true);
  assert.notEqual(run('private').status,0);
  assert.deepEqual(readdirSync(lib),[id+'.webp']);
  assert.deepEqual(readFileSync(file),bytes);
  writeFileSync(file,(await drawing(128)).bytes);
  assert.notEqual(run('wrong','--market').status,0);
});
