// Suggestions stay separate from automatic name matching. Neither the query
// nor a guessed replacement is written to a card here.
const fold = text => text.normalize('NFKC').toLowerCase().replace(/[\s._·‐‑–—-]/gu,'');
const terms = text => fold(text).replace(/網絡|網路|网路/g,'网络').replace(/服務/g,'服务')
  .replace(/音樂/g,'音乐').replace(/視頻|影片/g,'视频').replace(/資料庫/g,'数据库')
  .replace(/搜尋/g,'搜索').replace(/雲盤/g,'云盘').replace(/備份/g,'备份')
  .replace(/反代/g,'反向代理');

// One insertion, deletion, replacement or transposed pair in a Latin word.
// Short abbreviations and numbers must not drift to an unrelated service.
function typo(a,b) {
  if (Math.abs(a.length-b.length)>1 || !/^[a-z]{4,32}$/.test(a) || !/^[a-z]{4,32}$/.test(b)) return false;
  if (a.length>b.length) [a,b]=[b,a];
  let i=0;
  while(i<a.length && a[i]===b[i]) i++;
  if (a.length!==b.length) return a.slice(i)===b.slice(i+1);
  return a.slice(i+1)===b.slice(i+1) ||
    (a[i]===b[i+1] && a[i+1]===b[i] && a.slice(i+2)===b.slice(i+2));
}

function relevance(value,word) {
  if (value===word) return 90;
  if (value.startsWith(word)) return 75;
  if (value.includes(word) && !/^[a-z0-9]{1,2}$/.test(word)) return 65;
  if (value.length>=2 && /[\u3400-\u9fff]/.test(value) && word.includes(value)) return 60;
  return typo(value,word)?50:0;
}

// A known service need not have artwork in this theme. For example, use
// Plex's tags to find Emby and Jellyfin even in an older, smaller pack.
export function lookupService(registry,name,words=[]) {
  const query=fold(name||'');
  if (!query) return;
  let fallback;
  for (const [key,row] of registry) {
    const names=[key,row.title,...(row.aliases||[])].filter(Boolean).map(fold);
    if (names.includes(query)) return row;
    if (!fallback && words.length>1 && names.some(name=>name.length>=4 && words.includes(name)))
      fallback=row;
  }
  return fallback;
}

function sharedTags(tags,related) {
  if (!related.size) return [];
  const shared=tags.filter(tag=>related.has(terms(tag)));
  // "image" may be a photo or a Docker image, "album" can be music or
  // pictures. A single English term alone is weak evidence across services.
  return shared.length===1 && !/[\u3400-\u9fff]/.test(shared[0]) ? [] : shared;
}

// Only the picker treats an address as a project name. Keep the host intact
// until we have split the labels. Don't suggest projects from URL paths.
function website(text) {
  const value=text.normalize('NFKC');
  if (!value.includes('.') || /[\s\\]/.test(value)) return;
  try {
    const url=new URL(/^https?:\/\//i.test(value)?value:'https://'+value);
    const host=url.hostname.replace(/^www\./,'').replace(/\.$/,'');
    if (url.username || url.password || !/^(?:[a-z0-9-]+\.)+[a-z]{2,63}$/.test(host)) return;
    const labels=host.split('.');
    const compound=labels.length>2 && /\.(?:co|com|org|net)\.[a-z]{2}$/.test(host);
    return {host,project:fold(labels[labels.length-(compound?3:2)])};
  } catch { /* Ordinary search text. */ }
}

export function rankIcons(items,query,registry,projects,{suggest=true}={}) {
  const text=String(query??'').trim().slice(0,256);
  if (!text) return items.map(item=>({item,reason:'',exact:false}));
  const address=website(text),search=address?.host || text;
  const phrase=fold(search),literal=address?fold(text):phrase,project=address?.project;
  const words=[...new Set(search.split(/[\s,，、;；/|]+/u).map(terms).filter(Boolean))].slice(0,8);
  if (!words.length) return [];
  const whole=words.length===1 ? words[0] : terms(phrase);
  // A real card title can contain a service without spaces, e.g. 家庭Emby影院.
  // Match whole Latin tokens only, so "complex" does not imply Plex.
  const known=lookupService(registry,phrase) || (project && lookupService(registry,project));
  const tokens=known?[]:search.normalize('NFKC').toLowerCase().match(/[a-z0-9]{4,}/g)?.filter(t=>/[a-z]/.test(t))||[];
  const service=known || (words.length>1 && lookupService(registry,phrase,words));
  const related=new Set((service?.tags||[]).map(terms));
  if(projects && !related.size)for(const [key,titles] of projects){
    if([...titles].map(fold).some(title=>title===literal || title===phrase || title===project))
      for(const tag of registry.get(key)?.tags||[])related.add(terms(tag));
  }
  const hits=[];
  for (const item of items) {
    const row=registry.get(item.key);
    const names=new Set([item.key,item.name,item.title,...(item.aliases||[])].filter(Boolean).map(fold));
    const own=names.has(literal) || names.has(phrase),ownProject=names.has(project);
    for(const alias of [row?.title,...(row?.aliases||[]),...(projects?.get(item.key)||[])])
      if(alias)names.add(fold(alias));
    const full=own || names.has(literal) || names.has(phrase),exact=full || names.has(project);
    const tags=row?.tags || item.tags || [];
    const fields=[...tags.map((tag,i)=>({value:terms(tag),reason:tag,primary:i===0})),
      ...[...names].map(value=>({value:terms(value),reason:'名称相似'}))];
    let reason='',best=0;
    function match(word) {
      let top=0;
      for (const field of fields) {
        let score=relevance(field.value,word);
        if (field.primary && score>=75) score+=16;
        if (score>best) { best=score; reason=field.reason; }
        top=Math.max(top,score);
      }
      return top;
    }
    let direct=match(whole);
    if(direct<88 && tokens.some(token=>names.has(token))){
      best=direct=88;
      reason='名称相似';
    }
    // Avoid interpreting "Server" in a known alias as a second search.
    const parts=words.length>1 && !related.size ? words.map(match) : [];
    const split=parts.reduce((sum,value)=>sum+value,0)/words.length;
    const shared=suggest?sharedTags(tags,related):[];
    // Prefer a whole phrase or multiple matching words over just one word.
    const similar=shared.length ? Math.min(85,30+shared.length*6+(shared[0]===tags[0]?15:0)) : 0;
    const score=own?1000:full?900:ownProject?850:exact?800:Math.max(direct,split,similar);
    if (similar>best) reason=shared[0];
    if (score) hits.push({item,score,exact,partial:!exact && parts.includes(0),reason:exact?'名称匹配':reason||shared[0]});
  }
  // A term may only exist on a missing service (e.g. a database engine).
  // Use that service's other tags only when there was no direct result.
  if (suggest && !hits.length && !related.size) {
    for (const row of registry.values()) {
      if (row.tags?.some(tag=>terms(tag)===whole)) for (const tag of row.tags) related.add(terms(tag));
    }
    for (const item of items) {
      const shared=sharedTags(registry.get(item.key)?.tags||item.tags||[],related);
      if (shared.length) hits.push({item,score:shared.length,exact:false,reason:shared[0]});
    }
  }
  // A generic word like "player" should not mix music and video when a
  // complete match exists, but can still be useful in a limited collection.
  const complete=hits.filter(hit=>!hit.partial);
  return (complete.length || !suggest?complete:hits).sort((a,b)=>b.score-a.score)
    .map(({item,reason,exact})=>({item,reason,exact}));
}
