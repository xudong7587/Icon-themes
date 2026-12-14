import {gallery,releaseIcons} from './gallery.js';
import {subscribe,changeTheme,selectedTheme,themes,appliedTheme,offerMatches} from './local-theme.js';
import {enabled,catalog,observePreviews,registry} from './community.js';
import {privateTheme} from './private-theme.js';
import {toggleMatches} from './chooser.js';
import {SunPanelPageElement} from '@sun-panel/micro-app';
import {html, render, css, nothing} from 'lit';
import * as icons from './icons.js';
import style from './panel.css?inline';
import chooserStyle from './chooser.css?inline';

function normalize(input) {
  if (!input) return '';
  const url = new URL(input.trim());
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password ||
      url.pathname !== '/' || url.search || url.hash) throw Error('请填写工作室根地址，不含路径、账号或参数');
  if (location.protocol === 'https:' && url.protocol !== 'https:') throw Error('请为工作室配置 HTTPS 后再连接');
  if (url.origin === location.origin) throw Error('请填写工作室的独立地址，不能与 SunPanel 同源');
  return url.origin;
}

// Sun-Panel 2.0.2 keeps its own centered window around the page. Restrict
// resizing to the window dedicated to this picker, never an enclosing page.
function pickerWindow(host, page) {
  if (host.getRootNode().host !== page || !/^sunny-icon-themes(-dock)?-page-themes-picker$/.test(page.localName)) return;
  const layer=page.closest('.free-layer-container[id^="free-layer-container-"]');
  if (!layer || layer.children[1]?.firstElementChild !== page.parentElement ||
      page.parentElement.childElementCount !== 1 || layer.style.inlineSize || layer.style.marginInlineStart) return;
  return layer;
}

