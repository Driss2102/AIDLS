import assert from 'node:assert/strict';
import { test } from 'node:test';
import { request } from 'node:http';
import { Store } from '../workflow/store.mjs';
import { createWorkflowServer } from '../workflow/server.mjs';
import { businessSnapshot,newTicket } from '../workflow/domain.mjs';

test('tableau HTTP : configuration masquée, validation protégée et aucune clé dans les réponses',async t=>{
  const store=new Store();const ticket=newTicket('task1',businessSnapshot({id:'task1',name:'Besoin',description:'Texte'}));
  ticket.runs=[{id:'run',messages:[{content:'Contexte privé'}],status:'done'}];store.save(ticket);
  let decision=null,saved=null;
  const engine={busy:false,decide:async(id,body)=>{decision={id,...body};return {ok:true};},sync:async()=>{},flush:async()=>{}};
  const profile={root:process.cwd(),id:'webs',name:'Démo',human:'Driss',repository:'Driss2102/AIDLS',clickupListId:'list',limits:{daily:40,ticket:20}};
  const server=createWorkflowServer({engine,store,profile,getSettings:()=>({openrouterKey:'private-openrouter',clickupToken:'private-clickup',githubToken:'private-github',model:'openrouter/free'}),onSettings:value=>{saved=value;}});
  await new Promise(r=>server.listen(0,'127.0.0.1',r));const base=`http://127.0.0.1:${server.address().port}`;
  t.after(async()=>{await new Promise(r=>server.close(r));store.close();});
  const stateResponse=await fetch(base+'/api/state'),raw=await stateResponse.text(),state=JSON.parse(raw);
  assert.equal(state.configuration.openrouter,true);assert.doesNotMatch(raw,/private-|Contexte privé/);
  assert.equal((await fetch(base+'/api/settings',{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'})).status,403);
  assert.equal((await fetch(base+'/api/settings',{method:'POST',headers:{'X-AIDLS-Token':state.token,Origin:'https://attacker.example'},body:'{}'})).status,403);
  const headers={'Content-Type':'application/json','X-AIDLS-Token':state.token};
  assert.equal((await fetch(base+'/api/settings',{method:'POST',headers,body:JSON.stringify({OPENROUTER_API_KEY:'new-secret'})})).status,200);assert.equal(saved.OPENROUTER_API_KEY,'new-secret');
  assert.equal((await fetch(base+'/api/tickets/task1/decisions',{method:'POST',headers,body:JSON.stringify({role:'po',revision:1,artifactId:'a',action:'approve'})})).status,200);assert.equal(decision.role,'po');
  const badHost=await new Promise((done,reject)=>{const req=request(base+'/api/state',{headers:{Host:'evil.example:3030'}},res=>{res.resume();done(res.statusCode);});req.on('error',reject);req.end();});
  assert.equal(badHost,403);
  const page=await fetch(base+'/');assert.equal(page.status,200);assert.match(page.headers.get('content-security-policy'),/frame-ancestors 'none'/);
  assert.match(await page.text(),/Je joue le rôle/);assert.equal((await fetch(base+'/app.js')).status,200);
});
