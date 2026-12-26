// Save State for Steam — notas dos jogos, de 0 a 100.
//
// O backend (load_scores / save_scores em backend/main.lua) guarda tudo num arquivo JSON fora do
// perfil do navegador da Steam. Aqui fica a cópia em memória: carregada uma vez ao abrir a Steam e
// regravada inteira a cada mudança, uma gravação por vez.
//
// 0 é uma nota de verdade. Sem nota é a ausência do jogo no arquivo.
// Se a leitura falhar ou o arquivo estiver estranho, as notas ficam travadas: gravar agora
// apagaria as que estão no arquivo.
import { reportScores, type ScoresFailure } from './diagnostics';

export type ScoresState = 'loading' | 'ready' | 'failed';

interface Entry {
  score: number;
  /** Quando a nota mudou, em segundos. Na sincronização, a mais recente vai primeiro. */
  at: number;
}

/** Formato do arquivo. Uma versão maior é de um plugin mais novo: não lemos nem gravamos por cima. */
const FORMAT = 'save-state-steam/scores';
const FILE_VERSION = 1;
const RETRY_MS = 2000;

const entries = new Map<number, Entry>();
let state: ScoresState = 'loading';
let loadFailure: ScoresFailure | null = null;
let saveFailure: ScoresFailure | null = null;

// ---------- quem acompanha (chip, selo da lista, diagnóstico) ----------
const listeners = new Set<() => void>();
let version = 0;
function changed() {
  version++;
  listeners.forEach((l) => {
    try {
      l();
    } catch {
      /* um ouvinte com erro não impede os outros */
    }
  });
}
export function subscribeScores(l: () => void): () => void {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
}
export const getScoresVersion = () => version;
export const getScoresState = () => state;
export const scoreCount = () => entries.size;
/** Por que a leitura falhou (só com o estado failed). */
export const getScoresFailure = () => (state === 'failed' ? loadFailure : null);

/** Todas as notas, para a sincronização com o Save State. */
export const listScores = (): ReadonlyMap<number, Readonly<Entry>> => entries;

/** Nota do jogo (0 a 100) ou null quando não tem. */
export function getScore(appid: number): number | null {
  return entries.get(appid)?.score ?? null;
}

export function isScore(n: unknown): n is number {
  return typeof n === 'number' && Number.isInteger(n) && n >= 0 && n <= 100;
}

function report() {
  reportScores(state, state === 'failed' ? loadFailure : saveFailure, entries.size);
}

// ---------- ler ----------
class FormatError extends Error {
  constructor(readonly failure: ScoresFailure) {
    super(failure);
  }
}

/** O backend devolve o texto do arquivo; o Millennium já converte em objeto quando é JSON.
 *  "" = ainda não existe arquivo. */
