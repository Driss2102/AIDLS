import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdirSync,mkdtempSync,rmSync } from 'node:fs';
import { resolve,relative } from 'node:path';
import { Store } from '../workflow/store.mjs';
import { Engine } from '../workflow/engine.mjs';
import { businessSnapshot,newTicket,applyRevision,artifact,validateDecision } from '../workflow/domain.mjs';
import { ClickUp,GitHub } from '../workflow/integrations.mjs';

const task=(description='Délai minimal : 24 h.')=>({id:'task1',name:'Annulation',description,url:'https://app.clickup.com/t/task1'});
function fixture(t,{route=['architect','frontend','developer'],agent=null}={}) {
  const store=new Store();t.after(()=>store.close());
  let source=task(),sha='base';
  const profile={id:'demo',root:process.cwd(),human:'Driss (démo)',limits:{daily:40,ticket:20,role:6,testCorrections:2}};
  const counts={calls:[],comments:[],ready:0,draft:0};
  const clickup={list:async()=>[source],task:async()=>source,ensureSubtask:async(_,role)=>'sub-'+role,commentOnce:async(...args)=>counts.comments.push(args),status:async()=>{}};
  const github={publish:async()=>({number:1,url:'https://github.com/Driss2102/AIDLS/pull/1',head:sha,draft:true}),ci:async()=>({state:'success'}),ready:async()=>{counts.ready++;},draft:async()=>{counts.draft++;},commentOnce:async()=>{}};
  const getSettings=()=>({clickupToken:'test',githubToken:'test',openrouterKey:'test',port:3030});
  const engine=new Engine({store,profile,getSettings,clickup,github,
    agent:agent??{run:async(ticket,role)=>{counts.calls.push(role);return {report:`Livrable ${role} V${ticket.revision}`,route,acceptanceCriteria:['Le délai est respecté.']};}},
    workspace:async(_,ticket)=>{ticket.worktree='fixture';ticket.branch='aidls/task1';ticket.baseSha='base';},
    diff:async()=>'+ code de démonstration',checks:async()=>({ok:true,output:'Tests réussis'}),commit:async()=>sha='commit-'+counts.calls.length,head:async()=>sha
  });
  return {store,engine,counts,github,clickup,setSource:value=>{source=value;}};
}
async function decide(f,action='approve',comment='') {
  const t=f.store.get('task1'),item=t.artifacts.find(a=>a.id===t.pendingArtifact);
  return f.engine.decide(t.id,{revision:t.revision,artifactId:item.id,role:item.role,action,comment});
}

test('parcours complet : quatre agents, quatre validations, acceptation PO puis CI avant livraison',async t=>{
  const f=fixture(t);await f.engine.tick();
  assert.equal(f.store.get('task1').status,'awaiting_approval');
  for(const role of ['po','architect','frontend','developer']) {
    assert.equal(f.store.get('task1').stage,role);
    await decide(f);
    if(role!=='developer')await f.engine.tick({sync:false});
  }
  assert.equal(f.store.get('task1').status,'awaiting_acceptance');
  assert.equal(f.counts.ready,0);
  await decide(f);await f.engine.tick({sync:false});
  assert.equal(f.store.get('task1').status,'complete');
  assert.deepEqual(f.counts.calls,['po','architect','frontend','developer']);
  assert.equal(f.store.get('task1').approvals.length,5);assert.equal(f.counts.ready,1);
});

test('le parcours court omet architecture et frontend mais conserve tests et validations finales',async t=>{
  const f=fixture(t,{route:['developer']});await f.engine.tick();await decide(f);await f.engine.tick({sync:false});
  assert.deepEqual(f.store.get('task1').route,['po','developer']);
  assert.deepEqual(f.counts.calls,['po','developer']);
  assert.equal(f.store.get('task1').status,'awaiting_approval');
});

test('une demande de correction crée un nouveau livrable ; une ancienne approbation est refusée',async t=>{
  const f=fixture(t);await f.engine.tick();const old=f.store.get('task1').pendingArtifact;
  await decide(f,'revise','Préciser le seuil inclusif.');await f.engine.tick({sync:false});
  assert.notEqual(f.store.get('task1').pendingArtifact,old);
  await assert.rejects(f.engine.decide('task1',{role:'po',revision:1,artifactId:old,action:'approve'}),/périmée/);
  assert.equal(f.store.get('task1').status,'awaiting_approval');
});

