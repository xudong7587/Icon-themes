// Exercise author -> review -> curated index -> real ZIPs without publishing anything.
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {join} from 'node:path';
import sharp from 'sharp';
import {marketBoards} from '../../studio-artwork.mjs';
import {onlinePackages} from './cloud-fixture.mjs';
import {marketOrigin,libraryRoot} from '../../scripts/catalog-official.mjs';
import {mkdtempSync,readFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {chromium} from 'playwright';
import {assetPath,keywords,loadCatalog} from '../../scripts/catalog.mjs';
import {review,writeTheme} from '../../scripts/catalog-share.mjs';
import {checkIndex,pinnedURL} from '../../scripts/catalog-market.mjs';
import {mockUserCache} from './host.mjs';

const api=marketOrigin+'/api/v1/';
const path='https://raw.githubusercontent.com/artist/collection/'+'b'.repeat(40)+'/glass/';
const url=path+'theme.json';
const tmp=mkdtempSync(join(tmpdir(),'icon-market-'));
let browser,server;
try{
  const dir=join(tmp,'art');
  const registry=keywords(), catalog=loadCatalog();
  const builtinCount=7; // The SDK fixture intentionally keeps the official host offline.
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
  const {mock,archives}=onlinePackages();
  const rows=await Promise.all(icons.map(async({key,bytes})=>({
    key,image:(await sharp(bytes).webp().toBuffer()).toString('base64'),
    preview:(await sharp(bytes).resize(64).webp().toBuffer()).toString('base64')
  })));
  const {cover,sheet}=await marketBoards(rows);
  const avatar=(await sharp(icons[0].bytes).resize(100).webp().toBuffer()).toString('base64');
  const authors=[{id:'00002',username:'拾光',avatar},{id:'00003',username:'春风',avatar:''}];
  const themes=index.themes.map(({id,name,keys,version},i)=>({id,name,version,keys,count:keys.length,
    authorId:authors[i===2?1:0].id,author:authors[i===2?1:0].username,status:'approved',
    description:bio,...(i<2?{downloads:i===0?1234:0}:{}),reason:'',createdAt:new Date().toISOString()}));
  server=mock;server.listen(0,'127.0.0.1');await once(server,'listening');
  const origin='http://127.0.0.1:'+server.address().port;
  browser=await chromium.launch({headless:true});
  for(const dock of [false,true]){
    const config=JSON.parse(archives.get(dock).zip.readAsText('app.json'));
    assert.deepEqual(config.permissions,['iframe','dataNode','network']);
    assert.deepEqual(config.dataNodes,{iconCatalog:{scope:'user',isPublic:false}});
    assert.deepEqual(config.networkDomains,['icon-themes.dunn.fun','raw.githubusercontent.com']);
    themes[0].downloads=1234;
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
    let failure='',proceed=true;
    const confirms=[];
    page.on('dialog',async d=>{
      confirms.push(d.message());
      if(proceed)await d.accept();else await d.dismiss();
    });
    const account={art:new Map(),writes:[],reads:0};
    await mockUserCache(page,origin,account);
    await page.exposeFunction('requestMarket',async options=>{
      const target=options.request.targetUrl;
      assert.deepEqual(options,{request:{targetUrl:target,method:'GET'}});
      if(target.startsWith(libraryRoot) || target.startsWith("https://raw.githubusercontent.com/xudong7587/Icon-themes/icon-library/"))return {status:404};
      if(!target.startsWith(api)){errors.push('unexpected destination');return {status:403}}
      const path=target.slice(api.length);
      calls.push(path);
      if(failure==='offline')throw Error('offline');
      if(path==='market')return {status:200,data:{themes,authors}};
      const [op,id]=path.split('/');
      const t=themes.find(t=>t.id===id);
      if(!t)throw Error();
      const version=t.version;
      if(op==='sheet')return {id,version,sheet};
      if(op==='preview')return {id,version,...(id===entry.id?{cover}:{}),icons:rows.slice(0,4).map(({key,preview})=>({key,preview}))};
      assert.equal(op,'download');
      if(failure==='limit')return {status:429,code:'DOWNLOAD_LIMIT'};
      if(failure==='corrupt')return {id,version,icons:[rows[0],...rows.slice(0,-1)]};
      t.downloads=1239; // Server total includes concurrent downloads by others.
      return {id,version,icons:rows};
    });
    await page.addInitScript(()=>{window.testNetwork={request:window.requestMarket}});
    const button=name=>page.getByRole('button',{name,exact:true});
    const action=button('应用 晴屿');
    const marker=dock?'data-sunny-dock-icon':'data-sunny-icon';
    const skin=page.locator('['+marker+']');
    await page.goto(origin+'/'+mode);
    await button('选择图标主题').click();
    await page.locator('.library article').first().waitFor();
    assert.equal(calls.length,0);
    assert.equal(await page.locator('.library .download-count').count(),0);
    await button('更多').click();
    await page.locator('form input[name=studio]').waitFor();
    await button('取消').click();
    await button('主题市场').click();
    const card=page.locator('article[data-preview="sun-demo"]');
    await card.scrollIntoViewIfNeeded();
    await card.locator('img').first().waitFor();
    assert.equal(await page.locator('.library article').count(),builtinCount+index.themes.length);
    assert.deepEqual(await card.locator('img').evaluateAll(all=>Promise.all(all.map(async i=>{await i.decode();return i.naturalWidth;}))),[768]);
    assert.ok(!calls.includes('sheet/sun-demo'));
    assert.ok(calls.includes('preview/sun-demo'));
    const downloadsOf=slug=>page.locator('article[data-theme="'+slug+'"] .download-count');
    assert.equal(await downloadsOf(entry.id).innerText(),'1234');
    assert.equal(await downloadsOf(second.id).getAttribute('aria-label'),'下载 0 次');
    assert.equal(await downloadsOf(other.id).count(),0,'older entries omit unavailable totals');
    assert.equal(await downloadsOf('sun-macos').count(),0,'the default shelf has no public download count');
    assert.deepEqual(calls.filter(path=>!path.startsWith('preview/')),['market']);
    if(process.env.WIDGET_ARTIFACTS)await page.locator('.library').screenshot({path:join(process.env.WIDGET_ARTIFACTS,mode+'-market-7.png')});
    const author=card.getByRole('button',{name:'拾光',exact:true});
    const books=page.locator('.library .books'),search=page.getByRole('searchbox',{name:'搜索主题或应用'});
    const profile=page.locator('.library[data-author]'),back=page.locator('.library .back');
    await page.setViewportSize({width:390,height:350});
    await books.evaluate(b=>b.scrollTop=85);
    await author.scrollIntoViewIfNeeded();
    const offset=await books.evaluate(b=>b.scrollTop);
    assert.ok(offset>0);
    await author.click();
    await profile.getByRole('heading',{name:'拾光',exact:true}).waitFor();
    assert.equal(await profile.locator('.creator-info p').count(),0);
    assert.deepEqual(await profile.locator('article').evaluateAll(nodes=>nodes.map(n=>n.dataset.theme)),[entry.id,second.id]);
    await profile.getByText('ID 00002').waitFor();
    assert.deepEqual(await profile.locator('.download-count').allTextContents(),['1234','0']);
    assert.equal(await profile.locator('.creator-info img').evaluate(async img=>{await img.decode();return img.naturalWidth}),100);
    await profile.locator('article img').nth(4).waitFor();
    for(const width of [1440,390,320,390]){
      await page.setViewportSize({width,height:width===1440?940:844});
      assert.ok(await profile.evaluate(root=>[root,...root.querySelectorAll('.books,.lead,.creator-info,article')]
        .every(el=>el.scrollWidth<=el.clientWidth+1)));
      if(process.env.WIDGET_ARTIFACTS && width!==320)
        await page.screenshot({path:join(process.env.WIDGET_ARTIFACTS,mode+'-author-'+width+'.png')});
    }
    assert.ok(!calls.some(target=>target.startsWith('download/')));
    await search.fill('薄雾');
    assert.equal(await profile.locator('article').count(),1);
    await search.fill('Navidrome');
    assert.equal(await profile.locator('article').count(),2);
    await page.setViewportSize({width:390,height:350});
    await back.click();
    await author.waitFor();
    assert.equal(await search.inputValue(),'');
    assert.ok(await author.evaluate(el=>el===el.getRootNode().activeElement));
    assert.ok(Math.abs(await books.evaluate(b=>b.scrollTop)-offset)<2);
    await page.setViewportSize({width:1440,height:940});
    await page.locator('[data-preview="sun-flower"] .creator-link').click();
    await profile.waitFor();
    assert.equal(await profile.locator('article').count(),1);
    await profile.getByText('ID 00003').waitFor();
    await page.keyboard.press('Escape');
    await button('社区').click();
    await search.fill('晴屿');
    await author.click();
    assert.equal(await search.inputValue(),'');
    assert.equal(await profile.locator('article').count(),2);
    await back.click();
    assert.equal(await search.inputValue(),'晴屿');
    assert.equal(await button('社区').getAttribute('aria-pressed'),'true');
    await search.fill('');
    await button('全部').click();
    await button('应用 Macos').click();await skin.nth(1).waitFor({state:'attached'});
    await author.click();
    await profile.waitFor();
    await search.fill('晴屿');
    await button('预览 晴屿').click();
    const preview=page.locator('.library .books img[alt="48 枚必备图标总览"]');
    await preview.waitFor();
    assert.deepEqual(await preview.evaluate(async img=>{await img.decode();return [img.naturalWidth,img.naturalHeight]}),[576,432]);
    assert.equal(calls.filter(op=>op==='sheet/sun-demo').length,1);
    assert.equal(await page.locator('a[download]').count(),0);
    await page.getByText(bio,{exact:true}).waitFor();
    const downloads=()=>calls.filter(target=>target.startsWith('download/')).length;
    assert.equal(downloads(),0);
    proceed=false;await action.click();
    await page.locator('button.use[aria-label="应用 晴屿"]:enabled').waitFor();
    assert.match(confirms[0],/个人开发者带宽有限，每个 IP 每天限下载 10 次/);
    assert.equal(downloads(),0);
    proceed=true;failure='corrupt';await action.click();
    await page.getByText(/主题暂不可用/).waitFor();
    assert.equal(await skin.count(),2);
    failure='limit';await action.click();
    await page.getByText('今日下载次数已用完，明天再试').waitFor();
    assert.equal(await skin.count(),2);
    failure='';await action.click();
    await page.locator('.use[aria-label="应用 晴屿"][aria-pressed=true]').waitFor();
    await skin.nth(1).waitFor({state:'attached'});
    const applied=()=>skin.first().evaluate(i=>getComputedStyle(i).backgroundImage.startsWith('url("data:image/webp;base64,'));
    await page.waitForFunction(marker=>getComputedStyle(document.querySelector('['+marker+']')).backgroundImage.startsWith('url("data:image/webp;base64,'),marker);
    assert.ok(await applied());assert.equal(downloads(),3);
    assert.ok(account.art.has('communityShelfV1'));
    assert.equal(account.writes.length,0);
    for(const otherAccount of [false,true]){
      const fresh=await browser.newContext({viewport:{width:390,height:800}});
      try{
        const device=await fresh.newPage();
        device.setDefaultTimeout(10000);
        const empty={art:new Map(),writes:[],reads:0};
        const local=await mockUserCache(device,origin,otherAccount?empty:account);
        await device.goto(origin+'/'+mode);
        await device.getByRole('button',{name:'选择图标主题',exact:true}).click();
        await device.locator('.library article').first().waitFor();
        const installed=device.getByRole('button',{name:'应用 晴屿',exact:true});
        if(otherAccount){
          assert.equal(await installed.count(),0);
          assert.equal(await device.locator('.library article').count(),builtinCount);
        }else{
          await installed.waitFor();
          assert.equal(await installed.getAttribute('aria-pressed'),'false');
          // A second browser only knows the shared index. No click or
          // public download should be necessary for the grid to appear.
          const sample=device.getByRole('button',{name:'预览 晴屿',exact:true});
          async function checkSample(){
            await sample.scrollIntoViewIfNeeded();
            await sample.locator('img').nth(11).waitFor({state:'attached'});
            assert.equal(await sample.count(),1);
            assert.equal(await sample.locator('img').evaluateAll(async images=>{
              await Promise.all(images.slice(0,12).map(i=>i.decode()));
              return images.slice(0,12).filter(i=>i.naturalWidth===256).length;
            }),12);
            assert.equal(downloads(),3);
          }
          await checkSample();
          assert.equal(await installed.getAttribute('aria-pressed'),'false');
          await installed.click();
          await device.locator('['+marker+']').first().waitFor({state:'attached'});
          assert.equal(local.get('community-v1:'+entry.id).icons.length,48);
          await device.reload();
          await device.getByRole('button',{name:'选择图标主题',exact:true}).click();
          await checkSample();
          await device.locator('.use[aria-label="应用 晴屿"][aria-pressed=true]').waitFor();
          assert.equal(downloads(),3);
        }
      }finally{await fresh.close()}
    }
    await back.click();
    await profile.waitFor();
    assert.equal(await search.inputValue(),'晴屿');
    assert.equal(await downloadsOf(entry.id).innerText(),'1234','only a new public catalog can change the total');
    const assist=page.getByRole('region',{name:'匹配替代图标'});
    assert.equal(await assist.count(),0);
    await button('连接设置').click();
    await page.evaluate(()=>{
      const group=document.createElement('div');
      group.className='item-card-group-box';
      group.innerHTML='<div class="item-card-container item-card-no-drag" style="display:grid;--grid-unit-size:76px;gap:var(--grid-gap-x,30px)"></div>';
      document.querySelector('.sun-main').append(group);
    });
    const tune=page.locator('.icon-grid');
    await tune.locator('summary').click();
    const size=tune.getByLabel('图标大小'),gap=tune.getByLabel('网格间距');
    const set=async (field,n)=>field.evaluate((el,n)=>{el.value=n;el.dispatchEvent(new Event('input'))},n);
    const changeWidth=async width=>{
      await page.setViewportSize({width,height:820});
      await tune.getByText(width<=960?'图标微调 · 窄屏':'图标微调 · 桌面').waitFor();
    };
    await set(size,80);
    await changeWidth(390);
    assert.equal(await size.inputValue(),'68');
    await set(size,56);await set(gap,14);
    await changeWidth(960);
    assert.equal(await gap.inputValue(),'14');
    await changeWidth(961);
    assert.equal(await size.inputValue(),'80');
    await changeWidth(320);
    assert.equal(await size.inputValue(),'56');
    assert.ok(await page.locator('.item-card-container').evaluate(el=>el.scrollWidth<=el.clientWidth));
    await changeWidth(1440);
    await tune.locator('summary').click();
    await button('调整匹配').click();
    await assist.getByLabel('按功能或名称推荐图标').fill('音乐播放器');
    const replacement=page.locator('#unmatched .item-icon['+marker+'="navidrome"]');
    const chosen=async()=>{
      await replacement.waitFor({state:'attached'});
      await skin.nth(2).waitFor({state:'attached'});
      assert.equal(await skin.count(),3);
      const png=rows.find(i=>i.key==='navidrome').image;
      assert.ok(await replacement.evaluate((el,bytes)=>
        getComputedStyle(el).backgroundImage==='url("data:image/webp;base64,'+bytes+'")',png));
    };
    await assist.getByRole('button',{name:'选用 Navidrome',exact:true}).click();
    await assist.waitFor({state:'detached'});
    await chosen();
    assert.equal(downloads(),3);
    failure='offline';calls.length=0;
    await page.reload();await chosen();
    assert.ok(await applied());assert.equal(calls.length,0);
    await button('选择图标主题').click();
    await button('连接设置').click();
    await tune.locator('summary').click();
    assert.equal(await size.inputValue(),'80');
    await changeWidth(390);
    assert.equal(await size.inputValue(),'56');
    await chosen();
    await button('恢复当前布局默认值').click();
    await changeWidth(1440);
    assert.equal(await size.inputValue(),'80');
    await tune.locator('summary').click();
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
    assert.equal(await button('官方主题库').getAttribute('aria-pressed'),'true');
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
    assert.equal(await page.locator('.library article').count(),builtinCount+1);
    assert.equal(attempts,1);
    await page.reload();await button('选择图标主题').click();
    await page.locator('iframe').waitFor({state:'attached'});
    await button('连接设置').click();
    assert.equal(await address.inputValue(),'https://studio.invalid');
    await button('官方主题库').click();
    failure='';calls.length=0;
    await button('使用 官方主题库').click();
    await card.waitFor();
    assert.equal(await page.locator('iframe').count(),0);
    assert.equal(calls[0],'market');
    assert.equal(await downloadsOf(entry.id).innerText(),'1239','reopening the market refreshes the total');
    assert.equal(calls.filter(op=>op==='market').length,1);
    assert.equal(await page.evaluate(async()=> (await window.testUserCache.get('panel-v2')).mode),'local');
    const before=attempts;
    await page.reload();await button('选择图标主题').click();
    await page.locator('.library article').first().waitFor();
    assert.equal(await page.locator('iframe').count(),0);
    assert.equal(await page.evaluate(async()=> (await window.testUserCache.get('panel-v2')).mode),'local');
    assert.equal(attempts,before);
    const more=page.getByRole('link',{name:'更多',exact:true});
    assert.equal(await more.getAttribute('href'),'https://studio.invalid');
    assert.equal(await more.getAttribute('rel'),'noopener noreferrer');
    await button('连接设置').click();
    assert.equal(await button('官方主题库').getAttribute('aria-pressed'),'true');
    await button('自己的工作室').click();
    assert.equal(await address.inputValue(),'https://studio.invalid');
    await context.close();assert.deepEqual(errors,[]);
    console.log(mode,'market passed',icons.length,'icons, cover, sheet, account sharing, author, quota, offline restore');
  }
}finally{
  if(browser)await browser.close();
  server?.close();
  rmSync(tmp,{recursive:true,force:true});
}
