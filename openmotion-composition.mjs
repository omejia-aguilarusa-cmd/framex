import fs from 'node:fs';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { APP, confined, fail, mediaPath, projectFile } from './project.mjs';

const upstream = path.join(APP, 'third-party', 'openmotion');
const catalog = path.join(upstream, 'library', 'templates', 'catalog');
const registry = path.join(upstream, 'template-library');
const gsapRoot = 'library/skills/openmotion-design-remix/vendor/gsap-3.14.2';
const remixPack = path.join(upstream,'library','skills','openmotion-design-remix');
const showcases = path.join(upstream,'library','components','showcase');
const registryCache = path.join(APP,'third-party','openmotion-registry');
const registryManifest = path.join(registryCache,'manifest.json');
// The pinned Shaders 4.0 bundle exposes buildReady.shaders and hf-seek/waitUntil.
const nativeShaderDigest = '6ad60b5fe00c6f092ddc9ccc6138743d89401e2886d550b275fc8ce0d0345f2d';
let localize;
export async function reloadMotionSources(){
  if(fs.existsSync(remixPack))({localize}=await import('./third-party/openmotion/library/skills/openmotion-design-remix/scripts/localize.mjs'));
  cachedTemplates=undefined;registryVersion=undefined;registryPlans=new Map();
}
const run = promisify(execFile);
const examples = new Map([
  ['example-motion-studies', ['examples/motion-studies','Motion Studies']],
  ['example-reference-reveal', ['examples/reference-reveal','Reference Reveal']],
  ['example-wing-construction', ['examples/wing-construction','Paperwing']],
  ...['anthropic','deepseek','kimi','stripe'].map(brand=>[
    'example-brand-'+brand, ['examples/brand-studies/'+brand, brand[0].toUpperCase()+brand.slice(1)+' Brand Study']
  ]),
  ['starter-first-story', ['templates','First Story']]
]);
const marker = '.frame-x-composition.json';
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const nativeConfig = {
  $schema: 'https://hyperframes.heygen.com/schema/hyperframes.json',
  paths: { blocks: 'compositions', components: 'compositions/components', assets: 'assets' }
};
// Shared resources installed by OpenMotion's template-library.ts for its welcome film.
const welcomeAssets = [
  ['packages/design-system/brand/loading-mark.svg', 'assets/brand-mark.svg'],
  ['packages/design-system/fonts/AlbertSans-VariableFont_wght.ttf', 'assets/fonts/AlbertSans.ttf'],
  ['packages/design-system/fonts/Albert-Sans-OFL.txt', 'assets/fonts/Albert-Sans-OFL.txt'],
  ['packages/design-system/opendesign-logo-SOURCE.md', 'assets/brand-NOTICE.md'],
  ['library/skills/openmotion-design-remix/vendor/fonts/libre-baskerville-f5bc4341f15d.ttf', 'assets/fonts/serif.ttf'],
  ['library/skills/openmotion-design-remix/vendor/fonts/libre-baskerville-OFL.txt', 'assets/fonts/Libre-Baskerville-OFL.txt'],
  ['library/skills/openmotion-design-remix/vendor/three-0.147.0/build/three.min.js', 'assets/three.min.js'],
  ['library/skills/openmotion-design-remix/vendor/three-0.147.0/LICENSE', 'assets/three-LICENSE.txt']
];
const readJSON = file => JSON.parse(fs.readFileSync(file, 'utf8'));

