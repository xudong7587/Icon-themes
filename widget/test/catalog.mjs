import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {PNG} from 'pngjs';
import {readIconBinding} from '../../scripts/catalog-binding.mjs';
import {studioIdentifier} from '../src/private-theme.js';
import {mockUserCache} from './host.mjs';

async function openEditor(page,mobile=false){
  await page.evaluate(mobile=>{
    // The native child card uses the same image form, mounted outside .sun-main.
    const editor=document.createElement('div');
    editor.className='n-modal';
    editor.id='native-editor';
    editor.innerHTML='<div class="edit-template-container"><form class="n-form">'+
      '<input type="radio" name="iconType" value="2" checked>'+
      '<div><span class="n-input"><input type="text" aria-label="图像地址" value="/old.png"></span>'+
      '<span class="n-upload"><input type="file" hidden></span></div>'+
      '<input type="text" maxlength="20" aria-label="标题"><button type="submit">保存</button></form></div>';
    if(mobile){
      const child=document.getElementById('unmatched');
      const field=editor.querySelector('[aria-label="图像地址"]');
      editor.querySelector('[aria-label="标题"]').value=child.querySelector('.item-card-title').textContent;
      const icon=child.querySelector('.item-icon');
      let pending=field.value=icon.querySelector('img')?.getAttribute('src') || field.value;
      field.addEventListener('input',()=>{pending=field.value});
      editor.addEventListener('submit',event=>{
        event.preventDefault();
        const image=new Image();
        image.src=pending;
        icon.replaceChildren(image);
        editor.remove();
      });
    }
    document.body.append(editor);
  },mobile);
  const form=page.locator('#native-editor');
  const picker=page.getByRole('dialog',{name:'从 Icon-themes 获取'});
  const select=picker.getByLabel('选择图标主题');
  const search=picker.getByLabel('按功能或名称推荐图标');
  const address=form.getByLabel('图像地址');
  const extraButton=picker.getByRole('button',{name:'选用 NoriTest',exact:true});
  const expectExtra=async({png},query='noritest')=>{
    await extraButton.locator('img[src="'+png+'"]').waitFor();
    assert.equal(await search.inputValue(),query);
  };
  const selectTheme=async name=>{
    // The first response can arrive before the cached and built-in entries merge.
    const option=select.locator('option').filter({hasText:name});
    await option.nth(1).waitFor({state:'detached'});
    await select.selectOption({label:await option.textContent()});
  };
  const open=form.getByRole('button',{name:'从 Icon-themes 获取'});
  if(mobile)await open.tap();
  else await open.click();
  return {form,picker,select,search,address,extraButton,expectExtra,selectTheme};
}

