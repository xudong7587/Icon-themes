import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdtempSync,mkdirSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import test from 'node:test';
import {PNG} from 'pngjs';
import {nasAdapter} from '../nas.mjs';
import {candidateSheets} from '../sheets.mjs';
import {sunPanel} from '../sunpanel.mjs';

const digest=bytes=>createHash('sha256').update(bytes).digest('hex');
const png=width=>PNG.sync.write({width,height:1,data:Buffer.alloc(width*4,255)});
const sheet='data:image/png;base64,'+png(3).toString('base64');

test('整套生成按载入的主题取图，默认项目原标，缺图或关闭参考不发送图片',async t=>{
 const dir=mkdtempSync(join(tmpdir(),'sunny-references-'));
 const requests=[];
 async function generate(...args){
  requests.push(args[4]?digest(args[4].bytes):null);
  return {sheet};
 }
 const sun=sunPanel(dir,generate,null,null,null,candidateSheets(join(dir,'images/sunpanel')));
 const db=new DatabaseSync(join(dir,'sunpanel.db'));
 t.after(()=>{db.close();sun.close();rmSync(dir,{recursive:true,force:true})});
 const {action}=sun;
 const {items,themes}=await action('list',{});
 const original=await action('referenceIcons',{});
 assert.equal(original.name,'项目原标');
 const theme=themes.find(row=>row.name==='iOS4').id;
 const loaded=await action('referenceIcons',{theme});
 const {id}=items.find(i=>original.icons[i.id]&&loaded.icons[i.id]&&original.icons[i.id]!==loaded.icons[i.id]);
 const missing=items.find(i=>!original.icons[i.id]&&loaded.icons[i.id]);
 const params={id,description:'流媒体'};
 // Deliberately leave a different theme applied on the device.
 db.prepare('UPDATE items SET image=? WHERE id=?').run(loaded.icons[id],id);
 await action('reference',{all:true,enabled:true});
 const first=await action('generate',params);
 assert.equal(requests.at(-1),original.icons[id]);
 assert.equal((await action('generate',params)).file,first.file);
 assert.equal(requests.length,1);
 const custom={...params,referenceTheme:theme,referenceImage:loaded.icons[id]};
 const second=await action('generate',custom);
 assert.notEqual(second.file,first.file);
 assert.equal(requests.at(-1),loaded.icons[id]);
 const count=requests.length;
 await assert.rejects(action('generate',{...custom,referenceImage:original.icons[id]}),/参考图已变更/);
 await assert.rejects(action('generate',{...params,ids:[missing.id]}),/同组图标/);
 await assert.rejects(action('generate',{...params,referenceTheme:99999}),/参考主题已删除/);
 assert.equal(requests.length,count);
 await action('generate',{id:missing.id});
 assert.equal(requests.at(-1),null);
 await action('reference',{id,enabled:false});
 await action('generate',{...custom,referenceImage:''});
 assert.equal(requests.at(-1),null);
 await action('reference',{id,enabled:true});
 const {version,style}=await action('openTheme',{theme});
 await action('themeGenerate',{theme,version,id,style});
 assert.equal(requests.at(-1),loaded.icons[id]);
 db.prepare('UPDATE themes SET name=? WHERE id=?').run('改过名的原标',original.theme);
 assert.deepEqual((await action('referenceIcons',{})).icons,original.icons);
 const {version:originalVersion}=await action('openTheme',{theme:original.theme});
 await action('deleteTheme',{theme:original.theme,version:originalVersion});
 await action('generate',{id,refresh:true});
 assert.equal(requests.at(-1),null);

 const root=join(dir,'icons');
 mkdirSync(root);
 const bytes=png(1),file='com.ugreen.music.png';
 writeFileSync(join(root,file),bytes);
 const nas=nasAdapter(root,dir);
 nas.configure(true);
 const ug=sunPanel(dir,generate,nas,null,null,candidateSheets(join(dir,'images/nas-icons')));
 try{
  const listing=await ug.action('list',{});
  const music=listing.items.find(i=>i.ref===file);
  const chosen=await ug.action('referenceIcons',{theme:listing.themes[0].id});
  await ug.action('apply',{id:music.id,image:chosen.icons[music.id]});
  const after=await ug.action('list',{});
  assert.equal(after.items.find(i=>i.id===music.id).image,chosen.icons[music.id]);
  await ug.action('reference',{id:music.id,enabled:true});
  await ug.action('generate',{id:music.id});
  assert.equal(requests.at(-1),digest(bytes));
  await ug.action('generate',{id:music.id,referenceTheme:chosen.theme});
  assert.equal(requests.at(-1),chosen.icons[music.id]);
 }finally{ug.close()}
});

