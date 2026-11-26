import { createHash, createHmac, timingSafeEqual } from 'node:crypto';

export function snapshotTicket(task) {
  const description = task.markdown_description ?? task.description;
  if (typeof description !== 'string' || typeof task.id !== 'string') {
    throw new Error('Le ticket doit contenir un identifiant et une description.');
  }

  const lines = description.replace(/\r\n/g, '\n').split('\n');
  const marker = (line, name) => line.replace(/^\s*#{1,6}\s+/, '').trim() === name;
  const start = lines.findIndex((line) => marker(line, 'Exigence métier'));
  const end = lines.findIndex((line, index) => index > start && marker(line, 'Suivi de livraison'));
  if (start < 0 || end < 0) throw new Error('Les deux sections du ticket WebS sont requises.');

  const business = lines.slice(start + 1, end).join('\n').trim();
  const threshold = [...business.matchAll(/^\s*[-*]\s+Délai minimal\s*:\s*(\d+)\s*h\.?\s*$/gm)];
  const hours = Number(threshold[0]?.[1]);
  if (threshold.length !== 1 || !Number.isSafeInteger(hours) || hours < 1) {
    throw new Error('Indique une seule ligne de règle au format « - Délai minimal : 24 h. ».');
  }

  return {
    ticketId: task.id,
    hours,
    business,
    fingerprint: createHash('sha256').update(JSON.stringify([task.id, business])).digest('hex'),
  };
}

export function impactOf(baseline, current) {
  if (baseline.ticketId !== current.ticketId) throw new Error('Le ticket ne correspond pas à la référence Git.');
  if (baseline.fingerprint === current.fingerprint) return null;

  const cases = [...new Set([1, 3, baseline.hours, current.hours])].sort((a, b) => a - b);
  const result = (hours, limit) => hours >= limit ? 'acceptée' : 'refusée';
  return {
    ticketId: current.ticketId,
    fingerprint: current.fingerprint,
    status: 'awaiting-approval',
    previousHours: baseline.hours,
    proposedHours: current.hours,
    previousText: baseline.business,
    proposedText: current.business,
    targets: [
      { task: 'T-API-01', path: 'src/cancellation-policy.mjs', action: 'Vérifier la règle appliquée par l’API et son seuil inclusif.' },
      { task: 'T-UI-01', path: 'public/app.js', action: 'Vérifier le délai affiché et les actions calculées par l’API.' },
      { task: 'T-TEST-01', path: 'test/reservations.test.mjs', action: 'Vérifier les cas affectés et le comportement à la limite exacte.' },
    ],
    cases: cases.map((hours) => ({
      hours,
      before: result(hours, baseline.hours),
      after: result(hours, current.hours),
    })),
  };
}

export function parseWebhook(raw, signature, secret, ticketId, webhookId) {
  if (typeof signature !== 'string' || !/^[\da-f]{64}$/i.test(signature)) return { status: 401 };
  const expected = createHmac('sha256', secret).update(raw).digest();
  if (!timingSafeEqual(Buffer.from(signature, 'hex'), expected)) return { status: 401 };

  let event;
  try {
    event = JSON.parse(raw.toString('utf8'));
  } catch {
    return { status: 400 };
  }
  if (event?.event !== 'taskUpdated' || event.task_id !== ticketId || event.webhook_id !== webhookId) {
    return { status: 204 };
  }
  return { status: 202 };
}

export async function receiveTaskUpdate({ raw, signature, secret, ticketId, webhookId }, onUpdate) {
  const { status } = parseWebhook(raw, signature, secret, ticketId, webhookId);
  if (status === 202) await onUpdate();
  return status;
}

export function authorizeRevision(impact, approval) {
  if (!impact) throw new Error('Aucun changement métier en attente.');
  if (approval?.fingerprint !== impact.fingerprint || approval?.ticketId !== impact.ticketId) {
    throw new Error('L’approbation de cette révision est obligatoire.');
  }
}

export function formatImpact(impact) {
  return [
    `# Impact de la modification ClickUp ${impact.ticketId}`,
    `Décision en attente · ${impact.previousHours} h → ${impact.proposedHours} h`,
    `Empreinte à approuver\n\n\`${impact.fingerprint}\``,
    '## Composants concernés',
    impact.targets.map(({ task, path, action }) => `- ${task} · \`${path}\` · ${action}`).join('\n'),
    '## Comportement attendu',
    [
      '| Avant le début | Règle en cours | Règle proposée |',
      '|---|---|---|',
      ...impact.cases.map(({ hours, before, after }) => `| ${hours} h | ${before} | ${after} |`),
    ].join('\n'),
    '## Exigence de référence',
    impact.previousText.split('\n').map((line) => `> ${line}`).join('\n'),
    '## Exigence proposée',
    impact.proposedText.split('\n').map((line) => `> ${line}`).join('\n'),
  ].join('\n\n').concat('\n');
}
