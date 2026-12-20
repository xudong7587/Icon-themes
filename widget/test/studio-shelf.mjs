// Run with the online ZIPs, STUDIO_SHELF_TEST=1 and WIDGET_OUTPUT set.
import assert from 'node:assert/strict';
import {PNG} from 'pngjs';

export async function checkShelf({page,context,origin,button,post,password,mode,dock,userCache,conf,tmp}){
  const name='工作室回归 '+mode;
  const action=button('应用 '+name);
  const marker=dock?'data-sunny-dock-icon':'data-sunny-icon';
  const target=page.locator('#valid .item-icon');
  const original=await target.innerHTML();
  let writes=0,downloads=0;
  page.on('request',r=>{
    if(r.url()===origin+'/picker/apply')writes++;
    if(r.url()===origin+'/picker/catalog' && r.postDataJSON().indices)downloads++;
  });
  await button('选择图标主题').click();
  await button('更多').click();
  await page.locator('input[name=studio]').fill(origin);
  await button('连接').click();
  const picker=page.frameLocator('iframe[src*="/widget#"]');
  const [approve]=await Promise.all([context.waitForEvent('page'),picker.getByText('连接主题工作室',{exact:true}).click()]);
  await approve.fill('#password',password);
  await approve.click('button');
  await approve.locator('#shortCode').filter({hasText:/\S/}).waitFor();
  await approve.click('#approve');
  await page.locator('.library article').first().waitFor({timeout:30000});
  const {items}=await post('/sun/list',{});
  const pic=new PNG({width:256,height:256});
  pic.data.fill(255);
  for(let i=0;i<pic.data.length;i+=4)pic.data[i+1]=pic.data[i+2]=0;
  const {image}=await post('/sun/stageIcon',{png:'data:image/png;base64,'+PNG.sync.write(pic).toString('base64')});
  const selected=Object.fromEntries(items.map(i=>[i.id,image]));
  const {id}=await post('/sun/save',{name,selected,complete:true,setLayout:1,version:null});
  await action.waitFor({timeout:20000});
  if(process.env.STUDIO_DELIVERY_TEST==='1'){
    const {checkDelivery}=await import('./studio-delivery.mjs');
    return checkDelivery({page,context,origin,button,post,mode,userCache,conf,tmp,name,id,pic,items,painted:target});
  }
  await page.setViewportSize({width:360,height:800});
  const sample=button('预览 '+name);
  await sample.scrollIntoViewIfNeeded();
  await sample.locator('img').first().waitFor({timeout:20000});
  assert.ok(await sample.locator('img').first().evaluate(async img=>{await img.decode();return img.naturalWidth>0}));
  assert.equal(await target.getAttribute(marker),null);
  assert.ok(downloads>0);
  const backup='首次备份 '+mode;
  const saved=userCache.get('studio-shelf-v1');
  assert.ok(saved.themes.some(t=>t.id===id && t.name===name));
  assert.equal(saved.themes.length,(await post('/sun/list',{})).themes.length);
  assert.ok(!JSON.stringify(saved).includes('data:image'));
  let interrupt=true;
  await page.route(origin+'/picker/catalog',route=>{
    if(interrupt && route.request().postDataJSON().theme){
      interrupt=false;
      return route.fulfill({status:503,body:'{}'});
    }
    return route.continue();
  });
  await post('/sun/save',{name:backup,selected,complete:true,setLayout:1,version:null});
  await button('预览 '+backup).scrollIntoViewIfNeeded({timeout:20000});
  await page.getByText('图标读取失败，点击重试',{exact:true}).waitFor();
  assert.equal(await target.getAttribute(marker),null);
  assert.equal(await target.innerHTML(),original);
  await button('预览 '+backup).click();
  await button('‹ 返回').click();
  await action.click();
  const painted=()=>page.locator('#valid .item-icon['+marker+']').waitFor({timeout:20000});
  await painted();
  const art=()=>target.evaluate(el=>getComputedStyle(el).backgroundImage);
  const applied=await art();
  assert.match(applied,/^url\("data:image\/png/);
  assert.equal(await target.innerHTML(),original);
  assert.ok(downloads>0);
  await page.route(origin+'/**',route=>route.abort());
  await page.reload();
  await painted();
  assert.equal(await art(),applied);
  await button('选择图标主题').click();
  await action.waitFor();
  assert.equal(await action.getAttribute('aria-pressed'),'true');
  await button('连接设置').click();
  await button('恢复原图').click();
  await page.locator('#valid .item-icon['+marker+']').waitFor({state:'detached'});
  assert.equal(await target.getAttribute(marker),null);
  assert.equal(await target.innerHTML(),original);
  assert.equal(writes,0);
  console.log(mode,'saved, lazy, applied, offline restored, native unchanged');
}
