// Reproduce the native image-address row and its Save boundary against both
// packaged plugins. All traffic stays on the loopback fixture host.
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {fileURLToPath} from 'node:url';
import {chromium} from 'playwright';
import {createHost} from './host.mjs';

const {mock}=createHost(process.argv[2] || fileURLToPath(new URL('../packages',import.meta.url)));
const browser=await chromium.launch({headless:true});
try {
  mock.listen(0,'127.0.0.1');
  await once(mock,'listening');
  const origin='http://127.0.0.1:'+mock.address().port;
  for (const variant of ['standard','dock']) {
    const errors=[];
    const page=await browser.newPage({viewport:{width:1440,height:920},serviceWorkers:'block'});
    page.setDefaultTimeout(6000);
    page.on('pageerror',error=>errors.push(error.message));
    await page.route('**/*',route=>{
      const req=route.request();
      if (req.method()==='GET' && new URL(req.url()).origin===origin) return route.continue();
      errors.push(req.method()+' '+req.url());
      return route.abort();
    });
    await page.addInitScript(()=>{
      window.testUserCache={get:async key=>key==='builtin-theme-v1'?'sun-ios4':undefined,set:async()=>{}};
    });
    await page.goto(origin+'/'+variant);
    await page.locator('#valid .item-icon[data-sunny-'+(variant==='dock'?'dock-':'')+'icon]').waitFor();
    await page.evaluate(()=>{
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
    const host=page.locator('#native-editor');
    const address=host.getByLabel('图像地址');
    const open=host.getByRole('button',{name:'从主题挑选'});
    const picker=page.getByRole('dialog',{name:'从主题挑选'});
    const exact=picker.getByRole('button',{name:'选用 Emby',exact:true});
    await open.waitFor();
    assert.equal(await page.getByRole('button',{name:'从主题挑选'}).count(),1);
    for (const width of [1440,390,320]) {
      await page.setViewportSize({width,height:820});
      const rect=await open.boundingBox();
      assert.ok(rect.x>=0 && rect.x+rect.width<=width);
      await open.click();
      await exact.waitFor();
      assert.match(await picker.getByLabel('选择图标主题').locator('option:checked').innerText(),/iOS4/);
      assert.ok(await picker.evaluate(node=>node.scrollWidth<=node.clientWidth+1));
      await page.keyboard.press('Escape');
      await picker.waitFor({state:'detached'});
      assert.equal(await address.inputValue(),'/original.png');
      assert.equal(await host.getAttribute('data-edited'),null);
      assert.equal(await open.evaluate(el=>el===document.activeElement),true);
    }
    await host.getByLabel('标题').fill('私人电台');
    await open.click();
    await picker.getByLabel('按功能或名称推荐图标').fill('音乐播放器');
    await picker.getByRole('button',{name:'选用 Navidrome',exact:true}).click();
    await picker.waitFor({state:'detached'});
    const value=await address.inputValue();
    assert.match(value,/^data:image\/(webp|png);base64,[A-Za-z0-9+/]+=*#icon-themes=sun-ios4$/);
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
    assert.equal(await address.inputValue(),value);
    assert.equal(await host.getByRole('button',{name:'本地上传'}).count(),1);
    assert.deepEqual(errors,[]);
    await page.close();
    console.log(variant,'native editor passed');
  }
}finally{
  mock.close();
  await browser.close();
}
