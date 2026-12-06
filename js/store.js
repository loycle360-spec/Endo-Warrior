// Local persistence for the Endo-Warrior prototype.
// Data is kept in localStorage and is NOT encrypted yet. Before real health data
// is stored, move this module to an encrypted store (see README, "Before launch").
const KEY = 'endo-warrior:v1';

function getStorage() {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      return window.localStorage;
    }
  } catch {}
  if (typeof globalThis !== 'undefined' && globalThis.__mockLocalStorage) {
    return globalThis.__mockLocalStorage;
  }
  if (!globalThis.__inMemoryStorage) {
    const mem = new Map();
    globalThis.__inMemoryStorage = {
      getItem: (k) => (mem.has(k) ? mem.get(k) : null),
      setItem: (k, v) => mem.set(k, String(v)),
      removeItem: (k) => mem.delete(k),
    };
  }
  return globalThis.__inMemoryStorage;
}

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
  const storage = getStorage();
  const raw = storage.getItem(KEY);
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
    storage.setItem(`${KEY}:corrupt-${Date.now()}`, raw);
    console.error('Saved data was unreadable; a backup copy was kept.', err);
    return emptyState();
  }
}

export function save(state) {
  try {
    const storage = getStorage();
    storage.setItem(KEY, JSON.stringify(state));
  } catch (err) {
    console.error('Could not save. Storage may be full.', err);
  }
}

export const uid = () =>
  crypto.randomUUID
    ? crypto.randomUUID()
    : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
