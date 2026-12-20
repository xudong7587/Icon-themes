import {randomBytes,createHash,createHmac} from 'node:crypto';
import {PNG} from 'pngjs';
import {assetBytes,assetMime} from './scripts/catalog.mjs';
import {pngPicture} from './scripts/catalog-webp.mjs';
const key = () => randomBytes(32).toString('hex');
const hash = value => createHash('sha256').update(value).digest('hex');

// Only decoded pixels may leave the paired frame. Keep aspect ratio, center
// rectangular artwork and average premultiplied colors at transparent edges.
function thumbnail({data,width,height}, edge) {
  if (width===edge && height===edge) return data;
  const output=Buffer.alloc(edge*edge*4);
  const scale=Math.max(width,height)/edge, left=(edge*scale-width)/2, top=(edge*scale-height)/2;
  for (let y=0;y<edge;y++) for (let x=0;x<edge;x++) {
    const x0=x*scale-left, y0=y*scale-top, x1=x0+scale, y1=y0+scale;
    let r=0,g=0,b=0,a=0;
    for (let j=Math.max(0,Math.floor(y0));j<Math.min(y1,height);j++) {
      const dy=Math.min(y1,j+1)-Math.max(y0,j);
      for (let i=Math.max(0,Math.floor(x0));i<Math.min(x1,width);i++) {
        const at=(j*width+i)*4;
        const alpha=data[at+3]*dy*(Math.min(x1,i+1)-Math.max(x0,i));
        r+=data[at]*alpha;g+=data[at+1]*alpha;b+=data[at+2]*alpha;a+=alpha;
      }
    }
    if (!a) continue;
    const at=(y*edge+x)*4;
    output[at]=Math.round(r/a);output[at+1]=Math.round(g/a);output[at+2]=Math.round(b/a);
    output[at+3]=Math.round(a/(scale*scale));
  }
  return output;
}

function smallPng(pic,edge=256) {
  const bytes=pic?.bytes;
  const invalid=Error('请在工作室重新保存图标，使用不超过 3 MiB、边长不超过 2048 的静态 PNG');
  if (pic?.mime!=='image/png' || !Buffer.isBuffer(bytes) || bytes.length<57 || bytes.length>3*1024*1024 ||
      bytes.toString('hex',0,8)!=='89504e470d0a1a0a' || bytes.readUInt32BE(8)!==13 ||
      bytes.toString('latin1',12,16)!=='IHDR' || bytes[28]!==0) throw invalid;
  const width=bytes.readUInt32BE(16), height=bytes.readUInt32BE(20);
  if (!width || !height || width>2048 || height>2048) throw invalid;
  // Reject duplicate headers and animation before allocating a pixel buffer.
  for (let at=33,count=0;;count++) {
    if (at+12>bytes.length || count>=1024) throw invalid;
    const type=bytes.toString('latin1',at+4,at+8);
    const size=bytes.readUInt32BE(at);
    at+=size+12;
    if (type==='IHDR' || type==='acTL' || at>bytes.length) throw invalid;
    if (type==='IEND') {
      if (size || at!==bytes.length) throw invalid;
      break;
    }
  }
  try {
    const data=thumbnail(PNG.sync.read(bytes,{checkCRC:true}),edge);
    return PNG.sync.write({data,width:edge,height:edge},edge===96?{deflateLevel:2,filterType:1}:undefined);
  } catch {throw invalid;}
}