test('changement 24 h → 2 h : suspension, refus de la décision V1 et reprise explicitement approuvée',async t=>{
  const f=fixture(t);await f.engine.tick();await decide(f);await f.engine.tick({sync:false});
  const old=f.store.get('task1');f.setSource(task('Délai minimal : 2 h.'));await f.engine.sync();
  let current=f.store.get('task1');assert.equal(current.revision,2);assert.equal(current.status,'awaiting_change_approval');
  await assert.rejects(f.engine.decide('task1',{revision:1,role:'architect',artifactId:old.pendingArtifact,action:'approve'}));
  const calls=f.counts.calls.length;await f.engine.tick({sync:false});assert.equal(f.counts.calls.length,calls);
  await decide(f);assert.equal(f.store.get('task1').stage,'po');await f.engine.tick({sync:false});
  assert.equal(f.store.get('task1').status,'awaiting_approval');assert.equal(f.store.get('task1').revision,2);
});

test('un changement arrivé pendant un appel IA empêche la publication de son ancien résultat',async t=>{
  let release,started;
  const began=new Promise(r=>started=r),pending=new Promise(r=>release=r);
  const f=fixture(t,{agent:{run:async()=>{started();await pending;return {report:'ancienne réponse',route:['developer']};}}});
  f.engine.ingest(task());const work=f.engine.tick({sync:false});await began;
  f.setSource(task('Délai minimal : 2 h.'));await f.engine.sync();release();await work;
  const current=f.store.get('task1');assert.equal(current.status,'awaiting_change_approval');
  assert.equal(current.artifacts.filter(a=>a.report==='ancienne réponse').length,0);
});

test('un changement remet la PR en brouillon et invalide l’acceptation précédente',async t=>{
  const f=fixture(t,{route:['developer']});await f.engine.tick();await decide(f);await f.engine.tick({sync:false});
  await decide(f);await decide(f);
  f.setSource(task('Délai minimal : 2 h.'));await f.engine.sync();await f.engine.flush();
  assert.equal(f.counts.draft,1);assert.equal(f.store.get('task1').accepted,false);
  assert.equal(f.store.get('task1').status,'awaiting_change_approval');
});

test('CI en échec : aucune livraison ni passage en prêt pour revue',async t=>{
  const f=fixture(t,{route:['developer']});f.github.ci=async()=>({state:'failure'});
  await f.engine.tick();await decide(f);await f.engine.tick({sync:false});await decide(f);await decide(f);await f.engine.tick({sync:false});
  assert.equal(f.store.get('task1').status,'blocked');assert.equal(f.counts.ready,0);
});

test('les changements de suivi ne créent pas de révision ; un snapshot distant ancien est ignoré',async t=>{
  const f=fixture(t);f.engine.ingest({...task('Besoin\n\n## Suivi de livraison\nPR A'),date_updated:'20'});
  f.engine.ingest({...task('Besoin\n\n## Suivi de livraison\nPR B'),date_updated:'21'});
  assert.equal(f.store.get('task1').revision,1);
  f.engine.ingest({...task('Un ancien besoin'),date_updated:'10'});assert.equal(f.store.get('task1').revision,1);
});

test('une question sur le changement ne permet pas de contourner l’approbation à la reprise',async t=>{
  const f=fixture(t);await f.engine.tick();f.setSource(task('2 h'));await f.engine.sync();
  await decide(f,'block','Confirmer ce changement.');f.engine.resume('task1');
  assert.equal(f.store.get('task1').status,'awaiting_change_approval');
});

test('la pause après validation empêche le lancement automatique du rôle suivant',async t=>{
  const f=fixture(t);await f.engine.tick();const ticket=f.store.get('task1');ticket.pauseAfterStage=true;f.store.save(ticket);
  await decide(f);await f.engine.tick({sync:false});assert.equal(f.store.get('task1').status,'paused');
  assert.equal(f.counts.calls.length,1);f.engine.resume('task1');await f.engine.tick({sync:false});assert.equal(f.counts.calls.length,2);
});

