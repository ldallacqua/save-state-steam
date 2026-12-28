// Save State for Steam — notas e jogos privados em dia com o Save State (savestate.gg).
//
// O backend (sync_* em backend/main.lua) faz as chamadas e guarda a chave da conexão, que não chega
// aqui. Este módulo cuida do resto: pedir o código, mostrar o que a primeira sincronização vai fazer,
// e depois sincronizar sozinho: segundos depois de uma nota, ao abrir a Steam e ao usar a Biblioteca.
//
// O estado mora aqui, e não no painel: fechar as configurações ou ir ao navegador não perde o código.
// A nota é sempre gravada primeiro neste PC; sem resposta do Save State, ela espera a próxima vez.
// O que muda nas notas de cada lado é decidido em frontend/score-merge.ts, e os jogos privados são de
// frontend/private-sync.ts. Aqui fica quando sincronizar, a conexão e o que o painel mostra.
//
// Um PC conectado antes de haver jogos privados continua com as notas (live) enquanto a pessoa permite
// de novo no site: a tela (phase) e a sincronização andam separadas.
import { onHideChosen, onPrivateMarks } from './adult-filter';
import { subscribe } from './collections';
import { reportScoreSync, type ScoreSyncKind } from './diagnostics';
import {
  changesGames, firstPrivate, type FirstPrivate, forgetPrivate, getPrivateState, hasPrivateNews, isPressWaiting, isPrivateOn, isShowStale,
  noteMarks, notePress, type PrivateAnswer, privateFile, privateLibraryChanged, type PrivateState, readPrivate, sendPress, startPrivate,
  syncPrivate, takePrivateFile,
} from './private-sync';
import { plan, type Local, type Score } from './score-merge';
import { applyScores, getScoresState, isScore, listScores, loadScores, subscribeEdits, subscribeScores } from './scores';
import { AccessEnded, answerOf, ask, inLine, parsed, Unreachable } from './sync-calls';

/** off: sem conexão · code: esperando a resposta no site · summary: a primeira sincronização, para
 *  confirmar · postponed: conectado, sem sincronizar até confirmar · on · ended: o acesso acabou. */
export type SyncPhase =
  | 'loading' | 'off' | 'asking' | 'code' | 'expired' | 'refused' | 'too-many' | 'unreachable' | 'not-kept'
  | 'comparing' | 'summary' | 'postponed' | 'on' | 'ended';

export interface FirstSync {
  /** As notas entram nesta confirmação. false: elas já são sincronizadas, só faltam os privados. */
  scores: boolean;
  take: number;
  send: number;
  differ: number;
  waiting: number;
  /** null: o site só permitiu as notas. */
  privateGames: FirstPrivate | null;
}

export interface SyncView {
  phase: SyncPhase;
  /** As notas são sincronizadas, mesmo com outra tela por cima. */
  live: boolean;
  privateGames: PrivateState;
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
  /** Essa sincronização também mudou jogos privados. */
  moved: boolean;
  /** As notas foram, e os jogos privados não todos. */
  partly: boolean;
  /** A sincronização pedida no botão não teve resposta. */
  noAnswer: boolean;
  /** Esconder ou mostrar ainda não chegou à conta, que não respondeu. */
  pressWaiting: boolean;
  /** Mostrar não valeu: os jogos tinham sido escondidos de novo em outro lugar. */
  showStale: boolean;
  /** Acabou de desconectar: o Save State confirmou, ou não respondeu. */
  left: 'told' | 'untold' | null;
}

const FORMAT = 'save-state-steam/sync';
const FILE_VERSION = 1;
const EDIT_DELAY = 3000;
const START_DELAY = 5000;
const LIBRARY_GAP = 5 * 60_000;
/** De quanto em quanto tempo olhar se alguém escondeu ou mostrou os jogos em outro lugar, com a Steam à vista. */
const LOOK_EVERY = 60_000;
/** Voltar para a janela olha na hora, mas não de novo tão cedo. */
const LOOK_GAP = 5000;
/** Sem nada novo, o arquivo só é gravado de vez em quando, pela hora da última sincronização. */
const SAVE_GAP = 10 * 60_000;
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
let moved = false;
let partly = false;
let noAnswer = false;
let left: SyncView['left'] = null;
/** As notas do Save State lidas para o resumo da primeira sincronização. */
let compared: Map<number, Score> | null = null;
let comparedPrivate: PrivateAnswer | null = null;
/** As notas são sincronizadas nesta conexão. */
let live = false;

