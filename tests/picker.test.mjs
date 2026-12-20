import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {crc32} from 'node:zlib';
import test from 'node:test';
import {PNG} from 'pngjs';
import {createPicker} from '../picker.mjs';
import {imageBytes} from '../scripts/catalog-market.mjs';

function artwork(width=256,height=256) {
  const data=Buffer.alloc(width*height*4);
  for (let i=0;i<data.length;i+=4) {
    const visible=i%8===0;
    data[i]=visible?255:0;
    data[i+2]=visible?0:255;
    data[i+3]=visible?255:0;
  }
  return PNG.sync.write({width,height,data});
}

async function fixture(t,count=1) {
  const db=new DatabaseSync(':memory:');
  t.after(()=>db.close());
  const items=Array.from({length:count},(_,i)=>({id:i+1,title:'图标 '+(i+1),ref:'private'}));
  const icons=Object.fromEntries(items.map(row=>[row.id,'master'+row.id]));
  const revision=createHash('sha256').update(JSON.stringify(icons)).digest('hex');
  const photo={mime:'image/png',bytes:artwork()};
  const reads=[];
  const service={
    pickerItems:()=>items,
    action(op) {
      if (op==='list') return {items,descriptions:{1:'private'}};
      if (op==='openTheme') return {icons,style:'private'};
      assert.fail('意外调用 '+op);
    },
    smallFor(master) {return master==='master1'?'small1':undefined;},
    picture(file) {reads.push(file);return photo;}
  };
  const picker=createPicker(service,db,()=>1,()=>7);
  const credentials=await picker('pair',{});
  await picker('approve',credentials,true);
  const {token}=await picker('exchange',credentials);
  const preview=(params={},bearer=token)=>picker('preview',{theme:1,revision,...params},false,bearer);
  return {reads,icons,items,photo,revision,preview};
}

test('仅已配对的用户可按版本分页读取一套主题，保留旧版预览协议',async t=>{
  const {preview,revision,reads,icons}=await fixture(t,9);
  assert.deepEqual(await preview({},'wrong'),{unauthorized:true});
  assert.equal(reads.length,0);
  const first=await preview();
  assert.equal(first.total,9);
  assert.equal(first.revision,revision);
  assert.deepEqual(reads,['small1','master2','master3','master4','master5','master6','master7','master8']);
  assert.equal(first.icons.length,8);
  assert.deepEqual(Object.keys(first.icons[0]),['name','src']);
  assert.equal(JSON.stringify(first).includes('private'),false);
  const end=await preview({offset:8});
  assert.deepEqual(end.icons.map(i=>i.name),['图标 9']);
  icons[9]='updated';
  await assert.rejects(preview({offset:8}),/已更新/);
  const legacy=await preview({revision:undefined,offset:8});
  assert.deepEqual(Object.keys(legacy),['total','icons']);
});

test('本机预览只返回 256 静态 PNG，保留纵横比和透明边缘并去掉元数据',async t=>{
  const {preview,photo}=await fixture(t);
  for (const [width,height] of [[256,256],[512,256],[640,640],[128,128]]) {
    const source=artwork(width,height);
    // A private text field in the source must not be forwarded.
    const metadata=Buffer.from('00000007744558746b00707269766500000000','hex');
    metadata.writeUInt32BE(crc32(metadata.subarray(4,-4)),metadata.length-4);
    photo.bytes=Buffer.concat([source.subarray(0,33),metadata,source.subarray(33)]);
    const {icons:[{src}]}=await preview();
    assert.ok(src.startsWith('data:image/png;base64,'));
    const bytes=Buffer.from(imageBytes(src.split(',')[1],256));
    assert.ok(!bytes.includes('prive'));
    const result=PNG.sync.read(bytes);
    if (width===512) {
      assert.equal(result.data[3],0);
      const center=(128*256+128)*4;
      assert.deepEqual([...result.data.subarray(center,center+4)],[255,0,0,128]);
    }
  }
});

