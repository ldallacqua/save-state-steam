// Save State for Steam — a coleção Ocultos da conta, que esconde os jogos em todos os aparelhos.
//
// Esconder põe em Ocultos todos os jogos adultos e privados. Mostrar tira todos de lá, menos os da coleção
// Ignored: esses só saem à mão. Não há servidor nem lista do que o plugin colocou. Tudo o que ele precisa
// saber a Steam já guarda na conta, e por isso dois PCs chegam ao mesmo resultado.
//
// O botão acompanha Ocultos (follow): se outro PC esconder ou mostrar os jogos, este faz o mesmo, sem gravar.
//   - à mostra aqui, e mais da metade dos jogos está em Ocultos: outro PC escondeu;
//   - escondidos aqui, e mais da metade dos que este PC viu em Ocultos saiu de lá: outro PC mostrou.
// Metade, e não um só, porque a pessoa também oculta e desoculta jogos à mão. "seen" é o que este PC viu lá:
// serve para comparar e para soltar um jogo que deixou de ser privado. Perdê-lo não perde nenhum jogo.
//
// Quem salva e sincroniza é a Steam (os mesmos AddApps/RemoveApps do menu Ocultar dela). Poucas gravações:
//  - cada mudança é uma chamada só, com todos os jogos, e pôr em Ocultos respeita um intervalo mínimo:
//    ligar e desligar várias vezes não vira uma fila;
//  - pôr espera a primeira sincronização da sessão, e a Steam se recuperar de uma falha;
//  - tirar é na hora, senão o jogo continuaria sumido. Só acontece depois de pôr: o intervalo limita os dois.
import { notify, readIgnored } from './collections';
import { readPreference, writePreference } from './preferences';

const TICK = 1500;
const ADD_GAP = 30_000;
const RETRY_GAP = 5 * 60_000;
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
/** O filtro (adult-filter.ts), visto daqui. */
export interface Filter {
  hiding(): boolean;
  /** Os jogos adultos e privados desta Biblioteca. */
  covered(): App[];
  /** Quantos jogos a Steam diz que são privados. null: ela não diz. */
  privateCount(): number | null;
  /** Outro PC escondeu ou mostrou os jogos. */
  follow(hiding: boolean): void;
  /** Jogos saíram de Ocultos: as listas precisam ser recalculadas. */
  refresh(): void;
}

let filter: Filter | undefined;
/** O que não deu certo na última tentativa: pôr em Ocultos ou tirar de lá. */
let failed: 'add' | 'remove' | null = null;
let settledAt = Infinity;
let notBefore = 0;
/** O que follow viu na checagem anterior. Só vale visto duas vezes: a Steam pode estar trocando a coleção. */
let suspected = false;
/** Esconder é uma escolha nova: o que este PC viu antes em Ocultos não diz nada sobre ela. */
let forget = false;
/** Depois de um erro inesperado, espera antes de tentar de novo. */
let pausedUntil = 0;
/** O que a interface mostrava na última checagem. */
let shown = '';

function hiddenCollection(): HiddenCollection | null {
  try {
    const hidden = (window as any).collectionStore?.GetCollection?.('hidden')?.AsDragDropCollection?.();
    return typeof hidden?.AddApps === 'function' && typeof hidden.RemoveApps === 'function' && hidden.apps ? hidden : null;
  } catch {
    return null; // a Steam ainda está carregando as coleções
  }
}

const overview = (appid: number): (App & { visible_in_game_list?: boolean }) | null | undefined =>
  (window as any).appStore?.GetAppOverviewByAppID?.(appid);

/** A nuvem da Steam já sincronizou nesta sessão e não está se recuperando de uma falha? */
function cloudReady(): boolean {
  const cloud = (window as any).cloudStorageInternalState;
  if (!cloud || !('m_nLastSuccessfulSyncTime' in cloud)) return true; // versão que não informa
  return !!cloud.m_nLastSuccessfulSyncTime && !cloud.m_nRequestFailures;
}

