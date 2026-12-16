import test from 'node:test';
import assert from 'node:assert/strict';
import {authorFor,readAuthor,authorBio} from '../scripts/catalog-authors.mjs';

const entry=(repo,author='雾岛')=>({author,url:'https://raw.githubusercontent.com/'+repo+'/'+'f'.repeat(40)+'/themes/glass/theme.json'});

test('作者按 GitHub 所有者归类。同名异主隔离，同一账号的多个仓库归在一起',()=>{
  const p=authorFor(entry('Wind/one'));
  assert.deepEqual(p,{id:'wind',name:'雾岛',repo:'Wind/one',url:'https://github.com/Wind/one',bio:''});
  assert.equal(p.id,authorFor(entry('wind/Two','另一署名')).id);
  assert.notEqual(p.id,authorFor(entry('Light/one')).id);
});
test('简介只能来自已审核提交的同一目录，内容为可选纯文本，拒绝任意地址或身份字段',async()=>{
  const e=entry('Wind/one'),paths=[];
  const profile=await readAuthor(e,async url=>{paths.push(url);return {schema:1,bio:'半透明图标与纸艺'}});
  assert.equal(profile.bio,'半透明图标与纸艺');
  assert.deepEqual(paths,[e.url.replace('theme.json','author.json')]);
  for(const invalid of ['<svg>', 'data:file','https://example.com','a\ntext','\u202e','b'.repeat(161)]){
    assert.throws(()=>authorBio(invalid));
    assert.deepEqual(await readAuthor(e,async()=>({schema:1,bio:invalid})),authorFor(e));
  }
  assert.deepEqual(await readAuthor(e,async()=>({schema:1,bio:'模仿',id:'owner'})),authorFor(e));
  assert.deepEqual(await readAuthor(e,async()=>{throw Error('missing')}),authorFor(e));
  for(const url of [e.url+'?x',e.url.replace('Wind','..'),e.url.replace('f'.repeat(40),'main'),e.url.replace('raw.githubusercontent.com','localhost')])
    await assert.rejects(readAuthor({url},async path=>paths.push(path)));
  assert.equal(paths.length,1);
});
