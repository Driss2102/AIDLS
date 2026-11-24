const form = document.querySelector('#booking-form');
const submit = form.querySelector('button');
const refresh = document.querySelector('#refresh');
const roomSelect = document.querySelector('#room');
const bookings = document.querySelector('#bookings');
const policyLabel = document.querySelector('#policy');
const policyVersion = document.querySelector('#policy-version');
const message = document.querySelector('#message');
const dateFormat = new Intl.DateTimeFormat('fr', { dateStyle: 'medium', timeStyle: 'short' });
const roomNames = new Map();

async function api(path, options) {
  const response = await fetch(path, options);
  const body = await response.json();
  if (!response.ok) throw new Error(body.error ?? 'La requête a échoué.');
  return body;
}

function report(content = '', error = false) {
  message.textContent = content;
  message.classList.toggle('error', error);
}

function renderBooking(item) {
  const row = document.createElement('li');
  row.className = 'booking';
  const details = document.createElement('div');
  const title = document.createElement('h3');
  title.textContent = roomNames.get(item.roomId) ?? item.roomId;
  const start = document.createElement('time');
  start.dateTime = item.startsAt;
  start.textContent = dateFormat.format(new Date(item.startsAt));
  details.append(title, start);

  const actions = document.createElement('div');
  actions.className = 'booking-actions';
  if (item.canCancel) {
    const cancel = document.createElement('button');
    cancel.type = 'button';
    cancel.className = 'secondary';
    cancel.textContent = 'Annuler';
    cancel.setAttribute('aria-label', `Annuler ${title.textContent} le ${start.textContent}`);
    cancel.addEventListener('click', () => cancelBooking(item.id, cancel));
    actions.append(cancel);
  } else {
    const status = document.createElement('p');
    status.className = 'muted';
    status.textContent = item.status === 'cancelled' ? 'Annulée' : 'Délai d’annulation dépassé';
    actions.append(status);
  }
  row.append(details, actions);
  return row;
}

async function loadBookings() {
  bookings.setAttribute('aria-busy', 'true');
  refresh.disabled = true;
  try {
    const { policy, reservations } = await api('/api/reservations');
    policyLabel.textContent = `Annulation possible au moins ${policy.minCancellationNoticeHours} h avant le début.`;
    policyVersion.textContent = `${policy.requirementId} · V${policy.version}`;
    policyVersion.hidden = false;
    const list = document.createElement('ul');
    list.className = 'booking-list';
    list.append(...reservations.map(renderBooking));
    bookings.replaceChildren(list);
  } finally {
    bookings.setAttribute('aria-busy', 'false');
    refresh.disabled = false;
  }
}

async function cancelBooking(id, button) {
  button.disabled = true;
  report();
  try {
    await api(`/api/reservations/${encodeURIComponent(id)}/cancel`, { method: 'POST' });
    await loadBookings();
    report('Réservation annulée.');
  } catch (error) {
    report(error.message, true);
  } finally {
    button.disabled = false;
  }
}

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  const values = new FormData(form);
  submit.disabled = true;
  report();
  try {
    await api('/api/reservations', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        roomId: values.get('roomId'),
        startsAt: new Date(values.get('startsAt')).toISOString(),
      }),
    });
    form.reset();
    await loadBookings();
    report('Salle réservée.');
  } catch (error) {
    report(error.message, true);
  } finally {
    submit.disabled = false;
  }
});

refresh.addEventListener('click', async () => {
  try {
    report();
    await loadBookings();
  } catch (error) {
    report(error.message, true);
  }
});

async function initialize() {
  try {
    const { rooms } = await api('/api/rooms');
    for (const room of rooms) {
      roomNames.set(room.id, room.name);
      roomSelect.add(new Option(`${room.name} · ${room.capacity} places`, room.id));
    }
    submit.disabled = rooms.length === 0;
    await loadBookings();
  } catch (error) {
    bookings.setAttribute('aria-busy', 'false');
    report(error.message, true);
  }
}

await initialize();
