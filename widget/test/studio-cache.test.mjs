import assert from 'node:assert/strict';
import test from 'node:test';
import {readStudio,saveStudio} from '../src/studio-cache.js';
import {studioIdentifier} from '../src/private-theme.js';

const key='builtin-theme-v1', profile='a'.repeat(32), studio='https://studio.example.org';
const theme={kind:'studio',id:studioIdentifier(studio,profile,4),follow:{id:'f'.repeat(32)},
  payload:{id:4,name:'拟物',revision:'b'.repeat(64),items:[]}};
const wrapped={afterWrite:1781111111001,choice:theme};
function account(user=profile) {
  const data=new Map([['panel-v2',{studio,profile:user,token:'never copy settings'}]]);
  return {data,get:async k=>structuredClone(data.get(k)),set:async(k,v)=>{data.set(k,structuredClone(v))}};
}

test('内置、社区、配对主题和写入时间只通过官方用户缓存保存',async()=>{
  const cache=account();
  for(const value of ['sun-ios4',{entry:{id:'market'}},theme,wrapped,'']){
    await saveStudio(cache,key,value);
    assert.deepEqual(cache.data.get(key),value);
    assert.deepEqual(await readStudio(cache,key),value);
    assert.deepEqual([...cache.data.keys()],['panel-v2',key]);
  }
});

test('旧版引用只对同账号返回重选提示，不读取外部数据或覆盖配对',async()=>{
  const cache=account(),other=account('c'.repeat(32));
  const ref={kind:'studio-ref-v1',profile,id:theme.id,handle:'1'.repeat(32)};
  for(const value of [ref,{...wrapped,choice:ref}]){
    cache.data.set(key,value);
    other.data.set(key,value);
    assert.deepEqual(await readStudio(cache,key),{kind:ref.kind,profile,afterWrite:value.afterWrite});
    assert.equal(await readStudio(other,key),undefined);
    assert.equal(cache.data.get(key),value);
    await saveStudio(cache,key,wrapped);
    assert.deepEqual(await readStudio(cache,key),wrapped);
    assert.equal(cache.data.get('panel-v2').profile,profile);
  }
});

test('不同 SDK 包装器的写入依次提交，失败后仍可继续选择',async()=>{
  const cache=account(),gate=Promise.withResolvers(),started=Promise.withResolvers();
  const slow={...cache,set:async(k,v)=>{started.resolve();await gate.promise;await cache.set(k,v)}};
  const first=saveStudio(slow,key,theme);
  await started.promise;
  const last=saveStudio(cache,key,'sun-ios4');
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(cache.data.has(key),false);
  gate.resolve();
  await Promise.all([first,last]);
  await assert.rejects(saveStudio({...cache,set:async()=>{throw Error('quota')}},key,wrapped),/quota/);
  assert.equal(await readStudio(cache,key),'sun-ios4');
  await saveStudio(cache,key,'');
  assert.equal(await readStudio(cache,key),'');
});

test('账号或来源改变时拒绝读取和提交旧工作室的图标',async()=>{
  for(const change of [{profile:'c'.repeat(32)},{studio:'https://test.example.org'}]){
    const cache=account();
    await saveStudio(cache,key,wrapped);
    Object.assign(cache.data.get('panel-v2'),change);
    await assert.rejects(readStudio(cache,key),/账号已切换/);
    await assert.rejects(saveStudio(cache,key,theme),/账号已切换/);
    assert.deepEqual(cache.data.get(key),wrapped);
    await saveStudio(cache,key,'sun-ios4');
    assert.equal(await readStudio(cache,key),'sun-ios4');
  }
});

test('大型主题单次提交，配额不足时保留上次成功的所有图片',async()=>{
  const cache=account();
  const items=Array.from({length:161},(_,i)=>({name:String(i),src:'a'.repeat(110000)+i}));
  const full={...theme,payload:{...theme.payload,items}};
  let count=0;
  await saveStudio({...cache,set:async(k,v)=>{count++;await cache.set(k,v)}},key,full);
  assert.equal(count,1);
  await assert.rejects(saveStudio({...cache,set:async()=>{throw Error('quota')}},key,wrapped),/quota/);
  assert.deepEqual(await readStudio(cache,key),full);
});
