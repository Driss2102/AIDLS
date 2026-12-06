import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ticketLogs,summarizeTool } from '../workflow/logs.mjs';

const ticket=()=>({id:'one',name:'Ticket un',status:'awaiting_approval',stage:'architect',updatedAt:'2026-12-06T12:00:00Z',runs:[]});
test('journal : appels IA, modèle, usage et décisions humaines sont réunis dans l’ordre',()=>{
  const t=ticket();t.runs=[{id:'run',role:'architect',status:'done'}];
  const logs=ticketLogs(t,{events:[{seq:1,kind:'human_decision',at:'2026-12-06T10:00:00Z',value:{role:'po',actor:'Driss',action:'approve',revision:1}}],calls:[{id:'call',run:'run',at:'2026-12-06T11:00:00Z',value:{ok:true,model:'model:free',usage:{total_tokens:120,cost:0}}}]});
  assert.equal(logs.entries[0].type,'ai');assert.equal(logs.entries[0].role,'architect');assert.match(logs.entries[0].message,/120 tokens/);assert.match(logs.entries[0].message,/coût déclaré : 0/);
  assert.equal(logs.entries[1].title,'Décision humaine');assert.match(logs.entries[1].message,/Approuvé/);
});
test('les anciennes actions sont visibles sans exposer les prompts ou le contenu intégral des fichiers',()=>{
  const t=ticket();t.runs=[{id:'run',role:'architect',startedAt:'2026-12-06T09:00:00Z',messages:[{role:'system',content:'PROMPT-INTERNE'},{role:'assistant',tool_calls:[{id:'read',function:{name:'read_file',arguments:'{"path":"public/app.js"}'}}]},{role:'tool',tool_call_id:'read',content:JSON.stringify({path:'public/app.js',content:'CONTENU-INTEGRAL-PRIVE'})}]}];
  const logs=ticketLogs(t),entry=logs.entries[0];
  assert.equal(entry.archived,true);assert.equal(entry.details.path,'public/app.js');assert.ok(entry.details.characters>0);
  assert.match(entry.details.note,/Heure exacte non enregistrée/);assert.doesNotMatch(JSON.stringify(logs),/PROMPT-INTERNE|CONTENU-INTEGRAL-PRIVE/);
});
test('une action enregistrée en direct ne réapparaît pas comme archive',()=>{
  const t=ticket();t.runs=[{id:'run',role:'frontend',messages:[{role:'assistant',tool_calls:[{id:'write',function:{name:'write_file',arguments:'{"path":"public/app.js","content":"SECRET-SOURCE"}'}}]}]}];
  const logs=ticketLogs(t,{events:[{seq:1,kind:'tool_started',at:'2026-12-06T10:00:00Z',value:{runId:'run',toolCallId:'write',name:'write_file',role:'frontend',summary:{path:'public/app.js',characters:13}}},{seq:2,kind:'tool_finished',at:'2026-12-06T10:00:01Z',value:{runId:'run',toolCallId:'write',name:'write_file',role:'frontend',ok:true,summary:{path:'public/app.js',bytes:13}}}]});
  assert.equal(logs.entries.length,2);assert.equal(logs.entries.filter(entry=>entry.archived).length,0);assert.equal(logs.entries[0].level,'success');assert.doesNotMatch(JSON.stringify(logs),/SECRET-SOURCE/);
});
test('les erreurs restent visibles mais les clés connues et les en-têtes d’authentification sont masqués',()=>{
  const secret='private-test-api-key',t=ticket();t.name='Ticket '+secret;
  const logs=ticketLogs(t,{mask:text=>text.split(secret).join('[secret masqué]'),events:[{seq:1,at:'2026-12-06T12:00:00Z',kind:'sync_error',value:{error:'Erreur '+secret,Authorization:'Bearer invisible',unknown:'ghp_1234567890abcdef'}}]});
  const serialized=JSON.stringify(logs);assert.equal(logs.entries[0].level,'error');assert.doesNotMatch(serialized,/private-test-api-key|Bearer invisible|ghp_1234567890abcdef/);assert.match(serialized,/secret masqué/);
});
test('les synchronisations en attente sont limitées au ticket et les outils mal formés ne cassent pas les logs',()=>{
  const logs=ticketLogs(ticket(),{outbox:[{id:'one',ticket:'one',kind:'clickup',attempts:2,error:'HTTP 503'},{id:'two',ticket:'two',kind:'github',attempts:1,error:'AUTRE-TICKET'}]});
  assert.equal(logs.entries.length,1);assert.match(logs.entries[0].message,/2 tentative/);assert.doesNotMatch(JSON.stringify(logs),/AUTRE-TICKET/);
  assert.deepEqual(summarizeTool('read_file',null),{});
});

test('un identifiant d’outil réutilisé dans deux tours conserve le résultat de chaque action',()=>{
  const t=ticket();t.runs=[{id:'run',role:'frontend',startedAt:'2026-12-06T09:00:00Z',messages:[
    {role:'assistant',tool_calls:[{id:'reused',function:{name:'read_file',arguments:'{"path":"public/missing.js"}'}}]},
    {role:'tool',tool_call_id:'reused',content:'{"error":"Fichier introuvable"}'},
    {role:'assistant',tool_calls:[{id:'reused',function:{name:'write_file',arguments:'{"path":"public/new.js","content":"nouveau"}'}}]},
    {role:'tool',tool_call_id:'reused',content:'{"path":"public/new.js","bytes":7}'}
  ]}];
  const entries=ticketLogs(t).entries;
  assert.equal(entries.filter(entry=>entry.level==='error').length,1);
  assert.equal(entries.find(entry=>entry.details.path==='public/new.js').level,'success');
});
