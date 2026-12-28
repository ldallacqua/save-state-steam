// Save State for Steam — jogos privados e arquivados iguais aqui e no Save State.
//
// O que acontece de um lado acontece do outro:
//  - esconder ou mostrar é um estado só, da conta: vale em todos os lugares, e um "mostrar" atrasado não
//    vence um "esconder" mais novo;
//  - um jogo que o filtro esconde aqui, ou que a pessoa marcou como privado na Steam, fica privado lá, e
//    um privado lá some daqui enquanto os jogos estiverem escondidos;
//  - tornar público no site traz o jogo de volta aqui, e desmarcá-lo na Steam o torna público lá, se foi a
//    Steam que o tornou privado;
//  - um arquivado lá fica em Ocultos na Steam, com os jogos à mostra ou não, e um ocultado à mão na Steam
//    fica arquivado lá. Só o site desarquiva: tirado de Ocultos, ele volta (steam-hidden.ts).
//
// Só uma mudança que o plugin viu acontecer torna um jogo público ou o arquiva, nunca uma lista: com a
// Steam fechada, ou carregando, não dá para saber quem mudou o quê.
//
// O que o plugin coloca em Ocultos fica anotado na conta, por usuário da Steam: qualquer PC conectado
// tira de lá o que outro colocou.
//
// Nenhum texto, aviso ou som conta que os jogos estão escondidos: só as configurações.
//
// score-sync.ts decide quando chamar; o estado vai com o dele, em sync.json.
import {
  arePrivateNewlyIncluded,
  countHiddenBy,
  getFilteredApps,
  getSteamPrivateApps,
  hideAdultNow,
  isFilteredApp,
  isHidingAdult,
  isHidingOnStart,
  isHidingShared,
  keepHiddenByStart,
  leaveFilteredPage,
  setHideAdult,
  setSavedArchived,
  setSavedPrivate,
  settleSteamHidden,
} from './adult-filter';
import { navigate } from './navigate';
import {
  adoptArchived,
  countOutsideHidden,
  getHiddenNotes,
  type HiddenReason,
  keepArchivedHidden,
  readHiddenApps,
  readTakenOut,
  takeByHand,
  takeHiddenNotes,
} from './steam-hidden';
import { answerOf, Missing, NotAllowed } from './sync-calls';

/** Quantos jogos o Save State aceita por vez. */
const BATCH = 200;
/** Acima disto não é um jogo da Steam: são os atalhos que a pessoa adicionou. */
const MAX_APP = 2 ** 31;

/** on · unconfirmed: permitido, falta confirmar aqui · only-scores: o site só permitiu as notas, ou
 *  permitiu antes de valer nos dois sentidos · unknown: ainda não perguntou. */
export type PrivateState = 'unknown' | 'only-scores' | 'unconfirmed' | 'on';

/** O que o Save State diz. As listas são null quando nada mudou desde a última leitura. */
export interface PrivateAnswer {
  version: number | null;
  /** A conta esconde os jogos privados dela mesma. */
  hide: boolean;
  /** Quando pediu para esconder em todos os lugares. */
  hiddenAt: number;
  apps: number[] | null;
  archived: number[] | null;
  /** Os que a Steam esconderia, e que a pessoa tornou públicos lá. */
  shown: number[] | null;
  bothWays: boolean;
}

/** O que confirmar vai fazer. */
export interface FirstPrivate {
  /** Escondidos aqui que ficam privados no Save State. */
  hidden: number;
  /** Marcados como privados na Steam que ficam privados no Save State. */
  marked: number;
  /** Privados no Save State que somem daqui também. */
  take: number;
  /** Ocultos à mão na Steam que são arquivados no Save State. */
  byHand: number;
  /** Arquivados no Save State que vão para Ocultos na Steam. */
  archive: number;
  /** Destes, os que ainda não estão no Save State. */
  later: number;
  /** A conta já esconde os privados: confirmar esconde neste PC. */
  hidesNow: boolean;
  /** Os privados da Steam eram uma opção à parte, desligada, e agora entram. */
  included: boolean;
}

