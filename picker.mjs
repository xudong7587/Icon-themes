import {randomBytes,createHash} from 'node:crypto';
import {PNG} from 'pngjs';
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

export function createPicker(sun, db, revision, lifetime) {
  db.exec('CREATE TABLE IF NOT EXISTS picker_sessions (id TEXT PRIMARY KEY,expires INTEGER,revision TEXT)');
  // A previous pairing did not grant catalog installs. Require a fresh approval.
  const scope = () => 'market-v1:' + revision();
  const pending = new Map();
  // Only a paired request for a currently linked icon may consult this cache.
  // Images are content-addressed, so replacing an icon invalidates its preview.
  const previews=new Map();
  let previewBytes=0;
  function preview(id) {
    if(previews.has(id)) return previews.get(id);
    const pic=sun.picture(id);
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
  let busy = false;
  return async function picker(route, data, auth, bearer) {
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
      return {};
    }
    if (route === 'exchange') {
      if (!valid || item.proof !== data.proof) throw Error('连接已超时');
      if (!item.approved) return {waiting:true};
      pending.delete(data.code);
      const token = key();
      db.prepare('DELETE FROM picker_sessions WHERE expires<=? OR revision<>?').run(now, scope());
      db.prepare('INSERT INTO picker_sessions VALUES(?,?,?)').run(hash(token), now + lifetime()*86400000, scope());
      return {token};
    }
    if (!bearer || !db.prepare('SELECT 1 FROM picker_sessions WHERE id=? AND expires>? AND revision=?').get(hash(bearer), now, scope())) {
      return {unauthorized:true};
    }
    if (route === 'unpair') {
      db.prepare('DELETE FROM picker_sessions WHERE id=?').run(hash(bearer));
      return {};
    }
    if (route === 'market' || route === 'install' || route === 'coverage') return sun.action(route, data);
    if (route === 'status') return {write:sun.lastWrite()};
    if (route === 'list') return {themes: await sun.action('pickerThemes', {}),write:sun.lastWrite()};
    if (route === 'apply') {
      if (busy) throw Error('主题正在应用，请稍后重试');
      busy = true;
      try {
        const result = await sun.action('applyTheme', {theme:data.theme}, smallPng);
        if (result.missing?.length) throw Error('图标未准备好，请刷新主题后重试');
        if (!result.applied) throw Error('请在工作室设置中连接 SunPanel');
        const applied = Object.keys(result.applied).length;
        if (!applied) throw Error('没有可应用的图标，请在工作室同步 SunPanel 图标');
        return {applied, changed:result.changed};
      } finally { busy = false; }
    }
    if (route !== 'preview') throw Error('未知操作');
    const saved = await sun.action('openTheme', {theme:data.theme});
    const local = data.revision!==undefined;
    if ((local||data.ifRevision!==undefined) && (local?data.revision:data.ifRevision)!==hash(JSON.stringify(saved.icons))) throw Error('主题已更新，请刷新后重试');
    const compact=!local && data.compact===true;
    const rows = sun.pickerItems().filter(i=>saved.icons[i.id]);
    if (local && (!rows.length || rows.length>512)) throw Error('本机应用支持 1–512 个图标');
    if (local && rows.length!==Object.keys(saved.icons).length) throw Error('主题缺少图标，请在工作室重新保存');
    const offset = Number.isSafeInteger(data.offset) && data.offset >= 0 ? data.offset : 0;
    const icons=[];
    for (const i of rows.slice(offset,offset+(compact?24:8))){
      const master=saved.icons[i.id], id=sun.smallFor(master)||master;
      if(compact){
        icons.push({name:i.title,src:preview(id)});
        // Large themes must not block unrelated Studio requests.
        if(icons.length%4===0)await new Promise(resolve=>setImmediate(resolve));
        continue;
      }
      const pic=sun.picture(id);
      const src=local?'data:image/png;base64,'+smallPng(pic).toString('base64'):
        pic?'data:'+pic.mime+';base64,'+pic.bytes.toString('base64'):null;
      icons.push({name:i.title,src});
    }
    return {...(local?{revision:data.revision}:{}),total:rows.length,icons};
  };
}
