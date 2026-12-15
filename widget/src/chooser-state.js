import {lookupService} from './recommend.js';
import {readStudioIcon} from '../../scripts/catalog-binding.mjs';

// A card stores the SHA of the selected WebP. Only a known revision in
// this exact service's set can stand in for its original embedded picture.
export function revisedAlternate(item,alt) {
  if(!alt || !item?.previousAlternatives)return;
  const index=item.previousAlternatives.indexOf(alt);
  if(index>=0)return item.alternatives[index];
}

function* artwork(themes) {
  for(const theme of themes)for(const {key,file,previous} of theme.items){
    if(file)yield {theme,key,file};
    for(const hash of previous||[])yield {theme,key,file:'icons/'+hash+'.webp'};
  }
}

// Earlier Studio exports have no service fragment. Recover the service
// from a bundled image only if every use of those pixels agrees on its key.
export function artworkLookup(themes) {
  const owners=new Map();
  for(const {key,file} of artwork(themes)) {
    if(!owners.has(file))owners.set(file,key);
    else if(owners.get(file)!==key)owners.set(file,undefined);
  }
  return src=>{
    const studio=readStudioIcon(src);
    if(studio&&!studio.key)return owners.get('icons/'+studio.hash+'.webp');
  };
}

// Studio writes PNGs under their content hash. The corresponding bundled
// WebP filename retains that hash. Count distinct pictures, not duplicate
// cards. A stamped theme write identifies a batch, even on a dashboard
// with just one matched item. An individual icon never changes the batch.
export function writtenTheme(themes,sources) {
  const files=new Set();
  let latest=0;
  for(const src of sources) {
    const studio=readStudioIcon(src);
    if(!studio||studio.single||studio.write<latest)continue;
    if(studio.write>latest){latest=studio.write;files.clear()}
    files.add('icons/'+studio.hash+'.webp');
  }
  if(!files.size || (!latest && files.size<2))return;
  const owner=new Map();
  for(const {theme,file} of artwork(themes)) {
    if(!files.has(file))continue;
    owner.set(file,owner.has(file)&&owner.get(file)!==theme?null:theme);
  }
  const counts=new Map();
  for(const theme of owner.values())if(theme) {
    const n=(counts.get(theme)||0)+1;
    if(n>files.size/2)return theme;
    counts.set(theme,n);
  }
}

// Self-contained, single-image instructions only. The Studio author's raw
// prompts and the user's other navigation cards are never copied.
const styles={
  'sun-original':'项目原标。准确还原原 Logo 的轮廓、比例、负空间、必要的原有字形和品牌原色。保留透明边距，不加底板、材质效果或阴影。',
  'sun-ios4':'iOS 4 复古拟物。让实物本身的机身或外壳构成饱满的圆角正方形。用真实材质、左上柔光、细倒角和短接触阴影表现厚度。保留实物本色，少量点缀品牌色。只在物件本来有铭牌或刻印的位置用原 Logo 替换通用标记。',
  'sun-frosted':'磨砂玻璃。用一件体现功能的物件作为自然外轮廓，不加统一底板。让原 Logo 的线条融入半透明磨砂外壳的开口或边缘。用柔和透色和遮挡表现内部零件及品牌色，保持细薄的高光。',
  'sun-luminous':'光感玻璃。乳白色半透明圆角方形面板，中央用微凸的树脂表现原 Logo，占面板宽度约三分之二，保留品牌原色和负空间。只在底缘接触处加入极淡的同色反光，左上弧边高光克制。',
  'sun-macos':'macOS Dock 风格。饱满的圆角方形底板，表面细腻柔光，边缘圆润。保留原 Logo 的轮廓、比例、品牌色和负空间，做成一层薄浮雕，配克制的边缘高光和贴近轮廓的短阴影。',
  'sun-neumorphic':'新拟态。圆角方形底板结合半透明磨砂玻璃和哑光软黏土质感，采用柔和的品牌色渐变。将原 Logo 提炼为中央的极简几何浅浮雕，用柔和漫反射光和内凹阴影表现层次。',
  'sun-skeuomorphic':'精致写实拟物。用一件最能表达功能的实物作为自然外轮廓，表现真实材质和少量结构细节，阴影短且贴近物体。让品牌色融入物件本身，只在自然的刻印位置使用原 Logo，不额外叠加小图案。'
};

// A title can contain an address or token. Ask for a plain project name
// instead of putting that value on the clipboard for another service.
function label(value) {
  const text=String(value||'').trim();
  if(!text || text.length>256 || /[<>「」\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/u.test(text) ||
    /\/\/|@|(?:data|blob|file):|\b(?:\d{1,3}\.){3}\d{1,3}\b|github_pat_|gh[pousr]_|sk-[\w-]{10,}|(?:api[ _-]?key|password|token|secret)\s*[:=]|bearer\s+\S+/i.test(text))return '';
  return text;
}

export function singlePrompt({theme,name,query,fromChip,projects},registry,themes) {
  const subject=label(query.trim()||name);
  if(!subject)return '';
  // A category chip adds purpose to a card. An actual project search takes
  // precedence over the form title, even if there is no matching artwork.
  const target=(fromChip && label(name))||subject;
  const service=lookupService(registry,target);
  const bindings=projects && !service?[...projects].filter(([,titles])=>titles.has(target)):[];
  const tags=service?.tags || (bindings.length===1 && registry.get(bindings[0][0])?.tags);
  const purpose=target!==subject?subject:tags && tags.slice(0,3).join('、');
  const themeName=label(theme.name);
  const normalize=text=>text.toLowerCase().replace(/\s/g,'');
  const style=styles[theme.id] || styles[themes.find(t=>normalize(t.name)===normalize(themeName))?.id] ||
    (themeName?'采用「'+themeName+'」主题的视觉风格。':'')+
    '用能体现核心功能的简洁轮廓、柔和的左上光和清晰的层次表现主体，沿用品牌主色，在合适的位置自然融入原 Logo。';
  return '请直接为「'+target+'」绘制一枚应用图标。'+
    (service && service.title!==target?'对应项目为「'+service.title+'」。':'')+
    (purpose?'核心功能为「'+purpose+'」。':'')+style+
    '如果没有明确的品牌标识，用一个能表达核心功能的简洁图形代替。'+
    '正面居中，主体完整，占画布约 90%，缩小后轮廓仍清晰。画布 1:1，轮廓外背景完全透明，高光留在轮廓内，边缘无光晕、杂点、烟雾、白边或棋盘格。'+
    '只输出一枚 256 × 256 PNG 图标，不加额外文字、水印、角标或悬浮按钮，不做多图拼贴或样机展示。';
}
