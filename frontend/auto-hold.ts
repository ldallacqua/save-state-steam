// Save State for Steam — automações de status.
//
//   Mover para PLAYING ao abrir: o jogo aberto vai para PLAYING. Jogos em COMPLETED ou PLAYED
//   mantêm o status.
//   Pausar jogos parados: o jogo em PLAYING que ficou N dias sem ser aberto vai para ON HOLD.
//
// "Aberto" vem de rt_last_time_played, a mesma data que a Steam mostra como "Jogado pela
// última vez". As mudanças usam setStatusMany, o mesmo caminho do seletor, então a Steam continua
// gravando e sincronizando as coleções.
import { getAppsInStatus, getStatusDefs, getStatusesForApp, readUserCollections, setStatusMany, type StatusDef, subscribe } from './collections';
import { readPreference, writePreference } from './preferences';

const DAY = 86_400_000;
const CHECK_EVERY = 60_000;
export const AUTO_HOLD_DAYS = [14, 30, 60, 90] as const;

/** EAppType da Steam. Programas, ferramentas e demos nunca ganham status sozinhos. */
const APP_GAME = 1;
const APP_SHORTCUT = 0x40000000;
/** Datas mais de um dia à frente do relógio do PC são ignoradas (relógio errado em outro PC). */
const FUTURE_SLACK_S = 86_400;

export type AutomationState = 'off' | 'waiting' | 'missing' | 'no-data' | 'ok' | 'failed';

let version = 0;
let running = false;
let timer: ReturnType<typeof setInterval> | undefined;
const listeners = new Set<() => void>();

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

const errorText = (e: unknown) => (e instanceof Error ? `${e.name}: ${e.message}` : String(e)).slice(0, 160);

export function findAutoHoldStatuses(defs: readonly StatusDef[] = getStatusDefs()) {
  return {
    playing: defs.find((d) => d.key === 'playing'),
    hold: defs.find((d) => d.key === 'on-hold'),
    completed: defs.find((d) => d.key === 'completed'),
    played: defs.find((d) => d.key === 'played'),
  };
}

export const subscribeAutoHold = (l: () => void) => {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
};
export const getAutoHoldVersion = () => version;

// =====================================================================
// Mover para PLAYING ao abrir
// =====================================================================
// Em vez de guardar a data de cada jogo, guarda a mais recente já vista (no relógio da própria
// Steam). Um jogo com data maior que essa foi aberto depois da última checagem, inclusive em
// outro PC enquanto esta Steam estava fechada.
interface PlaySaved {
  on: boolean;
  /** maior rt_last_time_played (s) já visto; 0 = ainda sem base (a primeira checagem não move nada) */
  since: number;
}
const PLAY_OFF: PlaySaved = { on: false, since: 0 };

interface Overview {
  appid: number;
  app_type?: number;
  rt_last_time_played?: unknown;
}

let playSaved: PlaySaved | null = null;
let playState: AutomationState = 'off';
let playError = '';
let playMoved = 0;

function loadPlay(): PlaySaved {
  if (!playSaved) {
    const raw = readPreference<Partial<PlaySaved>>('auto-play', PLAY_OFF);
    const on = raw.on === true;
    playSaved = { on, since: on && typeof raw.since === 'number' && raw.since > 0 ? raw.since : 0 };
  }
  return playSaved;
}

function savePlay(next: PlaySaved) {
  playSaved = next;
  writePreference('auto-play', next);
}

function setPlayState(next: AutomationState) {
  if (next === playState) return;
  playState = next;
  changed();
}

export const getAutoPlay = () => loadPlay().on;

/** Ligar começa do zero: só conta o que for aberto daqui em diante. */
export function setAutoPlay(on: boolean) {
  const wasOn = loadPlay().on;
  if (on === wasOn) return;
  savePlay(on ? { on: true, since: 0 } : PLAY_OFF);
  if (on) playMoved = 0;
  changed();
  check();
}

export function getAutoPlayState(): { state: AutomationState; moved: number; error: string } {
  return { state: playState === 'off' && loadPlay().on ? 'waiting' : playState, moved: playMoved, error: playError };
}

const allApps = (): Overview[] => (((window as any).appStore?.allApps as Overview[] | undefined) ?? []).filter(Boolean);

function opensInPlaying(ov: Overview, playing: StatusDef): boolean {
  const statuses = getStatusesForApp(ov.appid);
  // Jogo em mais de um status é conflito: o usuário resolve, a automação não mexe.
  if (statuses.length > 1) return false;
  const status = statuses[0];
  if (status && (status.collectionId === playing.collectionId || status.key === 'completed' || status.key === 'played')) return false;
  if (ov.app_type === APP_GAME) return true;
  // Atalho de fora da Steam só quando você já o trata como jogo (pôs num status).
  return ov.app_type === APP_SHORTCUT && !!status;
}

function runAutoPlay() {
  const current = loadPlay();
  if (!current.on) return setPlayState('off');
  if (!readUserCollections()) return setPlayState('waiting');
  const { playing } = findAutoHoldStatuses();
  if (!playing) return setPlayState('missing');

  const apps = allApps();
  if (!apps.length) return setPlayState('waiting');
  const limit = Math.floor(Date.now() / 1000) + FUTURE_SLACK_S;
  let newest = current.since;
  let known = 0;
  const opened: number[] = [];
  for (const ov of apps) {
    const played = ov.rt_last_time_played;
    if (typeof played !== 'number' || played < 0) continue;
    known++;
    if (played > limit) continue;
    if (played > newest) newest = played;
    if (current.since && played > current.since && opensInPlaying(ov, playing)) opened.push(ov.appid);
  }
  if (!known) return setPlayState('no-data');

  const since = Math.max(newest, 1);
  if (since !== current.since) savePlay({ on: true, since });
  if (opened.length) {
    playMoved += opened.length;
    setStatusMany(opened, playing.collectionId);
    changed();
  }
  setPlayState('ok');
}

