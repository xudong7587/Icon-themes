// Test both built ZIPs against a disposable Studio and a local SunPanel host fixture.
import {chromium} from 'playwright';
import {DatabaseSync} from 'node:sqlite';
import assert from 'node:assert/strict';
import {realpathSync,mkdtempSync,mkdirSync,rmSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {tmpdir} from 'node:os';
import {randomBytes} from 'node:crypto';
import {createServer} from 'node:http';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {createHost,mockUserCache} from './host.mjs';
import {loadCatalog} from '../../scripts/catalog.mjs';

const tmp=mkdtempSync(join(realpathSync(tmpdir()),'studio-widget-'));
const token=randomBytes(12).toString('hex'), password=randomBytes(14).toString('hex');
const errors=[], artifacts=process.env.WIDGET_ARTIFACTS;
if (artifacts) mkdirSync(artifacts,{recursive:true});
const listen=async server=>{
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  return 'http://127.0.0.1:'+server.address().port;
};
const {mock}=createHost(process.env.WIDGET_OUTPUT);
const bundled=loadCatalog().find(t=>t.platform==='sun' && t.name==='磨砂玻璃');
let studio,browser;
try {
  const host=await listen(mock), reservation=createServer(), origin=await listen(reservation);
  await new Promise(r=>reservation.close(r));
  const conf=join(tmp,'sun');
  mkdirSync(join(conf,'database'),{recursive:true});
  const db=new DatabaseSync(join(conf,'database/database.db'));
  db.exec(`CREATE TABLE open_api_token(user_id INTEGER, token TEXT, deleted_at TEXT);
    CREATE TABLE item_card(id INTEGER PRIMARY KEY,user_id INTEGER,title TEXT, only_name TEXT, card_data TEXT, micro_app_id TEXT,deleted_at TEXT,updated_at TEXT);`);
  db.prepare('INSERT INTO open_api_token VALUES(1,?,NULL)').run(token);
  for(const title of ['Emby','Mock Gateway']){
    db.prepare("INSERT INTO item_card(user_id,title,only_name,card_data,micro_app_id) VALUES(1,?,?,?,'0')")
      .run(title,title,JSON.stringify({url:'https://example.com/'+title}));
  }
  db.close();
  studio=spawn(process.execPath,['app.mjs'],{cwd:resolve('..'),stdio:'inherit',env:{
    ...process.env,LISTEN_HOST:'127.0.0.1',PORT:new URL(origin).port,PUBLIC_ORIGIN:origin,
    DATA_DIR:join(tmp,'studio'),SUN_CONF:conf,NAS_ROOT:join(tmp,'nas'),
    SUNPANEL_WIDGET_ORIGIN:host,STUDIO_ADMIN_PASSWORD:password
  }});
  for(let i=0;i<150;i++){
    if(studio.exitCode!==null)throw Error('Studio failed to start');
    if(await fetch(origin+'/health').then(r=>r.ok).catch(()=>false))break;
    await new Promise(r=>setTimeout(r,100));
  }
  const auth=await fetch(origin+'/login',{method:'POST',headers:{origin,'content-type':'application/json'},body:JSON.stringify({password})});
  const post=async(path,data)=>{
    const response=await fetch(origin+path,{method:'POST',headers:{origin,'content-type':'application/json',cookie:auth.headers.get('set-cookie').split(';')[0]},body:JSON.stringify(data)});
    const result=await response.json();
    assert.ok(response.ok,result.error||path);return result;
  };
  await post('/sun/settings',{url:host,token});
  const initial=(await post('/sun/list',{})).themes;
  assert.ok(initial.length>2);
  const old=await post('/sun/openTheme',{theme:initial[0].id});
  await post('/sun/deleteTheme',{theme:initial[0].id,version:old.version});

  browser=await chromium.launch({headless:true});
  for(const dock of [true,false]){
    const mode=dock?'dock':'standard';
    const context=await browser.newContext({viewport:{width:1440,height:940},reducedMotion:'reduce',colorScheme:dock?'light':'dark'});
    const page=await context.newPage();
    const userCache=await mockUserCache(page,host);
    context.on('weberror',e=>{errors.push(e.error().message);console.error(e.error())});
    page.setDefaultTimeout(8500);
    page.on('console',m=>{if(m.type()==='error' && !m.text().includes('status of 401'))console.warn(m.text())});
    await page.goto(host+'/'+mode);
    const button=name=>page.getByRole('button',{name,exact:true});
    const shot=async name=>{if(artifacts)await page.screenshot({path:join(artifacts,mode+'-'+name+'.png')});};
    const launcher=button('选择图标主题').locator('img');
    assert.equal(await launcher.evaluate(async i=>{await i.decode();return i.naturalWidth;}),256);
    const shortcut=button('打开 Icon-themes');
    if(dock){
      assert.equal(await shortcut.count(),0);
      await button('选择图标主题').click();
    }else{
      await shortcut.waitFor();
      assert.equal(await shortcut.count(),1);
      // Reproduce the normal dense grid, the host's edit mode and a missing
      // toolbar without ever unmounting the last widget to hide a shortcut.
      const grid=page.locator('.sun-main');
      const tile=page.locator('test-studio');
      await grid.evaluate(main=>{
        const container=document.createElement('div');
        container.className='item-card-container item-card-no-drag';
        const item=main.querySelector('.item-card-box');
        item.before(container);
        container.append(item);
      });
      await shortcut.waitFor();
      await tile.waitFor({state:'hidden'});
      const container=grid.locator('.item-card-container');
      await container.evaluate(el=>el.className='item-card-container item-card-move');
      await tile.waitFor();
      await container.evaluate(el=>el.className='item-card-container item-card-no-drag');
      await tile.waitFor({state:'hidden'});
      await grid.locator('.fixed-element').evaluate(bar=>bar.hidden=true);
      await tile.waitFor();
      await grid.locator('.fixed-element').evaluate(bar=>bar.hidden=false);
      await tile.waitFor({state:'hidden'});
      await shortcut.click();
      await button('连接设置').click();
      const desktop=page.getByRole('switch',{name:'显示桌面图标'});
      assert.equal(await desktop.getAttribute('aria-checked'),'false');
      await desktop.click();
      await tile.waitFor();
      assert.equal(await desktop.getAttribute('aria-checked'),'true');
      await button('取消').click();
      await shortcut.click();
      assert.equal(await shortcut.locator('img').count(),0);
      assert.deepEqual(await shortcut.locator('svg').evaluate(el=>[
        el.getBoundingClientRect().width,el.getBoundingClientRect().height,
        getComputedStyle(el).stroke,el.querySelectorAll('circle').length
      ]),[21,21,'rgb(255, 255, 255)',4]);
      for(const width of [1440,390,320,1440]){
        await page.setViewportSize({width,height:940});
        const rect=await shortcut.boundingBox();
        assert.ok(rect.y>=0 && rect.y<60 && rect.x>=width-180 && rect.x+rect.width<=width);
      }
      await shortcut.press('Enter');
      const narrow=page.locator('section.dock');
      await narrow.locator('article').nth(5).waitFor();
      const initial=await narrow.boundingBox();
      assert.equal(initial.width,320);
      assert.ok(initial.y>=(await shortcut.boundingBox()).y+42);
      assert.match(await narrow.evaluate(el=>getComputedStyle(el).backdropFilter),/blur/);
      await button('全屏').click();
      assert.deepEqual(await narrow.boundingBox(),{x:8,y:8,width:1424,height:924});
      await button('还原').click();
      await narrow.locator('.sample img').first().click();
      assert.deepEqual(await narrow.boundingBox(),{x:8,y:8,width:1424,height:924});
      await narrow.locator('.back').click();
      assert.deepEqual(await narrow.boundingBox(),initial);
      await page.mouse.click(55,340);
      await narrow.waitFor({state:'detached'});
      await button('选择图标主题').click();
    }
    const local=page.locator('.library');
    const rail=page.getByRole('separator',{name:'调整主题面板宽度'});
    const panel=page.locator('section[aria-label="图标主题"]');
    const width=async()=>Math.round((await panel.boundingBox()).width);
    const resize=async (delta,offset=9)=>{
      const before=await panel.boundingBox(),r=await rail.boundingBox();
      const x=r.x+offset,y=r.y+r.height/2;
      await page.mouse.move(x,y);
      await page.mouse.down();
      await page.mouse.move(x-delta,y,{steps:4});
      await page.mouse.up();
      const after=await panel.boundingBox();
      assert.equal(Math.round(after.width-before.width),delta);
      assert.equal(Math.round(before.x+before.width-after.x-after.width),0);
      assert.equal(await rail.getAttribute('aria-valuenow'),String(Math.round(after.width)));
      assert.equal(await panel.evaluate(e=>e.classList.contains('drag')),false);
    };
    await local.locator('article').nth(5).waitFor();
    await resize(dock?137:-137);
    await resize(dock?-137:137,2);
    assert.equal(await page.locator('iframe').count(),0);
    await local.locator('.pieces img').first().evaluate(i=>i.decode());
    await button('应用 磨砂玻璃').click();
    const skin=page.locator(dock?'[data-sunny-dock-icon]':'[data-sunny-icon]');
    await skin.nth(1).waitFor({state:'attached'});
    assert.equal(await skin.count(),2);
    assert.match(await page.locator('#valid .item-icon').evaluate(i=>getComputedStyle(i).backgroundImage),/webp/);
    assert.equal(await page.locator('#unmatched .item-icon').evaluate(i=>getComputedStyle(i).backgroundImage),'none');
    assert.equal(await page.locator('#valid span').evaluate(i=>getComputedStyle(i).visibility),'hidden');
    await page.reload();
    await skin.nth(1).waitFor({state:'attached'});
    await button('选择图标主题').click();
    await button('连接设置').click();
    await button('恢复原图').click();
    await skin.first().waitFor({state:'detached'});
    assert.equal(await page.locator('#valid span').evaluate(i=>getComputedStyle(i).visibility),'visible');
    await button('主题市场').click();
    const query=local.getByRole('searchbox');
    await query.fill('emby server');
    assert.equal(await local.locator('article').count(),initial.length);
    await button('玻璃').click();
    assert.equal(await local.locator('article').count(),2);
    await button('预览 磨砂玻璃').click();
    assert.equal(await local.locator('a[download]').count(),1);
    await query.fill('');
    assert.equal(await local.locator('a[download]').count(),bundled.icons.length);
    const [file]=await Promise.all([page.waitForEvent('download'),local.locator('a[download]').first().click()]);
    assert.ok(file.suggestedFilename().endsWith('.webp'));
    await button('主题市场').click();
    for(const n of [1440,961,960,835,390,320]){
      await page.setViewportSize({width:n,height:940});
      await page.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done))));
      assert.ok(await local.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
      if(n===1440||n===390||n===320)await shot('local-'+n);
    }
    await page.setViewportSize({width:1440,height:940});
    await button('连接设置').click();
    await button('自己的工作室').click();
    const url=page.locator('input[name=studio]');
    await url.fill('https://user@example.com/private');
    await button('连接').click();assert.match(await page.locator('form output').innerText(),/根地址/);
    await url.fill(origin);
    await button('连接').click();
    const picker=page.frameLocator('iframe[src*="/widget#"]');
    const coverageRequests=[];
    page.on('request',r=>{if(r.url()===origin+'/picker/coverage')coverageRequests.push(r.url())});
    const code=await picker.locator('#themes strong').innerText();
    const [approve]=await Promise.all([context.waitForEvent('page'),picker.getByText('连接主题工作室',{exact:true}).click()]);
    await approve.fill('#password',password);await approve.click('button');
    // The approval page renders the empty element before its module fills it.
    const displayedCode=approve.locator('#shortCode').filter({hasText:/\S/});
    assert.equal(await displayedCode.innerText(),code);
    await approve.click('#approve');
    const card=picker.locator('#themes article').first();
    const shown=card.locator('figure:visible');
    await shown.nth(11).waitFor();
    const badge=card.locator('.theme-label small');
    const id=Number(await card.getAttribute('data-theme'));
    const total=Object.keys((await post('/sun/openTheme',{theme:id})).icons).length;
    assert.equal(await badge.innerText(),String(total));
    assert.ok(await badge.evaluate(el=>{
      const box=el.getBoundingClientRect(), name=el.previousElementSibling.getBoundingClientRect();
      return box.left>=name.right && box.left-name.right<=8 && parseFloat(getComputedStyle(el).borderRadius)>=box.height/2;
    }));
    assert.equal(await picker.locator('#gaps').count(),0);
    assert.equal(await picker.getByText('补齐 Mock Gateway').count(),0);
    assert.deepEqual(coverageRequests,[]);
    let writes=0;
    page.on('request',req=>{if(req.url()===origin+'/picker/apply')writes++});
    await card.locator('.apply-local').click();
    const suggest=page.getByRole('region',{name:'匹配替代图标'});
    await button('查看与匹配').waitFor({timeout:20000});
    assert.equal(await suggest.count(),0);
    assert.equal(await page.locator('dialog.viewport:modal').count(),0);
    await button('查看与匹配').click();
    assert.equal(await suggest.count(),0);
    await button('调整匹配').click();
    await suggest.waitFor({timeout:20000}).catch(async error=>{
      console.error(await page.locator('aside').allTextContents(),await card.locator('output').allTextContents());
      throw error;
    });
    await button('音乐播放器').click();
    await button('选用 Navidrome').click();
    await skin.nth(2).waitFor({state:'attached'});
    assert.ok(await skin.first().evaluate(i=>getComputedStyle(i).backgroundImage.startsWith('url("data:image/png;base64,')));
    assert.equal(writes,0);
    await local.locator('.back').click();
    await button('查看与匹配').click();
    await button('调整匹配').waitFor();
    await button('恢复原图').click();
    await shown.nth(11).waitFor();
    assert.equal(await skin.count(),0);
    assert.equal(writes,0);
    if(dock){
      assert.equal(await width(),340);
      const anchor=await button('选择图标主题').boundingBox();
      const bounds=await panel.boundingBox();
      assert.ok(anchor.x>1350 && anchor.y>850);
      assert.ok(bounds.y+bounds.height < anchor.y);
      await shot('initial');
      await resize(166);
      await shown.nth(17).waitFor();
      await shot('wide');
      await rail.press('ArrowLeft');
      const resized=await width();
      await button('关闭主题面板').click();await button('选择图标主题').click();
      await shown.nth(17).waitFor();
      assert.equal(await width(),resized);
    } else {
      await resize(-200);
      await resize(200,3);
      await rail.press('Home');assert.equal(await width(),280);
      await rail.press('End');assert.ok(await width()>880);
    }
    if (!dock) await resize(-222);
    const beforeFull=await panel.boundingBox();
    const overview=picker.locator('dialog.overview[open]');
    const more=card.locator('button[title="查看更多图标"]');
    const back=picker.getByRole('button',{name:'返回主题列表'});
    const summary=()=>card.evaluate(el=>[el.offsetHeight,el.querySelectorAll('figure').length]);
    const collapsed=await summary();
    const routeURL=origin+'/picker/preview';
    const requests=[];
    const gate=Promise.withResolvers();
    // Hold the next page. Opening and closing must work on cached tiles alone.
    await page.route(routeURL,async route=>{
      const data=route.request().postDataJSON();
      if (data.theme===id) {
        requests.push(data);
        if (requests.length===1) {
          await gate.promise;
          return route.fulfill({json:{total,icons:[]}});
        }
      }
      await route.continue();
    });
    try {
      await shown.first().locator('img').click();
      await overview.locator('figure').first().waitFor();
      await rail.waitFor({state:'hidden'});
      assert.ok(await width()>beforeFull.width);
      const viewport=page.viewportSize();
      assert.deepEqual(await panel.boundingBox(),{x:8,y:8,width:viewport.width-16,height:viewport.height-16});
      assert.deepEqual(await summary(),collapsed);
      assert.equal(requests.length,1);
      assert.equal(requests[0].compact,true);
      await back.click();
      await picker.locator('dialog.overview').waitFor({state:'detached'});
      await rail.waitFor();
      assert.deepEqual(await panel.boundingBox(),beforeFull);
    } finally {gate.resolve();}
    await card.locator('.theme-label').click();
    await overview.locator('img').nth(total-1).waitFor({timeout:20000});
    await rail.waitFor({state:'hidden'});
    // scrollbar-gutter:stable reserves space in the root layout on systems
    // with classic scrollbars. Compare the dialog to that usable width.
    const bounds=await overview.evaluate(el=>[el.clientWidth,el.clientHeight,document.documentElement.offsetWidth,innerHeight,innerWidth,document.body.clientWidth]);
    assert.ok(bounds[0]>=bounds[2]-4 && bounds[1]>=bounds[3]-4 && bounds[2]>=bounds[4]-20,JSON.stringify(bounds));
    await overview.locator('img').first().evaluate(img=>{window.__firstPreview=img});
    assert.deepEqual(await summary(),collapsed);
    if (dock) await button('关闭主题面板').click();
    else await back.click();
    await rail.waitFor();
    assert.deepEqual(await panel.boundingBox(),beforeFull);
    const loaded=requests.length;
    await button(dock?'全屏':'铺满窗口').click();
    await card.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done))));
    const fullSummary=await summary();
    await more.click();
    await overview.locator('img').nth(total-1).waitFor();
    assert.ok(await overview.locator('img').first().evaluate(img=>img===window.__firstPreview));
    assert.deepEqual(await summary(),fullSummary);
    assert.equal(requests.length,loaded);
    await back.click();
    await button('还原').click();
    await rail.waitFor();
    assert.deepEqual(await panel.boundingBox(),beforeFull);
    if(dock){
      // Closing the dock destroys the Studio frame. Reopen it to check the
      // persistent thumbnail cache independently of the in-memory grid.
      await button('关闭主题面板').click();
      await button('选择图标主题').click();
      await shown.nth(11).waitFor();
      await shown.first().locator('img').click();
      await overview.locator('img').nth(total-1).waitFor();
      await back.click();
      assert.equal(requests.length,loaded);
    }
    await page.unroute(routeURL);
    if(!dock){
      // Editing an existing Studio theme must invalidate both the open
      // 96px overview and a subsequent local transfer before the next poll.
      const theme=initial.find(t=>t.name==='拟物').id;
      const book=picker.locator('#themes article[data-theme="'+theme+'"]');
      const items=(await post('/sun/list',{})).items;
      const item=name=>items.find(i=>i.title===name).id;
      const replace=async (...names)=>{
        const saved=await post('/sun/openTheme',{theme});
        for(const [target,source] of names)saved.icons[item(target)]=saved.icons[item(source)];
        const rows=Object.fromEntries(Object.entries(saved.icons).map(([id,image])=>[id,{image}]));
        await post('/sun/editTheme',{theme,rows,name:saved.name,version:saved.version,style:saved.style,setLayout:1});
      };
      await book.locator('h2').click();
      const studioIcon=overview.locator('img[alt="主题工作室"]');
      const original=await studioIcon.getAttribute('src');
      const emby=await overview.locator('img[alt="Emby"]').getAttribute('src');
      assert.notEqual(original,emby);
      await replace(['主题工作室','Emby']);
      const frame=page.frames().find(f=>f.url().startsWith(origin+'/widget#'));
      await frame.evaluate(()=>window.dispatchEvent(new Event('focus')));
      await frame.waitForFunction(src=>document.querySelector('dialog.overview[open] img[alt="主题工作室"]')?.src===src,emby);
      await back.click();
      const title=page.locator('#valid .item-card-title');
      await title.evaluate(el=>el.textContent='主题工作室');
      await book.locator('.apply-local').focus();
      await replace(['主题工作室','Lucky'],['Emby','Lucky']);
      await book.locator('.apply-local').click();
      await page.waitForFunction(()=>{
        const image=id=>getComputedStyle(document.querySelector('#'+id+' .item-icon')).backgroundImage;
        return image('valid').includes('data:image/png') && image('valid')===image('wide');
      },null,{timeout:20000});
      // No open palette, no explicit reapply and no writes to Sun-Panel.
      await page.locator('aside').filter({hasText:'本机自动同步'}).waitFor();
      // This variant is opened inside the platform's window; the host
      // closes it by unmounting the page component.
      await page.locator('.wrapper').evaluate(el=>el.remove());
      const saved=userCache.get('builtin-theme-v1');
      assert.equal(saved.kind,'studio');
      assert.match(saved.follow.id,/^[a-f0-9]{32}$/);
      assert.match(saved.payload.items[0].src,/^data:image\/png;base64,/);
      assert.equal('handle' in saved,false);
      const comeBack=()=>page.evaluate(()=>{
        window.dispatchEvent(new Event('blur'));
        window.dispatchEvent(new Event('focus'));
      });
      const synced=()=>page.waitForResponse(r=>r.url()===origin+'/picker/sync');
      const [check]=await Promise.all([synced(),comeBack()]);
      assert.deepEqual(Object.keys(await check.json()),['write']);
      await replace(['主题工作室','Kimi']);
      await comeBack();
      await page.waitForFunction(()=>{
        const image=id=>getComputedStyle(document.querySelector('#'+id+' .item-icon')).backgroundImage;
        return image('valid').includes('data:image/png') && image('wide').includes('data:image/png') && image('valid')!==image('wide');
      },null,{timeout:30000});
      assert.equal(await title.innerText(),'主题工作室');
      assert.equal(writes,0);
      await replace(['主题工作室','Lucky']);
      await button('选择图标主题').click();
      await book.locator('img[alt="Lucky"]').waitFor();
      await button('查看与匹配').click();
      await button('恢复原图').click();
      const lucky=await book.locator('img[alt="Lucky"]').getAttribute('src');
      assert.notEqual(lucky,emby);
      assert.equal(await book.locator('img[alt="Emby"]').getAttribute('src'),lucky);
      await book.locator('h2').click();
      assert.equal(await overview.locator('img[alt="Emby"]').getAttribute('src'),lucky);
      assert.equal(await studioIcon.getAttribute('src'),lucky);
      await back.click();
      await title.evaluate(el=>el.textContent='Emby Server');
    }
    await page.getByRole('switch').click();
    await card.locator('figcaption').first().waitFor();
    await button('主题市场').click();
    await picker.locator('.market-item').first().waitFor();
    const previews=picker.locator('.market-preview img');
    await previews.evaluateAll(all=>Promise.all(all.slice(0,8).map(img=>img.decode())));
    await shot('market');
    const search=picker.getByRole('searchbox');
    await search.fill('Emby');
    await picker.locator('.market-preview').first().click();
    await picker.locator('.market-icons').waitFor();
    await picker.getByText('‹ 返回市场').click();
    if(dock)await picker.locator('button.market-cta:not([data-added])').first().click();
    await picker.locator('button.market-cta[data-added]').first().click();
    await picker.locator('#marketWindow').waitFor({state:'hidden'});
    await picker.locator('#themes article').nth(initial.length-1).waitFor();
    for(const n of [1200,1199,961,960,835,390,320]){
      await page.setViewportSize({width:n,height:800});
      await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
      const box=await panel.boundingBox();
      assert.ok(box.x>=0 && box.x+box.width<=n+1,JSON.stringify({n,box}));
      assert.equal(await panel.evaluate(e=>e.scrollWidth<=e.clientWidth+1),true);
      assert.equal(await picker.locator('html').evaluate(e=>e.scrollWidth<=e.clientWidth+1),true);
      if(n===320||n===390)await shot('width-'+n);
    }
    if(dock){
      // A separate Studio tab writes the actual fixture database. An idle,
      // paired page should refresh once on return and retire the private
      // skin, without interrupting an edit or requesting every preview.
      await card.locator('.apply-local').click();
      await button('查看与匹配').waitFor({timeout:20000});
      await skin.nth(1).waitFor({state:'attached'});
      await button('关闭主题面板').click();
      await page.evaluate(()=>document.body.appendChild(document.createElement('dialog')).showModal());
      // Let an earlier idle sync finish before checking that the open
      // dialog blocks new focus-triggered requests.
      await page.locator('iframe').first().waitFor({state:'detached',timeout:20000});
      const {changed}=await post('/sun/applyTheme',{theme:id});
      assert.equal(changed,1);
      const panelDB=new DatabaseSync(join(conf,'database/database.db'),{readOnly:true});
      const src=JSON.parse(panelDB.prepare('SELECT card_data FROM item_card WHERE id=1').get().card_data).icon.src;
      panelDB.close();
      assert.match(src,/#icon-themes-write=\d{13}$/);
      await page.route(host+'/uploads/sunny-icons/*',route=>route.fulfill({path:join(conf,src.split('#')[0])}));
      await page.addInitScript(src=>document.addEventListener('DOMContentLoaded',()=>{
        if(parent!==window)return;
        const img=new Image();img.src=src;
        document.querySelector('#valid .item-icon').replaceChildren(img);
      }),src);
      const comeBack=()=>page.evaluate(()=>{
        window.dispatchEvent(new Event('blur'));
        window.dispatchEvent(new Event('focus'));
      });
      await comeBack();
      assert.equal(await page.locator('iframe').count(),0);
      await page.locator('dialog').evaluate(el=>el.remove());
      const [status]=await Promise.all([
        page.waitForResponse(r=>r.url()===origin+'/picker/status'),page.waitForEvent('load'),comeBack()
      ]);
      assert.equal(status.status(),200);
      await page.waitForFunction(async()=>(await window.testUserCache.get('builtin-theme-v1'))==='');
      assert.equal(userCache.get('builtin-theme-v1'),'');
      assert.equal(await skin.count(),0);
      assert.equal(await page.locator('#valid img').getAttribute('src'),src);
      assert.equal(await page.locator('#valid img').evaluate(async img=>{await img.decode();return img.naturalWidth}),256);
      assert.equal(writes,0);
      await page.evaluate(()=>document.querySelector('test-studio').updateContext({
        api:{localCache:{user:{get:async()=>null,set:async()=>{}}}}
      }));
      await button('选择图标主题').click();
      await button('连接设置').click();await button('自己的工作室').click();await url.fill(origin);await button('连接').click();
      await picker.locator('#themes strong').waitFor();
    } else {
      // Simulate a Studio installation whose older themes have only legacy renders.
      const legacy=new DatabaseSync(join(tmp,'studio/sunpanel.db'));
      try{
        legacy.exec(`INSERT OR REPLACE INTO theme_small_cache SELECT master,small FROM shape_smalls;
          DELETE FROM shape_smalls;
          DELETE FROM icon_masters;
          UPDATE themes SET editor=json_set(editor,'$.setLayout',0)`);
      }finally{legacy.close()}
      const [response]=await Promise.all([page.waitForResponse(r=>r.url()===origin+'/picker/apply'),card.locator('.apply').click()]);
      assert.ok(response.ok(),await response.text());
      await card.locator('output').filter({hasText:'已应用 1 个图标'}).waitFor();
      await button('连接设置').click();await button('取消配对').click();
      await picker.locator('#themes strong').waitFor();
    }
    assert.deepEqual(coverageRequests,[]);
    await context.close();
    console.log(mode+' ZIP passed');
  }
  assert.deepEqual(errors,[]);
} finally {
  await browser?.close();
  if(studio && studio.exitCode===null) {studio.kill();await once(studio,'exit');}
  mock.close();
  rmSync(tmp,{recursive:true,force:true});
}
