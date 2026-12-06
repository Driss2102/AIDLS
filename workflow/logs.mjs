import { LABELS } from './domain.mjs';

const titles={ticket_created:'Ticket reçu',requirement_changed:'Besoin modifié — travail suspendu',agent_started:'Agent démarré',agent_delivered:'Livrable prêt pour validation',agent_waiting:'Agent en attente',human_decision:'Décision humaine',resumed:'Travail repris',paused:'Pause demandée',base_updated_before_retry:'Base du projet actualisée',workspace_prepared:'Espace de travail préparé',tests_started:'Vérifications démarrées',tests_finished:'Résultat des vérifications',pr_publication_started:'Publication GitHub démarrée',pr_published:'PR brouillon publiée',completed:'Livraison terminée',sync_completed:'Synchronisation terminée',sync_error:'Erreur de synchronisation'};
const toolTitles={list_files:'Lister les fichiers',read_file:'Lire un fichier',search_files:'Rechercher dans le projet',write_file:'Modifier un fichier',run_checks:'Exécuter les tests',submit_work:'Présenter le livrable'};
const actions={approve:'Approuvé',revise:'Correction demandée',block:'Bloqué avec une question'};

export function summarizeTool(name,args={},result=null) {
  if(!args||typeof args!=='object')args={};
  const details={};
  if(typeof args.path==='string')details.path=args.path;
  if(typeof args.text==='string')details.search=args.text.slice(0,200);
  if(name==='write_file'&&typeof args.content==='string')details.characters=args.content.length;
  if(result?.error)details.error=String(result.error).slice(0,5000);
  else if(result) {
    if(name==='read_file')details.characters=result.content?.length??0;
    if(name==='write_file')details.bytes=result.bytes;
    if(name==='list_files')details.files=result.files;
    if(name==='search_files')details.matches=result.matches;
    if(name==='run_checks'){details.ok=result.ok;details.output=String(result.output??'').slice(-6000);}
    if(name==='submit_work')details.submitted=Boolean(result.submitted);
  }
  return details;
}

function safeValue(value,mask) {
  if(typeof value==='string')return mask(value).replace(/\b(?:pk_|ghp_|github_pat_)[A-Za-z0-9_-]{8,}/g,'[secret masqué]');
  if(Array.isArray(value))return value.map(item=>safeValue(item,mask));
  if(value&&typeof value==='object')return Object.fromEntries(Object.entries(value).map(([key,item])=>[key,/^(authorization|api_?key|access_?token|password|secret)$/i.test(key)?'[secret masqué]':safeValue(item,mask)]));
  return value;
}

export function ticketLogs(ticket,{events=[],calls=[],outbox=[],mask=text=>text}={}) {
  const entries=[],runs=new Map(ticket.runs.map(run=>[run.id,run]));
  const loggedTools=new Set(events.filter(event=>event.kind==='tool_started'||event.kind==='tool_finished').map(event=>`${event.value.runId}:${event.value.messageIndex??'legacy'}:${event.value.toolCallId}`));
  for(const event of events) {
    const value=event.value??{},isTool=event.kind==='tool_started'||event.kind==='tool_finished';
    const type=isTool?'tool':event.kind.startsWith('sync_')?'sync':'workflow';
    let level=value.error||event.kind==='sync_error'||event.kind==='tests_finished'&&value.ok===false?'error':event.kind==='agent_waiting'||event.kind==='requirement_changed'||value.action==='block'||value.action==='revise'?'warning':['agent_delivered','completed','sync_completed','pr_published'].includes(event.kind)||value.action==='approve'?'success':'info';
    if(event.kind==='tool_finished')level=value.ok?'success':'error';
    const role=value.role??runs.get(value.runId)?.role;
    const title=isTool?`${toolTitles[value.name]??value.name} · ${event.kind==='tool_started'?'démarré':value.ok?'terminé':'échec'}`:titles[event.kind]??event.kind;
    const message=event.kind==='human_decision'?`${actions[value.action]??value.action} — ${value.actor??''}`:value.error??value.summary?.path??value.url??(value.revision?`Besoin V${value.revision}`:'');
    entries.push({id:`event:${event.seq}`,at:event.at,type,level,role,title,message,details:isTool?value.summary:value});
  }
  for(const call of calls) {
    const value=call.value??{},run=runs.get(call.run),usage=value.usage??{};
    const status=value.ok===true?'réussi':value.ok===false?'en erreur':run&&run.status!=='running'?'interrompu':'en cours';
    const tokens=usage.total_tokens??(usage.prompt_tokens!==undefined&&usage.completion_tokens!==undefined?usage.prompt_tokens+usage.completion_tokens:null);
    entries.push({id:`call:${call.id}`,at:call.at,type:'ai',level:value.ok===false?'error':value.ok===true?'success':status==='interrompu'?'warning':'info',role:run?.role,
      title:`Appel OpenRouter ${status}`,message:[value.model??'Modèle en attente',tokens!==null?`${tokens} tokens`:null,usage.cost!==undefined?`coût déclaré : ${usage.cost}`:null].filter(Boolean).join(' · '),
      details:{model:value.model,runId:call.run,usage,error:value.error,startedAt:call.at,finishedAt:value.finishedAt??null}});
  }
  // Earlier runs did not record per-tool timestamps. Reconstruct actions from
  // tool messages, label them as archives and never expose raw prompts/content.
  for(const run of ticket.runs) {
    const messages=run.messages??[];
    let index=0;
    for(let messageIndex=0;messageIndex<messages.length;messageIndex++) {
      const message=messages[messageIndex],results=new Map();
      for(let next=messageIndex+1;next<messages.length&&messages[next].role==='tool';next++)results.set(messages[next].tool_call_id,messages[next].content);
      for(const tool of message.tool_calls??[]) {
      if(loggedTools.has(`${run.id}:${messageIndex}:${tool.id}`)||loggedTools.has(`${run.id}:legacy:${tool.id}`))continue;
      let args={},result=null;
      try{args=JSON.parse(tool.function.arguments);}catch{}
      try{result=JSON.parse(results.get(tool.id));}catch{}
      const summary=summarizeTool(tool.function?.name,args,result),failed=Boolean(result?.error)||result?.ok===false;
      entries.push({id:`archive:${run.id}:${tool.id}:${index++}`,at:run.startedAt,type:'tool',level:failed?'error':result?'success':'info',role:run.role,archived:true,
        title:toolTitles[tool.function?.name]??tool.function?.name??'Action d’agent',message:summary.error??summary.path??summary.search??'',
        details:{...summary,note:'Action issue de l’historique. Heure exacte non enregistrée ; regroupée au début de l’exécution.'}});
      }
    }
  }
  for(const pending of outbox.filter(item=>item.ticket===ticket.id))entries.push({id:`pending:${pending.id}`,at:ticket.updatedAt,type:'sync',level:pending.error?'error':'warning',title:'Synchronisation en attente',message:`${pending.kind} · ${pending.attempts} tentative(s)`,details:{service:pending.kind,error:pending.error??null}});
  entries.sort((a,b)=>String(b.at??'').localeCompare(String(a.at??''))||a.id.localeCompare(b.id));
  return safeValue({ticketId:ticket.id,ticketName:ticket.name,status:ticket.status,role:ticket.stage,entries},mask);
}
