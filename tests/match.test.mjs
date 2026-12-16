import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { PNG } from 'pngjs';
import { createMatch } from '../match.mjs';
import { candidateSheets } from '../sheets.mjs';

function testSheet() {
  const png = new PNG({width:96, height:32, fill:true});
  for (let y=4; y<28; y++) for (let x=4; x<28; x++) for (let i=0; i<3; i++) {
    const pixel = (y*96 + x + i*32)*4;
    png.data[pixel+i] = png.data[pixel+3] = 255;
  }
  return 'data:image/png;base64,'+PNG.sync.write(png).toString('base64');
}

const sheet = testSheet();
const input = {name:'新相册', description:'本地照片备份', themes:[1,2]};
function fixture(t, custom={}) {
  const db = new DatabaseSync(':memory:');
  const root = mkdtempSync(join(tmpdir(), 'match-test-'));
  t.after(() => { db.close(); rmSync(root, {recursive:true, force:true}); });
  db.exec(`
    CREATE TABLE items(id INTEGER PRIMARY KEY, title TEXT, ref TEXT UNIQUE, image TEXT);
    CREATE TABLE themes(id INTEGER PRIMARY KEY, name TEXT, icons TEXT, editor TEXT);
    CREATE TABLE descriptions(item INTEGER PRIMARY KEY, value TEXT);
    CREATE TABLE shape_icons(source TEXT PRIMARY KEY, image TEXT);
    CREATE TABLE shape_smalls(master TEXT PRIMARY KEY, small TEXT);
    CREATE TABLE icon_masters(small TEXT PRIMARY KEY, master TEXT);
    INSERT INTO items VALUES(1, '已有', 'source-1', 'a'), (2, 'Photos', 'source-2', 'b');
    INSERT INTO descriptions VALUES(2, '自定义描述');
  `);
  const insert = db.prepare('INSERT INTO themes VALUES(?,?,?,?)');
  for (const id of [1,2]) {
    const editor = {style:'风格'+id, setLayout:1, extra:'preserve', details:{1:{description:'初始'}}};
    insert.run(id, '主题'+id, JSON.stringify(id===1 ? {1:'a',2:'b'} : {1:'a'}), JSON.stringify(editor));
  }
  const library = new Map(), calls = [];
  function storeFile(bytes) {
    const key = createHash('sha256').update(bytes).digest('hex');
    library.set(key, bytes);
    return key;
  }
  const deps = {
    db, sheets:candidateSheets(root), storeFile, themeFiles(){}, smallFor() {},
    compose:style => '基础规则 / '+style,
    async generate(...args){ calls.push(args); return {sheet}; },
    ...custom
  };
  const match = createMatch(deps);
  const theme = id => db.prepare('SELECT * FROM themes WHERE id=?').get(id);
  return {db, match, theme, calls, library, deps};
}

async function choices(match, ticket, themes=[1,2]) {
  return Promise.all(themes.map(async (theme, i) => ({
    theme, index:2-i, ...await match('matchGenerate', {ticket, theme})
  })));
}

