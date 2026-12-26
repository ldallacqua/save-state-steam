// Save State for Steam — notas iguais aqui e no Save State (savestate.gg).
//
// O backend (sync_* em backend/main.lua) faz as chamadas e guarda a chave da conexão, que não chega
// aqui. Este módulo cuida do resto: pedir o código, mostrar o que a primeira sincronização vai fazer,
// e depois sincronizar sozinho: segundos depois de uma nota, ao abrir a Steam e ao usar a Biblioteca.
//
// O estado mora aqui, e não no painel: fechar as configurações ou ir ao navegador não perde o código.
// A nota é sempre gravada primeiro neste PC; sem resposta do Save State, ela espera a próxima vez.
// O que muda de cada lado é decidido em frontend/score-merge.ts.
import { reportScoreSync, type ScoreSyncKind } from './diagnostics';
import { plan, type Local, type Score } from './score-merge';
import { applyScores, getScoresState, isScore, listScores, loadScores, subscribeEdits, subscribeScores } from './scores';

/** off: sem conexão · code: esperando a resposta no site · summary: a primeira sincronização, para
 *  confirmar · postponed: conectado, sem sincronizar até confirmar · on · ended: o acesso acabou. */
export type SyncPhase =
  | 'loading' | 'off' | 'asking' | 'code' | 'expired' | 'refused' | 'too-many' | 'unreachable' | 'not-kept'
  | 'comparing' | 'summary' | 'postponed' | 'on' | 'ended';

export interface FirstSync {
  take: number;
  send: number;
  differ: number;
  waiting: number;
}

export interface SyncView {
  phase: SyncPhase;
  name: string;
  code: string;
  /** Até quando o código vale (ms). */
  until: number;
  /** Alguém pediu esta sincronização e ela está em andamento. */
  busy: boolean;
  /** O que impede de sincronizar agora. */
  problem: 'offline' | 'user' | 'file' | 'file-write' | null;
  lastAt: number | null;
  /** Notas de jogos que não estão no Save State. */
  waiting: number;
  first: FirstSync | null;
  /** Notas atualizadas pela última sincronização pedida no botão. */
  updated: number | null;
  /** A sincronização pedida no botão não teve resposta. */
  noAnswer: boolean;
  /** Acabou de desconectar: o Save State confirmou, ou não respondeu. */
  left: 'told' | 'untold' | null;
}

const FORMAT = 'save-state-steam/sync';
const FILE_VERSION = 1;
const EDIT_DELAY = 3000;
const START_DELAY = 5000;
const LIBRARY_GAP = 5 * 60_000;
const RETRIES = [60_000, 5 * 60_000, 15 * 60_000];
/** Quantas notas o Save State aceita por vez. */
const BATCH = 200;
/** Voltas numa sincronização só, quando algo muda no Save State no meio dela. */
const MAX_ROUNDS = 3;

// ---------- estado ----------
let phase: SyncPhase = 'loading';
let name = '';
let code = '';
let page = '';
let until = 0;
let busy = false;
let failure: 'offline' | 'file-write' | null = null;
let updated: number | null = null;
let noAnswer = false;
let left: SyncView['left'] = null;
/** As notas do Save State lidas para o resumo da primeira sincronização. */
let compared: Map<number, Score> | null = null;

/** Gravado em sync.json. */
let steamUser = '';
let started = false;
let ended = false;
let library: number | null = null;
let lastAt: number | null = null;
/** A base: as notas que o Save State tinha na última sincronização, de todos os jogos de lá. */
let base = new Map<number, Score>();
let cleared = new Map<number, number>();

/** Muda ao conectar, cancelar ou desconectar: uma resposta que chega depois não vale mais. */
let session = 0;

const listeners = new Set<() => void>();
let view: SyncView;

const currentUser = (): string => String((window as any).App?.m_CurrentUser?.strSteamID ?? '');
const otherUser = () => {
  const now = currentUser();
  return !!steamUser && !!now && now !== steamUser;
};

