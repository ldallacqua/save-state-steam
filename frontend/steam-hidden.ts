// Save State for Steam — ocultar também na Steam: enquanto o filtro esconde os jogos, eles ficam na
// coleção Ocultos da conta, e somem também dos aparelhos sem o plugin.
//
// Quem salva e sincroniza é a Steam: são os mesmos AddApps/RemoveApps do menu Ocultar dela.
//
// Só desfazemos o que fizemos. Os jogos marcados aqui ficam anotados neste PC, por conta da Steam, e
// a anotação é gravada antes de marcar. Um jogo que o usuário já tinha ocultado nunca entra nela, e
// um que saiu de Ocultos por fora (outro aparelho) não é marcado de novo até o próximo "esconder".
//
// Com a conta do Save State, as anotações vão para ela (frontend/private-sync.ts), e qualquer PC
// conectado tira de Ocultos o que outro colocou. A daqui é a cópia que vale sem resposta.
//
// Os arquivados no Save State ficam em Ocultos sempre: a Steam não tem outro jeito de tirar um jogo da
// Biblioteca. Mostrar os jogos não mexe neles. Têm uma anotação à parte, voltam para Ocultos se alguém
// os tirar de lá, e saem só quando deixam de estar arquivados no site.
//
// Poucas gravações na nuvem: cada mudança é uma chamada só, com todos os jogos. A Steam junta o que
// muda em 2 s num envio e espera cada vez mais quando o servidor recusa. Por cima disso:
//  - marcar respeita um intervalo mínimo, e só o estado final conta (ligar e desligar várias vezes
//    não vira uma fila);
//  - marcar espera a primeira sincronização da sessão, para não anotar como nosso um jogo que já
//    estava oculto na nuvem, e espera a Steam se recuperar de uma falha;
//  - desmarcar é na hora, senão o jogo continuaria sumido neste PC. Só acontece depois de marcar,
//    então o intervalo limita os dois.
import { notify } from './collections';
import { findOwner, hookMethod } from './method-hook';
import { readPreference, writePreference } from './preferences';

const MARK_GAP = 30_000;
const CLOUD_RETRY = 30_000;
/** Ao abrir, a lista de jogos, os privados e a nuvem ainda estão chegando. */
const START_DELAY = 15_000;

interface App {
  appid: number;
}
interface HiddenCollection {
  apps: { has(appid: number): boolean };
  AddApps(apps: App[]): void;
  RemoveApps(apps: App[]): void;
}
/** O que deve estar oculto. null: nada (os jogos estão à mostra) · undefined: ainda não dá para saber. */
type Wanted = readonly App[] | null | undefined;

let enabled = readPreference('hide-in-steam', false);
let readWanted: () => Wanted = () => undefined;
/** Os arquivados no Save State. null: não se sabe (sem conexão com a conta), e nada muda. */
let savedArchived: ReadonlySet<number> | null = null;
/** De quem é essa lista: os arquivados de um usuário da Steam não vão para Ocultos de outro. */
let archivedOwner = '';
/** O que não deu certo na última tentativa: colocar em Ocultos ou tirar de lá. */
let failed: 'add' | 'remove' | null = null;
let step: 'add' | 'remove' = 'add';
let notBefore = Date.now() + START_DELAY;
let settledAt = notBefore;
let timer: ReturnType<typeof setTimeout> | undefined;

export const isHidingInSteam = () => enabled;

function hiddenCollection(): HiddenCollection | null {
  try {
    const hidden = (window as any).collectionStore?.GetCollection?.('hidden')?.AsDragDropCollection?.();
    return typeof hidden?.AddApps === 'function' && typeof hidden.RemoveApps === 'function' && hidden.apps ? hidden : null;
  } catch {
    return null; // a Steam ainda está carregando as coleções
  }
}

// ---------- anotação dos jogos marcados aqui ----------
const account = (): string => String((window as any).App?.m_CurrentUser?.strSteamID ?? '');
/** steam-hidden-apps: os que o filtro esconde · steam-archived-apps: os arquivados no Save State. */
type Notes = 'steam-hidden-apps' | 'steam-archived-apps';
const readNotes = (notes: Notes): number[] => readPreference<Record<string, number[]>>(notes, {})[account()] ?? [];

