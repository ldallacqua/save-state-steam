const PREFIX = 'save-state-steam:';
const LEGACY_PREFIX = 'shelf-status:';
const NAMES = ['collection-overrides', 'enforce-exclusive', 'remembered-status-ids', 'hide-adult'] as const;
// Preferências criadas depois do Shelf Status não têm valor antigo para migrar.
type Preference = (typeof NAMES)[number] | 'auto-hold' | 'auto-play' | 'row-art' | 'hide-on-start' | 'hide-private' | 'hidden-by-start' | 'hide-in-steam' | 'steam-hidden-apps' | 'steam-archived-apps';

// Copy only missing keys so the previous version stays usable during rollback.
for (const name of NAMES) {
  try {
    const key = PREFIX + name;
    if (localStorage.getItem(key) !== null) continue;
    const legacy = localStorage.getItem(LEGACY_PREFIX + name);
    if (legacy !== null) localStorage.setItem(key, legacy);
  } catch {
    // Steam may deny storage during startup. Reads fall back to their defaults.
  }
}

export function readRawPreference(name: Preference): string | null {
  return localStorage.getItem(PREFIX + name);
}

export function readPreference<T>(name: Preference, fallback: T): T {
  try {
    const value = readRawPreference(name);
    return value === null ? fallback : JSON.parse(value) as T;
  } catch {
    return fallback;
  }
}

export function writePreference(name: Preference, value: unknown) {
  localStorage.setItem(PREFIX + name, JSON.stringify(value));
}
