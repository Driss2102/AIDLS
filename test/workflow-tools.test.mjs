import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdirSync,mkdtempSync,writeFileSync,readFileSync,existsSync,rmSync,symlinkSync } from 'node:fs';
import { resolve,relative } from 'node:path';
import { execFileSync } from 'node:child_process';
import { Store } from '../workflow/store.mjs';
import { AgentRunner,executeTool,toolsForRole } from '../workflow/agent.mjs';
import { allowedPath,prepareWorkspace,cleanEnvironment,runChecks,command } from '../workflow/workspace.mjs';
import { newTicket,businessSnapshot } from '../workflow/domain.mjs';
import { saveSettings,settings } from '../workflow/config.mjs';

function fixture(t) {
  const parent=resolve('.runtime','tests');mkdirSync(parent,{recursive:true});const root=mkdtempSync(resolve(parent,'tools-'));
  t.after(()=>{assert.ok(!relative(parent,root).startsWith('..'));rmSync(root,{recursive:true,force:true});});
  mkdirSync(resolve(root,'public'));mkdirSync(resolve(root,'context'));
  writeFileSync(resolve(root,'public/app.js'),'export const ready = true;\n');writeFileSync(resolve(root,'context/doc.md'),'Projet de démonstration.');
  execFileSync('git',['init','-b','base'],{cwd:root,windowsHide:true});
  execFileSync('git',['add','.'],{cwd:root,windowsHide:true});execFileSync('git',['-c','user.name=Test','-c','user.email=test@localhost','commit','-m','base'],{cwd:root,windowsHide:true});
  const profile={id:'test',root,baseRef:'base',name:'Test',contextFiles:['context/doc.md'],readPaths:['public/','context/'],writePaths:{po:[],architect:[],frontend:['public/'],developer:['public/']},commands:{check:[process.execPath,'-e','if(process.env.OPENROUTER_API_KEY)process.exit(1)']},limits:{daily:40,ticket:20,role:6,testCorrections:2}};
  const ticket=newTicket('task1',businessSnapshot({id:'task1',name:'Besoin',description:'Créer une interface.'}));ticket.worktree=root;ticket.status='working';
  const store=new Store();store.save(ticket);t.after(()=>store.close());
  return {root,profile,ticket,store};
}
test('les agents écrivent seulement les chemins autorisés et ne peuvent traverser un lien symbolique',t=>{
  const f=fixture(t);
  assert.throws(()=>allowedPath(f.root,'../secret',['public/']),/interdit/);
  assert.throws(()=>allowedPath(f.root,'public/../context/doc.md',['public/']),/interdit/);
  assert.throws(()=>allowedPath(f.root,'public/.env.local',['public/'],{write:true}),/interdit/);
  assert.throws(()=>allowedPath(f.root,'workflow/server.mjs',['public/'],{write:true}),/non autorisé/);
  symlinkSync(resolve(f.root,'context'),resolve(f.root,'public','link'),'junction');
  assert.throws(()=>allowedPath(f.root,'public/link/doc.md',['public/']),/liens symboliques/);
});
test('un outil frontend effectue réellement une modification ; PO et architecte restent en lecture seule',async t=>{
  const f=fixture(t);
  await executeTool(f.profile,f.ticket,'frontend','write_file',{path:'public/app.js',content:'export const ready = false;'},()=>{});
  assert.match(readFileSync(resolve(f.root,'public/app.js'),'utf8'),/false/);
  await assert.rejects(executeTool(f.profile,f.ticket,'po','write_file',{path:'public/app.js',content:'interdit'},()=>{}),/non autorisé/);
  assert.equal((await executeTool(f.profile,f.ticket,'architect','list_files',{},()=>{})).files.length,2);
});
test('la préparation crée une branche et un worktree par ticket sans modifier la base',async t=>{
  const f=fixture(t);f.ticket.worktree=null;
  await prepareWorkspace(f.profile,f.ticket);
  assert.ok(existsSync(resolve(f.ticket.worktree,'.git')));assert.equal(f.ticket.branch,'aidls/task1');
  assert.equal(execFileSync('git',['branch','--show-current'],{cwd:f.root,encoding:'utf8'}).trim(),'base');
});
test('boucle réelle d’agent : lecture, écriture locale, livraison et modèle utilisé persisté',async t=>{
  const f=fixture(t);let call=0;
  const tool=(id,name,args)=>({id,type:'function',function:{name,arguments:JSON.stringify(args)}});
  const responses=[
    {tool_calls:[tool('1','read_file',{path:'public/app.js'})]},
    {tool_calls:[tool('2','write_file',{path:'public/app.js',content:'export const delivered = true;'})]},
    {tool_calls:[tool('3','submit_work',{report:'Interface implémentée.'})]}
  ];
  const runner=new AgentRunner({store:f.store,profile:f.profile,getSettings:()=>({openrouterKey:'test',model:'openrouter/free'}),wait:async()=>{},request:async()=>({model:'test/free',usage:{total_tokens:12},choices:[{message:{role:'assistant',...responses[call++]}}]})});
  const result=await runner.run(f.ticket,'frontend',()=>{});
  assert.equal(result.report,'Interface implémentée.');assert.equal(call,3);
  assert.match(readFileSync(resolve(f.root,'public/app.js'),'utf8'),/delivered/);
  assert.equal(f.store.calls('task1').length,3);assert.equal(f.store.calls('task1')[0].value.model,'test/free');
  const toolEvents=f.store.events('task1').filter(event=>event.kind==='tool_finished');
  assert.deepEqual(toolEvents.map(event=>event.value.name).sort(),['read_file','submit_work','write_file']);
  assert.equal(toolEvents.find(event=>event.value.name==='write_file').value.summary.path,'public/app.js');
  assert.doesNotMatch(JSON.stringify(toolEvents),/export const delivered/);
});
test('une réponse ancienne ne peut déclencher aucun outil après changement de contexte',async t=>{
  const f=fixture(t);let stale=false;
  const runner=new AgentRunner({store:f.store,profile:f.profile,getSettings:()=>({openrouterKey:'test',model:'openrouter/free'}),wait:async()=>{},request:async()=>{stale=true;return {choices:[{message:{tool_calls:[{id:'1',type:'function',function:{name:'write_file',arguments:JSON.stringify({path:'public/stale.js',content:'obsolete'})}}]}}]};}});
  await assert.rejects(runner.run(f.ticket,'frontend',()=>{if(stale)throw new Error('ancienne révision');}),/ancienne révision/);
  assert.equal(existsSync(resolve(f.root,'public/stale.js')),false);
});
test('limite par rôle : aucune boucle infinie si le modèle ignore le format attendu',async t=>{
  const f=fixture(t);f.profile.limits.role=2;
  const runner=new AgentRunner({store:f.store,profile:f.profile,getSettings:()=>({openrouterKey:'test',model:'openrouter/free'}),wait:async()=>{},request:async()=>({choices:[{message:{content:'pas de JSON'}}]})});
  await assert.rejects(runner.run(f.ticket,'po',()=>{}),/Budget IA/);assert.equal(f.store.calls('task1').length,2);
});
test('les modèles payants sont refusés avant tout appel',async t=>{
  const f=fixture(t);let calls=0;
  const runner=new AgentRunner({store:f.store,profile:f.profile,getSettings:()=>({openrouterKey:'test',model:'paid/model'}),wait:async()=>{},request:async()=>{calls++;}});
  await assert.rejects(runner.run(f.ticket,'po',()=>{}),/payant/);assert.equal(calls,0);
});
test('les commandes de vérification ne reçoivent pas les secrets du coordinateur',async t=>{
  const f=fixture(t),previous=process.env.OPENROUTER_API_KEY;
  process.env.OPENROUTER_API_KEY='private-test';
  try {assert.equal(cleanEnvironment().OPENROUTER_API_KEY,undefined);assert.equal((await runChecks(f.profile,f.root)).ok,true);}finally{if(previous===undefined)delete process.env.OPENROUTER_API_KEY;else process.env.OPENROUTER_API_KEY=previous;}
});
test('configuration locale : secrets conservés hors du profil et modèle payant rejeté',t=>{
  const f=fixture(t);saveSettings({OPENROUTER_API_KEY:'test-private'},f.root);
  assert.equal(settings(f.root).openrouterKey,'test-private');
  assert.throws(()=>saveSettings({OPENROUTER_MODEL:'paid/model'},f.root),/gratuits/);
});