test('拒绝非静态、损坏、超限图片，缺图或超过数目限制时不传部分主题',async t=>{
  const {preview,photo,items}=await fixture(t,2);
  const tooWide=artwork();
  tooWide.writeUInt32BE(65536,16);
  const png=artwork();
  const animation=Buffer.concat([png.subarray(0,33),Buffer.from('000000006163544c00000000','hex'),png.subarray(33)]);
  for (const bytes of [tooWide,animation,png.subarray(0,-12),png.subarray(0,96),Buffer.alloc(3*1024*1024+1)]) {
    photo.bytes=bytes;
    await assert.rejects(preview(),/静态 PNG/);
  }
  photo.bytes=png;
  photo.mime='image/svg+xml';
  await assert.rejects(preview(),/静态 PNG/);
  items.pop();
  await assert.rejects(preview(),/缺少图标/);
  for (const count of [0,513]) {
    const data=await fixture(t,count);
    await assert.rejects(data.preview(),/1–512/);
    assert.equal(data.reads.length,0);
  }
});

test('配对写入兼容旧小图，保留原布局，缺图时自动生成，坏图不部分写入',async t=>{
  const {mkdtempSync,rmSync,unlinkSync}=await import('node:fs');
  const {tmpdir}=await import('node:os');
  const {sunPanel}=await import('../sunpanel.mjs');
  const dir=mkdtempSync(tmpdir()+'/picker-apply-');
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const cards=['甲','乙'].map(title=>({title,ref:'linked-'+title,previous:[]}));
  const writes=[];
  const sun=sunPanel(dir,null,null,({operation,select})=>{
    const selected=select(cards);
    if(operation==='read')return selected;
    assert.equal(operation,'apply');
    writes.push(selected.map(c=>c.image));
    return selected.map(c=>c.ref);
  });
  t.after(()=>sun.close());
  const db=new DatabaseSync(dir+'/sunpanel.db');
  t.after(()=>db.close());
  const stage=async(bytes,params={})=>(await sun.action('stageIcon',{...params,png:'data:image/png;base64,'+bytes.toString('base64')})).image;
  const a=await stage(artwork(320,256)),b=await stage(artwork(512,256));
  const old=await stage(artwork(),{masterId:a});
  const put=db.prepare('INSERT INTO items(title,ref,image) VALUES(?,?,?) RETURNING id');
  const [one,two]=cards.map(c=>put.get(c.title,c.ref,old).id);
  const mapping=JSON.stringify({[one]:a,[two]:b});
  const theme=db.prepare("INSERT INTO themes(name,icons,editor) VALUES('legacy',?,'{}') RETURNING id").get(mapping).id;
  const picker=createPicker(sun,db,()=>1,()=>7);
  const credentials=await picker('pair',{});
  await picker('approve',credentials,true);
  const {token}=await picker('exchange',credentials);
  const apply=()=>picker('apply',{theme},false,token);
  assert.deepEqual(await apply(),{applied:2,changed:2});
  const small=sun.smallFor(b);
  assert.deepEqual(writes[0],[old,small]);
  const generated=PNG.sync.read(sun.picture(small).bytes);
  assert.equal(generated.width,256);assert.equal(generated.height,256);
  assert.equal(generated.data[3],0);
  db.prepare('INSERT INTO shape_icons VALUES(?,?)').run(a,b);
  await apply();
  assert.deepEqual(writes[1],[small,small]);
  db.prepare('UPDATE themes SET editor=? WHERE id=?').run('{"setLayout":1}',theme);
  unlinkSync(dir+'/images/sunpanel/library/'+small+'.png');
  await apply();
  assert.deepEqual(writes[2],[old,small]);
  assert.equal(db.prepare('SELECT icons FROM themes WHERE id=?').get(theme).icons,mapping);
  db.prepare('UPDATE themes SET icons=? WHERE id=?').run(JSON.stringify({[one]:a,[two]:'unavailable'}),theme);
  await assert.rejects(apply(),/乙.*PNG/);
  assert.equal(writes.length,3);
});

