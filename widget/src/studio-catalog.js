import {onLibraryChange} from './default-library.js';
import {catalogAccess,onStudioChange,readCatalog,studioSettings} from './studio-writes.js';
import {editorItems,studioIdentifier,withAlternatives} from './private-theme.js';

// Merge only presentation. Keep the two source records and the user's
// explicit selection intact if Studio disconnects or the market updates.
export function distinctThemes(rows,active,detail,failed=()=>false){
  const groups=new Map();
  const score=t=>t.id===detail?6:t.id===active?5:t.remote&&!failed(t)?4:t.saved?3:t.installedRow?2:t.remote?1:4;
  for(const row of rows){
    const code=row.themeCode || ((row.entry || row.installedRow) && row.id);
    const key=/^sun-[a-f0-9]{24}$/.test(code)?code:row.id;
    const old=groups.get(key);
    if(!old || score(row)>score(old))groups.set(key,row);
  }
  return [...groups.values()];
}

// A Studio installation of a bundled theme occupies that theme's slot.
// A copy or a custom theme with the same display name has its own identity.
export function editorChoices(bundled,current,catalog) {
  const available=t=>!t.items || t.items.some(i=>!i.thumb);
  const options=catalog.filter(t=>!t.base || available(t));
  const covered=new Set(options.flatMap(t=>[t.id,t.base]));
  for(const theme of bundled)if(!covered.has(theme.id) && available(theme))options.push(theme);
  if(current && available(current)){
    const active=options.find(t=>t.id===current.id) || options.find(t=>t.base===current.id);
    return distinctThemes([active||current,...options.filter(t=>t!==active && t.id!==current.base)],current.id);
  }
  return distinctThemes(options);
}

export function findChoice(choices,id){
  if(!id)return;
  return choices.find(t=>t.id===id) || choices.find(t=>t.base===id);
}

function inventory(themes,pair,bundled) {
  const seen=new Set();
  return themes.map(({id,name,revision,base,themeCode})=>{
    if(!Number.isSafeInteger(id) || id<1 || seen.has(id) || typeof name!=='string' ||
      !name.trim() || name.length>80 || typeof revision!=='string' || !/^[a-f0-9]{64}$/.test(revision))throw Error();
    seen.add(id);
    const local=bundled.find(t=>t.id===base);
    return {id:studioIdentifier(pair.studio,pair.profile,id),remote:id,name,revision,
      themeCode:/^sun-[a-f0-9]{24}$/.test(themeCode)?themeCode:undefined,
      base:local?.id,items:local?.items||[]};
  });
}

// A partial Docker theme may never remove bundled projects. Preserve
// platform keys and alternatives, even after a theme has been renamed.
export function mergeProjects(base,remote){
  if(!base)return remote;
  const byKey=new Map(base.items.map(item=>[item.key,item]));
  for(const item of remote){
    const local=byKey.get(item.key);
    if(!local){byKey.set(item.key,item);continue}
    if(!item.revised && !local.thumb)continue;
    // Overlay only the primary drawing. Keep official search and alternate
    // metadata even when the full library arrives after the Studio response.
    byKey.set(item.key,{...item,aliases:[...new Set([...local.aliases||[],...item.aliases||[]])],
      alternatives:local.alternatives,previousAlternatives:local.previousAlternatives});
  }
  return [...byKey.values()];
}

// Include projects found only in other Docker themes. Carry the real owner
// into the form without changing a dashboard preference.
export function supplement(theme,catalog,bundledKeys){
  const seen=new Set(theme.items.map(item=>item.key)),extra=[];
  for(const t of catalog){
    if(!t.projects || t.id===theme.id)continue;
    for(const item of t.projects){
      if(seen.has(item.key) || bundledKeys.has(item.key))continue;
      seen.add(item.key);
      extra.push({...item,owner:t.id,ownerName:t.name});
    }
  }
  return extra.length?{...theme,items:theme.items.concat(extra)}:theme;
}

