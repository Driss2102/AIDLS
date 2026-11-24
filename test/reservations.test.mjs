import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Readable } from 'node:stream';
import { test } from 'node:test';
import { createReservationServer } from '../server.mjs';

const HOUR_MS = 60 * 60 * 1000;
const now = Date.UTC(2030, 0, 1, 9);
const requirementsUrl = new URL('../context/requirements.json', import.meta.url);
const { 'REQ-07': rule } = JSON.parse(readFileSync(requirementsUrl, 'utf8'));

function startServer() {
  const server = createReservationServer({ clock: () => now });
  return (path, { method = 'GET', body } = {}) => new Promise((done) => {
    const request = Readable.from(body ? [Buffer.from(body)] : []);
    request.url = path;
    request.method = method;

    // Appelle le gestionnaire HTTP du serveur en mémoire.
    let status;
    let headers;
    server.emit('request', request, {
      writeHead(code, fields) {
        status = code;
        headers = fields;
      },
      end(content) {
        done(new Response(content, { status, headers }));
      },
    });
  });
}

function book(api, roomId, start) {
  return api('/api/reservations', {
    method: 'POST',
    body: JSON.stringify({ roomId, startsAt: new Date(start).toISOString() }),
  });
}

function cancel(api, id) {
  return api(`/api/reservations/${id}/cancel`, { method: 'POST' });
}

test('REQ-07 · l’API publie la version et le délai approuvés', async () => {
  const api = startServer();
  const response = await api('/api/reservations');
  const { policy } = await response.json();
  assert.equal(response.status, 200);
  assert.equal(policy.version, rule.version);
  assert.equal(policy.minCancellationNoticeHours, rule.minCancellationNoticeHours);
});

test('REQ-07 · les cas à 1 h et 3 h respectent la règle approuvée', async () => {
  const api = startServer();
  const { reservations } = await (await api('/api/reservations')).json();
  for (const hours of [3, 1]) {
    const id = `demo-${hours}h`;
    const eligible = hours >= rule.minCancellationNoticeHours;
    assert.equal(reservations.find((item) => item.id === id).canCancel, eligible, `Affichage à ${hours} h`);
    const response = await cancel(api, id);
    assert.equal(response.status, eligible ? 200 : 409, `Annulation à ${hours} h`);
    if (eligible) assert.equal((await response.json()).status, 'cancelled');
  }
});

test('REQ-07 · le seuil est inclusif et une répétition conserve l’annulation', async () => {
  const api = startServer();
  const start = now + rule.minCancellationNoticeHours * HOUR_MS;
  const tooLate = await (await book(api, 'oasis', start - 1)).json();
  const exact = await (await book(api, 'rif', start)).json();
  assert.equal((await cancel(api, tooLate.id)).status, 409);
  assert.equal((await cancel(api, exact.id)).status, 200);
  assert.equal((await (await cancel(api, exact.id)).json()).status, 'cancelled');
});

test('une salle ne peut pas recevoir deux réservations simultanées', async () => {
  const api = startServer();
  const start = now + 5 * HOUR_MS;
  const results = await Promise.all([book(api, 'oasis', start), book(api, 'oasis', start)]);
  assert.deepEqual(results.map((response) => response.status).sort(), [201, 409]);
  assert.equal((await book(api, 'oasis', start + HOUR_MS)).status, 201);
});

test('le serveur fournit la page et les ressources de l’interface', async () => {
  const api = startServer();
  const page = await api('/');
  assert.equal(page.status, 200);
  assert.match(await page.text(), /Réservation de salles/);
  assert.match((await api('/app.js')).headers.get('content-type'), /javascript/);
  assert.match((await api('/styles.css')).headers.get('content-type'), /text\/css/);
});
