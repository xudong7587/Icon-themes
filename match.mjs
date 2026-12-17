import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { PNG } from 'pngjs';
import { cleanIconPixels } from './public/icon-canvas.js';
import { resized } from './nas.mjs';
import { standardFrame } from './scripts/catalog-quality.mjs';
import { keywords, matchSuggestions } from './scripts/catalog.mjs';
import { logoBytes, logoInfo, logoFormat } from './scripts/catalog-logos.mjs';
import { pngPicture } from './scripts/catalog-webp.mjs';

const key = () => randomBytes(16).toString('hex');
const normalize = value => value.normalize('NFKC').trim().toLowerCase();
const week = 7 * 86400_000;

// Classify the saved style, not the folder name. A renamed or edited theme can
// use the same mechanism as the built-ins, and the user can override each row.
export function logoMode(style) {
  if (/(?:不使用|不用|不要|禁止|避免|不加|去掉|不出现|无)\s*(?:任何|完整的|品牌|品牌的)?\s*(?:logo|商标|标志)|no logos?\b/i.test(style)) return 'off';
  if (/品牌色.{0,12}(?:只|仅|点缀)|[5５]\s*[%％]\s*以内|仅取色/.test(style)) return 'palette';
  if (/(?:保留|还原|保持|中央|中心|主体为).{0,12}(?:logo|标志|品牌轮廓)|central.{0,12}logo/i.test(style)) return 'shape';
  if (/物件|机身|拟物|小标签|铭牌|实物|实体物品|skeuomorph/i.test(style)) return 'accent';
  return 'motif';
}

function palette(bytes) {
  const {data} = PNG.sync.read(bytes);
  const colors = new Map();
  for (let i=0; i<data.length; i+=4) {
    if (data[i+3]<160) continue;
    const r=data[i],g=data[i+1],b=data[i+2];
    if (Math.max(r,g,b)-Math.min(r,g,b)<30) continue;
    const bin=(r>>5)*64+(g>>5)*8+(b>>5);
    const color=colors.get(bin)||[0,0,0,0];
    color[0]++;color[1]+=r;color[2]+=g;color[3]+=b;
    colors.set(bin,color);
  }
  const result=[];
  for (const [n,r,g,b] of [...colors.values()].sort((a,b)=>b[0]-a[0])) {
    const rgb=[r,g,b].map(v=>Math.round(v/n));
    if (result.some(c=>Math.hypot(...c.map((v,i)=>v-rgb[i]))<80)) continue;
    result.push(rgb);
    if (result.length===3) break;
  }
  return result.map(rgb=>'#'+Buffer.from(rgb).toString('hex')).join('、') || '中性灰阶';
}

const treatments = {
  shape:'保留品牌标志最有辨识度的轮廓、缺口、比例和负空间。每格都以参考图中的同一个标志作为唯一主图形，居中放大。只改变表面工艺、浮雕深浅和底面衔接。三格轮廓保持一致，任何一格都不可改画成功能物件、其他商标或通用符号。',
  motif:'只提取标志的一处局部形状，把它放大为唯一的主体。三格围绕这段几何关系做连续的凸面、凹面或切面变化。除主体外四周留空。省去完整商标和附加小图案。',
  accent:'每格选择一件能直接表达功能的实物。以材质、外轮廓和开合结构表达用途。原标志最多借用一处曲线或一段配色，直接构成物件边缘，无法自然融合就省略。禁止把整个 Logo 贴在物件上。物件表面留白。',
  palette:'只从指定颜色中取色，色彩占画面约 5%，用于一处材质或边缘。每格只画一件实物，不画任何品牌轮廓、图案或印记。',
  off:'本套不用 Logo。仅用一件实物或一个简洁的几何主体表达核心功能。忽略其他段落中的品牌图形、徽记和配色要求。'
};
export const validReferenceMode = mode => typeof mode==='string' && Object.hasOwn(treatments,mode);

