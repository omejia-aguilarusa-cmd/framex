import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {listCompositionTemplates} from './openmotion-composition.mjs';

export const OPENMOTION_ROOT = fileURLToPath(new URL('./third-party/openmotion/',import.meta.url));
const kinds = ['guide','template','skill','brand','design','component','example','reference','game'];
const textFiles = new Set(['.md','.txt','.json','.css','.js','.mjs','.ts','.tsx','.html','.svg','.yaml','.yml','.py','.csv','.srt','.vtt','.xml','.patch']);
const mediaKinds = {'.mp4':'video','.webm':'video','.mov':'video','.m4v':'video','.mp3':'audio','.wav':'audio','.m4a':'audio','.flac':'audio','.ogg':'audio','.jpg':'image','.jpeg':'image','.png':'image','.webp':'image','.gif':'image','.avif':'image'};
const stopWords = new Set('a an the this that i we my our me us you please can could would should give use using make create add want to of with in for on and or at as from by it is be into like video videos edit motion openmotion de la las los el un una es en con que para por y mi hacer crea haz'.split(' '));
const clean = value => String(value ?? '').normalize('NFKD').replace(/\p{M}/gu,'').toLowerCase();
const words = value => clean(value).match(/[\p{L}\p{N}]+/gu) || [];
const pretty = slug => slug.replace(/^openmotion-/,'').replaceAll('-',' ').replace(/\b[a-z]/g,c=>c.toUpperCase());
const isNotice = name => /^(?:license|notice|copying|third.party.notices|ofl\b)|(?:^|[-_])(?:license|notice|ofl)(?:[.-]|$)/i.test(path.basename(name));
function error(message,status=404){return Object.assign(new Error(message),{status});}
function relativeName(value){
  return typeof value==='string' && value.length>0 && value.split('/').every(s=>s && s!=='.' && s!=='..' && !/[\\:*?"<>|\x00-\x1f]/.test(s) && !/[ .]$/.test(s));
}
function contained(base,target){
  const relative=path.relative(base,target);
  return relative==='' || (!path.isAbsolute(relative) && relative!=='..' && !relative.startsWith('..'+path.sep));
}
function fileKind(file){
  const ext=path.extname(file).toLowerCase();
  return mediaKinds[ext] || (textFiles.has(ext)||isNotice(file)?'text':'binary');
}
function markdownFacts(text,fallback){
  const title=text.match(/^#\s+(.+)$/m)?.[1]?.trim() || pretty(fallback);
  const field=text.match(/^description:\s*(?:[>|][-+]?\s*\r?\n((?:[ \t]+[^\r\n]+\r?\n?)+)|([^\r\n]+))/m);
  const opening=text.split(/\r?\n\s*\r?\n/).find(p=>/^[\p{L}*]/u.test(p.trim()) && !p.startsWith('---'));
  const description=(field?.[1]||field?.[2]||opening||'').trim().replace(/\s+/g,' ').slice(0,650);
  return {title:title.replace(/^OpenMotion\s*[·—:]\s*/i,''),description};
}

export function createOpenMotionCatalog(checkout=OPENMOTION_ROOT){
  let catalog,counts,media;
  const abs = rel => path.join(checkout,rel);
  const renditionDir=path.resolve(checkout,'..','openmotion-media');
  const registryDir=path.resolve(checkout,'..','openmotion-registry');
  const referenceDir=path.resolve(checkout,'..','openmotion-references');
  let registryRevision,registryStamp,registryItems=new Map(),playableRegistry=new Set();
  let referenceHash,referenceStamp,referenceEntries=new Map();
  // Catalog metadata is trusted only after resolving it inside the checked-out repository.
  function real(rel){
    if(!relativeName(rel))throw error('Invalid OpenMotion resource path.',400);
    const file=fs.realpathSync.native(abs(rel));
    if(!contained(fs.realpathSync.native(checkout),file))throw error('OpenMotion file is outside the checkout.');
    return file;
  }
  function exists(rel){try{real(rel);return true;}catch{return false;}}
  function json(rel,fallback){
    if(!exists(rel))return fallback;
    return JSON.parse(fs.readFileSync(real(rel),'utf8'));
  }
  function children(dir){
    if(!exists(dir))return [];
    return fs.readdirSync(real(dir),{withFileTypes:true}).filter(entry=>!entry.isSymbolicLink()&&!entry.name.startsWith('.')&&relativeName(entry.name));
  }
  function makeIndex(){
    if(catalog)return;
    if(!fs.existsSync(abs('LICENSE')))throw error('Install the OpenMotion library with tools/setup-openmotion.ps1.',503);
    const entries=new Map();
    const add=(kind,key,dir,main,meta={},options={})=>{
      if(!key || !relativeName(key) || !relativeName(dir) || (main&&!relativeName(main)))return;
      const id=kind+':'+key;
      const {title,description,tags,...extra}=meta;
      const item={id,kind,title:title||pretty(key),description:description||'',tags:[...new Set((tags||[]).filter(t=>typeof t==='string'&&t.trim()))],path:main?dir+'/'+main:dir,...extra};
      const keywords=[item.title,key,...item.tags].join(' ');
      const searchTerms=words(keywords);
      const supportingTerms=words([item.description,options.extraSearch,...(options.aliases||[])].join(' '));
      const {searchBody='',...settings}=options;
      entries.set(id,{item,dir,main,...settings,keywords:clean(keywords),titleTerms:new Set(searchTerms),
        terms:new Set(supportingTerms),bodyTerms:new Set(words(searchBody))});
    };
    const subdirs=dir=>children(dir).filter(d=>d.isDirectory()).map(d=>d.name);
    function addDocs(base,kind,file,prefix='',tags=[]){
      for(const key of subdirs(base)){
        const dir=base+'/'+key;
        if(!exists(dir+'/'+file))continue;
        const text=fs.readFileSync(real(dir+'/'+file),'utf8');
        add(kind,prefix+key,dir,file,{...markdownFacts(text,key),tags},{searchBody:text});
      }
    }
    const guides='library/templates/catalog';
    for(const key of subdirs(guides)){
      const dir=guides+'/'+key;
      const data=json(dir+'/template.json');
      if(!data?.entry)continue;
      const entry=data.entry, en=data.locales?.en?.original||entry.original||{};
      const main=exists(dir+'/source/motion.md')?'source/motion.md':'TEMPLATE.md';
      const playable=exists(dir+'/source/index.html');
      const urls=[['Source',en.sourceUrl],['Reference video',entry.previewUrl],['Reference cover',entry.coverUrl],['Source archive',data.sourceArchive?.url]];
      add('guide',key,dir,main,{
        title:en.templateName,description:en.summary,
        tags:[entry.brand,...(entry.colors||[]),en.promotionalUseCases,en.visualPresentation,...String(en.motionTags||'').split(/[,，]/).map(t=>t.trim())],
        ...(playable?{templateId:key}:{}),
        ...(Number(en.durationSeconds)>0?{duration:Number(en.durationSeconds)}:{})
      },{urls,remoteAssets:data.remoteAssets,extraSearch:en.styleDescription,searchBody:exists(dir+'/'+main)?fs.readFileSync(real(dir+'/'+main),'utf8'):'',
        aliases:[data.locales?.es?.original?.templateName,entry.original?.templateName]});
    }
    for(const key of subdirs('template-library')){
      const dir='template-library/'+key,entry=json(dir+'/registry-item.json');
      if(entry)add('template',key,dir,'registry-item.json',{title:entry.title,description:entry.description,tags:['HyperFrames','editable'],templateId:key,duration:entry.duration});
    }
    if(exists('templates/index.html'))add('template','starter-first-story','templates','index.html',{
      title:'First Story',tags:['starter','editable','HyperFrames'],templateId:'starter-first-story'
    },{only:['index.html','compositions/first.html','compositions/second.html']});
    if(exists('library/templates/presenter-tech/TEMPLATE.md'))add('template','presenter-tech','library/templates/presenter-tech','TEMPLATE.md',{title:'Presenter Tech',tags:['presentation','motion package']});
    addDocs('skills','skill','SKILL.md','',['workflow']);
    addDocs('library/skills','skill','SKILL.md','',['creative direction']);
    addDocs('library/design/skills','skill','SKILL.md','design-',['design']);
    for(const item of json('library/brand-kits/catalog.json',{}).entries||[]){
      add('brand',item.id,'library/brand-kits/sources/'+item.id,'DESIGN.md',{title:item.name,description:item.description,tags:[item.category,item.appearance,...(item.tags||[]),...(item.colors||[])]},{urls:[['Source',item.sourceUrl]]});
    }
    addDocs('library/brandkits','brand','BRANDKIT.md');
    addDocs('library/design-systems','design','MOTION_DESIGN.md','system-',['motion design system']);
    for(const item of json('library/design/templates/catalog.json',{}).templates||[]){
      const dir='library/design/templates/'+item.id;
      const main=['SKILL.md',item.entry,'open-design.json'].find(f=>relativeName(f)&&exists(dir+'/'+f));
      if(main)add('design',item.id,dir,main,{title:item.title,description:item.description,tags:[item.scenario,...(item.tags||[])],license:item.license});
    }
    for(const section of ['craft','scenarios']){
      const dir='library/design/'+section;
      for(const entry of children(dir).filter(e=>e.isFile()&&e.name.endsWith('.md')&&!['README.md','FUTURE_SECTIONS.md'].includes(e.name))){
        const slug=path.basename(entry.name,'.md');
        add('design',section+'-'+slug,dir,entry.name,{...markdownFacts(fs.readFileSync(real(dir+'/'+entry.name),'utf8'),slug),tags:[section]},{only:[entry.name]});
      }
    }
    addDocs('library/components','component','README.md','',[]);
    for(const key of subdirs('library/components/showcase')){
      const dir='library/components/showcase/'+key;
      if(exists(dir+'/index.html'))add('component','showcase-'+key,dir,'index.html',{tags:['showcase','composition'],templateId:'component-'+key});
    }
    const componentCatalog=json('library/components/registry/catalog.json',{});
    registryRevision=componentCatalog.revision;
    for(const item of componentCatalog.items||[]){
      const dir='library/components/registry',block='blocks/'+item.name+'.html';
      const hasBlock=exists(dir+'/'+block);
      add('component','registry-'+item.name,dir,hasBlock?block:null,{title:item.title,description:item.description,tags:item.tags,duration:item.duration,localSource:hasBlock},
        {only:hasBlock?[block]:[],registryName:item.name,virtual:item,urls:[['Preview',item.preview?.video],['Poster',item.preview?.poster]]});
    }
    function addExample(base,key,id){
      const dir=base+'/'+key,main=['MOTION.md','README.md','index.html'].find(f=>exists(dir+'/'+f));
      if(main)add('example',id,dir,main,{title:pretty(key),tags:['example',...(base.includes('brand-studies')?['brand study']:[])],
        ...(base.startsWith('examples')&&exists(dir+'/index.html')?{templateId:'example-'+id}:{})});
    }
    for(const key of subdirs('examples'))if(key!=='brand-studies')addExample('examples',key,key);
    for(const key of subdirs('examples/brand-studies'))addExample('examples/brand-studies',key,'brand-'+key);
    for(const key of subdirs('packages/motion-package/examples'))addExample('packages/motion-package/examples',key,'package-'+key);
    const remix='library/skills/openmotion-design-remix';
    for(const item of json(remix+'/cases.json',[])){
      const dir=remix+'/assets/'+item.id;
      if(exists(dir+'/index.html'))add('example','remix-'+item.id,dir,'index.html',{
        title:item.titleEn,description:item.keepEn,tags:['remix','composition'],templateId:'remix-'+item.id
      });
    }
    const posters=new Map();
    const frames=json('web/catalog/template-frames.json',{}).frames||[];
    const covers=json('web/catalog/covers.json',{}).entries||[];
    for(const record of [...frames,...covers]){
      if(typeof record.poster==='string' && /^\/web\/catalog\/(covers|template-frames)\/[a-f0-9]+\.(?:jpg|webp)$/.test(record.poster))
        posters.set(record.id,record);
    }
    const referencePath='web/catalog/hyperframes.json';
    const referenceSnapshot=exists(referencePath)?fs.readFileSync(real(referencePath)):null;
    referenceHash=referenceSnapshot&&createHash('sha256').update(referenceSnapshot).digest('hex');
    const referenceCredits=new Map((json('web/catalog/metadata.json',{}).entries||[]).map(row=>[row.id,row]));
    for(const item of (referenceSnapshot?JSON.parse(referenceSnapshot).entries:[])){
      const poster=posters.get(item.id);
      const localPoster=poster?.video===item.video && poster?.poster?.slice('/web/catalog/'.length);
      const credit=referenceCredits.get(item.id);
      const attribution={author:credit?.authorName||item.author,sourceUrl:credit?.sourceUrl||item.sourceUrl,catalogAuthor:item.author,catalogSource:item.sourceUrl};
      const tags=[item.collection,...(item.tags||[]),item.author,credit?.authorName,credit?.role,credit?.platform,...(credit?.mechanics||[])];
      add('reference',item.id,'web/catalog',null,{title:item.title,description:item.description,tags,duration:item.seconds,localSource:false,usage:'reference',attribution},
        {only:localPoster?[localPoster]:[],virtual:item,urls:[['Source',attribution.sourceUrl],['Video',item.video],['Poster',item.poster],['Result video',item.resultVideo]]});
    }
    for(const key of subdirs('templates/games')){
      const dir='templates/games/'+key,item=json(dir+'/game.json');
      if(item)add('game',key,dir,'game.json',{title:item.title,description:item.description,tags:[item.genre,item.style,...(item.tags||[])],localSource:exists(dir+'/index.html')});
    }
    media=new Map((json('repository-media.json',{}).files||[]).filter(m=>relativeName(m.path)).map(m=>[m.path,m]));
    counts=Object.fromEntries(kinds.map(kind=>[kind,0]));
    for(const row of entries.values())counts[row.item.kind]++;
    catalog=entries;
  }

  function search({query='',kind='',limit=40,offset=0}={}){
    makeIndex();
    refreshRegistry();
    if(kind&&!kinds.includes(kind))throw error('Unknown OpenMotion resource kind.',400);
    const tokens=[...new Set(words(query).filter(t=>!stopWords.has(t)))];
    const raw=clean(query).trim();
    const start=Number(offset),size=Number(limit);
    if(!Number.isSafeInteger(start)||start<0||!Number.isSafeInteger(size)||size<0)throw error('Invalid resource pagination.',400);
    const matches=[];
    for(const row of catalog.values()){
      const item=row.item;
      if(kind && item.kind!==kind)continue;
      let score=raw&&clean(item.id)===raw?20000:0;
      if(raw&&clean(item.title)===raw)score+=1000;
      if(raw&&row.keywords.includes(raw))score+=80;
      let bodyHits=0;
      for(const word of tokens){
        if(row.titleTerms.has(word))score+=9;
        else if(row.terms.has(word))score+=2;
        else if(row.bodyTerms.has(word))bodyHits++;
      }
      // A lone incidental word in a long style guide should not satisfy a whole brief.
      if(score || bodyHits>=Math.min(2,tokens.length))score+=Math.min(bodyHits,6)*.5;
      if(tokens.length && !score)continue;
      matches.push({item,row,score});
    }
    matches.sort((a,b)=>b.score-a.score || kinds.indexOf(a.item.kind)-kinds.indexOf(b.item.kind) || a.item.title.localeCompare(b.item.title,'en') || a.item.id.localeCompare(b.item.id));
    return {total:matches.length,counts:{...counts},items:matches.slice(start,start+size).map(({row})=>summary(row))};
  }

  function lookup(id){
    makeIndex();
    refreshRegistry();
    const row=catalog.get(id);
    if(!row)throw error('Unknown OpenMotion resource.');
    return row;
  }
  function refreshRegistry(){
    const file=path.join(registryDir,'manifest.json');
    const stat=fs.statSync(file,{throwIfNoEntry:false});
    const stamp=stat?.isFile()?stat.mtimeMs+'/'+stat.size:'absent';
    if(stamp===registryStamp)return;
    const manifest=stamp==='absent'?null:JSON.parse(fs.readFileSync(file,'utf8'));
    const items=registryRevision&&manifest?.revision===registryRevision?manifest.items:[];
    registryItems=new Map(items.map(item=>[item.name,item]));
    playableRegistry=new Set();
    if(registryItems.size && path.resolve(checkout)===path.resolve(OPENMOTION_ROOT))
      playableRegistry=new Set(listCompositionTemplates().filter(t=>t.source==='registry-block').map(t=>t.id));
    registryStamp=stamp;
  }
  function registryFiles(row){
    const files=new Map(),hydrated=registryItems.get(row.registryName);
    if(!row.registryName || !row.virtual.files?.length)return files;
    const recorded=new Map(hydrated?.files?.map(f=>[f.path,f])||[]);
    const base=path.join(registryDir,row.registryName);
    const directory=fs.existsSync(base)&&fs.realpathSync.native(base);
    const inCache=directory&&contained(fs.realpathSync.native(registryDir),directory);
    for(const declared of row.virtual.files){
      if(!relativeName(declared.path))continue;
      const stored=recorded.get(declared.path),name='registry/'+declared.path;
      let resolved;
      if(stored?.available && inCache){
        const candidate=path.join(directory,declared.path);
        const stat=fs.lstatSync(candidate,{throwIfNoEntry:false});
        if(stat?.isFile()&&stat.size===stored.bytes){
          const realFile=fs.realpathSync.native(candidate);
          if(contained(directory,realFile))resolved=realFile;
        }
      }
      files.set(name,{file:resolved,info:{path:name,kind:fileKind(declared.path),available:Boolean(resolved),bytes:stored?.bytes??null,
        target:declared.target,registryType:declared.type,source:stored?.source||declared.url,sha256:stored?.sha256,
        ...(resolved?{}:{reason:stored?.error||'missing'})}});
    }
    if(hydrated&&inCache){
      const original=hydrated.upstreamOriginal,extra=[];
      if(original&&relativeName(original.path))extra.push(['registry/'+original.path,directory,original.path]);
      for(const name of ['LICENSE','OPENMOTION-NOTICE.md'])extra.push(['registry-notices/'+name,fs.realpathSync.native(registryDir),name]);
      for(const [name,root,relative] of extra){
        const candidate=path.join(root,relative),stat=fs.lstatSync(candidate,{throwIfNoEntry:false});
        if(!stat?.isFile())continue;
        const file=fs.realpathSync.native(candidate);
        if(contained(root,file))files.set(name,{file,info:{path:name,available:true,kind:fileKind(relative),bytes:stat.size}});
      }
    }
    return files;
  }
  function primaryPath(row){
    const declared=row.virtual.files||[];
    const primary=declared.find(f=>f.type==='hyperframes:snippet')??declared.find(f=>f.type==='hyperframes:composition')??declared[0];
    return primary?'registry/'+primary.path:null;
  }
  function summary(row,cache){
    if(row.item.kind==='reference'){
      const files=cache??referenceFiles(row);
      return {...row.item,localReferenceVideo:Boolean(files.get('reference/video.mp4')?.file)};
    }
    if(!row.registryName)return {...row.item};
    const files=cache??registryFiles(row),primary=primaryPath(row),id='registry-'+row.registryName;
    const complete=files.size>0 && [...files.values()].every(f=>f.info.available);
    return {...row.item,localSource:Boolean(files.get(primary)?.file||row.item.localSource),complete,
      ...(complete&&playableRegistry.has(id)?{templateId:id}:{})};
  }
  function renditions(row){
    const result=new Map();
    if(!row.remoteAssets?.length||!fs.existsSync(renditionDir))return result;
    const base=fs.realpathSync.native(renditionDir);
    for(const asset of row.remoteAssets){
      if(!/^[a-f0-9]{64}$/.test(asset.sha256))continue;
      for(const ext of ['.webp','.jpg','.png','.webm','.mp4','.jpeg','.avif','.gif']){
        const name=asset.sha256+ext,file=path.join(base,name);
        if(!fs.existsSync(file))continue;
        const stat=fs.lstatSync(file);
        if(!stat.isFile()||stat.size!==asset.bytes)continue;
        const logical='renditions/'+name;
        result.set(logical,{file,info:{path:logical,kind:fileKind(name),available:true,bytes:stat.size,sha256:asset.sha256,renditionOf:asset.source?.path}});
        break;
      }
    }
    return result;
  }
  function referenceFiles(row){
    const manifestFile=path.join(referenceDir,'manifest.json');
    const directory=fs.lstatSync(referenceDir,{throwIfNoEntry:false})?.isDirectory();
    const stat=directory?fs.lstatSync(manifestFile,{throwIfNoEntry:false}):null;
    const stamp=stat?.isFile()?stat.mtimeMs+'/'+stat.size:'absent';
    if(stamp!==referenceStamp){
      const data=stamp==='absent'?null:JSON.parse(fs.readFileSync(manifestFile,'utf8'));
      const entries=referenceHash&&data?.schemaVersion===1&&data.catalogSha256===referenceHash&&Array.isArray(data.entries)?data.entries:[];
      referenceEntries=new Map(entries.map(e=>[e.id,e]));
      referenceStamp=stamp;
    }
    const matches=referenceEntries.get(row.virtual.id)?.files||[];
    const cache=new Map(),objects=path.join(referenceDir,'media');
    const base=directory&&fs.lstatSync(objects,{throwIfNoEntry:false})?.isDirectory()&&fs.realpathSync.native(objects);
    for(const [field,role,stem] of [['video','referenceVideo','video'],['poster','poster','poster'],['resultVideo','resultVideo','result']]){
      const url=row.virtual[field];
      if(!url)continue;
      const record=matches.find(f=>f.role===role&&f.url===url);
      const allowed=role==='poster'?['.jpg','.png','.webp']:['.mp4'];
      const declaredExtension=path.extname(new URL(url,'https://static.heygen.ai').pathname).toLowerCase();
      const fallback=allowed.includes(declaredExtension)?declaredExtension:allowed[0];
      const ext=allowed.includes(record?.ext)?record.ext:fallback;
      const name='reference/'+stem+ext;
      let file;
      if(base&&record?.available&&allowed.includes(record.ext)&&/^[a-f0-9]{64}$/.test(record.sha256)){
        const candidate=path.join(base,record.sha256+ext),stat=fs.lstatSync(candidate,{throwIfNoEntry:false});
        if(stat?.isFile()&&stat.size===record.bytes)file=candidate;
      }
      cache.set(name,{file,info:{path:name,role,usage:'reference',kind:role==='poster'?'image':'video',source:url,available:Boolean(file),
        status:file?'cached':record?.available?'missing':record?.status||'not downloaded',bytes:record?.bytes??null,
        ...(record?.sha256?{sha256:record.sha256}:{}),...(typeof record?.snapshotMatch==='boolean'?{snapshotMatch:record.snapshotMatch}:{}),
        ...(record?.httpStatus?{httpStatus:record.httpStatus}:{}),
        ...(!file?{reason:record?.available?'missing':record?.reason||record?.status||'not downloaded'}:{})}});
    }
    return cache;
  }
  function externalFiles(row){
    if(row.registryName)return registryFiles(row);
    if(row.item.kind==='reference')return referenceFiles(row);
    return renditions(row);
  }
  function scopedFile(row,name,cache){
    if(cache.has(name))return cache.get(name).file;
    const file=real(row.dir+'/'+name);
    if(!contained(real(row.dir),file))throw error('OpenMotion file is outside this resource.');
    return file;
  }
  function fileMetadata(row,name,expected){
    const kind=fileKind(name);
    const info={path:name,kind,available:false,bytes:expected?.bytes??null};
    if(!relativeName(name))return {...info,reason:'invalid path'};
    try{
      const file=real(row.dir+'/'+name),stat=fs.statSync(file);
      if(!contained(real(row.dir),file)||!stat.isFile())return {...info,reason:'unavailable'};
      const {size}=stat;
      if(size<=1024 && size>=100){
        const pointer=fs.readFileSync(file,'utf8').match(/^version https:\/\/git-lfs.github.com\/spec\/v1\r?\noid sha256:[a-f0-9]{64}\r?\nsize (\d+)\s*$/);
        if(pointer)return {...info,bytes:Number(pointer[1]),reason:'git-lfs'};
      }
      if(expected?.bytes && kind!=='text' && expected.bytes!==size)return {...info,reason:'incomplete'};
      return {...info,available:true,bytes:size};
    }catch{return {...info,reason:'missing'};}
  }
  function inventory(row,cache){
    const paths=new Map();
    function walk(dir=''){
      for(const entry of children(row.dir+(dir?'/'+dir:''))){
        const name=dir?dir+'/'+entry.name:entry.name;
        if(entry.isDirectory()){if(entry.name!=='node_modules')walk(name);}
        else if(entry.isFile())paths.set(name,null);
      }
    }
    if(row.only){for(const name of row.only)paths.set(name,null);}
    else{
      walk();
      for(const [file,record] of media){
        if(file.startsWith(row.dir+'/'))paths.set(file.slice(row.dir.length+1),record);
      }
      if(row.item.kind==='guide'){
        const manifest=json(row.dir+'/source/manifest.json',{});
        for(const record of manifest.files||[]){
          if(relativeName(record.path))paths.set('source/'+record.path,record);
        }
      }
    }
    const files=[...paths].map(([name,expected])=>{
      const info=fileMetadata(row,name,expected);
      if(row.item.kind==='reference'&&info.kind==='image')Object.assign(info,{role:'poster',usage:'reference'});
      return info;
    });
    for(const r of cache.values())files.push(r.info);
    return files.sort((a,b)=>a.path.localeCompare(b.path,'en'));
  }
  function resolveFile(id,file){
    const row=lookup(id);
    const cache=externalFiles(row);
    if(!relativeName(file)||(row.only&&!row.only.includes(file)&&!cache.has(file))||file.split('/').some(p=>p.startsWith('.')||p==='node_modules'))throw error('Invalid file for this OpenMotion resource.',400);
    const info=inventory(row,cache).find(item=>item.path===file);
    if(!info?.available)throw error('OpenMotion file is unavailable locally'+(info?.reason?' ('+info.reason+')':'')+'.');
    return scopedFile(row,file,cache);
  }
  function read(id,file){
    const row=lookup(id),cache=externalFiles(row),files=inventory(row,cache);
    if(file!==undefined && !relativeName(file))throw error('Invalid OpenMotion file.',400);
    const primary=row.registryName?primaryPath(row):null;
    const selected=file??(cache.get(primary)?.file?primary:row.main);
    let text=null;
    if(selected){
      const info=files.find(f=>f.path===selected);
      if(!info?.available)throw error('OpenMotion file is unavailable locally'+(info?.reason?' ('+info.reason+')':'')+'.');
      if(info.kind==='text')text=fs.readFileSync(scopedFile(row,info.path,cache),'utf8');
    }else text=JSON.stringify(row.virtual,null,2);
    const notices=new Set();
    for(const f of files)if(isNotice(f.path))notices.add(cache.has(f.path)?f.path:row.dir+'/'+f.path);
    for(let base=row.dir;;base=path.posix.dirname(base)){
      const entries=base==='.'?fs.readdirSync(checkout,{withFileTypes:true}):children(base);
      for(const entry of entries)if(entry.isFile()&&isNotice(entry.name))notices.add((base==='.'?'':base+'/')+entry.name);
      if(base==='.')break;
    }
    const links=(row.urls||[]).filter(([,url])=>typeof url==='string'&&/^https?:\/\//i.test(url)).map(([label,url])=>({label,url}));
    const remoteAssets=(row.remoteAssets||[]).filter(r=>typeof r.url==='string' && /^https?:\/\//i.test(r.url)).map(r=>({
      path:r.source?.path,url:r.url,bytes:r.bytes,sha256:r.sha256,sourceSha256:r.source?.sha256,
      localFile:files.find(f=>f.sha256===r.sha256)?.path??null
    }));
    const item=summary(row,cache);
    const registry=row.registryName?{revision:registryRevision,name:row.registryName,primary,complete:item.complete,definition:row.virtual}:undefined;
    return {...item,file:selected,text,files,notices:[...notices].sort(),links,remoteAssets,...(registry?{registry}:{})};
  }
  return {search,read,resolveFile};
}
let library=createOpenMotionCatalog();
export function reloadMotionCatalog(){library=createOpenMotionCatalog();}
export const searchOpenMotion=(...args)=>library.search(...args);
export const readOpenMotion=(...args)=>library.read(...args);
export const resolveOpenMotionFile=(...args)=>library.resolveFile(...args);