// =====================================================================
// Pausar jogos parados
// =====================================================================
// Para não punir quem acabou de pôr um jogo em PLAYING, os N dias contam a partir do mais
// recente entre a última vez aberto e o momento em que a extensão viu o jogo entrar no status.
interface Entry {
  /** coleção em que o jogo estava quando foi visto */
  c: string;
  /** quando entrou nela (ms); 0 = já estava lá antes de ligar, vale a última vez aberto */
  t: number;
}
interface HoldSaved {
  /** 0 = desligado */
  days: number;
  /** false até a primeira checagem depois de ligar */
  ready: boolean;
  entries: Record<string, Entry>;
}
const HOLD_OFF: HoldSaved = { days: 0, ready: false, entries: {} };

let holdSaved: HoldSaved | null = null;
let holdState: AutomationState = 'off';
let holdError = '';
let holdMoved = 0;

function loadHold(): HoldSaved {
  if (!holdSaved) {
    const raw = readPreference<Partial<HoldSaved>>('auto-hold', HOLD_OFF);
    holdSaved = {
      days: typeof raw.days === 'number' && raw.days > 0 ? raw.days : 0,
      ready: raw.ready === true,
      entries: raw.entries && typeof raw.entries === 'object' ? raw.entries : {},
    };
  }
  return holdSaved;
}

function saveHold(next: HoldSaved) {
  holdSaved = next;
  writePreference('auto-hold', next);
}

function setHoldState(next: AutomationState) {
  if (next === holdState) return;
  holdState = next;
  changed();
}

/** ms da última vez que o jogo foi aberto; null se a Steam não informar. */
function lastPlayed(appid: number): number | null {
  const value = (window.appStore?.GetAppOverviewByAppID(appid) as { rt_last_time_played?: unknown } | null)?.rt_last_time_played;
  return typeof value === 'number' && value >= 0 ? value * 1000 : null;
}

export function getAutoHoldDays(): number {
  return loadHold().days;
}

/** 0 desliga. Ligar (de desligado para ligado) recomeça a contagem dos jogos atuais. */
export function setAutoHoldDays(days: number) {
  const current = loadHold();
  const on = days > 0;
  saveHold(on ? { days, ready: current.days > 0 && current.ready, entries: current.days > 0 ? current.entries : {} } : HOLD_OFF);
  if (on && !current.days) holdMoved = 0;
  changed();
  check();
}

export function getAutoHoldState(): { state: AutomationState; days: number; moved: number; error: string } {
  return { state: holdState === 'off' && loadHold().days > 0 ? 'waiting' : holdState, days: loadHold().days, moved: holdMoved, error: holdError };
}

function runAutoHold(now: number) {
  const current = loadHold();
  if (!current.days) return setHoldState('off');
  if (!readUserCollections()) return setHoldState('waiting');
  const { playing, hold } = findAutoHoldStatuses();
  if (!playing || !hold) return setHoldState('missing');

  const entries: Record<string, Entry> = {};
  const toHold: number[] = [];
  let known = 0;
  let unknown = 0;

  for (const appid of getAppsInStatus(playing.collectionId)) {
    if (getStatusesForApp(appid).length !== 1) continue;
    const played = lastPlayed(appid);
    const before = current.entries[appid];
    const entry: Entry =
      before && before.c === playing.collectionId ? before : { c: playing.collectionId, t: !current.ready && played ? 0 : now };
    if (played === null) {
      entries[appid] = entry;
      unknown++;
      continue;
    }
    known++;
    if (now - Math.max(played, entry.t) >= current.days * DAY) toHold.push(appid);
    else entries[appid] = entry;
  }

  if (!current.ready || JSON.stringify(entries) !== JSON.stringify(current.entries)) saveHold({ days: current.days, ready: true, entries });
  if (toHold.length) {
    holdMoved += toHold.length;
    setStatusMany(toHold, hold.collectionId);
    changed();
  }
  setHoldState(unknown > 0 && known === 0 ? 'no-data' : 'ok');
}

// =====================================================================
// Checagem
// =====================================================================
/** Uma checagem das duas automações. Nada aqui pode lançar erro: roda dentro do aviso de mudança das coleções. */
export function check(now = Date.now()) {
  if (running) return;
  running = true;
  try {
    // Primeiro o que foi aberto: um jogo que acabou de voltar para PLAYING já entra na contagem da pausa.
    try {
      runAutoPlay();
    } catch (e) {
      playError = errorText(e);
      setPlayState('failed');
      console.error('[save-state-steam] erro em "mover para PLAYING ao abrir"', e);
    }
    try {
      runAutoHold(now);
    } catch (e) {
      holdError = errorText(e);
      setHoldState('failed');
      console.error('[save-state-steam] erro na pausa automática', e);
    }
  } finally {
    running = false;
  }
}

/** Liga a checagem periódica e a checagem a cada mudança das coleções (idempotente). */
export function startAutoHold() {
  if (timer) return;
  timer = setInterval(() => check(), CHECK_EVERY);
  subscribe(() => check());
  check();
}
