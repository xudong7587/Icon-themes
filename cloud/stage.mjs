// Assemble a first-install tree. Dependencies must be resolved for glibc x64,
// using the checked-in lockfile. Never copy the working tree or any /data.
import {createHash} from 'node:crypto';
import {chmodSync,existsSync,lstatSync,mkdirSync,readFileSync,readdirSync,writeFileSync} from 'node:fs';
import {dirname,join,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {mirror} from './mirror.mjs';
import {validKey} from '../scripts/catalog-binding.mjs';

const [runtime,official,out]=process.argv.slice(2).map(d=>resolve(d));
process.chdir(fileURLToPath(new URL('../',import.meta.url)));
if(!out || existsSync(out))throw Error('指定 Linux 运行时、官方数据源和全新的暂存目录');
const lock=JSON.parse(readFileSync('package-lock.json'));
if(!readFileSync(join(runtime,'package-lock.json')).equals(readFileSync('package-lock.json')))throw Error('依赖锁不一致');
const manifest=[];
function stage(file,source){
  if(!/^[a-zA-Z0-9_@.+/-]+$/.test(file) || file.includes('..'))throw Error('异常路径 '+file);
  const dst=join(out,file);
  if(source){
    if(!lstatSync(source).isFile())throw Error('不是普通文件 '+source);
    mkdirSync(dirname(dst),{recursive:true});
    writeFileSync(dst,readFileSync(source),{flag:'wx'});
  }
  chmodSync(dst,['app/node','install.sh','deploy/renew.sh'].includes(file)?0o755:0o644);
  manifest.push(createHash('sha256').update(readFileSync(dst)).digest('hex')+'  '+file);
}
function walk(path,visit){
  const stat=lstatSync(path);
  if(stat.isDirectory()){
    for(const item of readdirSync(path).sort()){
      if(item==='.DS_Store'||item.startsWith('._')||item==='.bin'||item==='.package-lock.json')continue;
      walk(join(path,item),visit);
    }
  }else if(stat.isFile())visit(path);
  else throw Error('禁止链接 '+path);
}
const logos=JSON.parse(readFileSync('widget/cloud-icons.json'));
const artwork=Object.entries(logos).map(([key,pic])=>{
  if(!validKey(key) || Object.hasOwn(Object.prototype,key))throw Error('无效原标项目 '+key);
  const file='cloud/art/'+key+'.png';
  if(!lstatSync(file).isFile() || createHash('sha256').update(readFileSync(file)).digest('hex')!==pic.id)
    throw Error('原标与清单不匹配 '+key);
  return file;
});
for(const p of [
  'LICENSE','package.json','package-lock.json','cloud/api.mjs','cloud/challenge.mjs','cloud/validation.mjs','cloud/store.mjs','cloud/server.mjs',
  'cloud/check.html','cloud/check.js','cloud/mirror.mjs',...artwork,
  'public/review.js','public/review.css','public/studio-icon.svg','catalog/keywords.json','catalog/logos/index.json',
  'widget/cloud-icons.json','widget/library-index.json','widget/src/previous-alternatives.json','scripts/catalog.mjs',
  ...['official','logos','quality','market','binding','variants'].map(name=>'scripts/catalog-'+name+'.mjs')
])stage('app/'+p,p);
for(const p of ['node','node.LICENSE'])stage('app/'+p,join(runtime,p));
for(const dir of ['sharp','pngjs','semver','detect-libc','@img/colour','@img/sharp-linux-x64','@img/sharp-libvips-linux-x64']){
  const name='node_modules/'+dir;
  const path=join(runtime,name);
  const pkg=JSON.parse(readFileSync(join(path,'package.json')));
  if(pkg.version!==lock.packages[name].version)throw Error('依赖版本异常 '+dir);
  walk(path,file=>stage('app/'+file.slice(runtime.length+1),file));
}
for(const name of ['install.sh','renew.sh','http.conf','https.conf','icon-library.timer','icon-library.service','icon-themes.service']){
  stage(name==='install.sh'?name:'deploy/'+name,'cloud/deploy/'+name);
}
const dir=join(out,'official');
const result=await mirror({dir,source:p=>{
  const path=join(official,p);
  const st=lstatSync(path);
  if(!st.isFile()||st.size>1048576)throw Error('不合规的图库文件');
  return readFileSync(path);
}});
walk(dir,file=>stage(file.slice(out.length+1)));
writeFileSync(join(out,'manifest.sha256'),manifest.sort().join('\n')+'\n',{mode:0o644});
console.log('Staged',manifest.length,'files',result);