test('two themes get distinct selections without modifying earlier icons, metadata or theme IDs', async t => {
  const {match, db, theme, calls, library, deps} = fixture(t);
  const {ticket} = await match('matchStart', {...input, reference:sheet});
  const chosen = await choices(match, ticket);
  assert.equal(calls.length, 2);
  for (const [i, [name, description, style, , ref]] of calls.entries()) {
    assert.equal(name, input.name);
    assert.equal(description, input.description);
    assert.equal(style, '基础规则 / 风格'+(i+1));
    assert.equal(ref.mime, 'image/png');
    assert.equal(ref.bytes.toString('base64'), sheet.split(',')[1]);
  }
  const again = createMatch(deps);
  const {job} = await again('matchList', {ticket});
  assert.equal(job.hasReference, true);
  assert.ok(!JSON.stringify(job).includes('base64'));
  assert.deepEqual(job.plan.map(p => p.file), chosen.map(c => c.file));
  const {item, results} = await again('matchSave', {ticket, choices:chosen});
  assert.equal(item, 3);
  assert.deepEqual(results.map(r => r.count), [3,2]);
  assert.equal(db.prepare('SELECT count(*) AS n FROM themes').get().n, 2);
  const stored = db.prepare('SELECT * FROM items WHERE id=?').get(item);
  assert.match(stored.ref, /^custom:/);
  assert.equal(stored.title, input.name);
  for (const [i, result] of results.entries()) {
    const {icons, editor} = theme(i+1), meta = JSON.parse(editor);
    const {[item]:master, ...previous} = JSON.parse(icons);
    assert.deepEqual(previous, i===0 ? {1:'a',2:'b'} : {1:'a'});
    assert.equal(meta.style, '风格'+(i+1));
    assert.equal(meta.setLayout, 1);
    assert.equal(meta.extra, 'preserve');
    assert.equal(meta.details[1].description, '初始');
    assert.deepEqual(meta.details[item], {description:input.description, file:chosen[i].file});
    const small = PNG.sync.read(library.get(result.image));
    for (const [png, side, edge] of [[PNG.sync.read(library.get(master)), 640, 600], [small, 256, 240]]) {
      assert.deepEqual([png.width, png.height], [side, side]);
      const inset = (side-edge)/2;
      for (let x=0; x<side; x++) {
        const alpha = png.data[4*(side/2*side+x)+3];
        assert.equal(alpha>0, x>=inset && x<side-inset, side+' px, x='+x);
      }
    }
    assert.equal(small.data[4*(128*256+128)+chosen[i].index], 255);
    assert.equal(small.data[3], 0);
  }
  await assert.rejects(again('matchSave', {ticket, choices:chosen}), /已结束/);
  await assert.rejects(match('matchStart', input), /已包含/);
});

test('existing names reuse item ID without overwriting another theme, current image or description', async t => {
  const {match, db, theme} = fixture(t);
  const before = theme(1);
  await assert.rejects(match('matchStart', {...input, name:'photos'}), /已包含/);
  const {ticket} = await match('matchStart', {...input, name:' Ｐhotos ', themes:[2]});
  const result = await match('matchSave', {ticket, choices:await choices(match, ticket, [2])});
  assert.equal(result.item, 2);
  assert.deepEqual(theme(1), before);
  assert.equal(db.prepare('SELECT value FROM descriptions WHERE item=2').get().value, '自定义描述');
  assert.equal(db.prepare('SELECT image FROM items WHERE id=2').get().image, 'b');
  assert.equal(db.prepare('SELECT count(*) AS n FROM items').get().n, 2);
});

test('invalid input, wrong job, cross-theme candidate, stale prompt and duplicate choice are rejected', async t => {
  const {match, db, theme} = fixture(t);
  const before = theme(1);
  for (const patch of [{name:' '},{description:''},{description:'x'.repeat(301)},{reference:'data:image/png;base64,ZWVl'},
    {themes:[]},{themes:[1,1]},{themes:[99]},{name:'../item'}]) {
    await assert.rejects(match('matchStart', {...input, ...patch}));
  }
  const {ticket} = await match('matchStart', input);
  const picks = await choices(match, ticket);
  await assert.rejects(match('matchGenerate', {ticket,theme:3}), /未选择/);
  const other = await match('matchStart', input);
  await assert.rejects(match('matchSave', {ticket:other.ticket, choices:picks}), /不匹配/);
  for (const invalid of [[], [picks[0], picks[0]], [{...picks[0], index:3}], [{...picks[1], file:picks[0].file}]]) {
    await assert.rejects(match('matchSave', {ticket, choices:invalid}));
  }
  db.prepare('UPDATE themes SET editor=? WHERE id=2').run('{"style":"新风格"}');
  await assert.rejects(match('matchSave', {ticket, choices:picks}), /已修改/);
  assert.deepEqual(theme(1), before);
  assert.equal(db.prepare('SELECT count(*) AS n FROM items').get().n, 2);
});

