import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { APP, createProject } from '../project.mjs';
import { createComposition, getComposition, listCompositions, listCompositionTemplates, motionWorkspaceDirectory } from '../openmotion-composition.mjs';

const html = '<!doctype html><html><head><title>Local title</title><script src="vendor/gsap.min.js"></script></head><body><div data-composition-id="main" data-width="640" data-height="360" data-duration="2" data-fps="24"></div><script>window.__timelines={main:gsap.timeline({paused:true})};</script></body></html>';

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(),'frame-x-motion-test-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  return createProject(root,'Motion test',{duration:2,width:640,height:360,fps:24});
}

test('all editable sources can be materialized with project-local dependencies and notices',async t=>{
  const file=fixture(t);
  const templates=listCompositionTemplates();
  assert.equal(templates.filter(t=>t.source==='builtin').length,4);
  assert(templates.some(t=>t.source==='catalog-candidate'));
  for (const template of templates) {
    const scene=await createComposition(file,{templateId:template.id});
    assert.deepEqual(listCompositions(file).find(c=>c.id===scene.id),scene);
    assert.equal(scene.duration,template.duration);
    assert(fs.statSync(scene.entry).size>0);
    assert(fs.statSync(path.join(scene.directory,'hyperframes.json')).size>0);
    if(template.source!=='catalog-candidate') {
      assert(fs.existsSync(path.join(scene.directory,'NOTICE.md')));
      assert(fs.existsSync(path.join(scene.directory,'LICENSE')));
    } else {
      const manifest=JSON.parse(fs.readFileSync(path.join(scene.directory,'provenance/template.json')));
      for(const f of manifest.entry.files)assert.equal(fs.statSync(path.join(scene.directory,f.path)).size,f.bytes);
    }
    if(scene.templateId==='openmotion-welcome') {
      for(const resource of ['gsap.min.js','GSAP-LICENSE.txt','three.min.js','three-LICENSE.txt','soundtrack.m4a','fonts/serif.ttf','fonts/AlbertSans.ttf']) {
        assert(fs.statSync(path.join(scene.directory,'assets',resource)).size>100);
      }
    }
    if(template.source==='remix') {
      assert.equal(JSON.parse(fs.readFileSync(path.join(scene.directory,'remix-record.json'))).variant,'remix');
      assert(fs.existsSync(path.join(scene.directory,'vendor/NOTICE.md')));
    }
    if(template.source==='example' || template.source==='starter')assert(fs.existsSync(path.join(scene.directory,'assets/gsap.min.js')));
    if(template.source==='registry-block') {
      const manifest=JSON.parse(fs.readFileSync(path.join(scene.directory,'provenance/installed-files.json')));
      for(const record of manifest.files) {
        const bytes=fs.readFileSync(path.join(scene.directory,record.target));
        assert.equal(createHash('sha256').update(bytes).digest('hex'),record.sha256);
      }
      if(manifest.upstreamOriginal) assert(fs.existsSync(path.join(scene.directory,'provenance',manifest.upstreamOriginal.path)));
    }
    fs.rmSync(scene.directory,{recursive:true,force:true});
  }
});

test('materialized registry films have an editable local entry and retain the original source',async t=>{
  if(!fs.existsSync(path.join(APP,'third-party','openmotion-registry','manifest.json'))) return t.skip('Registry cache is optional.');
  const file=fixture(t),templates=listCompositionTemplates();
  assert(!templates.some(x=>x.id==='registry-blur-in'));
  assert.equal(templates.find(x=>x.id==='registry-aurora').playback,'webgpu');
  const shader=await createComposition(file,{templateId:'registry-aurora'});
  const shaderHtml=fs.readFileSync(shader.entry,'utf8');
  assert(shaderHtml.includes('src="./compositions/lib/shaders.iife.js"'));
  assert(fs.existsSync(path.join(shader.directory,'compositions/lib/shaders.THIRD-PARTY-LICENSES.txt')));
  assert(!shaderHtml.includes('window.__timelines'));
  const project=await createComposition(file,{templateId:'registry-data-chart'});
  const original=fs.readFileSync(path.join(project.directory,'compositions/data-chart.html'),'utf8');
  const working=fs.readFileSync(project.entry,'utf8');
  assert(original.includes('https://cdn.jsdelivr.net/npm/gsap'));
  assert(working.includes('./vendor/gsap-3.14.2/dist/gsap.min.js'));
  assert(fs.existsSync(path.join(project.directory,'vendor/gsap-3.14.2/LICENSE.txt')));
  assert(fs.existsSync(path.join(project.directory,'vendor/fonts/libre-baskerville-OFL.txt')));
  assert(working.includes('./vendor/fonts/libre.css'));
  await assert.rejects(createComposition(file,{templateId:'registry-blur-in'}),/no editable/);
  const nested=await createComposition(file,{templateId:'registry-cuboid-carousel'});
  const nestedHtml=fs.readFileSync(nested.entry,'utf8');
  assert(nestedHtml.includes('"three/addons/": "./compositions/cuboid-carousel/assets/addons/"'));
  const fragment=await createComposition(file,{templateId:'registry-thread-message-stack'});
  assert.doesNotMatch(fs.readFileSync(fragment.entry,'utf8'),/<body>\s*<template\b/i);
  const canvas=await createComposition(file,{templateId:'registry-vfx-shatter'});
  assert.match(fs.readFileSync(canvas.entry,'utf8'),/content="drawable">\s*<section drawable/);
});

