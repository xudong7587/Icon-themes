// The distributed client has no secret. Only the service can enforce quotas.
// Keep SDK requests anonymous, scoped to a finite set of public file routes.
import {libraryRoot,marketOrigin,officialRepo,libraryBranch} from '../../scripts/catalog-official.mjs';
export const githubRoot='https://raw.githubusercontent.com/'+officialRepo+'/'+libraryBranch+'/';
const market=marketOrigin+'/api/v1/';
const project=/^projects\/[a-f0-9]{64}\.json$/;
const snapshot=/^full\/(?:[1-9][0-9]{0,9}\/(?:manifest|library)|[a-f0-9]{64})\.json$/;
const preview=/^previews\/[1-9][0-9]{0,9}\/sun-[a-z0-9-]{1,40}\.json$/;
const community=/^(preview|sheet|download)\/sun-[a-z0-9-]{1,60}$/;
export const slowDown='请求频繁，请稍后再试';
export const quota='今日下载次数已用完，明天再试';
const states=new WeakMap();
const cooldown=60000;
function allowed(url){
  if(typeof url!=='string'||url.length>280||/[\s?#%\\]/.test(url))return false;
  if(url.startsWith(market)){
    const name=url.slice(market.length);
    return name==='market'||community.test(name);
  }
  const mirror=url.startsWith(githubRoot);
  if(!mirror&&!url.startsWith(libraryRoot))return false;
  const name=url.slice(mirror?githubRoot.length:libraryRoot.length);
  return name==='index.json'||project.test(name)||!mirror&&
    (name==='previous-alternatives.json'||snapshot.test(name)||preview.test(name));
}
function codeOf(res){
  let body=res?.data??res?.body;
  if(typeof body==='string' && body.length<2048){
    try{body=JSON.parse(body)}catch{ /* A proxy may return plain text. */ }
  }
  return body?.code??res?.code;
}
export function paused(err){return err?.code==='RATE_LIMIT'}
function pause(){return Object.assign(Error(slowDown),{code:'RATE_LIMIT'})}
export async function guardedGet(network,targetUrl,cache){
  if(!allowed(targetUrl))throw Error('图标请求地址无效');
  const mirror=targetUrl.startsWith(githubRoot);
  const key='icon-download-pause-v1:'+(mirror?'mirror':'cloud');
  let state=states.get(network);
  if(!state){state=new Map();states.set(network,state)}
  if(!state.has(key)&&cache?.get){
    // One cache read per SDK session, including after a refresh. Ignore
    // corrupt timestamps and a backwards jump of the device clock.
    let saved;
    try{saved=await cache.get(key)}catch{ /* In-memory protection still works. */ }
    if(!state.has(key))state.set(key,Number.isSafeInteger(saved)?saved:0);
  }
  const until=state.get(key)||0,now=Date.now();
  if(until>now&&until<=now+cooldown)throw pause();
  let response,failure;
  try{response=await network.request({request:{targetUrl,method:'GET'}})}
  catch(e){failure=e}
  const result=response??failure;
  const code=codeOf(result);
  if(code==='DOWNLOAD_LIMIT')throw Object.assign(Error(quota),{code});
  if(result?.status===429||code==='RATE_LIMIT'){
    const next=Date.now()+cooldown;
    state.set(key,next);
    try{await cache?.set(key,next)}catch{ /* Best effort across refreshes. */ }
    throw pause();
  }
  if(failure)throw failure;
  return response;
}
