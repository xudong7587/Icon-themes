// Local Chromium, real HTTP/login/SQLite/files. The child process replaces
// only the outbound image provider. No credentials or remote service needed.
import assert from 'node:assert/strict';
import {fork} from 'node:child_process';
import {createHash,randomBytes} from 'node:crypto';
import {editDescription,exerciseEdit} from './theme-edit-ui.mjs';
import {once} from 'node:events';
import {readFileSync, mkdirSync, mkdtempSync, rmSync} from 'node:fs';
import {createServer} from 'node:net';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {setTimeout as delay} from 'node:timers/promises';
import {fileURLToPath} from 'node:url';
import {PNG} from 'pngjs';
import {chromium} from 'playwright';

const root = fileURLToPath(new URL('../', import.meta.url));
function sample() {
  const tile = new PNG({width:384, height:128, fill:true});
  for (let i=0; i<3; i++) for (let y=0; y<128; y++) for (let x=0; x<128; x++) {
    if ((x-64)**2+(y-64)**2 < 55**2) {
      const offset = (y*384+x+128*i)*4;
      tile.data[offset+i] = 220;
      tile.data[offset+3] = 255;
    }
  }
  return PNG.sync.write(tile);
}

async function fixture() {
  const bytes = sample();
  let firstFailure = true, failRedo = true;
  globalThis.fetch = async (url, {body}) => {
    assert.match(url, /^https:\/\/api\.openai\.com\/v1\/images\/(edits|generations)$/);
    const edit = url.endsWith('/edits');
    const prompt = edit ? body.get('prompt') : JSON.parse(body).prompt;
    if (prompt.includes(editDescription)) {
      const image = edit ? createHash('sha256').update(Buffer.from(await body.get('image').arrayBuffer())).digest('hex') : null;
      process.send({editor:true,image,prompt});
      return Response.json({data:[{b64_json:bytes.toString('base64')}]});
    }
    if (edit) {
      const expected=prompt.includes('应用名称：Immich')?readFileSync(join(root,'catalog/logos/immich.png')):bytes;
      assert.deepEqual(Buffer.from(await body.get('image').arrayBuffer()),expected);
    }
    process.send({edit, prompt});
    if (firstFailure) {
      firstFailure = false;
      return new Response(null, {status:503});
    }
    if (failRedo && prompt.includes('应用名称：Immich') && prompt.includes('只提取标志的一处局部形状')) {
      failRedo = false;
      return new Response(null, {status:502});
    }
    await delay(80);
    return Response.json({data:[{b64_json:bytes.toString('base64')}]});
  };
  await import('../app.mjs');
}

