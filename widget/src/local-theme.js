// Only a visual skin for ordinary link icons. No API tokens, link URLs, other
// micro-app contents or page data leave the page. Keep the native nodes intact.
import {restore} from './community.js';
export const themes = __LOCAL_THEMES__;
const clients = new Set();
const listeners = new Set();
const cacheKey = 'builtin-theme-v1';
const findTheme = id => themes.find(t => t.id === id);
const slug = text => text.normalize('NFKC').trim().toLowerCase().replace(/[\s._·‐‑–—-]/gu, '');
const marker = __DOCK__ ? 'data-sunny-dock-icon' : 'data-sunny-icon';
let current = '', version = 0, pending = false;
let active;
export function appliedTheme() { return active; }
let watcher, sheet, painted = new Set(), rules = new Map(), ready = new Set();

export function subscribe(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
export function selectedTheme() { return current; }
function notify() { for (const fn of listeners) fn(); }
function reset() {
  watcher?.disconnect(); watcher = undefined;
  sheet?.remove(); sheet = undefined;
  for (const icon of painted) icon.removeAttribute(marker);
  painted.clear(); rules.clear(); ready.clear();
}
function repaint() {
  if (!current || !sheet) return;
  const next = new Set();
  for (const box of document.querySelectorAll('.sun-main .item-card-box')) {
    const link = box.querySelector(':scope > .item-card-content > .app-icon');
    if (!link) continue;
    const names = box.querySelector(':scope > .item-card-title') || link.querySelector('.n-ellipsis .font-semibold');
    const icons = link.querySelectorAll('.item-icon');
    if (!names || icons.length !== 1) continue;
    const key = rules.get(slug(names.textContent));
    if (!key || !ready.has(key)) continue;
    const icon = icons[0];
    if (icon.getAttribute(marker) !== key) icon.setAttribute(marker,key);
    next.add(icon);
  }
  for (const icon of painted) if (!next.has(icon)) icon.removeAttribute(marker);
  const changed = next.size !== painted.size;
  painted = next;
  if (changed) notify();
}
function schedule() {
  if (pending) return;
  pending = true;
  requestAnimationFrame(() => {pending = false; repaint();});
}
function install(theme) {
  const serial = ++version;
  reset();
  const client = clients.values().next().value;
  active=client ? theme : undefined;
  current = active?.id || '';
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
    for (const main of document.querySelectorAll('.sun-main')) watcher.observe(main,{childList:true,subtree:true,characterData:true});
    schedule();
  }
  notify();
}
export function countPainted() { return painted.size; }
export async function changeTheme(id,cache,community) {
  const theme = findTheme(id) || (community?.saved && community.id===id ? community : undefined);
  if (id && !theme) throw Error('未找到内置主题');
  if (id && !clients.size) throw Error('请先将 Icon-themes 小部件添加到导航页');
  install(theme);
  try {
    if (!cache) throw Error();
    await cache.set(cacheKey,theme?.saved || current);
  } catch { throw Error('已在当前页面生效，但浏览器未能保存偏好'); }
}
export function attachCard(card) {
  if (clients.has(card)) return;
  clients.add(card);
  if (clients.size !== 1) return;
  const started = version;
  const cache = card.spCtx?.api?.localCache?.user;
  cache?.get(cacheKey).then(async id=>{
    const theme=typeof id==='string'?findTheme(id):await restore(id,themes);
    if (version === started && clients.has(card) && theme) install(theme);
  }).catch(()=>{});
}
export function detachCard(card) {
  clients.delete(card);
  if (!clients.size) install();
}