/** Algum jogo muda, de um lado ou do outro? */
export const changesGames = (first: FirstPrivate): boolean =>
  first.hidden + first.marked + first.take + first.byHand + first.archive > 0;

type InSaveState = (app: number) => boolean;
type Press = 'hide' | 'show';
type Mark = 'marked' | 'unmarked';

let started = false;
let allowed: boolean | null = null;
/** A conta da Steam de quem são estes jogos. */
let owner = '';
/** A versão da biblioteca do Save State na última leitura. */
let version: number | null = null;
let hideSeen = false;
let hiddenAt = 0;
/** A pessoa escondeu ou mostrou os jogos aqui, e o Save State ainda não ouviu. */
let pressed: Press | null = null;
/** Já enviados ou já vistos privados lá. Não vão de novo: tornar público no site é a última palavra. */
let settled = new Set<number>();
/** Privados no Save State. */
let there = new Set<number>();
/** Tornados públicos no Save State. */
let shown = new Set<number>();
/** Arquivados no Save State. */
let archived = new Set<number>();
/** Marcados e desmarcados como privados na Steam, por enviar. */
let marks = new Map<number, Mark>();
/** Ocultados à mão, por arquivar. true: neste PC, e não em outro aparelho. */
let toArchive = new Map<number, boolean>();
/** O que estava em Ocultos na última olhada. */
let known: Set<number> | null = null;
/** As anotações que a conta tem do que o plugin colocou em Ocultos. null: ainda não leu. */
let noted: Map<number, HiddenReason> | null = null;

/** Nesta sessão da Steam. */
let firstLook = true;
let notesRead = false;
/** O último "mostrar" chegou tarde: os jogos tinham sido escondidos de novo em outro lugar. */
let stale = false;

const currentUser = (): string => String((window as any).App?.m_CurrentUser?.strSteamID ?? '');
const mine = () => {
  const now = currentUser();
  return !owner || !now || now === owner;
};

export const isPrivateOn = () => started && allowed !== false;
export const isPressWaiting = () => pressed !== null;
export const isShowStale = () => stale;
export const isPrivateKnown = () => allowed !== null;
export function getPrivateState(): PrivateState {
  if (allowed === false) return 'only-scores';
  if (started) return 'on';
  return allowed ? 'unconfirmed' : 'unknown';
}

const NONE: ReadonlySet<number> = new Set();
/** Entrega ao filtro o que o Save State diz. O de outro usuário da Steam não vale para este. */
function apply() {
  setSavedPrivate(mine() ? there : NONE, mine() && isPrivateOn() ? shown : NONE);
}
/** Sem a sincronização, null: os que já estão em Ocultos ficam lá. */
function applyArchived() {
  setSavedArchived(isPrivateOn() ? archived : null, owner);
}

/**
 * Algo mudou na Biblioteca. Sem a sincronização (desconectou, perdeu o acesso), os jogos continuam
 * escondidos até a pessoa mostrar os jogos: nada reaparece sozinho. Devolve true se há o que gravar.
 */
export function privateLibraryChanged(): boolean {
  const over = there.size > 0 && !isPrivateOn() && !isHidingAdult();
  if (over) there = new Set();
  apply();
  if (isPrivateOn() && mine()) keepArchivedHidden();
  return lookAtHidden() || over;
}

// ---------- sync.json ----------
const appsIn = (value: unknown): number[] =>
  Array.isArray(value) ? value.map(Number).filter((app) => Number.isInteger(app) && app > 0) : [];

/** { app: valor }, só com os valores que conhecemos. */
function mapIn<T>(value: unknown, values: readonly T[]): Map<number, T> {
  const out = new Map<number, T>();
  if (!value || typeof value !== 'object') return out;
  for (const [key, it] of Object.entries(value as Record<string, T>)) {
    const app = Number(key);
    if (Number.isInteger(app) && app > 0 && values.includes(it)) out.set(app, it);
  }
  return out;
}
const REASONS: readonly HiddenReason[] = ['private', 'archived'];

