// Sample rendered states with real ZIP artwork before and after widget startup.
import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {chromium} from 'playwright';
import {loadCatalog} from '../../scripts/catalog.mjs';
import {createHost} from './host.mjs';

const {mock}=createHost(process.argv[2] || (process.env.MARKET_REPO?'packages/online':'packages'));
const boot=readFileSync(new URL('../host/first-paint.js',import.meta.url),'utf8');
const catalog=loadCatalog();
// Synology DSM is outside the gallery previews, so opening the picker cannot
// accidentally satisfy the deliberately delayed dashboard request.
const art=key=>'icons/'+catalog.find(t=>t.id==='sun-macos').icons.find(i=>i.key===key).small+'.webp';
const first=art('synology-dsm'),second=art('home-assistant');

function fixture(marker) {
  let observing=false;
  window.testUserCache={
    async get(key) {
      if(key==='builtin-theme-v1' && !observing){
        observing=true;
        for(let i=0;i<4;i++)await new Promise(resolve=>requestAnimationFrame(resolve));
      }
      return JSON.parse(localStorage.getItem(key));
    },
    async set(key,value){localStorage.setItem(key,JSON.stringify(value))}
  };
  if(!localStorage.getItem('builtin-theme-v1'))localStorage.setItem('builtin-theme-v1','"sun-macos"');
  document.addEventListener('readystatechange',()=>{
    if(document.readyState!=='interactive')return;
    const box=document.querySelector('#valid'),icon=box.querySelector('.item-icon');
    box.classList.add('item-card-size-1x1');
    box.querySelector('.item-card-title').textContent=localStorage.getItem('sample')||'Synology DSM';
    const wide=document.querySelector('#wide');
    wide.classList.add('item-card-size-1x2');
    wide.querySelector('.item-card-content').style.backgroundColor='rgb(12, 34, 56)';
    icon.style.cssText='width:64px;height:64px';
    icon.innerHTML='<span class="n-image" style="display:block;transition:all .3s"><img width="64" height="64" style="visibility:visible;transition:all .3s"></span>';
    const image=icon.querySelector('img');
    image.src='data:image/svg+xml,'+encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><rect width="64" height="64" fill="red"/></svg>');
    const original=icon.innerHTML;
    // A descendant can opt back into visibility even if its parent is hidden.
    // Opacity on an ancestor, however, applies to the whole subtree.
    function visible(node){
      if(!node.getClientRects().length || getComputedStyle(node).visibility!=='visible')return false;
      for(;node;node=node.parentElement)if(Number(getComputedStyle(node).opacity)===0)return false;
      return true;
    }
    window.intact=()=>icon.innerHTML===original && icon.querySelector('img')===image && image.naturalWidth===64;
    window.trace=[];
    function sample(){
      if(observing || window.withBoot){
        const native=visible(image) && image.naturalWidth>0;
        const bg=getComputedStyle(icon).backgroundImage;
        const themed=visible(icon) && bg!=='none';
        const state=themed ? (native?'double':['synology-dsm','home-assistant'].includes(icon.getAttribute(marker))?bg:'unmarked') : native?'native':'empty';
        if(window.trace.at(-1)!==state)window.trace.push(state);
      }
      requestAnimationFrame(sample);
    }
    requestAnimationFrame(sample);
  });
}

