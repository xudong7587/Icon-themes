// A reviewed commit supplies data only. Identity and links always come from
// its pinned repository, never from a display name or an author-provided URL.
import {pinnedURL} from './catalog-market.mjs';

export function authorFor(entry){
  const [,owner,repository]=new URL(pinnedURL(entry.url)).pathname.split('/');
  const repo=owner+'/'+repository;
  return {id:owner.toLowerCase(),name:entry.author,repo,url:'https://github.com/'+repo,bio:''};
}

export function authorBio(value){
  if(typeof value!=='string' || !value || value.length>160 || value!==value.trim() ||
    /[<>@\\\p{C}\p{Zl}\p{Zp}]|\/\/|(?:data|javascript|file|blob):|(?:\d{1,3}\.){3}\d{1,3}|github_pat_|gh[pousr]_|(?:token|password|secret|api[ _-]?key)\s*[:=]/iu.test(value)){
    throw Error('作者简介须为不超过 160 字的公开纯文本');
  }
  return value;
}

// The optional sidecar shares the manifest's immutable commit and folder.
// Legacy packages without a profile always retain a working author page.
export async function readAuthor(entry,read){
  const author=authorFor(entry);
  try{
    const profile=await read(pinnedURL(entry.url).slice(0,-10)+'author.json');
    if(profile?.schema===1 && Object.keys(profile).sort().join()==='bio,schema')author.bio=authorBio(profile.bio);
  }catch{ /* The author may not have supplied a profile. */ }
  return author;
}
