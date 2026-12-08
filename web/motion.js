export function installMotion({getState,getAssets,request,waitJob,prepare,refresh,focusPrompt,playhead,onNotice,beginPlacement,showSheet}){
  const $=id=>document.getElementById(id);
  const el=(tag,text)=>{const node=document.createElement(tag);if(text!==undefined)node.textContent=text;return node;};
  const button=(label,click)=>{const b=el('button',label);b.type='button';b.className='secondary';b.onclick=click;return b;};
  const attached=new Map();
  let owner, queryNumber=0,detailNumber=0,offset=0,timer,busy=false,currentPane='browse';
  let synthesisModes=[],synthesisJob,paintedMask;
  const status=msg=>{$('motion-status').textContent=msg||'';};
  const pauseFilms=()=>$('motion-detail').querySelectorAll('video').forEach(video=>video.pause());
  const pane=which=>{
    currentPane=which;
    if(which!=='browse')pauseFilms();
    for(const [name,panel] of [['browse','search'],['scenes','scenes'],['synthesis','synthesis']]){
      const id='motion-'+name,on=which===name;
      $('motion-'+panel+'-pane').hidden=!on;
      $(id).classList.toggle('selected',on);$(id).setAttribute('aria-pressed',String(on));
    }
    status('');
  };
  function chips(){
    $('motion-attached').replaceChildren();
    for(const [id,title] of attached){
      const b=button(title+' ×',()=>{attached.delete(id);chips();});b.title='Remove '+title+' from brief';$('motion-attached').append(b);
    }
  }
  function bindProject(){
    const id=getState()?.projectId;
    if(owner!==id){owner=id;attached.clear();chips();$('motion-studio-link').hidden=true;$('synthesis-form').reset();paintedMask=null;}
  }
  async function task(fn){
    if(busy)return;
    busy=true;
    try{await fn();}catch(e){status(e.message);}finally{busy=false;}
  }
  async function search(append=false){
    const seq=++queryNumber;
    const q=new URLSearchParams({q:$('motion-query').value,kind:$('motion-kind').value,offset:String(append?offset:0)});
    try{
      const data=await request('/api/motion/search?'+q);
      if(seq!==queryNumber||currentPane!=='browse')return;
      if(!append){$('motion-results').replaceChildren();offset=0;}
      if($('motion-kind').options.length===1){
        for(const k of Object.keys(data.counts))$('motion-kind').add(new Option(k[0].toUpperCase()+k.slice(1),k));
      }
      for(const item of data.items){
        const row=button('',()=>showDetail(item.id));
        const kind=item.kind==='reference'?(item.localReferenceVideo?'Local film':'Reference notes'):item.kind;
        row.className='motion-result';row.append(el('span',item.title),el('small',kind));$('motion-results').append(row);
      }
      offset+=data.items.length;$('motion-more').hidden=offset>=data.total;
      if(!data.total)$('motion-results').append(el('p','No matching resources.'));
      status(data.total.toLocaleString()+' resources');
    }catch(e){if(seq===queryNumber&&currentPane==='browse')status(e.message);}
  }
  async function showDetail(id,file){
    const seq=++detailNumber,q=new URLSearchParams({id});if(file)q.set('file',file);
    try{
      const item=await request('/api/motion/resource?'+q);if(seq!==detailNumber)return;
      const article=$('motion-detail');article.replaceChildren(el('h3',item.title));
      if(item.description)article.append(el('p',item.description));
      if(item.kind==='reference'){
        const credit=[item.attribution?.author,Number(item.duration)>0?item.duration+' s':''].filter(Boolean).join(' · ');
        if(credit)article.append(el('p',credit));
      }
      const actions=el('div');actions.className='motion-controls';
      actions.append(button('Use in brief',()=>{
        if(!attached.has(id)&&attached.size>=8){status('Remove a resource before adding another.');return;}
        attached.set(id,item.title);chips();$('motion-dialog').close();focusPrompt();
      }));
      if(item.templateId)actions.append(button('Create editable scene',()=>create(item.templateId)));
      if(item.kind==='reference'&&item.files.some(f=>f.available&&['image','video'].includes(f.kind)))actions.append(button('Inspect frames',()=>showSheet(id)));
      article.append(actions);
      const pic=item.files.find(f=>f.available&&/poster|cover|thumbnail/i.test(f.path)&&/\.(png|webp|jpe?g)$/i.test(f.path))||
        item.files.find(f=>f.available&&/\.(png|webp|jpe?g)$/i.test(f.path));
      const films=item.files.filter(f=>f.available&&f.kind==='video'&&item.kind==='reference');
      if(films.length){
        for(const f of films){
          const video=el('video');video.controls=true;video.preload='none';video.playsInline=true;
          video.setAttribute('aria-label',f.role==='resultVideo'?'Result film':'Reference film');
          if(films.length>1)article.append(el('small',f.role==='resultVideo'?'Result film':'Reference film'));
          if(pic&&f.role!=='resultVideo')video.poster='/api/motion/image?'+new URLSearchParams({id,file:pic.path});
          video.src='/api/motion/video?'+new URLSearchParams({id,file:f.path});article.append(video);
        }
      }else if(pic){
        const img=el('img');img.loading='lazy';img.alt=item.title+' preview';img.src='/api/motion/image?'+new URLSearchParams({id,file:pic.path});article.append(img);
      }
      const docs=item.files.filter(f=>f.available&&f.kind==='text');
      if(docs.length>1){
        const sel=el('select');sel.setAttribute('aria-label','Resource document');
        for(const f of docs)sel.add(new Option(f.path,f.path));
        sel.value=item.file;sel.onchange=()=>showDetail(id,sel.value);article.append(sel);
      }
      if(item.text&&(item.kind!=='reference'||file))article.append(el('pre',item.text));
      if(item.links?.length){
        const links=el('div');links.className='motion-controls';
        for(const {label,url} of item.links){const a=el('a',label);a.href=url;a.target='_blank';a.rel='noopener noreferrer';links.append(a);}article.append(links);
      }
    }catch(e){if(seq===detailNumber)status(e.message);}
  }
  async function workspace(){
    const data=await request('/api/motion/workspace');
    const templates=$('motion-template');templates.replaceChildren();
    for(const t of data.templates)templates.add(new Option(t.name,t.id));
    $('motion-create').disabled=!data.templates.length;
    status(data.templates.length+' editable templates · '+data.compositions.length+' project scenes');
    const scenes=$('motion-scene-list');scenes.replaceChildren();
    if(!data.compositions.length)scenes.append(el('p','Choose a template or describe a motion scene in your brief.'));
    for(const scene of data.compositions){
      const row=el('div');row.className='scene-row';
      const info=el('div');info.append(el('strong',scene.name),el('small',scene.width+' × '+scene.height+' · '+scene.duration+' s'));
      row.append(info,button('Edit in Studio',()=>studio(scene.id)),button('Render to media',e=>place(scene,e.currentTarget,false)),button('Render to timeline',e=>place(scene,e.currentTarget,true)));
      scenes.append(row);
    }
  }
  function create(templateId){
    return task(async()=>{
      status('Copying editable scene…');
      const scene=await request('/api/motion/create',{templateId,name:$('motion-name').value.trim()||undefined});
      $('motion-name').value='';
      pane('scenes');await workspace();status('Created '+scene.name+'.');
    });
  }
  function studio(id){
    // Reserve the tab during the click so a slow first startup still opens normally.
    if(busy)return;
    const tab=window.open('about:blank','_blank');
    if(tab)tab.opener=null;
    return task(async()=>{
      try{
        status('Starting local Studio…');const data=await request('/api/motion/studio',{id});
        const url=new URL(data.url);
        if(url.protocol!=='http:'||!['127.0.0.1','localhost'].includes(url.hostname))throw Error('Invalid local Studio address.');
        const link=$('motion-studio-link');link.href=url.href;link.hidden=false;
        if(tab)tab.location.replace(url.href);status('Studio is ready.');
      }catch(e){tab?.close();throw e;}
    });
  }
  function place(scene,button,onTimeline){
    return task(async()=>{
      if(onTimeline&&!await prepare())return;
      const state=getState(),pos=playhead();status('Rendering '+scene.name+'…');
      const finish=beginPlacement(button);
      try{
        const {id}=await request('/api/motion/render',{id:scene.id,revision:state.revision,playhead:pos,place:onTimeline});
        const result=await waitJob(id,msg=>status(msg));
        if(getState().projectId===state.projectId){await refresh(result.state);status(scene.name+(onTimeline?' is on the timeline.':' is in project media.'));onNotice('Motion scene saved.');}
      }finally{finish();}
    });
  }
  const synthesis=$('synthesis-form');
  const field=name=>synthesis.elements.namedItem(name);
  const chooseMode=()=>synthesisModes.find(mode=>mode.id===field('mode').value);
  function mediaChoices(){
    const media=getAssets().filter(asset=>asset.source==='project');
    for(const name of ['source','target','mask','image','secondImage']){
      const select=field(name),previous=select.value;
      const kind=name==='source'?'video':'image';
      select.replaceChildren(new Option(name==='secondImage'?'None':'Choose '+kind,''),
        ...media.filter(asset=>asset.kind===kind).map(asset=>new Option(asset.name,asset.src)));
      select.value=[...select.options].some(option=>option.value===previous)?previous:'';
    }
  }
  function synthesisFields(){
    const mode=chooseMode();
    const show={target:mode?.target,image:mode?.image,mask:mode?.mask,prompt:mode?.engine==='motionclone',seed:mode&&!mode.target};
    for(const group of synthesis.querySelectorAll('[data-synthesis]')){
      group.hidden=!show[group.dataset.synthesis];
      for(const control of group.querySelectorAll('input,select,button'))control.disabled=group.hidden;
    }
    field('target').required=!!show.target;field('image').required=!!show.image;
    field('mask').required=!!show.mask;field('prompt').required=!!show.prompt;
    field('resolution').max=mode?.resolution??'';field('resolution').placeholder=mode?.resolution??'';
    field('steps').min=mode?.mask?1:2;field('steps').max=mode?.steps??'';field('steps').placeholder=mode?.steps??'';
    $('synthesis-image-label').firstElementChild.textContent=mode?.mask?'Character reference':'Conditioning image';
    $('synthesis-setup').textContent=mode?.message||'';
    $('synthesis-run').disabled=!mode?.available||Boolean(synthesisJob);
    $('synthesis-cancel').hidden=!synthesisJob;
  }
  async function synthesisWorkspace(){
    const project=getState()?.projectId;
    synthesisFields();
    const data=await request('/api/motion/synthesis');
    if(project!==getState()?.projectId||currentPane!=='synthesis')return;
    const previous=field('mode').value;
    synthesisModes=data.modes;
    field('mode').replaceChildren(...synthesisModes.map(mode=>new Option(mode.label,mode.id)));
    if(synthesisModes.some(mode=>mode.id===previous))field('mode').value=previous;
    mediaChoices();synthesisFields();
  }
  synthesis.onsubmit=e=>{
    e.preventDefault();
    task(async()=>{
      if(!chooseMode()?.available)return;
      const options=Object.fromEntries(new FormData(synthesis));
      for(const key of ['from','duration','strength','seed','resolution','steps','guidance']){
        if(options[key])options[key]=Number(options[key]);else delete options[key];
      }
      const place=field('place').checked;
      if(place&&!await prepare())return;
      const state=getState();
      $('synthesis-run').disabled=true;
      status('Preparing motion transfer…');
      try{
        const {id}=await request('/api/motion/synthesis',{...options,place,keepAudio:field('keepAudio').checked,
          revision:state.revision,playhead:playhead()});
        synthesisJob=id;synthesisFields();
        const result=await waitJob(id,message=>{if(currentPane==='synthesis')status(message);});
        if(getState().projectId!==state.projectId)return;
        await refresh(result.state);
        mediaChoices();
        const message=result.placementMessage||(result.state?'Generated clip added to the timeline.':'Generated clip saved to project media.');
        if(currentPane==='synthesis')status(message);
        onNotice(message);
      }finally{synthesisJob=null;synthesisFields();}
    });
  };
  $('synthesis-cancel').onclick=async()=>{
    if(!synthesisJob)return;
    try{await request('/api/cancel',{id:synthesisJob});}catch(error){status(error.message);}
  };
  field('mode').onchange=synthesisFields;
  for(const name of ['source','from'])field(name).onchange=()=>{
    if(field('mask').value===paintedMask)field('mask').value='';
  };

  const maskDialog=$('motion-mask-dialog'),frame=$('mask-frame'),brush=$('mask-brush'),paint=brush.getContext('2d');
  let maskProject,point;
  const maskStatus=message=>{$('mask-status').textContent=message;};
  $('synthesis-paint').onclick=()=>{
    if(!field('source').value||!field('from').reportValidity()){status('Choose the source video and its start time first.');return;}
    maskProject=getState().projectId;
    $('mask-stage').hidden=true;$('mask-save').disabled=true;$('mask-erase').checked=false;
    maskStatus('Loading the source frame…');maskDialog.showModal();
    frame.src='/api/motion/mask-frame?'+new URLSearchParams({source:field('source').value,from:field('from').value,project:maskProject});
  };
  frame.onload=()=>{
    if(!maskDialog.open)return;
    brush.width=frame.naturalWidth;brush.height=frame.naturalHeight;
    $('mask-stage').hidden=false;maskStatus('');
  };
  frame.onerror=()=>{if(maskDialog.open)maskStatus('Could not load this frame. Check the source start time.');};
  function stroke(e){
    const rect=brush.getBoundingClientRect();
    const next=[(e.clientX-rect.x)*brush.width/rect.width,(e.clientY-rect.y)*brush.height/rect.height];
    paint.globalCompositeOperation=$('mask-erase').checked?'destination-out':'source-over';
    paint.strokeStyle='white';paint.lineWidth=Number($('mask-size').value)*brush.width/rect.width;paint.lineCap='round';
    paint.beginPath();paint.moveTo(...(point??[next[0]-.01,next[1]]));paint.lineTo(...next);paint.stroke();
    point=next;$('mask-save').disabled=false;
  }
  brush.onpointerdown=e=>{if(e.button===0){point=null;brush.setPointerCapture(e.pointerId);stroke(e);}};
  brush.onpointermove=e=>{if(brush.hasPointerCapture(e.pointerId))stroke(e);};
  $('mask-clear').onclick=()=>{paint.clearRect(0,0,brush.width,brush.height);$('mask-save').disabled=true;};
  $('motion-mask-close').onclick=()=>maskDialog.close();
  maskDialog.addEventListener('close',()=>{frame.removeAttribute('src');});
  $('mask-save').onclick=async()=>{
    const save=$('mask-save');save.disabled=true;
    try{
      const flat=el('canvas');flat.width=brush.width;flat.height=brush.height;
      const context=flat.getContext('2d');context.fillStyle='black';context.fillRect(0,0,flat.width,flat.height);context.drawImage(brush,0,0);
      const png=await new Promise(resolve=>flat.toBlob(resolve,'image/png'));
      if(!png||getState().projectId!==maskProject)throw Error('Open the source project again before saving the mask.');
      const name='subject-mask-'+crypto.randomUUID().slice(0,12)+'.png';
      const response=await fetch('/api/import?name='+name,{method:'POST',headers:{'X-Frame-X':'1','X-Frame-X-Project':maskProject},body:png});
      const data=await response.json();
      if(!response.ok)throw Error(data.error||'Could not save the mask.');
      await refresh();mediaChoices();
      paintedMask=data.asset.src;field('mask').value=paintedMask;maskDialog.close();status('First-frame mask saved.');
    }catch(error){maskStatus(error.message);save.disabled=false;}
  };
  $('motion-open').onclick=async()=>{
    if(!getState())return;bindProject();$('motion-project').textContent=getState().project.name;
    $('motion-dialog').showModal();pane('browse');await search();$('motion-query').focus();
  };
  $('motion-close').onclick=()=>$('motion-dialog').close();
  $('motion-import').onclick=()=>{
    if(busy)return;
    $('html-form').reset();$('html-name').value=$('motion-name').value;labelHtml('');
    const projectMedia=document.createElement('optgroup'),libraryMedia=document.createElement('optgroup');
    projectMedia.label='Project media';libraryMedia.label='Shared library';
    for(const asset of getAssets()){
      const group=asset.source==='project'?projectMedia:libraryMedia;
      group.append(new Option(asset.name+' · '+asset.src,asset.src));
    }
    $('scene-assets').replaceChildren(...[projectMedia,libraryMedia].filter(group=>group.childElementCount));
    $('html-dialog').showModal();
  };
  function labelHtml(message){$('html-status').textContent=message;}
  $('scene-html-file').onchange=async()=>{
    const file=$('scene-html-file').files[0];if(!file)return;
    try{if(file.size>1800000)throw Error('Choose an HTML document under 1.8 MB.');$('scene-html').value=await file.text();if(!$('html-name').value)$('html-name').value=file.name.replace(/\.html?$/i,'');}
    catch(e){labelHtml(e.message);}
  };
  $('html-form').onsubmit=async e=>{
    e.preventDefault();if(busy)return;busy=true;const submit=e.currentTarget.querySelector('.primary');submit.disabled=true;
    try{
      const scene=await request('/api/motion/create',{html:$('scene-html').value.replace(/^\uFEFF/,''),name:$('html-name').value.trim()||undefined,assets:[...$('scene-assets').selectedOptions].map(o=>o.value)});
      $('html-dialog').close();$('motion-name').value='';pane('scenes');await workspace();status('Created '+scene.name+'.');
    }catch(err){labelHtml(err.message);}finally{busy=false;submit.disabled=false;}
  };
  $('motion-dialog').addEventListener('close',pauseFilms);
  $('motion-browse').onclick=()=>{pane('browse');search();};
  $('motion-scenes').onclick=()=>{pane('scenes');workspace().catch(e=>status(e.message));};
  $('motion-synthesis').onclick=()=>{pane('synthesis');synthesisWorkspace().catch(e=>status(e.message));};
  $('motion-query').oninput=()=>{clearTimeout(timer);timer=setTimeout(()=>search(),180);};
  $('motion-search-form').onsubmit=e=>{e.preventDefault();clearTimeout(timer);search();};
  $('motion-kind').onchange=()=>search();$('motion-more').onclick=()=>search(true);
  $('motion-create').onclick=()=>create($('motion-template').value);$('motion-studio').onclick=()=>studio();
  return {bindProject,ids:()=>[...attached.keys()],reload:()=>{
    if($('motion-dialog').open)return ({browse:search,scenes:workspace,synthesis:synthesisWorkspace})[currentPane]();
  }};
}
