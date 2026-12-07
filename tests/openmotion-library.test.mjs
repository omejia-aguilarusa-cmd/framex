import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {createOpenMotionCatalog,searchOpenMotion,readOpenMotion} from '../openmotion-library.mjs';

function fixture(t){
  const temp=fs.mkdtempSync(path.join(os.tmpdir(),'frame-x-openmotion-catalog-')),root=path.join(temp,'openmotion');
  const put=(name,contents)=>{
    const file=path.join(root,name);fs.mkdirSync(path.dirname(file),{recursive:true});
    fs.writeFileSync(file,typeof contents==='object' && !Buffer.isBuffer(contents)?JSON.stringify(contents):contents);
    return file;
  };
  t.after(()=>fs.rmSync(temp,{recursive:true,force:true,maxRetries:2}));
  put('LICENSE','License notice');
  const dir='library/templates/catalog/motion-orbit';
  const remote=Buffer.from('tiny encoded rendition'),hash=createHash('sha256').update(remote).digest('hex');
  put(dir+'/template.json',{entry:{original:{templateName:'Orbit',summary:'Launch a product with concentric orbits.'}},locales:{es:{original:{templateName:'Orbita'}}},remoteAssets:[{url:'https://example.com/'+hash,sha256:hash,bytes:remote.length,source:{path:'assets/frame.jpg',sha256:'0'.repeat(64)}}]});
  put(dir+'/source/motion.md','# Orbit\n\nTime the first reveal to the launch.');
  put(dir+'/source/manifest.json',{files:[{path:'assets/clip.webm',bytes:4},{path:'assets/missing.jpg',bytes:602}]});
  put(dir+'/source/assets/clip.webm','version https://git-lfs.github.com/spec/v1\noid sha256:'+'a'.repeat(64)+'\nsize 4\n');
  put('skills/kinetic/SKILL.md','---\nname: kinetic\ndescription: >-\n  Move text on rhythm.\n---\n\n# Kinetic Typography\n\nMotion reference.');
  put('web/catalog/hyperframes.json',{entries:[{id:'a',title:'Remote clip',tags:[],video:'https://example.com/clip.mp4',sourceUrl:'https://example.com/example'}]});
  put('library/components/registry/catalog.json',{items:[{name:'first',title:'First Block'},{name:'second',title:'Second Block'}]});
  put('library/components/registry/blocks/first.html','<div>First</div>');
  put('library/components/registry/blocks/second.html','<div>Second</div>');
  return {library:createOpenMotionCatalog(root),root,temp,put,dir,remote,hash};
}

test('catalog searches comments, filters resource families and reads exact resources',t=>{
  const {library}=fixture(t);
  const results=library.search({query:'Please create a kinetic typography video for me'});
  assert.equal(results.items[0].id,'skill:kinetic');
  assert.equal(results.items[0].description,'Move text on rhythm.');
  assert.equal(library.search({kind:'guide',query:'órbita'}).items[0].id,'guide:motion-orbit');
  assert.equal(library.search({kind:'guide',query:'reveal'}).items[0].id,'guide:motion-orbit');
  assert.equal(library.search({limit:1,offset:2}).items.length,1);
  assert.equal(library.search().counts.component,2);
  assert.throws(()=>library.search({limit:-1}),/pagination/);
  assert.throws(()=>library.read('missing'),/Unknown/);
  const guide=library.read('guide:motion-orbit');
  assert.match(guide.text,/first reveal/);
  assert(guide.notices.includes('LICENSE'));
  assert.match(library.read('reference:a').text,/Remote clip/);
  assert.equal(library.read('reference:a').links[1].url,'https://example.com/clip.mp4');
});

