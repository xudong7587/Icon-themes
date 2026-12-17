import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {PNG} from 'pngjs';
import {candidateSheets} from '../sheets.mjs';
import {sunPanel} from '../sunpanel.mjs';

function fixture(t){
 const dir=mkdtempSync(join(tmpdir(),'studio-presets-'));
 const sheet='data:image/png;base64,'+PNG.sync.write({width:3,height:1,data:Buffer.alloc(12,255)}).toString('base64');
 const stores=[];
 t.after(()=>{
  for(const store of stores.reverse())store.close();
  rmSync(dir,{recursive:true,force:true});
 });
 return (nas=false)=>{
  const local=nas?{scope:'nas',devices:()=>[]}:null;
  const sheets=candidateSheets(join(dir,'images',nas?'nas-icons':'sunpanel'));
  const store=sunPanel(dir,async()=>({sheet}),local,null,null,sheets);
  stores.push(store);
  return store;
 };
}

test('共享预设按名称和原文删除，保留当前风格、候选图、同名主题和其他预设',async t=>{
 const open=fixture(t),sun=open(),nas=open(true);
 const {action}=sun;
 const {base,themes,items}=await action('list',{});
 const {name,id:theme}=themes.find(row=>row.name==='iOS4');
 const before=await action('openTheme',{theme});
 await assert.rejects(action('deletePreset',{name,style:before.style}),/预设/);
 const old={name,style:'旧内容'},updated={name,style:'已在另一个标签中修改'};
 await action('savePreset',old);
 await nas.action('savePreset',updated);
 await action('savePreset',{...updated,name:'留存'});
 await action('style',updated);
 const {file}=await action('generate',{id:items[0].id});
 const original=sun.draftImage(file);
 assert.ok(original);
 for(const input of [null,{},old,{name},{...updated,name:[name]},{...updated,style:[updated.style]}])
  await assert.rejects(action('deletePreset',input),/预设/);
 assert.equal((await action('list',{})).presets.length,2);
 await nas.action('deletePreset',updated);
 await assert.rejects(action('deletePreset',updated),/预设/);
 for(const store of [sun,nas,open()]){
  const state=await store.action('list',{});
  assert.deepEqual(state.presets.map(p=>p.name),['留存']);
  assert.equal(state.style,updated.style);
 }
 const after=await action('list',{});
 assert.equal(after.base,base);
 assert.equal(after.drafts[0].file,file);
 assert.deepEqual(sun.draftImage(file),original);
 assert.deepEqual(await action('openTheme',{theme}),before);
 await action('deletePreset',{...updated,name:'留存'});
 assert.deepEqual((await nas.action('list',{})).presets,[]);
});

test('风格缩略图只用同一主题的工作室项目，按原文关联预设，缺图时留空',async t=>{
 const sun=fixture(t)(),{action}=sun;
 const {themes,items}=await action('list',{});
 const studio=items.find(row=>row.ref==='catalog:icon-themes');
 const ios=themes.find(row=>row.name==='iOS4');
 const {style,icons,version}=await action('openTheme',{theme:ios.id});
 assert.ok(ios.styleIcon);
 assert.equal(ios.styleIcon,sun.smallFor(icons[studio.id]));
 assert.ok(sun.picture(ios.styleIcon));
 assert.ok(!Object.hasOwn(ios,'style'));
 assert.ok(!Object.hasOwn(ios,'master'));
 const other=items.find(item=>item.id!==studio.id&&icons[item.id]);
 const name='自建预设';
 await action('savePreset',{name,style});
 await action('savePreset',{name:'另一款',style:'无关联的自定义内容'});
 const {id}=await action('copyTheme',{theme:ios.id,version,
  name:'未包含工作室的主题',style:'新风格',rows:{[other.id]:{image:icons[other.id]}}});
 const next=await action('list',{});
 assert.equal(next.themes.find(row=>row.id===id).styleIcon,undefined);
 assert.equal(next.presets.find(row=>row.name===name).styleIcon,ios.styleIcon);
 assert.equal(next.presets.find(row=>row.name!==name).styleIcon,undefined);
});
