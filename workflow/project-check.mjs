import { spawnSync } from 'node:child_process';

// Run generated Node code without access to the coordinator's files or subprocesses.
for(const args of [['scripts/check-context.mjs'],['--test','--test-isolation=none','test/reservations.test.mjs']]) {
  const result=spawnSync(process.execPath,['--permission',`--allow-fs-read=${process.cwd()}`,...args],{stdio:'inherit',windowsHide:true,timeout:60000});
  if(result.status!==0) process.exit(result.status??1);
}