test('only materialized media is usable; hydration and external renditions are visible immediately',t=>{
  const {library,put,temp,dir,remote,hash}=fixture(t),id='guide:motion-orbit';
  const clip='source/assets/clip.webm', lookup=()=>library.read(id).files.find(f=>f.path===clip);
  assert.deepEqual(lookup(),{path:clip,kind:'video',available:false,bytes:4,reason:'git-lfs'});
  assert.throws(()=>library.resolveFile(id,clip),/git-lfs/);
  put(dir+'/'+clip,Buffer.from('123'));
  assert.equal(lookup().reason,'incomplete');
  const fullPath=put(dir+'/'+clip,Buffer.from('1234'));
  assert.equal(library.resolveFile(id,clip),fs.realpathSync.native(fullPath));
  assert.equal(library.read(id,clip).text,null);
  assert.equal(library.read(id).remoteAssets[0].localFile,null);
  const cache=path.join(temp,'openmotion-media');
  fs.mkdirSync(cache);
  const cached=path.join(cache,hash+'.webp');
  fs.writeFileSync(cached,remote);
  const details=library.read(id),record=details.remoteAssets[0];
  assert.equal(record.localFile,'renditions/'+hash+'.webp');
  assert.equal(library.resolveFile(id,record.localFile),fs.realpathSync.native(cached));
  assert.equal(details.files.find(f=>f.path===record.localFile).renditionOf,'assets/frame.jpg');
});

test('a file lookup is confined to its resource even through directory junctions',t=>{
  const {library,root,temp,put,dir}=fixture(t);
  const privateFile=put('library/skills/hidden/secret.txt','outside selected guide');
  const junction=path.join(root,dir,'source','escaped');
  fs.symlinkSync(path.dirname(privateFile),junction,process.platform==='win32'?'junction':'dir');
  for(const file of ['../template.json','/secret.txt','source\\motion.md','source/escaped/secret.txt', 'source/../../../../../LICENSE']){
    assert.throws(()=>library.resolveFile('guide:motion-orbit',file));
    assert.throws(()=>library.read('guide:motion-orbit',file));
  }
  assert.throws(()=>library.resolveFile('component:registry-first','blocks/second.html'));
  assert.throws(()=>library.resolveFile('reference:a','hyperframes.json'));
  assert.equal(fs.readFileSync(privateFile,'utf8'),'outside selected guide');
});

test('installed library exposes native templates and source-backed motion guides',()=>{
  const templates=searchOpenMotion({kind:'template'}).items;
  assert(templates.some(t=>t.id==='template:decision-tree'&&t.templateId==='decision-tree'));
  const guide=readOpenMotion('guide:motion-orbit-launch');
  assert.match(guide.text,/Orbit Launch/);
  assert(guide.files.some(f=>f.path==='source/preview.html'&&f.available));
  const inputs=readOpenMotion('brand:stripe').files;
  assert(inputs.some(f=>f.path==='tokens.css'&&f.available));
});

test('registry items switch from metadata to complete local source and report unhydrated dependencies',t=>{
  const {library,root,temp,put}=fixture(t);
  const revision='b'.repeat(40),html='<div>Verified primary</div>',css='div{color:blue}';
  const definition={name:'effect',title:'Effect',type:'hyperframes:component',files:[
    {path:'effect.html',target:'compositions/components/effect.html',type:'hyperframes:snippet'},
    {path:'assets/color.css',target:'assets/color.css',type:'hyperframes:asset'}
  ]};
  put('library/components/registry/catalog.json',{revision,items:[definition]});
  const id='component:registry-effect';
  assert.equal(library.read(id).localSource,false);
  assert.equal(library.read(id).registry.complete,false);
  const cache=path.join(temp,'openmotion-registry'),dir=path.join(cache,'effect');
  fs.mkdirSync(path.join(dir,'assets'),{recursive:true});
  fs.writeFileSync(path.join(dir,'effect.html'),html);
  const manifest={revision,items:[{name:'effect',complete:true,primary:'effect.html',files:definition.files.map((f,i)=>{
    const data=i?css:html;
    return {...f,source:'pinned-blob',available:true,bytes:Buffer.byteLength(data),sha256:createHash('sha256').update(data).digest('hex')};
  })}]};
  fs.writeFileSync(path.join(cache,'manifest.json'),JSON.stringify(manifest));
  const partial=library.read(id);
  assert(partial.localSource);
  assert(!partial.complete);
  assert.equal(partial.text,html);
  assert.equal(partial.file,'registry/effect.html');
  assert.equal(partial.files.find(f=>f.path==='registry/assets/color.css').available,false);
  assert.throws(()=>library.resolveFile(id,'registry/assets/color.css'),/unavailable/);
  fs.writeFileSync(path.join(dir,'assets/color.css'),css);
  assert.equal(library.read(id,'registry/assets/color.css').text,css);
  assert(library.search({query:id}).items[0].complete);
  assert.throws(()=>library.resolveFile(id,'registry/../../openmotion/LICENSE'));
});

