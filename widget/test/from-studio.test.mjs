import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {mkdirSync,mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {DatabaseSync} from 'node:sqlite';
import {fileURLToPath} from 'node:url';
import {PNG} from 'pngjs';
import {keywords} from '../../scripts/catalog.mjs';
import {canonical} from '../../scripts/catalog-market.mjs';
import {prepareIcon} from '../../match.mjs';

const sha=b=>createHash('sha256').update(b).digest('hex');
const cli=fileURLToPath(new URL('../from-studio.mjs',import.meta.url));
const load=path=>JSON.parse(readFileSync(path));

function fixture(t){
  const root=mkdtempSync(join(tmpdir(),'author-studio-'));
  t.after(()=>rmSync(root,{recursive:true,force:true}));
  const data=join(root,'data'),dbPath=join(data,'sunpanel.db'),images=join(data,'images','sunpanel');
  const sheets=join(images,'生成候选'),library=join(root,'library'),docs=join(library,'projects');
  mkdirSync(sheets,{recursive:true});mkdirSync(docs,{recursive:true});
  const index=join(library,'index.json'),projects={};
  const sample=load(new URL('../library/x.json',import.meta.url)).icons['sun-ios4'][0];
  for(const {key,title,aliases,tags,required} of keywords().values()){
    if(!required)continue;
    const doc=canonical({schema:1,key,title,aliases,tags,icons:{'sun-ios4':[sample]}});
    const hash=projects[key]=sha(doc);
    writeFileSync(join(docs,hash+'.json'),doc);
  }
  writeFileSync(index,canonical({schema:1,version:1,projects}));
  const file='d'.repeat(32);
  let selected;
  for(const n of [1,2,3]){
    const png=new PNG({width:256,height:256,fill:true});
    for(let y=8;y<248;y++)for(let x=8;x<248;x++){
      const pos=(256*y+x)*4;
      png.data[pos]=n*60;png.data[pos+3]=255;
    }
    const raw=PNG.sync.write(png);
    writeFileSync(join(sheets,file+'-'+n+'.png'),raw);
    if(n===2)selected=prepareIcon(raw);
  }
  const db=new DatabaseSync(dbPath);
  db.exec("CREATE TABLE items(id INTEGER PRIMARY KEY,title TEXT,ref TEXT);"+
    "CREATE TABLE themes(id INTEGER PRIMARY KEY,name TEXT,icons TEXT,editor TEXT);"+
    "CREATE TABLE catalog_installs(slug TEXT,version INTEGER,theme INTEGER);"+
    "CREATE TABLE catalog_keys(key TEXT,item INTEGER);"+
    "CREATE TABLE shape_smalls(master TEXT,small TEXT);"+
    "INSERT INTO catalog_installs VALUES('sun-ios4',1,1),('sun-original',1,2),('nas-frosted',1,4);"+
    "INSERT INTO catalog_keys VALUES('other',8)");
  const icons={},details={};
  for(const [id,title] of ['My Service','X','private account','http://private.example','a@private.net',
     'Github','SecondApp','admin','Reserved','Old Theme','HandUpload','Twin Site','Twin-Site'].entries()){
    db.prepare('INSERT INTO items VALUES(?,?,?)').run(id,title,'custom:'+id);
    icons[id]=sha(selected.master);
    details[id]={file,description:'secret private account https://private.net'};
  }
  delete details[10].file;
  const add=db.prepare('INSERT INTO themes VALUES(?,?,?,?)');
  for(const id of [3,4])add.run(id,'sun-ios4',JSON.stringify(icons),JSON.stringify({details}));
  delete icons[9];
  for(const id of [1,2])add.run(id,'Renamed',JSON.stringify(icons),JSON.stringify({details}));
  db.prepare('INSERT INTO shape_smalls VALUES(?,?)').run(sha(selected.master),sha(selected.small));
  db.close();
  const run=(...flags)=>execFileSync(process.execPath,[cli,data,library,...flags],{stdio:'pipe',encoding:'utf8'});
  return {dbPath,images,selected,index,docs,run,sheets,file};
}

test('Studio 自动入库只选安装收据对应的新项目，保留正选和其余两张，不带私密字段',t=>{
  const {dbPath,images,selected,index,docs,run}=fixture(t);
  const db=readFileSync(dbPath),before=readFileSync(index);
  const preview=run('--dry-run');
  assert.match(preview,/my-service 2 套主题，6 张/);
  assert.match(preview,/secondapp/);
  assert.match(preview,/2 个新增或补全的项目/);
  assert.deepEqual(readFileSync(index),before);
  run('--images',images,'--only','my-service');
  const head=load(index);
  assert.equal(head.version,2);
  assert.equal(head.projects.secondapp,undefined);
  const packed=load(join(docs,head.projects['my-service']+'.json'));
  assert.equal(packed.title,'My Service');
  assert.doesNotMatch(JSON.stringify(packed),/private\.net|secret private|custom:|Renamed/);
  assert.deepEqual(Object.keys(packed.icons).sort(),['sun-ios4','sun-original']);
  for(const pics of Object.values(packed.icons)){
    assert.equal(pics[0].id,sha(selected.small));
    assert.equal(new Set(pics.map(p=>p.id)).size,3);
  }
  run();
  assert.equal(load(index).version,3);
  assert.match(run(),/0 个新增或补全的项目/);
  assert.equal(load(index).version,3);
  assert.deepEqual(readFileSync(dbPath),db);
});

test('工作室正选与生成记录不匹配时，保留图库原样',t=>{
  const {index,sheets,file,run}=fixture(t);
  const before=readFileSync(index);
  writeFileSync(join(sheets,file+'-2.png'),readFileSync(join(sheets,file+'-1.png')));
  assert.throws(()=>run('--only','my-service'));
  assert.throws(()=>run('--only',''));
  assert.deepEqual(readFileSync(index),before);
});

test('新项目分次补图沿用已发布元数据及正选，内置 X 仍排除，中文名自动分配稳定 key',t=>{
  const {docs,dbPath,index,run}=fixture(t);
  const db=new DatabaseSync(dbPath);
  db.exec("UPDATE items SET title='小麦阅读' WHERE id=0;"+
    "UPDATE items SET title='个人账号' WHERE id=6;"+
    "UPDATE catalog_installs SET theme=NULL WHERE slug='sun-original'");
  db.close();
  const key='zh-'+sha('小麦阅读').slice(0,16);
  assert.match(run(),new RegExp(key+' 1 套主题，3 张'));
  const head=load(index);
  assert.equal(head.version,2);
  const old=load(join(docs,head.projects[key]+'.json'));
  old.aliases=['Wheat Reader'];old.tags=['阅读','电子书'];
  const body=canonical(old);
  head.projects[key]=sha(body);
  writeFileSync(join(docs,head.projects[key]+'.json'),body);
  writeFileSync(index,canonical(head));
  const next=new DatabaseSync(dbPath);
  next.prepare('INSERT INTO catalog_keys VALUES(?,0)').run(key);
  next.exec("UPDATE catalog_installs SET theme=2 WHERE slug='sun-original';"+
    "UPDATE themes SET editor=json_set(editor,'$.details.\"0\".file','stale') WHERE id=1");
  next.close();
  assert.match(run('--only',key),/1 套主题，3 张/);
  const after=load(index);
  assert.equal(after.version,3);
  const packed=load(join(docs,after.projects[key]+'.json'));
  assert.equal(packed.icons['sun-original'].length,3);
  delete packed.icons['sun-original'];
  assert.deepEqual(packed,old);
  assert.match(run(),/0 个新增或补全的项目/);
});
