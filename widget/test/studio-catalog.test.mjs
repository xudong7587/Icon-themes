import test from 'node:test';
import assert from 'node:assert/strict';
import {editorChoices,findChoice,mergeProjects} from '../src/studio-catalog.js';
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

test('已有配对升级后自动登记只读授权，未配对、已有授权或组件已移除时不登记',async t=>{
  const {watchStudioWrites,catalogAccess,rememberPair}=await import('../src/studio-writes.js');
  const origin='https://panel.example',studio='https://studio.example',profile='a'.repeat(32),grant='c'.repeat(64);
  globalThis.location={origin,protocol:'https:'};
  globalThis.window=new EventTarget();
  globalThis.document=new EventTarget();
  const source={studio,profile,mode:'github'},paired={studio,profile,write:42};
  const writes=[],requests=[],frames=new Set();
  let status,saved,hold=false;
  const cache={
    get:async key=>key==='panel-v2'?source:status,
    set:async(key,value)=>{status=value}
  };
  const node={
    getByKey:async()=>saved,
    setByKey:async(name,key,value)=>{writes.push([name,key,JSON.parse(value)]);saved=value}
  };
  document.createElement=()=>({
    remove(){frames.delete(this)},
    contentWindow:{postMessage(message,target){
      requests.push([message,target]);
      if(!hold)window.dispatchEvent(Object.assign(new Event('message'),{
        source:this,origin:studio,data:{type:'picker-inventory',themes:[],grant}
      }));
    }}
  });
  document.body={append(frame){frames.add(frame);frame.onload()}};
  const next=()=>new Promise(done=>setImmediate(done));
  const mount=()=>watchStudioWrites(cache,()=>0,()=>undefined,()=>{},undefined,node);
  let stop=mount();
  t.after(()=>{
    stop();
    delete globalThis.document;
    delete globalThis.window;
    delete globalThis.location;
  });
  await next();
  assert.deepEqual(requests,[]);
  status=paired;
  window.dispatchEvent(new Event('online'));
  await next();
  assert.deepEqual(requests,[[{type:'picker-catalog',share:true},studio]]);
  assert.deepEqual(writes,[['iconCatalog','reader',{origin,studio,profile,grant}]]);
  assert.deepEqual(status,paired);
  assert.equal(frames.size,0);
  assert.deepEqual(await catalogAccess({get:async()=>undefined},node),{studio,profile,grant});
  stop();
  stop=mount();
  await next();
  assert.equal(requests.length,1);
  assert.equal(writes.length,1);
  stop();
  saved=undefined;
  hold=true;
  stop=mount();
  await next();
  assert.equal(frames.size,1);
  stop();
  assert.equal(frames.size,0);
  assert.equal(writes.length,1);
  hold=false;
  saved=JSON.stringify({origin,studio,profile,grant:'d'.repeat(64)});
  await rememberPair(cache,studio,profile,undefined,node);
  await rememberPair(cache,studio,profile,42,node);
  assert.equal(writes.length,2);
  assert.equal(JSON.parse(saved).grant,grant);
  saved=JSON.stringify({origin,studio:'https://second.example',profile,grant});
  await rememberPair(cache,studio,profile,42,node);
  assert.deepEqual(await catalogAccess(cache,node),{...source,share:false});
  assert.equal(writes.length,2);
});

test('只有明确修订的正选替换本地同一项目，官方回补保留备选，撤销恢复默认',()=>{
  const row={key:'x',name:'X',aliases:['X.com'],file:'icons/old.webp',alternatives:['icons/alt.webp']};
  const base={id:'sun-ios4',items:[row,{key:'ntfy',file:'icons/ntfy.webp'}]};
  const art={key:'x',name:'X',aliases:['Twitter'],src:'data:image/png;base64,AA=='};
  assert.equal(mergeProjects(base,[art])[0],row);
  const [updated,untouched]=mergeProjects(base,[{...art,revised:true}]);
  assert.equal(updated.src,art.src);
  assert.ok(!updated.file && !updated.thumb);
  assert.deepEqual(updated.aliases,['X.com','Twitter']);
  assert.equal(updated.alternatives,row.alternatives);
  assert.equal(untouched,base.items[1]);
  const fresh={...row,file:'icons/new.webp',alternatives:['icons/new-alt.webp']};
  const [merged]=mergeProjects({items:[fresh]},[updated]);
  assert.equal(merged.src,art.src);
  assert.equal(merged.alternatives,fresh.alternatives);
  assert.equal(mergeProjects(base,[])[0],row);
  assert.ok(!row.src && !row.revised);
});

test('内置、已改和新增项目混排时保留原始序号，仅下载缺少的修订图和新图',async()=>{
  const items=['emby','ntfy','x','custom'].map((key,i)=>({name:key,key,hash:String(i).repeat(64)}));
  items[1].revised=items[2].revised=true;
  const reads=[];
  const data=await editorCatalog({type:'picker-catalog',theme:6,revision:'f'.repeat(64),
    known:[items[2].hash],defaults:['emby','ntfy','x']},{},'secret',()=>true,
    async (_,request)=>{
      if(!request.indices)return {items};
      reads.push(request.indices);
      return {icons:request.indices.map(()=>'data:image/png;base64,AA==')};
    });
  assert.deepEqual(reads,[[1,3]]);
  assert.deepEqual(data.items.map(i=>i.key),['ntfy','x','custom']);
  assert.equal(data.items[1].src,undefined);
  assert.equal(data.items[1].revised,true);
  assert.equal(data.items[2].revised,undefined);
});

test('同编号才合并，保留正在使用的来源、离线副本和同名不同作品',async()=>{
  const {distinctThemes}=await import('../src/studio-catalog.js');
  const id='sun-'+'a'.repeat(24);
  const a={id,name:'柔光',entry:{},saved:{}},b={id:'local',remote:11,name:'改名',themeCode:id};
  const c={...b,id:'copy',themeCode:'sun-'+'b'.repeat(24),name:a.name};
  assert.deepEqual(distinctThemes([a,b,c]),[b,c]);
  assert.deepEqual(distinctThemes([a,b,c],id),[a,c]);
  assert.deepEqual(distinctThemes([a,b,c],b.id),[b,c]);
  assert.deepEqual(distinctThemes([a,b],null,null,()=>true),[a]);
  assert.deepEqual(distinctThemes([a,{...b,themeCode:undefined}]).length,2);
  assert.deepEqual(distinctThemes([a]),[a]);
});
