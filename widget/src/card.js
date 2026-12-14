import {attachCard,detachCard} from './local-theme.js';
import {watchEditor} from './editor.js';
import {openEditorPicker} from './chooser.js';
import {warmPreviews} from './gallery.js';
import {SunPanelWidgetElement} from '@sun-panel/micro-app';
import {css, html} from 'lit';

const cards=new Set();
let stopEditor;
export class ThemeCard extends SunPanelWidgetElement {
  onInitialized() {
    attachCard(this);
    cards.add(this);
    warmPreviews(file=>this.getAssetPath(file));
    stopEditor??=watchEditor(options=>openEditorPicker(options,file=>cards.values().next().value.getAssetPath(file)));
  }
  disconnectedCallback() {
    cards.delete(this);
    if(!cards.size){stopEditor?.();stopEditor=undefined}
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
