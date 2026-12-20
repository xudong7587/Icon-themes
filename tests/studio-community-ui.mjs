// Local Chromium + disposable cloud, two separate Studio identities and no
// outbound connections. Credentials and all submitted artwork are fixtures.
import {chromium} from 'playwright';
import {createMarket} from '../cloud/api.mjs';
import {createServer} from 'node:http';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {randomBytes} from 'node:crypto';
import {mkdtempSync,writeFileSync,readFileSync,rmSync,mkdirSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {setTimeout as wait} from 'node:timers/promises';
import assert from 'node:assert/strict';
import sharp from 'sharp';

const dir=mkdtempSync(join(tmpdir(),'community-ui-')),bind='127.0.0.1';
const ownerToken=randomBytes(32).toString('hex'),password=randomBytes(24).toString('hex');
const secret=join(dir,'owner-token');writeFileSync(secret,ownerToken,{mode:0o600});
const output=process.env.STUDIO_SCREENSHOTS;
if(output)mkdirSync(output,{recursive:true});
const routes=[],children=[],issues=[];
const cloud=createMarket({dataDir:join(dir,'cloud'),ownerToken,challenge:()=>({left:8,right:3,operator:'+'})});
const service=createServer((req,res)=>{routes.push(req.url);return cloud.handle(req,res)}).listen(0,bind);
await once(service,'listening');
const endpoint='http://'+bind+':'+service.address().port+'/api/v1';
let browser;
const btn=(root,name)=>root.getByRole('button',{name,exact:true});
async function start(id,username,tokenFile='',nasRoot=join(dir,'no-mount')){
 const reserve=createServer().listen(0,bind);await once(reserve,'listening');
 const port=String(reserve.address().port),root='http://'+bind+':'+port;
 await new Promise(resolve=>reserve.close(resolve));
 const folder=join(dir,id);
 const proc=spawn(process.execPath,['app.mjs'],{stdio:'inherit',env:{
  PORT:port,LISTEN_HOST:bind,DATA_DIR:folder,PUBLIC_ORIGIN:root,MARKET_REPO:'',
  STUDIO_CLOUD_URL:endpoint,STUDIO_USERNAME:username,STUDIO_ADMIN_PASSWORD:password,
  STUDIO_MARKET_TOKEN_FILE:tokenFile,NAS_ROOT:nasRoot,SUN_CONF:join(dir,'unmounted')
 }});
 children.push(proc);
 for(let i=0;i<160;i++){
  if((await fetch(root+'/health').catch(()=>null))?.ok)break;
  if(proc.exitCode!==null)throw Error('Studio closed before serving /health');
  await wait(125);
 }
 const page=await browser.newPage({viewport:{width:1440,height:900},locale:'zh-CN',reducedMotion:'reduce'});
 page.setDefaultTimeout(12000);
 page.on('pageerror',e=>issues.push(e.message));
 page.on('dialog',d=>d.accept(d.type()==='prompt'?'撤下测试':undefined));
 await page.route('**/*',route=>{
  if(!route.request().url().startsWith(root+'/')){issues.push('unexpected external URL');return route.abort()}
  return route.continue();
 });
 await page.addInitScript(()=>localStorage.setItem('studio-tutorial-v1','seen'));
 await page.goto(root);
 if(username){
  await page.fill('#username','WrongName');await page.fill('#password',password);
  await page.click('form button');await page.getByText('用户名或密码错误').waitFor();
  await page.fill('#username',username);
 }else assert.equal(await page.locator('#username').count(),0);
 await page.fill('#password',password);await page.click('form button');
 await page.locator('.theme-card').first().waitFor();
 return {page,folder,proc,root};
}
async function shot(page,name,width){
 await page.setViewportSize({width,height:width>800?900:804});
 await page.waitForTimeout(110);
 const overflow=await page.evaluate(()=>{
  const nodes=[document.documentElement,...document.querySelectorAll('.cloud-pane,.review-panel,#sheet[open],.market-view')];
  return nodes.filter(n=>n.scrollWidth>n.clientWidth+2).map(n=>[n.tagName,n.className,n.scrollWidth,n.clientWidth]);
 });
 assert.deepEqual(overflow,[],name+' '+width+' overflow '+JSON.stringify(overflow));
 if(output)await page.screenshot({path:join(output,name+'-'+width+'.png')});
}
async function stop(proc){
 if(proc.exitCode!==null||proc.signalCode!==null)return;
 const closed=once(proc,'exit');proc.kill();await closed;
}
try{
 browser=await chromium.launch();
 const mounted=join(dir,'mounted-nas');
 mkdirSync(mounted);
 const artist=await start('artist','Sunny','',mounted);
 const owner=await start('owner','Sunny',secret);
 const a=artist.page,o=owner.page;
 await a.locator('#cloudProfile').waitFor();
 await shot(a,'gallery',1440);await shot(a,'gallery',390);
 await a.locator('#cloudPublish').click();
 const sheet=a.locator('#sheet');
 await sheet.getByText('用户名已被使用，请换一个').waitFor();
 const name=sheet.locator('input:not([type])');
 await name.fill('Ｓｕｎｎｙ');
 await sheet.getByText('用户名已被使用，请换一个').waitFor();
 await name.fill('青瓷作者');await sheet.getByText('用户名可用').waitFor();
 assert.equal(await btn(sheet,'登记账号').isDisabled(),true);
 const photo=await sharp({create:{width:220,height:120,channels:3,background:'#219778'}}).png().toBuffer();
 await sheet.locator('input[type=file]').setInputFiles({name:'profile.png',mimeType:'image/png',buffer:photo});
 await sheet.locator('canvas').waitFor();
 await sheet.locator('input[type=range]').press('ArrowRight');
 await sheet.locator('canvas').press('ArrowLeft');
 await shot(a,'profile',390);
 await btn(sheet,'登记账号').click();
 await sheet.locator('select').selectOption({index:1});
 await sheet.getByText('公开 162 枚图标').waitFor();
 await sheet.getByLabel('主题名称').fill('青瓷玻璃');
 await sheet.getByLabel('描述').fill('清澈玻璃与白色釉面');
 const puzzle=sheet.getByLabel('算式结果');
 await sheet.getByAltText('算式验证码').waitFor();
 assert.equal(await btn(sheet,'提交审核').isDisabled(),true);
 assert.equal(routes.filter(path=>path.endsWith('/challenge')).length,1);
 await puzzle.fill('99');
 await btn(sheet,'换一张').click();
 await sheet.getByAltText('算式验证码').waitFor();
 assert.equal(await puzzle.inputValue(),'');
 assert.equal(routes.filter(path=>path.endsWith('/challenge')).length,2);
 for(const w of [1440,1200,1199,961,960,835,390,320])await shot(a,'submit',w);
 await puzzle.fill('10');
 await btn(sheet,'提交审核').click();
 await sheet.getByText(/验证码错误/).waitFor({timeout:30000});
 await sheet.getByAltText('算式验证码').waitFor();
 assert.equal(routes.filter(path=>path.endsWith('/challenge')).length,3);
 assert.equal(await puzzle.inputValue(),'');
 assert.equal(await sheet.getByLabel('主题名称').inputValue(),'青瓷玻璃');
 await puzzle.fill('11');
 await btn(sheet,'提交审核').click();
 await sheet.getByText('待审核').waitFor({timeout:30000});
 await sheet.getByText('本周上传 1/3').waitFor();
 await shot(a,'mine',390);
 await a.locator('#closeSheet').click();
 await o.locator('#marketPage').click();await o.locator('#cloudReview').click();
 assert.equal(new URL(o.url()).hash,'#review');
 await o.reload();
 await btn(o,'查看图标').click();await o.locator('.rv-grid button').first().waitFor();
 assert.equal(await o.locator('.rv-grid button').count(),162);
 await shot(o,'review',1440);await shot(o,'review',390);
 await btn(o,'批准上架').click();await o.locator('.review-panel output').getByText('已上架').waitFor();
 await a.locator('#marketPage').click();
 const card=a.locator('.market-item').filter({hasText:'青瓷玻璃'});
 await card.locator('.market-preview').click();
 await a.locator('.market-description').getByText('清澈玻璃与白色釉面').waitFor();
 const overviewImage=a.locator('.market-icons img');
 assert.equal(await overviewImage.count(),1);
 assert.deepEqual(await overviewImage.evaluate(async img=>{await img.decode();return [img.naturalWidth,img.naturalHeight]}),[576,432]);
 await a.getByText('每个 IP 每天可下载 10 次，预览不计入',{exact:true}).waitFor();
 assert.equal(routes.filter(x=>x.includes('/download/')).length,0);
 await shot(a,'preview',390);
 await btn(a.locator('.market-detail'),'下载到我的主题 青瓷玻璃').click();
 await a.locator('.market-detail [data-added]').waitFor({timeout:20000});
 assert.equal(routes.filter(x=>x.includes('/download/')).length,1);
 await a.locator('#cloudMine').click();
 await sheet.getByText('1 次下载').waitFor();await btn(sheet,'替换').click();
 await sheet.locator('select').selectOption({index:2});await sheet.getByText('公开 162 枚图标').waitFor();
 await sheet.getByAltText('算式验证码').waitFor();
 assert.equal(await btn(sheet,'提交替换').isDisabled(),true);
 await puzzle.fill('11');
 await btn(sheet,'提交替换').click();await sheet.getByText('本周上传 2/3').waitFor({timeout:30000});
 await btn(o.locator('.review-panel'),'刷新').click();
 await btn(o,'查看图标').click();await btn(o,'退回').click();
 await o.getByLabel('填写退回原因').fill('请调整留白');
 await btn(o,'确认退回').click();await o.locator('.review-panel output').getByText('已退回').waitFor();
 await a.locator('#closeSheet').click();await a.locator('#cloudMine').click();
 await sheet.getByText('请调整留白').waitFor();
 await btn(o.locator('.review-panel'),'用户').click();
 await o.getByLabel('搜索主题、作者或编号').fill('00002');
 const row=o.locator('.rv-row').filter({hasText:'青瓷作者'});
 await btn(row,'禁止投稿').click();await btn(row,'恢复投稿').waitFor();
 await btn(row,'恢复投稿').click();await btn(row,'设为管理员').click();
 await btn(row,'撤销管理员').waitFor();
 await a.locator('#closeSheet').click();await a.locator('#marketPage').click();
 await a.locator('#cloudReview').waitFor();await a.locator('#cloudReview').click();
 await a.locator('.review-panel').getByText('青瓷作者 · 管理员').waitFor();
 await btn(row,'撤销管理员').click();await btn(row,'设为管理员').waitFor();
 await btn(o,'‹ 返回市场').click();
 await o.getByText('作者下载不限次数').waitFor();
 assert.equal(new URL(o.url()).hash,'');
 await a.locator('#marketPage').click();await a.locator('#cloudMine').click();
 await btn(sheet,'删除').click();await sheet.getByText('还没有提交过主题。').waitFor();
 await a.locator('#closeSheet').click();await a.locator('#gallery').click();await a.locator('#targetNas').click();
 await a.locator('#communityTools').waitFor({state:'hidden'});
 const original=readFileSync(join(artist.folder,'market-token'),'utf8');
 await stop(artist.proc);await a.close();
 const restored=await start('artist','青瓷作者');
 assert.equal(readFileSync(join(artist.folder,'market-token'),'utf8'),original);
 await restored.page.locator('#cloudMine').click();
 await restored.page.getByText('本周上传 2/3').waitFor();
 const legacy=await start('legacy','');
 const clean=legacy.page;
 async function onlySunPanel(){
  assert.equal(await clean.locator('#targetNas').count(),0);
  assert.equal(await clean.locator('#targets').isVisible(),false);
 }
 await onlySunPanel();
 await clean.locator('#generatePage').click();await clean.locator('.sun-row').first().waitFor();
 await onlySunPanel();
 await clean.locator('#preferences').click();await btn(clean,'SunPanel').waitFor();
 assert.equal(await btn(clean,'绿联 NAS').count(),0);
 assert.equal(await btn(clean,'保存 NAS 设置').count(),0);
 await clean.locator('#gallery').click();await clean.locator('.theme-card').first().waitFor();
 await onlySunPanel();
 await clean.locator('#cloudMine').click();
 await legacy.page.getByText('登记账号').waitFor();
 assert.deepEqual(issues,[]);
 console.log('Chromium: duplicate and renamed accounts, 100px avatar, arithmetic challenge, retry and replacement, submit, approval, preview, download, replace, reject, block, role, delete, identity restart and legacy login passed');
} catch(error){
 if(output&&browser)for(const [i,context] of browser.contexts().entries()){
  for(const page of context.pages())if(!page.isClosed())await page.screenshot({path:join(output,'failed-'+i+'.png')}).catch(()=>{});
 }
 console.error(issues);throw error;
} finally{
 await browser?.close();
 await Promise.all(children.map(stop));
 service.closeAllConnections();await new Promise(resolve=>service.close(resolve));cloud.close();
 rmSync(dir,{recursive:true,force:true});
}
