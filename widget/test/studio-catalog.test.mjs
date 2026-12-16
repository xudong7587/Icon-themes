import test from 'node:test';
import assert from 'node:assert/strict';
import {editorChoices,findChoice} from '../src/studio-catalog.js';
import {pairedStudio} from '../src/studio-writes.js';
import {editorCatalog} from '../../public/picker-local.js';

test('按安装来源合并内置主题，重名副本仍可选，切换和恢复不重复',()=>{
  const base={id:'sun-macos',name:'Macos'},other={id:'sun-ios4'};
  const theme={id:'sun-private-a',base:base.id,name:'改名后'},copy={id:'sun-private-b',name:'Macos'};
  for(const active of [base,{...theme}]){
    const choices=editorChoices([base,other],active,[copy,theme]);
    assert.deepEqual(choices,[theme,copy,other]);
    assert.equal(findChoice(choices,base.id),theme);
    assert.equal(findChoice(choices,copy.id),copy);
    assert.equal(findChoice(choices,undefined),undefined);
  }
});

test('独立模式、不同账号、不安全来源和未配对时均不读取工作室目录',async t=>{
  const location={origin:'https://panel.example',protocol:'https:'};
  globalThis.location=location;
  t.after(()=>delete globalThis.location);
  const status={studio:'https://studio.example',profile:'b'.repeat(32),write:0};
  const get=(pair,source)=>pairedStudio({get:async key=>key==='panel-v2'?source:pair});
  const settings={...status,mode:'studio'};
  assert.equal((await get(status,settings)).studio,status.studio);
  for(const pair of [undefined,{...status,profile:'c'.repeat(32)}])assert.equal(await get(pair,settings),undefined);
  for(const mode of ['local','github'])assert.equal(await get(status,{...settings,mode}),undefined);
  for(const studio of ['http://studio.example',location.origin,'https://studio.example/folder'])
    assert.equal(await get({...status,studio},{...settings,studio}),undefined);
});

test('选图只补缺少的图片，重复补图复用既有图，不能指定父页面的身份',async()=>{
  const context={origin:'https://panel.example',profile:'a'.repeat(32)};
  const request={theme:7,revision:'a'.repeat(64),origin:'https://other.example',profile:'f'.repeat(32)};
  const items=Array.from({length:12},(_,i)=>({name:'app'+i,key:null,hash:String(i).padStart(64,'0')}));
  const reads=[];
  const read=async(op,body)=>{
    assert.equal(op,'catalog');
    assert.equal(body.origin,context.origin);
    assert.equal(body.profile,context.profile);
    if(!body.indices)return {items};
    reads.push(body.indices);
    return {icons:body.indices.map(()=>'data:image/png;base64,AA==')};
  };
  const get=(count,active=()=>true)=>editorCatalog({...request,known:items.slice(0,count).map(i=>i.hash)},context,'secret',active,read);
  await get(3);
  assert.deepEqual(reads,[[3,4,5,6,7,8,9,10],[11]]);
  reads.length=0;
  await get(12);
  assert.deepEqual(reads,[]);
  await assert.rejects(get(0,()=>false));
  items[1].name='https://private.example';
  await assert.rejects(get(0));
  assert.deepEqual(reads,[]);
});

test('新设备仅使用同来源的账号只读授权，内置和市场不改变首页配对条件',async t=>{
  const {accountReader,catalogAccess}=await import('../src/studio-writes.js');
  const origin='https://panel.example';
  globalThis.location={origin,protocol:'https:'};
  t.after(()=>delete globalThis.location);
  const reader={studio:'https://studio.example',profile:'c'.repeat(32),grant:'a'.repeat(64)};
  const node=data=>({getByKey:async(name,key)=>{
    assert.equal(name,'iconCatalog');
    assert.equal(key,'reader');
    return JSON.stringify({origin,...reader,...data});
  }});
  const empty={get:async()=>undefined};
  assert.deepEqual(await catalogAccess(empty,node({})),reader);
  assert.equal(await catalogAccess(empty),undefined);
  for(const invalid of [{origin:'https://another.example'},{profile:''},{grant:'other'},{studio:origin},{studio:'http://studio.example'}])
    assert.equal(await accountReader(node(invalid)),undefined);
  assert.equal(await accountReader(node({}),'https://separate.example'),undefined);
  const {profile,studio}=reader;
  for(const mode of ['local','github']){
    const cache={get:async key=>key==='panel-v2'?{profile,studio,mode}:{studio,profile,write:1}};
    assert.deepEqual(await catalogAccess(cache),{profile,studio,mode,share:false});
    assert.equal(await pairedStudio(cache),undefined);
  }
});
