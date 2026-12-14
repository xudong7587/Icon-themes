// The optional dock variant uses a dedicated bottom-right launcher.
import {ThemeCard as StandardCard} from './card.js';
import {bindFloatingPanel} from './themes.js';

export class ThemeCard extends StandardCard {
  connectedCallback() {
    super.connectedCallback();
    const tile = this.closest('.item-card-box');
    const neighbor = this.closest('.sun-main')?.querySelector('.fixed-element .float-btn');
    if (!tile || !neighbor) return; // Keep the regular widget on unsupported SunPanel layouts.
    const launcher = document.createElement('button');
    launcher.type = 'button';
    launcher.title = '选择图标主题';
    launcher.setAttribute('aria-label', launcher.title);
    launcher.setAttribute('aria-expanded', 'false');
    launcher.className = 'float-btn flex items-center justify-center';
    for (const {name} of neighbor.attributes) if (name.startsWith('data-v-')) launcher.setAttribute(name, '');
    launcher.style.cssText = `display:grid;place-items:center;position:fixed;z-index:999;
      right:max(16px,env(safe-area-inset-right));bottom:max(16px,env(safe-area-inset-bottom));
      width:44px;height:44px;padding:0;border:0;border-radius:11px;cursor:pointer;
      background:transparent;filter:drop-shadow(0 2px 4px #0003)`;
    const image = new Image(44,44);
    image.alt = '';
    image.draggable = false;
    image.src = this.getAssetPath('icon.png');
    launcher.append(image);
    this.releasePanel=bindFloatingPanel(launcher,()=>this);
    document.body.append(launcher);
    this.launcher = launcher;
    this.tile = tile;
    this.previousDisplay = tile.style.display;
    tile.style.display = 'none';
  }
  updated(changed) {
    super.updated(changed);
    if (this.launcher && changed.has('spCtx')) {
      this.launcher.firstElementChild.src = this.getAssetPath('icon.png');
    }
  }
  disconnectedCallback() {
    this.releasePanel?.();
    this.launcher?.remove();
    if (this.tile) this.tile.style.display = this.previousDisplay;
    super.disconnectedCallback();
  }
}
