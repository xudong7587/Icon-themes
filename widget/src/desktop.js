// Sun-Panel loads a micro-app only while a widget is mounted. Let the
// browser reflow its normal grid without deleting or moving the widget.
// A missing toolbar, sorting mode or a different host layout keeps the tile.
const preference='show-desktop-icon-v1';
export let desktop;
export function bindDesktop(button,cache) {
  const style=document.createElement('style');
  style.textContent=`
    .sun-main:has(> .fixed-element [data-sunny-toolbar-only])
    .item-card-container.item-card-no-drag > .item-card-box:has([data-sunny-themes-card]) {
      display:none!important;
    }`;
  document.head.append(style);
  let edited=false;
  const state=desktop={
    show:false,
    async toggle(){
      edited=true;
      state.show=!state.show;
      sync();
      try {
        if(!cache)throw Error();
        await cache.set(preference,state.show);
      }catch{throw Error('当前页面已更新，浏览器未能保存桌面图标设置')}
    }
  };
  function sync(){
    button.toggleAttribute('data-sunny-toolbar-only',!state.show && button.getClientRects().length>0);
  }
  const observer=new ResizeObserver(sync);
  observer.observe(button);
  cache?.get(preference).then(saved=>{
    if(desktop!==state || edited)return;
    state.show=saved===true;
    sync();
  }).catch(()=>{});
  return ()=>{
    observer.disconnect();
    style.remove();
    if(desktop===state)desktop=undefined;
  };
}
