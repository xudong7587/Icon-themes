import {html,nothing} from 'lit';

// Viewport width, never the width of the theme popup.
const fields=[
  ['size','图标大小',44,92,68],
  ['gap','网格间距',8,36,18]
];
let layout;
export function bindLayout(cache){
  const media=matchMedia('(max-width: 960px)');
  const style=document.createElement('style');
  document.head.append(style);
  const values={narrow:{},wide:{}},listeners=new Set();
  const mode=()=>media.matches?'narrow':'wide';
  const key=scope=>'icon-grid-v1-'+scope;
  let writes=Promise.resolve(),error='';
  function paint(){
    const {size,gap}=values[mode()];
    const grid='.sun-main .item-card-container.item-card-no-drag';
    // Keep room for Sun-Panel's widest widgets, even at 320px.
    style.textContent=size||gap?`
      .sun-main .item-card-group-box{container-type:inline-size}
      ${grid}{
        width:100%!important;min-width:0!important;
        --grid-gap-x:${gap||18}px!important;
        --grid-gap-y:${gap||18}px!important;
        --grid-unit-size:min(${size||68}px, calc((100cqi - 8px - ${3*(gap||18)}px)/4))!important;
        grid-template-columns:repeat(auto-fill,var(--grid-unit-size))!important;
        grid-auto-rows:var(--grid-unit-size)!important;
        justify-content:center!important;
      }
    `:'';
    for(const fn of listeners)fn();
  }
  function change(value){
    const scope=mode();
    values[scope]=value;
    error='';
    paint();
    writes=writes.then(async()=>{
      if(!cache)throw Error();
      await cache.set(key(scope),value);
    }).catch(()=>{
      if(layout===state && scope===mode()){
        error='当前页面已更新，未能保存布局';
        paint();
      }
    });
  }
  const state=layout={values,mode,change,listeners,get error(){return error}};
  for(const scope of Object.keys(values)){
    const initial=values[scope];
    cache?.get(key(scope)).then(saved=>{
      if(layout!==state || values[scope]!==initial || !saved)return;
      for(const [field,,min,max] of fields){
        const n=saved[field];
        if(Number.isInteger(n) && n>=min && n<=max)initial[field]=n;
      }
      if(scope===mode())paint();
    }).catch(()=>{});
  }
  media.addEventListener('change',paint);
  return ()=>{
    media.removeEventListener('change',paint);
    style.remove();
    listeners.clear();
    if(layout===state)layout=undefined;
  };
}
export function watchLayout(fn){
  const state=layout;
  state?.listeners.add(fn);
  return ()=>state?.listeners.delete(fn);
}
export function layoutControls(){
  if(!layout)return nothing;
  const scope=layout.mode(),value=layout.values[scope];
  return html`<details class="icon-grid">
    <summary>图标微调 · ${scope==='narrow'?'窄屏':'桌面'}</summary>
    ${fields.map(([field,label,min,max,defaultValue])=>html`
      <label>${label}<span>${value[field]===undefined && !value.size && !value.gap?'默认':(value[field]??defaultValue)+' px'}</span>
        <input type="range" aria-label=${label} min=${min} max=${max} step="1"
          .value=${String(value[field]??defaultValue)}
          @input=${event=>layout.change({...value,[field]:event.target.valueAsNumber})}>
      </label>`)}
    <button type="button" @click=${()=>layout.change({})}>恢复当前布局默认值</button>
    ${layout.error?html`<p role="status">${layout.error}</p>`:nothing}
  </details>`;
}
