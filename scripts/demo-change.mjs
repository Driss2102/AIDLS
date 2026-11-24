import { execFileSync } from 'node:child_process';
import { loadContext, projectRoot, validateContext } from './check-context.mjs';

function git(...args) {
  return execFileSync('git', args, { cwd: projectRoot, encoding: 'utf8' });
}

function readAt(tag) {
  return (path) => git('show', `${tag}:${path}`);
}

async function runStage(tag, shouldPass) {
  const read = readAt(tag);
  const context = loadContext(read);
  const file = read('src/cancellation-policy.mjs');
  const { cancellationPolicy, canCancel } = await import(`data:text/javascript,${encodeURIComponent(file)}`);
  const issues = validateContext(context, cancellationPolicy);
  const atThreeHours = canCancel({ status: 'confirmed', startsAt: 3 * 3600000 }, 0);
  const rule = context.requirements[cancellationPolicy.requirementId];
  console.log(`\n${tag} · le PO demande ${rule.minCancellationNoticeHours} h, l’API applique ${cancellationPolicy.minCancellationNoticeHours} h`);
  console.log(`  À 3 h du début, l’annulation est ${atThreeHours ? 'autorisée' : 'refusée'}.`);
  console.log(`  Contrôle du contexte ${issues.length ? 'en échec' : 'validé'}.`);
  for (const issue of issues) console.log(`  - ${issue}`);
  if ((issues.length === 0) !== shouldPass) process.exitCode = 1;
}

for (const [tag, shouldPass] of [['v1', true], ['change-requested', false], ['v2', true]]) {
  await runStage(tag, shouldPass);
}
