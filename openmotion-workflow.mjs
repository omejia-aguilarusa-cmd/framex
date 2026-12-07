import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {APP, addFile, assetsFor, describeAsset, fail, plan, saveEdits, snapshot} from './project.mjs';
import {readOpenMotion, searchOpenMotion} from './openmotion-library.mjs';
import {catalogVisual} from './motion-reference.mjs';
import {createComposition, getComposition, listCompositions, listCompositionTemplates} from './openmotion-composition.mjs';
import {motionMcpConfig,renderMotionScene} from './openmotion-studio.mjs';

export const motionGuide = [
  'If openMotion.checkout is null, use the native timeline or FFmpeg for this edit. OpenMotion scenes and tools become available after the optional installation.',
  'Visual references show movement and composition in playback order. For each attached referenceSheet inspect its frames alongside its sample times. When working from a local bot, use framex motion analyze <manifest> <visualReference or context.reference> <new.jpg> and inspect the contact sheet.',
  'Choose how to fulfill the actual brief: native timeline/FFmpeg for footage edits, or an editable OpenMotion HTML scene for animated type, charts, branded graphics and multi-shot design. You can combine methods. Use reference guides as design references and original or approved media as footage.',
  'For new motion graphics return motions:[{key,name,html,assets:[]}] and timeline operations using src:"motion:<key>". For an unchanged runnable template use templateId instead of html. To use an existing project composition use {key,compositionId}. Each motion must be used by an add or set operation. Choose valid timing, fit the project or explicitly change its duration. Use kind:"video" and add an explicit kind:"audio" clip referencing the same source when the scene supplies requested sound.',
  'html is a COMPLETE editable local HTML document with one root data-composition-id="main", numeric data-start="0", data-duration in seconds, data-width and data-height. Use inline CSS, markup and a deterministic seekable GSAP timeline. Use <script src="vendor/gsap.min.js"></script>, register window.__timelines = window.__timelines || {}; window.__timelines.main = gsap.timeline({paused:true}); and tween visible content on it. No hosted scripts or fonts. Frame X supplies the local GSAP file. assets is an array of real project src values to copy; reference those relative paths inside HTML. Return scene markup in the JSON response so Frame X can create, render and attach it automatically.',
  'Use the attached project-scoped OpenMotion MCP tools for supported production tasks when appropriate. Create in a new Studio composition and use its compositionId for the rendered result. Keep unrelated existing projects, sources and versions intact. Use account-backed media generation or external uploads only when requested. Set exportMP4:true only when the user requests a final rendered video.'
].join('\n');

export function creativeResources(prompt,ids=[]){
  if(!Array.isArray(ids)||ids.length>8||ids.some(id=>typeof id!=='string'))fail('Choose up to eight motion resources.');
  const unique=[...new Set(ids)];
  const checkout=path.join(APP,'third-party','openmotion');
  if(!fs.existsSync(path.join(checkout,'library','templates','catalog'))){
    if(unique.length)fail('Install the Motion library with tools/setup-openmotion.ps1 before attaching its resources.');
    return {checkout:null,resources:[],matches:[],templateCount:0,templates:[]};
  }
  const matches=searchOpenMotion({query:prompt.slice(0,1200),limit:12}).items;
  const readIds=[...new Set([...unique,...matches.slice(0,2).map(item=>item.id)])];
  const resources=readIds.map(id=>{
    const item=readOpenMotion(id);
    return {id,kind:item.kind,title:item.title,description:item.description,path:item.path,templateId:item.templateId,
      ...(unique.includes(id)&&catalogVisual(item)?{visualReference:id}:{}),
      files:item.files?.filter(f=>f.available).slice(0,20).map(f=>f.path),
      excerpt:(item.text||'').slice(0,unique.includes(id)?5000:1600)};
  });
  const relevant=new Set([...resources,...matches].map(item=>item.templateId).filter(Boolean));
  const templates=listCompositionTemplates();
  const candidates=[...templates.filter(t=>relevant.has(t.id)),...templates.filter(t=>!relevant.has(t.id))].slice(0,18);
  return {
    checkout,
    resources,templateCount:templates.length,
    matches:matches.map(({id,title,kind})=>({id,title,kind})),
    templates:candidates.map(({id,name,title,width,height,duration})=>({id,title:name||title||id,width,height,duration}))
  };
}

