// Exercise author -> review -> curated index -> real ZIPs without publishing anything.
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {join} from 'node:path';
import {execFileSync} from 'node:child_process';
import {mkdtempSync,readFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {chromium} from 'playwright';
import {assetPath,keywords,loadCatalog} from '../../scripts/catalog.mjs';
import {review,writeTheme} from '../../scripts/catalog-share.mjs';
import {indexURL,checkIndex,pinnedURL} from '../../scripts/catalog-market.mjs';
import {createHost} from './host.mjs';

const repo='fixture/market';
const path='https://raw.githubusercontent.com/artist/collection/'+'b'.repeat(40)+'/glass/';
const url=path+'theme.json';
const tmp=mkdtempSync(join(tmpdir(),'icon-market-'));
let browser,server;
try{
  const dir=join(tmp,'art');
  const registry=keywords(), catalog=loadCatalog();
  const source=catalog.find(t=>t.id==='sun-ios4');
  const images=[...new Set(source.icons.map(i=>i.small))];
  const icons=[...registry.values()].filter(i=>i.required).map(({key},i)=>({key,bytes:readFileSync(assetPath(images[i]))}));
  const manifest=writeTheme(dir,{id:'sun-demo',name:'测试主题',author:'测试作者',category:'样本',version:1},icons);
  const read=target=>{
    if(!target.startsWith(path) || !/^(theme|part-\d+)\.json$/.test(target.slice(path.length)))throw Error('unexpected request');
    return JSON.parse(readFileSync(join(dir,target.slice(path.length)),'utf8'));
  };
  assert.equal(pinnedURL(url.replace('raw.githubusercontent.com/artist/collection/','github.com/artist/collection/blob/')),url);
  for(const bad of [url.replace('b'.repeat(40),'main'),url+'?secret',url.replace('glass','..'),
    url.replace('raw.githubusercontent.com','attacker.invalid'),url.replace('glass','%2f')]){
    assert.throws(()=>pinnedURL(bad));
  }
  const proof=join(tmp,'proof');
  const entry=await review(url,read,proof);
  assert.deepEqual(JSON.parse(readFileSync(join(proof,'entry.json'),'utf8')),entry);
  assert.equal(readFileSync(join(proof,'preview.html'),'utf8').match(/<img /g).length,48);
  const index={schema:1,themes:[entry]};
  for(const change of [{id:'sun-ios4'},{keys:entry.keys.slice(1)},{url:'http://example.org'},{secret:'no'}])
    assert.throws(()=>checkIndex({schema:1,themes:[{...entry,...change}]},registry,catalog.map(t=>t.id)));
  await assert.rejects(review(url,target=>target.endsWith('part-0.json')?['invalid']:read(target)));
  execFileSync(process.execPath,['build.mjs'],{env:{...process.env,MARKET_REPO:repo,WIDGET_OUTPUT:tmp}});
  const {mock,archives}=createHost(tmp);
  server=mock;server.listen(0,'127.0.0.1');await once(server,'listening');
  const origin='http://127.0.0.1:'+server.address().port;
  browser=await chromium.launch({headless:true});
  for(const dock of [false,true]){
    const config=JSON.parse(archives.get(dock).zip.readAsText('app.json'));
    assert.deepEqual(config.permissions,['iframe','network']);
    assert.deepEqual(config.networkDomains,['raw.githubusercontent.com']);
    const mode=dock?'dock':'standard';
    const context=await browser.newContext({serviceWorkers:'block',viewport:{width:1440,height:940}});
    const errors=[],calls=[];
    context.on('weberror',e=>errors.push(e.error().message));
    await context.route('**/*',route=>{
      if(new URL(route.request().url()).origin===origin)return route.continue();
      errors.push('network leak');return route.abort();
    });
    const page=await context.newPage();
    page.setDefaultTimeout(12000);
    let failure='';
    await page.exposeFunction('requestMarket',async options=>{
      const target=options.request.targetUrl;
      assert.deepEqual(options,{request:{targetUrl:target,method:'GET'}});
      calls.push(target);
      if(failure==='offline')throw Error('offline');
      const value=target===indexURL(repo)?index:read(target);
      if(failure==='corrupt' && target.endsWith('part-0.json'))value.reverse();
      return dock?{data:value,status:200}:JSON.stringify(value);
    });
    await page.addInitScript(()=>{
      window.testNetwork={request:window.requestMarket};
      const store=new Promise(resolve=>{
        const req=indexedDB.open('mock',1);
        req.onupgradeneeded=()=>req.result.createObjectStore('user');
        req.onsuccess=()=>resolve(req.result);
      });
      const access=async(key,value)=>{
        const db=await store;
        return new Promise((resolve,reject)=>{
          const tx=db.transaction('user','readwrite'),s=tx.objectStore('user');
          const r=value===undefined?s.get(key):s.put(value,key);
          tx.oncomplete=()=>resolve(r.result);tx.onabort=()=>reject(tx.error);
        });
      };
      window.testUserCache={get:access,set:access};
    });
    const button=name=>page.getByRole('button',{name,exact:true});
    const action=button('应用 测试主题');
    const skin=page.locator(dock?'[data-sunny-dock-icon]':'[data-sunny-icon]');
    await page.goto(origin+'/'+mode);
    await button('选择图标主题').click();
    await page.locator('.library article').nth(5).waitFor();
    assert.equal(calls.length,0);
    await button('主题市场').click();
    const card=page.locator('article[data-preview="sun-demo"]');
    await card.scrollIntoViewIfNeeded();
    await card.locator('img').nth(3).waitFor();
    assert.equal(await page.locator('.library article').count(),7);
    assert.deepEqual(await card.locator('img').evaluateAll(all=>Promise.all(all.map(async i=>{await i.decode();return i.naturalWidth;}))),[64,64,64,64]);
    assert.deepEqual(calls,[indexURL(repo),url]);
    if(process.env.WIDGET_ARTIFACTS)await page.locator('.library').screenshot({path:join(process.env.WIDGET_ARTIFACTS,mode+'-market-7.png')});
    await button('应用 Macos').click();await skin.nth(1).waitFor({state:'attached'});
    failure='corrupt';await action.click();
    await page.getByText(/主题无法下载或未通过校验/).waitFor();
    assert.ok(await button('应用 Macos').isDisabled());
    assert.equal(await skin.count(),2);
    failure='';await button('预览 测试主题').click();
    await page.locator('a[download]').nth(47).waitFor({state:'attached'});
    assert.equal(await page.locator('a[download]').count(),48);
    assert.equal(await page.locator('a[download] img').first().evaluate(async i=>{await i.decode();return i.naturalWidth;}),256);
    assert.equal(calls.length,3+manifest.parts.length);
    await action.click();
    await page.getByText(/测试主题 · 已替换 2 个图标/).waitFor();
    const applied=()=>skin.first().evaluate(i=>getComputedStyle(i).backgroundImage.startsWith('url("data:image/png;base64,'));
    assert.ok(await applied());
    failure='offline';calls.length=0;
    await page.reload();await skin.nth(1).waitFor({state:'attached'});
    assert.ok(await applied());assert.equal(calls.length,0);
    await button('选择图标主题').click();await button('主题市场').click();
    await page.getByText(/社区目录暂不可用/).waitFor();
    assert.equal(await page.locator('.library article').count(),6);
    assert.equal(await skin.count(),2);
    await button('恢复原图').click();await skin.first().waitFor({state:'detached'});
    await context.close();assert.deepEqual(errors,[]);
    console.log(mode,'market passed',icons.length,'icons,',manifest.parts.length,'parts, preview bytes',JSON.stringify(manifest).length);
  }
}finally{
  if(browser)await browser.close();
  server?.close();
  rmSync(tmp,{recursive:true,force:true});
}
