// Only a visual skin for ordinary link icons. No API tokens, link URLs, other
// micro-app contents or page data leave the page. Keep the native nodes intact.
import {restore,registry} from './community.js';
import {privateTheme} from './private-theme.js';
import {artworkLookup} from './chooser-state.js';
import {readIconBinding,readStudioIcon} from '../../scripts/catalog-binding.mjs';
import {watchStudioWrites} from './studio-writes.js';
import {readStudio,saveStudio} from './studio-cache.js';
export const themes = __LOCAL_THEMES__;
const artworkKey=artworkLookup(themes);
const clients = new Set();
const listeners = new Set();
const cacheKey = 'builtin-theme-v1';
const findTheme = id => themes.find(t => t.id === id);
const slug = text => text.normalize('NFKC').trim().toLowerCase().replace(/[\s._·‐‑–—-]/gu, '');
const marker = __DOCK__ ? 'data-sunny-dock-icon' : 'data-sunny-icon';
// Sun-Panel rounds both the square card and its icon wrapper. On wide
// cards the icon itself is rounded, and the outer card also contains text.
// Keep the rule for native pictures even before a theme is selected.
let iconStyle;
function showFullIcons() {
  const square = '.sun-main .item-card-box:is(.item-card-size-1x1,.item-card-size-2x2) > .item-card-content';
  const link = '.sun-main .item-card-box > .item-card-content > .app-icon';
  const art = `.item-icon:is([${marker}],:has(img))`;
  iconStyle = document.createElement('style');
  iconStyle.textContent = `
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
    }`;
  document.head.append(iconStyle);
}
let current = '', version = 0, pending = false;
let afterWrite=0,stopChecking;
let active;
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
let watcher, sheet, painted = new Set(), rules = new Map(), ready = new Set();

