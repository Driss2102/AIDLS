import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { randomBytes } from 'node:crypto';
import { spawn } from 'node:child_process';
import { cleanEnvironment } from './workspace.mjs';
import { Store } from './store.mjs';
import { loadProfile,settings,saveSettings,redact,ROOT } from './config.mjs';
import { AgentRunner } from './agent.mjs';
import { Engine } from './engine.mjs';
import { ClickUp,GitHub } from './integrations.mjs';
import { LABELS,expectedApproval } from './domain.mjs';
import { ticketLogs } from './logs.mjs';

const staticFiles=new Map([['/',['index.html','text/html; charset=utf-8']],['/app.js',['app.js','text/javascript; charset=utf-8']],['/logs.js',['logs.js','text/javascript; charset=utf-8']],['/style.css',['style.css','text/css; charset=utf-8']],['/logs.css',['logs.css','text/css; charset=utf-8']]]);
export async function readBody(request) {
  let text='';for await(const chunk of request){text+=chunk;if(Buffer.byteLength(text)>1000000)throw new Error('Requête trop volumineuse.');}
  return JSON.parse(text||'{}');
}
export function createWorkflowServer({engine,store,profile,getSettings=()=>settings(profile.root),onSettings=values=>saveSettings(values,profile.root)}={}) {
  const token=randomBytes(32).toString('hex');
  let preview=null;
  const json=(response,status,value)=>{response.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});response.end(JSON.stringify(value));};
  const server=createServer(async(request,response)=>{
    try {
      const host=request.headers.host;
      if(!host||!/^((127\.0\.0\.1)|(localhost)):\d+$/.test(host))return json(response,403,{error:'Hôte local attendu.'});
      const url=new URL(request.url,`http://${host}`),path=url.pathname;
      if(request.method==='GET'&&staticFiles.has(path)) {
        const [file,type]=staticFiles.get(path);
        response.writeHead(200,{'Content-Type':type,'Content-Security-Policy':"default-src 'self'; script-src 'self'; style-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'",'X-Content-Type-Options':'nosniff'});
        return response.end(readFileSync(new URL(`./ui/${file}`,import.meta.url)));
      }
      if(request.method==='GET'&&path==='/api/state') {
        const config=getSettings();
        const tickets=store.list().map(t=>({...t,expectedApproval:expectedApproval(t),runs:t.runs.map(({messages,...run})=>run)}));
        return json(response,200,{token,profile:{id:profile.id,name:profile.name,repository:profile.repository,listId:profile.clickupListId,human:profile.human,limits:profile.limits},roles:LABELS,tickets,calls:store.calls(),outbox:store.pending().map(({value,...row})=>row),lastSync:store.meta('lastSync'),syncError:store.meta('syncError'),busy:engine.busy,configuration:{openrouter:!!config.openrouterKey,clickup:!!config.clickupToken,github:!!config.githubToken||!!engine.github?.gitCredential,githubSource:config.githubToken?'token':engine.github?.gitCredential?'git':'missing',model:config.model}});
      }
      const logs=/^\/api\/tickets\/([\w-]+)\/logs$/.exec(path);
      if(request.method==='GET'&&logs){
        const ticket=store.get(logs[1]);if(!ticket)return json(response,404,{error:'Ticket introuvable.'});
        const config={...getSettings(),githubToken:getSettings().githubToken||engine.github?.gitCredential};
        return json(response,200,ticketLogs(ticket,{events:store.events(ticket.id),calls:store.calls(ticket.id),outbox:store.pending(),mask:text=>redact(text,config)}));
      }
      const detail=/^\/api\/tickets\/([\w-]+)$/.exec(path);
      if(request.method==='GET'&&detail) {
        const ticket=store.get(detail[1]);if(!ticket)return json(response,404,{error:'Ticket introuvable.'});
        const {runs,...rest}=ticket;
        return json(response,200,{...rest,runs:runs.map(({messages,...run})=>run),events:store.events(ticket.id),calls:store.calls(ticket.id)});
      }
      if(request.method!=='POST')return json(response,404,{error:'Route introuvable.'});
      if(request.headers['x-aidls-token']!==token||request.headers.origin&&request.headers.origin!==`http://${host}`)return json(response,403,{error:'Requête locale non autorisée.'});
      const body=await readBody(request);
      if(path==='/api/settings'){onSettings(body);return json(response,200,{ok:true});}
      if(path==='/api/sync') {await engine.sync();await engine.flush();return json(response,200,{ok:true});}
      if(path==='/api/demo') {
        const existing=(await engine.clickup.list()).find(t=>t.name==='Afficher la date limite d’annulation des réservations'&&t.status?.type!=='closed');
        if(existing){engine.ingest(existing);return json(response,200,{id:existing.id,url:existing.url});}
        const task=await engine.clickup.request(`/list/${profile.clickupListId}/task`,'POST',{
          name:'Afficher la date limite d’annulation des réservations',assignees:[profile.clickupAssignee],
          markdown_description:'## Exigence métier\n\nAfficher sur chaque réservation confirmée sa date limite d’annulation. L’API fournit cancellationDeadline au format ISO et le frontend affiche cette date en français. Conserver les comportements actuels.\n\n- Délai minimal : 24 h.\n- À exactement 24 h, l’annulation est autorisée.\n- Sous ce seuil, l’API retourne 409 et l’interface explique le délai dépassé.\n- Le PO, l’architecte, le frontend et le développeur doivent examiner cette fonctionnalité.\n\n## Suivi de livraison\n\nDémonstration AIDLS : passer ensuite le délai de 24 h à 2 h pour tester la suspension.'
        });
        await engine.sync();return json(response,201,{id:task.id,url:task.url});
      }
      const action=/^\/api\/tickets\/([\w-]+)\/(decisions|resume|pause|options|preview)$/.exec(path);
      if(action) {
        const [,id,operation]=action;
        if(operation==='decisions')return json(response,200,await engine.decide(id,body));
        if(operation==='resume')return json(response,200,engine.resume(id,body));
        const ticket=store.get(id);if(!ticket)return json(response,404,{error:'Ticket introuvable.'});
        if(operation==='preview') {
          if(!ticket.worktree||!profile.previewCommand)throw new Error('Aucun espace de travail disponible pour cette prévisualisation.');
          if(preview){if(preview.child.exitCode===null){preview.child.kill();await new Promise(r=>preview.child.once('close',r));}preview=null;}
          {
            const args=profile.previewCommand;
            const child=spawn(args[0],args.slice(1),{cwd:ticket.worktree,env:cleanEnvironment({PORT:'3000'}),windowsHide:true,stdio:'ignore'});
            preview={ticket:id,child,error:null};child.on('error',error=>{preview.error=error.message;});
          }
          await new Promise(r=>setTimeout(r,200));
          for(let attempt=0;attempt<20;attempt++) {
            if(preview.error||preview.child.exitCode!==null)throw new Error(preview.error??'Le port 3000 est occupé ou l’application ne démarre pas.');
            try{await fetch('http://127.0.0.1:3000',{signal:AbortSignal.timeout(300)});return json(response,200,{url:'http://127.0.0.1:3000'});}catch{await new Promise(r=>setTimeout(r,250));}
          }
          throw new Error('L’application du ticket ne répond pas.');
        }
        if(operation==='pause') {
          if(!['queued','working'].includes(ticket.status))throw new Error('Seule une tâche en cours ou prête peut être suspendue.');
          ticket.status='paused';ticket.error='Pause demandée par l’humain. Le travail est conservé.';
          store.event(id,'paused',{actor:profile.human});
        } else ticket.pauseAfterStage=Boolean(body.pauseAfterStage);
        store.save(ticket);return json(response,200,{ok:true});
      }
      return json(response,404,{error:'Route introuvable.'});
    }catch(error){json(response,400,{error:redact(error.message,getSettings())});}
  });
  server.on('close',()=>preview?.child.kill());
  return server;
}
export async function start(root=ROOT) {
  const profile=loadProfile(root),getSettings=()=>settings(root);
  const store=new Store(resolve(root,'.runtime','workflow.sqlite'));
  const clickup=new ClickUp(profile,getSettings),github=new GitHub(profile,getSettings);
  void github.getToken();
  const agent=new AgentRunner({store,profile,getSettings});
  const engine=new Engine({store,profile,getSettings,agent,clickup,github});
  const server=createWorkflowServer({engine,store,profile,getSettings});
  let syncBusy=false,lastSync=0;
  const sync=async()=>{
    if(syncBusy||engine.stopped)return;syncBusy=true;
    try{await engine.sync();lastSync=Date.now();}catch(error){store.meta('syncError',redact(error.message,getSettings()));}finally{syncBusy=false;}
  };
  const worker=setInterval(()=>void engine.tick({sync:false}).catch(error=>console.error(redact(error.message,getSettings()))),2000);
  const polling=setInterval(()=>{if(Date.now()-lastSync>=profile.pollSeconds*1000)void sync();},2000);
  await new Promise((done,reject)=>{server.once('error',reject);server.listen(getSettings().port,'127.0.0.1',done);});
  console.log(`AIDLS : http://127.0.0.1:${getSettings().port}\nConfiguration locale requise pour les services non connectés.\nListe ClickUp : https://app.clickup.com/${'1200480000008978'}/v/l/li/${profile.clickupListId}`);
  void sync();
  const stop=()=>{
    if(engine.stopped)return;engine.stopped=true;clearInterval(worker);clearInterval(polling);
    server.close();
    // Keep SQLite open until in-flight work has observed the stop/revision guard.
    process.exitCode=0;
  };
  process.once('SIGINT',stop);process.once('SIGTERM',stop);
  return {server,engine,store,stop};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href)start().catch(error=>{console.error(redact(error.message));process.exitCode=1;});
