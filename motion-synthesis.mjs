import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawn} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {APP,addFile,describeAsset,fail,mediaPath,saveEdits,snapshot,types} from './project.mjs';
import {dataDirectory} from './grok-bot.mjs';

const modes={
  'camera-transfer':{label:'Transfer camera motion',engine:'camera',target:true},
  'clone-camera':{label:'MotionClone · Camera motion',engine:'motionclone',resolution:512,steps:100},
  'clone-object':{label:'MotionClone · Object motion',engine:'motionclone',resolution:512,steps:300},
  'clone-image':{label:'MotionClone · Image to video',engine:'motionclone',image:true,resolution:512,steps:100},
  'clone-sketch':{label:'MotionClone · Sketch to video',engine:'motionclone',image:true,resolution:512,steps:200},
  'replace-character':{label:'MoCha · Replace character',engine:'mocha',image:true,mask:true,resolution:832,steps:50}
};
const stageFilter='scale=trunc(iw*sar/2)*2:ih,setsar=1';
const settingsFile=()=>path.resolve(process.env.FRAME_X_MOTION_MODELS||path.join(dataDirectory(),'motion-models.json'));

function configuration(mode){
  const file=settingsFile();
  let config={};
  if(fs.existsSync(file)){
    try{config=JSON.parse(fs.readFileSync(file,'utf8').replace(/^\uFEFF/,''))??{};}
    catch{fail('Check the JSON in '+file+'.');}
  }
  const spec=modes[mode],settings=config[spec.engine]??{};
  const local=value=>typeof value==='string'&&value?path.resolve(path.dirname(file),value):null;
  const bundled=path.join(dataDirectory(),'motion-python',...(process.platform==='win32'?['Scripts','python.exe']:['bin','python']));
  const python=local(settings.python)??(spec.engine==='camera'?(fs.existsSync(bundled)?bundled:process.env.FRAME_X_PYTHON||'python'):null);
  if(spec.engine==='camera')return {python};
  const checkout=local(settings.checkout);
  if(!checkout||!python||!fs.existsSync(python))fail('Configure '+spec.engine+' checkout and Python paths in '+file+'.');
  const requirePath=(candidate,label,directory=false)=>{
    let stat;
    if(candidate)stat=fs.statSync(candidate,{throwIfNoEntry:false});
    if(!(directory?stat?.isDirectory():stat?.isFile()))fail('Set '+label+' to an existing '+(directory?'folder':'file')+' in '+file+'.');
    if(!directory&&stat.size<1024&&fs.readFileSync(candidate,'utf8').startsWith('version https://git-lfs.github.com/spec/'))fail(label+' is a Git LFS pointer. Install the checkpoint bytes.');
    return candidate;
  };
  if(spec.engine==='mocha'){
    requirePath(path.join(checkout,'inference_mocha.py'),'mocha.checkout');
    const wan=requirePath(local(settings.wan),'mocha.wan',true);
    for(const name of ['models_t5_umt5-xxl-enc-bf16.pth','Wan2.1_VAE.pth'])requirePath(path.join(wan,name),'mocha.wan/'+name);
    requirePath(path.join(wan,'google','umt5-xxl'),'mocha.wan/google/umt5-xxl',true);
    const checkpoint=requirePath(local(settings.checkpoint),'mocha.checkpoint');
    return {python,checkout,wan,checkpoint};
  }
  requirePath(path.join(checkout,spec.image?'i2v_video_sample.py':'t2v_video_sample.py'),'motionclone.checkout');
  const model=(key,fallback)=>requirePath(local(settings[key])??path.join(checkout,'models',fallback),'motionclone.'+key);
  const stableDiffusion=requirePath(local(settings.stableDiffusion)??path.join(checkout,'models','StableDiffusion'),'motionclone.stableDiffusion',true);
  for(const folder of ['tokenizer','text_encoder','vae','unet'])requirePath(path.join(stableDiffusion,folder),'motionclone.stableDiffusion/'+folder,true);
  requirePath(path.join(stableDiffusion,'unet','diffusion_pytorch_model.bin'),'motionclone.stableDiffusion/unet/diffusion_pytorch_model.bin');
  const result={python,checkout,stableDiffusion,motionModule:model('motionModule','Motion_Module/v3_sd15_mm.ckpt')};
  if(settings.dreambooth)result.dreambooth=requirePath(local(settings.dreambooth),'motionclone.dreambooth');
  if(spec.image){
    const key=mode==='clone-image'?'rgb':'sketch';
    result.adapter=model('adapter','Motion_Module/v3_sd15_adapter.ckpt');
    result.controlnet=model(key,`SparseCtrl/v3_sd15_sparsectrl_${key==='rgb'?'rgb':'scribble'}.ckpt`);
  }
  return result;
}

