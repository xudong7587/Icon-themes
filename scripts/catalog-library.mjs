// Studio and the widget use the same immutable, per-project GitHub files.
// The extra PNG is needed for Studio's export/write-back path only.
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {libraryRoot as root} from './catalog-official.mjs';
import {canonical} from './catalog-market.mjs';
import {validKey} from './catalog-binding.mjs';
import {checkedWebp} from './catalog-variants.mjs';
import {checkPng,keywords,normalizeKeyword,sunThemeOrder,loadCatalog} from './catalog.mjs';

const baseline=JSON.parse(readFileSync(new URL('../widget/library-index.json',import.meta.url)));
const digest=bytes=>createHash('sha256').update(bytes).digest('hex');
const hex=s=>typeof s==='string' && /^[a-f0-9]{64}$/.test(s);
const limit=1048576;
function check(ok){if(!ok)throw Error('默认图标库校验失败')}
async function bytes(url,max){
  const r=await fetch(url,{redirect:'error',credentials:'omit',signal:AbortSignal.timeout(15000)});
  check(r.ok);
  const parts=[];let n=0;
  for await(const part of r.body){
    n+=part.length;
    check(n<=max);
    parts.push(part);
  }
  return Buffer.concat(parts);
}
function validate(p,key,hash){
  check(p.key===key && p.schema===1 && Object.keys(p).sort().join()==='aliases,icons,key,schema,tags,title');
  const text=canonical(p);
  check(Buffer.byteLength(text)<=limit && digest(text)===hash);
  check(p.icons && Object.keys(p.icons).length);
  for(const [slug,pics] of Object.entries(p.icons)){
    check(sunThemeOrder.includes(slug) && Array.isArray(pics) && pics.length && pics.length<=8);
    const seen=new Set();
    for(const [i,pic] of pics.entries()){
      check(Object.keys(pic).sort().join()==='id,image,preview' && hex(pic.id) && !seen.has(pic.id));
      seen.add(pic.id);
      const image=checkedWebp(pic.image,256);
      if(i)check(digest(image)===pic.id);
      checkedWebp(pic.preview,64);
    }
  }
  return text;
}

