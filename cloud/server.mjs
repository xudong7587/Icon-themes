import {createServer} from 'node:http';
import {readFileSync} from 'node:fs';
import {open} from 'node:fs/promises';
import {pipeline} from 'node:stream/promises';
import {createGunzip} from 'node:zlib';
import {constants} from 'node:fs';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {createMarket} from './api.mjs';

const pages=new Map([
  ['/check',['check.html','text/html']],
  ['/check/',['check.html','text/html']],
  ['/check.js',['check.js','text/javascript']],
  ['/review.js',['../public/review.js','text/javascript']],
  ['/review.css',['../public/review.css','text/css']],
  ['/studio-icon.svg',['../public/studio-icon.svg','image/svg+xml']]
]);
const library=/^\/icon-library\/(index\.json|previous-alternatives\.json|full\/(?:[1-9][0-9]{0,9}\/manifest|[0-9a-f]{64})\.json|projects\/[0-9a-f]{64}\.json|previews\/[1-9][0-9]{0,9}\/sun-[a-z0-9-]{1,40}\.json|icons256\/[0-9a-f]{64}\.png)$/;
const archive=/^\/icon-library\/full\/([1-9][0-9]{0,9})\/library\.json$/;
const acceptsGzip=value=>(value||'').split(',').some(entry=>{
  const m=/^gzip(?:\s*;\s*q=(0(?:\.[0-9]{0,3})?|1(?:\.0{0,3})?))?$/i.exec(entry.trim());
  return m && (m[1]===undefined || Number(m[1])>0);
});
async function sendArchive(file,{size,mtimeMs,ino},req,res){
  if(size<18 || size>50*1024**2)throw Error();
  const footer=Buffer.alloc(4);
  const {bytesRead}=await file.read(footer,0,4,size-4);
  const length=footer.readUInt32LE();
  if(bytesRead!==4 || !length || length>49*1024**2)throw Error();
  const gzip=acceptsGzip(req.headers['accept-encoding']);
  const etag='W/"'+ino+'-'+size+'-'+Math.round(mtimeMs)+'"';
  res.setHeader('Vary','Accept-Encoding');
  res.setHeader('Cache-Control','public, max-age=31536000, immutable');
  res.setHeader('ETag',etag);
  if(req.headers['if-none-match']===etag){res.writeHead(304).end();return}
  res.setHeader('Content-Type','application/json; charset=utf-8');
  res.setHeader('Content-Length',gzip?size:length);
  if(gzip)res.setHeader('Content-Encoding','gzip');
  if(req.method==='HEAD'){res.end();return}
  const stream=file.createReadStream({autoClose:false,start:0});
  if(gzip)await pipeline(stream,res);
  else await pipeline(stream,createGunzip(),res);
}
const policy="default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";
export function cloudServer({libraryDir,...options}){
  const api=createMarket(options);
  async function dispatch(req,res){
    const url=req.url;
    res.setHeader('X-Content-Type-Options','nosniff');
    res.setHeader('Cache-Control','private, no-store');
    res.setHeader('Referrer-Policy','no-referrer');
    res.setHeader('X-Frame-Options','DENY');
    res.setHeader('Content-Security-Policy',policy);
    if(url.startsWith('/api/v1/'))return api.handle(req,res);
    if(!['GET','HEAD'].includes(req.method) || req.headers.authorization || req.headers['transfer-encoding'] || Number(req.headers['content-length'])){
      res.writeHead(400,{Connection:'close'}).end();return;
    }
    if(url==='/health'){
      res.writeHead(200,{'Content-Type':'application/json'}).end('{"ok":true}');return;
    }
    if(pages.has(url)){
      const [file,type]=pages.get(url);
      res.setHeader('Content-Type',type+'; charset=utf-8');
      res.end(readFileSync(new URL(file,import.meta.url)));return;
    }
    const target=library.exec(url),full=archive.exec(url);
    if((target || full) && libraryDir){
      const path=full?'full/'+full[1]+'/library.json.gz':target[1];
      let file;
      try{
        file=await open(join(libraryDir,path),constants.O_RDONLY|constants.O_NOFOLLOW);
        const stat=await file.stat();
        if(!stat.isFile())throw Error();
        if(full){await sendArchive(file,stat,req,res);return}
        if(stat.size>1048576)throw Error();
        const etag='"'+stat.ino+'-'+stat.size+'-'+Math.round(stat.mtimeMs)+'"';
        res.setHeader('ETag',etag);
        res.setHeader('Cache-Control',path==='index.json'?'public, max-age=60, must-revalidate':'public, max-age=31536000, immutable');
        if(req.headers['if-none-match']===etag){res.writeHead(304).end();return}
        const buf=req.method==='HEAD'?null:await file.readFile();
        res.setHeader('Content-Type',path.endsWith('.png')?'image/png':'application/json; charset=utf-8');
        res.setHeader('Content-Length',stat.size);
        res.end(buf);return;
      }catch(e){if(e.code!=='ENOENT')throw e}
      finally{await file?.close()}
    }
    res.writeHead(404).end();
  }
  const server=createServer({requestTimeout:25000,headersTimeout:10000,maxHeaderSize:8192},(req,res)=>{
    dispatch(req,res).catch(()=>{
      if(!res.headersSent)res.writeHead(500,{Connection:'close'});
      res.end();
    });
  });
  server.maxConnections=128;
  server.keepAliveTimeout=5000;
  server.on('close',()=>api.close());
  return server;
}
if(process.argv[1] && pathToFileURL(process.argv[1]).href===import.meta.url){
  process.umask(0o077);
  const ownerHash=readFileSync(process.env.ICON_OWNER_HASH_FILE,'utf8').trim();
  const app=cloudServer({ownerHash,trustProxy:true,dataDir:process.env.ICON_DATA_DIR,libraryDir:process.env.ICON_LIBRARY_DIR});
  app.listen(21878,'127.0.0.1');
  process.on('SIGTERM',()=>app.close());
}
