import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {createProject,saveEdits,snapshot,undo,addFile} from '../project.mjs';
import {renderEffects} from '../media-effects.mjs';
import {runAssistant} from '../assistant.mjs';
import {botBrief,botReply,configureBot} from '../grok-bot.mjs';

function project(t){
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'frame-x-selection-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const file=createProject(dir,'Fixture',{width:320,height:180,fps:24,duration:10});
  const add=(id,start)=>({op:'add',clip:{id,kind:'text',name:'Same title',text:'Before',start,duration:2}});
  const {revision}=saveEdits(file,snapshot(file).revision,[add('first',0),add('second',3)]);
  return {file,revision,dir};
}
test('clip comments use IDs, carry playhead timing and preserve review and undo',async t=>{
  const {file,revision}=project(t);
  const options={revision,provider:'rules',context:{clipId:'second',playhead:5},prompt:'Sync this to the playhead'};
  const review=await runAssistant(file,options);
  assert.deepEqual(review.proposal.operations,[{op:'set',id:'second',changes:{start:5}}]);
  assert.equal(snapshot(file).revision,revision);
  const result=await runAssistant(file,{...options,apply:true});
  assert.equal(result.state.project.clips[0].start,0);
  assert.equal(result.state.project.clips[1].start,5);
  assert.equal(undo(file,result.state.revision).revision,revision);
  const removal=await runAssistant(file,{...options,prompt:'Remove this'});
  assert.equal(removal.proposal.operations[0].id,'second');
  const insert=await runAssistant(file,{...options,prompt:'Add title "Here" for 1 second'});
  assert.equal(insert.proposal.operations[0].clip.start,5);
  await assert.rejects(runAssistant(file,{...options,context:{clipId:'missing'}}),/no longer/);
  await assert.rejects(runAssistant(file,{...options,context:{playhead:12}}),/playhead/);
});
test('Grok Bot handoff can return, cancel, and reject stale or out-of-scope edits',async t=>{
  const {file,revision,dir}=project(t);
  const prior=process.env.FRAME_X_DATA;
  process.env.FRAME_X_DATA=path.join(dir,'connections');
  t.after(()=>{if(prior===undefined)delete process.env.FRAME_X_DATA;else process.env.FRAME_X_DATA=prior;});
  const options={revision,prompt:'Remove this',provider:'grokbot',context:{clipId:'second'},apply:true};
  function submit(signal){
    let delivered;
    const link=new Promise(resolve=>{delivered=resolve;});
    const result=runAssistant(file,options,update=>{
      const message=new URL(update.botLink).searchParams.get('text');
      assert(message.length<=1000);
      delivered(message.match(/framex brief ([-\w]+)/)[1]);
    },signal);
    return {link,result};
  }
  const one=submit(),id=await one.link;
  assert.equal(botBrief(id).context.clipId,'second');
  botReply(id,{summary:'Remove selected title',operations:[{op:'remove',id:'second'}]});
  const applied=await one.result;
  assert.deepEqual(applied.state.project.clips.map(c=>c.id),['first']);
  assert.throws(()=>botBrief(id),/expired/);
  undo(file,applied.state.revision);
  const two=submit();
  botReply(await two.link,{summary:'Wrong clip',operations:[{op:'remove',id:'first'}]});
  await assert.rejects(two.result,/outside the selected clip/);
  assert.equal(snapshot(file).revision,revision);
  const controller=new AbortController(),three=submit(controller.signal),stale=await three.link;
  saveEdits(file,revision,[{op:'set',id:'first',changes:{name:'Edited elsewhere'}}]);
  assert.throws(()=>botReply(stale,{summary:'Late reply',operations:[]}),/timeline changed/i);
  controller.abort();
  await assert.rejects(three.result,/aborted/i);
  assert.throws(()=>botBrief(stale),/expired/);
});
test('configured webhook delivers a ticket and accepts a real CLI reply',async t=>{
  const {file,revision,dir}=project(t);
  const prior=process.env.FRAME_X_DATA;
  process.env.FRAME_X_DATA=path.join(dir,'connections');
  t.after(()=>{if(prior===undefined)delete process.env.FRAME_X_DATA;else process.env.FRAME_X_DATA=prior;});
  const url='https://api.cursor.com/test-routine',key='test-only-key';
  assert.equal(configureBot({webhook:url,key}).webhookConfigured,true);
  const cli=fileURLToPath(new URL('../frame-x.mjs',import.meta.url));
  const run=(args,input)=>JSON.parse(execFileSync(process.execPath,[cli,...args],{input,encoding:'utf8',windowsHide:true}));
  t.mock.method(globalThis,'fetch',async (target,opts)=>{
    assert.equal(target,url);assert.equal(opts.method,'POST');
    assert.equal(opts.headers.Authorization,'Bearer '+key);
    const {requestId}=JSON.parse(opts.body);
    const brief=run(['brief',requestId]);
    assert.equal(brief.context.clipId,'second');
    assert.equal(brief.prompt,'Remove this');
    assert(run(['reply',requestId,'-'],JSON.stringify({summary:'Remove second title',operations:[{op:'remove',id:'second'}]})).received);
    return new Response(null,{status:200});
  });
  const result=await runAssistant(file,{revision,provider:'grokbot',prompt:'Remove this',context:{clipId:'second'},apply:true});
  assert.equal(result.applied,true);
  assert.deepEqual(result.state.project.clips.map(c=>c.id),['first']);
});
test('render a referenced effect from imported footage while retaining the source',async t=>{
  const {file,dir}=project(t);
  const input=path.join(dir,'source.mp4'),name='inverted.mp4';
  execFileSync('ffmpeg',['-nostdin','-v','error','-f','lavfi','-i','color=black:size=64x64:duration=1','-c:v','libx264',input],{windowsHide:true});
  const asset=addFile(file,input),assets=new Map([[asset.src,asset]]);
  const sourceBytes=fs.readFileSync(input);
  const op={op:'add',clip:{src:'generated:'+name}};
  await renderEffects(file,assets,[{name,src:asset.src,effects:['invert'],start:0,duration:.5}],[op],dir);
  const pixel=execFileSync('ffmpeg',['-nostdin','-v','error','-i',path.join(dir,name),'-frames:v','1','-vf','scale=1:1','-pix_fmt','gray','-f','rawvideo','-'],{windowsHide:true});
  assert(pixel[0]>220);
  assert.deepEqual(fs.readFileSync(path.join(path.dirname(file),asset.src)),sourceBytes);
  await assert.rejects(renderEffects(file,assets,[{name,src:asset.src,effects:['bogus']}],[op],dir),/Unsupported picture effect/);
});