test('162 枚图标用 7 页缩略图预览，复用缓存且不影响本机 256 图标',async t=>{
  const {preview,reads}=await fixture(t,162);
  const query={revision:undefined,compact:true};
  assert.deepEqual(await preview(query,'denied'),{unauthorized:true});
  await assert.rejects(preview({...query,ifRevision:'stale'}),/主题已更新/);
  assert.equal(reads.length,0);
  let total=0;
  for(let offset=0;offset<162;offset+=24){
    const page=await preview({...query,offset});
    assert.equal(page.total,162);
    assert.equal(page.icons.length,Math.min(24,162-offset));
    const img=PNG.sync.read(Buffer.from(page.icons[0].src.split(',')[1],'base64'));
    assert.equal(img.width,96);assert.equal(img.height,96);
    total+=page.icons.length;
  }
  assert.equal(total,162);
  await preview(query);
  assert.equal(reads.length,162);
  const local=await preview({compact:true});
  assert.equal(local.icons.length,8);
  assert.equal(PNG.sync.read(Buffer.from(local.icons[0].src.split(',')[1],'base64')).width,256);
});

test('补齐提醒按项目原标的收录范围检查，个人服务不误报，真实缺图仍提醒',async t=>{
  const {mkdtempSync,rmSync}=await import('node:fs');
  const {tmpdir}=await import('node:os');
  const {sunPanel}=await import('../sunpanel.mjs');
  const dir=mkdtempSync(tmpdir()+'/picker-coverage-');
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const cards=[];
  const sun=sunPanel(dir,null,null,({select})=>select(cards),{read:()=> 'connected'});
  t.after(()=>sun.close());
  const db=new DatabaseSync(dir+'/sunpanel.db');
  t.after(()=>db.close());
  const picker=createPicker(sun,db,()=>1,()=>7);
  const pair=await picker('pair',{});
  await picker('approve',pair,true);
  const {token}=await picker('exchange',pair);
  const inspect=async()=>{
    const report=await sun.action('coverage',{});
    assert.deepEqual(await picker('coverage',{},false,token),report);
    return report.missing;
  };
  const rows=db.prepare('SELECT i.id,i.title,k.key FROM items i JOIN catalog_keys k ON k.item=i.id').all();
  assert.equal(rows.length,162);
  for(const {id,title} of rows)cards.push({ref:'link-'+id,title,previous:[],read:()=>undefined});
  const original=db.prepare("SELECT theme FROM catalog_installs WHERE slug='sun-original'").get().theme;
  db.prepare("UPDATE themes SET name='改名的原标' WHERE id=?").run(original);
  const all=(await sun.action('list',{})).themes.map(r=>r.id);
  const styles=all.filter(id=>id!==original);
  assert.equal(styles.length,6);
  assert.deepEqual((await inspect()).map(i=>i.name),[]);
  const lucky=rows.find(i=>i.key==='lucky'),privateApp=rows.find(i=>i.key==='icon-themes');
  const remove=(theme,item)=>db.prepare('UPDATE themes SET icons=json_remove(icons,?) WHERE id=?').run('$."'+item.id+'"',theme);
  remove(original,lucky);
  remove(styles[0],privateApp);
  assert.deepEqual((await inspect()).map(i=>[i.name,i.themes]),[[lucky.title,[original]],[privateApp.title,[styles[0]]]]);
  cards.push({ref:'custom-test',title:'新工具',previous:[],read:()=>undefined});
  assert.deepEqual((await inspect()).find(i=>i.name==='新工具').themes,styles);
});