export function sharedLibrary({db,searchApps,storeFile,resolveItem,picture,enabled=Boolean(process.env.MARKET_REPO),
  read=async url=>JSON.parse(await bytes(url,limit)),download=url=>bytes(url,393216),now=Date.now}){
  db.exec('CREATE TABLE IF NOT EXISTS catalog_library(key TEXT PRIMARY KEY,sha TEXT,entry TEXT)');
  const base=keywords(), known=new Map(), images=new Map();
  const bundled=new Map(loadCatalog().filter(t=>sunThemeOrder.includes(t.id))
    .map(t=>[t.id,new Map(t.icons.map(i=>[i.key,i]))]));
  const installed=db.prepare(`SELECT t.* FROM catalog_installs c JOIN themes t ON t.id=c.theme WHERE c.slug=?
    AND NOT EXISTS(SELECT 1 FROM catalog_installs other WHERE other.theme=t.id AND other.slug<>c.slug)`);
  const saved=db.prepare('SELECT 1 FROM catalog_additions WHERE slug=? AND theme=? AND key=?');
  const remember=db.prepare('INSERT OR REPLACE INTO catalog_additions VALUES(?,?,?,?)');
  function registry(rows){
    const all=new Map(base);
    for(const {key,title,aliases,tags} of rows)all.set(key,{key,title,aliases,tags,required:base.get(key)?.required??false});
    return keywords([...all.values()]);
  }
  function register(p,sha,app){
    known.set(p.key,{p,sha});
    for(const term of [app.key,app.title,...app.aliases]){
      const id=normalizeKeyword(term),prior=searchApps.get(id);
      if(!prior || prior.key===p.key)searchApps.set(id,{...prior,...app});
    }
  }
  function cacheImages(){
    images.clear();
    for(const {p} of known.values())for(const pics of Object.values(p.icons)){
      for(const {id,image} of pics.slice(1))images.set(id,Buffer.from(image,'base64'));
    }
  }
  const restored=[];
  for(const {key,sha,entry} of db.prepare('SELECT * FROM catalog_library').iterate()){
    try{
      const p=JSON.parse(entry);
      validate(p,key,sha);
      restored.push({p,sha});
    }catch{ /* Keep bundled artwork if the on-disk copy is damaged. */ }
  }
  const apps=registry(restored.map(row=>row.p));
  for(const {p,sha} of restored)register(p,sha,apps.get(p.key));
  cacheImages();
  function install(p,app,files){
    const {key,title}=app,ref='catalog:'+key;
    let item=db.prepare('SELECT i.* FROM items i JOIN catalog_keys k ON i.id=k.item WHERE k.key=?').get(key)
      || db.prepare('SELECT * FROM items WHERE ref=?').get(ref) || resolveItem(title);
    if(item && (item.ref?.startsWith('catalog:') && item.ref!==ref ||
      db.prepare('SELECT 1 FROM catalog_keys WHERE item=? AND key<>?').get(item.id,key)))return;
    for(const [slug,[{id}]] of Object.entries(p.icons)){
      const row=installed.get(slug);
      if(!row)continue;
      const source=bundled.get(slug).get(key);
      const prior=known.get(key)?.p.icons[slug]?.[0]?.id??source?.small;
      if(prior===id)continue;
      const icons=JSON.parse(row.icons),editor=JSON.parse(row.editor||'{}');
      if(!item)item=db.prepare('INSERT INTO items(title,ref,image) VALUES(?,?,?) RETURNING *').get(title,ref,id);
      db.prepare('INSERT OR IGNORE INTO catalog_keys VALUES(?,?)').run(key,item.id);
      const current=icons[item.id];
      // Never refill a deletion or replace private drawings/candidate sheets.
      const fresh=!prior && !saved.get(slug,row.id,key) && !current && !editor.details?.[item.id];
      const owned=current && (current===prior || (source?.small===prior && current===source?.master));
      remember.run(slug,row.id,key,JSON.stringify(app));
      if(item.ref?.startsWith('custom:') || editor.details?.[item.id]?.file || (!fresh && !owned))continue;
      if(owned){
        const old=picture(current);
        if(!old || digest(old.bytes)!==current)continue;
      }
      storeFile(files.get(id),'image/png');
      for(const table of ['shape_icons','shape_smalls','icon_masters'])
        db.prepare('INSERT OR IGNORE INTO '+table+' VALUES(?,?)').run(id,id);
      icons[item.id]=id;
      editor.details??={};editor.details[item.id]??={description:'',file:null};
      db.prepare('UPDATE themes SET icons=?,editor=? WHERE id=?').run(JSON.stringify(icons),JSON.stringify(editor),row.id);
    }
  }
  async function refresh(){
    if(!enabled)return 0;
    const index=await read(root+'index.json');
    check(index.schema===1 && Number.isSafeInteger(index.version) && index.version>0);
    const entries=Object.entries(index.projects);
    check(entries.length<=2048 && Object.keys(baseline.projects).every(k=>Object.hasOwn(index.projects,k)));
    const version=Number(db.prepare("SELECT v FROM settings WHERE k='libraryVersion'").get()?.v)||baseline.version;
    if(index.version<=version)return 0;
    const changes=[],files=new Map();
    let size=0;
    for(const [key,hash] of entries){
      check(validKey(key) && !Object.hasOwn(Object.prototype,key) && hex(hash));
      if(hash===(known.get(key)?.sha??baseline.projects[key]))continue;
      const p=await read(root+'projects/'+hash+'.json');
      const text=validate(p,key,hash);
      size+=Buffer.byteLength(text);
      check(size<=48*limit);
      changes.push({p,hash,text});
      for(const [slug,[{id}]] of Object.entries(p.icons)){
        const prior=known.get(key)?.p.icons[slug]?.[0]?.id??bundled.get(slug).get(key)?.small;
        if(id===prior || files.has(id))continue;
        const png=await download(root+'icons256/'+id+'.png');
        check(checkPng(png,256,key,true)===id);
        files.set(id,png);
      }
    }
    const apps=registry([...known.values(),...changes].map(row=>row.p));
    db.exec('BEGIN IMMEDIATE');
    try{
      for(const {p,hash,text} of changes){
        install(p,apps.get(p.key),files);
        db.prepare('INSERT OR REPLACE INTO catalog_library VALUES(?,?,?)').run(p.key,hash,text);
      }
      db.prepare("INSERT OR REPLACE INTO settings VALUES('libraryVersion',?)").run(String(index.version));
      db.exec('COMMIT');
    }catch(e){db.exec('ROLLBACK');throw e}
    for(const {p,hash} of changes)register(p,hash,apps.get(p.key));
    if(changes.length)cacheImages();
    return changes.length;
  }
  let until=0,pending;
  return {sync(){
    if(pending)return pending;
    if(now()<until)return Promise.resolve(0);
    until=now()+300000;
    return pending=refresh().finally(()=>{pending=undefined});
  },revised(slug,key,hash){
    // Only the verified installation and project binding can override a
    // default. A missing slot in a sparse theme can also be filled locally.
    const theme=bundled.get(slug);
    if(!theme || !key)return false;
    const shipped=theme.get(key);
    return hash!==shipped?.small && hash!==shipped?.master && hash!==known.get(key)?.p.icons[slug]?.[0]?.id;
  },variants:(slug,key)=>known.get(key)?.p.icons[slug]?.slice(1).map(p=>p.id),variant:id=>images.get(id)};
}
