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
