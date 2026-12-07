// Hydrate the exact source files used by the pinned OpenMotion registry installer.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {fileURLToPath} from 'node:url';
import {randomUUID,createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';

const app=fileURLToPath(new URL('../',import.meta.url));
const vendor=path.join(app,'third-party','openmotion');
const cache=path.join(app,'third-party','openmotion-registry');
const registry=JSON.parse(fs.readFileSync(path.join(vendor,'library/components/registry/catalog.json')));
const {revision}=registry;
if(!/^[0-9a-f]{40}$/.test(revision))throw Error('Invalid pinned registry revision.');
const version=JSON.parse(fs.readFileSync(path.join(vendor,'package.json'))).dependencies.hyperframes;
if(!/^\d+\.\d+\.\d+$/.test(version))throw Error('Expected an exact HyperFrames release.');
const repo='https://github.com/heygen-com/hyperframes.git';
const scratch=fs.mkdtempSync(path.join(os.tmpdir(),'frame-x-registry-sync-'));
const checkout=path.join(scratch,'source');
const bundled=new Set(['data-chart','logo-outro','vfx-liquid-background','vfx-liquid-glass','vfx-magnetic','vfx-portal']);
const sha=(data,algorithm='sha256')=>createHash(algorithm).update(data).digest('hex');
function safe(name){
  if(typeof name!=='string'||!name.split('/').every(s=>s&&!s.startsWith('.')&&!/[\\:*?"<>\x00-\x1f|]/.test(s)&&!/[. ]$/.test(s)))throw Error('Invalid registry path: '+name);
  return name;
}
function git(args,input){
  return execFileSync('git',args,{encoding:'utf8',maxBuffer:8*1024*1024,input,windowsHide:true,env:{...process.env,GIT_LFS_SKIP_SMUDGE:'1'}});
}
function save(file,bytes){
  fs.mkdirSync(path.dirname(file),{recursive:true});
  if(fs.existsSync(file)&&fs.readFileSync(file).equals(bytes))return;
  const tmp=file+'.'+randomUUID()+'.tmp';
  try{fs.writeFileSync(tmp,bytes,{flag:'wx'});fs.renameSync(tmp,file);}finally{fs.rmSync(tmp,{force:true});}
}
function sourceDir(item){
  if(!/^[a-z0-9-]+$/.test(item.name))throw Error('Invalid registry name.');
  const group={'hyperframes:component':'components','hyperframes:block':'blocks'}[item.type];
  if(!group)throw Error('Unknown registry item type.');
  return 'registry/'+group+'/'+item.name+'/';
}
function collectTree(){
  git(['-c','core.longpaths=true','clone','--no-checkout','--filter=blob:none','--depth','1','--single-branch','--branch','v'+version,repo,checkout]);
  const G=(args,input)=>git(['-C',checkout,...args],input);
  if(G(['rev-parse','HEAD']).trim()!==revision)throw Error('Release tag did not resolve to the pinned commit.');
  G(['config','core.autocrlf','false']);
  const paths=new Map();
  for(const entry of G(['ls-tree','-r','-z','HEAD','--','LICENSE','NOTICE','registry/blocks','registry/components']).split('\0')){
    const match=entry.match(/^(100644|100755) blob ([0-9a-f]{40})\t(.+)$/);
    if(match)paths.set(match[3],match[2]);
  }
  const include=new Set(['LICENSE']);
  const notices=new Map();
  for(const item of registry.items){
    const dir=sourceDir(item);
    for(const file of item.files){
      safe(file.path);safe(file.target);
      if(!file.url && paths.has(dir+file.path))include.add(dir+file.path);
    }
    const extra=[...paths.keys()].filter(p=>p.startsWith(dir)&&/(license|notice|credits|copyright|copying|(?:^|[-_])ofl(?:[-_.]|$))/i.test(path.posix.basename(p)));
    notices.set(item.name,extra.map(p=>p.slice(dir.length)));
    for(const p of extra)include.add(p);
  }
  G(['sparse-checkout','set','--no-cone','--stdin'],[...include].map(p=>'/'+p).join('\n')+'\n');
  G(['-c','core.longpaths=true','checkout','--detach','--quiet',revision]);
  function blob(p){
    if(!paths.has(p))throw Error('Missing Git blob at pinned revision.');
    const bytes=fs.readFileSync(path.join(checkout,p));
    if(sha(Buffer.concat([Buffer.from('blob '+bytes.length+'\0'),bytes]),'sha1')!==paths.get(p))throw Error('Git blob integrity mismatch for '+p);
    if(bytes.length<1024 && bytes.toString('utf8').startsWith('version https://git-lfs.github.com/spec/'))throw Error('Unhydrated source Git LFS pointer.');
    return bytes;
  }
  return {blob,notices};
}
async function download(raw){
  const url=new URL(raw);
  if(url.origin!=='https://static.heygen.ai')throw Error('Unexpected asset CDN origin.');
  let last;
  for(let attempt=0;attempt<3;attempt++){
    try{
      const response=await fetch(url,{redirect:'error',signal:AbortSignal.timeout(90000)});
      if(!response.ok)throw Error('CDN returned HTTP '+response.status);
      const bytes=Buffer.from(await response.arrayBuffer());
      if(!bytes.length||bytes.length>64*1024*1024||/^(?:<!doctype html|<html)/i.test(bytes.subarray(0,40).toString().trim()))throw Error('Unexpected CDN payload.');
      const hashPrefix=path.posix.basename(url.pathname).match(/^([a-f0-9]{16})\./)?.[1];
      if(hashPrefix&&!sha(bytes).startsWith(hashPrefix))throw Error('CDN content hash differs from its published URL.');
      return bytes;
    }catch(e){last=e;}
  }
  throw last;
}
try{
  const {blob,notices}=collectTree();
  const cdn=new Map();
  const urls=[...new Set(registry.items.flatMap(i=>i.files.flatMap(f=>f.url?[f.url]:[])))];
  let index=0;
  async function worker(){
    while(index<urls.length){
      const url=urls[index++];
      try{cdn.set(url,{bytes:await download(url)});}catch(e){cdn.set(url,{error:e.message});}
    }
  }
  await Promise.all(Array.from({length:6},worker));
  fs.mkdirSync(cache,{recursive:true});
  save(path.join(cache,'LICENSE'),blob('LICENSE'));
  save(path.join(cache,'OPENMOTION-NOTICE.md'),fs.readFileSync(path.join(vendor,'library/components/registry/README.md')));
  const manifest={revision,repository:repo,version,items:[]};
  for(const item of registry.items){
    const dir=sourceDir(item),primary=item.files.find(f=>f.type==='hyperframes:snippet')??item.files.find(f=>f.type==='hyperframes:composition')??item.files[0];
    const files=item.files.map(f=>({...f}));
    for(const name of notices.get(item.name)){
      if(!files.some(f=>f.path===name))files.push({path:name,target:name,type:'notice'});
    }
    const record={name:item.name,primary:primary.path,complete:true,files:[]};
    for(const f of files){
      const gitPath=dir+f.path;
      const source=f.url||('https://github.com/heygen-com/hyperframes/blob/'+revision+'/'+gitPath);
      const info={path:f.path,target:f.target,type:f.type,source,available:false};
      try{
        let bytes;
        if(f.url){
          const asset=cdn.get(f.url);
          if(asset.error)throw Error(asset.error);
          bytes=asset.bytes;
        }else bytes=blob(gitPath);
        if(item.type==='hyperframes:block' && bundled.has(item.name) && f.path===primary.path){
          const original='upstream-original/'+f.path;
          save(path.join(cache,item.name,original),bytes);
          record.upstreamOriginal={path:original,sha256:sha(bytes),source};
          const local='library/components/registry/blocks/'+item.name+'.html';
          bytes=fs.readFileSync(path.join(vendor,local));
          info.source='openmotion:'+local;
        }
        save(path.join(cache,item.name,f.path),bytes);
        Object.assign(info,{available:true,bytes:bytes.length,sha256:sha(bytes)});
      }catch(e){record.complete=false;info.error=e.message;}
      record.files.push(info);
    }
    manifest.items.push(record);
  }
  save(path.join(cache,'manifest.json'),Buffer.from(JSON.stringify(manifest,null,2)+'\n'));
  const records=manifest.items.flatMap(i=>i.files);
  const missing=manifest.items.flatMap(i=>i.files.filter(f=>!f.available).map(f=>({item:i.name,path:f.path,reason:f.error})));
  console.log(JSON.stringify({revision,items:manifest.items.length,complete:manifest.items.filter(i=>i.complete).length,files:records.length,bytes:records.reduce((total,f)=>total+(f.bytes||0),0),cdnUrls:urls.length,missing},null,2));
  if(missing.length)process.exitCode=1;
}finally{
  if(path.dirname(scratch)!==path.resolve(os.tmpdir())||!path.basename(scratch).startsWith('frame-x-registry-sync-'))throw Error('Unexpected scratch path.');
  fs.rmSync(scratch,{recursive:true,force:true,maxRetries:3});
}

