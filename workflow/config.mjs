import { readFileSync, existsSync, writeFileSync, mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = fileURLToPath(new URL('../',import.meta.url));
export function loadProfile(root = ROOT) {
  const profilePath=resolve(root,process.env.AIDLS_PROFILE ?? 'profiles/webs.json');
  const profile=JSON.parse(readFileSync(profilePath,'utf8'));
  if (!/^[\w.-]+\/[\w.-]+$/.test(profile.repository) || !profile.id || !profile.commands?.check) throw new Error('Profil de projet invalide.');
  return {...profile, root};
}
export function settings(root = ROOT) {
  const path=resolve(root,'.env.local');
  const local={};
  if (existsSync(path)) for (const line of readFileSync(path,'utf8').split(/\r?\n/)) {
    const match=/^([A-Z_]+)=(.*)$/.exec(line.trim());
    if (match) local[match[1]]=match[2].replace(/^['"]|['"]$/g,'');
  }
  const get=name=>local[name] || process.env[name] || '';
  return {openrouterKey:get('OPENROUTER_API_KEY'),model:get('OPENROUTER_MODEL') || 'openrouter/free',clickupToken:get('CLICKUP_API_TOKEN'),githubToken:get('GITHUB_TOKEN'),port:Number(get('AIDLS_PORT') || 3030)};
}
export function saveSettings(values, root = ROOT) {
  const existing=settings(root);
  const fields={OPENROUTER_API_KEY:existing.openrouterKey,OPENROUTER_MODEL:existing.model,CLICKUP_API_TOKEN:existing.clickupToken,GITHUB_TOKEN:existing.githubToken,AIDLS_PORT:String(existing.port)};
  for(const key of Object.keys(fields)) if (typeof values[key]==='string' && values[key].trim()) {
    if (/[\r\n]/.test(values[key])) throw new Error('Valeur de configuration invalide.');
    fields[key]=values[key].trim();
  }
  if (fields.OPENROUTER_MODEL!=='openrouter/free' && !fields.OPENROUTER_MODEL.endsWith(':free')) throw new Error('Seuls les modèles gratuits sont autorisés.');
  mkdirSync(root,{recursive:true});
  writeFileSync(resolve(root,'.env.local'),Object.entries(fields).map(([k,v])=>`${k}=${v}`).join('\n')+'\n',{mode:0o600});
}
export function redact(text, config = settings()) {
  let value=String(text);
  for (const key of [config.openrouterKey,config.clickupToken,config.githubToken]) if(key) value=value.split(key).join('[secret masqué]');
  return value.replace(/sk-or-[\w-]+/g,'[secret masqué]');
}
