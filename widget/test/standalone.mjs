// Inspect the distributed ZIPs as-is. Only the loopback host is reachable.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {once} from 'node:events';
import {chromium} from 'playwright';
import {loadCatalog} from '../../scripts/catalog.mjs';
import {appConfig} from '../config/app.config.js';
import {createHost} from './host.mjs';

const repo=process.env.MARKET_REPO || '';
const packages=process.argv[2] || (repo?'packages/online':'packages');
const expected=loadCatalog().filter(t=>t.platform==='sun' && t.builtin);
const {mock,archives}=createHost(packages);
const fileFor=item=>'icons/'+item.small+'.webp';
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const browser=await chromium.launch({headless:true});
try {
  mock.listen(0,'127.0.0.1');
  await once(mock,'listening');
  const origin='http://127.0.0.1:'+mock.address().port;
  for (const dock of [false,true]) {
    const {microAppId,version}=appConfig(dock);
    const {filename,bytes,zip}=archives.get(dock);
    const manifest=JSON.parse(zip.readAsText('app.json'));
    assert.equal(manifest.microAppId,microAppId);
    assert.equal(manifest.version,version);
    assert.deepEqual(manifest.networkDomains,repo?['raw.githubusercontent.com']:[]);
    assert.deepEqual(manifest.permissions,repo?['iframe','network']:['iframe']);
    if (repo) assert.ok(zip.readAsText('main.js').includes(JSON.stringify(repo)));
    const base='/'+(dock?'dock':'standard');
    const context=await browser.newContext({serviceWorkers:'block',reducedMotion:'reduce'});
    const errors=[], assets=new Set();
    context.on('weberror',event=>errors.push(event.error().message));
    await context.routeWebSocket('**/*',socket=>{
      errors.push(socket.url());
      return socket.close();
    });
    // Allow only the host document and static assets from the active ZIP.
    await context.route('**/*',route=>{
      const req=route.request();
      const path=req.url().slice(origin.length);
      if (req.method()==='GET' && req.url().startsWith(origin+base)) {
        if ([base,base+'.js',base+'/icon.png'].includes(path)) return route.continue();
        const file=path.slice(base.length+1);
        if (path.startsWith(base+'/icons/') && zip.getEntry(file)) {
          assets.add(file);
          return route.continue();
        }
      }
      errors.push(req.method()+' '+req.url());
      return route.abort();
    });
    const page=await context.newPage();
    page.setDefaultTimeout(7000);
    const button=name=>page.getByRole('button',{name,exact:true});
    const library=page.locator('.library');
    const cards=library.locator('article');
    const skin=page.locator(dock?'[data-sunny-dock-icon]':'[data-sunny-icon]');
    const applied=async theme=>{
      await skin.nth(1).waitFor({state:'attached'});
      assert.equal(await skin.count(),2);
      for (const [id,key] of [['valid','emby'],['wide','lucky']]) {
        const icon=page.locator('#'+id+' .item-icon');
        const file=fileFor(theme.icons.find(item=>item.key===key));
        assert.equal(await icon.evaluate(el=>getComputedStyle(el).backgroundImage),'url("'+origin+base+'/'+file+'")');
      }
      for (const id of ['unmatched','foreign']) {
        assert.equal(await page.locator('#'+id+' .item-icon').evaluate(el=>getComputedStyle(el).backgroundImage),'none');
      }
    };
    await page.goto(origin+base);
    await button('选择图标主题').click();
    await cards.first().waitFor();
    assert.equal(await library.locator('h2').innerText(),'内置主题');
    assert.deepEqual((await cards.locator('.title').allTextContents()).map(s=>s.replace(/\s+/g,' ').trim()),
      expected.map(t=>t.name+' '+t.icons.length+' 枚 ›'));
    await button('主题市场').click();
    assert.equal(await library.locator('h2').innerText(),'主题市场');
    assert.deepEqual((await cards.locator('.title').allTextContents()).map(s=>s.trim()),expected.map(t=>t.name));
    assert.deepEqual(await cards.evaluateAll(nodes=>nodes.map(n=>n.querySelectorAll('img').length)),expected.map(()=>4));
    const query=library.getByRole('searchbox');
    await query.fill('emby server');
    assert.equal(await cards.count(),expected.length);
    await button('玻璃').click();
    assert.equal(await cards.count(),expected.filter(t=>t.category==='玻璃').length);
    await query.fill('no-matching-application-42');
    assert.equal(await cards.count(),0);
    await button('清除筛选').click();
    assert.equal(await cards.count(),expected.length);
    let checked=0;
    for (const theme of expected) {
      await button('预览 '+theme.name).click();
      assert.ok((await library.locator('.filter small').innerText()).startsWith(theme.author+' · '+theme.category+' · '+theme.icons.length+' 枚'));
      const links=library.locator('a[download]');
      const decoded=await links.evaluateAll(nodes=>Promise.all(nodes.map(async a=>{
        const img=a.querySelector('img');
        img.loading='eager';
        await img.decode();
        return [img.alt,img.naturalWidth,img.naturalHeight,img.src,a.href,a.download];
      })));
      assert.deepEqual(decoded,theme.icons.map(item=>{
        const url=origin+base+'/'+fileFor(item);
        return [item.title,256,256,url,url,theme.name+'-'+item.key+'.webp'];
      }));
      if (!checked) {
        const [download]=await Promise.all([page.waitForEvent('download'),links.first().click()]);
        assert.equal(download.suggestedFilename(),decoded[0][5]);
        assert.equal(sha(readFileSync(await download.path())),sha(zip.readFile(fileFor(theme.icons[0]))));
      }
      checked+=decoded.length;
      await button('应用 '+theme.name).click();
      await applied(theme);
      await library.locator('.back').click();
    }
    assert.deepEqual(assets,new Set(expected.flatMap(t=>t.icons.map(fileFor))));
    assert.equal(page.frames().length,1);
    await page.reload();
    await applied(expected.at(-1));
    await button('选择图标主题').click();
    await button('恢复原图').click();
    await skin.first().waitFor({state:'detached'});
    await page.reload();
    await button('选择图标主题').click();
    await cards.first().waitFor();
    assert.equal(await skin.count(),0);
    assert.equal(await button('恢复原图').count(),0);
    assert.equal(page.frames().length,1);
    await context.close();
    assert.deepEqual(errors,[]);
    console.log(JSON.stringify({filename,sha256:sha(bytes),themes:expected.length,decoded:checked,
      uniqueWebP:assets.size,unexpectedRequestsOrErrors:errors.length}));
  }
} finally {
  mock.close();
  await browser.close();
}
