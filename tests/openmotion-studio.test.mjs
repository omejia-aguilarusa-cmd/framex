import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {spawn,spawnSync} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {createProject} from '../project.mjs';
import {motionMcpConfig,openMotionStudio,renderMotionScene} from '../openmotion-studio.mjs';

async function fixture(t) {
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'framex-motion-test-'));
  t.after(()=>fs.rm(root,{recursive:true,force:true,maxRetries:5,retryDelay:120}));
  const file=createProject(root,'Studio verification',{width:320,height:180,fps:24,duration:1});
  const config=motionMcpConfig(file);
  const id=randomUUID(),directory=path.join(config.env.MOTION_DATA_DIR,'projects',id);
  await fs.mkdir(directory,{recursive:true});
  await fs.writeFile(path.join(directory,'hyperframes.json'),JSON.stringify({paths:{blocks:'compositions',components:'compositions/components',assets:'assets'}}));
  await fs.writeFile(path.join(directory,'index.html'),`<!doctype html>
    <html><head><style>
    *{margin:0} #scene{width:320px;height:180px;background:#079;color:white;position:relative}
    #patch{position:absolute;left:0;top:60px;width:40px;height:40px;background:red}
    </style></head><body>
    <div id="scene" data-composition-id="test" data-root="true" data-start="0" data-duration="1"
         data-width="320" data-height="180" data-fps="24">
      <p data-start="0" data-duration="1" data-track-index="0">Motion check</p>
      <div id="patch"></div>
    </div></body></html>`);
  return {root,file,config,id,directory};
}

test('MCP config is scoped to the Frame X manifest and serializable without provider credentials',async t=>{
  const {file,config}=await fixture(t);
  assert.equal(config.env.MOTION_DATA_DIR,path.join(path.dirname(file),'OpenMotion'));
  assert.equal(config.env.MOTION_BIND_HOST,'127.0.0.1');
  assert(config.args.at(-1).endsWith('mcp.ts'));
  assert(!Object.keys(config.env).some(k=>/TOKEN|KEY|PASSWORD/.test(k)));
  await assert.rejects(openMotionStudio(file,'../elsewhere'),/Choose an existing/);
});

test('motion render refuses existing output and supports pre-aborted requests',async t=>{
  const {root,directory}=await fixture(t),output=path.join(root,'existing.mp4');
  await fs.writeFile(output,'keep');
  await assert.rejects(renderMotionScene(directory,output),/new filename/);
  await assert.rejects(renderMotionScene(directory,output,{signal:AbortSignal.abort()}),/abort/i);
  assert.equal(await fs.readFile(output,'utf8'),'keep');
});

const live=process.env.FRAME_X_TEST_OPENMOTION==='1';
test('live OpenMotion Studio, stdio tool discovery and verified HyperFrames export',{skip:!live,timeout:240000},async t=>{
  const {root,file,id,directory,config}=await fixture(t);
  let studio;
  try{
    studio=await openMotionStudio(file,{id,name:'Motion verification'});
    assert.equal(studio.projectId,id);
    assert.equal(studio.directory,directory);
    const html=await(await fetch(studio.url)).text();
    assert.match(html,/<html/i);
    const health=await(await fetch(new URL('/api/health',studio.url))).json();
    assert.equal(health.dataDirectory,config.env.MOTION_DATA_DIR);
    const actual=await(await fetch(new URL('/motion-api/project?projectId='+id,studio.url))).json();
    assert(actual.project);
    const mcp=spawn(config.command,config.args,{cwd:config.cwd,env:{...process.env,...config.env},windowsHide:true});
    t.after(()=>{mcp.kill();});
    const response=await new Promise((resolve,reject)=>{
      let data='';
      const timeout=setTimeout(()=>{mcp.kill();reject(Error('MCP did not list tools'));},12000);
      mcp.once('error',err=>{clearTimeout(timeout);reject(err);});
      mcp.stdout.on('data',chunk=>{data+=chunk;
        let end;
        while((end=data.indexOf('\n'))>=0){
          const line=data.slice(0,end);data=data.slice(end+1);
          try {const r=JSON.parse(line);if(r.id===2){clearTimeout(timeout);resolve(r);}}catch{}
        }
      });
      mcp.stdin.write(JSON.stringify({jsonrpc:'2.0',id:1,method:'initialize',params:{protocolVersion:'2024-11-05',capabilities:{},clientInfo:{name:'Frame X test',version:'1'}}})+'\n');
      mcp.stdin.write(JSON.stringify({jsonrpc:'2.0',id:2,method:'tools/list',params:{}})+'\n');
    });
    assert(response.result.tools.some(tool=>tool.name.includes('export')));
    const original = await fs.readFile(path.join(directory,'index.html'),'utf8');
    const edits = path.join(directory,'.hyperframes');
    await fs.mkdir(edits,{recursive:true});
    await fs.writeFile(path.join(edits,'studio-manual-edits.json'),JSON.stringify({
      version:1, edits:[{kind:'path-offset',target:{id:'patch',sourceFile:'index.html'},x:160,y:0}]
    }));
    const result=await renderMotionScene(directory,path.join(root,'verified.mp4'),{fps:12.5});
    assert.equal(result.width,320);assert.equal(result.height,180);assert.equal(result.duration,1);
    assert.equal(result.fps,12.5);
    assert((await fs.stat(result.path)).size>100);
    assert.equal(await fs.readFile(path.join(directory,'index.html'),'utf8'),original);
    // A manual Studio move must be visible in the encoded frame at its edited location.
    const ffmpeg = config.env.HYPERFRAMES_FFMPEG_PATH || 'ffmpeg';
    const pixel = spawnSync(ffmpeg,['-v','error','-i',result.path,'-frames:v','1','-vf',
      'crop=4:4:178:78,scale=1:1','-pix_fmt','rgb24','-f','rawvideo','pipe:1'],{windowsHide:true});
    assert.equal(pixel.status,0,pixel.stderr?.toString());
    assert(pixel.stdout[0]>200 && pixel.stdout[1]<50 && pixel.stdout[2]<50,'The edited patch should be red at x=180, y=80.');
    const controller = new AbortController();
    const cancelledOutput = path.join(root,'cancelled.mp4');
    await assert.rejects(renderMotionScene(directory,cancelledOutput,{
      signal:controller.signal, onProgress(message){
        if(message==='Rendering motion in Chromium')setTimeout(()=>controller.abort(),200);
      }
    }),/cancel|abort/i);
    await assert.rejects(fs.access(cancelledOutput),{code:'ENOENT'});
  }finally{
    // The disposable data directory uniquely identifies the service started by this test.
    const registry=await fs.readFile(path.join(config.env.MOTION_DATA_DIR,'preview.json'),'utf8').then(JSON.parse,()=>null);
    if(registry?.pid){
      const health=await fetch('http://127.0.0.1:'+registry.port+'/api/health',{signal:AbortSignal.timeout(2500)}).then(r=>r.json(),()=>null);
      if(health?.dataDirectory===config.env.MOTION_DATA_DIR){
        if(process.platform==='win32')spawnSync('taskkill.exe',['/pid',String(registry.pid),'/t','/f'],{windowsHide:true});
        else process.kill(registry.pid,'SIGTERM');
      }
    }
  }
});
