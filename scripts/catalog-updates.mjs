// Default drawings are published in the project's own public catalog. A
// custom community index is not authority to change the built-in themes.
import {keywords,loadCatalog,validateTheme,checkPng,normalizeKeyword} from './catalog.mjs';
import {readGitHub} from './catalog-share.mjs';
import {indexURL} from './catalog-market.mjs';

async function readPng(url){
  const r=await fetch(url,{redirect:'error',credentials:'omit',signal:AbortSignal.timeout(15000)});
  if(!r.ok)throw Error('无法读取已发布的图标');
  const parts=[];let size=0;
  for await(const part of r.body){
    size+=part.length;
    if(size>393216)throw Error('图标过大');
    parts.push(part);
  }
  return Buffer.concat(parts);
}

function additionReceipts(db){
  db.exec('CREATE TABLE IF NOT EXISTS catalog_additions (slug TEXT,theme INTEGER,key TEXT,meta TEXT,PRIMARY KEY(slug,theme,key))');
  return {
    seen:db.prepare('SELECT 1 FROM catalog_additions WHERE slug=? AND theme=? AND key=?'),
    remember:db.prepare('INSERT OR IGNORE INTO catalog_additions VALUES(?,?,?,?)')
  };
}

// X shipped after the 161-project set. Both the old online updater and
// this offline migration use the same per-install receipt. Missing artwork
// after a receipt is a deletion, not permission to fill it in again.
export function bundledAdditions({db,registry,items,storeArtwork}){
  const app=registry.get('x');
  if(!app)return;
  const {key,title,aliases}=app, ref='catalog:'+key;
  const {seen,remember}=additionReceipts(db);
  const meta=JSON.stringify(app);
  const drawing=t=>t.builtin && t.icons.find(i=>i.key===key);
  function installed(t,id){
    if(drawing(t))remember.run(t.id,id,key,meta);
  }
  const target=db.prepare(`SELECT t.id,t.icons,t.editor FROM themes t
    JOIN catalog_installs c ON t.id=c.theme WHERE c.slug=? AND c.version=?
    AND NOT EXISTS(SELECT 1 FROM catalog_installs other WHERE other.theme=t.id AND other.slug<>c.slug)`);
  function migrate(themes){
    const pending=[];
    for(const theme of themes){
      const icon=drawing(theme);
      if(!icon)continue;
      const row=target.get(theme.id,theme.version);
      if(row&&!seen.get(theme.id,row.id,key))pending.push({theme,icon,row});
    }
    if(!pending.length)return;
    const list=items();
    const bound=db.prepare('SELECT item FROM catalog_keys WHERE key=?').get(key);
    const names=new Set([key,title,...aliases].map(normalizeKeyword));
    const matches=list.filter(i=>names.has(normalizeKeyword(i.title)));
    let item=bound?list.find(i=>i.id===bound.item):list.find(i=>i.ref===ref);
    if(!item){
      if(bound||matches.length>1)return;
      item=matches[0];
    }
    if(item?.ref?.startsWith('catalog:')&&item.ref!==ref)return;
    if(item&&db.prepare('SELECT 1 FROM catalog_keys WHERE item=? AND key<>?').get(item.id,key))return;
    item??=db.prepare('INSERT INTO items(title,ref,image) VALUES(?,?,?) RETURNING *').get(title,ref,pending[0].icon.small);
    db.prepare('INSERT OR IGNORE INTO catalog_keys VALUES(?,?)').run(key,item.id);
    for(const {theme,icon,row} of pending){
      installed(theme,row.id);
      // A custom project can be drawn only in selected themes. Bind it for
      // lookup without changing its selection, candidate sheet or coverage.
      const icons=JSON.parse(row.icons),editor=JSON.parse(row.editor||'{}');
      if(item.ref?.startsWith('custom:') || Object.hasOwn(icons,item.id) || editor.details?.[item.id] ||
         matches.some(other=>Object.hasOwn(icons,other.id)))continue;
      storeArtwork(icon);
      icons[item.id]=icon.master;
      editor.details??={};
      editor.details[item.id]={description:'',file:null};
      db.prepare('UPDATE themes SET icons=?,editor=? WHERE id=?').run(JSON.stringify(icons),JSON.stringify(editor),row.id);
    }
  }
  return {installed,upgrade(themes){
    db.exec('BEGIN IMMEDIATE');
    try{migrate(themes);db.exec('COMMIT')}
    catch(error){db.exec('ROLLBACK');throw error}
  }};
}