/** Gravado em sync.json. */
let steamUser = '';
let started = false;
/** A conexão foi trocada por outra, talvez de outra conta: a base espera ser conferida. */
let recheck = false;
let ended = false;
let library: number | null = null;
let lastAt: number | null = null;
/** A base: as notas que o Save State tinha na última sincronização, de todos os jogos de lá. */
let base = new Map<number, Score>();
let cleared = new Map<number, number>();

/** Muda ao trocar de conexão ou ficar sem ela: uma resposta que chega depois não vale mais. */
let session = 0;
const sameSession = () => {
  const mine = session;
  return () => mine === session;
};
/** O pedido de código em andamento. Cancelar não mexe na conexão que já existe. */
let attempt = 0;

const listeners = new Set<() => void>();
let view: SyncView;

const currentUser = (): string => String((window as any).App?.m_CurrentUser?.strSteamID ?? '');
const otherUser = () => {
  const now = currentUser();
  return !!steamUser && !!now && now !== steamUser;
};

function firstSync(): FirstSync | null {
  if (phase !== 'summary' || !compared) return null;
  const known = live ? base : compared;
  const privateGames = comparedPrivate && firstPrivate(comparedPrivate, (app) => known.has(app));
  if (live) return { scores: false, take: 0, send: 0, differ: 0, waiting: 0, privateGames };
  const { take, send, differ, waiting } = plan(local(), new Map(), compared);
  return { scores: true, take: take.size - differ, send: send.length, differ, waiting, privateGames };
}

const inSaveState = (app: number) => base.has(app);

function countWaiting(): number {
  if (phase !== 'on') return 0;
  let n = 0;
  for (const appid of listScores().keys()) if (!base.has(appid)) n++;
  return n;
}

function makeView(): SyncView {
  const connected = live || phase === 'postponed' || phase === 'summary' || phase === 'comparing';
  const problem = !connected ? null
    : otherUser() ? 'user'
      : getScoresState() === 'failed' ? 'file'
        : failure;
  return {
    phase, live, name, code, until, busy, problem, lastAt, updated, moved, partly, noAnswer, left,
    pressWaiting: isPressWaiting() && !!problem,
    showStale: isShowStale(),
    privateGames: getPrivateState(),
    waiting: countWaiting(),
    first: firstSync(),
  };
}

function kind(v: SyncView): ScoreSyncKind {
  if (v.phase === 'loading') return 'loading';
  if (v.phase === 'ended') return 'ended';
  if (v.problem) return v.problem;
  return v.live ? 'on' : 'off';
}

function changed() {
  view = makeView();
  reportScoreSync(kind(view), live ? view.privateGames : 'unknown', isWatched());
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
  partly = false;
  noAnswer = false;
  if (next !== 'code') code = '';
  if (next !== 'summary') {
    compared = null;
    comparedPrivate = null;
  }
  changed();
}

// ---------- backend ----------
class NotSaved extends Error {}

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
let written = '';
let writtenAt = 0;

/** onlyNew: não grava se só a hora da última sincronização mudou, a não ser de vez em quando. */
function saveFile(onlyNew = false): Promise<boolean> {
  const state = {
    format: FORMAT, version: FILE_VERSION, steam: steamUser, started, recheck, ended, library,
    games: Object.fromEntries(base), cleared: Object.fromEntries(cleared), private: privateFile(),
  };
  const text = JSON.stringify(state);
  if (onlyNew && text === written && Date.now() - writtenAt < SAVE_GAP) return Promise.resolve(true);
  written = text;
  writtenAt = Date.now();
  const json = JSON.stringify({ ...state, lastAt });
  return inLine(async () => {
    const ok: unknown = await backend.save_sync(json);
    if (ok === true || ok === 'true') return true;
    throw new Error('save_sync');
  }).catch(() => {
    written = '';
    return false;
  });
}

