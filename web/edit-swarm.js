// Editor chrome for actual edit activity. A completed revision supplies its own targets.
const clipNode=id=>id&&document.querySelector('[data-clip="'+CSS.escape(id)+'"]');
const ruler=()=>document.getElementById('ruler');
const difference=(a,b)=>Object.keys({...a,...b}).filter(k=>a[k]!==b[k]);

function visibleRect(node){
  if(!node?.isConnected)return null;
  const rect=node.getBoundingClientRect();
  let left=Math.max(1,rect.left),top=Math.max(1,rect.top);
  let right=Math.min(innerWidth-1,rect.right),bottom=Math.min(innerHeight-1,rect.bottom);
  const scroller=node.closest('#timeline-scroll,#stage,.sidebar-content,dialog');
  if(scroller){
    const bounds=scroller.getBoundingClientRect();
    left=Math.max(left,bounds.left);top=Math.max(top,bounds.top);
    right=Math.min(right,bounds.right);bottom=Math.min(bottom,bounds.bottom);
  }
  return right-left>=3&&bottom-top>=3?{left,top,width:right-left,height:bottom-top}:null;
}

function editKind(before,after,changed){
  if(!before)return 'add';
  if(!after)return 'remove';
  if(changed.includes('start')||changed.includes('track'))return 'move';
  if(changed.includes('duration')||changed.includes('in'))return 'trim';
  if(changed.includes('text'))return 'type';
  return 'adjust';
}

export function installEditSwarm(){
  const live=new Set();
  const reduced=matchMedia('(prefers-reduced-motion: reduce)');
  function clear(){
    for(const item of live)item.stop();
  }
  function positionAll(){
    for(const item of live)item.position();
  }
  window.addEventListener('resize',positionAll);
  document.addEventListener('scroll',positionAll,true);
  document.addEventListener('visibilitychange',()=>{
    if(document.hidden){for(const item of live)if(!item.working)item.stop();}
    else positionAll();
  });
  window.addEventListener('pagehide',clear);

  function draw({kind,id,locate,from,dialog,working=false,surface='timeline'}){
    const box=locate();
    if(!box||(document.hidden&&!working))return ()=>{};
    const layer=document.createElement('div');
    layer.className='edit-swarm';layer.setAttribute('aria-hidden','true');
    layer.dataset.phase=working?'working':'applied';layer.dataset.action=kind;layer.dataset.surface=surface;
    if(id)layer.dataset.clipId=id;
    const frame=document.createElement('i');frame.className='swarm-frame';layer.append(frame);
    const hands=surface==='preview'?['ibeam']:['arrow',kind==='type'?'ibeam':'cross','arrow'];
    for(const tool of hands){
      const hand=document.createElement('i');hand.className='swarm-hand';
      const tip=document.createElement('i');tip.className='swarm-'+tool;hand.append(tip);layer.append(hand);
    }
    (dialog||document.body).append(layer);
    const offset=(value,limit)=>Math.max(-limit,Math.min(limit,value));
    const dx=from?offset(from.left-box.left,320):0,dy=from?offset(from.top-box.top,180):0;
    layer.style.setProperty('--from-x',dx+'px');layer.style.setProperty('--from-y',dy+'px');
    let timer;
    const item={stop,position,working};live.add(item);
    function stop(){clearTimeout(timer);layer.remove();live.delete(item);}
    function position(){
      if(!layer.isConnected||(dialog&&!dialog.open)){stop();return;}
      const r=locate();
      if(!r){stop();return;}
      Object.assign(layer.style,{left:r.left+'px',top:r.top+'px',width:r.width+'px',height:r.height+'px'});
    }
    position();
    if(!working)timer=setTimeout(stop,reduced.matches?850:1850);
    return stop;
  }
  function begin(node,id){
    const target=()=>visibleRect(clipNode(id))||visibleRect(node)||visibleRect(ruler());
    const dialog=node?.closest('dialog[open]');
    return draw({kind:'work',id,locate:target,dialog,working:true,surface:dialog?'dialog':'timeline'});
  }

  // Removals and moves need the old bounds before the timeline DOM is replaced.
  function capture(previous,next){
    if(previous?.projectId!==next.projectId){clear();return;}
    if(!previous||previous.revision===next.revision)return;
    const {clips:oldClips,...oldSettings}=previous.project,{clips:newClips,...newSettings}=next.project;
    const before=new Map(oldClips.map(c=>[c.id,c])),after=new Map(newClips.map(c=>[c.id,c]));
    const edits=[],oldNodes=new Map([...document.querySelectorAll('[data-clip]')].map(n=>[n.dataset.clip,n]));
    const scroll=document.getElementById('timeline-scroll');
    const origin=()=>{const rect=scroll.getBoundingClientRect();return {x:rect.left-scroll.scrollLeft,y:rect.top-scroll.scrollTop};};
    const priorOrigin=origin();
    function removedBounds(rect){
      if(!rect)return null;
      const now=origin(),left=rect.left+now.x-priorOrigin.x,top=rect.top+now.y-priorOrigin.y;
      if(left+rect.width<0||top+rect.height<0||left>=innerWidth||top>=innerHeight)return null;
      return {...rect,left,top};
    }
    for(const id of new Set([...after.keys(),...before.keys()])){
      const old=before.get(id),current=after.get(id),changed=difference(old||{},current||{});
      if(changed.length)edits.push({id,kind:editKind(old,current,changed),from:visibleRect(oldNodes.get(id))});
    }
    const settingsChanged=difference(oldSettings,newSettings).length>0;
    if(!edits.length&&!settingsChanged)return;
    return ()=>{
      for(const item of live)if(!item.working)item.stop();
      const nodes=new Map([...document.querySelectorAll('[data-clip]')].map(n=>[n.dataset.clip,n]));
      let shown=0;
      for(const edit of edits){
        const locate=edit.kind==='remove'?()=>removedBounds(edit.from):()=>visibleRect(nodes.get(edit.id));
        if(!locate())continue;
        draw({...edit,locate});if(++shown===4)break;
      }
      for(const edit of edits){
        if(after.get(edit.id)?.kind!=='text'||!['type','add','adjust'].includes(edit.kind))continue;
        const text=document.querySelector('#draft [data-id="'+CSS.escape(edit.id)+'"]:not([hidden])');
        if(!visibleRect(text))continue;
        draw({kind:'type',id:edit.id,locate:()=>visibleRect(text),surface:'preview'});break;
      }
      if(!shown||settingsChanged)draw({kind:'adjust',locate:()=>visibleRect(ruler())||visibleRect(document.getElementById('project-picker'))});
    };
  }
  return {begin,capture};
}
