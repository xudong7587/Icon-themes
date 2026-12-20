// The versioned catalog is read-only. Each installation owns an editable copy.
import {sunThemeOrder,loadCatalog,assetBytes,assetMime,normalizeKeyword,keywords,matchSuggestions} from './scripts/catalog.mjs';
import {canonical,checkIndex,indexURL,readParts,readPreview} from './scripts/catalog-market.mjs';
import {authorFor,readAuthor} from './scripts/catalog-authors.mjs';
import {hash,readGitHub,validateArtwork} from './scripts/catalog-share.mjs';
import {PNG} from 'pngjs';
import {bundledAdditions} from './scripts/catalog-updates.mjs';
import {previousBuiltins,earlierBuiltins} from './scripts/catalog-previous.mjs';
import {originalFrames} from './scripts/catalog-quality.mjs';

let cache;
function catalog(){
  if(!cache)cache=loadCatalog();
  return cache;
}
export function marketImage(id){
  if(!catalog().some(t=>t.platform==='sun' && t.icons.some(i=>i.small===id)))return;
  return assetBytes(id, 256);
}
// Only the configured index can authorize an immutable manifest. Browser
// requests supply a slug, never the source URL or the image data.
function community(repo,registry,reserved,read){
  const url=indexURL(repo), previews=new Map(), jobs=new Map(), queue=[];
  let active=0, approved, expires=0, last;
  // Include the source and the entire reviewed summary in the cache key. A
  // copied digest alone must not authorize a new slug, URL or version.
  const identity=entry=>hash(canonical(entry));
  // Coalesce simultaneous Studio / paired-window requests and bound the queue.
  function run(key,task){
    if(jobs.has(key))return jobs.get(key);
    if(jobs.size>=32)return Promise.reject(Error('主题请求较多，请稍后重试'));
    const promise=(async()=>{
      if(active>=3)await new Promise(resolve=>queue.push(resolve));
      else active++;
      try{return await task()}
      finally{
        const next=queue.shift();
        if(next)next();else active--;
      }
    })().finally(()=>jobs.delete(key));
    jobs.set(key,promise);
    return promise;
  }
  const index=()=>run('index',async()=>{
    try{
      const list=checkIndex(await read(url),registry,reserved);
      approved=new Map(list.map(t=>[t.id,t]));
      expires=Date.now()+300000;
      return list;
    }catch{
      approved=undefined;
      throw Error('社区市场暂不可用，仍可使用本地主题');
    }
  });
  function checkCurrent(entry){
    const current=approved?.get(entry.id);
    if(!current||(current!==entry&&identity(current)!==identity(entry)))throw Error('市场目录已变更，请刷新后再试');
  }
  async function currentIndex(){
    if(!approved||Date.now()>=expires||jobs.has('index'))return index();
    return [...approved.values()];
  }
  async function find(slug){
    if(typeof slug!=='string'||!/^sun-[a-z0-9-]{1,60}$/.test(slug))throw Error('主题不存在');
    if(!approved||Date.now()>=expires||jobs.has('index'))await index();
    const entry=approved.get(slug);
    if(!entry)throw Error('主题不存在');
    return entry;
  }
  async function preview(entry){
    checkCurrent(entry);
    const key=identity(entry);
    if(previews.has(key))return previews.get(key);
    return run('preview:'+key,async()=>{
      checkCurrent(entry);
      const manifest=await readPreview(entry,read,hash);
      for(const png of manifest.preview)PNG.sync.read(Buffer.from(png,'base64'),{checkCRC:true});
      checkCurrent(entry);
      if(previews.size>=32)previews.delete(previews.keys().next().value);
      previews.set(key,manifest);
      return manifest;
    });
  }
  function profile(entry){
    return run('profile:'+identity(entry),async()=>{
      checkCurrent(entry);
      const value=await readAuthor(entry,read);
      checkCurrent(entry);
      return value;
    });
  }
  async function download(entry){
    checkCurrent(entry);
    const key=identity(entry);
    if(last?.key===key)return last.icons;
    const manifest=await preview(entry);
    return run('full:'+key,async()=>{
      checkCurrent(entry);
      const deadline=Date.now()+120000;
      const images=await readParts(entry,manifest,url=>{
        checkCurrent(entry);
        if(Date.now()>=deadline)throw Error('下载主题超时，请稍后重试');
        return read(url);
      },hash);
      const bytes=images.map(png=>Buffer.from(png,'base64'));
      validateArtwork(entry.keys,bytes,registry);
      checkCurrent(entry);
      const icons=entry.keys.map((key,i)=>{
        const small=hash(bytes[i]);
        return {...registry.get(key),master:small,small,bytes:bytes[i]};
      });
      // Reuse only the most recently opened pack when the visitor clicks install.
      last={key,icons};
      return icons;
    });
  }
  return {index,currentIndex,find,preview,download,checkCurrent,profile};
}
export function library({db,nas,storeFile,picture,items,cloud,bundles=catalog(),marketRepo=process.env.MARKET_REPO||'',read=readGitHub}){
  const available=bundles.filter(t=>t.platform===(nas?'nas':'sun'));
  db.exec(`CREATE TABLE IF NOT EXISTS catalog_installs(
    slug TEXT PRIMARY KEY,version INTEGER NOT NULL,theme INTEGER);
    CREATE TABLE IF NOT EXISTS catalog_keys(key TEXT PRIMARY KEY,item INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS community_sources(
      slug TEXT PRIMARY KEY,theme INTEGER NOT NULL,market TEXT NOT NULL,author TEXT NOT NULL,
      repository TEXT NOT NULL,installed INTEGER NOT NULL,seen INTEGER NOT NULL,artwork TEXT NOT NULL);`);
  // Match receipts, never names or insertion order. Leave personal themes
  // newest first, and preserve the NAS shelf's existing order.
  const receipts=db.prepare('SELECT slug,theme FROM catalog_installs WHERE theme IS NOT NULL');
  if(!nas && db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='theme_identity'").get()){
    db.exec(`UPDATE theme_identity SET market=(SELECT substr(slug,7) FROM catalog_installs
      WHERE catalog_installs.theme=theme_identity.theme AND slug LIKE 'cloud:sun-%')
      WHERE market IS NULL AND theme IN (SELECT theme FROM catalog_installs WHERE slug LIKE 'cloud:sun-%')`);
  }
  function orderThemes(rows){
    if(nas)return rows;
    const ranks=new Map(receipts.all().map(r=>[r.theme,sunThemeOrder.indexOf(r.slug)]));
    return rows.sort((a,b)=>(ranks.get(a.id)??-1)-(ranks.get(b.id)??-1));
  }
  const bySlug=db.prepare('SELECT * FROM catalog_installs WHERE slug=?');
  const byKey=db.prepare('SELECT items.* FROM catalog_keys JOIN items ON items.id=catalog_keys.item WHERE key=?');
  const lookup=db.prepare('SELECT * FROM items WHERE ref=?');
  const inserted=db.prepare('INSERT INTO items(title,ref,image) VALUES(?,?,?) RETURNING *');
  const nameMap=new Map();
  const fold=name=>nas?String(name):normalizeKeyword(String(name));
  // A newly drawn app can already have aliases before the catalogue includes its artwork.
  const registry=nas?new Map():keywords(), known=registry.values();
  if(typeof marketRepo!=='string'||!/^[a-zA-Z0-9][a-zA-Z0-9-]{0,38}\/[a-zA-Z0-9_-][a-zA-Z0-9_.-]{0,99}$/.test(marketRepo))marketRepo='';
  const online=!nas&&marketRepo?community(marketRepo,registry,available.map(t=>t.id),read):null;
  for(const i of [...known, ...available.flatMap(t=>t.icons)]){
    for(const word of nas?[i.title]:[i.title,i.key,...i.aliases]){
      const id=fold(word);
      if(!id)continue;
      if(!nameMap.has(id))nameMap.set(id,i.key);
      else if(nameMap.get(id)!==i.key)nameMap.set(id,null);
    }
  }
  function resolveItem(name){
    const word=fold(name);
    if(!word)return;
    const key=nameMap.get(word);
    if(key){
      const row=byKey.get(key);
      if(row)return row;
    }
    const matches=items().filter(i=>fold(i.title)===word||(key&&nameMap.get(fold(i.title))===key));
    if(matches.length===1)return matches[0];
  }
  function storeArtwork(i){
    if(i.master!==i.small)storeFile(assetBytes(i.master,640),'image/png');
    storeFile(i.bytes??assetBytes(i.small,256),i.bytes?'image/png':assetMime(i.small));
    db.prepare('INSERT OR IGNORE INTO shape_icons VALUES(?,?)').run(i.master,i.master);
    db.prepare('INSERT OR IGNORE INTO shape_smalls VALUES(?,?)').run(i.master,i.small);
    db.prepare('INSERT OR IGNORE INTO icon_masters VALUES(?,?)').run(i.small,i.master);
  }
  const additions=nas?null:bundledAdditions({db,registry,items,storeArtwork});
  // URLs here have already passed checkIndex's immutable raw-GitHub URL check.
  const repository=entry=>new URL(entry.url).pathname.split('/').slice(1,3).join('/').toLowerCase();
  function install(t,initial=false,reviewed){
    const previous=bySlug.get(t.id);
    const existing=previous?.theme && db.prepare('SELECT id FROM themes WHERE id=?').get(previous.theme);
    if(existing && previous.version===t.version)return {id:existing.id};
    // Import a new version alongside a customized copy. Never update user drawings in place.
    db.exec('BEGIN IMMEDIATE');
    try {
      const same=db.prepare('SELECT * FROM themes WHERE name=?');
      let name=t.name,n=1;
      const candidate=initial && !previous && same.get(name);
      // Same name alone is not evidence this is an old bundled design.
      // Original installations have local card IDs and may have added icons.
      const saved=Object.entries(JSON.parse(candidate?.icons||'{}'));
      const legacy=candidate&&t.icons.every(i=>saved.some(([,value])=>value===i.master))?candidate:null;
      while(same.get(name))name=t.name.slice(0,57)+' · 市场 '+(n++);
      const icons={},details={};
      for(const i of t.icons){
        const ref=nas?i.title+'.png':'catalog:'+i.key;
        let item=byKey.get(i.key)||lookup.get(ref)||resolveItem(i.title);
        if(legacy&&!item){
          const sameArt=saved.filter(([,value])=>value===i.master);
          if(sameArt.length===1)item=db.prepare('SELECT * FROM items WHERE id=?').get(sameArt[0][0]);
        }
        if(!legacy){
          storeArtwork(i);
          item??=inserted.get(i.title,ref,i.small);
          if(Object.hasOwn(icons,item.id))throw Error('主题包含重复应用 '+i.title);
          icons[item.id]=i.master;
          details[item.id]={description:'',file:null};
        }
        if(item)db.prepare('INSERT OR IGNORE INTO catalog_keys VALUES(?,?)').run(i.key,item.id);
      }
      const id=legacy?.id??Number(db.prepare('INSERT INTO themes(name,icons,editor) VALUES(?,?,?)')
        .run(name,JSON.stringify(icons),JSON.stringify({style:t.style,setLayout:1,details})).lastInsertRowid);
      db.prepare('INSERT OR REPLACE INTO catalog_installs VALUES(?,?,?)').run(t.id,t.version,id);
      if(t.cloud && /^cloud:sun-[a-f0-9]{24}$/.test(t.id))
        db.prepare('UPDATE theme_identity SET market=? WHERE theme=?').run(t.id.slice(6),id);
      additions?.installed(t,id);
      if(reviewed){
        // Record the upstream artwork, never infer previous keys from a user's
        // current drawings. Older installations with no receipt stay manual.
        const artwork=Object.fromEntries(t.icons.map(i=>[i.key,i.small]));
        db.prepare('INSERT OR REPLACE INTO community_sources VALUES(?,?,?,?,?,?,?,?)')
          .run(t.id,id,marketRepo,reviewed.author,repository(reviewed),t.version,t.version,JSON.stringify(artwork));
      }
      db.exec('COMMIT');
      return {id};
    }catch(err){db.exec('ROLLBACK');throw err}
  }
  // Add new drawings only to an installation with the complete original set.
  // Never infer ownership from its title or replace a customized drawing.
  const original=nas?[]:matchSuggestions().filter(s=>s.batch===0).map(s=>s.key);
  const priorKeys=new Set(db.prepare('SELECT key FROM catalog_keys').all().map(r=>r.key));
  function extendOriginal(t,installed){
    if(nas||!installed.theme||installed.version!==t.version||t.icons.length<=original.length)return;
    const row=db.prepare('SELECT * FROM themes WHERE id=?').get(installed.theme);
    if(!row||row.name!==t.name)return;
    const icons=JSON.parse(row.icons),editor=JSON.parse(row.editor||'{}');
    if(Object.keys(icons).length!==original.length ||
       !original.every(key=>icons[byKey.get(key)?.id]))return;
    const added=t.icons.filter(i=>!original.includes(i.key));
    // A 161-item installation pruned to 67 still has the later catalog
    // keys. Do not mistake that selection for a pre-expansion installation.
    if(added.length+original.length!==t.icons.length||added.some(i=>priorKeys.has(i.key)))return;
    db.exec('BEGIN IMMEDIATE');
    try{
      editor.details??={};
      for(const i of added){
        const ref='catalog:'+i.key;
        const item=byKey.get(i.key)||lookup.get(ref)||resolveItem(i.title)||inserted.get(i.title,ref,i.small);
        if(Object.hasOwn(icons,item.id)){db.exec('ROLLBACK');return}
        storeArtwork(i);
        db.prepare('INSERT OR IGNORE INTO catalog_keys VALUES(?,?)').run(i.key,item.id);
        icons[item.id]=i.master;
        editor.details[item.id]??={description:'',file:null};
      }
      db.prepare('UPDATE themes SET icons=?,editor=? WHERE id=?').run(JSON.stringify(icons),JSON.stringify(editor),row.id);
      db.exec('COMMIT');
    }catch(err){db.exec('ROLLBACK');throw err}
  }
  // Only the release with re-cut artwork upgrades known, unchanged files
  // in place. Other market editions retain the explicit "save as new" flow.
  function updateOutlines(t,installed){
    const previous=previousBuiltins[t.id];
    if(!previous||!installed.theme||t.version!==previous.version+1||
       installed.version<1||installed.version>t.version)return;
    if(nas&&installed.version!==previous.version)return;
    // Earlier iOS4 upgrades could miss a card that had no unique binding.
    const legacyOnly=installed.version===t.version;
    if(legacyOnly&&t.id!=='sun-ios4')return;
    db.exec('BEGIN IMMEDIATE');
    try{
      const row=db.prepare(`SELECT t.id,t.icons FROM themes t JOIN catalog_installs c ON c.theme=t.id
        WHERE c.slug=? AND c.version=? AND t.id=?
        AND NOT EXISTS(SELECT 1 FROM catalog_installs other WHERE other.theme=t.id AND other.slug<>c.slug)`)
        .get(t.id,installed.version,installed.theme);
      if(!row){db.exec('ROLLBACK');return}
      const icons=JSON.parse(row.icons);
      const conflict=db.prepare('SELECT 1 FROM catalog_keys WHERE (item=? AND key<>?) OR (key=? AND item<>?)');
      let changed=false;
      for(const i of t.icons){
        const earlier=earlierBuiltins[t.id]?.get(i.key);
        if(legacyOnly&&!earlier)continue;
        const mapped=byKey.get(i.key);
        if(legacyOnly&&mapped)continue;
        // NAS keys are exact filenames without the extension. A display name or
        // stale binding cannot distinguish e.g. filemgr from com.ugreen.filemgr.
        const item=nas?lookup.get(i.key+'.png'):mapped||resolveItem(i.title);
        if(!item||conflict.get(item.id,i.key,i.key,item.id))continue;
        if(item.ref?.startsWith('catalog:')&&item.ref!=='catalog:'+i.key)continue;
        const old=icons[item.id];
        if(!old||old===i.master)continue;
        const shipped=!legacyOnly&&previous.icons[i.key]?.includes(old);
        // A bound item deliberately switched back to a v1 drawing after
        // the v2 replacement is a user choice, not a missed upgrade.
        const legacyMatch=(!mapped||installed.version===1)&&earlier?.includes(old);
        if(!shipped&&!legacyMatch)continue;
        // A user may have edited the exported hard link in place without
        // changing the identifier in SQLite. Check the stored bytes too.
        if(picture){
          const file=picture(old);
          if(!file||hash(file.bytes)!==old)continue;
        }
        if(!mapped)db.prepare('INSERT INTO catalog_keys VALUES(?,?)').run(i.key,item.id);
        storeArtwork(i);
        icons[item.id]=i.master;
        changed=true;
      }
      if(changed){
        // Keep the old content-addressed files and a receipt for rollback.
        db.exec(`CREATE TABLE IF NOT EXISTS catalog_outline_backups(
          slug TEXT,theme INTEGER,version INTEGER,icons TEXT,PRIMARY KEY(slug,theme,version))`);
        db.prepare('INSERT OR IGNORE INTO catalog_outline_backups VALUES(?,?,?,?)')
          .run(t.id,row.id,installed.version,row.icons);
        db.prepare('UPDATE themes SET icons=? WHERE id=?').run(JSON.stringify(icons),row.id);
      }
      if(!legacyOnly)db.prepare('UPDATE catalog_installs SET version=? WHERE slug=?').run(t.version,t.id);
      db.exec('COMMIT');
    }catch(err){db.exec('ROLLBACK');throw err}
  }
  function updateOriginalFrames(t,installed){
    if(nas||t.id!=='sun-original'||t.version!==2||installed.version!==2||!installed.theme||!picture)return;
    const fixes=t.icons.filter(i=>{
      const old=originalFrames.get(i.key);
      return old && i.sourceSmall===old[0] && i.master===i.small && !old.includes(i.small) &&
        assetMime(i.small)==='image/webp';
    });
    if(!fixes.length)return;
    db.exec('BEGIN IMMEDIATE');
    try{
      // Keep a separate receipt so that manually restoring old art is final.
      db.exec('CREATE TABLE IF NOT EXISTS catalog_original_frame_backups(theme INTEGER PRIMARY KEY,icons TEXT NOT NULL)');
      const row=db.prepare(`SELECT t.id,t.icons,t.editor FROM themes t JOIN catalog_installs c ON c.theme=t.id
        WHERE c.slug=? AND c.version=2 AND t.id=? AND (t.editor IS NULL OR json_valid(t.editor))
        AND NOT EXISTS(SELECT 1 FROM catalog_installs other WHERE other.theme=t.id AND other.slug<>c.slug)
        AND NOT EXISTS(SELECT 1 FROM catalog_original_frame_backups b WHERE b.theme=t.id)`)
        .get(t.id,installed.theme);
      if(!row){db.exec('ROLLBACK');return}
      const icons=JSON.parse(row.icons),details=JSON.parse(row.editor||'{}')?.details;
      const edited=db.prepare(`SELECT 1 FROM shape_icons WHERE source=? AND image<>source UNION ALL
        SELECT 1 FROM shape_smalls WHERE master=? AND small<>master`);
      const conflict=db.prepare('SELECT 1 FROM catalog_keys WHERE item=? AND key<>?');
      let changed=false;
      for(const i of fixes){
        const item=byKey.get(i.key);
        if(!item||conflict.get(item.id,i.key)||details?.[item.id]?.file)continue;
        // Early installations bound a locally-created Dashy item to its
        // official key. Require its original label as well as both digests.
        if(item.ref?.startsWith('custom:') && normalizeKeyword(item.title)!==normalizeKeyword(i.title))continue;
        if(item.ref?.startsWith('catalog:') && item.ref!=='catalog:'+i.key)continue;
        const old=icons[item.id];
        if(!originalFrames.get(i.key).includes(old)||edited.get(old,old))continue;
        let file;
        try{file=picture(old)}catch(error){if(error.code==='ENOENT')continue;throw error}
        if(!file?.bytes||hash(file.bytes)!==old)continue;
        storeArtwork(i);
        icons[item.id]=i.master;
        changed=true;
      }
      if(changed){
        db.prepare('INSERT INTO catalog_original_frame_backups VALUES(?,?)').run(row.id,row.icons);
        db.prepare('UPDATE themes SET icons=? WHERE id=?').run(JSON.stringify(icons),row.id);
      }
      db.exec('COMMIT');
    }catch(err){db.exec('ROLLBACK');throw err}
  }
  // Keep a tombstone on deletion. Reinstallation is always explicit.
  for(const t of available)if(t.builtin){
    const installed=bySlug.get(t.id);
    if(!installed)install(t,true);
    else {
      updateOutlines(t,installed);
      updateOriginalFrames(t,installed);
      extendOriginal(t,bySlug.get(t.id));
    }
  }
  additions?.upgrade(available);
  function remove(id){
    db.prepare('DELETE FROM community_sources WHERE theme=?').run(id);
    db.prepare('UPDATE catalog_installs SET theme=NULL WHERE theme=?').run(id);
  }
  const names=db.prepare('SELECT id,name FROM themes WHERE id=?');
  function describe(t){
    const info=bySlug.get(t.id);
    const installed=info?.theme?names.get(info.theme):undefined;
    return {slug:t.id,name:t.name,version:t.version,author:t.author,builtin:!!t.builtin,category:t.category,
      installed:installed?.id||null,localName:installed?.name,update:!!installed&&
        (t.url?info.version<t.version:info.version!==t.version)};
  }
  const describeIcon=i=>({key:i.key,name:i.title,aliases:i.aliases});
  const localEntries=t=>t.icons.map(i=>({...describeIcon(i),src:'/market-asset/'+i.small}));
  const remoteEntries=t=>t.keys.map(key=>describeIcon(registry.get(key)));
  async function remote(op,data){
    const entry=await online.find(data.slug);
    if(op==='market' && data.profile===true){
      return {profile:await online.profile(entry)};
    }
    if(op==='install'){
      const {installed,update}=describe(entry);
      if(installed&&!update)return {id:installed};
    }
    if(op==='market'&&data.preview===true){
      const {preview}=await online.preview(entry);
      const items=remoteEntries(entry);
      return {samples:preview.map((image,i)=>({...items[i],src:'data:image/png;base64,'+image}))};
    }
    // Complete all requests, validation and decoding before opening SQLite.
    const icons=await online.download(entry);
    online.checkCurrent(entry);
    if(op==='install')return install({...entry,style:'',icons},false,entry);
    return {entries:icons.map(i=>({...describeIcon(i),src:'data:image/png;base64,'+i.bytes.toString('base64')}))};
  }
  // Cloud artworks are a separate namespace from Git installations. Download
  // only after an explicit install. A preview never spends a daily download.
  const installing=new Map();
  async function cloudTheme(op,data){
    const entry=await cloud.find(data.slug);
    if(op==='market'){
      if(data.profile===true)return {profile:entry.creator};
      const samples=await cloud.artwork(entry,true,data.preview!==true);
      return data.preview===true?{samples}:{entries:samples};
    }
    const {installed,update}=describe(entry);
    if(installed&&!update)return {id:installed};
    if(!installing.has(entry.id)){
      const task=cloud.artwork(entry,false).then(icons=>install({...entry,style:'',icons}))
        .finally(()=>installing.delete(entry.id));
      installing.set(entry.id,task);
    }
    return installing.get(entry.id);
  }
  function market(op,data={}){
    if(nas)throw Error('主题市场只支持 SunPanel');
    if(op==='install'||data.slug!==undefined){
      if(cloud&&typeof data.slug==='string'&&data.slug.startsWith('cloud:'))return cloudTheme(op,data);
      const t=available.find(t=>t.id===data.slug);
      if(!t&&online)return remote(op,data);
      if(!t)throw Error('主题不存在');
      if(op==='install')return install(t);
      return data.preview===true?{samples:localEntries(t).slice(0,4)}:{entries:localEntries(t)};
    }
    const result={marketRepo,themes:available.map(t=>({...describe(t),entries:localEntries(t)}))};
    if(!online&&!cloud)return result;
    return Promise.allSettled([cloud?.index()||[],online?.index()||[]]).then(([service,git])=>{
      const warnings=[];
      if(service.status==='fulfilled'){
        for(const t of service.value)result.themes.push({...describe(t),community:true,cloud:true,creator:t.creator,
          description:t.description,downloads:t.downloads,entries:remoteEntries(t),samples:[]});
      }else warnings.push('暂时无法读取云端主题');
      if(git.status==='fulfilled'){
        for(const t of git.value)result.themes.push({...describe(t),community:true,creator:authorFor(t),entries:remoteEntries(t),samples:[]});
      }else warnings.push(git.reason.message);
      if(warnings.length)result.marketWarning=warnings.join(' · ');
      return result;
    });
  }
  // A local rename is fine. A removed, rebound, shared or untracked copy
  // is never an automatic update target, even when its name looks familiar.
  const sources=db.prepare(`SELECT s.* FROM community_sources s
    JOIN catalog_installs c ON c.slug=s.slug AND c.theme=s.theme AND c.version=s.installed
    JOIN themes t ON t.id=s.theme
    WHERE s.market=? AND s.seen>=s.installed
      AND NOT EXISTS(SELECT 1 FROM catalog_installs other WHERE other.theme=s.theme AND other.slug<>s.slug)`);
  function append(source,entry,drawings,known){
    db.exec('BEGIN IMMEDIATE');
    try{
      // Re-read the binding and edits after all asynchronous network work.
      const current=sources.all(marketRepo).find(s=>s.slug===entry.id);
      if(!current||canonical(current)!==canonical(source)){db.exec('ROLLBACK');return 0}
      const row=db.prepare('SELECT icons,editor FROM themes WHERE id=?').get(source.theme);
      const icons=JSON.parse(row.icons),editor=JSON.parse(row.editor||'{}');
      const added=drawings.filter(i=>!Object.hasOwn(known,i.key));
      const unchanged=drawings.filter(i=>known[i.key]===i.small).length===Object.keys(known).length;
      let count=0;
      for(const i of added){
        // Remember skipped keys as well. A future edition may remove and
        // reintroduce one, but it must never resurrect a user's deletion.
        known[i.key]=i.small;
        const ref='catalog:'+i.key, bound=db.prepare('SELECT item FROM catalog_keys WHERE key=?').get(i.key);
        const matches=items().filter(item=>item.ref===ref||nameMap.get(fold(item.title))===i.key);
        if(matches.length>1||(bound&&matches[0]?.id!==bound.item))continue;
        const item=matches[0]||inserted.get(i.title,ref,i.small);
        if(item.ref?.startsWith('catalog:')&&item.ref!==ref)continue;
        if(Object.hasOwn(icons,item.id)||editor.details?.[item.id])continue;
        if(db.prepare('SELECT 1 FROM catalog_keys WHERE item=? AND key<>?').get(item.id,i.key))continue;
        storeArtwork(i);
        db.prepare('INSERT OR IGNORE INTO catalog_keys VALUES(?,?)').run(i.key,item.id);
        icons[item.id]=i.master;
        editor.details??={};
        editor.details[item.id]={description:'',file:null};
        count++;
      }
      if(count)db.prepare('UPDATE themes SET icons=?,editor=? WHERE id=?')
        .run(JSON.stringify(icons),JSON.stringify(editor),source.theme);
      // Only a purely additive upstream version is fully installed. Keep
      // "另存新版" available for changed drawings or skipped keys.
      const full=unchanged&&count===added.length&&source.seen===source.installed;
      if(full)db.prepare('UPDATE catalog_installs SET version=? WHERE slug=?').run(entry.version,entry.id);
      db.prepare('UPDATE community_sources SET installed=?,seen=?,artwork=? WHERE slug=?')
        .run(full?entry.version:source.installed,entry.version,JSON.stringify(known),entry.id);
      db.exec('COMMIT');
      return count;
    }catch(err){db.exec('ROLLBACK');throw err}
  }
  let syncing,nextSync=0;
  function syncCommunity(){
    if(syncing)return syncing;
    const result={added:0,themes:[],failed:0};
    if(!online||Date.now()<nextSync)return Promise.resolve(result);
    syncing=(async()=>{
      const installed=sources.all(marketRepo);
      if(!installed.length)return result;
      nextSync=Date.now()+300000;
      const approved=new Map((await online.currentIndex()).map(t=>[t.id,t]));
      for(const source of installed){
        const entry=approved.get(source.slug);
        if(!entry||entry.version<=source.seen||entry.author!==source.author||repository(entry)!==source.repository)continue;
        try{
          const known=JSON.parse(source.artwork);
          if(!Object.keys(known).length||!Object.values(known).every(v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v))||
             !entry.keys.some(k=>!Object.hasOwn(known,k)))continue;
          const drawings=await online.download(entry);
          await online.find(entry.id);
          online.checkCurrent(entry);
          const count=append(source,entry,drawings,known);
          if(count){result.added+=count;result.themes.push(source.theme)}
        }catch{result.failed++}
      }
      return result;
    })().catch(()=>{result.failed++;return result}).finally(()=>{syncing=undefined});
    return syncing;
  }
  // Only the upstream marks we actually distribute are expected in this
  // collection. A private service with no public logo isn't a missing asset.
  function originalCoverage(){
    const theme=bySlug.get('sun-original')?.theme;
    if(theme)return {theme,keys:available.find(t=>t.id==='sun-original')?.icons.map(i=>i.key)};
  }
  return {market,remove,orderThemes,resolveItem,syncCommunity,originalCoverage,byIconKey:key=>byKey.get(key)};
}
