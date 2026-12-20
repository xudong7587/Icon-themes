import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {join} from 'node:path';
import {PNG} from 'pngjs';

export async function checkDelivery({page,context,origin,button,post,mode,userCache,conf,tmp,name,id,pic,items,painted}){
  const db=new DatabaseSync(join(conf,'database/database.db'));
  const studioDb=new DatabaseSync(join(tmp,'studio/sunpanel.db'));
  const native=()=>JSON.parse(db.prepare('SELECT card_data FROM item_card WHERE id=1').get().card_data).icon?.src;
  try{
    await page.reload();
    for(let i=0;i<pic.data.length;i+=4){pic.data[i]=0;pic.data[i+2]=255}
    const {image}=await post('/sun/stageIcon',{png:'data:image/png;base64,'+PNG.sync.write(pic).toString('base64')});
    const selected=Object.fromEntries(items.map(i=>[i.id,image]));
    const second=await post('/sun/save',{name:name+' B',selected,complete:true,setLayout:1,version:null});
    studioDb.prepare('UPDATE themes SET name=? WHERE id=?').run(name,second.id);
    const studio=await context.newPage();
    studio.setDefaultTimeout(15000);
    studio.on('dialog',d=>d.accept());
    await studio.goto(origin);
    await studio.locator('.theme-card').first().waitFor(); await studio.keyboard.press('Escape');
    const cards=studio.locator('.theme-card').filter({has:studio.getByText(name,{exact:true})});
    await cards.nth(1).waitFor();
    const order=(await post('/sun/folders',{browse:true})).themes.filter(t=>t.name===name);
    const apply=async(theme,fail=false)=>{
      const card=cards.nth(order.findIndex(t=>t.id===theme));
      const [response]=await Promise.all([studio.waitForResponse(r=>r.url()===origin+'/sun/applyTheme'),card.locator('.apply-theme').click()]);
      if(fail){assert.ok(!response.ok());return}
      const result=await response.json();
      assert.equal(result.overlay,'pending',result.error||JSON.stringify(Object.keys(result)));
      await card.locator('output').filter({hasText:'等待配对面板同步'}).waitFor();
      return native();
    };
    const host=new URL(page.url()).origin;
    await page.route(host+'/uploads/sunny-icons/*',route=>route.fulfill({path:join(conf,new URL(route.request().url()).pathname)}));
    await page.exposeFunction('fixtureNative',native);
    await page.addInitScript(()=>document.addEventListener('DOMContentLoaded',async()=>{
      if(window!==top)return;
      const img=new Image();img.src=await window.fixtureNative();
      document.querySelector('#valid .item-icon').replaceChildren(img);
      dispatchEvent(new Event('online'));
    }));
    const choice=()=>userCache.get('builtin-theme-v1')?.choice?.payload?.id;
    const wait=async theme=>{
      const batch=Number(native().split('=')[1].split('&')[0]);
      const ready=()=>choice()===theme && userCache.get('studio-applied-write-v1')?.write===batch;
      for(let n=0;n<100 && !ready();n++)await page.waitForTimeout(200);
      assert.ok(ready(),'expected persisted selection for batch '+batch);
      await page.waitForFunction(()=>getComputedStyle(document.querySelector('#valid .item-icon')).backgroundImage.includes('data:image/png'),null,{timeout:15000});
    };
    const a=await apply(id);
    assert.match(a,/#icon-themes-write=/);
    await page.reload();
    await page.bringToFront();
    await wait(id);
    const red=await painted.evaluate(i=>getComputedStyle(i).backgroundImage);
    const previous=native();
    db.exec("CREATE TRIGGER fail_delivery BEFORE UPDATE ON item_card BEGIN SELECT RAISE(ABORT,'test failure'); END");
    await apply(second.id,true);
    db.exec('DROP TRIGGER fail_delivery');
    assert.equal(native(),previous);
    assert.equal(choice(),id);
    await page.route(origin+'/**',route=>route.abort());
    const b=await apply(second.id);
    assert.notEqual(a,b);
    await page.reload();
    await page.unroute(origin+'/**');
    await page.evaluate(()=>dispatchEvent(new Event('online')));
    await wait(second.id);
    const blue=await painted.evaluate(i=>getComputedStyle(i).backgroundImage);
    assert.notEqual(red,blue);
    await apply(second.id);
    await page.reload();
    await wait(second.id);
    assert.equal(studioDb.prepare('SELECT count(*) n FROM themes WHERE name=?').get(name).n,2);
    await page.reload();
    await wait(second.id);
    assert.equal(await painted.evaluate(i=>getComputedStyle(i).backgroundImage),blue);
    // Hold a real response for A, then let a newer B commit and publish.
    const blocked=Promise.withResolvers(),release=Promise.withResolvers();
    let hold=true;
    await page.route(origin+'/picker/catalog',async route=>{
      const request=route.request().postDataJSON();
      if(!hold || request.theme!==id || !request.indices)return route.continue();
      hold=false;
      const response=await route.fetch();
      blocked.resolve();
      await release.promise;
      await route.fulfill({response}).catch(()=>{}); // Superseded frame may already be gone.
    });
    const reflect=()=>page.evaluate(async()=>{
      document.querySelector('#valid .item-icon img').src=await window.fixtureNative();
      dispatchEvent(new Event('online'));
    });
    try{
      await apply(id);
      await reflect();
      await Promise.race([blocked.promise,page.waitForTimeout(15000).then(()=>{throw Error('A did not request artwork')})]);
      const latest=await apply(second.id);
      await reflect();
      await wait(second.id);
      release.resolve();
      await page.waitForTimeout(400);
      assert.equal(native(),latest);
      assert.equal(choice(),second.id);
      assert.equal(await painted.evaluate(i=>getComputedStyle(i).backgroundImage),blue);
    }finally{release.resolve()}
    console.log(mode,'late A after B passed');
    await studio.locator('#generatePage').click();
    const row=studio.locator('.sun-row').filter({has:studio.getByText('Emby',{exact:true})});
    await row.getByRole('button',{name:'沿用当前'}).click();
    for(let n=0;n<2;n++){
      const [response]=await Promise.all([studio.waitForResponse(r=>r.url()===origin+'/sun/apply'),
        row.getByRole('button',{name:'应用',exact:true}).click()]);
      const result=await response.json();
      assert.equal(result.overlay,'pending',result.error);
      assert.match(native(),/#icon-themes-icon=/);
      const autos=studioDb.prepare("SELECT id,icons FROM themes WHERE name='已替换图标'").all();
      assert.equal(autos.length,1);
      assert.equal(Object.keys(JSON.parse(autos[0].icons)).length,1);
      await reflect();
      await wait(autos[0].id);
    }
    console.log(mode,'individual project applied twice, one theme and one project');
    const unpaired=await post('/sun/applyTheme',{theme:second.id});
    assert.equal(unpaired.overlay,'unpaired');
    console.log(mode,'UI Docker A -> failure -> offline B -> reconnect -> repeat B -> refresh passed');
  }finally{db.close();studioDb.close()}
}
