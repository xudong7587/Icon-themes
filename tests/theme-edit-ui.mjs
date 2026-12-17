// Called by match-ui.mjs inside its throwaway Studio. No external requests.
import assert from 'node:assert/strict';
import {join} from 'node:path';

export const editDescription='按媒体类型检索电影、音乐和照片';

export async function exerciseEdit({page,post,origin,requests,captures}){
  const {items,themes,references}=await post('/sun/list');
  const media=items.find(i=>i.ref==='catalog:mediaindex').id;
  const baidu=items.find(i=>i.ref==='catalog:baidu').id;
  const theme=name=>themes.find(t=>t.name===name).id;
  const open=theme=>post('/sun/openTheme',{theme});
  const current=theme('iOS4'),source=theme('Macos');
  const ios=await open(current),mac=await open(source);
  const original=await post('/sun/referenceIcons',{theme:null});
  const wrong=ios.icons[baidu],right=mac.icons[media];
  const title='单枚重绘';
  const copy=async(name,rows)=>(await post('/sun/copyTheme',{
    theme:current,version:ios.version,name,style:ios.style,setLayout:1,rows,
  })).id;
  // Two identical selected images. The desired reference must follow the project ID.
  const id=await copy(title,{[media]:{image:wrong},[baidu]:{image:wrong}});
  const sparse=await copy('只有百度网盘',{[baidu]:{image:wrong}});
  const button=name=>page.getByRole('button',{name,exact:true});
  const row=name=>page.locator('.sun-row').filter({has:page.getByText(name,{exact:true})});
  const target=row('MediaIndex'),other=row('百度网盘');
  const field=(row,name)=>row.getByLabel(name,{exact:true});
  const picker=field(target,'MediaIndex 参考来源'),mode=field(target,'MediaIndex 参考图用法');
  const generate=target.getByRole('button',{name:'生成三张'});
  const otherPicker=field(other,'百度网盘 参考来源'),otherMode=field(other,'百度网盘 参考图用法');
  const selected=target.locator('.sun-identity img');
  const refImage=async(row,hash)=>{
    const image=row.locator('.theme-reference img');
    await image.scrollIntoViewIfNeeded();
    await row.getByRole('button',{name:'生成三张',disabled:false}).waitFor();
    await image.evaluate(img=>img.decode());
    assert.equal(await image.getAttribute('src'),'/sun-asset/'+hash);
  };
  await page.locator('#gallery').click();
  await button('编辑主题 '+title).click();
  await picker.waitFor();
  const initial=await selected.getAttribute('src');
  await otherPicker.selectOption('');
  await otherMode.selectOption('accent');
  await refImage(other,original.icons[baidu]);
  await picker.selectOption(String(id));
  await refImage(target,(await open(id)).icons[media]);
  // A slow full theme must not re-enable generation after the user chose
  // a second source that lacks this project.
  const slow=theme('磨砂玻璃');
  const requestPath=origin+'/sun/referenceIcons';
  const gate=Promise.withResolvers();
  const waitForSlow=async route=>{
    if(route.request().postDataJSON().theme===slow)await gate.promise;
    await route.continue();
  };
  await page.route(requestPath,waitForSlow);
  try{
    const pending=page.waitForRequest(req=>req.url()===requestPath && req.postDataJSON().theme===slow);
    await picker.selectOption(String(slow));
    await pending;
    assert(await generate.isDisabled());
    await picker.selectOption(String(sparse));
    await target.getByText('未收录',{exact:true}).waitFor();
    const completed=page.waitForResponse(res=>res.url()===requestPath && res.request().postDataJSON().theme===slow);
    gate.resolve();
    await (await completed).finished();
    await page.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done))));
  } finally {
    gate.resolve();
    await page.unroute(requestPath,waitForSlow);
  }
  assert(await target.getByText('未收录',{exact:true}).isVisible());
  assert(await generate.isDisabled());
  assert.equal(await target.locator('.theme-reference img').count(),0);
  assert.equal(requests.length,0);
  await picker.selectOption('off');
  assert(await mode.isDisabled());
  assert(await generate.isEnabled());
  await picker.selectOption(String(source));
  await mode.selectOption('motif');
  await refImage(target,right);
  assert.equal(await selected.getAttribute('src'),initial);
  assert.equal(await otherPicker.inputValue(),'');
  assert.equal(await otherMode.inputValue(),'accent');
  await refImage(other,original.icons[baidu]);
  await field(target,'MediaIndex 的补充描述').fill(editDescription);
  for(const width of [1440,390,320]){
    await page.setViewportSize({width,height:900});
    await target.scrollIntoViewIfNeeded();
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),width);
    assert(await target.locator('.sun-ops,.theme-reference').evaluateAll(nodes=>nodes.every(n=>n.scrollWidth<=n.clientWidth+1)));
    if(captures)await page.screenshot({path:join(captures,'edit-reference-'+width+'.png')});
  }
  await page.setViewportSize({width:1440,height:900});
  const draw=async(referenceMode,image,hint)=>{
    const before=requests.length;
    const [result]=await Promise.all([page.waitForResponse(origin+'/sun/themeGenerate'),generate.click()]);
    assert(result.ok(),await result.text());
    const data=result.request().postDataJSON();
    assert.equal(data.id,media);
    assert.equal(data.referenceMode,referenceMode);
    assert.equal(data.referenceTheme,referenceMode==='off'?null:source);
    assert.equal(data.referenceImage,referenceMode==='off'?'':right);
    await button('MediaIndex 候选 1').waitFor();
    assert.equal(requests.length,before+1);
    const actual=requests.at(-1);
    assert.equal(actual.image,image);
    assert.match(actual.prompt,/应用名称：MediaIndex\n/);
    assert.match(actual.prompt,hint);
    assert.equal(await selected.getAttribute('src'),initial);
    await refImage(other,original.icons[baidu]);
    assert.equal(await other.locator('.sun-picks button').count(),0);
  };
  await draw('motif',right,/局部/);
  await mode.selectOption('palette');
  await draw('palette',null,/#[0-9a-f]{6}/i);
  await picker.selectOption('off');
  await draw('off',null,/按媒体类型检索/);
  await picker.selectOption(String(source));
  await mode.selectOption('shape');
  await refImage(target,right);
  page.once('dialog',dialog=>dialog.accept());
  const [save]=await Promise.all([page.waitForResponse(origin+'/sun/editTheme'),button('保存主题').click()]);
  assert(save.ok(),await save.text());
  await button('编辑主题 '+title).click();
  await refImage(target,right);
  assert.equal(await mode.inputValue(),'shape');
  assert.equal(await otherMode.inputValue(),'accent');
  assert.equal(await otherPicker.inputValue(),'');
  assert.equal(await selected.getAttribute('src'),initial);
  assert.deepEqual((await post('/sun/list')).references,references);
  await button('返回图库').click();
  for(const theme of [id,sparse])await post('/sun/deleteTheme',{theme,version:(await open(theme)).version});
  assert.deepEqual((await post('/sun/list')).themes,themes);
  console.log('单枚主题重绘验证通过。跨主题取图、缺图禁用、仅取配色、不参考、逐项保存和重新打开。');
}
