import {test} from 'node:test';
import assert from 'node:assert/strict';
import {crc32,deflateSync} from 'node:zlib';
import {PNG} from 'pngjs';
import {keywords} from '../../scripts/catalog.mjs';
import {privateTheme} from '../src/private-theme.js';

const registry=keywords(),origin='http://studio.local:8080',profile='d'.repeat(32);
const png=edge=>PNG.sync.write({width:edge,height:edge,data:Buffer.alloc(edge*edge*4)});
const prefix='data:image/png;base64,',url=bytes=>prefix+bytes.toString('base64');
const bytes=png(256),src=url(bytes);
const raw={id:42,name:'工作室主题',revision:'a'.repeat(64),items:[{name:'Emby Server',src}]};
const load=(data={},studio=origin,account=profile)=>privateTheme({...raw,...data},studio,account,registry);
const items=(...names)=>names.map(name=>({name,src}));

function replace(t,key,value) {
  const old=Object.getOwnPropertyDescriptor(globalThis,key);
  Object.defineProperty(globalThis,key,{configurable:true,value});
  t.after(()=>old?Object.defineProperty(globalThis,key,old):delete globalThis[key]);
}
function decoder(t) {
  const count={calls:0,alive:0,peak:0};
  replace(t,'createImageBitmap',async blob=>{
    count.calls++;
    assert.equal(blob.type,'image/png');
    const {width,height}=PNG.sync.read(Buffer.from(await blob.arrayBuffer()));
    count.peak=Math.max(count.peak,++count.alive);
    return {width,height,close(){count.alive--;}};
  });
  return count;
}

test('局域网无 Web Crypto 时也能按工作室、账号和主题编号稳定隔离，保留标准标签查找键',async t=>{
  decoder(t);
  const theme=await load();
  assert.match(theme.id,/^sun-private-[a-f0-9]{32}$/);
  assert.deepEqual(theme,{id:theme.id,name:raw.name,private:true,revision:raw.revision,
    items:[{name:'Emby Server',key:'emby',aliases:['Emby 影视','Emby 服务器'],src}]});
  assert.ok(registry.get(theme.items[0].key).tags.includes('视频播放器'));
  replace(t,'crypto',undefined);
  const next=await load({revision:'b'.repeat(64),name:'已改名'},origin+'/');
  assert.equal(next.id,theme.id);
  assert.equal(next.revision,'b'.repeat(64));
  const ids=[theme.id,(await load({id:43})).id,(await load({},'https://studio.local:8080')).id,
    (await load({},origin,'a'.repeat(32))).id];
  assert.equal(new Set(ids).size,ids.length);
});

test('自定义名称只产生安全键，显式别名保留独立图稿，调整顺序不改变归属',async t=>{
  decoder(t);
  const names=['Emby Server','Emby','Emby 影视','影音 \" ] { /* 🎧','音乐播放器'];
  const unpack=async list=>(await load({items:items(...list)})).items;
  const rows=await unpack(names);
  assert.deepEqual(rows,(await unpack([...names].reverse())).reverse());
  assert.equal(rows[1].key,'emby');
  assert.deepEqual(rows[1].aliases,['Emby 服务器']);
  for(const row of rows.filter(row=>row!==rows[1])) {
    assert.match(row.key,/^custom-[a-f0-9]{32}$/);
    assert.deepEqual(row.aliases,[]);
  }
  assert.equal(new Set(rows.map(row=>row.key)).size,names.length);
  assert.equal((await unpack(['音乐播放器']))[0].key,rows[4].key);
  assert.equal((await unpack(['Baidu Netdisk','百度网盘']))[1].key,'baidu');
  await assert.rejects(unpack(['Emby',' ＥＭＢ－Ｙ ']),/重名/);
  await assert.rejects(unpack(['音乐播放器',rows[4].key]),/冲突/);
});

test('全部标准名称和别名在私有图稿中仍指向原服务',async t=>{
  decoder(t);
  const theme=await load({items:items(...Array.from(registry.values(),row=>row.title))});
  const fold=text=>text.normalize('NFKC').toLowerCase().replace(/[\s._·‐‑–—-]/gu,'');
  const rules=new Map(theme.items.flatMap(({key,name,aliases})=>
    [key,name,...aliases].map(text=>[fold(text),key])));
  for(const [key,{title,aliases}] of registry)
    for(const text of [key,title,...aliases])assert.equal(rules.get(fold(text)),key,text);
});

