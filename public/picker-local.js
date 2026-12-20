export function localName(value,max,token) {
  if (typeof value!=='string' || !value.trim() || value.length>max || value.includes(token) ||
      /[<>\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]|\/\/|(?:data|blob|file):|(?:github_pat_|gh[pousr]_|sk-[\w-]{10,})|(?:api[ _-]?key|password|token|secret)\s*[:=]/i.test(value)) {
    throw Error('请在工作室检查主题和图标名称，移除网址或密钥后重试');
  }
  return value.trim();
}

// Both the trusted click and later syncs apply identical limits. Never send
// a partial theme or any fields outside the original transfer format.
export async function readLocalTheme({id,name,revision},token,pageAt,active,withKeys,progress) {
  if (!active() || !Number.isSafeInteger(id) || id<=0 || typeof revision!=='string' ||
      !/^[a-f0-9]{64}$/.test(revision)) throw Error('无法读取主题，请重新连接');
  const theme={id,name:localName(name,80,token),revision,items:[]},keys=[],revised=[];
  const encoder=new TextEncoder();
  let total, bytes=encoder.encode(JSON.stringify({type:'picker-local-theme',theme})).length;
  if(withKeys)bytes+=256; // envelope, grant and built-in slug
  do {
    const offset=theme.items.length;
    const page=await pageAt(offset);
    if (!active()) return;
    if (!Number.isInteger(page.total) || page.total<1 || page.total>512) throw Error('本机应用支持 1–512 个图标');
    total??=page.total;
    if (page.revision!==revision || page.total!==total || !Array.isArray(page.icons) ||
        page.icons.length!==Math.min(8,total-offset) ||
        (withKeys && (!Array.isArray(page.keys) || page.keys.length!==page.icons.length))) throw Error('主题已更新，请刷新后重试');
    for (const [index,{name,src}] of page.icons.entries()) {
      if (typeof src!=='string' || src.length>393216+22 || !/^data:image\/png;base64,[A-Za-z0-9+/]+={0,2}$/.test(src)) {
        throw Error('预览图标无效，请在工作室重新保存');
      }
      if(withKeys){
        const key=page.keys[index];
        if(key!==null && (typeof key!=='string' || key.length>64 || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(key)))throw Error('图标标识无效');
        if(key && page.icons[index].revised===true)revised.push(key);
        keys.push(key);
        bytes+=JSON.stringify(key).length+1;
      }
      const item={name:localName(name,256,token),src};
      bytes+=src.length+encoder.encode(JSON.stringify({name:item.name,src:''})).length+(theme.items.length?1:0);
      if (bytes>64*1024*1024) throw Error('主题超过本机应用的 64 MiB 上限');
      theme.items.push(item);
    }
    progress?.(theme.items.length,total);
  } while (theme.items.length<total);
  return withKeys?{theme,keys,...(revised.length?{revised}:{})}:{theme};
}

// The native editor has read-only access to the paired catalogue. The
// frame owns the credential and never forwards a host-provided origin.
export async function editorCatalog(request,context,token,active,call) {
  const read=async extra=>{
    if(!active())throw Error();
    return call('catalog',{...context,...extra});
  };
  if(request.theme===undefined){
    const {themes,stamp}=await read({since:request.since});
    const safe=[];
    for(const {id,name,revision,base,themeCode} of themes){
      try {safe.push({id,name:localName(name,80,token),revision,base,...(/^sun-[a-f0-9]{24}$/.test(themeCode)?{themeCode}:{})})}
      catch {} // An invalid label must not hide unrelated themes.
    }
    return {themes:safe,stamp};
  }
  const {theme,revision,known}=request;
  if(!Number.isSafeInteger(theme) || theme<1 || !/^[a-f0-9]{64}$/.test(revision) ||
    !Array.isArray(known) || known.length>4096)throw Error();
  const live=request.type==='picker-catalog';
  const manifest=await read({theme,revision,live});
  if(live && manifest.stale)return {stale:true};
  const {items}=manifest;
  if(!Array.isArray(items) || !items.length || items.length>512)throw Error();
  const available=new Set(known);
  const defaults=new Set(Array.isArray(request.defaults)?request.defaults:[]);
  // Keep original indices for the paged API. A key in the local library
  // can still point at a different drawing in this Studio installation.
  const rows=items.map(({name,key,hash,revised})=>({name:localName(name,100,token),key,hash,
    ...(revised===true && key?{revised:true}:{})}));
  const include=row=>row.revised || !defaults.has(row.key);
  const missing=[];
  for(const [index,row] of rows.entries())if(include(row) && !available.has(row.hash))missing.push(index);
  let size=0;
  for(let i=0;i<missing.length;i+=8){
    const indices=missing.slice(i,i+8);
    const page=await read({theme,revision,indices,live});
    if(live && page.stale)return {stale:true};
    const {icons}=page;
    if(icons.length!==indices.length)throw Error();
    for(const [j,src] of icons.entries()){
      if(typeof src!=='string' || src.length>393216+22 || !/^data:image\/png;base64,[A-Za-z0-9+/]+={0,2}$/.test(src))throw Error();
      size+=src.length;
      if(size>64*1024*1024)throw Error();
      rows[indices[j]].src=src;
    }
  }
  return {items:rows.filter(include)};
}
