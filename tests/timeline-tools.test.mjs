import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {createRequire} from 'node:module';
import {createProject,snapshot,saveEdits,render,addFile,libraryAssets} from '../project.mjs';
import {startServer} from '../server.mjs';
import {motionMcpConfig} from '../openmotion-studio.mjs';
import {dragTiming,readCaptions,writeCaptions} from '../web/timeline-tools.js';

test('dragging respects source bounds, frame timing, close edges and fade envelopes',()=>{
  const args={clip:{kind:'video',start:2,duration:3,in:.5,fadeIn:1,fadeOut:1},project:{fps:24,duration:8},targets:[],tolerance:.1,sourceDuration:4};
  assert.deepEqual(dragTiming({...args,mode:'left',delta:-1}),{start:1.5,duration:3.5,in:0});
  assert.deepEqual(dragTiming({...args,mode:'right',delta:2}),{duration:3.5});
  assert.deepEqual(dragTiming({...args,mode:'right',delta:-2}),{duration:1,fadeIn:.5,fadeOut:.5});
  assert.deepEqual(dragTiming({...args,mode:'move',delta:.58,targets:[5.625]}),{start:2.625});
  assert.deepEqual(dragTiming({...args,mode:'move',delta:.58}),{start:2.583333});
});

test('SRT preserves multiline Unicode cues, overlaps and millisecond timing',()=>{
  const cues=readCaptions('\uFEFF1\r\n00:00:01,501 --> 00:00:02,007\r\nLínea uno\r\n二\r\n\r\n2\r\n00:00:02,000 --> 00:00:03,000\r\nNext');
  assert.deepEqual(cues[0],{start:1.501,duration:.506,text:'Línea uno\n二'});
  assert.deepEqual(readCaptions(writeCaptions(cues)),cues);
  assert.throws(()=>readCaptions('1\n00:00:02,001 --> 00:00:01,000\nLate'),/cue 1/);
});

test('picture effects and opacity are visible in the exported frames',async t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'framex-effect-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true,maxRetries:4}));
  const file=createProject(dir,'Color check',{width:64,height:64,fps:8,duration:1});
  const source=path.join(dir,'red.png');
  execFileSync('ffmpeg',['-v','error','-f','lavfi','-i','color=red:s=64x64','-frames:v','1',source],{windowsHide:true});
  const src=addFile(file,source).src;
  const saved=saveEdits(file,snapshot(file).revision,[{op:'add',clip:{id:'picture',kind:'image',name:'Color',src,start:0,duration:1,effect:'grayscale',opacity:.5}}]);
  const result=await render(file,saved.revision,()=>{});
  const pixel=execFileSync('ffmpeg',['-v','error','-i',result.path,'-frames:v','1','-vf','scale=1:1','-pix_fmt','rgb24','-f','rawvideo','pipe:1'],{windowsHide:true});
  assert.ok(Math.max(...pixel)-Math.min(...pixel)<5);
  assert.ok(pixel[0]>25&&pixel[0]<50,'half-opacity red converted to grayscale over black: '+[...pixel]);
});

test('timeline serves source-backed waveform and filmstrip PNGs for trimmed clips',async t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'framex-strip-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true,maxRetries:4}));
  const file=createProject(dir,'Preview strips',{duration:2});
  const clips=['audio','video'].map(kind=>{
    const src=[...libraryAssets().values()].find(a=>a.kind===kind&&a.duration>1.5).src;
    return {kind,src,id:kind,name:kind,start:0,in:.25,duration:.75};
  });
  const saved=saveEdits(file,snapshot(file).revision,clips.map(clip=>({op:'add',clip})));
  const server=await startServer(file,0);t.after(()=>{server.closeAllConnections();server.close();});
  for(const clip of clips){
    const url='http://127.0.0.1:'+server.address().port+'/api/clip-preview?project='+saved.projectId+'&id='+clip.id;
    const result=await fetch(url);
    assert.equal(result.status,200);assert.equal(result.headers.get('content-type'),'image/png');
    const bytes=Buffer.from(await result.arrayBuffer());
    assert.equal(bytes.toString('ascii',1,4),'PNG');
    assert.equal(bytes.readUInt32BE(16),clip.kind==='video'?384:640);
    assert.equal((await fetch(url,{headers:{'If-None-Match':result.headers.get('etag')}})).status,304);
  }
});