function referenceDirection(mode, colors, style) {
  const treatment = mode==='shape' && style.includes('小徽记')
    ? '保留品牌标志最有辨识度的轮廓、缺口和负空间。每格一件实物。仅在实物本身有自然标记位置时，可用一次原标志替换原本的通用符号，宽约主体的六分之一。根据材质选择金属压印、原色珐琅镶嵌或浅浮雕。没有合适位置就留白。严禁改画成相似的其他标志。'
    : treatments[mode];
  return '标志的使用方式以本段为准。沿用主题的材质、视角、光线与外形。'+
    treatment+(mode==='palette'?' 可选点缀色为 '+colors+'。':'')+
    '每格只保留一个视觉主体。功能描述只帮助理解用途，不要把各项功能逐个画出来。除主图形本身的必要结构外，不叠加角标、悬浮按钮、箭头、链接符号、分享节点、播放键或缩小的应用图标。三款的变化来自主体本身，禁止靠增添小图案区分。';
}

// The editor chooses a saved image rather than uploading a logo. Palette
// mode uses the same local sampler as matching and never sends image bytes.
export async function editorReference(mode, image, style) {
  if (!validReferenceMode(mode)) throw Error('请选择有效的参考图用法');
  if (mode==='off') return {reference:null};
  let colors;
  if (mode==='palette') {
    try { colors=palette((await pngPicture(image)).bytes) }
    catch { throw Error('无法从参考图取色，请重新选择') }
  }
  return {reference:mode==='palette'?null:image,direction:referenceDirection(mode,colors,style)};
}

// Keep custom text verbatim. Earlier clients can still submit the retired
// Aliyun Drive preset after a server upgrade or when resuming a ticket.
const oldDriveText = '在线备份照片，管理云端文件和共享链接。用三片弧形带围出三角形云朵。';
function referenceText(key, description) {
  const preset = matchSuggestions().find(row=>row.key===key);
  const legacy = key==='aliyun-drive' && description===oldDriveText;
  const text = legacy ? preset.description : description;
  return {legacy, text, purpose:text===preset?.description ? text.match(/^[^。]+。/u)?.[0] || text : text};
}

function setReference(task, mode, purpose, colors) {
  if (!validReferenceMode(mode)) throw Error('请选择有效的 Logo 参考方式');
  task.mode = mode;
  task.functionText = purpose;
  task.direction = referenceDirection(mode,colors,task.style);
}

function required(value, limit, caption) {
  const text = typeof value === 'string' ? value.trim() : '';
  if (!text || text.length > limit || text.includes('\0')) throw Error(`${caption}需为 1–${limit} 字`);
  return text;
}

function referenceImage(value) {
  if (!value) return null;
  const m = typeof value === 'string' && /^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/]+={0,2})$/.exec(value);
  if (!m) throw Error('参考图需为 PNG、JPEG 或 WebP');
  const bytes = Buffer.from(m[2], 'base64');
  if (bytes.length > 4 * 1024 * 1024) throw Error('参考图不能超过 4 MB');
  const signatures = {
    'image/png': bytes.subarray(0, 8).toString('hex') === '89504e470d0a1a0a',
    'image/jpeg': bytes.subarray(0, 3).toString('hex') === 'ffd8ff',
    'image/webp': bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP'
  };
  if (!signatures[m[1]]) throw Error('参考图格式与内容不符');
  return { bytes, mime: m[1] };
}

