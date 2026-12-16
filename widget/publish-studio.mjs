// Explicit author command. No publisher or Git credentials ship in Studio.
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {readFileSync,lstatSync,realpathSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {officialRepo,libraryBranch as branch,officialOwnerId} from '../scripts/catalog-official.mjs';
import {canonical} from '../scripts/catalog-market.mjs';
import {validKey} from '../scripts/catalog-binding.mjs';

const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const remote='https://github.com/'+officialRepo+'.git';
const hash=s=>typeof s==='string' && /^[a-f0-9]{64}$/.test(s);
function check(ok){if(!ok)throw Error('请检查图标分支、待发布文件及 Git 工作区')}

// Never stage a directory or an unrelated change from the developer's disk.
export function additions(dir,before,after,changes){
  check(after.schema===1 && Number.isSafeInteger(after.version) && after.version>before.version);
  check(Object.keys(before.projects).every(k=>Object.hasOwn(after.projects,k)));
  const allowed=new Set(['index.json']),files=[],keys=[];
  for(const [key,id] of Object.entries(after.projects)){
    if(before.projects[key]===id)continue;
    check(validKey(key) && hash(id));
    const name='projects/'+id+'.json';
    const path=join(dir,name);
    check(lstatSync(path).isFile());
    const text=readFileSync(path,'utf8').trim();
    const project=JSON.parse(text);
    check(project.key===key && canonical(project)===text && sha(text)===id);
    keys.push(key);
    allowed.add(name);
    for(const [pic] of Object.values(project.icons)){
      check(hash(pic.id));
      allowed.add('icons256/'+pic.id+'.png');
    }
  }
  for(const row of changes){
    const file=row.slice(3);
    check(allowed.has(file) && row.slice(0,3)===(file==='index.json'?' M ':'?? '));
    if(file.endsWith('.png')){
      const path=join(dir,file);
      check(lstatSync(path).isFile() && file==='icons256/'+sha(readFileSync(path))+'.png');
    }
    files.push(file);
  }
  check(keys.length && files.includes('index.json'));
  return {files,keys};
}

function publish(){
  const [data,checkout,...flags]=process.argv.slice(2);
  if(!data || !checkout)throw Error('node widget/publish-studio.mjs <工作室数据目录> <图标分支目录> [--only key1,key2]');
  const dir=realpathSync(checkout);
  const git=(...args)=>execFileSync('git',['-C',dir,...args],{encoding:'utf8'}).trimEnd();
  const status=()=>git('status','--porcelain','--untracked-files=all');
  check(realpathSync(git('rev-parse','--show-toplevel'))===dir && git('branch','--show-current')===branch &&
    git('remote','get-url','origin')===remote && git('remote','get-url','--push','--all','origin')===remote && !status());
  // Author preview remains local. A publish must use the authenticated
  // owner's GitHub CLI identity for both the check and the push.
  const preview=flags.includes('--dry-run');
  if(!preview){
    const owner=execFileSync('gh',['api','--hostname','github.com','user','--jq','.id'],{encoding:'utf8'}).trim();
    if(owner!==String(officialOwnerId))throw Error('只有官方图库所有者可以发布。第三方主题请使用工作室导出和市场投稿');
  }
  if(!preview)git('pull','--ff-only','origin',branch);
  if(!preview)check(git('rev-parse','HEAD')===git('rev-parse','FETCH_HEAD') && !status());
  const index=()=>JSON.parse(readFileSync(join(dir,'index.json')));
  const before=index();
  execFileSync(process.execPath,[fileURLToPath(new URL('./from-studio.mjs',import.meta.url)),resolve(data),dir,...flags],
    {stdio:'inherit'});
  const changes=status();
  if(preview || !changes)return;
  const {files,keys}=additions(dir,before,index(),changes.split('\n'));
  git('add','--',...files);
  check(git('diff','--cached','--name-only').split('\n').sort().join()===files.sort().join());
  git('commit','-m','Add SunPanel artwork for '+keys.join(', '));
  git('-c','credential.helper=','-c','credential.helper=!gh auth git-credential','push',remote,'HEAD:refs/heads/'+branch);
  console.log('图标库已发布',git('rev-parse','HEAD'));
}
if(import.meta.main || resolve(process.argv[1]??'')===fileURLToPath(import.meta.url)){
  try{publish()}catch(e){console.error(e.message.split('\n')[0]);process.exitCode=1}
}