test('共享目录只允许原来源和账号读取，不能扩权，随原配对到期、改密和解绑失效',async t=>{
  const db=new DatabaseSync(':memory:');
  t.after(()=>db.close());
  const origin='https://sun.test',other='https://public.test';
  const context={origin,profile:'a'.repeat(32)};
  const wrong=[{...context,origin:other},{...context,profile:'b'.repeat(32)},{origin},{...context,origin:'https://unknown.test'}];
  let version='v1';
  const picker=createPicker({pickerThemes:()=>[]},db,()=>version,()=>7,[origin,other]);
  async function pair(params){
    const pending=await picker('pair',{});
    await picker('approve',pending,true);
    return (await picker('exchange',{...pending,...params})).token;
  }
  const share=(token,data=context)=>picker('catalog-share',data,false,token);
  const read=(token,data=context)=>picker('catalog',data,false,token);
  const denied={unauthorized:true};
  const token=await pair(context);
  for(const invalid of ['', 'a'.repeat(64)])assert.deepEqual(await share(invalid),denied);
  for(const data of [...wrong,{...context,theme:1}])assert.deepEqual(await share(token,data),denied);
  const {grant}=await share(token);
  assert.match(grant,/^[a-f0-9]{64}$/);
  assert.notEqual(grant,token);
  assert.deepEqual(await share(token),{grant});
  const stored=db.prepare('SELECT * FROM picker_catalog_grants').get();
  assert.equal(stored.grant_hash,createHash('sha256').update(grant).digest('hex'));
  for(const secret of [context.profile,token,grant])assert.ok(!JSON.stringify(stored).includes(secret));
  const reader='catalog-'+grant;
  for(const route of ['pair','approve','exchange','unpair','catalog-share','market','install','coverage',
                      'list','status','preview','apply','follow','sync'])
    assert.deepEqual(await picker(route,context,true,reader),denied,route);
  for(const bad of [grant,'catalog-'+token,'catalog-'+stored.grant_hash,reader+'0'])assert.deepEqual(await read(bad),denied);
  for(const data of wrong)assert.deepEqual(await read(reader,data),denied);
  assert.deepEqual(await read(reader),{themes:[]});
  assert.equal(picker.canReadCatalog(context,reader),true);
  await picker('unpair',{},false,token);
  assert.equal(picker.canReadCatalog(context,reader),false);
  assert.deepEqual(await read(reader),denied);
  assert.equal(db.prepare('SELECT count(*) AS n FROM picker_catalog_grants').get().n,0);

  // An installation upgraded in place has no stored pairing context.
  const old=await pair({});
  const legacy='catalog-'+(await share(old)).grant;
  assert.notEqual(legacy,reader);
  assert.deepEqual(await read(legacy),{themes:[]});
  assert.deepEqual(await share(old,wrong[1]),denied);
  db.exec('UPDATE picker_sessions SET expires=0');
  assert.deepEqual(await read(legacy),denied);
  assert.deepEqual(await share(old),denied);
  const next=await pair(context);
  const fresh='catalog-'+(await share(next)).grant;
  assert.deepEqual(await read(fresh),{themes:[]});
  version='v2';
  assert.deepEqual(await read(fresh),denied);
  assert.deepEqual(await share(next),denied);
});

