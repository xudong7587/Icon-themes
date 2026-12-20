import {createServer} from 'node:http';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import AdmZip from 'adm-zip';
import {appConfig} from '../config/app.config.js';

// Keep large SDK snapshots across reloads, isolated to one test dashboard.
// Playwright installs bindings in subframes too, so check the caller in Node.
export async function mockUserCache(page,origin,account) {
  const data=new Map();
  await page.exposeBinding('testCacheAccess',({frame},op,key,value,entry)=>{
    if(frame!==page.mainFrame() || new URL(frame.url()).origin!==origin)
      throw Error('Only the test dashboard may use its cache');
    if(op==='get')return data.get(key);
    if(op==='set'){data.set(key,value);return}
    // Only this user node is shared between the two independent dashboards.
    if(account?.art && key==='iconCatalog' && value!=='reader'){
      if(op==='readNode')return account.art.get(value)||'';
      if(op==='writeNode'){account.art.set(value,entry);return}
    }
    if(account && key==='iconCatalog' && value==='reader'){
      if(op==='readNode'){account.reads++;return account.writes.at(-1) || ''}
      if(op==='writeNode' && typeof entry==='string'){account.writes.push(entry);return}
    }
    throw Error('Unexpected SDK storage operation');
  });
  await page.addInitScript(({host,shared})=>{
    if(window!==window.top || location.origin!==host)return;
    window.testUserCache={
      get:key=>window.testCacheAccess('get',key),
      set:(key,value)=>window.testCacheAccess('set',key,value)
    };
    if(shared)window.testDataNode={user:{
      getByKey:(node,key)=>window.testCacheAccess('readNode',node,key),
      setByKey:(node,key,value)=>window.testCacheAccess('writeNode',node,key,value)
    }};
  },{host:origin,shared:!!account});
  return data;
}

export function createHost(packages='packages') {
  const archives=new Map([true,false].map(dock=>{
    const {microAppId,version}=appConfig(dock);
    const filename=microAppId+'-'+version+'.zip';
    const bytes=readFileSync(join(packages,filename));
    return [dock,{filename,bytes,zip:new AdmZip(bytes)}];
  }));
  const uploads=new Map();
  const mock=createServer(async(req,res)=>{
    const dock=req.url.startsWith('/dock');
    const base=dock?'/dock':'/standard';
    const {zip}=archives.get(dock);
    const send=(type,data)=>{
      res.writeHead(data?200:404,{'Content-Type':type});
      res.end(data);
    };
    if(req.method==='POST' && req.url==='/test-upload'){
      const chunks=[];
      for await(const part of req)chunks.push(part);
      const path='/uploads/card/'+(uploads.size+1)+'.png';
      uploads.set(path,Buffer.concat(chunks));
      return send('text/plain',path);
    }
    if(uploads.has(req.url))return send('image/png',uploads.get(req.url));
    if(req.url===base) return send('text/html; charset=utf-8',hostPage(dock));
    if(req.url===base+'.js') return send('text/javascript',zip.readFile('main.js'));
    if(req.url===base+'/icon.png') return send('image/png',zip.readFile('icon.png'));
    const file=req.url.slice(base.length+1);
    if(req.url.startsWith(base+'/') && /^icons\/[0-9a-f]{64}\.webp$/.test(file)) return send('image/webp',zip.readFile(file));
    res.writeHead(404).end();
  });
  return {mock,archives};
}

// Minimal Sun-Panel window, cache API and ordinary link cards for Chromium tests.
function hostPage(dock) {
  return `<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1">
  <style>body{margin:0;background:linear-gradient(145deg,#6ba9de,#1d4f96);min-height:100vh}
  .item-card-content,.overflow-hidden{border-radius:16px;overflow:hidden}
  .item-icon,.item-icon .n-image,.item-icon img{border-radius:12px;overflow:hidden}
  .fixed-element>div{display:flex;position:fixed;top:14px;right:14px}.float-btn{background:#203b5e66;color:#fff;border-radius:8px;border:0}
  .item-card-box{width:94px;height:94px}.wrapper{max-width:96vw;width:960px;height:76vh;background:#263954;margin:auto}</style>
  <main class="sun-main"><div class="fixed-element"><div><button class="float-btn">···</button></div></div><div class="item-card-box"></div>
  <div class="item-card-box" id="valid"><div class="item-card-content"><div class="app-icon"><div class="item-icon"><span>E</span></div></div></div><div class="item-card-title">Emby Server</div></div>
  <div class="item-card-box" id="unmatched"><div class="item-card-content"><div class="app-icon"><div class="item-icon"><span>?</span></div></div></div><div class="item-card-title">unmatched</div></div>
  <div class="item-card-box" id="foreign"><div class="item-card-content"><div class="widget"><div class="item-icon">widget</div></div></div><div class="item-card-title">Emby</div></div>
  <div class="item-card-box" id="wide"><div class="item-card-content"><div class="app-icon"><div class="item-icon"><span>L</span></div><span class="n-ellipsis"><div class="font-semibold">Lucky</div></span></div></div></div>
  </main>
  <script type="module">
  import pkg from "/${dock?'dock':'standard'}.js";
  const {widgets,pages}=pkg.components;
  customElements.define('test-studio',widgets['themes-card'].component);
  customElements.define('test-window',pages['themes-picker'].component);
  const cache={get:k=>JSON.parse(localStorage.getItem('mock-'+k)),set:(k,v)=>localStorage.setItem('mock-'+k,JSON.stringify(v))};
  // Simulate the native uploader independently of the editor plugin.
  document.addEventListener('change',async e=>{
    if(!e.target.matches('.n-upload input[type=file]'))return;
    const field=e.target.closest('form').querySelector('.n-input input');
    const file=e.target.files[0];
    if(file.type!=='image/png')throw Error('Expected static PNG');
    const response=await fetch('/test-upload',{method:'POST',body:file});
    field.value=await response.text();
    field.dispatchEvent(new Event('input',{bubbles:true}));
  });
  const api={
    network:window.testNetwork,
    dataNode:window.testDataNode,
    localCache:{user:window.testUserCache || {get:async k=>cache.get(k),set:async(k,v)=>cache.set(k,v)}},
    window:{open:options=>{
      if(options.componentName!=='themes-picker')throw Error('window mismatch');
      const win=document.createElement('test-window');
      win.updateContext({api,language:'zh-CN',staticPath:'/${dock?'dock':'standard'}/'});
      const wrap=document.createElement('div');wrap.className='wrapper';wrap.append(win);document.body.append(wrap);
    }}
  };
  const card=document.createElement('test-studio');card.updateContext({api,language:'zh-CN',staticPath:'/${dock?'dock':'standard'}/'});
  document.querySelector('.item-card-box').append(card);
  </script>`;
}
