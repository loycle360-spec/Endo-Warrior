// What the owner shares with the server. These builders are the whitelist:
// journal text, symptoms, triggers and notes never leave the device.
import { api, session } from './api.js';

const SYNC_DEBOUNCE_MS = 250;
let pending = null;
let timer = null;
let syncing = false;
let activeToken = null;
let sentStatus = null;
let sentCard = null;

export function statusPayload(S, now = new Date()) {
  const day = now.toLocaleDateString('en-CA');
  const meds = S.meds.filter((m) => !m.archived);
  const activeMedIds = new Set(meds.map((m) => m.id));
  const takenIds = new Set();
  for (const dose of S.doses) {
    if (dose.day === day && activeMedIds.has(dose.medId) && (dose.status === 'taken' || dose.status === 'late')) {
      takenIds.add(dose.medId);
    }
  }

  let next = null;
  for (const appointment of S.appointments) {
    if (appointment.date < day) continue;
    if (!next || `${appointment.date}${appointment.time || ''}` < `${next.date}${next.time || ''}`) {
      next = appointment;
    }
  }

  let severe = null;
  for (let i = S.entries.length - 1; i >= 0; i -= 1) {
    const entry = S.entries[i];
    if (entry.kind === 'flare' && (entry.severity === 'severe' || entry.severity === 'unbearable')) {
      severe = entry;
      break;
    }
  }
  const recentSevere = severe && now.getTime() - Date.parse(severe.at) < 12 * 3600e3 ? severe.at : null;

  return {
    status: S.checkIn?.status ?? null,
    need: S.checkIn?.need ?? null,
    medsTaken: takenIds.size,
    medsTotal: meds.length,
    nextAppointmentDate: next?.date ?? null,
    nextAppointmentTime: next?.time || null,
    severeFlareAt: recentSevere,
  };
}

export function cardPayload(S) {
  return {
    name: S.profile.name || '',
    allergies: S.emergency.allergies || '',
    medications: S.meds
      .filter((m) => !m.archived)
      .map((m) => `${m.name} ${m.dose || ''}`.trim())
      .join(', '),
    clinician: S.emergency.clinician || '',
    hospital: S.emergency.hospital || '',
    contacts: S.emergency.contacts || '',
    redFlags: S.emergency.redFlags || '',
  };
}

function scheduleFlush() {
  clearTimeout(timer);
  timer = setTimeout(() => {
    timer = null;
    void flush();
  }, SYNC_DEBOUNCE_MS);
}

async function flush() {
  if (syncing || !pending) return;
  const batch = pending;
  pending = null;
  const currentSession = session();
  if (!currentSession || currentSession.token !== batch.token) {
    activeToken = currentSession?.token ?? null;
    sentStatus = null;
    sentCard = null;
    return;
  }

  syncing = true;
  try {
    const jobs = [];
    if (batch.statusJson !== sentStatus) {
      jobs.push(api.putStatus(batch.status).then((result) => {
        if (result.ok) sentStatus = batch.statusJson;
      }));
    }
    if (batch.cardJson !== sentCard) {
      jobs.push(api.putCard(batch.card).then((result) => {
        if (result.ok) sentCard = batch.cardJson;
      }));
    }
    await Promise.allSettled(jobs);
  } finally {
    syncing = false;
    if (pending) void flush();
  }
}

export function flushSync() {
  clearTimeout(timer);
  timer = null;
  return flush();
}

// Coalesce bursts of local saves, serialize requests, and skip payloads already
// accepted by this session. A failed/offline request remains eligible next save.
export function syncAll(S) {
  const currentSession = session();
  if (!currentSession?.token) return Promise.resolve();
  if (activeToken !== currentSession.token) {
    activeToken = currentSession.token;
    sentStatus = null;
    sentCard = null;
  }
  const status = statusPayload(S);
  const card = cardPayload(S);
  pending = {
    token: currentSession.token,
    status,
    card,
    statusJson: JSON.stringify(status),
    cardJson: JSON.stringify(card),
  };
  scheduleFlush();
  return flushSync();
}