function writeNotes(notes: Notes, ids: readonly number[]) {
  const all = readPreference<Record<string, number[]>>(notes, {});
  if (ids.length) all[account()] = [...ids];
  else delete all[account()];
  writePreference(notes, all);
}
const readMarked = () => readNotes('steam-hidden-apps');
const writeMarked = (ids: number[]) => writeNotes('steam-hidden-apps', ids);
const readKept = () => readNotes('steam-archived-apps');
const writeKept = (ids: number[]) => writeNotes('steam-archived-apps', ids);

const getArchived = () => (archivedOwner === account() ? savedArchived : null);

/** Por que o plugin pôs o jogo em Ocultos: com os privados, ou por estar arquivado. */
export type HiddenReason = 'private' | 'archived';
export const getHiddenNotes = (): Map<number, HiddenReason> =>
  new Map([
    ...readMarked().map((id) => [id, 'private'] as const),
    ...readKept().map((id) => [id, 'archived'] as const),
  ]);

/**
 * As anotações da conta, com o que mudou aqui depois de `sent`, o que este PC tinha mandado. Devolve os
 * jogos que saíram delas: outro PC os tirou de Ocultos, e a coleção daqui pode ainda não saber.
 */
export function takeHiddenNotes(remote: ReadonlyMap<number, HiddenReason>, sent: ReadonlyMap<number, HiddenReason>): number[] {
  const now = getHiddenNotes();
  const next = new Map(remote);
  for (const [id, reason] of now) if (sent.get(id) !== reason) next.set(id, reason);
  for (const id of sent.keys()) if (!now.has(id)) next.delete(id);
  const gone = [...now.keys()].filter((id) => !next.has(id));
  if (!gone.length && next.size === now.size && [...next].every(([id, reason]) => now.get(id) === reason)) return gone;
  const by = (reason: HiddenReason) => [...next].filter(([, why]) => why === reason).map(([id]) => id);
  writeMarked(by('private'));
  writeKept(by('archived'));
  return gone;
}

/** Ocultados à mão que o Save State arquivou: quando ele os trouxer de volta, saem de Ocultos também. */
export function adoptArchived(apps: readonly number[]) {
  const notes = getHiddenNotes();
  const fresh = apps.filter((id) => !notes.has(id));
  if (fresh.length) writeKept([...readKept(), ...fresh]);
}

/** Tudo o que está em Ocultos. null: a Steam ainda não carregou, ou a nuvem ainda não chegou. */
export function readHiddenApps(): Set<number> | null {
  if (!cloudReady() || Date.now() < settledAt) return null;
  const apps = hiddenCollection()?.apps as unknown as Iterable<number> | undefined;
  return apps && typeof apps[Symbol.iterator] === 'function' ? new Set([...apps].map(Number)) : null;
}

const overview = (appid: number) => (window as any).appStore?.GetAppOverviewByAppID?.(appid);

/** A nuvem da Steam já sincronizou nesta sessão e não está se recuperando de uma falha? */
function cloudReady(): boolean {
  const cloud = (window as any).cloudStorageInternalState;
  if (!cloud || !('m_nLastSuccessfulSyncTime' in cloud)) return true; // versão que não informa
  return !!cloud.m_nLastSuccessfulSyncTime && !cloud.m_nRequestFailures;
}

/** O filtro deixou de esconder o jogo? Um que a Steam ainda não carregou (ou tirou da lista) fica como está. */
function isShownAgain(appid: number, wanted: ReadonlySet<number>): boolean {
  const ov = overview(appid);
  return !!ov && ov.visible_in_game_list !== false && !wanted.has(appid);
}

/** Tira de Ocultos o que marcamos: tudo ou, com `wanted`, só o que o filtro deixou de esconder. */
function unmark(wanted: ReadonlySet<number> | null): boolean {
  step = 'remove';
  const marked = readMarked();
  const ids = wanted ? marked.filter((id) => isShownAgain(id, wanted)) : marked;
  if (!ids.length) return false;
  const hidden = hiddenCollection();
  if (!hidden) {
    failed = step; // a anotação fica: tenta de novo na próxima mudança
    return false;
  }
  const removed = takeOut(ids, hidden);
  writeMarked(marked.filter((id) => !ids.includes(id)));
  return removed;
}