test('配对选图目录包含新保存的测试电台和另存的主题，按版本取图，不改变已有跟随',async t=>{
  const {mkdtempSync,rmSync}=await import('node:fs');
  const {tmpdir}=await import('node:os');
  const {sunPanel}=await import('../sunpanel.mjs');
  const {candidateSheets}=await import('../sheets.mjs');
  const dir=mkdtempSync(tmpdir()+'/picker-catalog-');
  const generate=async()=>({sheet:'data:image/png;base64,'+artwork(96,32).toString('base64')});
  const sun=sunPanel(dir,generate,null,null,null,candidateSheets(dir)),sessions=new DatabaseSync(':memory:');
  t.after(()=>{sessions.close();sun.close();rmSync(dir,{recursive:true,force:true})});
  const context={origin:'https://sun.test',profile:'a'.repeat(32)};
  const picker=createPicker(sun,sessions,()=>1,()=>7,[context.origin]);
  const pending=await picker('pair',{});
  await picker('approve',pending,true);
  const {token}=await picker('exchange',{...pending,...context});
  const request=(op,params={},bearer=token)=>picker(op,{...context,...params},false,bearer);
  const catalog=params=>request('catalog',params);
  for(const bearer of ['', 'invalid'])assert.deepEqual(await request('catalog',{},bearer),{unauthorized:true});
  for(const bad of [{origin:'https://other.test'},{profile:''}])assert.deepEqual(await catalog(bad),{unauthorized:true});

  const initial=(await catalog()).themes;
  const {id:theme,revision}=initial.find(t=>t.base==='sun-macos');
  assert.deepEqual(initial.map(({base,...t})=>t),(await request('list')).themes);
  const grant=await request('follow',{theme,revision});
  const reader='catalog-'+(await request('catalog-share')).grant;
  const shared=params=>request('catalog',params,reader);
  const {ticket}=await sun.action('matchStart',{name:'测试电台',description:'私有说明',themes:[theme]});
  const {file}=await sun.action('matchGenerate',{ticket,theme});
  assert.deepEqual((await catalog()).themes,initial);
  const {item,results}=await sun.action('matchSave',{ticket,choices:[{theme,file,index:1}]});
  const latest=(await catalog()).themes.find(t=>t.id===theme);
  assert.notEqual(latest.revision,revision);
  assert.deepEqual(await shared(),await catalog());
  await assert.rejects(shared({theme,revision,indices:[0]}),/已更新/);
  assert.deepEqual(await shared({theme,revision,live:true}),{stale:true});
  assert.deepEqual(await shared({theme,revision,indices:[0],live:true}),{stale:true});
  await assert.rejects(catalog({theme,revision}),/已更新/);
  await assert.rejects(catalog({theme,revision,indices:[0]}),/已更新/);
  const read={theme,revision:latest.revision};
  const {items}=await catalog(read);
  assert.equal(items.length,163);
  assert.equal(items.filter(i=>i.key==='x' && i.name==='X').length,1);
  assert.ok(items.some(i=>i.key==='emby'));
  assert.deepEqual(items.at(-1),{name:'测试电台',key:null,hash:results[0].image});
  const {icons}=await catalog({...read,indices:[items.length-1,0]});
  assert.equal(icons.length,2);
  assert.deepEqual(PNG.sync.read(Buffer.from(imageBytes(icons[0].split(',')[1],256))).data,
    PNG.sync.read(sun.picture(results[0].image).bytes).data);
  assert.equal(icons[1],(await request('preview',read)).icons[0].src);
  for(const indices of [null,[],[0,0],[0,1,2,3,4,5,6,7,8],[-1],[items.length],[1.2],['1']])
    await assert.rejects(catalog({...read,indices}),/序号/);
  for(const invalid of [{theme},{revision},{...read,hash:results[0].image},{...read,theme:'1'}])
    await assert.rejects(catalog(invalid));

  const saved=await sun.action('openTheme',{theme});
  const {id}=await sun.action('copyTheme',{theme,name:'新主题',version:saved.version,style:'私有风格',
    rows:{[item]:{image:saved.icons[item],description:'私有说明'}}});
  const added=(await catalog()).themes.find(t=>t.id===id);
  assert.match(added.themeCode,/^sun-[a-f0-9]{24}$/);
  assert.notEqual(added.themeCode,sun.themeCode(theme));
  assert.deepEqual(added,{id,name:'新主题',revision:added.revision,base:'',themeCode:sun.themeCode(id)});
  const selected={theme:id,revision:added.revision};
  assert.deepEqual(await catalog(selected),{items:[items.at(-1)]});
  assert.deepEqual(await catalog({...selected,indices:[0]}),{icons:[icons[0]]});
  assert.deepEqual(await shared(selected),{items:[items.at(-1)]});
  assert.deepEqual(await shared({...selected,indices:[0]}),{icons:[icons[0]]});
  const synced=await request('sync',{id:grant.id,revision});
  assert.equal(synced.theme.id,theme);
  assert.equal(synced.write,0);
  await request('unpair');
  assert.deepEqual(await catalog({...selected,indices:[0]}),{unauthorized:true});
  assert.deepEqual(await shared({...selected,indices:[0]}),{unauthorized:true});
});

