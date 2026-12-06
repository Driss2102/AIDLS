import { createLogPanel } from './logs.js';
let state=null,selected=null,token='',signature='',loading=false;
const labels={queued:'Prêt',working:'Agent au travail',awaiting_approval:'Validation attendue',awaiting_change_approval:'Changement à valider',awaiting_acceptance:'Acceptation PO',waiting_api:'Accès / quota à vérifier',blocked:'Bloqué',paused:'En pause',publish_pending:'Publication de la PR',waiting_ci:'CI en attente',complete:'Livré'};
const $=selector=>document.querySelector(selector);
const esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
function notice(text,error=false){const el=$('#notice');el.hidden=false;el.textContent=text;el.className=error?'error':'';}
async function api(path,body){
  const response=await fetch(path,body===undefined?{}:{method:'POST',headers:{'Content-Type':'application/json','X-AIDLS-Token':token},body:JSON.stringify(body)});
  const result=await response.json();if(!response.ok)throw new Error(result.error??'Erreur du serveur');return result;
}
async function act(fn){try{await fn();signature='';await refresh();}catch(error){notice(error.message,true);}}
const logPanel=createLogPanel({api,getTicketId:()=>selected,getRoles:()=>state?.roles??{}});
function render(){
  $('#connections').innerHTML=[['openrouter','OpenRouter'],['clickup','ClickUp'],['github','GitHub']].map(([key,label])=>`<span class="pill ${state.configuration[key]?'good':'warn'}">${label} · ${state.configuration[key]?(key==='github'&&state.configuration.githubSource==='git'?'session Git existante':'clé enregistrée'):'à configurer'}</span>`).join('');
  $('#count').textContent=state.tickets.length;
  $('#tickets').innerHTML=state.tickets.map(t=>`<button class="ticket ${t.id===selected?'active':''}" data-ticket="${esc(t.id)}"><strong>${esc(t.name)}</strong><small>V${t.revision} · ${esc(labels[t.status]??t.status)}</small></button>`).join('')||'<p class="help">Aucun ticket reçu.</p>';
  $('#footer').textContent=`${state.profile.repository} · Modèle ${state.configuration.model} · ${state.calls.filter(c=>c.day===new Date().toISOString().slice(0,10)).length}/${state.profile.limits.daily} appels aujourd’hui · ${state.outbox.length} synchronisation(s) en attente · Dernière lecture ClickUp : ${state.lastSync?new Date(state.lastSync).toLocaleTimeString('fr'):'en attente'}`;
  if(state.syncError)notice(state.syncError,true);
  const t=state.tickets.find(t=>t.id===selected);if(!t)return;
  const item=t.artifacts.find(a=>a.id===t.pendingArtifact),expected=t.expectedApproval;
  const currentRole=$('#role').value;
  const approval=expected&&item?`<section class="card review"><span class="eyebrow">DÉCISION HUMAINE · ${esc(state.roles[expected.role])}</span><h2>${item.kind==='impact'?'Examiner le changement':item.kind==='acceptance'?'Accepter la livraison':'Vérifier le travail de l’agent'}</h2><div class="pre">${esc(item.report)}</div>${item.diff?`<details><summary>Voir les changements de code</summary><pre class="diff">${esc(item.diff)}</pre></details>`:''}${item.checks?`<details><summary>Résultats des tests locaux</summary><pre class="diff">${esc(item.checks.output)}</pre></details>`:''}<p class="help">V${item.revision} · Livrable ${esc(item.id)} · ${esc(state.profile.human)}${item.sha?' · Commit '+esc(item.sha.slice(0,10)):''}</p><label for="feedback">Commentaire ou demande de correction</label><textarea id="feedback" placeholder="Explique la correction ou la question si nécessaire."></textarea><p class="help">${currentRole===expected.role?'Tu joues le rôle attendu.':'Sélectionne le rôle '+esc(state.roles[expected.role])+' dans la barre supérieure pour décider.'}</p><div class="actions"><button data-decision="approve" ${currentRole!==expected.role?'disabled':''}>${item.kind==='impact'?'Approuver la reprise':item.kind==='acceptance'?'Accepter comme PO':'Approuver'}</button><button class="secondary" data-decision="revise" ${currentRole!==expected.role?'disabled':''}>Demander une correction</button><button class="danger" data-decision="block" ${currentRole!==expected.role?'disabled':''}>Bloquer / question</button></div></section>`:'';
  const history=[...t.artifacts].reverse().map(a=>`<details><summary>${esc(state.roles[a.role])} · V${a.revision} · ${esc(a.kind)} · ${new Date(a.at).toLocaleString('fr')}</summary><div class="pre">${esc(a.report)}</div>${a.diff?`<pre class="diff">${esc(a.diff)}</pre>`:''}</details>`).join('');
  const calls=state.calls.filter(c=>c.ticket===t.id);
  $('#detail').innerHTML=`<div class="section-heading"><div><span class="eyebrow">TICKET ${esc(t.id)} · V${t.revision}</span><h2>${esc(t.name)}</h2></div><span class="pill ${t.status==='complete'?'good':'warn'}">${esc(labels[t.status]??t.status)}</span></div><div class="row"><a href="${esc(t.url)}" target="_blank" rel="noreferrer">Ouvrir ClickUp ↗</a>${t.pr?`<a href="${esc(t.pr.url)}" target="_blank" rel="noreferrer">Ouvrir la PR #${t.pr.number} ↗</a>`:''}${t.worktree?'<button class="secondary" id="preview">Voir l’application du ticket</button>':''}</div><div class="path">${t.route.map(r=>`<div class="stage ${r===t.stage?'current':''} ${t.stages[r]?.status==='approved'?'approved':''}">${esc(state.roles[r])} ${t.stages[r]?.status==='approved'?'✓':''}</div>`).join('')}<div class="stage ${t.accepted?'approved':''}">Acceptation PO ${t.accepted?'✓':''}</div></div>${t.error?`<div class="card error">${esc(t.error)}</div>`:''}${t.ci?`<p>CI : ${esc(t.ci.state)}</p>`:''}${approval}<section class="card"><h3>Pilotage de la démonstration</h3><div class="row"><label><input type="checkbox" id="pause-after" ${t.pauseAfterStage?'checked':''}> Faire une pause après chaque validation d’étape</label>${['paused','blocked','waiting_api'].includes(t.status)?'<button id="resume">Reprendre</button>':''}${['queued','working'].includes(t.status)?'<button class="secondary" id="pause">Suspendre</button>':''}</div><p class="help">Pour tester un changement : modifie le besoin dans ClickUp, puis synchronise. Les agents concernés attendront une décision sur la nouvelle révision.</p></section><details><summary>Besoin courant et contexte</summary><div class="pre">${esc(t.business)}</div><p class="help">Contexte projet + besoin V${t.revision} + livrables approuvés. Les agents peuvent consulter les fichiers autorisés.</p>${t.worktree?`<p class="help">Espace de travail : <code>${esc(t.worktree)}</code></p>`:''}</details><details><summary>Livrables et historique (${t.artifacts.length})</summary>${history||'<p>En attente du premier agent.</p>'}</details><details><summary>Appels IA (${calls.length}/${state.profile.limits.ticket})</summary><ul class="timeline">${calls.map(c=>`<li>${new Date(c.at).toLocaleTimeString('fr')} · ${esc(c.value.model??'requête')} · ${c.value.ok?'réussie':esc(c.value.error??'en cours')} · ${esc(JSON.stringify(c.value.usage??{}))}</li>`).join('')}</ul></details>${state.outbox.some(o=>o.ticket===t.id)?`<details><summary>Synchronisations à reprendre</summary><div class="pre">${esc(state.outbox.filter(o=>o.ticket===t.id).map(o=>o.kind+' : '+(o.error??'en attente')).join('\n'))}</div></details>`:''}`;
  if(expected&&item?.acceptanceCriteria?.length){
    const section=document.createElement('section'),heading=document.createElement('h3'),list=document.createElement('ol');
    heading.textContent='Critères d’acceptation proposés';
    for(const criterion of item.acceptanceCriteria){const entry=document.createElement('li');entry.textContent=criterion;list.append(entry);}
    section.append(heading,list);section.className='pre';
    document.querySelector('.review textarea')?.before(section);
  }
}
async function refresh(){
  if(loading)return;loading=true;
  try {
    const next=await api('/api/state');token=next.token;state=next;
    if(!selected&&state.tickets.length)selected=state.tickets[0].id;
    const nextSignature=JSON.stringify([selected,state,$('#role').value]);
    // Keep text being typed even when a background event refreshes the page.
    const feedback=$('#feedback')?.value??'',focus=document.activeElement?.id;
    if(signature!==nextSignature){signature=nextSignature;render();if($('#feedback'))$('#feedback').value=feedback;if(focus==='feedback')$('#feedback')?.focus();}
    await logPanel.refresh();
  }catch(error){notice(error.message,true);}finally{loading=false;}
}
$('#settings-button').addEventListener('click',()=>$('#settings').showModal());
$('#close-settings').addEventListener('click',()=>$('#settings').close());
$('#settings-form').addEventListener('submit',event=>{event.preventDefault();void act(async()=>{await api('/api/settings',Object.fromEntries(new FormData(event.target)));event.target.reset();event.target.elements.OPENROUTER_MODEL.value='openrouter/free';$('#settings').close();notice('Clés enregistrées localement. Synchronise puis reprends les tickets en attente.');});});
$('#sync').addEventListener('click',()=>void act(async()=>{await api('/api/sync',{});notice('ClickUp synchronisé.');}));
$('#demo').addEventListener('click',()=>void act(async()=>{const result=await api('/api/demo',{});selected=result.id;notice('Ticket créé. Le coordinateur prépare la première étape.');}));
$('#role').addEventListener('change',()=>{signature='';void refresh();});
$('#tickets').addEventListener('click',event=>{const button=event.target.closest('[data-ticket]');if(button){if($('#feedback'))$('#feedback').value='';selected=button.dataset.ticket;signature='';void refresh();}});
$('#detail').addEventListener('click',event=>{
  const button=event.target.closest('button');if(!button||!selected)return;
  const t=state.tickets.find(t=>t.id===selected);
  if(button.dataset.decision)void act(async()=>{button.disabled=true;await api(`/api/tickets/${selected}/decisions`,{role:$('#role').value,revision:t.revision,artifactId:t.pendingArtifact,action:button.dataset.decision,comment:$('#feedback')?.value??''});if($('#feedback'))$('#feedback').value='';notice('Décision enregistrée.');});
  if(button.id==='resume')void act(()=>api(`/api/tickets/${selected}/resume`,{comment:$('#feedback')?.value??''}));
  if(button.id==='pause')void act(()=>api(`/api/tickets/${selected}/pause`,{}));
  if(button.id==='preview')void act(async()=>{await api(`/api/tickets/${selected}/preview`,{});notice('Application du ticket démarrée : ouvre http://127.0.0.1:3000 dans ton navigateur.');});
});
$('#detail').addEventListener('change',event=>{if(event.target.id==='pause-after')void act(()=>api(`/api/tickets/${selected}/options`,{pauseAfterStage:event.target.checked}));});
await refresh();if(!state?.configuration.openrouter||!state?.configuration.clickup||!state?.configuration.github)$('#settings').showModal();
setInterval(()=>void refresh(),3000);
