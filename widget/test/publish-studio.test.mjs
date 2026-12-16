import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {join} from 'node:path';
import {mkdtempSync,mkdirSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {additions} from '../publish-studio.mjs';
import {canonical} from '../../scripts/catalog-market.mjs';

test('作者发布只暂存本次索引引用的项目及正选，拒绝夹带文件或同名篡改',t=>{
  const dir=mkdtempSync(join(tmpdir(),'studio-branch-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  for(const root of ['projects','icons256'])mkdirSync(join(dir,root));
  const sha=b=>createHash('sha256').update(b).digest('hex');
  const bytes=Buffer.from('fixture');
  const text=canonical({key:'example',icons:{'sun-macos':[{id:sha(bytes)}]}});
  const name='projects/'+sha(text)+'.json',png='icons256/'+sha(bytes)+'.png';
  writeFileSync(join(dir,name),text+'\n');
  writeFileSync(join(dir,png),bytes);
  const before={schema:1,version:1,projects:{x:sha('x')}};
  const after={...before,version:2,projects:{...before.projects,example:sha(text)}};
  const changes=[' M index.json','?? '+name,'?? '+png];
  const plan=extra=>additions(dir,before,after,changes.concat(extra||[]));
  assert.deepEqual(plan(),{keys:['example'],files:['index.json',name,png]});
  for(const bad of ['?? .env','?? icons256/'+sha('other')+'.png',' D README.md',' M '+name])assert.throws(()=>plan(bad));
  writeFileSync(join(dir,png),'corrupt');assert.throws(()=>plan());
});
