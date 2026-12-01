// What the owner shares with the server. These builders are the whitelist:
// journal text, symptoms, triggers and notes never leave the device.
import { api, session } from './api.js';

export function statusPayload(S, now = new Date()) {
  const day = now.toLocaleDateString('en-CA');
  const meds = S.meds.filter((m) => !m.archived);
  const takenIds = new Set(
    S.doses.filter((d) => d.day === day && (d.status === 'taken' || d.status === 'late')).map((d) => d.medId),
  );
  const next = S.appointments
    .filter((a) => a.date >= day)
    .sort((a, b) => (a.date + (a.time || '')).localeCompare(b.date + (b.time || '')))[0];
  const severe = S.entries.filter((e) => e.kind === 'flare' && (e.severity === 'severe' || e.severity === 'unbearable')).at(-1);
  const recentSevere = severe && now.getTime() - Date.parse(severe.at) < 12 * 3600e3 ? severe.at : null;
  return {
    status: S.checkIn?.status ?? null,
    need: S.checkIn?.need ?? null,
    medsTaken: meds.filter((m) => takenIds.has(m.id)).length,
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

// Called after every save. Silent when signed out or offline: the device copy is always the working copy.
export async function syncAll(S) {
  if (!session()) return;
  try {
    await Promise.all([api.putStatus(statusPayload(S)), api.putCard(cardPayload(S))]);
  } catch {
    /* offline: the next save will try again */
  }
}
