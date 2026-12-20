import {libraryImage} from './default-library.js';
import {readIconBinding,validKey,validTheme} from '../../scripts/catalog-binding.mjs';

// Sun-Panel 2.0.2 renders its add/edit dialog outside .sun-main. Limit the
// integration to the image-address row of the native link form. Leave the
// upload request, Save button and unrelated dialogs to Sun-Panel.
const formSelector='.edit-template-container form';
const uploadSelector=formSelector+' .n-upload input[type=file]';
const rowClass='sunny-icon-sources';
const style=`
.${rowClass} {flex-wrap:wrap;align-items:center}
.${rowClass} > .n-input {flex:1 1 166px;min-width:0}
.${rowClass} > .n-upload {width:auto;flex:none}
.${rowClass} > .sunny-icon-choose {display:inline-flex;align-items:center;justify-content:center;gap:4px;
  min-height:28px;padding:0 8px;cursor:pointer;white-space:nowrap;color:inherit;
  font:inherit;font-size:14px;line-height:1.2;border-radius:10px;border:1px solid currentColor;
  border-color:color-mix(in srgb,currentColor 20%,transparent);background:transparent}
.${rowClass} > .sunny-icon-choose:hover {border-color:currentColor}
.${rowClass} > .sunny-icon-choose:focus-visible {outline:2px solid currentColor;outline-offset:1px}
@media (max-width:560px) {
 .${rowClass} > .n-input {flex-basis:100%;margin-right:0}
 .${rowClass} > .sunny-icon-choose {font-size:13px;padding-inline:6px}
}
@media (max-width:385px) {
 .${rowClass} > .sunny-icon-choose svg {display:none}
 .${rowClass} > .sunny-icon-choose,.${rowClass} .n-button {font-size:12px;padding-inline:5px}
}`;

// Prepare a static file for the host's authenticated native uploader.
async function iconFile({src,themeId,key,alternate}) {
  if (typeof src!=='string' || !validTheme(themeId) || !validKey(key))
    throw Error('图标来源不正确，请重新选择');
  const binding=new URLSearchParams({'icon-themes':themeId,key});
  if (alternate || !/^data:image\/(?:png|webp);base64,[A-Za-z0-9+/]+=*$/.test(src)) {
    const uri=new URL(src,location.href);
    const asset=/\/icons\/([a-f0-9]{64})\.webp$/.exec(uri.pathname);
    if (uri.origin!==location.origin || uri.username || uri.password ||
        !/^https?:$/.test(uri.protocol) || !asset)
      throw Error('图标地址不属于当前主题');
    if (alternate) binding.set('alt',asset[1]);
    src=libraryImage('icons/'+asset[1]+'.webp') || src;
  }
  const image=new Image();
  image.src=src;
  await image.decode().catch(()=>{throw Error('无法加载图标，请重新选择');});
  if (image.naturalWidth!==256 || image.naturalHeight!==256) throw Error('图标尺寸不正确');
  const canvas=document.createElement('canvas');
  canvas.width=canvas.height=256;
  canvas.getContext('2d').drawImage(image,0,0);
  const blob=await new Promise(resolve=>canvas.toBlob(resolve,'image/png'));
  if(!blob)throw Error('浏览器无法转换该图标');
  return {file:new File([blob],'icon.png',{type:'image/png'}),binding};
}

async function uploadIcon(upload,field,file,before,valid){
  if(upload.disabled || typeof DataTransfer!=='function')throw Error('请使用本地上传');
  const transfer=new DataTransfer();
  transfer.items.add(file);
  upload.files=transfer.files;
  upload.dispatchEvent(new Event('change',{bubbles:true}));
  // Sun-Panel owns the upload, authentication and resulting path. Wait for
  // Vue to commit it before adding the binding. Never submit the form here.
  const deadline=Date.now()+20000;
  while(Date.now()<deadline){
    await new Promise(resolve=>setTimeout(resolve,75));
    if(!valid())return;
    if(field.value===before || !field.value)continue;
    const path=field.value;
    if(!/^\/uploads\/[a-zA-Z0-9_/-]+\.(?:png|webp|jpe?g)$/i.test(path))
      throw Error('请核对本地上传返回的图片地址');
    return path;
  }
  throw Error('未收到 Sun-Panel 的上传结果，请检查上传权限或稍后重试');
}