test('SQLite conserve le travail après redémarrage et les appels échoués comptent dans les quotas',t=>{
  const parent=resolve('.runtime','tests');mkdirSync(parent,{recursive:true});const root=mkdtempSync(resolve(parent,'persistence-'));
  let store;
  t.after(()=>{store?.close();assert.ok(!relative(parent,root).startsWith('..'));rmSync(root,{recursive:true,force:true});});
  store=new Store(resolve(root,'state.sqlite'));const ticket=newTicket('task1',businessSnapshot(task()));ticket.status='working';store.save(ticket);
  const id=store.reserveCall('task1','run1',{daily:1,ticket:2,role:2});store.finishCall(id,{ok:false});store.close();
  store=new Store(resolve(root,'state.sqlite'));
  new Engine({store,profile:{},getSettings:()=>({})});assert.equal(store.get('task1').status,'paused');
  assert.throws(()=>store.reserveCall('task1','run2',{daily:1,ticket:2,role:2}),/Budget IA/);assert.equal(store.calls().length,1);
});

test('synchronisations répétées : un seul ticket et un seul message de création dans l’outbox',async t=>{
  const f=fixture(t);await f.engine.sync();await f.engine.sync();assert.equal(f.store.list().length,1);assert.equal(f.store.pending().length,2);
  await f.engine.flush();await f.engine.flush();assert.equal(f.counts.comments.length,2);
});

test('ClickUp : après une réponse réseau perdue, un commentaire déjà écrit est retrouvé',async()=>{
  const client=new ClickUp({},()=>({}));const comments=[];let writes=0;
  client.request=async(_path,method,body)=>{
    if(method==='POST'){writes++;comments.push({comment_text:body.comment_text});throw new Error('réponse perdue');}
    return {comments};
  };
  await assert.rejects(client.commentOnce('task','same-key','texte'));
  await client.commentOnce('task','same-key','texte');assert.equal(writes,1);
});

test('une erreur GraphQL ne peut pas être enregistrée comme passage en prêt réussi',async()=>{
  const client=new GitHub({},()=>({}));client.repo=async()=>({draft:true,node_id:'node'});client.request=async()=>({errors:[{message:'permission refusée'}]});
  await assert.rejects(client.ready({number:1}),/permission refusée/);
});

test('reprise après livraison IA persistée : le résultat est réutilisé sans nouvel appel au modèle',async t=>{
  const f=fixture(t);const ticket=f.engine.ingest(task());
  ticket.activeRun='finished-before-crash';ticket.runs.push({id:ticket.activeRun,role:'po',revision:1,status:'done',result:{report:'Résultat déjà sauvegardé',route:['developer'],acceptanceCriteria:['Seuil respecté']}});f.store.save(ticket);
  await f.engine.tick({sync:false});
  assert.equal(f.counts.calls.length,0);assert.equal(f.store.get('task1').artifacts.at(-1).report,'Résultat déjà sauvegardé');
});

test('GitHub réutilise la session Git en mémoire et une clé explicite reste prioritaire',async()=>{
  let configured='',calls=0;
  const client=new GitHub({root:'.',repository:'owner/repo'},()=>({githubToken:configured}),async()=>{calls++;return 'existing-git-session';});
  assert.equal(await client.getToken(),'existing-git-session');assert.equal(await client.getToken(),'existing-git-session');assert.equal(calls,1);
  configured='explicit-key';assert.equal(await client.getToken(),'explicit-key');assert.equal(calls,1);
});

test('vider le besoin suspend aussi le travail et aucune reprise n’est approuvée avant sa restauration',async t=>{
  const f=fixture(t);await f.engine.tick();f.setSource(task(''));await f.engine.sync();
  assert.equal(f.store.get('task1').status,'awaiting_change_approval');assert.equal(f.store.get('task1').revision,2);
  await assert.rejects(decide(f),/vidé/);assert.equal(f.store.get('task1').status,'awaiting_change_approval');
});
