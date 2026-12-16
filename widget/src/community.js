// The GitHub owner is chosen by the maintainer at build time. Read only reviewed,
// immutable author manifests and numbered data files via the Sun-Panel SDK.
import {checkIndex,indexURL,readParts,readPreview} from '../../scripts/catalog-market.mjs';
import {authorFor,readAuthor} from '../../scripts/catalog-authors.mjs';
export const enabled=Boolean(__MARKET_REPO__);
export const registry=new Map(__MARKET_KEYS__);
const hash=async text=>{
  const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(text));
  return Array.from(new Uint8Array(bytes),n=>n.toString(16).padStart(2,'0')).join('');
};
const src=data=>'data:image/png;base64,'+data;
function reader(network){
  return async targetUrl=>{
    let timer;
    try {
      const timeout=new Promise((_,fail)=>{timer=setTimeout(()=>fail(Error('请求超时')),15000);});
      const response=await Promise.race([network.request({request:{targetUrl,method:'GET'}}),timeout]);
      if(response?.status!=null && response.status!==200)throw Error('主题地址不可用');
      let value=response;
      if (value && typeof value==='object' && !Array.isArray(value) && !value.schema)
        value=value.data ?? value.body;
      const text=typeof value==='string'?value:JSON.stringify(value);
      if(text.length>2*1024*1024)throw Error('市场数据过大');
      return JSON.parse(text);
    } finally{clearTimeout(timer);}
  };
}
function describe(entry){
  const items=entry.keys.map(key=>{
    const {title,aliases}=registry.get(key);
    return {key,name:title,aliases};
  });
  return {...entry,entry,items,creator:authorFor(entry)};
}
export async function catalog(network,builtins){
  if(!enabled)return [];
  if(!globalThis.crypto?.subtle)throw Error('请使用 HTTPS 或本机地址打开 SunPanel');
  const index=await reader(network)(indexURL(__MARKET_REPO__));
  return checkIndex(index,registry,builtins.map(t=>t.id)).map(describe);
}
// Keep the market fast. The optional biography belongs only to the
// selected author's pinned repository and never blocks the list.
export function authorProfile(theme,network){
  return theme.profileRead??=readAuthor(theme.entry,reader(network));
}
async function checkImage(data,edge) {
  const image=new Image();
  image.src=src(data);
  await image.decode();
  if(image.naturalWidth!==edge || image.naturalHeight!==edge)throw Error('图标尺寸异常');
}
async function preview(t,read){
  if(!t.manifest){
    const data=await readPreview(t.entry,read,hash);
    await Promise.all(data.preview.map(icon=>checkImage(icon,64)));
    t.samples=data.preview.map((png,i)=>({...t.items[i],src:src(png)}));
    t.manifest=data;
  }
  return t.manifest;
}
// Observe only visible cards. No icon payload is requested by the list.
export function observePreviews(panel) {
  panel.observerCards?.disconnect();
  if(!enabled || !panel.local || !panel.market || panel.detail || !panel.community?.length)return;
  panel.observerCards=new IntersectionObserver(entries=>{
    for(const item of entries){
      if(!item.isIntersecting)continue;
      const t=panel.community?.find(t=>t.id===item.target.dataset.preview);
      if(!t || t.pending || t.samples || t.failed)continue;
      t.pending=preview(t,reader(panel.network)).catch(()=>{t.failed=true;}).finally(()=>{
        t.pending=null;
        if(!panel.destroyed && panel.market && panel.community?.includes(t))panel.draw();
      });
    }
  },{root:panel.root.querySelector('.books')});
  for(const card of panel.root.querySelectorAll('[data-preview]'))panel.observerCards.observe(card);
}
async function materialize(t,read){
  const manifest=await preview(t,read);
  const parts=[];
  const images=await readParts(t.entry,manifest,async(url,n)=>{
    const part=await read(url,n);
    parts.push(part);
    return part;
  },hash);
  for(let i=0;i<images.length;i+=8)await Promise.all(images.slice(i,i+8).map(b=>checkImage(b,256)));
  return {...t,items:t.items.map((i,n)=>({...i,src:src(images[n])})),saved:{entry:t.entry,manifest,parts}};
}
export async function download(theme,network) {
  if(theme.saved)return theme;
  if(theme.pending)await theme.pending;
  return materialize(theme,reader(network));
}
export async function restore(saved,builtins){
  if(!enabled || !saved || !Array.isArray(saved.parts))return;
  const [entry]=checkIndex({schema:1,themes:[saved.entry]},registry,builtins.map(t=>t.id));
  return materialize(describe(entry),(_,n)=>n===undefined?saved.manifest:saved.parts[n]);
}
