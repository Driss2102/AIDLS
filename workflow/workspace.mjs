import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync, lstatSync, realpathSync } from 'node:fs';
import { resolve, relative, isAbsolute, dirname } from 'node:path';

export function cleanEnvironment(extra = {}) {
  const env={...process.env};
  for (const name of Object.keys(env)) if (/TOKEN|API_KEY|SECRET|PASSWORD|CLICKUP_|OPENROUTER_|GITHUB_|GH_TOKEN|^GIT_|^NODE_OPTIONS$/i.test(name)) delete env[name];
  return {...env,...extra};
}
export function command(args,cwd,{timeout=60000,env={},maxOutput=100000}={}) {
  return new Promise((done,reject)=>{
    const child=spawn(args[0],args.slice(1),{cwd,env:cleanEnvironment(env),windowsHide:true,shell:false,stdio:['ignore','pipe','pipe']});
    let output='',settled=false;
    const timer=setTimeout(()=>child.kill(),timeout);
    const collect=chunk=>{output+=chunk; if(output.length>maxOutput){output=output.slice(0,maxOutput);child.kill();}};
    child.stdout.on('data',collect);child.stderr.on('data',collect);
    child.once('error',error=>{clearTimeout(timer);if(!settled){settled=true;reject(error);}});
    child.once('close',(code,signal)=>{clearTimeout(timer);if(!settled){settled=true;done({ok:code===0,code,signal,output});}});
  });
}
export async function git(args,cwd,options) {
  const result=await command(['git',...args],cwd,options);
  if(!result.ok) throw new Error(`Git : ${result.output || result.signal || result.code}`);
  return result.output.trim();
}
export async function prepareWorkspace(profile,ticket) {
  if(ticket.worktree && existsSync(resolve(ticket.worktree,'.git'))) return ticket.worktree;
  if(!/^[\w-]+$/.test(ticket.id)) throw new Error('Identifiant de ticket invalide.');
  const path=resolve(profile.root,'.runtime','worktrees',ticket.id);
  mkdirSync(dirname(path),{recursive:true});
  const branch=`aidls/${ticket.id}`;
  const branchExists=await command(['git','show-ref','--verify',`refs/heads/${branch}`],profile.root);
  await git(['worktree','add',...(branchExists.ok?[]:['-b',branch]),path,branchExists.ok?branch:profile.baseRef],profile.root);
  ticket.worktree=path;ticket.branch=branch;
  ticket.baseSha=await git(['rev-parse','HEAD'],path);
  return path;
}
export function allowedPath(root,path,allowed,{write=false}={}) {
  if(typeof path!=='string'||path.includes('\\')||path.includes(':')||path.split('/').some(p=>p==='..'||p.toLowerCase()==='.git'||p.toLowerCase().startsWith('.env'))||isAbsolute(path)) throw new Error('Chemin interdit.');
  if(!allowed.some(entry=>entry.endsWith('/')?path.startsWith(entry):entry===path)) throw new Error(`Fichier non autorisé pour ce rôle : ${path}`);
  const target=resolve(root,path),rel=relative(root,target);
  if(!rel||rel.startsWith('..')||isAbsolute(rel)) throw new Error('Chemin hors du projet.');
  let part=root;
  for(const piece of rel.split(/[\\/]/)) {
    part=resolve(part,piece);
    if(existsSync(part)&&lstatSync(part).isSymbolicLink()) throw new Error('Les liens symboliques ne sont pas autorisés.');
  }
  const ancestor=existsSync(target)?target:dirname(target);
  if(existsSync(ancestor)) {
    const actual=relative(realpathSync(root),realpathSync(ancestor));
    if(actual.startsWith('..')||isAbsolute(actual)) throw new Error('Chemin réel hors du projet.');
  }
  if(!write && !existsSync(target)) throw new Error('Fichier introuvable.');
  return target;
}
export async function runChecks(profile,root) {
  return command(profile.commands.check,root,{timeout:60000});
}
export async function captureDiff(root,baseSha) {
  // Include new files without staging anything before the human can inspect them.
  const tracked=await git(['diff',baseSha,'--','.'],root);
  const names=(await git(['ls-files','--others','--exclude-standard'],root)).split('\n').filter(Boolean);
  let extra='';
  for(const name of names) {
    const content=readFileSync(resolve(root,name),'utf8');
    extra+=`\n--- nouveau fichier : ${name}\n${content.slice(0,40000)}\n`;
  }
  return (tracked+extra).slice(0,120000);
}
export async function checkpoint(root,message) {
  await git(['add','--all'],root);
  const changes=await git(['diff','--cached','--name-only'],root);
  if(changes) await git(['-c','user.name=AIDLS Workflow','-c','user.email=aidls@localhost','commit','-m',message],root);
  return git(['rev-parse','HEAD'],root);
}
export function writeControlled(root,path,content,allowed) {
  if(typeof content!=='string'||Buffer.byteLength(content)>128000) throw new Error('Contenu absent ou fichier supérieur à 128 Ko.');
  const target=allowedPath(root,path,allowed,{write:true});
  mkdirSync(dirname(target),{recursive:true});
  // Recheck after parent creation, including Windows reparse points.
  allowedPath(root,path,allowed,{write:true});
  writeFileSync(target,content,'utf8');
  return {path,bytes:Buffer.byteLength(content)};
}