// ---------- listas deste PC, por conta da Steam ----------
// steam-hidden-apps é da versão 0.4: o que ela pôs em Ocultos, inclusive jogos privados só no Save State.
// O filtro de hoje não os conhece, então o primeiro "mostrar" os tira de lá e apaga a lista.
type List = 'hidden-seen' | 'steam-hidden-apps';
const account = (): string => String((window as any).App?.m_CurrentUser?.strSteamID ?? '');
const readList = (list: List): number[] => readPreference<Record<string, number[]>>(list, {})[account()] ?? [];
function writeList(list: List, ids: readonly number[]) {
  const old = readList(list);
  if (old.length === ids.length && old.every((id, i) => id === ids[i])) return;
  const all = readPreference<Record<string, number[]>>(list, {});
  if (ids.length) all[account()] = [...ids];
  else delete all[account()];
  writePreference(list, all);
}

/** Tira estes jogos de Ocultos, numa gravação só. Devolve se todos saíram. */
function takeOut(ids: Iterable<number>, hidden: HiddenCollection): boolean {
  const inside = [...new Set(ids)].filter((id) => hidden.apps.has(id));
  if (!inside.length) return true;
  hidden.RemoveApps(inside.map((appid) => overview(appid) ?? { appid }));
  filter?.refresh();
  return !inside.some((id) => hidden.apps.has(id));
}

function bringBack(f: Filter) {
  // Se pôr em Ocultos tinha falhado, ligar de novo tenta outra vez, sem esperar.
  const before = failed ? 0 : notBefore;
  failed = 'remove';
  notBefore = Date.now() + ADD_GAP;
  const hidden = hiddenCollection();
  const ignored = readIgnored();
  if (!hidden || ignored === undefined) return; // sem saber quem está em Ignored, nada sai
  const ids = [...f.covered().map((app) => app.appid), ...readList('hidden-seen'), ...readList('steam-hidden-apps')];
  notBefore = Date.now() + RETRY_GAP;
  if (!takeOut(ids.filter((id) => !ignored?.has(id)), hidden)) return;
  failed = null;
  notBefore = before; // o intervalo conta entre uma ida para Ocultos e outra
  forget = false;
  writeList('hidden-seen', []);
  writeList('steam-hidden-apps', []);
}

/** Outro PC escondeu ou mostrou os jogos? */
function changedElsewhere(f: Filter, hidden: HiddenCollection, ignored: ReadonlySet<number> | null): boolean {
  const covered = f.covered().map((app) => app.appid).filter((id) => !ignored?.has(id));
  if (!f.hiding()) return covered.filter((id) => hidden.apps.has(id)).length * 2 > covered.length;
  const known = new Set(covered);
  const seen = readList('hidden-seen').filter((id) => known.has(id));
  return seen.filter((id) => !hidden.apps.has(id)).length * 2 > seen.length;
}

/** Um jogo que deixou de ser privado sai de Ocultos. Um que a Steam ainda não carregou fica como está. */
function releasePublic(f: Filter, hidden: HiddenCollection, ignored: ReadonlySet<number> | null, covered: ReadonlySet<number>) {
  const ids = readList('hidden-seen').filter((id) => !covered.has(id) && !ignored?.has(id) && overview(id)?.visible_in_game_list);
  const marks = f.privateCount();
  // Sem nenhum privado, vários de uma vez: é a lista da Steam que não chegou.
  if (marks === null || (!marks && ids.length > 1)) return;
  takeOut(ids, hidden);
}

function putIn(hidden: HiddenCollection, covered: readonly App[]) {
  const missing = covered.filter((app) => !hidden.apps.has(app.appid));
  if (!missing.length) {
    failed = null;
    return;
  }
  if (Date.now() < notBefore) return;
  notBefore = Date.now() + RETRY_GAP;
  failed = 'add';
  hidden.AddApps([...missing]);
  if (!missing.every((app) => hidden.apps.has(app.appid))) return;
  failed = null;
  notBefore = Date.now() + ADD_GAP;
}

