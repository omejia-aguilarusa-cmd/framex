import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

export const APP = path.dirname(fileURLToPath(import.meta.url));
const legacyProjects=path.resolve(APP,'..','Video Projects');
export const PROJECTS=path.resolve(process.env.FRAME_X_PROJECTS ||
  (fs.existsSync(legacyProjects)?legacyProjects:path.join(os.homedir(),'Videos','Frame X Projects')));
export const DEMO=path.join(PROJECTS,'Tu recuerdo - Frame X','Proyecto','frame-x.json');
export function defaultProject(){
  if(fs.existsSync(DEMO))return DEMO;
  const folder=path.join(PROJECTS,'First edit'),file=path.join(folder,'Proyecto','frame-x.json');
  if(!fs.existsSync(file)){
    try{return createProject(folder,'First edit');}
    catch(error){if(!fs.existsSync(file))throw error;}
  }
  return file;
}
export const LIBRARY = path.join(APP, 'library');
export const types = {'.jpg':'image','.jpeg':'image','.png':'image','.webp':'image','.mp4':'video','.mov':'video','.m4v':'video','.webm':'video','.mkv':'video','.wav':'audio','.ogg':'audio','.flac':'audio','.mp3':'audio','.m4a':'audio','.aac':'audio'};
const clipFields = new Set('id kind name start duration in track src text volume x y fontSize font color fadeIn fadeOut motion effect opacity role'.split(' '));
export function fail(message, status=400) { throw Object.assign(new Error(message), {status}); }
export function safeName(name) {
  if (typeof name !== 'string' || !name.trim() || name.length>140 || /[\\/:*?"<>|\x00-\x1f]/u.test(name) || /[. ]$/.test(name) || /^\./.test(name) || /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)/i.test(name)) fail('Choose a valid filename.');
  return name;
}
export function confined(base, rel) {
  if (typeof rel!=='string'||!rel||rel.includes('\\')||rel.split('/').some(x=>!x||x==='.'||x==='..'||x.includes(':'))) fail('Invalid local media path.');
  const home=fs.realpathSync(base), target=fs.realpathSync(path.join(home, rel));
  const diff=path.relative(home,target);
  if (!diff || diff.startsWith('..'+path.sep) || diff==='..'||path.isAbsolute(diff)||!fs.statSync(target).isFile()) fail('Invalid local file.');
  return target;
}
export function projectFile(input=defaultProject()) {
  let p=path.resolve(input);
  if(fs.existsSync(p)&&fs.statSync(p).isDirectory()) p=fs.existsSync(path.join(p,'frame-x.json'))?path.join(p,'frame-x.json'):path.join(p,'Proyecto','frame-x.json');
  if(path.basename(p)!=='frame-x.json'||!fs.existsSync(p)) fail('Frame X project not found: '+p,404);
  return fs.realpathSync(p);
}
const readJSON=p=>JSON.parse(fs.readFileSync(p,'utf8').replace(/^\uFEFF/,''));
export const digest=x=>crypto.createHash('sha256').update(x).digest('hex');
export function snapshot(file) {
  const bytes=fs.readFileSync(file);
  return {project:JSON.parse(bytes.toString('utf8').replace(/^\uFEFF/,'')),revision:digest(Buffer.concat([Buffer.from(file+'\n'),bytes]))};
}
const metaDir=file=>path.join(path.dirname(file),'.frame-x');
export const exportsDir=file=>path.join(path.basename(path.dirname(file))==='Proyecto'?path.dirname(path.dirname(file)):path.dirname(file),'Exports');
function dbUse(file, fn){
  const dir=metaDir(file); fs.mkdirSync(dir,{recursive:true});
  const db=new DatabaseSync(path.join(dir,'state.sqlite'));
  try {
    db.exec('PRAGMA busy_timeout=5000; CREATE TABLE IF NOT EXISTS exports (v INTEGER PRIMARY KEY, revision TEXT NOT NULL, filename TEXT NOT NULL UNIQUE, done INTEGER NOT NULL DEFAULT 0); BEGIN IMMEDIATE');
    const result=fn(db);db.exec('COMMIT');return result;
  } finally { db.close(); }
}
function atomicJSON(file, value) {
  const temp=file+'.'+crypto.randomUUID()+'.tmp';
  try { fs.writeFileSync(temp,JSON.stringify(value,null,2)+'\n',{flag:'wx'});fs.renameSync(temp,file); }
  finally { if(fs.existsSync(temp)) fs.unlinkSync(temp); }
}
function numeric(value,min,max,label,integer=false){
  if(!Number.isFinite(value)||value<min||value>max||(integer&&!Number.isInteger(value))) fail('Invalid '+label);
  return value;
}
export function validate(project, available) {
  if(!project||typeof project.name!=='string'||!project.name.trim()||project.name.length>140) fail('A project needs a name.');
  for(const k of ['width','height']) if(numeric(project[k],2,8192,k,true)%2) fail(k+' must be even.');
  numeric(project.fps,1,240,'frame rate'); numeric(project.duration,1/project.fps,24*3600,'duration');
  if(!Array.isArray(project.clips)||project.clips.length>4000) fail('Expected a timeline clip list.');
  const ids=new Set();
  for(const c of project.clips) {
    if(!c || typeof c!=='object'||Array.isArray(c)||Object.keys(c).some(k=>!clipFields.has(k))) fail('Unsupported clip fields.');
    if(typeof c.id!=='string'||!/^[-a-zA-Z0-9_]{1,100}$/.test(c.id)||ids.has(c.id)) fail('Clip IDs must be unique.');
    ids.add(c.id);
    if(typeof c.name!=='string'||!c.name.trim()||c.name.length>200) fail('Invalid clip name.');
    if(!['audio','video','image','text'].includes(c.kind)) fail('Unknown clip kind.');
    numeric(c.start,0,project.duration,'clip start'); numeric(c.duration,.000001,project.duration+.000001,'clip duration');
    if(c.start+c.duration>project.duration+.00001) fail(c.name+' runs beyond the timeline.');
    if(c.track!==undefined) numeric(c.track,0,1024,'track',true);
    for(const key of ['fadeIn','fadeOut']) if(c[key]!==undefined) numeric(c[key],0,c.duration+.000001,key);
    if(c.motion!==undefined && (c.kind!=='image' || !['still','push-in','pull-out'].includes(c.motion))) fail('Invalid image motion.');
    if(c.effect!==undefined && (!['image','video'].includes(c.kind)||!['none','grayscale','invert','flip-horizontal','flip-vertical'].includes(c.effect))) fail('Invalid picture effect.');
    if(c.role!==undefined && (c.kind!=='text'||c.role!=='caption'))fail('Invalid text role.');
    if(c.opacity!==undefined){if(c.kind==='audio')fail('Opacity requires a visual clip.');numeric(c.opacity,0,1,'opacity');}
    if(c.kind==='text'){
      if(typeof c.text!=='string'||c.text.length>8000) fail('Invalid title text.');
      for(const k of ['x','y']) if(c[k]!==undefined) numeric(c[k],0,1,k);
      if(c.font!==undefined&&!['sans','mono','display','italic'].includes(c.font)) fail('Unknown local font.');
      if(c.fontSize!==undefined) numeric(c.fontSize,8,600,'font size');
      if(c.color!==undefined&&!/^#[a-f\d]{6}$/i.test(c.color)) fail('Use an RGB hex color.');
    } else {
      const asset=available?.get(c.src);
      if(typeof c.src!=='string'||!c.src.startsWith('assets/')||!types[path.extname(c.src).toLowerCase()]) fail('Use a local asset from the media library.');
      if(available && (!asset||!(asset.kind===c.kind||(c.kind==='audio'&&asset.kind==='video')))) fail('Missing or incompatible asset: '+c.src);
      if(c.in!==undefined) numeric(c.in,0,24*3600,'source in-point');
      if(c.kind!=='image'&&asset?.duration && (c.in??0)+c.duration>asset.duration+1/project.fps+.00001) fail(c.name+' exceeds its source duration.');
      if(c.volume!==undefined) numeric(c.volume,0,2,'gain');
    }
  }
}
let libraryIndex;
export function libraryAssets() {
  if(!libraryIndex) {
    const catalog=path.join(LIBRARY,'catalog.json');
    libraryIndex=new Map((fs.existsSync(catalog)?readJSON(catalog):[]).map(a=>[a.src,a]));
  }return libraryIndex;
}
const statCache=new Map();
export function describeAsset(src,file){
  const s=fs.statSync(file), key=file+'|'+s.size+'|'+s.mtimeMs;
  if(statCache.has(key)) return {...statCache.get(key),src};
  const kind=types[path.extname(file).toLowerCase()];
  if(!kind) fail('Unsupported media type.');
  const a={src,name:path.basename(file),kind,source:'project'};
  if(kind!=='image'){
    const res=spawnSync('ffprobe',['-v','error','-protocol_whitelist','file','-show_entries','format=duration:stream=codec_type','-of','json',file],{encoding:'utf8',windowsHide:true,timeout:15000});
    if(res.status!==0) fail('Cannot read media: '+a.name);
    const m=JSON.parse(res.stdout); if(!m.streams.some(s=>s.codec_type===kind)) fail('Invalid '+kind+' stream: '+a.name);
    const seconds=Number(m.format.duration);if(seconds>0) a.duration=seconds;
  }
  statCache.set(key,a); return a;
}
export function assetsFor(file){
  const root=path.dirname(file), local=path.join(root,'assets'), result=new Map(libraryAssets());
  if(fs.existsSync(local)) for(const entry of fs.readdirSync(local,{recursive:true,withFileTypes:true})){
    if(!entry.isFile()||entry.name.startsWith('.')||!types[path.extname(entry.name).toLowerCase()]) continue;
    const abs=path.join(entry.parentPath,entry.name),src=path.relative(root,abs).split(path.sep).join('/');
    if(result.has(src)) continue;
    result.set(src,describeAsset(src,confined(root,src)));
  }
  return result;
}
export function mediaPath(file, src) {
  if(typeof src!=='string'||!src.startsWith('assets/')||!types[path.extname(src).toLowerCase()]) fail('Unknown asset',404);
  if(src.startsWith('assets/library/')&&libraryAssets().has(src)&&!fs.existsSync(path.join(path.dirname(file),src))) return confined(LIBRARY,src.slice('assets/library/'.length));
  return confined(path.join(path.dirname(file),'assets'),src.slice(7));
}
function materialize(file,project) {
  for(const clip of project.clips) {
    if(!clip.src?.startsWith('assets/library/')) continue;
    const dest=path.join(path.dirname(file),clip.src);
    if(fs.existsSync(dest)) continue;
    const src=mediaPath(file,clip.src);
    fs.mkdirSync(path.dirname(dest),{recursive:true});
    const temp=dest+'.'+crypto.randomUUID()+'.tmp';
    try{
      fs.copyFileSync(src,temp,fs.constants.COPYFILE_EXCL);
      try{fs.linkSync(temp,dest);}catch(err){if(err.code!=='EEXIST')throw err;}
    }finally{if(fs.existsSync(temp))fs.unlinkSync(temp);}
  }
}
export function plan(project,operations,assets) {
  if(!Array.isArray(operations)||!operations.length||operations.length>4000) fail('Expected at least one edit operation.');
  const next=structuredClone(project);
  for(const op of operations){
    if(op?.op==='project'){
      if(!op.changes || typeof op.changes!=='object'||Array.isArray(op.changes)||Object.keys(op.changes).some(k=>!['name','width','height','fps','duration'].includes(k))) fail('Unsupported project settings.');
      Object.assign(next,op.changes);
    } else if(op?.op==='add') next.clips.push(structuredClone(op.clip));
    else {
      const ix=next.clips.findIndex(c=>c.id===op?.id);
      if(ix<0) fail('Clip not found: '+op?.id);
      if(op.op==='remove') next.clips.splice(ix,1);
      else if(op.op==='set' && op.changes && typeof op.changes==='object' && !Array.isArray(op.changes) && !Object.hasOwn(op.changes,'id')) next.clips[ix]={...next.clips[ix],...op.changes};
      else fail('Unsupported edit operation.');
    }
  }
  validate(next,assets);return next;
}
export function saveEdits(file,revision,operations) {
  const assets=assetsFor(file);
  dbUse(file,()=>{
    const before=snapshot(file); if(revision!==before.revision) fail('Timeline changed. Reload before applying this edit.',409);
    const next=plan(before.project,operations,assets); materialize(file,next);
    const hist=path.join(metaDir(file),'history');fs.mkdirSync(hist,{recursive:true});
    const nextBytes=Buffer.from(JSON.stringify(next,null,2)+'\n');
    const nextRevision=digest(Buffer.concat([Buffer.from(file+'\n'),nextBytes]));
    if(nextRevision===before.revision) return;
    fs.copyFileSync(file,path.join(hist,before.revision+'.json'));
    // The undo stack is immutable. A separate cursor handles editing back to an older content hash.
    const cursor=path.join(hist,'cursor.json');
    const prior=fs.existsSync(cursor)?readJSON(cursor):null;
    const entry=crypto.randomUUID();
    atomicJSON(path.join(hist,entry+'.entry'),{before:before.revision,after:nextRevision,previous:prior?.revision===before.revision?prior.entry:null});
    atomicJSON(file,next);
    atomicJSON(cursor,{revision:nextRevision,entry});
  });
  return state(file);
}
function restoreHistory(file,revision,forward){
  dbUse(file,()=>{
    const current=snapshot(file);if(current.revision!==revision)fail('Timeline changed. Reload first.',409);
    const hist=path.join(metaDir(file),'history'),cursor=path.join(hist,'cursor.json');
    const step=fs.existsSync(cursor)?readJSON(cursor):null;
    const redo=step?.redo??[];
    const id=forward?redo.at(-1):step?.entry;
    if(!id||step.revision!==revision)fail('There is no saved edit to '+(forward?'redo.':'undo.'),409);
    const entry=readJSON(path.join(hist,id+'.entry'));
    if((forward?entry.before:entry.after)!==revision)fail('Timeline history has changed.',409);
    const target=forward?entry.after:entry.before;
    if(!forward)fs.copyFileSync(file,path.join(hist,revision+'.json'));
    const tmp=file+'.'+crypto.randomUUID()+'.tmp';
    try{fs.copyFileSync(path.join(hist,target+'.json'),tmp,fs.constants.COPYFILE_EXCL);fs.renameSync(tmp,file);}
    finally{if(fs.existsSync(tmp))fs.unlinkSync(tmp);}
    atomicJSON(cursor,{revision:target,entry:forward?id:entry.previous,redo:forward?redo.slice(0,-1):[...redo,id]});
  });
  return state(file);
}
export const undo=(file,revision)=>restoreHistory(file,revision,false);
export const redo=(file,revision)=>restoreHistory(file,revision,true);
export function state(file) {
  const {project,revision}=snapshot(file);
  const rows=dbUse(file,db=>db.prepare('SELECT v,revision,filename FROM exports WHERE done=1 ORDER BY v DESC').all());
  const available=rows.filter(r=>fs.existsSync(path.join(exportsDir(file),r.filename)));
  const url=r=>r?'/exports/'+encodeURIComponent(r.filename)+'?project='+encodeURIComponent(projectId(file)):null;
  const cursor=path.join(metaDir(file),'history','cursor.json');
  const step=fs.existsSync(cursor)?readJSON(cursor):null;
  return {project,revision,canUndo:Boolean(step?.entry&&step.revision===revision),canRedo:Boolean(step?.redo?.length&&step.revision===revision),projectId:projectId(file),preview:url(available.find(r=>r.revision===revision)),exportUrl:url(available[0]),
    exports:available.map(r=>({version:r.v,filename:r.filename,url:url(r),current:r.revision===revision}))};
}
export const projectId=file=>digest(file).slice(0,20);
export function createProject(folder,name,options={}){
  const project={name,width:options.width??1080,height:options.height??1920,fps:options.fps??30,duration:options.duration??15,clips:[]};
  validate(project);
  const base=path.join(path.resolve(folder),'Proyecto'),file=path.join(base,'frame-x.json');
  if(fs.existsSync(file)) fail('That project already exists.',409);
  for(const d of [base,path.join(base,'assets'),...['Exports','Referencias','Video en crudo'].map(n=>path.join(folder,n))]) fs.mkdirSync(d,{recursive:true});
  fs.writeFileSync(file,JSON.stringify(project,null,2)+'\n',{flag:'wx'});
  return projectFile(file);
}
export function addFile(file,source,name=path.basename(source)){
  safeName(name); if(!types[path.extname(name).toLowerCase()]) fail('Unsupported media extension.');
  const dest=path.join(path.dirname(file),'assets',name);fs.mkdirSync(path.dirname(dest),{recursive:true});
  try {fs.copyFileSync(source,dest,fs.constants.COPYFILE_EXCL);} catch(e){if(e.code==='EEXIST') fail('An asset with this name already exists.',409);throw e;}
  try{return describeAsset('assets/'+name,dest);}catch(e){fs.unlinkSync(dest);throw e;}
}
export async function render(file,revision,progress=()=>{}){
  const {project,revision:rev}=snapshot(file); if(rev!==revision) fail('Timeline changed before export.',409);
  validate(project,assetsFor(file));materialize(file,project);
  const directory=exportsDir(file); fs.mkdirSync(directory,{recursive:true});
  const stem=project.name.replace(/[\\/:*?"<>|\x00-\x1f]/g,'-').replace(/[. ]+$/,'').slice(0,100)||'Frame X';
  const {v,filename}=dbUse(file,db=>{
    let v=Number(db.prepare('SELECT coalesce(max(v),0) AS n FROM exports').get().n)+1;
    let filename; do { filename=stem+' - v'+String(v++).padStart(3,'0')+'.mp4'; }while(fs.existsSync(path.join(directory,filename)));
    --v;db.prepare('INSERT INTO exports(v,revision,filename) VALUES (?,?,?)').run(v,rev,filename);
    return {v,filename};
  });
  const projectCopy=path.join(path.dirname(file),'.frame-x-render-'+crypto.randomUUID()+'.json');
  const output=path.join(directory,filename);fs.writeFileSync(projectCopy,JSON.stringify(project),{flag:'wx'});
  try {
    await new Promise((resolve,reject)=>{
      const installedPython=path.join(process.env.LOCALAPPDATA||'','Programs','Python','Python312','python.exe');
      const python=process.env.FRAME_X_PYTHON||(process.platform==='win32'&&fs.existsSync(installedPython)?installedPython:'python');
      const proc=spawn(python,[path.join(APP,'render.py'),projectCopy,output],{windowsHide:true,stdio:['ignore','pipe','pipe'],env:{...process.env,PYTHONUTF8:'1',PYTHONUNBUFFERED:'1'}});
      let tail=''; const read=b=>{tail=(tail+b.toString()).slice(-5000);progress(tail.trim().split(/[\r\n]/).filter(Boolean).at(-1)||'Rendering');};
      proc.stdout.on('data',read);proc.stderr.on('data',read);proc.once('error',reject);
      proc.once('close',code=>code===0?resolve():reject(new Error(tail.trim()||'Render failed.')));
    });
    dbUse(file,db=>db.prepare('UPDATE exports SET done=1 WHERE v=?').run(v));
    return {path:output,url:'/exports/'+encodeURIComponent(filename)+'?project='+projectId(file)};
  } finally { if(fs.existsSync(projectCopy)) fs.unlinkSync(projectCopy); }
}