export const privateFile = () => ({
  started, allowed, owner, version, hide: hideSeen, hiddenAt, pressed,
  settled: [...settled], there: [...there], shown: [...shown], archived: [...archived],
  marks: Object.fromEntries(marks), toArchive: Object.fromEntries(toArchive),
  known: known && [...known], noted: noted && Object.fromEntries(noted),
});

export function takePrivateFile(file: any) {
  started = file?.started === true;
  allowed = typeof file?.allowed === 'boolean' ? file.allowed : null;
  owner = typeof file?.owner === 'string' ? file.owner : '';
  version = Number.isInteger(file?.version) ? file.version : null;
  hideSeen = file?.hide === true;
  hiddenAt = Number(file?.hiddenAt) || 0;
  // A 0.4.0 de testes gravava true: só sabia esconder.
  pressed = file?.pressed === 'show' ? 'show' : file?.pressed ? 'hide' : null;
  settled = new Set(appsIn(file?.settled));
  there = new Set(appsIn(file?.there));
  shown = new Set(appsIn(file?.shown));
  archived = new Set(appsIn(file?.archived));
  marks = mapIn<Mark>(file?.marks, ['marked', 'unmarked']);
  toArchive = mapIn(file?.toArchive, [true, false]);
  known = Array.isArray(file?.known) ? new Set(appsIn(file.known)) : null;
  noted = file?.noted ? mapIn(file.noted, REASONS) : null;
  apply();
  applyArchived();
}

/** Outra conexão, ou nenhuma. O que está escondido continua até a pessoa mostrar. */
export function forgetPrivate() {
  started = false;
  allowed = null;
  version = null;
  hideSeen = false;
  hiddenAt = 0;
  pressed = null;
  stale = false;
  settled = new Set();
  if (!isHidingAdult()) there = new Set();
  shown = new Set();
  archived = new Set();
  marks = new Map();
  toArchive = new Map();
  known = null;
  noted = null;
  notesRead = false;
  apply();
  applyArchived();
}

/** O site não permite mais, ou não permite tudo: a pessoa precisa permitir de novo. */
function denied() {
  allowed = false;
  pressed = null;
  apply();
  applyArchived();
}

// ---------- Save State ----------
function readAnswer(got: any): PrivateAnswer {
  const list = (value: unknown) => (Array.isArray(value) ? appsIn(value) : null);
  return {
    version: Number.isInteger(got.version) ? got.version : null,
    hide: got.hide === true,
    hiddenAt: Number(got.hiddenAt) || 0,
    apps: list(got.apps),
    archived: list(got.archived),
    shown: list(got.shown),
    bothWays: got.bothWays === true,
  };
}

/** Tudo o que há lá, sem mudar nada aqui. null: este PC não pode, ou o site não conhece isto. */
export async function readPrivate(valid: () => boolean): Promise<PrivateAnswer | null> {
  try {
    const got = readAnswer(await answerOf(valid, () => backend.sync_private_read(-1)));
    if (valid()) allowed = got.bothWays;
    return got.bothWays ? got : null;
  } catch (e) {
    if (e instanceof NotAllowed) {
      if (valid()) allowed = false;
      return null;
    }
    if (e instanceof Missing) return null;
    throw e;
  }
}

/** Esconde ou mostra aqui, porque a conta mudou. */
function obey(hide: boolean, starting: boolean) {
  stale = false;
  if (hide) hideAdultNow(navigate);
  // Escondidos só por esta Steam ter aberto assim: mostrar em outro lugar não mexe neles.
  else if (!isHidingShared()) return;
  else if (starting && isHidingOnStart()) keepHiddenByStart();
  else setHideAdult(false);
}