test('本机同步只跟随已授权的主题、配对、来源和浏览器，换图后分页同步并携带标准标识',async t=>{
  const {mkdtempSync,rmSync}=await import('node:fs');
  const {tmpdir}=await import('node:os');
  const {sunPanel}=await import('../sunpanel.mjs');
  const {readLocalTheme}=await import('../public/picker-local.js');
  const dir=mkdtempSync(tmpdir()+'/picker-follow-');
  const sun=sunPanel(dir),db=new DatabaseSync(dir+'/sunpanel.db'),sessions=new DatabaseSync(':memory:');
  t.after(()=>{sessions.close();db.close();sun.close();rmSync(dir,{recursive:true,force:true});});
  const origin='https://sun.test',other='https://public.test',profile='a'.repeat(32),context={origin,profile};
  const picker=createPicker(sun,sessions,()=>1,()=>7,[origin,other]);
  const pair=async params=>{
    const pending=await picker('pair',{});
    await picker('approve',pending,true);
    return (await picker('exchange',{...pending,...params})).token;
  };
  const token=await pair({}),otherToken=await pair({...context,origin:other});
  const request=(route,data={},bearer=token)=>picker(route,data,false,bearer);
  const theme=db.prepare("SELECT theme FROM catalog_installs WHERE slug='sun-skeuomorphic'").get().theme;
  const raw=JSON.parse(db.prepare('SELECT icons FROM themes WHERE id=?').get(theme).icons);
  const rows=db.prepare('SELECT item,key FROM catalog_keys ORDER BY item').all();
  const selected=['tunescout','music-download'].map(key=>rows.find(r=>r.key===key));
  for(const row of rows)if(selected.length<8 && !selected.includes(row))selected.push(row);
  for(const {key,item} of selected.slice(0,2))db.prepare('UPDATE items SET title=? WHERE id=?').run(key==='tunescout'?'Tunescout':'tunescout',item);
  const custom=db.prepare("INSERT INTO items(title,ref) VALUES('自定义','private') RETURNING id").get().id;
  db.prepare('INSERT INTO catalog_keys VALUES(?,?)').run('not-a-standard-key',custom);
  const icons=Object.fromEntries(selected.map(r=>[r.item,raw[r.item]]));
  icons[custom]=icons[selected[1].item];
  function save(){
    const text=JSON.stringify(icons);
    db.prepare("UPDATE themes SET icons=?,name='改名的拟物' WHERE id=?").run(text,theme);
    return createHash('sha256').update(text).digest('hex');
  }
  const revision=save();
  const preview=await request('preview',{theme,revision});
  assert.deepEqual(Object.keys(preview),['revision','total','icons']);
  const withKeys=await request('preview',{theme,revision,keys:true});
  assert.deepEqual(withKeys.keys,[...selected].sort((a,b)=>a.item-b.item).map(r=>r.key));
  assert.deepEqual(withKeys.icons,preview.icons);
  const union=await request('preview',{theme,compact:true,defaults:rows.map(row=>row.key)});
  assert.equal(union.total,sun.pickerDefaults(theme).length+1);
  const tail=await request('preview',{theme,compact:true,defaults:rows.map(row=>row.key),offset:union.total-1});
  assert.deepEqual(tail.icons.map(i=>i.name),['自定义']);
  const status=await request('status');
  assert.deepEqual(status,{write:0});
  const follow={...context,theme,revision};
  await assert.rejects(request('follow',{...follow,origin:'https://other.test'}),/无法同步/);
  const grant=await request('follow',follow);
  assert.deepEqual(Object.keys(grant),['id','base']);
  assert.match(grant.id,/^[a-f0-9]{32}$/);
  assert.equal(grant.base,'sun-skeuomorphic');
  const sync=(extra={},bearer=token)=>request('sync',{...context,id:grant.id,revision,...extra},bearer);
  assert.deepEqual(await sync(),status);
  icons[custom]=icons[selected[0].item];
  const changed=save();
  await assert.rejects(request('follow',follow),/已更新/);
  for(const params of [{theme},{profile:'b'.repeat(32)},{origin:other},{id:'b'.repeat(32)}])assert.deepEqual(await sync(params),status);
  assert.deepEqual(await sync({},otherToken),status);
  assert.deepEqual(await sync({},'expired'),{unauthorized:true});
  const first=await sync();
  assert.deepEqual(first.theme,{id:theme,name:'改名的拟物',revision:changed});
  assert.equal(first.write,0);
  assert.equal(first.total,9);
  const extra=await sync({defaults:withKeys.keys});
  assert.deepEqual(extra.keys,[null]);
  assert.equal(extra.total,1);
  assert.equal(extra.icons.length,1);
  assert.deepEqual(await sync({defaults:['invalid key']}),status);
  const pageAt=offset=>offset?sync({offset,expected:changed}):first;
  const payload=await readLocalTheme(first.theme,token,pageAt,()=>true,true);
  assert.deepEqual(Object.keys(payload.theme),['id','name','revision','items']);
  assert.deepEqual(payload.keys,[...withKeys.keys,null]);
  assert.equal(payload.theme.items[8].src,payload.theme.items[payload.keys.indexOf('tunescout')].src);
  assert.equal(JSON.stringify(payload).includes('private'),false);
  assert.deepEqual(await sync({revision:changed}),status);
  icons[custom]=icons[selected[2].item];
  const latest=save();
  await assert.rejects(pageAt(8),/已更新/);
  const sameName=db.prepare("INSERT INTO themes(name,icons) VALUES('拟物',?) RETURNING id").get(JSON.stringify(icons)).id;
  const next=await request('follow',{...follow,theme:sameName,revision:latest});
  assert.equal(next.base,'');
  assert.deepEqual(await sync(),status);
  db.prepare('DELETE FROM themes WHERE id=?').run(sameName);
  const reused=db.prepare("INSERT INTO themes(name,icons) VALUES('拟物',?) RETURNING id").get(JSON.stringify(icons)).id;
  assert.equal(reused,sameName);
  assert.deepEqual(await sync({id:next.id}),status);
  const beforePair=await request('follow',{...follow,revision:latest});
  const newToken=await pair(context);
  assert.deepEqual(await sync({id:beforePair.id}),status);
  assert.deepEqual(await sync({id:beforePair.id},newToken),status);
  const beforeUnpair=await request('follow',{...follow,revision:latest},newToken);
  await request('unpair',{},newToken);
  assert.deepEqual(await sync({id:beforeUnpair.id},newToken),{unauthorized:true});
  assert.equal(db.prepare('SELECT count(*) AS n FROM picker_follows').get().n,0);
});

