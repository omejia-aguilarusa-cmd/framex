import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import {createProject,saveEdits,snapshot} from '../project.mjs';
import {startServer} from '../server.mjs';
import {motionMcpConfig} from '../openmotion-studio.mjs';
import {botReply} from '../grok-bot.mjs';

const require=createRequire(new URL('../third-party/openmotion-local/package.json',import.meta.url));
const cli=fileURLToPath(new URL('../frame-x.mjs',import.meta.url));
const applied='.edit-swarm[data-phase="applied"][data-surface="timeline"]';
const working='.edit-swarm[data-phase="working"]';

test('edit cursors follow in-flight work, applied clip revisions, removal and reduced motion', {timeout:60000},async t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'frame-x-edit-swarm-')),previousData=process.env.FRAME_X_DATA;
  fs.mkdirSync(path.join(dir,'settings'));process.env.FRAME_X_DATA=path.join(dir,'settings');
  const file=createProject(dir,'Cursor study',{width:640,height:360,fps:24,duration:8});
  const title={id:'opening',kind:'text',name:'Opening title',text:'Opening',start:0,duration:5,fontSize:42};
  saveEdits(file,snapshot(file).revision,[{op:'add',clip:title}]);
  const server=await startServer(file,0);
  const browser=await require('puppeteer-core').launch({executablePath:process.env.HYPERFRAMES_BROWSER_PATH||motionMcpConfig(file).env.HYPERFRAMES_BROWSER_PATH,headless:true,pipe:true});
  t.after(async()=>{
    await browser.close();server.closeAllConnections();await new Promise(resolve=>server.close(resolve));
    if(previousData===undefined)delete process.env.FRAME_X_DATA;else process.env.FRAME_X_DATA=previousData;
    fs.rmSync(dir,{recursive:true,force:true,maxRetries:4});
  });
  const page=await browser.newPage();page.setDefaultTimeout(9000);
  await page.setViewport({width:1280,height:860});
  await page.goto('http://127.0.0.1:'+server.address().port,{waitUntil:'domcontentloaded'});
  await page.waitForSelector('[data-clip="opening"]');
  assert.equal(await page.$('.edit-swarm'),null);
  await page.click('[data-clip="opening"]');
  assert.equal(await page.$('.edit-swarm'),null);
  async function sendComment(){
    await page.select('#provider','grokbot');
    await page.$eval('#prompt',el=>{el.value='Update this title';el.form.requestSubmit();});
    await page.waitForSelector('#bot-link:not([hidden])');
    const link=await page.$eval('#bot-link',el=>el.href);
    return new URL(link).searchParams.get('text').match(/framex brief ([-\w]+)/)[1];
  }
  const ticket=await sendComment();
  await page.waitForSelector(working+'[data-clip-id="opening"]');
  botReply(ticket,{summary:'Updated opening title',operations:[{op:'set',id:'opening',changes:{text:'Revised'}}]});
  const typed=applied+'[data-action="type"][data-clip-id="opening"]';
  await page.waitForSelector(typed);
  assert.equal(await page.$(working),null);
  assert.ok(await page.$('.edit-swarm[data-surface="preview"] .swarm-ibeam'));
  const visible=await page.$eval(typed,el=>{
    const clip=document.querySelector('[data-clip="opening"]'),bounds=clip.getBoundingClientRect(),box=el.getBoundingClientRect();
    return {aligned:Math.abs(bounds.x-box.x)<2&&Math.abs(bounds.y-box.y)<2,
      clickThrough:document.elementFromPoint(box.x+box.width/2,box.y+box.height/2)?.closest('[data-clip]')===clip,
      pointers:el.querySelectorAll('.swarm-hand').length,animated:el.getAnimations({subtree:true}).length};
  });
  assert.equal(visible.aligned,true);assert.equal(visible.clickThrough,true);assert.equal(visible.pointers,3);assert.ok(visible.animated>0);
  await page.waitForSelector('.edit-swarm',{hidden:true});
  await page.click('#auto-apply');
  const review=await sendComment();
  assert.equal(await page.$(working),null);
  botReply(review,{summary:'Proposed a trim',operations:[{op:'set',id:'opening',changes:{duration:4}}]});
  await page.waitForSelector('#proposal:not([hidden])');
  assert.equal(await page.$('.edit-swarm'),null);
  await page.click('#apply-proposal');await page.waitForSelector(applied+'[data-action="trim"]');
  await page.emulateMediaFeatures([{name:'prefers-reduced-motion',value:'reduce'}]);
  const planFile=path.join(dir,'edit.json');
  fs.writeFileSync(planFile,JSON.stringify({revision:snapshot(file).revision,operations:[{op:'remove',id:'opening'}]}));
  execFileSync(process.execPath,[cli,'edit',file,planFile],{windowsHide:true});
  await page.evaluate(()=>window.dispatchEvent(new Event('focus')));
  const removed=applied+'[data-action="remove"]';
  await page.waitForSelector(removed);
  assert.equal(await page.$('[data-clip="opening"]'),null);
  assert.equal(await page.$eval(removed,el=>getComputedStyle(el.querySelector('.swarm-hand')).display),'none');
  await page.waitForSelector('.edit-swarm',{hidden:true});
  await page.click('#undo-edit');await page.waitForSelector(applied+'[data-action="add"]');
  await page.waitForSelector('.edit-swarm',{hidden:true});
  await page.click('#auto-apply');
  await sendComment();await page.waitForSelector(working);await page.click('#cancel-agent');
  await page.waitForSelector(working,{hidden:true});
  assert.equal(await page.$(applied),null);
});
