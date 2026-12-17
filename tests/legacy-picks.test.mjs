import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {mkdtempSync,mkdirSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {adoptedKeys,identifier} from '../scripts/catalog-private.mjs';
import {readStudioIcon} from '../scripts/catalog-binding.mjs';
import {sunPanel} from '../sunpanel.mjs';
import {sunBridge} from '../bridge.mjs';

test('旧版私有项目标识只按唯一的标准名称或别名升级',()=>{
 const registry=new Map([
  ['x',{title:'X',aliases:['Twitter','共用名称']}],
  ['other',{title:'其他',aliases:['共用名称']}]
 ]);
 const keys=adoptedKeys(registry);
 assert.equal(keys.get('custom-d228cb69781a8caf78912b704e4a9477'),'x');
 assert.equal(keys.get('custom-'+identifier('twitter')),'x');
 assert.equal(keys.get('custom-'+identifier('共用名称')),null);
});

test('旧工作室的 X 卡片可单独修复并跟随整套换图，未知标识和其他账号保持原样',async t=>{
 const dir=mkdtempSync(join(tmpdir(),'legacy-icon-'));
 const file=join(dir,'database/database.db');
 mkdirSync(join(dir,'database'));
 const history=new DatabaseSync(':memory:'),panel=new DatabaseSync(file);
 let studio;
 t.after(()=>{history.close();panel.close();studio?.close();rmSync(dir,{recursive:true,force:true})});
 panel.exec(`CREATE TABLE open_api_token(token TEXT,user_id INTEGER,deleted_at TEXT);
 INSERT INTO open_api_token VALUES('fixture',1,NULL);
 CREATE TABLE item_card(id INTEGER PRIMARY KEY,user_id INTEGER,micro_app_id TEXT,title TEXT,only_name TEXT,card_data TEXT,deleted_at TEXT,updated_at TEXT)`);
 const initial='data:image/png;base64,AAAA#icon-themes=sun-private-'+'a'.repeat(32)+'&key=custom-';
 const insert=panel.prepare("INSERT INTO item_card VALUES(?,?,'0',?,'',?,NULL,NULL)");
 const card=key=>JSON.stringify({icon:{type:2,src:initial+key}});
 const legacy=card(identifier('x')),unknown=card(identifier('not-in-the-catalog'));
 insert.run(83,1,'改过名字',legacy);
 insert.run(84,1,'X',unknown);
 insert.run(85,2,'X',legacy);
 const read=id=>panel.prepare('SELECT card_data FROM item_card WHERE id=?').get(id).card_data;
 const bridge=sunBridge(dir,history,id=>sun.picture(id));
 const sun=sunPanel(dir,()=>assert.fail(),null,bridge,{read:()=>'fixture'});
 studio=new DatabaseSync(join(dir,'sunpanel.db'),{readOnly:true});
 const item=studio.prepare("SELECT item FROM catalog_keys WHERE key='x'").get().item;
 const theme=key=>studio.prepare("SELECT theme FROM catalog_installs WHERE slug=?").get(key).theme;
 const small=async key=>{
  const master=(await sun.action('theme',{theme:theme(key)}))[item];
  return sun.smallFor(master)||master;
 };
 const luminous=await small('sun-luminous'),macos=await small('sun-macos');
 assert.notEqual(luminous,macos);
 const current=()=>readStudioIcon(JSON.parse(read(83)).icon.src);
 await sun.action('refreshCatalog',{});
 assert.equal(read(83),legacy);
 await sun.action('apply',{id:item,image:luminous});
 assert.equal(current().key,'x');
 assert.equal(current().hash,luminous);
 assert.equal(current().single,true);
 await sun.action('applyTheme',{theme:theme('sun-macos')},()=>assert.fail());
 assert.equal(current().hash,macos);
 assert.equal(current().single,false);
 assert.equal(current().key,'x');
 assert.equal(read(84),unknown);
 assert.equal(read(85),legacy);
 const backups=history.prepare('SELECT card,icon FROM original_card_icons').all();
 assert.equal(backups.length,1);
 assert.equal(backups[0].card,83);
 assert.deepEqual(JSON.parse(backups[0].icon),JSON.parse(legacy).icon);
});
