// Inspect the distributed ZIPs as-is. Only the loopback host is reachable.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {once} from 'node:events';
import {chromium} from 'playwright';
import {coreCatalog} from '../core.mjs';
import {appConfig} from '../config/app.config.js';
import {createHost} from './host.mjs';

const repo=process.env.MARKET_REPO || '';
const packages=process.argv[2] || (repo?'packages/online':'packages');
const expected=coreCatalog();
assert.deepEqual(expected.map(t=>t.icons.length),Array(7).fill(48));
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
    const script=zip.readAsText('main.js');
    assert.ok(script.includes('localCache'));
    assert.ok(!/\b(?:indexedDB|localStorage|sessionStorage|caches|openDatabase)\b/i.test(script));
    assert.equal(manifest.microAppId,microAppId);
    assert.equal(manifest.version,version);
    assert.deepEqual(manifest.networkDomains,repo?['icon-themes.dunn.fun','raw.githubusercontent.com']:[]);
    assert.deepEqual(manifest.permissions,['iframe','dataNode',...repo?['network']:[]]);
    assert.deepEqual(manifest.dataNodes,{iconCatalog:{scope:'user',isPublic:false}});
    if (repo) assert.ok(script.includes('icon-themes.dunn.fun'));
    const base='/'+(dock?'dock':'standard');
    const context=await browser.newContext({serviceWorkers:'block',reducedMotion:'reduce'});
    const errors=[], assets=new Set();
    let assetRequests=0;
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
          assetRequests++;
          assets.add(file);
          return route.continue();
        }
      }
      errors.push(req.method()+' '+req.url());
      return route.abort();
    });
    // Exercise both clipboard paths without touching the user's clipboard.
    await context.addInitScript(()=>{
      Object.defineProperty(navigator,'clipboard',{value:{
        writeText:async text=>{
          if(window.denyCopy) throw Error('clipboard unavailable');
          window.copiedPrompt=text;
        }
      }});
    });
    const page=await context.newPage();
    page.setDefaultTimeout(7000);
    const button=name=>page.getByRole('button',{name,exact:true});
    const library=page.locator('.library');
    const cards=library.locator('article');
    const marker=dock?'data-sunny-dock-icon':'data-sunny-icon';
    const skin=page.locator('['+marker+']');
    const assist=library.getByRole('region',{name:'匹配替代图标'});
    const radius=selector=>page.locator(selector).evaluate(el=>getComputedStyle(el).borderRadius);
    const applied=async theme=>{
      // A switch preserves the same service markers until the new choice
      // has been persisted. Wait for the actual artwork on both cards.
      const samples=[['valid','emby'],['wide','lucky']].map(([id,key])=>
        [id,fileFor(theme.icons.find(item=>item.key===key))]);
      await page.waitForFunction(rows=>rows.every(([id,file])=>
        getComputedStyle(document.querySelector('#'+id+' .item-icon')).backgroundImage.includes(file)),samples);
      await skin.nth(1).waitFor({state:'attached'});
      assert.equal(await skin.count(),2);
      for (const [id,file] of samples) {
        const icon=page.locator('#'+id+' .item-icon');
        assert.equal(await icon.evaluate(el=>getComputedStyle(el).backgroundImage),'url("'+origin+base+'/'+file+'")');
      }
      if(theme.id==='sun-original'){
        const scale=id=>page.locator('#'+id+' .item-icon').evaluate(el=>parseFloat(getComputedStyle(el).backgroundSize));
        assert.ok(await scale('wide')<await scale('valid'));
        assert.ok(await scale('wide')>=90 && await scale('valid')<=100);
      }
      for (const id of ['unmatched','foreign']) {
        assert.equal(await page.locator('#'+id+' .item-icon').evaluate(el=>getComputedStyle(el).backgroundImage),'none');
      }
      for(const id of ['valid','wide'])assert.equal(await radius('#'+id+' .item-icon'),'12px');
      assert.equal(await radius('#unmatched .item-icon'),'12px');
      assert.equal(await radius('#foreign .item-icon'),'12px');
    };
    await page.goto(origin+base);
    // Loading the widget warms only bundled previews. Browser caching is
    // disabled by the request interceptor, so duplicate GETs are visible.
    const previewFiles=new Set(expected.flatMap(t=>t.icons.slice(0,24).map(fileFor)));
    await page.waitForFunction(({base,total})=>new Set(performance.getEntriesByType('resource')
      .filter(e=>e.name.includes(base+'/icons/')).map(e=>e.name)).size>=total,
      {base,total:previewFiles.size});
    assert.deepEqual(assets,previewFiles);
    if(!dock){
      const entry=button('打开 Icon-themes');
      await entry.waitFor();
      await page.evaluate(()=>{
        const bar=document.querySelector('.fixed-element');
        const replacement=document.createElement('div');
        replacement.className='fixed-element';
        replacement.innerHTML='<div><button class="float-btn">···</button></div>';
        bar.replaceWith(replacement);
      });
      await entry.waitFor();
      assert.equal(await entry.count(),1);
    }
    const previewRequests=assetRequests;
    await button('选择图标主题').click();
    await cards.first().waitFor();
    assert.equal(await library.locator('.lead, .hint, h2').count(),0);
    assert.doesNotMatch(await library.innerText(),/内置主题|仅本浏览器|已替换|待匹配|未匹配|应用|使用中/);
    assert.equal(await cards.first().locator('.book-title button:not(.title) svg').count(),3);
    assert.deepEqual(await cards.first().locator('.book-title button:not(.title)').evaluateAll(nodes=>nodes.map(e=>e.title)),
      ['查看更多图标','拖动排序','应用主题']);
    assert.deepEqual((await cards.locator('.title').allTextContents()).map(s=>s.replace(/\s+/g,' ').trim()),
      expected.map(t=>t.name+' '+t.icons.length));
    assert.ok(await cards.locator('.title small').evaluateAll(badges=>badges.length>0 && badges.every(el=>{
      const r=el.getBoundingClientRect(), name=el.previousElementSibling.getBoundingClientRect();
      return r.x-name.right<=8 && r.x>=name.right && parseFloat(getComputedStyle(el).borderRadius)>=r.height/2;
    })));
    const panel=page.locator('section[aria-label="图标主题"]');
    const initial=await panel.boundingBox();
    assert.equal(assetRequests,previewRequests);
    await button('查看更多图标 '+expected[0].name).click();
    await library.getByRole('searchbox').fill('Emby');
    await library.locator('.back').click();
    assert.equal(await cards.count(),expected.length);
    assert.equal(await cards.first().locator('.sample img').count(),24);
    const launchPreview=async()=>{
      await cards.first().locator('.sample img').first().click();
      await page.locator('dialog.viewport:modal').waitFor();
      const size=page.viewportSize();
      assert.deepEqual(await panel.boundingBox(),{x:8,y:8,width:size.width-16,height:size.height-16});
      const items=library.locator('a[download] img');
      assert.equal(await items.count(),expected[0].icons.length);
      await items.evaluateAll(imgs=>Promise.all(imgs.map(i=>i.decode())));
      assert.ok(await library.locator('.books').evaluate(e=>e.scrollHeight<=e.clientHeight+1));
      return items.first();
    };
    const first=await (await launchPreview()).elementHandle();
    const requests=assetRequests;
    await library.locator('.back').click();
    assert.deepEqual(await panel.boundingBox(),initial);
    assert.ok(await (await launchPreview()).evaluate((node,prior)=>node===prior,first));
    assert.equal(assetRequests,requests);
    await page.keyboard.press('Escape');
    await cards.first().waitFor();
    assert.deepEqual(await panel.boundingBox(),initial);
    if(dock){
      await page.mouse.click(20,360);
      await panel.waitFor({state:'detached'});
      await button('选择图标主题').click();
      await launchPreview();
      assert.equal(assetRequests,requests);
      await button('关闭主题面板').click();
      await cards.first().waitFor();
    }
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
    // Simulate a renamed project saved by Studio before image URLs had keys.
    const studio=expected.find(t=>t.id==='sun-macos').icons.find(i=>i.key==='plex');
    const legacy='/uploads/sunny-icons/'+studio.small+'.png';
    await page.route(origin+legacy,route=>route.fulfill({status:204}));
    const examples=[['4800','nas'],['4900','nas-storage'],['学习树','learning'],['example.invalid','plex']];
    let checked=0;
    for (const theme of expected) {
      await button('预览 '+theme.name).click();
      assert.equal(await library.locator('.lead-title small').innerText(),String(theme.icons.length));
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
      await page.evaluate(({examples,legacy})=>{
        for(const [title,key] of examples){
          const card=document.querySelector('#valid').cloneNode(true);
          card.id='example-'+key;
          card.querySelector('.item-card-title').textContent=title;
          const icon=document.createElement('div');
          icon.className='item-icon';
          if(key==='plex'){
            const img=new Image();
            img.src=legacy;
            icon.append(img);
          }
          card.querySelector('.item-icon').replaceWith(icon);
          document.querySelector('.sun-main').append(card);
        }
      },{examples,legacy});
      await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
      for(const [,key] of examples){
        const selector='#example-'+key+' .item-icon';
        const icon=page.locator(selector);
        const row=theme.icons.find(i=>i.key===key);
        if(row)await page.locator(selector+'['+marker+'="'+key+'"]').waitFor({state:'attached'});
        assert.equal(await icon.evaluate(el=>getComputedStyle(el).backgroundImage),
          row?'url("'+origin+base+'/'+fileFor(row)+'")':'none',theme.name+' '+key);
      }
      await page.locator('.item-card-box[id^="example-"]').evaluateAll(nodes=>nodes.forEach(n=>n.remove()));
      assert.equal(await assist.count(),0);
      if(!dock)assert.equal(await page.locator('.fixed-element button[aria-label="打开 Icon-themes"]').count(),1);
      await library.locator('.back').click();
    }
    assert.deepEqual(assets,new Set(expected.flatMap(t=>t.icons.map(fileFor))));
    assert.equal(page.frames().length,1);
    await page.reload();
    await applied(expected.at(-1));
    await button('选择图标主题').click();

    // A guess must stay a suggestion until explicitly chosen.
    const theme=expected[0];
    const replacement=page.locator('#unmatched .item-icon['+marker+'="navidrome"]');
    const chosen=async(active=theme)=>{
      const pick=active.icons.find(item=>item.key==='navidrome');
      await replacement.waitFor({state:'attached'});
      await page.waitForFunction(file=>getComputedStyle(document.querySelector('#unmatched .item-icon'))
        .backgroundImage.includes(file),fileFor(pick));
      await skin.nth(2).waitFor({state:'attached'});
      assert.equal(await skin.count(),3);
      assert.equal(await replacement.evaluate(el=>getComputedStyle(el).backgroundImage),
        'url("'+origin+base+'/'+fileFor(pick)+'")');
      assert.equal(await replacement.textContent(),'?');
    };
    await button('连接设置').click();
    const clip=()=>page.locator('#wide .item-icon').evaluate(el=>getComputedStyle(el).clipPath);
    assert.match(await clip(),/round 21%/);
    const maskSwitch=page.getByRole('switch',{name:'图标遮罩'});
    assert.equal(await maskSwitch.getAttribute('aria-checked'),'true');
    await maskSwitch.click();
    assert.equal(await radius('#wide .item-icon'),'0px');
    assert.equal(await clip(),'none');
    await page.reload();
    await skin.nth(1).waitFor({state:'attached'});
    await button('选择图标主题').click();
    await button('连接设置').click();
    assert.equal(await maskSwitch.getAttribute('aria-checked'),'false');
    assert.equal(await radius('#wide .item-icon'),'0px');
    await maskSwitch.click();
    assert.equal(await radius('#wide .item-icon'),'12px');
    await button('恢复原图').click();
    await skin.first().waitFor({state:'detached'});
    await button('应用 '+theme.name).click();
    await applied(theme);
    assert.equal(await assist.count(),0);
    assert.doesNotMatch(await library.innerText(),/待匹配|未匹配|补齐/);
    await button('连接设置').click();
    await button('调整匹配').click();
    await assist.waitFor();
    assert.deepEqual(await assist.getByLabel('选择导航卡片').locator('option').allTextContents(),['unmatched']);
    const install=assist.getByRole('link',{name:/不想凑合.*安装 Docker 自己设计/});
    assert.equal(await install.getAttribute('href'),'https://github.com/xudong7587/Icon-themes#从源码安装');
    assert.equal(await install.getAttribute('target'),'_blank');
    assert.match(await install.getAttribute('rel'),/\bnoopener\b/);
    const keyword=assist.getByLabel('按功能或名称推荐图标');
    const firstPick=assist.getByRole('button',{name:/^选用 /}).first();
    await keyword.fill('navidrmoe');
    assert.equal(await firstPick.getAttribute('aria-label'),'选用 Navidrome');
    await button('音乐播放器').click();
    assert.equal(await keyword.inputValue(),'音乐播放器');
    assert.equal(await firstPick.getAttribute('aria-label'),'选用 Navidrome');
    await button('自己去别的 AI 生成 · 复制提示词').click();
    await button('已复制提示词').waitFor();
    const prompt=await page.evaluate(()=>window.copiedPrompt);
    for(const part of ['unmatched','音乐播放器','macOS','256 × 256 PNG'])assert.ok(prompt.includes(part));
    if(dock){
      await page.evaluate(()=>{window.denyCopy=true});
      await button('已复制提示词').click();
      assert.equal(await assist.getByLabel('单枚图标提示词').inputValue(),prompt);
    }
    await applied(theme);
    await button('选用 Navidrome').click();
    await assist.waitFor({state:'detached'});
    await chosen();
    for (const target of [...expected.slice(1),theme]){
      await button('应用 '+target.name).click();
      await chosen(target);
      assert.equal(await assist.count(),0);
    }
    await page.reload();
    await chosen();
    await button('选择图标主题').click();
    await button('连接设置').click();
    await button('调整匹配').click();
    await button('撤销此项匹配').click();
    await replacement.waitFor({state:'detached'});
    await applied(theme);
    await button('完成').click();
    await assist.waitFor({state:'detached'});
    await page.reload();
    await applied(theme);
    await button('选择图标主题').click();
    // All seven themes remain available without the cloud, before and after reload.
    assert.equal(await cards.count(),7);
    const other=expected[1];
    await button('应用 '+other.name).click();
    await applied(other);
    assert.equal(await assist.count(),0);
    await button('应用 '+theme.name).click();
    await assist.waitFor({state:'detached'});
    assert.equal(await assist.count(),0);
    await button('连接设置').click();
    await button('调整匹配').click();
    await assist.waitFor();
    await applied(theme);
    await button('连接设置').click();
    await button('恢复原图').click();
    await skin.first().waitFor({state:'detached'});
    await page.reload();
    await button('选择图标主题').click();
    await cards.first().waitFor();
    assert.equal(await skin.count(),0);
    await button('连接设置').click();
    assert.equal(await button('恢复原图').count(),0);
    await button('取消').click();
    assert.equal(page.frames().length,1);
    // A Studio tab may write while the local overlay is active. An
    // individual edit unmasks just its card. A new batch retires the skin,
    // even if it only changes the fragment on an existing PNG.
    const putImage=src=>{
      const img=new Image();
      img.src=src;
      document.querySelector('#valid .item-icon').replaceChildren(img);
    };
    const firstWrite=legacy+'#icon-themes-write=1781111111001&key=lucky';
    const validSkin=page.locator('#valid ['+marker+']');
    await button('应用 '+theme.name).click();
    await applied(theme);
    await page.evaluate(putImage,legacy+'#icon-themes-icon=1781111111000&key=lucky');
    await validSkin.waitFor({state:'detached'});
    assert.equal(await skin.count(),1);
    await page.evaluate(putImage,firstWrite);
    await skin.first().waitFor({state:'detached'});
    assert.equal(await page.locator('#valid img').evaluate(i=>getComputedStyle(i).visibility),'visible');
    await button('应用 '+other.name).click();
    await validSkin.waitFor({state:'attached'});
    assert.equal(await validSkin.getAttribute(marker),'lucky');
    await page.reload();
    await page.evaluate(putImage,firstWrite);
    await page.locator('#valid ['+marker+'=lucky]').waitFor({state:'attached'});
    assert.equal(await page.locator('#valid img').evaluate(i=>getComputedStyle(i).visibility),'hidden');
    await page.addInitScript(src=>document.addEventListener('DOMContentLoaded',()=>{
      const img=new Image();
      img.src=src;
      document.querySelector('#valid .item-icon').replaceChildren(img);
    }),firstWrite.replace('1781111111001','1781111111002'));
    await page.reload();
    await page.waitForFunction(()=>localStorage.getItem('mock-builtin-theme-v1')==='""');
    assert.equal(await skin.count(),0);
    assert.equal(await page.locator('#valid img').evaluate(i=>getComputedStyle(i).visibility),'visible');
    assert.equal(page.frames().length,1);
    // Native picture links must retain native rounding with no active skin.
    // Insert after load to catch stale scopes when Sun-Panel rebuilds a group.
    await page.evaluate(()=>{
      const main=document.querySelector('.sun-main');
      for(const size of ['1x1','2x2','1x2']){
        const icon='<div class="item-icon"><span class="n-image"><img alt=""></span></div>';
        const body=size==='1x2'?'<div>'+icon+'</div><span>Title</span>':icon;
        main.insertAdjacentHTML('beforeend','<div class="item-card-box item-card-size-'+size+'">'+
          '<div class="item-card-content"><div class="app-icon"><div class="overflow-hidden">'+
          body+'</div></div></div></div>');
      }
    });
    for(const size of ['1x1','2x2','1x2']){
      const base='.item-card-size-'+size+' ';
      for(const part of ['.item-card-content','.overflow-hidden'])
        assert.equal(await radius(base+part),'16px');
      for(const part of ['.item-icon','.n-image','img'])assert.equal(await radius(base+part),'12px');
    }
    await page.locator('test-studio').evaluate(el=>el.remove());
    assert.equal(await radius('.item-card-size-1x1 .item-card-content'),'16px');
    assert.equal(await radius('.item-card-size-2x2 .overflow-hidden'),'16px');
    assert.equal(await radius('.item-card-size-1x2 .item-icon'),'12px');
    await context.close();
    assert.deepEqual(errors,[]);
    console.log(JSON.stringify({filename,sha256:sha(bytes),themes:expected.length,decoded:checked,
      uniqueWebP:assets.size,unexpectedRequestsOrErrors:errors.length}));
  }
} finally {
  mock.close();
  await browser.close();
}
