// Local persistence for the Endo-Warrior prototype.
// Data is kept in localStorage and is NOT encrypted yet. Before real health data
// is stored, move this module to an encrypted store (see README, "Before launch").
const KEY = 'endo-warrior:v1';

export function emptyState() {
  return {
    schema: 1,
    profile: { name: '', conditions: [], cycleType: '' },
    emergency: { contacts: '', hospital: '', clinician: '', allergies: '', redFlags: '' },
    settings: {
      largeText: false,
      highContrast: false,
      darkMode: false,
      reducedMotion: false,
      remindersPaused: false,
      sharingPaused: false,
    },
    entries: [],
    meds: [],
    doses: [],
    appointments: [],
    supporters: [],
    audit: [],
    draft: null,
    checkIn: null,
  };
}

export function load() {
  const raw = localStorage.getItem(KEY);
  if (!raw) return emptyState();
  try {
    const saved = JSON.parse(raw);
    const base = emptyState();
    return {
      ...base,
      ...saved,
      profile: { ...base.profile, ...saved.profile },
      emergency: { ...base.emergency, ...saved.emergency },
      settings: { ...base.settings, ...saved.settings },
    };
  } catch (err) {
    // Never overwrite unreadable data silently: keep a copy first.
    localStorage.setItem(`${KEY}:corrupt-${Date.now()}`, raw);
    console.error('Saved data was unreadable; a backup copy was kept.', err);
    return emptyState();
  }
}

export function save(state) {
  try {
    localStorage.setItem(KEY, JSON.stringify(state));
  } catch (err) {
    console.error('Could not save. Storage may be full.', err);
  }
}

export const uid = () =>
  crypto.randomUUID
    ? crypto.randomUUID()
    : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