// Downloads are scoped to the visible picker. The SDK node authorizes
// reading the inventory only. It never stores or applies a dashboard theme.
export function watchCatalog(cache,bundled,registry,publish,report=()=>{},node,shelf=false) {
  const cacheKey='studio-shelf-v1';
  let files,known,bundledKeys;
  function indexLocal(){
    files=new Set(bundled.flatMap(t=>t.items.filter(i=>!i.thumb).map(item=>item.file)));
    known=[...files].map(file=>file.slice(6,-5));
    bundledKeys=new Set(bundled.flatMap(t=>t.items.filter(i=>!i.thumb).map(item=>item.key)));
  }
  indexLocal();
  const loading=new Map(),failed=new Set();
  let closed=false,pair,list=[],signature,stamp,poll,timer,preferred,scan=false,full=false;
  function stopLoading(){
    for(const job of loading.values())job.abort();
    loading.clear();
    failed.clear();
  }
  function clear(){
    stopLoading();
    list=[];
    signature=stamp=pair=undefined;
    report('unpaired');
    publish(list,true);
  }
  async function check(){
    if(closed || document.hidden || poll)return;
    const job=poll=new AbortController();
    let delay=3000;
    try{
      // Re-evaluate both the local preference and the shared reader after
      // every long poll. Two containers may have identical theme revisions.
      const account=await catalogAccess(cache,node);
      // The visible pairing frame is already probing a new address. Only
      // open a second, hidden shelf reader after this profile is verified.
      if(shelf && account && !account.grant && !(await studioSettings(cache)).status)return;
      if(job.signal.aborted)return;
      if(pair && (!account || pair.studio!==account.studio || pair.profile!==account.profile || pair.grant!==account.grant))clear();
      if(closed || job.signal.aborted)return;
      if(!account){report('unpaired');return}
      if(!pair){
        pair=account;
        report('checking');
      }
      // Cache only the account-scoped manifest. Never persist a shared
      // reader grant, and never use a cached catalog for a different pair.
      if(shelf && !signature && !list.length){
        try{
          const saved=await cache?.get(cacheKey);
          if(job.signal.aborted)return;
          if(saved?.studio===pair.studio && saved.profile===pair.profile && saved.shared===!!pair.grant){
            list=inventory(saved.themes,pair,bundled);
            publish(list);
          }
        }catch{ /* A stale SDK entry must not block the live request. */ }
      }
      const since=stamp;
      stamp=undefined; // After a timeout, ask for an immediate snapshot.
      const result=await readCatalog(cache,pair,{since},job.signal,node);
      if(job.signal.aborted)return;
      if(result?.unpaired){clear();if(result.changed && !closed)resume();return}
      if(!Array.isArray(result?.themes))throw Error();
      const next=JSON.stringify(result.themes);
      if(signature!==next){
        const updated=inventory(result.themes,pair,bundled);
        // Keep unrelated completed and in-flight themes. A superseded revision
        // cannot publish into a newer snapshot or overwrite a manual choice.
        list=updated.map(t=>{
          const old=list.find(r=>r.id===t.id && r.base===t.base && r.themeCode===t.themeCode);
          if(!old)return t;
          if(old.revision===t.revision && old.name===t.name)return old;
          // Only reuse validated bytes by hash, never the old key mapping.
          return {...t,pictures:old.pictures};
        });
        signature=next;
        if(shelf && cache){
          const {studio,profile}=pair;
          const themes=updated.map(({remote:id,name,revision,base,themeCode})=>({id,name,revision,base,themeCode}));
          void Promise.resolve().then(()=>cache.set(cacheKey,{studio,profile,shared:!!pair.grant,themes})).catch(()=>{});
        }
        for(const [theme,request] of loading)if(!list.includes(theme))request.abort();
      }
      if(typeof result.stamp==='string' && /^[a-f0-9]{24}$/.test(result.stamp)){
        stamp=result.stamp;
        delay=100; // Studio holds the next request until a save or timeout.
      }
      if(!shelf)failed.clear();
      report(pair.grant?'shared':pair.share?'localOnly':'ready');
      publish(list);
      pump();
    }catch{
      if(!job.signal.aborted)report('offline');
    }
    finally{
      if(poll===job){
        poll=undefined;
        if(!closed && !document.hidden && (pair || node))timer=setTimeout(check,pair?delay:8000);
      }
    }
  }
  // Only fetch standalone Studio cards near the visible part of the shelf.
  // Keep the same queue and revision checks as explicit selections.
  const nearby=new Set();
  function preview(entries){
    if(!shelf || closed)return;
    if(!entries){nearby.clear();return}
    for(const {target,isIntersecting} of entries){
      const id=target.dataset.theme;
      if(isIntersecting)nearby.add(id);
      else nearby.delete(id);
    }
    pump();
  }
  function pump(){
    if(closed || !pair || document.hidden)return;
    const first=preferred && list.find(t=>t.id===preferred || t.base===preferred);
    // Don't open an iframe for every theme at once on mobile.
    for(const theme of [first,...(scan?list:list.filter(t=>!t.base && nearby.has(t.id)))]){
      if(loading.size>=2)break;
      if(!theme || theme.ready || loading.has(theme) || failed.has(theme))continue;
      if(theme.indexed && !full && theme!==first)continue;
      start(theme);
    }
  }
  function start(theme){
    const job=new AbortController();
    loading.set(theme,job);
    job.done=load(theme,job);
    return job;
  }
  // One explicit click may bypass the two background downloads. Join an
  // existing transfer and never resolve a click against a newer revision.
  async function materialize(theme){
    if(closed || !pair || !list.includes(theme))return;
    if(theme.ready)return theme;
    failed.delete(theme);
    const job=loading.get(theme) || start(theme);
    await job.done;
    if(!closed && !job.signal.aborted){
      return list.find(t=>t.id===theme.id && t.revision===theme.revision && t.ready);
    }
  }
  function select(theme,previous){
    preferred=theme.id;
    pump();
    if(!theme.remote || theme.ready)return theme;
    const items=previous?.id===theme.id ? previous.items : theme.items;
    const note=failed.has(theme)
      ? (items.length?'工作室暂未更新，当前显示上次可用的图标。':'暂时无法读取工作室图标，正在重试。')
      : '正在同步工作室图标…';
    return {...theme,items,note};
  }
  function all(theme,query){
    scan=true;
    if(!theme)full=true;
    pump();
    if(!theme)return list;
    const view=supplement(theme,list,bundledKeys);
    // A standalone Studio theme can be sparse. Let an explicit search
    // reach defaults from other themes without changing the active theme.
    if(!query?.trim() || theme.base || !theme.remote && !theme.private)return view;
    const extra=new Map();
    const seen=new Set(view.items.map(item=>item.key));
    for(const t of bundled)for(const item of t.items){
      if(seen.has(item.key))continue;
      seen.add(item.key);
      extra.set(item.key,{...item,owner:t.id,ownerName:t.name});
    }
    return extra.size?{...view,items:[...view.items,...extra.values()]}:view;
  }
  async function load(theme,job){
    const {remote,revision,base}=theme;
    try{
      const reuse=new Map();
      for(const t of list)if(t.pictures)for(const [key,png] of t.pictures)reuse.set(key,png);
      const local=bundled.find(t=>t.id===base);
      // Searching for an extra icon should not fetch every standard PNG
      // of a large custom backup. Fetch that set only on explicit selection.
      const indexed=!shelf && !local && !full && preferred!==theme.id;
      const defaults=indexed?[...bundledKeys]:local?.items.filter(i=>!i.thumb).map(item=>item.key);
      // A paired custom selection must survive a cold start before the
      // independent cloud library has restored its own cached WebPs.
      const snapshotEligible=!local && !indexed && !pair.grant && (shelf || !scan);
      const available=snapshotEligible?[...reuse.keys()]:[...known,...reuse.keys()];
      const result=await readCatalog(cache,pair,{theme:remote,revision,defaults,known:available.slice(0,4096)},job.signal,node);
      if(job.signal.aborted)return;
      if(result?.unpaired){
        poll?.abort();
        clear();
        if(result.changed && !closed)resume();
        return;
      }
      if(result?.stale){
        failed.add(theme);
        resume();
        return;
      }
      if(!Array.isArray(result?.items) || result.items.length>512)throw Error();
      const pictures=new Map();
      const rows=result.items.map(({name,hash,src})=>{
        if(typeof hash!=='string' || !/^[a-f0-9]{64}$/.test(hash))throw Error();
        const file='icons/'+hash+'.webp';
        if(!snapshotEligible && files.has(file))return {name,src:file};
        const png=reuse.get(hash)||src;
        if(!png?.startsWith('data:image/png;base64,'))throw Error();
        pictures.set(hash,png);
        return {name,src:png};
      });
      const items=(local || indexed) && !rows.length?[]:await editorItems(rows,registry,result.items.map(row=>row.key),files);
      if(job.signal.aborted || !list.includes(theme))return;
      withAlternatives(items,local);
      const projects=items.map((item,i)=>{
        const row=result.items[i];
        // An unbound name or alias may suggest a project, but cannot
        // override a known service. Require the actual catalog key.
        return {...item,owner:theme.id,...(local && row.revised===true && row.key===item.key?{revised:true}:{})};
      });
      const snapshot=snapshotEligible ? {
        kind:'studio-shelf',id:theme.id,keys:result.items.map(row=>row.key),
        payload:{id:remote,name:theme.name,revision,items:rows}
      }:undefined;
      const complete={...theme,snapshot,indexed,ready:!indexed,projects,pictures,items:mergeProjects(local,projects)};
      list=list.map(t=>t===theme?complete:t);
      publish(list);
    }catch{
      if(!job.signal.aborted && list.includes(theme)){failed.add(theme);publish(list)}
    }finally{
      loading.delete(theme);
      pump();
    }
  }
  function resume(){
    clearTimeout(timer);
    poll?.abort();
    poll=stamp=undefined;
    void check();
  }
  const unwatch=onStudioChange(reset=>{
    if(closed)return;
    if(reset){
      clearTimeout(timer);
      poll?.abort();
      poll=undefined;
      clear();
    }else resume();
  });
  const unsubscribe=onLibraryChange(()=>{
    indexLocal();
    // An official preview does not invalidate a request to the connected
    // Studio. Let it finish and merge against the latest local items.
    for(const theme of list){
      const base=bundled.find(t=>t.id===theme.base);
      if(base)theme.items=mergeProjects(base,theme.projects||[]);
    }
    publish(list);
    pump();
  });
  void check();
  for(const event of ['focus','online'])window.addEventListener(event,resume);
  document.addEventListener('visibilitychange',resume);
  return {select,all,preview,shelf:()=>list,resume,materialize,failed:t=>failed.has(t),ready:base=>!closed && list.find(t=>t.ready && t.base===base),close(){
    closed=true;
    unsubscribe();
    unwatch();
    poll?.abort();
    stopLoading();
    clearTimeout(timer);
    for(const event of ['focus','online'])window.removeEventListener(event,resume);
    document.removeEventListener('visibilitychange',resume);
  }};
}