/** Faz aqui o que mudou na conta desde a última vez. */
function follow(got: PrivateAnswer, starting = false) {
  if (got.apps) {
    there = new Set(got.apps);
    for (const app of got.apps) settled.add(app);
  }
  if (got.shown) shown = new Set(got.shown);
  // Marcado de novo, e a resposta é de antes de o Save State ouvir.
  for (const [app, mark] of marks) if (mark === 'marked') shown.delete(app);
  if (got.apps || got.shown) apply();
  if (got.archived) {
    archived = new Set(got.archived);
    applyArchived();
  }
  // Com uma escolha daqui a caminho, é ela que vale: a conta responde quando a ouvir.
  if (!pressed) {
    const news = got.hiddenAt > hiddenAt || got.hide !== hideSeen;
    hiddenAt = Math.max(hiddenAt, got.hiddenAt);
    hideSeen = got.hide;
    if (news) obey(got.hide, starting);
  }
  if (got.apps && isHidingAdult()) leaveFilteredPage(navigate);
}

/** Escondidos aqui, ou marcados como privados na Steam, que o Save State ainda não ouviu. */
export function unsentPrivate(): number[] {
  if (!isPrivateOn() || !mine()) return [];
  const apps = new Set([...getSteamPrivateApps(), ...((isHidingShared() && getFilteredApps()) || [])]);
  return [...apps].filter((app) => app < MAX_APP && !settled.has(app) && !there.has(app) && !shown.has(app) && !marks.has(app));
}

const post = async (valid: () => boolean, news: object) =>
  readAnswer(await answerOf(valid, () => backend.sync_private_send(JSON.stringify(news))));

/** Negado ou desconhecido não atrapalha as notas: só para de sincronizar os privados. */
async function quietly(valid: () => boolean, run: () => Promise<void>) {
  try {
    await run();
  } catch (e) {
    if (e instanceof NotAllowed) {
      if (valid()) denied();
    } else if (!(e instanceof Missing)) throw e;
  }
}

/** Esconder ou mostrar que ainda não saiu daqui: antes de tudo. */
export async function sendPress(valid: () => boolean) {
  const press = pressed;
  if (!press || !isPrivateOn() || !mine()) return;
  await quietly(valid, async () => {
    const got = await post(valid, press === 'hide' ? { hide: true } : { hide: false, seen: hiddenAt || null });
    if (!valid()) return;
    hiddenAt = Math.max(hiddenAt, got.hiddenAt);
    hideSeen = got.hide;
    if (pressed !== press) return; // mudou de ideia enquanto a resposta vinha: a nova escolha vai a seguir
    pressed = null;
    if (press === 'show' && got.hide) {
      hideAdultNow(navigate);
      stale = true;
    }
  });
}

async function sendMarks(valid: () => boolean) {
  while (marks.size && valid()) {
    const batch = [...marks].slice(0, BATCH);
    const of = (mark: Mark) => batch.filter(([, is]) => is === mark).map(([app]) => String(app));
    const got = await post(valid, { marked: of('marked'), unmarked: of('unmarked') });
    if (!valid()) return;
    for (const [app, mark] of batch) if (marks.get(app) === mark) marks.delete(app);
    version = null; // o que ficou privado ou público só a leitura diz
    follow(got);
  }
}

async function read(valid: () => boolean) {
  const since = version ?? -1;
  const got = readAnswer(await answerOf(valid, () => backend.sync_private_read(since)));
  if (!valid()) return;
  if (!got.bothWays) return denied();
  const starting = firstLook;
  firstLook = false;
  follow(got, starting);
  version = got.version;
}

// ---------- Ocultos ----------
/**
 * Alguém ocultou um jogo à mão desde a última olhada? Neste PC ou em outro aparelho: a nuvem da Steam
 * traz os dois. Os que o plugin coloca já estão anotados. Devolve true se há o que gravar.
 */
function lookAtHidden(): boolean {
  if (!isPrivateOn() || !mine()) return false;
  const now = readHiddenApps();
  if (!now) return false;
  if (!known) {
    known = now; // a primeira olhada: o que já estava lá não é uma mudança
    readTakenOut();
    return true;
  }
  for (const app of readTakenOut()) known.delete(app);
  if (!now.size && known.size > 1) return false; // a coleção está sendo trocada
  if (now.size === known.size && [...now].every((app) => known!.has(app))) return false;
  const notes = getHiddenNotes();
  for (const app of now) {
    if (known.has(app) || app >= MAX_APP) continue;
    const byHand = takeByHand(app);
    if (!notes.has(app)) toArchive.set(app, byHand);
  }
  for (const app of [...toArchive.keys()]) if (!now.has(app)) toArchive.delete(app);
  known = now;
  return true;
}

