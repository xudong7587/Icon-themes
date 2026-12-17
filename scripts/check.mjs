import {spawnSync} from 'node:child_process';
import {readFileSync,readdirSync,statSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
process.chdir(fileURLToPath(new URL('../',import.meta.url)));
// CI and local checks may run under a maintainer's configured shell.
// The community integration test supplies its own isolated repository.
delete process.env.MARKET_REPO;
delete process.env.WIDGET_OUTPUT;
function run(...args){
  console.log('$',args.join(' '));
  const result=spawnSync(args[0],args.slice(1),{stdio:'inherit'});
  if(result.error)throw result.error;
  if(result.status!==0)process.exit(result.status??1);
}
const npm=process.platform==='win32'?'npm.cmd':'npm';
run(npm,'run','build:ui');
for(const dir of ['.','cloud','public','scripts','tests','widget','widget/src','widget/host','widget/config','widget/test']){
  for(const file of readdirSync(dir).filter(file=>/\.(mjs|js)$/.test(file))){
    run(process.execPath,'--check',dir+'/'+file);
  }
}
run(process.execPath,'scripts/catalog.mjs');
run(process.execPath,'scripts/catalog-share.mjs','--check');
run(npm,'test');
run(npm,'--prefix','widget','test');
if(process.argv.includes('--ui')){
  run(process.execPath,'cloud/check-ui.mjs');
  run(process.execPath,'tests/studio-community-ui.mjs');
  run(npm,'run','test:ui');
  run(process.execPath,'tests/match-ui.mjs');
  run(npm,'--prefix','widget','run','test:standalone');
  run(npm,'--prefix','widget','run','test:paint');
  run(npm,'--prefix','widget','run','test:editor');
  run(npm,'--prefix','widget','run','test:market');
  run(npm,'--prefix','widget','run','test:ui');
}
const hash=createHash('sha256');
function fingerprint(dir){
  for(const file of readdirSync(dir).sort()){
    const path=dir+'/'+file;
    if(['node_modules','.git','data','.local','.env','.DS_Store'].includes(file)||file.startsWith('._')||path==='./widget/packages')continue;
    if(statSync(path).isDirectory())fingerprint(path);
    else hash.update(path+'\0'+createHash('sha256').update(readFileSync(path)).digest('hex'));
  }
}
fingerprint('.');
console.log('OK',process.version,process.platform,process.arch,'SHA-256',hash.digest('hex'));