test('iOS4 已改的默认图标跨重启保留，预览、共享选图和跟随均使用修订，恢复默认后停止覆盖',async t=>{
  const {mkdtempSync,rmSync}=await import('node:fs');
  const {tmpdir}=await import('node:os');
  const {sunPanel}=await import('../sunpanel.mjs');
  const dir=mkdtempSync(tmpdir()+'/picker-revised-');
  let sun=sunPanel(dir);
  const db=new DatabaseSync(dir+'/sunpanel.db'),sessions=new DatabaseSync(':memory:');
  t.after(()=>{sessions.close();db.close();sun.close();rmSync(dir,{recursive:true,force:true})});
  const context={origin:'https://sun.test',profile:'1'.repeat(32)};
  const connect=()=>createPicker(sun,sessions,()=>1,()=>7,[context.origin]);
  let picker=connect();
  const pairing=await picker('pair',{});
  await picker('approve',pairing,true);
  const {token}=await picker('exchange',{...pairing,...context});
  const request=(op,body={},bearer=token)=>picker(op,{...context,...body},false,bearer);
  const reader='catalog-'+(await request('catalog-share')).grant;
  const catalog=body=>request('catalog',body,reader);
  const current=async()=>(await catalog()).themes.find(t=>t.base==='sun-ios4');
  const {id:theme,revision}=await current();
  const initial=await catalog({theme,revision});
  const defaults=initial.items.map(i=>i.key);
  assert.equal(defaults.length,162);
  assert.ok(initial.items.every(i=>!i.revised));
  const {id}=await request('follow',{theme,revision});
  const sync=from=>request('sync',{id,revision:from,defaults});
  const row=db.prepare("SELECT item FROM catalog_keys WHERE key='x'").get().item;
  const original=await sun.action('openTheme',{theme});
  const slot=defaults.indexOf('x');
  const compact=ifRevision=>request('preview',{theme,ifRevision,defaults:['x'],compact:true});
  const before=(await compact(revision)).icons[0].src;
  // A historical save has no extra revision-log record. Recover it from
  // existing file references, even when the theme itself has been renamed.
  const png=new PNG({width:256,height:256,fill:true});
  for(let y=8;y<248;y++)for(let x=8;x<248;x++){
    const i=(y*256+x)*4;
    png.data[i]=227;png.data[i+3]=255;
  }
  const {image}=await sun.action('stageIcon',{png:'data:image/png;base64,'+PNG.sync.write(png).toString('base64')});
  db.prepare("UPDATE themes SET icons=?,name='我的 iOS4' WHERE id=?")
    .run(JSON.stringify({...original.icons,[row]:image}),theme);
  sun.close();
  sun=sunPanel(dir);
  picker=connect();
  const {revision:changed}=await current();
  assert.notEqual(changed,revision);
  assert.deepEqual(await catalog({theme,revision,live:true}),{stale:true});
  const reads=[],picture=sun.picture;
  sun.picture=id=>{reads.push(id);return picture(id)};
  const {items}=await catalog({theme,revision:changed});
  assert.deepEqual(items.filter(i=>i.revised),[{...initial.items[slot],hash:image,revised:true}]);
  assert.deepEqual(reads,[]);
  const extra=await sync(revision);
  assert.equal(extra.total,1);
  assert.deepEqual(extra.keys,['x']);
  assert.equal(extra.icons[0].revised,true);
  assert.deepEqual(reads,[image]);
  const page=await catalog({theme,revision:changed,indices:[slot]});
  assert.equal(page.icons[0],extra.icons[0].src);
  const compactPage=await compact(changed);
  assert.equal(compactPage.total,defaults.length);
  assert.notEqual(compactPage.icons[0].src,before);
  const preview=PNG.sync.read(Buffer.from(compactPage.icons[0].src.split(',')[1],'base64'));
  assert.equal(preview.width,96);
  assert.equal(preview.data[4*(48*96+48)],227);
  assert.deepEqual(await sync(changed),{write:0});
  const edit=async image=>{
    const open=await sun.action('openTheme',{theme});
    const rows=Object.fromEntries(Object.entries({...open.icons,[row]:image}).map(([id,image])=>[id,{image}]));
    await sun.action('editTheme',{theme,name:open.name,version:open.version,style:open.style,setLayout:1,rows});
    return (await current()).revision;
  };
  const replaced=await edit(original.icons[db.prepare("SELECT item FROM catalog_keys WHERE key='emby'").get().item]);
  const updated=await sync(changed);
  assert.equal(updated.theme.revision,replaced);
  assert.deepEqual(updated.keys,['x']);
  assert.notEqual(updated.icons[0].src,extra.icons[0].src);
  const restored=await edit(original.icons[row]);
  assert.equal(restored,revision);
  const clear=await sync(replaced);
  assert.equal(clear.theme.revision,revision);
  assert.equal(clear.total,0);
  assert.deepEqual(clear.keys,[]);
  assert.deepEqual(await catalog({theme,revision}),initial);
  assert.equal((await compact(restored)).icons[0].src,before);
});

