import {test} from 'node:test';
import assert from 'node:assert/strict';
import {keywords,loadCatalog} from '../../scripts/catalog.mjs';
import {artworkLookup,writtenTheme,singlePrompt,revisedAlternate} from '../src/chooser-state.js';
import {readIconBinding,readStudioIcon} from '../../scripts/catalog-binding.mjs';

const registry=keywords();
const themes=loadCatalog().filter(t=>t.platform==='sun' && t.builtin).map(({id,name,icons})=>({
  id,name,items:icons.map(({small,key})=>({key,file:'icons/'+small+'.webp'}))
}));
const mac=themes.find(t=>t.id==='sun-macos');
const ios=themes.find(t=>t.id==='sun-ios4');
const image=(t,n)=>'/uploads/sunny-icons/'+t.items[n].file.slice(6,-5)+'.png';
const prompt=values=>singlePrompt({theme:ios,name:'',query:'',...values},registry,themes);

test('重裁前的工作室图稿仍可定位项目和主题，冲突时不猜测',()=>{
  const old='a'.repeat(64), recent='b'.repeat(64);
  const before='/uploads/sunny-icons/'+old+'.png';
  const row={key:'gitea',file:'icons/'+recent+'.webp',previous:[old]};
  const revised={items:[row]};
  assert.equal(artworkLookup([revised])(before),'gitea');
  const batch=before+'#icon-themes-write=1781111111000';
  assert.equal(writtenTheme([revised],[batch]),revised);
  const conflict={items:[{key:'another',file:'icons/'+old+'.webp'}]};
  assert.equal(artworkLookup([revised,conflict])(before),undefined);
  assert.equal(writtenTheme([revised,conflict],[batch]),undefined);
});

test('备选更新需命中本项目的旧图摘要，未知备选保留卡片自带图片',()=>{
  const old='c'.repeat(64), revised='icons/'+'d'.repeat(64)+'.webp';
  const row={alternatives:['other',revised],previousAlternatives:[null,old]};
  assert.equal(revisedAlternate(row,old),revised);
  assert.equal(revisedAlternate(row,'e'.repeat(64)),undefined);
  assert.equal(revisedAlternate(row,'d'.repeat(64)),undefined);
  assert.equal(revisedAlternate(row,null),undefined);
  assert.equal(revisedAlternate(undefined,old),undefined);
});

test('旧图仅在同源工作室路径且图稿对应唯一项目时自动识别',()=>{
  const lookup=artworkLookup(themes);
  const path=key=>image(mac,mac.items.findIndex(i=>i.key===key));
  for(const key of ['studio','learning'])assert.equal(lookup(path(key)),key);
  const a=path('studio');
  for(const other of [undefined,'https://example.com'+a,a+'#icon-themes-key=lucky',
    a.replace('sunny-icons','other'),a+'?v=2'])assert.equal(lookup(other),undefined);
  const [item]=mac.items;
  const conflicting=artworkLookup([{items:[item,{...item,key:'different'}]},mac]);
  assert.equal(conflicting(image(mac,0)),undefined);
});

test('从工作室写入的小图识别使用中的主题，排除单卡、重复图片、同票和未知文件',()=>{
  const a=image(mac,0), b=image(mac,1)+'#icon-themes-key=lucky', c=image(ios,0);
  assert.equal(writtenTheme(themes,[a,b,c]),mac);
  assert.equal(writtenTheme(themes,[a,a,a]),undefined);
  assert.equal(writtenTheme(themes,[a,c]),undefined);
  assert.equal(writtenTheme(themes,[a,'https://external.invalid'+b]),undefined);
  assert.equal(writtenTheme(themes,[a,b,image(ios,1),c]),undefined);
  assert.equal(writtenTheme(themes,[a,b,c,'/uploads/sunny-icons/'+'1'.repeat(64)+'.png']),undefined);
  for(const t of themes)assert.equal(writtenTheme(themes,t.items.map((_,n)=>image(t,n))),t);
});

test('新主题取最近一次整套写入，单图不覆盖主题，保留用户指定的项目',()=>{
  const old=[image(mac,0),image(mac,1)].map(src=>src+'#icon-themes-write=1781111111000');
  const next=image(ios,0)+'#icon-themes-write=1781111111001&key=lucky';
  const single=image(mac,2)+'#icon-themes-icon=1781111111002&key=brave';
  assert.equal(writtenTheme(themes,[...old,next,single]),ios);
  assert.equal(writtenTheme(themes,[next,single,...old]),ios);
  assert.equal(writtenTheme(themes,[single]),undefined);
  assert.deepEqual(readIconBinding(next),{key:'lucky'});
  assert.deepEqual(readIconBinding(single),{key:'brave'});
  assert.equal(artworkLookup(themes)(old[0]),mac.items[0].key);
  for(const bad of ['https://example.invalid'+next,next+'&key=emby',next.replace('lucky','-bad'),
    next.replace('1781111111001','1'),next.replace('write','other'),next.replace('.png','-1.png')]){
    assert.equal(readStudioIcon(bad),undefined);
    assert.equal(readIconBinding(bad),undefined);
  }
});

test('输入项目名时以搜索目标为准，无结果也能得到完整单枚图标提示词',()=>{
  for(const theme of themes) {
    const result=prompt({theme,name:'旧标题',query:'  新项目X  '});
    for(const part of ['为「新项目X」','Logo','背景完全透明','1:1','一枚 256 × 256 PNG'])
      assert.ok(result.includes(part),result);
    assert.doesNotMatch(result,/旧标题|我的应用|【|参考图|提供的|三个独立/);
  }
  assert.match(prompt({name:'Emby',query:'Lucky'}),/「Lucky」.*反向代理.*iOS 4/);
  assert.match(prompt({name:'Lucky'}),/「Lucky」.*反向代理/);
  assert.match(prompt({name:'私人电台',query:'音乐播放器',fromChip:true}),/「私人电台」.*音乐播放器/);
  assert.match(prompt({query:'我的代理',projects:new Map([['lucky',new Set(['我的代理'])]])}),/「我的代理」.*反向代理/);
});

test('私有和社区主题使用独立说明，不复制作者记录、URL、令牌或无名占位词',()=>{
  const theme={id:'sun-private-1',name:'iOS 4',style:'私有创作数据'};
  const result=prompt({theme,query:'我的网关'});
  assert.match(result,/iOS 4 复古拟物/);
  assert.doesNotMatch(result,/私有创作数据/);
  const custom=prompt({theme:{...theme,name:'蓝色极简'},name:'https://example.invalid/',query:'音乐'});
  assert.match(custom,/蓝色极简.*左上光/);
  assert.doesNotMatch(custom,/example|参考图/);
  for(const value of ['','  ','http://example.invalid/path','api_key=xyz','Bearer abc','ghp_test','10.0.0.1','blob:abc']){
    assert.equal(prompt({name:value}),'');
    if(value.trim())assert.equal(prompt({name:'其他',query:value}),'');
  }
});