test('failure while updating the second theme rolls back all selected themes and allows retry', async t => {
  let fail = true;
  const {match, db, theme} = fixture(t, {themeFiles(item) {
    if (fail && item.id===2) throw Error('disk full');
  }});
  const originals = [theme(1),theme(2)];
  const {ticket} = await match('matchStart', input);
  const data = {ticket, choices:await choices(match, ticket)};
  await assert.rejects(match('matchSave', data), /disk full/);
  assert.deepEqual([theme(1),theme(2)], originals);
  assert.equal(db.prepare('SELECT count(*) AS n FROM items').get().n, 2);
  fail = false;
  assert.equal((await match('matchSave', data)).results.length, 2);
});

test('NAS uses file reference, retries failed generation and coalesces concurrent or repeated requests', async t => {
  let count = 0;
  const {match, db} = fixture(t, {nas:true, async generate() {
    if (++count===1) throw Error('offline');
    return {sheet};
  }});
  const {ticket} = await match('matchStart', {...input, themes:[2]});
  const make = () => match('matchGenerate', {ticket, theme:2});
  await assert.rejects(make(), /offline/);
  const [a,b] = await Promise.all([make(), make()]);
  assert.deepEqual(a, b);
  assert.deepEqual(a, await make());
  assert.equal(count, 2);
  const c = await match('matchGenerate', {ticket, theme:2, replace:a.file});
  assert.notEqual(a.file, c.file);
  await assert.rejects(match('matchSave', {ticket, choices:[{theme:2,index:0,file:a.file}]}), /不匹配/);
  const result = await match('matchSave', {ticket, choices:[{theme:2,index:0,file:c.file}]});
  assert.equal(db.prepare('SELECT ref FROM items WHERE id=?').get(result.item).ref, input.name+'.png');
});

test('discard stops pending generation and removes private reference data', async t => {
  const {match, db} = fixture(t, {generate(name, description, style, signal) {
    return new Promise((resolve, reject) => signal.addEventListener('abort', () => reject(Error('已停止'))));
  }});
  const {ticket} = await match('matchStart', {...input, reference:sheet});
  const active = match('matchGenerate', {ticket, theme:1});
  await match('matchDiscard', {ticket});
  await assert.rejects(active, /已停止/);
  assert.equal(db.prepare('SELECT count(*) AS n FROM match_jobs').get().n, 0);
});

test('a partial save keeps chosen candidate history and cleans skipped or expired work', async t => {
  const {match, db, deps} = fixture(t);
  const {ticket} = await match('matchStart', input);
  const [chosen, skipped] = await choices(match, ticket);
  await match('matchSave', {ticket, choices:[chosen]});
  assert.ok(deps.sheets.read(chosen.file));
  assert.equal(deps.sheets.read(skipped.file), undefined);
  const another = await match('matchStart', {...input, themes:[2]});
  const pending = await match('matchGenerate', {ticket:another.ticket, theme:2});
  db.prepare('UPDATE match_jobs SET created=0').run();
  assert.equal((await match('matchList', {ticket:another.ticket})).job, null);
  assert.equal(deps.sheets.read(pending.file), undefined);
  assert.ok(deps.sheets.read(chosen.file));
});

test('matching never borrows the active global prompt from an old theme with no stored style', async t => {
  const {match, db, calls} = fixture(t);
  db.prepare('UPDATE themes SET editor=NULL WHERE id=2').run();
  await assert.rejects(match('matchStart', input), /提示词/);
  assert.equal(calls.length, 0);
});

test('Logo 档案只读，快照跨重启复用，旧版请求保持无图', async t => {
  const {logoInfo,logoBytes} = await import('../scripts/catalog-logos.mjs');
  const {match,calls,deps,db} = fixture(t);
  const logo = {key:'immich',sha256:logoInfo('immich').sha256};
  const raw = logoBytes(logo.key,logo.sha256);
  assert.equal(createHash('sha256').update(raw).digest('hex'),logo.sha256);
  const started = await match('matchStart',{...input,name:'Immich',logo});
  assert.deepEqual(started.logo,logo);
  assert.equal(started.hasReference,true);
  const resumed = createMatch(deps);
  assert.deepEqual((await resumed('matchList',{ticket:started.ticket})).job.logo,logo);
  await choices(resumed,started.ticket);
  assert.equal(calls.length,2);
  for (const call of calls) assert.deepEqual(call[4],{bytes:raw,mime:'image/png'});
  assert.equal(db.prepare('SELECT count(*) n FROM items').get().n,2);
  const legacy = await match('matchStart',{...input,name:'Immich'});
  assert.equal(legacy.hasReference,false);
  await match('matchGenerate',{ticket:legacy.ticket,theme:1});
  assert.equal(calls.at(-1)[4],null);
});

