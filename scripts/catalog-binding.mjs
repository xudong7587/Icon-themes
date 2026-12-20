const slug=/^[a-z0-9]+(?:-[a-z0-9]+)*$/;
export const validKey=value=>typeof value==='string' && value.length<=64 && slug.test(value);
export const validTheme=value=>validKey(value) && value.startsWith('sun-');

// Fragments never change the requested PNG or its HTTP cache key. The
// monotonic stamp belongs to Studio, not to the clock on a viewing device.
export function readStudioIcon(src) {
  if(typeof src!=='string'||!src.startsWith('/uploads/sunny-icons/'))return;
  const match=/^\/uploads\/sunny-icons\/([a-f0-9]{64})\.png(?:#icon-themes-(?:key=([a-z0-9-]{1,64})|(write|icon)=([1-9][0-9]{12,14})(?:&key=([a-z0-9-]{1,64}))?))?$/.exec(src);
  if(!match)return;
  const key=match[2]||match[5];
  if(key&&!validKey(key))return;
  return {hash:match[1],key,single:match[3]==='icon',write:Number(match[4]||0)};
}

// A saved image works without the plugin. Its URL fragment lets the next
// theme reuse the chosen service, even on a renamed or newly created card.
export function readIconBinding(src) {
  if (typeof src!=='string') return;
  // Only Studio's content-addressed files can carry a write-back binding.
  if (src.startsWith('/uploads/sunny-icons/')) {
    const key=readStudioIcon(src)?.key;
    if (key) return {key};
    return;
  }
  // Legacy cards use inline images. Newer Sun-Panel versions require a file.
  if (!/^data:image\/(?:webp|png);base64,/.test(src) &&
      !/^\/uploads\/[a-zA-Z0-9_/-]+\.(?:png|webp|jpe?g)#icon-themes=/i.test(src)) return;
  const index=src.indexOf('#');
  if (index<0 || src.length-index>224 || !src.startsWith('#icon-themes=',index)) return;
  const fields=new URLSearchParams(src.slice(index+1));
  const themeId=fields.get('icon-themes'), key=fields.get('key')??undefined;
  if (!validTheme(themeId) || (key!==undefined && !validKey(key))) return;
  // An alternate is tied to the service and the selected artwork, never its
  // position in a particular release. The saved image remains self-contained.
  const alt=fields.get('alt');
  if (alt!==null) {
    if (!key || fields.size!==3 || !/^[a-f0-9]{64}$/.test(alt)) return;
    return {themeId,key,alt};
  }
  if (fields.size!==(key?2:1)) return;
  return {themeId,key};
}
