const HOUR_MS = 60 * 60 * 1000;

export const cancellationPolicy = Object.freeze({
  requirementId: 'REQ-07',
  version: 1,
  minCancellationNoticeHours: 24,
});

export function canCancel(reservation, now) {
  const minimumNotice = cancellationPolicy.minCancellationNoticeHours * HOUR_MS;
  return reservation.status === 'confirmed' && reservation.startsAt - now >= minimumNotice;
}
