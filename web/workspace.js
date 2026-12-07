const $=id=>document.getElementById(id);
const json=value=>JSON.stringify(value,null,2);
function download(name,body){
  const url=URL.createObjectURL(new Blob([body],{type:'application/json'}));
  const link=document.createElement('a');link.href=url;link.download=name;link.click();
  setTimeout(()=>URL.revokeObjectURL(url),30000);
}
const label=(id,value)=>{$(id).textContent=value;};
async function action(button,status,fn){
  if(button.disabled)return;
  button.disabled=true;label(status,'');
  try{await fn();}catch(e){label(status,e.message);}finally{button.disabled=false;}
}

export function installWorkspace({getState,request,waitJob,savePlan,openProject,refreshScenes}){
  let ticket,inspection=0,setupJob=null;
  document.querySelectorAll('[data-close]').forEach(b=>b.onclick=()=>b.closest('dialog').close());
  function exportsView(state){
    const list=$('version-list');list.replaceChildren();
    for(const item of state.exports||[]){
      const row=document.createElement('div');row.className='export-row';
      const info=document.createElement('div');info.textContent=item.filename;
      const version=document.createElement('small');version.textContent='Version '+item.version+(item.current?' · current timeline':'');info.append(version);
      const open=document.createElement('a');open.textContent='Watch';open.href=item.url;open.target='_blank';open.rel='noopener';
      const save=document.createElement('a');save.textContent='Download';save.href=item.url;save.download=item.filename;
      row.append(info,open,save);list.append(row);
    }
    if(!list.childElementCount)list.textContent='Export an MP4 to see it here.';
  }
  async function installView(){
    const data=await request('/api/motion/install-state');
    label('app-build','Frame X build '+data.build);
    let info=data.runtime?'Studio and renderer are installed.':'Install the local Studio, renderer and reference media. The full download uses several gigabytes.';
    if(data.galleryCounts){
      const {films,results,posters}=data.galleryCounts;
      const count=group=>group.available+' of '+group.total;
      info+=' On this computer: '+count(films)+' reference films, '+count(results)+' result videos and '+count(posters)+' posters.';
    }else if(data.runtime)info+=' The reference gallery is available to download.';
    label('install-info',info);
    label('install-motion',data.runtime?'Sync reference gallery':'Install production library');
    $('install-motion').disabled=Boolean(setupJob)||!data.windows;
  }
  async function tab(name){
    for(const b of document.querySelectorAll('[data-tool-tab]'))b.setAttribute('aria-pressed',String(b.dataset.toolTab===name));
    for(const p of document.querySelectorAll('[data-tool-panel]'))p.hidden=p.dataset.toolPanel!==name;
    if(!setupJob)label('workspace-status','');
    if(name==='library'){try{await installView();}catch(e){label('workspace-status',e.message);}}
  }
  document.querySelectorAll('[data-tool-tab]').forEach(b=>b.onclick=()=>tab(b.dataset.toolTab));
  function setSnapshot(s){$('manifest-view').value=json({revision:s.revision,project:s.project});exportsView(s);}
  async function openTools(panel){
    if(!getState())return;
    const current=getState();label('workspace-project',current.project.name);setSnapshot(current);
    $('edit-plan').value='';$('plan-file').value='';$('workspace-dialog').showModal();tab(panel);
    try{const latest=await request('/api/project');if(getState()?.projectId===latest.projectId)setSnapshot(latest);}
    catch(e){label('workspace-status',e.message);}
  }
  $('workspace-open').onclick=()=>openTools('exports');
  $('motion-manage').onclick=()=>openTools('library');
  $('manifest-download').onclick=()=>download('frame-x-snapshot.json',$('manifest-view').value);
  $('plan-file').onchange=async()=>{try{const file=$('plan-file').files[0];if(file)$('edit-plan').value=await file.text();}catch(e){label('workspace-status',e.message);}};
  $('plan-apply').onclick=e=>action(e.currentTarget,'workspace-status',async()=>{
    const plan=JSON.parse($('edit-plan').value);
    if(typeof plan?.revision!=='string'||!Array.isArray(plan.operations)||!plan.operations.length)throw Error('Supply the timeline revision and at least one operation.');
    const s=await savePlan(plan);setSnapshot(s);$('edit-plan').value='';label('workspace-status','Edit plan applied.');
  });
  $('install-motion').onclick=e=>action(e.currentTarget,'workspace-status',async()=>{
    label('workspace-status','Starting download…');
    try{
      const created=await request('/api/motion/install',{});setupJob=created.id;
      await waitJob(setupJob,message=>label('workspace-status',message));
      label('workspace-status','Motion resources are ready.');await refreshScenes();
    }finally{setupJob=null;await installView();}
  });
  $('browse-project').onclick=e=>action(e.currentTarget,'open-project-status',async()=>{
    const result=await request('/api/pick-manifest',{});if(result.path)$('project-path').value=result.path;
  });
  $('open-project-form').onsubmit=e=>{
    e.preventDefault();action(e.currentTarget.querySelector('button.primary'),'open-project-status',async()=>{
      await openProject($('project-path').value.trim());$('open-project-dialog').close();
    });
  };
  function chooseProject(){
    $('project-path').value='';label('open-project-status','');$('open-project-dialog').showModal();
  }
  async function sheet(src){
    const version=++inspection;const dialog=$('sheet-dialog');
    if(!dialog.open)dialog.showModal();
    label('sheet-info','Sampling reference frames…');label('sheet-times','');$('sheet-preview').hidden=true;$('sheet-download').hidden=true;
    try{
      const data=await request('/api/motion/analyze',{src});
      if(version!==inspection||!dialog.open)return;
      $('sheet-preview').src=data.jpeg;$('sheet-preview').hidden=false;$('sheet-download').href=data.jpeg;$('sheet-download').hidden=false;
      label('sheet-info',data.title+' · '+data.width+' × '+data.height);
      label('sheet-times','Sample times · '+data.sampleTimes.map(t=>Number(t.toFixed(2))+' s').join(' / '));
    }catch(e){if(version===inspection)label('sheet-info',e.message);}
  }
  function jsonView(title,data,bot=false){
    label('json-title',title);label('json-label',bot?'Request brief':'MCP configuration');
    $('json-view').value=json(data);$('return-plan').hidden=!bot;$('bot-plan').value='';label('json-status','');$('json-dialog').showModal();
  }
  $('json-copy').onclick=e=>action(e.currentTarget,'json-status',async()=>{await navigator.clipboard.writeText($('json-view').value);label('json-status','Copied.');});
  $('mcp-settings').onclick=e=>action(e.currentTarget,'terminal-status',async()=>jsonView('Project MCP settings',await request('/api/motion/mcp',{})));
  $('codex-terminal').onclick=e=>action(e.currentTarget,'terminal-status',async()=>{await request('/api/codex-terminal',{});label('terminal-status','Codex terminal opened for this project.');});
  function setTicket(value){ticket=value;$('bot-handoff').hidden=!value;}
  $('bot-handoff').onclick=e=>action(e.currentTarget,'agent-status',async()=>jsonView('Grok Bot request',await request('/api/bot/brief',{ticket}),true));
  $('send-bot-plan').onclick=e=>action(e.currentTarget,'json-status',async()=>{
    await request('/api/bot/reply',{ticket,plan:JSON.parse($('bot-plan').value)});$('json-dialog').close();
  });
  return {sheet,chooseProject,setTicket};
}
