import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { pipeline } from 'node:stream/promises';
import { APP, PROJECTS, types, projectFile, projectId, createProject, safeName, state, snapshot, validate, assetsFor, mediaPath, confined, addFile, saveEdits, undo, redo, plan, render, exportsDir, fail } from './project.mjs';
import { runAssistant, codexStatus, startCodexLogin } from './assistant.mjs';
import { botStatus, configureBot,botBrief,botReply } from './grok-bot.mjs';
import { editMode, setEditMode } from './edit-mode.mjs';
import {readOpenMotion,searchOpenMotion,resolveOpenMotionFile} from './openmotion-library.mjs';
import {getComposition,createComposition,listCompositions,listCompositionTemplates} from './openmotion-composition.mjs';
import {motionMcpConfig,openMotionStudio} from './openmotion-studio.mjs';
import {analyzeReference,chooseManifest,installMotionResources,motionInstallState,openCodexTerminal} from './desktop-tools.mjs';
import {renderCompositionAsset} from './openmotion-workflow.mjs';
import {buildVersion} from './build-version.mjs';
import {timelinePreviews} from './timeline-preview.mjs';
import {motionMaskFrame,motionSynthesisStatus,synthesizeMotion} from './motion-synthesis.mjs';

const mime={'.html':'text/html; charset=utf-8','.css':'text/css; charset=utf-8','.js':'text/javascript; charset=utf-8','.ttf':'font/ttf','.ico':'image/x-icon','.mp4':'video/mp4','.webm':'video/webm','.mov':'video/quicktime','.mkv':'video/x-matroska','.png':'image/png','.jpg':'image/jpeg','.jpeg':'image/jpeg','.webp':'image/webp','.wav':'audio/wav','.mp3':'audio/mpeg','.ogg':'audio/ogg','.flac':'audio/flac','.m4a':'audio/mp4','.aac':'audio/aac'};
function send(res,value,status=200){
  res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'});res.end(JSON.stringify(value));
}
async function body(req){
  if(!req.headers['content-type']?.startsWith('application/json')) fail('JSON expected.',415);
  const chunks=[];let bytes=0;for await(const c of req){bytes+=c.length;if(bytes>2_000_000) fail('Edit request is too large.',413);chunks.push(c);}
  try{return JSON.parse(Buffer.concat(chunks).toString('utf8'));}catch{fail('Invalid JSON.');}
}
function serveFile(req,res,file){
  const size=fs.statSync(file).size;
  const headers={'Content-Type':mime[path.extname(file).toLowerCase()]||'application/octet-stream','Accept-Ranges':'bytes','Cache-Control':'no-cache'};
  let start=0,end=size-1,status=200;
  if(req.headers.range){
    const m=/^bytes=(\d*)-(\d*)$/.exec(req.headers.range);
    if(!m||(!m[1]&&!m[2])){res.writeHead(416,{'Content-Range':'bytes */'+size});res.end();return;}
    start=m[1]?Number(m[1]):Math.max(0,size-Number(m[2]));end=m[1]&&m[2]?Math.min(Number(m[2]),size-1):size-1;
    if(start>end||start>=size||!Number.isSafeInteger(start)){res.writeHead(416,{'Content-Range':'bytes */'+size});res.end();return;}
    headers['Content-Range']='bytes '+start+'-'+end+'/'+size;status=206;
  }
  headers['Content-Length']=Math.max(0,end-start+1);res.writeHead(status,headers);
  if(req.method==='HEAD'||!size) {res.end();return;}
  const stream=fs.createReadStream(file,{start,end});stream.on('error',()=>res.destroy());res.on('close',()=>stream.destroy());stream.pipe(res);
}
export async function startServer(input,port=4307,rememberFile=null){
  let active=projectFile(input);const jobs=new Map(),memo=new Map(),controllers=new Map();
  const build=await buildVersion();
  const clipPreview=timelinePreviews();
  function choices(){
    const out=new Map([[projectId(active),active]]);
    for(const d of fs.existsSync(PROJECTS)?fs.readdirSync(PROJECTS,{withFileTypes:true}):[]){
      if(!d.isDirectory())continue;
      const f=path.join(PROJECTS,d.name,'Proyecto','frame-x.json');
      if(fs.existsSync(f)) {const abs=projectFile(f);out.set(projectId(abs),abs);}
    } for(const [id,f] of memo) out.set(id,f);return out;
  }
  function job(kind,fn){
    if([...jobs.values()].some(j=>j.kind===kind&&j.status==='running'))fail('A '+kind+' job is already running.',409);
    for(const [key,j] of jobs) if(j.status!=='running'&&jobs.size>60) jobs.delete(key);
    const initialMessage={agent:'Preparing edit…',setup:'Checking local motion resources…'};
    const id=crypto.randomUUID(),j={id,kind,status:'running',message:initialMessage[kind]||'Rendering MP4…'};
    const controller=new AbortController();
    if(kind==='agent'||kind==='motion')controllers.set(id,controller);
    jobs.set(id,j);
    Promise.resolve().then(()=>fn(j,controller.signal)).then(result=>Object.assign(j,result,{status:'done'}))
      .catch(e=>Object.assign(j,{status:'error',message:controller.signal.aborted?'Request canceled.':e.message}))
      .finally(()=>controllers.delete(id));
    return {id};
  }
  const server=http.createServer(async(req,res)=>{
    try{
      const host=req.headers.host, bind=server.address().port;
      if(host!=='127.0.0.1:'+bind && host!=='localhost:'+bind) fail('Local host required.',403);
      const base='http://'+host,u=new URL(req.url,base),route=decodeURIComponent(u.pathname);
      res.setHeader('X-Content-Type-Options','nosniff');res.setHeader('Referrer-Policy','no-referrer');
      res.setHeader('Content-Security-Policy',"default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; media-src 'self' blob:; connect-src 'self'; frame-ancestors 'none'; object-src 'none'");
      if(req.method==='POST'&&(req.headers['x-frame-x']!=='1'||(req.headers.origin&&req.headers.origin!==base))) fail('Open Frame X locally to edit.',403);
      const requested=req.headers['x-frame-x-project'] || (route.startsWith('/media/')||['/api/clip-preview','/api/motion/mask-frame'].includes(route)?u.searchParams.get('project'):null);
      const file=requested?(choices().get(requested)??fail('Project not found.',404)):active;
      if(req.method==='GET'||req.method==='HEAD'){
        if(route==='/api/health')return send(res,{app:'Frame X',version:3,build});
        if(route==='/api/clip-preview'){
          const {bytes,etag}=await clipPreview(file,u.searchParams.get('id'));
          res.setHeader('Cache-Control','private, no-cache');res.setHeader('ETag',etag);
          if(req.headers['if-none-match']===etag){res.writeHead(304);return res.end();}
          res.writeHead(200,{'Content-Type':'image/png','Content-Length':bytes.length});return res.end(req.method==='HEAD'?undefined:bytes);
        }
        if(route==='/api/motion/install-state')return send(res,{...motionInstallState(),build});
        if(route==='/api/motion/synthesis')return send(res,await motionSynthesisStatus());
        if(route==='/api/motion/mask-frame'){
          const png=await motionMaskFrame(file,u.searchParams.get('source'),Number(u.searchParams.get('from')??0));
          res.writeHead(200,{'Content-Type':'image/png','Cache-Control':'no-store'});return res.end(png);
        }
        if(route==='/api/motion/search')return send(res,searchOpenMotion({query:u.searchParams.get('q')||'',kind:u.searchParams.get('kind')||'',limit:24,offset:Number(u.searchParams.get('offset')||0)}));
        if(route==='/api/motion/resource')return send(res,readOpenMotion(u.searchParams.get('id'),u.searchParams.get('file')||undefined));
        if(route==='/api/motion/image'){
          const media=resolveOpenMotionFile(u.searchParams.get('id'),u.searchParams.get('file'));
          if(!['.png','.jpg','.jpeg','.webp'].includes(path.extname(media).toLowerCase()))fail('Choose a raster preview image.');
          return serveFile(req,res,media);
        }
        if(route==='/api/motion/video'){
          const media=resolveOpenMotionFile(u.searchParams.get('id'),u.searchParams.get('file'));
          if(!['.mp4','.webm','.mov','.m4v'].includes(path.extname(media).toLowerCase()))fail('Choose a local video preview.');
          return serveFile(req,res,media);
        }
        if(route==='/api/motion/workspace')return send(res,{compositions:listCompositions(file),templates:listCompositionTemplates()});
        if(route==='/api/connections')return send(res,{...botStatus(),codex:await codexStatus()});
        if(route==='/api/codex-status')return send(res,await codexStatus());
        if(route==='/api/mode')return send(res,{mode:editMode()});
        if(route==='/api/revision')return send(res,{revision:snapshot(file).revision,mode:editMode()});
        if(route==='/api/project')return send(res,state(file));
        if(route==='/api/projects')return send(res,{active:projectId(file),projects:[...choices()].map(([id,f])=>({id,name:snapshot(f).project.name}))});
        if(route==='/api/assets')return send(res,{assets:[...assetsFor(file).values()].sort((a,b)=>(a.source==='library')-(b.source==='library')||a.name.localeCompare(b.name))});
        if(route.startsWith('/api/jobs/'))return send(res,jobs.get(route.slice(10))??fail('Job not found.',404));
        if(route.startsWith('/media/'))return serveFile(req,res,mediaPath(file,route.slice(7)));
        if(route.startsWith('/exports/')){
          const outputProject=u.searchParams.has('project')?choices().get(u.searchParams.get('project')):file;
          if(!outputProject)fail('Project not found.',404);
          const name=safeName(route.slice(9));if(!name.toLowerCase().endsWith('.mp4')) fail('MP4 expected.');
          return serveFile(req,res,confined(exportsDir(outputProject),name));
        }
        if(route==='/favicon.ico')return serveFile(req,res,path.join(APP,'frame-x.ico'));
        if(route==='/fonts/PlayfairDisplay.ttf'||route==='/fonts/PlayfairDisplay-Italic.ttf')return serveFile(req,res,path.join(APP,route.slice(1)));
        if(['/','/index.html','/editor.js','/editor.css','/timeline-tools.js','/cut-workspace.css','/workspace.js','/workspace.css','/motion.js','/motion.css','/edit-swarm.js','/edit-swarm.css'].includes(route))return serveFile(req,res,path.join(APP,'web',route==='/'?'index.html':route.slice(1)));
        fail('Not found.',404);
      }
      if(req.method!=='POST')fail('Unsupported method.',405);
      if(route==='/api/import'){
        const name=safeName(u.searchParams.get('name'));if(!types[path.extname(name).toLowerCase()]) fail('Unsupported asset type.');
        const temp=fs.mkdtempSync(path.join(os.tmpdir(),'frame-x-upload-')), upload=path.join(temp,name);
        try {await pipeline(req,fs.createWriteStream(upload,{flags:'wx'}));return send(res,{asset:addFile(file,upload,name)});}finally{fs.rmSync(temp,{recursive:true,force:true});}
      }
      const data=await body(req);
      if(route==='/api/motion/analyze')return send(res,await analyzeReference(file,data.src));
      if(route==='/api/motion/synthesis')return send(res,job('motion',(j,signal)=>synthesizeMotion(file,data,{signal,onProgress:message=>j.message=message})),202);
      if(route==='/api/motion/mcp')return send(res,motionMcpConfig(file));
      if(route==='/api/motion/install')return send(res,job('setup',j=>installMotionResources(msg=>j.message=msg)),202);
      if(route==='/api/pick-manifest')return send(res,{path:await chooseManifest()});
      if(route==='/api/codex-terminal')return send(res,await openCodexTerminal(file));
      if(route==='/api/bot/brief'||route==='/api/bot/reply'){
        const brief=botBrief(data.ticket);
        if(brief.file!==file)fail('This request belongs to another project.',409);
        return send(res,route==='/api/bot/brief'?brief:botReply(data.ticket,data.plan));
      }
      if(route==='/api/motion/studio')return send(res,await openMotionStudio(file,data.id?getComposition(file,data.id):undefined));
      if(route==='/api/motion/create')return send(res,await createComposition(file,{templateId:data.templateId,html:data.html,assets:data.assets,name:data.name}));
      if(route==='/api/codex-login')return send(res,await startCodexLogin());
      if(route==='/api/mode')return send(res,{mode:setEditMode(data.mode)});
      if(route==='/api/connections')return send(res,configureBot(data));
      if(route==='/api/cancel'){
        const controller=controllers.get(data.id);
        if(controller)controller.abort();
        return send(res,{canceled:Boolean(controller)});
      }
      if(route==='/api/open'||route==='/api/new'){
        let next;
        if(route==='/api/open'){
          if(data.path!==undefined){
            if(typeof data.path!=='string'||!path.isAbsolute(data.path)||/^[\\/]{2}/.test(data.path))fail('Enter an absolute local project folder or frame-x.json path.');
            next=projectFile(data.path);validate(snapshot(next).project);
          }else next=choices().get(data.id)??fail('Project not found.',404);
        }else{
          const name=safeName(data.name);
          if(data.folder!==undefined&&typeof data.folder!=='string')fail('Enter a local project folder.');
          const folder=data.folder?.trim()||path.join(PROJECTS,name);
          if(!path.isAbsolute(folder)||/^[\\/]{2}/.test(folder))fail('Enter an absolute local project folder.');
          next=createProject(folder,name,data);
        }
        const nextState=state(next);
        if(rememberFile){const tmp=rememberFile+'.'+crypto.randomUUID()+'.tmp';try{fs.writeFileSync(tmp,next,{flag:'wx'});fs.renameSync(tmp,rememberFile);}finally{if(fs.existsSync(tmp))fs.unlinkSync(tmp);}}
        memo.set(projectId(active),active);active=next;return send(res,nextState);
      }
      const start=snapshot(file);
      if(data.revision!==start.revision)fail('Timeline changed. Reload the project.',409);
      if(route==='/api/motion/render'){
        const scene=getComposition(file,data.id);
        return send(res,job('motion',(j,signal)=>renderCompositionAsset(file,scene,{revision:data.revision,playhead:data.playhead,place:data.place===true,signal,onProgress:s=>j.message=String(s)})),202);
      }
      if(route==='/api/undo')return send(res,undo(file,data.revision));
      if(route==='/api/redo')return send(res,redo(file,data.revision));
      if(route==='/api/edit')return send(res,saveEdits(file,data.revision,data.operations));
      if(route==='/api/render')return send(res,job('render',async j=>{const result=await render(file,data.revision,s=>j.message=s);return {url:result.url,message:'MP4 ready'};}),202);
      if(route==='/api/agent'){
        if(typeof data.prompt!=='string'||!data.prompt.trim()||data.prompt.length>12000)fail('Enter a brief of up to 12,000 characters.');
        return send(res,job('agent',(j,signal)=>runAssistant(file,data,update=>Object.assign(j,update),signal)),202);
      }
      fail('Not found.',404);
    } catch(e){if(!res.headersSent)send(res,{error:e.message},e.status??(e.code==='ENOENT'?404:500));else res.destroy();}
  });
  await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(port,'127.0.0.1',resolve);});
  console.log('Frame X · http://127.0.0.1:'+server.address().port+'/');return server;
}
