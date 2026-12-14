import {fileURLToPath} from 'node:url';
import {readFileSync} from 'node:fs';
import {loadCatalog} from '../../scripts/catalog.mjs';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import AdmZip from 'adm-zip';
import {createPicker} from '../../picker.mjs';
import {appConfig} from '../config/app.config.js';

for (const dock of [false, true]) {
  const config=appConfig(dock);
  test('分发包校验 '+config.microAppId,()=>{
    const archive=new AdmZip(fileURLToPath(new URL('../packages/'+config.microAppId+'-'+config.version+'.zip',import.meta.url)));
    const meta=JSON.parse(archive.readAsText('app.json')), js=archive.readAsText('main.js');
    assert.deepEqual(meta.permissions,['iframe']);
    assert.equal(meta.debug,false);
    assert.equal(meta.microAppId,config.microAppId);
    const icon=archive.readFile(meta.icon);
    assert.deepEqual(icon,readFileSync(new URL('../icon.png',import.meta.url)));
    assert.ok(icon.byteLength<=512*1024);
    assert.equal(icon.readUInt32BE(16),256);
    assert.equal(icon.readUInt32BE(20),256);
    assert.equal(meta.components.pages['themes-picker'].type,'main');
    assert.ok(meta.components.widgets['themes-card']);
    assert.ok(js.includes('.fixed-element'));
    assert.equal(js.includes('打开 Icon-themes'),!dock);
    assert.equal(js.includes('.item-card-box'),true);
    assert.ok(meta.appInfo.appName.startsWith('Icon-themes'));
    assert.ok(archive.toBuffer().length<6*1024**2);
    const images=archive.getEntries().filter(f=>f.entryName.startsWith('icons/'));
    assert.equal(images.length,new Set(loadCatalog().filter(t=>t.platform==='sun'&&t.builtin).flatMap(t=>t.icons.map(i=>i.small))).size);
    for(const file of images){
      assert.match(file.entryName,/^icons\/[a-f0-9]{64}\.webp$/);
      assert.equal(file.getData().toString('ascii',8,12),'WEBP');
    }
    assert.ok(!js.includes('nas-luminous') && !js.includes('主题提示词'));
    assert.doesNotMatch(js,/\bXMLHttpRequest\b|192\.168\./);
    for (const file of ['main','themes','card','dock','local-theme','gallery']) {
      // The SunPanel SDK itself can fetch its own localization resources.
      const own=readFileSync(new URL('../src/'+file+'.js',import.meta.url),'utf8');
      assert.doesNotMatch(own,/\bfetch\(|\bXMLHttpRequest\b|\beval\(/);
    }
  });
}
test('配对、最小权限、市场、批量应用、撤销和修改密码失效',async()=>{
  const db=new DatabaseSync(':memory:');
  let version='v1';
  const actions=[];
  const picker=createPicker({lastWrite:()=>1722222222222,action:async(op,data)=>{
    actions.push(op);
    if(op==='pickerThemes')return [{id:2}];
    if(op==='market')return {themes:[{slug:'test'}]};
    if(op==='install')return {id:4};
    if(op==='applyTheme')return {applied:{1:'small',2:'small2'},changed:1};
    throw Error('unexpected '+op);
  }},db,()=>version,()=>30);
  const pair=async()=>{
    const {code,proof}=await picker('pair',{});
    await assert.rejects(picker('approve',{code},false));
    await assert.rejects(picker('exchange',{code,proof:'wrong'}));
    assert.deepEqual(await picker('exchange',{code,proof}),{waiting:true});
    await picker('approve',{code},true);
    const {token}=await picker('exchange',{code,proof});
    await assert.rejects(picker('exchange',{code,proof}));
    return token;
  };
  for(const op of ['market','install','list','status','preview','coverage','apply','unpair']) {
    assert.ok((await picker(op,{},true,'')).unauthorized);
    assert.ok((await picker(op,{},false,'invalid')).unauthorized);
  }
  const token=await pair();
  const call=(op,data={})=>picker(op,data,false,token);
  assert.equal((await call('list')).themes[0].id,2);
  assert.deepEqual(await call('status'),{write:1722222222222});
  assert.equal((await call('market')).themes[0].slug,'test');
  assert.deepEqual(await call('install',{slug:'test'}),{id:4});
  assert.deepEqual(await call('apply',{theme:2}),{applied:2,changed:1});
  await assert.rejects(call('deleteTheme'));
  assert.deepEqual(actions,['pickerThemes','market','install','applyTheme']);
  await call('unpair');
  assert.ok((await call('market')).unauthorized);
  assert.ok((await call('status')).unauthorized);
  const second=await pair(),pending=await picker('pair',{});
  await picker('approve',pending,true);
  version='v2';
  assert.ok((await picker('install',{},false,second)).unauthorized);
  await assert.rejects(picker('exchange',pending));
  db.close();
});