test('authored sources retain local dependencies, user assets, and live edits independently',async t=>{
  const file=fixture(t);
  const image=path.join(path.dirname(file),'assets','photo.jpg');
  fs.copyFileSync(path.join(APP,'third-party','openmotion','template-library','product-promo','poster.jpg'),image);
  const args={name:'Brand sting',html,assets:['assets/photo.jpg']};
  const [one,two]=await Promise.all([createComposition(file,args),createComposition(file,args)]);
  assert.notEqual(one.id,two.id);
  assert.equal(one.directory,path.join(path.dirname(file),'OpenMotion','projects',one.id));
  assert(fs.statSync(path.join(one.directory,'vendor','gsap.min.js')).size>50000);
  assert(fs.existsSync(path.join(one.directory,'vendor','GSAP-LICENSE.txt')));
  assert.deepEqual(fs.readFileSync(image),fs.readFileSync(path.join(one.directory,'assets','photo.jpg')));
  fs.writeFileSync(one.entry,html.replace('data-duration="2"','data-duration="3.25"'));
  assert.equal(getComposition(file,one.id).duration,3.25);
  assert.equal(getComposition(file,two.id).duration,2);
  assert.equal(listCompositions(file).length,2);
  assert.throws(()=>getComposition(file,'../'+one.id));
});

test('malformed source, unhydrated project media and missing/escaping assets leave no half-project',async t=>{
  const file=fixture(t);
  await assert.rejects(createComposition(file,{templateId:'../other'}),/no editable/);
  await assert.rejects(createComposition(file,{html:'<div>title</div>'}),/HyperFrames/);
  await assert.rejects(createComposition(file,{html,assets:['assets/../other.mp4']}),/Invalid/);
  await assert.rejects(createComposition(file,{html,assets:['assets/absent.mp4']}));
  const pointer='version https://git-lfs.github.com/spec/v1\noid sha256:'+('a'.repeat(64))+'\nsize 2000000\n';
  fs.writeFileSync(path.join(path.dirname(file),'assets','clip.mp4'),pointer);
  await assert.rejects(createComposition(file,{html,assets:['assets/clip.mp4']}),/Missing Git LFS/);
  assert.deepEqual(listCompositions(file),[]);
});

test('registered Studio and MCP projects round-trip to Frame X while unavailable drafts stay hidden',async t=>{
  const file=fixture(t);
  const created=await createComposition(file,{html,name:'Frame X draft'});
  const workspace=motionWorkspaceDirectory(file),root=path.join(workspace,'projects');
  const native=randomUUID(),unregistered=randomUUID(),damaged=randomUUID(),missing=randomUUID(),outside=randomUUID();
  for(const id of [native,unregistered,damaged]){
    const dir=path.join(root,id);fs.mkdirSync(dir);
    fs.writeFileSync(path.join(dir,'index.html'),id===damaged?'<div>unfinished</div>':html);
  }
  // A registered UUID must still lead to a real directory within this workspace.
  fs.symlinkSync(path.dirname(file),path.join(root,outside),process.platform==='win32'?'junction':'dir');
  const catalog={activeId:native,projects:[
    {id:native,title:'Created in Studio',createdAt:1700000000000},
    {id:created.id,title:'Renamed in Studio'},
    {id:damaged,title:'Unfinished'}, {id:missing,title:'Missing'}, {id:outside,title:'Linked project'},
    {id:'../escape',title:'Outside'}
  ]};
  const save=()=>fs.writeFileSync(path.join(workspace,'projects.json'),JSON.stringify(catalog));
  save();
  const listed=listCompositions(file);
  assert.deepEqual(listed.map(s=>s.id).sort(),[created.id,native].sort());
  assert.equal(getComposition(file,created.id).name,'Renamed in Studio');
  const imported=getComposition(file,native);
  assert.equal(imported.name,'Created in Studio');
  assert.equal(imported.createdAt,new Date(1700000000000).toISOString());
  assert.equal(imported.entry,path.join(root,native,'index.html'));
  assert.throws(()=>getComposition(file,outside),/Invalid OpenMotion workspace/);
  assert.throws(()=>getComposition(file,unregistered),/Unregistered/);
  catalog.projects[1].trashedAt=Date.now();save();
  assert.deepEqual(listCompositions(file).map(s=>s.id),[native]);
  assert.throws(()=>getComposition(file,created.id),/trash/);
});

