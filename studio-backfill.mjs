// Maintenance command for the market operator. Use a backed-up, offline market
// database with the new schema. Do not mount market data in a public Studio.
import {DatabaseSync} from 'node:sqlite';
import {realpathSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
import {marketBoards} from './studio-artwork.mjs';

export async function backfill(file){
  const db=new DatabaseSync(realpathSync(file));
  let added=0;
  try{
    const missing=`SELECT p.id,p.version FROM packages p
      JOIN themes t ON t.id=p.id AND t.published=p.version
      JOIN versions v ON v.id=p.id AND v.version=p.version AND v.status='approved'
      LEFT JOIN market_boards b ON p.id=b.id AND p.version=b.version WHERE b.id IS NULL`;
    const body=db.prepare('SELECT body FROM packages WHERE id=? AND version=?');
    const insert=db.prepare('INSERT INTO market_boards(id,version,cover,sheet) VALUES(?,?,?,?)');
    const update=db.prepare('UPDATE packages SET bytes=bytes+? WHERE id=? AND version=?');
    for(const {id,version} of db.prepare(missing).all()){
      const source=body.get(id,version)?.body;
      if(!source)continue;
      const {cover,sheet}=await marketBoards(JSON.parse(source));
      db.exec('BEGIN IMMEDIATE');
      try{
        if(!db.prepare(missing+' AND p.id=? AND p.version=?').get(id,version) ||
           body.get(id,version)?.body!==source){db.exec('ROLLBACK');continue}
        update.run(cover.length+sheet.length,id,version);
        if(db.prepare('SELECT sum(bytes) AS n FROM packages').get().n>1024**3)throw Error('市场存储容量不足');
        insert.run(id,version,cover,sheet);
        db.exec('COMMIT');
        added++;
      }catch(e){db.exec('ROLLBACK');throw e}
    }
    return added;
  }finally{db.close()}
}

if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href){
  if(process.argv.length!==3)throw Error('请选择已备份并停服的市场数据库');
  console.log('已补齐预览',await backfill(process.argv[2]));
}
