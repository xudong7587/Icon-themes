// Only a visual skin for ordinary link icons. No API tokens, link URLs, other
// micro-app contents or page data leave the page. Keep the native nodes intact.
import {bindLayout} from './grid.js';
import {lookupService} from './recommend.js';
import {libraryImage,maintainLibrary,requestProject,requestPreview,requestHistory} from './default-library.js';
import baseline from '../library-index.json';
import {restore,registry} from './community.js';
import {mergeProjects,watchCatalog} from './studio-catalog.js';
import {privateTheme,adoptedKeys} from './private-theme.js';
import {artworkLookup,revisedAlternate} from './chooser-state.js';
import {readIconBinding,readStudioIcon} from '../../scripts/catalog-binding.mjs';
import {onStudioChange,watchStudioWrites,readCatalog,pairedStudio} from './studio-writes.js';
import {readStudio,saveStudio,StudioChanged} from './studio-cache.js';
export const themes = __LOCAL_THEMES__;
let artworkKey=artworkLookup(themes),adopted=adoptedKeys(registry),stopLibrary;
export const canonicalKey=key=>adopted.get(key)||key;
const clients = new Set();
const listeners = new Set();
const cacheKey = 'builtin-theme-v1';
const findTheme = id => themes.find(t => t.id === id);
const slug = text => text.normalize('NFKC').trim().toLowerCase().replace(/[\s._·‐‑–—-]/gu, '');
const marker = __DOCK__ ? 'data-sunny-dock-icon' : 'data-sunny-icon';
const waiting=marker+'-pending';
const nativeIcon='.sun-main .item-card-box > .item-card-content > .app-icon .item-icon';
let startup;
// Once a fallback or an unmatched native icon has actually been shown, keep
// it in place until its replacement is ready, including on slow reconnects.
const revealed=new WeakSet();
function rememberVisible(){
  for(const icon of document.querySelectorAll(nativeIcon))revealed.add(icon);
}
function beginRestore(){
  const host=document.getElementById('sunny-icon-start');
  if(host && !host.textContent){
    host.remove();
    rememberVisible();
    return;
  }
  // The SDK preference is asynchronous. Leave unrelated cards visible,
  // even while a slow user cache is resolving. Only reserve icon slots
  // with a known binding or a title recognized by the local registry.
  const candidates=[];
  for(const {icon,binding,legacy,name} of nativeCards()){
    if(!binding && !legacy && !(name && lookupService(registry,name)))continue;
    icon.toggleAttribute(waiting,true);
    candidates.push(icon);
  }
  host?.remove();
  function release(){
    for(const icon of candidates)if(!pending.has(icon))icon.removeAttribute(waiting);
  }
  const timer=setTimeout(()=>{release();rememberVisible()},350);
  startup=()=>{clearTimeout(timer);release()};
}
// Sun-Panel rounds both the square card and its icon wrapper. On wide
// cards the icon itself is rounded, and the outer card also contains text.
// Keep the rule for native pictures even before a theme is selected.
let iconStyle, stopLayout, maskCache, maskEdited;
const maskKey='icon-mask-v1';
export let iconMask=true;
export async function toggleIconMask(){
  maskEdited=true;
  iconMask=!iconMask;
  updateIconStyle();
  notify();
  try{
    if(!maskCache)throw Error();
    await maskCache.set(maskKey,iconMask);
  }catch{throw Error('图标遮罩已切换，但浏览器未能保存设置')}
}
function updateIconStyle() {
  const square = '.sun-main .item-card-box:is(.item-card-size-1x1,.item-card-size-2x2) > .item-card-content';
  const link = '.sun-main .item-card-box > .item-card-content > .app-icon';
  const art = `.item-icon:is([${marker}],:has(img))`;

  iconStyle.textContent = `
    ${nativeIcon}[${waiting}] {opacity:0!important;transition:none!important}
    ${nativeIcon}[${marker}] {transition:none!important}
    ${nativeIcon}[${marker}] > * {
      opacity:0!important;
      visibility:hidden!important;
      transition:none!important;
      animation:none!important;
    }
    ${link} .item-icon .n-image:has(img),
    ${link} .item-icon img {
      display:block!important;
      width:100%!important;
      height:100%!important;
      object-fit:contain!important;
      object-position:center!important;
    }
    ${iconMask?`
    /* Other layout styles can remove all native clipping. Round the
       picture layer itself without clipping the card label or badges. */
    ${link} ${art} {
      clip-path:inset(var(--sunny-art-inset,0%) round 21%)!important;
    }`:`
    ${square}:has(> .app-icon .item-icon[${marker}], > .app-icon .item-icon img),
    ${link} .overflow-hidden:has(> .item-icon[${marker}], > .item-icon img),
    ${link} ${art},
    ${link} .item-icon .n-image,
    ${link} .item-icon img {
      border-radius:0!important;
      overflow:visible!important;
      clip-path:none!important;
      -webkit-mask:none!important;
      mask:none!important;
    }`}
  `;
}
let current = '', version = 0;
let afterWrite=0,stopChecking,stopSelection,studioVersion=0,legacyProfile;
export const needsReapply=profile=>!!profile && legacyProfile===profile;
let active,extension;
let overrides=new Map(), candidates=[];
const choiceKey=id=>'theme-picks-v1:'+id;
// A fallback identifies the service on a card. Its artwork comes from the
// active theme.
const bindingsKey='theme-card-services-v2';
let available=new Set();
export function unmatchedCards(){return candidates}
async function readChoices(theme,cache){
  const result=new Map();
  if(!theme)return {result};
  try{
    const [value,shared]=await Promise.all([cache?.get(choiceKey(theme.id)),cache?.get(bindingsKey)]);
    const links=Array.isArray(shared?.links)?shared.links:value?.links;
    if(Array.isArray(links)){
      for(const pair of links){
        if(Array.isArray(pair) && typeof pair[0]==='string' && pair[0].length<=650 &&
          typeof pair[1]==='string' && pair[1].length<=64 &&
          /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(pair[1])) result.set(pair[0],pair[1]);
      }
    }
    if(!shared && result.size) {
      try {await cache.set(bindingsKey,{links:[...result]});}catch{}
    }
    return {result};
  }catch{return {result}}
}
async function saveChoices(cache){
  try{
    if(!cache)throw Error();
    await cache.set(bindingsKey,{links:[...overrides]});
  }catch{throw Error('本页已生效，浏览器未能保存图标匹配')}
}
export function chooseIcon(theme,targetId,key,cache){
  if(theme!==active || !candidates.some(c=>c.id===targetId))throw Error('卡片或主题已更改，请重新选择');
  if(key){
    if(!active.items.some(i=>i.key===key))throw Error('本主题没有这个图标');
    overrides.set(targetId,key);
  }else overrides.delete(targetId);
  repaint();
  return saveChoices(cache);
}
export function appliedTheme() { return active; }
let watcher, sheet, replaceSheet, generation=0;
const painted=new Set(), pending=new Set(), rules=new Map();
let assets=new Map();