function unnoted(): boolean {
  const notes = getHiddenNotes();
  return !noted || notes.size !== noted.size || [...notes].some(([app, reason]) => noted!.get(app) !== reason);
}

/** Leva à conta o que este PC colocou em Ocultos e o que tirou, e traz o dos outros. */
async function syncNotes(valid: () => boolean) {
  const steamUser = owner || currentUser();
  if (!/^\d+$/.test(steamUser) || !mine()) return;
  for (;;) {
    const before = getHiddenNotes();
    const old = noted ?? new Map<number, HiddenReason>();
    const put = [...before].filter(([app, reason]) => old.get(app) !== reason).slice(0, BATCH);
    const took = [...old.keys()].filter((app) => !before.has(app)).slice(0, BATCH);
    const body = JSON.stringify({ steamUser, put: Object.fromEntries(put), took: took.map(String) });
    const got = await answerOf(valid, () => backend.sync_hidden(body));
    if (!valid()) return;
    const remote = mapIn(got.hidden, REASONS);
    // O que coube neste envio. O resto continua sendo uma mudança daqui.
    const sent = new Map(old);
    for (const [app, reason] of put) sent.set(app, reason);
    for (const app of took) sent.delete(app);
    noted = remote;
    takeHiddenNotes(remote, sent);
    notesRead = true;
    if (put.length < BATCH && took.length < BATCH) break;
  }
  settleSteamHidden(); // o que outro PC colocou, e que não devia mais estar lá
}

/** Arquiva o que foi ocultado à mão. Com as listas e as anotações já lidas: o que outro PC da conta
 *  colocou em Ocultos não é escolha de ninguém. */
async function archiveByHand(valid: () => boolean, inSaveState: InSaveState) {
  const settle = (sent: ReadonlySet<number>) => {
    const notes = getHiddenNotes();
    const adopted: number[] = [];
    for (const [app, byHand] of [...toArchive]) {
      const done = archived.has(app);
      if (done && !notes.has(app)) adopted.push(app);
      // Em outro aparelho, um jogo que o filtro esconde pode ter ido para lá pelo plugin.
      if (done || notes.has(app) || sent.has(app) || (!byHand && isFilteredApp(app))) toArchive.delete(app);
    }
    adoptArchived(adopted);
  };
  settle(new Set());
  const sent = new Set<number>();
  for (;;) {
    const batch = [...toArchive.keys()].filter((app) => inSaveState(app) && !sent.has(app)).slice(0, BATCH);
    if (!batch.length) break;
    const got = await post(valid, { archived: batch.map(String) });
    if (!valid()) return;
    for (const app of batch) sent.add(app);
    follow(got);
  }
  if (!sent.size) return;
  version = null;
  await read(valid);
  if (valid() && isPrivateOn()) settle(sent);
}

/** Há algo daqui que o Save State ainda não ouviu? */
export const hasPrivateNews = (inSaveState: InSaveState): boolean =>
  isPrivateOn() && mine() &&
  (marks.size > 0 || unsentPrivate().length > 0 || [...toArchive.keys()].some(inSaveState) || (notesRead && unnoted()));

/** library: a versão que a leitura das notas acabou de trazer. Igual à daqui, não há o que ler. */
export async function syncPrivate(valid: () => boolean, library: number | null, inSaveState: InSaveState) {
  if (!started) {
    if (allowed === null) await readPrivate(valid);
    return;
  }
  if (allowed === false || !mine()) return;
  await quietly(valid, async () => {
    lookAtHidden();
    await sendMarks(valid);
    if (!valid()) return;
    let news = !notesRead;
    if (version === null || version !== library) {
      await read(valid);
      news = true;
    }
    for (let apps = unsentPrivate(); apps.length && valid(); apps = unsentPrivate()) {
      const batch = apps.slice(0, BATCH);
      const got = await post(valid, { apps: batch.map(String) });
      if (!valid()) return;
      for (const app of batch) settled.add(app);
      follow(got);
    }
    if (!valid() || !isPrivateOn()) return;
    if (news || toArchive.size || unnoted()) await syncNotes(valid);
    if (toArchive.size && valid()) await archiveByHand(valid, inSaveState);
    if (valid() && isPrivateOn() && unnoted()) await syncNotes(valid);
  });
}

