import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {sunThemeOrder} from '../scripts/catalog.mjs';
import {checkedWebp,publishedVariant,publishedVariants} from '../scripts/catalog-variants.mjs';

const data=file=>JSON.parse(readFileSync(new URL('../widget/'+file,import.meta.url)));
const x=data('library/x.json'),alts=data('alternatives.json');
const slug='sun-ios4';
const items=[{id:13,key:'x',title:'Renamed'},{id:29,key:null,title:'X'},
  {id:44,key:'kimi',title:'X'},{id:77,key:'emby'}];
const icons={13:'a',29:'b',44:'c'};

test('Studio associates published alternates only with the installed theme and stable keys',()=>{
  for(const theme of sunThemeOrder){
    const ids=x.icons[theme].slice(1).map(pic=>pic.id);
    assert.equal(ids.length,2);
    const expected={13:ids};
    if(alts[theme]?.kimi)expected[44]=alts[theme].kimi;
    assert.deepEqual(publishedVariants(theme,items,icons),expected);
  }
  for(const invalid of ['', 'iOS4','nas-macos','sun-fake']){
    assert.deepEqual(publishedVariants(invalid,items,icons),{});
  }
});

test('A library update can replace or clear a single set of alternates',()=>{
  const replacement=['f'.repeat(64)],called=[];
  const dynamic=(theme,key)=>{
    called.push([theme,key]);
    if(key==='x')return replacement;
  };
  assert.deepEqual(publishedVariants(slug,items,icons,dynamic),{13:replacement,44:alts[slug].kimi});
  assert.deepEqual(called,[[slug,'x'],[slug,'kimi']]);
  assert.deepEqual(publishedVariants(slug,items,icons,()=>[]),{});
});

test('Only explicitly published WebP variants are available by digest',()=>{
  const [primary,...variants]=x.icons[slug];
  for(const {id,image} of variants)assert.equal(publishedVariant(id).toString('base64'),image);
  for(const id of alts[slug].kimi)assert.equal(createHash('sha256').update(publishedVariant(id)).digest('hex'),id);
  for(const bad of [primary.id,'0'.repeat(64),variants[0].id+'.webp','../alternatives.json',null,42]){
    assert.equal(publishedVariant(bad),undefined);
  }
});

test('WebP validation checks both declared size and bitstream dimensions',()=>{
  const {image,preview}=x.icons[slug][1];
  const bytes=checkedWebp(image,256);
  checkedWebp(preview,64);
  assert.throws(()=>checkedWebp(image,64));
  assert.throws(()=>checkedWebp(preview,256));
  assert.throws(()=>checkedWebp(image+' ',256));
  assert.throws(()=>checkedWebp(bytes.subarray(0,-1).toString('base64'),256));
  if(bytes.toString('ascii',12,16)==='VP8X'){
    const changed=Buffer.from(bytes);
    changed[20]|=2;
    assert.throws(()=>checkedWebp(changed.toString('base64'),256));
    changed[20]&=~2;
    changed[24]=changed[27]=63;
    assert.throws(()=>checkedWebp(changed.toString('base64'),64));
  }
});
