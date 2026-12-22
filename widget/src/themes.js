import {gallery,releaseIcons,themeControls} from './gallery.js';
import {makeOrder} from './order.js';
import {layoutControls,watchLayout} from './grid.js';
import {desktop} from './desktop.js';
import {iconMask,toggleIconMask,subscribe,changeTheme,selectedTheme,themes,appliedTheme,studioSelection,needsReapply} from './local-theme.js';
import {watchCatalog} from './studio-catalog.js';
import {communityShelf,enabled,catalog,observePreviews,registry} from './community.js';
import {rememberPair,observePanel,selectStudio,studioChanged} from './studio-writes.js';
import {SunPanelPageElement} from '@sun-panel/micro-app';
import {html, render, css, nothing} from 'lit';
import * as icons from './icons.js';
import style from './panel.css?inline';
import chooserStyle from './chooser.css?inline';

const defaults=()=>Object.fromEntries(themes.map(t=>[t.id,t.items.filter(i=>!i.thumb).map(i=>i.key)]));
const aliases=()=>Array.from(registry,([key,row])=>[row.title,key,...(row.aliases||[])]);
const shortcut=__STUDIO_SHORTCUT__;
const studioHome=shortcut?.[0]===location.origin ? shortcut[1] : '';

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

// Keep the frame and decoded images in one live panel as it moves between
// the toolbar popover and the browser's top layer.
export function bindFloatingPanel(anchor,client,toolbar=false) {
  let host,panel;
  const close=()=>{
    window.removeEventListener('pointerdown',outside,true);
    window.removeEventListener('keydown',escape,true);
    panel?.destroy();
    host?.remove();
    panel=host=undefined;
    anchor.setAttribute('aria-expanded','false');
  };
  const outside=event=>{
    if(!panel || panel.expanded || panel.drag || event.button!==0 || event.isPrimary===false)return;
    const path=event.composedPath();
    if(!path.includes(host) && !path.includes(anchor) && !path.some(node=>node.localName==='dialog'))close();
  };
  const escape=event=>{
    if(event.key!=='Escape' || !panel || panel.expanded || panel.drag || panel.order.active)return;
    panel.dismiss();
    if(!panel)anchor.focus({preventScroll:true});
  };
  anchor.setAttribute('aria-expanded','false');
  anchor.onclick=()=>{
    if(panel)return close();
    const context=client();
    if(!context)return;
    host=document.createElement('div');
    document.body.append(host);
    panel=new StudioPanel(host,context,{anchor,toolbar,close,applied:()=>location.reload()});
    window.addEventListener('pointerdown',outside,true);
    window.addEventListener('keydown',escape,true);
    anchor.setAttribute('aria-expanded','true');
  };
  return ()=>{close();anchor.onclick=null};
}

