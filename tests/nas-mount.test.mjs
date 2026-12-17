// Exercise a real Studio and a disposable icon directory. No NAS, panel,
// cloud account or previously saved configuration is used by this test.
import test from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {randomBytes} from 'node:crypto';
import {once} from 'node:events';
import {existsSync,mkdirSync,mkdtempSync,readFileSync,renameSync,rmSync,writeFileSync} from 'node:fs';
import {createServer} from 'node:net';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {setTimeout as wait} from 'node:timers/promises';

test('绿联目录未挂载时隐藏设置并关闭相关接口，保留既有启用状态和主题数据',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'studio-mount-'));
  const root=join(dir,'icons'),detached=join(dir,'detached'),host='127.0.0.1';
  const password=randomBytes(20).toString('hex');
  const name='com.example.mountcheck.png',icon=readFileSync(new URL('../public/studio-icon-192.png',import.meta.url));
  let child,origin,cookie;
  async function stop(){
    if(!child || child.exitCode!==null || child.signalCode!==null)return;
    const closed=once(child,'exit');
    child.kill();
    await closed;
  }
  t.after(async()=>{await stop();rmSync(dir,{recursive:true,force:true})});
  const post=(route,data={})=>fetch(origin+route,{method:'POST',headers:{
    'Content-Type':'application/json',Origin:origin,...(cookie?{cookie}:{})
  },body:JSON.stringify(data)});
  const get=route=>fetch(origin+route,{headers:{cookie}});
  async function json(route,data){
    const res=await post(route,data);
    assert.equal(res.status,200,route);
    return res.json();
  }
  async function start(){
    const listener=createServer().listen(0,host);await once(listener,'listening');
    const port=String(listener.address().port);
    await new Promise(resolve=>listener.close(resolve));
    origin='http://'+host+':'+port;
    child=spawn(process.execPath,['app.mjs'],{stdio:'inherit',env:{
      DATA_DIR:dir,NAS_ROOT:root,SUN_CONF:join(dir,'no-panel'),MARKET_REPO:'',STUDIO_CLOUD_URL:'',
      LISTEN_HOST:host,PORT:port,PUBLIC_ORIGIN:origin,STUDIO_ADMIN_PASSWORD:password
    }});
    for(let i=0;i<150;i++){
      assert.equal(child.exitCode,null,'工作室应能在缺少挂载时启动');
      if(await fetch(origin+'/health').then(r=>r.ok,()=>false))break;
      await wait(100);
    }
    cookie=undefined;
    const login=await post('/login',{password});
    assert.equal(login.status,200);
    cookie=login.headers.get('set-cookie').split(';')[0];
  }
  async function absent(hash='a'.repeat(64)){
    const home=await get('/');
    assert.equal(home.status,200);
    assert.equal((await home.text()).includes('id="targetNas"'),false);
    assert.equal(Object.hasOwn(await json('/settings'),'nas'),false);
    for(const route of ['/settings/nas','/nas/list','/nas/folders','/nas/matchList','/nas/coverage','/nas/applyTheme']){
      assert.equal((await post(route,{enabled:true})).status,404,route);
    }
    for(const route of ['/nas-asset/'+hash,'/nas-draft/'+'b'.repeat(32)]){
      assert.equal((await get(route)).status,404,route);
    }
    assert.ok((await json('/sun/folders')).length>0);
    assert.equal(existsSync(root),false,'工作室不得自行补建挂载点');
  }
  await start();
  await absent();
  await stop();
  mkdirSync(root);
  writeFileSync(join(root,name),icon);
  await start();
  assert.equal((await (await get('/')).text()).includes('id="targetNas"'),true);
  const {nas}=await json('/settings');
  assert.equal(nas.mounted,true);
  assert.equal(nas.enabled,false);
  assert.equal((await json('/nas/coverage')).connected,false);
  assert.ok(!(await json('/nas/list')).items.some(row=>row.ref===name));
  assert.equal((await json('/nas/folders')).length,5);
  const enabled=await json('/settings/nas',{enabled:true});
  assert.equal(enabled.enabled,true);
  assert.equal(enabled.count,1);
  assert.equal((await json('/nas/coverage')).connected,true);
  const row=(await json('/nas/list')).items.find(item=>item.ref===name);
  assert.ok(row);
  assert.equal((await get('/nas-asset/'+row.image)).status,200);
  const config=readFileSync(join(dir,'nas.json'));
  renameSync(root,detached);
  await absent(row.image);
  await stop();
  await start();
  await absent(row.image);
  assert.deepEqual(readFileSync(join(dir,'nas.json')),config);
  assert.deepEqual(readFileSync(join(detached,name)),icon);
});
