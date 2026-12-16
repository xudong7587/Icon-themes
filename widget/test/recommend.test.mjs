import assert from 'node:assert/strict';
import {test} from 'node:test';
import {keywords,loadCatalog} from '../../scripts/catalog.mjs';
import {lookupService,rankIcons} from '../src/recommend.js';

const rows=[
  {key:'drive',title:'Drive',aliases:['Home Server'],tags:['备份','网盘','文件同步']},
  {key:'jellyfin',title:'Jellyfin',tags:['视频播放器','影视库','video player']},
  {key:'navidrome',title:'Navidrome',tags:['音乐播放器','音乐库','music player']},
  {key:'immich',title:'Immich',tags:['相册','备份']},
  {key:'emby',title:'Emby',aliases:['Emby Server'],tags:['视频播放器','影视库','video player']},
  {key:'pan-sou',title:'盘搜',tags:['搜索','网盘','search']},
  {key:'db',title:'DB',tags:['数据库管理','database']},
  {key:'lucky',title:'Lucky',tags:['网络服务','反向代理']},
  {key:'plex',title:'Plex',aliases:['Plex Media Server'],tags:['视频播放器','影视库','电影播放']}
];
const registry=new Map(rows.map(row=>[row.key,row]));
const items=rows.slice(0,-1).map(({key,title,aliases})=>Object.freeze({key,name:title,aliases}));
const find=query=>rankIcons(items,query,registry);
const keys=query=>find(query).map(hit=>hit.item.key);

test('设备型号、学习树和本地卡片标题能在各套风格中搜到同一项目',()=>{
  const registry=keywords(),projects=new Map([['studio',new Set(['example.invalid'])]]);
  for(const theme of loadCatalog().filter(t=>t.builtin && t.platform==='sun')){
    for(const [name,key] of [['４８００','nas'],['4900','nas-storage'],['学习树','learning'],['example.invalid','studio']]){
      const [first]=rankIcons(theme.icons,name,registry,projects,{suggest:false});
      if(theme.icons.some(item=>item.key===key)){
        assert.equal(first?.item.key,key,theme.name+' '+name);
        assert.equal(first.exact,true);
      }else assert.ok(!first?.exact);
    }
  }
  assert.equal(lookupService(registry,'example.invalid'),undefined);
});

test('名称、别名与标识优先，同功能的其他图标只作推荐',()=>{
  for (const name of ['Emby',' ＥＭＢＹ Server ','emby-server']) {
    assert.equal(lookupService(registry,name),registry.get('emby'));
    assert.deepEqual(keys(name),['emby','jellyfin']);
    assert.deepEqual(find(name).map(hit=>hit.exact),[true,false]);
  }
  assert.equal(find('PanSou')[0].exact,true);
  assert.equal(find('盘搜')[0].item,items[5]);
  assert.deepEqual(keys('Plex Media Server'),['jellyfin','emby']);
  assert.equal(lookupService(registry,'私用地址'),undefined);
  assert.deepEqual(keys('电影播放'),['jellyfin','emby']);
  assert.ok(find('plex').every(hit=>!hit.exact && hit.reason==='视频播放器'));
});

test('工作室自定义图标可用域名和网址精确查找，短名称不扩展成模糊匹配',()=>{
  const x={key:'custom-123',name:'X'};
  const list=[{key:'xray',name:'Xray'},...items,x];
  for(const query of ['x','X.com',' Ｘ．ＣＯＭ ','www.X.com','https://www.x.com/Emby?q=lucky','http://x.com:8080/']){
    const [hit]=rankIcons(list,query,registry);
    assert.equal(hit?.item,x,query);
    assert.equal(hit.exact,true,query);
  }
  for(const query of ['x.com','https://x.com/feed']){
    const [hit]=rankIcons(list,query,registry,undefined,{suggest:false});
    assert.equal(hit.item,x);
    assert.ok(hit.exact);
  }
  for(const query of ['xray.com','x.com.example.org','example.org/x.com','name@x.com']){
    assert.ok(!rankIcons(list,query,registry).some(hit=>hit.item===x && hit.exact),query);
  }
});

test('完整域名优先于同名项目，项目域名查找保留别名和功能推荐',()=>{
  const domain={key:'custom-456',name:'Emby.com'};
  const list=[...items,domain];
  const ranked=rankIcons(list,'https://www.emby.com/lucky',registry);
  assert.deepEqual(ranked.map(hit=>hit.item.key),['custom-456','emby','jellyfin']);
  assert.deepEqual(ranked.map(hit=>hit.exact),[true,true,false]);
  for(const query of ['emby.io','emby-server.com','https://app.emby.co.uk/video']){
    assert.equal(find(query)[0].item.key,'emby');
    assert.equal(find(query)[0].exact,true);
  }
  assert.equal(lookupService(registry,'emby.io'),undefined);
});

