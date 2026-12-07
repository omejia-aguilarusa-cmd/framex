import fs from 'node:fs';
import path from 'node:path';
import {projectFile,snapshot} from './project.mjs';
import {dataDirectory} from './grok-bot.mjs';
import {readOpenMotion,searchOpenMotion} from './openmotion-library.mjs';
import {createComposition,getComposition,listCompositions,listCompositionTemplates} from './openmotion-composition.mjs';
import {motionMcpConfig,openMotionStudio} from './openmotion-studio.mjs';
import {renderCompositionAsset} from './openmotion-workflow.mjs';
import {referenceSheet} from './motion-reference.mjs';

export function currentProject(input){
  const last=path.join(dataDirectory(),'last-project.txt');
  if(input==='active'){
    const saved=fs.existsSync(last)?fs.readFileSync(last,'utf8').trim():null;
    return projectFile(saved&&fs.existsSync(saved)?saved:undefined);
  }
  return projectFile(input);
}
const help=`framex motion search [words] [--kind skill|guide|template|brand|design|component|example|reference|game] [--limit N] [--offset N]
framex motion read <resource-id> [relative-file]
framex motion templates
framex motion list <project>
framex motion create <project> <template-id> [--name "Scene name"]
framex motion author <project> <html-file> [--name "Scene name"] [--asset assets/file ...]
framex motion analyze <project> <asset-src-or-reference-id> <new-contact-sheet.jpg>
framex motion studio <project> [composition-id]
framex motion render <project> <composition-id> [--place] [--at seconds]
framex motion mcp <project>`;
export async function motionCli([action,...args]){
  if(!action||['help','-h','--help'].includes(action)){console.log(help);return;}
  const values={},assets=[],positions=[];
  for(let i=0;i<args.length;i++){
    const word=args[i];
    if(word==='--place'){values.place=true;continue;}
    if(!word.startsWith('--')){positions.push(word);continue;}
    if(!['--kind','--limit','--offset','--name','--at','--asset'].includes(word))throw Error('Unknown option '+word);
    const value=args[++i];if(value===undefined||value.startsWith('--'))throw Error('Missing value for '+word);
    if(word==='--asset')assets.push(value);else values[word.slice(2)]=value;
  }
  let result;
  if(action==='search')result=searchOpenMotion({query:positions.join(' '),kind:values.kind,limit:Number(values.limit??40),offset:Number(values.offset??0)});
  else if(action==='read')result=readOpenMotion(positions[0],positions[1]);
  else if(action==='templates')result=listCompositionTemplates();
  else{
    if(!positions[0])throw Error('Specify a Frame X project folder or active.');
    const file=currentProject(positions[0]),id=positions[1];
    if(action==='list')result=listCompositions(file);
    else if(action==='analyze'){
      if(!positions[2]||!/[.]jpe?g$/i.test(positions[2]))throw Error('Specify a new JPEG output path.');
      result=await referenceSheet(file,id,path.resolve(positions[2]));
    }
    else if(action==='create')result=await createComposition(file,{templateId:id,name:values.name});
    else if(action==='author')result=await createComposition(file,{html:fs.readFileSync(id,'utf8').replace(/^\uFEFF/,''),name:values.name,assets});
    else if(action==='studio')result=await openMotionStudio(file,id?getComposition(file,id):undefined);
    else if(action==='mcp')result=await motionMcpConfig(file);
    else if(action==='render'){
      const {revision}=snapshot(file);
      result=await renderCompositionAsset(file,getComposition(file,id),{revision,place:values.place,playhead:Number(values.at??0),onProgress:s=>console.error(s)});
    }else throw Error('Unknown motion command. Run framex motion help.');
  }
  console.log(JSON.stringify(result,null,2));
}