test('desktop imports captions, drags and trims at zoom, duplicates and restores edits',{timeout:60000},async t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'framex-timeline-ui-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true,maxRetries:4}));
  const file=createProject(dir,'Timeline tools',{width:320,height:180,duration:4,fps:24});
  const server=await startServer(file,0);
  t.after(()=>{server.closeAllConnections();server.close();});
  const require=createRequire(new URL('../third-party/openmotion-local/package.json',import.meta.url));
  const browser=await require('puppeteer-core').launch({executablePath:motionMcpConfig(file).env.HYPERFRAMES_BROWSER_PATH,headless:true,pipe:true});
  t.after(()=>browser.close());
  const page=await browser.newPage();page.setDefaultTimeout(8000);
  const errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.setViewport({width:1200,height:820});
  await page.goto('http://127.0.0.1:'+server.address().port);
  await page.waitForSelector('#project-picker option');
  await page.click('#captions-tab');
  const srt=path.join(dir,'edit.srt');
  fs.writeFileSync(srt,'1\n00:00:00,500 --> 00:00:01,500\nOpening\n\n2\n00:00:04,000 --> 00:00:05,000\nClosing');
  await (await page.$('#caption-file')).uploadFile(srt);
  await page.waitForSelector('#caption-list button:nth-child(2)');
  assert.equal(snapshot(file).project.duration,5);
  const clip=snapshot(file).project.clips[0],block='[data-clip="'+clip.id+'"]';
  await page.click('#zoom-in');
  assert.equal(await page.$eval('#zoom-fit',b=>b.textContent),'2×');
  async function drag(selector,seconds){
    const width=await page.$eval('#ruler',el=>el.getBoundingClientRect().width);
    const box=await (await page.$(selector)).boundingBox();
    const x=box.x+box.width/2,y=box.y+box.height/2;
    await page.mouse.move(x,y);await page.mouse.down();
    await page.mouse.move(x+seconds*width/5,y,{steps:8});await page.mouse.up();
  }
  await drag(block,.5);
  await page.waitForFunction(selector=>document.querySelector(selector).title.includes('1.00–2.00'),{},block);
  await drag(block+' [data-trim="left"]',.25);
  await page.waitForFunction(selector=>document.querySelector(selector).title.includes('1.25–2.00'),{},block);
  assert.equal(snapshot(file).project.clips[0].duration,.75);
  await page.click('#duplicate-clip');await page.waitForSelector('#caption-list button:nth-child(3)');
  await page.click('#undo-edit');await page.waitForFunction(()=>document.querySelectorAll('#caption-list button').length===2);
  await page.reload();await page.waitForSelector('#redo-edit:not(:disabled)');await page.click('#redo-edit');
  await page.waitForFunction(()=>document.querySelectorAll('#tracks .block').length===3);
  const edited=snapshot(file).project.clips;
  assert.equal(edited.at(-1).role,'caption');
  const downloads=path.join(dir,'downloads');fs.mkdirSync(downloads);
  const cdp=await page.createCDPSession();
  await cdp.send('Browser.setDownloadBehavior',{behavior:'allow',downloadPath:downloads});
  await page.click('#captions-tab');await page.click('#caption-export');
  const output=path.join(downloads,'Timeline tools.srt');
  for(let i=0;i<80&&!fs.existsSync(output);i++)await new Promise(r=>setTimeout(r,50));
  const downloaded=readCaptions(fs.readFileSync(output,'utf8'));
  assert.deepEqual(downloaded.map(c=>[c.start,c.duration]),[[1.25,.75],[2,.75],[4,1]]);

  await page.click('#assets-tab');await page.select('#media-filter','image');
  await page.waitForSelector('.asset[draggable=true] .asset-preview img');
  await page.evaluate(()=>{
    const dataTransfer=new DataTransfer(),rail=document.querySelector('.lane-rail'),box=rail.getBoundingClientRect();
    document.querySelector('.asset').dispatchEvent(new DragEvent('dragstart',{bubbles:true,dataTransfer}));
    rail.dispatchEvent(new DragEvent('drop',{bubbles:true,cancelable:true,dataTransfer,clientX:box.left+box.width*.2}));
  });
  await page.waitForSelector('.block.kind-image.selected');
  assert.equal(snapshot(file).project.clips.at(-1).start,1);
  await page.click('#effects-tab');await page.click('[data-effect="invert"]');
  await page.waitForFunction(()=>document.querySelector('#draft img')?.style.filter==='invert(1)');
  assert.equal(snapshot(file).project.clips.at(-1).effect,'invert');
  assert.deepEqual(errors,[]);
});