export function subscribe(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
export function selectedTheme() { return current; }
// The iframe only supplies a catalog slug and service keys. Resolve artwork
// paths exclusively from our own package, never from a remote theme.
export async function studioSelection(raw,studio,profile,follow,keys){
  const theme=await privateTheme(raw,studio,profile,registry,keys);
  const saved={kind:'studio',id:theme.id,payload:raw};
  if(keys!==undefined)saved.keys=keys;
  if(follow && typeof follow.id==='string' && /^[a-f0-9]{32}$/.test(follow.id)){
    const base=findTheme(follow.base);
    saved.follow={id:follow.id,base:base?.id||''};
    theme.source={studio,profile};
    if(base){
      theme.base=base.id;
      const services=new Map(base.items.map(item=>[item.key,item.alternatives]));
      for(const item of theme.items)item.alternatives=services.get(item.key);
    }
  }
  return {...theme,saved};
}
// The SDK scopes this snapshot to the signed-in user. Revalidate it against
// the paired installation on reload, including the source and profile.
async function readTheme(value,cache) {
  if(typeof value==='string')return findTheme(value);
  if(value?.kind!=='studio')return restore(value,themes);
  const settings=await cache.get('panel-v2');
  if(!settings?.studio || !settings.profile)return;
  const theme=await studioSelection(value.payload,settings.studio,settings.profile,value.follow,value.keys);
  if(theme.id===value.id)return theme;
}
function notify() { for (const fn of listeners) fn(); }
function reset() {
  watcher?.disconnect(); watcher = undefined;
  sheet?.remove(); sheet = undefined;
  for (const icon of painted) icon.removeAttribute(marker);
  painted.clear(); rules.clear(); ready.clear();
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
    const name=names?.textContent.trim(),studio=readStudioIcon(src);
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
    add(binding?.key || legacy,name);
    if(studio)sources?.push(src);
  }
  for(const {id,name} of candidates)add(overrides.get(id),name);
  return projects;
}
function repaint() {
  if (!current || !sheet) return;
  const next = new Set(), gaps=new Map();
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
    if(binding?.themeId===current && (!binding.key || binding.alt))continue;
    if(binding?.alt && active.base && binding.themeId===active.base)continue;
    const named=name && rules.get(slug(name));
    let key=binding?.key || named || legacy;
    if(!binding?.key && name && name.length<=256 && (!key || overrides.size)){
      // The host does not always expose a stable card ID. Never inspect the
      // associated URL. Group identical titles and show their count to the user.
      const group=box.closest('.item-card-group-box')
        ?.querySelector(':scope > .item-card-group-title-box .item-card-group-title-title')?.textContent.trim().slice(0,128);
      const id=JSON.stringify([group||'',name]);
      const choice=overrides.get(id);
      // Respect an earlier manual pick even if a new alias was added.
      if(choice)key=available.has(choice)?choice:undefined;
      if(!key || choice){
        if(gaps.has(id))gaps.get(id).count++;
        else gaps.set(id,{id,name,key,group,count:1});
      }
    }
    if (!key || !ready.has(key)) continue;
    if (icon.getAttribute(marker) !== key) icon.setAttribute(marker,key);
    next.add(icon);
  }
  for (const icon of painted) if (!next.has(icon)) icon.removeAttribute(marker);
  const list=[...gaps.values()];
  const changed = next.size !== painted.size || candidates.length!==list.length ||
    list.some(({id,key,count},i)=>id!==candidates[i].id || key!==candidates[i].key || count!==candidates[i].count);
  candidates=list;
  painted = next;
  if (changed) notify();
}
function schedule() {
  if (pending) return;
  pending = true;
  requestAnimationFrame(() => {pending = false; repaint();});
}
function install(theme,choices,baseline=0) {
  const serial = ++version;
  reset();
  const client = clients.values().next().value;
  active=client ? theme : undefined;
  available=new Set(active?.items.map(i=>i.key));
  current = active?.id || '';
  afterWrite=baseline;
  candidates=[];
  overrides=choices?.result || new Map();
  if (current) {
    const css = [];
    for (const row of theme.items) {
      const asset = theme.saved ? new URL(row.src) : new URL(client.getAssetPath(row.file), location.href);
      if (theme.saved) {
        if (!/^data:image\/png;base64,[a-zA-Z0-9+/]+=*$/.test(asset.href)) continue;
      } else if (asset.origin !== location.origin || !['http:', 'https:'].includes(asset.protocol)) continue;
      const selector = '.sun-main .app-icon .item-icon['+marker+'="'+row.key+'"]';
      const src = asset.href.replace(/["\\\n\r]/g, encodeURIComponent);
      css.push(selector+'{background:transparent url("'+src+'") center / contain no-repeat!important}'+selector+'>*{visibility:hidden!important}');
      for (const text of [row.name,row.key,...row.aliases]) rules.set(slug(text),row.key);
      const image = new Image();
      image.onload = () => {
        if (serial !== version) return;
        ready.add(row.key);
        schedule();
      };
      image.src = asset.href;
    }
    sheet = document.createElement('style');
    sheet.textContent = css.join('\n');
    document.head.append(sheet);
    watcher = new MutationObserver(schedule);
    for (const main of document.querySelectorAll('.sun-main')) watcher.observe(main,{childList:true,subtree:true,characterData:true,attributes:true,attributeFilter:['src']});
    repaint();
  }
  notify();
}
export async function changeTheme(id,cache,community) {
  const theme = findTheme(id) || (community?.saved && community.id===id ? community : undefined);
  if (id && !theme) throw Error('未找到内置主题');
  if (id && !clients.size) throw Error('请先将 Icon-themes 小部件添加到导航页');
  const stamp=++version;
  const choices=await readChoices(theme,cache);
  if(stamp!==version)return;
  const baseline=latestWrite();
  // Publish the new selection before marking it applied. In particular a
  // reload immediately after restoring originals must never revive a skin.
  let stored=true;
  try {
    if (!cache) throw Error();
    const choice=theme?.saved || id;
    await saveStudio(cache,cacheKey,choice && baseline ? {afterWrite:baseline,choice} : choice);
  } catch {stored=false}
  if(stamp!==version)return;
  install(theme,choices,baseline);
  if(!stored)throw Error('已在当前页面生效，但浏览器未能保存偏好');
}
export function attachCard(card) {
  if (clients.has(card)) return;
  clients.add(card);
  if (clients.size !== 1) return;
  showFullIcons();
  const started = version;
  const cache = card.spCtx?.api?.localCache?.user;
  stopChecking=watchStudioWrites(cache,latestWrite,appliedTheme,async(previous,data,valid)=>{
    const stamp=version;
    const {studio,profile}=previous.source;
    if(data.theme?.id!==previous.saved.payload.id || data.theme.revision===previous.revision)return;
    const next=await studioSelection(data.theme,studio,profile,previous.saved.follow,data.keys);
    if(next.id!==previous.id || !await valid() || active!==previous || version!==stamp)return;
    // Keep the explicit application's write baseline. A single later Studio
    // write must continue to win over a passive refresh, even after reload.
    const baseline=afterWrite;
    await saveStudio(cache,cacheKey,baseline?{afterWrite:baseline,choice:next.saved}:next.saved);
    if(await valid() && active===previous && version===stamp)install(next,{result:overrides},baseline);
  });
  readStudio(cache,cacheKey).then(async saved=>{
    if(!saved || version!==started || !clients.has(card))return;
    const baseline=Number.isSafeInteger(saved.afterWrite)?saved.afterWrite:0;
    const latest=latestWrite(true);
    if(latest>baseline)return forgetOlder(cache,latest);
    const id=baseline?saved.choice:saved;
    const theme=await readTheme(id,cache);
    const choices=await readChoices(theme,cache);
    if (version === started && clients.has(card) && theme) {
      install(theme,choices,baseline);
      if(theme.saved?.follow)stopChecking?.refresh();
    }
  }).catch(()=>{});
}
export function detachCard(card) {
  clients.delete(card);
  if (!clients.size) {
    stopChecking?.();stopChecking=undefined;
    iconStyle?.remove(); iconStyle = undefined;
    install();
  }
}
