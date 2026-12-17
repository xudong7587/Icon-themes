import fs from 'node:fs';
import {readIconBinding,readStudioIcon} from './scripts/catalog-binding.mjs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';

const hash=data=>createHash('sha256').update(data).digest('hex');
const fingerprint=value=>{
  if(!value || typeof value!=='string')return '';
  try{return hash(new URL(value.trim()).href)}catch{return hash(value.trim())}
};

// Sun-Panel v2 has no public API for enumerating every card. Only operate on
// ordinary link cards belonging to the owner of this locally mounted API token.
export function sunBridge(conf,history,picture){
  if(fs.existsSync(conf))conf=fs.realpathSync(conf);
  const file=path.join(conf,'database/database.db'),uploads=path.join(conf,'uploads');
  history.exec(`CREATE TABLE IF NOT EXISTS icon_link_history(owner INTEGER,ref TEXT,external TEXT,lan TEXT,PRIMARY KEY(owner,ref));
    CREATE TABLE IF NOT EXISTS original_card_icons(owner INTEGER,card INTEGER,link TEXT,icon TEXT,PRIMARY KEY(owner,card,link))`);
  const remember=history.prepare('INSERT OR IGNORE INTO icon_link_history VALUES(?,?,?,?)');
  function publish(id,png){
    if(!/^[a-f0-9]{64}$/.test(id))throw Error('无效图片引用');
    if(png && (!Buffer.isBuffer(png)||png.toString('hex',0,8)!=='89504e470d0a1a0a'))throw Error('无效图片格式');
    const pic=png?{mime:'image/png',bytes:png}:picture(id);
    if(!pic||pic.mime!=='image/png'||hash(pic.bytes)!==id)throw Error('图片校验失败');
    const dir=path.join(uploads,'sunny-icons');
    if(!fs.existsSync(dir))fs.mkdirSync(dir,{recursive:true});
    if(fs.realpathSync(dir)!==dir)throw Error('请挂载独立的 sunny-icons 目录');
    const dest=path.join(dir,id+'.png');
    if(!fs.existsSync(dest)){
      fs.writeFileSync(dest,pic.bytes,{flag:'wx',mode:0o644});
    }else if(!fs.lstatSync(dest).isFile()||hash(fs.readFileSync(dest))!==id)throw Error('已发布图标校验失败');
    return '/uploads/sunny-icons/'+id+'.png';
  }
  function readIcon(src){
    if(typeof src!=='string'||!src.startsWith('/uploads/')||!src.endsWith('.png'))return;
    try{
      const f=fs.realpathSync(conf+src);
      if(!f.startsWith(uploads+'/')||fs.statSync(f).size>2_000_000)return;
      const bytes=fs.readFileSync(f);
      if(bytes.subarray(0,8).toString('hex')==='89504e470d0a1a0a')return bytes;
    }catch{} // A missing uploaded file does not prevent listing other links.
  }
  return function bridge({token,operation,select,write=Date.now(),single}){
    if(!token)throw Error('请先在系统设置中连接 SunPanel');
    if(!fs.existsSync(file))throw Error('请先挂载 SunPanel 的 database 和 uploads 目录，详见安装说明');
    const applying=operation==='apply';
    const db=new DatabaseSync(file,{readOnly:!applying});
    try{
      db.exec('PRAGMA busy_timeout=5000');
      db.exec(applying?'BEGIN IMMEDIATE':'BEGIN');
      const owner=db.prepare('SELECT user_id FROM open_api_token WHERE token=? AND deleted_at IS NULL').get(token)?.user_id;
      if(owner==null)throw Error('SunPanel Token 未通过验证');
      if(operation==='validate'){
        db.prepare('SELECT id,title,only_name,card_data,updated_at,deleted_at,user_id,micro_app_id FROM item_card LIMIT 0').all();
        return;
      }
      const rows=db.prepare("SELECT id,title,only_name,card_data FROM item_card WHERE user_id=? AND deleted_at IS NULL AND micro_app_id='0' ORDER BY id").all(owner);
      const cards=rows.map(row=>{
        const card=JSON.parse(row.card_data);
        const external=fingerprint(card.url),lan=fingerprint(card.lanUrl);
        // Only a locally generated, owner-scoped ID is authoritative. A card's
        // editable only_name cannot impersonate a catalog or another user's item.
        const ref='card:'+owner+':'+row.id+':'+hash(external+'|'+lan+'|'+(row.only_name||'')).slice(0,24);
        if(external||lan)remember.run(owner,ref,external,lan);
        const src=card.icon?.src;
        const iconKey=card.icon?.type===2 ? readIconBinding(src)?.key : undefined;
        return {id:row.id,title:row.title||ref,ref,card,external,lan,iconKey,previous:[],
          read:()=>readIcon(readStudioIcon(src) ? src.split('#',1)[0] : src)};
      });
      // Preserve a prior binding after a card is recreated, only for a unique link.
      for(const old of history.prepare('SELECT * FROM icon_link_history WHERE owner=?').all(owner)){
        if(cards.some(c=>c.ref===old.ref)||/^(catalog|custom):/.test(old.ref))continue;
        let same=old.external?cards.filter(c=>c.external===old.external):[];
        if(same.length!==1&&old.lan)same=(same.length?same:cards).filter(c=>c.lan===old.lan);
        if(same.length===1)same[0].previous.push(old.ref);
      }
      const result=select(cards);
      if(!applying)return result;
      if(!Number.isSafeInteger(write)||write<1e12||write>=1e15)throw Error('工作室写入批次无效');
      const changed=[];
      for(const {target,image,ref,png} of result){
        if(!cards.includes(target))throw Error('SunPanel 卡片已变化，请刷新重试');
        const {card,id,external,lan,iconKey}=target;
        // Reapplying the same artwork is a new instruction too. Reuse the
        // content-addressed file and change only its local URL fragment.
        const src=publish(image,png)+'#icon-themes-'+(single?'icon':'write')+'='+write+(iconKey?'&key='+iconKey:'');
        if(card.icon?.src===src&&card.icon?.type===2)continue;
        history.prepare('INSERT OR IGNORE INTO original_card_icons VALUES(?,?,?,?)')
          .run(owner,id,hash(external+'|'+lan),JSON.stringify(card.icon??null));
        const next={...card,icon:{...card.icon,type:2,src}};
        const update=db.prepare('UPDATE item_card SET card_data=?,updated_at=CURRENT_TIMESTAMP WHERE id=? AND user_id=? AND deleted_at IS NULL')
          .run(JSON.stringify(next),id,owner);
        if(update.changes!==1)throw Error('SunPanel 卡片已变化，请刷新重试');
        changed.push(ref);
      }
      db.exec('COMMIT');
      return changed;
    }catch(e){
      if(/no such (table|column)/i.test(e.message))throw Error('当前 SunPanel 数据库结构暂不受支持，请检查 V2 版本及目录');
      throw e;
    }finally{db.close()}
  };
}
