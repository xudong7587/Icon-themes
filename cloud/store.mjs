import {DatabaseSync} from 'node:sqlite';
import {randomBytes} from 'node:crypto';
import {mkdirSync} from 'node:fs';
import {join} from 'node:path';
import {check,fields,plain,themeId,userId,username} from './validation.mjs';

const day=86400000,zone=8*3600000;
const code=id=>String(id).padStart(5,'0');
const iso=ts=>new Date(ts).toISOString();
const admin=user=>user.role==='owner' || user.role==='admin';
const denied=()=>check(false,'没有此操作权限',403,'FORBIDDEN');
const userView=({id,username,role,avatar,blocked})=>({id:code(id),username,role,avatar,blocked:!!blocked});
function entry(row){
  const {id,author,authorId,version,name,description,status,reason,createdAt,downloads}=row;
  const keys=JSON.parse(row.keys);
  return {id,name,description,author,authorId:code(authorId),version,keys,count:keys.length,
    downloads,status,reason,createdAt,publishedVersion:row.publishedVersion};
}
function found(row){
  check(row,'没有找到该记录',404,'NOT_FOUND');
  return row;
}
function current(ok){
  check(ok,'稿件版本已变化，请刷新后重试',409,'VERSION_CONFLICT');
}

export function openStore(dataDir,ownerHash,now){
  mkdirSync(dataDir,{recursive:true,mode:0o700});
  const db=new DatabaseSync(join(dataDir,'market.db'));
  db.exec(`
    PRAGMA journal_mode=WAL;
    PRAGMA busy_timeout=2500;
    PRAGMA synchronous=FULL;
    PRAGMA foreign_keys=ON;
    PRAGMA trusted_schema=OFF;
    PRAGMA secure_delete=ON;
    PRAGMA cache_size=-8192;
    CREATE TABLE IF NOT EXISTS secrets(name TEXT PRIMARY KEY, value BLOB NOT NULL) STRICT;
    INSERT OR IGNORE INTO secrets VALUES('ip',randomblob(32));
    CREATE TABLE IF NOT EXISTS users(
      id INTEGER PRIMARY KEY AUTOINCREMENT CHECK(id BETWEEN 1 AND 99999),
      username TEXT NOT NULL, folded TEXT UNIQUE NOT NULL, token_hash TEXT UNIQUE NOT NULL,
      avatar TEXT NOT NULL DEFAULT '', role TEXT NOT NULL DEFAULT 'user' CHECK(role IN ('user','admin','owner')),
      blocked INTEGER NOT NULL DEFAULT 0, CHECK((role='owner')=(id=1))
    ) STRICT;
    CREATE TABLE IF NOT EXISTS profiles(
      user INTEGER PRIMARY KEY REFERENCES users(id), username TEXT NOT NULL, folded TEXT UNIQUE NOT NULL, avatar TEXT NOT NULL
    ) STRICT;
    CREATE TABLE IF NOT EXISTS themes(
      id TEXT PRIMARY KEY, owner INTEGER NOT NULL REFERENCES users(id),
      revision INTEGER NOT NULL, published INTEGER, downloads INTEGER NOT NULL DEFAULT 0
    ) STRICT;
    CREATE TABLE IF NOT EXISTS issued_ids(id TEXT PRIMARY KEY) STRICT;
    INSERT OR IGNORE INTO issued_ids SELECT id FROM themes;
    CREATE INDEX IF NOT EXISTS by_owner ON themes(owner);
    CREATE TABLE IF NOT EXISTS versions(
      id TEXT NOT NULL REFERENCES themes(id) ON DELETE CASCADE, version INTEGER NOT NULL,
      name TEXT NOT NULL, description TEXT NOT NULL, keys TEXT NOT NULL, createdAt TEXT NOT NULL,
      author TEXT NOT NULL, folded TEXT NOT NULL, avatar TEXT NOT NULL,
      status TEXT NOT NULL CHECK(status IN ('pending','approved','rejected')),
      reason TEXT NOT NULL DEFAULT '', PRIMARY KEY(id,version)
    ) STRICT;
    CREATE INDEX IF NOT EXISTS pending_names ON versions(folded) WHERE status='pending';
    CREATE TABLE IF NOT EXISTS moderation(
      id INTEGER PRIMARY KEY, at TEXT NOT NULL, actor INTEGER NOT NULL REFERENCES users(id),
      action TEXT NOT NULL, target TEXT NOT NULL, version INTEGER, reason TEXT NOT NULL
    ) STRICT;
    CREATE TABLE IF NOT EXISTS packages(
      id TEXT NOT NULL, version INTEGER NOT NULL, bytes INTEGER NOT NULL,
      preview TEXT NOT NULL, body TEXT NOT NULL, PRIMARY KEY(id,version),
      FOREIGN KEY(id,version) REFERENCES versions(id,version) ON DELETE CASCADE
    ) STRICT;
    CREATE TABLE IF NOT EXISTS market_boards(
      id TEXT NOT NULL,version INTEGER NOT NULL,cover TEXT NOT NULL,sheet TEXT NOT NULL,
      PRIMARY KEY(id,version),FOREIGN KEY(id,version) REFERENCES packages(id,version) ON DELETE CASCADE
    ) STRICT;
    CREATE INDEX IF NOT EXISTS package_sizes ON packages(bytes);
    CREATE TABLE IF NOT EXISTS limits(
      kind TEXT NOT NULL, subject TEXT NOT NULL, expires INTEGER NOT NULL,
      used INTEGER NOT NULL, PRIMARY KEY(kind,subject)
    ) STRICT;
    CREATE INDEX IF NOT EXISTS expired ON limits(expires);
  `);
  // The owner comes only from the service's secret, never a registration.
  try{
    db.prepare(`INSERT INTO users(id,username,folded,role,token_hash) VALUES(1,'Sunny','sunny','owner',?)
      ON CONFLICT(id) DO UPDATE SET token_hash=excluded.token_hash`).run(ownerHash);
  }catch{
    db.close();
    throw Error('请为站点作者配置独立的凭证');
  }

  const get=(sql,...args)=>db.prepare(sql).get(...args);
  const run=(sql,...args)=>db.prepare(sql).run(...args);
  function commit(fn){
    db.exec('BEGIN IMMEDIATE');
    try{
      const result=fn();
      db.exec('COMMIT');
      return result;
    }catch(error){
      db.exec('ROLLBACK');
      throw error;
    }
  }
  const find=hash=>hash && get('SELECT * FROM users WHERE token_hash=?',hash);
  function authenticated(hash){
    const user=find(hash);
    check(user,'请使用有效的身份凭证',401,'UNAUTHORIZED');
    return user;
  }
  function reviewer(hash){
    const user=authenticated(hash);
    if(!admin(user) || user.blocked)denied();
    return user;
  }

  function log(actor,action,target,version=null,reason=''){
    run('INSERT INTO moderation(at,actor,action,target,version,reason) VALUES(?,?,?,?,?,?)',
      iso(now()),actor.id,action,target,version,reason);
  }

  // Expiring, pseudonymous counters. Consume only inside the same transaction
  // as the operation, so malformed requests cannot spend the user's quota.
  function expiry(weekly=false){
    const d=Math.floor((now()+zone)/day);
    return (d+(weekly?7-(d+3)%7:1))*day-zone;
  }
  const used=(kind,key)=>get('SELECT used FROM limits WHERE kind=? AND subject=? AND expires>?',kind,key,now())?.used??0;
  function bump(kind,key,end){
    run('DELETE FROM limits WHERE expires<=?',now());
    run(`INSERT INTO limits VALUES(?,?,?,1) ON CONFLICT(kind,subject)
      DO UPDATE SET used=used+1,expires=excluded.expires`,kind,key,end);
  }
  function quota(user,ip){
    const count=Math.max(used('submit',ip),user.role==='owner'?0:used('account',code(user.id)));
    return {used:count,limit:3,resetAt:iso(expiry(true))};
  }
  function eligible(user,ip,replaceId,withAvatar){
    check(!user.blocked,'该用户已被限制投稿',403,'UPLOAD_BLOCKED');
    check(user.avatar || withAvatar,'请先设置头像',400,'AVATAR_REQUIRED');
    if(replaceId){
      const row=found(get('SELECT owner FROM themes WHERE id=?',replaceId));
      if(row.owner!==user.id)denied();
    }
    check(quota(user,ip).used<3,'本周投稿额度已用完',429,'UPLOAD_LIMIT');
  }
  function available({folded},user){
    // A private rename must not release a name still attached to public
    // artwork or a pending snapshot awaiting approval.
    const id=user?.id??0;
    return !get(`SELECT 1 FROM users WHERE folded=? AND id<>?
      UNION ALL SELECT 1 FROM profiles WHERE folded=? AND user<>?
      UNION ALL SELECT 1 FROM versions v JOIN themes t ON v.id=t.id
      WHERE v.status='pending' AND v.folded=? AND t.owner<>? LIMIT 1`,
      folded,id,folded,id,folded,id);
  }
  function unique(name,user){
    check(available(name,user),'用户名已被使用',409,'USERNAME_TAKEN');
  }
  const rows=`SELECT t.id,t.downloads,v.author,t.owner AS authorId,t.published AS publishedVersion,
    v.version,v.name,v.description,v.keys,v.createdAt,v.status,v.reason
    FROM themes t JOIN versions v ON t.id=v.id`;
  const list=(filter,...args)=>db.prepare(rows+' WHERE '+filter+' ORDER BY v.createdAt DESC,t.id').all(...args).map(entry);
  const latest='v.version=t.revision';

  function register(hash,ip,data){
    fields(data,['username']);
    const name=username(data.username);
    return commit(()=>{
      const prior=find(hash);
      if(prior)return {user:userView(prior)};
      unique(name);
      check(used('register',ip)<12,'今日注册次数已达上限',429,'REGISTER_LIMIT');
      check(get('SELECT count(*) AS n FROM users').n<10000,'暂不能创建更多用户',503,'CAPACITY');
      run('INSERT INTO users(username,folded,token_hash) VALUES(?,?,?)',name.name,name.folded,hash);
      bump('register',ip,expiry());
      return {user:userView(authenticated(hash))};
    });
  }
  function saveAvatar(id,image){
    if(image===undefined)return;
    check(get('SELECT coalesce(sum(length(avatar)),0) AS n FROM users WHERE id<>?',id).n+image.length<=4*1024**2,
      '暂时没有足够的头像空间',503,'CAPACITY');
    run('UPDATE users SET avatar=? WHERE id=?',image,id);
  }
  function profile(hash,data,image){
    return commit(()=>{
      const user=authenticated(hash);
      if(data.username!==undefined){
        const name=username(data.username);
        if(user.id===1 && name.name!=='Sunny')denied();
        unique(name,user);
        run('UPDATE users SET username=?,folded=? WHERE id=?',name.name,name.folded,user.id);
      }
      saveAvatar(user.id,image);
      return {user:userView(authenticated(hash))};
    });
  }
  function submit(hash,ip,{name,description,replaceId,boards,themeCode},icons,image){
    const body=JSON.stringify(icons);
    const preview=JSON.stringify(icons.slice(0,4).map(({key,preview})=>({key,preview})));
    const size=Buffer.byteLength(body)+Buffer.byteLength(preview)+(boards?boards.cover.length+boards.sheet.length:0);
    return commit(()=>{
      const user=authenticated(hash);
      eligible(user,ip,replaceId,!!image);
      saveAvatar(user.id,image);
      const id=replaceId || themeCode || 'sun-'+randomBytes(12).toString('hex');
      if(replaceId){
        // In-flight replacements may supersede only the unpublished draft.
        run("DELETE FROM versions WHERE id=? AND status!='approved'",id);
        run('UPDATE themes SET revision=revision+1 WHERE id=?',id);
      }else{
        check(get('SELECT count(*) AS n FROM themes').n<2000,'主题容量已满',503,'CAPACITY');
        check(run('INSERT OR IGNORE INTO issued_ids VALUES(?)',id).changes===1,
          '主题编号已使用，请更新原投稿或另存为新主题',409,'THEME_EXISTS');
        run('INSERT INTO themes(id,owner,revision) VALUES(?,?,1)',id,user.id);
      }
      check(get('SELECT coalesce(sum(bytes),0) AS n FROM packages').n+size<=1024**3,
        '暂时没有足够的投稿空间',503,'CAPACITY');
      const {revision}=get('SELECT revision FROM themes WHERE id=?',id);
      run(`INSERT INTO versions(id,version,name,description,keys,createdAt,status,author,folded,avatar)
        VALUES(?,?,?,?,?,?,'pending',?,?,?)`,id,revision,name,description,JSON.stringify(icons.map(i=>i.key)),
        iso(now()),user.username,user.folded,image??user.avatar);
      run('INSERT INTO packages(id,version,body,preview,bytes) VALUES(?,?,?,?,?)',id,revision,body,preview,size);
      if(boards)run('INSERT INTO market_boards VALUES(?,?,?,?)',id,revision,boards.cover,boards.sheet);
      bump('submit',ip,expiry(true));
      if(user.id!==1)bump('account',code(user.id),expiry(true));
      return {entry:list(latest+' AND t.id=?',id)[0]};
    });
  }
  function clearProfile(owner){
    run(`DELETE FROM profiles WHERE user=?
      AND NOT EXISTS(SELECT 1 FROM themes WHERE owner=? AND published IS NOT NULL)`,owner,owner);
  }
  function remove(hash,data){
    fields(data,['id']);
    return commit(()=>{
      const user=authenticated(hash);
      const result=run('DELETE FROM themes WHERE id=? AND owner=?',themeId(data.id),user.id);
      found(result.changes);
      clearProfile(user.id);
      cachedCatalog=undefined;
      return {ok:true};
    });
  }
  // Only one process owns this SQLite database. Reuse the serialized public
  // catalog across visitors, never the authenticated dashboard or downloads.
  let cachedCatalog;
  function publicCatalog(){
    return cachedCatalog??=Buffer.from(JSON.stringify(market()));
  }
  function market(){
    const authors=db.prepare('SELECT user AS id,username,avatar FROM profiles ORDER BY user')
      .all().map(({id,username,avatar})=>({id:code(id),username,avatar}));
    const names=new Map(authors.map(author=>[author.id,author.username]));
    const themes=list("v.version=t.published AND v.status='approved'").map(({publishedVersion,...entry})=>
      ({...entry,author:names.get(entry.authorId)}));
    return {themes,authors};
  }
  function me(hash,ip){
    const user=authenticated(hash);
    return {user:userView(user),quota:quota(user,ip),submissions:list(latest+' AND t.owner=?',user.id)};
  }
  function dashboard(hash,params){
    const user=reviewer(hash);
    check([...params.keys()].every(k=>k==='page' || k==='q') &&
      params.getAll('page').length<=1 && params.getAll('q').length<=1);
    const query=(params.get('q')||'').normalize('NFKC').trim().toLowerCase();
    const requested=params.get('page')??'1';
    check(/^[1-9][0-9]{0,4}$/.test(requested) && /^[\p{Script=Han}a-z0-9_-]{0,24}$/u.test(query));
    const filter=" FROM users WHERE instr(folded,?) OR instr(printf('%05d',id),?)";
    const count=get('SELECT count(*) AS n'+filter,query,query).n;
    const pages=Math.max(1,Math.ceil(count/100)),page=Math.min(Number(requested),pages);
    const users=db.prepare('SELECT id,username,role,avatar,blocked'+filter+' ORDER BY id DESC LIMIT 100 OFFSET ?')
      .all(query,query,(page-1)*100).map(userView);
    return {user:userView(user),users,page,pages,submissions:list(latest)};
  }
  function pack(id,mode,hash,ip){
    const review=mode==='admin/preview',download=mode==='download';
    if(review)reviewer(hash);
    const user=download && hash?authenticated(hash):undefined;
    function read(){
      if(download && user?.role!=='owner')check(used('download',ip)<10,
        '今日下载额度已用完',429,'DOWNLOAD_LIMIT');
      const version=review?'t.revision':'t.published';
      const {icons,revision,avatar}=found(get(`SELECT p.${download||review?'body':'preview'} AS icons,p.version AS revision${review?',v.avatar':''}
        FROM themes t JOIN packages p ON t.id=p.id AND p.version=${version}
        JOIN versions v ON v.id=p.id AND v.version=p.version
        WHERE t.id=? AND v.status=?`,id,review?'pending':'approved'));
      if(download){
        if(user?.role!=='owner')bump('download',ip,expiry());
        run('UPDATE themes SET downloads=downloads+1 WHERE id=?',id);
        cachedCatalog=undefined;
      }
      if(mode==='sheet'){
        const {sheet}=found(get('SELECT sheet FROM market_boards WHERE id=? AND version=?',id,revision));
        return {id,version:revision,sheet};
      }
      const boards=download?undefined:get('SELECT '+(review?'cover,sheet':'cover')+' FROM market_boards WHERE id=? AND version=?',id,revision);
      return {id,version:revision,icons:JSON.parse(icons),...boards,...(review?{avatar}:{})};
    }
    return download?commit(read):read();
  }
  function review(hash,data){
    fields(data,['id','version','decision'],['reason']);
    const {id,version,decision}=data;
    themeId(id);
    check(Number.isSafeInteger(version) && version>0 && ['approve','reject','unpublish'].includes(decision));
    const reason=data.reason===undefined || data.reason===''?'':plain(data.reason,200);
    return commit(()=>{
      const user=reviewer(hash);
      const row=found(get(`SELECT t.owner,t.revision,t.published,v.status FROM themes t
          JOIN versions v ON v.id=t.id AND v.version=t.revision WHERE t.id=?`,id));
      if(user.id!==1 && row.owner===user.id)denied();
      if(decision==='unpublish'){
        current(row.published===version);
        run('UPDATE themes SET published=NULL WHERE id=?',id);
        run('DELETE FROM versions WHERE id=? AND version<>?',id,row.revision);
        run("UPDATE versions SET status='rejected',reason=? WHERE id=?",reason||'主题已下架',id);
        run('DELETE FROM packages WHERE id=?',id);
        clearProfile(row.owner);
        cachedCatalog=undefined;
        log(user,decision,id,version,reason);
        return {ok:true};
      }
      current(row.revision===version && row.status==='pending');
      if(decision==='approve'){
        // Publish only the identity actually seen by the reviewer.
        run(`INSERT INTO profiles(user,username,folded,avatar)
          SELECT ?,author,folded,avatar FROM versions WHERE id=? AND version=?
          ON CONFLICT(user) DO UPDATE SET username=excluded.username,
          folded=excluded.folded,avatar=excluded.avatar`,row.owner,id,version);
        check(get('SELECT sum(length(avatar)) AS n FROM profiles').n<=4*1024**2,
          '暂时没有足够的头像空间',503,'CAPACITY');
        run("UPDATE versions SET status='approved' WHERE id=? AND version=?",id,version);
        run('UPDATE themes SET published=? WHERE id=?',version,id);
        run('DELETE FROM versions WHERE id=? AND version<>?',id,version);
        cachedCatalog=undefined;
        // Leave room for the counters to grow inside the widget's 4 MiB
        // response limit. Refuse just this approval, keeping the old version.
        const catalog=market();
        check(catalog.themes.length<=1000 && Buffer.byteLength(JSON.stringify(catalog))<4*1024**2-32768,
          '市场目录容量不足，请先扩容',503,'CAPACITY');
      }else{
        run("UPDATE versions SET status='rejected',reason=? WHERE id=? AND version=?",reason,id,version);
        run('DELETE FROM packages WHERE id=? AND version=?',id,version);
      }
      log(user,decision,id,version,decision==='reject'?reason:'');
      return {ok:true};
    });
  }
  function moderate(hash,action,data){
    const role=action==='role';
    fields(data,['userId',role?'role':'blocked']);
    const id=userId(data.userId);
    return commit(()=>{
      const user=reviewer(hash);
      const target=found(get('SELECT role FROM users WHERE id=?',id));
      if(id===1 || (user.id!==1 && (role || target.role!=='user')))denied();
      if(role){
        check(['user','admin'].includes(data.role));
        run('UPDATE users SET role=? WHERE id=?',data.role,id);
      }else{
        check(typeof data.blocked==='boolean');
        run('UPDATE users SET blocked=? WHERE id=?',+data.blocked,id);
      }
      log(user,role?'role:'+data.role:data.blocked?'block':'unblock',data.userId);
      return {ok:true};
    });
  }
  return {ipKey:get("SELECT value FROM secrets WHERE name='ip'").value,close:()=>db.close(),register,profile,submit,remove,market,publicCatalog,me,dashboard,pack,review,moderate,
    authenticated,reviewer,eligible,
    checkName:(name,hash)=>available(username(name),find(hash))};
}
