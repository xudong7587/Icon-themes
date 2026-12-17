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
import {createHash,randomBytes} from 'node:crypto';
import {setTimeout as wait} from 'node:timers/promises';
import {loadCatalog} from '../scripts/catalog.mjs';

const bundled=loadCatalog().filter(t=>t.platform==='sun'&&t.builtin);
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
const nasRoot=join(dir,'mounted-nas');
mkdirSync(nasRoot);
const app=spawn(process.execPath,['--import','./tests/empty-market.mjs','app.mjs'],{env:{PORT:port,LISTEN_HOST:bind,DATA_DIR:dir,PUBLIC_ORIGIN:origin,SUN_CONF:panel,NAS_ROOT:nasRoot,MARKET_REPO:'fixture/market',STUDIO_CLOUD_URL:''},stdio:'inherit'});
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
  let dismissDialog=null;
  page.on('dialog',d=>d.message()===dismissDialog?d.dismiss():d.accept());
  page.on('request',r=>{if(r.url().startsWith('http')&&new URL(r.url()).origin!==origin)errors.push('Unexpected outbound request')});
  assert.equal((await post('/sun/market')).status(),401);
  assert.equal((await post('/login',{},'https://example.com')).status(),403);
  // A new browser profile must be able to install the app before login.
  const brandLinks=()=>by('link[rel~="icon"],link[rel="apple-touch-icon"],link[rel="manifest"]').evaluateAll(
    links=>links.map(el=>[el.rel,el.getAttribute('href')]));
  const guest=await page.goto(origin);
  assert.equal(guest.headers()['cache-control'],'no-store');
  const revision=createHash('sha256').update(readFileSync('public/studio-icon.svg')).digest('hex').slice(0,12);
  const iconUrl=path=>path+'?v='+revision;
  const links=await brandLinks();
  assert.equal(await by('img.emblem').getAttribute('src'),iconUrl('/studio-icon.svg'));
  assert.deepEqual(links,[['icon',iconUrl('/favicon.ico')],['icon',iconUrl('/studio-icon.svg')],
    ['apple-touch-icon',iconUrl('/apple-touch-icon.png')],['manifest','/manifest.webmanifest']]);
  const manifestResponse=await page.request.get(origin+'/manifest.webmanifest');
  assert.equal(manifestResponse.headers()['content-type'],'application/manifest+json');
  const webApp=await manifestResponse.json();
  assert.equal(webApp.name,await page.title());
  assert.equal(webApp.start_url,'/');
  assert.equal(webApp.display,'standalone');
  assert.equal(webApp.id,'/');
  assert.equal(webApp.scope,'/');
  assert.deepEqual(webApp.icons.map(i=>[i.src,i.sizes,i.purpose||'any']),[
    [iconUrl('/studio-icon-192.png'),'192x192','any'],
    [iconUrl('/studio-icon-512.png'),'512x512','any'],
    [iconUrl('/studio-icon-maskable-512.png'),'512x512','maskable']
  ]);
  for(const [url,size] of [['/apple-touch-icon.png',180],['/favicon.ico'],['/studio-icon.svg'],
    ...webApp.icons.map(icon=>[icon.src,parseInt(icon.sizes,10)])]){
    assert.equal(new URL(url,origin).origin,origin);
    const response=await page.request.get(origin+url);
    assert.equal(response.status(),200);
    const pathname=new URL(url,origin).pathname;
    assert.deepEqual(await response.body(),readFileSync('public'+pathname));
    if(!url.includes('?'))assert.deepEqual(await (await page.request.get(origin+iconUrl(url))).body(),await response.body());
    assert.match(response.headers()['cache-control'],/max-age=[1-9]/);
    assert.match(response.headers()['content-type'],/^image\//);
    const dimensions=await page.evaluate(async src=>{
      const image=new Image();image.src=src;await image.decode();
      return [image.naturalWidth,image.naturalHeight];
    },url);
    if(size)assert.deepEqual(dimensions,[size,size]);
  }
  assert.equal((await page.request.get(origin+'/studio-icon-private.png')).status(),401);
  assert.equal((await page.request.get(origin+'/studio.js')).status(),401);
  await by('#password').fill(readFileSync(join(dir,'admin-password'),'utf8').trim());
  await button('登录工作室').click();
  await by('.tutorial-steps').waitFor();
  assert.deepEqual(await brandLinks(),links);
  assert.equal(await by('.wordmark img.emblem').getAttribute('src'),iconUrl('/studio-icon.svg'));
  await by('.theme-card').first().waitFor();
  await capture('guide');
  const guide=by('.contribution-guide');
  const summary=guide.locator('summary');
  assert.equal(await summary.innerText(),'参与 SunPanel 图标开发');
  assert.equal(await guide.evaluate(node=>node.open),false);
  await summary.press('Enter');
  assert.match(await guide.innerText(),/Gitea 对应 gitea[\s\S]*256 × 256[\s\S]*备选[\s\S]*48 个必备应用[\s\S]*theme\.json/);
  for(const [name,path] of [['投稿指南','CONTRIBUTING.md'],['提示词体系','docs/prompts.md']]){
    const link=guide.getByRole('link',{name});
    assert.equal(await link.getAttribute('href'),'https://github.com/xudong7587/Icon-themes/blob/main/'+path);
    assert.equal(await link.getAttribute('target'),'_blank');
    assert.equal(await link.getAttribute('rel'),'noopener noreferrer');
  }
  for(const width of [1440,390,320]){
    await page.setViewportSize({width,height:844});
    await guide.getByRole('link',{name:'提示词体系'}).scrollIntoViewIfNeeded();
    assert.ok(await by('#sheet,#content,.contribution-guide').evaluateAll(nodes=>nodes.every(n=>n.scrollWidth<=n.clientWidth)));
    await capture('contribute-'+width);
  }
  await summary.press('Space');
  assert.equal(await guide.evaluate(node=>node.open),false);
  await page.setViewportSize({width:1440,height:920});
  await page.keyboard.press('Escape');
  await page.reload();
  await by('.theme-card').first().waitFor();
  assert.equal(await by('dialog[open]').count(),0);
  assert.equal(await by('.theme-card').count(),bundled.length);
  await capture('gallery');
  const browseSearch=by('.theme-browse-tools input'),gallerySearch=by('#themeSearch');
  await gallerySearch.fill('Emby Server');
  await by('.theme-open').first().click();
  assert.equal(await browseSearch.inputValue(),'Emby Server');
  await button('放大 Emby').waitFor();
  await browseSearch.press('Escape');
  const titleInSheet=await by('#sheetTitle').innerText();
  const total=bundled.find(t=>t.name===titleInSheet).icons.length;
  assert.equal(await by('.theme-icons li').count(),total);
  assert.equal(await by('.theme-icons').getAttribute('data-mode'),'large');
  await by('.icon-zoom img').first().evaluate(img=>img.decode());
  assert.equal(await by('.icon-zoom img').first().evaluate(img=>img.naturalWidth),256);
  await capture('icons-large');
  await button('小图标').click();await button('显示图标名称').click();
  assert.equal(await by('.theme-icons').getAttribute('data-mode'),'small');
  await capture('icons-small');
  await browseSearch.fill('ＥＭＢＹ-Ｓｅｒｖｅｒ');
  await button('放大 Emby').waitFor();
  await browseSearch.fill('Emyb');await button('放大 Emby').waitFor();
  await browseSearch.fill('视频播放器');await button('放大 Emby').waitFor();
  const filtered=await by('.icon-zoom').count();
  assert.ok(filtered>=2&&filtered<total);
  await button('列表').click();
  assert.equal(await by('.theme-icons').getAttribute('data-mode'),'list');
  assert.match(await button('放大 Emby').innerText(),/视频播放器/);
  await capture('icons-list');
  await by('.icon-zoom').first().click();
  assert.equal(await by('.icon-viewer footer span').innerText(),'1 / '+filtered);
  await page.keyboard.press('ArrowRight');
  assert.equal(await by('.icon-viewer footer span').innerText(),'2 / '+filtered);
  await page.keyboard.press('Escape');
  for(const width of [390,320]){
    await page.setViewportSize({width,height:844});
    for(const mode of ['列表','大图标','小图标']){
      await button(mode).click();
      assert.equal(await browseSearch.inputValue(),'视频播放器');
      assert.ok(await by('#content,.theme-icons,.theme-browse-tools').evaluateAll(nodes=>nodes.every(n=>n.scrollWidth<=n.clientWidth)));
      if(width===390)await capture('icons-mobile-'+mode);
    }
  }
  await browseSearch.fill('no-match-unknown');
  await by('#sheet').getByRole('button',{name:'清除搜索'}).click();
  assert.equal(await by('.theme-icons li').count(),total);
  await by('#closeSheet').click();
  await page.setViewportSize({width:1440,height:920});
  await by('.theme-open').first().click();
  assert.equal(await by('.theme-icons').getAttribute('data-mode'),'small');
  assert.equal(await button('显示图标名称').getAttribute('aria-pressed'),'true');
  // A second session adds a drawing and replaces a preview. Keep the open
  // sheet, scroll, search and all unchanged image elements in this session.
  const studio=new DatabaseSync(join(dir,'sunpanel.db'));
  // The preview server can still be reading the same temporary database.
  studio.exec('PRAGMA busy_timeout=3000');
  let checks=0,folders=0;
  const traffic=req=>{
    if(req.url()===origin+'/sun/themeChanges')checks++;
    if(req.url()===origin+'/sun/folders')folders++;
  };
  const focus=()=>page.evaluate(()=>window.dispatchEvent(new Event('focus')));
  page.on('request',traffic);
  try{
    const original=studio.prepare('SELECT id,icons FROM themes WHERE name=?').get(titleInSheet);
    const icons=JSON.parse(original.icons),ids=Object.keys(icons);
    const update=studio.prepare('UPDATE themes SET icons=? WHERE id=?');
    const added=studio.prepare('INSERT INTO items(title,ref,image) VALUES(?,?,?) RETURNING id')
      .get('自动更新测试','custom:live-test',icons[ids.at(-1)]);
    icons[added.id]=icons[ids.at(-1)];
    icons[ids[0]]=icons[ids[1]];
    await button('列表').click();
    await browseSearch.fill('');
    await by('.theme-icons').evaluate(node=>{node.scrollTop=420});
    const scroll=await by('.theme-icons').evaluate(node=>node.scrollTop);
    assert.ok(scroll>0);
    const preview=by('.theme-card').first().locator('.theme-preview img');
    const oldSrc=await preview.first().getAttribute('src');
    const unchanged=await preview.nth(2).elementHandle();
    const tile=await by('.icon-zoom img').nth(5).elementHandle();
    update.run(JSON.stringify(icons),original.id);
    await page.waitForFunction(n=>document.querySelectorAll('.theme-icons li').length===n,total+1,{timeout:9500});
    assert.equal(await by('.theme-card .theme-meta p').first().innerText(),(total+1)+' 个图标');
    assert.notEqual(await preview.first().getAttribute('src'),oldSrc);
    assert.ok(await unchanged.evaluate(img=>img.isConnected));
    assert.ok(await tile.evaluate(img=>img.isConnected));
    assert.equal(await by('.theme-icons').evaluate(node=>node.scrollTop),scroll);
    assert.equal(await by('.theme-icons').getAttribute('data-mode'),'list');
    assert.equal(await gallerySearch.inputValue(),'Emby Server');
    await browseSearch.fill('自动更新测试');
    await button('放大 自动更新测试').waitFor();
    const [stable]=await Promise.all([page.waitForResponse(origin+'/sun/themeChanges'),focus()]);
    assert.equal((await stable.json()).changed,false);
    assert.equal(folders,1);
    await button('放大 自动更新测试').click();
    update.run(original.icons,original.id);
    studio.prepare('DELETE FROM items WHERE id=?').run(added.id);
    const paused=checks;
    await focus();
    await by('.icon-viewer[open]').waitFor();
    assert.equal(checks,paused);
    await button('关闭大图').click();
    await focus();
    await by('#sheet').getByText('没有匹配的图标',{exact:true}).waitFor();
    assert.equal(await browseSearch.inputValue(),'自动更新测试');
    assert.equal(await preview.first().getAttribute('src'),oldSrc);
    assert.equal(await by('.theme-card .theme-meta p').first().innerText(),total+' 个图标');
    assert.equal(folders,2);
  }finally{studio.close()}
  await by('#closeSheet').click();
  await by('#marketPage').click();
  await by('.market-item').first().waitFor();
  const leftGallery=checks;
  await focus();
  await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(resolve)));
  assert.equal(checks,leftGallery);
  page.off('request',traffic);
  await capture('market');
  assert.deepEqual(await by('.market-preview').evaluateAll(cards=>cards.map(c=>c.querySelectorAll('img').length)),Array(bundled.length).fill(4));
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
  // The author page groups approved themes from the same repository owner.
  // A second maintainer can share the display name without being merged.
  const size=page.viewportSize();
  await page.evaluate(async()=>{
    const root=document.createElement('section');root.id='creator-test';
    root.style.cssText='position:fixed;inset:0;overflow:auto;z-index:9999;background:var(--bg,#eee);padding:16px';document.body.append(root);
    const icons=[...document.querySelectorAll('.market-item:first-child img')].map((img,i)=>({src:img.src,name:'图标'+i,key:'item'+i,aliases:[]}));
    const make=(id,repo,slug,name)=>({community:true,name,slug,entries:icons,author:'拾光',category:'玻璃',
      creator:{id,name:'拾光',repo,url:'https://github.com/'+repo,bio:''}});
    const themes=[make('studio','Studio/icons','sun-islands','晴屿'),make('studio','Studio/frost','sun-winter','薄雾'),
      make('elsewhere','Elsewhere/blue','sun-blue','海蓝')];
    root.load=authorId=>window.mountMarket(root,{authorId,onOpen(){},request:async(op,data)=>{
      if(!data.slug)return {marketRepo:'fixture/market',themes};
      if(op==='install')return {id:85};
      if(data.profile)return {profile:{...themes.find(t=>t.slug===data.slug).creator,bio:'日常使用的图标与轻柔的光。'}};
      return data.preview?{samples:icons}:{entries:icons};
    }});
    await root.load();
  });
  const panelAuthor=by('#creator-test');
  try{
    const search=panelAuthor.getByRole('searchbox');
    await search.fill('晴屿');
    const first=panelAuthor.locator('.market-by').first();
    await first.click();
    await panelAuthor.getByText('日常使用的图标与轻柔的光。').waitFor();
    assert.equal(await panelAuthor.locator('.market-item:visible').count(),2);
    assert.equal(await panelAuthor.locator('.market-repos a').count(),2);
    assert.equal(await panelAuthor.locator('.market-by:visible').count(),0);
    assert.equal(await panelAuthor.locator('.market-repos a').first().getAttribute('href'),'https://github.com/Studio/icons');
    for(const width of [1440,390,320]){
      await page.setViewportSize({width,height:810});
      assert.equal(await panelAuthor.evaluate(n=>n.scrollWidth<=n.clientWidth),true);
      if(width!==320)await capture('studio-author-'+width);
    }
    await search.fill('薄雾');
    await panelAuthor.getByRole('button',{name:'预览市场主题 薄雾'}).click();
    await panelAuthor.locator('.market-detail .market-cta').click();
    await panelAuthor.locator('.market-detail [data-added]').waitFor();
    await panelAuthor.getByText('返回作者页',{exact:false}).click();
    assert.equal(await search.inputValue(),'薄雾');
    await panelAuthor.getByText('返回市场',{exact:false}).click();
    assert.equal(await search.inputValue(),'晴屿');
    assert.ok(await first.evaluate(n=>n===document.activeElement));
    await panelAuthor.evaluate(r=>r.load('Elsewhere'));
    assert.equal(await panelAuthor.locator('.market-item:visible').count(),1);
    assert.equal(await panelAuthor.locator('.market-item:visible h3').innerText(),'海蓝');
  }finally{await panelAuthor.evaluate(n=>n.remove());await page.setViewportSize(size)}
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
  assert.equal(await by('.market-item:visible').count(),bundled.length);
  await search.fill('Emby Server');
  assert.equal(await by('.market-item:visible').count(),bundled.length);
  await button('玻璃').click();
  assert.equal(await by('.market-item:visible').count(),2);
  await by('.market-preview:visible').first().click();
  const glassName=await by('.market-detail h2').innerText();
  const glassCount=bundled.find(t=>t.name===glassName).icons.length;
  assert.equal(await by('.market-icons figure').count(),glassCount);
  assert.equal(await by('.market-detail .market-count').innerText(),'Sunny · 玻璃 · '+glassCount+' 个图标');
  await page.keyboard.press('Escape');
  assert.equal(await search.inputValue(),'Emby Server');
  await search.fill('no-results-here');await button('清除筛选').click();
  await by('.market-cta').first().click();
  await by('.theme-icons').waitFor();await by('#closeSheet').click();
  await by('.theme-card').first().getByRole('button',{name:/删除/}).click();
  await by('.theme-card').nth(bundled.length-1).waitFor({state:'detached'});
  await by('#marketPage').click();
  const install=by('.market-cta:not([data-added])');
  await install.click();
  await install.waitFor({state:'detached'});
  assert.equal(await by('.market-cta[data-added]').count(),bundled.length);
  await by('#gallery').click();await by('#targetNas').click();
  await by('.theme-card').first().waitFor();
  assert.equal(await by('.theme-card').count(),5);
  await by('.theme-open').first().click();
  await browseSearch.fill('音乐播放器');await button('放大 com.ugreen.music').waitFor();
  await by('#closeSheet').click();
  assert.equal((await post('/nas/market')).status(),400);
  await by('#targetSun').click();
  await by('#generatePage').click();await by('.sun-row').first().waitFor();
  assert.equal(await by('#wholeMode').getAttribute('aria-pressed'),'true');
  await capture('whole');
  // Library presets are independent from the current editor text and the themes.
  {
    const editor=by('#studioStylePrompt'),prior=await editor.inputValue();
    const match=title=>by('.style-options').getByRole('button',{name:title,exact:true});
    const storeStyle=async name=>{
      await button('存为预设').click();
      await page.getByLabel('预设名称',{exact:true}).fill(name);
      await button('保存预设').click();
      await by('#sheet').waitFor({state:'hidden'});
    };
    await by('.style-switch').click();await button('从主题取用').click();
    assert.equal(await by('.style-delete').count(),0);
    const thumb=match('iOS4').locator('img');
    await thumb.evaluate(image=>image.decode());
    const expected='/sun-asset/'+bundled.find(t=>t.name==='iOS4').icons.find(i=>i.key==='icon-themes').small;
    assert.equal(await thumb.getAttribute('src'),expected);
    await match('iOS4').click();await by('#sheet').waitFor({state:'hidden'});
    const style=await editor.inputValue();
    await storeStyle('磨砂预设');
    await editor.fill('测试自定义风格');
    await storeStyle('风格库测试');
    await by('.style-switch').click();
    assert.equal(await match('磨砂预设').locator('img').getAttribute('src'),expected);
    assert.equal(await match('风格库测试').locator('img').evaluate(img=>new URL(img.src).pathname),'/studio-icon.svg');
    const remove=match('删除预设 风格库测试');
    for(const width of [1440,390,320]){
      await page.setViewportSize({width,height:850});
      assert.ok(await by('#content,.style-options,.style-preset').evaluateAll(nodes=>nodes.every(n=>n.scrollWidth<=n.clientWidth)));
      await capture('style-library-'+width);
    }
    dismissDialog='删除预设「风格库测试」？';
    await remove.click();
    dismissDialog=null;
    assert.equal(await remove.isVisible(),true);
    // A preset changed in a different session must survive a stale delete.
    const replacement={name:'风格库测试',style:'来自另一个标签页'};
    assert.ok((await post('/sun/savePreset',replacement)).ok());
    await remove.click();
    await by('.style-feedback').getByText(/预设已更新或删除/).waitFor();
    assert.equal(await remove.isEnabled(),true);
    assert.equal((await (await post('/sun/list')).json()).presets.find(p=>p.name===replacement.name).style,replacement.style);
    assert.ok((await post('/sun/savePreset',{name:replacement.name,style:'测试自定义风格'})).ok());
    await remove.click();await remove.waitFor({state:'detached'});
    assert.equal(await editor.inputValue(),'测试自定义风格');
    assert.equal(await by('.style-switch strong').innerText(),'自定义风格');
    await match('磨砂预设').press('Enter');await by('#sheet').waitFor({state:'hidden'});
    assert.equal(await editor.inputValue(),style);
    await by('.style-switch').click();
    await match('删除预设 磨砂预设').press('Enter');
    await by('.style-options .muted').waitFor();
    assert.deepEqual((await (await post('/sun/list')).json()).presets,[]);
    await by('#closeSheet').click();
    assert.equal(await editor.inputValue(),style);
    await editor.fill(prior);
    await page.setViewportSize({width:1440,height:920});
  }
  const reference=by('.theme-manager'),target=by('.sun-row').filter({has:page.getByText('Emby',{exact:true})});
  const referencePreview=target.locator('.sun-identity img');
  const appliedSrc=await referencePreview.getAttribute('src');
  const artFor=name=>'/sun-asset/'+bundled.find(t=>t.name===name).icons.find(i=>i.key==='emby').master;
  assert.match(await reference.innerText(),/主题参考.*项目原标/s);
  await reference.locator('summary').press('Enter');
  assert.deepEqual(await reference.getByRole('button').allTextContents(),['参考本套主题']);
  await target.getByRole('button',{name:'沿用当前'}).click();
  await target.getByRole('switch').click();
  await target.getByAltText('项目原标 参考图').waitFor();
  assert.equal(await referencePreview.getAttribute('src'),artFor('项目原标'));
  const [themeId]=await reference.getByRole('combobox').selectOption({label:'iOS4'});
  assert.equal(await referencePreview.getAttribute('src'),artFor('项目原标'));
  await button('参考本套主题').click();
  await target.getByAltText('iOS4 参考图').waitFor();
  assert.equal(await referencePreview.getAttribute('src'),artFor('iOS4'));
  assert.equal(await target.locator('.sun-picks [aria-pressed=true] img').getAttribute('src'),appliedSrc);
  await by('.extra-actions summary').click();
  await button('保存当前主题').waitFor();
  await page.keyboard.press('Escape');
  for(const width of [1440,1200,1199,961,960,835,390,320]){
    await page.setViewportSize({width,height:900});
    await reference.scrollIntoViewIfNeeded();
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),width);
    assert.equal(await reference.getByRole('combobox').inputValue(),themeId);
    if([1440,390,320].includes(width))await capture('theme-reference-'+width);
  }
  await page.setViewportSize({width:1440,height:920});
  // This instance has no API key. Verify the request without contacting an image service.
  const [generated]=await Promise.all([page.waitForRequest(origin+'/sun/generate'),target.getByRole('button',{name:'生成',exact:true}).click()]);
  assert.equal(generated.postDataJSON().referenceTheme,Number(themeId));
  assert.equal('/sun-asset/'+generated.postDataJSON().referenceImage,artFor('iOS4'));
  await target.getByText(/填写图片 API Key/).waitFor();
  await target.getByRole('switch').click();
  await target.getByAltText('当前图标').waitFor();
  assert.equal(await referencePreview.getAttribute('src'),appliedSrc);
  await by('#matchMode').click();await by('.match-option').first().waitFor();
  await capture('match');
  await by('#preferences').click();
  await button('绿联 NAS').click();
  const directory=by('.settings-pane:visible input[role=switch]');
  assert.equal(await directory.isChecked(),false);
  assert.equal(await directory.isEnabled(),true);
  await button('SunPanel').click();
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
  assert.equal(await by('.match-option input:checked').count(),bundled.filter(t=>t.id!=='sun-original').length);
  const originals=page.getByRole('checkbox',{name:'项目原标',exact:true});
  assert.ok(await originals.isEnabled());
  assert.equal(await originals.isChecked(),false);
  await by('#gallery').click();await by('.apply-theme').first().click();
  await page.getByText(/已应用 · 1 个图标/).waitFor();
  const cards=db.prepare('SELECT only_name,card_data FROM item_card ORDER BY id').all();
  assert.ok(cards.every(c=>c.only_name===''));
  const art=cards.map(c=>JSON.parse(c.card_data).icon.src);
  assert.match(art[0],/^\/uploads\/sunny-icons\/[a-f0-9]{64}\.png#icon-themes-write=\d{13}$/);
  assert.deepEqual(art.slice(1),['old','old','old']);
  assert.equal(readFileSync(join(panel,art[0].split('#')[0])).readUInt32BE(16),256);
  // A native image selection overrides an existing title binding on this card
  // alone, even after writing a different image back to the Sun-Panel database.
  const prior=JSON.parse(cards[1].card_data);
  prior.icon={type:2,src:'data:image/webp;base64,AA==#icon-themes=sun-ios4&key=lucky'};
  db.prepare('UPDATE item_card SET card_data=? WHERE id=2').run(JSON.stringify(prior));
  const installed=(await (await post('/sun/list')).json()).themes;
  let previous=Number(art[0].split('=')[1]);
  for (const name of ['Macos','项目原标','iOS4','iOS4']) {
    const expected=bundled.find(t=>t.name===name).icons.find(i=>i.key==='lucky').small;
    const response=await post('/sun/applyTheme',{theme:installed.find(t=>t.name===name).id});
    assert.equal(response.status(),200);
    const saved=db.prepare('SELECT card_data FROM item_card ORDER BY id').all().map(c=>JSON.parse(c.card_data).icon.src);
    const write=Number(saved[0].split('=')[1]);
    assert.ok(write>previous);
    previous=write;
    assert.equal(saved[1],'/uploads/sunny-icons/'+expected+'.png#icon-themes-write='+write+'&key=lucky');
    assert.deepEqual(saved.slice(2),['old','old']);
  }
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
  console.log('Chromium OK: login, guide, theme views, live updates, fuzzy search, market, restore, alias, coverage, apply isolation, 7 widths, appearance and forced colors');
}finally{
  await browser?.close();
  const exited=once(app,'exit');
  if(app.exitCode===null){app.kill();await exited}
  db.close();rmSync(dir,{recursive:true,force:true});
}