function relativePath(value) {
  if (typeof value !== 'string' || !value || value.includes('\\') ||
      value.split('/').some(segment => !segment || segment === '.' || segment === '..' || /[:*?"<>|\x00-\x1f]|[. ]$/.test(segment) || /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(segment))) {
    fail('Invalid composition file path.');
  }
  return value;
}
function write(directory, relative, content) {
  const target = path.join(directory, relativePath(relative));
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, content, { flag: 'wx' });
}
function pointer(bytes) {
  return bytes.length < 1024 && bytes.subarray(0, 120).toString().startsWith('version https://git-lfs.github.com/spec/v1');
}
function copy(root, source, directory, target = source) {
  const file = confined(root, relativePath(source));
  if (fs.statSync(file).size < 1024 && pointer(fs.readFileSync(file))) fail('Missing Git LFS media: '+source);
  const destination = path.join(directory, relativePath(target));
  fs.mkdirSync(path.dirname(destination), {recursive:true});
  fs.copyFileSync(file, destination, fs.constants.COPYFILE_EXCL);
}
function installGsap(directory, subdir) {
  copy(upstream, gsapRoot+'/dist/gsap.min.js', directory, subdir+'/gsap.min.js');
  copy(upstream, gsapRoot+'/LICENSE.txt', directory, subdir+'/GSAP-LICENSE.txt');
}
function copyTree(root,relative,directory,target=relative) {
  const source=path.join(root,relativePath(relative));
  const stat=fs.lstatSync(source);
  if(stat.isSymbolicLink()) fail('Unexpected link in motion source: '+relative);
  if(!stat.isDirectory()){copy(root,relative,directory,target);return;}
  for(const child of fs.readdirSync(source)) copyTree(root,relative+'/'+child,directory,target+'/'+child);
}
function dimensions(html) {
  // A project may contain many nested timeline elements. Read the outer composition's own attributes.
  const text = html.replace(/<!--[\s\S]*?-->|<(script|style)\b[^>]*>[\s\S]*?<\/\1\s*>/gi,'');
  for (const match of text.matchAll(/<[a-z][\w:-]*(?:[^"'<>]|"[^"]*"|'[^']*')*>/gi)) {
    const attrs = new Map();
    for (const attr of match[0].matchAll(/\s(data-[\w-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi)) {
      attrs.set(attr[1].toLowerCase(), attr[2] ?? attr[3] ?? attr[4]);
    }
    if (!attrs.has('data-composition-id') || attrs.has('data-composition-src')) continue;
    const width=Number(attrs.get('data-width')), height=Number(attrs.get('data-height')), duration=Number(attrs.get('data-duration'));
    const fps=Number(attrs.get('data-fps') ?? 30);
    if (![width,height].every(v=>Number.isInteger(v)&&v>0) || !Number.isFinite(duration) || duration<=0 || !Number.isFinite(fps) || fps<=0) break;
    return {width,height,duration,fps};
  }
  fail('The outer HyperFrames composition needs data-composition-id, data-width, data-height and a positive data-duration.');
}

function templates() {
  const result = new Map();
  for (const entry of fs.readdirSync(registry,{withFileTypes:true})) {
    if (!entry.isDirectory()) continue;
    const root = path.join(registry,entry.name);
    const manifestFile = path.join(root,'registry-item.json');
    if (!fs.existsSync(manifestFile)) continue;
    const manifest = readJSON(manifestFile);
    if (manifest.type !== 'hyperframes:example' || !manifest.files.some(f=>f.target==='index.html')) continue;
    result.set(entry.name,{id:entry.name, name:manifest.title, source:'builtin', ...dimensions(fs.readFileSync(confined(root,'index.html'),'utf8'))});
  }
  for (const entry of fs.readdirSync(catalog,{withFileTypes:true})) {
    if (!entry.isDirectory()) continue;
    const root = path.join(catalog,entry.name);
    if (!fs.existsSync(path.join(root,'source','index.html'))) continue;
    const spec = readJSON(confined(root,'template.json'));
    if (!spec.entry?.files?.some(f=>f.path==='index.html')) continue;
    result.set(entry.name,{id:entry.name, name:spec.locales?.en?.original?.templateName || spec.entry.original?.templateName || entry.name,
      source:'catalog-candidate', ...dimensions(fs.readFileSync(confined(root,'source/index.html'),'utf8'))});
  }
  for (const entry of fs.readdirSync(showcases,{withFileTypes:true})) {
    if(!entry.isDirectory() || !fs.existsSync(path.join(showcases,entry.name,'index.html'))) continue;
    const id='component-'+entry.name;
    const name=entry.name.split('-').map(w=>w==='nyc'?'NYC':w[0].toUpperCase()+w.slice(1)).join(' ');
    result.set(id,{id,name,source:'component',...dimensions(fs.readFileSync(confined(showcases,entry.name+'/index.html'),'utf8'))});
  }
  for (const item of readJSON(confined(remixPack,'sources.json')).items) {
    const id='remix-'+item.id;
    result.set(id,{id,name:item.title,source:'remix',...dimensions(fs.readFileSync(confined(remixPack,'assets/'+item.id+'/index.html'),'utf8'))});
  }
  for (const [id,[dir,name]] of examples) {
    result.set(id,{id,name,source:id.startsWith('starter-')?'starter':'example',...dimensions(fs.readFileSync(confined(upstream,dir+'/index.html'),'utf8'))});
  }
  return result;
}
let cachedTemplates, registryVersion, registryPlans=new Map();
await reloadMotionSources();

// Promote full, seekable films with packaged dependencies. The native shader
// bundle implements hf-seek and waits for its WebGPU frame through waitUntil.
function registryPlan(item, installed) {
  if (item.type!=='hyperframes:block' || !installed?.complete) return;
  const primary=installed.files.find(f=>f.path===installed.primary && f.type==='hyperframes:composition');
  if (!primary || item.files.length!==installed.files.length || !installed.files.every((f,index)=>
    f.available && f.path===item.files[index].path && f.target===item.files[index].target)) return;
  const root=path.join(registryCache,relativePath(item.name));
  for (const f of installed.files) {
    const stat=fs.statSync(confined(root,relativePath(f.path)));
    if (!stat.isFile() || stat.size!==f.bytes || !f.bytes || !/^[0-9a-f]{64}$/.test(f.sha256)) return;
  }
  const raw=fs.readFileSync(confined(root,primary.path));
  if (createHash('sha256').update(raw).digest('hex')!==primary.sha256) return;
  const html=localize(raw.toString('utf8'));
  const executable=html.replace(/<!--[\s\S]*?-->/g,'');
  const shader=/<canvas\b[^>]*\bdata-shader\s*=/i.test(executable) && /\bdata-requires-webgpu\b/.test(executable)
    && /\bdata-no-timeline\b/.test(executable) && installed.files.some(f=>f.path==='lib/shaders.iife.js' && f.sha256===nativeShaderDigest);
  if (!/<html\b/i.test(executable) || (!shader && !/window\.__timelines\b/.test(executable))) return;
  // Permit namespace declarations while requiring every network-loaded input
  // (including URLs computed in script) to have a pinned local replacement.
  if (/(?:https?:)?\/\/(?!www\.w3\.org\/)[\w.-]+\.[a-z]{2,}(?:[/:?#]|(?=["']))/i.test(executable)) return;
  const targets=new Set(installed.files.map(f=>relativePath(f.target)));
  const aliases=new Map();
  for (const f of installed.files) {
    aliases.set(f.path,f.target);
    aliases.set(path.posix.relative(path.posix.dirname(primary.target),f.target),f.target);
    // Modules and inline code can refer to a directory prefix, for example a
    // Three.js import map mapping "three/addons/" to "./assets/addons/".
    if (f.target.endsWith('/'+f.path)) {
      for (let dir=path.posix.dirname(f.path);dir!=='.';dir=path.posix.dirname(dir)) {
        aliases.set(dir+'/',f.target.slice(0,-f.path.length)+dir+'/');
      }
    }
  }
  let working=html.replace(/(["'])([^\s"'<>\\]+)\1/g,(all,quote,ref)=>{
    const target=aliases.get(ref.replace(/^\.\//,''));
    return target && target!==ref.replace(/^\.\//,'') ? quote+'./'+target+quote : all;
  });
  // Studio normally instantiates a template-wrapped subcomposition. Promote a
  // sole body template to live markup when the registry scene is itself the film.
  working=working.replace(/(<body\b[^>]*>\s*)<template\b[^>]*>([\s\S]*)<\/template>(\s*<\/body>)/i,'$1$2$3');
  // Current Chromium's HTML-in-canvas API needs explicit drawable content.
  // Keep layoutsubtree as well for the older engines supported by these scenes.
  working=working.replace(/(<canvas\b[^>]*\blayoutsubtree\b[^>]*?)>(\s*)<([a-z][\w-]*)\b/gi,
    (all,canvas,gap,child)=>/\scontent\s*=/i.test(canvas)?all:canvas+' content="drawable">'+gap+'<'+child+' drawable');
  if(!shader) working=working.replace(/<head\b[^>]*>/i,'$&<script>window.__timelines = window.__timelines || {};</script>');
  const vendor=new Set();
  function localAsset(value) {
    if (/^(?:data:|#)/i.test(value)) return true;
    const ref=value.replace(/[?#].*$/,'').replace(/^\.\//,'');
    if (targets.has(ref)) return true;
    if (!ref.startsWith('vendor/')) return false;
    const file=confined(remixPack,relativePath(ref));
    if (!fs.statSync(file).isFile()) return false;
    vendor.add(ref.split('/')[1]);
    return true;
  }
  // Scan real HTML attributes, not composition-variable names such as
  // data-hf-bind-src="brandLogo". CSS may reference assets without any DOM tags.
  const markup=working.replace(/<!--[\s\S]*?-->|<(script|style)\b([^>]*)>[\s\S]*?<\/\1\s*>/gi,(_all,tag,attrs)=>tag?'<'+tag+attrs+'>':'');
  for (const tag of markup.matchAll(/<[a-z][\w:-]*(?:[^"'<>]|"[^"]*"|'[^']*')*>/gi)) {
    for (const ref of tag[0].matchAll(/\s(?:src|poster|data-composition-src|href)\s*=\s*(?:"([^"]+)"|'([^']+)')/gi)) {
      if (!localAsset(ref[1]??ref[2])) return;
    }
  }
  for (const ref of working.matchAll(/\burl\(\s*["']?([^"')\s]+)["']?\s*\)/gi)) {
    if (!localAsset(ref[1])) return;
  }
  for (const ref of working.matchAll(/\.\/vendor\/([\w.-]+)\//g)) vendor.add(ref[1]);
  const id='registry-'+item.name;
  return {item,installed,root,working,vendor,summary:{id,name:item.title,source:'registry-block',playback:shader?'webgpu':'gsap',...dimensions(working)}};
}

function packagedRegistry() {
  const stamp=fs.statSync(registryManifest,{throwIfNoEntry:false})?.mtimeMs;
  if (stamp===registryVersion) return registryPlans;
  const next=new Map();
  if (stamp!==undefined && localize) {
    const published=readJSON(confined(upstream,'library/components/registry/catalog.json'));
    const installed=readJSON(confined(registryCache,'manifest.json'));
    if (installed.revision===published.revision) {
      const rows=new Map(installed.items.map(row=>[row.name,row]));
      for (const item of published.items) {
        try {
          const plan=registryPlan(item,rows.get(item.name));
          if (plan) next.set(plan.summary.id,plan);
        } catch (e) {
          // A changed or incomplete block can still be consulted as a resource.
          if (!(e.status===400 || e.status===404 || e.code==='ENOENT' || e.message.startsWith('Unexpected font query:'))) throw e;
        }
      }
    }
  }
  registryPlans=next;
  registryVersion=stamp;
  return next;
}

export function listCompositionTemplates() {
  if(!fs.existsSync(registry)||!fs.existsSync(catalog))return [];
  cachedTemplates ??= templates();
  return [...cachedTemplates.values(),...Array.from(packagedRegistry().values(),p=>p.summary)].map(t=>({...t}));
}

function registryProject(directory,id) {
  const {item,installed,root,working,vendor}=packagedRegistry().get(id);
  for (const f of installed.files) {
    const bytes=fs.readFileSync(confined(root,relativePath(f.path)));
    if (bytes.length!==f.bytes || pointer(bytes) || createHash('sha256').update(bytes).digest('hex')!==f.sha256) {
      fail('Registry file failed integrity verification: '+f.path);
    }
    write(directory,f.target,bytes);
  }
  if (installed.upstreamOriginal) {
    const original=installed.upstreamOriginal,bytes=fs.readFileSync(confined(root,relativePath(original.path)));
    if (createHash('sha256').update(bytes).digest('hex')!==original.sha256) fail('Registry source failed integrity verification.');
    write(directory,'provenance/'+original.path,bytes);
  }
  for (const dependency of vendor) copyTree(remixPack,'vendor/'+dependency,directory);
  if (vendor.size) copy(remixPack,'vendor/NOTICE.md',directory);
  write(directory,'index.html',working);
  write(directory,'provenance/registry-item.json',JSON.stringify(item,null,2)+'\n');
  write(directory,'provenance/installed-files.json',JSON.stringify(installed,null,2)+'\n');
  copy(registryCache,'LICENSE',directory);
  copy(registryCache,'OPENMOTION-NOTICE.md',directory,'provenance/OpenMotion-registry.md');
  write(directory,'NOTICE.md','# '+item.title+'\n\n'+(item.author?'By '+item.author+'. ':'')+
    'From the HeyGen HyperFrames registry, distributed with OpenMotion. License: '+(item.license||'Apache-2.0')+
    '. Asset notices and vendor licenses accompany their files. Edit index.html to change this film. '+
    'The declared registry files retain their original bytes at their installed paths. Source URLs and hashes are in provenance/installed-files.json.\n');
}

function builtin(directory, id) {
  const root = path.join(registry,id);
  const manifest = readJSON(confined(root,'registry-item.json'));
  for (const f of manifest.files) copy(root,f.path,directory,f.target);
  copy(root,'registry-item.json',directory);
  if (id==='openmotion-welcome') {
    for (const [source,target] of welcomeAssets) copy(upstream,source,directory,target);
    installGsap(directory,'assets');
    copy(upstream,'LICENSE',directory);
  } else {
    copy(registry,'LICENSE',directory);
    copy(registry,'NOTICE.md',directory);
  }
}

async function materializeSceneSource(directory,template,signal) {
  if (template.source==='component') {
    const slug=template.id.slice('component-'.length);
    for (const name of fs.readdirSync(path.join(showcases,slug))) copyTree(showcases,slug+'/'+name,directory,name);
    copy(showcases,'LICENSE',directory);
    copy(showcases,'NOTICE.md',directory);
    return;
  }
  if (template.source==='remix') {
    const slug=template.id.slice('remix-'.length);
    const output=path.join(directory,'.materialized');
    await run(process.execPath,[confined(remixPack,'scripts/materialize.mjs'),slug,'remix',output],
      {cwd:remixPack,signal,windowsHide:true,timeout:120000});
    const reference=path.join(output,'reference.mp4');
    if(fs.existsSync(reference) && fs.statSync(reference).size<1024 && pointer(fs.readFileSync(reference))) {
      const url=readJSON(confined(remixPack,'sources.json')).items.find(item=>item.id===slug).preview.upstreamVideo;
      const guide=path.join(output,'MOTION_DESIGN.md');
      fs.writeFileSync(guide,fs.readFileSync(guide,'utf8').replaceAll('](reference.mp4)',']('+url+')'));
      fs.unlinkSync(reference);
    }
    for (const name of fs.readdirSync(output)) fs.renameSync(path.join(output,name),path.join(directory,name));
    fs.rmdirSync(output);
    return;
  }
  const [rel]=examples.get(template.id);
  const source=path.join(upstream,rel);
  copy(source,'index.html',directory);
  for(const name of ['assets','compositions','README.md','MOTION.md','MOTION.zh-CN.md','coast.jpg']) {
    if(fs.existsSync(path.join(source,name))) copyTree(source,name,directory);
  }
  installGsap(directory,'assets');
  copy(upstream,'LICENSE',directory);
  copy(upstream,'docs/readme/ASSETS.md',directory,'OpenMotion-ASSETS.md');
  write(directory,'NOTICE.md','# Source\n\nOpenMotion contributors. Source in the OpenMotion repository under '+rel+'. Original marks, reference media and third-party assets retain their rights. See OpenMotion-ASSETS.md and the included licenses.\n');
}

// Only files in the upstream editable-project manifest are executable inputs.
// CMS covers, reference videos and guidance previews have separate provenance.
async function catalogProject(directory,id,signal) {
  const root = path.join(catalog,id);
  const spec = readJSON(confined(root,'template.json'));
  for (const f of spec.entry.files) {
    signal?.throwIfAborted();
    const rel=relativePath(f.path);
    let bytes;
    if (fs.existsSync(path.join(root,'source',rel))) bytes=fs.readFileSync(confined(root,'source/'+rel));
    if (!bytes || pointer(bytes)) {
      // The URL and hash both come from this pinned, local project manifest.
      if (!/^[0-9a-f]{64}$/.test(f.sha256) || f.url!=='https://r.open-design.ai/files/'+f.sha256) fail('Missing template media: '+rel);
      const timeout=AbortSignal.timeout(60000);
      const response=await fetch(f.url,{redirect:'error',signal:signal?AbortSignal.any([signal,timeout]):timeout});
      if (!response.ok) fail('Could not download '+rel+' (HTTP '+response.status+').');
      bytes=Buffer.from(await response.arrayBuffer());
    }
    if (bytes.length!==f.bytes || createHash('sha256').update(bytes).digest('hex')!==f.sha256 || pointer(bytes)) fail('Template file failed integrity verification: '+rel);
    write(directory,rel,bytes);
  }
  copy(root,'template.json',directory,'provenance/template.json');
  copy(root,'TEMPLATE.md',directory,'provenance/TEMPLATE.md');
  if (fs.existsSync(path.join(root,'source','motion.md'))) copy(root,'source/motion.md',directory,'provenance/motion.md');
  copy(upstream,'LICENSE',directory,'provenance/OpenMotion-LICENSE.txt');
}
function checkedDirectory(parent, name, create) {
  const directory=path.join(parent,name);
  if (create && !fs.existsSync(directory)) {
    try {fs.mkdirSync(directory);} catch(e) {if(e.code!=='EEXIST')throw e;}
  }
  if (!fs.existsSync(directory)) return null;
  const stat=fs.lstatSync(directory);
  if (!stat.isDirectory() || stat.isSymbolicLink() || path.relative(parent,fs.realpathSync(directory))!==name) fail('Invalid OpenMotion workspace directory.');
  return directory;
}
export function motionWorkspaceDirectory(file) {
  const parent=path.dirname(projectFile(file));
  return checkedDirectory(parent,'OpenMotion',false) ?? path.join(parent,'OpenMotion');
}
function projects(file,create=false) {
  const target=motionWorkspaceDirectory(file);
  const workspace=checkedDirectory(path.dirname(target),path.basename(target),create);
  return workspace && checkedDirectory(workspace,'projects',create);
}
function studioProjects(root) {
  const workspace=path.dirname(root), rows=new Map();
  if(!fs.existsSync(path.join(workspace,'projects.json'))) return rows;
  const catalog=readJSON(confined(workspace,'projects.json'));
  if(!Array.isArray(catalog.projects)) fail('Invalid OpenMotion Studio project catalog.');
  for(const item of catalog.projects) {
    if(typeof item?.id!=='string' || !uuid.test(item.id)) continue;
    // A duplicate registration has no unambiguous identity. A null row is also
    // used for trash and invalid entries, so a stale local marker cannot revive one.
    const valid=!rows.has(item.id) && !Object.hasOwn(item,'trashedAt') && typeof item.title==='string' && item.title.trim();
    rows.set(item.id,valid?item:null);
  }
  return rows;
}
function composition(root,id,registered) {
  if (typeof id!=='string' || !uuid.test(id)) fail('Unknown motion composition.',404);
  if(registered===null) fail('Motion composition is unavailable or in the Studio trash.',404);
  const directory=checkedDirectory(root,id,false);
  if (!directory) fail('Unknown motion composition.',404);
  let metadata;
  if(fs.existsSync(path.join(directory,marker))) {
    metadata=readJSON(confined(directory,marker));
    if(metadata.id!==id || typeof metadata.name!=='string' || !metadata.name.trim() || !Number.isFinite(Date.parse(metadata.createdAt))) fail('Invalid composition metadata.');
  } else if(!registered) fail('Unregistered OpenMotion project.',404);
  if(!fs.lstatSync(path.join(directory,'index.html')).isFile()) fail('The OpenMotion project needs a regular index.html file.');
  const entry=confined(directory,'index.html');
  const created=new Date(registered?.createdAt);
  const createdAt=metadata?.createdAt ?? (Number.isFinite(created.valueOf()) ? created : fs.statSync(entry).birthtime).toISOString();
  return {id,name:registered?.title ?? metadata.name,templateId:registered?.templateId ?? metadata?.templateId ?? null,
    createdAt,directory,entry,...dimensions(fs.readFileSync(entry,'utf8'))};
}
export function getComposition(file,id) {
  const root=projects(file);
  if (!root) fail('Unknown motion composition.',404);
  return composition(root,id,studioProjects(root).get(id));
}
export function listCompositions(file) {
  const root=projects(file);
  if (!root) return [];
  const rows=[],registered=studioProjects(root);
  for (const item of fs.readdirSync(root,{withFileTypes:true})) {
    if (!item.isDirectory() || !uuid.test(item.name)) continue;
    try {rows.push(composition(root,item.name,registered.get(item.name)));}
    catch(e) {
      // Studio may be saving, trashing or creating an unfinished draft. Other
      // independent compositions must remain accessible during that transition.
      if (!(e instanceof SyntaxError || e.status===400 || e.status===404 || e.code==='ENOENT' || e.code==='ENOTDIR')) throw e;
    }
  }
  return rows.sort((a,b)=>b.createdAt.localeCompare(a.createdAt)||a.id.localeCompare(b.id));
}
export async function createComposition(file,{templateId,html,name,assets=[],signal}={}) {
  if ((templateId!==undefined)===(html!==undefined)) fail('Choose exactly one editable template or an HTML composition.');
  if (!Array.isArray(assets) || assets.some(src=>typeof src!=='string')) fail('Supply project asset paths as a list.');
  let template;
  if (templateId!==undefined) {
    template=listCompositionTemplates().find(t=>t.id===templateId);
    if (!template) fail('This item has no editable OpenMotion project. Use its guide to author an original composition.',404);
  } else {
    if (typeof html!=='string' || !html.trim()) fail('Supply a HyperFrames HTML document.');
    dimensions(html);
  }
  const title=name ?? template?.name ?? 'Motion composition';
  if (typeof title!=='string' || !title.trim() || title.length>250) fail('Supply a composition name of 1 to 250 characters.');
  const root=projects(file,true),id=randomUUID();
  const directory=fs.mkdtempSync(path.join(root,'.create-'));
  try {
    signal?.throwIfAborted();
    if (template?.source==='builtin') builtin(directory,template.id);
    else if (template?.source==='registry-block') registryProject(directory,template.id);
    else if (template?.source==='catalog-candidate') await catalogProject(directory,template.id,signal);
    else if (template) await materializeSceneSource(directory,template,signal);
    else {write(directory,'index.html',html);installGsap(directory,'vendor');}
    if (!fs.existsSync(path.join(directory,'hyperframes.json'))) write(directory,'hyperframes.json',JSON.stringify(nativeConfig,null,2)+'\n');
    for (const src of new Set(assets)) {
      const source=mediaPath(file,relativePath(src));
      const destination=path.join(directory,src);
      if (fs.existsSync(destination)) fail('A project asset would replace an existing template asset: '+src);
      if (fs.statSync(source).size<1024 && pointer(fs.readFileSync(source))) fail('Missing Git LFS media: '+src);
      fs.mkdirSync(path.dirname(destination),{recursive:true});
      fs.copyFileSync(source,destination,fs.constants.COPYFILE_EXCL);
    }
    const metadata={id,name:title.trim(),templateId:template?.id ?? null,createdAt:new Date().toISOString()};
    const geometry=dimensions(fs.readFileSync(path.join(directory,'index.html'),'utf8'));
    write(directory,marker,JSON.stringify(metadata,null,2)+'\n');
    signal?.throwIfAborted();
    const final=path.join(root,id);
    fs.renameSync(directory,final);
    return {...metadata,directory:final,entry:path.join(final,'index.html'),...geometry};
  } finally {
    // Only our private, unpublished staging directory is ever removed.
    if (fs.existsSync(directory)) fs.rmSync(directory,{recursive:true,force:true});
  }
}

