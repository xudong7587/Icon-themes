import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash,randomBytes} from 'node:crypto';
import {once} from 'node:events';
import {existsSync,mkdirSync,mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {gunzipSync} from 'node:zlib';
import {canonical} from '../scripts/catalog-market.mjs';
import {sunThemeOrder} from '../scripts/catalog.mjs';
import {cloudServer} from './server.mjs';
import {mirror} from './mirror.mjs';

const digest=data=>createHash('sha256').update(data).digest('hex');
const json=url=>JSON.parse(readFileSync(url));
const baseline=json(new URL('../widget/library-index.json',import.meta.url));
const sample=json(new URL('../widget/library/x.json',import.meta.url)).icons['sun-luminous'][0];

// Reuse a small valid tile under the real project keys. Start at an older
// mirror that has the individual project files but no bootstrap snapshot.
function fixture(t){
  const root=mkdtempSync(join(tmpdir(),'icon-cloud-full-')),dir=join(root,'library');
  t.after(()=>rmSync(root,{recursive:true,force:true}));
  mkdirSync(join(dir,'projects'),{recursive:true});
  const keys=Object.keys(baseline.projects),projects={};
  const make=(key,title)=>canonical({schema:1,key,title,tags:['应用'],aliases:[],
    icons:Object.fromEntries(sunThemeOrder.map(slug=>[slug,[sample]]))});
  for(const key of keys){
    const data=make(key,key);
    projects[key]=digest(data);
    writeFileSync(join(dir,'projects',projects[key]+'.json'),data);
  }
  writeFileSync(join(dir,'index.json'),canonical({schema:1,version:2,projects}));
  const index={schema:1,version:1,projects};
  function refresh(update,corrupt=false){
    const key=keys[0],data=make(key,update||key);
    if(update){index.version++;projects[key]=digest(data)}
    return mirror({dir,source:path=>{
      if(path==='index.json')return canonical(index);
      assert.equal(path,'projects/'+projects[key]+'.json');
      return corrupt?'{}':data;
    }});
  }
  return {dir,refresh,root};
}

test('bootstrap archive and resumable parts have exactly the same content as the immutable index',async t=>{
  const {dir,refresh,root}=fixture(t);
  assert.deepEqual(await refresh(),{version:2,changed:false});
  assert.equal((await refresh('新版')).version,3);
  const server=cloudServer({libraryDir:dir,dataDir:join(root,'store'),ownerHash:randomBytes(32).toString('hex')});
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  t.after(async()=>{
    server.close();server.closeAllConnections();
    await once(server,'close');
  });
  const api='http://127.0.0.1:'+server.address().port+'/';
  const get=(path,headers={},method='GET')=>fetch(api+'icon-library/'+path,{method,headers});
  const file='full/3/library.json',index=await (await get('index.json')).json();
  const raw=readFileSync(join(dir,file+'.gz')),expected=gunzipSync(raw);
  for(const [encoding,compressed] of [['gzip',true],['identity',false],['gzip;q=0',false]]){
    const res=await get(file,{'accept-encoding':encoding});
    assert.equal(res.status,200);
    assert.equal(res.headers.get('vary'),'Accept-Encoding');
    assert.equal(res.headers.get('content-encoding'),compressed?'gzip':null);
    assert.equal(Number(res.headers.get('content-length')),compressed?raw.length:expected.length);
    assert.ok(Buffer.from(await res.arrayBuffer()).equals(expected));
    assert.equal((await get(file,{'if-none-match':res.headers.get('etag')})).status,304);
  }
  assert.equal((await get(file,{},'HEAD')).status,200);
  assert.equal((await get('previews/3/sun-ios4.json',{},'HEAD')).status,200);
  assert.equal((await get(file,{authorization:'Bearer unused'})).status,400);
  assert.equal((await get(file+'.gz')).status,404);
  assert.equal((await get('full/22/library.json')).status,404);
  const doc=JSON.parse(expected),manifest=await (await get('full/3/manifest.json')).json();
  assert.equal(doc.schema,1);assert.equal(doc.version,index.version);
  assert.equal(manifest.schema,1);assert.equal(manifest.version,index.version);
  assert.ok(manifest.parts.length>1);
  const loaded=new Set();
  let n=0;
  for(const {sha256,keys} of manifest.parts){
    const part=await (await get('full/'+sha256+'.json')).text();
    assert.equal(digest(part),sha256);
    assert.ok(Buffer.byteLength(part)<=1048576);
    const bundle=JSON.parse(part);
    assert.equal(bundle.schema,1);
    assert.deepEqual(bundle.projects.map(p=>p.key),keys);
    for(const p of bundle.projects){
      assert.equal(digest(canonical(p)),index.projects[p.key]);
      assert.deepEqual(p,doc.projects[n++]);
      assert.ok(!loaded.has(p.key));loaded.add(p.key);
    }
  }
  assert.equal(n,doc.projects.length);
  assert.equal(n,Object.keys(index.projects).length);
  assert.deepEqual(await (await fetch(api+'api/v1/market')).json(),{themes:[],authors:[]});
});

test('refresh commits the index last, reuses stable parts and only expires superseded full archives',async t=>{
  const {dir,refresh}=fixture(t);
  const archive=v=>join(dir,'full',String(v),'library.json.gz');
  const manifest=v=>json(join(dir,'full',String(v),'manifest.json'));
  await refresh();
  const first=manifest(2);
  await assert.rejects(refresh('损坏稿',true));
  assert.equal(json(join(dir,'index.json')).version,2);
  assert.ok(existsSync(archive(2)));
  assert.equal((await refresh('新名称')).version,4);
  assert.equal((await refresh('重命名')).version,5);
  assert.ok(existsSync(archive(5)) && existsSync(archive(4)));
  assert.equal(existsSync(archive(2)),false);
  assert.deepEqual(manifest(2),first);
  assert.ok(first.parts.some(p=>manifest(5).parts.some(q=>p.sha256===q.sha256)));
  for(const part of first.parts)
    assert.equal(digest(readFileSync(join(dir,'full',part.sha256+'.json'))),part.sha256);
  assert.equal(json(join(dir,'index.json')).version,5);
});