const browser=await chromium.launch({headless:true});
try {
  mock.listen(0,'127.0.0.1');
  await once(mock,'listening');
  const origin='http://127.0.0.1:'+mock.address().port;
  for(const dock of [false,true]){
    const base=origin+(dock?'/dock':'/standard');
    const marker=dock?'data-sunny-dock-icon':'data-sunny-icon';
    const context=await browser.newContext({serviceWorkers:'block'});
    const errors=[];
    context.on('weberror',e=>errors.push(e.error().message));
    const page=await context.newPage();
    page.setDefaultTimeout(8000);
    await page.addInitScript(fixture,marker);
    const delay=new Map([first,second].map(file=>[base+'/'+file,Promise.withResolvers()]));
    let fail=false,host=false,moduleGate,disabled=false;
    await context.route('**/*',async route=>{
      const url=route.request().url();
      if(new URL(url).origin!==origin){errors.push('unexpected network request');return route.abort()}
      if(host && url===base){
        const response=await route.fetch();
        const body=(await response.text()).replace('<main', '<body><script>window.withBoot=true;'+boot+'</script><main');
        return route.fulfill({response,body:disabled ? body.replace(/<script type="module">[\s\S]*?<\/script>/,'') : body});
      }
      if(moduleGate && url===base+'.js')await moduleGate.promise;
      if(fail && url===base+'/'+second)return route.abort();
      if(delay.has(url))await delay.get(url).promise;
      return route.continue();
    });
    const frames=()=>page.evaluate(async()=>{
      for(let i=0;i<4;i++)await new Promise(resolve=>requestAnimationFrame(resolve));
      return window.trace;
    });
    const state=file=>'url("'+base+'/'+file+'")';
    const until=expected=>page.waitForFunction(value=>window.trace.at(-1)===value,expected);
    const button=name=>page.getByRole('button',{name,exact:true});
    try {
      await Promise.all([page.waitForRequest(base+'/'+first),page.goto(base,{waitUntil:'domcontentloaded'})]);
      assert.deepEqual(await frames(),['empty'],'native artwork escaped during startup');
      // A delayed matched card cannot hold back a ready sibling or a gap.
      await page.locator('#wide .item-icon['+marker+'="lucky"]').waitFor({state:'attached'});
      assert.equal(await page.locator('#unmatched .item-icon').evaluate(i=>getComputedStyle(i).opacity),'1');
      delay.get(base+'/'+first).resolve();
      await until(state(first));
      await button('选择图标主题').click();
      await Promise.all([page.waitForRequest(base+'/'+second),page.evaluate(()=>{
        localStorage.setItem('sample','Home Assistant');
        document.querySelector('#valid .item-card-title').textContent='Home Assistant';
      })]);
      assert.deepEqual(await frames(),['empty',state(first)],'old theme disappeared before replacement');
      delay.get(base+'/'+second).resolve();
      await until(state(second));
      assert.deepEqual(await frames(),['empty',state(first),state(second)]);
      assert.ok(await page.evaluate(()=>window.intact()),'native image was modified');

      // A broken replacement must unmask just its own original on reload.
      fail=true;
      await Promise.all([page.waitForRequest(base+'/'+second),page.reload({waitUntil:'domcontentloaded'})]);
      await until('native');
      await page.locator('#wide .item-icon['+marker+'="lucky"]').waitFor({state:'attached'});
      assert.deepEqual(await frames(),['empty','native']);
      assert.ok(await page.evaluate(()=>window.intact()));
      assert.equal(await page.locator('#wide .item-card-content').evaluate(el=>getComputedStyle(el).backgroundColor),'rgb(12, 34, 56)');
      // On a cold load the original can be fully decoded long before the
      // micro-app even starts. Repeat with a missing then late micro-app.
      host=true;fail=false;
      for(const expired of (dock?[false]:[false,true])){
        moduleGate=Promise.withResolvers();
        await page.reload({waitUntil:'commit'});
        await page.waitForFunction(()=>window.intact?.());
        assert.deepEqual(await frames(),['empty']);
        if(expired)await until('native');
        moduleGate.resolve();
        await until(state(second));
        assert.deepEqual(await frames(),expired?['empty','native',state(second)]:['empty',state(second)]);
        assert.equal(await page.locator('#sunny-icon-start').count(),0);
      }
      disabled=true;
      await page.reload();
      await until('native');
      assert.deepEqual(await frames(),['empty','native']);
      assert.ok(await page.evaluate(()=>window.intact()));
      assert.deepEqual(errors,[]);
      console.log('PASS',dock?'dock':'standard','startup, single-layer switch, failed image fallback and native DOM');
    } finally {
      moduleGate?.resolve();
      for(const gate of delay.values())gate.resolve();
      await context.close();
    }
  }
} finally {
  mock.close();
  await browser.close();
}