async function test() {
  const host = '127.0.0.1';
  const listener = createServer().listen(0, host);
  await once(listener, 'listening');
  const port = listener.address().port;
  await new Promise(resolve => listener.close(resolve));
  const origin = 'http://'+host+':'+port;
  const dir = mkdtempSync(join(tmpdir(), 'studio-match-ui-'));
  const password = randomBytes(20).toString('hex');
  const captures = process.argv.includes('--screenshots') && (process.env.STUDIO_SCREENSHOTS || join(root, '.local', 'match-review'));
  if (captures) mkdirSync(captures, {recursive:true});
  const errors = [], requests = [];
  const nasRoot=join(dir,'mounted-nas');
  mkdirSync(nasRoot);
  const child = fork(fileURLToPath(import.meta.url), ['--fixture'], {
    cwd:root,
    env:{DATA_DIR:dir, STUDIO_CLOUD_URL:'', NAS_ROOT:nasRoot, SUN_CONF:join(dir, 'no-panel'),
      PUBLIC_ORIGIN:origin, STUDIO_ADMIN_PASSWORD:password, LISTEN_HOST:host, PORT:String(port)}
  });
  const edits = [];
  child.on('message', message => (message.editor ? edits : requests).push(message));
  let browser;
  try {
    browser = await chromium.launch({headless:true, args:['--disable-background-networking']});
    for (let i=0; i<120; i++) {
      if (child.exitCode !== null) throw Error('本地测试服务启动失败');
      if (await fetch(origin+'/health').then(res => res.ok, () => false)) break;
      await delay(100);
    }
    const page = await browser.newPage({viewport:{width:1440,height:900},locale:'zh-CN',reducedMotion:'reduce'});
    page.setDefaultTimeout(10000);
    page.on('pageerror', err => errors.push(err.message));
    await page.route('**/*', route => {
      if (new URL(route.request().url()).origin === origin) return route.continue();
      errors.push('Unexpected external request');
      return route.abort();
    });
    const by = selector => page.locator(selector);
    const button = name => page.getByRole('button', {name,exact:true});
    const post = async (path, data={}) => {
      const result = await page.request.post(origin+path, {headers:{Origin:origin}, data});
      assert.ok(result.ok(), path+' '+result.status());
      return result.json();
    };
    async function view(stage, width) {
      await page.setViewportSize({width, height:900});
      await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
      if (captures) await page.screenshot({path:join(captures, stage+'-'+width+'.png'),fullPage:true});
    }
    async function open() {
      await by('#generatePage').click();
      assert.equal(await by('#wholeMode').getAttribute('aria-pressed'), 'true');
      await by('#matchMode').click();
      await by('.match-workspace').waitFor();
    }

    const immich=JSON.parse(readFileSync(join(root,'catalog/logos/index.json'))).immich;
    const logoPath='/logo/immich/'+immich.sha256+'.png';
    assert.equal((await page.request.get(origin+logoPath)).status(),401);
    await page.goto(origin);
    await by('#password').fill(password);
    await button('登录工作室').click();
    await button('先看主题').click();
    await post('/settings/api', {model:'gpt-image-test',keys:'local-fixture-only'});
    await exerciseEdit({page,post,origin,requests:edits,captures});
    assert.deepEqual(errors,[]);
    if(process.argv.includes('--editor'))return;
    const {themes:fresh,suggestions} = await post('/sun/matchList'), total = fresh.length;
    assert.equal(suggestions.length,162);
    const original = fresh.find(t=>t.name==='项目原标');
    assert.equal(original.coverageKeys.length,137);
    assert.equal(original.items.length,137);
    assert.ok(original.coverageKeys.includes('x'));
    assert.ok(fresh.filter(t=>t!==original).every(t=>!t.coverageKeys && t.items.length===suggestions.length));
    assert.equal(suggestions[0].logo.sha256,immich.sha256);
    const asset = await page.request.get(origin+logoPath);
    assert.equal(asset.status(),200);
    assert.deepEqual(await asset.body(), readFileSync(join(root,'catalog/logos/immich.png')));
    assert.equal((await page.request.get(origin+logoPath.replace('immich','bad-key'))).status(),404);
    const library = await post('/sun/list');
    const emby = library.items.find(item=>item.title==='Emby');
    assert.match(library.descriptions[emby.id], /影视/);
    await post('/sun/description',{id:emby.id,value:'我的原有说明'});
    assert.equal((await post('/sun/list')).descriptions[emby.id],'我的原有说明');
    assert.equal((await post('/settings')).nas.enabled,false);
    assert.equal((await post('/nas/matchList')).suggestions,undefined);
    assert.ok(total >= 6);
    await open();
    const name = by('.match-inputs input:not([type=file],[type=checkbox])'), description = by('.match-inputs textarea');
    await by('.match-suggest small').waitFor();
    assert.ok((await by('.match-suggest small').innerText()).includes(suggestions.length+' / '+suggestions.length));
    assert.equal(await button('填入 Immich').count(),0);
    await button('补图清单').click();
    assert.equal(await by('.match-filters select').last().inputValue(),'all');
    assert.equal(await by('.match-recipe').count(),suggestions.length);
    await by('.match-filters select').last().selectOption('missing');
    assert.equal(await by('.match-recipe').count(),0);
    await by('.match-filters select').last().selectOption('all');
    await by('.match-filters select').first().selectOption('4');
    assert.equal(await by('.match-recipe').count(),suggestions.filter(s=>s.batch===4).length);
    await by('.match-filters input').fill('图标设计');
    await button('填入图标 主题工作室').click();
    assert.equal(await name.inputValue(),'主题工作室');
    assert.match(await description.inputValue(),/调色板/);
    // Personal tools are optional in 项目原标 and don't count as outstanding.
    assert.equal(await by('.match-option input:disabled').count(),total-1);
    assert.ok(await page.getByRole('checkbox',{name:'项目原标',exact:true}).isEnabled());
    assert.equal(requests.length,0);

    // Exercise gap filling against a deliberately incomplete copy in the
    // temporary database. Keep the production catalog and assets intact.
    const gaps=suggestions.filter(app=>app.batch!==0);
    const fixtureDb=new DatabaseSync(join(dir,'sunpanel.db'));
    try {
      const item=fixtureDb.prepare('SELECT item FROM catalog_keys WHERE key=?');
      const remove=gaps.map(app=>item.get(app.key).item);
      const update=fixtureDb.prepare('UPDATE themes SET icons=?,editor=? WHERE id=?');
      for (const row of fixtureDb.prepare('SELECT id,icons,editor FROM themes').all()) {
        const icons=JSON.parse(row.icons),editor=JSON.parse(row.editor);
        for (const id of remove) {
          delete icons[id];
          delete editor.details[id];
        }
        update.run(JSON.stringify(icons),JSON.stringify(editor),row.id);
      }
    } finally {fixtureDb.close();}
    const {themes:before}=await post('/sun/matchList');
    for (const t of before) assert.equal(t.items.length,suggestions.filter(app=>app.batch===0 &&
      (!t.coverageKeys || t.coverageKeys.includes(app.key))).length);
    await page.reload();
    await open();
    await button('填入 Immich').waitFor();
    await button('补图清单').click();
    assert.equal(await by('.match-recipe').count(),gaps.length);
    await by('.match-filters select').first().selectOption('required');
    assert.equal(await by('.match-recipe').count(),gaps.filter(app=>app.required).length);
    await by('.match-filters select').last().selectOption('all');
    assert.equal(await by('.match-recipe').count(),48);
    await by('.match-filters select').last().selectOption('missing');
    await by('.match-filters select').first().selectOption('');
    for (const width of [1440,390,320]) await view('checklist', width);
    await by('.match-filters select').first().selectOption('1');
    assert.equal(await by('.match-recipe').count(),gaps.filter(app=>app.batch===1).length);
    await by('.match-filters input').fill('Immich Photos');
    assert.equal(await by('.match-recipe').count(),1);
    await button('填入图标 Immich').click();
    assert.equal(await name.inputValue(),'Immich');
    assert.match(await description.inputValue(),/照片/);
    const logo = by('.match-preview img');
    const auto = page.getByRole('checkbox',{name:'自动匹配 Logo'});
    await logo.waitFor();
    assert.equal(await logo.getAttribute('src'),logoPath);
    assert.match(await by('.match-preview a').innerText(),/官方来源/);
    await button('移除').click();
    assert.equal(await logo.count(),0);
    await button('用推荐 Logo').click();
    assert.equal(await logo.getAttribute('src'),logoPath);
    await button('移除').click();
    await name.fill('Home Assistant');
    assert.match(await description.inputValue(),/传感器/);
    assert.match(await logo.getAttribute('src'),/home-assistant/);
    await button('Logo 参考库').click();
    const logoList=by('.match-logo-grid');
    await logoList.waitFor();
    for (const width of [1440,390,320]) await view('logos',width);
    await by('.match-logo-tools select').selectOption('official');
    await by('.match-logo-tools input').fill('Immich Photos');
    assert.equal(await by('.match-logo-item').count(),1);
    await button('使用 Immich Logo').click();
    assert.equal(await name.inputValue(),'Home Assistant');
    assert.equal(await logo.getAttribute('src'),logoPath);
    await button('用推荐 Logo').click();
    assert.match(await logo.getAttribute('src'),/home-assistant/);
    await button('移除').click();
    await button('自定义图标').click();
    assert.equal(await name.inputValue(),'');
    assert.equal(await description.inputValue(),'');
    assert.equal(await logo.count(),0);
    await description.fill('保留我输入的说明');
    await name.fill('Plex');
    assert.equal(await description.inputValue(),'保留我输入的说明');
    assert.equal(requests.length,0);
    await page.goto(origin+'/#match=Immich');
    await page.reload();
    await button('填入 Immich').waitFor();
    assert.equal(await name.inputValue(),'Immich');
    assert.match(await description.inputValue(),/照片/);
    await by('.match-preview img').evaluate(img=>img.decode());
    const mode = name => page.getByLabel(name+' 参考方式',{exact:true});
    for (const [theme,usage] of Object.entries({'iOS4':'shape','拟物':'accent','Macos':'shape','磨砂玻璃':'accent','新拟态':'motif','光感玻璃':'shape'})) {
      assert.equal(await mode(theme).inputValue(),usage);
    }
    for (const width of [1440,1200,1199,1041,1040,961,960,836,835,551,550,390,320]) {
      await view('prefilled',width);
      assert.ok(await by('.match-option').evaluateAll(rows=>rows.every(row=>{
        const theme = row.querySelector('label').getBoundingClientRect();
        const select = row.querySelector('select').getBoundingClientRect();
        return theme.width>180 && (theme.right<=select.left+1 || theme.bottom<=select.top+1)
          && row.scrollWidth<=row.clientWidth+1 && select.right<=row.getBoundingClientRect().right+1;
      })), 'Theme layout overlap at '+width);
    }
    await auto.uncheck();
    assert.equal(await logo.count(),0);
    await page.reload(); await auto.waitFor();
    assert.equal(await auto.isChecked(),false);
    assert.equal(await logo.count(),0);
    await auto.check();
    await name.fill('Immich Photos');
    assert.equal(await logo.getAttribute('src'),logoPath);
    await by('.match-upload input').setInputFiles({name:'custom.png',mimeType:'image/png',buffer:sample()});
    await button('更换图片').waitFor();
    assert.match(await logo.getAttribute('src'),/^data:/);
    await button('用推荐 Logo').click();
    assert.equal(await logo.getAttribute('src'),logoPath);
    await button('移除').click();
    await name.fill('未收录测试应用');
    assert.equal(await logo.count(),0);
    assert.equal(requests.length,0);
    await page.goto(origin+'/');
    await page.reload();
    await open();
    await name.fill('Zhihu');
    assert.ok(await by('.match-option input:disabled').count() >= 6);
    await name.fill('测试云相册');
    await description.fill('测试自动备份');
    await by('.match-upload input').setInputFiles({name:'icon.png',mimeType:'image/png',buffer:sample()});
    await button('更换图片').waitFor();
    await button('全选').click();
    await by('#targetNas').click();
    await by('.match-option').first().waitFor();
    assert.equal(await by('.match-suggest').count(),0);
    assert.equal(await button('Logo 参考库').count(),0);
    assert.equal(await by('.match-option').count(), 5);
    await by('#targetSun').click();
    assert.equal(await description.inputValue(), '测试自动备份');
    assert.equal(await by('.match-option input:checked').count(), total);
    for (const width of [1440,1200,1199,961,960,835,390,320]) await view('form', width);
    await button('生成候选').click();
    await button('重试').click();
    await by('.match-candidate').nth(total*3-1).waitFor();
    assert.equal(requests.length, total+1);
    assert.equal(await by('.match-task select').count(),0);
    for (const theme of before) {
      assert.ok(requests.some(r => r.edit && r.prompt.includes(theme.style) && r.prompt.includes('测试云相册') && r.prompt.includes('测试自动备份')));
    }
    await view('candidates', 1440);
    for (let i=0; i<total; i++) await by('.match-candidate').nth(i*3+i%3).click();
    await view('candidates', 320);
    await page.reload();
    await open();
    await by('.match-task').first().waitFor();
    assert.equal(await by('.match-candidate[aria-pressed=true]').count(), total);
    assert.equal(requests.length, total+1);
    await page.evaluate(() => { document.documentElement.dataset.theme = 'dark'; });
    await view('dark', 390);
    await button('添加到 '+total+' 套主题').click();
    await by('.match-done').waitFor();
    assert.equal(await by('.match-done>div').count(), total);
    await view('saved', 390);
    const after = (await post('/sun/matchList')).themes;
    assert.deepEqual(after.map(t => t.items.length), before.map(t => t.items.length+1));
    await button('自定义图标').click();
    await name.fill('测试云相册');
    assert.equal(await by('.match-option input:disabled').count(), total);
    await button('填入 Immich').click();
    assert.equal(await name.inputValue(),'Immich');
    if (await by('.match-option input:checked').count()!==total) await button('全选').click();
    assert.equal(await by('.match-option input:checked').count(),total);
    await mode('磨砂玻璃').selectOption('off');
    await mode('新拟态').selectOption('palette');
    await button('生成候选').click();
    await by('.match-candidate').nth(total*3-1).waitFor();
    const finalBatch = requests.slice(-total);
    assert.ok(finalBatch.every(req=>req.prompt.includes('应用名称：Immich')));
    assert.equal(finalBatch.filter(req=>req.edit).length, total-2);
    assert.ok(finalBatch.some(req=>req.edit && req.prompt.includes('用一枚小徽记替换通用符号') && req.prompt.includes('保留品牌标志最有辨识度的轮廓')));
    assert.ok(finalBatch.some(req=>!req.edit && /点缀色为 #[a-f0-9]{6}/.test(req.prompt) && !req.prompt.includes('五片旋转')));
    assert.ok(finalBatch.some(req=>!req.edit && req.prompt.includes('本套不用 Logo')));
    assert.ok(finalBatch.some(req=>req.edit && req.prompt.includes('禁止把整个 Logo')));
    assert.ok(finalBatch.every(req=>req.prompt.includes('每格只保留一个视觉主体') && !req.prompt.includes('五片旋转')));
    assert.ok(finalBatch.some(req=>req.prompt.includes('三格轮廓保持一致')));
    assert.match(await by('.match-results header p').innerText(), /Immich Logo/);

    // Simulate a saved ticket whose iOS4 candidates predate the new prompt.
    // Keep the current style for save validation and the other rows as generated.
    const db = new DatabaseSync(join(dir,'sunpanel.db'));
    try {
      const {ticket} = db.prepare('SELECT ticket FROM match_jobs WHERE name=?').get('Immich');
      const readPlan = () => JSON.parse(db.prepare('SELECT plan FROM match_jobs WHERE ticket=?').get(ticket).plan);
      const plan = readPlan();
      const ios = plan.find(t => t.title==='iOS4');
      const currentPrompt = ios.prompt;
      assert.equal(ios.mode,'shape');
      ios.prompt = '旧版 iOS4，品牌色只点在指示灯上，面积控制在约 5% 以内。';
      ios.mode = 'palette';
      db.prepare('UPDATE match_jobs SET plan=? WHERE ticket=?').run(JSON.stringify(plan),ticket);

      const picked = button('新拟态 候选 2');
      await picked.click();
      const sent = requests.length;
      await page.reload();
      await open();
      const row = by('.match-task[data-theme="'+ios.theme+'"]');
      const refresh = row.getByRole('button',{name:'按新提示词生成',exact:true});
      await refresh.waitFor();
      assert.ok((await row.innerText()).includes('重做用「保留轮廓」'));
      assert.equal(await button('按新提示词生成').count(),1);
      assert.equal(await picked.getAttribute('aria-pressed'),'true');
      assert.equal(requests.length,sent);
      async function confirmRefresh(accept,expected='保留轮廓') {
        const [message] = await Promise.all([
          page.waitForEvent('dialog').then(async dialog => {
            const text = dialog.message();
            if (accept) await dialog.accept();
            else await dialog.dismiss();
            return text;
          }),
          refresh.click()
        ]);
        for (const detail of [expected,'发送','3 张']) assert.ok(message.includes(detail),message);
      }
      assert.equal(await mode('iOS4').inputValue(),'shape');
      await mode('iOS4').selectOption('off');
      await confirmRefresh(false,'不用 Logo');
      await mode('iOS4').selectOption('shape');
      assert.equal(requests.length,sent);
      assert.deepEqual(readPlan(),plan);
      assert.equal(await picked.getAttribute('aria-pressed'),'true');
      await confirmRefresh(true);
      await row.getByRole('button',{name:'重新生成',exact:true}).waitFor();
      await row.locator('.match-candidate').nth(2).waitFor();
      assert.equal(requests.length,sent+1);
      assert.ok(requests.at(-1).edit && requests.at(-1).prompt.includes(currentPrompt));
      assert.match(requests.at(-1).prompt,/保留品牌标志最有辨识度的轮廓/);
      const updated = readPlan();
      const fresh = updated.find(t => t.theme===ios.theme);
      assert.equal(fresh.mode,'shape');
      assert.equal(fresh.prompt,currentPrompt);
      assert.notEqual(fresh.file,ios.file);
      const other = t => t.theme!==ios.theme;
      assert.deepEqual(updated.filter(other),plan.filter(other));
      assert.equal(await picked.getAttribute('aria-pressed'),'true');

      // Changing the strategy is a local draft. Keep the current candidate until
      // a successful replacement, including across failure, reload and retry.
      const selected=button('iOS4 候选 3');
      const retry=row.getByRole('button',{name:'重新生成',exact:true});
      assert.equal(await by('.match-task select').count(),total);
      assert.deepEqual(await mode('iOS4').locator('option').allTextContents(),['保留轮廓','提取局部','物件点缀','仅取配色','不用 Logo']);
      await selected.click();
      await mode('iOS4').selectOption('motif');
      for(const w of [1440,961,960,835,611,610,390,320]){
        await view('retry',w);
        assert.ok(await by('.match-task').evaluateAll(rows=>rows.every(el=>el.scrollWidth<=el.clientWidth+1)));
      }
      assert.equal(requests.length,sent+1);
      assert.deepEqual(readPlan(),updated);
      await retry.click();
      await row.getByRole('alert').waitFor();
      assert.match(await row.getByRole('alert').innerText(),/502/);
      assert.equal(await selected.getAttribute('aria-pressed'),'true');
      assert.equal(await picked.getAttribute('aria-pressed'),'true');
      assert.deepEqual(readPlan(),updated);
      await page.reload();await open();
      assert.equal(await mode('iOS4').inputValue(),'motif');
      assert.equal(await selected.getAttribute('aria-pressed'),'true');
      assert.equal(requests.length,sent+2);
      await retry.click();
      await row.locator('.match-candidate img:not([src$="'+fresh.file+'"])').first().waitFor();
      assert.equal(requests.length,sent+3);
      assert.ok(requests.at(-1).edit && requests.at(-1).prompt.includes('只提取标志的一处局部形状'));
      assert.equal(await row.locator('.match-candidate[aria-pressed=true]').count(),0);
      assert.equal(await picked.getAttribute('aria-pressed'),'true');
      const changed=readPlan();
      assert.deepEqual(changed.filter(other),updated.filter(other));
      assert.equal(changed.find(t=>!other(t)).mode,'motif');
      await mode('iOS4').selectOption('palette');
      await retry.click();
      await row.getByText('当前候选 · 仅取配色',{exact:true}).waitFor();
      assert.equal(requests.length,sent+4);
      assert.ok(!requests.at(-1).edit && /点缀色为 #[0-9a-f]{6}/.test(requests.at(-1).prompt));
      assert.deepEqual(readPlan().filter(other),updated.filter(other));
      assert.equal(await picked.getAttribute('aria-pressed'),'true');
      await page.reload();await open();
      assert.equal(await mode('iOS4').inputValue(),'palette');
      assert.equal(await picked.getAttribute('aria-pressed'),'true');
      assert.equal(requests.length,sent+4);
    } finally { db.close(); }
    const beforeSave=requests.length;
    for (const task of await by('.match-task').all()) {
      if (!await task.locator('.match-candidate[aria-pressed=true]').count()) await task.locator('.match-candidate').first().click();
    }
    await button('添加到 '+total+' 套主题').click();
    await button('下一项待补图标').click();
    await button('填入 Home Assistant').waitFor();
    assert.equal(requests.length,beforeSave);
    assert.equal(await name.inputValue(),'Home Assistant');
    assert.match(await description.inputValue(),/传感器/);
    assert.match(await logo.getAttribute('src'),/home-assistant/);
    assert.ok((await by('.match-suggest small').innerText()).includes((suggestions.length-gaps.length+1)+' / '+suggestions.length));
    await name.fill('Immich Photos');
    assert.equal(await by('.match-option input:disabled').count(),total);
    await button('补图清单').click();
    assert.equal(await by('.match-recipe').count(),gaps.length-1);
    await page.keyboard.press('Escape');

    await by('#targetNas').click();
    await name.fill('com.example.localtest');
    await description.fill('本地文件整理');
    await button('生成候选').click();
    await by('.match-candidate').first().click();
    assert.equal(await by('.match-task select').count(),0);
    assert.equal(requests.at(-1).edit, false);
    await button('添加到 1 套主题').click();
    await by('.match-done').waitFor();
    assert.deepEqual(errors, []);
    console.log('匹配新图标验证通过。SunPanel 全选、失败重试、刷新、逐套保存，绿联单套无参考图。');
  } finally {
    await browser?.close();
    if (child.exitCode === null && child.signalCode === null) {
      const stopped = once(child, 'exit');
      child.kill();
      await stopped;
    }
    rmSync(dir, {recursive:true,force:true});
  }
}
if (process.argv[2] === '--fixture' && process.send) await fixture();
else await test();
