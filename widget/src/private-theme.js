import {imageBytes} from '../../scripts/catalog-market.mjs';
import {lookupService} from './recommend.js';

const prefix='data:image/png;base64,';
const encoder=new TextEncoder();
const fold=text=>text.normalize('NFKC').toLowerCase().replace(/[\s._·‐‑–—-]/gu,'');
const slug=/^[a-z0-9]+(?:-[a-z0-9]+)*$/;
function check(ok,message='工作室主题数据无效') {
  if(!ok)throw Error(message);
}
function exact(value,fields) {
  check(value && typeof value==='object' && !Array.isArray(value) &&
    Object.keys(value).length===fields.length && fields.every(key=>Object.hasOwn(value,key)));
}
function label(value,max) {
  check(typeof value==='string' && value.length<=max && value.trim() &&
    !/[<>\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/u.test(value) &&
    !/\/\/|(?:data|blob|file):|(?:github_pat_|gh[pousr]_|sk-[\w-]{10,})|(?:api[ _-]?key|password|token|secret)\s*[:=]/i.test(value),
    '工作室主题或图标名称无效');
  return value.trim();
}

// FNV-1a 128 is only a stable local identifier, never an authorization check.
// Use the same algorithm on HTTP LANs where crypto.subtle isn't available.
function identifier(value) {
  let hash=0x6c62272e07bb014262b821756295c58dn;
  for(const byte of encoder.encode(value))
    hash=BigInt.asUintN(128,(hash^BigInt(byte))*0x1000000000000000000013bn);
  return hash.toString(16).padStart(32,'0');
}

// Old Studio-only picks have no public key. Promote a saved key only
// when one unambiguous project now owns the original name or alias.
export function adoptedKeys(registry){
  const replacements=new Map();
  for(const [key,row] of registry){
    for(const name of [key,row.title,...(row.aliases||[])]){
      const legacy='custom-'+identifier(fold(name));
      replacements.set(legacy,replacements.has(legacy) && replacements.get(legacy)!==key?null:key);
    }
  }
  return replacements;
}

export function studioIdentifier(origin,profile,id) {
  return 'sun-private-'+identifier(JSON.stringify([origin,profile,id]));
}

const crcTable=Uint32Array.from({length:256},(_,n)=>{
  for(let b=0;b<8;b++)n=(n>>>1)^((n&1)?0xedb88320:0);
  return n;
});
async function decode({src}) {
  try {
    const base64=src.slice(prefix.length);
    const bytes=imageBytes(base64,256);
    // Some decoders ignore bad checksums or accept noncanonical padding.
    if(base64.endsWith('='))check(btoa(atob(base64.slice(-4)))===base64.slice(-4));
    const view=new DataView(bytes.buffer);
    for(let i=8;i<bytes.length;){
      const end=i+8+view.getUint32(i);
      let crc=0xffffffff;
      for(let j=i+4;j<end;j++)crc=(crc>>>8)^crcTable[(crc^bytes[j])&255];
      check((~crc>>>0)===view.getUint32(end));
      i=end+4;
    }
    if(typeof createImageBitmap==='function'){
      const image=await createImageBitmap(new Blob([bytes],{type:'image/png'}));
      try { check(image.width===256 && image.height===256); }
      finally { image.close(); }
    }else{
      const image=new Image();
      try {
        image.src=src;
        await image.decode();
        check(image.naturalWidth===256 && image.naturalHeight===256);
      }finally{image.removeAttribute('src');}
    }
  }catch{throw Error('工作室图标必须是完整的 256×256 PNG');}
}

function mapItems(input,registry,keys,bundled) {
  // Old installations can have two titles differing only in case. Prefer
  // an explicit catalog identity to guessing ownership from a display name.
  if(keys!==undefined)check(Array.isArray(keys)&&keys.length===input.length);
  const assigned=new Set();
  const owners=new Map(),names=new Set();
  let total=0;
  const rows=[];
  for(const [i,item] of input.entries()){
    exact(item,['name','src']);
    const key=keys?.[i];
    if(keys && key!==null){
      check(typeof key==='string' && key.length<=64 && slug.test(key) && !assigned.has(key));
      assigned.add(key);
    }
    const original=label(item.name,100),src=item.src;
    const known=registry.get(key),inferred=lookupService(registry,original);
    const service=known || inferred;
    const name=known && inferred && inferred.key!==key?known.title:original;
    const token=fold(name);
    check(token && !names.has(token),'请先在工作室中区分重名图标');
    names.add(token);
    check(typeof src==='string' && (bundled?.has(src) || src.startsWith(prefix) && src.length<=prefix.length+393216),'工作室图标地址或大小无效');
    total+=src.length+encoder.encode(item.name).length;
    check(total<=64*1024*1024,'工作室主题超过 64 MiB');
    rows.push({name,src,token,service});
    // Keep a separate drawing for each explicit alias. Assign the standard
    // key to its own name first, then its title, then a stable alias.
    if(service){
      const key=fold(service.key),owner=owners.get(key);
      const priority=known?3:token===key?2:token===fold(service.title)?1:0;
      if(!owner || priority>owner.priority || (priority===owner.priority && token<owner.token))
        owners.set(key,{token,priority});
    }
  }
  const reserved=new Set([...names,...owners.keys()]);
  return rows.map(({name,src,token,service})=>{
    const standard=service && owners.get(fold(service.key)).token===token;
    const key=standard?service.key:'custom-'+identifier(token);
    check(slug.test(key) && key.length<=64);
    if(!standard){
      check(!reserved.has(fold(key)) && !registry.has(key),'工作室图标标识冲突');
      reserved.add(fold(key));
    }
    const aliases=[];
    if(standard)for(const text of [service.title,...(service.aliases||[])]){
      const alias=fold(text);
      if(!reserved.has(alias)){
        reserved.add(alias);
        aliases.push(text);
      }
    }
    return bundled?.has(src)?{name,key,aliases,file:src}:{name,key,aliases,src};
  });
}

// Editor-only inventories can reuse exact, bundled WebPs. Persisted Studio
// selections must still be self-contained and always pass PNG validation.
export async function editorItems(input,registry,keys,bundled) {
  check(Array.isArray(input) && input.length>0 && input.length<=512,'工作室主题需要 1–512 个图标');
  const items=mapItems(input,registry,keys,bundled);
  const images=items.filter(item=>item.src);
  for(let i=0;i<images.length;i+=4)await Promise.all(images.slice(i,i+4).map(decode));
  return items;
}

export function withAlternatives(items,base) {
  if(!base)return;
  const services=new Map(base.items.map(item=>[item.key,item]));
  for(const item of items){
    const bundled=services.get(item.key);
    item.alternatives=bundled?.alternatives;
    item.previousAlternatives=bundled?.previousAlternatives;
  }
}

export async function privateTheme(raw,studio,profile,registry,keys,hasBase=false) {
  exact(raw,['id','name','revision','items']);
  const {id,revision}=raw,name=label(raw.name,80);
  check(Number.isSafeInteger(id) && id>0 && typeof revision==='string' && /^[a-f0-9]{64}$/i.test(revision));
  check(typeof studio==='string' && studio.length<=2048 && /^https?:\/\//.test(studio) &&
    typeof profile==='string' && /^[a-f0-9]{32}$/.test(profile));
  let origin;
  try{origin=new URL(studio).origin;}catch{throw Error('工作室来源无效');}
  check(studio===origin || studio===origin+'/','工作室来源无效');
  const items=hasBase && Array.isArray(raw.items) && !raw.items.length && Array.isArray(keys) && !keys.length ? [] : await editorItems(raw.items,registry,keys);
  return {id:studioIdentifier(origin,profile,id),name,private:true,revision,items};
}