function checkSheet(bytes) {
  if (!bytes || bytes.length < 24 || bytes.length > 16 * 1024 * 1024 ||
      bytes.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a') throw Error('生成服务未返回 PNG');
  const width = bytes.readUInt32BE(16), height = bytes.readUInt32BE(20);
  if (!height || height > 1536 || width !== height * 3) throw Error('候选图应为横向 3:1 画布，请重试');
}

// Reuse compliant pixels byte for byte. Saving one change should never
// resample other icons in the set. Ignore layout claims from older clients.
export function prepareIcon(bytes, thumbnail) {
  if (bytes.length < 33 || bytes.readUInt32BE(0)!==0x89504e47 ||
      bytes.readUInt32BE(16)>2048 || bytes.readUInt32BE(20)>2048)
    throw Error('图标需为不超过 2048 像素的 PNG');
  const tile=PNG.sync.read(bytes);
  if (standardFrame(tile)) {
    if (tile.width===256) return {master:thumbnail?.equals(bytes)?bytes:resized(bytes,640,640),small:bytes};
    if (thumbnail && thumbnail.length>=33 && thumbnail.readUInt32BE(16)===256 &&
        thumbnail.readUInt32BE(20)===256 && standardFrame(PNG.sync.read(thumbnail)))
      return {master:bytes,small:thumbnail};
    const small=resized(bytes,256,256);
    if (standardFrame(PNG.sync.read(small))) return {master:bytes,small};
  }
  const {left, right, top, bottom} = cleanIconPixels(tile.data, tile.width, tile.height);
  const width = right - left + 1, height = bottom - top + 1;
  const cropped = new PNG({width, height});
  PNG.bitblt(tile, cropped, left, top, width, height, 0, 0);
  const png = PNG.sync.write(cropped);
  function fit(side) {
    const edge = side * 15/16;
    const scale = edge / Math.max(width, height);
    const w = Math.max(1, Math.round(width * scale)), h = Math.max(1, Math.round(height * scale));
    const out = new PNG({width:side, height:side, fill:true});
    const content = PNG.sync.read(resized(png, w, h));
    PNG.bitblt(content, out, 0, 0, w, h, Math.floor((side-w)/2), Math.floor((side-h)/2));
    if (!standardFrame(out)) throw Error('请检查图标的透明背景和主体边缘，再重新选择');
    return PNG.sync.write(out);
  }
  return {master:fit(640),small:fit(256)};
}

export function createMatch({db, readThemes = () => db.prepare('SELECT * FROM themes ORDER BY id DESC').all(), generate, sheets, storeFile, themeFiles, compose, smallFor, nas, resolveItem, originalCoverage}) {
  // Keep this queue separate from the whole-theme drafts, which are keyed by
  // item rather than by theme. A reference stays private to the pending job.
  db.exec(`CREATE TABLE IF NOT EXISTS match_jobs(
    ticket TEXT PRIMARY KEY, created INTEGER, name TEXT, description TEXT,
    reference BLOB, mime TEXT, plan TEXT NOT NULL
  )`);
  const running = new Map();
  const read = ticket => db.prepare('SELECT * FROM match_jobs WHERE ticket=? AND created>?').get(ticket, Date.now()-week);
  const discard = ticket => db.prepare('DELETE FROM match_jobs WHERE ticket=?').run(ticket);
  function release(file) {
    if (!file || db.prepare('SELECT 1 FROM themes WHERE instr(editor,?) LIMIT 1').get(file)) return;
    try { sheets.remove(file); } catch { /* An unavailable cache cannot undo a successful save. */ }
  }
  function purge() {
    for (const row of db.prepare('DELETE FROM match_jobs WHERE created<=? RETURNING plan').all(Date.now()-week)) {
      for (const task of JSON.parse(row.plan)) release(task.file);
    }
  }
  purge();
  function load(ticket) {
    const job = typeof ticket === 'string' && read(ticket);
    if (!job) throw Error('本次匹配已结束或过期，请重新开始');
    job.plan = JSON.parse(job.plan);
    return job;
  }
  // A retry uses only this ticket's original logo and description. SQLite
  // returns a Uint8Array, whereas pngjs needs a Buffer to sample the palette.
  function retryReference(job, task, mode, purpose) {
    if (mode==='palette') job.colors ??= palette(Buffer.from(job.reference));
    setReference(task,mode,purpose,job.colors);
  }
  // Older candidates keep their exact prompt. A prompt upgrade must be
  // confirmed against the same file and style, even with a manual mode.
  function revision(task, theme, job) {
    if (!task.file || !theme?.style?.trim() || theme.name!==task.title) return;
    const prompt = compose(theme.style);
    const next = {...task,style:theme.style,prompt};
    if (task.mode && job.plan[0].logo) {
      const {legacy,purpose} = referenceText(job.plan[0].logo.key,job.description);
      const wasDefault = task.mode===logoMode(task.prompt);
      const savedPalette = legacy && task.mode==='palette' && theme.style.includes('小徽记');
      const mode = !task.manualMode && task.mode!=='off' && (wasDefault || savedPalette) ? logoMode(theme.style) : task.mode;
      retryReference(job,next,mode,purpose);
    }
    if (prompt===task.prompt && task.mode===next.mode && task.direction===next.direction &&
        (task.functionText || job.description)===(next.functionText || job.description)) return;
    const id = createHash('sha256').update(JSON.stringify([task.file,prompt,next.mode,next.direction,next.functionText])).digest('hex');
    return {id, next};
  }
  const summary = (job, themes) => {
    const {ticket, name, description, mime, plan} = job;
    const logo = plan[0]?.logo;
    return {
      ticket, name, description:logo ? referenceText(logo.key,description).text : description, hasReference:!!mime,
      ...(logo && {logo}),
      plan:plan.map(task => {
        const {theme, title, file, mode} = task;
        const change = revision(task, themes?.find(t=>t.id===theme), job);
        return {theme, title, file, ...(mode && {mode}), ...(change && {refresh:{id:change.id,mode:change.next.mode}})};
      })
    };
  };

  function itemFor(name) {
    const item = resolveItem?.(name);
    if (item) return item;
    const found = db.prepare('SELECT * FROM items').all().filter(i => normalize(i.title) === normalize(name));
    if (found.length > 1) throw Error('目录里有多个同名应用，请先区分名称');
    return found[0];
  }

  function target(id, item, previous) {
    const theme = Number.isSafeInteger(id) && db.prepare('SELECT * FROM themes WHERE id=?').get(id);
    if (!theme) throw Error('主题已删除，请重新选择');
    const editor = JSON.parse(theme.editor || '{}'), icons = JSON.parse(theme.icons);
    if (item && Object.hasOwn(icons, item.id)) throw Error('「'+theme.name+'」已包含此图标');
    if (!editor.style?.trim()) throw Error('请先编辑「'+theme.name+'」并保存主题提示词');
    if (previous && (theme.name !== previous.title || editor.style !== previous.style)) {
      throw Error('「'+previous.title+'」已修改，请按新提示词重新生成');
    }
    return {theme, icons, editor};
  }

  async function make(job, task, signal, refreshId, mode) {
    if (refreshId !== undefined) {
      const {theme,editor} = target(task.theme, itemFor(job.name));
      const refresh = revision(task,{name:theme.name,style:editor.style},job);
      if (!refresh || refresh.id!==refreshId) throw Error('主题或候选已更新，请刷新后重试');
      task = refresh.next;
    }
    if (mode !== undefined) {
      const logo = job.plan[0].logo;
      if (nas || !logo || !task.mode || !job.reference) throw Error('仅使用参考库 Logo 的任务可以切换参考方式');
      task = {...task,manualMode:true};
      retryReference(job,task,mode,referenceText(logo.key,job.description).purpose);
    }
    target(task.theme, itemFor(job.name), task);
    const sendImage = !['palette','off'].includes(task.mode);
    const ref = sendImage && job.reference ? {bytes:Buffer.from(job.reference), mime:job.mime} : null;
    const result = await generate(job.name, task.functionText || job.description, task.prompt, signal, ref, task.direction);
    if (signal.aborted) throw Error('已停止匹配');
    const bytes = Buffer.from(result.sheet?.split(',')[1] || '', 'base64');
    checkSheet(bytes);
    // Re-read after the API call so parallel completions never erase one another.
    const {plan} = load(job.ticket);
    const current = plan.find(p => p.theme === task.theme);
    target(task.theme, itemFor(job.name), task);
    if (!current || current.file!==task.file) throw Error('候选已更新，请刷新后重试');
    const previous = current.file;
    Object.assign(current,task,{file:key()});
    try {
      sheets.save(current.file, bytes);
      db.prepare('UPDATE match_jobs SET plan=? WHERE ticket=?').run(JSON.stringify(plan), job.ticket);
    } catch (error) {
      release(current.file);
      throw error;
    }
    release(previous);
    return {file:current.file,...(current.mode && {mode:current.mode})};
  }

  function save(job, choices) {
    if (!Array.isArray(choices) || !choices.length || choices.length > job.plan.length ||
        new Set(choices.map(c => c?.theme)).size !== choices.length) throw Error('每套主题请选择一个候选');
    const original = [];
    let item;
    const results = [];
    db.exec('BEGIN IMMEDIATE');
    try {
      const existing = itemFor(job.name);
      const updates = choices.map(choice => {
        const task = job.plan.find(p => p.theme === choice?.theme);
        if (!task?.file || choice.file !== task.file || ![0,1,2].includes(choice.index)) throw Error('候选图与当前主题不匹配');
        return {...target(task.theme, existing, task), task, index:choice.index};
      });
      item = existing?.id;
      for (const {theme, editor, icons, task, index} of updates) {
        // Only the authenticated candidate number crosses the trust boundary.
        const source = sheets.choice(task.file, index);
        if (source.readUInt32BE(16)!==source.readUInt32BE(20)) throw Error('候选图尺寸不匹配，请重新生成');
        const images = prepareIcon(source);
        const master = storeFile(images.master, 'image/png'), small = storeFile(images.small, 'image/png');
        db.prepare('INSERT OR REPLACE INTO shape_icons VALUES(?,?)').run(master, master);
        db.prepare('INSERT OR REPLACE INTO shape_smalls VALUES(?,?)').run(master, small);
        db.prepare('INSERT OR IGNORE INTO icon_masters VALUES(?,?)').run(small, master);
        if (item === undefined) {
          const ref = nas ? job.name+'.png' : 'custom:'+randomUUID();
          item = Number(db.prepare('INSERT INTO items(title,ref,image) VALUES(?,?,?)').run(job.name, ref, small).lastInsertRowid);
        }
        icons[item] = master;
        editor.details ??= {};
        editor.details[item] = {description:job.description, file:task.file};
        const next = {...theme, icons:JSON.stringify(icons), editor:JSON.stringify(editor)};
        db.prepare('UPDATE themes SET icons=?,editor=? WHERE id=?').run(next.icons, next.editor, theme.id);
        original.push(theme);
        themeFiles(next);
        results.push({theme:theme.id, name:theme.name, count:Object.keys(icons).length, image:small});
      }
      db.prepare('INSERT OR IGNORE INTO descriptions(item,value) VALUES(?,?)').run(item, job.description);
      discard(job.ticket);
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      // The exported folders are a derived cache. Restore their indexes too.
      for (const theme of original) {
        try { themeFiles(theme); } catch { /* The next folders call can rebuild this index. */ }
      }
      throw error;
    }
    for (const task of job.plan) {
      if (!choices.some(c => c.theme === task.theme)) release(task.file);
    }
    return {item, results};
  }

  return async function match(op, data = {}) {
    if (op === 'matchList') {
      purge();
      const originals = !nas && originalCoverage?.();
      const themes = readThemes().map(row => {
        const icons = JSON.parse(row.icons);
        return {
          id:row.id, name:row.name, ...(!nas && {logoMode:logoMode(JSON.parse(row.editor || '{}').style || '')}),
          style:JSON.parse(row.editor || '{}').style || '',
          ...(originals?.theme===row.id && {coverageKeys:originals.keys}),
          items:Object.keys(icons).map(Number),
          preview:Object.values(icons).slice(0, 3).map(id => smallFor(id) || id)
        };
      });
      const items = db.prepare('SELECT id,title FROM items ORDER BY id').all();
      let suggestions;
      if (!nas && resolveItem) {
        const registry=keywords();
        suggestions=matchSuggestions(registry).map(app=>({...app,logo:logoInfo(app.key)}));
        const byId = new Map(items.map(item => [item.id, item]));
        for (const {title, aliases} of registry.values()) {
          const item = byId.get(resolveItem(title)?.id);
          if (item) item.aliases = [title, ...aliases];
        }
      }
      const job = typeof data.ticket === 'string' && read(data.ticket);
      return {themes, items, suggestions, job:job ? summary({...job, plan:JSON.parse(job.plan)}, themes) : null};
    }
    if (op === 'matchStart') {
      purge();
      const name = required(data.name, 80, '图标名称');
      let description = required(data.description, 300, '图标功能');
      if (/[\x00-\x1f/\\]/.test(name)) throw Error('图标名称不能含路径分隔符或控制字符');
      if (!Array.isArray(data.themes) || !data.themes.length || new Set(data.themes).size !== data.themes.length) {
        throw Error('请选择要补充的主题，每套只选一次');
      }
      const item = itemFor(name);
      const plan = data.themes.map(id => {
        const {theme, editor} = target(id, item);
        return {theme:id, title:theme.name, style:editor.style, prompt:compose(editor.style)};
      });
      let ref = referenceImage(data.reference);
      if (data.logo != null) {
        if (nas || ref) throw Error('请选择一种 SunPanel 参考图');
        const {key:appKey,sha256} = data.logo;
        const bytes = logoBytes(appKey,sha256);
        if (!bytes) throw Error('参考 Logo 已更新或不可用，请刷新后重新选择');
        // Freeze the previewed bytes with this ticket, including across upgrades.
        ref = await pngPicture({bytes,mime:'image/'+logoFormat(appKey)});
        plan[0].logo = {key:appKey,sha256};
        const {text,purpose} = referenceText(appKey,description);
        description = text;
        let colors;
        for (const task of plan) {
          const mode = data.logoModes?.[task.theme] ?? logoMode(task.style);
          if (mode==='palette') colors ??= palette(ref.bytes);
          setReference(task,mode,purpose,colors);
        }
      }
      const ticket = key();
      db.prepare('INSERT INTO match_jobs VALUES(?,?,?,?,?,?,?)').run(
        ticket, Date.now(), name, description, ref?.bytes ?? null, ref?.mime ?? null, JSON.stringify(plan)
      );
      return summary({ticket, name, description, mime:ref?.mime, plan});
    }
    // A second tab may already have completed or discarded this job.
    if (op === 'matchDiscard' && typeof data.ticket === 'string' && !read(data.ticket)) return {};
    const job = load(data.ticket);
    if (op === 'matchGenerate') {
      const task = job.plan.find(p => p.theme === data.theme);
      if (!task) throw Error('未选择此主题');
      const {refreshId,logoMode:mode} = data;
      if ((data.replace ?? null) !== (task.file ?? null)) {
        if (!task.file || refreshId!==undefined || (mode!==undefined && mode!==task.mode)) throw Error('候选已更新，请刷新后重试');
        return {file:task.file,...(task.mode && {mode:task.mode})};
      }
      const id = job.ticket+':'+task.theme;
      if (!running.has(id)) {
        const controller = new AbortController();
        const promise = make(job, task, controller.signal, refreshId, mode).finally(() => running.delete(id));
        running.set(id, {controller, promise, refreshId, mode});
      }
      const active = running.get(id);
      if (active.refreshId!==refreshId || active.mode!==mode) throw Error('这套主题正在生成，请稍后刷新');
      return active.promise;
    }
    if (op === 'matchDiscard') {
      for (const task of job.plan) running.get(job.ticket+':'+task.theme)?.controller.abort();
      discard(job.ticket);
      for (const task of job.plan) release(task.file);
      return {};
    }
    if (op === 'matchSave') {
      if (job.plan.some(t => running.has(job.ticket+':'+t.theme))) throw Error('请等待本次生成完成');
      if (job.plan[0].logo) job.description = referenceText(job.plan[0].logo.key,job.description).text;
      return save(job, data.choices);
    }
    throw Error('匹配操作无效');
  };
}