test('不同标准项目可保留同名卡片，旧工作室的同名数据仍拒绝歧义',async t=>{
  decoder(t);
  const value={...raw,items:items('Lucky','lucky','私有服务')};
  const read=keys=>privateTheme(value,origin,profile,registry,keys);
  const theme=await read(['lucky','emby',null]);
  assert.deepEqual(theme.items.slice(0,2).map(i=>i.key),['lucky','emby']);
  assert.equal(theme.items[1].name,registry.get('emby').title);
  assert.match(theme.items[2].key,/^custom-/);
  for(const keys of [undefined,[],['lucky','lucky',null],['lucky','a/b',null]])
    await assert.rejects(read(keys));
});

test('只接受规范的根来源、账号、输入结构、编号、名称和版本',async t=>{
  const count=decoder(t);
  for(const address of ['file:///tmp/test','https://user@host','http://host/route','https://host?x','http://[','//host','']) {
    await assert.rejects(load({},address));
  }
  for(const account of ['',null,[],profile+'1','x'.repeat(32)])await assert.rejects(load({},origin,account));
  for(const id of [-1,0,1.1,NaN,Infinity,'1',2**53])await assert.rejects(load({id}));
  for(const revision of ['a','z'.repeat(64),'a'.repeat(65),[raw.revision]])await assert.rejects(load({revision}));
  for(const name of [0,null,'\t','   ','<script>','a\u0000b','a\u202eb','字'.repeat(101),
    'https://example.invalid','file:local','Token=example','API-Key: test']) {
    await assert.rejects(load({name}));
    await assert.rejects(load({items:items(name)}));
  }
  await assert.rejects(load({name:'字'.repeat(81)}));
  await assert.rejects(load({saved:{}}));
  for(const list of [null,{},[],Array(1),[null],[{name:'x'}],[{...raw.items[0],key:'emby'}],
    [{...raw.items[0],aliases:['Plex']}],Array(513).fill(raw.items[0])]){
    await assert.rejects(load({items:list}));
  }
  assert.equal(count.calls,0);
});

test('拦截外链、非规范 Base64、伪装格式、错误尺寸、附加数据和坏校验和',async t=>{
  const count=decoder(t);
  const wrongCRC=Buffer.from(bytes);
  wrongCRC[29]^=1;
  const malformed=[
    null,{},'https://example.invalid/logo.png','data:image/svg+xml;base64,AAAA',
    src.replace('png','png;charset=utf-8'),src+'#x',src+'\n',src+'==',src.slice(0,-1),
    src.replace(/gg==$/,'gh=='),prefix+'A'.repeat(393220),url(Buffer.alloc(128)),
    url(png(64)),url(Buffer.concat([bytes,Buffer.alloc(1)])),url(bytes.subarray(0,-12)),url(wrongCRC)
  ];
  for(const invalid of malformed)await assert.rejects(load({items:[{name:'a',src:invalid}]}));
  assert.equal(count.calls,0);
});

test('结构和 CRC 均正常但压缩数据内含非法行过滤器时实际解码失败',async t=>{
  const count=decoder(t);
  const pixels=Buffer.alloc((256*4+1)*256);
  pixels[0]=5; // Only row filters 0–4 are defined by PNG.
  const idat=deflateSync(pixels),end=41+idat.length;
  const corrupt=Buffer.concat([bytes.subarray(0,41),idat,bytes.subarray(-16)]);
  corrupt.writeUInt32BE(idat.length,33);
  corrupt.writeUInt32BE(crc32(corrupt.subarray(37,end)),end);
  await assert.rejects(load({items:[...raw.items,{name:'坏图',src:url(corrupt)}]}),/完整/);
  assert.equal(count.calls,2);
  assert.equal(count.alive,0);
});

test('限制 64 MiB 总量，最多 512 张，分批解码并及时释放位图',async t=>{
  const count=decoder(t);
  const large=prefix+'A'.repeat(392400);
  assert.ok(171*large.length<64*1024*1024); // 名称的 UTF-8 字节也应计入上限。
  await assert.rejects(load({items:Array.from({length:171},(_,i)=>({name:'图'.repeat(20)+i,src:large}))}),/64 MiB/);
  assert.equal(count.calls,0);
  const result=await load({items:Array.from({length:512},(_,i)=>({name:'图'+i,src}))});
  assert.equal(result.items.length,512);
  assert.equal(count.calls,512);
  assert.ok(count.peak>0 && count.peak<=4);
  assert.equal(count.alive,0);
});

test('不支持 ImageBitmap 时调用浏览器图片解码并复核实际尺寸',async t=>{
  replace(t,'createImageBitmap',undefined);
  let size=256,cleared=0;
  replace(t,'Image',class {
    async decode(){
      assert.equal(this.src,src);
      this.naturalHeight=256;
      this.naturalWidth=size;
    }
    removeAttribute(key){assert.equal(key,'src');cleared++;}
  });
  await load();
  size=1;
  await assert.rejects(load(),/完整/);
  assert.equal(cleared,2);
});