export class StudioPanel {
  constructor(host, context, {anchor, toolbar, close, applied} = {}) {
    this.host = host;
    this.root = host.attachShadow({mode: 'open'});
    this.cache = context?.spCtx?.api?.localCache?.user;
    this.reader=context?.spCtx?.api?.dataNode?.user;
    this.order=makeOrder(this);
    this.downloads=communityShelf(this.cache,this.reader,themes,()=>{
      if(!this.destroyed && !this.market)this.draw();
    });
    this.network=context?.spCtx?.api?.network;
    this.asset = file=>context.getAssetPath(file);
    this.unsubscribe=subscribe(()=>{
      if(this.destroyed || !this.panel)return;
      if(this.review && this.review!==appliedTheme())this.closeReview();
      else this.draw();
    });
    this.anchor = anchor;
    this.toolbar = toolbar;
    this.close = close;
    this.applied = applied;
    this.width = toolbar ? 320 : anchor ? 340 : 4096;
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
      // The host can replace the mask while the panel is open. Catch taps
      // and clicks before the host stops propagation, even on mask children.
      window.addEventListener('pointerdown',this.onOutside,true);
      window.addEventListener('click',this.onOutside,true);
    }
    window.addEventListener('message', this.onMessage);
    window.addEventListener('resize', this.position);
    this.releaseLayout=watchLayout(()=>{if(this.settings && this.panel)this.draw()});
    this.releasePanel=observePanel(this);
    this.start();
  }
  async start() {
    const orderReady=this.order.load();
    try {
      const saved = await this.cache?.get('panel-v2');
      if (saved) {
        this.studio = normalize(saved.studio);
        if (/^[a-f0-9]{32}$/.test(saved.profile)) this.profile = saved.profile;
        this.widths={width:saved.width,toolbarWidth:saved.toolbarWidth};
        const size=this.toolbar?saved.toolbarWidth:saved.width;
        if (Number.isFinite(size)) this.width = size;
        this.names = saved.names === true;
        this.preferLocal = saved.mode === 'local' || saved.mode === 'github';
      }
    } catch { /* Storage can be disabled. The panel still works in memory. */ }
    await orderReady;
    if (this.destroyed) return;
    this.settings = false;
    this.preferLocal = !this.studio || this.preferLocal===true;
    this.local = this.preferLocal;
    if(!this.local)this.waitForStudio();
    this.draw();
    void this.downloads.start(appliedTheme());
  }
  destroy() {
    this.destroyed = true;
    this.releaseLayout();
    this.releasePanel();
    this.inventory?.close();
    this.order.destroy();
    this.finishDrag();
    this.windowObserver?.disconnect();
    this.restoreWindow();
    window.removeEventListener('pointerdown',this.onOutside,true);
    window.removeEventListener('click',this.onOutside,true);
    this.sizeWindow();
    clearTimeout(this.connectionTimer);
    this.unsubscribe();
    this.observer.disconnect();
    this.gridObserver.disconnect();
    this.observerCards?.disconnect();
    this.studioCards?.disconnect();
    window.removeEventListener('message', this.onMessage);
    window.removeEventListener('resize', this.position);
    this.viewport?.close();
    render(nothing, this.root);
    releaseIcons(this);
  }
  onOutside = event => {
    if(this.closing || this.expanded || this.hostFullscreen || this.drag || event.button!==0 ||
       event.isPrimary===false || !this.layer?.isConnected)return;
    const path=event.composedPath();
    if(path.includes(this.layer) || path.includes(this.host))return;
    const mask=path.find(e=>e.classList?.contains('free-layer-mask'));
    if(mask ? mask.nextElementSibling!==this.layer :
        path.some(e=>e.localName==='dialog' || e.classList?.contains('free-layer-container')))return;
    const title=this.layer.querySelector(':scope > [id^="free-layer-move-"]');
    const button=title?.querySelector('use[href="#mingcute--close-line"]')?.closest('.cursor-pointer');
    if(button){
      this.closing=true;
      button.click();
    }
  };
  persist() {
    this.widths={...this.widths,[this.toolbar?'toolbarWidth':'width']:this.width};
    this.cache?.set('panel-v2', {studio:this.studio, ...this.widths, names:!!this.names, mode:this.preferLocal?'local':'studio', profile:this.profile})
      .then(()=>studioChanged(this.cache)).catch(() => {});
  }
  send(type, data = {}) {
    if (this.studio) this.frame?.contentWindow?.postMessage({type, ...data}, this.studio);
  }
  openReview = () => {
    const theme=appliedTheme();
    if(!theme?.private)return;
    this.review=theme;
    this.query=this.category='';
    this.match=undefined;
    this.draw();
  };
  closeReview = () => {
    this.review=this.match=undefined;
    this.query=this.localError='';
    this.draw();
  };
  visitAuthor(theme) {
    // Keep the original market separate from the author's own searchable
    // list. Detail navigation already has its own scroll and query state.
    const previous=this.author;
    if(theme){
      if(!theme.creator || this.busy || this.refreshing)return;
      this.author={creator:theme.creator,theme:theme.id,query:this.query,category:this.category,
        offset:this.root.querySelector('.books')?.scrollTop || 0};
    }else{
      this.author=this.busy=undefined;
    }
    this.localError='';
    this.query=previous?.query || '';
    this.category=previous?.category || '';
    this.draw();
    const books=this.root.querySelector('.books');
    if(!books)return;
    books.scrollTop=previous?.offset || 0;
    const focus=previous?[...books.querySelectorAll('.creator-link')].find(b=>b.dataset.theme===previous.theme)
      :this.root.querySelector('.back');
    focus?.focus({preventScroll:true});
  }
  inspect(theme) {
    if (this.review) return this.closeReview();
    const previous=this.detail;
    if (theme) {
      this.listOffset=this.root.querySelector('.books')?.scrollTop || 0;
      this.listQuery=this.market?this.query:'';
      if(theme.sheet)this.query="";
    } else this.query=this.listQuery || '';
    this.detail=theme;
    this.draw();
    const books=this.root.querySelector('.books');
    if (!books) return;
    books.scrollTop=theme?0:this.listOffset||0;
    const focus=theme?this.root.querySelector('.back'):
      [...books.querySelectorAll('.sample')].find(button=>button.dataset.theme===previous?.id);
    focus?.focus({preventScroll:true});
  }
  get expanded() {return !!(this.full || this.overview || this.detail || this.review || this.author)}
  dismiss = () => {
    if (this.settings) return this.toggleSettings();
    if (this.overview) return this.send('picker-overview',{open:false});
    if (this.detail || this.review) return this.inspect();
    if (this.author) return this.visitAuthor();
    if (this.market) return this.toggleMarket();
    if (this.full) return this.toggleFull();
    this.close?.();
  };
  toggleFull = () => {
    this.full=!this.full;
    this.draw();
    this.sendMode();
  };
  // A translucent modal would otherwise blur the host's dark window and
  // mask instead of the wallpaper. Keep its layout and the live frame.
  hideWindow() {
    if(!this.layer || this.hiddenWindow)return;
    const mask=this.layer.previousElementSibling;
    const nodes=mask?.matches('.free-layer-mask')?[this.layer,mask]:[this.layer];
    this.hiddenWindow=nodes.map(node=>[node,node.style.visibility]);
    for(const node of nodes)node.style.visibility='hidden';
  }
  restoreWindow() {
    for(const [node,prev] of this.hiddenWindow||[]){
      if(node.style.visibility==='hidden')node.style.visibility=prev;
    }
    this.hiddenWindow=undefined;
  }
  // A modal in the browser top layer can span the viewport even inside a
  // clipped Sun-Panel window. Keep the iframe mounted so pairing, scroll and
  // decoded icons survive the transition in both directions.
  syncViewport() {
    const modal=this.viewport;
    if (this.expanded===modal.hasAttribute('data-expanded')) return;
    if(!this.expanded)this.restoreWindow();
    modal.close();
    modal.toggleAttribute('data-expanded',this.expanded);
    // Flush the closed state before moving between container-query layouts.
    // Chromium otherwise keeps zero-sized headers in the new top layer.
    void modal.offsetWidth;
    if (this.expanded) {
      modal.showModal();
      this.hideWindow();
    } else modal.open=true;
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
  async receiveTheme({theme:raw,follow,keys,revised}) {
    if(!this.ready || this.checking || this.settings || this.market)return;
    const frame=this.frame, origin=this.studio;
    this.checking=true;
    this.studioError=this.localError='';
    this.draw();
    try {
      await this.basePaint;
      const theme=await studioSelection(raw,origin,this.profile,follow,keys,revised);
      if(this.destroyed || this.frame!==frame || this.studio!==origin || !this.ready || this.local)return;
      try {await changeTheme(theme.id,this.cache,theme)}
      catch(error){if(appliedTheme()!==theme)throw error;this.studioError=this.localError=error.message}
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

      rememberPair(this.cache,this.studio,this.profile,this.ready?event.data.write:undefined,this.reader)
        .then(()=>{if(!this.destroyed && this.ready)this.inventory?.resume()});
      if (!this.ready) this.overview=false;
      this.draw();
      this.sendMode();
    }
    if (event.data?.type === 'picker-overview' && this.ready) {
      this.overview = event.data.open===true;
      this.draw();
    }
    if(event.data?.type==='picker-base' && this.ready && !this.checking && !this.settings && !this.market){
      const id=event.data.base;
      if(themes.some(t=>t.id===id))this.basePaint=changeTheme(id,this.cache,undefined,false).catch(()=>{});
    }
    if(event.data?.type==='picker-local-theme')this.receiveTheme(event.data);
    if (event.data?.type === 'picker-market') {
      this.market = event.data.open === true;
      this.draw();
      if (!this.market) this.root.querySelector('.market')?.focus();
    }
  };
  sendActive(){
    const selected=appliedTheme();
    const theme=selected?.source?.studio===this.studio && selected.source.profile===this.profile
      ? selected.saved.payload.id : 0;
    this.send('picker-active',{theme});
  }
  sendMode = () => {
    this.send('picker-supports-local',{sync:1,defaults:defaults(),aliases:aliases()});
    this.sendActive();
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
    const bar = (this.toolbar ? this.anchor.parentElement : this.anchor)?.getBoundingClientRect();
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
    const above = bar && !this.toolbar && !wide && bar.top > 250;
    const top = this.toolbar && bar && !wide ? Math.ceil(bar.bottom + 8) : 8;
    Object.assign(this.panel.style, {
      width: width + 'px', right: bar ? (wide ? 8 : Math.round(edge)) + 'px' : '',
      top: bar ? top + 'px' : '',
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
    if(this.studio!==next)selectStudio(this.cache,next,this.profile);
    this.studio=next;
    this.local=this.preferLocal=this.fallback=this.settings=false;
    this.author=this.review=this.busy=this.detail=this.match=undefined;
    this.studioError='';
    this.localError=this.query=this.category='';
    if(!same){this.market=false;this.waitForStudio()}
    this.persist();this.draw();
  };
  toggleSettings = () => {
    this.source=this.preferLocal || !this.studio?'library':'studio';
    this.settings=!this.settings;
    this.draw();
  };
  configureStudio = () => {
    this.settings=true;
    this.source='studio';
    this.draw();
    this.root.querySelector('input[name=studio]')?.focus();
  };
  useLocal = () => {
    clearTimeout(this.connectionTimer);
    this.preferLocal=this.local=true;
    this.fallback=false;
    this.author=this.review=this.detail=this.busy=this.match=undefined;
    this.studioError='';
    this.localError=this.query=this.category='';
    this.settings=this.market=this.overview=this.ready=this.responded=false;
    this.persist();
    if(enabled)this.toggleMarket();
    else this.draw();
  };
  toggleMarket = () => {
    this.author=undefined;
    if(this.review)this.closeReview();
    if (!this.local && !enabled){
      this.detail=this.match=undefined;
      this.query='';
      return this.send('picker-market',{open:!this.market});
    }
    this.market = !this.market;
    this.match=undefined;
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
      this.community=await catalog(this.network,themes,this.cache);
      void this.downloads.migrate(this.community);
    }catch{
      if(this.market)this.localError='社区目录暂不可用，仍可使用内置主题';
    }finally{
      this.refreshing=false;
      if(!this.destroyed)this.draw();
    }
  };
  // When the independent library is enabled the widget owns the shelf.
  // Studio's frame still handles pairing and its administrative market.
  get libraryPanel(){
    return this.local || (enabled && (this.ready || !this.responded));
  }
  draw() {
    // The built-in library is also a catalog reader, regardless of which
    // source supplies the current dashboard skin. Stop polling when hidden.
    if(this.libraryPanel && !this.settings && !this.market){
      this.inventory??=watchCatalog(this.cache,themes,registry,()=>{
        if(!this.destroyed && this.inventory)this.draw();
      },undefined,this.reader,true);
    }else if(this.inventory){
      this.inventory.close();
      this.inventory=undefined;
    }
    const fullLabel = this.full ? '还原' : (this.anchor ? '全屏' : '铺满窗口');
    const home=this.studio || studioHome;
    render(html`
      <style>${style}${chooserStyle}</style>
      <dialog class="viewport" open aria-label="图标主题" @cancel=${event=>{event.preventDefault();this.dismiss()}}>
      <section class=${this.anchor ? 'dock' : 'page'} aria-label="图标主题">
        <div class="rail" role="separator" aria-orientation="vertical" aria-label="调整主题面板宽度" tabindex="0"
          title="拖动或使用左右方向键调整宽度" @pointerdown=${this.startDrag} @lostpointercapture=${this.finishDrag}
          @keydown=${this.keyResize}></div>
        <header>
          <button class="names" role="switch" aria-label="名称" title="显示图标名称" aria-checked=${String(!!this.names)} ?disabled=${this.settings || (!this.local && this.market)}
            @click=${() => {this.names = !this.names; this.draw(); this.persist(); this.sendMode()}}>名称<i></i></button>
          ${!this.libraryPanel && !this.settings && !this.market && !this.overview && !this.review && this.ready && appliedTheme()?.private ?
            html`<button title="查看与匹配" aria-label="查看与匹配" @click=${this.openReview}>${icons.match}</button>`:nothing}
          <button class="settings" title=${this.local && !this.market?'当前使用内置图标，连接自己的工作室可使用已保存的修改':'主题来源与设置'}
            aria-label="连接设置" aria-pressed=${String(this.settings)} ?disabled=${this.overview}
            @click=${this.toggleSettings}>${icons.settings}</button>
          <button class="market" title=${this.ready || this.local ? '主题市场' : '连接工作室后浏览主题市场'} aria-label="主题市场"
            aria-pressed=${String(!!this.market)} ?disabled=${(!this.local && !this.ready) || this.settings || this.overview}
            @click=${this.toggleMarket}>${icons.market}</button>
          ${home ? html`<a title="打开主题工作室" aria-label="更多" href=${home}
            target="_blank" rel="noopener noreferrer">${icons.more}</a>`
            : html`<button title="设置工作室地址" aria-label="更多" @click=${this.configureStudio}>${icons.more}</button>`}
          <button title=${fullLabel} aria-label=${fullLabel} ?disabled=${this.market || this.overview || this.detail || this.review}
            @click=${this.toggleFull}>${this.full ? icons.restore : icons.full}</button>
          ${this.close || this.expanded ? html`<button title="关闭主题面板" aria-label="关闭主题面板"
            @click=${this.dismiss}>${icons.close}</button>` : nothing}
        </header>
        ${this.settings ? html`<form @submit=${this.save}>
          <div class="desktop-setting">
            <button type="button" role="switch" aria-checked=${String(iconMask)} aria-describedby="mask-help"
              @click=${async()=>{
                try{await toggleIconMask()}catch(error){
                  const output=this.root.querySelector('output');
                  if(output)output.textContent=error.message;
                }
              }}>图标遮罩<i></i></button>
            <p id="mask-help">默认使用 SunPanel 的圆角矩形遮罩，防止图片超出圆角。关闭后可完整显示异形图标的边角。</p>
          </div>
          ${!__DOCK__ && desktop ? html`
            <div class="desktop-setting">
              <button type="button" role="switch" aria-checked=${String(desktop.show)}
                @click=${async()=>{
                  const saved=desktop.toggle();
                  this.draw();
                  try{await saved}catch(error){
                    const output=this.root.querySelector('output');
                    if(output)output.textContent=error.message;
                  }
                }}>显示桌面图标<i></i></button>
              <p>关闭后只保留右上角入口，不占桌面位置。删除小部件会停用主题。</p>
            </div>`:nothing}
          ${this.libraryPanel || this.review?themeControls(this):nothing}
          ${layoutControls()}
          <h2>主题来源</h2>
          <div class="sources" role="group" aria-label="选择主题来源">
            <button type="button" aria-pressed=${String(this.source==='library')} @click=${()=>{this.source='library';this.draw();this.root.querySelector('output').textContent=''}}>${enabled?'官方主题库':'内置主题'}</button>
            <button type="button" aria-pressed=${String(this.source==='studio')} @click=${()=>{this.source='studio';this.draw()}}>自己的工作室</button>
          </div>
          ${this.source==='studio'?html`
            <label>工作室地址<input type="url" name="studio" .value=${home} required placeholder="https://studio.example.com" autocomplete="off" /></label>
            <p>只连接自己信任的服务。在工作室容器中允许当前 Sun-Panel 来源嵌入，再核对配对码。</p>
            <code>SUNPANEL_WIDGET_PUBLIC_ORIGIN=<wbr>${location.origin}</code>
          `:html`
            <p>内置主题即装即用，无需部署 Docker。${enabled?'打开市场即可浏览已审核的主题。':'当前为离线包，使用主题市场请安装联网包。'}</p>
          `}
          <div class="source-actions">
          <button type="submit">${this.source==='studio'?'连接':enabled?'使用 官方主题库':'使用内置主题'}</button>
          <button type="button" @click=${this.toggleSettings}>取消</button>
          ${this.ready ? html`<button type="button" @click=${() => {
            this.settings=false;
            if(appliedTheme()?.private)changeTheme('',this.cache).catch(()=>{});
            selectStudio(this.cache,this.studio,this.profile,true);
            this.draw();this.send('picker-unpair')
          }}>取消配对</button>` : nothing}
          </div>
          <output role="status"></output>
        </form>` : nothing}
        ${this.fallback && !this.settings?html`<aside role="status">工作室未响应，已临时使用${enabled?' 官方主题库':'内置主题'}。请检查地址和嵌入白名单。
          <button @click=${()=>this.connect(this.studio)}>重试连接</button></aside>`:nothing}
        ${!this.local && !this.settings && this.ready && !this.market && !this.checking && needsReapply(this.profile)?
          html`<aside role="status">请重新应用原主题。</aside>`:nothing}
        ${!this.local && !this.settings && (this.studioError)?
          html`<aside role="status">${this.studioError}</aside>`:nothing}
        ${(this.libraryPanel || this.review) && !this.settings ? gallery(this) : nothing}
        ${!this.libraryPanel && this.studio && !this.settings && !this.responded ? html`<aside role="status">正在连接工作室…
          <button @click=${this.useLocal}>${enabled?'使用 官方主题库':'使用内置主题'}</button></aside>` : nothing}
        ${!this.local && this.studio ? html`<iframe title="选择图标主题" src=${this.studio + '/widget#' + this.profile}
          ?hidden=${this.libraryPanel || this.settings || !this.responded || this.review} referrerpolicy="no-referrer" @load=${this.sendMode}></iframe>` : nothing}
      </section></dialog>`, this.root);
    this.panel = this.root.querySelector('section');
    this.viewport=this.root.querySelector('dialog.viewport');
    this.frame = this.root.querySelector('iframe');
    if(this.ready && this.frame)this.sendActive();
    this.syncViewport();
    const grid=this.root.querySelector('.books>.pieces:not(.compact)');
    if (grid!==this.grid){
      this.gridObserver.disconnect();
      this.grid=grid;
      if(grid)this.gridObserver.observe(grid.parentElement);
    }
    this.fitIcons();
    observePreviews(this);
    this.studioCards?.disconnect();
    const reader=this.inventory;
    reader?.preview();
    const cards=this.root.querySelectorAll('[data-studio-preview]');
    if(reader && cards.length){
      this.studioCards=new IntersectionObserver((entries,observer)=>{
        if(observer!==this.studioCards || reader!==this.inventory || this.destroyed)return;
        reader.preview(entries);
      },{root:this.root.querySelector('.books'),rootMargin:'100px 0px'});
      for(const card of cards)this.studioCards.observe(card);
    }else this.studioCards=undefined;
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
