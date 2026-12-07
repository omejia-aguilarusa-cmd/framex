export function installMotion({getState,request,waitJob,prepare,refresh,focusPrompt,playhead,onNotice,beginPlacement}){
  const $=id=>document.getElementById(id);
  const el=(tag,text)=>{const node=document.createElement(tag);if(text!==undefined)node.textContent=text;return node;};
  const button=(label,click)=>{const b=el('button',label);b.type='button';b.className='secondary';b.onclick=click;return b;};
  const attached=new Map();
  let owner, queryNumber=0,detailNumber=0,offset=0,timer,busy=false;
  const status=msg=>{$('motion-status').textContent=msg||'';};
  const pauseFilms=()=>$('motion-detail').querySelectorAll('video').forEach(video=>video.pause());
  const pane=which=>{
    const browse=which==='browse';
    if(!browse)pauseFilms();
    $('motion-search-pane').hidden=!browse;$('motion-scenes-pane').hidden=browse;
    for(const [id,on] of [['motion-browse',browse],['motion-scenes',!browse]]){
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
    if(owner!==id){owner=id;attached.clear();chips();$('motion-studio-link').hidden=true;}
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
      if(seq!==queryNumber)return;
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
    }catch(e){if(seq===queryNumber)status(e.message);}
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
      if(item.text&&(item.kind!=='reference'||file))article.append(el('pre',item.text.slice(0,30000)));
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
    const scenes=$('motion-scene-list');scenes.replaceChildren();
    if(!data.compositions.length)scenes.append(el('p','Choose a template or describe a motion scene in your brief.'));
    for(const scene of data.compositions){
      const row=el('div');row.className='scene-row';
      const info=el('div');info.append(el('strong',scene.name),el('small',scene.width+' × '+scene.height+' · '+scene.duration+' s'));
      row.append(info,button('Edit in Studio',()=>studio(scene.id)),button('Render to timeline',e=>place(scene,e.currentTarget)));
      scenes.append(row);
    }
  }
  function create(templateId){
    return task(async()=>{
      status('Copying editable scene…');
      const scene=await request('/api/motion/create',{templateId});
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
  function place(scene,button){
    return task(async()=>{
      if(!await prepare())return;
      const state=getState(),pos=playhead();status('Rendering '+scene.name+'…');
      const finish=beginPlacement(button);
      try{
        const {id}=await request('/api/motion/render',{id:scene.id,revision:state.revision,playhead:pos,place:true});
        const result=await waitJob(id,msg=>status(msg));
        if(getState().projectId===state.projectId){await refresh(result.state);status(scene.name+' is on the timeline.');onNotice('Motion scene saved.');}
      }finally{finish();}
    });
  }
  $('motion-open').onclick=async()=>{
    if(!getState())return;bindProject();$('motion-project').textContent=getState().project.name;
    $('motion-dialog').showModal();pane('browse');await search();$('motion-query').focus();
  };
  $('motion-close').onclick=()=>$('motion-dialog').close();
  $('motion-dialog').addEventListener('close',pauseFilms);
  $('motion-browse').onclick=()=>{pane('browse');search();};
  $('motion-scenes').onclick=()=>{pane('scenes');workspace().catch(e=>status(e.message));};
  $('motion-query').oninput=()=>{clearTimeout(timer);timer=setTimeout(()=>search(),180);};
  $('motion-search-form').onsubmit=e=>{e.preventDefault();clearTimeout(timer);search();};
  $('motion-kind').onchange=()=>search();$('motion-more').onclick=()=>search(true);
  $('motion-create').onclick=()=>create($('motion-template').value);$('motion-studio').onclick=()=>studio();
  return {bindProject,ids:()=>[...attached.keys()]};
}
