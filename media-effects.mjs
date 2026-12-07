import path from 'node:path';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {fail,mediaPath,safeName} from './project.mjs';

const run=promisify(execFile);
const effects=new Map([
  ['invert','negate'],['grayscale','hue=s=0'],['flip-horizontal','hflip'],
  ['flip-vertical','vflip'],['rotate-clockwise','transpose=clock'],['rotate-counterclockwise','transpose=cclock']
]);
export const effectGuide='For a visual effect use a native Frame X recipe. Include a top-level transforms array with {name,src,effects,start,duration}. src is a catalog source, effects is an ordered array of '+[...effects.keys()].join(', ')+'. For video, name ends in .mp4 and start/duration are source seconds. For images, use .png and omit timing. Reference the result as generated:name in an add or set operation, with source in=0. Frame X runs FFmpeg for these effects. Return the recipe directly without using shell tools when the supplied catalog contains the source.';

export async function renderEffects(file,assets,recipes,operations,outputFolder,signal){
  if(recipes===undefined)return;
  if(!Array.isArray(recipes)||recipes.length>16)fail('Expected up to 16 media transformations.');
  const references=new Set(operations.map(op=>op?.op==='add'?op.clip?.src:op?.changes?.src));
  const usedNames=new Set();
  for(const recipe of recipes){
    const name=safeName(recipe?.name),asset=assets.get(recipe.src);
    if(usedNames.has(name.toLowerCase())||!references.has('generated:'+name))fail('Each generated clip needs a unique, referenced filename.');
    usedNames.add(name.toLowerCase());
    if(!asset||!['video','image'].includes(asset.kind))fail('Select a project or library picture source for this effect.');
    if(!Array.isArray(recipe.effects)||!recipe.effects.length||recipe.effects.length>12||recipe.effects.some(e=>!effects.has(e)))fail('Unsupported picture effect.');
    const video=asset.kind==='video',start=recipe.start??0,duration=recipe.duration??asset.duration;
    if(path.extname(name).toLowerCase()!==(video?'.mp4':'.png'))fail('Choose the matching MP4 or PNG output format.');
    if(video&&(!Number.isFinite(start)||start<0||!Number.isFinite(duration)||duration<=0||duration>86400||start+duration>(asset.duration??86400)+.001))fail('Effect timing exceeds the source.');
    const args=['-nostdin','-v','error','-n','-protocol_whitelist','file',
      '-format_whitelist',video?'mov,matroska,avi,mpegts,mpeg,h264,hevc,asf,ogg':'image2,png_pipe,jpeg_pipe,webp_pipe'];
    if(video)args.push('-ss',String(start));
    args.push('-i',mediaPath(file,asset.src),'-map','0:v:0','-vf',recipe.effects.map(e=>effects.get(e)).join(','));
    if(video)args.push('-t',String(duration),'-map','0:a?','-c:v','libx264','-preset','veryfast','-c:a','aac','-movflags','+faststart');
    else args.push('-frames:v','1','-update','1');
    args.push(path.join(outputFolder,name));
    try{await run('ffmpeg',args,{signal,timeout:600000,windowsHide:true,maxBuffer:64*1024});}
    catch(e){if(signal?.aborted)throw e;fail('Could not process '+asset.name+' with FFmpeg. '+String(e.stderr||'').trim().slice(-450));}
  }
}