export function defaultUpdates({db,storeFile,resolveItem,searchApps,repo=process.env.MARKET_REPO,
                                read=readGitHub,download=readPng,now=Date.now}){
  const base=keywords();
  const {seen,remember}=additionReceipts(db);
  function register(app){
    for(const word of [app.key,app.title,...app.aliases]){
      const term=normalizeKeyword(word);
      if(!searchApps.has(term) || searchApps.get(term).key===app.key)searchApps.set(term,app);
    }
  }
  // A previously verified project must remain searchable after an offline restart.
  for(const {key,meta} of db.prepare('SELECT DISTINCT key,meta FROM catalog_additions').all()){
    if(base.has(key))continue;
    try{
      const app=keywords([...base.values(),JSON.parse(meta)]).get(key);
      if(app)register(app);
    }catch{ /* A stale or malformed receipt cannot add a standard key. */ }
  }
  if(repo?.toLowerCase()!=='xudong7587/icon-themes')return;
  const root=new URL('../catalog/',indexURL(repo)).href;
  const themes=loadCatalog().filter(t=>t.platform==='sun' && t.builtin);
  const installed=db.prepare('SELECT t.* FROM catalog_installs c JOIN themes t ON t.id=c.theme WHERE c.slug=?');

  function append(slug,theme,app,small,bytes){
    db.exec('BEGIN IMMEDIATE');
    try{
      const row=installed.get(slug);
      if(row?.id!==theme || seen.get(slug,theme,app.key)){db.exec('ROLLBACK');return 0}
      const icons=JSON.parse(row.icons),editor=JSON.parse(row.editor||'{}');
      const ref='catalog:'+app.key;
      let item=db.prepare('SELECT item AS id FROM catalog_keys WHERE key=?').get(app.key) ||
        db.prepare('SELECT id FROM items WHERE ref=?').get(ref) || resolveItem(app.title);
      if(!item)item=db.prepare('INSERT INTO items(title,ref,image) VALUES(?,?,?) RETURNING id').get(app.title,ref,small);
      const occupied=db.prepare('SELECT key FROM catalog_keys WHERE item=?').get(item.id);
      if(occupied && occupied.key!==app.key){db.exec('ROLLBACK');return 0}
      const add=!Object.hasOwn(icons,item.id);
      if(add){
        storeFile(bytes,'image/png');
        db.prepare('INSERT OR IGNORE INTO shape_icons VALUES(?,?)').run(small,small);
        db.prepare('INSERT OR IGNORE INTO shape_smalls VALUES(?,?)').run(small,small);
        db.prepare('INSERT OR IGNORE INTO icon_masters VALUES(?,?)').run(small,small);
        icons[item.id]=small;
        editor.details??={};editor.details[item.id]??={description:'',file:null};
        db.prepare('UPDATE themes SET icons=?,editor=? WHERE id=?').run(JSON.stringify(icons),JSON.stringify(editor),theme);
      }
      db.prepare('INSERT OR IGNORE INTO catalog_keys VALUES(?,?)').run(app.key,item.id);
      remember.run(slug,theme,app.key,JSON.stringify(app));
      db.exec('COMMIT');
      register(app);
      return Number(add);
    }catch(e){db.exec('ROLLBACK');throw e}
  }
  async function run(){
    const remote=keywords(await read(root+'keywords.json'));
    const extras=[...remote.values()].filter(app=>!base.has(app.key));
    if(!extras.length)return 0;
    // Existing aliases cannot be reassigned by a later release.
    keywords([...base.values(),...extras]);
    let added=0, remaining=48;
    for(const local of themes){
      const row=installed.get(local.id);
      if(!row||!extras.some(app=>!seen.get(local.id,row.id,app.key)))continue;
      const updated=validateTheme(await read(root+'themes/'+local.id+'.json'),remote);
      if(updated.id!==local.id||updated.author!==local.author||updated.version<local.version)continue;
      for(const {key,small} of updated.icons){
        if(base.has(key)||seen.get(local.id,row.id,key))continue;
        if(!remaining--)return added;
        const bytes=await download(root+'icons256/'+small+'.png');
        if(checkPng(bytes,256,key)!==small)throw Error('公开图标摘要不匹配');
        added+=append(local.id,row.id,remote.get(key),small,bytes);
      }
    }
    return added;
  }
  let until=0,pending;
  return ()=>{
    if(pending)return pending;
    if(now()<until)return Promise.resolve(0);
    until=now()+300000;
    pending=run().catch(()=>0).finally(()=>{pending=undefined});
    return pending;
  };
}
