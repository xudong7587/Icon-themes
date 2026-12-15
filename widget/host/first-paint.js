// Optional Sun-Panel V2 /custom/index.js snippet. The host executes this
// before Vue mounts the dashboard, even on a cold micro-app cache.
;(() => {
  const id='sunny-icon-start';
  if(document.getElementById(id))return;
  const style=document.createElement('style');
  style.id=id;
  const selector='.sun-main .item-card-box > .item-card-content > .app-icon .item-icon';
  style.textContent=selector+'{opacity:0!important;transition:none!important}';
  document.head.append(style);

  // Start the safety deadline at card mount, not during slow page downloads.
  // Icon-themes takes over synchronously. With a missing or broken widget the
  // dashboard still works, without consulting any account or storage keys.
  const observer=new MutationObserver(()=>{
    if(style.isConnected && !document.querySelector(selector))return;
    observer.disconnect();
    clearTimeout(deadline);
    if(style.isConnected)setTimeout(()=>{style.textContent=''},3000);
  });
  const deadline=setTimeout(()=>{observer.disconnect();style.textContent=''},30000);
  observer.observe(document.body,{childList:true,subtree:true});
})();