function reconcile(f: Filter) {
  const hiding = f.hiding();
  if (!hiding && failed === 'remove') {
    if (Date.now() >= notBefore) bringBack(f);
    return;
  }
  if (Date.now() < settledAt || !cloudReady()) return;
  const hidden = hiddenCollection();
  const ignored = readIgnored();
  if (!hidden || ignored === undefined) {
    if (hiding) failed = 'add';
    return;
  }
  if (forget) writeList('hidden-seen', []);
  forget = false;
  if (changedElsewhere(f, hidden, ignored)) {
    if (!suspected) {
      suspected = true;
      return;
    }
    suspected = false;
    f.follow(!hiding);
    if (hiding) {
      // O outro PC pode não ter a lista da versão 0.4.
      takeOut(readList('steam-hidden-apps').filter((id) => !ignored?.has(id)), hidden);
      writeList('hidden-seen', []);
      writeList('steam-hidden-apps', []);
      return;
    }
  }
  suspected = false;
  if (!f.hiding()) return;
  const covered = f.covered();
  const ids = new Set(covered.map((app) => app.appid));
  releasePublic(f, hidden, ignored, ids);
  putIn(hidden, covered);
  // Os que já não são privados e continuam lá seguem anotados, senão "mostrar" não os traria de volta.
  const seen = new Set([...ids, ...readList('hidden-seen')]);
  writeList('hidden-seen', [...seen].filter((id) => hidden.apps.has(id)).sort((a, b) => a - b));
}

/** Nunca lança erro: esconder neste PC não pode depender da conta. */
function guard(run: (f: Filter) => void) {
  if (!filter || Date.now() < pausedUntil) return;
  try {
    run(filter);
  } catch (e) {
    failed ??= filter.hiding() ? 'add' : 'remove';
    pausedUntil = Date.now() + RETRY_GAP;
    console.error('[save-state-steam] não consegui atualizar os jogos ocultos da Steam', e);
  }
}

/** A pessoa escolheu esconder ou mostrar: vale na conta. */
export function applyHide(hiding: boolean) {
  shown = ''; // a interface mostra agora o estado desta escolha: a próxima checagem avisa se ele mudar
  suspected = false;
  pausedUntil = 0;
  if (!hiding) {
    if (filter) guard(bringBack);
    else failed = 'remove'; // a Steam ainda não carregou os jogos
    return;
  }
  // Ligar de novo tenta outra vez, sem esperar.
  if (failed) notBefore = 0;
  failed = null;
  forget = true;
  guard(reconcile);
}

/** "Esconder ao abrir a Steam": o que outro PC mostrou antes não desfaz isto. */
export function forgetSeen() {
  forget = true;
}

/** Os privados mudaram: acerta agora, sem esperar a próxima checagem. */
export const settleSteamHidden = () => guard(reconcile);

function coveredCount(): number {
  try {
    return filter?.covered().length ?? 0;
  } catch {
    return 0;
  }
}

function tick() {
  guard(reconcile);
  // A interface só é avisada quando muda algo que ela mostra.
  const now = `${getHiddenState()} ${coveredCount()} ${readIgnored()?.size}`;
  if (now === shown) return;
  shown = now;
  notify();
}

/** Chamado uma vez, quando o filtro termina de carregar. */
export function startSteamHidden(f: Filter) {
  if (filter) return;
  filter = f;
  settledAt = Date.now() + START_DELAY;
  if (failed === 'remove') guard(bringBack);
  setInterval(tick, TICK);
}

/**
 * Para as configurações e o diagnóstico. waiting: escondidos neste PC, faltam em Ocultos ·
 * failed: a Steam não os pôs lá · stuck: ela não os tirou de lá ao mostrar.
 */
export function getHiddenState(): 'ok' | 'waiting' | 'failed' | 'stuck' {
  if (failed) return failed === 'add' ? 'failed' : 'stuck';
  if (!filter?.hiding()) return 'ok';
  try {
    const hidden = hiddenCollection();
    return !hidden || filter.covered().some((app) => !hidden.apps.has(app.appid)) ? 'waiting' : 'ok';
  } catch {
    return 'waiting';
  }
}