test('编辑 MediaIndex 按项目取指定主题的参考图，用法和保存只作用于该项',async t=>{
 const dir=mkdtempSync(join(tmpdir(),'sunny-editor-reference-'));
 const calls=[];
 const sun=sunPanel(dir,async (title,description,style,signal,image,direction)=>{
  calls.push({title,description,image:image?digest(image.bytes):null,direction});
  return {sheet};
 },null,null,null,candidateSheets(join(dir,'images/sunpanel')));
 const db=new DatabaseSync(join(dir,'sunpanel.db'));
 t.after(()=>{db.close();sun.close();rmSync(dir,{recursive:true,force:true})});
 const {action}=sun;
 const {items,themes}=await action('list',{});
 const media=items.find(item=>item.ref==='catalog:mediaindex').id;
 const baidu=items.find(item=>item.ref==='catalog:baidu').id;
 const source=themes.find(row=>row.name==='Macos').id;
 const target=themes.find(row=>row.name==='iOS4').id;
 const open=theme=>action('openTheme',{theme});
 const mac=await open(source),ios=await open(target);
 const original=await action('referenceIcons',{});
 const selected=mac.icons[media],wrong=ios.icons[baidu];
 assert.ok(selected && wrong && selected!==wrong && selected!==mac.icons[baidu]);
 // Simulate an existing theme whose saved MediaIndex drawing needs correcting.
 const copied=await action('copyTheme',{theme:target,version:ios.version,name:'待重绘',style:ios.style,
  setLayout:1,rows:{[media]:{image:wrong},[baidu]:{image:wrong}}});
 const theme=copied.id,editor=await open(theme);
 assert.equal(editor.icons[media],editor.icons[baidu]);
 const description='为影视、音乐建立搜索索引';
 const params={theme,id:media,style:editor.style,version:editor.version,description,
  referenceTheme:source,referenceImage:selected,referenceMode:'shape'};
 const draw=async overrides=>{
  const before=calls.length;
  await action('themeGenerate',{...params,...overrides});
  assert.equal(calls.length,before+1);
  const sent=calls.at(-1);
  assert.equal(sent.title,overrides.id===baidu?'百度网盘':'MediaIndex');
  assert.equal(sent.description,description);
  return sent;
 };
 // Explicit choices are independent of the whole-theme generator's switch.
 await action('reference',{all:true,enabled:false});
 for(const [referenceMode,hint] of [['shape',/轮廓/],['motif',/局部/],['accent',/实物/]]){
  const sent=await draw({referenceMode});
  assert.equal(sent.image,selected);
  assert.match(sent.direction,hint);
 }
 const palette=await draw({referenceMode:'palette'});
 assert.equal(palette.image,null);
 assert.match(palette.direction,/#[0-9a-f]{6}/i);
 const other=await draw({id:baidu,referenceImage:mac.icons[baidu]});
 assert.equal(other.image,mac.icons[baidu]);
 const current=await draw({referenceTheme:theme,referenceImage:editor.icons[media]});
 assert.equal(current.image,editor.icons[media]);
 assert.equal((await action('list',{})).references.all,false);
 await action('reference',{all:true,enabled:true});
 const disabled=await draw({referenceTheme:null,referenceMode:'off',referenceImage:''});
 assert.equal(disabled.image,null);
 // Keep an unrelated entry present, even after removing this one from the source.
 const update=db.prepare('UPDATE themes SET icons=? WHERE id=?');
 const logos={...original.icons};
 delete logos[media];
 assert.ok(logos[baidu]);
 update.run(JSON.stringify(logos),original.theme);
 const attempts=calls.length;
 for(const fields of [
  {referenceImage:mac.icons[baidu]}, {referenceImage:undefined}, {referenceMode:'invented'},
  {referenceTheme:null,referenceImage:''}, {referenceTheme:null,referenceImage:logos[baidu]},
  {referenceTheme:null,referenceMode:'palette',referenceImage:''}, {referenceTheme:999999}
 ]){
  await assert.rejects(action('themeGenerate',{...params,...fields}));
 }
 assert.equal(calls.length,attempts,'无效参考不可触发图像服务');
 assert.equal((await draw({referenceTheme:null,referenceMode:'off',referenceImage:''})).image,null);
 update.run(JSON.stringify({...logos,[media]:ios.icons[media]}),original.theme);
 assert.equal((await draw({referenceTheme:null,referenceImage:ios.icons[media]})).image,ios.icons[media]);
 const rows={
  [media]:{image:editor.icons[media],referenceTheme:source,referenceMode:'motif',description},
  [baidu]:{image:editor.icons[baidu],referenceTheme:null,referenceMode:'off'}
 };
 const save={theme,version:editor.version,style:editor.style,setLayout:1,rows};
 const copy=await action('copyTheme',{...save,name:'另存'});
 assert.deepEqual((await open(theme)).details,editor.details);
 await action('editTheme',{...save,name:editor.name});
 for(const id of [copy.id,theme]){
  const {details}=await open(id);
  assert.equal(details[media].referenceTheme,source);
  assert.equal(details[media].referenceMode,'motif');
  assert.equal(details[baidu].referenceMode,'off');
 }
 assert.equal((await action('list',{})).references.all,true);
});
