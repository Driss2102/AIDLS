import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { cancellationPolicy, canCancel } from './src/cancellation-policy.mjs';

const HOUR_MS = 60 * 60 * 1000;
const rooms = [
  { id: 'atlas', name: 'Atlas', capacity: 8 },
  { id: 'rif', name: 'Rif', capacity: 4 },
  { id: 'oasis', name: 'Oasis', capacity: 12 },
];

const staticFiles = new Map([
  ['/', ['index.html', 'text/html; charset=utf-8']],
  ['/app.js', ['app.js', 'text/javascript; charset=utf-8']],
  ['/styles.css', ['styles.css', 'text/css; charset=utf-8']],
]);

class RequestError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function sendJson(response, status, body) {
  response.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  response.end(JSON.stringify(body));
}

async function readJson(request) {
  const chunks = [];
  let size = 0;
  for await (const chunk of request.iterator({ destroyOnReturn: false })) {
    size += chunk.length;
    if (size > 4096) {
      request.resume();
      throw new RequestError(413, 'La requête dépasse 4 Ko.');
    }
    chunks.push(chunk);
  }
  try {
    const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (body === null || Array.isArray(body) || typeof body !== 'object') {
      throw new TypeError('Un objet JSON est attendu.');
    }
    return body;
  } catch {
    throw new RequestError(400, 'Envoie un objet JSON valide.');
  }
}

function parseStart(value) {
  const time = typeof value === 'string' ? Date.parse(value) : NaN;
  if (!Number.isFinite(time) || new Date(time).toISOString() !== value) {
    throw new RequestError(400, 'Indique une date ISO en UTC avec les millisecondes.');
  }
  return time;
}

function reservationView(reservation, now) {
  return {
    id: reservation.id,
    roomId: reservation.roomId,
    startsAt: new Date(reservation.startsAt).toISOString(),
    endsAt: new Date(reservation.endsAt).toISOString(),
    status: reservation.status,
    canCancel: canCancel(reservation, now),
  };
}

function demoReservations(now) {
  return [
    ['demo-1h', 'rif', 1],
    ['demo-3h', 'atlas', 3],
    ['demo-26h', 'oasis', 26],
  ].map(([id, roomId, offset]) => ({
    id,
    roomId,
    startsAt: now + offset * HOUR_MS,
    endsAt: now + (offset + 1) * HOUR_MS,
    status: 'confirmed',
  }));
}

export function createReservationServer({ clock = Date.now } = {}) {
  const reservations = new Map(demoReservations(clock()).map((item) => [item.id, item]));

  return createServer(async (request, response) => {
    try {
      const { pathname } = new URL(request.url, 'http://localhost');
      const { method } = request;

      if (method === 'GET' && staticFiles.has(pathname)) {
        const [file, contentType] = staticFiles.get(pathname);
        const content = await readFile(new URL(`./public/${file}`, import.meta.url));
        response.writeHead(200, { 'Content-Type': contentType });
        response.end(content);
        return;
      }

      if (method === 'GET' && pathname === '/api/rooms') {
        return sendJson(response, 200, { rooms });
      }

      if (method === 'GET' && pathname === '/api/reservations') {
        const now = clock();
        const items = [...reservations.values()].sort((a, b) => a.startsAt - b.startsAt);
        return sendJson(response, 200, {
          policy: cancellationPolicy,
          reservations: items.map((item) => reservationView(item, now)),
        });
      }

      if (method === 'POST' && pathname === '/api/reservations') {
        const { roomId, startsAt } = await readJson(request);
        if (!rooms.some((room) => room.id === roomId)) {
          throw new RequestError(404, 'Salle introuvable.');
        }
        const start = parseStart(startsAt);
        const now = clock();
        if (start <= now || start + HOUR_MS > 8.64e15) {
          throw new RequestError(400, 'Choisis un créneau futur valide.');
        }
        const end = start + HOUR_MS;
        const overlaps = [...reservations.values()].some((item) =>
          item.status === 'confirmed' && item.roomId === roomId &&
          item.startsAt < end && item.endsAt > start);
        if (overlaps) {
          throw new RequestError(409, 'Cette salle est déjà réservée sur ce créneau.');
        }
        const item = { id: randomUUID(), roomId, startsAt: start, endsAt: end, status: 'confirmed' };
        reservations.set(item.id, item);
        return sendJson(response, 201, reservationView(item, now));
      }

      const cancellation = /^\/api\/reservations\/([a-zA-Z0-9-]+)\/cancel$/.exec(pathname);
      if (method === 'POST' && cancellation) {
        const item = reservations.get(cancellation[1]);
        if (!item) throw new RequestError(404, 'Réservation introuvable.');
        const now = clock();
        if (item.status === 'cancelled') return sendJson(response, 200, reservationView(item, now));
        if (!canCancel(item, now)) {
          const hours = cancellationPolicy.minCancellationNoticeHours;
          throw new RequestError(409, `L’annulation est possible au moins ${hours} h avant le début.`);
        }
        item.status = 'cancelled';
        return sendJson(response, 200, reservationView(item, now));
      }

      throw new RequestError(404, 'Page ou ressource introuvable.');
    } catch (error) {
      if (error instanceof RequestError) {
        sendJson(response, error.status, { error: error.message });
      } else {
        console.error(error);
        sendJson(response, 500, { error: 'Erreur interne du serveur.' });
      }
    }
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const port = Number(process.env.PORT ?? 3000);
  createReservationServer().listen(port, '127.0.0.1', () => {
    console.log(`WebS est accessible sur http://localhost:${port}`);
  });
}
