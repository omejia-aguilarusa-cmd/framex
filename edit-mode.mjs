import fs from 'node:fs';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {dataDirectory} from './grok-bot.mjs';

const modeFile=()=>path.join(dataDirectory(),'edit-mode.json');
export function editMode(){
  try{return JSON.parse(fs.readFileSync(modeFile(),'utf8')).mode==='review'?'review':'yolo';}
  catch(e){if(e.code==='ENOENT')return 'yolo';throw e;}
}
export function setEditMode(mode){
  if(!['yolo','review'].includes(mode))throw new Error('Choose yolo or review.');
  const file=modeFile(),temp=file+'.'+randomUUID()+'.tmp';
  fs.mkdirSync(path.dirname(file),{recursive:true});
  try{fs.writeFileSync(temp,JSON.stringify({mode}),{flag:'wx'});fs.renameSync(temp,file);}
  finally{fs.rmSync(temp,{force:true});}
  return mode;
}
