import {gallery} from './gallery.js';
import {subscribe,changeTheme,selectedTheme,themes} from './local-theme.js';
import {enabled,catalog,observePreviews} from './community.js';
import {SunPanelPageElement} from '@sun-panel/micro-app';
import {html, render, css, nothing} from 'lit';
import * as icons from './icons.js';
import style from './panel.css?inline';

function normalize(input) {
  if (!input) return '';
  const url = new URL(input.trim());
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password ||
      url.pathname !== '/' || url.search || url.hash) throw Error('请填写工作室根地址，不含路径、账号或参数');
  if (location.protocol === 'https:' && url.protocol !== 'https:') throw Error('请为工作室配置 HTTPS 后再连接');
  if (url.origin === location.origin) throw Error('请填写工作室的独立地址，不能与 SunPanel 同源');
  return url.origin;
}

export class StudioPanel {
  constructor(host, context, {anchor, close, applied} = {}) {
    this.host = host;
    this.root = host.attachShadow({mode: 'open'});
    this.cache = context?.spCtx?.api?.localCache?.user;
    this.network=context?.spCtx?.api?.network;
    this.asset = file=>context.getAssetPath(file);
    this.unsubscribe=subscribe(()=>{if (!this.destroyed && this.panel && this.local) this.draw()});
    this.anchor = anchor;
    this.close = close;
    this.applied = applied;
    this.width = anchor ? 340 : 4096;
    this.studio = '';
    this.ready = false;
    this.responded = false;
    // Keep pairing state separate across SunPanel accounts on a shared browser.
    this.profile = Array.from(crypto.getRandomValues(new Uint8Array(16)), n=>n.toString(16).padStart(2,'0')).join('');
    this.settings = true;
    this.observer = new ResizeObserver(() => this.position());
    this.observer.observe(anchor || host.parentElement);
    window.addEventListener('message', this.onMessage);
    window.addEventListener('resize', this.position);
    this.start();
  }
  async start() {
    try {
      const saved = await this.cache?.get('panel-v2');
      if (saved) {
        this.studio = normalize(saved.studio);
        if (/^[a-f0-9]{32}$/.test(saved.profile)) this.profile = saved.profile;
        if (Number.isFinite(saved.width)) this.width = saved.width;
        this.names = saved.names === true;
        this.preferLocal = saved.mode === 'local';
      }
    } catch { /* Storage can be disabled. The panel still works in memory. */ }
    if (this.destroyed) return;
    this.settings = false;
    this.local = !this.studio || this.preferLocal;
    this.draw();
  }
  destroy() {
    this.destroyed = true;
    this.unsubscribe();
    this.observer.disconnect();
    this.observerCards?.disconnect();
    window.removeEventListener('message', this.onMessage);
    window.removeEventListener('resize', this.position);
    render(nothing, this.root);
  }
  persist() {
    this.cache?.set('panel-v2', {studio:this.studio, width:this.width, names:!!this.names, mode:this.local?'local':'studio', profile:this.profile}).catch(() => {});
  }
  send(type, data = {}) {
    if (this.studio) this.frame?.contentWindow?.postMessage({type, ...data}, this.studio);
  }
  onMessage = event => {
    if (event.origin !== this.studio || event.source !== this.frame?.contentWindow) return;
    if (event.data === 'sunny-theme-applied') {
      const clear=selectedTheme() ? changeTheme('',this.cache).catch(()=>{}) : Promise.resolve();
      clear.then(()=>this.applied?.());
    }
    if (event.data?.type === 'picker-ready') {
      this.responded = true;
      this.ready = event.data.paired === true;
      this.draw();
      this.sendMode();
    }
    if (event.data?.type === 'picker-market') {
      this.market = event.data.open === true;
      this.draw();
      if (!this.market) this.root.querySelector('.market')?.focus();
    }
  };
  sendMode = () => {
    this.send('picker-names', {show: !!this.names});
    this.send('picker-full', {full: !!this.full});
  };
  position = () => {
    if (!this.panel || this.destroyed) return;
    const bar = this.anchor?.getBoundingClientRect();
    const edge = Math.min(Math.max(8, innerWidth - (bar?.right || innerWidth)), Math.max(8, innerWidth - 300));
    const wide = this.full || this.market;
    const limit = bar ? innerWidth - 8 - (wide ? 8 : edge) : this.host.parentElement.clientWidth;
    this.max = Math.max(1, Math.floor(limit));
    this.min = Math.min(280, this.max);
    const width = wide ? this.max : this.clamp(this.width);
    const above = bar && !wide && bar.top > 250;
    Object.assign(this.panel.style, {
      width: width + 'px', right: bar ? (wide ? 8 : Math.round(edge)) + 'px' : '',
      top: bar ? '8px' : '',
      bottom: above ? Math.ceil(innerHeight - bar.top + 8) + 'px' : ''
    });
    const rail = this.root.querySelector('.rail');
    rail.hidden = !!wide || this.min === this.max;
    rail.setAttribute('aria-valuemin', this.min);
    rail.setAttribute('aria-valuemax', this.max);
    rail.setAttribute('aria-valuenow', width);
    rail.setAttribute('aria-valuetext', width + ' 像素');
  };
  clamp(value) { return Math.min(this.max, Math.max(this.min, Math.round(value))); }
  startDrag = e => {
    if (e.button !== 0 || this.drag) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    this.drag = {id: e.pointerId, right: this.panel.getBoundingClientRect().right};
    this.panel.classList.add('drag');
  };
  moveDrag = e => {
    if (this.drag?.id !== e.pointerId) return;
    this.width = this.clamp(this.drag.right - e.clientX);
    this.position();
  };
  finishDrag = e => {
    if (this.drag?.id !== e.pointerId) return;
    this.drag = null;
    this.panel.classList.remove('drag');
    this.persist();
  };
  keyResize = e => {
    const width = this.panel.offsetWidth;
    const next = {ArrowLeft:width+24, ArrowRight:width-24, Home:this.min, End:this.max}[e.key];
    if (!Number.isFinite(next)) return;
    e.preventDefault(); e.stopPropagation();
    this.width = this.clamp(next); this.position(); this.persist();
  };
  save = e => {
    e.preventDefault();
    const form = e.currentTarget;
    try {
      const next = normalize(form.elements.studio.value);
      if (!next) throw Error('请填写工作室地址');
      if (next !== this.studio) this.responded = this.ready = false;
      this.studio = next;
      this.local = false;
      this.market = false;
      this.settings = false;
      this.persist();
      this.draw();
    } catch (error) {
      form.querySelector('output').textContent = error instanceof TypeError ? '请输入含 http:// 或 https:// 的工作室地址' : error.message;
    }
  };
  useLocal = () => {
    this.local=true;
    this.settings=this.market=this.ready=this.responded=false;
    this.persist();this.draw();
  };
  toggleMarket = () => {
    if (!this.local) return this.send('picker-market',{open:!this.market});
    this.market = !this.market;
    this.localError='';
    this.busy=undefined;
    this.detail=undefined;
    this.query=this.category='';
    this.draw();
    const books=this.root.querySelector('.books');
    if(books)books.scrollTop=0;
    if(enabled && this.market) this.refreshMarket();
  };
  refreshMarket = async () => {
    if(this.refreshing)return;
    this.refreshing=true;
    this.localError='';
    this.draw();
    try{
      this.community=await catalog(this.network,themes);
    }catch{
      if(this.market)this.localError=globalThis.crypto?.subtle?'社区目录暂不可用，仍可使用内置主题':'联网市场需要 HTTPS 或本机地址，仍可使用内置主题';
    }finally{
      this.refreshing=false;
      if(!this.destroyed)this.draw();
    }
  };
  draw() {
    const fullLabel = this.full ? '还原' : (this.anchor ? '全屏' : '铺满窗口');
    render(html`
      <style>${style}</style>
      <section class=${this.anchor ? 'dock' : 'page'} aria-label="图标主题">
        <div class="rail" role="separator" aria-orientation="vertical" aria-label="调整主题面板宽度" tabindex="0"
          title="拖动或使用左右方向键调整宽度" @pointerdown=${this.startDrag} @pointermove=${this.moveDrag}
          @pointerup=${this.finishDrag} @pointercancel=${this.finishDrag} @lostpointercapture=${this.finishDrag}
          @keydown=${this.keyResize}></div>
        <header>
          <button class="names" role="switch" aria-checked=${String(!!this.names)} ?disabled=${this.settings || (!this.local && this.market)}
            @click=${() => {this.names = !this.names; this.draw(); this.persist(); this.sendMode()}}>名称<i></i></button>
          <button title="连接设置" aria-label="连接设置" ?disabled=${this.market}
            @click=${() => {this.settings = !this.settings; this.draw()}}>${icons.settings}</button>
          <button class="market" title=${this.ready || this.local ? '主题市场' : '连接工作室后浏览主题市场'} aria-label="主题市场"
            aria-pressed=${String(!!this.market)} ?disabled=${(!this.local && !this.ready) || this.settings}
            @click=${this.toggleMarket}>${icons.market}</button>
          ${this.local && !this.studio ? html`<button title="连接主题工作室" aria-label="更多" @click=${()=>{this.settings=true;this.draw()}}>${icons.more}</button>` : html`<a title="更多 · 打开主题工作室" aria-label="更多" href=${this.studio || nothing} target="_blank" rel="noopener noreferrer">${icons.more}</a>`}
          <button title=${fullLabel} aria-label=${fullLabel} ?disabled=${this.market}
            @click=${() => {this.full = !this.full; this.draw(); this.sendMode()}}>${this.full ? icons.restore : icons.full}</button>
          ${this.close ? html`<button title="关闭主题面板" aria-label="关闭主题面板"
            @click=${() => this.market ? this.toggleMarket() : this.close()}>${icons.close}</button>` : nothing}
        </header>
        ${this.settings ? html`<form @submit=${this.save}>
          <h2>连接主题工作室</h2>
          <p>使用内置主题无需容器。制作新图标、将主题写回服务器时再连接工作室。</p>
          <label>工作室地址<input type="url" name="studio" .value=${this.studio} required placeholder="https://studio.example.com" autocomplete="off" /></label>
          <p>如已部署容器，将 SunPanel 的来源 <code>${location.origin}</code> 加入工作室的嵌入白名单。只连接你信任的工作室。</p>
          <button type="submit">连接</button>
          <button type="button" @click=${this.useLocal}>使用内置主题</button>
          ${!this.local?html`<button type="button" @click=${() => {this.settings=false;this.draw()}}>取消</button>`:nothing}
          ${this.ready ? html`<button type="button" @click=${() => {this.settings=false;this.draw();this.send('picker-unpair')}}>取消配对</button>` : nothing}
          <output role="status"></output>
        </form>` : nothing}
        ${this.local && !this.settings ? gallery(this) : nothing}
        ${!this.local && this.studio && !this.settings && !this.responded ? html`<p class="waiting" role="status">正在连接。如长时间没有响应，请检查工作室地址和嵌入白名单。</p>` : nothing}
        ${!this.local && this.studio ? html`<iframe title="选择图标主题" src=${this.studio + '/widget#' + this.profile}
          ?hidden=${this.settings} referrerpolicy="no-referrer" @load=${this.sendMode}></iframe>` : nothing}
      </section>`, this.root);
    this.panel = this.root.querySelector('section');
    this.frame = this.root.querySelector('iframe');
    observePreviews(this);
    this.position();
  }
}

export class ThemePicker extends SunPanelPageElement {
  static styles = css`:host{height:100%;display:block;min-height:0} .mount{height:100%;min-height:min(62vh,590px)}`;
  render() {return html`<div class="mount"></div>`;}
  connectedCallback() {
    super.connectedCallback();
    this.updateComplete.then(() => {
      if (this.isConnected && !this.panel) {
        const mount = this.shadowRoot.querySelector('.mount');
        const inner = document.createElement('div');
        inner.style.height = '100%';
        mount.replaceChildren(inner);
        this.panel = new StudioPanel(inner, this);
      }
    });
  }
  disconnectedCallback() {
    this.panel?.destroy(); this.panel = null;
    super.disconnectedCallback();
  }
}