function firstSync(): FirstSync | null {
  if (phase !== 'summary' || !compared) return null;
  const { take, send, differ, waiting } = plan(local(), new Map(), compared);
  return { take: take.size - differ, send: send.length, differ, waiting };
}

function countWaiting(): number {
  if (phase !== 'on') return 0;
  let n = 0;
  for (const appid of listScores().keys()) if (!base.has(appid)) n++;
  return n;
}

function makeView(): SyncView {
  const connected = phase === 'on' || phase === 'postponed' || phase === 'summary' || phase === 'comparing';
  const problem = !connected ? null
    : otherUser() ? 'user'
      : getScoresState() === 'failed' ? 'file'
        : failure;
  return {
    phase, name, code, until, busy, problem, lastAt, updated, noAnswer, left,
    waiting: countWaiting(),
    first: firstSync(),
  };
}

function kind(v: SyncView): ScoreSyncKind {
  if (v.phase === 'loading') return 'loading';
  if (v.phase === 'ended') return 'ended';
  if (v.problem) return v.problem;
  return v.phase === 'on' ? 'on' : 'off';
}

function changed() {
  view = makeView();
  reportScoreSync(kind(view));
  listeners.forEach((l) => {
    try {
      l();
    } catch {
      /* um ouvinte com erro não impede os outros */
    }
  });
}

export function subscribeSync(l: () => void): () => void {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
}
export const getSyncView = (): SyncView => (view ??= makeView());

function go(next: SyncPhase) {
  phase = next;
  if (next !== 'off') left = null;
  if (next !== 'on') updated = null;
  noAnswer = false;
  if (next !== 'code') code = '';
  if (next !== 'summary') compared = null;
  changed();
}

// ---------- backend ----------
class Unreachable extends Error {}
class AccessEnded extends Error {}
class NotSaved extends Error {}

// O Lua do plugin atende uma chamada por vez: uma chamada de rede de cada vez também aqui.
let line: Promise<unknown> = Promise.resolve();
function inLine<T>(run: () => Promise<T>): Promise<T> {
  const next = line.then(run, run);
  line = next.catch(() => {});
  return next;
}

