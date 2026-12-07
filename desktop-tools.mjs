import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {spawn,execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {APP,fail} from './project.mjs';
import {referenceSheet} from './motion-reference.mjs';
import {reloadMotionSources} from './openmotion-composition.mjs';
import {reloadMotionCatalog} from './openmotion-library.mjs';

export async function analyzeReference(file,src){
  if(typeof src!=='string'||!src)fail('Choose an image or video reference.');
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'framex-sheet-'));
  try{
    const {image,...info}=await referenceSheet(file,src,path.join(dir,'sheet.jpg'));
    return {...info,jpeg:'data:image/jpeg;base64,'+fs.readFileSync(image).toString('base64')};
  }finally{fs.rmSync(dir,{recursive:true,force:true});}
}

export function motionInstallState(){
  const installed=rel=>fs.existsSync(path.join(APP,'third-party',rel));
  const manifest=path.join(APP,'third-party','openmotion-references','manifest.json');
  let galleryCounts;
  if(fs.existsSync(manifest)){
    const files=JSON.parse(fs.readFileSync(manifest,'utf8')).entries.flatMap(entry=>entry.files);
    const counts=role=>{const matches=files.filter(f=>f.role===role);return {available:matches.filter(f=>f.available).length,total:matches.length};};
    galleryCounts={films:counts('referenceVideo'),results:counts('resultVideo'),posters:counts('poster')};
  }
  return {runtime:installed('openmotion-local/studio/build/index.html')&&installed('openmotion-local/node_modules/hyperframes/package.json')&&installed('openmotion/node_modules/@hyperframes/core/package.json')&&installed('openmotion-registry/manifest.json'),
    gallery:Boolean(galleryCounts),galleryCounts,windows:process.platform==='win32'};
}

const ps=()=>path.join(process.env.SystemRoot||'C:\\Windows','System32','WindowsPowerShell','v1.0','powershell.exe');
export async function installMotionResources(onProgress){
  const installed=motionInstallState();
  if(!installed.windows)fail('Desktop installation requires Windows.');
  const galleryOnly=installed.runtime;
  const command=galleryOnly?process.execPath:ps();
  const args=galleryOnly?[path.join(APP,'tools','sync-openmotion-references.mjs')]:
    ['-NoProfile','-NonInteractive','-ExecutionPolicy','RemoteSigned','-File',path.join(APP,'tools','setup-openmotion.ps1')];
  await new Promise((resolve,reject)=>{
    const child=spawn(command,args,{cwd:APP,windowsHide:true,stdio:['ignore','pipe','pipe']});
    let last='';
    const report=chunk=>{const line=String(chunk).trim().split(/[\r\n]+/).at(-1)?.slice(-240);if(line){last=line;onProgress(line);}};
    child.stdout.on('data',report);child.stderr.on('data',report);
    child.once('error',reject);child.once('close',code=>code===0?resolve():reject(Error(last||'OpenMotion setup failed.')));
  });
  await reloadMotionSources();reloadMotionCatalog();
  return {installation:motionInstallState(),message:'Motion library is ready.'};
}

export async function chooseManifest(){
  if(process.platform!=='win32')fail('Enter the local project path.');
  const script="Add-Type -AssemblyName System.Windows.Forms; [Console]::OutputEncoding=[Text.UTF8Encoding]::new($false); $d=New-Object Windows.Forms.OpenFileDialog; $d.Filter='Frame X project|frame-x.json'; $d.Title='Open Frame X project'; $w=New-Object Windows.Forms.Form; $w.TopMost=$true; try {if($d.ShowDialog($w) -eq 'OK'){[Console]::Write($d.FileName)}} finally {$d.Dispose();$w.Dispose()}";
  const {stdout}=await promisify(execFile)(ps(),['-NoProfile','-STA','-Command',script],{windowsHide:true});
  return stdout.trim();
}

export async function openCodexTerminal(file){
  if(process.platform!=='win32')fail('The desktop terminal launcher requires Windows.');
  // Start a fresh interactive console. Both paths stay in the environment and never become shell code.
  const env={...process.env,FRAME_X_SESSION_FILE:file,FRAME_X_SESSION_CLI:path.join(APP,'framex.exe')};
  const encoded=Buffer.from('& $env:FRAME_X_SESSION_CLI codex $env:FRAME_X_SESSION_FILE','utf16le').toString('base64');
  const launch="Start-Process -FilePath (Join-Path $PSHOME 'powershell.exe') -ArgumentList '-NoProfile','-EncodedCommand','"+encoded+"' -WindowStyle Normal -ErrorAction Stop";
  await promisify(execFile)(ps(),['-NoProfile','-NonInteractive','-Command',launch],{cwd:path.dirname(file),env,windowsHide:true,timeout:10000});
  return {opened:true};
}