function mount(upload,openPicker) {
  const form=upload.closest('form');
  const row=upload.closest('.n-upload').parentElement;
  const field=row.querySelector(':scope > .n-input input:is([type=text],[type=url])');
  const imageMode=form.querySelector('input[type=radio][name=iconType][value="2"]');
  if (!field || !imageMode || row.classList.contains(rowClass)) return;
  const anchor=document.createElement('button');
  anchor.type='button';
  anchor.className='sunny-icon-choose';
  anchor.innerHTML='<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true">'+
    '<path d="M12 3a9 9 0 1 0 0 18h1a2 2 0 0 0 1.5-3.5 2 2 0 0 1 1.5-3.4h1A4 4 0 0 0 21 10c0-4-4-7-9-7Z"/>'+
    '<circle cx="7.5" cy="12" r=".7"/><circle cx="10.5" cy="8" r=".7"/><circle cx="15.5" cy="8.5" r=".7"/></svg>从 Icon-themes 获取';
  anchor.setAttribute('aria-haspopup','dialog');
  row.classList.add(rowClass);
  upload.closest('.n-upload').after(anchor);
  let cancel;
  const valid=()=>anchor.isConnected && row.contains(upload) && row.contains(field) && form.contains(imageMode);
  anchor.onclick=()=>{
    cancel?.();
    const before=field.value;
    const title=form.querySelector('input[type=text][maxlength="20"]');
    cancel=openPicker({
      name:title?.value.trim()||'',anchor,binding:readIconBinding(before),
      async onSelect(icon) {
        const {file,binding}=await iconFile(icon);
        if (icon.isOpen && !icon.isOpen()) return;
        if (!valid() || !imageMode.checked || field.readOnly || field.disabled || field.value!==before)
          throw Error('图标表单已改变，请重新打开选择器');
        const path=await uploadIcon(upload,field,file,before,()=>valid() && imageMode.checked &&
          !field.disabled && !field.readOnly && (!icon.isOpen || icon.isOpen()));
        if(!path || field.value!==path)return;
        field.value=path+'#'+binding;
        field.dispatchEvent(new Event('input',{bubbles:true}));
      }
    });
  };
  return {valid,remove(){
    cancel?.();
    anchor.remove();
    row.classList.remove(rowClass);
  }};
}

export function watchEditor(openPicker) {
  const sheet=document.createElement('style');
  sheet.textContent=style;
  document.head.append(sheet);
  const active=new Map();
  function refresh() {
    for (const [upload,entry] of active) if (!entry.valid()) {
      active.delete(upload);
      entry.remove();
    }
    for (const upload of document.querySelectorAll(uploadSelector)) if (!active.has(upload)) {
      const entry=mount(upload,openPicker);
      if (entry) active.set(upload,entry);
    }
  }
  const observer=new MutationObserver(records=>{
    for (const entry of active.values()) if (!entry.valid()) return refresh();
    for (const event of records) for (const node of event.addedNodes) {
      // The host may insert the upload, address field and image radio in separate renders.
      if (node.nodeType===1 && (node.matches('input') || node.querySelector('input')) &&
          (node.closest(formSelector) || node.querySelector(formSelector))) return refresh();
    }
  });
  observer.observe(document.body,{childList:true,subtree:true});
  refresh();
  return ()=>{
    observer.disconnect();
    for (const entry of active.values()) entry.remove();
    active.clear();
    sheet.remove();
  };
}
