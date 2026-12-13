// Run against an isolated Studio with a disposable V2 database. Never contact
// a live SunPanel instance or the image provider.
import {chromium} from 'playwright';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {mkdtempSync,rmSync,mkdirSync,readFileSync,realpathSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {createServer} from 'node:net';
import {once} from 'node:events';
import {spawn} from 'node:child_process';
import {randomBytes} from 'node:crypto';
import {setTimeout as wait} from 'node:timers/promises';

const dir=mkdtempSync(join(realpathSync(tmpdir()),'sunny-ui-test-'));
const bind='127.0.0.1', portServer=createServer().listen(0,bind);
await once(portServer,'listening');
const {port}=portServer.address(), origin='http://'+bind+':'+port;
await new Promise(resolve=>portServer.close(resolve));
const panel=join(dir,'panel'),secret=randomBytes(15).toString('hex');
mkdirSync(join(panel,'database'),{recursive:true});
mkdirSync(join(panel,'uploads/sunny-icons'),{recursive:true});
const db=new DatabaseSync(join(panel,'database/database.db'));
db.exec(`CREATE TABLE open_api_token(token TEXT,user_id INTEGER,deleted_at TEXT);
 CREATE TABLE item_card(id INTEGER PRIMARY KEY,user_id INTEGER,micro_app_id TEXT,title TEXT,only_name TEXT,card_data TEXT,deleted_at TEXT,updated_at TEXT);`);
db.prepare('INSERT INTO open_api_token VALUES(?,1,NULL)').run(secret);
const insert=db.prepare('INSERT INTO item_card VALUES(?,?,?,?,?,?,NULL,NULL)');
for(const [id,title,owner,kind] of [[1,'Emby Server',1,'0'],[2,'新工具',1,'0'],[3,'Lucky',2,'0'],[4,'知乎',1,'app']]){
  insert.run(id,owner,kind,title,'',JSON.stringify({url:'https://example.com/'+id,icon:{type:1,src:'old'}}));
}
const app=spawn(process.execPath,['--import','./tests/empty-market.mjs','app.mjs'],{env:{PORT:port,LISTEN_HOST:bind,DATA_DIR:dir,PUBLIC_ORIGIN:origin,SUN_CONF:panel,NAS_ROOT:join(dir,'no-mount'),MARKET_REPO:'fixture/market'},stdio:'inherit'});
const errors=[];
let browser;
const out=process.env.STUDIO_SCREENSHOTS;
if(out)mkdirSync(out,{recursive:true});
try{
  for(let i=0;i<100;i++){
    if((await fetch(origin+'/health').catch(()=>null))?.ok)break;
    await wait(100);
  }
  browser=await chromium.launch();
  const page=await browser.newPage({viewport:{width:1440,height:920},reducedMotion:'reduce',locale:'zh-CN'});
  page.setDefaultTimeout(6000);
  const by=q=>page.locator(q), button=name=>page.getByRole('button',{name,exact:true});
  const capture=async name=>{
    if(!out)return;
    await page.waitForTimeout(250);
    await page.screenshot({path:join(out,name+'.png')});
  };
  const post=(route,data={},source=origin)=>page.request.post(origin+route,{headers:{Origin:source},data});
  page.on('pageerror',e=>errors.push(e.message));
  page.on('dialog',d=>d.accept());
  page.on('request',r=>{if(r.url().startsWith('http')&&new URL(r.url()).origin!==origin)errors.push('Unexpected outbound request')});
  assert.equal((await post('/sun/market')).status(),401);
  assert.equal((await post('/login',{},'https://example.com')).status(),403);
  await page.goto(origin);
  await by('#password').fill(readFileSync(join(dir,'admin-password'),'utf8').trim());
  await button('登录工作室').click();
  await by('.tutorial-steps').waitFor();
  await by('.theme-card').first().waitFor();
  await capture('guide');
  await page.keyboard.press('Escape');
  await page.reload();
  await by('.theme-card').first().waitFor();
  assert.equal(await by('dialog[open]').count(),0);
  assert.equal(await by('.theme-card').count(),6);
  await capture('gallery');
  await by('#marketPage').click();
  await by('.market-item').first().waitFor();
  await capture('market');
  assert.deepEqual(await by('.market-preview').evaluateAll(cards=>cards.map(c=>c.querySelectorAll('img').length)),Array(6).fill(4));
  assert.equal(await by('.market-info p').count(),0);
  // Keep the community card visible to the real IntersectionObserver, with no remote I/O.
  await page.evaluate(async()=>{
    const root=document.createElement('div');root.id='community-test';root.calls=[];
    root.style.cssText='position:fixed;inset:0;overflow:auto;z-index:9999';document.body.append(root);
    const entries=['Emby','Lucky','Plex','GitHub','Immich'].map(name=>({key:name.toLowerCase(),name,aliases:[]}));
    const icons=entries.map(entry=>({...entry,src:'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw=='}));
    let failOnce=true;
    await window.mountMarket(root,{request:async(op,data)=>{
      root.calls.push([op,data]);
      if(!data.slug)return {themes:[{slug:'sun-tide',name:'潮汐',author:'Alice',category:'玻璃',community:true,entries}]};
      if(op==='install')return {id:77};
      if(data.preview)return {samples:icons.slice(0,4)};
      if(failOnce){failOnce=false;throw Error('图稿校验失败')}
      return {entries:icons};
    }});
  });
  const remote=by('#community-test'),preview=remote.locator('.market-preview'),slug='sun-tide';
  try{
    await preview.locator('img').nth(3).waitFor();
    await remote.getByRole('searchbox').fill('Immich');
    assert.ok(await preview.isVisible());
    assert.equal(await preview.locator('img').count(),4);
    const initial=[['market',{}],['market',{slug,preview:true}]];
    assert.deepEqual(await remote.evaluate(root=>root.calls),initial);
    await preview.click();await remote.getByText('图稿校验失败').waitFor();
    assert.ok(await preview.isEnabled() && await preview.isVisible());
    await preview.click();await remote.locator('.market-icons').getByText('Immich').waitFor();
    assert.equal(await remote.locator('.market-icons figure').count(),5);
    await remote.locator('.market-detail .market-cta').click();
    await remote.locator('.market-detail [data-added]').waitFor();
    assert.deepEqual(await remote.evaluate(root=>root.calls),[...initial,['market',{slug}],['market',{slug}],['install',{slug}]]);
  }finally{await remote.evaluate(root=>root.remove())}
  assert.equal(await page.evaluate(async()=>{
    for(const [marketRepo,paired] of [['',false],['../escape',false],['fixture/market',true]]){
      const root=document.createElement('div');
      await window.mountMarket(root,{request:async()=>({marketRepo,themes:[]}),onOpen:()=>{},onInstalled:paired?()=>{}:undefined});
      if(root.querySelector('.market-toggle'))return false;
    }
    return true;
  }),true);
  const toggle=button('投稿主题'),manifest=page.getByLabel('公开主题清单链接');
  const next=by('.market-submit a'),rev='ab02'.repeat(10);
  const url='https://github.com/alice/my.theme/blob/'+rev+'/themes/sun_tide-1/theme.json';
  const raw='https://raw.githubusercontent.com/alice/my.theme/'+rev+'/theme.json';
  const official=await page.evaluate(async value=>{
    const root=document.createElement('div');
    await window.mountMarket(root,{request:async()=>({marketRepo:'xudong7587/Icon-themes',themes:[]}),onOpen:()=>{}});
    root.querySelector('.market-toggle').click();
    const input=root.querySelector('.market-submit input');
    input.value=value;
    input.dispatchEvent(new Event('input'));
    return root.querySelector('.market-submit a').href;
  },url);
  const issue=new URL(official);
  assert.equal(issue.origin+issue.pathname,'https://github.com/xudong7587/Icon-themes/issues/new');
  assert.equal(issue.searchParams.get('body'),'@xudong7587 请审核这份 SunPanel 主题清单。\n\n'+url);
  await toggle.click();
  assert.ok(await manifest.evaluate(el=>el===document.activeElement));
  assert.equal(await next.getAttribute('href'),null);
  for(const value of [url,raw]){
    await manifest.fill(value);
    const link=new URL(await next.getAttribute('href'));
    assert.equal(link.origin+link.pathname,'https://github.com/fixture/market/issues/new');
    assert.deepEqual([...link.searchParams.keys()],['title','body']);
    assert.equal(link.searchParams.get('title'),'[主题投稿] alice/my.theme');
    assert.equal(link.searchParams.get('body'),'请审核这份 SunPanel 主题清单。\n\n'+value);
    assert.match(await by('.market-submit').innerText(),/尚未发送/);
    assert.ok((await next.getAttribute('rel')).includes('noreferrer'));
  }
  for(const bad of [url+'?token=private',raw+'#frag',raw.replace('https:','http:'),url.replace('github.com','github.com.evil.invalid'),
    url.replace('github.com','user@github.com'),url.replace(rev,'main'),url.replace(rev,rev.toUpperCase()),url.replace('themes/','../'),
    raw.replace('/theme.json','/a/b/c/d/e/f/theme.json'),raw.replace('/theme.json','/%2e%2e/theme.json'),raw.replace(rev,'blob/'+rev),
    url.replace('/blob/','/'),url.replace('theme.json','image.png')]){
    await manifest.fill(bad);
    assert.equal(await next.getAttribute('href'),null);
    assert.equal(await manifest.getAttribute('aria-invalid'),'true');
  }
  await manifest.fill(url);
  await capture('market-submit');
  await manifest.press('Escape');
  assert.ok(await toggle.evaluate(el=>el===document.activeElement));
  const search=by('.market-search input');
  await search.fill('Sunny');
  assert.equal(await by('.market-item:visible').count(),6);
  await search.fill('Emby Server');
  assert.equal(await by('.market-item:visible').count(),6);
  await button('玻璃').click();
  assert.equal(await by('.market-item:visible').count(),2);
  await by('.market-preview:visible').first().click();
  assert.equal(await by('.market-icons figure').count(),67);
  assert.match(await by('.market-detail .market-count').innerText(),/Sunny · 玻璃 · 67 个图标/);
  await page.keyboard.press('Escape');
  assert.equal(await search.inputValue(),'Emby Server');
  await search.fill('no-results-here');await button('清除筛选').click();
  await by('.market-cta').first().click();
  await by('.theme-icons').waitFor();await by('#closeSheet').click();
  await by('.theme-card').first().getByRole('button',{name:/删除/}).click();
  await by('.theme-card').nth(5).waitFor({state:'detached'});
  await by('#marketPage').click();
  const install=by('.market-cta:not([data-added])');
  await install.click();
  await install.waitFor({state:'detached'});
  assert.equal(await by('.market-cta[data-added]').count(),6);
  await by('#gallery').click();await by('#targetNas').click();
  await by('.theme-card').first().waitFor();
  assert.equal(await by('.theme-card').count(),5);
  assert.equal((await post('/nas/market')).status(),400);
  await by('#targetSun').click();
  await by('#generatePage').click();await by('.sun-row').first().waitFor();
  assert.equal(await by('#wholeMode').getAttribute('aria-pressed'),'true');
  await capture('whole');
  await by('#matchMode').click();await by('.match-option').first().waitFor();
  await capture('match');
  await by('#preferences').click();await button('SunPanel').click();
  await by('.settings-pane:visible input[type=url]').fill('https://panel.example.org');
  await by('.settings-pane:visible input[type=password]').fill(secret);
  await button('保存连接').click();
  await page.getByText('连接设置已保存',{exact:true}).waitFor();
  await button('刷新应用列表').click();
  await page.getByText(/已同步 2 个应用/).waitFor();
  await by('#gallery').click();await button('去匹配').click();
  const title=by('.match-inputs input:not([type=file],[type=checkbox])');
  await by('.match-option').first().waitFor();
  assert.equal(await title.inputValue(),'新工具');
  assert.equal(await by('.match-option input:checked').count(),6);
  await by('#gallery').click();await by('.apply-theme').first().click();
  await page.getByText(/已应用 · 1 个图标/).waitFor();
  const cards=db.prepare('SELECT only_name,card_data FROM item_card ORDER BY id').all();
  assert.ok(cards.every(c=>c.only_name===''));
  const art=cards.map(c=>JSON.parse(c.card_data).icon.src);
  assert.match(art[0],/^\/uploads\/sunny-icons\/[a-f0-9]{64}\.png$/);
  assert.deepEqual(art.slice(1),['old','old','old']);
  assert.equal(readFileSync(join(panel,art[0])).readUInt32BE(16),256);
  await by('#marketPage').click();await by('.market-item').first().waitFor();
  await toggle.click();await manifest.fill(raw);
  for(const width of [1200,1199,961,960,835,390,320]){
    await page.setViewportSize({width,height:844});
    await page.waitForFunction(w=>document.querySelector('.primary-nav').classList.contains('sunny-dock-face')===(w<=960),width);
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),width);
    assert.equal(await manifest.inputValue(),raw);
    if(width===390){
      await capture('mobile-submit');await toggle.click();await capture('mobile-market');await toggle.click();
    }
  }
  await manifest.press('Escape');
  for(const [material,accent] of [['纸页档案','青瓷'],['亚麻织纹','晴蓝'],['液态玻璃','奶霜花园']]){
    await button('外观').click();
    await by('.mat-opt').filter({hasText:material}).click();
    await page.getByRole('radio',{name:accent,exact:true}).click();
    for(const mode of ['深色','浅色']){
      await button(mode).click();await button('关闭外观').click();
      await capture(material+mode);
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),320);
      await button('外观').click();
    }
    await button('关闭外观').click();
  }
  await button('外观').click();
  await page.getByLabel('卡片不透明度',{exact:true}).press('End');
  await button('主按钮微调').click();
  const dock=page.getByLabel('底栏不透明度',{exact:true});
  assert.equal(await dock.inputValue(),'0');
  await dock.press('End');await button('返回外观').click();
  await page.getByLabel('卡片不透明度',{exact:true}).press('Home');
  await button('主按钮微调').click();
  assert.equal(await dock.inputValue(),'100');
  await button('恢复默认').click();
  await button('关闭外观').click();
  await page.reload();
  await by('.theme-card').first().waitFor();
  assert.equal(await by('html').getAttribute('data-material'),'glass');
  await page.emulateMedia({forcedColors:'active'});
  await by('#marketPage').click();await by('.market-preview').first().click();
  await button('‹ 返回市场').click();
  assert.deepEqual(errors,[]);
  console.log('Chromium OK: login, guide, market, restore, alias, coverage, apply isolation, 7 widths, appearance and forced colors');
}finally{
  await browser?.close();
  const exited=once(app,'exit');
  if(app.exitCode===null){app.kill();await exited}
  db.close();rmSync(dir,{recursive:true,force:true});
}
