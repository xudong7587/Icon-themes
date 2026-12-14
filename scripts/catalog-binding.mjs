const slug=/^[a-z0-9]+(?:-[a-z0-9]+)*$/;
export const validKey=value=>typeof value==='string' && value.length<=64 && slug.test(value);
export const validTheme=value=>validKey(value) && value.startsWith('sun-');

// A saved image works without the plugin. Its URL fragment lets the next
// theme reuse the chosen service, even on a renamed or newly created card.
export function readIconBinding(src) {
  if (typeof src!=='string') return;
  // Only Studio's content-addressed files can carry a write-back binding.
  if (src.startsWith('/uploads/sunny-icons/')) {
    const result=/^\/uploads\/sunny-icons\/[a-f0-9]{64}\.png#icon-themes-key=([a-z0-9-]{1,64})$/.exec(src);
    if (result && validKey(result[1])) return {key:result[1]};
    return;
  }
  if (!/^data:image\/(?:webp|png);base64,/.test(src)) return;
  const index=src.indexOf('#');
  if (index<0 || src.length-index>160 || !src.startsWith('#icon-themes=',index)) return;
  const fields=new URLSearchParams(src.slice(index+1));
  const themeId=fields.get('icon-themes'), key=fields.get('key')??undefined;
  if (!validTheme(themeId) || (key!==undefined && !validKey(key)) || fields.size!==(key?2:1)) return;
  return {themeId,key};
}
