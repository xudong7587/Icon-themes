// Offline integration only. The store package uses the documented window API instead.
import {ThemeCard as StandardCard} from './card.js';
import {StudioPanel} from './themes.js';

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
    launcher.onclick = this.toggle;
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
  toggle = () => {
    if (this.panel) return this.close();
    this.host = document.createElement('div');
    document.body.append(this.host);
    this.panel = new StudioPanel(this.host, this, {
      anchor: this.launcher, close: this.close, applied: () => location.reload()
    });
    window.addEventListener('pointerdown',this.outside,true);
    this.launcher.setAttribute('aria-expanded', 'true');
  };
  outside = event => {
    if (!this.panel || this.panel.expanded || this.panel.drag || event.button!==0 || !event.isPrimary) return;
    const path=event.composedPath();
    if (path.includes(this.host) || path.includes(this.launcher) || path.some(node=>node.localName==='dialog')) return;
    this.close();
  };
  close = () => {
    window.removeEventListener('pointerdown',this.outside,true);
    this.panel?.destroy(); this.panel = null;
    this.host?.remove(); this.host = null;
    this.launcher?.setAttribute('aria-expanded', 'false');
  };
  disconnectedCallback() {
    this.close();
    this.launcher?.remove();
    if (this.tile) this.tile.style.display = this.previousDisplay;
    super.disconnectedCallback();
  }
}
