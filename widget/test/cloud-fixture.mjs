// Offline fixtures for the allowlisted SDK and actual packaged clients.
import {execFileSync} from 'node:child_process';
import {readFileSync,existsSync,mkdtempSync,rmSync,writeFileSync,mkdirSync} from 'node:fs';
import {gunzipSync} from 'node:zlib';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {libraryRoot} from '../../scripts/catalog-official.mjs';
import {assetBytes} from '../../scripts/catalog.mjs';
import {appConfig} from '../config/app.config.js';
import {createHost} from './host.mjs';
export function onlinePackages(){
  const config=appConfig(false);
  const candidate=process.argv[2] || process.env.WIDGET_ONLINE_OUTPUT;
  if(candidate&&existsSync(join(candidate,config.microAppId+'-'+config.version+'.zip'))){
    const host=createHost(candidate);
    if(JSON.parse(host.archives.get(false).zip.readAsText('app.json')).permissions.includes('network'))return host;
    host.mock.close();
  }
  const tmp=mkdtempSync(join(tmpdir(),'widget-cloud-'));
  try{
    execFileSync(process.execPath,['build.mjs'],{env:{...process.env,WIDGET_OUTPUT:tmp}});
    return createHost(tmp);
  }finally{rmSync(tmp,{recursive:true,force:true})}
}
export async function cloudFixture(archive) {
  // Use the same static files as the server. A clean checkout can construct
  // an isolated offline fixture from the released ZIP and public artwork.
  const temp=mkdtempSync(join(tmpdir(),'official-fixture-'));
  try{
    const dir=process.env.WIDGET_LIBRARY_DIR || join(temp,'official');
    if(!process.env.WIDGET_LIBRARY_DIR){
      const data=join(temp,'source'),zip=join(temp,'test.zip');
      mkdirSync(data);
      writeFileSync(zip,archive);
      execFileSync(process.execPath,['library.mjs','seed',data,zip]);
      const {mirror}=await import('../../cloud/mirror.mjs');
      await mirror({dir,source:path=>{
        const png=path.match(/^icons256\/([0-9a-f]{64})\.png$/);
        return png?assetBytes(png[1],256):readFileSync(join(data,path));
      }});
    }
    const index=JSON.parse(readFileSync(join(dir,'index.json')));
    const path='full/'+index.version+'/library.json';
    const body=JSON.parse(gunzipSync(readFileSync(join(dir,path+'.gz'))));
    const projects=new Map(body.projects.map(row=>[row.key,row]));
    const fixtures=new Map([
      [libraryRoot+'index.json',index],[libraryRoot+path,body],
      [libraryRoot+'previous-alternatives.json',JSON.parse(readFileSync(join(dir,'previous-alternatives.json')))]
    ]);
    return {index,fixtures,projects};
  }finally{rmSync(temp,{recursive:true,force:true})}
}
