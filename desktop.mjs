import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const dir=path.dirname(fileURLToPath(import.meta.url)), local=process.env.LOCALAPPDATA||os.tmpdir();
const data=path.join(local,'Frame X');fs.mkdirSync(data,{recursive:true});
const log=text=>fs.appendFileSync(path.join(data,'startup.log'),new Date().toISOString()+' '+text+'\n');
function existing(list){return list.find(p=>p&&fs.existsSync(p));}
const python=existing([process.env.FRAME_X_PYTHON,path.join(local,'Programs','Python','Python312','python.exe')]);
if(python) process.env.FRAME_X_PYTHON=python;
process.env.PATH=[dir,path.join(os.homedir(),'.local','bin'),path.join(local,'Programs','OpenAI','Codex','bin'),path.join(local,'Programs','Ollama'),process.env.PATH].join(path.delimiter);
async function warmProvider() {
  try {const r=await fetch('http://127.0.0.1:11434/api/tags',{signal:AbortSignal.timeout(500)});if(r.ok)return;} catch {}
  const ollama=existing([path.join(local,'Programs','Ollama','ollama.exe'),path.join(process.env.ProgramFiles||'C:/Program Files','Ollama','ollama.exe')]);
  if(ollama){
    const proc=spawn(ollama,['serve'],{windowsHide:true,detached:true,stdio:'ignore',env:{...process.env,OLLAMA_HOST:'127.0.0.1:11434',OLLAMA_NO_CLOUD:'1'}});
    proc.on('error',e=>log(e.message));proc.unref();
  }
}
try {
  const {startServer}=await import('./server.mjs');const {defaultProject}=await import('./project.mjs');
  const remember=path.join(data,'last-project.txt');
  const last=fs.existsSync(remember)?fs.readFileSync(remember,'utf8').trim():null;
  const input=last&&path.basename(last)==='frame-x.json'&&fs.existsSync(last)?last:defaultProject();
  await startServer(input,Number(process.argv[2]||4307),remember);log('Local editor ready');warmProvider().catch(e=>log(e.message));
} catch(e) {log(e.stack||String(e));process.exitCode=1;}