// Only the SDK user node crosses these contexts. Neither the local theme
// selection nor browser storage at the Studio origin is copied.
async function checkAccountCatalog(page,origin,account,red,blue,owner,change){
  const host=new URL(page.url()).origin,browser=page.context().browser();
  // A paired desktop may register its reader before opening the editor.
  const state=await page.context().storageState();
  const writes=account.writes.length;
  assert.ok(writes);
  const reader=JSON.parse(account.writes.at(-1));
  assert.deepEqual(Object.keys(reader).sort(),['grant','origin','profile','studio']);
  assert.equal(reader.studio,origin);
  assert.equal(reader.origin,host);
  assert.ok(/^[a-f0-9]{32}$/.test(reader.profile));
  assert.ok(/^[a-f0-9]{64}$/.test(reader.grant));
  const local=state.origins.find(entry=>entry.origin===origin)?.localStorage;
  const token=local?.find(entry=>entry.name==='sun-picker#'+reader.profile)?.value;
  assert.ok(/^[a-f0-9]{64}$/.test(token) && account.writes.every(value=>!value.includes(token)));
  const contexts=[],errors=[];
  async function device(node){
    const context=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true});
    contexts.push(context);
    const tab=await context.newPage(),requests=[],authorizations=[];
    tab.setDefaultTimeout(8500);
    tab.on('pageerror',e=>errors.push(e.message));
    tab.on('request',req=>{
      const url=new URL(req.url());
      if(url.origin!==origin)return;
      requests.push(url.pathname);
      if(url.pathname==='/picker/catalog')authorizations.push(req.headerValue('authorization'));
    });
    const cache=await mockUserCache(tab,host,node);
    cache.set('builtin-theme-v1','sun-macos');
    // The receiving browser has never even opened the Studio settings.
    await tab.goto(page.url());
    await tab.locator('#valid .item-icon[data-sunny-icon]').waitFor({state:'attached'});
    const editor=await openEditor(tab,true);
    await editor.search.fill('NoriTest.com');
    return {...editor,tab,cache,requests,authorizations};
  }
  try{
    const stranger={reads:0,writes:[]},isolated=await device(stranger);
    const other=await device(account);
    const {tab,picker,search,select}=other;
    await picker.getByText('工作室 · 账号只读',{exact:true}).waitFor();
    await other.expectExtra(red,'NoriTest.com');
    assert.match(await select.locator('option:checked').textContent(),/Macos.*使用中/);
    assert.equal(await select.locator('option').filter({hasText:'Macos'}).count(),1);
    // The read-only phone sees edits to existing keys on the dashboard
    // and in the child-card picker. An unrelated account keeps its WebP.
    const checkRevision=async({png})=>{
      await search.fill('Emby');
      await picker.getByRole('button',{name:'选用 Emby',exact:true}).locator('img[src="'+png+'"]').waitFor();
      await tab.waitForFunction(src=>getComputedStyle(document.querySelector('#valid .item-icon')).backgroundImage.includes(src),png);
      assert.ok(await isolated.tab.locator('#valid .item-icon').evaluate(i=>getComputedStyle(i).backgroundImage.includes('.webp')));
    };
    await checkRevision(red);
    // Kimi is absent in the Studio copy. Both its bundled default and
    // its local primary must remain available without an internet connection.
    await search.fill('Kimi');
    for(const name of ['选用 Kimi']){
      const img=picker.getByRole('button',{name,exact:true}).locator('img');
      await img.waitFor();
      assert.match(await img.getAttribute('src'),/\/icons\/[a-f0-9]{64}\.webp$/);
    }
    for(const query of ['NoriTest','https://www.noritest.com/home','NoriTest.com']){
      await search.fill(query);
      await other.expectExtra(red,query);
    }
    const saved=tab.locator('#unmatched .item-icon img');
    await other.extraButton.tap();
    await picker.waitFor({state:'detached'});
    assert.equal(await saved.count(),0);
    const field=await other.address.inputValue();
    await other.form.getByRole('button',{name:'保存',exact:true}).tap();
    await saved.waitFor();
    assert.equal(await saved.getAttribute('src'),field);
    const binding=readIconBinding(field);
    assert.match(binding.key,/^custom-[a-f0-9]{32}$/);
    assert.equal(binding.themeId,studioIdentifier(origin,reader.profile,owner));
    assert.ok(await saved.evaluate(async image=>{
      await image.decode();
      const ctx=document.createElement('canvas').getContext('2d');
      ctx.drawImage(image,0,0,1,1);
      const [r,g,b]=ctx.getImageData(0,0,1,1).data;
      return image.naturalWidth===256 && r>200 && g<50 && b<50;
    }));

    const again=await openEditor(tab,true);
    await again.search.fill('NoriTest.com');
    await again.expectExtra(red,'NoriTest.com');
    change();
    await again.expectExtra(blue,'NoriTest.com');
    await checkRevision(blue);
    await again.search.fill('NoriTest.com');
    assert.match(await again.select.locator('option:checked').textContent(),/Macos.*使用中/);
    await again.selectTheme('新增主题');
    await again.expectExtra(red,'NoriTest.com');
    assert.equal(await again.address.inputValue(),field);
    await again.extraButton.tap();
    await again.picker.waitFor({state:'detached'});
    assert.equal(readIconBinding(await again.address.inputValue()).key,binding.key);
    assert.equal(await saved.getAttribute('src'),field);
    await again.form.evaluate(form=>form.remove());

    // The phone still uses its built-in gallery, not the Studio theme iframe.
    await tab.getByRole('button',{name:'打开 Icon-themes',exact:true}).tap();
    await tab.getByRole('button',{name:'查看更多图标 Macos',exact:true}).tap();
    const detail=tab.locator('.library[aria-label="Macos"]');
    await detail.getByLabel('搜索主题或应用').fill('NoriTest.com');
    await detail.locator('img[alt="NoriTest"][src="'+blue.png+'"]').waitFor();
    assert.equal(await tab.locator('iframe[src*="/widget#"]').count(),0);
    assert.equal(other.cache.get('builtin-theme-v1'),'sun-macos');
    const dashboardArt=png=>tab.waitForFunction(src=>getComputedStyle(document.querySelector('#unmatched .item-icon')).backgroundImage.includes(src),png);
    await dashboardArt(blue.png);
    await detail.getByRole('button',{name:'‹ 返回'}).tap();
    await tab.getByRole('button',{name:'应用 新增主题',exact:true}).tap();
    await dashboardArt(red.png);
    assert.match(other.cache.get('builtin-theme-v1'),/^sun-private-[a-f0-9]{32}$/);
    await tab.reload();
    // The fixture does not persist a native card edit across reloads.
    await tab.locator('#unmatched .item-card-title').evaluate(el=>el.textContent='NoriTest');
    await dashboardArt(red.png);
    assert.ok(!other.cache.get('paired-write-v1'));
    assert.equal(account.writes.length,writes);
    assert.deepEqual([...new Set(other.requests.filter(path=>path.startsWith('/picker/')))],['/picker/catalog']);
    assert.ok(other.authorizations.length && (await Promise.all(other.authorizations)).every(auth=>auth==='Bearer catalog-'+reader.grant));
    assert.ok(stranger.reads>0);
    assert.deepEqual(stranger.writes,[]);
    assert.deepEqual(isolated.requests,[]);
    assert.equal(await isolated.extraButton.count(),0);
    assert.deepEqual(errors,[]);
    console.log('PASS touch phone, cross-theme NoriTest.com, saved origin, Macos update, local gallery, isolated account');
  }finally{for(const context of contexts)await context.close()}
}

