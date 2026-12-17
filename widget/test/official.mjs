// Validate an actual static directory without exposing a test browser to
// any remote host. Run after generating the public icon-library directory.
import {readFileSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {gunzipSync} from 'node:zlib';
import assert from 'node:assert/strict';
import sharp from 'sharp';
import {libraryRoot} from '../../scripts/catalog-official.mjs';
import {coreCatalog} from '../core.mjs';
import {librarySync} from '../src/default-library.js';

if(!process.argv[2])throw Error('请传入已生成的 icon-library 目录');
const dir=resolve(process.argv[2]);
const read=path=>JSON.parse(readFileSync(join(dir,path)));
const baseline=JSON.parse(readFileSync(new URL('../library-index.json',import.meta.url)));
const themes=coreCatalog();
const index=read('index.json');
assert.deepEqual(read('previous-alternatives.json'),JSON.parse(readFileSync(
  new URL('../src/previous-alternatives.json',import.meta.url))));
const seen=new Map(),loaded=new Map(),storage=new Map();
let online=true,decodes=0;
const cache={get:async key=>storage.get(key),set:async(key,value)=>storage.set(key,value)};
const network={async request({request:{targetUrl,method}}){
  assert.ok(online);
  assert.equal(method,'GET');assert.ok(targetUrl.startsWith(libraryRoot));
  const path=targetUrl.slice(libraryRoot.length);
  assert.match(path,/^(index|projects\/[a-f0-9]{64}|previews\/\d+\/sun-[a-z0-9-]+)\.json$/);
  seen.set(path,(seen.get(path)||0)+1);
  return {status:200,data:read(path)};
}};
async function decode(base64,edge){
  const bytes=Buffer.from(base64,'base64');
  const file=sharp(bytes);
  const {width,height,format}=await file.metadata();
  assert.deepEqual([width,height,format],[edge,edge,'webp']);
  const {data,info}=await file.raw().toBuffer({resolveWithObject:true});
  if(edge===256){
    assert.equal(info.channels,4);
    let left=256,top=256,right=-1,bottom=-1;
    for(let i=0;i<256*256;i++){
      if(!data[i*4+3])continue;
      const x=i%256,y=Math.floor(i/256);
      left=Math.min(left,x);right=Math.max(right,x);
      top=Math.min(top,y);bottom=Math.max(bottom,y);
    }
    assert.ok(left>=8 && top>=8 && right<=247 && bottom<=247,'主体边距不足');
    assert.equal(Math.max(right-left+1,bottom-top+1),240,'主体长边不符');
  }
  decodes++;
  return bytes;
}
let previews;
const open=()=>librarySync({baseline,cache,network,themes,decode,publish(projects,sets){
  for(const p of projects)loaded.set(p.key,p);
  previews=sets;
}});
const client=open();
await client.refresh();
assert.deepEqual([...seen.keys()],['index.json']);
for(const t of themes){
  await client.preview(t.id);
  const rows=previews.get(t.id);
  assert.ok(rows);
  for(const i of t.icons)assert.equal(rows[i.key].id,i.small);
}
assert.equal(seen.size,8);
const keys=Object.keys(index.projects);
for(let i=0;i<keys.length;i+=4)await Promise.all(keys.slice(i,i+4).map(key=>client.project(key)));
assert.equal(loaded.size,keys.length);
assert.equal(seen.size,8+keys.length);
assert.ok([...seen.values()].every(n=>n===1));
let primary=0,alternates=0;
for(const theme of themes){
  const rows=previews.get(theme.id);
  assert.deepEqual(Object.keys(rows).sort(),keys.filter(k=>loaded.get(k).icons[theme.id]).sort());
  for(const [key,tile] of Object.entries(rows)){
    const project=loaded.get(key),arts=project.icons[theme.id];
    assert.equal(tile.id,arts[0].id);
    assert.equal(tile.preview,arts[0].preview);
    assert.equal(tile.title,project.title);
    assert.deepEqual(tile.aliases,project.aliases);
    assert.deepEqual(tile.tags,project.tags);
    primary++;
    alternates+=arts.length-1;
  }
  assert.equal(loaded.get('x').icons[theme.id].length,3);
}
client.close();
previews=undefined;
online=false;
const fresh=open();
await fresh.restore();
await fresh.preview('sun-ios4');
await fresh.project('x');
assert.ok(previews.has('sun-ios4'));
assert.equal((await fresh.project('x')).icons['sun-ios4'].length,3);
fresh.close();
// Exercise the same one-shot static payload as the online client.
const archive='full/'+index.version+'/library.json';
const body=JSON.parse(gunzipSync(readFileSync(join(dir,archive+'.gz'))));
const requested=[];
const payloadCache=new Map();
const one=()=>librarySync({baseline,themes,decode,cache:payloadCache,
  network:{async request(arg){
    const path=arg.request.targetUrl.slice(libraryRoot.length);
    assert.deepEqual(arg,{request:{targetUrl:libraryRoot+path,method:'GET'}});
    requested.push(path);
    if(path==='index.json')return index;
    if(path===archive)return body;
    throw Error('unexpected '+path);
  }},publish(projects){
    assert.equal(projects.length,keys.length);
    for(const row of projects)assert.deepEqual(row,loaded.get(row.key));
  }});
const cold=one();
await cold.refresh();
await Promise.all([cold.complete(),cold.complete()]);
assert.ok(cold.ready);
cold.close();
const warm=one();
await warm.complete();
assert.ok(warm.ready);
await warm.preview('sun-macos');
const logos=JSON.parse(readFileSync(new URL('../cloud-icons.json',import.meta.url)));
for(const key of ['x',...Object.keys(logos)]){
  assert.equal(Object.keys((await warm.project(key)).icons).length,7);
}
warm.close();
assert.deepEqual(requested,['index.json',archive]);
console.log('PASS cold official index + one snapshot, warm restore without any further requests');
console.log('PASS official library',JSON.stringify({version:index.version,projects:keys.length,primary,alternates,decodes,requests:seen.size,offline:true}));
