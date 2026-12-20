// Test both built ZIPs against a disposable Studio and a local SunPanel host fixture.
import {chromium} from 'playwright';
import {DatabaseSync} from 'node:sqlite';
import {PNG} from 'pngjs';
import assert from 'node:assert/strict';
import {readFileSync,realpathSync,mkdtempSync,mkdirSync,rmSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {tmpdir} from 'node:os';
import {randomBytes} from 'node:crypto';
import {createServer} from 'node:http';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {createHost,mockUserCache} from './host.mjs';
import {checkEditorCatalog} from './catalog.mjs';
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
const catalog=loadCatalog().filter(t=>t.platform==='sun');
const bundled=(await import('../core.mjs')).coreCatalog().find(t=>t.name==='Macos');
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
  const removed=initial.find(t=>t.name==='光感玻璃');
  const old=await post('/sun/openTheme',{theme:removed.id});
  await post('/sun/deleteTheme',{theme:removed.id,version:old.version});

  browser=await chromium.launch({headless:true});
  for(const dock of [true,false]){
    const mode=dock?'dock':'standard';
    const context=await browser.newContext({viewport:{width:1440,height:940},reducedMotion:'reduce',colorScheme:dock?'light':'dark'});
    const page=await context.newPage();
    // Retain the paired-only path on hosts without dataNode.user.
    const account=!dock?{reads:0,writes:[]}:undefined;
    const userCache=await mockUserCache(page,host,account);
    context.on('weberror',e=>{errors.push(e.error().message);console.error(e.error())});
    page.setDefaultTimeout(8500);
    page.on('console',m=>{if(m.type()==='error' && !m.text().includes('status of 401'))console.warn(m.text())});
    await page.goto(host+'/'+mode);
    const button=name=>page.getByRole('button',{name,exact:true});
    if(process.env.STUDIO_SHELF_TEST==='1'){
      const {checkShelf}=await import('./studio-shelf.mjs');
      await checkShelf({page,context,origin,button,post,password,mode,dock,userCache,conf,tmp});
      await context.close();
      continue;
    }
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
      await narrow.locator('article').first().waitFor();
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
    await local.locator('article').first().waitFor();
    await resize(dock?137:-137);
    await resize(dock?-137:137,2);
    assert.equal(await page.locator('iframe').count(),0);
    await local.locator('.pieces img').first().evaluate(i=>i.decode());
    await button('应用 Macos').click();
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
    assert.equal(await local.locator('article').count(),7);
    await button('预览 Macos').click();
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
    const checkCatalog=async()=>{
      await checkEditorCatalog(page,origin,post,join(tmp,'studio/sunpanel.db'),userCache,account);
      assert.equal(writes,0);
    };
    const apply=async book=>{
      const action=book.locator('.apply[aria-label="应用主题"]');
      assert.equal(await action.getAttribute('aria-pressed'),'false');
      await action.click();
      await book.locator('.apply[aria-pressed="true"]').waitFor({timeout:30000});
      const buttons=picker.locator('#themes article .apply');
      assert.equal(await buttons.count(),await picker.locator('#themes article').count());
      assert.equal(await picker.locator('.apply[aria-pressed="false"]').count(),await buttons.count()-1);
      assert.equal(writes,0);
    };
    assert.equal(await picker.locator('#followNote,.apply-local').count(),0);
    await apply(card);
    const suggest=page.getByRole('region',{name:'匹配替代图标'});
    await button('查看与匹配').waitFor({timeout:20000});
    assert.equal((await button('查看与匹配').innerText()).trim(),'');
    assert.equal(await page.locator('aside').filter({hasText:'本机自动同步'}).count(),0);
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
    assert.ok(await skin.evaluateAll(icons=>icons.every(i=>getComputedStyle(i).backgroundImage.includes('.webp'))));
    assert.equal(writes,0);
    await local.locator('.back').click();
    await button('查看与匹配').click();
    await button('调整匹配').waitFor();
    await button('恢复原图').click();
    await shown.nth(11).waitFor();
    await card.locator('.apply[aria-pressed="false"]').waitFor();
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
      await button('关闭主题面板').click();
      await checkCatalog(); // Paired, but no Studio theme currently applied.
      await button('选择图标主题').click();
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
      const theme=initial.find(t=>t.name==='Macos').id;
      const book=picker.locator('#themes article[data-theme="'+theme+'"]');
      const items=(await post('/sun/list',{})).items;
      const item=name=>items.find(i=>i.title===name).id;
      const pristine=(await post('/sun/openTheme',{theme})).icons;
      const replace=async (...names)=>{
        const saved=await post('/sun/openTheme',{theme});
        for(const [target,source] of names)saved.icons[item(target)]=source?saved.icons[item(source)]:pristine[item(target)];
        const rows=Object.fromEntries(Object.entries(saved.icons).map(([id,image])=>[id,{image}]));
        await post('/sun/editTheme',{theme,rows,name:saved.name,version:saved.version,style:saved.style,setLayout:1});
      };
      await book.locator('h2').click();
      const studioIcon=overview.locator('img[alt="Kimi"]');
      const original=await studioIcon.getAttribute('src');
      const emby=await overview.locator('img[alt="Emby"]').getAttribute('src');
      assert.notEqual(original,emby);
      await replace(['Kimi','Emby']);
      const frame=page.frames().find(f=>f.url().startsWith(origin+'/widget#'));
      await Promise.all([
        page.waitForResponse(r=>r.url()===origin+'/picker/list'),
        frame.evaluate(()=>window.dispatchEvent(new Event('focus')))
      ]);
      // Kimi now points at Emby's picture, even though Kimi exists in the ZIP.
      await frame.waitForFunction(src=>document.querySelector('dialog.overview img[alt="Kimi"]')?.src===src,emby);
      await back.click();
      // One application should pick up revisions and new services together.
      const custom='Fixture Hub';
      const source=await post('/sun/openTheme',{theme});
      const data=Buffer.alloc(256*256*4);
      for(let y=8;y<248;y++)data.fill(Buffer.from([24,156,202,255]),4*(y*256+8),4*(y*256+248));
      const png='data:image/png;base64,'+PNG.sync.write({width:256,height:256,data}).toString('base64');
      const {image}=await post('/sun/stageIcon',{png});
      const extra=new DatabaseSync(join(tmp,'studio/sunpanel.db'));
      try{
        extra.exec('PRAGMA busy_timeout=8000; BEGIN IMMEDIATE');
        const added=extra.prepare("INSERT INTO items(title,ref,image) VALUES(?,'custom:fixture-hub',?) RETURNING id,title").get(custom,image);
        items.push(added);
        extra.prepare('UPDATE themes SET icons=? WHERE id=?').run(JSON.stringify({...source.icons,[added.id]:image}),theme);
        extra.exec('COMMIT');
      }finally{extra.close()}
      const title=page.locator('#unmatched .item-card-title');
      await title.evaluate((el,name)=>el.textContent=name,custom);
      await book.locator('.apply').focus();
      await replace(['Kimi','Lucky'],['Emby','Lucky']);
      const standard=catalog.find(t=>t.id==='sun-macos');
      const bundledFile=key=>'/icons/'+standard.icons.find(i=>i.key===key).small+'.webp';
      const embyFile=bundledFile('emby'),luckyFile=bundledFile('lucky');
      // A native card can explicitly select a different picture for the same key.
      const [alt]=JSON.parse(readFileSync('alternatives.json'))[standard.id].emby;
      const selected='data:image/webp;base64,'+readFileSync('alternatives/'+alt+'.webp').toString('base64')+
        '#icon-themes='+standard.id+'&key=emby&alt='+alt;
      await page.locator('#valid').evaluate((card,src)=>{
        const copy=card.cloneNode(true),image=new Image();
        copy.id='picked-alternate';
        image.src=src;
        copy.querySelector('.item-icon').replaceChildren(image);
        card.after(copy);
        return image.decode();
      },selected);
      const checkUnchanged=async()=>{
        const alternate=page.locator('#picked-alternate .item-icon');
        assert.equal(await alternate.evaluate(el=>getComputedStyle(el).backgroundImage),'none');
        assert.equal(await alternate.locator('img').getAttribute('src'),selected);
        assert.ok(await page.locator('#wide .item-icon').evaluate((el,file)=>getComputedStyle(el).backgroundImage.includes(file),luckyFile));
      };
      // Prove that even a stalled Studio cannot delay the bundled skin.
      const release=Promise.withResolvers(),held=Promise.withResolvers();
      const listURL=origin+'/picker/list';
      const hold=async route=>{held.resolve();await release.promise;await route.continue()};
      await page.route(listURL,hold);
      await page.evaluate(()=>window.addEventListener('message',e=>{
        if(e.data?.type==='picker-base')window.baseAt=performance.now();
      }));
      const done=apply(book);
      try{
        await Promise.race([held.promise,done]);
        await page.waitForFunction(file=>window.baseAt && getComputedStyle(document.querySelector('#valid .item-icon')).backgroundImage.includes(file),embyFile,{timeout:3000});
        const elapsed=await page.evaluate(()=>Math.round(performance.now()-window.baseAt));
        console.log('PASS bundled WebP before blocked Studio response, observed after',elapsed,'ms');
        assert.equal(await page.locator('#unmatched .item-icon').evaluate(i=>getComputedStyle(i).backgroundImage),'none');
      }finally{release.resolve();await done;await page.unroute(listURL,hold)}
      await shot('minimal-apply');
      await book.locator('h2').click();
      await overview.getByLabel('搜索图标').fill(custom);
      await overview.locator('figure:visible img[alt="Fixture Hub"]').waitFor();
      assert.equal(await overview.locator('figure:visible').count(),1);
      await back.click();
      const waitForArt=(id,src)=>page.waitForFunction(({id,src})=>
        getComputedStyle(document.querySelector('#'+id+' .item-icon')).backgroundImage.includes(src),{id,src},{timeout:30000});
      await waitForArt('unmatched',png);
      await checkUnchanged();
      assert.equal(await page.locator('aside').filter({hasText:'本机自动同步'}).count(),0);
      // No open palette, no explicit reapply and no writes to Sun-Panel.
      // This variant is opened inside the platform's window; the host
      // closes it by unmounting the page component.
      await page.locator('.wrapper').evaluate(el=>el.remove());
      const saved=userCache.get('builtin-theme-v1');
      assert.equal(saved.kind,'studio');
      assert.match(saved.follow.id,/^[a-f0-9]{32}$/);
      assert.equal(saved.follow.base,standard.id);
      const extraIcon=snapshot=>snapshot.payload.items.find(i=>i.name===custom).src;
      // Only two of the 48 packaged projects were revised. Other packaged
      // entries still come from local WebP files, even after the transfer.
      const checkKeys=snapshot=>{
        assert.deepEqual(snapshot.keys.filter(k=>bundled.icons.some(i=>i.key===k)).sort(),['emby','kimi']);
        assert.deepEqual([...snapshot.revised].sort(),['emby','kimi']);
      };
      checkKeys(saved);
      const revisedArt=saved.payload.items[saved.keys.indexOf('emby')].src;
      assert.match(revisedArt,/^data:image\/png;base64,/);
      await waitForArt('valid',revisedArt);
      const firstExtra=extraIcon(saved);
      assert.match(firstExtra,/^data:image\/png;base64,/);
      const displayed=async()=>page.locator('#unmatched .item-icon').evaluate(el=>getComputedStyle(el).backgroundImage);
      assert.ok((await displayed()).includes(firstExtra));
      assert.equal('handle' in saved,false);
      await checkCatalog(); // The editor must not change the active follow grant.
      const comeBack=()=>page.evaluate(()=>{
        window.dispatchEvent(new Event('blur'));
        window.dispatchEvent(new Event('focus'));
      });
      const synced=()=>page.waitForResponse(r=>r.url()===origin+'/picker/sync');
      const [check]=await Promise.all([synced(),comeBack()]);
      assert.deepEqual(Object.keys(await check.json()),['write']);
      // Move the new project's PNG to a pre-existing key. Both must update
      // on the dashboard without the palette, even after a native edit.
      await replace(['Emby',custom],[custom,'Kimi']);
      await comeBack();
      await waitForArt('valid',firstExtra);
      await waitForArt('unmatched',revisedArt);
      await checkUnchanged();
      const refreshed=userCache.get('builtin-theme-v1');
      assert.equal(refreshed.follow.id,saved.follow.id);
      checkKeys(refreshed);
      assert.ok((await displayed()).includes(extraIcon(refreshed)));
      assert.equal(await title.innerText(),custom);
      assert.equal(writes,0);
      // An older release saved this exact theme revision but dropped
      // changed defaults. Upgrade in a fresh tab with the same pairing.
      const upgrade=await context.newPage();
      try{
        const cache=await mockUserCache(upgrade,host);
        for(const [key,value] of userCache)cache.set(key,value);
        const {revised,keys,payload,...legacy}=refreshed;
        const keep=(_,i)=>!revised.includes(keys[i]);
        cache.set('builtin-theme-v1',{...legacy,keys:keys.filter(keep),payload:{...payload,items:payload.items.filter(keep)}});
        const restored=()=>upgrade.waitForFunction(src=>
          getComputedStyle(document.querySelector('#valid .item-icon')).backgroundImage.includes(src),firstExtra,{timeout:30000});
        await upgrade.goto(host+'/standard');
        await restored();
        const migrated=cache.get('builtin-theme-v1');
        assert.deepEqual(migrated.follow,refreshed.follow);
        assert.equal(migrated.payload.revision,payload.revision);
        assert.deepEqual(migrated.revised,revised);
        checkKeys(migrated);
        // The repaired snapshot can paint before the next sync replies.
        await upgrade.route(origin+'/picker/sync',route=>route.fulfill({json:{write:0}}));
        await upgrade.reload();
        await restored();
      }finally{await upgrade.close()}
      console.log('PASS migrated same-revision snapshot and restored cached edits');
      // Reverting both edited keys removes the cached overrides. Original
      // WebP files become active without disconnecting the Studio.
      await replace([custom,'Lucky'],['Kimi'],['Emby']);
      await comeBack();
      await waitForArt('valid',embyFile);
      await checkUnchanged();
      const restored=userCache.get('builtin-theme-v1');
      assert.equal(restored.follow.id,saved.follow.id);
      assert.ok(!restored.keys.includes('emby') && !restored.keys.includes('kimi'));
      await page.locator('#picked-alternate').evaluate(el=>el.remove());
      console.log('PASS paired Studio revisions, cached reapply, preserved alternate and default restoration');
      await button('选择图标主题').click();
      await book.locator('img[alt="Lucky"]').waitFor();
      await button('查看与匹配').click();
      await button('恢复原图').click();
      const lucky=await book.locator('img[alt="Lucky"]').getAttribute('src');
      assert.notEqual(lucky,emby);
      assert.equal(await book.locator('img[alt="Emby"]').getAttribute('src'),emby);
      await book.locator('h2').click();
      assert.equal(await overview.locator('img[alt="Emby"]').getAttribute('src'),emby);
      assert.equal(await studioIcon.getAttribute('src'),original);
      assert.equal(await overview.locator('img[alt="Fixture Hub"]').getAttribute('src'),lucky);
      await back.click();
      await title.evaluate(el=>el.textContent='unmatched');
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
      await apply(card);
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
        legacy.exec(`PRAGMA busy_timeout=8000;
          INSERT OR REPLACE INTO theme_small_cache SELECT master,small FROM shape_smalls;
          DELETE FROM shape_smalls;
          DELETE FROM icon_masters;
          UPDATE themes SET editor=json_set(editor,'$.setLayout',0)`);
      }finally{legacy.close()}
      assert.equal(writes,0);
      // A legacy host embeds the same paired Studio frame but never announces
      // picker-supports-local. Only that host can trigger the server write.
      const legacyHost=await context.newPage();
      try{
        const src=await page.locator('iframe[src*="/widget#"]').getAttribute('src');
        // Start at the real loopback host. A synthetic top-level navigation
        // can block its loopback subframe under Chromium's local network checks.
        await legacyHost.goto(host+'/standard');
        await legacyHost.setContent('<!doctype html><iframe width="820" height="600"></iframe>');
        await legacyHost.locator('iframe').evaluate((frame,url)=>frame.src=url,src);
        const legacyCard=legacyHost.frameLocator('iframe').locator('#themes article[data-theme="'+id+'"]');
        await legacyCard.locator('.apply[aria-pressed="false"]').waitFor({timeout:8500});
        const [response]=await Promise.all([
          legacyHost.waitForResponse(r=>r.url()===origin+'/picker/apply'),
          legacyCard.getByRole('button',{name:'应用主题',exact:true}).click()
        ]);
        assert.ok(response.ok(),await response.text());
        assert.equal((await response.json()).applied,1);
      }finally{await legacyHost.close()}
      assert.equal(writes,0);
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
