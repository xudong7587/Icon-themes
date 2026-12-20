// Reproduce the native image-address row and its Save boundary against both
// packaged plugins. All traffic stays on the loopback fixture host.
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {createHash} from 'node:crypto';
import {PNG} from 'pngjs';
import {mkdirSync} from 'node:fs';
import {join} from 'node:path';
import {setTimeout as wait} from 'node:timers/promises';
import {chromium} from 'playwright';
import {onlinePackages,cloudFixture} from './cloud-fixture.mjs';
import {loadCatalog} from '../../scripts/catalog.mjs';
import {readIconBinding} from '../../scripts/catalog-binding.mjs';

// This browser already has the full official cache. Only the read-only
// catalog replies are synthetic; the Studio bridge and the ZIP are real.
async function revisionReaders(page,origin) {
  const readers=[];
  for(const [port,color] of [[18667,[223,27,35,255]],[18668,[35,27,223,255]]]){
    const studio='http://127.0.0.1:'+port;
    const png=PNG.sync.write({width:256,height:256,data:Buffer.alloc(256*256*4,Buffer.from(color))});
    const hash=createHash('sha256').update(png).digest('hex');
    const src='data:image/png;base64,'+png.toString('base64');
    const grant=hash,profile=hash.slice(0,32),revision='a'.repeat(64);
    const reader={origin,studio,grant,profile};
    await page.route(studio+'/**',route=>{
      const req=route.request(),path=new URL(req.url()).pathname;
      if(path==='/widget-status')return route.fulfill({contentType:'text/html',body:'<script type="module" src="/picker-status.js"></script>'});
      if(['/picker-status.js','/picker-local.js'].includes(path))return route.fulfill({path:'../public'+path});
      assert.equal(path,'/picker/catalog');
      assert.equal(req.headers().authorization,'Bearer catalog-'+grant);
      const body=req.postDataJSON();
      assert.equal(body.origin,origin);
      if(!body.theme)return route.fulfill({json:{themes:[{id:1,name:'iOS4',base:'sun-ios4',revision}]}});
      assert.equal(body.revision,revision);
      if(!body.indices)return route.fulfill({json:{items:[{name:'X',key:'x',hash,revised:true}]}});
      assert.deepEqual(body.indices,[0]);
      return route.fulfill({json:{icons:[src]}});
    });
    readers.push({reader,src});
  }
  await page.addInitScript(()=>{
    window.testDataNode={user:{getByKey:async()=>window.currentReader}};
  });
  return readers;
}

