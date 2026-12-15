import assert from 'node:assert/strict';
import test from 'node:test';
import {readStudio,saveStudio} from '../src/studio-cache.js';

const key='builtin-theme-v1', profile='a'.repeat(32);
const theme={kind:'studio',id:'sun-private-'+'1'.repeat(32),follow:true,
  payload:{id:4,name:'拟物',revision:'b'.repeat(64),items:[]}};
const wrapped={afterWrite:1781111111001,choice:theme};
function account(user=profile) {
  const data=new Map([['panel-v2',{profile:user,token:'never copy settings'}]]);
  return {data,get:async k=>data.get(k),set:async(k,v)=>{data.set(k,v)}};
}
function storage(t,indexedDB) {
  const old=Object.getOwnPropertyDescriptor(globalThis,'indexedDB');
  Object.defineProperty(globalThis,'indexedDB',{configurable:true,value:indexedDB});
  t.after(()=>old?Object.defineProperty(globalThis,'indexedDB',old):delete globalThis.indexedDB);
}

test('旧版数据直接读取，禁用 IndexedDB 时沿用用户缓存',async t=>{
  storage(t,{open(){throw Error('blocked')}});
  const cache=account();
  for(const value of ['sun-ios4',{entry:{id:'market'}},theme,wrapped,'']){
    await saveStudio(cache,key,value);
    assert.equal(cache.data.get(key),value);
    assert.equal(await readStudio(cache,key),value);
  }
});

test('不同 SDK 包装器的写入依次提交，失败后仍可继续选择',async t=>{
  storage(t,undefined);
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

// A minimal transaction stub lets us simulate SDK failures after the
// IndexedDB commit without creating files or requiring a browser.
function records(t) {
  const rows=new Map();
  storage(t,{open(){
    const request={result:{close(){},transaction(){
      const tx={objectStore:()=>({
        get:id=>({result:rows.get(JSON.stringify(id))}),
        add:(value,id)=>rows.set(JSON.stringify(id),value),
        delete:id=>rows.delete(JSON.stringify(id))
      })};
      queueMicrotask(()=>tx.oncomplete());
      return tx;
    }}};
    queueMicrotask(()=>request.onsuccess());
    return request;
  }});
  return rows;
}

test('指针必须属于当前账号、主题、缓存键和随机句柄，不复制连接设置',async t=>{
  const rows=records(t),cache=account(),other=account('c'.repeat(32));
  await saveStudio(cache,key,wrapped);
  const pointer=cache.data.get(key);
  assert.equal(pointer.afterWrite,wrapped.afterWrite);
  assert.match(pointer.choice.handle,/^[a-f0-9]{32}$/);
  assert.deepEqual(Object.keys(pointer.choice).sort(),['handle','id','kind','profile']);
  assert.deepEqual([...rows.values()],[theme]);
  assert.deepEqual(await readStudio(cache,key),wrapped);
  other.data.set(key,pointer);
  assert.equal(await readStudio(other,key),undefined);
  await saveStudio(other,key,'');
  assert.equal(rows.size,1);
  cache.data.set('different',pointer);
  assert.equal(await readStudio(cache,'different'),undefined);
  for(const change of [{id:'wrong'},{handle:'0'.repeat(32)}]){
    cache.data.set(key,{...pointer.choice,...change});
    assert.equal(await readStudio(cache,key),undefined);
  }
});

test('指针提交失败保留可读旧图，成功替换和恢复原图后清理旧记录',async t=>{
  const rows=records(t),cache=account();
  await saveStudio(cache,key,theme);
  const before=cache.data.get(key);
  await assert.rejects(saveStudio({...cache,set:async()=>{throw Error('quota')}},key,wrapped),/quota/);
  assert.equal(rows.size,1);
  assert.deepEqual(await readStudio(cache,key),theme);
  await saveStudio(cache,key,wrapped);
  assert.notEqual(cache.data.get(key).choice.handle,before.handle);
  assert.equal(rows.size,1);
  assert.deepEqual(await readStudio(cache,key),wrapped);
  await saveStudio(cache,key,'sun-macos');
  assert.equal(rows.size,0);
  await saveStudio(cache,key,theme);
  await saveStudio(cache,key,'');
  assert.equal(rows.size,0);
});

test('异步读写过程中切换账号，不返回旧主题，也不发布跨账号指针',async t=>{
  const rows=records(t),cache=account();
  await saveStudio(cache,key,theme);
  const before=cache.data.get(key);
  let count=0;
  const changing={...cache,get:async k=>k==='panel-v2' && ++count%2===0?{profile:'d'.repeat(32)}:cache.get(k)};
  assert.equal(await readStudio(changing,key),undefined);
  await assert.rejects(saveStudio(changing,key,wrapped),/账号已切换/);
  assert.equal(cache.data.get(key),before);
  assert.equal(rows.size,1);
});
