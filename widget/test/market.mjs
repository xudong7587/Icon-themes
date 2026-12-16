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
import {createHost,mockUserCache} from './host.mjs';

const repo='fixture/market';
const path='https://raw.githubusercontent.com/artist/collection/'+'b'.repeat(40)+'/glass/';
const url=path+'theme.json';
const tmp=mkdtempSync(join(tmpdir(),'icon-market-'));
let browser,server;
try{
  const dir=join(tmp,'art');
  const registry=keywords(), catalog=loadCatalog();
  const builtinCount=catalog.filter(t=>t.builtin&&t.platform==='sun').length;
  const source=catalog.find(t=>t.id==='sun-ios4');
  const images=[...new Set(source.icons.map(i=>i.small))];
  const icons=[...registry.values()].filter(i=>i.required).map(({key},i)=>({key,bytes:readFileSync(assetPath(images[i]))}));
  const bio='为日常使用的小工具画图标，喜欢干净的轮廓和柔和的光。';
  const manifest=writeTheme(dir,{id:'sun-demo',name:'晴屿',author:'拾光',category:'样本',version:1,bio},icons);
  const roots=new Map([[path,dir]]);
  const read=target=>{
    const base=target.slice(0,target.lastIndexOf('/')+1),file=target.slice(base.length);
    if(!roots.has(base) || !/^(theme|author|part-\d+)\.json$/.test(file))throw Error('unexpected request');
    return JSON.parse(readFileSync(join(roots.get(base),file),'utf8'));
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
  // Same owner under a different spelling and repository, then an unrelated
  // owner using the same display name. Both must pass actual market review.
  async function another(owner,id,name,author,slug){
    const folder=join(tmp,id),base=path.replace('artist/collection',owner);
    roots.set(base,folder);
    const pngs=[...new Set(catalog.find(t=>t.id===slug).icons.map(i=>i.small))];
    writeTheme(folder,{id,name,author,category:'柔光',version:1},
      icons.map(({key},i)=>({key,bytes:readFileSync(assetPath(pngs[i]))})));
    return review(base+'theme.json',read);
  }
  const second=await another('Artist/frost','sun-fog','薄雾','拾光工作室','sun-frosted');
  const other=await another('other/collection','sun-flower','春分','拾光','sun-luminous');
  const index={schema:1,themes:[entry,second,other]};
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
    assert.deepEqual(config.permissions,['iframe','dataNode','network']);
    assert.deepEqual(config.dataNodes,{iconCatalog:{scope:'user',isPublic:false}});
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
    let failure='',releaseBio;
    const waitingForBio=new Promise(resolve=>{releaseBio=resolve});
    await page.exposeFunction('requestMarket',async options=>{
      const target=options.request.targetUrl;
      assert.deepEqual(options,{request:{targetUrl:target,method:'GET'}});
      if(target==='https://raw.githubusercontent.com/xudong7587/Icon-themes/icon-library/index.json')return {status:404};
      calls.push(target);
      if(failure==='offline')throw Error('offline');
      if(target===path+'author.json')await waitingForBio;
      else if(target.endsWith('/author.json'))return {status:404};
      const value=target===indexURL(repo)?index:read(target);
      if(failure==='corrupt' && target.endsWith('part-0.json'))value.reverse();
      return dock?{data:value,status:200}:JSON.stringify(value);
    });
    await mockUserCache(page,origin);
    await page.addInitScript(()=>{
      if(window.top!==window)return;
      window.testNetwork={request:window.requestMarket};
    });
    const button=name=>page.getByRole('button',{name,exact:true});
    const action=button('应用 晴屿');
    const marker=dock?'data-sunny-dock-icon':'data-sunny-icon';
    const skin=page.locator('['+marker+']');
    await page.goto(origin+'/'+mode);
    await button('选择图标主题').click();
    await page.locator('.library article').nth(5).waitFor();
    assert.equal(calls.length,0);
    await button('更多').click();
    await page.locator('form input[name=studio]').waitFor();
    await button('取消').click();
    await button('主题市场').click();
    const card=page.locator('article[data-preview="sun-demo"]');
    await card.scrollIntoViewIfNeeded();
    await card.locator('img').nth(3).waitFor();
    assert.equal(await page.locator('.library article').count(),builtinCount+index.themes.length);
    assert.deepEqual(await card.locator('img').evaluateAll(all=>Promise.all(all.map(async i=>{await i.decode();return i.naturalWidth;}))),[64,64,64,64]);
    assert.ok(calls.includes(url));
    assert.deepEqual(calls.filter(target=>!target.endsWith('/theme.json')),[indexURL(repo)]);
    if(process.env.WIDGET_ARTIFACTS)await page.locator('.library').screenshot({path:join(process.env.WIDGET_ARTIFACTS,mode+'-market-7.png')});
    const author=card.getByRole('button',{name:'拾光',exact:true});
    const books=page.locator('.library .books'),search=page.getByRole('searchbox',{name:'搜索主题或应用'});
    const profile=page.locator('.library[data-author]'),back=page.locator('.library .back');
    await page.setViewportSize({width:390,height:844});
    await author.scrollIntoViewIfNeeded();
    const offset=await books.evaluate(b=>b.scrollTop);
    assert.ok(offset>0);
    await author.click();
    await profile.getByRole('heading',{name:'拾光',exact:true}).waitFor();
    assert.equal(await profile.locator('.creator-info p').count(),0);
    assert.deepEqual(await profile.locator('article').evaluateAll(nodes=>nodes.map(n=>n.dataset.theme)),[entry.id,second.id]);
    assert.deepEqual(await profile.locator('.creator-info a').evaluateAll(nodes=>nodes.map(n=>[n.href,n.rel])),[
      ['https://github.com/artist/collection','noopener noreferrer'],['https://github.com/Artist/frost','noopener noreferrer']]);
    releaseBio();
    await profile.getByText(bio,{exact:true}).waitFor();
    await profile.locator('article img').nth(7).waitFor();
    for(const width of [1440,390,320,390]){
      await page.setViewportSize({width,height:width===1440?940:844});
      assert.ok(await profile.evaluate(root=>[root,...root.querySelectorAll('.books,.lead,.creator-info,article')]
        .every(el=>el.scrollWidth<=el.clientWidth+1)));
      if(process.env.WIDGET_ARTIFACTS && width!==320)
        await page.screenshot({path:join(process.env.WIDGET_ARTIFACTS,mode+'-author-'+width+'.png')});
    }
    assert.equal(calls.filter(target=>target.endsWith('/author.json')).length,1);
    assert.ok(!calls.some(target=>target.includes('/part-')));
    await search.fill('薄雾');
    assert.equal(await profile.locator('article').count(),1);
    await search.fill('Navidrome');
    assert.equal(await profile.locator('article').count(),2);
    await back.click();
    await author.waitFor();
    assert.equal(await search.inputValue(),'');
    assert.ok(await author.evaluate(el=>el===el.getRootNode().activeElement));
    assert.ok(Math.abs(await books.evaluate(b=>b.scrollTop)-offset)<2);
    await page.setViewportSize({width:1440,height:940});
    await page.locator('[data-preview="sun-flower"] .creator-link').click();
    await profile.waitFor();
    assert.equal(await profile.locator('article').count(),1);
    assert.equal(await profile.locator('.creator-info a').getAttribute('href'),'https://github.com/other/collection');
    await page.keyboard.press('Escape');
    await button('样本').click();
    await search.fill('晴屿');
    await author.click();
    assert.equal(await search.inputValue(),'');
    assert.equal(await profile.locator('article').count(),2);
    await back.click();
    assert.equal(await search.inputValue(),'晴屿');
    assert.equal(await button('样本').getAttribute('aria-pressed'),'true');
    await search.fill('');
    await button('全部').click();
    await button('应用 Macos').click();await skin.nth(1).waitFor({state:'attached'});
    await author.click();
    await profile.waitFor();
    assert.equal(calls.filter(target=>target===path+'author.json').length,1);
    const beforeParts=calls.length;
    failure='corrupt';await action.click();
    await page.getByText(/主题无法下载或未通过校验/).waitFor();
    await back.click();
    assert.ok(await button('应用 Macos').isDisabled());
    await author.click();
    await search.fill('晴屿');
    assert.equal(await skin.count(),2);
    failure='';await button('预览 晴屿').click();
    await page.locator('a[download]').nth(47).waitFor({state:'attached'});
    assert.equal(await page.locator('a[download]').count(),48);
    assert.equal(await page.locator('a[download] img').first().evaluate(async i=>{await i.decode();return i.naturalWidth;}),256);
    assert.equal(calls.length,beforeParts+1+manifest.parts.length);
    await action.click();
    await page.locator('.use[aria-label="应用 晴屿"][aria-pressed=true]').waitFor();
    await skin.nth(1).waitFor({state:'attached'});
    const applied=()=>skin.first().evaluate(i=>getComputedStyle(i).backgroundImage.startsWith('url("data:image/png;base64,'));
    assert.ok(await applied());
    await back.click();
    await profile.waitFor();
    assert.equal(await search.inputValue(),'晴屿');
    const assist=page.getByRole('region',{name:'匹配替代图标'});
    assert.equal(await assist.count(),0);
    await button('连接设置').click();
    await button('调整匹配').click();
    await assist.getByLabel('按功能或名称推荐图标').fill('音乐播放器');
    const replacement=page.locator('#unmatched .item-icon['+marker+'="navidrome"]');
    const chosen=async()=>{
      await replacement.waitFor({state:'attached'});
      await skin.nth(2).waitFor({state:'attached'});
      assert.equal(await skin.count(),3);
      const png=icons.find(i=>i.key==='navidrome').bytes.toString('base64');
      assert.ok(await replacement.evaluate((el,bytes)=>
        getComputedStyle(el).backgroundImage==='url("data:image/png;base64,'+bytes+'")',png));
    };
    await assist.getByRole('button',{name:'选用 Navidrome',exact:true}).click();
    await assist.waitFor({state:'detached'});
    await chosen();
    assert.equal(calls.length,beforeParts+1+manifest.parts.length);
    failure='offline';calls.length=0;
    await page.reload();await chosen();
    assert.ok(await applied());assert.equal(calls.length,0);
    await button('选择图标主题').click();
    await button('连接设置').click();
    await button('调整匹配').click();
    await assist.getByLabel('撤销此项匹配').waitFor();
    await button('完成').click();
    assert.equal(calls.length,0);
    await button('主题市场').click();
    await page.getByText(/社区目录暂不可用/).waitFor();
    assert.equal(await page.locator('.library article').count(),builtinCount);
    await chosen();
    await button('连接设置').click();
    await button('恢复原图').click();await skin.first().waitFor({state:'detached'});
    // An iframe refused by frame-ancestors still fires a load event. It must
    // stay hidden, offer a live fallback, and retain the user's Studio choice.
    let attempts=0;
    await page.route('https://studio.invalid/widget*',route=>{
      attempts++;
      return route.fulfill({status:200,contentType:'text/html',headers:{
        'Content-Security-Policy':"frame-ancestors 'self'"
      },body:'<p>blocked</p>'});
    });
    await button('连接设置').click();
    assert.equal(await button('GitHub 主题库').getAttribute('aria-pressed'),'true');
    assert.equal(await page.locator('form .repo').getAttribute('href'),'https://github.com/'+repo);
    await button('自己的工作室').click();
    const address=page.locator('input[name=studio]');
    assert.ok((await page.locator('form code').innerText()).endsWith(origin));
    await address.fill('https://studio.invalid');
    await page.setViewportSize({width:320,height:740});
    if(process.env.WIDGET_ARTIFACTS)await page.locator('section[aria-label=图标主题]').screenshot({path:join(process.env.WIDGET_ARTIFACTS,mode+'-settings-320.png')});
    assert.ok(await page.locator('form').evaluate(f=>f.scrollWidth<=f.clientWidth+1));
    await button('连接').click();
    await page.locator('iframe').waitFor({state:'attached'});
    assert.ok(await page.locator('iframe').isHidden());
    await button('重试连接').waitFor();
    assert.equal(await page.locator('iframe').count(),0);
    assert.equal(await page.locator('.library article').count(),builtinCount);
    assert.equal(attempts,1);
    await page.reload();await button('选择图标主题').click();
    await page.locator('iframe').waitFor({state:'attached'});
    await button('连接设置').click();
    assert.equal(await address.inputValue(),'https://studio.invalid');
    await button('GitHub 主题库').click();
    failure='';calls.length=0;
    await button('使用 GitHub 主题库').click();
    await card.waitFor();
    assert.equal(await page.locator('iframe').count(),0);
    assert.equal(calls[0],indexURL(repo));
    assert.equal(await page.evaluate(async()=> (await window.testUserCache.get('panel-v2')).mode),'local');
    const before=attempts;
    await page.reload();await button('选择图标主题').click();
    await page.locator('.library article').nth(5).waitFor();
    assert.equal(await page.locator('iframe').count(),0);
    assert.equal(await page.evaluate(async()=> (await window.testUserCache.get('panel-v2')).mode),'local');
    assert.equal(attempts,before);
    const more=page.getByRole('link',{name:'更多',exact:true});
    assert.equal(await more.getAttribute('href'),'https://studio.invalid');
    assert.equal(await more.getAttribute('rel'),'noopener noreferrer');
    await button('连接设置').click();
    assert.equal(await button('GitHub 主题库').getAttribute('aria-pressed'),'true');
    assert.equal(await page.locator('form .repo').getAttribute('href'),'https://github.com/'+repo);
    await button('自己的工作室').click();
    assert.equal(await address.inputValue(),'https://studio.invalid');
    await context.close();assert.deepEqual(errors,[]);
    console.log(mode,'market passed',icons.length,'icons,',manifest.parts.length,'parts, preview bytes',JSON.stringify(manifest).length);
  }
}finally{
  if(browser)await browser.close();
  server?.close();
  rmSync(tmp,{recursive:true,force:true});
}