function run(program,args,{cwd=APP,signal,onProgress}={}){
  signal?.throwIfAborted();
  return new Promise((resolve,reject)=>{
    const windows=process.platform==='win32';
    const child=spawn(program,args,{cwd,detached:!windows,windowsHide:true,stdio:['ignore','pipe','pipe'],env:{...process.env,PYTHONUTF8:'1',PYTHONUNBUFFERED:'1',PYTHONFAULTHANDLER:'1'}});
    let stdout='',stderr='',line='';
    const stop=()=>{
      if(!child.pid)return;
      if(windows){
        const kill=spawn('taskkill.exe',['/pid',String(child.pid),'/t','/f'],{windowsHide:true,stdio:'ignore'});
        kill.on('error',()=>child.kill());
        kill.on('exit',code=>{if(code!==0)child.kill();});
      }else{try{process.kill(-child.pid,'SIGKILL');}catch(error){if(error.code!=='ESRCH')child.kill();}}
    };
    signal?.addEventListener('abort',stop,{once:true});
    child.stdout.setEncoding('utf8').on('data',data=>{
      stdout=(stdout+data).slice(-32768);
      line+=data;
      const lines=line.split(/\r?\n/);
      line=lines.pop().slice(-4096);
      for(const message of lines)if(message.startsWith('FRAME_X_PROGRESS '))onProgress?.(message.slice(17));
    });
    child.stderr.setEncoding('utf8').on('data',data=>{stderr=(stderr+data).slice(-8192);});
    child.once('error',error=>{signal?.removeEventListener('abort',stop);reject(error);});
    child.once('close',(code,stopSignal)=>{
      signal?.removeEventListener('abort',stop);
      if(signal?.aborted)return reject(signal.reason);
      if(code!==0){
        const detail=(stderr.trim()||stdout.trim()).slice(-3000);
        return reject(Error(path.basename(program)+' exited with '+(stopSignal||code)+(detail?'\n'+detail:'.')));
      }
      resolve(stdout);
    });
  });
}

export async function motionSynthesisStatus(){
  const entries=await Promise.all(Object.entries(modes).map(async ([id,spec])=>{
    try{
      const config=configuration(id);
      if(spec.engine==='camera'){
        try{await run(config.python,['-c','import cv2']);}
        catch{fail('Install opencv-python-headless in the Frame X motion Python environment.');}
      }
      return {id,...spec,available:true};
    }catch(error){return {id,...spec,available:false,message:error.message};}
  }));
  return {config:settingsFile(),modes:entries};
}

async function probe(input,options){
  const raw=await run('ffprobe',['-v','error','-protocol_whitelist','file','-show_entries','format=duration:stream=codec_type,width,height,duration,avg_frame_rate,sample_aspect_ratio,nb_frames:stream_disposition=attached_pic:stream_side_data=rotation','-of','json',input],options);
  const data=JSON.parse(raw),video=data.streams?.find(s=>s.codec_type==='video'&&!s.disposition?.attached_pic);
  if(!video?.width||!video?.height)fail('Choose media with a readable video stream.');
  const rotation=video.side_data_list?.find(s=>s.rotation!==undefined)?.rotation??0;
  const [sarX,sarY]=(video.sample_aspect_ratio||'1:1').split(':').map(Number);
  const ratio=video.width*(sarX/sarY||1)/video.height;
  return {duration:Number(video.duration)||Number(data.format?.duration),frames:Number(video.nb_frames),ratio:Math.abs(rotation)%180===90?1/ratio:ratio,audio:data.streams.some(s=>s.codec_type==='audio')};
}

function dimensions(ratio,longEdge,alignment=2){
  const even=n=>Math.max(alignment,Math.round(n/alignment)*alignment);
  return ratio>=1?[even(longEdge),even(longEdge/ratio)]:[even(longEdge*ratio),even(longEdge)];
}

function projectAsset(file,src,kind,label){
  if(typeof src!=='string'||types[path.extname(src).toLowerCase()]!==kind)fail('Choose '+label+' from project media.');
  return mediaPath(file,src);
}

function finite(value,min,max,label){
  if(typeof value!=='number'||!Number.isFinite(value)||value<min||value>max)fail(`Choose ${label} between ${min} and ${max}.`);
  return value;
}

