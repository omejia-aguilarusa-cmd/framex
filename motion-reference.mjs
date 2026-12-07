import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {assetsFor,fail,mediaPath} from './project.mjs';
import {readOpenMotion,resolveOpenMotionFile} from './openmotion-library.mjs';

const run=promisify(execFile);
export function catalogVisual(item){
  if(item.kind!=='reference')return null;
  const files=item.files.filter(f=>f.available);
  return files.find(f=>f.role==='referenceVideo') || files.find(f=>f.kind==='video'&&f.role!=='resultVideo')
    || files.find(f=>f.role==='poster') || files.find(f=>f.kind==='image') || files.find(f=>f.kind==='video') || null;
}
function visualSource(file,src){
  if(src.startsWith('reference:')){
    const item=readOpenMotion(src),asset=catalogVisual(item);
    if(!asset)fail('This reference has no local video or image to sample. You can still attach its catalog notes to the brief.');
    return {source:resolveOpenMotionFile(src,asset.path),kind:asset.kind,title:item.title};
  }
  const asset=assetsFor(file).get(src);
  if(!asset||!['image','video'].includes(asset.kind))fail('Choose an image or video from the media bin or a Motion library reference.');
  return {source:mediaPath(file,src),kind:asset.kind,title:asset.name};
}
export async function referenceSheet(file,src,output,signal){
  const {source,kind,title}=visualSource(file,src),dir=await fs.mkdtemp(path.join(os.tmpdir(),'frame-x-reference-'));
  const options={windowsHide:true,timeout:60000,signal,maxBuffer:256*1024};
  try{
    const {stdout}=await run('ffprobe',['-v','error','-protocol_whitelist','file','-show_entries','stream=codec_type,codec_name,width,height,avg_frame_rate,duration:format=duration','-of','json',source],options);
    const probe=JSON.parse(stdout),video=probe.streams.find(s=>s.codec_type==='video');
    if(!video)fail('The reference contains no visual stream.');
    const seconds=Number(video.duration)||Number(probe.format?.duration)||0;
    const [n,d]=String(video.avg_frame_rate||'0/1').split('/').map(Number);
    const step=n>0&&d>0?d/n:1/24;
    const times=kind==='video'?Array.from({length:6},(_,i)=>Number((i*Math.max(0,seconds-Math.max(step,Math.min(.2,seconds*.05)))/5).toFixed(5))):[0];
    for(const [i,at] of times.entries()){
      const args=['-nostdin','-v','error','-protocol_whitelist','file'];
      if(at)args.push('-ss',String(at));
      const sample=path.join(dir,'frame-'+i+'.jpg');
      args.push('-i',source,'-map','0:v:0','-frames:v','1','-vf','scale=384:240:force_original_aspect_ratio=decrease,pad=384:240:(ow-iw)/2:(oh-ih)/2','-q:v','3',sample);
      await run('ffmpeg',args,options);
      await fs.access(sample);
    }
    const sheet=path.join(dir,'sheet.jpg');
    await run('ffmpeg',['-nostdin','-v','error','-framerate','1','-i',path.join(dir,'frame-%d.jpg'),'-vf',times.length===1?'null':'tile=3x2','-frames:v','1','-q:v','2',sheet],options);
    await fs.copyFile(sheet,output,fs.constants.COPYFILE_EXCL);
    return {src,title,image:output,sampleTimes:times,duration:seconds,width:video.width,height:video.height,hasAudio:probe.streams.some(s=>s.codec_type==='audio')};
  }finally{await fs.rm(dir,{recursive:true,force:true,maxRetries:3});}
}