test('Logo 禁止未知来源、无效摘要、上传冲突和绿联跨平台使用',async t=>{
  const {logoInfo} = await import('../scripts/catalog-logos.mjs');
  const {match,db} = fixture(t);
  const logo = {key:'immich',sha256:logoInfo('immich').sha256};
  for(const other of [{...logo,key:'../immich'},{...logo,key:'https://example.org/test.png'},{...logo,sha256:'a'.repeat(64)},{}]){
    await assert.rejects(match('matchStart',{...input,logo:other}),/不可用/);
  }
  await assert.rejects(match('matchStart',{...input,logo,reference:sheet}),/一种/);
  await assert.rejects(fixture(t,{nas:true}).match('matchStart',{...input,logo}),/SunPanel/);
  assert.equal(db.prepare('SELECT count(*) n FROM match_jobs').get().n,0);
});

test('参考方式按主题分别保存，重启后仅取色或关闭均不发送原图',async t=>{
  const {logoInfo} = await import('../scripts/catalog-logos.mjs');
  const {match,calls,deps} = fixture(t);
  const logo={key:'immich',sha256:logoInfo('immich').sha256};
  const data={...input,name:'Immich',logo,description:'我的个人说明。后面的细节也保留。'};
  await assert.rejects(match('matchStart',{...data,logoModes:{1:'bogus'}}),/参考方式/);
  const start=await match('matchStart',{...data,logoModes:{1:'palette',2:'off'}});
  const resumed=createMatch(deps);
  const job=(await resumed('matchList',{ticket:start.ticket})).job;
  assert.deepEqual(job.plan.map(t=>t.mode),['palette','off']);
  await choices(resumed,job.ticket);
  assert.ok(calls.every(c=>c[1]===data.description && c[4]===null));
  assert.match(calls[0][5],/可选点缀色为 #[0-9a-f]{6}/);
  assert.match(calls[1][5],/本套不用 Logo/);
});

test('单套重做仅在成功后更新参考策略和候选，重复请求不重发，保存不调用生成服务',async t=>{
  const {logoInfo,logoBytes}=await import('../scripts/catalog-logos.mjs');
  const logo={key:'immich',sha256:logoInfo('immich').sha256};
  const {match,calls,deps}=fixture(t);
  const {ticket}=await match('matchStart',{...input,logo,logoModes:{1:'off',2:'accent'}});
  const [first,second]=await choices(match,ticket);
  const plan=async()=> (await createMatch(deps)('matchList',{ticket})).job.plan;
  const original=await plan();
  const redo={ticket,theme:1,replace:first.file,logoMode:'shape'};
  for(const logoMode of ['constructor','bad','',null,{}]){
    await assert.rejects(match('matchGenerate',{...redo,logoMode}),/参考方式/);
  }
  await assert.rejects(match('matchGenerate',{...redo,replace:second.file}),/已更新/);
  assert.equal(calls.length,2);
  const broken=createMatch({...deps,generate:async()=>({sheet:'invalid'})});
  await assert.rejects(broken('matchGenerate',redo),/未返回 PNG/);
  assert.deepEqual(await plan(),original);
  assert.ok(deps.sheets.choice(first.file,first.index).length);

  const a=match('matchGenerate',redo), b=match('matchGenerate',redo);
  await assert.rejects(match('matchGenerate',{...redo,logoMode:'off'}),/正在生成/);
  const result=await a;
  assert.deepEqual(result,await b);
  assert.deepEqual(result,await match('matchGenerate',redo));
  assert.equal(calls.length,3);
  assert.equal(result.mode,'shape');
  assert.notEqual(result.file,first.file);
  assert.deepEqual(calls.at(-1)[4].bytes,logoBytes(logo.key,logo.sha256));
  assert.match(calls.at(-1)[5],/保留品牌标志最有辨识度的轮廓/);
  assert.equal(deps.sheets.read(first.file),undefined);
  assert.deepEqual((await plan())[1],original[1]);
  await assert.rejects(match('matchSave',{ticket,choices:[first,second]}),/不匹配/);
  const current={...first,...result};
  for (const [logoMode,sendImage,expected] of [
    ['motif',true,/只提取标志的一处/],['accent',true,/物件边缘/],
    ['palette',false,/可选点缀色为 #/],['off',false,/本套不用 Logo/]
  ]) {
    Object.assign(current,await match('matchGenerate',{ticket,theme:1,replace:current.file,logoMode}));
    assert.equal(current.mode,logoMode);
    assert.equal(!!calls.at(-1)[4],sendImage);
    assert.match(calls.at(-1)[5],expected);
    const [updated,unaffected]=await plan();
    assert.equal(updated.mode,logoMode);
    assert.equal(updated.refresh,undefined);
    assert.deepEqual(unaffected,original[1]);
  }
  await match('matchSave',{ticket,choices:[current,second]});
  await assert.rejects(match('matchGenerate',redo),/已结束/);
  assert.equal(calls.length,7);
});

test('未选择参考库 Logo 时禁止注入策略，原有单套重做仍可用',async t=>{
  for(const reference of [undefined,sheet]){
    const {match,calls}=fixture(t);
    const {ticket}=await match('matchStart',{...input,reference});
    const [first]=await choices(match,ticket,[1]);
    const retry={ticket,theme:1,replace:first.file};
    await assert.rejects(match('matchGenerate',{...retry,logoMode:'shape'}),/参考库 Logo/);
    assert.equal(calls.length,1);
    assert.notEqual((await match('matchGenerate',retry)).file,first.file);
    assert.equal(!!calls.at(-1)[4],!!reference);
    assert.equal(calls.length,2);
  }
});

test('自定义图标无需清单项、Logo 或其他主题，自用可单独保存',async t=>{
  const {match,calls,theme}=fixture(t);
  const req={name:'我家的独立服务',description:'管理书架',themes:[2]};
  const {ticket}=await match('matchStart',req);
  await match('matchSave',{ticket,choices:await choices(match,ticket,[2])});
  assert.equal(calls[0][4],null);
  assert.equal(calls.length,1);
  assert.deepEqual(JSON.parse(theme(1).icons),{1:'a',2:'b'});
  assert.equal(Object.keys(JSON.parse(theme(2).icons)).length,2);
});

test('更新旧提示词需明确确认，失败保留旧候选，成功只替换本套，关闭 Logo 的选择不变',async t=>{
  const {logoInfo}=await import('../scripts/catalog-logos.mjs');
  const logo={key:'aliyun-drive',sha256:logoInfo('aliyun-drive').sha256};
  const {match,db,calls,theme,deps}=fixture(t);
  const set=(id,style)=>db.prepare('UPDATE themes SET editor=? WHERE id=?')
    .run(JSON.stringify({...JSON.parse(theme(id).editor),style}),id);
  set(1,'品牌色只点在指示灯上。');
  const {ticket}=await match('matchStart',{...input,name:'阿里云盘',logo,logoModes:{2:'off'}});
  const chosen=await choices(match,ticket);
  const stored=()=>JSON.parse(db.prepare('SELECT plan FROM match_jobs WHERE ticket=?').get(ticket).plan);
  const old=stored();
  assert.equal(old[0].mode,'palette');
  assert.ok(calls.every(call=>call[4]===null));
  const latest='保留原 Logo 的轮廓，以小徽记嵌入。';
  set(1,latest);set(2,latest);
  const restored=(await match('matchList',{ticket})).job;
  assert.deepEqual(restored.plan.map(p=>p.refresh.mode),['shape','off']);
  const req={ticket,theme:1,replace:chosen[0].file,refreshId:restored.plan[0].refresh.id};
  await assert.rejects(match('matchGenerate',{...req,refreshId:'stale'}),/已更新/);
  await assert.rejects(match('matchGenerate',{...req,replace:'stale'}),/已更新/);
  assert.equal(calls.length,2);
  const failing=createMatch({...deps,generate:async()=>{throw Error('服务暂不可用')}});
  await assert.rejects(failing('matchGenerate',req),/暂不可用/);
  assert.deepEqual(stored(),old);
  assert.ok(deps.sheets.choice(chosen[0].file,0).length);
  const newFile=await match('matchGenerate',req);
  assert.notEqual(newFile.file,chosen[0].file);
  assert.ok(calls.at(-1)[4]?.bytes.length);
  assert.match(calls.at(-1)[5],/替换原本的通用符号/);
  assert.deepEqual(stored()[1],old[1]);
  assert.equal((await match('matchList',{ticket})).job.plan[0].refresh,undefined);
  await match('matchGenerate',{ticket,theme:2,replace:chosen[1].file,refreshId:restored.plan[1].refresh.id});
  assert.equal(calls.at(-1)[4],null);
  assert.equal(stored()[1].mode,'off');
  await match('matchSave',{ticket,choices:stored().map(({theme,file})=>({theme,file,index:1}))});
});

test('阿里云盘旧任务只在确认后更新图形参考，已选图仍可保存，手写文案不改',async t=>{
  const {logoInfo}=await import('../scripts/catalog-logos.mjs');
  const logo={key:'aliyun-drive',sha256:logoInfo('aliyun-drive').sha256};
  const {match,db,calls,deps}=fixture(t);
  const set=(id,style)=>db.prepare('UPDATE themes SET editor=? WHERE id=?').run(JSON.stringify({style}),id);
  const purpose='在线备份照片，管理云端文件和共享链接。';
  const legacy=purpose+'用三片弧形带围出三角形云朵。';
  set(1,'保留原 Logo 的轮廓，小徽记');
  set(2,'保留原 Logo 的轮廓');
  const data={...input,name:'阿里云盘',description:legacy,logo,logoModes:{1:'palette'}};
  const {ticket,description}=await match('matchStart',data);
  assert.match(description,/圆环/);
  const picked=await choices(match,ticket);
  assert.equal(calls[0][4],null);
  assert.ok(calls.every(c=>c[1]===purpose));
  assert.equal((await match('matchList',{ticket})).job.plan[0].refresh,undefined);
  const stored=()=>JSON.parse(db.prepare('SELECT plan FROM match_jobs WHERE ticket=?').get(ticket).plan);
  const old=stored();
  for(const task of old){delete task.functionText;task.direction='旧版构图规则';}
  db.prepare('UPDATE match_jobs SET description=?,plan=? WHERE ticket=?').run(legacy,JSON.stringify(old),ticket);
  const resumed=createMatch(deps);
  const {job}=await resumed('matchList',{ticket});
  assert.equal(job.description,description);
  assert.deepEqual(job.plan.map(t=>t.refresh.mode),['shape','shape']);
  assert.equal(job.plan[0].mode,'palette');
  assert.deepEqual(stored(),old);
  assert.equal(calls.length,2);
  const result=await resumed('matchGenerate',{ticket,theme:1,replace:picked[0].file,refreshId:job.plan[0].refresh.id});
  assert.equal(calls.length,3);
  assert.equal(calls.at(-1)[1],purpose);
  assert.ok(calls.at(-1)[4]?.bytes.length);
  assert.match(calls.at(-1)[5],/每格只保留一个视觉主体/);
  assert.match(calls.at(-1)[5],/宽约主体的六分之一/);
  assert.deepEqual(stored()[1],old[1]);
  const again=(await resumed('matchList',{ticket})).job;
  assert.equal(again.plan[0].refresh,undefined);
  assert.equal(again.plan[1].refresh.id,job.plan[1].refresh.id);
  await resumed('matchSave',{ticket,choices:[{...picked[0],file:result.file},picked[1]]});
  const manual=legacy+'按我附的草图绘制。';
  const custom=await resumed('matchStart',{...data,name:'自用备份',description:manual,themes:[1]});
  assert.equal(custom.description,manual);
  await resumed('matchGenerate',{ticket:custom.ticket,theme:1});
  assert.equal(calls.at(-1)[1],manual);
  assert.equal(calls.at(-1)[4],null);
});
