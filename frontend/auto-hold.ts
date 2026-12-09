// Save State for Steam — pausa automática entre PLAYING e ON HOLD.
//
//   PLAYING → ON HOLD: o jogo ficou N dias sem ser aberto.
//   ON HOLD → PLAYING: o jogo foi aberto depois de entrar em ON HOLD.
//
// "Aberto" vem de rt_last_time_played, a mesma data que a Steam mostra como "Jogado pela
// última vez". Para não punir quem acabou de pôr um jogo em PLAYING, os N dias contam a partir
// do mais recente entre a última vez aberto e o momento em que a extensão viu o jogo entrar no
// status. As mudanças usam setStatusMany, o mesmo caminho do seletor, então a Steam continua
// gravando e sincronizando as coleções.
import { getAppsInStatus, getStatusDefs, getStatusesForApp, readUserCollections, setStatusMany, type StatusDef, subscribe } from './collections';
import { readPreference, writePreference } from './preferences';

const DAY = 86_400_000;
const CHECK_EVERY = 60_000;
export const AUTO_HOLD_DAYS = [14, 30, 60, 90] as const;

interface Entry {
  /** coleção em que o jogo estava quando foi visto */
  c: string;
  /** quando entrou nela (ms); 0 = já estava lá antes de ligar, vale a última vez aberto */
  t: number;
}
interface Saved {
  /** 0 = desligado */
  days: number;
  /** false até a primeira checagem depois de ligar */
  ready: boolean;
  entries: Record<string, Entry>;
}
const OFF: Saved = { days: 0, ready: false, entries: {} };

export type AutoHoldState = 'off' | 'waiting' | 'missing' | 'no-data' | 'ok' | 'failed';

let saved: Saved | null = null;
let state: AutoHoldState = 'off';
let errorText = '';
let moved = { toHold: 0, toPlaying: 0 };
let running = false;
let timer: ReturnType<typeof setInterval> | undefined;
let version = 0;
const listeners = new Set<() => void>();

function load(): Saved {
  if (!saved) {
    const raw = readPreference<Partial<Saved>>('auto-hold', OFF);
    saved = {
      days: typeof raw.days === 'number' && raw.days > 0 ? raw.days : 0,
      ready: raw.ready === true,
      entries: raw.entries && typeof raw.entries === 'object' ? raw.entries : {},
    };
  }
  return saved;
}

function save(next: Saved) {
  saved = next;
  writePreference('auto-hold', next);
}

function changed() {
  version++;
  listeners.forEach((l) => {
    try {
      l();
    } catch {
      /* ignora */
    }
  });
}

function setState(next: AutoHoldState) {
  if (next === state) return;
  state = next;
  changed();
}

/** ms da última vez que o jogo foi aberto; null se a Steam não informar. */
function lastPlayed(appid: number): number | null {
  const value = (window.appStore?.GetAppOverviewByAppID(appid) as { rt_last_time_played?: unknown } | null)?.rt_last_time_played;
  return typeof value === 'number' && value >= 0 ? value * 1000 : null;
}

export function getAutoHoldDays(): number {
  return load().days;
}

/** 0 desliga. Ligar (ou mudar de desligado para ligado) recomeça a contagem dos jogos atuais. */
export function setAutoHoldDays(days: number) {
  const current = load();
  const on = days > 0;
  save(on ? { days, ready: current.days > 0 && current.ready, entries: current.days > 0 ? current.entries : {} } : OFF);
  if (on) moved = { toHold: 0, toPlaying: 0 };
  changed();
  check();
}

export function getAutoHoldState(): { state: AutoHoldState; days: number; moved: { toHold: number; toPlaying: number }; error: string } {
  return { state: state === 'off' && load().days > 0 ? 'waiting' : state, days: load().days, moved, error: errorText };
}

export function findAutoHoldStatuses(defs: readonly StatusDef[] = getStatusDefs()) {
  return { playing: defs.find((d) => d.key === 'playing'), hold: defs.find((d) => d.key === 'on-hold') };
}

export const subscribeAutoHold = (l: () => void) => {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
};
export const getAutoHoldVersion = () => version;

/** Uma checagem. Nada aqui pode lançar erro: roda dentro do aviso de mudança das coleções. */
export function check(now = Date.now()) {
  if (running) return;
  running = true;
  try {
    run(now);
  } catch (e) {
    errorText = e instanceof Error ? `${e.name}: ${e.message}`.slice(0, 160) : String(e).slice(0, 160);
    setState('failed');
    console.error('[save-state-steam] erro na pausa automática', e);
  } finally {
    running = false;
  }
}

function run(now: number) {
  const current = load();
  if (!current.days) return setState('off');
  if (!readUserCollections()) return setState('waiting');
  const { playing, hold } = findAutoHoldStatuses();
  if (!playing || !hold) return setState('missing');

  const tracked = new Set([playing.collectionId, hold.collectionId]);
  const entries: Record<string, Entry> = {};
  const toHold: number[] = [];
  const toPlaying: number[] = [];
  let known = 0;
  let unknown = 0;

  for (const collectionId of tracked) {
    for (const appid of getAppsInStatus(collectionId)) {
      // Jogo em mais de um status é conflito: o usuário resolve, a automação não mexe.
      if (getStatusesForApp(appid).length !== 1) continue;
      const played = lastPlayed(appid);
      const before = current.entries[appid];
      let entry: Entry;
      if (before && before.c === collectionId) entry = before;
      else if (!current.ready) entry = { c: collectionId, t: collectionId === playing.collectionId && played ? 0 : now };
      else entry = { c: collectionId, t: now };
      entries[appid] = entry;

      if (played === null) {
        unknown++;
        continue;
      }
      known++;
      if (collectionId === playing.collectionId) {
        if (now - Math.max(played, entry.t) >= current.days * DAY) toHold.push(appid);
      } else if (played > entry.t) {
        toPlaying.push(appid);
      }
    }
  }

  for (const appid of toHold) entries[appid] = { c: hold.collectionId, t: now };
  for (const appid of toPlaying) entries[appid] = { c: playing.collectionId, t: now };
  const next = { days: current.days, ready: true, entries };
  if (!current.ready || JSON.stringify(entries) !== JSON.stringify(current.entries)) save(next);

  if (toHold.length || toPlaying.length) {
    moved = { toHold: moved.toHold + toHold.length, toPlaying: moved.toPlaying + toPlaying.length };
    if (toHold.length) setStatusMany(toHold, hold.collectionId);
    if (toPlaying.length) setStatusMany(toPlaying, playing.collectionId);
    changed();
  }
  setState(unknown > 0 && known === 0 ? 'no-data' : 'ok');
}

/** Liga a checagem periódica e a checagem a cada mudança das coleções (idempotente). */
export function startAutoHold() {
  if (timer) return;
  timer = setInterval(() => check(), CHECK_EVERY);
  subscribe(() => check());
  check();
}