export function subscribe(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
export function selectedTheme() { return current; }
// The iframe only supplies a catalog slug and service keys. Resolve artwork
// paths exclusively from our own package, never from a remote theme.
export async function studioSelection(raw,studio,profile,follow,keys,revised){
  const base=follow && /^[a-f0-9]{32}$/.test(follow.id) && findTheme(follow.base);
  const theme=await privateTheme(raw,studio,profile,registry,keys,!!base);
  const saved={kind:'studio',id:theme.id,payload:raw};
  if(keys!==undefined)saved.keys=keys;
  if(follow && typeof follow.id==='string' && /^[a-f0-9]{32}$/.test(follow.id)){
    saved.follow={id:follow.id,base:base?.id||''};
    theme.source={studio,profile};
    if(base){
      theme.base=base.id;
      if(revised!==undefined){
        if(!Array.isArray(revised) || revised.length>theme.items.length)throw Error('工作室修订清单无效');
        const changed=new Set(revised);
        for(const [i,item] of theme.items.entries()){
          if(item.key===keys?.[i] && changed.delete(item.key))item.revised=true;
        }
        if(changed.size || new Set(revised).size!==revised.length)throw Error('工作室修订标识无效');
        saved.revised=revised;
      }
      theme.items=mergeProjects(base,theme.items);
    }
  }
  return {...theme,saved};
}
// The SDK scopes this snapshot to the signed-in user. Revalidate it against
// the paired installation on reload, including the source and profile.
async function readTheme(value,cache) {
  if(typeof value==='string'){
    // The read-only account stores only a selection ID, never Studio art
    // or credentials. Re-fetch it under the current account before use.
    if(/^sun-private-[a-f0-9]{32}$/.test(value))return {id:value,items:[],remote:true};
    return findTheme(value);
  }
  if(value?.kind==='studio-shelf'){
    const {studio,profile}=await cache.get('panel-v2');
    const theme=await privateTheme(value.payload,studio,profile,registry,value.keys);
    if(theme.id!==value.id)return;
    return {...theme,remote:value.payload.id,ready:true,snapshot:value};
  }
  if(value?.kind!=='studio')return restore(value,themes);
  const settings=await cache.get('panel-v2');
  if(!settings?.studio || !settings.profile)return;
  const theme=await studioSelection(value.payload,settings.studio,settings.profile,value.follow,value.keys,value.revised);
  // Old snapshots omitted modified defaults even when the theme revision
  // was current. Force one scoped re-read using the existing follow grant.
  if(theme.base && value.revised===undefined)theme.revision='0'.repeat(64);
  if(theme.id===value.id)return theme;
}
function notify() { for (const fn of listeners) fn(); }
function clearIcons(){
  sheet?.remove();sheet=undefined;
  for(const icon of painted)icon.removeAttribute(marker);
  painted.clear();
}
function* nativeCards() {
  for (const box of document.querySelectorAll('.sun-main .item-card-box')) {
    const link = box.querySelector(':scope > .item-card-content > .app-icon');
    if (!link) continue;
    const names = box.querySelector(':scope > .item-card-title') || link.querySelector('.n-ellipsis .font-semibold');
    const icons = link.querySelectorAll('.item-icon');
    if (icons.length !== 1) continue;
    const raw=icons[0].querySelector('img')?.getAttribute('src');
    const src=raw?.startsWith(location.origin+'/uploads/') ? raw.slice(location.origin.length) : raw;
    const name=names?.textContent.trim() || box.getAttribute('data-spt-icon-caption')?.trim(),studio=readStudioIcon(src);
    const binding=studio ? (studio.key ? {key:studio.key} : undefined) : readIconBinding(src);
    yield {box,icon:icons[0],name,src,binding,studio,legacy:binding ? undefined : artworkKey(src)};
  }
}
function latestWrite(wholeOnly=false){
  let latest=0;
  for(const {studio} of nativeCards())if(studio&&!(wholeOnly&&studio.single))latest=Math.max(latest,studio.write);
  return latest;
}
// An explicit Studio write supersedes earlier local artwork. Leave service
// choices intact for the next local switch. Another tab might already have
// saved a newer choice, so only discard a stale entry.
async function forgetOlder(cache,write) {
  try{
    const saved=await cache?.get(cacheKey);
    if(saved && !(saved.afterWrite>=write))await saveStudio(cache,cacheKey,'');
  }catch{}
}
// Only index titles of cards actually bound on this page. Keep these extra
// names in the picker, never in the public registry or automatic skin rules.
export function projectAliases(sources) {
  const projects=new Map();
  function add(key,name){
    if(!key || !name || name.length>256)return;
    if(!projects.has(key))projects.set(key,new Set());
    projects.get(key).add(name);
  }
  for(const {name,binding,src,legacy,studio} of nativeCards()){
    add(canonicalKey(binding?.key) || legacy,name);
    if(studio)sources?.push(src);
  }
  for(const {id,name} of candidates)add(overrides.get(id),name);
  return projects;
}
// Only decode replacements used by this dashboard. Keep the Image alive
// until its CSS has been published, and cap the wait for an unresponsive URL.
async function prepare(row,alternate=false){
  let timer;
  try{
    const stored=!!row.src && !alternate;
    const asset=stored ? new URL(row.src) : new URL(clients.values().next().value.getAssetPath(row.file),location.href);
    if(stored){
      if(!/^data:image\/(?:png|webp);base64,[a-zA-Z0-9+/]+=*$/.test(asset.href))return;
    }else if(asset.origin!==location.origin || !['http:','https:'].includes(asset.protocol))return;
    const image=new Image();
    image.src=(!stored && libraryImage(row.file)) || asset.href;
    const loaded=await Promise.race([
      image.decode().then(()=>true),
      new Promise(resolve=>{timer=setTimeout(()=>resolve(false),4000)})
    ]);
    if(loaded)return image;
  }catch{ /* Keep the native artwork for this card. */ }
  finally{clearTimeout(timer)}
}
function loadImage(asset){
  asset.load??=prepare(asset.row,asset.alternate).then(image=>{asset.image=image});
  return asset.load;
}
// Original marks share a 240/256 frame. Balance solid plates and open
// shapes once per published image, keeping the full frame inside the slot.
function originalFrame(image){
  try{
    const canvas=document.createElement('canvas');
    canvas.width=canvas.height=32;
    const ctx=canvas.getContext('2d');
    ctx.drawImage(image,0,0,32,32);
    const pixels=ctx.getImageData(0,0,32,32).data;
    let alpha=0;
    for(let i=3;i<pixels.length;i+=4)alpha+=pixels[i];
    const coverage=alpha/(255*32*32);
    const scale=Math.max(90,Math.min(100,Math.round(110-24*coverage)));
    // A solid square sits inside the 240/256 artwork frame and CSS padding.
    const square=[33,62,961,990].every(i=>pixels[4*i+3]>150);
    return {size:scale+'% auto',inset:square?(100-scale*240/256)/2:0};
  }catch{return {}}
}
function repaint() {
  if (!current) return;
  const serial=++generation, next=new Map(), gaps=new Map(), loads=new Set();
  for(const {box,icon,name,binding,legacy,studio} of nativeCards()){
    if(studio?.write>afterWrite){
      if(studio.single)continue;
      install();
      void forgetOlder(clients.values().next().value?.spCtx?.api?.localCache?.user,studio.write);
      return;
    }
    // A native choice survives title changes, hidden labels and duplicate
    // names. When this theme lacks the chosen key, keep the saved picture.
    // A service's default can change without changing the theme ID. Preserve
    // only deliberate alternate picks and older images with no service key.
    if(binding?.themeId===current && !binding.key)continue;
    const named=name && rules.get(slug(name));
    let key=canonicalKey(binding?.key) || named || legacy;
    const library=findTheme(active.base||current);
    if(library){
      key ||= lookupService(registry,name)?.key;
      if(key && (!assets.has(key) || assets.get(key).row.thumb || binding?.alt && !assets.get(key).row.alternatives))
        void requestProject(key);
      if(!key && name)void requestPreview(library.id);
    }
    if(binding?.alt && (binding.themeId===current || binding.themeId===active.base)){
      // Only overlay a known recut. Leave current or unrecognized variants
      // untouched, and keep the original data URL as a fallback on failure.
      const row=assets.get(key)?.row;
      if(row?.alternatives && !row.previousAlternatives && !row.alternatives.includes('icons/'+binding.alt+'.webp'))
        void requestHistory();
      const file=revisedAlternate(row,binding.alt);
      if(!file)continue;
      key+='@'+file.slice(6,-5);
      if(!assets.has(key))assets.set(key,{row:{file},alternate:true});
    }
    if(!binding?.key && name && name.length<=256 && (!key || overrides.size)){
      // The host does not always expose a stable card ID. Never inspect the
      // associated URL. Group identical titles and show their count to the user.
      const group=box.closest('.item-card-group-box')
        ?.querySelector(':scope > .item-card-group-title-box .item-card-group-title-title')?.textContent.trim().slice(0,128);
      const id=JSON.stringify([group||'',name]);
      const choice=canonicalKey(overrides.get(id));
      // Respect an earlier manual pick even if a new alias was added.
      if(choice){
        if(library && (!available.has(choice) || assets.get(choice)?.row.thumb))void requestProject(choice);
        key=available.has(choice)?choice:undefined;
      }
      if(!key || choice){
        if(gaps.has(id))gaps.get(id).count++;
        else gaps.set(id,{id,name,key,group,count:1});
      }
    }
    const asset=assets.get(key);
    if(!asset || asset.row.thumb)continue;
    next.set(icon,key);
    if(!painted.has(icon) && !revealed.has(icon)){
      icon.toggleAttribute(waiting,true);
      pending.add(icon);
    }
    loads.add(loadImage(asset));
  }
  for(const icon of pending)if(!next.has(icon)){
    revealed.add(icon);
    icon.removeAttribute(waiting);
    pending.delete(icon);
  }
  const list=[...gaps.values()];
  const changed=candidates.length!==list.length ||
    list.some(({id,key,count},i)=>id!==candidates[i].id || key!==candidates[i].key || count!==candidates[i].count);
  candidates=list;
  if(changed)notify();

  function paint(icon,key){
    if(serial!==generation)return;
    const asset=assets.get(key);
    if(asset.image){
      if(!asset.published){
        const src=asset.image.src.replace(/["\\\n\r]/g,encodeURIComponent);
        const selector=nativeIcon+'['+marker+'="'+key+'"]';
        try{
          const {size='contain',inset=0}=current==='sun-original' && !asset.alternate ? originalFrame(asset.image) : {};
          sheet.sheet.insertRule(selector+'{--sunny-art-inset:'+inset+'%;background:transparent url("'+src+'") center / '+size+' no-repeat!important}');
          asset.published=true;
        }catch{ /* Keep the native image. */ }
      }
      if(asset.published){
        if(icon.getAttribute(marker)!==key)icon.setAttribute(marker,key);
        painted.add(icon);
      }
    }
    if(!asset.published){next.delete(icon);revealed.add(icon)}
    icon.removeAttribute(waiting);
    pending.delete(icon);
  }
  function resetSheet(){
    if(!replaceSheet)return;
    replaceSheet=false;
    sheet?.remove();
    sheet=document.createElement('style');
    document.head.append(sheet);
  }
  // During startup paint each ready icon without waiting for network misses.
  // During a switch keep the previous stylesheet until the replacement is ready.
  if(!painted.size){
    resetSheet();
    for(const [icon,key] of next)assets.get(key).load.then(()=>paint(icon,key));
    return;
  }
  Promise.all(loads).then(()=>{
    if(serial!==generation)return;
    resetSheet();
    for(const [icon,key] of next)paint(icon,key);
    for(const icon of painted)if(!next.has(icon))icon.removeAttribute(marker);
    painted.clear();
    for(const icon of next.keys())painted.add(icon);
    for(const icon of pending)icon.removeAttribute(waiting);
    pending.clear();
    rememberVisible();
  });
}
// A reader can select a theme, but cannot create a write/follow grant.
// Watch only the active theme after the gallery closes. A refresh must
// never win a race against a new click or a previous account's teardown.
function watchSelection(theme) {
  const base=findTheme(theme.id);
  if(!base && !theme.remote)return;
  const api=clients.values().next().value?.spCtx?.api;
  const start=version;
  let previous;
  const reader=watchCatalog(api?.localCache?.user,themes,registry,(list,reset)=>{
    if(extension!==reader || version!==start)return;
    if(reset && active!==base)clearIcons();
    const match=list.find(t=>base?t.base===base.id:t.id===theme.id);
    if(!match){
      if(!base || active!==base)install(base,{result:overrides},afterWrite,!!base);
      previous=undefined;
      return;
    }
    if(!base && active?.snapshot && active.id===match.id && active.revision===match.revision)return;
    const next=reader.select(match);
    if(!next.ready || next===previous)return;
    previous=next;
    if(base && !next.projects.length && active===base)return;
    if(!base && active?.snapshot && next.snapshot){
      const value=afterWrite?{afterWrite,choice:next.snapshot}:next.snapshot;
      void saveStudio(api.localCache.user,cacheKey,value).catch(()=>{ /* Keep the last offline copy. */ });
    }
    install(base?{...base,items:next.items}:next,{result:overrides},afterWrite,true);
  },undefined,api?.dataNode?.user);
  extension=reader;
}
function install(theme,choices,baseline=0,refresh=false,observe=true) {
  if(!refresh){
    ++version;
    extension?.close();
    extension=undefined;
  }
  ++generation;
  watcher?.disconnect();watcher=undefined;
  // When Studio adds just one project, reuse already decoded WebPs and
  // in-flight loads for unchanged rows. Only the stylesheet is replaced.
  const previous=assets;
  assets=new Map();
  rules.clear();
  legacyProfile=undefined;
  active=clients.size ? theme : undefined;
  available=new Set(active?.items.map(i=>i.key));
  current = active?.id || '';
  afterWrite=baseline;
  candidates=[];
  overrides=choices?.result || new Map();
  if (current) {
    replaceSheet=true;
    for(const row of theme.items){
      for(const text of [row.name,row.key,...row.aliases])rules.set(slug(text),row.key);
      const prior=previous.get(row.key);
      if(prior?.row===row && prior.load){
        prior.published=false;
        assets.set(row.key,prior);
      }else assets.set(row.key,{row});
    }
    watcher=new MutationObserver(repaint);
    for(const main of document.querySelectorAll('.sun-main'))watcher.observe(main,{childList:true,subtree:true,characterData:true,attributes:true,attributeFilter:['src','data-spt-icon-caption']});
    repaint();
    if(observe && !refresh && !theme.saved)watchSelection(theme);
  }else{
    for(const icon of pending)icon.removeAttribute(waiting);
    pending.clear();
    clearIcons();
    rememberVisible();
  }
  startup?.();startup=undefined;
  notify();
}
// Match a committed native URL on this dashboard as well as the exact
// Studio pairing. A shared catalog reader can never trigger this path.
async function activateWrite(cache,command,status,signal,latest){
  const {studio,profile}=status,{theme:id,revision,write,hashes}=command;
  const stamp=version;
  const matches=()=>Array.isArray(hashes) && [...nativeCards()].some(({studio:icon})=>
    icon?.write===write && hashes.includes(icon.hash));
  if(!matches())return;
  const catalog=await readCatalog(cache,status,{},signal);
  const entry=catalog?.themes?.find(t=>t.id===id && t.revision===revision);
  if(!entry || signal.aborted || stamp!==version)return;
  const base=findTheme(entry.base);
  let theme=base;
  if(!base){
    const data=await readCatalog(cache,status,{theme:id,revision,known:[]},signal);
    if(!data?.items?.length || signal.aborted || stamp!==version)return;
    const keys=data.items.map(i=>i.key);
    const payload={id,name:entry.name,revision,items:data.items.map(({name,src})=>({name,src}))};
    theme=await privateTheme(payload,studio,profile,registry,keys);
    theme.remote=id;
    theme.ready=true;
    theme.snapshot={kind:'studio-shelf',id:theme.id,keys,payload};
  }
  // The user may have switched skins or another write may have committed
  // during any page of the image transfer. Recheck before persisting.
  if(!await latest() || stamp!==version || !matches())return;
  await changeTheme(theme.id,cache,theme);
}
export async function changeTheme(id,cache,community,observe=true,inventory) {
  const theme = findTheme(id) || ((community?.saved || community?.remote && community.ready) && community.id===id ? community : undefined);
  if (id && !theme) throw Error('未找到内置主题');
  if (id && !clients.size) throw Error('请先将 Icon-themes 小部件添加到导航页');
  const stamp=++version,start=studioVersion;
  const stale=()=>stamp!==version || (theme?.private || theme?.remote) && start!==studioVersion;
  const choices=await readChoices(theme,cache);
  if(stale())return;
  const baseline=latestWrite();
  // Publish the new selection before marking it applied. In particular a
  // reload immediately after restoring originals must never revive a skin.
  let stored=true;
  try {
    if (!cache) throw Error();
    const choice=theme?.saved || theme?.snapshot || id;
    await saveStudio(cache,cacheKey,choice && baseline ? {afterWrite:baseline,choice} : choice);
    if(baseline && !stale()){
      const pair=await pairedStudio(cache);
      if(pair && !stale())await cache.set('studio-applied-write-v1',{studio:pair.studio,profile:pair.profile,write:baseline});
    }
  } catch(error){
    if(error instanceof StudioChanged)throw error;
    stored=false;
  }
  if(stale())return;
  // Reuse the shelf's already validated view for first paint. The normal
  // watcher still checks the connected Studio, including on a fresh apply.
  const view=theme && start===studioVersion && inventory?.ready(id);
  install(view?{...theme,items:view.items}:theme,choices,baseline,false,observe);
  if(!stored)throw Error('已在当前页面生效，但浏览器未能保存偏好');
}
export function attachCard(card) {
  if (clients.has(card)) return;
  clients.add(card);
  if (clients.size !== 1) return;
  maskEdited=false;
  maskCache=card.spCtx?.api?.localCache?.user;
  iconMask=true;
  const initialStyle=iconStyle=document.createElement('style');
  updateIconStyle();
  document.head.append(iconStyle);
  maskCache?.get(maskKey).then(saved=>{
    if(initialStyle!==iconStyle || saved!==false || maskEdited)return;
    iconMask=false;
    updateIconStyle();
    notify();
  }).catch(()=>{});
  stopLayout=bindLayout(card.spCtx?.api?.localCache?.user);
  beginRestore();
  stopLibrary=maintainLibrary(card.spCtx?.api,Boolean(__MARKET_REPO__),baseline,themes,registry,()=>{
    artworkKey=artworkLookup(themes);
    adopted=adoptedKeys(registry);
    const base=active && findTheme(active.base || active.id);
    if(!base || !clients.size){notify();return}
    // Retain any Docker-only projects and the current selection during a refresh.
    const items=mergeProjects(base,active.items.filter(item=>!item.thumb && (item.key===canonicalKey(item.key) ||
      !base.items.some(i=>i.key===canonicalKey(item.key)))));
    install({...active,items},{result:overrides},afterWrite,true);
  });
  const started=version,source=studioVersion;
  stopSelection=onStudioChange(reset=>{
    if(!reset)return;
    studioVersion++;
    legacyProfile=undefined;
    // The ordinary bundled overlay is already watched by watchSelection.
    // A saved private snapshot, however, has no inventory subscription.
    if(active?.private || active?.remote)install(findTheme(active.base),{result:overrides},afterWrite);
  });
  const cache = card.spCtx?.api?.localCache?.user;
  stopChecking=watchStudioWrites(cache,latestWrite,appliedTheme,async(previous,data,valid)=>{
    const stamp=version;
    const {studio,profile}=previous.source;
    if(data.theme?.id!==previous.saved.payload.id || data.theme.revision===previous.revision)return;
    const next=await studioSelection(data.theme,studio,profile,previous.saved.follow,data.keys,data.revised);
    if(next.id!==previous.id || !await valid() || active!==previous || version!==stamp)return;
    // Keep the explicit application's write baseline. A single later Studio
    // write must continue to win over a passive refresh, even after reload.
    const baseline=afterWrite;
    await saveStudio(cache,cacheKey,baseline?{afterWrite:baseline,choice:next.saved}:next.saved);
    if(await valid() && active===previous && version===stamp)install(next,{result:overrides},baseline);
  },id=>findTheme(id)?.items.map(item=>item.key),card.spCtx?.api?.dataNode?.user,
    (...args)=>activateWrite(cache,...args));
  readStudio(cache,cacheKey).then(async saved=>{
    if(!saved || version!==started || !clients.size)return;
    const baseline=Number.isSafeInteger(saved.afterWrite)?saved.afterWrite:0;
    const latest=latestWrite(true);
    if(latest>baseline)return forgetOlder(cache,latest);
    if(saved.kind==='studio-ref-v1'){
      legacyProfile=saved.profile;
      notify();
      return;
    }
    const id=baseline?saved.choice:saved;
    const theme=await readTheme(id,cache);
    const choices=await readChoices(theme,cache);
    if((theme?.remote || theme?.private) && source!==studioVersion)return;
    if (version === started && clients.size && theme) {
      install(theme,choices,baseline);
      if(theme.saved?.follow)stopChecking?.refresh();
    }
  }).catch(()=>{}).finally(()=>{
    if(version===started){startup?.();startup=undefined;rememberVisible()}
    if(clients.size && latestWrite())stopChecking?.refresh()
  });
}
export function detachCard(card) {
  clients.delete(card);
  if (!clients.size) {
    stopChecking?.();stopChecking=undefined;
    stopSelection?.();stopSelection=undefined;
    maskCache=undefined;
    iconStyle?.remove(); iconStyle = undefined;
    install();
    stopLayout?.();stopLayout=undefined;
    stopLibrary?.();stopLibrary=undefined;
  }
}