/** O que o plugin tirou de Ocultos, até alguém perguntar: se um destes voltar para lá, foi outra pessoa. */
const takenOut = new Set<number>();
export function readTakenOut(): number[] {
  const apps = [...takenOut];
  takenOut.clear();
  return apps;
}

function takeOut(ids: readonly number[], hidden: HiddenCollection): boolean {
  const inside = ids.filter((id) => hidden.apps.has(id));
  if (inside.length) hidden.RemoveApps(inside.map((appid) => overview(appid) ?? { appid }));
  for (const id of inside) if (!hidden.apps.has(id)) takenOut.add(id);
  return inside.length > 0;
}

/**
 * Acerta as anotações com o que está arquivado agora. Um arquivado que o filtro tinha marcado passa a
 * ser só arquivado, e mostrar os jogos não o traz de volta. Um que voltou da estante sai de Ocultos, a
 * não ser que o filtro o esconda. Devolve true se algum saiu.
 */
function settleArchived(wanted: ReadonlySet<number>): boolean {
  const archived = getArchived();
  if (!archived) return false;
  const marked = readMarked();
  const both = marked.filter((id) => archived.has(id));
  if (both.length) {
    writeKept([...new Set([...readKept(), ...both])]);
    writeMarked(marked.filter((id) => !archived.has(id)));
  }
  const kept = readKept();
  const back = kept.filter((id) => !archived.has(id) && overview(id));
  if (!back.length) return false;
  step = 'remove';
  const hidden = hiddenCollection();
  if (!hidden) {
    failed = step;
    return false;
  }
  const still = back.filter((id) => wanted.has(id));
  if (still.length) writeMarked([...readMarked(), ...still]);
  const removed = takeOut(back.filter((id) => !wanted.has(id)), hidden);
  writeKept(kept.filter((id) => !back.includes(id)));
  return removed;
}

/** Destes jogos, os que estão nesta Biblioteca e fora de Ocultos. */
function outside(ids: Iterable<number>, hidden: HiddenCollection | null | undefined): App[] {
  return [...ids]
    .filter((id) => !hidden?.apps.has(id))
    .map(overview)
    .filter((ov) => ov && ov.visible_in_game_list !== false);
}

/** Jogos que faltam em Ocultos. Os já anotados ficam de fora: se saíram de lá, foi escolha de alguém. */
function missing(wanted: readonly App[], hidden: HiddenCollection): App[] {
  const marked = new Set(readMarked());
  return wanted.filter((app) => !hidden.apps.has(app.appid) && !marked.has(app.appid));
}

function schedule(delay: number) {
  clearTimeout(timer);
  timer = setTimeout(() => {
    timer = undefined;
    guard(mark);
    notify();
  }, delay);
}

function mark() {
  step = 'add';
  clearTimeout(timer);
  timer = undefined;
  const archived = getArchived();
  const wanted = (enabled ? readWanted() : null) ?? [];
  if (!wanted.length && !archived?.size) return;
  const hidden = hiddenCollection();
  if (!hidden) {
    failed = step;
    return;
  }
  const keep = outside(archived ?? [], hidden);
  const byFilter = missing(wanted, hidden).filter((app) => !archived?.has(app.appid));
  const apps = [...keep, ...byFilter];
  failed = null;
  if (!apps.length) return;
  const delay = notBefore - Date.now();
  if (delay > 0) return schedule(delay);
  if (!cloudReady()) return schedule(CLOUD_RETRY);

  notBefore = Date.now() + MARK_GAP;
  const before = readMarked();
  const keptBefore = readKept();
  const note = (list: readonly App[]) => {
    const ids = new Set(list.map((app) => app.appid));
    if (byFilter.length) writeMarked([...before, ...byFilter.map((app) => app.appid).filter((id) => ids.has(id))]);
    if (keep.length) writeKept([...new Set([...keptBefore, ...keep.map((app) => app.appid).filter((id) => ids.has(id))])]);
  };
  note(apps);
  try {
    hidden.AddApps([...apps]);
  } finally {
    // AddApps atualiza a coleção na hora. O que não entrou não é nosso.
    const added = apps.filter((app) => hidden.apps.has(app.appid));
    if (added.length < apps.length) {
      failed = step;
      note(added);
    }
  }
}

function guard<T>(run: () => T): T | undefined {
  try {
    return run();
  } catch (e) {
    failed = step;
    console.error('[save-state-steam] não consegui atualizar os jogos ocultos da Steam', e);
    return undefined;
  }
}

