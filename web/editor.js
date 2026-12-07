import {installMotion} from './motion.js';
import {installWorkspace} from './workspace.js';
import {installEditSwarm} from './edit-swarm.js';
import {installClipDragging,readCaptions,writeCaptions} from './timeline-tools.js';
const swarm=installEditSwarm();
const $ = id => document.getElementById(id);
function element(tag, className, content) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (content !== undefined) node.textContent = content;
  return node;
}
function icon(name) {
  const ns='http://www.w3.org/2000/svg', svg=document.createElementNS(ns,'svg'), use=document.createElementNS(ns,'use');
  svg.setAttribute('aria-hidden','true'); use.setAttribute('href','#i-'+(name==='image'?'assets':name)); svg.append(use); return svg;
}
const mediaURL=src=>'/media/'+src.replaceAll('\\','/').split('/').map(encodeURIComponent).join('/')+
  (state?.projectId?'?project='+encodeURIComponent(state.projectId):'');
const clamp=(v,min,max)=>Math.max(min,Math.min(v,max));
const num=v=>Number.isFinite(Number(v))?Number(v):0;
function urlHere(path) {
  if(!path)return null;
  const url=new URL(path,location.href);return url.origin===location.origin?url.href:null;
}
let state, selected, time=0, playing=false, playFrom=0, started=0, animation, movie=null;
let assets=[], proposal, proposalRevision, busyAgent=false, busyExport=false, saving=false, dirty=false, toastTimer;
let targetClip=null, agentJob=null, visualReference=null;
let filter='all', search='', limit=30;
let tool='agent',zoom=1,snapping=true,draggingClip=false;
let audioContext;
const draftAudio=new Map();
const initialTime=new URLSearchParams(location.search).get('t')??new URLSearchParams(location.hash.split('?')[1]).get('t');
const clipBy=id=>state.project.clips.find(c=>c.id===id);
const active=c=>time+.000001>=c.start && time<c.start+c.duration;
function status(id,msg,error=false){$(id).textContent=msg;$(id).classList.toggle('error',error);}
function toast(msg,error=false){status('notice',msg,error);$('notice').hidden=false;clearTimeout(toastTimer);toastTimer=setTimeout(()=>$('notice').hidden=true,error?7500:3500);}
async function request(path,body){
  const id=state?.projectId||new URLSearchParams(location.search).get('project');
  const headers=id?{'X-Frame-X-Project':id}:{};
  const res=await fetch(path,body===undefined?{cache:'no-store',headers}:{method:'POST',headers:{...headers,'Content-Type':'application/json','X-Frame-X':'1'},body:JSON.stringify(body)});
  const data=await res.json().catch(()=>({}));
  if(!res.ok)throw new Error(typeof data.error==='string'?data.error:data.message||('Request failed ('+res.status+')'));
  return data;
}
function code(sec){
  const fps=state?.project.fps||30, n=Math.floor(sec*fps+.0001);
  return [Math.floor(n/fps/60),Math.floor(n/fps)%60,n%fps].map(v=>String(v).padStart(2,'0')).join(':');
}
function seek(at,persist=false){
  if(!state)return;
  time=clamp(num(at),0,state.project.duration);$('clock').textContent=code(time);
  $('timeline-scroll').style.setProperty('--progress',(time/state.project.duration*100)+'%');
  $('ruler').setAttribute('aria-valuenow',time);$('ruler').setAttribute('aria-valuetext',code(time));
  if(!movie)syncDraft();
  else if(!playing && $('program').readyState && Math.abs($('program').currentTime-time)>.009)$('program').currentTime=time;
  if(persist){const u=new URL(location.href);u.searchParams.set('t',String(Number(time.toFixed(6))));history.replaceState(null,'',u);}
  updateSplit();
  updateTarget();
}
function updateTarget(){
  if(!state)return;
  const clip=clipBy(targetClip);
  const label=(clip ? clip.name : 'Whole timeline')+' · '+code(time);
  if($('scope-name').textContent!==label)$('scope-name').textContent=label;
  $('clear-scope').hidden=!clip;
}
function selectForComment(c,focus=false){
  if(dirty && c.id!==selected && !confirm('Discard the unsaved clip changes?'))return;
  stop();
  if(!active(c))seek(c.start,true);
  const changed=c.id!==selected;
  selected=c.id;targetClip=c.id;
  if(changed)inspector();
  drawTimeline();updateTarget();
  if(focus){pane('agent');$('prompt').focus();}
  else document.querySelector('.block.selected')?.focus({preventScroll:true});
}
$('clear-scope').onclick=()=>{targetClip=null;updateTarget();$('prompt').focus();};
$('comment-clip').onclick=()=>{const c=clipBy(selected);if(c)selectForComment(c,true);};
function chooseLayer(){
  stop();
  const clips=state.project.clips.filter(active).sort((a,b)=>(b.track??0)-(a.track??0));
  if(clips.length===1){selectForComment(clips[0],true);return;}
  const list=$('layer-list');list.replaceChildren();
  if(!clips.length)list.append(element('p','status','There are no clips at the playhead.'));
  for(const c of clips){
    const b=element('button','secondary');b.append(icon(c.kind),document.createTextNode(c.name));
    b.onclick=()=>{$('layer-picker').close();selectForComment(c,true);};list.append(b);
  }
  $('layer-picker').showModal();
}
$('layers-close').onclick=()=>$('layer-picker').close();
$('stage').onclick=e=>{
  if(!state)return;
  const c=clipBy(e.target.closest('[data-id]')?.dataset.id);
  if(c)selectForComment(c,true);else chooseLayer();
};
function resizeStage(){
  if(!state)return;
  const p=state.project,mat=$('stage').parentElement, scale=Math.max(.0001,Math.min((mat.clientWidth-34)/p.width,(mat.clientHeight-34)/p.height));
  Object.assign($('stage').style,{width:p.width*scale+'px',height:p.height*scale+'px'});
  Object.assign($('draft').style,{width:p.width+'px',height:p.height+'px',transform:'scale('+scale+')',transformOrigin:'top left'});
}
new ResizeObserver(resizeStage).observe($('stage').parentElement);
function stop(){
  playing=false;cancelAnimationFrame(animation);$('program').pause();
  for(const el of $('draft').querySelectorAll('audio,video'))el.pause();
  $('play').replaceChildren(icon('play'));$('play').setAttribute('aria-label','Play');
}
async function togglePlay(){
  if(!state)return;
  if(playing){stop();seek(time,true);return;}
  if(time>=state.project.duration-.001)seek(0);
  playing=true;playFrom=time;started=performance.now();
  $('play').replaceChildren(icon('pause'));$('play').setAttribute('aria-label','Pause');
  if(movie){try{await $('program').play();}catch(err){stop();toast(err.message,true);return;}}
  else{await prepareDraftAudio();syncDraft();}
  function tick(){
    if(!playing)return;
    const at=movie?$('program').currentTime:playFrom+(performance.now()-started)/1000;
    if(at>=state.project.duration || (movie && $('program').ended)){stop();seek(state.project.duration,true);return;}
    seek(at);animation=requestAnimationFrame(tick);
  }
  tick();
}
$('program').addEventListener('ended',()=>{stop();seek(state.project.duration,true);});
$('program').addEventListener('loadedmetadata',()=>{if(movie)$('program').currentTime=time;});
$('program').addEventListener('error',()=>{
  if(!movie)return;
  movie=null;stop();$('program').hidden=true;buildDraft();$('draft').hidden=false;syncDraft();
  $('monitor-mode').textContent='Draft preview';toast('Showing the editable draft because the rendered preview could not load.',true);
});
async function prepareDraftAudio(){
  const elements=$('draft').querySelectorAll('audio');
  if(!elements.length||!globalThis.AudioContext)return;
  try{
    audioContext??=new AudioContext();
    if(audioContext.state==='suspended')await audioContext.resume();
    for(const el of elements){
      if(draftAudio.has(el))continue;
      const source=audioContext.createMediaElementSource(el),gain=audioContext.createGain();
      source.connect(gain).connect(audioContext.destination);draftAudio.set(el,{source,gain});el.volume=1;
    }
  }catch{ /* Native element volume remains available in browsers without Web Audio. */ }
}
function clearDraftAudio(){
  for(const {gain,source} of draftAudio.values()){source.disconnect();gain.disconnect();}
  draftAudio.clear();
}
function buildDraft(){
  clearDraftAudio();
  $('draft').replaceChildren();$('draft').style.background=state.project.background||'#000';
  const ordered=[...state.project.clips].sort((a,b)=>num(a.track)-num(b.track));
  for(const c of ordered){
    let el;
    if(c.kind==='text'){
      el=element('div','draft-text',c.text);
      Object.assign(el.style,{left:((c.x??.1)*100)+'%',top:((c.y??.65)*100)+'%',fontSize:(c.fontSize??64)+'px',color:c.color||'#ffffff',lineHeight:'1.15'});
      el.style.fontFamily=({display:'FramePlayfair,Georgia,serif',italic:'FramePlayfair,Georgia,serif',mono:'Consolas,monospace'})[c.font]||'Arial,sans-serif';
      el.style.fontStyle=c.font==='italic'?'italic':'normal';
      if(c.role==='caption')el.style.maxWidth=Math.max(1,state.project.width*(1-(c.x??.1)-.04))+'px';
    }else{
      el=element(c.kind==='image'?'img':c.kind);
      if(c.kind==='image')el.alt='';
      else{el.preload='metadata';el.playsInline=true;el.muted=c.kind==='video';el.addEventListener('loadedmetadata',()=>{if(!movie)syncDraft();});}
      if(c.src)el.src=mediaURL(c.src);
      if(c.effect==='grayscale'||c.effect==='invert')el.style.filter=c.effect+'(1)';
      if(c.effect==='flip-horizontal')el.style.scale='-1 1';
      if(c.effect==='flip-vertical')el.style.scale='1 -1';
    }
    el.dataset.id=c.id;el.hidden=true;$('draft').append(el);
  }
}
function syncDraft(){
  if(!state||movie)return;
  for(const el of $('draft').children){
    const c=clipBy(el.dataset.id),visible=active(c),t=clamp(time-c.start,0,c.duration);
    const fade=Math.min(c.fadeIn?t/c.fadeIn:1,c.fadeOut?(c.duration-t)/c.fadeOut:1,1);
    el.hidden=!visible||c.kind==='audio';
    if(visible){
      el.style.opacity=clamp(fade,0,1)*(c.opacity??1);
      if(c.kind==='image' && c.motion && c.motion!=='still')el.style.transform='scale('+(1+.08*(c.motion==='push-in'?t/c.duration:1-t/c.duration))+')';
    }
    if(!(el instanceof HTMLMediaElement))continue;
    if(!visible){el.pause();continue;}
    if(c.kind==='audio'){
      const gain=(c.volume??1)*fade,node=draftAudio.get(el);
      if(node)node.gain.gain.value=gain;else el.volume=clamp(gain,0,1);
    }
    const source=t+num(c.in);
    if(el.readyState && Math.abs(el.currentTime-source)>(playing?.22:.012))el.currentTime=source;
    if(playing && el.paused && !el.ended)el.play().catch(()=>{});
  }
}
function shots(){
  let section=$('shot-strip');
  if(!section){section=element('section','shot-strip');section.id='shot-strip';$('agent-pane').append(section);}
  section.replaceChildren();const visuals=state.project.clips.filter(c=>['image','video'].includes(c.kind));
  const used=new Set(),photos=[];
  for(const c of [...visuals.filter(c=>c.kind==='image'),...visuals.filter(c=>c.kind==='video')]){
    if(c.src&&!used.has(c.src)){used.add(c.src);photos.push(c);}
    if(photos.length===3)break;
  }
  section.hidden=!photos.length;if(!photos.length)return;
  const grid=element('div','shot-grid');section.append(element('h3','','Shots in this edit'),grid);
  for(const c of photos){
    const b=element('button','shot-card'),im=element(c.kind==='image'?'img':'video');im.setAttribute('aria-hidden','true');
    if(c.kind==='image'){im.alt='';im.loading='lazy';im.src=mediaURL(c.src);}
    else{im.muted=true;im.playsInline=true;im.preload='metadata';im.src=mediaURL(c.src)+'#t='+num(c.in);}
    b.append(im,element('span','',c.name||c.id));b.title='Jump to '+(c.name||c.id);b.onclick=()=>{
      selectForComment(c,true);
    };grid.append(b);
  }
}
function showProject(next,pick){
  if(!next?.project||!Array.isArray(next.project.clips))throw new Error('Invalid project response.');
  const showEdits=swarm.capture(state,next);
  const first=!state;
  if(state?.projectId!==next.projectId){targetClip=null;setReference(null);setZoom(1);}
  stop();state=next;const p=state.project;motion.bindProject();
  if(targetClip&&!clipBy(targetClip))targetClip=null;
  if(state.projectId){const u=new URL(location.href);u.searchParams.set('project',state.projectId);history.replaceState(null,'',u);}
  if(first)time=clamp(num(initialTime),0,p.duration);
  if(pick&&clipBy(pick))selected=pick;
  if(!selected||!clipBy(selected))selected=(p.clips.filter(c=>active(c)&&c.kind!=='audio').reverse().sort((a,b)=>num(b.track)-num(a.track))[0]||p.clips[0])?.id;
  $('project-name').textContent=p.name;document.title=p.name+' · Frame X';$('save-state').textContent='Saved locally';
  $('undo-edit').disabled=!next.canUndo;
  $('redo-edit').disabled=!next.canRedo;
  $('resolution').textContent=p.width+' × '+p.height+' · '+p.fps+' fps';$('total').textContent=code(p.duration);$('ruler').setAttribute('aria-valuemax',p.duration);
  const latest=urlHere(next.exportUrl);$('export-link').hidden=!latest;if(latest)$('export-link').href=latest;
  movie=urlHere(next.preview);$('program').hidden=!movie;$('draft').hidden=Boolean(movie);
  if(movie){clearDraftAudio();$('draft').replaceChildren();if($('program').getAttribute('src')!==movie)$('program').src=movie;}
  else{$('program').removeAttribute('src');$('program').load();buildDraft();}
  const examples=$('examples').querySelectorAll('button');
  examples[0].dataset.example='Add a title “ORX” for the first 2 seconds.';
  const music=p.clips.find(c=>c.kind==='audio');
  examples[1].dataset.example=music?'Cambia el volumen de “'+(music.name||music.id)+'” al 60 %.':'Agrega el título “ORX” durante 2 segundos.';
  examples[1].replaceChildren(document.createTextNode(music?'Bajar la música':'Añadir un título'),icon('arrow'));
  $('monitor-mode').textContent=movie?'':'Draft preview';drawTimeline();drawCaptions();shots();inspector();resizeStage();seek(time);
  showEdits?.();
}
// Timeline
function drawRuler(){
  if(!state)return;
  const p=state.project,ruler=$('ruler');ruler.replaceChildren();
  const count=Math.max(2,Math.floor((ruler.clientWidth||650)/75));
  const magnitude=10**Math.floor(Math.log10(p.duration/count));
  const step=Math.max(1/p.fps,[1,2,5,10].find(n=>n*magnitude>=p.duration/count)*magnitude);
  for(let i=0;i<p.duration-.000001;i+=step){const el=element('span','tick',Number(i.toFixed(3))+'s');el.style.left=(i/p.duration*100)+'%';ruler.append(el);}
}
new ResizeObserver(drawRuler).observe($('ruler'));
function drawTimeline(){
  const p=state.project,tracks=$('tracks'),pixelsPerSecond=$('ruler').clientWidth/p.duration;
  tracks.replaceChildren();drawRuler();
  $('clip-count').textContent=p.clips.length+(p.clips.length===1?' clip':' clips');
  const groups=new Map();
  for(const c of p.clips){const key=c.track??0;if(!groups.has(key))groups.set(key,[]);groups.get(key).push(c);}
  if(!groups.size){tracks.append(element('p','empty','Add media or a title to start the timeline.'));return;}
  const labels={video:'Picture',image:'Images',audio:'Audio',text:'Titles'};
  for(const [track,clips] of [...groups].sort((a,b)=>num(a[0])-num(b[0]))){
    const rows=[];
    for(const c of [...clips].sort((a,b)=>a.start-b.start)){
      const r=rows.find(row=>row.at(-1).start+row.at(-1).duration<=c.start+.000001);
      if(r)r.push(c);else rows.push([c]);
    }
    const first=clips[0],lane=element('div','lane'),label=element('div','lane-title kind-'+first.kind),rail=element('div','lane-rail');
    label.append(icon(first.kind),element('span','',clips.some(c=>c.kind==='video')?'Picture':labels[first.kind]));
    label.title='Track '+track;lane.dataset.track=track;rail.style.height=rows.length*43+'px';
    rail.addEventListener('pointerdown',e=>{if(e.target===rail)seekFrom(e,rail);});
    for(const [j,row] of rows.entries())for(const c of row){
      const b=element('button','block kind-'+c.kind+(c.id===selected?' selected':''));b.type='button';b.dataset.clip=c.id;
      Object.assign(b.style,{left:(100*c.start/p.duration)+'%',width:(100*c.duration/p.duration)+'%',top:(4+j*43)+'px'});
      b.title=(c.name||c.id)+' · '+c.start.toFixed(2)+'–'+(c.start+c.duration).toFixed(2)+' s';b.setAttribute('aria-label',b.title);b.setAttribute('aria-pressed',c.id===selected);
      if(c.kind==='image'){
        const strip=element('span','still-strip');strip.style.backgroundImage='url('+JSON.stringify(mediaURL(c.src))+')';b.append(strip);
      }else if((c.kind==='video'||c.kind==='audio')&&pixelsPerSecond*c.duration>=20){
        const strip=element('img','clip-strip');strip.alt='';strip.loading='lazy';strip.draggable=false;
        strip.src='/api/clip-preview?'+new URLSearchParams({id:c.id,project:state.projectId,src:c.src,in:c.in??0,duration:c.duration});
        strip.onerror=()=>strip.remove();b.append(strip);
      }
      const caption=element('span','clip-label');caption.append(icon(c.kind),document.createTextNode(c.name||c.text||c.id));b.append(caption);
      for(const side of ['left','right']){const handle=element('span','trim-edge');handle.dataset.trim=side;handle.title='Trim '+side+' edge';b.append(handle);}
      b.onclick=()=>selectForComment(c,tool==='agent');
      rail.append(b);
    }
    lane.append(label,rail);tracks.append(lane);
  }
}
function seekFrom(e,el){stop();const box=el.getBoundingClientRect();seek((e.clientX-box.left)/box.width*state.project.duration,true);}
function setZoom(value){
  zoom=clamp(value,1,32);
  $('timeline-content').style.width=(zoom*100)+'%';
  $('zoom-out').disabled=zoom===1;$('zoom-in').disabled=zoom===32;
  $('zoom-fit').textContent=zoom===1?'Fit':zoom+'×';
  if(state){
    drawTimeline();
    const scroll=$('timeline-scroll');
    scroll.scrollLeft=zoom===1?0:time/state.project.duration*$('ruler').clientWidth-scroll.clientWidth/2;
  }
}
$('zoom-out').onclick=()=>setZoom(zoom/2);$('zoom-in').onclick=()=>setZoom(zoom*2);$('zoom-fit').onclick=()=>setZoom(1);
$('snap-clips').onclick=()=>{snapping=!snapping;$('snap-clips').setAttribute('aria-pressed',snapping);};
installClipDragging($('tracks'),{
  context:id=>{
    if(!state||saving||busyAgent||busyExport)return;
    if(dirty){toast('Save the inspector changes before dragging a clip.');return;}
    const clip=clipBy(id);
    stop();draggingClip=true;
    return {clip,project:state.project,revision:state.revision,sourceDuration:assets.find(a=>a.src===clip.src)?.duration,
      targets:snapping?[time,...state.project.clips.filter(c=>c.id!==id).flatMap(c=>[c.start,c.start+c.duration])]:[]};
  },
  release:()=>{draggingClip=false;},
  commit:(id,changes,revision)=>saveOps([{op:'set',id,changes}],revision,id),
  notice:toast,
});
$('ruler').onpointerdown=e=>{if(!state)return;e.currentTarget.setPointerCapture(e.pointerId);seekFrom(e,$('ruler'));};
$('ruler').onpointermove=e=>{if($('ruler').hasPointerCapture(e.pointerId))seekFrom(e,$('ruler'));};
$('play').onclick=togglePlay;
function frameStep(d){if(state){stop();seek((Math.round(time*state.project.fps)+d)/state.project.fps,true);}}
$('prev').onclick=()=>frameStep(-1);$('next').onclick=()=>frameStep(1);
$('fullscreen').onclick=async()=>{try{if(document.fullscreenElement)await document.exitFullscreen();else await $('monitor').requestFullscreen();}catch(e){toast(e.message,true);}};
document.addEventListener('keydown',e=>{
  if(!state||e.altKey||document.querySelector('dialog[open]')||e.target.closest('input,textarea,select,[contenteditable]'))return;
  if(e.ctrlKey||e.metaKey){
    let button;
    if(e.key.toLowerCase()==='d'&&!e.shiftKey)button='duplicate-clip';
    if(e.key.toLowerCase()==='z')button=e.shiftKey?'redo-edit':'undo-edit';
    if(e.key.toLowerCase()==='y'&&!e.shiftKey)button='redo-edit';
    if(button){e.preventDefault();if(!e.repeat)$(button).click();}return;
  }
  if(e.key==='Delete'){e.preventDefault();if(!e.repeat)$('delete-clip').click();}
  if(e.code==='Space'&&!e.target.closest('button,a')){e.preventDefault();togglePlay();}
  if(['ArrowLeft','ArrowRight'].includes(e.key)){e.preventDefault();frameStep(e.key==='ArrowLeft'?-1:1);}
  if(e.key.toLowerCase()==='s'){e.preventDefault();$('split-clip').click();}
});
async function saveOps(ops,rev=state.revision,pick){
  if(saving)throw new Error('Another change is being saved.');
  saving=true;
  const finish=swarm.begin($('ruler'),ops[0]?.id);
  try{const updated=await request('/api/edit',{revision:rev,operations:ops});showProject(updated,pick);return updated;}
  finally{finish();saving=false;}
}
let fieldActivity=null,fieldTimer;
function endFieldActivity(){
  clearTimeout(fieldTimer);fieldActivity?.();fieldActivity=null;
}
function inspector(){
  endFieldActivity();
  const c=clipBy(selected), fields=$('fields');fields.replaceChildren();dirty=false;status('inspect-status','');
  updateSplit();
  $('duplicate-clip').disabled=!c;$('delete-clip').disabled=!c;
  const picture=c&&['image','video'].includes(c.kind);
  $('effect-target').textContent=picture?c.name:'Select an image or video clip on the timeline.';
  for(const b of $('effect-options').children){b.disabled=!picture;b.setAttribute('aria-pressed',Boolean(picture&&(c.effect||'none')===b.dataset.effect));}
  $('save-state').textContent='Saved locally';
  $('inspect-actions').hidden=!c;$('clip-name').textContent=c?.name||c?.id||'Select a clip';$('clip-kind').textContent=c?c.kind.toUpperCase():'';
  $('comment-clip').hidden=!c;
  $('kind-icon').replaceChildren(icon(c?.kind||'inspect'));if(!c)return;
  const grid=element('div','field-grid');fields.append(grid);
  function field(k,label,type,value,options={}){
    const wrap=element('label',options.wide?'full':''),input=element(type==='textarea'?'textarea':type==='select'?'select':'input');
    wrap.append(element('span','',label),input);input.name=k;
    if(type==='select'){for(const option of options.choices){const o=element('option','',option);o.value=option;input.append(o);}}
    else if(type!=='textarea')input.type=type;
    if(type==='number'){input.step=options.step??'any';if(options.min!==undefined)input.min=options.min;if(options.max!==undefined)input.max=options.max;}
    input.required=true;input.value=value;input.dataset.base=input.value;grid.append(wrap);
  }
  field('name','Clip name','text',c.name||c.id,{wide:true});
  if(c.kind==='text'){
    field('text','Caption or title','textarea',c.text??'',{wide:true});
    field('font','Typeface','select',c.font||'sans',{wide:true,choices:['sans','mono','display','italic']});
    field('fontSize','Size · px','number',c.fontSize??64,{min:8,max:600});field('color','Text color','color',c.color??'#ffffff');
    field('x','X position · 0–1','number',c.x??.1,{min:0,max:1});field('y','Y position · 0–1','number',c.y??.65,{min:0,max:1});
  }
  if(c.kind==='image')field('motion','Camera movement','select',c.motion||'still',{wide:true,choices:['still','push-in','pull-out']});
  if(c.kind!=='audio')field('opacity','Opacity · 0–1','number',c.opacity??1,{min:0,max:1,step:.01});
  grid.append(element('h3','','Timing'));
  field('start','Start · s','number',c.start,{min:0,max:state.project.duration});
  field('duration','Length · s','number',c.duration,{min:.001,max:state.project.duration});
  if(['audio','video'].includes(c.kind))field('in','Source in · s','number',c.in??0,{min:0});
  if(c.kind==='audio')field('volume','Volume · 0–2','number',c.volume??1,{min:0,max:2});
  field('fadeIn','Fade in · s','number',c.fadeIn??0,{min:0});field('fadeOut','Fade out · s','number',c.fadeOut??0,{min:0});
  field('track','Track','number',c.track??0,{min:0,step:1});
  $('save').disabled=true;
}
$('inspector').oninput=e=>{
  dirty=true;$('save').disabled=false;$('save-state').textContent='Unsaved changes';
  fieldActivity??=swarm.begin(e.target,selected);
  clearTimeout(fieldTimer);fieldTimer=setTimeout(endFieldActivity,850);
};
async function persistInspector(){
  if(!dirty||!selected)return true;
  if(saving||!$('inspector').reportValidity())return false;
  const changes={};
  for(const input of $('fields').querySelectorAll('[name]'))if(input.value!==input.dataset.base)changes[input.name]=input.type==='number'?Number(input.value):input.value;
  if(!Object.keys(changes).length){dirty=false;$('save').disabled=true;$('save-state').textContent='Saved locally';return true;}
  try{await saveOps([{op:'set',id:selected,changes}]);toast('Clip updated.');return true;}
  catch(err){status('inspect-status',err.message,true);return false;}
}
$('inspector').onsubmit=async e=>{e.preventDefault();await persistInspector();};
$('remove').onclick=async()=>{
  const c=clipBy(selected);if(!c||!confirm('Remove “'+(c.name||c.id)+'” from the timeline?'))return;
  try{await saveOps([{op:'remove',id:c.id}]);toast('Clip removed.');}catch(e){status('inspect-status',e.message,true);}
};
function pane(which){
  const previous=tool;tool=which;
  for(const key of ['agent','assets','sounds','text','captions','effects']){
    $(key+'-tab').setAttribute('aria-pressed',key===which);
    if(key!=='sounds')$(key+'-pane').hidden=key!==(which==='sounds'?'assets':which);
  }
  if(which==='sounds'||(which==='assets'&&previous==='sounds')){
    filter=which==='sounds'?'audio':'all';limit=30;
    $('media-filter').value=filter;drawAssets();
  }
  $('media-filter').hidden=which==='sounds';
  $('assets-pane').querySelector('h2').textContent=which==='sounds'?'Sounds':'Project media';
}
for(const key of ['agent','assets','sounds','text','captions','effects'])$(key+'-tab').onclick=()=>pane(key);
for(const b of $('effect-options').children)b.onclick=async()=>{
  if(!(await persistInspector()))return;
  const c=clipBy(selected);if(!c||(c.effect||'none')===b.dataset.effect)return;
  try{await saveOps([{op:'set',id:c.id,changes:{effect:b.dataset.effect}}]);}catch(e){toast(e.message,true);}
};
$('add-media').onclick=()=>{pane('assets');$('assets-tab').focus();};
function createClip(kind,name,at){
  const p=state.project;
  const start=at===undefined?(time>=p.duration-1/p.fps?0:Math.round(time*p.fps)/p.fps):clamp(Math.round(at*p.fps)/p.fps,0,p.duration-1/p.fps);
  const used=p.clips.filter(c=>(c.kind===kind||(kind==='image'&&c.kind==='video')||(kind==='video'&&c.kind==='image'))).map(c=>num(c.track));
  const track=used.length?Math.max(...used):Math.max(-1,...p.clips.map(c=>num(c.track)))+1;
  return {id:kind+'-'+crypto.randomUUID().slice(0,8),kind,name,start,duration:Math.min(3,p.duration-start),track};
}
async function addTitle(style){
  if(!state||!(await persistInspector()))return;
  const presets={title:['Title','display',.42,.09],subtitle:['Subtitle','sans',.72,.055],lower:['Lower third','mono',.82,.045]};
  const [name,font,y,size]=presets[style];
  const c={...createClip('text',name),text:name,x:.08,y,font,fontSize:clamp(Math.round(Math.min(state.project.width,state.project.height)*size),8,600),color:'#ffffff'};
  try{await saveOps([{op:'add',clip:c}],state.revision,c.id);seek(c.start,true);$('fields').querySelector('textarea')?.focus();}catch(e){toast(e.message,true);}
}
$('add-title').onclick=()=>addTitle('title');
document.querySelectorAll('[data-title-style]').forEach(b=>b.onclick=()=>addTitle(b.dataset.titleStyle));
function captionClips(){
  return state.project.clips.filter(c=>c.role==='caption').sort((a,b)=>a.start-b.start);
}
function drawCaptions(){
  const clips=captionClips(),list=$('caption-list');list.replaceChildren();$('caption-export').disabled=!clips.length;
  for(const clip of clips){
    const button=element('button');button.append(element('small','',code(clip.start)+' – '+code(clip.start+clip.duration)),element('span','',clip.text));
    button.onclick=()=>{selectForComment(clip,false);if(selected===clip.id)seek(clip.start,true);};
    list.append(button);
  }
}
$('caption-import').onclick=()=>$('caption-file').click();
$('caption-file').onchange=async e=>{
  const input=e.currentTarget,file=input.files[0];
  if(!file||!state)return;
  try{
    if(!(await persistInspector()))return;
    const current=state;
    if(file.size>2_000_000)throw Error('Choose an SRT file under 2 MB.');
    const cues=readCaptions(await file.text());
    if(state!==current)throw Error('The project changed. Import the captions again.');
    if(cues.length+current.project.clips.length>4000)throw Error('These cues exceed the 4,000 clip limit.');
    const p=current.project, track=Math.min(1024,Math.max(-1,...p.clips.map(c=>c.track??0))+1);
    const ops=cues.map((cue,i)=>({op:'add',clip:{...cue,id:'caption-'+crypto.randomUUID(),kind:'text',role:'caption',name:'Caption '+(i+1),
      track,x:.06,y:.8,fontSize:clamp(Math.round(Math.min(p.width,p.height)*.05),8,600),color:'#ffffff'}}));
    const end=Math.max(...cues.map(c=>c.start+c.duration));
    if(end>p.duration)ops.unshift({op:'project',changes:{duration:Number(end.toFixed(6))}});
    const first=ops.find(op=>op.op==='add').clip;
    await saveOps(ops,current.revision,first.id);seek(first.start,true);
    status('caption-status',cues.length+' caption'+(cues.length===1?'':'s')+' imported.');
  }catch(err){status('caption-status',err.message,true);}finally{input.value='';}
};
$('caption-export').onclick=async()=>{
  if(!(await persistInspector()))return;
  const url=URL.createObjectURL(new Blob([writeCaptions(captionClips())],{type:'application/x-subrip;charset=utf-8'}));
  const link=element('a');link.href=url;link.download=state.project.name+'.srt';link.click();
  setTimeout(()=>URL.revokeObjectURL(url),30000);
};
// Media library
function libraryControls(){
  const controls=element('div','library-controls'),query=element('input'),cat=element('select');
  query.type='search';query.placeholder='Search media…';query.setAttribute('aria-label','Search media');
  cat.id='media-filter';cat.setAttribute('aria-label','Filter media');
  for(const [value,label] of [['all','All media'],['project','Project files'],['library','Offline library'],['image','Images'],['video','Footage'],['audio','Audio']]){
    const opt=element('option','',label);opt.value=value;cat.append(opt);
  }
  controls.append(query,cat);$('asset-list').before(controls);
  query.oninput=()=>{search=query.value.trim().toLocaleLowerCase();limit=30;drawAssets();};
  cat.onchange=()=>{filter=cat.value;limit=30;drawAssets();};
}
function drawAssets(){
  const list=$('asset-list');list.replaceChildren();
  const matches=assets.filter(a=>{
    const lib=a.source==='library'||a.src.startsWith('assets/library/');
    return (filter==='all'||(filter==='library'&&lib)||(filter==='project'&&!lib)||filter===a.kind)
      && (!search||[a.name,a.src,a.category].some(v=>String(v||'').toLocaleLowerCase().includes(search)));
  });
  list.append(element('div','asset-counter',matches.length+' items'));
  for(const a of matches.slice(0,limit)){
    const row=element('div','asset'),thumb=element('button','asset-preview');thumb.type='button';thumb.title='Preview '+a.name;thumb.setAttribute('aria-label',thumb.title);thumb.onclick=()=>previewAsset(a);
    row.draggable=true;row.ondragstart=e=>{
      e.dataTransfer.setData('application/x-frame-x-asset',JSON.stringify({projectId:state.projectId,src:a.src}));e.dataTransfer.effectAllowed='copy';
    };
    if(a.kind==='image'){const img=element('img');img.loading='lazy';img.alt='';img.src=mediaURL(a.src);thumb.append(img);}else thumb.append(icon(a.kind));
    row.append(thumb);
    const details=element('div','asset-info'),name=element('div','asset-name',a.name||a.src);name.title=a.src;
    details.append(name,element('div','asset-kind',a.category||a.kind));row.append(details);
    const add=element('button','icon-button');add.setAttribute('aria-label','Add '+(a.name||a.src)+' to timeline');add.title='Add at playhead';add.append(icon('plus'));
    add.onclick=async()=>{
      add.disabled=true;
      try{await placeAsset(a);}catch(e){status('asset-note',e.message,true);}finally{add.disabled=false;}
    };
    row.append(add);list.append(row);
  }
  if(matches.length>limit){const more=element('button','secondary','Show more');more.onclick=()=>{limit+=30;drawAssets();};list.append(more);}
  if(!matches.length)list.append(element('p','empty',search?'No matching media.':'No media in this view.'));
}
async function placeAsset(a,at,track){
  if(!(await persistInspector()))return;
  const current=state,c={...createClip(a.kind,a.name||a.src,at),src:a.src};
  if(track!==undefined)c.track=track;
  if(['video','audio'].includes(a.kind)){
    const available=Number(a.duration)||await mediaDuration(a);
    if(available>0)c.duration=Math.min(c.duration,available);
  }
  if(current!==state)throw Error('The timeline changed. Place the clip again.');
  await saveOps([{op:'add',clip:c}],current.revision,c.id);seek(c.start,true);toast('Media added to timeline.');
}
const dropArea=$('timeline-scroll');
dropArea.ondragover=e=>{
  if(!e.dataTransfer.types.includes('application/x-frame-x-asset'))return;
  e.preventDefault();e.dataTransfer.dropEffect='copy';dropArea.classList.add('receiving');
};
dropArea.ondragleave=e=>{if(!dropArea.contains(e.relatedTarget))dropArea.classList.remove('receiving');};
dropArea.ondrop=async e=>{
  dropArea.classList.remove('receiving');
  const payload=e.dataTransfer.getData('application/x-frame-x-asset');if(!payload)return;
  e.preventDefault();
  try{
    const {projectId,src}=JSON.parse(payload),asset=assets.find(a=>a.src===src);
    if(!asset||projectId!==state.projectId)throw Error('Choose media from the active project.');
    const rail=$('ruler').getBoundingClientRect(),track=e.target.closest('.lane')?.dataset.track;
    const secondsPerPixel=state.project.duration/rail.width,pointerTime=(e.clientX-rail.left)*secondsPerPixel;
    let at=pointerTime,nearest=7*secondsPerPixel;
    if(snapping)for(const edge of [time,...state.project.clips.flatMap(c=>[c.start,c.start+c.duration])]){
      const distance=Math.abs(edge-pointerTime);if(distance<=nearest){at=edge;nearest=distance;}
    }
    await placeAsset(asset,at,track===undefined?undefined:Number(track));
  }catch(error){toast(error.message,true);}
};
function previewAsset(a){
  const dialog=$('audition'),surface=$('audition-content');surface.replaceChildren();
  $('audition-name').textContent=a.name||a.src;
  let use=$('use-reference');
  if(!use){use=element('button','secondary','Use as visual reference');use.id='use-reference';surface.before(use);}
  use.hidden=!['video','image'].includes(a.kind);
  use.onclick=()=>{setReference(a);dialog.close();pane('agent');$('prompt').focus();};
  let inspect=$('inspect-reference');
  if(!inspect){inspect=element('button','secondary','Inspect frames');inspect.id='inspect-reference';surface.before(inspect);}
  inspect.hidden=use.hidden;inspect.onclick=()=>workspace.sheet(a.src);
  const el=element(a.kind==='image'?'img':a.kind);
  if(a.kind==='image')el.alt=a.name||'';else{el.controls=true;el.playsInline=true;el.preload='metadata';}
  el.src=mediaURL(a.src);surface.append(el);stop();dialog.showModal();$('close-audition').focus();
}
$('close-audition').onclick=()=>$('audition').close();
function setReference(a){
  visualReference=a?.src||null;
  const chip=$('visual-reference');chip.hidden=!a;chip.textContent=a?'Reference · '+a.name+' ×':'';
}
$('visual-reference').onclick=()=>setReference(null);
$('audition').onclose=()=>{$('audition-content').replaceChildren();};
function mediaDuration(a){
  return new Promise(resolve=>{
    const el=element(a.kind),done=v=>{clearTimeout(timeout);el.onloadedmetadata=null;el.onerror=null;el.removeAttribute('src');el.load();resolve(v);};
    const timeout=setTimeout(()=>done(null),4000);el.preload='metadata';el.onloadedmetadata=()=>done(el.duration);el.onerror=()=>done(null);el.src=mediaURL(a.src);
  });
}
async function refreshAssets(){const data=await request('/api/assets');assets=data.assets||[];drawAssets();}
$('import').onclick=()=>$('file').click();
async function importFiles(files){
  if(!files.length||$('import').disabled)return;
  $('import').disabled=true;
  const projectAtStart=state.projectId,revAtStart=state.revision;
  try{
    for(const f of files){
      status('asset-note','Importing '+f.name+'…');
      const headers={'X-Frame-X':'1','X-Frame-X-Revision':String(revAtStart),'Content-Type':'application/octet-stream'};
      if(projectAtStart)headers['X-Frame-X-Project']=projectAtStart;
      const res=await fetch('/api/import?name='+encodeURIComponent(f.name),{method:'POST',headers,body:f});
      if(!res.ok){const data=await res.json().catch(()=>({}));throw new Error(data.error||'Import failed.');}
    }
    await refreshAssets();status('asset-note',files.length+' file'+(files.length===1?'':'s')+' imported.');
  }catch(e){status('asset-note',e.message,true);}finally{$('import').disabled=false;$('file').value='';}
}
$('file').onchange=()=>importFiles([...$('file').files]);
document.addEventListener('dragover',e=>{
  if(e.dataTransfer.types.includes('Files')){e.preventDefault();e.dataTransfer.dropEffect='copy';}
});
document.addEventListener('drop',e=>{
  if(!e.dataTransfer.types.includes('Files'))return;
  e.preventDefault();pane('assets');importFiles([...e.dataTransfer.files]);
});
async function job(id,onProgress){
  let retries=0;
  for(;;){
    await new Promise(r=>setTimeout(r,650));
    let result;
    try{result=await request('/api/jobs/'+encodeURIComponent(id));retries=0;}catch(e){if(++retries>=4)throw e;continue;}
    if(result.status==='error')throw new Error(result.message||'The job failed.');
    if(result.status==='done')return result;
    onProgress(result.message||'',result);
  }
}
function editDescription(op){
  if(op.op==='set')return 'Update '+(clipBy(op.id)?.name||op.id)+' · '+Object.entries(op.changes||{}).map(([key,val])=>key+' → '+String(val)).join(', ');
  if(op.op==='add')return 'Add '+(op.clip?.name||op.clip?.text||op.clip?.id||'clip')+' at '+(op.clip?.start??0)+' s';
  if(op.op==='remove')return 'Remove '+(clipBy(op.id)?.name||op.id);
  return JSON.stringify(op);
}
function clearProposal(){proposal=null;proposalRevision=null;$('proposal').hidden=true;$('examples').hidden=false;}
$('discard').onclick=()=>{clearProposal();status('agent-status','');};
$('apply-proposal').onclick=async()=>{
  if(!proposal)return;$('apply-proposal').disabled=true;
  if(dirty){status('agent-status','Save the clip changes and request a fresh proposal, or discard the clip changes first.');$('apply-proposal').disabled=false;return;}
  try{const exportAfter=proposal.exportMP4;if(proposal.operations.length)await saveOps(proposal.operations,proposalRevision);
    else if((await request('/api/revision')).revision!==proposalRevision)throw Error('Timeline changed. Request a fresh preview.');
    clearProposal();status('agent-status','Edits applied to the timeline.');if(exportAfter)$('export').click();else toast('Edits applied.');}
  catch(err){status('agent-status',err.message,true);}finally{$('apply-proposal').disabled=false;}
};
$('prompt-form').onsubmit=async e=>{
  e.preventDefault();const prompt=$('prompt').value.trim();if(!prompt||!state||busyAgent)return;
  if(!(await persistInspector())||busyAgent)return;
  stop();clearProposal();const rev=state.revision;
  const context={clipId:targetClip,playhead:time}, provider=$('provider').value, apply=$('auto-apply').checked;
  const exportMP4=e.submitter?.id==='produce';
  setAgentBusy(true);status('agent-status','Preparing edit…');
  try{
    const {id}=await request('/api/agent',{revision:rev,prompt,context,provider,apply,exportMP4,resources:motion.ids(),reference:visualReference});
    await watchAgent(id,prompt,{apply,clipId:context.clipId});
  }catch(err){status('agent-status',err.message,true);}finally{setAgentBusy(false);}
};
function setAgentBusy(on){
  busyAgent=on;$('ask').disabled=on;$('produce').disabled=on;$('provider').disabled=on;$('auto-apply').disabled=on;
  $('inspector').inert=on;
  if(!on){
    agentJob=null;workspace.setTicket(null);$('bot-link').hidden=true;$('cancel-agent').hidden=true;
    sessionStorage.removeItem('framex-job-'+state.projectId);
  }
}
async function watchAgent(id,prompt,activity){
    agentJob=id;sessionStorage.setItem('framex-job-'+state.projectId,JSON.stringify({id,prompt,activity}));
    $('cancel-agent').hidden=false;
    const finish=activity?.apply?swarm.begin($('ruler'),activity.clipId):()=>{};
    const result=await job(id,(msg,j)=>{
      status('agent-status',msg||'Preparing edit…');
      if(j.botTicket)workspace.setTicket(j.botTicket);
      if(j.botLink?.startsWith('grokbot://app/v1/prompt?')){
        $('bot-link').href=j.botLink;$('bot-link').hidden=false;
      }
    }).finally(finish);
    if(result.applied||result.export){
      showProject(await request('/api/project'));await refreshAssets();
      if($('prompt').value.trim()===prompt)$('prompt').value='';
      status('agent-status',(result.export?'MP4 ready · ':'Applied · ')+result.proposal.summary);return;
    }
    if(!result.proposal?.operations?.length&&!result.proposal?.exportMP4){status('agent-status',result.proposal?.summary||result.message||'No edits proposed.');return;}
    proposal=result.proposal;proposalRevision=result.revision;$('proposal-summary').textContent=proposal.summary||'';
    $('apply-proposal').textContent=proposal.exportMP4?'Apply and export MP4':'Apply edits';
    $('proposal-ops').replaceChildren(...proposal.operations.map(op=>element('li','',editDescription(op))));
    $('proposal').hidden=false;$('examples').hidden=true;
    const provider=result.provider||proposal.provider;
    status('agent-status',provider==='offline-rules'?'Prepared by the offline command interpreter.':provider==='codex-local'?'Local Codex · '+(proposal.model||'on-device model'):provider?'Edit provider · '+provider:'Ready for review.');
}
$('cancel-agent').onclick=async()=>{if(agentJob)try{await request('/api/cancel',{id:agentJob});}catch(e){status('agent-status',e.message,true);}};
$('prompt').onkeydown=e=>{if((e.ctrlKey||e.metaKey)&&e.key==='Enter'){e.preventDefault();$('prompt-form').requestSubmit();}};
for(const b of document.querySelectorAll('[data-example]'))b.onclick=()=>{$('prompt').value=b.dataset.example;$('prompt').focus();};
$('export').onclick=async()=>{
  if(!state||busyExport)return;
  if(!(await persistInspector()))return;
  busyExport=true;const button=$('export'),label=button.querySelector('span');button.disabled=true;label.textContent='Exporting…';
  try{
    const {id}=await request('/api/render',{revision:state.revision});
    await job(id,msg=>{button.title=msg||'Rendering MP4';});
    const updated=await request('/api/project');
    if(dirty){const latest=urlHere(updated.exportUrl);if(latest){$('export-link').href=latest;$('export-link').hidden=false;}}
    else showProject(updated,selected);
    toast('MP4 ready. Open it beside Export MP4.');
  }catch(e){toast(e.message,true);}finally{busyExport=false;button.disabled=false;button.title='Export current revision';label.textContent='Export MP4';}
};
function splitPoint(){
  const c=state&&clipBy(selected);
  if(!c)return {reason:'Select a clip to split.'};
  if(c.kind==='image'&&c.motion&&c.motion!=='still')return {reason:'Split a still image to keep its framing consistent.'};
  const fps=state.project.fps,frame=1/fps,at=Math.round(time*fps)/fps;
  const left=at-c.start,right=c.duration-left;
  if(Math.min(left,right)<frame-.000001)return {reason:'Place the playhead at least one frame inside both ends of the selected clip.'};
  if(left+.000001<(c.fadeIn||0)||right+.000001<(c.fadeOut||0))return {reason:'Place the split after the fade-in and before the fade-out.'};
  if(c.kind!=='audio'){
    const later=state.project.clips.slice(state.project.clips.indexOf(c)+1);
    if(later.some(other=>other.kind!=='audio'&&(other.track??0)===(c.track??0)&&other.start<c.start+c.duration&&other.start+other.duration>at)){
      return {reason:'A later picture overlaps this clip on the same track. Split outside that overlap to preserve layer order.'};
    }
  }
  return {c,at,left,right};
}
function updateSplit(){
  const b=$('split-clip');if(!b)return;
  const {reason}=splitPoint();b.disabled=!!reason;b.title=reason||'Split selected clip at playhead (S)';
}
async function splitAtPlayhead(){
  stop();if(!(await persistInspector()))return;
  const {c,at,left,right,reason}=splitPoint();if(reason){toast(reason);return;}
  const round=n=>Number(n.toFixed(6));
  const second={...c,id:copyId(c),name:c.name.slice(0,196)+' (2)',start:round(at),duration:round(right),fadeIn:0};
  if(c.kind==='video'||c.kind==='audio')second.in=round((c.in??0)+left);
  try{
    await saveOps([{op:'set',id:c.id,changes:{duration:round(left),fadeOut:0}},{op:'add',clip:second}],state.revision,second.id);
    seek(at,true);toast('Clip split at '+code(at)+'.');
  }catch(err){toast(err.message,true);}
}
function copyId(c){return (c.role||c.kind)+'-'+crypto.randomUUID();}
$('duplicate-clip').onclick=async()=>{
  if(!state||saving||!(await persistInspector()))return;
  const c=clipBy(selected);if(!c)return;
  const copy={...c,id:copyId(c),name:c.name.slice(0,193)+' (copy)',start:Number((c.start+c.duration).toFixed(6))};
  const ops=[],end=Number((copy.start+copy.duration).toFixed(6));
  if(end>state.project.duration)ops.push({op:'project',changes:{duration:end}});
  ops.push({op:'add',clip:copy});
  try{await saveOps(ops,state.revision,copy.id);seek(copy.start,true);toast('Clip duplicated.');}catch(e){toast(e.message,true);}
};
$('delete-clip').onclick=()=>$('remove').click();
function installProjectActions(){
  const layers=element('button','secondary','Select clip');layers.title='Choose a clip under the playhead';layers.onclick=chooseLayer;
  $('fullscreen').before(layers);
  $('split-clip').onclick=splitAtPlayhead;
  for(const [action,shortcut] of [['undo','Ctrl+Z'],['redo','Ctrl+Shift+Z']]){
    const button=element('button','icon-button');button.id=action+'-edit';button.disabled=true;
    button.title=(action==='undo'?'Undo':'Redo')+' edit ('+shortcut+')';button.setAttribute('aria-label',button.title);
    button.append(icon('undo'));$('export-link').before(button);
    button.onclick=async()=>{
      if(!state||saving)return;
      if(dirty&&!confirm('Discard the unsaved inspector changes and '+action+'?'))return;
      saving=true;button.disabled=true;
      try{showProject(await request('/api/'+action,{revision:state.revision}));clearProposal();toast(action==='undo'?'Last edit undone.':'Edit reapplied.');}
      catch(e){button.disabled=false;toast(e.message,true);}finally{saving=false;}
    };
  }
  const settings=element('button','icon-button');settings.id='project-settings';settings.title='Project settings';settings.setAttribute('aria-label',settings.title);
  settings.append(icon('project'));document.querySelector('.right .bar').append(settings);
  settings.onclick=()=>openSettings('edit');
}
function openSettings(mode){
  if(!state)return;
  const dialog=$('project-options'),form=$('settings-form'), p=state.project;
  const fresh=mode==='new';$('settings-title').textContent=fresh?'New project':'Project settings';$('settings-save').textContent=fresh?'Create project':'Save settings';
  form.dataset.mode=mode;
  $('new-project-folder').hidden=!fresh;form.elements.folder.disabled=!fresh;form.elements.folder.value='';
  for(const [key,defaultValue] of Object.entries({name:'',width:1080,height:1920,fps:30,duration:15})){
    form.elements.namedItem(key).value=fresh?defaultValue:p[key];
  }
  status('settings-status','');dialog.showModal();form.elements.namedItem('name').focus();
}
$('settings-close').onclick=()=>$('project-options').close();
$('project-options').onclose=()=>{if($('settings-form').dataset.mode==='new')refreshProjects().catch(()=>{});};
$('settings-form').onsubmit=async e=>{
  e.preventDefault();const form=e.currentTarget;const values=Object.fromEntries(new FormData(form));
  for(const k of ['width','height','fps','duration'])values[k]=Number(values[k]);
  try{
    if(form.dataset.mode==='new'){
      await switchProject(await request('/api/new',values));
    }else{
      if(!(await persistInspector()))return;
      const changes=Object.fromEntries(Object.entries(values).filter(([k,v])=>v!==state.project[k]));
      if(Object.keys(changes).length){await saveOps([{op:'project',changes}]);await refreshProjects();toast('Project settings updated.');}
    }
    $('project-options').close();
  }catch(err){status('settings-status',err.message,true);}
};

