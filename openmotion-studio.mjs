import { execFile, spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { APP } from './project.mjs';
import { motionWorkspaceDirectory } from './openmotion-composition.mjs';

const runtime = path.join(APP, 'third-party', 'openmotion-local');
const currentRuntime = path.join(APP, 'third-party', 'openmotion');
const self = fileURLToPath(import.meta.url);
const run = promisify(execFile);
const upstream = name => import(pathToFileURL(path.join(runtime, name)).href);
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

function checkInstall() {
  if (!fs.existsSync(path.join(runtime, 'studio', 'build', 'index.html')) ||
      !fs.existsSync(path.join(runtime, 'node_modules', 'hyperframes', 'bin', 'hyperframes.mjs'))) {
    throw new Error('Build the bundled local OpenMotion checkout with npm ci and npm run build:studio in third-party/openmotion-local.');
  }
}

function nativeEnv() {
  const env = { HYPERFRAMES_PREVIEW_HOST:'127.0.0.1', HYPERFRAMES_NO_TELEMETRY:'1', OPENMOTION_TELEMETRY:'0' };
  if (process.platform === 'win32') {
    env.NODE_DISABLE_COMPILE_CACHE = '1';
    for (const name of ['ffmpeg','ffprobe']) {
      const exe = path.join(os.homedir(), '.local', 'bin', name+'.exe');
      if (fs.existsSync(exe)) env['HYPERFRAMES_'+name.toUpperCase()+'_PATH'] = exe;
    }
    const browsers = [
      process.env.ProgramFiles && path.join(process.env.ProgramFiles, 'Google','Chrome','Application','chrome.exe'),
      process.env['ProgramFiles(x86)'] && path.join(process.env['ProgramFiles(x86)'], 'Microsoft','Edge','Application','msedge.exe')
    ];
    const browser = browsers.find(p => p && fs.existsSync(p));
    if (browser && !process.env.HYPERFRAMES_BROWSER_PATH) env.HYPERFRAMES_BROWSER_PATH = browser;
  }
  return env;
}

export function motionMcpConfig(file) {
  const data = motionWorkspaceDirectory(file);
  // Spread workspaces across the upstream launcher's port range. Its lock and registry handle reuse.
  const port = 20000 + createHash('sha256').update(data).digest().readUInt16BE(0) % 30000;
  return {
    command:process.execPath, args:['--experimental-strip-types',path.join(runtime, 'mcp.ts')], cwd:runtime,
    env:{...nativeEnv(), MOTION_DATA_DIR:data, MOTION_BIND_HOST:'127.0.0.1',
      MOTION_ACCOUNT_DIR:path.join(data,'.account'), HYPERFRAMES_HISTORY_ROOT:path.join(data,'.history'),
      MOTION_TEMPLATE_SOURCE:'repository', PORT:String(port)}
  };
}

async function spawnStudio(port, directory, log, background) {
  const handle = await fsp.open(log, 'a', 0o600);
  let child;
  try {
    child = spawn(process.execPath, ['--experimental-strip-types',path.join(runtime,'server.ts')], {
      cwd:runtime, detached:true, windowsHide:true, stdio:['ignore',handle.fd,handle.fd],
      env:{...process.env,PORT:String(port),MOTION_DATA_DIR:directory,MOTION_HEADLESS:background?'1':'0'}
    });
    await new Promise((ok,fail) => { child.once('spawn',ok);child.once('error',fail); });
  } finally { await handle.close(); }
  child.unref();
  return {pid:child.pid, alive:()=>child.exitCode===null&&child.signalCode===null,
    error:()=> 'OpenMotion Studio exited. See '+log, stop:()=>child.kill()};
}

async function openScoped(data,id,title) {
  const {WorkspaceStore} = await upstream('workspace.ts');
  const {probe,openPreview} = await upstream('preview.ts');
  const store = new WorkspaceStore(data);
  await fsp.mkdir(data,{recursive:true});
  if (id) {
    const source = store.projectDirectoryFor(id);
    await fsp.access(await store.safePath('index.html',source));
    await store.lock(async () => {
      const existing = store.projectCatalog().projects.find(p=>p.id===id);
      if (existing?.trashedAt) throw new Error('Restore this composition in the Studio project list first.');
      await store.selectProject(id, existing ? undefined : {id,title:title||id,createdAt:Date.now()});
    });
  }
  const result = await openPreview(store,{probe,launch:spawnStudio,wait:()=>sleep(150),attempts:600},{editor:true});
  const projectId = id || store.projectId;
  const url = new URL(result.previewUrl);
  if (!['127.0.0.1','localhost'].includes(url.hostname)) throw new Error('Studio returned a non-local address.');
  url.hostname='127.0.0.1';
  url.searchParams.set('project',projectId);
  return {url:url.href,projectId,directory:store.projectDirectoryFor(projectId),dataDirectory:data};
}

export async function openMotionStudio(file, composition) {
  const config = motionMcpConfig(file);
  const id = typeof composition==='string' ? composition : composition?.id;
  if (composition!=null && (!id || !uuid.test(id))) throw new Error('Choose an existing motion composition.');
  checkInstall();
  const title = typeof composition==='object' && composition ? composition.title||composition.name||id : id;
  const {stdout} = await run(process.execPath,[self,'--open',config.env.MOTION_DATA_DIR,...(id?[id,title]:[])],{
    cwd:runtime,env:{...process.env,...config.env},windowsHide:true,timeout:150000,maxBuffer:1024*1024
  });
  return JSON.parse(stdout.trim());
}

// The studio can save while the renderer is running. Render an immutable input and refuse a mixed revision.
async function copySnapshot(directory, target, signal) {
  const {WorkspaceStore}=await upstream('workspace.ts');
  const store=new WorkspaceStore(target);
  const files=await store.files(directory,true), revision=store.revision(files);
  if(!files.some(entry=>entry.path==='index.html'))throw new Error('The composition needs an index.html.');
  for(const entry of files){
    signal?.throwIfAborted();
    const dest=path.join(target,entry.path);
    await fsp.mkdir(path.dirname(dest),{recursive:true});
    await fsp.copyFile(await store.safePath(entry.path,directory,true),dest,fs.constants.COPYFILE_FICLONE);
  }
  if(store.revision(await store.files(target,true))!==revision || store.revision(await store.files(directory,true))!==revision){
    throw new Error('The motion source changed while reading it. Retry the render.');
  }
  return revision;
}

function normalizedFPS(fps) {
  const number = Number(fps);
  if (!Number.isFinite(number) || number < 1 || number > 240) {
    throw new Error('The motion frame rate must be from 1 to 240 fps.');
  }
  if (Number.isInteger(number)) return String(number);
  const ntsc = [24000, 30000, 60000, 120000].find(n => Math.abs(n / 1001 - number) < .001);
  if (ntsc) return ntsc + '/1001';
  // HyperFrames accepts fractional rates as rational numbers. Six decimal places
  // retain sub-frame accuracy while keeping the pair within FFmpeg's integer range.
  const denominator = 1000000;
  const numerator = Math.round(number * denominator);
  let [a,b] = [numerator,denominator];
  while (b) [a,b] = [b,a % b];
  return (numerator / a) + '/' + (denominator / a);
}

export async function renderMotionScene(directory, outputFile, {fps, signal, onProgress=()=>{}}={}) {
  signal?.throwIfAborted();
  const output=path.resolve(outputFile), source=await fsp.realpath(directory);
  if(path.extname(output).toLowerCase()!=='.mp4')throw new Error('Motion export requires a new .mp4 filename.');
  if(fs.existsSync(output))throw new Error('Choose a new filename for this motion export.');
  checkInstall();
  if (!fs.existsSync(path.join(currentRuntime, 'node_modules/@hyperframes/core/package.json'))) {
    throw new Error('Install the bundled renderer dependencies with npm ci in third-party/openmotion.');
  }
  await fsp.mkdir(path.dirname(output),{recursive:true});
  const temp=await fsp.mkdtemp(path.join(os.tmpdir(),'framex-motion-render-'));
  const staging=path.join(path.dirname(output),'.framex-'+randomUUID()+'.mp4');
  try{
    onProgress('Reading motion source');
    const snapshot=path.join(temp,'composition'), home=path.join(temp,'home'), scratch=path.join(temp,'tmp');
    await Promise.all([snapshot,home,scratch].map(dir=>fsp.mkdir(dir)));
    const revision=await copySnapshot(source,snapshot,signal);
    const {runHyperframesIsolated,snapshotExportExpectationIsolated}=await import(pathToFileURL(path.join(currentRuntime,'hyperframes.ts')).href);
    const {buildRenderSubprocessEnv,injectStudioRenderParityIntoHydratedDir}=await import(pathToFileURL(path.join(currentRuntime,'src/workers/render-env.ts')).href);
    const {verifyExport}=await upstream('scripts/verify-export.ts');
    await injectStudioRenderParityIntoHydratedDir(snapshot);
    const env=buildRenderSubprocessEnv({ephemeralHomeDir:home,ephemeralTmpDir:scratch,fontCacheDir:path.join(home,'fonts'),
      sourceEnv:{...process.env,...nativeEnv(),PATH:process.env.PATH}});
    const expectation=await snapshotExportExpectationIsolated(runtime,snapshot,'index.html',{env,signal,timeoutMs:90000});
    const rate=normalizedFPS(fps??expectation.fps);
    const [num,den='1']=rate.split('/');
    signal?.throwIfAborted();
    onProgress('Rendering motion in Chromium');
    const args=['render','.', '--output',staging,'--format','mp4','--fps',rate,'--no-best-effort','--workers','1','--json'];
    const result=await runHyperframesIsolated(runtime,snapshot,args,{env,timeoutMs:25*60*1000,signal,
      onStdoutLine(line){
        if(!line.startsWith('@hf-progress '))return;
        try{const p=JSON.parse(line.slice(13));if(p.code==='capture'&&p.total>0)onProgress('Capturing motion frame '+p.done+' of '+p.total);}catch{}
      }
    });
    if(result.code!==0)throw new Error('Motion render failed. '+(result.stderr||result.stdout).slice(-1600));
    onProgress('Verifying motion video and audio');
    const binaries={ffmpeg:env.HYPERFRAMES_FFMPEG_PATH||'ffmpeg',ffprobe:env.HYPERFRAMES_FFPROBE_PATH||'ffprobe'};
    const report=await verifyExport(staging,{...expectation,fps:Number(num)/Number(den)},binaries,signal);
    signal?.throwIfAborted();
    if(report.status!=='passed')throw new Error('Motion export verification failed. '+report.checks.filter(c=>c.status!=='passed').map(c=>c.details).join(' ').slice(-1200));
    // Atomic, no-replace publication on the output volume.
    await fsp.link(staging,output);
    return {path:output,revision,sha256:report.sha256,...report.expected};
  }finally{
    await Promise.all([fsp.rm(temp,{recursive:true,force:true,maxRetries:3}),fsp.rm(staging,{force:true,maxRetries:3})]);
  }
}

if(process.argv[2]==='--open'&&path.resolve(process.argv[1])===self){
  try{console.log(JSON.stringify(await openScoped(...process.argv.slice(3))));}
  catch(e){console.error(e.message);process.exitCode=1;}
}