test('中英文功能词、部分关键字和常见变体不被当成名称精确匹配',()=>{
  for (const [query,key] of [
    ['音乐播放器','navidrome'],['ＭｕＳＩＣ player','navidrome'],['音樂','navidrome'],
    ['搜索','pan-sou'],['我的视频播放器','jellyfin'],['数据库管理','db'],['資料庫','db'],
    ['网路服务','lucky'],['網絡服務','lucky'],['反向','lucky'],['反代','lucky']
  ]) {
    const first=find(query)[0];
    assert.equal(first.item.key,key,query);
    assert.equal(first.exact,false,query);
    assert.ok(registry.get(key).tags.includes(first.reason));
  }
  assert.equal(keys('备份，相册')[0],'immich');
  assert.equal(keys('备份 网盘')[0],'drive');
  assert.deepEqual(keys('music player'),['navidrome']);
  assert.deepEqual(keys('数据库 管理'),['db']);
});

test('允许一个字母的误拼，短词和无关查询不牵强匹配',()=>{
  for(const query of ['navidrom','navidrmoe','navidrone','navidroomE','navidr']){
    assert.deepEqual(keys(query),['navidrome']);
    assert.equal(find(query)[0].exact,false);
  }
  for(const query of ['dc','9999','unrelated-service-42','无关的表情包','.*[]']) assert.deepEqual(find(query),[]);
  assert.deepEqual(find('　 ').map(hit=>hit.item),items);
  assert.deepEqual(rankIcons([], 'Emby',registry),[]);
});

test('项目标题、目录名称和目录别名参与模糊搜索，完整标题中的服务名靠前',()=>{
  const renamed=[{key:'pan-sou',name:'收藏夹'},{key:'emby',name:'影音中心'},
    {key:'private',title:'自建工具箱'},{key:'plex',name:'电影'}];
  for(const [query,key,exact] of [['盘搜','pan-sou',true],['Emby Server','emby',true],
    ['工具箱','private',false],['家庭ＥＭＢＹ影院','emby',false],['自建 Plex 影音','plex',false]]){
    const hit=rankIcons(renamed,query,registry)[0];
    assert.equal(hit?.item.key,key,query);
    assert.equal(hit.exact,exact);
  }
  assert.deepEqual(rankIcons(renamed,'complex',registry),[]);
});

test('按已绑定的项目名查找替代图标，不改变目录及主题的自动匹配',()=>{
  const projects=new Map([['lucky',new Set(['私有小网关','Home Gateway','Emby'])]]);
  for(const [query,exact] of [['私有小网关',true],['小网关',false],['HOME-GATEWAY',true],['Home Gateawy',false]]){
    const hit=rankIcons(items,query,registry,projects)[0];
    assert.equal(hit?.item.key,'lucky',query);
    assert.equal(hit.exact,exact);
  }
  assert.equal(rankIcons(items,'Emby',registry,projects)[0].item.key,'emby');
  assert.deepEqual(find('私有小网关'),[]);
  assert.equal(lookupService(registry,'私有小网关'),undefined);
});

test('在市场和详情中查找项目时不混入仅功能相似的替代项目',()=>{
  const projects=new Map([['emby',new Set(['家庭观影中心'])]]);
  const browse=query=>rankIcons(items,query,registry,projects,{suggest:false}).map(hit=>hit.item.key);
  assert.deepEqual(browse('家庭观影中心'),['emby']);
  assert.deepEqual(browse('emby server'),['emby']);
  assert.deepEqual(browse('反代'),['lucky']);
  assert.deepEqual(browse('Plex Media Server'),[]);
  assert.ok(rankIcons(items,'家庭观影中心',registry,projects).some(hit=>hit.item.key==='jellyfin'));
});

test('全部内置主题均可按五类功能选择，缺少图稿时只返回当前主题的近似项',()=>{
  const all=keywords();
  const themes=loadCatalog().filter(t=>t.builtin && t.platform==='sun');
  assert.ok(themes.length);
  for (const theme of themes) {
    const list=theme.icons.map(({key,title,aliases})=>({key,name:title,aliases}));
    for (const [word,tag] of [['音乐播放器','音乐播放器'],['搜索','搜索'],['视频播放器','视频播放器'],
      ['数据库管理','数据库管理'],['网路服务','网络服务']]) {
      const [first]=rankIcons(list,word,all);
      assert.ok(first && all.get(first.item.key).tags.includes(tag),theme.id+' '+word);
    }
    const smaller=list.filter(item=>!['immich','plex','phpmyadmin','pgadmin'].includes(item.key));
    for (const [word,key] of [['Immich','photoview'],['Plex','emby'],['phpMyAdmin','1panel']]) {
      const results=rankIcons(smaller,word,all);
      assert.ok(results.some(hit=>hit.item.key===key));
      assert.ok(results.every(hit=>!hit.exact && smaller.includes(hit.item)));
    }
    assert.ok(!rankIcons(smaller,'Immich',all).some(hit=>hit.item.key==='navidrome'));
  }
});
