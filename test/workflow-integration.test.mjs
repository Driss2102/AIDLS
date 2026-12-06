import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdirSync,mkdtempSync,rmSync,readFileSync } from 'node:fs';
import { resolve,relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Store } from '../workflow/store.mjs';
import { AgentRunner } from '../workflow/agent.mjs';
import { Engine } from '../workflow/engine.mjs';
import { git,command } from '../workflow/workspace.mjs';

test('intégration locale : quatre profils IA, vrai worktree, changements métier, tests et commit sans toucher à la base',async t=>{
  const sourceRoot=fileURLToPath(new URL('../',import.meta.url)),parent=resolve(sourceRoot,'.runtime/tests');mkdirSync(parent,{recursive:true});
  const fixture=mkdtempSync(resolve(parent,'integration-')),root=resolve(fixture,'repository');
  const cloned=await command(['git','clone','--local','--no-hardlinks',sourceRoot,root],sourceRoot);
  assert.equal(cloned.ok,true,cloned.output);
  const store=new Store();
  t.after(()=>{store.close();assert.ok(!relative(parent,fixture).startsWith('..'));rmSync(fixture,{recursive:true,force:true});});
  const original=JSON.parse(readFileSync(resolve(sourceRoot,'profiles/webs.json'),'utf8'));
  // CI checks out a detached HEAD; a commit ref works both locally and on CI.
  const baseRef=await git(['rev-parse','HEAD'],root);
  const profile={...original,root,baseRef,human:'Test automatisé — validation simulée'};
  const settings=()=>({openrouterKey:'test-only',model:'openrouter/free',clickupToken:'test-only',port:3030});
  const task={id:'integration1',name:'Adapter le délai à 2 h',description:'Délai minimal : 2 h. Mettre à jour la règle et l’interface, conserver le seuil inclusif.'};
  const calls={};let ready=0;
  const tool=(id,name,args)=>({id,type:'function',function:{name,arguments:JSON.stringify(args)}});
  const request=async payload=>{
    const role=JSON.parse(payload.messages[1].content).role,n=calls[role]=(calls[role]??0)+1;
    let tools;
    if(role==='po')tools=[tool('po','submit_work',{report:'Adapter le délai et vérifier le comportement frontend.',route:['architect','frontend','developer'],acceptanceCriteria:['À 2 h exactement : autorisé. À 1 h : refusé.']})];
    if(role==='architect')tools=[tool('architecture','submit_work',{report:'Conserver le contrat API et mettre à jour la politique, les exigences et le contexte des tâches.'})];
    if(role==='frontend')tools=n===1?[tool('read-ui','read_file',{path:'public/app.js'})]:[
      tool('write-ui','write_file',{path:'public/app.js',content:readFileSync(resolve(root,'public/app.js'),'utf8')+"\npolicyLabel.title = 'Règle validée par le PO';\n"}),
      tool('ui-delivery','submit_work',{report:'Le frontend affiche la politique renvoyée par l’API et explicite sa provenance.'})
    ];
    if(role==='developer') {
      if(n===1)tools=['src/cancellation-policy.mjs','context/requirements.json','context/Task.yaml'].map((path,i)=>tool('read-'+i,'read_file',{path}));
      else if(n===2) {
        const policy=readFileSync(resolve(root,'src/cancellation-policy.mjs'),'utf8').replace('version: 1','version: 2').replace('NoticeHours: 24','NoticeHours: 2');
        const requirements=JSON.parse(readFileSync(resolve(root,'context/requirements.json'),'utf8'));requirements['REQ-07'].version=2;requirements['REQ-07'].minCancellationNoticeHours=2;
        const tasks=readFileSync(resolve(root,'context/Task.yaml'),'utf8').replaceAll('context_version: 1','context_version: 2');
        tools=[tool('write-policy','write_file',{path:'src/cancellation-policy.mjs',content:policy}),tool('write-requirements','write_file',{path:'context/requirements.json',content:JSON.stringify(requirements,null,2)+'\n'}),tool('write-tasks','write_file',{path:'context/Task.yaml',content:tasks}),tool('check','run_checks',{})];
      } else tools=[tool('dev-delivery','submit_work',{report:'La politique V2 est implémentée et les vérifications réussissent.'})];
    }
    assert.ok(tools,'Un rôle inattendu ne doit pas être lancé.');
    return {model:'mock/free',usage:{total_tokens:10},choices:[{message:{role:'assistant',tool_calls:tools}}]};
  };
  const agent=new AgentRunner({store,profile,getSettings:settings,request,wait:async()=>{}});
  const clickup={list:async()=>[task],task:async()=>task,ensureSubtask:async(_,role)=>'sub-'+role,commentOnce:async()=>{},status:async()=>{}};
  const github={publish:async ticket=>({number:1,url:'https://example.test/pull/1',head:await git(['rev-parse','HEAD'],ticket.worktree)}),ci:async()=>({state:'success'}),ready:async()=>{ready++;},commentOnce:async()=>{},draft:async()=>{}};
  const engine=new Engine({store,profile,agent,clickup,github,getSettings:settings});
  const approve=async()=>{
    const ticket=store.get(task.id),item=ticket.artifacts.find(a=>a.id===ticket.pendingArtifact);
    assert.ok(item,JSON.stringify({status:ticket.status,error:ticket.error}));
    await engine.decide(task.id,{role:item.role,revision:ticket.revision,artifactId:item.id,action:'approve'});
  };
  await engine.tick();
  for(const role of ['po','architect','frontend','developer']) {
    const current=store.get(task.id);assert.equal(current.status,'awaiting_approval',current.error);assert.equal(current.stage,role);
    await approve();if(role!=='developer')await engine.tick({sync:false});
  }
  await approve();await engine.tick({sync:false});
  const finished=store.get(task.id);assert.equal(finished.status,'complete',finished.error);assert.equal(ready,1);
  assert.deepEqual(calls,{po:1,architect:1,frontend:2,developer:3});
  assert.equal(JSON.parse(readFileSync(resolve(root,'context/requirements.json'),'utf8'))['REQ-07'].minCancellationNoticeHours,24);
  assert.equal(JSON.parse(readFileSync(resolve(finished.worktree,'context/requirements.json'),'utf8'))['REQ-07'].minCancellationNoticeHours,2);
  assert.match(finished.artifacts.find(a=>a.role==='developer').checks.output,/tests 5/);
  assert.equal((await git(['status','--porcelain'],root)),'');
  assert.match(await git(['log','-1','--format=%s'],finished.worktree),/developer/);
  const batchReads=store.events(task.id).filter(event=>event.kind==='tool_started'&&event.value.role==='developer'&&event.value.name==='read_file');
  assert.equal(batchReads.length,3);assert.equal(new Set(batchReads.map(event=>event.value.messageIndex)).size,1);
});
