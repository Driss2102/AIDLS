import { resolve } from 'node:path';
import { git } from './workspace.mjs';
import { gitHubCredential } from './credentials.mjs';

async function jsonRequest(url,options={}) {
  const response=await fetch(url,{...options,signal:options.signal??AbortSignal.timeout(20000)});
  const text=await response.text();
  let body;try{body=text?JSON.parse(text):{};}catch{body={};}
  if(!response.ok) {
    const error=new Error(`Service distant : HTTP ${response.status}${body.message?' — '+body.message:body.err?' — '+body.err:''}`);
    error.status=response.status;
    error.retryAfter=response.headers.get('retry-after');
    throw error;
  }
  return body;
}
export class ClickUp {
  constructor(profile,getSettings){this.profile=profile;this.getSettings=getSettings;}
  request(path,method='GET',body){
    const token=this.getSettings().clickupToken;
    if(!token) throw new Error('Configurer la clé ClickUp dans Configuration.');
    return jsonRequest(`https://api.clickup.com/api/v2${path}`,{method,headers:{Authorization:token,'Content-Type':'application/json'},...(body?{body:JSON.stringify(body)}:{})});
  }
  async list(){
    const tasks=[];
    for(let page=0;page<100;page++) {
      const result=await this.request(`/list/${this.profile.clickupListId}/task?include_closed=true&subtasks=true&include_markdown_description=true&page=${page}`);
      tasks.push(...result.tasks.filter(t=>!t.parent));
      if(result.last_page || result.tasks.length<100) return tasks;
    }
    throw new Error('Pagination ClickUp trop importante pour ce prototype.');
  }
  task(id){return this.request(`/task/${id}?include_markdown_description=true`);}
  async ensureSubtask(ticket,role){
    const parent=await this.request(`/task/${ticket.id}?include_subtasks=true`);
    const name=`[AIDLS:${role}] ${ticket.name}`;
    const existing=(parent.subtasks??[]).find(t=>t.name?.startsWith(`[AIDLS:${role}] `));
    if(existing) return existing.id;
    const created=await this.request(`/list/${this.profile.clickupListId}/task`,'POST',{name,parent:ticket.id,description:`Étape ${role}. Les validations sont effectuées dans le tableau AIDLS local.`,assignees:[this.profile.clickupAssignee]});
    return created.id;
  }
  async commentOnce(taskId,key,text){
    const marker=`[AIDLS:${key}]`;
    let cursor='';
    // Search prior comments before retrying an uncertain network delivery.
    for(let page=0;page<100;page++) {
      const result=await this.request(`/task/${taskId}/comment${cursor}`);
      const comments=result.comments??[];
      if(comments.some(c=>String(c.comment_text??(c.comment??[]).map(x=>x.text??'').join('')).includes(marker))) return;
      if(comments.length<25) break;
      const last=comments.at(-1);cursor=`?start=${last.date}&start_id=${last.id}`;
      if(page===99) throw new Error('Historique ClickUp trop long : vérifier la synchronisation.');
    }
    await this.request(`/task/${taskId}/comment`,'POST',{comment_text:`${marker}\n${text}`,notify_all:false});
  }
  status(id,status){return this.request(`/task/${id}`,'PUT',{status});}
}
export class GitHub {
  constructor(profile,getSettings,credentialProvider=gitHubCredential){this.profile=profile;this.getSettings=getSettings;this.credentialProvider=credentialProvider;this.gitCredential=null;this.credentialAttempt=null;}
  async getToken(){
    if(this.getSettings().githubToken)return this.getSettings().githubToken;
    if(!this.credentialAttempt)this.credentialAttempt=this.credentialProvider(this.profile.root,this.profile.repository).then(value=>this.gitCredential=value).catch(()=>null);
    return this.credentialAttempt;
  }
  async request(path,method='GET',body){
    const token=await this.getToken();
    if(!token) throw new Error('Configurer une clé GitHub ou une connexion Git Credential Manager.');
    return jsonRequest(`https://api.github.com${path}`,{method,headers:{Authorization:`Bearer ${token}`,Accept:'application/vnd.github+json','X-GitHub-Api-Version':'2022-11-28','Content-Type':'application/json'},...(body?{body:JSON.stringify(body)}:{})});
  }
  repo(path,method,body){return this.request(`/repos/${this.profile.repository}${path}`,method,body);}
  async publish(ticket,body,ensureCurrent){
    ensureCurrent();
    const token=await this.getToken();
    if(!token) throw new Error('Configurer la clé GitHub pour publier la PR.');
    const askpass=resolve(this.profile.root,'workflow',process.platform==='win32'?'askpass.cmd':'askpass.mjs');
    await git(['-c','credential.helper=','-c',`core.askPass=${askpass}`,'push','origin',`HEAD:refs/heads/${ticket.branch}`],ticket.worktree,{env:{GIT_TERMINAL_PROMPT:'0',GIT_ASKPASS:askpass,AIDLS_PUSH_TOKEN:token},timeout:60000});
    ensureCurrent();
    const owner=this.profile.repository.split('/')[0];
    const existing=await this.repo(`/pulls?state=open&head=${encodeURIComponent(owner+':'+ticket.branch)}`);
    let pr=existing[0];
    if(!pr) pr=await this.repo('/pulls','POST',{title:`[AIDLS] ${ticket.name}`,head:ticket.branch,base:this.profile.baseRef,body,draft:true});
    else pr=await this.repo(`/pulls/${pr.number}`,'PATCH',{body});
    ensureCurrent();
    const expected=await git(['rev-parse','HEAD'],ticket.worktree);
    if(pr.head.sha!==expected)throw new Error('La branche distante ne correspond plus au commit local vérifié.');
    return {number:pr.number,url:pr.html_url,nodeId:pr.node_id,head:pr.head.sha,draft:pr.draft};
  }
  async draft(pr){
    const current=await this.repo(`/pulls/${pr.number}`);
    if(!current.draft) await this.request('/graphql','POST',{query:'mutation($id:ID!){convertPullRequestToDraft(input:{pullRequestId:$id}){pullRequest{id}}}',variables:{id:current.node_id}}).then(checkGraphql);
  }
  async ready(pr){
    const current=await this.repo(`/pulls/${pr.number}`);
    if(current.draft) await this.request('/graphql','POST',{query:'mutation($id:ID!){markPullRequestReadyForReview(input:{pullRequestId:$id}){pullRequest{id}}}',variables:{id:current.node_id}}).then(checkGraphql);
  }
  async commentOnce(pr,key,body){
    for(let page=1;page<100;page++) {
      const comments=await this.repo(`/issues/${pr.number}/comments?per_page=100&page=${page}`);
      if(comments.some(c=>c.body?.includes(`[AIDLS:${key}]`)))return;
      if(comments.length<100)break;
    }
    await this.repo(`/issues/${pr.number}/comments`,'POST',{body:`[AIDLS:${key}]\n${body}`});
  }
  async ci(pr,sha){
    const current=await this.repo(`/pulls/${pr.number}`);
    if(current.head.sha!==sha) return {state:'stale',message:'La tête de PR a changé hors du workflow.'};
    const result=await this.repo(`/actions/workflows/${encodeURIComponent(this.profile.ciWorkflow??'verify.yml')}/runs?head_sha=${sha}&event=pull_request&per_page=100`);
    const runs=result.workflow_runs??[];
    const latest=new Map();
    for(const run of runs)if(!latest.has(run.workflow_id))latest.set(run.workflow_id,run);
    const checks=[...latest.values()];
    if(!checks.length||checks.some(r=>r.status!=='completed'))return {state:'pending'};
    return {state:checks.every(r=>r.conclusion==='success')?'success':'failure',runs:checks.map(r=>({name:r.name,url:r.html_url,conclusion:r.conclusion}))};
  }
}
function checkGraphql(result){if(result.errors?.length)throw new Error(result.errors.map(e=>e.message).join('; '));return result;}