// ---------- a primeira vez ----------
/** O que muda ao confirmar, jogo por jogo. */
function firstLists(got: PrivateAnswer) {
  const priv = new Set(got.apps ?? []);
  const stay = new Set([...priv, ...(got.shown ?? [])]);
  const toSend = (apps: readonly number[]) => apps.filter((app) => app < MAX_APP && !stay.has(app));
  const marked = toSend(getSteamPrivateApps());
  const covered = getFilteredApps() ?? [];
  // A conta já esconde os privados: confirmar esconde aqui também, e isso conta como escondido.
  const hidden = isHidingShared() || got.hide ? toSend(covered).filter((app) => !marked.includes(app)) : [];
  const notes = getHiddenNotes();
  const archive = new Set(got.archived ?? []);
  // Um adulto ou privado ocultado à mão já fica privado: arquivar é outra coisa.
  const byHand = [...(readHiddenApps() ?? [])].filter(
    (app) => app < MAX_APP && !notes.has(app) && !archive.has(app) && !priv.has(app) && !covered.includes(app),
  );
  return { priv, archive, marked, hidden, byHand };
}

/** inSaveState: o jogo está no Save State. */
export function firstPrivate(got: PrivateAnswer, inSaveState: InSaveState): FirstPrivate {
  const { priv, archive, marked, hidden, byHand } = firstLists(got);
  const count = (apps: readonly number[]) => apps.filter(inSaveState).length;
  return {
    hidden: count(hidden),
    marked: count(marked),
    byHand: count(byHand),
    later: [...hidden, ...marked, ...byHand].filter((app) => !inSaveState(app)).length,
    hidesNow: got.hide && !isHidingAdult(),
    take: isHidingAdult() || got.hide ? countHiddenBy(priv) : 0,
    archive: countOutsideHidden(archive),
    included: arePrivateNewlyIncluded(),
  };
}

export function startPrivate(got: PrivateAnswer) {
  const { byHand } = firstLists(got);
  // Escondidos aqui e à mostra na conta: confirmar leva a escolha daqui para todos os lugares.
  const press: Press | null = isHidingShared() && !got.hide ? 'hide' : null;
  started = true;
  allowed = true;
  owner = currentUser();
  version = null; // a primeira sincronização lê de novo: algo pode ter mudado no meio
  firstLook = false;
  hiddenAt = got.hiddenAt;
  hideSeen = false;
  pressed = null;
  toArchive = new Map(byHand.map((app) => [app, true]));
  known = readHiddenApps();
  readTakenOut();
  follow(got);
  pressed = press;
}

// ---------- o que a pessoa faz aqui ----------
/** Escondeu ou mostrou os jogos: vale para a conta inteira. Sem resposta, espera em sync.json. */
export function notePress(hide: boolean): boolean {
  stale = false;
  if (!isPrivateOn() || !mine()) return false;
  pressed = hide ? 'hide' : 'show';
  return true;
}

/** Marcou ou desmarcou jogos como privados na Steam. */
export function noteMarks(marked: readonly number[], unmarked: readonly number[]): boolean {
  if (!isPrivateOn() || !mine()) return false;
  for (const app of marked) {
    if (app >= MAX_APP) continue;
    marks.set(app, 'marked');
    settled.add(app);
    shown.delete(app);
  }
  for (const app of unmarked) {
    if (app >= MAX_APP) continue;
    marks.set(app, 'unmarked');
    settled.delete(app);
  }
  apply();
  return marks.size > 0;
}
