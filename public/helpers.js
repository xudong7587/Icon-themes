'use strict';
const studioExactCandidates=true;
let view='gallery',scope='sun',generationMode='whole';
const iconSize=640,$=id=>document.getElementById(id);
function el(tag,text,cls){const n=document.createElement(tag);if(text!==undefined)n.textContent=text;if(cls)n.className=cls;return n}
function button(label,fn,cls='mini-btn'){const b=el('button',label,cls);b.type='button';b.onclick=fn;return b}
async function api(path,data={}){
 const r=await fetch(path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)});
 if(r.status===401){location.reload();throw Error('请登录')}
 if(!r.ok)throw Error((await r.json()).error||'操作失败');return r.text()
}
function dialog(title){$('sheetTitle').textContent=title;$('content').replaceChildren();$('content').scrollTop=0;if(!$('sheet').open)$('sheet').showModal();return $('content')}
function render(){
 const main=document.querySelector('main');main.dataset.view=view;
 const generating=['sunpanel','panelicons'].includes(view);
 $('themeLookup').hidden=$('createIcons').hidden=view!=='gallery';
 $('generationModes').hidden=!generating;
 $('targets').hidden=!$('targetNas')||(view!=='gallery'&&!generating);
 $('themeSearch').value='';window.scrollTo(0,0);
 for(const [id,active] of [['gallery',view==='gallery'],['marketPage',view==='market'],['generatePage',generating],['preferences',view==='settings']]){
   $(id).setAttribute('aria-pressed',String(active));
   if(active)$(id).setAttribute('aria-current','page');else $(id).removeAttribute('aria-current');
 }
 for(const [id,active] of [['targetNas',scope==='nas'],['targetSun',scope==='sun'],['wholeMode',generationMode==='whole'],['matchMode',generationMode==='match']]){
   $(id)?.setAttribute('aria-pressed',String(active));
 }
}
async function galleryGrid(target,pick){
 const files=JSON.parse(await api('/'+scope+'/files')),box=el('div',undefined,'gallery-grid');target.replaceChildren(box);if(!files.drafts.length&&!files.library.length)target.textContent='图库中还没有图标。';
 for(const f of [...files.drafts,...files.library]){
  const draft=f.url.includes('-draft/'),urls=draft?(await sheetChoices(f.url)).map(c=>c.toDataURL('image/png')):[f.url];
  for(const src of urls){const b=button('',async()=>{if(draft)return pick(src);const image=new Image();image.src=src;await image.decode();const c=el('canvas');c.width=image.width;c.height=image.height;c.getContext('2d').drawImage(image,0,0);await pick(c.toDataURL())});const img=el('img');img.loading='lazy';img.width=64;img.height=64;img.src=src;b.setAttribute('aria-label','选择 '+f.name);b.append(img);box.append(b)}
 }
}