test('published reference media resolves by role and pinned catalog, with creator credits and live availability',t=>{
  const {library,put,temp}=fixture(t);
  const video='https://static.heygen.ai/hyperframes-oss/clip.mp4';
  const poster='https://static.heygen.ai/hyperframes-oss/poster.jpg';
  const sourceUrl='https://example.com/creator/original';
  const snapshot=put('web/catalog/hyperframes.json',{entries:[{id:'a',title:'Title sequence',author:'@creator',video,poster,sourceUrl:video}]});
  put('web/catalog/metadata.json',{entries:[{id:'a',authorName:'Original Studio',sourceUrl,mechanics:['camera_push']}]});
  const directory=path.join(temp,'openmotion-references');
  const file=path.join(directory,'manifest.json');
  fs.mkdirSync(path.join(directory,'media'),{recursive:true});
  const content=Buffer.from('synthetic movie'),digest=buf=>createHash('sha256').update(buf).digest('hex');
  const sha256=digest(content),blob=path.join(directory,'media',sha256+'.mp4');
  const files=[
    {role:'referenceVideo',url:video,sha256,bytes:content.length,ext:'.mp4',status:'cached',available:true},
    {role:'poster',url:poster,httpStatus:403,reason:'CDN returned HTTP 403',status:'unavailable',available:false}
  ];
  const save=catalogSha256=>fs.writeFileSync(file,JSON.stringify({schemaVersion:1,catalogSha256,entries:[{id:'a',files}]}));
  fs.writeFileSync(blob,content);
  save('incorrect catalog');
  assert.equal(library.read('reference:a').localReferenceVideo,false);
  assert.throws(()=>library.resolveFile('reference:a','reference/video.mp4'),/unavailable/);
  save(digest(fs.readFileSync(snapshot)));
  const details=library.read('reference:a');
  assert.deepEqual(details.attribution,{author:'Original Studio',sourceUrl,catalogAuthor:'@creator',catalogSource:video});
  assert.equal(details.localReferenceVideo,true);
  assert.deepEqual(details.files.map(f=>[f.path,f.role,f.status,f.usage]),[
    ['reference/poster.jpg','poster','unavailable','reference'],
    ['reference/video.mp4','referenceVideo','cached','reference']
  ]);
  assert.equal(library.resolveFile('reference:a','reference/video.mp4'),fs.realpathSync.native(blob));
  assert.equal(library.read('reference:a','reference/video.mp4').text,null);
  assert.throws(()=>library.resolveFile('reference:a','reference/poster.jpg'),/HTTP 403/);
  assert.throws(()=>library.resolveFile('reference:a','reference/../../manifest.json'));
  assert.equal(library.search({kind:'reference',query:'Original Studio'}).items[0].id,'reference:a');
  fs.truncateSync(blob,1);
  assert.equal(library.search({kind:'reference'}).items[0].localReferenceVideo,false);
  assert.equal(library.read('reference:a').files.find(f=>f.role==='referenceVideo').status,'missing');
});