function forget() {
  steamUser = '';
  started = false;
  recheck = false;
  ended = false;
  library = null;
  lastAt = null;
  base = new Map();
  cleared = new Map();
  failure = null;
  forgetPrivate();
}

function takeFile(raw: unknown) {
  forget();
  const file = parsed(raw);
  // Ilegível ou de uma versão mais nova: começa de novo, com o resumo para confirmar.
  if (!file || typeof file !== 'object' || file.format !== FORMAT || !(file.version <= FILE_VERSION)) return;
  steamUser = typeof file.steam === 'string' ? file.steam : '';
  started = file.started === true;
  recheck = file.recheck === true;
  ended = file.ended === true;
  library = Number.isInteger(file.library) ? file.library : null;
  lastAt = Number.isFinite(file.lastAt) ? file.lastAt : null;
  base = readScores(file.games);
  for (const [key, at] of Object.entries(file.cleared ?? {})) cleared.set(Number(key), Number(at) || 0);
  takePrivateFile(file.private);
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
async function send(queue: { appid: number; score: Score }[], valid: () => boolean) {
  let accepted = 0;
  let again = false;
  for (let i = 0; i < queue.length; i += BATCH) {
    const batch = queue.slice(i, i + BATCH);
    const sent = new Map(batch.map((s) => [s.appid, s.score]));
    const body = JSON.stringify({
      known: library,
      changes: batch.map((s) => ({ app: String(s.appid), was: base.get(s.appid) ?? null, score: s.score })),
    });
    const got = await answerOf(valid, () => backend.sync_send(body));
    if (!valid()) return { accepted, again };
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
async function sync(valid: () => boolean): Promise<number> {
  let count = 0;
  for (let round = 0; round < MAX_ROUNDS; round++) {
    const since = library ?? -1;
    const got = await answerOf(valid, () => backend.sync_read(since));
    if (!valid()) return count;
    if (!Number.isInteger(got.version)) throw new Unreachable();
    const remote = got.scores ? readScores(got.scores) : base;
    const todo = plan(local(), base, remote);
    // As duas coisas juntas, sem nada no meio: uma nota dada agora já é comparada com a base nova.
    const saving = take(todo.take);
    base = new Map(remote);
    library = got.version;
    await saving;
    count += todo.take.size;
    const { accepted, again } = await send(todo.send, valid);
    count += accepted;
    if (!valid() || !again) break;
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

/** alsoPrivate: a pessoa acabou de confirmar mudanças nos jogos privados. */
async function run(asked: boolean, alsoPrivate = false): Promise<void> {
  if (!live) {
    // A conexão nova ainda não foi conferida: é o que falta para as notas voltarem a andar.
    if (recheck && phase === 'postponed' && !otherUser()) await compare();
    return;
  }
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
    busy = false;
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
    partly = false;
    noAnswer = false;
    changed();
  }
  const valid = sameSession();
  let scoresDone = false;
  try {
    await sendPress(valid);
    const count = valid() ? await sync(valid) : 0;
    if (!valid()) return;
    settleCleared();
    scoresDone = true;
    await syncPrivate(valid, library, inSaveState);
    if (!valid()) return;
    failure = null;
    failures = 0;
    lastAt = Date.now();
    updated = busy ? count : null;
    moved = alsoPrivate;
    partly = false;
    noAnswer = false;
    await saveFile(true);
    // Esconder ou mostrar em outro lugar chega em até um minuto, com a Steam à vista.
    if (valid() && isPrivateOn() && isWatched()) schedule(LOOK_EVERY);
  } catch (e) {
    if (!valid()) return;
    if (e instanceof AccessEnded) {
      await endAccess();
      return;
    }
    failure = e instanceof NotSaved ? 'file-write' : 'offline';
    if (busy) {
      noAnswer = failure === 'offline';
      partly = noAnswer && scoresDone;
      failures = 0; // pedida no botão: a espera recomeça curta, em vez de crescer a cada toque
    }
    if (!(e instanceof NotSaved) && !(e instanceof Unreachable)) console.error('[save-state-steam] a sincronização falhou', e);
    schedule(RETRIES[Math.min(failures++, RETRIES.length - 1)]);
    if (scoresDone) await saveFile(true);
  } finally {
    running = false;
    if (valid()) {
      busy = false;
      changed();
    }
    if (rerun) {
      rerun = false;
      if (live && !failure) schedule(isPressWaiting() ? 0 : EDIT_DELAY);
    }
  }
}

/** O Save State não aceita mais este PC (o backend já apagou a chave). As notas daqui ficam. */
async function endAccess() {
  session++;
  live = false;
  clearTimeout(timer);
  timer = undefined;
  forget();
  ended = true;
  busy = false;
  // Pedindo para permitir de novo: o código na tela continua valendo.
  if (phase === 'asking' || phase === 'code') changed();
  else go('ended');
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
  const mine = ++attempt;
  go('asking');
  const { status, body } = await ask(() => backend.sync_connect());
  if (mine !== attempt) return;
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
    if (mine !== attempt) return;
    const { status, body } = await ask(async () => {
      const got = parsed(await backend.sync_connect_answer());
      // Ainda na fila: a chave já é outra, e nenhuma chamada da conexão anterior pode sair com ela.
      if (got?.status === 200 && got.body?.state === 'connected') session++;
      return got;
    });
    const state = status === 200 ? body?.state : 'waiting';
    if (mine !== attempt) {
      // Cancelou no meio do caminho: a conexão que acabou de nascer não fica, a não ser que já tenha
      // tomado o lugar da que sincronizava as notas.
      if (state === 'connected') {
        if (live) await connected(body);
        else await inLine(() => backend.sync_disconnect()).catch(() => {});
      }
      return;
    }
    // Sem resposta agora: tenta de novo enquanto o código valer.
    if (state === 'connected') return connected(body);
    if (state === 'refused' || state === 'expired') return go(state);
    if (state === 'not-saved') return go('not-kept');
    if (Date.now() >= until) return go('expired');
  }
}

async function connected(answer: any) {
  const valid = sameSession();
  busy = false;
  clearTimeout(timer);
  timer = undefined;
  if (live) {
    // Permitiu de novo. A base fica, sem uso, até as notas de lá confirmarem que é a mesma conta.
    live = false;
    recheck = true;
    failure = null;
    forgetPrivate();
  } else {
    forget();
  }
  name = String(answer.name ?? '');
  steamUser = currentUser();
  await saveFile();
  if (valid()) await compare();
}

/** Para onde voltar de um pedido de código. */
const home = (): SyncPhase => (live ? 'on' : ended ? 'ended' : 'off');

export function cancelConnect() {
  attempt++;
  go(home());
}

/** Lê o Save State para mostrar o que confirmar vai fazer. Nada muda ainda. */
export async function compare(): Promise<void> {
  const valid = sameSession();
  failure = null;
  go('comparing');
  try {
    await loadScores();
    let scores = base;
    let read = library;
    if (!live) {
      const got = await answerOf(valid, () => backend.sync_read(-1));
      scores = readScores(got.scores);
      read = Number.isInteger(got.version) ? got.version : null;
    }
    const privateGames = await readPrivate(valid);
    if (!valid()) return;
    if (recheck && getScoresState() === 'ready') {
      recheck = false;
      const { take, send, differ } = plan(local(), new Map(), scores);
      if (take.size + send.length + differ === 0) {
        // As mesmas notas dos dois lados: elas seguem de onde estavam, sem perguntar nada.
        base = scores;
        library = read;
        live = true;
        schedule(EDIT_DELAY);
      } else {
        base = new Map();
        cleared = new Map();
        library = null;
        started = false;
      }
      await saveFile();
      if (!valid()) return;
    }
    if (recheck) return go('postponed');
    if (live && !privateGames) return go('on');
    compared = scores;
    comparedPrivate = privateGames;
    phase = 'summary';
    changed();
  } catch (e) {
    if (!valid()) return;
    if (e instanceof AccessEnded) return endAccess();
    go(live ? 'on' : 'postponed');
    failure = 'offline';
    changed();
    if (live || recheck) schedule(RETRIES[Math.min(failures++, RETRIES.length - 1)]);
  }
}

export const postpone = () => go(live ? 'on' : 'postponed');

/** "Agora não" depois que o acesso acabou: o aviso não volta. */
export function dismissEnded() {
  if (phase !== 'ended') return;
  ended = false;
  go('off');
  void saveFile();
}

export async function confirmFirstSync(): Promise<void> {
  if (phase !== 'summary' || busy || getScoresState() !== 'ready' || otherUser()) return;
  const valid = sameSession();
  busy = true;
  changed();
  if (!live) {
    const copied: unknown = await inLine(() => backend.backup_scores()).catch(() => false);
    if (!valid()) return;
    if (copied !== true && copied !== 'true') {
      busy = false;
      failure = 'file-write';
      changed();
      return;
    }
    started = true;
    live = true;
  }
  const answer = comparedPrivate;
  const first = firstSync()?.privateGames;
  if (answer) startPrivate(answer);
  go('on');
  await run(true, !!first && changesGames(first));
}

export const syncNow = () => run(true);

export async function disconnect(): Promise<void> {
  if (busy) return;
  attempt++;
  session++;
  live = false;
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
  if (live && Date.now() - triedAt > LIBRARY_GAP) schedule(500);
}

/** Esconder ou mostrar aqui: a conta fica sabendo, agora ou quando o Save State responder. */
function pressEverywhere(hide: boolean) {
  const noted = notePress(hide);
  if (live && noted) {
    void saveFile();
    failures = 0;
    schedule(0);
  }
  changed();
}

/** Marcou ou desmarcou um jogo como privado na Steam. */
function markEverywhere(marked: number[], unmarked: number[]) {
  if (!noteMarks(marked, unmarked)) return;
  void saveFile();
  if (live && !failure) schedule(EDIT_DELAY);
}

const windows = new Set<Window>();
/** Alguma janela da Steam está à vista? */
function isWatched(): boolean {
  for (const win of windows) {
    try {
      if (win.closed) windows.delete(win);
      else if (win.document.visibilityState === 'visible') return true;
    } catch {
      windows.delete(win);
    }
  }
  return false;
}

/** A janela apareceu ou voltou à frente. Sem resposta do Save State, vale a espera que já corre. */
function look() {
  if (live && isPrivateOn() && !failure && isWatched() && Date.now() - triedAt > LOOK_GAP) schedule(0);
}

/** Uma janela da Steam onde a extensão desenha algo. */
export function watchWindow(win: Window | null | undefined) {
  if (!win || windows.has(win)) return;
  windows.add(win);
  win.addEventListener('focus', look);
  win.document.addEventListener('visibilitychange', look);
  look();
}

let noticing: ReturnType<typeof setTimeout> | undefined;
/** O filtro, os jogos ou Ocultos mudaram: há algo que o Save State ainda não sabe? */
function noticeFilter() {
  noticing ??= setTimeout(() => {
    noticing = undefined;
    if (privateLibraryChanged()) void saveFile();
    if (!live || failure || (timer !== undefined && dueAt <= Date.now() + EDIT_DELAY)) return;
    if (hasPrivateNews(inSaveState)) schedule(EDIT_DELAY);
  }, 300);
}

export async function startScoreSync(): Promise<void> {
  subscribe(noticeFilter);
  onHideChosen(pressEverywhere);
  onPrivateMarks(markEverywhere);
  subscribeEdits((appid, score) => {
    if (!live && !recheck) return;
    if (score === null && (base.get(appid) ?? null) !== null) {
      cleared.set(appid, Math.floor(Date.now() / 1000));
      // Depois do arquivo de notas: a base nunca fica à frente dele.
      void applyScores(new Map()).then((saved) => saved && saveFile());
    } else {
      cleared.delete(appid);
    }
    if (live) schedule(EDIT_DELAY);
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
      const kept = account?.connected === true;
      live = kept && started && !recheck;
      if (!kept) forgetPrivate();
      go(live ? 'on' : kept ? 'postponed' : started || ended ? 'ended' : 'off');
      if (live || (kept && recheck)) schedule(START_DELAY);
      return;
    } catch {
      /* tenta de novo */
    }
  }
  go('off');
}
