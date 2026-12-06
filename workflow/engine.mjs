import { randomUUID } from 'node:crypto';
import { businessSnapshot,newTicket,applyRevision,artifact,validateDecision,hash,LABELS } from './domain.mjs';
import { prepareWorkspace,captureDiff,checkpoint,git,runChecks } from './workspace.mjs';
import { redact } from './config.mjs';

export class Engine {
  constructor({store,profile,agent,clickup,github,getSettings,workspace=prepareWorkspace,checks=runChecks,diff=captureDiff,commit=checkpoint,head=(root)=>git(['rev-parse','HEAD'],root)}) {
    Object.assign(this,{store,profile,agent,clickup,github,getSettings,workspace,checks,diff,commit,head});this.busy=false;this.stopped=false;
    for(const ticket of store.list()) if(['working','publishing'].includes(ticket.status)) {
      ticket.status='paused';ticket.error='Arrêt pendant une exécution. Vérifier puis reprendre ; le travail est conservé.';store.save(ticket);
    }
  }
  ensure(id,revision,{allowReview=false}={}) {
    const current=this.store.get(id);
    if(this.stopped||!current||current.revision!==revision||(!allowReview&&current.status==='awaiting_change_approval')||current.status==='paused') {
      const error=new Error('Exécution interrompue : contexte modifié ou travail suspendu.');error.stale=true;throw error;
    }
    return current;
  }
  notify(ticket,key,text,role=ticket.stage,status='in progress') {
    this.store.enqueue(`cu:${ticket.id}:${key}`,ticket.id,'clickup',{key,text,role,status});
  }
  ingest(task) {
    const snapshot=businessSnapshot(task);
    let ticket=this.store.get(task.id);
    if((!snapshot.name||!snapshot.business)&&!ticket)return null;
    if(!ticket) {
      ticket=newTicket(task.id,snapshot);this.store.save(ticket);this.store.event(ticket.id,'ticket_created',{revision:1});
      this.notify(ticket,'created','Nouveau besoin reçu. L’agent PO prépare la clarification et le parcours.','po');
      this.notify(ticket,'root-created','AIDLS a reçu le besoin. Le parcours et les validations seront suivis dans les sous-tâches.','root');
    } else if(snapshot.sourceUpdated&&snapshot.sourceUpdated<(ticket.sourceUpdated??0)) {
      return ticket;
    } else if(applyRevision(ticket,snapshot)) {
      this.store.save(ticket);this.store.event(ticket.id,'requirement_changed',{revision:ticket.revision});
      if(ticket.pr)this.store.enqueue(`draft:${ticket.id}:${ticket.revision}`,ticket.id,'pr_draft',{pr:ticket.pr});
      this.notify(ticket,`change-v${ticket.revision}`,ticket.artifacts.at(-1).report,'po');
      this.notify(ticket,`root-change-v${ticket.revision}`,`V${ticket.revision} : les travaux sont suspendus jusqu’à décision sur le changement.`,'root');
    } else if(snapshot.sourceUpdated>(ticket.sourceUpdated??0)) {
      ticket.sourceUpdated=snapshot.sourceUpdated;this.store.save(ticket);
    }
    return ticket;
  }
  async sync() {
    if(!this.getSettings().clickupToken)return {configured:false};
    const tasks=await this.clickup.list();
    for(const task of tasks)this.ingest(task);
    this.store.meta('lastSync',new Date().toISOString());this.store.meta('syncError',null);
    return {count:tasks.length};
  }
  async ensureRemote(id,revision,options={}) {
    this.ensure(id,revision,options);
    const task=await this.clickup.task(id);
    const snapshot=businessSnapshot(task);
    this.ingest(task);
    if(!snapshot.business||!snapshot.name) {
      const error=new Error('Le besoin a été vidé dans ClickUp. Renseigner le ticket avant de reprendre.');error.stale=true;throw error;
    }
    return this.ensure(id,revision,options);
  }
  async flush() {
    if(this.flushing)return;
    this.flushing=true;
    try {
    for(const item of this.store.pending()) {
      try {
        const ticket=this.store.get(item.ticket);
        if(item.kind==='clickup') {
          if(!this.getSettings().clickupToken)continue;
          const role=item.value.role;
          let target=role==='root'?ticket.id:ticket.subtasks[role];
          if(!target) {
            target=await this.clickup.ensureSubtask(ticket,role);
            const fresh=this.store.get(ticket.id);fresh.subtasks[role]=target;this.store.save(fresh);
          }
          await this.clickup.commentOnce(target,item.value.key,item.value.text.slice(0,10000));
          await this.clickup.status(target,item.value.status);
        } else if(item.kind==='pr_draft') {
          await this.github.draft(item.value.pr);
        } else if(item.kind==='pr_comment') {
          await this.github.commentOnce(item.value.pr,item.value.key,item.value.text);
        }
        this.store.sent(item.id);
        this.store.event(ticket.id,'sync_completed',{service:item.kind,operation:item.value.key??item.id});
      }catch(error){const message=redact(error.message,this.getSettings());this.store.failed(item.id,message);if(!item.attempts||item.error!==message)this.store.event(item.ticket,'sync_error',{service:item.kind,error:message});}
    }
    }finally{this.flushing=false;}
  }
  async work(id) {
    let ticket=this.store.get(id),revision=ticket.revision,role=ticket.stage;
    const ensure=()=>this.ensure(id,revision);
    ticket.status='working';ticket.error=null;ticket.stages[role]={status:'working',revision};this.store.save(ticket);
    this.store.event(id,'agent_started',{role,revision});
    try {
      await this.workspace(this.profile,ticket);ensure();
      const fresh=this.store.get(id);fresh.worktree=ticket.worktree;fresh.branch=ticket.branch;fresh.baseSha=ticket.baseSha;this.store.save(fresh);ticket=fresh;
      this.store.event(id,'workspace_prepared',{role,revision,branch:ticket.branch,baseSha:ticket.baseSha});
      const active=ticket.runs.find(r=>r.id===ticket.activeRun&&r.role===role&&r.revision===revision);
      const resumeRun=active?.status==='interrupted'?active:null;
      const result=active?.status==='done'?active.result:await this.agent.run(ticket,role,ensure,{feedback:ticket.feedback??'',resumeRun});
      ensure();
      let checks=null;
      if(role==='developer') {
        this.store.event(id,'tests_started',{role,revision});
        checks=await this.checks(this.profile,ticket.worktree);ensure();
        this.store.event(id,'tests_finished',{role,revision,ok:checks.ok,output:checks.output.slice(-6000)});
        if(!checks.ok)throw new Error(`Tests du projet en échec. ${checks.output.slice(-12000)}`);
      }
      const diff=await this.diff(ticket.worktree,ticket.baseSha);ensure();
      await this.ensureRemote(id,revision);
      const sha=['frontend','developer'].includes(role)?await this.commit(ticket.worktree,`AIDLS ${id} V${revision} — ${role}`):await this.head(ticket.worktree);
      ensure();
      const current=this.store.get(id);
      const delivery=artifact(current,role,result.report,{kind:'delivery',route:result.route,acceptanceCriteria:result.acceptanceCriteria,diff,sha,checks,contentHash:hash([result.report,diff,sha])});
      current.artifacts.push(delivery);current.pendingArtifact=delivery.id;current.feedback='';current.activeRun=null;
      current.stages[role]={status:'awaiting_approval',revision,artifactId:delivery.id};
      current.status=role==='developer'?'publish_pending':'awaiting_approval';
      this.store.save(current);this.store.event(id,'agent_delivered',{role,revision,artifactId:delivery.id});
      this.notify(current,`artifact-${delivery.id}`,`${LABELS[role]} — V${revision}\n${delivery.report}\n\nValidation humaine attendue dans http://127.0.0.1:${this.getSettings().port}.`,role);
      if(role==='developer')await this.publish(id);
    }catch(error) {
      if(error.stale)return;
      const current=this.store.get(id);
      if(current?.revision!==revision||current.status==='awaiting_change_approval'||current.status==='paused')return;
      current.resumeStatus=current.status==='publish_pending'?'publish_pending':'queued';
      current.status=/Configurer|OpenRouter|Budget IA|HTTP|fetch|network|timeout|aborted/i.test(error.message)?'waiting_api':'blocked';
      current.error=redact(error.message,this.getSettings());this.store.save(current);this.store.event(id,'agent_waiting',{role,error:current.error});
    }
  }
  prBody(ticket) {
    const delivery=[...ticket.artifacts].reverse().find(a=>a.role==='developer'&&a.revision===ticket.revision&&a.kind==='delivery');
    const approvals=ticket.approvals.filter(a=>a.revision===ticket.revision&&a.action==='approve');
    return [`## Besoin\n[${ticket.name}](${ticket.url}) — révision V${ticket.revision}`,`## Résultat\n${delivery?.report??''}`,
      `## Vérifications locales\n\n\`\`\`text\n${delivery?.checks?.output?.slice(-12000)??'En attente'}\n\`\`\``,
      `## Validations\n${approvals.map(a=>`- ${LABELS[a.role]} : ${a.actor}, ${a.at}, livrable ${a.artifactId}`).join('\n')||'En attente'}`,
      'Démonstration mono-utilisateur : les validations métier et techniques sont tracées dans AIDLS ; elles ne constituent pas une revue indépendante GitHub. Aucune fusion automatique.'].join('\n\n');
  }
  async publish(id) {
    const ticket=this.store.get(id),revision=ticket.revision;
    const ensure=()=>this.ensure(id,revision);
    await this.ensureRemote(id,revision);
    this.store.event(id,'pr_publication_started',{role:'developer',revision,branch:ticket.branch});
    const pr=await this.github.publish(ticket,this.prBody(ticket),ensure);
    try {await this.ensureRemote(id,revision);}catch(error){await this.github.draft(pr);throw error;}
    const current=this.store.get(id);current.pr=pr;current.status='awaiting_approval';current.resumeStatus=null;
    this.store.save(current);
    this.notify(current,`pr-${revision}-${pr.head}`,`PR brouillon : ${pr.url}\nTests locaux réussis. Validation technique attendue. CI contrôlée sur ${pr.head}.`,'developer');
    this.notify(current,`root-pr-${revision}-${pr.head}`,`PR brouillon pour V${revision} : ${pr.url}\nTests locaux réussis ; validation technique et acceptation PO attendues.`,'root');
    this.store.event(id,'pr_published',{url:pr.url,sha:pr.head});
  }
  async decide(id,decision) {
    const before=this.store.get(id);if(!before)throw new Error('Ticket introuvable.');
    await this.ensureRemote(id,decision.revision,{allowReview:true});
    const ticket=this.store.get(id),item=validateDecision(ticket,decision);
    const approval={id:randomUUID(),artifactId:item.id,revision:ticket.revision,role:decision.role,action:decision.action,comment:String(decision.comment??''),actor:this.profile.human,mode:'single-human-role-demo',at:new Date().toISOString()};
    ticket.approvals.push(approval);ticket.error=null;
    if(decision.action==='block') {ticket.status='blocked';ticket.resumeStatus=item.kind==='impact'?'awaiting_change_approval':null;ticket.feedback=approval.comment;ticket.error=approval.comment;}
    else if(decision.action==='revise') {
      ticket.status='queued';ticket.feedback=approval.comment;ticket.accepted=false;
      if(item.kind==='acceptance')ticket.stage='developer';
      if(ticket.stages[ticket.stage])ticket.stages[ticket.stage].status='needs_review';
      if(item.kind==='impact')ticket.status='awaiting_change_approval';
    } else if(item.kind==='impact') {
      ticket.stage='po';ticket.route=['po','architect','frontend','developer'];ticket.status='queued';ticket.stages={};ticket.feedback=approval.comment;
    } else if(item.kind==='acceptance') {
      ticket.accepted=true;ticket.status='waiting_ci';
    } else {
      ticket.stages[item.role].status='approved';
      if(item.role==='po')ticket.route=['po',...item.route];
      const index=ticket.route.indexOf(item.role),next=ticket.route[index+1];
      if(next) {ticket.stage=next;ticket.status=ticket.pauseAfterStage?'paused':'queued';}
      else {
        const acceptance=artifact(ticket,'po',`Acceptation finale de V${ticket.revision}.\n\n${this.prBody(ticket)}\n\nVérifier le comportement de l’application dans l’espace de travail du ticket et les critères d’acceptation approuvés.`,{kind:'acceptance',sha:item.sha});
        ticket.artifacts.push(acceptance);ticket.pendingArtifact=acceptance.id;ticket.status='awaiting_acceptance';
      }
    }
    this.store.save(ticket);this.store.event(id,'human_decision',approval);
    const text=`${LABELS[decision.role]} — ${decision.action} — V${ticket.revision}\n${approval.actor}\nLivrable : ${item.id}\n${approval.comment}`;
    this.notify(ticket,`decision-${approval.id}`,text,item.role,decision.action==='approve'&&item.kind==='delivery'?'complete':'in progress');
    if(ticket.pr) {
      this.store.enqueue(`gh:${approval.id}`,id,'pr_comment',{pr:ticket.pr,key:approval.id,text});
      if(decision.action!=='approve')this.store.enqueue(`draft:${approval.id}`,id,'pr_draft',{pr:ticket.pr});
    }
    if(ticket.status==='awaiting_acceptance')this.notify(ticket,`acceptance-${ticket.pendingArtifact}`,'Validation technique enregistrée. Acceptation métier finale attendue du PO.','po');
    return ticket;
  }
  resume(id,{comment='',restartAgent=false}={}) {
    const ticket=this.store.get(id);if(!ticket)throw new Error('Ticket introuvable.');
    if(!['paused','blocked','waiting_api'].includes(ticket.status))throw new Error('Cette tâche ne peut pas être reprise dans son état actuel.');
    if(restartAgent) {
      const previous=ticket.runs.find(run=>run.id===ticket.activeRun);
      if(previous&&previous.status!=='done'){previous.status='superseded';previous.supersededAt=new Date().toISOString();}
      ticket.activeRun=null;
    }
    ticket.status=ticket.resumeStatus??'queued';ticket.resumeStatus=null;ticket.feedback=comment||ticket.feedback||ticket.error||'';ticket.error=null;
    // Resume interrupted runs from their persisted messages; human revision requests create a new run.
    this.store.save(ticket);this.store.event(id,'resumed',{comment,restartAgent});return ticket;
  }
  async finish(id) {
    const ticket=this.store.get(id),revision=ticket.revision;
    if(!ticket.accepted||!ticket.pr)return;
    const ci=await this.github.ci(ticket.pr,ticket.pr.head);this.ensure(id,revision);
    let current=this.store.get(id);current.ci=ci;this.store.save(current);
    if(ci.state==='failure'||ci.state==='stale') {
      current.status='blocked';current.stage='developer';current.accepted=false;current.error=`CI ${ci.state} : vérifier la PR et reprendre le développeur.`;this.store.save(current);return;
    }
    if(ci.state!=='success')return;
    await this.ensureRemote(id,revision);
    await this.github.ready(ticket.pr);
    try {await this.ensureRemote(id,revision);}catch(error){await this.github.draft(ticket.pr);throw error;}
    current=this.store.get(id);current.status='complete';current.ready=true;this.store.save(current);
    this.notify(current,`complete-v${revision}`,'Livraison terminée : tests locaux et CI réussis, validation technique et acceptation PO enregistrées. PR prête pour revue : '+current.pr.url,'po','complete');
    this.notify(current,`root-complete-v${revision}`,`V${revision} livrée : tests locaux et CI réussis, décisions humaines enregistrées. PR prête pour revue : ${current.pr.url}`,'root','complete');
    this.store.event(id,'completed',{pr:current.pr.url,revision});
  }
  async tick({sync=true}={}) {
    if(this.busy||this.stopped)return;this.busy=true;
    try {
      if(sync)try{await this.sync();}catch(error){this.store.meta('syncError',redact(error.message,this.getSettings()));}
      await this.flush();
      const candidate=this.store.list().find(t=>['queued','publish_pending','waiting_ci'].includes(t.status));
      if(candidate) {
        try {
          if(candidate.status==='queued')await this.work(candidate.id);
          else if(candidate.status==='publish_pending')await this.publish(candidate.id);
          else await this.finish(candidate.id);
        }catch(error){
          if(!error.stale){const t=this.store.get(candidate.id);t.resumeStatus=candidate.status;t.status='waiting_api';t.error=redact(error.message,this.getSettings());this.store.save(t);}
        }
      }
      await this.flush();
    }finally{this.busy=false;}
  }
}