/**
 * Deixa Ocultos de acordo com o filtro. Nunca lança erro: esconder neste PC não pode depender disto.
 * prune: também desmarca o que o filtro deixou de esconder (os privados saíram dele, por exemplo).
 * Devolve true se algum jogo saiu de Ocultos: as listas precisam ser recalculadas.
 */
export function syncSteamHidden(prune = false, turnedOff = false): boolean {
  return (
    guard(() => {
      const wanted = readWanted();
      if (wanted === undefined) return false;
      // Com a opção desligada aqui, o que outro PC colocou fica: só sai o que ficou para trás ao desligar.
      const all = wanted === null || turnedOff || (!enabled && failed === 'remove');
      failed = null;
      const ids = wanted && new Set(wanted.map((app) => app.appid));
      const back = settleArchived((enabled && ids) || new Set());
      const removed = all ? unmark(null) : prune ? unmark(ids) : false;
      mark();
      return removed || back;
    }) ?? false
  );
}

/** Os arquivados no Save State agora, ou null sem a conta. Devolve true se algum jogo saiu de Ocultos. */
export function setArchived(apps: ReadonlySet<number> | null, owner: string): boolean {
  savedArchived = apps;
  archivedOwner = owner;
  return syncSteamHidden();
}

/** Quantos destes ainda iriam para Ocultos. Sem saber quem já está lá, todos os desta Biblioteca. */
export function countOutsideHidden(apps: ReadonlySet<number>): number {
  const hidden = hiddenCollection();
  return outside(apps, hidden).length;
}

// ---------- ocultar à mão ----------
// O menu Ocultar da Steam passa por SetAppsAsHidden. O plugin usa AddApps direto, então não se confunde.
const HAND_PATCHED = '__saveStateHandPatched';
let handHook = false;
/** Ocultados à mão neste PC, até alguém perguntar. */
const byHand = new Set<number>();
export const hasHandHook = () => handHook;
/** Este jogo acabou de ser ocultado à mão, neste PC? */
export const takeByHand = (appid: number) => byHand.delete(appid);

function hookHand() {
  try {
    const store = (window as any).collectionStore;
    const owner = store && findOwner(store, 'SetAppsAsHidden');
    if (!owner) return;
    if (!owner[HAND_PATCHED]) {
      const ok = hookMethod(owner, 'SetAppsAsHidden', (fn, bindTo) =>
        function (this: object, apps: unknown, hide: unknown, ...rest: unknown[]) {
          if (Array.isArray(apps)) for (const app of apps) hide === true ? byHand.add(Number(app)) : byHand.delete(Number(app));
          return fn.call(bindTo ?? this, apps, hide, ...rest);
        },
      );
      if (!ok) return;
      owner[HAND_PATCHED] = true;
    }
    handHook = true;
  } catch (e) {
    console.warn('[save-state-steam] não deu para acompanhar o menu Ocultar da Steam', e);
  }
}

/** Um arquivado que alguém tirou de Ocultos volta para lá. */
export function keepArchivedHidden() {
  const archived = getArchived();
  if (!archived?.size || failed || timer !== undefined) return;
  const hidden = hiddenCollection();
  if (hidden && outside(archived, hidden).length) syncSteamHidden();
}

/** Chamado uma vez, quando o filtro termina de carregar. */
export function startSteamHidden(wanted: () => Wanted): boolean {
  readWanted = wanted;
  notBefore = Date.now() + START_DELAY;
  settledAt = notBefore;
  hookHand();
  return syncSteamHidden();
}

export function setHideInSteam(v: boolean) {
  enabled = v;
  writePreference('hide-in-steam', v);
  syncSteamHidden(false, !v);
  notify();
}

/**
 * Para as configurações e o diagnóstico. stuck: jogos podem ter ficado em Ocultos ao mostrar.
 * count: jogos marcados aqui que estão em Ocultos agora.
 */
export function getSteamHiddenInfo(): { state: 'ok' | 'waiting' | 'failed' | 'stuck'; count: number } {
  const hidden = hiddenCollection();
  const count = hidden ? readMarked().filter((id) => hidden.apps.has(id)).length : 0;
  return { state: failed === 'add' ? 'failed' : failed ? 'stuck' : timer !== undefined ? 'waiting' : 'ok', count };
}
