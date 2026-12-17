// Run through stdin in /app/scripts of the final Docker image. A clean,
// network-isolated fixture exercises both destinations without host mounts.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdirSync,readFileSync,readdirSync,mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {PNG} from 'pngjs';
import {assetMime,checkPng,loadCatalog,webpCatalog} from '../scripts/catalog.mjs';
import {readStudioIcon} from '../scripts/catalog-binding.mjs';
import {sunPanel} from '../sunpanel.mjs';
import {sunBridge} from '../bridge.mjs';
import {marketImage} from '../library.mjs';
import {checkedWebp} from '../scripts/catalog-variants.mjs';

assert.ok(webpCatalog);
assert.notEqual(process.getuid(),0);
assert.equal(process.env.MARKET_REPO,'');
assert.ok(!readdirSync('../catalog',{recursive:true}).some(f=>/\.png$|^assets\//.test(f)));
const dir=mkdtempSync(join(tmpdir(),'studio-webp-'));
const sha=b=>createHash('sha256').update(b).digest('hex');
mkdirSync(join(dir,'database'));
const history=new DatabaseSync(':memory:'),db=new DatabaseSync(join(dir,'database/database.db'));
let sun,nas;
try{
  db.exec(`CREATE TABLE open_api_token(token TEXT,user_id INTEGER,deleted_at TEXT);
    INSERT INTO open_api_token VALUES('fixture',1,NULL);
    CREATE TABLE item_card(id INTEGER PRIMARY KEY,user_id INTEGER,micro_app_id TEXT,title TEXT,only_name TEXT,
      card_data TEXT,deleted_at TEXT,updated_at TEXT);
    INSERT INTO item_card VALUES(1,1,'0','X','','{"url":"https://x.com"}',NULL,NULL)`);
  const bridge=sunBridge(dir,history,id=>sun.picture(id));
  const open=()=>sunPanel(dir,()=>assert.fail(),null,bridge,{read:()=>'fixture'});
  sun=open();
  const themes=loadCatalog();
  const original=sun.pickerThemes(true).find(t=>t.base==='sun-original').id;
  const originals=await sun.action('theme',{theme:original});
  const changes=sun.pickerItems(true,original,originals).filter(i=>i.revised).map(i=>i.key).sort();
  assert.deepEqual(changes,['dashy','dockercopilot','songloft']);
  const ios=themes.find(t=>t.id==='sun-ios4');
  const x=ios.icons.find(i=>i.key==='x');
  const id=sun.pickerThemes(true).find(t=>t.base===ios.id).id;
  const theme=await sun.action('openTheme',{theme:id});
  const item=Object.keys(theme.icons).find(k=>theme.icons[k]===x.small);
  assert.ok(item);
  assert.equal(assetMime(x.small),'image/webp');
  assert.equal(sha(marketImage(x.small)),x.small);
  assert.equal(sun.picture(x.small).mime,'image/webp');
  assert.ok(!sun.pickerItems(true,id,theme.icons).some(i=>i.revised));
  assert.deepEqual(await sun.action('themeSources',{images:Object.values(theme.icons)}),{missing:[],convert:[]});
  const files=readdirSync(join(dir,'images/sunpanel/library'));
  assert.ok(files.length>0 && files.every(n=>n.endsWith('.webp')));
  for(const file of files)checkedWebp(readFileSync(join(dir,'images/sunpanel/library',file),'base64'),256);
  await sun.action('applyTheme',{theme:id},()=>assert.fail('valid 256 WebP should be reused'));
  const icon=JSON.parse(db.prepare('SELECT card_data FROM item_card').get().card_data).icon;
  const {hash}=readStudioIcon(icon.src);
  const published=readFileSync(join(dir,'uploads/sunny-icons',hash+'.png'));
  assert.equal(checkPng(published,256,'Sun-Panel'),hash);
  assert.equal(sun.picture(x.small).mime,'image/webp');

  // A user's own master and the mixed theme must survive closing the store.
  const art=new PNG({width:640,height:640});
  for(let y=35;y<605;y++)for(let xx=35;xx<605;xx++){
    const i=4*(y*640+xx);art.data[i]=200;art.data[i+3]=255;
  }
  const bytes=PNG.sync.write(art);
  const {image}=await sun.action('stageIcon',{png:'data:image/png;base64,'+bytes.toString('base64')});
  const other=Object.keys(theme.icons).find(k=>k!==item);
  const copy=await sun.action('copyTheme',{theme:id,name:'Private fixture',style:theme.style,
    version:theme.version,setLayout:1,rows:{[item]:{image},[other]:{image:theme.icons[other]}}});
  sun.close();sun=open();
  const mine=await sun.action('theme',{theme:copy.id});
  assert.deepEqual(sun.picture(image).bytes,bytes);
  assert.equal(sun.picture(mine[item]).mime,'image/png');
  assert.equal(sun.picture(mine[item]).bytes.readUInt32BE(16),640);
  assert.equal(mine[other],theme.icons[other]);
  assert.equal((await sun.action('theme',{theme:id}))[item],x.small);

  const n=themes.find(t=>t.platform==='nas'),first=n.icons[0];
  let applied;
  nas=sunPanel(dir,null,{scope:'nas',devices:()=>[{mac:first.key+'.png',name:first.title,applied:first.small}],
    applyMany:async changes=>{applied=changes;return changes.map(i=>i.ref)}});
  const nid=(await nas.action('list',{})).themes.find(t=>t.name===n.name).id;
  await nas.action('applyTheme',{theme:nid});
  assert.equal(applied.length,1);
  assert.equal(applied[0].id,first.small);
  checkPng(applied[0].smallBytes,256,'NAS');
  assert.equal(nas.picture(first.small).mime,'image/webp');
  console.log('PASS WebP catalog, Studio revisions, Sun-Panel and NAS write-back, mixed local theme after restart');
}finally{
  nas?.close();sun?.close();history.close();db.close();
  rmSync(dir,{recursive:true,force:true});
}