test('Docker 写入仅发送到同一审批浏览器、面板和配对，乱序旧回执不能覆盖新批次',async t=>{
  const db=new DatabaseSync(':memory:');
  t.after(()=>db.close());
  let write=100;
  const origin='https://panel.example',profile='1'.repeat(32);
  const picker=createPicker({lastWrite:()=>write},db,()=>1,()=>10,[origin,'https://other.example']);
  async function pair(browser,profile){
    const request=await picker('pair',{});
    await picker('approve',request,{browser});
    return (await picker('exchange',{...request,origin,profile})).token;
  }
  const first=await pair('first',profile),other=await pair('other','2'.repeat(32));
  const status=(session,data={origin,profile})=>picker('status',data,null,session);
  const a={theme:1,write},b={theme:2,write:101};
  assert.equal(picker.deliver('unpaired',a),false);
  assert.ok(picker.deliver('first',a));
  assert.deepEqual((await status(first)).activation,a);
  assert.equal((await status(first,{origin:'https://other.example',profile})).activation,undefined);
  assert.equal((await status(first,{origin,profile:'2'.repeat(32)})).activation,undefined);
  assert.equal((await status(other)).activation,undefined);
  write=101;
  assert.ok(picker.deliver('first',b));
  assert.equal(picker.deliver('first',a),false);
  assert.deepEqual((await status(first)).activation,b);
  await picker('unpair',{},null,first);
  assert.equal(picker.deliver('first',b),false);
  const browsers=()=>db.prepare('SELECT browser FROM picker_delivery ORDER BY browser').all().map(r=>r.browser);
  assert.deepEqual(browsers(),['other']);
  db.exec('UPDATE picker_sessions SET expires=0');
  await pair('third',profile);
  assert.deepEqual(browsers(),['third']);
  // Upgrading a 1.4.5 database also removes previously orphaned commands.
  db.exec("INSERT INTO picker_delivery VALUES('old','gone','ctx','{}')");
  createPicker({lastWrite:()=>write},db,()=>1,()=>10,[origin]);
  assert.deepEqual(browsers(),['third']);
});
