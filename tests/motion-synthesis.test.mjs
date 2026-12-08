import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {APP,addFile,createProject,mediaPath,saveEdits,snapshot,undo} from '../project.mjs';
import {motionMaskFrame,motionSynthesisStatus,synthesizeMotion} from '../motion-synthesis.mjs';

function fixture(t){
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'frame-x-motion-fixture-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true,maxRetries:5,retryDelay:100}));
  const file=createProject(root,'Motion transfer',{width:320,height:180,fps:24,duration:4});
  const still=path.join(root,'still.png'),shot=path.join(root,'source.mp4');
  const ffmpeg=(...args)=>execFileSync('ffmpeg',['-nostdin','-v','error',...args],{windowsHide:true});
  ffmpeg('-f','lavfi','-i','testsrc2=size=416x240:rate=24','-frames:v','1','-threads','1',still);
  ffmpeg('-loop','1','-framerate','24','-i',still,'-vf',"crop=320:180:x='8+2*n':y=10",'-frames:v','28','-c:v','libx264','-pix_fmt','yuv420p',shot);
  return {file,ffmpeg,shot,source:addFile(file,shot).src,target:addFile(file,still).src};
}

test('a designation frame uses the selected source time and cannot read outside the project',async t=>{
  const {file,source}=fixture(t);
  const first=await motionMaskFrame(file,source,0),later=await motionMaskFrame(file,source,.5);
  assert.equal(first.subarray(1,4).toString(),'PNG');
  assert.notDeepEqual(first,later);
  await assert.rejects(motionMaskFrame(file,source,2),/before the source video ends/);
  await assert.rejects(motionMaskFrame(file,'assets/../source.mp4'),/Invalid local media path/);
});

test('MoCha checkpoints preserve shared storage, tensor strides and FP8 scales',{
  skip:!process.env.FRAME_X_TEST_MOTION_PYTHON
},t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'frame-x-checkpoint-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true,maxRetries:5,retryDelay:100}));
  const check=`import runpy, sys, torch
from pathlib import Path
from safetensors.torch import save_file
worker = runpy.run_path(sys.argv[1])
original = torch.arange(48).reshape(6, 8).to(torch.bfloat16)
checkpoint = Path(sys.argv[2]) / 'legacy.ckpt'
torch.save({'whole': original, 'view': original[1:, ::2]}, checkpoint, _use_new_zipfile_serialization=False)
before = checkpoint.read_bytes()
loaded = worker['read_weights'](checkpoint)
assert torch.equal(loaded['whole'], original)
assert torch.equal(loaded['view'], original[1:, ::2])
assert loaded['view'].untyped_storage().data_ptr() == loaded['whole'].untyped_storage().data_ptr()
assert checkpoint.read_bytes() == before

zipped = Path(sys.argv[2]) / 'wan.pth'
torch.save({'whole': original, 'view': original[1:, ::2]}, zipped)
loaded_zip = worker['read_weights'](zipped)
assert torch.equal(loaded_zip['whole'], original)
assert torch.equal(loaded_zip['view'], original[1:, ::2])
assert loaded_zip['view'].untyped_storage().data_ptr() == loaded_zip['whole'].untyped_storage().data_ptr()

quantized = Path(sys.argv[2]) / 'scaled.safetensors'
weight = torch.tensor([[1, 2, 3], [2, -1, -2]]).to(torch.float8_e4m3fn)
bias = torch.tensor([.5, -1.5])
save_file({'0.weight': weight, '0.bias': bias, '0.scale_weight': torch.tensor([.25]),
           'scaled_fp8': torch.empty(0, dtype=torch.float8_e4m3fn)}, quantized)
state, scales = worker['read_mocha_dit'](quantized)
model = torch.nn.Sequential(torch.nn.Linear(3, 2, device='meta'))
model.load_state_dict(state, strict=True, assign=True)
worker['use_scaled_linears'](model, scales)
values = torch.tensor([[1., 2., 3.]])
assert model[0].weight.dtype == torch.float8_e4m3fn
assert torch.equal(model(values), torch.nn.functional.linear(values, weight.float() * .25, bias))
`;
  execFileSync(process.env.FRAME_X_TEST_MOTION_PYTHON,['-c',check,path.join(APP,'tools','motion-models.py'),root],{windowsHide:true,stdio:'pipe',timeout:60000});
});

test('camera transfer reproduces measured motion, preserves inputs and supports placement and undo',async t=>{
  const status=await motionSynthesisStatus();
  if(!status.modes.find(mode=>mode.id==='camera-transfer').available){t.skip('Install OpenCV to run camera transfer.');return;}
  const {file,ffmpeg,shot,source,target}=fixture(t);
  const revision=snapshot(file).revision;
  const request={mode:'camera-transfer',source,target,from:.125,duration:.75,place:true,playhead:.5,revision};
  const result=await synthesizeMotion(file,request);
  assert.equal(result.camera.trackedFrames,18);
  assert(Math.abs(result.camera.end.x-(2*17/-320))<.01);
  assert(Math.abs(result.camera.end.y)<.01);
  assert.equal(result.asset.duration,.75);
  assert.equal(result.state.project.clips[0].src,result.asset.src);
  assert.equal(result.state.project.clips[0].start,.5);
  assert.equal(result.state.project.clips[0].name,result.asset.name.replace('.mp4',''));
  const clip=mediaPath(file,result.asset.src);
  const hashes=ffmpeg('-i',clip,'-f','framemd5','pipe:1').toString().trim().split('\n').filter(line=>!line.startsWith('#'));
  assert.equal(hashes.length,18);
  assert.notEqual(hashes[0].split(',').at(-1),hashes.at(-1).split(',').at(-1));
  assert.deepEqual(fs.readFileSync(mediaPath(file,source)),fs.readFileSync(shot));
  assert.deepEqual(undo(file,result.state.revision).project.clips,[]);

  const pending=await synthesizeMotion(file,request,{onProgress:message=>{
    if(message==='Encoding project media…')saveEdits(file,revision,[{op:'project',changes:{name:'Concurrent edit'}}]);
  }});
  assert.match(pending.placementMessage,/timeline changed/i);
  assert(fs.existsSync(mediaPath(file,pending.asset.src)));
  assert.deepEqual(snapshot(file).project.clips,[]);
  await assert.rejects(synthesizeMotion(file,request),error=>error.status===409);
});
