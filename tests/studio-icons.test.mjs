import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';

const read=name=>readFileSync(new URL('../public/'+name,import.meta.url));

// Pin the shipped files, not just their dimensions. For an intentional change,
// regenerate all variants with npm run build:icons and review the new artwork.
const artwork={
  'studio-icon.svg':'bb520076376368b344e50bfeda5187b28d4c2c1501752cf39c9ff0caf4151637',
  'favicon.ico':'694097e3e090b6e4cadf9c1650ee8388a317c2eac3a15f0f5466072c3e996a11',
  'apple-touch-icon.png':'f88af07c9d612a01555dbc27be677b6d71111c5b7a90651dd4a99b8d3e9942e7',
  'studio-icon-192.png':'cf5bbf10ed3e2cb29e7ec8db6853b54a488d9ac45379f60afaecce2830915c76',
  'studio-icon-512.png':'d0ef8fa1a66dc1bb04ee4ccea9821447b2b71a4f937b6b479c4226f49b305ff0',
  'studio-icon-maskable-512.png':'e1fd851fa7179cfa22c5d8bff5ef4ecd2c103d5df02afcb5c31947dd5eca8639'
};

test('Studio ships the approved favicon, touch and installed app artwork',()=>{
  for(const [file,digest] of Object.entries(artwork)){
    assert.equal(createHash('sha256').update(read(file)).digest('hex'),digest,file);
  }
});

test('Studio pages and install manifest refer to the same revision',()=>{
  const rev=artwork['studio-icon.svg'].slice(0,12);
  for(const page of ['studio.html','signin.html','widget.html','widget-connect.html']){
    assert.ok(read(page).includes('href="/studio-icon.svg?v='+rev+'"'),page);
  }
  assert.deepEqual(JSON.parse(read('manifest.webmanifest')).icons.map(i=>i.src),[
    '/studio-icon-192.png?v='+rev,
    '/studio-icon-512.png?v='+rev,
    '/studio-icon-maskable-512.png?v='+rev
  ]);
});
