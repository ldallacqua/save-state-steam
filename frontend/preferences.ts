const PREFIX = 'save-state-steam:';
const LEGACY_PREFIX = 'shelf-status:';
const NAMES = ['hide-adult'] as const;
// Preferências criadas depois do Shelf Status não têm valor antigo para migrar.
type Preference = (typeof NAMES)[number] | 'hide-on-start' | 'hidden-seen' | 'steam-hidden-apps';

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

export function readPreference<T>(name: Preference, fallback: T): T {
  try {
    const value = localStorage.getItem(PREFIX + name);
    return value === null ? fallback : JSON.parse(value) as T;
  } catch {
    return fallback;
  }
}

export function writePreference(name: Preference, value: unknown) {
  try {
    localStorage.setItem(PREFIX + name, JSON.stringify(value));
  } catch (e) {
    // Vale só nesta sessão: esconder não pode depender de gravar.
    console.warn('[save-state-steam] não consegui gravar uma preferência', e);
  }
}
