import {randomBytes,createHash} from 'node:crypto';
const key = () => randomBytes(32).toString('hex');
const hash = value => createHash('sha256').update(value).digest('hex');

export function createPicker(sun, db, revision, lifetime) {
  db.exec('CREATE TABLE IF NOT EXISTS picker_sessions (id TEXT PRIMARY KEY,expires INTEGER,revision TEXT)');
  // A previous pairing did not grant catalog installs. Require a fresh approval.
  const scope = () => 'market-v1:' + revision();
  const pending = new Map();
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
    if (route === 'list') return {themes: await sun.action('pickerThemes', {})};
    if (route === 'apply') {
      if (busy) throw Error('主题正在应用，请稍后重试');
      busy = true;
      try {
        const result = await sun.action('applyTheme', {theme:data.theme});
        if (result.missing) throw Error('请先在工作室中应用一次该主题，生成预览小图');
        if (!result.applied) throw Error('请在工作室设置中连接 SunPanel');
        const applied = Object.keys(result.applied).length;
        if (!applied) throw Error('没有可应用的图标，请在工作室同步 SunPanel 图标');
        return {applied, changed:result.changed};
      } finally { busy = false; }
    }
    if (route !== 'preview') throw Error('未知操作');
    const saved = await sun.action('openTheme', {theme:data.theme});
    const list = await sun.action('list', {});
    const rows = list.items.filter(i=>saved.icons[i.id]);
    const offset = Number.isSafeInteger(data.offset) && data.offset >= 0 ? data.offset : 0;
    return {
      total:rows.length,
      icons:rows.slice(offset,offset+8).map(i=>{
        const master = saved.icons[i.id], pic = sun.picture(sun.smallFor(master)||master);
        return {name:i.title, src:pic?'data:'+pic.mime+';base64,'+pic.bytes.toString('base64'):null};
      })
    };
  };
}
