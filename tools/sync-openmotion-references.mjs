// Cache public reference-viewing media declared by OpenMotion. Creator/source links are credits, not download targets.
import fs from 'node:fs';
import path from 'node:path';
import {createHash,randomUUID} from 'node:crypto';
import {Transform} from 'node:stream';
import {pipeline} from 'node:stream/promises';
import {fileURLToPath} from 'node:url';

const app=fileURLToPath(new URL('../',import.meta.url));
const catalogPath=path.join(app,'third-party/openmotion/web/catalog');
const raw=fs.readFileSync(path.join(catalogPath,'hyperframes.json'));
const catalog=JSON.parse(raw);
const credits=new Map(JSON.parse(fs.readFileSync(path.join(catalogPath,'metadata.json'),'utf8')).entries.map(e=>[e.id,e]));
const cache=path.join(app,'third-party/openmotion-references'),objects=path.join(cache,'media');
const manifestFile=path.join(cache,'manifest.json');
fs.mkdirSync(objects,{recursive:true});
const hash=b=>createHash('sha256').update(b).digest('hex');
const old=fs.existsSync(manifestFile)?JSON.parse(fs.readFileSync(manifestFile,'utf8')):{};
const catalogHash=hash(raw);
const savedEntries=old.catalogSha256===catalogHash?old.entries:[];
const saved=new Map((savedEntries||[]).flatMap(e=>e.files).filter(f=>f.available).map(f=>[f.url,f]));
const roles={video:'referenceVideo',resultVideo:'resultVideo',poster:'poster'};
const tasks=new Map();
const entries=catalog.entries.map(entry=>{
  const reference=credits.get(entry.id);
  const files=[];
  for(const [field,role] of Object.entries(roles)){
    if(!entry[field])continue;
    const url=new URL(entry[field]);
    const previous=saved.get(url.href);
    const f=previous?{...previous,role,url:url.href}:{role,url:url.href,status:'pending',available:false};
    files.push(f);
    if(url.protocol!=='https:' || url.origin!=='https://static.heygen.ai'){
      f.status='external';f.available=false;continue;
    }
    const task=tasks.get(url.href)??{url:url.href,role,files:[]};
    task.files.push(f);
    if(role==='referenceVideo'&&entry.mediaFingerprint)task.fingerprint=entry.mediaFingerprint;
    tasks.set(url.href,task);
  }
  return {id:entry.id,title:entry.title,author:entry.author,sourceUrl:entry.sourceUrl,
    ...(reference?.sourceUrl?{creditedSource:reference.sourceUrl,creditedAuthor:reference.authorName}:{}),files};
});
const allTasks=[...tasks.values()];
let index=0,done=0;
function publish(){
  const temp=manifestFile+'.'+randomUUID()+'.tmp';
  try{
    fs.writeFileSync(temp,JSON.stringify({schemaVersion:1,catalogSha256:catalogHash,mediaCheckedAt:catalog.mediaCheckedAt,entries},null,2)+'\n',{flag:'wx'});
    fs.renameSync(temp,manifestFile);
  }finally{fs.rmSync(temp,{force:true});}
}
function freeBytes(){
  const stat=fs.statfsSync(objects,{bigint:true});
  return stat.bavail*stat.bsize;
}
function mediaExtension(bytes){
  if(bytes.subarray(4,8).toString('ascii')==='ftyp')return '.mp4';
  if(bytes.subarray(0,8).equals(Buffer.from('89504e470d0a1a0a','hex')))return '.png';
  if(bytes[0]===0xff&&bytes[1]===0xd8&&bytes[2]===0xff)return '.jpg';
  if(bytes.subarray(0,4).toString('ascii')==='RIFF'&&bytes.subarray(8,12).toString('ascii')==='WEBP')return '.webp';
}
function permanent(message,status,httpStatus){return Object.assign(new Error(message),{status,httpStatus,permanent:true});}
async function fileDigest(file){
  const digest=createHash('sha256');
  for await(const chunk of fs.createReadStream(file))digest.update(chunk);
  return digest.digest('hex');
}
async function verifiedPrevious(task){
  const oldFile=saved.get(task.url);
  if(!oldFile||!oldFile.available||!/^([0-9a-f]{64})$/.test(oldFile.sha256)||!['.png','.jpg','.webp','.mp4'].includes(oldFile.ext))return;
  const dest=path.join(objects,oldFile.sha256+oldFile.ext),stat=fs.lstatSync(dest,{throwIfNoEntry:false});
  if(!stat?.isFile()||stat.size!==oldFile.bytes)return;
  if(await fileDigest(dest)!==oldFile.sha256)return;
  const {role,url,...payload}=oldFile;
  return payload;
}
async function download(task){
  const maxFile=512*1024*1024;
  // Leave room for ongoing renders; all currently fingerprinted reference films are below 64 MiB.
  const reserved=768n*1024n*1024n;
  if(freeBytes()<reserved)throw permanent('Insufficient free space for another reference download.','disk-space');
  const signal=AbortSignal.timeout(120000);
  const response=await fetch(task.url,{signal,redirect:'error',headers:{'Accept-Encoding':'identity'}});
  if(!response.ok){
    await response.body?.cancel();
    if(response.status>=400&&response.status<500&&![408,425,429].includes(response.status))throw permanent('CDN returned HTTP '+response.status,'unavailable',response.status);
    throw Object.assign(new Error('CDN returned HTTP '+response.status),{httpStatus:response.status});
  }
  const advertised=response.headers.get('content-length');
  if(advertised && Number(advertised)>maxFile){
    await response.body.cancel();throw permanent('Asset exceeds the 512 MiB per-file download bound.','size-limit');
  }
  const scratch=path.join(objects,'.'+randomUUID()+'.part');
  const digest=createHash('sha256');let bytes=0,first=Buffer.alloc(0);
  const verify=new Transform({transform(chunk,encoding,callback){
    if(first.length<16)first=Buffer.concat([first,chunk.subarray(0,16-first.length)]);
    bytes+=chunk.length;
    if(bytes>maxFile)return callback(permanent('Asset exceeds the 512 MiB per-file download bound.','size-limit'));
    digest.update(chunk);callback(null,chunk);
  }});
  try{
    await pipeline(response.body,verify,fs.createWriteStream(scratch,{flags:'wx'}),{signal});
    if(advertised&&Number(advertised)!==bytes)throw Error('Downloaded byte count differs from HTTP Content-Length.');
    const ext=mediaExtension(first);
    if(!ext||(task.role==='poster')===(ext==='.mp4'))throw permanent('Origin did not supply the expected media format.','invalid-media');
    const sha256=digest.digest('hex'),dest=path.join(objects,sha256+ext);
    // Identical media referenced by several cards is stored once.
    try{fs.linkSync(scratch,dest);}catch(e){
      if(e.code!=='EEXIST')throw e;
      const stored=fs.lstatSync(dest);
      if(!stored.isFile() || stored.size!==bytes || await fileDigest(dest)!==sha256)fs.renameSync(scratch,dest);
    }
    const etag=response.headers.get('etag')?.replace(/^W\//,'').replaceAll('"','');
    const actual=etag?bytes+':'+etag:null;
    return {status:'cached',available:true,sha256,bytes,ext,etag:etag??null,
      ...(task.fingerprint?{snapshotFingerprint:task.fingerprint,snapshotMatch:actual?actual===task.fingerprint:null}:{})};
  }finally{fs.rmSync(scratch,{force:true});}
}
async function cacheTask(task){
  const existing=await verifiedPrevious(task);
  if(existing)return existing;
  let failure;
  for(let attempt=1;attempt<=3;attempt++){
    try{return await download(task);}catch(e){
      failure=e;if(e.permanent||attempt===3)break;
      await new Promise(resolve=>setTimeout(resolve,attempt*750));
    }
  }
  return {status:failure.status||'failed',available:false,reason:failure.message,
    ...(failure.httpStatus?{httpStatus:failure.httpStatus}:{})};
}
async function worker(){
  while(index<allTasks.length){
    const task=allTasks[index++],payload=await cacheTask(task);
    for(const f of task.files){
      for(const key of Object.keys(f))if(key!=='role'&&key!=='url')delete f[key];
      Object.assign(f,payload);
    }
    done++;
    if(done%60===0){publish();console.log('Checked '+done+'/'+allTasks.length+' reference media URLs.');}
  }
}
console.log('Syncing '+allTasks.length+' published reference-media URLs.');
await Promise.all(Array.from({length:8},worker));
publish();
const files=entries.flatMap(e=>e.files),unique=new Map(files.filter(f=>f.available).map(f=>[f.sha256,f.bytes]));
const byRole=Object.fromEntries(Object.values(roles).map(role=>[role,{
  declared:files.filter(f=>f.role===role).length,cached:files.filter(f=>f.role===role&&f.available).length
}]));
const gaps={};for(const f of files.filter(f=>!f.available))gaps[f.reason||f.status]=(gaps[f.reason||f.status]||0)+1;
console.log(JSON.stringify({byRole,uniqueFiles:unique.size,bytes:[...unique.values()].reduce((a,b)=>a+b,0),gaps,snapshotChanges:files.filter(f=>f.snapshotMatch===false).length},null,2));

