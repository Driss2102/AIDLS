import { spawn } from 'node:child_process';
import { cleanEnvironment } from './workspace.mjs';

// Credentials stay in process memory; never persist or print helper output.
export function gitHubCredential(root,repository) {
  if(!/^[\w.-]+\/[\w.-]+$/.test(repository))return Promise.resolve(null);
  return new Promise(resolve=>{
    const child=spawn('git',['-c','credential.interactive=never','credential','fill'],{cwd:root,env:cleanEnvironment({GIT_TERMINAL_PROMPT:'0',GCM_INTERACTIVE:'Never'}),windowsHide:true,stdio:['pipe','pipe','ignore']});
    let output='',finished=false;
    const done=value=>{if(!finished){finished=true;clearTimeout(timer);resolve(value);}};
    const timer=setTimeout(()=>{child.kill();done(null);},8000);
    child.on('error',()=>done(null));child.stdin.on('error',()=>{});
    child.stdout.on('data',chunk=>{output+=chunk;if(output.length>16000){child.kill();done(null);}});
    child.on('close',code=>{
      if(code!==0)return done(null);
      const values=Object.fromEntries(output.split(/\r?\n/).filter(l=>l.includes('=')).map(l=>{const i=l.indexOf('=');return [l.slice(0,i),l.slice(i+1)];}));
      done(values.password||null);output='';
    });
    child.stdin.end(`protocol=https\nhost=github.com\npath=${repository}.git\n\n`);
  });
}
