import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import fs from 'node:fs';
import {digest,fail,mediaPath,snapshot} from './project.mjs';

const run=promisify(execFile);
const formats='mov,matroska,avi,mpegts,mpeg,mpegvideo,h264,hevc,flv,asf,ogg,mp3,aac,ac3,wav,flac,aiff,amr,caf';

async function previewBytes(source,kind,start,duration){
  const args=['-nostdin','-v','error','-filter_complex_threads','1'];
  const input=at=>args.push('-protocol_whitelist','file','-format_whitelist',formats,'-threads','1','-ss',String(at));
  if(kind==='audio'){
    input(start);args.push('-t',String(duration),'-i',source);
    // Reduce the rectified signal to an envelope before showwavespic buffers it.
    const rate=Math.max(1,Math.min(8000,Math.floor(400000/duration)));
    args.push('-filter_complex','[0:a:0]aformat=channel_layouts=mono,aeval=abs(val(0)),aresample='+rate+
      ',showwavespic=s=640x40:scale=sqrt:colors=white:filter=peak[out]');
  }else{
    // Four input seeks keep the cost of a long shot independent of its length.
    const filters=[];
    for(let i=0;i<4;i++){
      input(start+duration*i/4);args.push('-i',source);
      filters.push('['+i+':v:0]trim=end_frame=1,setpts=PTS-STARTPTS,scale=96:54:force_original_aspect_ratio=increase,crop=96:54,setsar=1[v'+i+']');
    }
    filters.push('[v0][v1][v2][v3]hstack=inputs=4[out]');
    args.push('-filter_complex',filters.join(';'));
  }
  args.push('-map','[out]','-frames:v','1','-threads','1','-c:v','png','-f','image2pipe','pipe:1');
  const {stdout}=await run('ffmpeg',args,{encoding:'buffer',maxBuffer:512*1024,timeout:30000,windowsHide:true});
  if(!stdout.length)fail('No clip preview is available.',404);
  return stdout;
}

export function timelinePreviews(){
  const cache=new Map();
  let pending=Promise.resolve();
  return async (file,id)=>{
    const clip=snapshot(file).project.clips.find(c=>c.id===id);
    if(!clip||!['audio','video'].includes(clip.kind))fail('Choose a video or audio clip.',404);
    const start=clip.in??0,duration=clip.duration;
    if(!Number.isFinite(start)||start<0||!Number.isFinite(duration)||duration<=0||duration>86400)fail('Invalid clip timing.');
    const source=mediaPath(file,clip.src),stat=fs.statSync(source);
    const key=digest(JSON.stringify([source,stat.mtimeMs,stat.size,clip.kind,start,duration]));
    if(!cache.has(key)){
      const result=pending.then(()=>previewBytes(source,clip.kind,start,duration));
      cache.set(key,result);
      pending=result.catch(()=>{if(cache.get(key)===result)cache.delete(key);});
      if(cache.size>96)cache.delete(cache.keys().next().value);
    }
    return {bytes:await cache.get(key),etag:'"'+key+'"'};
  };
}