export async function motionMaskFrame(file,source,start=0){
  const input=projectAsset(file,source,'video','a source video');
  const meta=await probe(input,{});
  if(!(meta.duration>0)||start>=meta.duration)fail('Choose a time before the source video ends.');
  finite(start,0,meta.duration,'a source start time');
  const [width,height]=dimensions(meta.ratio,768);
  const directory=fs.mkdtempSync(path.join(os.tmpdir(),'frame-x-mask-'));
  try{
    const still=path.join(directory,'frame.png');
    await run('ffmpeg',['-nostdin','-v','error','-ss',String(start),'-protocol_whitelist','file','-i',input,'-map','0:V:0',
      '-vf',`scale=${width}:${height}:flags=lanczos,setsar=1`,'-frames:v','1','-threads','1',still],{signal:AbortSignal.timeout(20000)});
    if(!fs.existsSync(still))fail('Choose a source start time at a decodable frame.');
    return fs.readFileSync(still);
  }finally{fs.rmSync(directory,{recursive:true,force:true,maxRetries:4,retryDelay:100});}
}

function placeOps(project,asset,hasAudio,at){
  const duration=Math.min(project.duration-at,asset.duration);
  if(!(duration>0))fail('Move the playhead before the end of the timeline.');
  const track=Math.max(-1,...project.clips.map(clip=>clip.track??0))+1;
  if(track+(hasAudio?1:0)>1024)fail('Free a track before placing the generated clip.');
  const clip={id:randomUUID(),kind:'video',src:asset.src,name:asset.name.replace(/\.mp4$/i,''),start:at,duration,track};
  return [{op:'add',clip},...(hasAudio?[{op:'add',clip:{...clip,id:randomUUID(),kind:'audio',name:clip.name+' audio',track:track+1}}]:[])];
}

