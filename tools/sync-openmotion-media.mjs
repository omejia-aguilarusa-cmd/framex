import fs from 'node:fs/promises';
import path from 'node:path';
import {createHash,randomUUID} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {pullMedia} from '../third-party/openmotion/scripts/repository-media.ts';

const thirdParty=fileURLToPath(new URL('../third-party/',import.meta.url));
const upstream=path.join(thirdParty,'openmotion'),cache=path.join(thirdParty,'openmotion-media');
const json=async file=>JSON.parse(await fs.readFile(file,'utf8'));
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
const manifest=await json(path.join(upstream,'repository-media.json'));
const catalog=path.join(upstream,'library','templates','catalog');
await fs.mkdir(cache,{recursive:true});
const queue=manifest.files.map(item=>()=>pullMedia(upstream,item.path));
const dedup=new Set();
for(const entry of await fs.readdir(catalog,{withFileTypes:true})){
  if(!entry.isDirectory())continue;
  const root=path.join(catalog,entry.name);
  const item=await json(path.join(root,'template.json'));
  for(const asset of item.remoteAssets||[]){
    if(dedup.has(asset.sha256))continue;
    dedup.add(asset.sha256);
    queue.push(async()=>{
      const {url,bytes,sha256}=asset;
      if(!/^[a-f0-9]{64}$/.test(sha256)||!Number.isSafeInteger(bytes)||bytes<=0||bytes>50*1024*1024||
        !(url==='https://r.open-design.ai/files/'+sha256||url.startsWith('https://releases.open-design.ai/open-motion/media/sha256/'+sha256+'.')))throw Error('Invalid published asset '+sha256);
      let data;
      for(const ext of ['webp','png','jpg','gif','webm','mp4']){
        const file=path.join(cache,sha256+'.'+ext);
        try{const b=await fs.readFile(file);if(b.length===bytes&&hash(b)===sha256){data=b;break;}}catch(e){if(e.code!=='ENOENT')throw e;}
      }
      if(!data){
        const r=await fetch(url,{redirect:'error',signal:AbortSignal.timeout(60000)});
        if(!r.ok)throw Error('HTTP '+r.status+' for '+url);
        data=Buffer.from(await r.arrayBuffer());
        if(data.length!==bytes||hash(data)!==sha256)throw Error('Media hash mismatch '+url);
        const ext=({'image/webp':'webp','image/jpeg':'jpg','image/png':'png','image/gif':'gif','video/webm':'webm','video/mp4':'mp4'})[r.headers.get('content-type')?.split(';')[0]]
          ||(data.toString('ascii',8,12)==='WEBP'?'webp':data.subarray(0,4).toString('hex')==='1a45dfa3'?'webm':null);
        if(!ext)throw Error('Unknown media format '+url);
        const tmp=path.join(cache,randomUUID()+'.part');
        try{await fs.writeFile(tmp,data,{flag:'wx'});await fs.rename(tmp,path.join(cache,sha256+'.'+ext));}finally{await fs.rm(tmp,{force:true});}
      }
      if(asset.source?.sha256===sha256 && asset.source.bytes===bytes){
        const rel=asset.source.path;if(typeof rel!=='string'||!/^assets\/[\w./-]+$/.test(rel)||rel.split('/').includes('..'))throw Error('Invalid source path.');
        const target=path.join(root,'source',rel);
        try{await fs.writeFile(target,data,{flag:'wx'});}catch(e){if(e.code!=='EEXIST')throw e;}
      }
    });
  }
}
const errors=[];
await Promise.all(Array.from({length:6},async()=>{
  while(queue.length){const job=queue.shift();try{await job();}catch(e){errors.push(e.message);}}
}));
console.log(JSON.stringify({releaseFiles:manifest.files.length,catalogRenditions:dedup.size,errors},null,2));
if(errors.length)process.exitCode=1;