function expectRevision(file,revision){
  if(snapshot(file).revision!==revision)fail('The timeline changed. Your edited composition is available in Motion library.',409);
}
function placementOps(project,scene,asset,audio,playhead){
  const prefix='assets/motion-'+scene.id+'-';
  const linked=project.clips.filter(c=>c.src?.startsWith(prefix));
  if(linked.length){
    if(!audio && linked.some(c=>c.kind==='audio'))fail('The new render has no audio stream for the existing audio clip.');
    return linked.map(c=>({op:'set',id:c.id,changes:{src:asset.src}}));
  }
  const duration=Math.min(project.duration-playhead,asset.duration);
  if(!(duration>0))fail('Move the playhead before the end to place the rendered scene.');
  const track=Math.max(-1,...project.clips.map(c=>c.track??0))+1;
  const clip={id:randomUUID(),name:scene.name,kind:'video',src:asset.src,start:playhead,duration,track};
  return [{op:'add',clip},...(audio?[{op:'add',clip:{...clip,id:randomUUID(),name:(scene.name+' audio').slice(0,200),kind:'audio',track:track+1}}]:[])];
}
export async function renderCompositionAsset(file,scene,options={}){
  const {project,revision}=snapshot(file);
  if(options.revision && options.revision!==revision)fail('The timeline changed before rendering.',409);
  const at=options.playhead??0;
  if(!Number.isFinite(at)||at<0||at>project.duration)fail('Invalid placement time.');
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'frame-x-motion-render-'));
  try{
    const name='motion-'+scene.id+'-'+randomUUID().slice(0,8)+'.mp4',output=path.join(dir,name);
    await renderMotionScene(scene.directory,output,{fps:project.fps,signal:options.signal,onProgress:options.onProgress});
    options.signal?.throwIfAborted();
    const probe=JSON.parse(execFileSync('ffprobe',['-v','error','-show_entries','stream=codec_type:format=duration','-of','json',output],{encoding:'utf8',windowsHide:true,timeout:20000}));
    if(!probe.streams?.some(s=>s.codec_type==='video')||!(Number(probe.format?.duration)>0))fail('OpenMotion produced no playable video.');
    const audio=probe.streams.some(s=>s.codec_type==='audio');
    expectRevision(file,revision);
    let ops;
    if(options.place){
      const candidate=describeAsset('assets/'+name,output);
      ops=placementOps(project,scene,candidate,audio,at);
      const available=assetsFor(file);available.set(candidate.src,candidate);plan(project,ops,available);
    }
    const asset=addFile(file,output,name);
    const result={compositionId:scene.id,asset,hasAudio:audio};
    if(ops)result.state=saveEdits(file,revision,ops);
    return result;
  }finally{fs.rmSync(dir,{recursive:true,force:true,maxRetries:4,retryDelay:100});}
}

export async function resolveMotionPlan(file,revision,result,progress,signal){
  if(result.motions===undefined)return;
  if(!Array.isArray(result.motions)||result.motions.length>20)fail('Expected up to 20 motion scenes.');
  const refs=new Map();
  for(const op of result.operations){
    const holder=op.op==='add'?op.clip:op.op==='set'?op.changes:null;
    if(typeof holder?.src==='string'&&holder.src.startsWith('motion:')){
      const key=holder.src.slice(7);
      if(!refs.has(key))refs.set(key,[]);
      refs.get(key).push(holder);
    }
  }
  const keys=new Set();
  for(const item of result.motions){
    if(!item||typeof item.key!=='string'||!/^[-\w]{1,80}$/.test(item.key)||keys.has(item.key)||!refs.has(item.key))fail('Each motion scene needs a unique key referenced by a timeline operation.');
    keys.add(item.key);
  }
  if(keys.size!==refs.size)fail('A referenced motion scene is missing.');
  const scenes=[];
  for(const item of result.motions){
    expectRevision(file,revision);signal?.throwIfAborted();
    const scene=item.compositionId?getComposition(file,item.compositionId):await createComposition(file,{...item,signal});
    progress({message:'Rendering '+scene.name+'…'});
    const rendered=await renderCompositionAsset(file,scene,{revision,signal,onProgress:message=>progress({message:String(message)})});
    for(const holder of refs.get(item.key))holder.src=rendered.asset.src;
    scenes.push({id:scene.id,name:scene.name,src:rendered.asset.src});
  }
  delete result.motions;
  result.compositions=scenes;
}

export function workspaceScenes(file){
  return listCompositions(file).map(({id,name,width,height,duration})=>({id,name,width,height,duration}));
}

// Session-scoped Codex configuration. Other projects' native tool connections are unaffected.
export function motionCodexArgs(file,readOnly=false){
  if(!fs.existsSync(path.join(APP,'third-party','openmotion-local','node_modules','hyperframes','package.json')))return [];
  const config=motionMcpConfig(file);
  const args=[];
  function field(key,value){args.push('-c','mcp_servers.framex_motion.'+key+'='+JSON.stringify(value));}
  field('command',config.command);field('args',config.args);field('cwd',config.cwd);
  for(const [key,value] of Object.entries(config.env))field('env.'+key,value);
  if(readOnly)field('enabled_tools',['openmotion_list_templates','openmotion_get_template','openmotion_list_skills','openmotion_get_skill','openmotion_get_project','openmotion_get_workflow']);
  return args;
}
