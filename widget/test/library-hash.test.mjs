import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import test from 'node:test';
import {sha256,sha256Fallback} from '../src/library-hash.js';

const reference=bytes=>createHash('sha256').update(bytes).digest('hex');

test('Git 图标库摘要在不同填充边界和非零偏移下与 Node SHA-256 一致',async()=>{
  const buffer=Uint8Array.from({length:280},(_,i)=>(i*73+21)%256);
  const before=buffer.slice();
  for(const length of [0,1,2,3,7,31,32,54,55,56,57,62,63,64,65,119,120,121,127,128,129,255,256]){
    const bytes=buffer.subarray(7,7+length),expected=reference(bytes);
    assert.equal(await sha256(bytes),expected,'Web Crypto '+length);
    assert.equal(sha256Fallback(bytes),expected,'HTTP '+length);
  }
  assert.deepEqual(buffer,before);
});

test('Git 图标库在 HTTP 内网没有 subtle 时仍校验中文清单和大分片',async t=>{
  t.mock.getter(globalThis,'crypto',()=>({}));
  const large=new Uint8Array(2*1024*1024+56);
  for(let i=0;i<large.length;i++)large[i]=(i>>>8)^i;
  for(const bytes of [new TextEncoder().encode('默认图标 · X.com 和备选'),large]){
    assert.equal(await sha256(bytes),reference(bytes));
  }
});
