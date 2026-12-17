// Run with node cloud/check-ui.mjs. All identities and images are disposable.
import {fileURLToPath} from 'node:url';
import {chromium} from 'playwright';
import {cloudServer} from './server.mjs';
import {createHash,randomBytes} from 'node:crypto';
import {mkdtempSync,rmSync,mkdirSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {once} from 'node:events';
import {join} from 'node:path';
import assert from 'node:assert/strict';
import sharp from 'sharp';
import {keywords} from '../scripts/catalog.mjs';
const root=mkdtempSync(join(tmpdir(),'theme-review-'));
const owner=randomBytes(32).toString('hex'),author=randomBytes(32).toString('hex');
const dir=join(root,'library');
mkdirSync(dir);
writeFileSync(join(dir,'index.json'),'{}');
mkdirSync(join(dir,'previews','2'),{recursive:true});
writeFileSync(join(dir,'previews','2','sun-ios4.json'),'{}');
const app=cloudServer({challenge:()=>({left:7,right:3,operator:'-'}),dataDir:join(root,'db'),libraryDir:dir,ownerHash:createHash('sha256').update(owner).digest('hex')});
app.listen(0,'127.0.0.1');
await once(app,'listening');
const origin='http://127.0.0.1:'+app.address().port;
let browser;
const errors=[];
try{
  for(const url of ['/.env','/data','/check?token=no','/icon-library/.git/config','/icon-library/%2fapi/v1/me','/icon-library/other.json','/cloud/api.mjs']){
    assert.equal((await fetch(origin+url)).status,404);
  }
  assert.equal((await fetch(origin+'/icon-library/previews/2/sun-ios4.json')).status,200);
  const cached=await fetch(origin+'/icon-library/index.json');
  assert.equal(cached.status,200);
  assert.equal((await fetch(origin+'/icon-library/index.json',{headers:{'If-None-Match':cached.headers.get('etag')}})).status,304);
  async function post(path,data){
    const headers={authorization:'Bearer '+author,'content-type':'application/json'};
    if(path==='submit'){
      const quiz=await fetch(origin+'/api/v1/challenge',{headers});
      assert.equal(quiz.status,200);
      headers['x-icon-challenge']=(await quiz.json()).id;
      headers['x-icon-answer']='4';
    }
    const result=await fetch(origin+'/api/v1/'+path,{method:'POST',headers,body:JSON.stringify(data)});
    assert.equal(result.status,200,await result.text());
  }
  await post('register',{username:'测试画家'});
  const avatar=(await sharp(fileURLToPath(new URL('./art/sunnytv.png',import.meta.url))).resize(100,100).webp().toBuffer()).toString('base64');
  const icons=[];
  for(const {key,required} of keywords().values()){
    if(!required)continue;
    const n=icons.length;
    const bytes=await sharp({create:{width:240,height:240,channels:4,background:{r:50+20*(n%8),g:10+35*Math.floor(n/8),b:165,alpha:1}}})
      .extend({left:8,right:8,top:8,bottom:8,background:'#00000000'}).webp().toBuffer();
    icons.push({key,image:bytes.toString('base64'),preview:(await sharp(bytes).resize(64).webp().toBuffer()).toString('base64')});
  }
  await post('submit',{name:'薄荷汽水',description:'清爽的蓝色主题',avatar,icons});
  browser=await chromium.launch();
  const page=await browser.newPage({viewport:{width:390,height:844}});
  page.on('pageerror',e=>errors.push(e.message));
  page.on('request',req=>{
    if(req.url().includes(owner) || (req.url().startsWith('http') && new URL(req.url()).origin!==origin))errors.push('unexpected request');
  });
  page.on('dialog',d=>d.accept('需要调整图标边缘'));
  page.setDefaultTimeout(4000);
  const btn=name=>page.getByRole('button',{name,exact:true});
  const capture=async name=>{
    if(process.env.REVIEW_SHOTS)await page.screenshot({path:join(process.env.REVIEW_SHOTS,name+'.png')});
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth),true);
  };
  const login=async token=>{
    await page.locator('#review-key').fill(token);
    await btn('登录').click();
  };
  const response=await page.goto(origin+'/check');
  assert.ok(response.headers()['content-security-policy'].includes("frame-ancestors 'none'"));
  await capture('login');
  await login(author);
  await page.getByText('请核对令牌和审批权限').waitFor();
  await login(owner);
  await btn('查看图标').waitFor();
  await capture('list');
  await btn('查看图标').click();
  await btn('批准上架').waitFor();
  assert.equal(await page.locator('.rv-grid img').count(),48);
  await capture('inspect');
  await page.locator('.rv-grid button').first().click();
  await btn('关闭').click();
  await btn('批准上架').click();
  await page.getByText('暂无待审批主题').waitFor();
  await btn('已上架').click();
  await page.getByText('薄荷汽水').waitFor();
  await btn('用户').click();
  await btn('设为管理员').waitFor();
  await page.setViewportSize({width:320,height:740});
  await capture('users');
  await btn('设为管理员').click();
  await btn('撤销管理员').waitFor();
  await page.setViewportSize({width:1280,height:900});
  await capture('desktop');
  await btn('撤销管理员').click();
  await btn('设为管理员').waitFor();
  await btn('禁止投稿').click();
  await btn('恢复投稿').waitFor();
  await btn('退出').click();
  assert.equal(await page.locator('#review-key').inputValue(),'');
  assert.deepEqual(await page.evaluate(()=>[localStorage.length,sessionStorage.length,document.cookie]),[0,0,'']);
  assert.deepEqual(errors,[]);
  console.log('PASS closed-loop review, user roles, block, token isolation, static paths, mobile/desktop');
}finally{
  await browser?.close();
  app.close();
  app.closeAllConnections();
  await once(app,'close');
  rmSync(root,{recursive:true,force:true});
}
