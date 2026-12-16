import assert from 'node:assert/strict';
import {mkdtempSync,readFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import test from 'node:test';
import {PNG} from 'pngjs';
import {library} from '../library.mjs';
import {keywords,loadCatalog} from '../scripts/catalog.mjs';
import {canonical,indexURL,summary} from '../scripts/catalog-market.mjs';
import {hash,writeTheme} from '../scripts/catalog-share.mjs';

const repo='fixture/market', index=indexURL(repo), slug='sun-harbor';
const base='https://raw.githubusercontent.com/fixture/harbor/'+'a'.repeat(40)+'/';
const keys=[...keywords().values()].filter(a=>a.required).map(a=>a.key);
const offline={...loadCatalog().find(t=>t.id==='sun-macos'),builtin:false};

// All requests, even invalid ones, are observed in memory. No GitHub access.
function fixture(t,marketRepo=repo){
  const dir=mkdtempSync(join(tmpdir(),'studio-community-'));
  const db=new DatabaseSync(':memory:');
  t.after(()=>{db.close();rmSync(dir,{recursive:true,force:true})});
  db.exec(`CREATE TABLE items(id INTEGER PRIMARY KEY,title TEXT,ref TEXT UNIQUE,image TEXT);
    CREATE TABLE themes(id INTEGER PRIMARY KEY,name TEXT,icons TEXT,editor TEXT);
    CREATE TABLE shape_icons(source TEXT PRIMARY KEY,image TEXT);
    CREATE TABLE shape_smalls(master TEXT PRIMARY KEY,small TEXT);
    CREATE TABLE icon_masters(small TEXT PRIMARY KEY,master TEXT);`);
  const files=new Map(), calls=[], stored=[];
  const state={active:0,peak:0,delay:null};
  function publish(version=1){
    const path=join(dir,String(version));
    const icons=keys.map((key,i)=>{
      const p=new PNG({width:256,height:256,fill:true});
      for(let y=32;y<224;y++)for(let x=32;x<224;x++){
        const offset=(256*y+x)*4;
        p.data[offset]=i;
        p.data[offset+1]=version;
        p.data[offset+3]=255;
      }
      return {key,bytes:PNG.sync.write(p)};
    });
    const manifest=writeTheme(path,{id:slug,name:'海港',author:'公开作者',category:'玻璃',version},icons);
    const url=base+version+'/theme.json';
    const entry={...summary(manifest),url,sha256:hash(canonical(manifest))};
    files.set(index,{schema:1,themes:[entry]});
    files.set(url,manifest);
    manifest.parts.forEach((_,i)=>{
      const name='part-'+i+'.json';
      files.set(base+version+'/'+name,JSON.parse(readFileSync(join(path,name))));
    });
    return entry;
  }
  async function read(url){
    assert.ok(!db.isTransaction,'不得在 SQLite 事务内发请求');
    calls.push(url);
    state.peak=Math.max(state.peak,++state.active);
    try{
      await state.delay?.(url);
      if(!files.has(url))throw Error('未找到文件');
      return structuredClone(files.get(url));
    }finally{state.active--}
  }
  const {market}=library({db,nas:false,marketRepo,read,bundles:[offline],
    items:()=>db.prepare('SELECT * FROM items').all(),
    storeFile:(data,mime)=>{assert.equal(mime,'image/png');stored.push(data)}});
  return {market,publish,db,files,calls,stored,state};
}

test('空配置和无效路径继续同步返回本地市场，不发请求',t=>{
  for(const setting of ['','../bad','https://example.invalid/market']){
    const {market,calls}=fixture(t,setting);
    assert.equal(market('market').marketRepo,'');
    assert.equal(market('market').themes.length,1);
    assert.throws(()=>market('install',{slug}),/主题不存在/);
    assert.equal(calls.length,0);
  }
});

test('列表仅取索引，可见时取四枚预览，详情和安装复用已验证 256 图稿，升级保留编辑',async t=>{
  const {market,publish,db,calls,stored}=fixture(t);
  const entry=publish();
  const page=await market('market');
  assert.deepEqual(calls,[index]);
  assert.equal(page.marketRepo,repo);
  assert.equal(page.themes.length,2);
  const theme=page.themes[1];
  assert.ok(theme.community && !theme.builtin && !theme.installed);
  assert.deepEqual(theme.samples,[]);
  assert.equal(theme.entries.length,keys.length);
  assert.ok(theme.entries.find(i=>i.key==='emby').aliases.includes('Emby Server'));
  assert.ok(theme.entries.every(i=>!i.src));
  const [preview]=await Promise.all(Array.from({length:6},()=>market('market',{slug,preview:true})));
  assert.deepEqual(calls,[index,entry.url]);
  assert.equal(preview.samples.length,4);
  for(const image of preview.samples){
    assert.equal(PNG.sync.read(Buffer.from(image.src.split(',')[1],'base64')).width,64);
  }
  const {entries}=await market('market',{slug});
  assert.equal(entries.length,keys.length);
  assert.equal(stored.length,0);
  const requests=calls.length;
  const {id}=await market('install',{slug});
  assert.equal(calls.length,requests);
  assert.equal(stored.length,keys.length);
  assert.ok(stored.every((b,i)=>b.readUInt32BE(16)===256 && b.readUInt32BE(20)===256 &&
    entries[i].src==='data:image/png;base64,'+b.toString('base64')));
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM shape_smalls WHERE master=small').get().n,keys.length);
  assert.equal((await market('install',{slug})).id,id);
  db.prepare('UPDATE themes SET name=? WHERE id=?').run('私有编辑',id);
  publish(2);
  assert.equal((await market('market')).themes[1].update,true);
  const next=await market('install',{slug});
  assert.notEqual(next.id,id);
  assert.equal(db.prepare('SELECT name FROM themes WHERE id=?').get(id).name,'私有编辑');
  assert.equal(stored.length,keys.length*2);
});

test('无效索引、伪造内置主题和未审核来源均保留本地清单，损坏分片不写库',async t=>{
  const {market,publish,files,stored,calls,db}=fixture(t);
  const entry=publish();
  for(const malicious of [null,{...entry,id:offline.id},{...entry,url:'https://example.invalid/theme.json'}]){
    files.set(index,{schema:1,themes:[malicious]});
    const page=await market('market');
    assert.ok(page.marketWarning && page.marketRepo===repo);
    assert.deepEqual(page.themes.map(t=>t.slug),[offline.id]);
  }
  files.delete(index);
  assert.equal((await market('market')).themes.length,1);
  assert.ok(calls.every(url=>url===index));
  files.set(index,{schema:1,themes:[entry]});
  await market('market');
  await assert.rejects(market('market',{slug:'sun-other',url:entry.url}),/主题不存在/);
  const manifest=files.get(entry.url), saved=manifest.preview;
  manifest.preview=saved.slice().reverse();
  await assert.rejects(market('market',{slug,preview:true}),/校验/);
  manifest.preview=saved;
  files.get(base+'1/part-0.json').reverse();
  await assert.rejects(market('install',{slug}),/校验/);
  assert.equal(stored.length,0);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM themes').get().n,0);
});

test('并发预览受限，审核撤下时未完成的安装不能写入数据库',async t=>{
  const {market,publish,files,stored,state}=fixture(t);
  const entry=publish(), manifest=files.get(entry.url);
  for(let i=1;i<9;i++){
    const extra={...manifest,id:slug+'-'+i};
    const url=base+'other-'+i+'/theme.json';
    files.get(index).themes.push({...summary(extra),url,sha256:hash(canonical(extra))});
    files.set(url,extra);
  }
  const list=await market('market');
  state.delay=()=>new Promise(resolve=>setImmediate(resolve));
  await Promise.all(list.themes.filter(t=>t.community).map(t=>market('market',{slug:t.slug,preview:true})));
  assert.ok(state.peak<=3);
  const ready=Promise.withResolvers(), resume=Promise.withResolvers();
  state.delay=async url=>{
    if(url.endsWith('part-0.json')){ready.resolve();await resume.promise}
  };
  const pending=market('install',{slug});
  await ready.promise;
  files.set(index,{schema:1,themes:[]});
  assert.equal((await market('market')).themes.length,1);
  resume.resolve();
  await assert.rejects(pending,/已变更/);
  assert.equal(stored.length,0);
});

test('错误复用旧摘要时拒绝把缓存图稿当作另一套主题',async t=>{
  const {market,publish,files,stored}=fixture(t);
  const entry=publish();
  await market('market');
  await market('market',{slug});
  const forged={...entry,id:'sun-copy',name:'伪造条目'};
  files.set(index,{schema:1,themes:[forged]});
  await market('market');
  await assert.rejects(market('install',{slug:forged.id}),/校验/);
  assert.equal(stored.length,0);
});

test('工作室作者页只读已收录的仓库介绍，合并并发读取并拒绝已撤回的主题',async t=>{
  const {market,publish,calls,files,stored,state}=fixture(t);
  const entry=publish();
  const result=await market('market');
  const creator=result.themes[1].creator;
  assert.equal(result.themes[0].creator,undefined);
  assert.deepEqual(creator,{id:'fixture',name:'公开作者',repo:'fixture/harbor',url:'https://github.com/fixture/harbor',bio:''});
  const profileURL=entry.url.replace('theme.json','author.json');
  files.set(profileURL,{schema:1,bio:'海边的玻璃'});
  const req=()=>market('market',{slug,profile:true,url:'https://untrusted.invalid'});
  const [a,b]=await Promise.all([req(),req()]);
  assert.equal(a.profile.bio,'海边的玻璃');
  assert.deepEqual(a,b);
  assert.deepEqual(calls,[index,profileURL]);
  assert.equal(stored.length,0);
  files.delete(profileURL);
  assert.deepEqual(await req(),{profile:creator});
  let unblock,started;
  const entered=new Promise(resolve=>{started=resolve});
  state.delay=url=>url===profileURL?new Promise(resolve=>{unblock=resolve;started()}):null;
  const pending=req();await entered;
  files.set(index,{schema:1,themes:[]});await market('market');
  unblock();
  await assert.rejects(pending,/已变更/);
  await assert.rejects(req(),/主题不存在/);
});