export function parseScores(raw: unknown): Map<number, Entry> {
  const out = new Map<number, Entry>();
  if (raw === '' || raw === null || raw === undefined) return out;
  let data: unknown = raw;
  if (typeof raw === 'string') {
    try {
      data = JSON.parse(raw);
    } catch {
      throw new FormatError('corrupt');
    }
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new FormatError('corrupt');
  const file = data as { version?: unknown; scores?: unknown };
  if (typeof file.version === 'number' && file.version > FILE_VERSION) throw new FormatError('newer');
  const scores = file.scores ?? {};
  if (typeof scores !== 'object' || Array.isArray(scores)) throw new FormatError('corrupt');
  for (const [key, value] of Object.entries(scores as Record<string, unknown>)) {
    const appid = Number(key);
    if (!Number.isInteger(appid) || appid <= 0) continue;
    const item = typeof value === 'number' ? { score: value } : (value as { score?: unknown; at?: unknown } | null);
    if (!item || !isScore(item.score)) continue;
    out.set(appid, { score: item.score, at: typeof item.at === 'number' && Number.isFinite(item.at) ? item.at : 0 });
  }
  return out;
}

let loading: Promise<void> | null = null;

async function readOnce(): Promise<void> {
  // backend.*: as funções ---@ffi de backend/main.lua (o Starlight gera os tipos).
  const raw: unknown = await backend.load_scores();
  const loaded = parseScores(raw);
  entries.clear();
  loaded.forEach((e, appid) => entries.set(appid, e));
}

/** Carrega o arquivo. Tenta de novo uma vez, caso o backend ainda esteja subindo. Nunca rejeita. */
export function loadScores(): Promise<void> {
  if (state === 'ready') return Promise.resolve();
  return (loading ??= (async () => {
    if (state !== 'loading') {
      state = 'loading';
      changed();
      report();
    }
    for (let attempt = 0; attempt < 2; attempt++) {
      if (attempt) await new Promise((r) => setTimeout(r, RETRY_MS));
      try {
        await readOnce();
        state = 'ready';
        loadFailure = null;
        break;
      } catch (e) {
        loadFailure = e instanceof FormatError ? e.failure : 'backend-error';
        // Arquivo estranho não melhora tentando de novo.
        if (e instanceof FormatError) break;
      }
    }
    if (state !== 'ready') {
      state = 'failed';
      console.warn('[save-state-steam] não deu para ler as notas:', loadFailure);
    }
    loading = null;
    report();
    changed();
  })());
}

// ---------- gravar ----------
function serialize(): string {
  const scores: Record<string, Entry> = {};
  [...entries.keys()].sort((a, b) => a - b).forEach((appid) => {
    scores[String(appid)] = entries.get(appid)!;
  });
  return JSON.stringify({ format: FORMAT, version: FILE_VERSION, scores }, null, 2);
}

async function write(): Promise<boolean> {
  try {
    const ok: unknown = await backend.save_scores(serialize());
    saveFailure = ok === true || ok === 'true' ? null : 'not-saved';
  } catch {
    saveFailure = 'backend-error';
  }
  report();
  changed();
  return saveFailure === null;
}

// Uma gravação por vez. Quem pede durante uma gravação espera a próxima, que leva tudo.
let inFlight: Promise<boolean> | null = null;
let queued: Promise<boolean> | null = null;

function persist(): Promise<boolean> {
  if (queued) return queued;
  if (!inFlight) {
    inFlight = write().finally(() => {
      inFlight = null;
    });
    return inFlight;
  }
  queued = inFlight.then(() => {
    queued = null;
    return persist();
  });
  return queued;
}

// ---------- mudanças feitas pela pessoa (as que vieram do Save State não passam por aqui) ----------
type OnEdit = (appid: number, score: number | null) => void;
const editListeners = new Set<OnEdit>();
export function subscribeEdits(l: OnEdit): () => void {
  editListeners.add(l);
  return () => {
    editListeners.delete(l);
  };
}

/** Notas que vieram do Save State, numa gravação só. As de memória mudam na hora; resolve com true
 *  quando o arquivo está em dia. */
export function applyScores(scores: ReadonlyMap<number, number | null>): Promise<boolean> {
  if (state !== 'ready') return Promise.resolve(false);
  const at = Math.floor(Date.now() / 1000);
  let any = false;
  for (const [appid, score] of scores) {
    if ((entries.get(appid)?.score ?? null) === score) continue;
    if (score === null) entries.delete(appid);
    else entries.set(appid, { score, at });
    any = true;
  }
  if (any) changed();
  // Uma gravação que falhou antes, ou que ainda está em andamento, também conta.
  return any || saveFailure !== null || inFlight !== null ? persist() : Promise.resolve(true);
}

/** Dá (0 a 100) ou tira (null) a nota. Resolve com true quando o arquivo foi gravado. */
export function setScore(appid: number, score: number | null): Promise<boolean> {
  if (state !== 'ready' || !Number.isInteger(appid) || appid <= 0) return Promise.resolve(false);
  if (score !== null && !isScore(score)) return Promise.resolve(false);
  const current = entries.get(appid);
  if (score === null ? !current : current?.score === score) return Promise.resolve(saveFailure === null || persist());
  if (score === null) entries.delete(appid);
  else entries.set(appid, { score, at: Math.floor(Date.now() / 1000) });
  changed();
  const saved = persist();
  editListeners.forEach((l) => {
    try {
      l(appid, score);
    } catch {
      /* a sincronização não atrapalha a nota */
    }
  });
  return saved;
}