const legacy='data:image/webp;base64,AA==#icon-themes=sun-ios4';
assert.deepEqual(readIconBinding(legacy),{themeId:'sun-ios4',key:undefined});
assert.deepEqual(readIconBinding(legacy+'&key=home%2Dassistant'),{themeId:'sun-ios4',key:'home-assistant'});
const alt='c'.repeat(64), choice=legacy+'&key=icon-themes&alt='+alt;
assert.deepEqual(readIconBinding(choice),{themeId:'sun-ios4',key:'icon-themes',alt});
const uploaded='/uploads/sunny-icons/'+'b'.repeat(64)+'.png#icon-themes-key=lucky';
assert.deepEqual(readIconBinding(uploaded),{key:'lucky'});
for(const value of [uploaded+'&key=emby',uploaded.replace('sunny-icons/','../'),uploaded.replace('lucky','-lucky'),
  'https://example.invalid/#icon-themes=sun-ios4&key=lucky',legacy+'&key=x&key=y',
  legacy+'&alt='+alt,choice.slice(0,-1),choice+'e',choice+'&alt='+alt,choice+'&junk',uploaded+'&alt='+alt,
  choice.replace(alt,alt.toUpperCase()),choice.replace(alt,'../image.webp'),choice.replace(alt,''),
  legacy+'&key=%22',legacy+'&key=',legacy+'&key='+'a'.repeat(65),undefined]){
  assert.equal(readIconBinding(value),undefined);
}
const {mock,archives}=onlinePackages();
const {fixtures,projects}=await cloudFixture(archives.get(false).bytes);
const artifacts=process.env.WIDGET_ARTIFACTS;
if(artifacts)mkdirSync(artifacts,{recursive:true});
const browser=await chromium.launch({headless:true});
try {
  mock.listen(0,'127.0.0.1');
  await once(mock,'listening');
  const origin='http://127.0.0.1:'+mock.address().port;
  for (const variant of ['standard','dock']) {
    const errors=[];
    const page=await browser.newPage({viewport:{width:1440,height:920},serviceWorkers:'block',
      colorScheme:variant==='dock'?'dark':'light',reducedMotion:'reduce'});
    page.setDefaultTimeout(20000);
    page.on('pageerror',error=>errors.push(error.message));
    await page.route('**/*',route=>{
      const req=route.request();
      if (req.method()==='POST' && req.url()===origin+'/test-upload')return route.continue();
      if (req.method()==='GET' && new URL(req.url()).origin===origin) return route.continue();
      errors.push(req.method()+' '+req.url());
      return route.abort();
    });
    const requests=[],cache=new Map();
    await page.exposeFunction('readEntry',key=>cache.get(key));
    await page.exposeFunction('saveEntry',(key,value)=>{cache.set(key,value)});
    const snapshot=Promise.withResolvers();
    await page.exposeFunction('cloud',async({request:{targetUrl}})=>{
      requests.push(targetUrl);
      if(targetUrl.endsWith('/library.json'))await snapshot.promise;
      return fixtures.get(targetUrl)||{status:404};
    });
    await page.addInitScript(()=>{
      window.testNetwork={request:window.cloud};
      Object.defineProperty(navigator,'clipboard',{value:{writeText:async text=>{window.copied=text}}});
      window.testUserCache={get:async key=>key==='builtin-theme-v1'?localStorage.getItem('theme')||'sun-ios4':window.readEntry(key),set:window.saveEntry};
    });
    await page.goto(origin+'/'+variant);
    await page.locator('#valid .item-icon[data-sunny-'+(variant==='dock'?'dock-':'')+'icon]').waitFor();
    const mountForm=()=>page.evaluate(()=>{
      // A visually similar but unrelated upload must not receive a button.
      for (const native of [false,true]) {
        const modal=document.createElement('div');
        modal.className='n-modal';
        modal.innerHTML='<div class="edit-template-container"><form class="n-form">'+
          (native?'<input type="radio" name="iconType" value="2" checked>':'')+
          '<div class="flex" style="display:flex;gap:4px">'+
          '<div class="n-input"><input aria-label="图像地址" type="text" value="/original.png" style="width:90%"></div>'+
          '<span><button type="button">图库</button></span>'+
          '<div class="n-upload"><input class="n-upload-file-input" type="file" hidden>'+
          '<button type="button">本地上传</button></div></div>'+
          '<input type="text" maxlength="20" aria-label="标题" value="Emby">'+
          '<button>保存</button></form></div>';
        if (native) modal.id='native-editor';
        modal.addEventListener('submit',event=>{event.preventDefault();modal.dataset.saved='yes';});
        modal.addEventListener('input',()=>{modal.dataset.edited='yes';});
        document.body.append(modal);
      }
    });
    await mountForm();
    const host=page.locator('#native-editor');
    const address=host.getByLabel('图像地址');
    const open=host.getByRole('button',{name:'从 Icon-themes 获取'});
    const picker=page.getByRole('dialog',{name:'从 Icon-themes 获取'});
    const search=picker.getByLabel('按功能或名称推荐图标');
    const copy=picker.getByRole('button',{name:'自己去别的 AI 生成 · 复制提示词'});
    const lucky=picker.getByRole('button',{name:'选用 Lucky',exact:true});
    const exact=picker.getByRole('button',{name:'选用 Emby',exact:true});
    await open.waitFor();
    assert.equal(await page.getByRole('button',{name:'从 Icon-themes 获取'}).count(),1);
    assert.equal(await open.evaluate(el=>el.previousElementSibling.classList.contains('n-upload')),true);
    for (const width of [1440,390,320]) {
      await page.setViewportSize({width,height:820});
      const rect=await open.boundingBox();
      assert.ok(rect.x>=0 && rect.x+rect.width<=width);
      await open.click();
      await exact.waitFor();
      assert.equal(await picker.getByLabel('选择图标主题').locator('option').count(),7);
      assert.match(await picker.getByLabel('选择图标主题').locator('option:checked').innerText(),/iOS4/);
      assert.ok(await picker.evaluate(node=>node.scrollWidth<=node.clientWidth+1));
      const full=await picker.boundingBox(),control=await search.boundingBox();
      await search.fill('反代');
      const title=picker.getByText('Nginx Proxy Manager',{exact:true});
      await title.waitFor();
      if(artifacts)await picker.screenshot({path:join(artifacts,variant+'-editor-'+width+'.png')});
      assert.ok(await title.evaluate(el=>el.scrollHeight<=el.clientHeight+1 && el.scrollWidth<=el.clientWidth+1));
      assert.ok((await picker.boundingBox()).height<full.height-70);
      const filtered=await search.boundingBox();
      assert.ok(Math.abs(control.y-filtered.y)<1 && Math.abs(control.x-filtered.x)<1);
      const develop=picker.getByRole('button',{name:'参与图标开发'});
      const guide=picker.getByRole('region',{name:'参与 SunPanel 图标开发'});
      await develop.press('Enter');
      await guide.waitFor();
      assert.equal(await develop.getAttribute('aria-expanded'),'true');
      assert.match(await guide.innerText(),/固定标识[\s\S]*256 × 256[\s\S]*48 个必备应用[\s\S]*审核通过/);
      assert.ok(await picker.evaluate(node=>node.scrollWidth<=node.clientWidth+1));
      assert.ok(await guide.evaluate(node=>node.scrollWidth<=node.clientWidth+1));
      for(const [name,file] of [['贡献指南','CONTRIBUTING.md'],['提示词体系','docs/prompts.md']]){
        const link=guide.getByRole('link',{name:new RegExp(name)});
        assert.equal(await link.getAttribute('href'),'https://github.com/xudong7587/Icon-themes/blob/main/'+file);
        assert.equal(await link.getAttribute('rel'),'noopener noreferrer');
      }
      if(artifacts)await picker.screenshot({path:join(artifacts,variant+'-develop-'+width+'.png')});
      await develop.click();
      await guide.waitFor({state:'detached'});
      assert.equal(await search.inputValue(),'反代');
      await page.keyboard.press('Escape');
      await picker.waitFor({state:'detached'});
      assert.equal(await address.inputValue(),'/original.png');
      assert.equal(await host.getAttribute('data-edited'),null);
      assert.equal(await open.evaluate(el=>el===document.activeElement),true);
    }
    // Seven offline choices and a functioning editor must not wait for
    // the official snapshot. Finish the first install before testing reopens.
    snapshot.resolve();
    const savedProjects=()=>[...cache.keys()].filter(k=>k.includes('project:')).length;
    for(let i=0;i<400 && savedProjects()<projects.size;i++)await wait(50);
    assert.equal(savedProjects(),projects.size);
    // Image mode can mount in phases, with no title while the user chooses.
    await host.getByLabel('标题').fill('');
    await host.evaluate(el=>{
      const radio=el.querySelector('input[type=radio]');
      radio.remove();
      el.radio=radio;
    });
    await open.waitFor({state:'detached'});
    await host.evaluate(el=>el.querySelector('form').prepend(el.radio));
    await open.click();
    assert.ok(await picker.locator('.pick-tile').count()>=48);
    await copy.click();
    await picker.getByText('请先在搜索框输入要生成的图标名称').waitFor();
    assert.equal(await page.evaluate(()=>window.copied),undefined);
    await search.fill('不存在的服务关键词abc');
    await picker.getByRole('status').waitFor();
    assert.equal(await picker.locator('.pick-tile').count(),0);
    await copy.click();
    assert.match(await page.evaluate(()=>window.copied),/为「不存在的服务关键词abc」.*iOS 4.*256 × 256 PNG/);
    await picker.getByRole('button',{name:'清空关键词'}).click();
    assert.equal(await search.inputValue(),'');
    await search.fill('Lukcy');
    await lucky.waitFor();
    await search.fill('Lucky 反向代理');
    await lucky.waitFor();
    await search.fill('反代');
    await lucky.waitFor();
    assert.ok(await picker.locator('.pick-tile').count()<30);
    await lucky.click();
    await picker.waitFor({state:'detached'});
    const saved=await address.inputValue();
    assert.deepEqual(readIconBinding(saved),{themeId:'sun-ios4',key:'lucky'});
    assert.equal(await host.getByLabel('标题').inputValue(),'');
    assert.equal(await host.getAttribute('data-saved'),null);
    await host.getByLabel('标题').fill('私人电台');
    await open.click();
    assert.equal(await lucky.getAttribute('aria-pressed'),'true');
    await search.fill('音乐播放器');
    await picker.getByRole('button',{name:'选用 Navidrome',exact:true}).click();
    await picker.waitFor({state:'detached'});
    const value=await address.inputValue();
    assert.match(value,/^\/uploads\/card\/\d+\.png#icon-themes=sun-ios4&key=navidrome$/);
    assert.deepEqual(await address.evaluate(async input=>{
      const image=new Image();
      image.src=input.value;
      await image.decode();
      return [image.naturalWidth,image.naturalHeight];
    }),[256,256]);
    assert.equal(await host.getAttribute('data-saved'),null);
    assert.equal(await host.getByLabel('标题').inputValue(),'私人电台');
    await open.click();
    await picker.getByLabel('选择图标主题').selectOption({index:1});
    await picker.getByRole('button',{name:'关闭图标选择'}).click();
    assert.equal(await address.inputValue(),value);
    await open.click();
    await picker.waitFor();
    await page.locator('test-studio').evaluate(widget=>widget.remove());
    await picker.waitFor({state:'detached'});
    await open.waitFor({state:'detached'});
    assert.equal(await page.getByRole('button',{name:'打开 Icon-themes'}).count(),0);
    assert.equal(await address.inputValue(),value);
    assert.equal(await host.getByRole('button',{name:'本地上传'}).count(),1);
    // Simulate a persisted native card after reload. Its explicit service
    // beats an exact name match, and survives title changes and hidden titles.
    await page.evaluate(()=>localStorage.setItem('theme','sun-macos'));
    await page.reload();
    await page.locator('#valid .item-icon[data-sunny-'+(variant==='dock'?'dock-':'')+'icon]').waitFor();
    await page.evaluate(uri=>{
      const card=document.querySelector('#valid');
      const icon=card.querySelector('.item-icon');
      const image=new Image();
      image.src=uri;icon.replaceChildren(image);
    },saved);
    const applied=page.locator('#valid .item-icon[data-sunny-'+(variant==='dock'?'dock-':'')+'icon=lucky]');
    await applied.waitFor();
    await page.locator('#valid .item-card-title').evaluate(el=>el.textContent='家用入口');
    await mountForm();
    await open.click();
    await search.fill('家用');
    await lucky.waitFor();
    await search.fill('Lucky');
    await copy.click();
    assert.match(await page.evaluate(()=>window.copied),/为「Lucky」.*反向代理.*macOS.*256 × 256 PNG/);
    assert.ok(!(await page.evaluate(()=>window.copied)).includes('Emby'));
    await page.keyboard.press('Escape');
    await page.locator('#valid .item-card-title').evaluate(el=>el.remove());
    await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
    assert.equal(await applied.count(),1);
    assert.equal(await applied.locator('img').getAttribute('src'),saved);

    // Use the same item in both variants. Only the original theme should
    // preserve an explicitly chosen alternate over its own default.
    const marker='data-sunny-'+(variant==='dock'?'dock-':'')+'icon';
    const shown=page.locator('#valid .item-icon');
    const changeTheme=async id=>{
      await page.evaluate(id=>localStorage.setItem('theme',id),id);
      await page.reload();
      await page.locator('#valid .item-icon['+marker+'=emby]').waitFor();
    };
    const showNative=async src=>{
      await shown.evaluate((el,src)=>{
        const img=new Image();
        img.src=src;el.replaceChildren(img);
        return img.decode();
      },src);
    };
    await changeTheme('sun-skeuomorphic');
    await mountForm();
    await host.getByLabel('标题').fill('');
    await open.click();
    const theme=picker.getByLabel('选择图标主题');
    const group=picker.getByRole('group',{name:'主题工作室',exact:true});
    const primary=group.getByRole('button',{name:'选用 主题工作室',exact:true});
    const alternate=group.getByRole('button',{name:'选用 主题工作室 备选 1',exact:true});
    await search.fill('主题工作室');
    await alternate.waitFor({state:'attached'});
    await search.fill('');
    const all=picker.locator('img[loading=lazy]');
    assert.ok(await all.evaluateAll(images=>images.length>48 && images.every(img=>img.loading==='lazy')));
    for(const q of ['主题工作室','Sunny Icon Studio','图标设计']){
      await search.fill(q);
      await alternate.waitFor();
      const sources=await group.locator('img').evaluateAll(images=>images.map(img=>img.src));
      assert.ok(sources.length>=3);
      assert.equal(new Set(sources).size,sources.length);
      assert.ok(await group.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
    }
    const defaultUrl=await primary.locator('img').getAttribute('src');
    const altUrl=await alternate.locator('img').getAttribute('src');
    await alternate.press('Enter');
    await picker.waitFor({state:'detached'});
    const selected=await address.inputValue();
    assert.deepEqual(readIconBinding(selected),{themeId:'sun-skeuomorphic',key:'icon-themes',alt:projects.get('icon-themes').icons['sun-skeuomorphic'][1].id});
    assert.equal(await host.getAttribute('data-saved'),null);
    await open.click();
    assert.equal(await alternate.getAttribute('aria-pressed'),'true');
    assert.equal(await primary.getAttribute('aria-pressed'),'false');
    if(artifacts)await picker.screenshot({path:join(artifacts,variant+'-alternate.png')});
    await theme.selectOption({label:'Macos'});
    assert.equal(await picker.getByRole('button',{name:'选用 主题工作室',exact:true}).getAttribute('aria-pressed'),'true');
    await theme.selectOption({index:0});
    assert.equal(await alternate.getAttribute('aria-pressed'),'true');
    await page.keyboard.press('Escape');
    assert.equal(await address.inputValue(),selected);
    await showNative(selected);
    await page.locator('#valid .item-icon['+marker+']').waitFor({state:'detached'});
    // Simulate an existing card from 1.7.1. Its old WebP fragment must
    // resolve to the cleaned variant without rewriting the native field.
    const previous=selected.split('&alt=')[0]+'&alt=720c6e00dc887c1f9ce60ac5d068f4cf5fae0eb9d405f1575e6f5c14e4d0eae9';
    await showNative(previous);
    await page.locator('#valid .item-icon['+marker+'^="icon-themes@"]').waitFor();
    assert.ok((await shown.evaluate(el=>getComputedStyle(el).backgroundImage)).includes(altUrl));
    assert.equal(await shown.locator('img').getAttribute('src'),previous);
    await address.fill(previous);
    await open.click();
    assert.equal(await alternate.getAttribute('aria-pressed'),'true');
    await page.keyboard.press('Escape');
    assert.equal(await address.inputValue(),previous);
    const unknown=previous.split('&alt=')[0]+'&alt='+'f'.repeat(64);
    await showNative(unknown);
    await page.locator('#valid .item-icon['+marker+']').waitFor({state:'detached'});
    assert.equal(await shown.locator('img').getAttribute('src'),unknown);
    // A same-ID ordinary key must be repainted on a same-theme revision.
    await showNative(selected.split('&alt=')[0]);
    await page.locator('#valid .item-icon['+marker+'=icon-themes]').waitFor();
    assert.ok((await shown.evaluate(el=>getComputedStyle(el).backgroundImage)).includes(defaultUrl));
    await showNative(selected.split('&key=')[0]);
    await page.locator('#valid .item-icon['+marker+']').waitFor({state:'detached'});
    await changeTheme('sun-macos');
    await showNative(selected);
    await page.locator('#valid .item-icon['+marker+'=icon-themes]').waitFor();
    assert.equal(await shown.locator('img').getAttribute('src'),selected);
    await changeTheme('sun-skeuomorphic');
    await showNative(selected);
    await page.locator('#valid .item-icon['+marker+']').waitFor({state:'detached'});
    assert.equal(await shown.locator('img').evaluate(img=>getComputedStyle(img).visibility),'visible');
    // Previously adopted Kimi artwork lost both siblings in the early
    // Macos and skeuomorphic sets. Recommendations must not count as siblings.
    await mountForm();
    await host.getByLabel('标题').fill('Kimi');
    await open.click();
    await search.fill('kimi');
    const kimi=picker.getByRole('group',{name:'Kimi',exact:true});
    const kimiImages=()=>kimi.locator('img').evaluateAll(images=>images.map(img=>img.src));
    await kimi.waitFor();
    const original=await kimiImages();
    assert.equal(new Set(original).size,3);
    await kimi.getByRole('button',{name:'选用 Kimi',exact:true}).click();
    await picker.waitFor({state:'detached'});
    await open.click();
    assert.deepEqual(await kimiImages(),original);
    await search.fill('kimi');
    assert.deepEqual(await kimiImages(),original);
    await theme.selectOption({label:'Macos'});
    assert.equal(new Set(await kimiImages()).size,3);
    await page.keyboard.press('Escape');
    if(variant==='standard'){
      const readers=await revisionReaders(page,origin);
      await changeTheme('sun-ios4');
      await page.locator('#unmatched .item-card-title').evaluate(el=>el.textContent='X');
      const displayed=src=>page.waitForFunction(value=>
        getComputedStyle(document.querySelector('#unmatched .item-icon')).backgroundImage.includes(value),src);
      const connect=reader=>page.evaluate(value=>{
        window.currentReader=value;
        window.dispatchEvent(new Event('focus'));
      },reader);
      const [originalX,firstAlt]=projects.get('x').icons['sun-ios4'];
      const official='data:image/webp;base64,'+originalX.image;
      await displayed(official);
      await mountForm();
      await open.click();
      await search.fill('X.com');
      const x=picker.getByRole('group',{name:'X',exact:true});
      const primaryX=x.getByRole('button',{name:'选用 X',exact:true});
      const altX=x.getByRole('button',{name:'选用 X 备选 1',exact:true});
      // Both containers have the same theme ID and revision. The signed-in
      // reader changes, so the old container's artwork must not stick.
      for(const {reader,src} of readers){
        await connect(reader);
        await displayed(src);
        await primaryX.locator('img[src="'+src+'"]').waitFor();
        assert.equal(await altX.locator('img').getAttribute('src'),'data:image/webp;base64,'+firstAlt.image);
      }
      await altX.click();
      await picker.waitFor({state:'detached'});
      assert.deepEqual(readIconBinding(await address.inputValue()),{themeId:'sun-ios4',key:'x',alt:firstAlt.id});
      await open.click();
      await search.fill('X.com');
      await primaryX.locator('img[src="'+readers[1].src+'"]').waitFor();
      await primaryX.click();
      await picker.waitFor({state:'detached'});
      assert.equal(readIconBinding(await address.inputValue()).key,'x');
      assert.equal(await host.getAttribute('data-saved'),null);
      await connect(null);
      await displayed(official);
      assert.deepEqual([...cache].find(([key])=>key.endsWith('project:x'))[1],projects.get('x'));
      console.log('PASS cached iOS4 X, switched Studio revisions, native alternatives and original cache');
    }
    // A second browser can identify a Studio write-back without a cached selection.
    await page.addInitScript(()=>{localStorage.setItem('theme','no-override')});
    await page.reload();
    const files=loadCatalog().find(t=>t.id==='sun-macos').icons.slice(0,2).map(i=>'/uploads/sunny-icons/'+i.small+'.png');
    await page.route('**/uploads/sunny-icons/*',route=>route.fulfill({status:204}));
    await page.evaluate(paths=>{
      for(const [index,id] of ['valid','wide'].entries()){
        const img=new Image();
        img.src=(index?location.origin:'')+paths[index];
        document.getElementById(id).querySelector('.item-icon').replaceChildren(img);
      }
    },files);
    await mountForm();
    await open.click();
    assert.equal(await picker.getByLabel('选择图标主题').locator('option:checked').innerText(),'Macos · 使用中');
    await page.keyboard.press('Escape');
    assert.deepEqual(errors,[]);
    assert.equal(requests.filter(r=>r.endsWith('/library.json')).length,1);
    assert.equal(requests.filter(r=>r.endsWith('/index.json')).length,1);
    assert.ok(requests.every(r=>fixtures.has(r)),requests.join(', '));
    await page.close();
    console.log(variant,'native editor passed');
  }
}finally{
  mock.close();
  await browser.close();
}