test('les permissions Node refusent la lecture hors du répertoire autorisé',async t=>{
  const f=fixture(t);
  const result=await command([process.execPath,'--permission',`--allow-fs-read=${resolve(f.root,'public')}`,'--input-type=module','-e',"import { readFileSync } from 'node:fs'; readFileSync('context/doc.md');"],f.root);
  assert.equal(result.ok,false);assert.match(result.output,/ERR_ACCESS_DENIED/);
});

test('le PO reçoit seulement la livraison métier, avec route et critères obligatoires',async t=>{
  const f=fixture(t);let calls=0;
  const runner=new AgentRunner({store:f.store,profile:f.profile,getSettings:()=>({openrouterKey:'test',model:'openrouter/free'}),wait:async()=>{},request:async payload=>{
    calls++;assert.deepEqual(payload.tools.map(tool=>tool.function.name),['submit_work']);
    assert.equal(payload.tool_choice.function.name,'submit_work');
    assert.deepEqual(payload.tools[0].function.parameters.required,['report','route','acceptanceCriteria']);
    return {choices:[{message:{tool_calls:[{id:'po',type:'function',function:{name:'submit_work',arguments:JSON.stringify({report:'Besoin clarifié',route:['developer'],acceptanceCriteria:['Le besoin est satisfait.']})}}]}}]};
  }});
  assert.equal((await runner.run(f.ticket,'po',()=>{})).report,'Besoin clarifié');assert.equal(calls,1);
  assert.equal(toolsForRole('architect').some(tool=>tool.function.name==='run_checks'),false);
});

test('le dernier appel autorisé est réservé à la livraison pour éviter une exploration sans fin',async t=>{
  const f=fixture(t);f.profile.limits.role=2;let calls=0;
  const runner=new AgentRunner({store:f.store,profile:f.profile,getSettings:()=>({openrouterKey:'test',model:'openrouter/free'}),wait:async()=>{},request:async payload=>{
    if(++calls===1)return {choices:[{message:{tool_calls:[{id:'read',type:'function',function:{name:'read_file',arguments:'{"path":"public/app.js"}'}}]}}]};
    assert.deepEqual(payload.tools.map(tool=>tool.function.name),['submit_work']);assert.equal(payload.tool_choice.function.name,'submit_work');
    return {choices:[{message:{tool_calls:[{id:'done',type:'function',function:{name:'submit_work',arguments:'{"report":"Analyse terminée"}'}}]}}]};
  }});
  assert.equal((await runner.run(f.ticket,'architect',()=>{})).report,'Analyse terminée');assert.equal(calls,2);
});