// Exercise a live, paired picker without an open palette. The new pictures
// deliberately have no matching WebP in either ZIP and no catalog key.
export async function checkEditorCatalog(page,origin,post,database,userCache,account){
  async function picture(color){
    const data=Buffer.alloc(256*256*4,Buffer.from([...color,255]));
    const png='data:image/png;base64,'+PNG.sync.write({width:256,height:256,data}).toString('base64');
    const {image}=await post('/sun/stageIcon',{png});
    return {image,png};
  }
  const red=await picture([225,27,32]),blue=await picture([32,27,225]);
  const db=new DatabaseSync(database);
  // Several Studio theme reads can still be finishing when the phone fixture commits.
  db.exec('PRAGMA busy_timeout=8000');
  const original=db.prepare("SELECT id,name,icons FROM themes WHERE name IN ('拟物','磨砂玻璃','Macos')").all();
  const update=db.prepare('UPDATE themes SET icons=? WHERE id=?');
  const grants=db.prepare('SELECT * FROM picker_follows ORDER BY session');
  const before=grants.all(),choice=userCache.get('builtin-theme-v1');
  let item,extra,added;
  try{
    const {picker,select,search,address,extraButton,expectExtra,selectTheme}=await openEditor(page);
    await picker.getByText(/^工作室已连接|^工作室 · 账号只读$/).waitFor();
    await selectTheme('拟物');
    await search.fill('noritest');
    assert.equal(await extraButton.count(),0);

    // Publish both additions atomically while the editor is already searching.
    db.exec('BEGIN IMMEDIATE');
    item=db.prepare("INSERT INTO items(title,ref,image) VALUES('NoriTest','custom:noritest',?) RETURNING id").get(red.image).id;
    for(const t of original){
      const image=t.name==='磨砂玻璃'?blue.image:red.image;
      update.run(JSON.stringify({...JSON.parse(t.icons),[item]:image}),t.id);
    }
    extra=db.prepare("INSERT INTO themes(name,icons) VALUES('自建主题',?) RETURNING id").get(JSON.stringify({[item]:red.image})).id;
    db.exec('COMMIT');
    await expectExtra(red);
    await search.fill('Kimi');
    await picker.getByRole('button',{name:'选用 Kimi',exact:true}).waitFor();
    await search.fill('noritest');
    await selectTheme('磨砂玻璃');
    await expectExtra(blue);
    await selectTheme('自建主题');
    await expectExtra(red);
    // A second revision has no theme-list changes. Keep the manual choice.
    update.run(JSON.stringify({[item]:blue.image}),extra);
    await expectExtra(blue);
    assert.match(await select.locator('option:checked').textContent(),/自建主题/);
    assert.equal(await address.inputValue(),'/old.png');
    await extraButton.click();
    await picker.waitFor({state:'detached'});
    const binding=readIconBinding(await address.inputValue());
    assert.match(binding.key,/^custom-[a-f0-9]{32}$/);
    assert.match(binding.themeId,/^sun-private-[a-f0-9]{32}$/);
    if(account){
      // Only the standalone Studio theme has NoriTest when the phone first opens.
      const ios=original.find(t=>t.name==='Macos');
      const {item:kimi}=db.prepare("SELECT item FROM catalog_keys WHERE key='kimi'").get();
      const {item:emby}=db.prepare("SELECT item FROM catalog_keys WHERE key='emby'").get();
      const partial=JSON.parse(ios.icons);
      partial[emby]=red.image;
      assert.ok(partial[kimi]);
      delete partial[kimi];
      db.exec('BEGIN IMMEDIATE');
      for(const t of original)update.run(t===ios?JSON.stringify(partial):t.icons,t.id);
      update.run(JSON.stringify({[item]:red.image}),extra);
      db.exec('COMMIT');
      await checkAccountCatalog(page,origin,account,red,blue,extra,()=>{
        db.exec('BEGIN IMMEDIATE');
        update.run(JSON.stringify({...partial,[item]:blue.image,[emby]:blue.image}),ios.id);
        added=db.prepare("INSERT INTO themes(name,icons) VALUES('新增主题',?) RETURNING id").get(JSON.stringify({[item]:red.image})).id;
        db.exec('COMMIT');
      });
    }
    assert.equal(userCache.get('builtin-theme-v1'),choice);
    assert.deepEqual(grants.all(),before);
  }finally{
    if(db.isTransaction)db.exec('ROLLBACK');
    db.exec('BEGIN IMMEDIATE');
    for(const id of [extra,added])if(id)db.prepare('DELETE FROM themes WHERE id=?').run(id);
    for(const t of original)update.run(t.icons,t.id);
    if(item)db.prepare('DELETE FROM items WHERE id=?').run(item);
    db.exec('COMMIT');
    db.close();
    await page.locator('#native-editor').evaluateAll(nodes=>nodes.forEach(el=>el.remove()));
  }
}
