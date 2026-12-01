// Pure permission rules for the Support Circle.
// The local preview and UI use these rules. In a multi-user deployment the
// SERVER must enforce the same rules on every request (see README).
export const CATEGORIES = {
  check_in_status: {
    label: 'Check-in status',
    locked: false,
    defaultOn: true,
    help: 'Whether you are okay, having a hard day, or in a flare.',
  },
  medication_reminders: {
    label: 'Medication reminders',
    locked: false,
    defaultOn: false,
    help: 'Counts of medications taken today. Doses and notes stay private.',
  },
  appointment_reminders: {
    label: 'Appointment reminders',
    locked: false,
    defaultOn: false,
    help: 'Date and time of your next appointment.',
  },
  severe_flare_alerts: {
    label: 'Severe flare alerts',
    locked: false,
    defaultOn: false,
    help: 'Shows when a severe flare was logged in the last 12 hours.',
  },
  journal_and_symptoms: {
    label: 'Journal and symptoms',
    locked: true,
    help: 'Always private. Share a dated summary you create instead.',
  },
  medical_documents: {
    label: 'Medical documents',
    locked: true,
    help: 'Always private.',
  },
  live_location: {
    label: 'Live location',
    locked: true,
    help: 'Only through Emergency Mode, time-limited. Not in this version.',
  },
};

export const UNLOCKED = Object.keys(CATEGORIES).filter((k) => !CATEGORIES[k].locked);
export const LOCKED = Object.keys(CATEGORIES).filter((k) => CATEGORIES[k].locked);

export function defaultGrants() {
  return Object.fromEntries(UNLOCKED.map((k) => [k, CATEGORIES[k].defaultOn]));
}

// Sensitive categories can never be switched on from the sharing UI.
export function sanitizeGrants(input = {}) {
  return Object.fromEntries(UNLOCKED.map((k) => [k, input[k] === true]));
}

export function isLive(supporter, now = new Date()) {
  if (!supporter || supporter.revokedAt) return false;
  if (supporter.status !== 'active') return false;
  return new Date(supporter.expiresAt) > now;
}

export function canRead(supporter, category, now = new Date()) {
  if (CATEGORIES[category]?.locked !== false) return false; // unknown or locked
  return isLive(supporter, now) && supporter.grants?.[category] === true;
}

// Builds exactly what one supporter may see. Nothing else leaves this function.
export function supporterSnapshot(owner, supporter, now = new Date()) {
  if (!isLive(supporter, now)) return { active: false, reason: 'inactive' };
  if (owner.settings?.sharingPaused) return { active: false, reason: 'paused' };

  const day = now.toLocaleDateString('en-CA');
  const out = { active: true };

  if (canRead(supporter, 'check_in_status', now) && owner.checkIn) {
    out.status = owner.checkIn.status;
    out.need = owner.checkIn.need ?? null;
  }

  if (canRead(supporter, 'medication_reminders', now)) {
    const meds = (owner.meds || []).filter((m) => !m.archived);
    const takenIds = new Set(
      (owner.doses || [])
        .filter((d) => d.day === day && (d.status === 'taken' || d.status === 'late'))
        .map((d) => d.medId),
    );
    out.medications = {
      total: meds.length,
      taken: meds.filter((m) => takenIds.has(m.id)).length,
    };
  }

  if (canRead(supporter, 'appointment_reminders', now)) {
    const next = (owner.appointments || [])
      .filter((a) => a.date >= day)
      .sort((a, b) => (a.date + (a.time || '')).localeCompare(b.date + (b.time || '')))[0];
    if (next) out.nextAppointment = { date: next.date, time: next.time || '' };
  }

  if (canRead(supporter, 'severe_flare_alerts', now)) {
    const cutoff = now.getTime() - 12 * 3600e3;
    out.severeFlare = (owner.entries || []).some(
      (e) =>
        e.kind === 'flare' &&
        (e.severity === 'severe' || e.severity === 'unbearable') &&
        Date.parse(e.at) >= cutoff,
    );
  }

  return out;
}
