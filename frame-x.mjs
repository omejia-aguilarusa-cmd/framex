#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import {spawn,spawnSync} from 'node:child_process';
import {createProject,snapshot,assetsFor,saveEdits,undo,redo,render,addFile,APP} from './project.mjs';
import {startServer} from './server.mjs';
import {runAssistant,codexExe} from './assistant.mjs';
import {botBrief,botReply} from './grok-bot.mjs';
import {editMode,setEditMode} from './edit-mode.mjs';
import {currentProject,motionCli} from './motion-cli.mjs';
import {motionCodexArgs} from './openmotion-workflow.mjs';
import {buildVersion} from './build-version.mjs';
const [command,...args]=process.argv.slice(2);
const value=k=>args.includes(k)?args[args.indexOf(k)+1]:undefined;
const log=x=>console.log(JSON.stringify(x,null,2));
async function main(){
  if(!command||['help','--help','-h'].includes(command))return console.log(`Frame X · video editor
  --version, version                 Print the Frame X application build
  open                               Launch the desktop editor
  mode [yolo|review]                 Set or show the desktop auto-apply preference
  codex <project>                    Open an interactive Codex editing session
  serve [project] [--port 4307]       Open a timeline on localhost
  init <new project folder> [--width N --height N --fps N --duration N]
  import <project> <media file>...    Copy media to the project's asset bin
  inspect [project]                   Read project and revision
  assets [project]                    List project and offline library assets
  do <project> "<comment>"            Apply a signed-in Codex edit automatically
  produce <project> "<goal>"          Make the edit and render a versioned MP4
  motion help                        Browse resources, create scenes, open Studio and render
  ask <project> "<comment>" [--apply] Preview an edit (offline by default)
    --provider codex|grokbot|local|rules   Choose an editing assistant
    --clip <id> --at <seconds>             Set the clip and playhead for the comment
    --resource <id>                       Attach a Motion library item (repeatable)
    --reference <asset-src-or-id>         Attach project media or a Motion library reference
  brief <request-id>                  Get a pending Grok Bot comment and project
  reply <request-id> <plan.json|->    Return the requested edit (or JSON on stdin)
  edit <project> <plan.json>          Apply {revision,operations} atomically
  undo [project]                      Restore the previous timeline revision
  redo [project]                      Reapply the last undone edit
  render [project]                    Verify and export the next MP4 version
A project may be its folder, Proyecto folder, frame-x.json, or "active" for the desktop project.`);
  if(command==='version'||command==='--version')return console.log(await buildVersion());
  if(command==='motion')return motionCli(args);
  if(command==='mode')return log({mode:args.length?setEditMode(args[0]):editMode()});
  if(command==='open'){
    const proc=spawn(path.join(APP,'Frame X.exe'),[],{detached:true,stdio:'ignore',windowsHide:false});
    await new Promise((resolve,reject)=>{proc.once('spawn',resolve);proc.once('error',reject);});
    proc.unref();return;
  }
  if(command==='brief')return log(botBrief(args[0]));
  if(command==='reply'){
    if(!args[1])throw Error('Specify a JSON plan file or - for stdin.');
    return log(botReply(args[0],JSON.parse(fs.readFileSync(args[1]==='-'?0:args[1],'utf8').replace(/^\uFEFF/,''))));
  }
  if(command==='init'){
    if(!args[0])throw Error('Specify a new project folder');
    const opts={};for(const k of ['width','height','duration','fps'])if(value('--'+k))opts[k]=Number(value('--'+k));
    return log({file:createProject(args[0],path.basename(path.resolve(args[0])),opts)});
  }
  const file=currentProject(args[0]?.startsWith('--')?undefined:args[0]);
  if(command==='codex'){
    const root=path.basename(path.dirname(file))==='Proyecto'?path.dirname(path.dirname(file)):path.dirname(file);
    const approval=editMode()==='yolo'?['-a','never']:[];
    const result=spawnSync(codexExe,[...approval,...motionCodexArgs(file),'--cd',root,'--sandbox','workspace-write',
      'Act as my Frame X video editor for '+file+'. Use framex inspect, assets, import, edit and render. Use framex motion help to search production skills, author editable OpenMotion scenes, open Studio, render, or configure project-specific MCP tools. Use revision-checked operations for timeline changes. Preserve source media and previous exports.'],{stdio:'inherit'});
    if(result.error)throw result.error;process.exitCode=result.status??1;return;
  }
  if(command==='serve')return startServer(file,Number(value('--port')??4307));
  const {project,revision}=snapshot(file);
  if(command==='inspect')return log({file,revision,project});
  if(command==='assets')return log([...assetsFor(file).values()]);
  if(command==='import'){if(args.length<2)throw Error('Specify input media');return log(args.slice(1).map(p=>addFile(file,p)));}
  if(command==='edit'){
    const patch=JSON.parse(fs.readFileSync(args[1],'utf8').replace(/^\uFEFF/,''));
    return log(saveEdits(file,patch.revision,patch.operations));
  }
  if(['ask','do','produce'].includes(command)){
    const options={revision,provider:command==='ask'?'local':'codex',apply:command!=='ask',exportMP4:command==='produce',resources:[],context:{}},words=[];
    for(let i=1;i<args.length;i++){
      const word=args[i];
      if(word==='--apply'){options.apply=true;continue;}
      if(word==='--'){words.push(...args.slice(i+1));break;}
      if(['--provider','--clip','--at','--resource','--reference'].includes(word)){
        const val=args[++i];if(!val||val.startsWith('--'))throw Error('Missing value for '+word);
        if(word==='--provider')options.provider=val;
        if(word==='--clip')options.context.clipId=val;
        if(word==='--at')options.context.playhead=Number(val);
        if(word==='--resource')options.resources.push(val);
        if(word==='--reference')options.reference=val;
      }else if(word.startsWith('--'))throw Error('Unknown option '+word);
      else words.push(word);
    }
    options.prompt=words.join(' ');
    const result=await runAssistant(file,options,update=>console.error([update.message,update.botLink].filter(Boolean).join('\n')));
    log({...result.proposal,revision,applied:result.applied,savedRevision:result.state?.revision,export:result.export});
    if(command==='produce'&&!result.export)process.exitCode=2;
    return;
  }
  if(command==='undo')return log(undo(file,revision));
  if(command==='redo')return log(redo(file,revision));
  if(command==='render')return log(await render(file,revision,s=>console.error(s)));
  throw Error('Unknown command. Run frame-x.mjs help.');
}
main().catch(e=>{console.error(e.message);process.exitCode=1;});
