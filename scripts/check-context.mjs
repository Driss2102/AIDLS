import { readFileSync } from 'node:fs';
import { extname, isAbsolute, relative, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { cancellationPolicy } from '../src/cancellation-policy.mjs';

export const projectRoot = fileURLToPath(new URL('..', import.meta.url));

export function readProjectFile(path) {
  const absolutePath = resolve(projectRoot, path);
  const location = relative(projectRoot, absolutePath);
  if (!location || location === '..' || location.startsWith(`..${sep}`) || isAbsolute(location)) {
    throw new Error(`Chemin de contexte invalide (${path}).`);
  }
  return readFileSync(absolutePath, 'utf8');
}

function parseTasks(text) {
  const lines = text.trimEnd().split(/\r?\n/);
  if (lines.shift() !== 'tasks:') throw new Error('Task.yaml doit commencer par tasks:.');

  // Ce prototype utilise une liste YAML de tâches avec des champs scalaires simples.
  const tasks = [];
  for (const line of lines.filter((item) => item.trim() !== '')) {
    const entry = /^  - id: ([\w-]+)$/.exec(line);
    if (entry) {
      tasks.push({ id: entry[1] });
      continue;
    }
    const field = /^    (requirement|context_version|owner|status): ([\w-]+)$/.exec(line);
    const task = tasks.at(-1);
    if (!task || !field || Object.hasOwn(task, field[1])) {
      throw new Error(`Entrée invalide dans Task.yaml (${line.trim()}).`);
    }
    const [, name, value] = field;
    task[name] = value;
  }
  return tasks;
}

export function loadContext(read = readProjectFile) {
  const index = JSON.parse(read('context/index.json'));
  for (const [key, extension] of Object.entries({
    overview: '.md', architecture: '.md', requirements: '.json', tasks: '.yaml',
  })) {
    if (typeof index[key] !== 'string' || extname(index[key]) !== extension) {
      throw new Error(`Entrée ${key} invalide dans context/index.json.`);
    }
    if (!read(index[key]).trim()) throw new Error(`Fichier vide (${index[key]}).`);
  }
  return {
    requirements: JSON.parse(read(index.requirements)),
    tasks: parseTasks(read(index.tasks)),
  };
}

export function validateContext({ requirements, tasks }, policy) {
  const issues = [];
  const requirement = requirements[policy.requirementId];
  if (!requirement || !Number.isSafeInteger(requirement.version) || requirement.version < 1 ||
      !Number.isSafeInteger(requirement.minCancellationNoticeHours) || requirement.minCancellationNoticeHours < 0) {
    issues.push(`${policy.requirementId} doit définir une version et un délai valides.`);
  } else if (requirement.version !== policy.version ||
             requirement.minCancellationNoticeHours !== policy.minCancellationNoticeHours) {
    issues.push(`API en V${policy.version} (${policy.minCancellationNoticeHours} h), exigence approuvée en V${requirement.version} (${requirement.minCancellationNoticeHours} h).`);
  }

  const taskIds = new Set();
  const owners = new Set();
  for (const task of tasks) {
    if (taskIds.has(task.id)) issues.push(`${task.id} apparaît plusieurs fois.`);
    taskIds.add(task.id);
    if (task.requirement === policy.requirementId) owners.add(task.owner);
    const expected = Object.hasOwn(requirements, task.requirement) ? requirements[task.requirement] : null;
    if (!expected || !task.owner || !['in-progress', 'needs-review', 'done'].includes(task.status)) {
      issues.push(`${task.id} doit indiquer une exigence connue, un responsable et un statut valide.`);
      continue;
    }
    if (task.context_version !== String(expected.version) || task.status === 'needs-review') {
      issues.push(`${task.id} (${task.owner}) à revoir. Contexte V${task.context_version ?? '?'}, version attendue V${expected.version}.`);
    }
  }

  for (const owner of ['api', 'interface', 'tests']) {
    if (!owners.has(owner)) issues.push(`Tâche ${owner} manquante pour ${policy.requirementId}.`);
  }
  return issues;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    const issues = validateContext(loadContext(), cancellationPolicy);
    if (issues.length) {
      issues.forEach((issue) => console.error(`- ${issue}`));
      process.exitCode = 1;
    } else {
      console.log(`${cancellationPolicy.requirementId} V${cancellationPolicy.version} cohérente dans le contexte, les tâches et l’API.`);
    }
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
