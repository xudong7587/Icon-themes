import {DatabaseSync} from 'node:sqlite';
import {createHash,randomBytes} from 'node:crypto';
import {createMatch,prepareIcon,editorReference,validReferenceMode} from './match.mjs';
import {library} from './library.mjs';
import {pngPicture} from './scripts/catalog-webp.mjs';
import {checkedWebp} from './scripts/catalog-variants.mjs';
import {adoptedKeys} from './scripts/catalog-private.mjs';
import {sharedLibrary} from './scripts/catalog-library.mjs';
import {defaultUpdates} from './scripts/catalog-updates.mjs';
import {loadCatalog,matchSuggestions,normalizeKeyword,sunThemeOrder} from './scripts/catalog.mjs';
import {copyFileSync,linkSync,mkdirSync,readFileSync,writeFileSync,renameSync,unlinkSync,existsSync,statSync} from 'node:fs';
const defaultStyle='生成三个独立的应用图标，背景完全透明。';
export function sunPanel(dir,generate,local,bridge,credentials,sheets,cloud){
 const nas=local?.scope==='nas';
 const prefix=nas?'/nas':'/sun';
 const db=new DatabaseSync(dir+(nas?'/nas-icons.db':'/sunpanel.db'));
 // A short external SQLite commit can overlap a read-only catalog poll.
 if(!nas)db.exec('PRAGMA busy_timeout=250');
 db.exec(`CREATE TABLE IF NOT EXISTS settings(k TEXT PRIMARY KEY,v TEXT);
 CREATE TABLE IF NOT EXISTS images(id TEXT PRIMARY KEY,mime TEXT,bytes BLOB);
 CREATE TABLE IF NOT EXISTS items(id INTEGER PRIMARY KEY,title TEXT,ref TEXT UNIQUE,image TEXT);
 CREATE TABLE IF NOT EXISTS themes(id INTEGER PRIMARY KEY,name TEXT,icons TEXT);`);
 // Keep the random identity independent of titles, content revisions and
 // reusable SQLite row IDs. Every insert (including Save As) starts fresh.
 db.exec(`CREATE TABLE IF NOT EXISTS theme_identity(
   theme INTEGER PRIMARY KEY, code TEXT UNIQUE NOT NULL, market TEXT);
   CREATE TRIGGER IF NOT EXISTS theme_identity_create AFTER INSERT ON themes BEGIN
    INSERT OR REPLACE INTO theme_identity(theme,code) VALUES(new.id,'sun-'||lower(hex(randomblob(12))));
   END;
   CREATE TRIGGER IF NOT EXISTS theme_identity_remove AFTER DELETE ON themes BEGIN
    DELETE FROM theme_identity WHERE theme=old.id;
   END;
   INSERT INTO theme_identity(theme,code) SELECT id,'sun-'||lower(hex(randomblob(12))) FROM themes
     WHERE NOT EXISTS(SELECT 1 FROM theme_identity WHERE theme=themes.id);`);
 // A deleted theme's integer ID can be reused. Revoke its grants in the
 // same transaction, including when the theme is deleted outside the picker.
 if(!nas)db.exec(`CREATE TABLE IF NOT EXISTS picker_follows(
   session TEXT PRIMARY KEY,context TEXT UNIQUE NOT NULL,grant_hash TEXT NOT NULL,
   theme INTEGER NOT NULL,expires INTEGER NOT NULL);
   CREATE TRIGGER IF NOT EXISTS picker_forget_theme AFTER DELETE ON themes BEGIN
    DELETE FROM picker_follows WHERE theme=old.id;
   END;`);
 if(!db.prepare('PRAGMA table_info(themes)').all().some(c=>c.name==='editor'))db.exec("ALTER TABLE themes ADD COLUMN editor TEXT");
 const get=k=>k==='token'&&credentials?credentials.read():db.prepare('SELECT v FROM settings WHERE k=?').get(k)?.v||'';
 const set=(k,v)=>k==='token'&&credentials?credentials.save(v):db.prepare('INSERT OR REPLACE INTO settings VALUES(?,?)').run(k,v);
 const busy=new Set();
 const root=dir+'/images/'+(nas?'nas-icons':'sunpanel');
 for(const folder of ['library','drafts','themes','archive'])mkdirSync(root+'/'+folder,{recursive:true,mode:0o700});
 db.exec('CREATE TABLE IF NOT EXISTS files(id TEXT PRIMARY KEY,mime TEXT,ext TEXT); CREATE TABLE IF NOT EXISTS drafts(item INTEGER PRIMARY KEY,file TEXT,description TEXT)');
 function storeFile(bytes,mime){
  const id=createHash('sha256').update(bytes).digest('hex'),ext=({'image/png':'png','image/jpeg':'jpg','image/webp':'webp','image/svg+xml':'svg','image/x-icon':'ico'})[mime]||'img';
  const path=root+'/library/'+id+'.'+ext;
  if(!existsSync(path)){writeFileSync(path+'.tmp',bytes,{mode:0o600});renameSync(path+'.tmp',path)}
  db.prepare('INSERT OR IGNORE INTO files VALUES(?,?,?)').run(id,mime,ext);return id;
 }
 for(const row of db.prepare('SELECT id FROM images WHERE id NOT IN (SELECT id FROM files)').all()){
  const img=db.prepare('SELECT bytes,mime FROM images WHERE id=?').get(row.id);storeFile(img.bytes,img.mime);
 }
 db.exec('CREATE TABLE IF NOT EXISTS descriptions(item INTEGER PRIMARY KEY, value TEXT NOT NULL); INSERT OR IGNORE INTO descriptions SELECT item,description FROM drafts WHERE description IS NOT NULL');
 if(!get('descriptionMigration')){
  const insert=db.prepare('INSERT OR IGNORE INTO descriptions VALUES(?,?)');
  for(const {editor} of db.prepare('SELECT editor FROM themes WHERE editor IS NOT NULL ORDER BY id DESC').all())
   for(const [id,row] of Object.entries(JSON.parse(editor).details||{}))if(row.description)insert.run(id,row.description);
  set('descriptionMigration','1');
 }
 const pending=new Map(),inFlight=new Map();
 let generation=new AbortController(),generationId=get('generationId')||randomBytes(16).toString('hex');set('generationId',generationId);
 db.exec('CREATE TABLE IF NOT EXISTS prompt_presets(name TEXT PRIMARY KEY,style TEXT NOT NULL)');
 const styles=nas&&sheets?new DatabaseSync(dir+'/sunpanel.db'):db;
 if(styles!==db&&!get('sharedStylesMigrated')){
  const old=db.prepare('SELECT name,style FROM prompt_presets').all();
  if(get('style'))old.push({name:'绿联 NAS 原风格',style:get('style')});
  for(const preset of old){
   let name=preset.name,number=1;
   for(;;){
    const existing=styles.prepare('SELECT style FROM prompt_presets WHERE name=?').get(name);
    if(!existing||existing.style===preset.style)break;
    name=preset.name+' · NAS '+number++;
   }
   styles.prepare('INSERT OR IGNORE INTO prompt_presets VALUES(?,?)').run(name,preset.style);
  }
  set('sharedStylesMigrated','1');
 }
 db.exec('CREATE TABLE IF NOT EXISTS icon_apply_log(at INTEGER,ref TEXT,title TEXT,image TEXT,result TEXT)');
 db.exec('CREATE TABLE IF NOT EXISTS sun_applied(origin TEXT,ref TEXT,image TEXT,remote_url TEXT,PRIMARY KEY(origin,ref))');
 db.exec('CREATE TABLE IF NOT EXISTS icon_masters(small TEXT PRIMARY KEY,master TEXT NOT NULL)');
 db.exec('CREATE TABLE IF NOT EXISTS draft_styles(file TEXT PRIMARY KEY,style TEXT)');
 function discardUnused(file){
  if(db.prepare('SELECT 1 FROM drafts WHERE file=?').get(file))return;
  if(existsSync(draftPath(file)))unlinkSync(draftPath(file));
  db.prepare('DELETE FROM draft_styles WHERE file=?').run(file);
 }
 const draftSize=file=>sheets?sheets.size(file):statSync(draftPath(file)).size;
 const draftPath=file=>root+'/drafts/'+file+'.png';
 function archive(file){const dest=root+'/archive/'+file+'.png';if(!existsSync(dest))linkSync(draftPath(file),dest)}
 for(const {file} of db.prepare('SELECT DISTINCT file FROM drafts').all())if(!sheets&&existsSync(draftPath(file)))archive(file);
 function clearDraft(id){
  pending.delete(id);const row=db.prepare('SELECT file FROM drafts WHERE item=?').get(id);
  db.prepare('DELETE FROM drafts WHERE item=?').run(id);
  if(row)discardUnused(row.file);
 }
 function draftImage(file){if(!/^[a-f0-9]{32}$/.test(file))return;if(sheets)return sheets.read(file);const path=root+'/archive/'+file+'.png';if(existsSync(path))return readFileSync(path)}
 const factoryBase='在横向 3:1 画布上等分三个正方形，每格一个独立完整的图标。主体居中，保持自然比例，每格四周至少留出边长的 1/15 作为安全边距。配件、阴影和辉光全部收在本格内，三格视觉大小一致，分界线处留白，无文字编号或分隔线。'+'背景完全透明。';
 const base=()=>get('basePrompt')||factoryBase;
 const compose=style=>[base(),style].join('\n\n');
 const currentStyle=()=>styles.prepare("SELECT v FROM settings WHERE k='style'").get()?.v||defaultStyle;
 if(!get('styleVersion')){db.prepare('DELETE FROM settings WHERE k=? AND v IN (?,?)').run('style','简洁的立体应用图标，保留品牌辨识度，浅色哑光背景，柔和阴影，主体居中。','简洁立体，柔和浅色背景');set('styleVersion','2')}
 const items=()=>db.prepare('SELECT * FROM items ORDER BY id').all();
 let nasOriginals;
 function syncLocal(withOriginals=false){
  const devices=local.devices(withOriginals);
  const upsert=db.prepare('INSERT INTO items(ref,title,image) VALUES(?,?,?) ON CONFLICT(ref) DO UPDATE SET title=excluded.title,image=excluded.image WHERE title<>excluded.title OR image<>excluded.image');
  for(const device of devices)upsert.run(device.mac,device.name,device.applied||storeFile(device.bytes,'image/png'));
  if(withOriginals){
   const ids=new Map(items().map(i=>[i.ref,i.id]));
   nasOriginals={};
   for(const device of devices)if(device.originalBytes)nasOriginals[ids.get(device.mac)]=storeFile(device.originalBytes,'image/png');
  }
  return devices.map(device=>device.mac);
 }
 const safeName=name=>String(name).replace(/[\x00-\x1f/\\:*?"<>|]/g,'_').slice(0,70);
 function themeFiles(t){
  const folder=root+'/themes/'+t.id+'-'+safeName(t.name);
  mkdirSync(folder,{recursive:true,mode:0o700});
  const manifest=folder+'/index.json';
  const previous=existsSync(manifest)?JSON.parse(readFileSync(manifest,'utf8')):[];
  const icons=Object.entries(JSON.parse(t.icons));
  if(previous.length===icons.length&&icons.every(([key,id],index)=>previous[index]?.id===id&&previous[index].filename.startsWith(key+'-')))return previous;
  const entries=[];
  for(const [key,id] of icons){
   const file=db.prepare('SELECT ext FROM files WHERE id=?').get(id);if(!file)throw Error('主题图片缺失：'+id);
   const name=db.prepare('SELECT title FROM items WHERE id=?').get(key)?.title||key;
   const filename=key+'-'+safeName(name)+'.'+file.ext;
   const dest=folder+'/'+filename;
   const source=root+'/library/'+id+'.'+file.ext;
   if(!existsSync(dest)||statSync(dest).ino!==statSync(source).ino){
    if(existsSync(dest+'.tmp'))unlinkSync(dest+'.tmp');
    try{linkSync(source,dest+'.tmp')}catch(e){
     if(!['EXDEV','EPERM','ENOTSUP','EOPNOTSUPP'].includes(e.code))throw e;
     copyFileSync(source,dest+'.tmp');
    }
    renameSync(dest+'.tmp',dest);
   }
   entries.push({name,id,filename,src:prefix+'-asset/'+id});
  }
  writeFileSync(manifest+'.tmp',JSON.stringify(entries,null,2),{mode:0o600});renameSync(manifest+'.tmp',manifest);return entries;
 }
 const themes=()=>orderThemes(db.prepare('SELECT * FROM themes ORDER BY id DESC').all());
 function picture(id){const f=db.prepare('SELECT * FROM files WHERE id=?').get(id);return f&&{mime:f.mime,bytes:readFileSync(root+'/library/'+f.id+'.'+f.ext)}}
 // Catalog pairs were checked when built. Reuse them only while both
 // content hashes agree. Locally edited files may still have their old name.
 const packaged=loadCatalog().filter(t=>t.platform===(nas?'nas':'sun'));
 const checkedPairs=new Map(packaged.flatMap(t=>t.icons.map(i=>[i.master,i.small])));
 // A copied theme can still reference a verified WebP after an official update.
 // Never accept a newly uploaded file as a previously registered thumbnail.
 function validWebp(id,pic){
  if(pic?.mime!=='image/webp'||!webpReceipt.get(id))return false;
  if(createHash('sha256').update(pic.bytes).digest('hex')!==id)throw Error('WebP 图标已损坏');
  checkedWebp(pic.bytes.toString('base64'),256);
  return true;
 }
 function checkedIcon(source){
  const input=picture(source);
  if(validWebp(source,input))return {master:source,small:source};
  if(input?.mime!=='image/png')throw Error('请先将图标转为 PNG');
  const prior=db.prepare('SELECT small FROM shape_smalls WHERE master=?').get(source)?.small;
  let thumbnail;
  if(prior){
   try{thumbnail=picture(prior)?.bytes}catch(e){if(e.code!=='ENOENT')throw e}
  }
  const digest=bytes=>createHash('sha256').update(bytes).digest('hex');
  if(thumbnail&&checkedPairs.get(source)===prior&&digest(input.bytes)===source&&digest(thumbnail)===prior)
   return {master:source,small:prior};
  const pair=prepareIcon(input.bytes,thumbnail);
  const master=storeFile(pair.master,'image/png'),small=storeFile(pair.small,'image/png');
  db.prepare('INSERT OR REPLACE INTO shape_icons VALUES(?,?)').run(master,master);
  db.prepare('INSERT OR REPLACE INTO shape_smalls VALUES(?,?)').run(master,small);
  db.prepare('INSERT OR IGNORE INTO icon_masters VALUES(?,?)').run(small,master);
  checkedPairs.set(master,small);
  return {master,small};
 }
 function checkSelection(selected){
  const checked=new Map(),icons={};
  for(const [key,source] of Object.entries(selected)){
   if(!checked.has(source)){
    try{checked.set(source,checkedIcon(source).master)}
    catch(error){
     const name=db.prepare('SELECT title FROM items WHERE id=?').get(key)?.title||key;
     throw Error('「'+name+'」'+error.message);
    }
   }
   icons[key]=checked.get(source);
  }
  return JSON.stringify(icons);
 }
 function references(){return JSON.parse(get('references')||'{"all":false,"rows":{}}')}
 // A reference is scoped to this generation, independent of card artwork,
 // draft selections and the theme another tab might be previewing.
 function referenceIcons(theme){
  if(theme==null){
   if(nas){
    if(!nasOriginals)syncLocal(true);
    return {name:'绿联原图',icons:nasOriginals};
   }
   theme=originalCoverage()?.theme;
   if(!theme)return {name:'项目原标',icons:{}};
  }
  if(!Number.isSafeInteger(theme)||theme<1)throw Error('请选择参考主题');
  const row=db.prepare('SELECT name,icons FROM themes WHERE id=?').get(theme);
  if(!row)throw Error('参考主题已删除，请重新选择');
  const icons=JSON.parse(row.icons);
  if(!icons||typeof icons!=='object'||Array.isArray(icons))throw Error('参考主题项目记录无效');
  return {theme,name:row.name,icons};
 }
 function referenceFor(id,icons,refs){
  return sheets&&(refs.rows[id]??refs.all)&&Object.hasOwn(icons,id)?icons[id]||'':'';
 }
 function referencePicture(hash){
  if(!hash)return null;
  if(typeof hash!=='string'||!/^[a-f0-9]{64}$/.test(hash))throw Error('参考图无效，请重新选择');
  let file;
  try{file=picture(hash)}catch(e){if(e.code!=='ENOENT')throw e}
  if(!file||!['image/png','image/jpeg','image/webp'].includes(file.mime)||
     createHash('sha256').update(file.bytes).digest('hex')!==hash)
   throw Error('参考图已变更或不可用，请重新选择');
  return file;
 }
 function referenceSettings(row){
  if(!Object.hasOwn(row,'referenceMode')&&!Object.hasOwn(row,'referenceTheme')&&!Object.hasOwn(row,'referenceImage'))return;
  const {referenceTheme,referenceMode}=row;
  if(!validReferenceMode(referenceMode))throw Error('请选择有效的参考图用法');
  if(referenceTheme!==null&&(!Number.isSafeInteger(referenceTheme)||referenceTheme<1||referenceMode==='off'))
   throw Error('请选择有效的参考主题');
  return {referenceTheme,referenceMode};
 }
 function editReference(request,current){
  const choice=referenceSettings(request);
  // Older editors sent no row settings and used the global switch.
  if(!choice)return {reference:referencePicture(referenceFor(request.id,current,references()))};
  const {referenceTheme,referenceMode}=choice;
  let hash='';
  if(referenceMode!=='off'){
   // The item ID is shared by all themes. A sparse theme may have no drawing
   // for this project. Never substitute a neighbour or a card's active icon.
   const {icons}=referenceIcons(referenceTheme);
   if(!Object.hasOwn(icons,request.id)||!icons[request.id])throw Error('参考主题未收录此项目，请换一个来源或不使用参考图');
   hash=icons[request.id];
  }
  if(hash!==request.referenceImage)throw Error('参考图已变更，请重新载入参考主题');
  return editorReference(referenceMode,referencePicture(hash),request.style);
 }
 let application=null;
 const searchApps=new Map();
 if(!nas)for(const app of matchSuggestions()){
  for(const word of [app.key,app.title,...app.aliases]){
   searchApps.set(normalizeKeyword(word),app);
  }
 }
 // Search terms belong to the signed-in library, never to the on-disk
 // export, the public market or the widget. Send them only once per item.
 function themeRevision(){
  const hash=createHash('sha256');
  for(const {id,name,icons} of db.prepare('SELECT id,name,icons FROM themes ORDER BY id').iterate()){
   hash.update(JSON.stringify([id,name])).update(icons);
  }
  return hash.digest('hex');
 }
 function browseFolders(rows){
  if(nas&&!searchApps.size)for(const t of loadCatalog())if(t.platform==='nas'){
   for(const app of t.icons)searchApps.set(app.key,app);
  }
  const values=descriptions(),metadata={};
  for(const {id,title,key} of db.prepare('SELECT items.id,title,key FROM items LEFT JOIN catalog_keys ON items.id=catalog_keys.item').all()){
   const app=nas?searchApps.get(key)||searchApps.get(title):searchApps.get(normalizeKeyword(key))||searchApps.get(normalizeKeyword(title));
   metadata[id]={aliases:app?[app.title,app.key,...app.aliases]:[],tags:app?.tags||[],description:values[id]||app?.description||''};
  }
  const thumb=db.prepare('SELECT small FROM shape_smalls WHERE master=? UNION ALL SELECT small FROM theme_small_cache WHERE master=? UNION ALL SELECT small FROM icon_masters WHERE master=? LIMIT 1');
  return {revision:themeRevision(),metadata,themes:rows.map(t=>{
   const ids=Object.keys(JSON.parse(t.icons));
   const entries=themeFiles(t).map((entry,i)=>{
    const small=thumb.get(entry.id,entry.id,entry.id)?.small;
    return {...entry,item:ids[i],thumbnail:small&&small!==entry.id?prefix+'-asset/'+small:undefined};
   });
   return {id:t.id,name:t.name,entries};
  })};
 }
 function styleLibrary(){
  const presets=styles.prepare('SELECT name,style FROM prompt_presets ORDER BY name').all();
  // Use the project's stable key, never the drawing in the first row or a
  // similarly named project. Only the thumbnail hash leaves this lookup.
  const studio=nas?null:byIconKey('icon-themes');
  const byStyle=new Map();
  const rows=db.prepare(`SELECT id,name,json_extract(icons,?) AS master,
   CASE WHEN json_valid(editor) THEN json_extract(editor,'$.style') END AS style
   FROM themes ORDER BY id DESC`).all(studio?'$."'+studio.id+'"':null);
  const themes=orderThemes(rows).map(({id,name,master,style})=>{
   const styleIcon=master&&smallFor(master);
   if(!styleIcon)return {id,name};
   if(style&&!byStyle.has(style))byStyle.set(style,styleIcon);
   return {id,name,styleIcon};
  });
  for(const preset of presets)if(byStyle.has(preset.style))preset.styleIcon=byStyle.get(preset.style);
  return {presets,themes};
 }
 function descriptions(){
  const values=Object.fromEntries(db.prepare('SELECT item,value FROM descriptions').all().map(r=>[r.item,r.value]));
  if(!nas)for(const item of items()){
   const suggestion=searchApps.get(normalizeKeyword(item.title))?.description;
   if(suggestion&&!Object.hasOwn(values,item.id))values[item.id]=suggestion;
  }
  return values;
 }
 // Older Studio versions stored 256 px renders in theme_small_cache only.
 // Keep exact layouts tied to their own master, even if a later edit has
 // registered a different normalized version of the same source.
 function pickerSmall(master,title,makeSmall){
  const ids=[
   db.prepare('SELECT small FROM shape_smalls WHERE master=?').get(master)?.small,
   db.prepare('SELECT small FROM theme_small_cache WHERE master=?').get(master)?.small,
   db.prepare('SELECT small FROM icon_masters WHERE master=? ORDER BY rowid DESC LIMIT 1').get(master)?.small
  ];
  for(const id of new Set(ids)){
   if(!id)continue;
   let pic;
   try{pic=picture(id)}catch(e){if(e.code==='ENOENT')continue;throw e}
   if(validWebp(id,pic))return id;
   const bytes=pic?.bytes;
   if(pic?.mime==='image/png'&&bytes.length>=57&&bytes.readUInt32BE(16)===256&&bytes.readUInt32BE(20)===256&&
      createHash('sha256').update(bytes).digest('hex')===id)return id;
  }
  let bytes;
  try{bytes=makeSmall(picture(master))}
  catch{throw Error('无法生成「'+title+'」的小图，请在工作室检查这枚图标的 PNG 原图')}
  const small=storeFile(bytes,'image/png');
  db.prepare('INSERT OR REPLACE INTO shape_smalls VALUES(?,?)').run(master,small);
  db.prepare('INSERT OR REPLACE INTO theme_small_cache VALUES(?,?)').run(master,small);
  return small;
 }
 async function action(op,d,makeSmall,onWrite){
  if(op==='referenceIcons')return referenceIcons(d.theme);
  if(op==='themeChanges'){
   checkUpdates();
   const revision=themeRevision();
   return {revision,changed:revision!==d.revision};
  }
  if(op==='pickerThemes'||(op==='folders'&&d?.browse))checkUpdates();
  if(op==='market'||op==='install')return market(op,d);
  if(op==='coverage'){
   const connected=nas?local.settings().enabled:!!get('token');
   if(!connected)return {connected:false,missing:[]};
   const active=new Set(nas?syncLocal():refresh().refs);
   const all=themes().filter(t=>JSON.parse(t.editor||'{}').style?.trim()).map(t=>({id:t.id,icons:JSON.parse(t.icons)}));
   // The original marks collection only covers its published services. Use
   // the install receipt and stable item IDs, even if the theme was renamed.
   const original=nas?null:originalCoverage();
   const expected=original?.keys && new Set(original.keys.map(key=>byIconKey(key)?.id));
   return {connected:true,missing:items().filter(i=>active.has(i.ref)).map(i=>({
    id:i.id,name:i.title,themes:all.filter(t=>!t.icons[i.id] &&
     (!expected || t.id!==original.theme || expected.has(i.id))).map(t=>t.id)
   })).filter(i=>i.themes.length)};
  }
  if(op.startsWith('match')){
   if(nas&&op==='matchList')syncLocal();
   return match(op,d);
  }
  if(op==='applyProgress')return application?.key===d.key?application:{};
  if(local&&['list','save','folders'].includes(op))syncLocal(op==='list');
  if(local&&op==='settings')throw Error('此页面使用面板图片服务');
  if(op==='folders')return d?.browse===true?browseFolders(themes()):themes().map(t=>({id:t.id,name:t.name,entries:themeFiles(t)}));
  if(op==='applyLog')return {entries:db.prepare('SELECT * FROM icon_apply_log ORDER BY rowid DESC LIMIT 100').all()};
  if(op==='files'){
   const library=db.prepare('SELECT id,mime,ext FROM files ORDER BY rowid DESC').all().map(f=>({name:f.id+'.'+f.ext,url:prefix+'-asset/'+f.id,bytes:statSync(root+'/library/'+f.id+'.'+f.ext).size}));
   const drafts=db.prepare('SELECT d.file,i.title FROM drafts d JOIN items i ON i.id=d.item').all().map(f=>({name:f.title+' · 候选.png',url:prefix+'-draft/'+f.file,bytes:draftSize(f.file)}));
   return {library,drafts};
  }
  if(op==='clear'){if(d.all===true){for(const row of items())clearDraft(row.id)}else clearDraft(d.id);return {}}
  if(op==='description'){
   if(typeof d.value!=='string'||d.value.length>300||!db.prepare('SELECT 1 FROM items WHERE id=?').get(d.id))throw Error('补充描述无效');
   db.prepare('INSERT OR REPLACE INTO descriptions VALUES(?,?)').run(d.id,d.value);return {};
  }
  if(op==='stop'){
   generation.abort();generation=new AbortController();generationId=randomBytes(16).toString('hex');set('generationId',generationId);pending.clear();
   return {generationId};
  }
  if(op==='generationState')return {generationId};
  if(op==='savePreset'){
   const name=String(d.name||'').trim(),style=String(d.style||'').trim();if(!name||name.length>80||!style||style.length>2000)throw Error('请输入存档名称和提示词');
   styles.prepare('INSERT OR REPLACE INTO prompt_presets VALUES(?,?)').run(name,style);return {};
  }
  if(op==='deletePreset'){
   if(typeof d?.name!=='string'||!d.name.trim()||typeof d.style!=='string'||!d.style.trim())throw Error('请选择要删除的预设');
   // A second tab can replace a preset under the same name. Keep the current
   // generator text, drafts and saved theme editors independent of this entry.
   const result=styles.prepare('DELETE FROM prompt_presets WHERE name=? AND style=?').run(d.name,d.style);
   if(!result.changes)throw Error('预设已更新或删除，请刷新后重试');
   return {};
  }
  if(op==='saveDescriptions'){
   const entries=Object.entries(d.values||{}),exists=db.prepare('SELECT 1 FROM items WHERE id=?');
   if(entries.some(([id,v])=>!exists.get(id)||typeof v!=='string'||v.length>300))throw Error('补充说明无效');
   const save=db.prepare('INSERT OR REPLACE INTO descriptions VALUES(?,?)');db.exec('BEGIN');try{for(const [id,v] of entries)save.run(id,v);db.exec('COMMIT')}catch(e){db.exec('ROLLBACK');throw e}return {};
  }
  if(op==='basePrompt'){const value=d.reset?factoryBase:String(d.value||'').trim();if(!value||value.length>2000)throw Error('默认提示词需为 1–2000 字');set('basePrompt',value);return {base:value}}
  if(op==='reference'&&sheets){
   if(typeof d.enabled!=='boolean')throw Error('请选择参考图状态');
   const refs=references();
   if(d.all){refs.all=d.enabled;refs.rows={}}
   else{if(!db.prepare('SELECT id FROM items WHERE id=?').get(d.id))throw Error('找不到图标');refs.rows[d.id]=d.enabled}
   set('references',JSON.stringify(refs));return refs;
  }
  if(op==='pickerThemes')return pickerThemes();
  if(op==='list')return {references:sheets?references():undefined,base:base(),generationId,...styleLibrary(),descriptions:descriptions(),drafts:db.prepare('SELECT d.*,s.style FROM drafts d LEFT JOIN draft_styles s ON d.file=s.file').all(),items:items().map(i=>({...i,master:masterFor(i.image)})),url:get('url'),configured:!!get('token'),style:currentStyle()};
  if(op==='refreshCatalog'&&!local)return refresh();
  if(op==='settings'){
   const u=new URL(d.url);if(!['http:','https:'].includes(u.protocol)||u.username||u.password||u.search||u.hash||u.pathname!=='/')throw Error('请输入实例根地址');
   if(u.origin!==get('url')&&!d.token)throw Error('地址变更后请重新填写该实例的 Token');
   const token=d.token||get('token');if(!token||typeof token!=='string'||token.length>4096)throw Error('请输入 API Token');
   bridge({operation:'validate',token});
   set('url',u.origin);set('token',token);return {};
  }
  if(op==='style'){if(!d.style?.trim()||d.style.length>2000)throw Error('提示词需为 1–2000 字');styles.prepare("INSERT OR REPLACE INTO settings(k,v) VALUES('style',?)").run(d.style.trim());return {}}
  if(['openTheme','editTheme','copyTheme','deleteTheme','themeGenerate'].includes(op)){
   const t=db.prepare('SELECT * FROM themes WHERE id=?').get(d.theme);
   if(!t)throw Error('主题已删除');
   const version=createHash('sha256').update(JSON.stringify(t)).digest('hex');
   const icons=JSON.parse(t.icons),meta=JSON.parse(t.editor||'{}');
   if(op==='openTheme')return {name:t.name,icons,version,legacy:!t.editor,setLayout:meta.setLayout||0,style:meta.style??currentStyle(),details:meta.details||{}};
   if(version!==d.version)throw Error('主题已更新，请重新打开');
   if(op==='deleteTheme'){remove(t.id);db.prepare('DELETE FROM themes WHERE id=?').run(t.id);return {}}
   if(typeof d.style!=='string'||!d.style.trim()||d.style.length>2000)throw Error('请填写统一提示词（最多 2000 字）');
   if(op==='themeGenerate'){
    if(!Number.isSafeInteger(d.id)||d.id<1||Array.isArray(icons)||!Object.hasOwn(icons,d.id))throw Error('主题中没有此项');
    const item=db.prepare('SELECT title FROM items WHERE id=?').get(d.id);
    if(!item)throw Error('主题中没有此项');
    const description=String(d.description||'').slice(0,300);
    const {reference,direction}=await editReference(d,icons);
    const result=await generate(item.title,description,compose(d.style),undefined,reference,direction);
    const file=randomBytes(16).toString('hex'),bytes=Buffer.from(result.sheet.split(',')[1],'base64');
    if(bytes.readUInt32BE(0)!==0x89504e47)throw Error('服务未返回 PNG');
    if(sheets)sheets.save(file,bytes);else writeFileSync(root+'/archive/'+file+'.png',bytes,{mode:0o600});return {file};
   }
   const name=String(d.name||'').trim();if(!name||name.length>80)throw Error('主题名称为 1–80 字');
   if(op==='copyTheme'&&db.prepare('SELECT id FROM themes WHERE name=?').get(name))throw Error('该主题名已被使用，请填写新名称');
   if(name!==t.name&&db.prepare('SELECT id FROM themes WHERE name=? AND id<>?').get(name,t.id))throw Error('该主题名已被使用');
   const selected={},details={};
   for(const [id,row] of Object.entries(d.rows)){
    if(!Object.hasOwn(icons,id)||!db.prepare('SELECT 1 FROM files WHERE id=?').get(row.image))throw Error('主题图标无效');
    selected[id]=d.setLayout===1?row.image:normalized(row.image)||row.image;
    // Validate the source at generation time. A deleted source must not
    // prevent saving unrelated edits or copying the rest of the theme.
    const source=referenceSettings(row)??referenceSettings(meta.details?.[id]||{});
    details[id]={description:String(row.description||'').slice(0,300),file:/^[a-f0-9]{32}$/.test(row.file||'')?row.file:null,...source};
   }
   const value=checkSelection(selected),editor=JSON.stringify({style:d.style,setLayout:1,details});
   let id=t.id;
   if(op==='copyTheme'){
    id=Number(db.prepare('INSERT INTO themes(name,icons,editor) VALUES(?,?,?)').run(name,value,editor).lastInsertRowid);
   }else{
    db.prepare('UPDATE themes SET name=?,icons=?,editor=? WHERE id=?').run(name,value,editor,id);
   }
   themeFiles({id,name,icons:value});return {id};
  }
  if(op==='themeSources'){
   const sources=d.images||items().map(i=>masterFor(i.image));
   if(!Array.isArray(sources))throw Error('图标列表无效');
   const unique=[...new Set(sources)],file=db.prepare('SELECT mime FROM files WHERE id=?');
   return {missing:unique.filter(id=>!normalized(id)||!fullSmall(id)),
    convert:unique.filter(id=>file.get(id)?.mime!=='image/png'&&!webpReceipt.get(id))};
  }
  if(op==='stageIcon'){
   const m=/^data:image\/png;base64,([A-Za-z0-9+/=]+)$/.exec(d.png||'');if(!m)throw Error('无效图片');
   const bytes=Buffer.from(m[1],'base64');if(bytes.length<24||bytes.readUInt32BE(0)!==0x89504e47)throw Error('无效图片');const image=storeFile(bytes,'image/png');
   if(d.masterId&&picture(d.masterId)&&bytes.readUInt32BE(16)===256&&bytes.readUInt32BE(20)===256){
    db.prepare('INSERT OR REPLACE INTO theme_small_cache VALUES(?,?)').run(d.masterId,image);
    if(d.layoutVersion===3)db.prepare('INSERT OR REPLACE INTO shape_smalls VALUES(?,?)').run(d.masterId,image);
   }
   if(d.layoutSource&&picture(d.layoutSource)&&bytes.readUInt32BE(16)===640&&bytes.readUInt32BE(20)===640){
    const put=db.prepare(d.layoutVersion===3?'INSERT OR REPLACE INTO shape_icons VALUES(?,?)':'INSERT OR REPLACE INTO normalized_icons VALUES(?,?)');
    put.run(d.layoutSource,image);put.run(image,image);
   }
   return {image};
  }
  if(op==='save'){const name=String(d.name||'').trim();if(!name||name.length>80)throw Error('请填写主题名（最多 80 字）');const rows=items();if(!rows.length)throw Error('图标列表为空');const selected=d.selected||{};
   if(d.complete){
    if(rows.some(i=>!Object.hasOwn(selected,i.id)))throw Error('图标列表已变化，请重新保存');
    const existing=db.prepare('SELECT * FROM themes WHERE name=?').get(name);
    const version=existing?createHash('sha256').update(JSON.stringify(existing)).digest('hex'):null;
    if(version!==d.version)throw Error('主题已变化，请重新打开后保存');
   }
   for(const [id,image] of Object.entries(selected)){if(!rows.some(i=>String(i.id)===id)||typeof image!=='string'||!db.prepare('SELECT 1 FROM files WHERE id=?').get(image))throw Error('所选图标无效')}
   const previous=db.prepare('SELECT id FROM themes WHERE name=? ORDER BY id DESC LIMIT 1').get(name);
   if(previous&&(!d.complete||d.confirmOverwrite!==true))throw Error('同名主题已存在，请确认覆盖或换个名称');
   const icons=checkSelection(Object.fromEntries(rows.map(i=>{
    const source=selected[i.id]||masterFor(i.image);
    return [i.id,d.setLayout===1?source:normalized(source)||source];
   })));
   const details={};for(const row of db.prepare('SELECT item,file,description FROM drafts').all())details[row.item]={file:row.file,description:row.description};
   for(const [key,text] of Object.entries(d.descriptions||{}))if(Object.hasOwn(JSON.parse(icons),key))details[key]={...details[key],description:String(text).slice(0,300)};
   const editor=JSON.stringify({style:String(d.style||currentStyle()).slice(0,2000),setLayout:1,details});
   const id=previous?.id??Number(db.prepare('INSERT INTO themes(name,icons,editor) VALUES(?,?,?)').run(name,icons,editor).lastInsertRowid);
   if(previous)db.prepare('UPDATE themes SET editor=?,icons=? WHERE id=?').run(editor,icons,id);
   themeFiles({id,name,icons});return {id,updated:!!previous}}
  if(op==='applyTheme'){
   const theme=db.prepare('SELECT * FROM themes WHERE id=?').get(d.theme);
   if(!theme)throw Error('主题不存在');
   const icons=JSON.parse(theme.icons);
   const active=new Set(nas?syncLocal():activeRefs());
   const targets=items().filter(i=>icons[i.id]&&active.has(i.ref));
   const exact=JSON.parse(theme.editor||'{}').setLayout===1;
   const changes=targets.map(({id,ref,title})=>{
    const master=exact?icons[id]:normalized(icons[id])||icons[id];
    const image=makeSmall?pickerSmall(master,title,makeSmall):db.prepare('SELECT small FROM shape_smalls WHERE master=?').get(master)?.small;
    return {id,ref,title,image};
   });
   const missing=[...new Set(changes.filter(i=>!i.image).map(i=>icons[i.id]))];
   if(missing.length)return {missing};
   if(!changes.length)throw Error('没有匹配的应用，请检查连接并同步应用列表');
   if(changes.some(i=>busy.has(i.id)))throw Error('正在应用其他图标，请稍后重试');
   changes.forEach(i=>busy.add(i.id));
   const progress={key:d.key,prepared:0,total:changes.length};application=progress;
   try{
    const receipt={};
    const changed=nas?await local.applyMany(await Promise.all(changes.map(i=>
      nasArtwork(i.ref,i.image,exact?icons[i.id]:normalized(icons[i.id])||icons[i.id]))),
      count=>{progress.prepared=count}):await applyCards(changes,false,receipt);
    if(!Array.isArray(changed)||changed.some(ref=>typeof ref!=='string'))throw Error('NAS 同步服务需要更新');
    const update=db.prepare('UPDATE items SET image=? WHERE id=?'),audit=db.prepare('INSERT INTO icon_apply_log VALUES(?,?,?,?,?)');
    db.exec('BEGIN');try{for(const i of changes){update.run(i.image,i.id);audit.run(Date.now(),i.ref,i.title,i.image,changed.includes(i.ref)?'主题切换 · 复用文件':'已是当前图标')}db.exec('COMMIT')}catch(e){db.exec('ROLLBACK');throw e}
    if(!nas && receipt.write)onWrite?.({...receipt,theme:theme.id,revision:createHash('sha256').update(theme.icons).digest('hex')});
    return {applied:Object.fromEntries(changes.map(i=>[i.id,i.image])),changed:changed.length};
   }finally{changes.forEach(i=>busy.delete(i.id))}
  }

  if(op==='theme'){const row=db.prepare('SELECT icons FROM themes WHERE id=?').get(d.theme);if(!row)throw Error('找不到主题');return JSON.parse(row.icons)}
  const item=db.prepare('SELECT * FROM items WHERE id=?').get(d.id);if(!item)throw Error('找不到图标');
  if(op==='generate'){
   const description=String(d.description||'').trim().slice(0,300),style=compose(currentStyle());
   if(d.generationId!==undefined&&d.generationId!==generationId)throw Error('生成已停止，请刷新任务状态');
   const signal=generation.signal;
   const refs=references(),{icons}=referenceIcons(d.referenceTheme);
   const ref=referenceFor(item.id,icons,refs),cacheStyle=ref?JSON.stringify([style,ref]):style;
   if(d.referenceImage!==undefined&&ref!==d.referenceImage)throw Error('参考图已变更，请重新载入参考主题');
   const key=JSON.stringify([generationId,cacheStyle,description||item.title,description?'shared':item.id]);
   const ids=description&&Array.isArray(d.ids)?[...new Set([item.id,...d.ids])]:[item.id];
   if(ids.some(id=>!db.prepare('SELECT 1 FROM items WHERE id=?').get(id)))throw Error('找不到同组图标');
   if(ids.some(id=>referenceFor(id,icons,refs)!==ref))throw Error('同组图标的参考图已变更，请刷新页面');
   const ticket=Symbol();for(const id of ids)pending.set(id,ticket);
   try{
    let file=description&&!d.refresh&&db.prepare('SELECT d.file FROM drafts d JOIN draft_styles s ON s.file=d.file WHERE description=? AND style=? ORDER BY d.rowid DESC LIMIT 1').get(description,cacheStyle)?.file;
    if(!file){
     let job=inFlight.get(key);
     if(!job){
      job=(async()=>{
       const result=await generate(description||item.title,description,style,signal,referencePicture(ref));
       if(signal.aborted)throw Error('生成已停止');
       const bytes=Buffer.from(result.sheet.split(',')[1],'base64');if(bytes.readUInt32BE(0)!==0x89504e47)throw Error('服务未返回 PNG');
       const name=randomBytes(16).toString('hex');if(sheets)sheets.save(name,bytes);else{writeFileSync(draftPath(name),bytes,{mode:0o600});archive(name)}
       db.prepare('INSERT INTO draft_styles VALUES(?,?)').run(name,cacheStyle);return name;
      })().finally(()=>inFlight.delete(key));inFlight.set(key,job);
     }
     file=await job;
    }
    const active=ids.filter(id=>pending.get(id)===ticket);
    if(!active.length){setImmediate(()=>discardUnused(file));throw Error('请求已被替换或清空')}
    const old=new Set();
    db.exec('BEGIN');try{for(const id of active){
     const prev=db.prepare('SELECT file FROM drafts WHERE item=?').get(id);if(prev)old.add(prev.file);
     db.prepare('INSERT OR REPLACE INTO drafts VALUES(?,?,?)').run(id,file,description);
    }db.exec('COMMIT')}catch(e){db.exec('ROLLBACK');throw e}
    for(const name of old)discardUnused(name);return {file,ids:active};
   }finally{for(const id of ids)if(pending.get(id)===ticket)pending.delete(id)}

  }
  if(op!=='apply'||busy.has(item.id))throw Error('操作不可用或正在执行');
  busy.add(item.id);try{
   let id=d.image;
   if(d.png||d.jpeg){
    const m=/^data:(image\/(?:png|jpeg));base64,([A-Za-z0-9+/=]+)$/.exec(d.png||d.jpeg);if(!m)throw Error('图像格式无效');
    const bytes=Buffer.from(m[2],'base64');if(m[1]==='image/png'?bytes.readUInt32BE(0)!==0x89504e47:bytes.readUInt16BE(0)!==0xffd8)throw Error('图像无效');id=storeFile(bytes,m[1]);
   }
   if(d.master){
    const match=/^data:image\/png;base64,([A-Za-z0-9+/=]+)$/.exec(d.master);
    if(!match)throw Error('高清图标格式无效');
    const bytes=Buffer.from(match[1],'base64');
    if(bytes.length<24||bytes.readUInt32BE(0)!==0x89504e47)throw Error('高清图标格式无效');
    id=checkedIcon(storeFile(bytes,'image/png')).small;
   }else if(d.masterId&&picture(d.masterId))id=checkedIcon(d.masterId).small;
   else if(d.png)id=checkedIcon(id).small;
   if(!picture(id))throw Error('请先选择图标');
   if(nas)await local.applyMany([await nasArtwork(item.ref,id,masterFor(id))]);
   else {
    const receipt={};
    await applyCards([{ref:item.ref,image:id}],true,receipt);
    if(receipt.write)onWrite?.({...receipt,item:item.id,image:id});
   }
   db.prepare('UPDATE items SET image=? WHERE id=?').run(id,item.id);return {image:id};
  }finally{busy.delete(item.id)}
 }
 db.exec('CREATE TABLE IF NOT EXISTS theme_small_cache(master TEXT PRIMARY KEY,small TEXT NOT NULL)');
 db.exec('CREATE TABLE IF NOT EXISTS normalized_icons(source TEXT PRIMARY KEY,image TEXT NOT NULL)');
 db.exec('CREATE TABLE IF NOT EXISTS shape_icons(source TEXT PRIMARY KEY,image TEXT NOT NULL); CREATE TABLE IF NOT EXISTS shape_smalls(master TEXT PRIMARY KEY,small TEXT NOT NULL)');
 const webpReceipt=db.prepare(`SELECT 1 FROM files f JOIN shape_smalls s ON s.master=f.id AND s.small=f.id
   WHERE f.id=? AND f.mime='image/webp' AND f.ext='webp'`);
 const fullSmall=id=>db.prepare('SELECT small FROM shape_smalls WHERE master=?').get(normalized(id)||id)?.small;
 const normalized=id=>db.prepare('SELECT image FROM shape_icons WHERE source=?').get(id)?.image;
 const masterFor=id=>db.prepare('SELECT master FROM theme_small_cache WHERE small=? ORDER BY rowid DESC LIMIT 1').get(id)?.master||db.prepare('SELECT master FROM icon_masters WHERE small=?').get(id)?.master||id;
 const smallFor=master=>fullSmall(master)||db.prepare('SELECT small FROM theme_small_cache WHERE master=?').get(master)?.small||db.prepare('SELECT small FROM icon_masters WHERE master=? ORDER BY rowid DESC LIMIT 1').get(master)?.small;
 const {market,remove,orderThemes,resolveItem,syncCommunity,byIconKey,originalCoverage}=library({db,nas,items,storeFile,picture,cloud});
 // Restore legacy receipts. New drawings are served by the shared library.
 if(!nas)defaultUpdates({db,storeFile,resolveItem,searchApps,repo:''});
 const shared=nas?null:sharedLibrary({db,storeFile,resolveItem,searchApps,picture});
 function checkUpdates(){
  if(nas)return;
  void shared.sync().catch(()=>{});
  void syncCommunity?.();
 }
 for(const theme of themes())themeFiles(theme);
 const match=createMatch({db,readThemes:themes,generate,sheets,storeFile,themeFiles,compose,smallFor,nas,resolveItem,originalCoverage});

 // Keep library IDs stable. Built-ins and unbound additions never supply a
 // remote card ID. Prefer an existing binding, then a unique keyword match.
 function bindings(cards){
  const byRef=new Map(items().map(i=>[i.ref,i]));
  const mapped=new Map();
  let adopted;
  for(const target of cards){
   // Studio-only picks predate their public key. Match the original selection,
   // even on renamed cards. Never guess from the title for an unknown key.
   if(/^custom-[0-9a-f]{32}$/.test(target.iconKey)&&!byIconKey(target.iconKey)){
    adopted??=adoptedKeys(new Map([...searchApps.values()].map(app=>[app.key,app])));
    const key=adopted.get(target.iconKey);
    // This is the bridge's transient snapshot. Only a successful write to
    // this card persists the canonical key alongside its new image.
    if(key&&byIconKey(key))target.iconKey=key;
   }
   const prior=target.previous.map(ref=>byRef.get(ref)).filter(Boolean);
   // A deliberate per-card selection takes precedence over a saved title.
   // Never interpret a key as a remote card reference, path or URL.
   const item=target.iconKey ? byIconKey(target.iconKey)
    : byRef.get(target.ref)||(prior.length===1&&prior[0])||resolveItem(target.title);
   if(!item)continue;
   const group=mapped.get(item.ref)||[];
   group.push(target);mapped.set(item.ref,group);
  }
  return mapped;
 }
 function refresh(){
  const refs=new Set();
  const added=bridge({token:get('token'),operation:'read',select:cards=>{
   const mapped=bindings(cards),bound=new Set([...mapped.values()].flat());
   for(const ref of mapped.keys())refs.add(ref);
   const put=db.prepare('INSERT INTO items(ref,title,image) VALUES(?,?,?)');
   const placeholder=Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="14" fill="#dae3ec"/><text x="32" y="43" text-anchor="middle" font-size="32" fill="#526478">?</text></svg>');
   let count=0;
   db.exec('BEGIN IMMEDIATE');
   try{
    for(const card of cards){
     if(bound.has(card)||card.iconKey)continue;
     const image=card.read(),same=resolveItem(card.title);
     if(same){refs.add(same.ref);continue}
     put.run(card.ref,card.title,image?storeFile(image,'image/png'):storeFile(placeholder,'image/svg+xml'));
     refs.add(card.ref);count++;
    }
    db.exec('COMMIT');return count;
   }catch(e){db.exec('ROLLBACK');throw e}
  }});
  return {items:items(),added,refs:[...refs],count:refs.size};
 }
 function activeRefs(){
  return bridge({token:get('token'),operation:'read',select:cards=>[...bindings(cards).keys()]});
 }
 const lastWrite=()=>Number(get('sunWrite'))||0;
 // Neither device needs the author's original. Convert only for the
 // destination, outside Sun-Panel's synchronous write transaction.
 async function destination(id){
  const file=picture(id);
  if(file?.mime==='image/webp'&&!validWebp(id,file))throw Error('未登记的 WebP 图标');
  return (await pngPicture(file)).bytes;
 }
 async function nasArtwork(ref,id,master){
  const smallBytes=await destination(id);
  return {ref,id,smallBytes,bytes:master===id?smallBytes:await destination(master)};
 }
 // Single-project writes accumulate by stable item ID in a dedicated,
 // owner-scoped theme. Never select an existing theme by display name.
 function writtenProject({owner,item,image}){
  const row=db.prepare("SELECT id,icons FROM themes WHERE json_valid(editor) AND json_extract(editor,'$.overlayOwner')=?").get(owner);
  const icons=JSON.stringify({...JSON.parse(row?.icons||'{}'),[item]:image});
  let theme=row?.id;
  if(row)db.prepare('UPDATE themes SET icons=? WHERE id=?').run(icons,theme);
  else {
   let name='已替换图标',n=1;
   while(db.prepare('SELECT 1 FROM themes WHERE name=?').get(name))name='已替换图标 '+(++n);
   theme=Number(db.prepare('INSERT INTO themes(name,icons,editor) VALUES(?,?,?)').run(name,icons,JSON.stringify({setLayout:1,overlayOwner:owner})).lastInsertRowid);
  }
  return {theme,revision:createHash('sha256').update(icons).digest('hex')};
 }
 async function applyCards(changes,single=false,receipt={}){
  const outgoing=new Map();
  for(const {image} of changes){
   if(!webpReceipt.get(image)||outgoing.has(image))continue;
   const png=await destination(image);
   outgoing.set(image,{image:createHash('sha256').update(png).digest('hex'),png});
  }
  const write=Math.max(Date.now(),lastWrite()+1);
  const changed=bridge({token:get('token'),operation:'apply',write,single,select:cards=>{
   const mapped=bindings(cards);
   receipt.hashes=[...new Set(changes.map(c=>outgoing.get(c.image)?.image||c.image))];
   receipt.owner=createHash('sha256').update(JSON.stringify([get('url'),cards[0]?.ref.split(':')[1]])).digest('hex');
   return changes.flatMap(change=>{
    const targets=mapped.get(change.ref);
    if(!targets?.length)throw Error('没有匹配的 SunPanel 卡片，请先同步应用列表');
    return targets.map(target=>({target,ref:change.ref,...(outgoing.get(change.image)??{image:change.image})}));
   });
  }});
  if(changed.length){set('sunWrite',String(write));receipt.write=write}
  return changed;
 }
 const receiptsFor=db.prepare('SELECT slug FROM catalog_installs WHERE theme=?');
 function pickerBase(theme){
  const receipts=receiptsFor.all(theme);
  return receipts.length===1 && sunThemeOrder.includes(receipts[0].slug)?receipts[0].slug:'';
 }
 function pickerDefaults(theme){
  const slug=pickerBase(theme);
  return packaged.find(t=>t.id===slug)?.icons;
 }
 function themeCode(id){
  const row=db.prepare('SELECT code,market FROM theme_identity WHERE theme=?').get(id);
  if(!row)throw Error('主题已删除');
  return row.market||row.code;
 }
 function linkMarket(id,expected,market){
  if(!/^sun-[a-f0-9]{24}$/.test(market)||market===expected)return;
  db.prepare('UPDATE theme_identity SET market=? WHERE theme=? AND coalesce(market,code)=?').run(market,id,expected);
 }
 function pickerThemes(withBase=false){
  const rows=orderThemes(db.prepare(`SELECT t.id,t.name,t.icons,coalesce(i.market,i.code) AS themeCode
    FROM themes t JOIN theme_identity i ON i.theme=t.id ORDER BY t.id DESC`).all());
  return rows.map(({id,name,icons,themeCode})=>({id,name,themeCode,revision:createHash('sha256').update(icons).digest('hex'),
   ...(withBase?{base:pickerBase(id)}:{})}));
 }
 // Resolve the same thumbnail order as smallFor in a single read. Saves
 // already store content hashes, including edits made before this version.
 const pickerFiles=db.prepare(`SELECT j.key AS item,coalesce(s.small,c.small,
    (SELECT small FROM icon_masters WHERE master=j.value ORDER BY rowid DESC LIMIT 1),j.value) AS hash
   FROM json_each(?) j
   LEFT JOIN shape_icons n ON n.source=j.value
   LEFT JOIN shape_smalls s ON s.master=coalesce(n.image,j.value)
   LEFT JOIN theme_small_cache c ON c.master=j.value`);
 function pickerItems(withKeys=false,theme,icons){
  if(!withKeys)return db.prepare('SELECT id,title FROM items ORDER BY id').all();
  const rows=db.prepare(`SELECT i.id,i.title,CASE WHEN count(c.key)=1 THEN min(c.key) END AS key
   FROM items i LEFT JOIN catalog_keys c ON c.item=i.id GROUP BY i.id ORDER BY i.id`).all();
  // Include verified additions immediately, but never promote an alias or
  // a hand-written catalog_keys row into a standard application ID.
  for(const row of rows)if(!row.key || searchApps.get(normalizeKeyword(row.key))?.key!==row.key)row.key=null;
  if(icons){
   const slug=pickerBase(theme);
   const hashes=new Map(pickerFiles.all(JSON.stringify(icons)).map(r=>[r.item,r.hash]));
   for(const row of rows){
    const hash=hashes.get(String(row.id));
    if(!hash)continue;
    row.hash=hash;
    if(shared?.revised(slug,row.key,hash))row.revised=true;
   }
  }
  return rows;
 }
 function forgetPicker(session,context=null){
  db.prepare('DELETE FROM picker_follows WHERE session=? OR context=?').run(session,context);
 }
 function followPicker(session,context,grant,theme,revision,expires){
  const row=db.prepare('SELECT icons FROM themes WHERE id=?').get(theme);
  if(!row||createHash('sha256').update(row.icons).digest('hex')!==revision)throw Error('主题已更新，请刷新后重试');
  db.prepare('DELETE FROM picker_follows WHERE expires<=?').run(Date.now());
  db.prepare('INSERT OR REPLACE INTO picker_follows VALUES(?,?,?,?,?)').run(session,context,grant,theme,expires);
  return pickerBase(theme);
 }
 function followingPicker(session,context,grant){
  const row=db.prepare(`SELECT t.id,t.name,t.icons FROM picker_follows f JOIN themes t ON t.id=f.theme
   WHERE f.session=? AND f.context=? AND f.grant_hash=? AND f.expires>?`).get(session,context,grant,Date.now());
  if(row)return {id:row.id,name:row.name,icons:JSON.parse(row.icons)};
 }
 return {themeCode,linkMarket,writtenProject,action,picture,draftImage,smallFor,pickerBase,libraryVariants:shared?.variants,libraryVariant:shared?.variant,pickerDefaults,pickerThemes,pickerItems,lastWrite,forgetPicker,followPicker,followingPicker,close:()=>{if(styles!==db)styles.close();db.close()}};
}
