// The versioned catalog is read-only. Each installation owns an editable copy.
import {loadCatalog,assetBytes,normalizeKeyword,keywords} from './scripts/catalog.mjs';
import {canonical,checkIndex,indexURL,readParts,readPreview} from './scripts/catalog-market.mjs';
import {hash,readGitHub,validateArtwork} from './scripts/catalog-share.mjs';
import {PNG} from 'pngjs';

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
  return {index,find,preview,download,checkCurrent};
}
export function library({db,nas,storeFile,items,bundles=catalog(),marketRepo=process.env.MARKET_REPO||'',read=readGitHub}){
  const available=bundles.filter(t=>t.platform===(nas?'nas':'sun'));
  db.exec(`CREATE TABLE IF NOT EXISTS catalog_installs(
    slug TEXT PRIMARY KEY,version INTEGER NOT NULL,theme INTEGER);
    CREATE TABLE IF NOT EXISTS catalog_keys(key TEXT PRIMARY KEY,item INTEGER NOT NULL);`);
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
  function install(t,initial=false){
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
          if(i.master!==i.small)storeFile(assetBytes(i.master,640),'image/png');
          storeFile(i.bytes??assetBytes(i.small,256),'image/png');
          db.prepare('INSERT OR IGNORE INTO shape_icons VALUES(?,?)').run(i.master,i.master);
          db.prepare('INSERT OR IGNORE INTO shape_smalls VALUES(?,?)').run(i.master,i.small);
          db.prepare('INSERT OR IGNORE INTO icon_masters VALUES(?,?)').run(i.small,i.master);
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
      db.exec('COMMIT');
      return {id};
    }catch(err){db.exec('ROLLBACK');throw err}
  }
  // Keep a tombstone on deletion. Reinstallation is always explicit.
  for(const t of available)if(t.builtin&&!bySlug.get(t.id))install(t,true);
  function remove(id){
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
    if(op==='install')return install({...entry,style:'',icons});
    return {entries:icons.map(i=>({...describeIcon(i),src:'data:image/png;base64,'+i.bytes.toString('base64')}))};
  }
  function market(op,data={}){
    if(nas)throw Error('主题市场只支持 SunPanel');
    if(op==='install'||data.slug!==undefined){
      const t=available.find(t=>t.id===data.slug);
      if(!t&&online)return remote(op,data);
      if(!t)throw Error('主题不存在');
      if(op==='install')return install(t);
      return data.preview===true?{samples:localEntries(t).slice(0,4)}:{entries:localEntries(t)};
    }
    const result={marketRepo,themes:available.map(t=>({...describe(t),entries:localEntries(t)}))};
    if(!online)return result;
    return online.index().then(list=>{
      for(const t of list)result.themes.push({...describe(t),community:true,entries:remoteEntries(t),samples:[]});
      return result;
    },error=>({...result,marketWarning:error.message}));
  }
  return {market,remove,resolveItem};
}