/** O Millennium já converte em objeto um retorno que é JSON. */
function parsed(raw: unknown): any {
  if (typeof raw !== 'string') return raw ?? null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

async function ask(run: () => Promise<unknown>): Promise<{ status: number; body: any }> {
  try {
    const got = parsed(await inLine(run));
    return { status: Number(got?.status) || 0, body: got?.body ?? null };
  } catch {
    return { status: 0, body: null };
  }
}

/** O corpo de uma resposta boa do Save State. */
async function answerOf(run: () => Promise<unknown>): Promise<any> {
  const { status, body } = await ask(run);
  if (status === 401) throw new AccessEnded();
  if (status !== 200 || !body || typeof body !== 'object') throw new Unreachable();
  return body;
}

/** Notas por app id; o que não for nota nem null fica de fora. */
function readScores(value: unknown): Map<number, Score> {
  const out = new Map<number, Score>();
  if (!value || typeof value !== 'object') return out;
  for (const [key, score] of Object.entries(value as Record<string, unknown>)) {
    const appid = Number(key);
    if (Number.isInteger(appid) && appid > 0 && (score === null || isScore(score))) out.set(appid, score as Score);
  }
  return out;
}

// ---------- sync.json ----------
function saveFile(): Promise<boolean> {
  const json = JSON.stringify({
    format: FORMAT, version: FILE_VERSION, steam: steamUser, started, ended, library, lastAt,
    games: Object.fromEntries(base), cleared: Object.fromEntries(cleared),
  });
  return inLine(async () => {
    const ok: unknown = await backend.save_sync(json);
    return ok === true || ok === 'true';
  }).catch(() => false);
}

function forget() {
  steamUser = '';
  started = false;
  ended = false;
  library = null;
  lastAt = null;
  base = new Map();
  cleared = new Map();
  failure = null;
}

function takeFile(raw: unknown) {
  forget();
  const file = parsed(raw);
  // Ilegível ou de uma versão mais nova: começa de novo, com o resumo para confirmar.
  if (!file || typeof file !== 'object' || file.format !== FORMAT || !(file.version <= FILE_VERSION)) return;
  steamUser = typeof file.steam === 'string' ? file.steam : '';
  started = file.started === true;
  ended = file.ended === true;
  library = Number.isInteger(file.library) ? file.library : null;
  lastAt = Number.isFinite(file.lastAt) ? file.lastAt : null;
  base = readScores(file.games);
  for (const [key, at] of Object.entries(file.cleared ?? {})) cleared.set(Number(key), Number(at) || 0);
}

// ---------- sincronizar ----------
const store = () => (window as any).appStore;

function local(): Local {
  return {
    scores: listScores(),
    cleared,
    owns: (appid) => {
      try {
        const find = store()?.GetAppOverviewByAppID;
        return typeof find !== 'function' || !!find.call(store(), appid);
      } catch {
        return true;
      }
    },
  };
}

const mineOf = (appid: number): Score => listScores().get(appid)?.score ?? null;

/** Tirar uma nota deixa de estar pendente quando o Save State já não a tem, ou o jogo ganhou outra. */
function settleCleared() {
  for (const appid of [...cleared.keys()]) {
    if (mineOf(appid) !== null || (base.get(appid) ?? null) === null) cleared.delete(appid);
  }
}

/** Grava as notas que vieram. Sem o arquivo gravado, a base não avança: na próxima abertura da Steam,
 *  uma nota antiga pareceria uma mudança feita aqui. */
async function take(scores: ReadonlyMap<number, Score>) {
  if (!(await applyScores(scores))) throw new NotSaved();
}

/** Manda as notas dadas aqui. Devolve quantas valeram e se é preciso ler tudo de novo. */
async function send(queue: { appid: number; score: Score }[], mine: number) {
  let accepted = 0;
  let again = false;
  for (let i = 0; i < queue.length; i += BATCH) {
    const batch = queue.slice(i, i + BATCH);
    const sent = new Map(batch.map((s) => [s.appid, s.score]));
    const body = JSON.stringify({
      known: library,
      changes: batch.map((s) => ({ app: String(s.appid), was: base.get(s.appid) ?? null, score: s.score })),
    });
    const got = await answerOf(() => backend.sync_send(body));
    if (mine !== session) return { accepted, again };
    const results = readScores(got.scores);
    const back = new Map<number, Score>();
    const { owns } = local();
    for (const [appid, now] of results) {
      const here = mineOf(appid);
      // Mudou aqui enquanto a resposta vinha: a nota nova vai na próxima.
      const expected = sent.has(appid) ? sent.get(appid)! : base.get(appid) ?? null;
      if (here !== now && here === expected && (here !== null || owns(appid))) back.set(appid, now);
      if (sent.has(appid) && sent.get(appid) === now) accepted++;
      base.set(appid, now);
    }
    if (Array.isArray(got.missing)) for (const app of got.missing) base.delete(Number(app));
    library = Number.isInteger(got.version) ? got.version : null;
    if (library === null) again = true;
    await take(back);
  }
  return { accepted, again };
}

/** Uma sincronização inteira. Devolve quantas notas mudaram, dos dois lados. */
async function sync(mine: number): Promise<number> {
  let count = 0;
  for (let round = 0; round < MAX_ROUNDS; round++) {
    const since = library ?? -1;
    const got = await answerOf(() => backend.sync_read(since));
    if (mine !== session) return count;
    if (!Number.isInteger(got.version)) throw new Unreachable();
    const remote = got.scores ? readScores(got.scores) : base;
    const todo = plan(local(), base, remote);
    // As duas coisas juntas, sem nada no meio: uma nota dada agora já é comparada com a base nova.
    const saving = take(todo.take);
    base = new Map(remote);
    library = got.version;
    await saving;
    count += todo.take.size;
    const { accepted, again } = await send(todo.send, mine);
    count += accepted;
    if (mine !== session || !again) break;
  }
  return count;
}

let running = false;
let rerun = false;
let timer: ReturnType<typeof setTimeout> | undefined;
let dueAt = 0;
let triedAt = 0;
let failures = 0;

function schedule(delay: number) {
  const at = Date.now() + delay;
  if (timer !== undefined && dueAt <= at) return;
  clearTimeout(timer);
  dueAt = at;
  timer = setTimeout(() => {
    timer = undefined;
    void run(false);
  }, delay);
}

async function run(asked: boolean): Promise<void> {
  if (phase !== 'on') return;
  if (running) {
    if (asked) {
      busy = true;
      changed();
    }
    rerun = true;
    return;
  }
  // Notas ainda carregando ou travadas, ou outro usuário da Steam: nada sai nem entra.
  if (getScoresState() !== 'ready' || otherUser()) {
    changed();
    return;
  }
  if (steamUser && !currentUser()) {
    schedule(START_DELAY); // a Steam ainda não disse quem é
    return;
  }
  clearTimeout(timer);
  timer = undefined;
  running = true;
  triedAt = Date.now();
  if (asked) {
    busy = true;
    updated = null;
    noAnswer = false;
    changed();
  }
  const mine = session;
  try {
    const count = await sync(mine);
    if (mine !== session) return;
    settleCleared();
    failure = null;
    failures = 0;
    lastAt = Date.now();
    updated = busy ? count : null;
    noAnswer = false;
    await saveFile();
  } catch (e) {
    if (mine !== session) return;
    if (e instanceof AccessEnded) {
      await endAccess();
      return;
    }
    failure = e instanceof NotSaved ? 'file-write' : 'offline';
    if (busy) {
      noAnswer = failure === 'offline';
      failures = 0; // pedida no botão: a espera recomeça curta, em vez de crescer a cada toque
    }
    if (!(e instanceof NotSaved) && !(e instanceof Unreachable)) console.error('[save-state-steam] a sincronização das notas falhou', e);
    schedule(RETRIES[Math.min(failures++, RETRIES.length - 1)]);
  } finally {
    running = false;
    if (mine === session) {
      busy = false;
      changed();
    }
    if (rerun) {
      rerun = false;
      if (phase === 'on' && !failure) schedule(EDIT_DELAY);
    }
  }
}

/** O Save State não aceita mais este PC (o backend já apagou a chave). As notas daqui ficam. */
async function endAccess() {
  session++;
  forget();
  ended = true;
  busy = false;
  go('ended');
  await saveFile();
}

// ---------- conectar ----------
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** O navegador da pessoa, onde ela já entrou na conta, e não o da Steam. */
export function openConnectPage() {
  if (phase !== 'code') return;
  try {
    const system = (window as any).SteamClient?.System;
    if (typeof system?.OpenInSystemBrowser === 'function') system.OpenInSystemBrowser(page);
    else window.open(`steam://openurl_external/${page}`);
  } catch (e) {
    console.error('[save-state-steam] não deu para abrir o navegador', e);
  }
}

export async function connect(language: string): Promise<void> {
  if (phase === 'asking' || phase === 'code') return;
  const mine = ++session;
  go('asking');
  const { status, body } = await ask(() => backend.sync_connect());
  if (mine !== session) return;
  if (status === 429) return go('too-many');
  if (status !== 200 || typeof body?.code !== 'string') return go('unreachable');
  until = Date.now() + (Number(body.expiresIn) || 600) * 1000;
  page = `${body.site}/${language}/connect?code=${encodeURIComponent(body.code)}`;
  phase = 'code';
  code = body.code;
  changed();
  openConnectPage();
  await waitForAnswer(mine, Math.max(2, Number(body.interval) || 5) * 1000);
}

async function waitForAnswer(mine: number, interval: number) {
  for (;;) {
    await wait(interval);
    if (mine !== session) return;
    const { status, body } = await ask(() => backend.sync_connect_answer());
    if (mine !== session) {
      // Cancelou no meio do caminho: a conexão que acabou de nascer não fica.
      if (body?.state === 'connected') await inLine(() => backend.sync_disconnect()).catch(() => {});
      return;
    }
    // Sem resposta agora: tenta de novo enquanto o código valer.
    const state = status === 200 ? body?.state : 'waiting';
    if (state === 'connected') {
      forget();
      name = String(body.name ?? '');
      steamUser = currentUser();
      await saveFile();
      if (mine === session) await compare();
      return;
    }
    if (state === 'refused' || state === 'expired') return go(state);
    if (state === 'not-saved') return go('not-kept');
    if (Date.now() >= until) return go('expired');
  }
}

export function cancelConnect() {
  session++;
  go('off');
}

/** Lê as notas do Save State para mostrar o que a primeira sincronização vai fazer. Nada muda ainda. */
export async function compare(): Promise<void> {
  const mine = session;
  failure = null;
  go('comparing');
  try {
    await loadScores();
    const got = await answerOf(() => backend.sync_read(-1));
    if (mine !== session) return;
    compared = readScores(got.scores);
    phase = 'summary';
    changed();
  } catch (e) {
    if (mine !== session) return;
    if (e instanceof AccessEnded) return endAccess();
    failure = 'offline';
    go('postponed');
  }
}

export const postpone = () => go('postponed');

/** "Agora não" depois que o acesso acabou: o aviso não volta. */
export function dismissEnded() {
  if (phase !== 'ended') return;
  ended = false;
  go('off');
  void saveFile();
}

export async function confirmFirstSync(): Promise<void> {
  if (phase !== 'summary' || busy || getScoresState() !== 'ready' || otherUser()) return;
  const mine = session;
  busy = true;
  changed();
  const copied: unknown = await inLine(() => backend.backup_scores()).catch(() => false);
  if (mine !== session) return;
  if (copied !== true && copied !== 'true') {
    busy = false;
    failure = 'file-write';
    changed();
    return;
  }
  started = true;
  go('on');
  await run(true);
}

export const syncNow = () => run(true);

export async function disconnect(): Promise<void> {
  if (busy) return;
  session++;
  busy = true;
  clearTimeout(timer);
  timer = undefined;
  changed();
  const told: unknown = await inLine(() => backend.sync_disconnect()).catch(() => false);
  forget();
  busy = false;
  go('off');
  left = told === true || told === 'true' ? 'told' : 'untold';
  changed();
  await saveFile();
}

// ---------- ligar ----------
/** O painel abriu: um resultado antigo (código vencido, sem resposta, "Sincronizado") não espera por ele. */
export function noticePanel() {
  updated = null;
  noAnswer = false;
  if (left === 'told') left = null;
  if (['expired', 'refused', 'too-many', 'unreachable', 'not-kept'].includes(phase)) cancelConnect();
  else changed();
  noticeLibraryUse();
}

/** A pessoa está olhando um jogo ou este painel: vale conferir se algo mudou no Save State. */
export function noticeLibraryUse() {
  if (phase === 'on' && Date.now() - triedAt > LIBRARY_GAP) schedule(500);
}

export async function startScoreSync(): Promise<void> {
  subscribeEdits((appid, score) => {
    if (phase !== 'on') return;
    if (score === null && (base.get(appid) ?? null) !== null) {
      cleared.set(appid, Math.floor(Date.now() / 1000));
      // Depois do arquivo de notas: a base nunca fica à frente dele.
      void applyScores(new Map()).then((saved) => saved && saveFile());
    } else {
      cleared.delete(appid);
    }
    schedule(EDIT_DELAY);
  });
  let ready = getScoresState() === 'ready';
  subscribeScores(() => {
    const now = getScoresState() === 'ready';
    if (now && !ready) schedule(START_DELAY);
    ready = now;
    if (phase !== 'off' && phase !== 'loading') changed();
  });
  for (let attempt = 0; attempt < 2; attempt++) {
    if (attempt) await wait(2000); // o backend pode ainda estar subindo
    try {
      const account = parsed(await inLine(() => backend.sync_account()));
      takeFile(await inLine(() => backend.load_sync()));
      name = String(account?.name ?? '');
      go(account?.connected === true ? (started ? 'on' : 'postponed') : started || ended ? 'ended' : 'off');
      if (phase === 'on') schedule(START_DELAY);
      return;
    } catch {
      /* tenta de novo */
    }
  }
  go('off');
}