const identifier=value=>typeof value==='string' && /^[a-f0-9]{32}$/.test(value);
const digest=value=>typeof value==='string' && /^[a-f0-9]{64}$/.test(value);
// Older widgets expect PNG data URLs. Verify the stored WebP before decoding
// and keep its original content ID in the manifest and the preview cache.
async function pickerImage(id,pic) {
  if(pic?.mime!=='image/webp')return pic;
  if(!Buffer.isBuffer(pic.bytes) || hash(pic.bytes)!==id)throw Error('图标内容与摘要不符');
  return pngPicture(pic);
}
const localPng=pic=>'data:image/png;base64,'+smallPng(pic).toString('base64');
export function createPicker(sun, db, sessionRevision, lifetime, allowedOrigins=[]) {
  db.exec(`CREATE TABLE IF NOT EXISTS picker_sessions (id TEXT PRIMARY KEY,expires INTEGER,revision TEXT);
    CREATE TABLE IF NOT EXISTS picker_catalog_grants (
      session TEXT PRIMARY KEY REFERENCES picker_sessions(id) ON DELETE CASCADE,
      context TEXT NOT NULL, grant_hash TEXT UNIQUE)`);
  db.exec(`CREATE TABLE IF NOT EXISTS picker_delivery(
    browser TEXT PRIMARY KEY, session TEXT UNIQUE, context TEXT NOT NULL, command TEXT);
    CREATE TRIGGER IF NOT EXISTS picker_delivery_cleanup AFTER DELETE ON picker_sessions
    BEGIN
      DELETE FROM picker_delivery WHERE session=OLD.id;
    END;
    DELETE FROM picker_delivery WHERE NOT EXISTS
      (SELECT 1 FROM picker_sessions WHERE id=picker_delivery.session)`);
  // Only the same authenticated Studio browser that approved the pairing
  // can address it. The user node and shared readers cannot receive writes.
  function deliver(browser,command){
    if(!browser || command.write!==sun.lastWrite())return false;
    return !!db.prepare(`UPDATE picker_delivery SET command=? WHERE browser=? AND session IN
      (SELECT id FROM picker_sessions WHERE expires>? AND revision=?)`).run(JSON.stringify(command),browser,Date.now(),scope()).changes;
  }
  // A previous pairing did not grant catalog installs. Require a fresh approval.
  const scope = () => 'market-v1:' + sessionRevision();
  const context = data => identifier(data.profile) && allowedOrigins.includes(data.origin)
    ? hash(JSON.stringify([data.origin,data.profile])) : null;
  const pairing=db.prepare('SELECT expires FROM picker_sessions WHERE id=? AND expires>? AND revision=?');
  const shared=db.prepare(`SELECT 1 FROM picker_catalog_grants g JOIN picker_sessions p ON p.id=g.session
    WHERE g.grant_hash=? AND g.context=? AND p.expires>? AND p.revision=?`);
  // Always consult the original session, even when resuming a long poll.
  function canReadCatalog(data,bearer) {
    const binding=context(data);
    if(!binding || !bearer)return false;
    if(digest(bearer))return !!pairing.get(hash(bearer),Date.now(),scope());
    const grant=bearer.startsWith('catalog-') && bearer.slice(8);
    return digest(grant) && !!shared.get(hash(grant),binding,Date.now(),scope());
  }
  const pending = new Map();
  // Only a paired request for a currently linked icon may consult this cache.
  // Images are content-addressed, so replacing an icon invalidates its preview.
  const previews=new Map();
  let previewBytes=0;
  async function preview(id,builtin=false) {
    if(previews.has(id)) return previews.get(id);
    const pic=await pickerImage(id,builtin?{mime:assetMime(id),bytes:assetBytes(id,256)}:sun.picture(id));
    if(previews.has(id))return previews.get(id);
    if(!pic) return null;
    if(pic.mime!=='image/png')return 'data:'+pic.mime+';base64,'+pic.bytes.toString('base64');
    const src='data:image/png;base64,'+smallPng(pic,96).toString('base64');
    previews.set(id,src);previewBytes+=src.length;
    while(previewBytes>32*1024*1024 || previews.size>1200){
      const oldest=previews.keys().next().value;
      previewBytes-=previews.get(oldest).length;
      previews.delete(oldest);
    }
    return src;
  }
  const imageId=master=>sun.smallFor(master)||master;
  function themeRows(theme,icons,withKeys,local) {
    const rows=sun.pickerItems(withKeys,theme,icons).filter(i=>icons[i.id]);
    if (local && (!rows.length || rows.length>512)) throw Error('本机应用支持 1–512 个图标');
    if (local && rows.length!==Object.keys(icons).length) throw Error('主题缺少图标，请在工作室重新保存');
    return rows;
  }
  // The editor only needs the saved SunPanel themes, not the market, draft
  // sheets or write access. Resolve every index against the same revision as
  // the manifest. The client may reuse bundled files but never request a hash.
  async function catalog(data) {
    if(Object.keys(data).some(k=>!['origin','profile','theme','revision','indices','live'].includes(k)))
      throw Error('图标目录请求无效');
    const {theme,revision,indices}=data;
    if(theme===undefined && revision===undefined && indices===undefined)return {themes:sun.pickerThemes(true)};
    if(!Number.isSafeInteger(theme) || theme<1 || !digest(revision))throw Error('主题或版本无效');
    let icons;
    try{icons=await sun.action('theme',{theme})}
    catch(err){
      if(data.live===true && err.message==='找不到主题')return {stale:true};
      throw err;
    }
    if(hash(JSON.stringify(icons))!==revision){
      // A live reader can be overtaken by a save between pages. Never mix
      // revisions or return any artwork from the superseding snapshot.
      if(data.live===true)return {stale:true};
      throw Error('主题已更新，请刷新后重试');
    }
    const rows=themeRows(theme,icons,true,true);
    if(indices===undefined)return {items:rows.map(({title,key,hash,revised})=>({name:title,key,hash,...(revised?{revised:true}:{})}))};
    if(!Array.isArray(indices) || indices.length<1 || indices.length>8 || new Set(indices).size!==indices.length ||
      indices.some(i=>!Number.isSafeInteger(i) || i<0 || i>=rows.length))throw Error('图标序号无效');
    return {icons:await Promise.all(indices.map(async i=>{
      const id=rows[i].hash;
      return localPng(await pickerImage(id,sun.picture(id)));
    }))};
  }
  let busy = false;
  async function picker(route, data, auth, bearer) {
    if(route==='catalog')return canReadCatalog(data,bearer)?catalog(data):{unauthorized:true};
    if(bearer?.startsWith('catalog-'))return {unauthorized:true};
    const now = Date.now();
    if (route === 'pair') {
      for (const [id,item] of pending) if (item.until <= now) pending.delete(id);
      if (pending.size >= 100) throw Error('连接请求过多，请稍后重试');
      const code = key(), proof = key();
      pending.set(code, {proof, until: now + 180000, revision: scope()});
      return {code, proof};
    }
    const item = pending.get(data.code);
    const valid = item && item.until > now && item.revision === scope();
    if (route === 'approve') {
      if (!auth || !valid) throw Error('请登录工作室并从小组件重新连接');
      item.approved = true;
      item.browser=auth.browser;
      return {};
    }
    if (route === 'exchange') {
      if (!valid || item.proof !== data.proof) throw Error('连接已超时');
      if (!item.approved) return {waiting:true};
      pending.delete(data.code);
      const token = key(), binding=context(data);
      if(binding)sun.forgetPicker?.(null,binding);
      db.prepare('DELETE FROM picker_sessions WHERE expires<=? OR revision<>?').run(now, scope());
      const session=hash(token);
      db.prepare('INSERT INTO picker_sessions VALUES(?,?,?)').run(session, now + lifetime()*86400000, scope());
      if(binding)db.prepare('INSERT INTO picker_catalog_grants(session,context) VALUES(?,?)').run(session,binding);
      if(binding && item.browser)db.prepare('INSERT OR REPLACE INTO picker_delivery VALUES(?,?,?,NULL)').run(item.browser,session,binding);
      return {token};
    }
    const session=bearer && hash(bearer);
    const paired=session && pairing.get(session, now, scope());
    if (!paired) return {unauthorized:true};
    if(route==='catalog-share'){
      const binding=context(data);
      if(!binding || Object.keys(data).length!==2)return {unauthorized:true};
      // Existing installations did not record the pairing context. Bind those
      // sessions on first use, without ever rebinding a different profile.
      const grant=createHmac('sha256',bearer).update('picker-catalog-v1:'+binding).digest('hex');
      const {changes}=db.prepare(`INSERT INTO picker_catalog_grants(session,context,grant_hash) VALUES(?,?,?)
        ON CONFLICT(session) DO UPDATE SET grant_hash=excluded.grant_hash WHERE context=excluded.context`)
        .run(session,binding,hash(grant));
      return changes?{grant}:{unauthorized:true};
    }
    if (route === 'unpair') {
      db.prepare('DELETE FROM picker_sessions WHERE id=?').run(session);
      sun.forgetPicker?.(session);
      return {};
    }
    if (route === 'market' || route === 'install' || route === 'coverage') return sun.action(route, data);
    if (route === 'status'){
      const write=sun.lastWrite(),binding=context(data);
      const row=binding && db.prepare('SELECT command FROM picker_delivery WHERE session=? AND context=?').get(session,binding);
      const activation=row?.command && JSON.parse(row.command);
      return activation?.write===write?{write,activation}:{write};
    }
    if (route === 'list') return {themes: data?.withBase===true ? sun.pickerThemes(true) : await sun.action('pickerThemes', {}),write:sun.lastWrite()};
    if (route === 'apply') {
      if (busy) throw Error('主题正在应用，请稍后重试');
      busy = true;
      try {
        const result = await sun.action('applyTheme', {theme:data.theme}, smallPng);
        if (result.missing?.length) throw Error('图标未准备好，请刷新主题后重试');
        if (!result.applied) throw Error('请在工作室设置中连接 SunPanel');
        const applied = Object.keys(result.applied).length;
        if (!applied) throw Error('没有可应用的图标，请在工作室同步 SunPanel 图标');
        sun.forgetPicker?.(session);
        return {applied, changed:result.changed};
      } finally { busy = false; }
    }
    if (route === 'follow') {
      if(data.clear===true){sun.forgetPicker(session);return {};}
      const binding=context(data);
      if(!binding || !Number.isSafeInteger(data.theme) || data.theme<1 || !digest(data.revision))throw Error('无法同步，请重新连接主题工作室');
      const id=randomBytes(16).toString('hex');
      return {id,base:sun.followPicker(session,binding,hash(id),data.theme,data.revision,paired.expires)};
    }
    const sync=route==='sync';
    if (!sync && route !== 'preview') throw Error('未知操作');
    const write=sync?sun.lastWrite():undefined;
    let saved;
    if(sync){
      // Never let the embedding page select a theme. Resolve the original
      // grant again for every page, including after an unpair or deletion.
      const binding=context(data);
      if(!binding || !identifier(data.id) || !digest(data.revision) ||
          Object.keys(data).some(k=>!['id','revision','origin','profile','offset','expected','defaults'].includes(k)))return {write};
      saved=sun.followingPicker(session,binding,hash(data.id));
      if(!saved)return {write};
    }else saved=await sun.action('openTheme', {theme:data.theme});
    const local = sync || data.revision!==undefined;
    const revision=hash(JSON.stringify(saved.icons));
    if(sync && revision===data.revision)return {write};
    const expected=sync?data.expected:local?data.revision:data.ifRevision;
    if ((expected!==undefined || (sync && data.offset)) && expected!==revision) throw Error('主题已更新，请刷新后重试');
    const compact=!local && data.compact===true;
    const withKeys=sync || local && data.keys===true;
    // The paired frame paints 96px previews from the same published art
    // as the plugin. Only the installation receipt can identify its base.
    const defaults=compact && Array.isArray(data.defaults) && data.defaults.length<=512
      ? new Set(data.defaults) : undefined;
    let rows=themeRows(sync?saved.id:data.theme,saved.icons,withKeys || !!defaults,local);
    if(defaults?.size){
      const base=sun.pickerDefaults(data.theme)?.filter(i=>defaults.has(i.key));
      if(base?.length){
        const covered=new Set(base.map(i=>i.key));
        // Keep the default slot and ordering. Its saved revision wins over
        // the bundled thumbnail, including originals from the official library.
        const selected=new Map(rows.map(i=>[i.key,i]));
        const slots=base.map(i=>{
          const current=selected.get(i.key);
          return current && current.hash!==i.small?current:i;
        });
        rows=[...slots,...rows.filter(i=>!covered.has(i.key))];
      }
    }
    // The browser may narrow the followed theme, never pick another theme
    // or request a file by path. The revision still covers the full theme.
    if(sync && data.defaults!==undefined){
      if(!Array.isArray(data.defaults) || data.defaults.length>512 ||
          data.defaults.some(key=>typeof key!=='string' || key.length>64 || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(key)))return {write};
      const defaults=new Set(data.defaults);
      rows=rows.filter(row=>row.revised || !defaults.has(row.key));
    }
    const offset = Number.isSafeInteger(data.offset) && data.offset >= 0 ? data.offset : 0;
    const icons=[],batch=rows.slice(offset,offset+(compact?24:8));
    for (const i of batch){
      const id=i.small || i.hash || imageId(saved.icons[i.id]);
      if(compact){
        icons.push({name:i.title,src:await preview(id,!!i.small)});
        // Large themes must not block unrelated Studio requests.
        if(icons.length%4===0)await new Promise(resolve=>setImmediate(resolve));
        continue;
      }
      const pic=await pickerImage(id,sun.picture(id));
      const src=local?localPng(pic):
        pic?'data:'+pic.mime+';base64,'+pic.bytes.toString('base64'):null;
      icons.push({name:i.title,src,...(sync && i.revised?{revised:true}:{})});
    }
    return {...(sync?{write,theme:{id:saved.id,name:saved.name,revision}}:{}),
      ...(local?{revision}:{}),...(withKeys?{keys:batch.map(i=>i.key??null)}:{}),total:rows.length,icons};
  }
  return Object.assign(picker,{canReadCatalog,deliver});
}