async function switchProject(sheet){
  stop();time=0;selected=null;clearProposal();status('agent-status','');status('inspect-status','');$('prompt').value='';
  showProject(sheet);seek(0,true);await Promise.all([refreshProjects(),refreshAssets()]);
}
function projectPicker(){
  const wrap=$('project-name').parentElement;
  const select=element('select','project-picker');select.id='project-picker';select.setAttribute('aria-label','Open a Frame X project');wrap.append(select);
  select.onchange=async()=>{
    const wanted=select.value;
    if(busyAgent||busyExport||saving||$('import').disabled){toast('Wait for the current job before switching projects.');await refreshProjects();return;}
    if((dirty||proposal)&&!confirm('Switch projects and discard the pending edits?')){await refreshProjects();return;}
    try{
      let sheet;
      if(wanted==='__new_project__'){
        openSettings('new');return;
      }else if(wanted==='__open_project__'){
        select.value=state.projectId;workspace.chooseProject();return;
      }else sheet=await request('/api/open',{id:wanted});
      await switchProject(sheet);
    }catch(e){toast(e.message,true);await refreshProjects();}
  };
}
async function refreshProjects(){
  const data=await request('/api/projects'),select=$('project-picker');select.replaceChildren();
  for(const p of data.projects??[]){const opt=element('option','',p.name);opt.value=p.id;select.append(opt);}
  select.add(new Option('Open existing project…','__open_project__'));
  const add=element('option','','+ New project…');add.value='__new_project__';select.append(add);select.value=data.active;
  $('project-name').classList.add('sr');
}
async function init(){
  libraryControls();projectPicker();installProjectActions();
  try{
    const [project,mode]=await Promise.all([request('/api/project'),request('/api/mode')]);
    $('auto-apply').checked=mode.mode==='yolo';showProject(project);
  }catch(e){toast(e.message,true);$('project-name').textContent='Project unavailable';return;}
  await Promise.allSettled([refreshAssets().catch(e=>status('asset-note',e.message,true)),refreshProjects().catch(()=>{$('project-picker').hidden=true;})]);
  const pending=sessionStorage.getItem('framex-job-'+state.projectId);
  if(pending){
    setAgentBusy(true);
    try{const {id,prompt,activity}=JSON.parse(pending);$('prompt').value=prompt;await watchAgent(id,prompt,activity);}
    catch(e){status('agent-status',e.message,true);}finally{setAgentBusy(false);}
  }
}
const savedProvider=localStorage.getItem('framex-provider');
if(['codex','grokbot','local','rules'].includes(savedProvider))$('provider').value=savedProvider;
$('provider').onchange=()=>localStorage.setItem('framex-provider',$('provider').value);
let updatingMode=false;
$('auto-apply').onchange=async()=>{
  updatingMode=true;
  const enabled=$('auto-apply').checked;
  try{await request('/api/mode',{mode:enabled?'yolo':'review'});}
  catch(e){$('auto-apply').checked=!enabled;toast(e.message,true);}
  finally{updatingMode=false;}
};
function showConnection(data){
  if(data.codex)showCodexStatus(data.codex);
  $('bot-id').value=data.botId;$('bot-webhook').value='';$('bot-key').value='';
  $('disconnect-bot').hidden=!data.webhookConfigured;
  status('connection-state',data.webhookConfigured?'Webhook saved. Comments go directly to your routine.':'Chat delivery · press Send in Grok Bot to start each edit.');
}
let loginPoll;
function showCodexStatus(account){
  status('codex-state',account.signedIn?'Your Codex CLI account is connected.':account.signingIn?'Complete sign-in in the browser.':account.installed?'Connect the account you use with Codex.':'Install the Codex CLI to connect your account.');
  $('codex-login').hidden=account.signedIn||!account.installed;
  $('codex-login').disabled=account.signingIn;
  clearTimeout(loginPoll);
  if(account.signingIn)loginPoll=setTimeout(async()=>{
    if(!$('connection-dialog').open)return;
    try{showCodexStatus(await request('/api/codex-status'));}catch(e){status('codex-state',e.message,true);}
  },2000);
}
$('codex-login').onclick=async()=>{
  try{showCodexStatus(await request('/api/codex-login',{}));}catch(e){status('codex-state',e.message,true);}
};
let connectionRequest=0;
$('connections').onclick=async()=>{
  const token=++connectionRequest;
  $('connection-dialog').showModal();$('connection-form').inert=true;
  status('codex-state','Checking account…');status('terminal-status','');$('codex-login').hidden=true;
  try{const data=await request('/api/connections');if(token===connectionRequest)showConnection(data);}
  catch(e){if(token===connectionRequest)status('connection-state',e.message,true);}
  finally{if(token===connectionRequest)$('connection-form').inert=false;}
};
$('connections-close').onclick=()=>$('connection-dialog').close();
async function saveConnection(disconnect){
  try{
    showConnection(await request('/api/connections',{botId:$('bot-id').value.trim(),webhook:disconnect?'':$('bot-webhook').value.trim(),key:disconnect?'':$('bot-key').value,disconnect}));
    $('connection-dialog').close();toast(disconnect?'Webhook disconnected.':'Connection saved.');
  }catch(e){status('connection-state',e.message,true);}
}
$('connection-form').onsubmit=e=>{e.preventDefault();saveConnection(false);};
$('disconnect-bot').onclick=()=>saveConnection(true);
// Bring edits from terminal and agent sessions into the open editor between user actions.
let refreshing=false;
function canRefresh(){return state&&!draggingClip&&!dirty&&!saving&&!busyAgent&&!busyExport&&!playing&&!proposal&&!document.querySelector('dialog[open]');}
async function refreshExternal(){
  if(document.hidden||refreshing||!canRefresh())return;
  refreshing=true;const prior=state;
  try{
    const current=await request('/api/revision');
    if(!updatingMode&&!busyAgent)$('auto-apply').checked=current.mode==='yolo';
    if(current.revision===prior.revision)return;
    const next=await request('/api/project');
    if(state===prior&&canRefresh()){showProject(next,selected);await refreshAssets();toast('Timeline updated from another session.');}
  }catch{}finally{refreshing=false;}
}
setInterval(refreshExternal,2500);window.addEventListener('focus',refreshExternal);
const motion=installMotion({getState:()=>state,getAssets:()=>assets,request,waitJob:job,prepare:persistInspector,
  showSheet:src=>workspace.sheet(src),
  beginPlacement:node=>swarm.begin(node),
  refresh:async next=>{if(next)showProject(next);await refreshAssets();},focusPrompt:()=>{pane('agent');$('prompt').focus();},
  playhead:()=>time,onNotice:toast});
const workspace=installWorkspace({getState:()=>state,request,waitJob:job,refreshScenes:()=>motion.reload(),
  savePlan:async plan=>{
    if(dirty||busyAgent||busyExport||proposal)throw Error('Finish the pending edit before applying a JSON plan.');
    const next=await saveOps(plan.operations,plan.revision);await refreshAssets();return next;
  },openProject:async path=>switchProject(await request('/api/open',{path}))});
init();
