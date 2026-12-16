import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {existsSync,mkdirSync,mkdtempSync,readdirSync,readFileSync,rmSync,statSync,utimesSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {fileURLToPath} from 'node:url';
import {PNG} from 'pngjs';
import sharp from 'sharp';
import {keywords,checkPng} from '../../scripts/catalog.mjs';
import {canonical} from '../../scripts/catalog-market.mjs';

const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const cli=fileURLToPath(new URL('../library.mjs',import.meta.url));
const load=file=>JSON.parse(readFileSync(file));

function tile(color,side=256){
  const png=new PNG({width:side,height:side,fill:true});
  const margin=side/32;
  for(let y=margin;y<side-margin;y++)for(let x=margin;x<side-margin;x++){
    const at=(y*side+x)*4;
    png.data[at]=color;
    png.data[at+3]=255;
  }
  return PNG.sync.write(png);
}

function fixture(t){
  const dir=mkdtempSync(join(tmpdir(),'icon-library-publish-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const docs=join(dir,'projects'),input=join(dir,'input'),png=join(dir,'icons256');
  const index=join(dir,'index.json'),projects={};
  mkdirSync(docs);mkdirSync(input);
  // Use the required names and one real packed image for a compact offline fixture.
  const sample=load(new URL('../library/x.json',import.meta.url)).icons['sun-ios4'][0];
  for(const {key,title,aliases,tags,required} of keywords().values()){
    if(!required)continue;
    const doc=canonical({schema:1,key,title,aliases,tags,icons:{'sun-ios4':[sample]}});
    const hash=projects[key]=sha(doc);
    writeFileSync(join(docs,hash+'.json'),doc);
  }
  writeFileSync(index,canonical({schema:1,version:1,projects}));
  writeFileSync(join(input,'project.json'),JSON.stringify({key:'test-service',title:'测试项目',aliases:[],tags:['测试']}));
  function save(theme,bytes,file='default.png'){
    mkdirSync(join(input,theme),{recursive:true});
    writeFileSync(join(input,theme,file),bytes);
  }
  const put=(...flags)=>execFileSync(process.execPath,[cli,'put',dir,input,...flags],{stdio:'pipe',encoding:'utf8'});
  return {png,docs,index,save,put};
}

test('put 发布按原始摘要寻址的纯净 256 PNG，保留 64 和 256 WebP，重复导入不写入',async t=>{
  const {png,docs,index,save,put}=fixture(t);
  const approved=tile(80);
  save('sun-ios4',approved);
  save('sun-ios4',tile(160),'second.png');
  save('sun-frosted',await sharp(tile(120,640)).withMetadata().png().toBuffer());
  put();
  const head=load(index);
  assert.equal(head.version,2);
  const id=head.projects['test-service'],project=load(join(docs,id+'.json'));
  assert.equal(sha(canonical(project)),id);
  assert.equal(project.icons['sun-ios4'].length,2);
  assert.equal(project.icons['sun-ios4'][0].id,sha(approved));
  assert.equal(readdirSync(png).length,2);
  for(const [primary] of Object.values(project.icons)){
    assert.deepEqual(Object.keys(primary).sort(),['id','image','preview']);
    const bytes=readFileSync(join(png,primary.id+'.png'));
    assert.equal(checkPng(bytes,256,'正选',true),primary.id);
    assert.equal((await sharp(bytes).webp({quality:57,alphaQuality:100,effort:4}).toBuffer()).toString('base64'),primary.image);
    assert.equal((await sharp(Buffer.from(primary.preview,'base64')).metadata()).width,64);
  }
  const files=[index,join(docs,id+'.json'),...readdirSync(png).map(name=>join(png,name))];
  for(const file of files)utimesSync(file,123456789,123456789);
  put();
  for(const file of files)assert.equal(statSync(file).mtimeMs,123456789000);
  save('sun-ios4',tile(35));
  assert.throws(()=>put(),/--replace/);
  assert.deepEqual(load(index),head);
  assert.equal(readdirSync(png).length,2);
  put('--replace');
  assert.equal(load(index).version,3);
  assert.equal(readdirSync(png).length,3);
  assert.deepEqual(readFileSync(join(png,sha(approved)+'.png')),approved);
});

test('put 遇到同名但内容不符的 PNG 时拒绝覆盖，不写其他主题或更新索引',t=>{
  const {png,docs,index,save,put}=fixture(t);
  const before=readFileSync(index),entries=readdirSync(docs);
  const one=tile(77),two=tile(88),file=join(png,sha(two)+'.png');
  save('sun-ios4',one);save('sun-macos',two);
  mkdirSync(png);
  writeFileSync(file,'保留此文件');
  assert.throws(()=>put('--replace'),/已有正选 PNG 与摘要不符/);
  assert.equal(readFileSync(file,'utf8'),'保留此文件');
  assert.ok(!existsSync(join(png,sha(one)+'.png')));
  assert.deepEqual(readFileSync(index),before);
  assert.deepEqual(readdirSync(docs),entries);
});
