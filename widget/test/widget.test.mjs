import {fileURLToPath} from 'node:url';
import {readFileSync} from 'node:fs';
import {coreCatalog} from '../core.mjs';
import {assetBytes,loadCatalog,keywords} from '../../scripts/catalog.mjs';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import AdmZip from 'adm-zip';
import sharp from 'sharp';
import {resolve} from 'node:path';
import {createPicker} from '../../picker.mjs';
import {appConfig} from '../config/app.config.js';

const variants=JSON.parse(readFileSync(new URL('../alternatives.json',import.meta.url)));
const x=JSON.parse(readFileSync(new URL('../library/x.json',import.meta.url)));
const drawings=new Set(Object.values(variants).flatMap(rows=>Object.values(rows).flat()));
const builtins=loadCatalog().filter(t=>t.platform==='sun'&&t.builtin);
const extras=Object.values(x.icons).flatMap(rows=>rows.slice(1).map(art=>art.id));
for(const alt of extras)drawings.add(alt);
const core=coreCatalog();
const offline=new Set(core.flatMap(t=>t.icons.map(i=>i.small)));
test('七套离线主题各含同一批 48 个必备项目，合计 336 张正选',()=>{
  const required=new Set([...keywords()].filter(([,row])=>row.required).map(([key])=>key));
  assert.equal(required.size,48);
  assert.equal(core.length,7);
  for(const theme of core){
    assert.equal(theme.icons.length,48);
    assert.deepEqual(new Set(theme.icons.map(row=>row.key)),required,theme.name);
  }
  assert.equal(offline.size,336);
});
const primaries=new Set(builtins.flatMap(t=>t.icons.map(i=>i.small)));
// A WebP encoder can blur or quantize an otherwise clean PNG outline.
// Check the delivered pixels, including faint nonzero alpha on the outside.
async function checkOutline(id,bytes){
  const {data,info}=await sharp(bytes).raw().toBuffer({resolveWithObject:true});
  assert.deepEqual([info.width,info.height,info.channels],[256,256,4],id);
  const source=primaries.has(id) && await sharp(assetBytes(id,256)).extractChannel('alpha').raw().toBuffer();
  let left=256,top=256,right=-1,bottom=-1;
  for(let i=0;i<256*256;i++){
    const alpha=data[4*i+3];
    if(source && source[i]!==alpha)assert.fail(id+' 默认图转 WebP 后透明度改变，像素 '+i);
    if(!alpha)continue;
    const x=i%256,y=Math.floor(i/256);
    left=Math.min(left,x);right=Math.max(right,x);
    top=Math.min(top,y);bottom=Math.max(bottom,y);
  }
  assert.ok(left>=8 && top>=8 && right<=247 && bottom<=247,id+' 透明边距不足 8 像素');
  assert.equal(Math.max(right-left+1,bottom-top+1),240,id+' 主体长边不符');
}
test('备选只属于对应的内置风格主题和应用，不改变每套的项目数',()=>{
  assert.deepEqual(Object.keys(variants).sort(),builtins.map(t=>t.id).filter(id=>id!=='sun-original').sort());
  for (const theme of builtins) {
    if(theme.id==='sun-original')continue;
    const rows=variants[theme.id];
    // Check from the catalog side too. An adopted icon with a lost sheet ID
    // would otherwise disappear from the manifest and escape every check.
    for(const {key} of theme.icons){
      const count=key===x.key?x.icons[theme.id].length-1:rows[key]?.length;
      assert.ok(count>=2,theme.id+'/'+key+' 应保留同组备选');
    }
    for(const [key,ids] of Object.entries(rows)){
      assert.ok(theme.icons.some(item=>item.key===key));
      assert.ok(ids.length && new Set(ids).size===ids.length);
      for(const id of ids)assert.ok(!primaries.has(id));
    }
  }
  assert.equal(variants['sun-skeuomorphic']['icon-themes'].length,3);
});