export async function synthesizeMotion(file,request,{signal,onProgress=()=>{}}={}){
  if(!request||typeof request!=='object'||Array.isArray(request))fail('Provide motion synthesis inputs.');
  const {mode,source}=request,place=request.place===true;
  if(!Object.hasOwn(modes,mode))fail('Choose a supported motion synthesis mode.');
  const spec=modes[mode],camera=!!spec.target,replacement=!!spec.mask;
  const input=projectAsset(file,source,'video','a source video');
  const target=camera?projectAsset(file,request.target,'image','a target still'):null;
  const mask=replacement?projectAsset(file,request.mask,'image','a first-frame mask'):null;
  const image=spec.image?projectAsset(file,request.image,'image',replacement?'a character reference':'a conditioning image'):null;
  const secondImage=replacement&&request.secondImage?projectAsset(file,request.secondImage,'image','a second character reference'):null;
  const strength=camera?finite(request.strength??1,0,2,'camera strength'):undefined;
  const seed=camera?undefined:finite(request.seed??42,0,4294967295,'a seed');
  const resolution=camera?undefined:finite(request.resolution??spec.resolution,256,spec.resolution,'a model resolution');
  const steps=camera?undefined:finite(request.steps??spec.steps,replacement?1:2,spec.steps,'the number of denoising steps');
  const guidance=replacement?finite(request.guidance??5,1,10,'a guidance scale'):undefined;
  if(seed!==undefined&&!Number.isInteger(seed))fail('Use an integer seed.');
  if(steps!==undefined&&!Number.isInteger(steps))fail('Use a whole number of denoising steps.');
  if(resolution!==undefined&&resolution%64)fail('Use a model resolution in multiples of 64 pixels.');
  const prompt=typeof request.prompt==='string'?request.prompt.trim():'';
  if(spec.engine==='motionclone'&&(!prompt||prompt.length>2000))fail('Enter a generation prompt of up to 2,000 characters.');
  const {project,revision}=snapshot(file);
  if(place&&!request.revision)fail('A timeline revision is required for placement.');
  if(place&&request.revision!==revision)fail('The timeline changed. Reload before generating.',409);
  const at=place?finite(request.playhead??0,0,project.duration,'a placement time'):0;
  if(place&&at===project.duration)fail('Move the playhead before the end of the timeline.');
  const config=configuration(mode);
  const processOptions={signal,onProgress};
  const metadata=await probe(input,processOptions);
  if(!(metadata.duration>0&&Number.isFinite(metadata.duration)))fail('The source video needs a readable duration.');
  const start=finite(request.from??0,0,metadata.duration,'a source start time');
  const limit=replacement?161/30:30;
  const preferred=replacement?81/30:limit;
  const duration=finite(request.duration??Math.min(metadata.duration-start,preferred),0,limit,'a source duration');
  if(!duration||start+duration>metadata.duration+0.001)fail('Choose a source range within the video.');
  const fps=replacement?30:camera?Math.max(8,Math.min(30,project.fps)):24;
  const frames=Math.max(1,Math.round(duration*fps));
  if(frames<2)fail('Select a source range long enough for at least two frames.');
  const paddedFrames=replacement?Math.ceil((frames-1)/4)*4+1:frames;
  const [width,height]=camera?dimensions(project.width/project.height,Math.min(1920,Math.max(project.width,project.height))):
    dimensions(metadata.ratio,resolution,replacement?16:64);
  const hasAudio=replacement&&metadata.audio&&request.keepAudio!==false;
  const directory=fs.mkdtempSync(path.join(os.tmpdir(),'frame-x-synthesis-'));
  const ffmpeg=(args)=>run('ffmpeg',['-nostdin','-hide_banner','-loglevel','error','-protocol_whitelist','file',...args],processOptions);
  try{
    const reference=path.join(directory,'reference.mp4');
    const [refW,refH]=camera?dimensions(metadata.ratio,640):[width,height];
    onProgress('Preparing reference footage…');
    await ffmpeg(['-ss',String(start),'-t',String(duration),'-i',input,'-map','0:V:0','-an','-sn','-dn','-vf',
      `fps=${fps},scale=${refW}:${refH}:flags=lanczos,setsar=1,tpad=stop_mode=clone:stop_duration=${paddedFrames/fps}`,
      '-frames:v',String(paddedFrames),'-c:v','libx264','-pix_fmt','yuv420p',reference]);
    // Keep processing the trimmed source only. Padding at the boundary of a short selection is limited to the model's frame grid.
    if((await probe(reference,processOptions)).frames!==paddedFrames)fail('The requested source range could not be decoded.');
    let maskFile;
    if(mask){
      const originalMask=await probe(mask,processOptions);
      if(Math.abs(originalMask.ratio/metadata.ratio-1)>0.02)fail('The mask must match the source video’s displayed aspect ratio.');
      maskFile=path.join(directory,'mask.png');
      await ffmpeg(['-i',mask,'-vf',`scale=${width}:${height}:flags=neighbor,format=gray,lut=y='if(gte(val,128),255,0)'`,'-frames:v','1','-threads','1',maskFile]);
    }
    const raw=path.join(directory,'generated.mp4'),stats=path.join(directory,'camera.json');
    const job={mode,config,reference,target,image,secondImage,mask:maskFile,prompt,seed,steps,guidance,strength,width,height,fps,frames:paddedFrames,output:raw,stats};
    const jobFile=path.join(directory,'job.json');
    fs.writeFileSync(jobFile,JSON.stringify(job),{flag:'wx'});
    onProgress('Starting '+spec.label+'…');
    await run(config.python,[path.join(APP,'tools',camera?'camera-transfer.py':'motion-models.py'),jobFile],processOptions);
    const info=await probe(raw,processOptions);
    if(!(info.duration>0)||((camera||replacement)&&info.frames!==paddedFrames))fail('The motion engine returned an incomplete video.');
    const output=path.join(directory,'result.mp4');
    const sourceAudio=hasAudio?['-ss',String(start),'-protocol_whitelist','file','-i',input]:[];
    const muxAudio=hasAudio?['-map','1:a:0','-af','apad','-c:a','aac','-b:a','192k']:['-an'];
    onProgress('Encoding project media…');
    await ffmpeg(['-i',raw,...sourceAudio,'-map','0:V:0',...muxAudio,'-t',String(camera||replacement?frames/fps:info.duration),
      '-vf',stageFilter,'-c:v','libx264','-pix_fmt','yuv420p','-movflags','+faststart',output]);
    signal?.throwIfAborted();
    const name=mode+'-'+randomUUID().slice(0,12)+'.mp4';
    const candidate={...describeAsset('assets/'+name,output),name};
    const ops=place?placeOps(project,candidate,hasAudio,at):null;
    const asset=addFile(file,output,name);
    const result={mode,asset,hasAudio,source:{src:source,from:start,duration},...(camera?{camera:JSON.parse(fs.readFileSync(stats,'utf8'))}:{seed})};
    if(ops){
      try{result.state=saveEdits(file,revision,ops);}
      catch(error){if(error.status!==409)throw error;result.placementMessage='The timeline changed. The generated clip is available in project media.';}
    }
    return result;
  }finally{fs.rmSync(directory,{recursive:true,force:true,maxRetries:4,retryDelay:100});}
}
