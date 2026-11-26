import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { authorizeRevision, formatImpact, impactOf, parseWebhook, receiveTaskUpdate, snapshotTicket } from '../scripts/ticket-flow.mjs';

const initialText = readFileSync(new URL('../context/clickup-ticket.md', import.meta.url), 'utf8');
const task = (description) => ({ id: 'webs1', markdown_description: description });
const baseline = snapshotTicket(task(initialText));
const updated = snapshotTicket(task(initialText.replaceAll('24 h', '2 h')));

test('la description métier fait évoluer la révision, le suivi de livraison est ignoré', () => {
  assert.equal(impactOf(baseline, snapshotTicket(task(`${initialText}\n- Lien de la PR ajouté.`))), null);
  assert.equal(impactOf(baseline, updated).proposedHours, 2);
  const edited = snapshotTicket(task(initialText.replace('libère le créneau', 'avertit le responsable')));
  const impact = impactOf(baseline, edited);
  assert.equal(impact.proposedHours, 24);
  assert.match(formatImpact(impact), /avertit le responsable/);
});

test('l’analyse associe API, interface et tests et relève le changement à 3 h', () => {
  const impact = impactOf(baseline, updated);
  assert.deepEqual(impact.targets.map(({ task: id }) => id), ['T-API-01', 'T-UI-01', 'T-TEST-01']);
  assert.deepEqual(impact.cases.find(({ hours }) => hours === 3), { hours: 3, before: 'refusée', after: 'acceptée' });
  assert.deepEqual(impact.cases.find(({ hours }) => hours === 2), { hours: 2, before: 'refusée', after: 'acceptée' });
  assert.deepEqual(impact.cases.find(({ hours }) => hours === 1), { hours: 1, before: 'refusée', after: 'refusée' });
});

test('seuls une signature correcte et le ticket associé déclenchent le traitement', () => {
  const payload = Buffer.from('{"event":"taskUpdated","task_id":"webs1","webhook_id":"h1"}');
  const signature = createHmac('sha256', 'demo').update(payload).digest('hex');
  assert.equal(parseWebhook(payload, signature, 'demo', 'webs1', 'h1').status, 202);
  assert.equal(parseWebhook(payload, signature, 'other', 'webs1', 'h1').status, 401);
  assert.equal(parseWebhook(payload, signature, 'demo', 'webs2', 'h1').status, 204);
  assert.equal(parseWebhook(payload, signature, 'demo', 'webs1', 'h2').status, 204);
});

test('une décision humaine ne vaut que pour la révision examinée', () => {
  const impact = impactOf(baseline, updated);
  assert.throws(() => authorizeRevision(impact, null), /approbation/);
  const approval = { ticketId: 'webs1', fingerprint: updated.fingerprint };
  assert.doesNotThrow(() => authorizeRevision(impact, approval));
  const newChange = snapshotTicket(task(initialText.replaceAll('24 h', '4 h')));
  assert.throws(() => authorizeRevision(impactOf(baseline, newChange), approval), /approbation/);
});

test('une notification valide déclenche la lecture du ticket et remonte les erreurs de traitement', async () => {
  const raw = Buffer.from('{"event":"taskUpdated","task_id":"webs1","webhook_id":"h1"}');
  const secret = 'demo';
  const signature = createHmac('sha256', secret).update(raw).digest('hex');
  const received = { raw, secret, signature, ticketId: 'webs1', webhookId: 'h1' };
  let impact;
  const analyze = async () => { impact = impactOf(baseline, updated); };

  assert.equal(await receiveTaskUpdate({ ...received, webhookId: 'another' }, analyze), 204);
  assert.equal(impact, undefined);
  assert.equal(await receiveTaskUpdate(received, analyze), 202);
  assert.equal(impact.status, 'awaiting-approval');
  assert.equal(impact.fingerprint, updated.fingerprint);
  await assert.rejects(receiveTaskUpdate(received, async () => { throw new Error('Ticket indisponible'); }), /Ticket indisponible/);
});