for (const dock of [false, true]) {
  const config=appConfig(dock);
  test('分发包校验 '+config.microAppId,async()=>{
    const archive=new AdmZip(resolve(process.env.WIDGET_OUTPUT||fileURLToPath(new URL('../packages',import.meta.url)),config.microAppId+'-'+config.version+'.zip'));
    const meta=JSON.parse(archive.readAsText('app.json')), js=archive.readAsText('main.js');
    assert.deepEqual(meta.permissions,['iframe','dataNode']);
    assert.deepEqual(meta.dataNodes,{iconCatalog:{scope:'user',isPublic:false}});
    assert.equal(meta.debug,false);
    assert.equal(meta.microAppId,config.microAppId);
    const icon=archive.readFile(meta.icon);
    assert.equal((await sharp(icon).metadata()).format,'png');
    assert.ok(icon.byteLength<=512*1024);
    assert.equal(icon.readUInt32BE(16),256);
    assert.equal(icon.readUInt32BE(20),256);
    assert.equal(meta.components.pages['themes-picker'].type,'main');
    assert.ok(meta.components.widgets['themes-card']);
    assert.ok(js.includes('.fixed-element'));
    assert.equal(js.includes('打开 Icon-themes'),!dock);
    assert.equal(js.includes('.item-card-box'),true);
    assert.ok(meta.appInfo.appName.startsWith('Icon-themes'));
    const size=archive.toBuffer().length;
    assert.ok(size<2_000_000);
    const images=archive.getEntries().filter(f=>f.entryName.startsWith('icons/'));
    assert.equal(images.length,336);
    assert.deepEqual(new Set(images.map(f=>f.entryName)),new Set([...offline].map(id=>'icons/'+id+'.webp')));
    for(const file of images){
      const bytes=file.getData();
      assert.equal(bytes.toString('ascii',8,12),'WEBP');
      const id=file.entryName.slice(6,-5);
      assert.ok(!drawings.has(id));
      await checkOutline(id,bytes);
    }
    assert.ok(!js.includes('nas-luminous') && !js.includes('主题提示词'));
    assert.doesNotMatch(js,/\bXMLHttpRequest\b|192\.168\./);
    for (const file of ['main','themes','card','dock','local-theme','gallery']) {
      // The SunPanel SDK itself can fetch its own localization resources.
      const own=readFileSync(new URL('../src/'+file+'.js',import.meta.url),'utf8');
      assert.doesNotMatch(own,/\bfetch\(|\bXMLHttpRequest\b|\beval\(/);
    }
  });
}
test('配对、最小权限、市场、批量应用、撤销和修改密码失效',async()=>{
  const db=new DatabaseSync(':memory:');
  let version='v1';
  const actions=[];
  const picker=createPicker({lastWrite:()=>1722222222222,action:async(op,data)=>{
    actions.push(op);
    if(op==='pickerThemes')return [{id:2}];
    if(op==='market')return {themes:[{slug:'test'}]};
    if(op==='install')return {id:4};
    if(op==='applyTheme')return {applied:{1:'small',2:'small2'},changed:1};
    throw Error('unexpected '+op);
  }},db,()=>version,()=>30);
  const pair=async()=>{
    const {code,proof}=await picker('pair',{});
    await assert.rejects(picker('approve',{code},false));
    await assert.rejects(picker('exchange',{code,proof:'wrong'}));
    assert.deepEqual(await picker('exchange',{code,proof}),{waiting:true});
    await picker('approve',{code},true);
    const {token}=await picker('exchange',{code,proof});
    await assert.rejects(picker('exchange',{code,proof}));
    return token;
  };
  for(const op of ['market','install','list','status','preview','coverage','apply','unpair']) {
    assert.ok((await picker(op,{},true,'')).unauthorized);
    assert.ok((await picker(op,{},false,'invalid')).unauthorized);
  }
  const token=await pair();
  const call=(op,data={})=>picker(op,data,false,token);
  assert.equal((await call('list')).themes[0].id,2);
  assert.deepEqual(await call('status'),{write:1722222222222});
  assert.equal((await call('market')).themes[0].slug,'test');
  assert.deepEqual(await call('install',{slug:'test'}),{id:4});
  assert.deepEqual(await call('apply',{theme:2}),{applied:2,changed:1});
  await assert.rejects(call('deleteTheme'));
  assert.deepEqual(actions,['pickerThemes','market','install','applyTheme']);
  await call('unpair');
  assert.ok((await call('market')).unauthorized);
  assert.ok((await call('status')).unauthorized);
  const second=await pair(),pending=await picker('pair',{});
  await picker('approve',pending,true);
  version='v2';
  assert.ok((await picker('install',{},false,second)).unauthorized);
  await assert.rejects(picker('exchange',pending));
  db.close();
});
