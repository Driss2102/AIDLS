const escape=value=>String(value??'').replace(/[&<>"']/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
const types={ai:'IA',tool:'Outil',workflow:'Workflow',sync:'Synchro'};
const time=value=>value&&!Number.isNaN(Date.parse(value))?new Date(value).toLocaleTimeString('fr'):'—';

export function createLogPanel({api,getTicketId,getRoles}) {
  const feeds=[document.querySelector('#logs-list'),document.querySelector('#logs-dialog-list')];
  const dialog=document.querySelector('#logs-dialog');
  let data=null,ticketId=null,filter='all',paused=false,loading=false,lastSignature='',lastError='';
  const render=()=>{
    const entries=data?.entries??[],visible=entries.filter(entry=>filter==='all'||filter==='errors'&&entry.level==='error'||entry.type===filter);
    const roles=getRoles(),name=data?.ticketName??(ticketId?'Chargement du ticket…':'Sélectionne un ticket pour suivre son activité.');
    document.querySelector('#logs-ticket').textContent=name;document.querySelector('#logs-dialog-ticket').textContent=name;
    for(const select of document.querySelectorAll('[data-log-filter]'))select.value=filter;
    for(const button of document.querySelectorAll('[data-log-action="pause"]')){button.textContent=paused?'Reprendre le direct':'Pause affichage';button.setAttribute('aria-pressed',String(paused));}
    for(const status of document.querySelectorAll('.logs-status'))status.textContent=lastError?lastError:`${visible.length}/${entries.length} événements · ${paused?'affichage en pause':'direct · actualisation 3 s'}`;
    for(const feed of feeds){
      const open=new Set([...feed.querySelectorAll('details[open]')].map(entry=>entry.dataset.logId)),scroll=feed.scrollTop;
      feed.innerHTML=visible.length?visible.map(entry=>`<details class="log-entry ${escape(entry.level)}" data-log-id="${escape(entry.id)}" ${open.has(entry.id)?'open':''}><summary><span class="log-meta"><time>${entry.archived?'Archive':escape(time(entry.at))}</time><span>${escape(types[entry.type]??entry.type)}${entry.role?' · '+escape(roles[entry.role]??entry.role):''}</span></span><strong>${escape(entry.title)}</strong>${entry.message?`<span class="log-message">${escape(entry.message)}</span>`:''}</summary><pre>${escape(JSON.stringify(entry.details??{},null,2))}</pre></details>`).join(''):`<p class="help">${lastError?'Les logs ne sont pas disponibles pour le moment.':!ticketId?'Choisis un ticket dans la liste.':filter==='all'?'Aucun événement enregistré.':'Aucun événement pour ce filtre.'}</p>`;
      feed.scrollTop=scroll;
    }
  };
  const refresh=async()=>{
    const current=getTicketId();
    if(current!==ticketId){ticketId=current;data=null;lastSignature='';lastError='';render();}
    if(!current||paused||loading)return;
    loading=true;
    try{
      const next=await api(`/api/tickets/${encodeURIComponent(current)}/logs`);
      if(getTicketId()!==current)return;
      const signature=JSON.stringify(next);
      if(signature!==lastSignature||lastError){data=next;lastError='';lastSignature=signature;render();}
    }catch(error){if(getTicketId()===current){lastError=error.message;render();}}
    finally{loading=false;}
  };
  for(const select of document.querySelectorAll('[data-log-filter]'))select.addEventListener('change',event=>{filter=event.target.value;render();});
  for(const button of document.querySelectorAll('[data-log-action]'))button.addEventListener('click',()=>{
    const action=button.dataset.logAction;
    if(action==='expand'){render();dialog.showModal();}
    if(action==='close')dialog.close();
    if(action==='pause'){paused=!paused;render();if(!paused)void refresh();}
  });
  render();return {refresh};
}
