'use strict';

// Each platform keeps its own DOM while navigating. The ticket allows a
// refresh to recover candidates without sending the image request again.
const matchPages = new Map();

async function openMatchPage(scope, prefill = {}) {
  const host = page('图标生成', 'sunpanel');
  if (!matchPages.has(scope)) matchPages.set(scope, createMatchPage(scope));
  const workspace = matchPages.get(scope);
  host.append(workspace.root);
  await workspace.open(prefill);
}

function createMatchPage(scope) {
  const root = el('section', undefined, 'panel match-workspace');
  const call = (op, data) => request('/'+scope+'/match'+op, data);
  const storageKey = 'studio-match-'+scope;
  const message = el('output', undefined, 'match-message');
  message.setAttribute('role', 'status');
  function notify(text = '', error = false) {
    message.textContent = text;
    message.classList.toggle('match-error', error);
  }
  function readCache() {
    try { return JSON.parse(sessionStorage.getItem(storageKey)) || {}; } catch { return {}; }
  }
  function persist() {
    try {
      if (!job) sessionStorage.removeItem(storageKey);
      else sessionStorage.setItem(storageKey, JSON.stringify({
        ticket:job.ticket,
        choices:job.plan.map(({theme, file, index, skip, nextMode}) => ({theme, file, index, skip, nextMode}))
      }));
    } catch { /* Restricted browser storage still supports in-page navigation. */ }
  }
  function image(id) {
    const img = el('img');
    img.src = '/'+scope+'-asset/'+id;
    img.alt = '';
    img.loading = 'lazy';
    return img;
  }
  function field(label, control, placeholder, limit) {
    const wrapper = el('label', undefined, 'match-field');
    control.placeholder = placeholder;
    control.required = true;
    control.maxLength = limit;
    wrapper.append(el('span', label), control);
    return wrapper;
  }

  let job, reference, catalog, refreshId = 0, pending = false;
  const form = el('form', undefined, 'match-setup');
  const inputs = el('div', undefined, 'match-inputs');
  const title = el('input'), description = el('textarea');
  title.autocomplete = 'off';
  description.rows = 3;
  inputs.append(el('h2', '图标信息'),
    field('图标名称', title, '直接输入任意应用名称', 80),
    field('图标功能', description, '例如 自动备份手机照片，并按时间和地点整理相册', 300));

  const upload = el('input'), pick = button('选择图片', () => upload.click());
  const clear = button('移除', () => {
    resetFile();
    suppressed = byName.get(sameName(title.value))?.key;
    syncLogo();
  }, 'inline-link');
  const referenceRow = el('div', undefined, 'match-upload');
  const optional = el('div', undefined, 'match-field match-reference');
  const refHeading = el('div',undefined,'match-ref-head');
  const preview = el('div',undefined,'match-preview');
  const credit = el('div'), fileNote = el('small', undefined, 'muted');
  const automatic = el('input'), autoLabel = el('label','自动匹配 Logo');
  const browseLogos = button('Logo 参考库', showLogos);
  const restore = button('用推荐 Logo', () => {
    const app = byName.get(sameName(title.value));
    if (app?.logo) setLogo(app, true);
  }, 'inline-link');
  upload.type = 'file';
  upload.accept = 'image/png,image/jpeg,image/webp';
  upload.hidden = preview.hidden = restore.hidden = true;
  preview.setAttribute('aria-live','polite');
  refHeading.append(el('span','参考图（可选）'));
  referenceRow.append(upload,pick);
  if (scope === 'sun') {
    automatic.type = 'checkbox';
    automatic.checked = true;
    try { automatic.checked = localStorage.getItem('studio-auto-logo') !== 'off'; } catch {}
    autoLabel.prepend(automatic);
    refHeading.append(autoLabel);
    referenceRow.prepend(browseLogos);
    referenceRow.append(restore);
    automatic.onchange = () => {
      try { localStorage.setItem('studio-auto-logo',automatic.checked?'on':'off'); } catch {}
      suppressed = null;
      syncLogo();
    };
  }
  optional.append(refHeading,preview,referenceRow,fileNote);
  inputs.append(optional);

  let selectedLogo, manualLogo = false, suppressed, logoLoading = false, previewId = 0;
  const logoUrl = app => '/logo/'+app.key+'/'+app.logo.sha256+'.png';
  function resetFile() {
    ++previewId;
    reference = selectedLogo = suppressed = null;
    manualLogo = logoLoading = false;
    upload.value = '';
    preview.replaceChildren();
    preview.hidden = true;
    pick.textContent = '选择图片';
  }
  function updateNote() {
    const app = byName.get(sameName(title.value));
    restore.hidden = !app?.logo || app.key === selectedLogo?.key;
    fileNote.textContent = selectedLogo ? '可为每套主题调整参考方式。仅取配色或不用 Logo 时，不发送原图。'
      : scope==='sun' && automatic.checked && title.value.trim() && !app?.logo && !reference
        ? '未匹配到 Logo。可从库中选择、上传图片或直接按文字生成。'
        : 'PNG、JPEG 或 WebP，最大 4 MB';
  }
  function setLogo(app, manual) {
    resetFile();
    selectedLogo = app;
    manualLogo = manual;
    logoLoading = true;
    const id = previewId;
    const thumb = el('img'), source = el('a');
    thumb.alt = app.title+' Logo';
    source.textContent = (app.logo.official?'官方来源':'社区收录')+' · '+app.logo.source+' ↗';
    source.href = app.logo.page;
    source.target = '_blank';
    source.rel = 'noopener noreferrer';
    credit.replaceChildren(el('strong',app.title),source);
    preview.replaceChildren(thumb,credit,clear);
    preview.hidden = false;
    thumb.onload = () => {
      if (id !== previewId) return;
      logoLoading = false;
      refreshSelection();
    };
    thumb.onerror = () => {
      if (id !== previewId) return;
      resetFile();
      suppressed = byName.get(sameName(title.value))?.key;
      updateNote();
      notify('Logo 加载失败。可重新选择、上传图片或按文字生成。',true);
      refreshSelection();
    };
    thumb.src = logoUrl(app);
    updateNote();
    refreshSelection();
  }
  function syncLogo() {
    const app = byName.get(sameName(title.value));
    if (suppressed && app && app.key !== suppressed) suppressed = null;
    if (!reference && !manualLogo) {
      const target = automatic.checked && app?.logo && app.key!==suppressed ? app : null;
      if (target && target.key !== selectedLogo?.key) setLogo(target,false);
      else if (!target && selectedLogo) resetFile();
    }
    updateNote();
    refreshSelection();
  }
  function showLogos() {
    const content = dialog('Logo 参考库');
    const search = el('input'), filter = el('select');
    const tools = el('div',undefined,'match-logo-tools'), count = el('small',undefined,'muted');
    const grid = el('div',undefined,'match-logo-grid sunny-scroll-area');
    const logos = suggestions.filter(app=>app.logo);
    search.type = 'search';
    search.placeholder = '搜索名称或别名';
    search.setAttribute('aria-label','搜索 Logo');
    filter.setAttribute('aria-label','Logo 来源');
    for (const [label,value] of [['全部来源',''],['官方来源','official'],['社区收录','community']]) filter.add(new Option(label,value));
    count.setAttribute('role','status');
    tools.append(search,filter);
    content.append(tools,count,grid);
    function render() {
      const query = sameName(search.value);
      const shown = logos.filter(a=>(!filter.value || a.logo.official===(filter.value==='official')) &&
        a.names.some(n=>n.includes(query)));
      const fill = !title.value.trim();
      count.textContent = '共 '+shown.length+' 枚 · '+(fill?'选择后填入应用和参考图':'选择后只替换参考图');
      grid.replaceChildren();
      for (const app of shown) {
        const item = button('', () => {
          if (fill) {
            title.value = app.title;
            syncDescription();
          }
          setLogo(app,true);
          notify();
          $('sheet').close();
        },'match-logo-item');
        const img = el('img');
        img.loading = 'lazy';
        img.alt = '';
        img.src = logoUrl(app);
        item.setAttribute('aria-label','使用 '+app.title+' Logo');
        item.setAttribute('aria-pressed',String(app.key===selectedLogo?.key));
        item.append(img,el('strong',app.title),el('small',app.logo.official?'官方来源':'社区收录','muted'));
        grid.append(item);
      }
      if (!shown.length) grid.append(el('p','没有找到匹配的 Logo，可更换关键词或手动上传。','muted'));
      grid.scrollTop = 0;
    }
    search.oninput = filter.onchange = render;
    render();
    search.focus();
  }
  upload.onchange = async () => {
    const file = upload.files[0];
    if (!file) return;
    pending = true;
    form.inert = true;
    refreshSelection();
    try {
      if (!['image/png','image/jpeg','image/webp'].includes(file.type) || file.size > 4 * 1024 * 1024) {
        throw Error('请选择不超过 4 MB 的 PNG、JPEG 或 WebP 图片');
      }
      const data = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onerror = () => reject(Error('读取图片失败'));
        reader.onload = () => resolve(reader.result);
        reader.readAsDataURL(file);
      });
      const probe = new Image();
      probe.src = data;
      probe.alt = '参考图预览';
      await probe.decode().catch(() => { throw Error('无法识别这张图片，请重新选择'); });
      resetFile();
      reference = data;
      credit.replaceChildren(el('strong',file.name),el('small','手动上传','muted'));
      preview.replaceChildren(probe,credit,clear);
      preview.hidden = false;
      pick.textContent = '更换图片';
      updateNote();
      notify();
    } catch (error) {
      upload.value = '';
      notify(error.message, true);
    } finally {
      pending = form.inert = false;
      refreshSelection();
    }
  };

  const strategies = {shape:'保留轮廓',motif:'提取局部',accent:'物件点缀',palette:'仅取配色',off:'不用 Logo'};
  function strategySelect(name,value) {
    const mode = el('select');
    mode.setAttribute('aria-label',name+' 参考方式');
    for (const [key,label] of Object.entries(strategies)) mode.add(new Option(label,key));
    mode.value = value;
    return mode;
  }
  const modes = new Map();
  const targets = el('div', undefined, 'match-targets'), heading = el('header');
  const all = button('全选', () => {
    const enabled = rows.filter(row => !row.check.disabled);
    const select = !enabled.every(row => row.check.checked);
    for (const row of enabled) row.wanted = select;
    refreshSelection();
  }, 'inline-link');
  const list = el('div', undefined, 'match-list sunny-scroll-area');
  const hint = el('p', undefined, 'muted');
  heading.append(el('h2', '选择主题'), all);
  targets.append(heading, hint, list);
  const footer = el('footer', undefined, 'match-actions'), total = el('span', undefined, 'muted');
  const start = el('button', '生成候选', 'btn primary');
  start.type = 'submit';
  footer.append(total, start);
  form.append(inputs, targets, footer);
  let rows = [];

  function sameName(text) {
    const value = text.normalize('NFKC').trim().toLowerCase();
    return scope === 'nas' ? value : value.replace(/[\s._·‐‑–—-]/gu, '');
  }
  function refreshSelection() {
    const name = sameName(title.value);
    const matches = name ? catalog.items.filter(i => [i.title,...(i.aliases || [])].some(text => sameName(text) === name)) : [];
    let available = 0, selected = 0;
    for (const {check, summary, theme, wanted, mode} of rows) {
      const reason = !theme.style.trim() ? '请先编辑主题并保存提示词'
        : matches.length > 1 ? '请先区分同名应用'
        : theme.items.includes(matches[0]?.id) ? '已包含此图标' : '';
      mode.hidden = !selectedLogo || !!reason;
      mode.disabled = pending || mode.hidden;
      check.checked = !reason && wanted;
      check.disabled = !!reason || pending;
      summary.textContent = reason || theme.items.length+' 个图标';
      if (!reason) available++;
      if (check.checked) selected++;
    }
    all.disabled = pending || !available;
    all.textContent = selected && selected === available ? '取消全选' : '全选';
    start.disabled = pending || logoLoading || !selected;
    total.textContent = selected ? `已选 ${selected} 套主题，共 ${selected*3} 个候选` : '请选择要补充图标的主题';
    hint.textContent = available ? '沿用各主题的提示词，每套生成 3 个候选。' : '当前没有可补充的主题。';
  }
  // Recommendations describe applications. They never create placeholder icons
  // or change the contents of a theme until a candidate has been saved.
  const suggest = el('div', undefined, 'match-suggest');
  const custom = button('自定义图标', () => {
    if ((reference || manualLogo || (description.value && description.value !== suggestedText)) &&
        !confirm('清空当前表单，开始自定义新图标？')) return;
    title.value = description.value = suggestedText = '';
    resetFile();
    syncLogo();
    notify();
    title.focus();
  });
  const browse = button('补图清单', showSuggestions);
  const advance = button('', () => useSuggestion(nextSuggestion), 'inline-link');
  const progress = el('small', undefined, 'muted');
  let suggestions = [], nextSuggestion, suggestedText = '';
  const byName = new Map();
  if (scope === 'sun') {
    suggest.append(custom,browse,advance,progress);
    inputs.firstElementChild.after(suggest);
  }
  function syncDescription() {
    const found = byName.get(sameName(title.value));
    if (!description.value || description.value === suggestedText) {
      suggestedText = found?.description || '';
      description.value = suggestedText;
    }
  }
  function prepareSuggestions() {
    if (scope !== 'sun') return;
    byName.clear();
    const themes = catalog.themes.filter(t => t.style.trim());
    suggestions = (catalog.suggestions || []).map(app => {
      const names = [app.title,app.key,...app.aliases].map(sameName);
      const item = catalog.items.find(i => [i.title,...(i.aliases || [])].some(s => names.includes(sameName(s))));
      const missing = themes.filter(t => (!t.coverageKeys || t.coverageKeys.includes(app.key)) && !t.items.includes(item?.id)).length;
      const row = {...app, missing, names};
      for (const name of names) byName.set(name,row);
      return row;
    });
    const gaps = suggestions.filter(a=>a.missing);
    nextSuggestion = gaps[0];
    suggest.hidden = !suggestions.length || !themes.length;
    progress.textContent = '覆盖 '+(suggestions.length-gaps.length)+' / '+suggestions.length+' 项 · '+themes.length+' 套主题';
    advance.hidden = !nextSuggestion;
    if (nextSuggestion) advance.textContent = '填入 '+nextSuggestion.title;
  }
  function useSuggestion(app) {
    if (!app || pending) return;
    const same = byName.get(sameName(title.value)) === app;
    if ((!same && (reference || manualLogo) || description.value && description.value !== suggestedText && description.value !== app.description)
        && !confirm('使用清单中的名称和说明？切换应用会移除已选的参考图。')) return;
    if (!same) resetFile();
    title.value = app.title;
    description.value = suggestedText = app.description;
    syncLogo();
    notify();
    if ($('sheet').open) $('sheet').close();
    description.focus({preventScroll:true});
  }
  function showSuggestions() {
    const content = dialog('补图清单');
    const filters = el('div', undefined, 'match-filters');
    const search = el('input'), batch = el('select'), status = el('select');
    search.type = 'search';
    search.placeholder = '搜索应用、别名、功能或分类';
    search.setAttribute('aria-label',search.placeholder);
    batch.setAttribute('aria-label','补图批次');
    status.setAttribute('aria-label','覆盖情况');
    for (const [value,name] of [['','全部批次'],['required','投稿必备'],['1','第一批'],['2','第二批'],['3','第三批'],['4','第四批'],['0','原有图标']]) {
      batch.add(new Option(name,value));
    }
    status.add(new Option('待补','missing'));
    status.add(new Option('全部','all'));
    status.add(new Option('已齐全','done'));
    if (!nextSuggestion) status.value = 'all';
    const count = el('small', undefined, 'muted'), choices = el('div', undefined, 'match-recipes sunny-scroll-area');
    count.setAttribute('role','status');
    filters.append(search,batch,status);
    content.append(filters,count,choices);
    function filter() {
      const q = sameName(search.value);
      const shown = suggestions.filter(app =>
        (batch.value === 'required' ? app.required : !batch.value || app.batch === Number(batch.value)) &&
        (status.value === 'all' || Boolean(app.missing) === (status.value === 'missing')) &&
        (!q || app.names.some(n=>n.includes(q)) || app.tags?.some(tag=>sameName(tag).includes(q)) ||
          sameName(app.description+app.category).includes(q)));
      const required = suggestions.filter(app=>app.required);
      count.textContent = '共 '+shown.length+' 项 · 投稿必备已齐全 '+
        required.filter(app=>!app.missing).length+' / '+required.length;
      choices.replaceChildren();
      for (const app of shown) {
        const pick = button('', () => useSuggestion(app), 'match-recipe');
        pick.setAttribute('aria-label','填入图标 '+app.title);
        pick.append(el('strong',app.title),
          el('small',(app.required?'必备 · ':'')+(app.missing ? '缺 '+app.missing+' 套' : '已齐全')),
          el('span',app.description));
        choices.append(pick);
      }
      if (!shown.length) choices.append(el('p','没有符合条件的图标，请更换关键词或筛选范围。','muted'));
      choices.scrollTop = 0;
    }
    search.oninput = batch.onchange = status.onchange = filter;
    filter();
    search.focus();
  }
  title.oninput = () => { syncDescription(); syncLogo(); };
  function setup(prefill = {}) {
    const selected = new Set(rows.filter(r => r.wanted).map(r => r.theme.id));
    const first = !rows.length;
    const requested = prefill.themes?.map(Number) || (prefill.theme ? [Number(prefill.theme)] : null);
    if (prefill.name && prefill.name !== title.value) {
      title.value = prefill.name;
      description.value = prefill.description || '';
      resetFile();
    } else if (prefill.description) description.value = prefill.description;
    prepareSuggestions();
    syncDescription();
    if (!catalog.themes.length) {
      const blank = el('div', undefined, 'blank');
      blank.append(el('h2', '还没有可匹配的主题'), el('p', '先生成并保存整套主题，再来补充新图标。'),
        button('查看我的主题', () => $('gallery').click()));
      root.replaceChildren(blank);
      return;
    }
    root.replaceChildren(form, message);
    list.replaceChildren();
    rows = catalog.themes.map(theme => {
      const row = el('div', undefined, 'match-option'), check = el('input'), text = el('span');
      const choice = el('label',undefined,'match-theme');
      const mode = strategySelect(theme.name,modes.get(theme.id) || theme.logoMode || 'motif');
      mode.onchange = () => {
        modes.set(theme.id,mode.value);
        entry.wanted = true;
        refreshSelection();
      };
      check.type = 'checkbox';
      check.setAttribute('aria-label', theme.name);
      const summary = el('small', undefined, 'muted');
      const entry = {check, theme, summary, mode, wanted:requested ? requested.includes(theme.id) : selected.has(theme.id)};
      check.onchange = () => { entry.wanted = check.checked; refreshSelection(); };
      text.append(el('strong', theme.name), summary);
      choice.title = theme.style;
      choice.append(check, text, ...theme.preview.map(image));
      row.append(choice,mode);
      list.append(row);
      return entry;
    });
    syncLogo();
    if (first && !requested) {
      const row = rows.find(r => !r.check.disabled);
      if (row) row.wanted = true;
      refreshSelection();
    }
  }

  const results = el('div', undefined, 'match-results'), summary = el('header');
  const resultName = el('h2'), details = el('p', undefined, 'muted'), caption = el('div');
  caption.append(resultName, details);
  const back = button('返回修改', async () => {
    if (!confirm('结束本次匹配并返回修改？尚未保存的候选将不再显示。')) return;
    back.disabled = true;
    try {
      await call('Discard', {ticket:job.ticket});
      const previous = job;
      for (const task of previous.plan) if (task.mode) modes.set(task.theme,task.nextMode || task.refresh?.mode || task.mode);
      job = null;
      persist();
      notify();
      setup();
      if (previous.logo) {
        const app = suggestions.find(a=>a.key===previous.logo.key && a.logo?.sha256===previous.logo.sha256);
        if (app) setLogo(app,true);
      } else if (!reference) {
        resetFile();
        suppressed = byName.get(sameName(title.value))?.key;
        syncLogo();
        if (previous.hasReference) notify('请重新选择之前上传的参考图。');
      }
    } catch (error) { notify(error.message, true); }
    finally { back.disabled = false; }
  });
  summary.append(caption, back);
  const resultRows = el('div'), actions = el('footer', undefined, 'match-actions');
  const selectedCount = el('span', undefined, 'muted');
  selectedCount.setAttribute('role', 'status');
  const save = button('添加到主题', saveChoices, 'btn primary');
  actions.append(selectedCount, save);
  results.append(summary, resultRows, actions);
  function selectionStatus() {
    const active = job.plan.filter(t => !t.skip);
    const picked = active.filter(t => t.index !== undefined);
    const remaining = job.plan.filter(t => t.busy || t.queued).length;
    selectedCount.textContent = (remaining ? `正在生成 ${remaining} 套 · ` : '')+`已选择 ${picked.length} / ${active.length} 套`;
    save.disabled = !!remaining || !active.length || picked.length !== active.length;
    save.textContent = active.length ? '添加到 '+active.length+' 套主题' : '添加到主题';
  }
  function paintTask(task) {
    const {row, theme, title} = task;
    const label = el('label'), use = el('input');
    use.type = 'checkbox';
    use.checked = !task.skip;
    use.onchange = () => {
      task.skip = !use.checked;
      row.classList.toggle('match-skipped', task.skip);
      selectionStatus();
      persist();
    };
    row.classList.toggle('match-skipped', !!task.skip);
    const caption = el('span');
    caption.append(el('strong', title));
    label.append(use, caption);
    const picks = el('div', undefined, 'match-options');
    picks.setAttribute('role', 'group');
    picks.setAttribute('aria-label', title+' 的候选图标');
    const retry = button(task.busy ? '正在生成…' : task.refresh ? '按新提示词生成' : task.file ? '重新生成' : task.error ? '重试' : '继续生成', () => {
      if (task.refresh) {
        const mode = task.nextMode || task.refresh.mode;
        const reference = mode ? '，采用「'+strategies[mode]+'」' : '';
        const upload = mode ? (['palette','off'].includes(mode) ? '不会发送原 Logo。' : '将把参考 Logo 发送给图片服务。')
          : job.hasReference ? '将把原参考图发送给图片服务。' : '';
        if (!confirm('「'+title+'」将使用最新提示词'+reference+'。'+upload+
          '\n成功后只替换这套主题的 3 张候选，其他选择保留。继续生成吗？')) return;
      }
      runTask(task);
    });
    retry.disabled = !!(task.busy || task.queued);
    let controls = retry;
    if (job.logo && task.mode) {
      const fallback = task.refresh?.mode || task.mode;
      const select = strategySelect(title,task.nextMode || fallback);
      const changed = el('small','重做用','muted'), next = el('span');
      changed.append(next);
      if (task.file) {
        const current = el('small','当前候选 · ','muted');
        current.append(el('span',strategies[task.mode]));
        caption.append(current,changed);
      }
      function updateMode() {
        changed.hidden = select.value===task.mode;
        next.textContent = '「'+strategies[select.value]+'」';
        retry.classList.toggle('primary',!changed.hidden && !retry.disabled);
      }
      select.disabled = retry.disabled;
      select.onchange = () => {
        task.nextMode = select.value===fallback ? undefined : select.value;
        updateMode();
        persist();
      };
      updateMode();
      controls = el('div',undefined,'match-retry');
      controls.append(select,retry);
    }
    if (task.file) {
      for (let i = 0; i < 3; i++) {
        const option = button('', () => {
          task.index = i;
          task.skip = false;
          row.classList.remove('match-skipped');
          use.checked = true;
          for (const b of picks.children) b.setAttribute('aria-pressed', String(b === option));
          selectionStatus();
          persist();
        }, 'match-candidate');
        option.disabled = retry.disabled;
        option.setAttribute('aria-pressed', String(task.index === i));
        option.setAttribute('aria-label', title+' 候选 '+(i+1));
        const icon = el('img');
        icon.alt = '';
        icon.src = '/'+scope+'-draft/'+task.file;
        icon.style.objectPosition = ['left','center','right'][i];
        option.append(icon);
        picks.append(option);
      }
    } else if (task.busy || task.queued) {
      picks.append(el('span', task.busy ? '正在生成…' : '等待生成…', 'muted'));
    } else if (!task.error) picks.append(el('span', '上次请求未完成', 'muted'));
    row.replaceChildren(label, picks, controls);
    if (task.error) {
      const feedback = el('p', task.error, 'match-error');
      feedback.setAttribute('role', 'alert');
      if (task.error.includes('API Key')) {
        feedback.append(' ', button('配置图片服务', () => {
          settingsSection = 'image';
          $('preferences').click();
        }, 'inline-link'));
      }
      row.append(feedback);
    }
    row.dataset.theme = theme;
  }
  async function runTask(task) {
    const current = job;
    task.busy = true;
    task.queued = false;
    task.error = '';
    paintTask(task);
    selectionStatus();
    try {
      const response = await call('Generate', {ticket:current.ticket, theme:task.theme, replace:task.file,
        refreshId:task.refresh?.id, logoMode:task.nextMode});
      task.file = response.file;
      if (response.mode) task.mode = response.mode;
      delete task.nextMode;
      delete task.refresh;
      delete task.index;
    } catch (error) { task.error = error.message; }
    finally {
      task.busy = false;
      if (job === current) {
        persist();
        paintTask(task);
        selectionStatus();
      }
    }
  }
  function showTasks(fresh) {
    const current = job;
    resultName.textContent = job.name;
    const attached = suggestions.find(a=>a.key===job.logo?.key && a.logo?.sha256===job.logo.sha256);
    details.textContent = job.description + (attached ? ' · 参考 '+attached.title+' Logo' : job.hasReference ? ' · 已附参考图' : '');
    title.value = job.name;
    description.value = job.description;
    root.replaceChildren(results, message);
    resultRows.replaceChildren();
    for (const task of job.plan) {
      task.row = el('div', undefined, 'match-task');
      task.queued = fresh;
      paintTask(task);
      resultRows.append(task.row);
    }
    selectionStatus();
    notify('每套主题选一个图标。取消勾选可跳过该主题。'+
      (job.logo?'更改参考方式后，点击生成按钮只重做该套。仅取配色或不用 Logo 时不发送原图。':''));
    if (fresh) {
      if (root.isConnected) root.scrollIntoView({block:'start'});
      const queue = [...current.plan];
      async function worker() {
        while (current === job && queue.length) await runTask(queue.shift());
      }
      for (let i = 0; i < Math.min(3, current.plan.length); i++) void worker();
    }
  }
  async function saveChoices() {
    const choices = job.plan.filter(t => !t.skip).map(({theme, file, index}) => ({theme, file, index}));
    results.inert = true;
    save.disabled = true;
    notify('正在保存到主题…');
    try {
      const response = await call('Save', {ticket:job.ticket, choices});
      const done = el('div', undefined, 'match-done');
      done.append(el('h2', '已将「'+job.name+'」添加到 '+response.results.length+' 套主题'));
      for (const item of response.results) {
        const line = el('div');
        line.append(image(item.image), el('strong', item.name), el('span', item.count+' 个图标', 'muted'));
        done.append(line);
      }
      const commands = el('footer', undefined, 'match-actions');
      commands.append(button(scope==='sun'?'自定义图标':'继续匹配', () => open().then(()=>title.focus()).catch(fail)));
      if (suggestions.length) commands.append(button('下一项待补图标', () => open({next:true}).catch(fail), 'btn primary'));
      commands.append(button('查看我的主题', () => $('gallery').click(), suggestions.length ? 'mini-btn' : 'btn primary'));
      done.append(commands);
      root.replaceChildren(done);
      job = null;
      persist();
      title.value = description.value = '';
      resetFile();
      notify();
    } catch (error) {
      notify(error.message, true);
      selectionStatus();
    } finally { results.inert = false; }
  }
  form.onsubmit = async event => {
    event.preventDefault();
    if (pending || start.disabled) return;
    pending = true;
    form.inert = true;
    start.disabled = true;
    notify('正在准备生成…');
    try {
      const themes = rows.filter(r => r.check.checked).map(r => r.theme.id);
      const logo = selectedLogo ? {key:selectedLogo.key,sha256:selectedLogo.logo.sha256} : undefined;
      const logoModes = logo && Object.fromEntries(rows.filter(r=>r.check.checked).map(r=>[r.theme.id,r.mode.value]));
      job = await call('Start', {name:title.value, description:description.value, reference, logo, logoModes, themes});
      persist();
      showTasks(true);
    } catch (error) { notify(error.message, true); }
    finally { pending = form.inert = false; refreshSelection(); }
  };

  async function open(prefill = {}) {
    if (job || pending) return;
    const id = ++refreshId;
    const cached = readCache();
    root.replaceChildren(el('div', '正在读取主题…', 'blank'));
    try {
      const loading = await call('List', {ticket:cached.ticket});
      if (id !== refreshId) return;
      catalog = loading;
      notify();
      setup(prefill);
      if (prefill.next && !catalog.job) {
        if (nextSuggestion) useSuggestion(nextSuggestion);
        else notify('清单中的图标都已补齐。');
      }
      if (catalog.job) {
        job = catalog.job;
        for (const task of job.plan) {
          const found = Array.isArray(cached.choices) && cached.choices.find(c => c.theme === task.theme && c.file === task.file);
          if (found) {
            task.skip = found.skip;
            if (task.file && [0,1,2].includes(found.index)) task.index = found.index;
            if (job.logo && task.mode && typeof found.nextMode==='string' && Object.hasOwn(strategies,found.nextMode)) {
              task.nextMode = found.nextMode;
            }
          }
        }
        showTasks(false);
      } else if (cached.ticket) {
        persist();
        notify('上次匹配已保存、取消或过期，请开始新的匹配。');
      }
    } catch (error) {
      if (id !== refreshId) return;
      const blank = el('div', undefined, 'blank');
      blank.append(el('p', error.message), button('重新加载', () => open(prefill)));
      root.replaceChildren(blank);
    }
  }
  return {root, open};
}
