import {test} from 'node:test';
import assert from 'node:assert/strict';
import {guardedGet,githubRoot,quota,slowDown} from '../src/transfer-guard.js';
import {marketOrigin,libraryRoot} from '../../scripts/catalog-official.mjs';
const market=marketOrigin+'/api/v1/';
test('下载校验器只允许匿名读取正式图包和清单',async()=>{
  const calls=[],network={request:async arg=>{calls.push(arg);return {status:200}}};
  for(const url of [market+'submit',market+'download/../me',market+'preview/sun-one?u=x',market+'download/sun-one%2f..',
    marketOrigin+'.invalid/icon-library/index.json',githubRoot+'full/2/library.json',libraryRoot+'projects/name.json',
    libraryRoot+'full/../index.json','http://icon-themes.dunn.fun/icon-library/index.json']){
    await assert.rejects(guardedGet(network,url),/地址无效/);
  }
  assert.equal(calls.length,0);
  for(const url of [market+'download/sun-tide',githubRoot+'index.json',libraryRoot+'full/2/library.json']){
    await guardedGet(network,url);
    assert.deepEqual(calls.at(-1),{request:{method:'GET',targetUrl:url}});
  }
});
test('社区每日额度不影响官方补图，临时限流能识别 SDK 抛错和代理响应',async()=>{
  let calls=0;
  const network={async request(){
    calls++;
    if(calls===1)return {status:429,body:{code:'DOWNLOAD_LIMIT'}};
    if(calls===2)return {status:200};
    throw {status:429};
  }};
  await assert.rejects(guardedGet(network,market+'download/sun-tide'),{message:quota});
  assert.equal((await guardedGet(network,libraryRoot+'index.json')).status,200);
  await assert.rejects(guardedGet(network,market+'preview/sun-tide'),{message:slowDown});
  await assert.rejects(guardedGet(network,libraryRoot+'index.json'),{message:slowDown});
  assert.equal(calls,3);
});
