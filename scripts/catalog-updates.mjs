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

export function defaultUpdates({db,storeFile,resolveItem,searchApps,repo=process.env.MARKET_REPO,
                                read=readGitHub,download=readPng,now=Date.now}){
  if(repo?.toLowerCase()!=='xudong7587/icon-themes')return;
  const root=new URL('../catalog/',indexURL(repo)).href;
  const themes=loadCatalog().filter(t=>t.platform==='sun' && t.builtin);
  const base=keywords();
  db.exec('CREATE TABLE IF NOT EXISTS catalog_additions (slug TEXT,theme INTEGER,key TEXT,meta TEXT,PRIMARY KEY(slug,theme,key))');
  const seen=db.prepare('SELECT 1 FROM catalog_additions WHERE slug=? AND theme=? AND key=?');
  const installed=db.prepare('SELECT t.* FROM catalog_installs c JOIN themes t ON t.id=c.theme WHERE c.slug=?');
  const remember=db.prepare('INSERT INTO catalog_additions VALUES(?,?,?,?)');
  for(const {key,meta} of db.prepare('SELECT DISTINCT key,meta FROM catalog_additions').all())
    if(!base.has(key))searchApps.set(normalizeKeyword(key),JSON.parse(meta));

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
      searchApps.set(normalizeKeyword(app.key),app);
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
