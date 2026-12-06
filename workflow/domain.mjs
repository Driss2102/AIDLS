import { createHash, randomUUID } from 'node:crypto';

export const ROLES = ['po', 'architect', 'frontend', 'developer'];
export const LABELS = {po:'Product Owner',architect:'Architecte',frontend:'Frontend',developer:'Développeur / reviewer'};
export const hash = value => createHash('sha256').update(typeof value === 'string' ? value : JSON.stringify(value)).digest('hex');
export function businessSnapshot(task) {
  const description = (task.markdown_description ?? task.description ?? '').replace(/\r\n/g, '\n');
  const business = description.split(/^#{1,6}\s+Suivi de livraison\s*$/m)[0].replace(/<!-- aidls:tracking -->[\s\S]*?<!-- \/aidls:tracking -->/g, '').trim();
  const name = String(task.name ?? '').trim();
  return {name, business, fingerprint:hash([name,business]), sourceUpdated:Number(task.date_updated??0), url:task.url ?? `https://app.clickup.com/t/${task.id}`};
}
export function newTicket(id, snapshot) {
  return {id, ...snapshot, revision:1, revisions:[{number:1,...snapshot,at:new Date().toISOString()}],
    status:'queued', stage:'po', route:['po','architect','frontend','developer'],
    stages:{}, artifacts:[], approvals:[], runs:[], subtasks:{}, pr:null, worktree:null, pauseAfterStage:false, error:null};
}
export function artifact(ticket, role, report, extra = {}) {
  return {id:randomUUID(), revision:ticket.revision, role, report, at:new Date().toISOString(), ...extra};
}
export function expectedApproval(ticket) {
  if (ticket.status === 'awaiting_change_approval') return {role:'po', kind:'impact'};
  if (ticket.status === 'awaiting_acceptance') return {role:'po', kind:'acceptance'};
  if (ticket.status === 'awaiting_approval') return {role:ticket.stage, kind:'delivery'};
  return null;
}
export function validateDecision(ticket, decision) {
  const expected = expectedApproval(ticket);
  const item = ticket.artifacts.find(a => a.id === decision.artifactId);
  if (!expected || !item || decision.revision !== ticket.revision || item.revision !== ticket.revision ||
      item.role !== expected.role || decision.role !== expected.role || item.kind !== expected.kind || item.id !== ticket.pendingArtifact) {
    throw new Error('Décision périmée, rôle incorrect ou livrable différent de celui attendu.');
  }
  if (!['approve','revise','block'].includes(decision.action)) throw new Error('Décision inconnue.');
  if (decision.action !== 'approve' && !String(decision.comment ?? '').trim()) throw new Error('Un commentaire est nécessaire pour corriger ou bloquer.');
  return item;
}
export function applyRevision(ticket, snapshot) {
  if (snapshot.fingerprint === ticket.fingerprint) return false;
  const previous = {name:ticket.name,business:ticket.business,revision:ticket.revision};
  Object.assign(ticket,snapshot);
  ticket.revision++;
  ticket.revisions.push({number:ticket.revision,...snapshot,at:new Date().toISOString()});
  ticket.status='awaiting_change_approval'; ticket.error=null; ticket.accepted=false; ticket.ready=false;
  ticket.impactFrom=previous;
  for (const stage of Object.values(ticket.stages)) stage.status='needs_review';
  const impact=artifact(ticket,'po',`Le besoin a changé de V${previous.revision} à V${ticket.revision}. Les étapes du ticket et leurs dépendances sont suspendues.\n\nAVANT\n${previous.business}\n\nAPRÈS\n${snapshot.business}\n\nAprès approbation du plan de reprise, le PO clarifiera la nouvelle version ; les étapes nécessaires seront réexaminées. Le travail et les décisions précédents sont conservés.`,{kind:'impact'});
  ticket.artifacts.push(impact); ticket.pendingArtifact=impact.id;
  return true;
}