export class StudioPanel {
  constructor(host, context, {anchor, close, applied} = {}) {
    this.host = host;
    this.root = host.attachShadow({mode: 'open'});
    this.cache = context?.spCtx?.api?.localCache?.user;
    this.network=context?.spCtx?.api?.network;
    this.asset = file=>context.getAssetPath(file);
    this.unsubscribe=subscribe(()=>{
      if(this.destroyed || !this.panel)return;
      if(this.review && this.review!==appliedTheme())this.closeReview();
      else this.draw();
    });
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
    this.gridObserver=new ResizeObserver(()=>this.fitIcons());
    this.layer = !anchor && pickerWindow(host, context);
    if (this.layer) {
      this.windowObserver = new MutationObserver(this.position);
      this.windowObserver.observe(this.layer, {attributes:true,attributeFilter:['class','style']});
      // Sun-Panel 2.0.2 renders the mask but ignores closeOnMask. Only use
      // this picker's own mask and its explicitly identified close control.
      const mask=this.layer.previousElementSibling;
      if(mask?.matches('.free-layer-mask')){
        this.mask=mask;
        mask.addEventListener('click',this.onMask);
      }
    }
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
        this.preferLocal = saved.mode === 'local' || saved.mode === 'github';
      }
    } catch { /* Storage can be disabled. The panel still works in memory. */ }
    if (this.destroyed) return;
    this.settings = false;
    this.preferLocal = !this.studio || this.preferLocal===true;
    this.local = this.preferLocal;
    if(!this.local)this.waitForStudio();
    this.draw();
  }
  destroy() {
    this.destroyed = true;
    this.finishDrag();
    this.windowObserver?.disconnect();
    this.mask?.removeEventListener('click',this.onMask);
    this.sizeWindow();
    clearTimeout(this.connectionTimer);
    this.unsubscribe();
    this.observer.disconnect();
    this.gridObserver.disconnect();
    this.observerCards?.disconnect();
    window.removeEventListener('message', this.onMessage);
    window.removeEventListener('resize', this.position);
    this.viewport?.close();
    render(nothing, this.root);
    releaseIcons(this);
  }
  onMask = event => {
    if(event.target!==this.mask || this.mask.nextElementSibling!==this.layer ||
       this.expanded || this.hostFullscreen || this.drag)return;
    this.layer.querySelector(':scope > [id^="free-layer-move-"] .cursor-pointer:has(svg use[href="#mingcute--close-line"])')?.click();
  };
  persist() {
    this.cache?.set('panel-v2', {studio:this.studio, width:this.width, names:!!this.names, mode:this.preferLocal?'local':'studio', profile:this.profile}).catch(() => {});
  }
  send(type, data = {}) {
    if (this.studio) this.frame?.contentWindow?.postMessage({type, ...data}, this.studio);
  }
  openReview = () => {
    const theme=appliedTheme();
    if(!theme?.private)return;
    this.review=theme;
    this.query=this.category=this.matchNotice='';
    toggleMatches(this,offerMatches());
  };
  closeReview = () => {
    this.review=this.match=undefined;
    this.query=this.localError=this.matchNotice='';
    this.draw();
  };
  inspect(theme) {
    if (this.review) return this.closeReview();
    const previous=this.detail;
    if (theme) this.listOffset=this.root.querySelector('.books')?.scrollTop || 0;
    this.detail=theme;
    this.draw();
    const books=this.root.querySelector('.books');
    if (!books) return;
    books.scrollTop=theme?0:this.listOffset||0;
    const focus=theme?this.root.querySelector('.back'):
      [...books.querySelectorAll('.sample')].find(button=>button.dataset.theme===previous?.id);
    focus?.focus({preventScroll:true});
  }
  get expanded() {return !!(this.full || this.overview || this.detail || this.review)}
  dismiss = () => {
    if (this.settings) return this.toggleSettings();
    if (this.overview) return this.send('picker-overview',{open:false});
    if (this.detail || this.review) return this.inspect();
    if (this.market) return this.toggleMarket();
    if (this.full) return this.toggleFull();
    this.close?.();
  };
  toggleFull = () => {
    this.full=!this.full;
    this.draw();
    this.sendMode();
  };
  // A modal in the browser top layer can span the viewport even inside a
  // clipped Sun-Panel window. Keep the iframe mounted so pairing, scroll and
  // decoded icons survive the transition in both directions.
  syncViewport() {
    const modal=this.viewport;
    if (this.expanded===modal.matches(':modal')) return;
    modal.close();
    // Flush the closed state before moving between container-query layouts.
    // Chromium otherwise keeps zero-sized headers in the new top layer.
    void modal.offsetWidth;
    if (this.expanded) modal.showModal();
    else modal.open=true;
  }
  fitIcons() {
    const grid=this.grid;
    if (!grid || this.match || !grid.childElementCount) return;
    const books=grid.parentElement;
    const style=getComputedStyle(books);
    const width=books.clientWidth-parseFloat(style.paddingLeft)-parseFloat(style.paddingRight);
    const height=books.clientHeight-parseFloat(style.paddingTop)-parseFloat(style.paddingBottom);
    const gap=6,caption=this.names?20:0;
    // Fit all icons where practical. Keep a touch-sized target on phones.
    let side=44;
    for(let cols=1;cols<=Math.min(grid.childElementCount,Math.floor((width+gap)/(side+gap)));cols++){
      const rows=Math.ceil(grid.childElementCount/cols);
      side=Math.max(side, Math.floor(Math.min((width+gap)/cols-gap,(height+gap)/rows-gap-caption)));
    }
    grid.style.setProperty('--tile',Math.min(side,112)+'px');
  }
  async receiveTheme(raw) {
    if(!this.ready || this.checking || this.settings || this.market)return;
    const frame=this.frame, origin=this.studio;
    this.checking=true;
    this.studioError=this.localError='';
    this.draw();
    try {
      const theme=await privateTheme(raw,origin,this.profile,registry);
      if(this.destroyed || this.frame!==frame || this.studio!==origin || !this.ready || this.local)return;
      theme.saved={kind:'studio',id:theme.id,payload:raw};
      try {await changeTheme(theme.id,this.cache,theme)}
      catch(error){if(appliedTheme()!==theme)throw error;this.localError=error.message}
      if(!this.destroyed && appliedTheme()===theme && this.frame===frame && this.studio===origin)this.openReview();
    }catch(error){
      this.studioError=error.message==='请先在工作室中区分重名图标'?error.message:'无法验证这套主题的 256 像素图标，请检查名称和图片后再试。';
    }finally{this.checking=false;if(!this.destroyed)this.draw()}
  }
  onMessage = event => {
    if (this.local || !this.frame || event.origin !== this.studio || event.source !== this.frame.contentWindow) return;
    if (event.data === 'sunny-theme-applied') {
      const clear=selectedTheme() ? changeTheme('',this.cache).catch(()=>{}) : Promise.resolve();
      clear.then(()=>this.applied?.());
    }
    if (event.data?.type === 'picker-ready') {
      clearTimeout(this.connectionTimer);
      this.responded = true;
      this.ready = event.data.paired === true;
      if (!this.ready) this.overview=false;
      this.draw();
      this.sendMode();
    }
    if (event.data?.type === 'picker-overview' && this.ready) {
      this.overview = event.data.open===true;
      this.draw();
    }
    if(event.data?.type==='picker-local-theme')this.receiveTheme(event.data.theme);
    if (event.data?.type === 'picker-market') {
      this.market = event.data.open === true;
      this.draw();
      if (!this.market) this.root.querySelector('.market')?.focus();
    }
  };
  sendMode = () => {
    this.send('picker-supports-local');
    this.send('picker-names', {show: !!this.names});
    this.send('picker-full', {full: !!(this.full || this.hostFullscreen)});
  };
  // Leave the original width and left coordinates under Sun-Panel's control.
  // The two logical overrides are removed on native fullscreen and close.
  sizeWindow(width, shift) {
    if (!this.layer) return;
    const style=this.layer.style;
    const size=width==null?'':width+'px', margin=width==null?'':shift+'px';
    if (style.inlineSize!==size) style.inlineSize=size;
    if (style.marginInlineStart!==margin) style.marginInlineStart=margin;
  }
  position = () => {
    if (!this.panel || this.destroyed) return;
    const bar = this.anchor?.getBoundingClientRect();
    const edge = Math.min(Math.max(8, innerWidth - (bar?.right || innerWidth)), Math.max(8, innerWidth - 300));
    const fullscreen = !!this.layer?.classList?.contains('free-layer-fullscreen');
    if (this.hostFullscreen!==fullscreen) {
      this.hostFullscreen=fullscreen;
      if (this.responded) this.send('picker-full',{full:!!(this.full || fullscreen)});
    }
    const rail = this.root.querySelector('.rail');
    if(this.expanded){
      rail.hidden=true;
      return;
    }
    // The overview borrows the available space without changing the user's
    // saved width, fullscreen preference or the launcher position.
    const wide = this.market || fullscreen;
    let limit = bar ? innerWidth - 8 - (wide ? 8 : edge) : this.host.parentElement.clientWidth;
    let natural, border;
    if (this.layer) {
      const style=getComputedStyle(this.layer), native=this.layer.style.width;
      const initial=native==='100%' ? innerWidth : native.endsWith('px') ? parseFloat(native) : 0;
      if (!fullscreen && initial && style.position==='fixed' && style.direction==='ltr' && style.boxSizing==='border-box') {
        border=this.layer.offsetWidth-this.layer.clientWidth;
        natural=Math.min(innerWidth,initial)-border;
        const left=parseFloat(style.left)||0;
        limit=Math.max(natural,Math.min(innerWidth-border,natural+left-8));
      } else this.sizeWindow();
    }
    this.max = Math.max(1, Math.floor(limit));
    this.min = Math.min(280, this.max);
    const preferred=natural && this.width===4096 ? natural : this.width;
    const width = wide ? this.max : this.clamp(preferred);
    if (natural) this.sizeWindow(width+border,natural-width);
    const above = bar && !wide && bar.top > 250;
    Object.assign(this.panel.style, {
      width: width + 'px', right: bar ? (wide ? 8 : Math.round(edge)) + 'px' : '',
      top: bar ? '8px' : '',
      bottom: above ? Math.ceil(innerHeight - bar.top + 8) + 'px' : ''
    });
    rail.hidden = !!wide || this.min === this.max;
    rail.setAttribute('aria-valuemin', this.min);
    rail.setAttribute('aria-valuemax', this.max);
    rail.setAttribute('aria-valuenow', width);
    rail.setAttribute('aria-valuetext', width + ' 像素');
  };
  clamp(value) { return Math.min(this.max, Math.max(this.min, Math.round(value))); }
  startDrag = e => {
    if (e.button !== 0 || !e.isPrimary || this.drag) return;
    e.preventDefault(); e.stopPropagation();
    const rail=e.currentTarget, width=this.panel.offsetWidth;
    const scale=this.panel.getBoundingClientRect().width/width || 1;
    this.drag = {id:e.pointerId, rail, x:e.clientX, width, scale};
    // Capture normally keeps a fast drag over the iframe on the handle. Use
    // window listeners for browsers where pointer capture isn't available.
    try { rail.setPointerCapture(e.pointerId); } catch {}
    window.addEventListener('pointermove',this.moveDrag,true);
    window.addEventListener('pointerup',this.finishDrag,true);
    window.addEventListener('pointercancel',this.finishDrag,true);
    window.addEventListener('blur',this.finishDrag);
    this.panel.classList.add('drag');
  };
  moveDrag = e => {
    if (this.drag?.id !== e.pointerId) return;
    const {width,x,scale}=this.drag;
    const next=this.clamp(width+(x-e.clientX)/scale);
    if (next===this.width || (next===width && !this.drag.moved)) return;
    this.drag.moved=true;
    this.width = next;
    this.position();
  };
  finishDrag = e => {
    if (!this.drag || (e?.pointerId!=null && this.drag.id!==e.pointerId)) return;
    if (e?.type==='pointerup') this.moveDrag(e);
    const {rail,id,moved}=this.drag;
    this.drag = null;
    window.removeEventListener('pointermove',this.moveDrag,true);
    window.removeEventListener('pointerup',this.finishDrag,true);
    window.removeEventListener('pointercancel',this.finishDrag,true);
    window.removeEventListener('blur',this.finishDrag);
    if (rail.hasPointerCapture?.(id)) rail.releasePointerCapture(id);
    this.panel.classList.remove('drag');
    if (moved) this.persist();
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
    if(this.source==='library')return this.useLocal();
    try {
      const next = normalize(form.elements.studio.value);
      if (!next) throw Error('请填写工作室地址');
      this.connect(next);
    } catch (error) {
      form.querySelector('output').textContent = error instanceof TypeError ? '请输入含 http:// 或 https:// 的工作室地址' : error.message;
    }
  };
  // A cross-origin iframe can fire "load" even for a browser error page.
  // Only a reply from the configured frame establishes a connection.
  waitForStudio() {
    clearTimeout(this.connectionTimer);
    this.responded=this.ready=false;
    this.connectionTimer=setTimeout(()=>{
      if(this.destroyed || this.responded || this.local)return;
      this.local=true;
      this.fallback=true;
      this.market=false;
      this.draw();
    },6000);
  }
  connect = next => {
    const same=!this.local && next===this.studio;
    if(this.studio!==next && appliedTheme()?.private)changeTheme('',this.cache).catch(()=>{});
    this.studio=next;
    this.local=this.preferLocal=this.fallback=this.settings=false;
    this.review=this.busy=this.detail=this.match=undefined;
    this.studioError='';
    this.matchNotice=this.localError=this.query=this.category='';
    if(!same){this.market=false;this.waitForStudio()}
    this.persist();this.draw();
  };
  toggleSettings = () => {
    this.source=this.preferLocal || !this.studio?'library':'studio';
    this.settings=!this.settings;
    this.draw();
  };
  useLocal = () => {
    clearTimeout(this.connectionTimer);
    this.preferLocal=this.local=true;
    this.fallback=false;
    this.review=this.detail=this.busy=this.match=undefined;
    this.studioError='';
    this.matchNotice=this.localError=this.query=this.category='';
    this.settings=this.market=this.overview=this.ready=this.responded=false;
    this.persist();
    if(enabled)this.toggleMarket();
    else this.draw();
  };
  toggleMarket = () => {
    if(this.review)this.closeReview();
    if (!this.local) return this.send('picker-market',{open:!this.market});
    this.market = !this.market;
    this.match=undefined;
    this.matchNotice='';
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
      <style>${style}${chooserStyle}</style>
      <dialog class="viewport" open aria-label="图标主题" @cancel=${event=>{event.preventDefault();this.dismiss()}}>
      <section class=${this.anchor ? 'dock' : 'page'} aria-label="图标主题">
        <div class="rail" role="separator" aria-orientation="vertical" aria-label="调整主题面板宽度" tabindex="0"
          title="拖动或使用左右方向键调整宽度" @pointerdown=${this.startDrag} @lostpointercapture=${this.finishDrag}
          @keydown=${this.keyResize}></div>
        <header>
          <button class="names" role="switch" aria-checked=${String(!!this.names)} ?disabled=${this.settings || (!this.local && this.market)}
            @click=${() => {this.names = !this.names; this.draw(); this.persist(); this.sendMode()}}>名称<i></i></button>
          <button class="settings" title="设置主题来源" aria-label="连接设置" aria-pressed=${String(this.settings)} ?disabled=${this.overview}
            @click=${this.toggleSettings}>${icons.settings}<span>设置</span></button>
          <button class="market" title=${this.ready || this.local ? '主题市场' : '连接工作室后浏览主题市场'} aria-label="主题市场"
            aria-pressed=${String(!!this.market)} ?disabled=${(!this.local && !this.ready) || this.settings || this.overview}
            @click=${this.toggleMarket}>${icons.market}</button>
          <a title=${this.local?'更多 · 打开 GitHub 仓库':'更多 · 打开主题工作室'} aria-label="更多"
            href=${this.local?'https://github.com/'+(__MARKET_REPO__||'xudong7587/Icon-themes'):this.studio} target="_blank" rel="noopener noreferrer">${icons.more}</a>
          <button title=${fullLabel} aria-label=${fullLabel} ?disabled=${this.market || this.overview || this.detail || this.review}
            @click=${this.toggleFull}>${this.full ? icons.restore : icons.full}</button>
          ${this.close || this.expanded ? html`<button title="关闭主题面板" aria-label="关闭主题面板"
            @click=${this.dismiss}>${icons.close}</button>` : nothing}
        </header>
        ${this.settings ? html`<form @submit=${this.save}>
          <h2>主题来源</h2>
          <div class="sources" role="group" aria-label="选择主题来源">
            <button type="button" aria-pressed=${String(this.source==='library')} @click=${()=>{this.source='library';this.draw();this.root.querySelector('output').textContent=''}}>${enabled?'GitHub 主题库':'内置主题'}</button>
            <button type="button" aria-pressed=${String(this.source==='studio')} @click=${()=>{this.source='studio';this.draw()}}>自己的工作室</button>
          </div>
          ${this.source==='studio'?html`
            <label>工作室地址<input type="url" name="studio" .value=${this.studio} required placeholder="https://studio.example.com" autocomplete="off" /></label>
            <p>只连接自己信任的服务。在工作室容器中允许当前 Sun-Panel 来源嵌入，再核对配对码。</p>
            <code>SUNPANEL_WIDGET_PUBLIC_ORIGIN=<wbr>${location.origin}</code>
          `:html`
            <p>内置主题即装即用，无需部署 Docker。${enabled?'打开市场时从 GitHub 读取已审核的主题目录，无需登录。':'当前为离线包，使用 GitHub 市场请安装联网包。'}</p>
            ${enabled?html`<a class="repo" href=${'https://github.com/'+__MARKET_REPO__} target="_blank" rel="noopener noreferrer">${__MARKET_REPO__} ↗</a>`:nothing}
            <p>切换来源会保留工作室的地址和配对。</p>
          `}
          <div class="source-actions">
          <button type="submit">${this.source==='studio'?'连接':enabled?'使用 GitHub 主题库':'使用内置主题'}</button>
          <button type="button" @click=${this.toggleSettings}>取消</button>
          ${this.ready ? html`<button type="button" @click=${() => {
            this.settings=false;
            if(appliedTheme()?.private)changeTheme('',this.cache).catch(()=>{});
            this.draw();this.send('picker-unpair')
          }}>取消配对</button>` : nothing}
          </div>
          <output role="status"></output>
        </form>` : nothing}
        ${this.fallback && !this.settings?html`<aside role="status">工作室未响应，已临时使用${enabled?' GitHub 主题库':'内置主题'}。请检查地址和嵌入白名单。
          <button @click=${()=>this.connect(this.studio)}>重试连接</button></aside>`:nothing}
        ${!this.local && !this.settings && !this.market && !this.overview && !this.review && this.ready && appliedTheme()?.private ?
          html`<aside>${appliedTheme().name} · 仅本机 <button @click=${this.openReview}>查看与匹配</button></aside>`:nothing}
        ${!this.local && !this.settings && (this.studioError || this.checking)?
          html`<aside role="status">${this.studioError || '正在校验工作室图标…'}</aside>`:nothing}
        ${(this.local || this.review) && !this.settings ? gallery(this) : nothing}
        ${!this.local && this.studio && !this.settings && !this.responded ? html`<aside role="status">正在连接工作室…
          <button @click=${this.useLocal}>${enabled?'使用 GitHub 主题库':'使用内置主题'}</button></aside>` : nothing}
        ${!this.local && this.studio ? html`<iframe title="选择图标主题" src=${this.studio + '/widget#' + this.profile}
          ?hidden=${this.settings || !this.responded || this.review} referrerpolicy="no-referrer" @load=${this.sendMode}></iframe>` : nothing}
      </section></dialog>`, this.root);
    this.panel = this.root.querySelector('section');
    this.viewport=this.root.querySelector('dialog.viewport');
    this.frame = this.root.querySelector('iframe');
    this.syncViewport();
    const grid=this.root.querySelector('.books>.pieces:not(.compact)');
    if (grid!==this.grid){
      this.gridObserver.disconnect();
      this.grid=grid;
      if(grid)this.gridObserver.observe(grid.parentElement);
    }
    this.fitIcons();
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
