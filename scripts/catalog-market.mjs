// Shared, dependency-free validation for Studio's authoring tools and both widgets.
const repoPattern='[a-zA-Z0-9][a-zA-Z0-9-]{0,38}/[a-zA-Z0-9_-][a-zA-Z0-9_.-]{0,99}';
const raw='https://raw.githubusercontent.com/';
const pinned=new RegExp('^https://raw\\.githubusercontent\\.com/'+repoPattern+'/[0-9a-f]{40}/(?:[a-zA-Z0-9_-]{1,64}/){0,5}theme\\.json$');
const digest=/^[a-f0-9]{64}$/;
const summaryFields=['id','name','author','category','version','keys'];
function check(ok) { if(!ok) throw Error('市场数据未通过校验'); }
function exact(value,fields) {
  check(value && typeof value==='object' && !Array.isArray(value) &&
    Object.keys(value).length===fields.length && fields.every(k=>Object.hasOwn(value,k)));
}
export function indexURL(repo) {
  check(typeof repo==='string' && new RegExp('^'+repoPattern+'$').test(repo));
  return raw+repo+'/main/market/index.json';
}
export function pinnedURL(url) {
  check(typeof url==='string');
  const normalized=url.replace(/^https:\/\/github\.com\/([^/]+\/[^/]+)\/blob\//,raw+'$1/');
  check(pinned.test(normalized));
  return normalized;
}
// Hash objects independently of the SDK's key ordering and JSON whitespace.
export function canonical(value) {
  if (Array.isArray(value)) return '['+value.map(canonical).join(',')+']';
  if (value && typeof value==='object') return '{'+Object.keys(value).sort()
    .map(k=>JSON.stringify(k)+':'+canonical(value[k])).join(',')+'}';
  return JSON.stringify(value);
}
export function summary(theme) {
  return Object.fromEntries(summaryFields.map(k=>[k,theme[k]]));
}
export function checkSummary(theme,registry) {
  const {id,name,author,category,version,keys}=theme;
  for(const s of [id,name,author,category]) check(typeof s==='string' && s.length>0 && s.length<=64 &&
    s.trim()===s && !/[<>@\\/\u0000-\u001f\u007f]/.test(s) && !/(?:github_pat_|gh[pousr]_|sk-[\w-]{10,})/i.test(s));
  check(/^sun-[a-z0-9]+(?:-[a-z0-9]+)*$/.test(id) && Number.isSafeInteger(version) && version>=1);
  check(Array.isArray(keys) && keys.length<=registry.size && new Set(keys).size===keys.length);
  check(keys.every(k=>registry.has(k)));
  check([...registry].every(([k,row])=>!row.required || keys.includes(k)));
}
export function checkIndex(data,registry,reserved) {
  exact(data,['schema','themes']);
  check(data.schema===1 && Array.isArray(data.themes) && data.themes.length<=1000);
  const ids=new Set(reserved);
  for (const t of data.themes) {
    exact(t,[...summaryFields,'url','sha256']);
    checkSummary(t,registry);
    check(t.url===pinnedURL(t.url) && typeof t.sha256==='string' && digest.test(t.sha256));
    check(!ids.has(t.id)); ids.add(t.id);
  }
  return data.themes;
}
export function imageBytes(base64,edge) {
  check(typeof base64==='string' && base64.length<= (edge===64?32768:393216) &&
    base64.length%4===0 && /^[a-zA-Z0-9+/]+={0,2}$/.test(base64));
  // Avoid building an intermediate array of boxed numbers for every PNG
  // when restoring a full Studio theme from IndexedDB.
  let bytes;
  if(typeof Uint8Array.fromBase64==='function')bytes=Uint8Array.fromBase64(base64);
  else{
    const binary=atob(base64);
    bytes=new Uint8Array(binary.length);
    for(let i=0;i<binary.length;i++)bytes[i]=binary.charCodeAt(i);
  }
  const view=new DataView(bytes.buffer);
  check(bytes.length>=57 && view.getUint32(0)===0x89504e47 && view.getUint32(4)===0x0d0a1a0a &&
    view.getUint32(8)===13 && view.getUint32(12)===0x49484452 && view.getUint32(16)===edge &&
    view.getUint32(20)===edge && view.getUint32(24)===0x08060000 && bytes[28]===0);
  let end=false;
  for(let i=33;i<bytes.length;){
    check(i+12<=bytes.length);
    const size=view.getUint32(i),type=view.getUint32(i+4);
    i+=size+12;
    if(type===0x49454e44) {check(i===bytes.length && !size);end=true;}
    else check(type===0x49444154 && i<=bytes.length);
  }
  check(end);
  return bytes;
}
export async function readPreview(entry,read,hash) {
  const manifest=await read(entry.url);
  exact(manifest,['schema',...summaryFields,'preview','parts']);
  check(manifest.schema===1 && canonical(summary(manifest))===canonical(summary(entry)));
  check(Array.isArray(manifest.parts) && manifest.parts.length<=entry.keys.length && manifest.parts.length>0 &&
    manifest.parts.every(d=>typeof d==='string' && digest.test(d)));
  check(Array.isArray(manifest.preview) && manifest.preview.length===4);
  for(const b of manifest.preview) imageBytes(b,64);
  check(await hash(canonical(manifest))===entry.sha256);
  return manifest;
}
export async function readParts(entry,manifest,read,hash) {
  const icons=[];
  for(let n=0;n<manifest.parts.length;n++){
    const part=await read(entry.url.slice(0,-10)+'part-'+n+'.json',n);
    check(Array.isArray(part) && part.length>0 && part.length<=12 && icons.length+part.length<=entry.keys.length);
    check(await hash(canonical(part))===manifest.parts[n]);
    for(const png of part){ imageBytes(png,256);icons.push(png); }
  }
  check(icons.length===entry.keys.length);
  return icons;
}
