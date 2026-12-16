import {attachCard,detachCard} from './local-theme.js';
import {bindDesktop} from './desktop.js';
import {bindFloatingPanel} from './themes.js';
import {watchEditor} from './editor.js';
import {openEditorPicker} from './chooser.js';
import {warmPreviews} from './gallery.js';
import {SunPanelWidgetElement} from '@sun-panel/micro-app';
import {css, html} from 'lit';

const cards=new Set();
let stopEditor,stopShortcut;

// Keep one compact picker under the native toolbar, separate from the
// resizable SDK window launched from the grid widget.
function toolbarShortcut(main,cache) {
  if(!main)return;
  const button=document.createElement('button');
  button.type='button';
  button.title='Icon-themes · 图标主题';
  button.setAttribute('aria-label','打开 Icon-themes');
  button.setAttribute('aria-haspopup','dialog');
  button.className='float-btn flex items-center justify-center';
  button.style.cssText='display:grid;place-items:center;width:42px;height:42px;padding:0;border:0;cursor:pointer;color:white';
  // The toolbar shares Sun-Panel's 21px monochrome glyphs. Keep the full
  // colour app icon on the widget itself.
  button.innerHTML='<svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M12 3a9 9 0 1 0 0 18h1a2 2 0 0 0 1.5-3.3 1.7 1.7 0 0 1 1.3-2.8h1.7A3.5 3.5 0 0 0 21 11.4C21 6.7 17 3 12 3Z"/><g fill="currentColor" stroke="none"><circle cx="7.4" cy="12" r="1.2"/><circle cx="9.4" cy="8" r="1.2"/><circle cx="14" cy="7.5" r="1.2"/><circle cx="17.3" cy="10.5" r="1.2"/></g></svg>';
  const release=bindFloatingPanel(button,()=>cards.values().next().value,true);
  const releaseDesktop=bindDesktop(button,cache);
  const observer=new MutationObserver(mount);
  function mount(){
    if(button.isConnected)return;
    observer.disconnect();
    observer.observe(main,{childList:true});
    const bar=main.querySelector(':scope > .fixed-element');
    if(!bar)return;
    observer.observe(bar,{childList:true,subtree:true});
    const first=bar.querySelector('.float-btn');
    if(!first)return;
    for(const {name} of first.attributes)if(name.startsWith('data-v-'))button.setAttribute(name,'');
    first.before(button);
  }
  mount();
  return ()=>{observer.disconnect();release();releaseDesktop();button.remove()};
}

export class ThemeCard extends SunPanelWidgetElement {
  onInitialized() {
    attachCard(this);
    cards.add(this);
    if(!__DOCK__){
      this.setAttribute('data-sunny-themes-card','');
      stopShortcut??=toolbarShortcut(this.closest('.sun-main'),this.spCtx?.api?.localCache?.user);
    }
    warmPreviews(file=>this.getAssetPath(file));
    stopEditor??=watchEditor(options=>{
      const card=cards.values().next().value;
      const api=card.spCtx?.api;
      return openEditorPicker(options,file=>card.getAssetPath(file),api?.localCache?.user,
        __ACCOUNT_CATALOG__ ? api?.dataNode?.user : undefined);
    });
  }
  disconnectedCallback() {
    if(!__DOCK__)this.removeAttribute('data-sunny-themes-card');
    cards.delete(this);
    if(!cards.size){
      stopEditor?.();stopEditor=undefined;
      stopShortcut?.();stopShortcut=undefined;
    }
    detachCard(this);
    super.disconnectedCallback();
  }
  static styles = css`
    :host {display:block;height:100%}
    button {display:block;width:100%;height:100%;padding:0;border:0;border-radius:18%;
      background:transparent;cursor:pointer}
    button:hover img {filter:brightness(1.06)}
    button:active img {filter:brightness(.94)}
    button:focus-visible {outline:2px solid currentColor;outline-offset:-3px}
    img {display:block;object-fit:contain;height:100%;width:100%}
  `;
  render() {
    return html`<button type="button" @click=${this.open} aria-label="选择图标主题" title="Icon-themes">
      <img alt="" draggable="false" src=${this.getAssetPath('icon.png')}>
    </button>`;
  }
  open() {
    this.spCtx.api.window.open({
      componentName: 'themes-picker', title: 'Icon-themes',
      windowConfig: {width: Math.min(innerWidth - 16, 960), height: Math.min(innerHeight - 16, 800),
        showFullscreenBtn: true, resize: true, showMask: true, closeOnMask: true}
    });
  }
}
