// Save State for Steam — diagnóstico: o que a extensão conseguiu ligar nesta sessão da Steam.
//
// Os patches do backend só rodam quando a Steam desenha a parte da UI onde eles ficam. Por isso
// os componentes avisam aqui quando são chamados ("visto") e quando caem num caminho alternativo.
// Os ganchos de métodos (AddApps, BIsAppBlocked, teclado) já guardam o próprio estado.
// O filtro da loja roda nas páginas da loja e conta como foi pela configuração do plugin. O backend
// conta pela mesma configuração quando esconde os jogos ao abrir a Steam.
import { pluginConfig, subscribePluginConfig } from 'millennium';
import { STORE_STATUS_CONFIG_KEY, parseStoreStatus, type StoreStatus } from '../shared/adult-content';
import {
  canReadPrivate,
  getAdultFilterState,
  getHideOnStartInfo,
  getPrivateGames,
  getPrivateHookState,
  isHidingAdult,
  isHidingOnStart,
} from './adult-filter';
import { getAutoHoldState, getAutoPlayState } from './auto-hold';
import { PLUGIN_VERSION } from './build-info.generated';
import { getExclusiveHookState, getStatusDefs, isExclusiveEnforced, readUserCollections } from './collections';
import { strings } from './localization';
import { getPatchScan, missingPatchesFor, subscribePatchScan } from './patch-check';
import { readPreference } from './preferences';
import { getSteamHiddenInfo, hasHandHook, isHidingInSteam } from './steam-hidden';
import { hasSteamKeyboardPause } from './steam-keyboard';

const { common, diagnostics: text, labels, sync: syncText } = strings;

// ---------- partes da UI inseridas pelos patches ----------
export type Surface = 'rowBadge' | 'statusPicker' | 'contextMenu' | 'coverSize' | 'panicButton' | 'hotkey' | 'notifications';
/** no-portal: menu do seletor sem portal · menu-parts: peças do menu da Steam não encontradas ·
 *  no-setting: a Steam não tem library_display_size · render-error: Boundary pegou um erro */
export type SurfaceIssue = 'no-portal' | 'menu-parts' | 'no-setting' | 'render-error' | 'notification-lookup';

interface SurfaceState {
  seen: boolean;
  issue: SurfaceIssue | null;
  error?: string;
}
const surfaces: Record<Surface, SurfaceState> = {
  rowBadge: { seen: false, issue: null },
  statusPicker: { seen: false, issue: null },
  contextMenu: { seen: false, issue: null },
  coverSize: { seen: false, issue: null },
  panicButton: { seen: false, issue: null },
  hotkey: { seen: false, issue: null },
  notifications: { seen: false, issue: null },
};

// Imagens na lista: quatro patches precisam funcionar juntos. list = altura das linhas (patch 5),
// rows = aviso de linhas mudadas (patch 8), row = a linha pede a imagem (patch 1), art = o ícone vira imagem (patch 4).
export type RowArtPart = 'list' | 'rows' | 'row' | 'art';
const rowArtSeen: Record<RowArtPart, boolean> = { list: false, rows: false, row: false, art: false };

const listeners = new Set<() => void>();
let version = 0;
let scheduled = false;

// Os avisos chegam durante o render da Steam: o painel só é avisado depois, num lote.
function changed() {
  if (scheduled) return;
  scheduled = true;
  setTimeout(() => {
    scheduled = false;
    version++;
    listeners.forEach((l) => {
      try {
        l();
      } catch {
        /* ignora */
      }
    });
  }, 0);
}

const errorText = (e: unknown) => {
  const text = e instanceof Error ? `${e.name}: ${e.message}` : String(e);
  return text.length > 160 ? `${text.slice(0, 159)}…` : text;
};

/** Chamado a cada render de uma parte inserida por patch. `issue` descreve o estado atual dela. */
export function markSeen(surface: Surface, issue: SurfaceIssue | null = null) {
  const s = surfaces[surface];
  if (s.issue === 'render-error') return; // o Boundary continua desligado até reiniciar
  if (s.seen && s.issue === issue) return;
  s.seen = true;
  s.issue = issue;
  changed();
}

/** Chamado a cada linha da lista de jogos: só a primeira vez de cada parte conta. */
export function markRowArt(part: RowArtPart) {
  if (rowArtSeen[part]) return;
  rowArtSeen[part] = true;
  changed();
}

/** Chamado pelo Boundary quando uma parte da UI dá erro. */
export function reportRenderError(surface: Surface, error: unknown) {
  const s = surfaces[surface];
  if (s.issue === 'render-error') return;
  s.seen = true;
  s.issue = 'render-error';
  s.error = errorText(error);
  changed();
}

// Nos módulos ES a checagem dos patches lê os arquivos da Steam aos poucos: o painel atualiza no fim.
subscribePatchScan(changed);

export function subscribeDiagnostics(l: () => void): () => void {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
}
export const getDiagnosticsVersion = () => version;

// ---------- checagens ----------
// Rótulos e dicas curtos: o painel abre num drawer estreito (≈240px úteis por card).
/** ok: funcionando · off: desligado pelo usuário · waiting: ainda não deu para saber · warn: funciona em parte · error: não funciona */
export type Tone = 'ok' | 'off' | 'waiting' | 'warn' | 'error';

export interface Check {
  id: string;
  label: string;
  tone: Tone;
  value: string;
  /** o que muda para o usuário ou o que fazer (só em warn/error) */
  hint?: string;
  /** detalhe técnico que vai só para o relatório */
  note?: string;
}

const SURFACE_ISSUES: Record<Surface, Partial<Record<SurfaceIssue, Pick<Check, 'tone' | 'value' | 'hint'>>>> = {
  rowBadge: {},
  statusPicker: {
    'no-portal': { tone: 'warn', value: text.partial, hint: text.pickerClipped },
  },
  contextMenu: {
    'menu-parts': { tone: 'error', value: text.unavailable, hint: text.menuFallback },
  },
  coverSize: {
    'no-setting': { tone: 'error', value: text.unavailable, hint: text.coverSizeUnavailable },
  },
  panicButton: {},
  hotkey: {},
  notifications: {
    'notification-lookup': { tone: 'warn', value: text.partial, hint: text.notificationLookupFailed },
  },
};

function surfaceCheck(id: Surface): Check {
  const label = labels[id];
  const s = surfaces[id];
  if (id === 'notifications' && !isHidingAdult()) return { id, label, tone: 'off', value: common.off };
  if (s.issue === 'render-error') {
    return {
      id, label, tone: 'error', value: text.failed,
      hint: text.renderFailed,
      note: s.error,
    };
  }
  if (s.issue) {
    const issue = SURFACE_ISSUES[id][s.issue];
    if (issue) return { id, label, ...issue, note: s.issue };
  }
  if (s.seen) return { id, label, tone: 'ok', value: text.active };
  // Sem o patch, a Steam nunca chama esta parte: "Aguardando" ficaria para sempre.
  const missing = id === 'hotkey' ? [] : missingPatchesFor(id);
  if (missing.length) return { id, label, tone: 'error', value: text.notApplied, note: `patch ${missing.join(',')}` };
  return { id, label, tone: 'waiting', value: text.loadingSurface, note: text.notSeen };
}

function rowArtCheck(): Check {
  const id = 'rowArt';
  const label = labels.rowArt;
  const mode = readPreference<unknown>('row-art', 'icon');
  if (mode !== 'banner' && mode !== 'cover') return { id, label, tone: 'off', value: common.off };
  const missing = missingPatchesFor('rowArt');
  if (missing.length) return { id, label, tone: 'error', value: text.notApplied, note: `patch ${missing.join(',')}` };
  const { list, rows, row, art } = rowArtSeen;
  if (!list && !row) return { id, label, tone: 'waiting', value: text.loadingSurface, note: text.notSeen };
  // Sem a altura, a linha não pede a imagem: a lista fica como a Steam desenha.
  if (!list) return { id, label, tone: 'error', value: text.unavailable, hint: text.rowHeightUnavailable, note: 'row-height' };
  // Sem o aviso, as alturas ficariam velhas ao abrir ou fechar uma coleção: a lista fica com os ícones.
  if (!rows) return { id, label, tone: 'error', value: text.unavailable, hint: text.rowSyncUnavailable, note: 'row-sync' };
  if (!row || !art) return { id, label, tone: 'warn', value: text.partial, hint: text.rowArtPartial, note: row ? 'row-art' : 'row' };
  return { id, label, tone: 'ok', value: text.active, note: mode };
}

// ---------- patches no código da Steam ----------
// Todos ausentes: o Millennium serviu o arquivo original (patch inválido, ou a Steam abriu sem eles).
// Alguns ausentes: a Steam mudou e esses patches não encaixam mais.
function patchesCheck(): Check {
  const id = 'patches';
  const label = labels.patches;
  const s = getPatchScan();
  if (s.state === 'unknown' && s.reason === 'pending') return { id, label, tone: 'waiting', value: text.loading };
  if (s.state === 'unknown') return { id, label, tone: 'off', value: text.patchesNotChecked, note: s.reason };
  if (s.state === 'ok') return { id, label, tone: 'ok', value: text.active, note: `${s.applied}/${s.total}` };
  const none = s.applied === 0;
  return {
    id, label, tone: 'error',
    value: none ? text.patchesNone : text.patchesCount(s.applied, s.total),
    hint: none ? text.patchesNoneHint : text.patchesPartialHint,
    note: `${s.applied}/${s.total} missing=${s.missing.join(',')}`,
  };
}

function collectionsCheck(): Check {
  const label = labels.collections;
  if (!readUserCollections()) return { id: 'collections', label, tone: 'waiting', value: text.loading };
  const n = getStatusDefs().length;
  if (n === 0) {
    return {
      id: 'collections', label, tone: 'warn', value: text.noStatuses,
      hint: text.enableStatus,
    };
  }
  return { id: 'collections', label, tone: 'ok', value: text.collectionsLoaded, note: text.collectionsCount(n) };
}

function exclusiveCheck(): Check {
  const label = labels.exclusive;
  const { state, locked } = getExclusiveHookState();
  if (state === 'pending') return { id: 'exclusive', label, tone: 'waiting', value: text.loading };
  if (state === 'failed') {
    return {
      id: 'exclusive', label, tone: 'error', value: text.unavailable,
      hint: text.dragUnavailable,
    };
  }
  if (!isExclusiveEnforced()) return { id: 'exclusive', label, tone: 'off', value: common.off };
  if (locked.length) {
    return {
      id: 'exclusive', label, tone: 'warn', value: text.partial,
      hint: text.dragLocked(locked),
      note: text.lockedCount(locked.length),
    };
  }
  return { id: 'exclusive', label, tone: 'ok', value: text.active };
}

function autoPlayCheck(): Check {
  const id = 'autoPlay';
  const label = labels.autoPlay;
  const { state, moved, error } = getAutoPlayState();
  // Sem nomes de coleção: o relatório não leva nada que identifique a biblioteca.
  const note = state === 'off' ? undefined : text.sessionMoves(moved);
  switch (state) {
    case 'off':
      return { id, label, tone: 'off', value: common.off };
    case 'waiting':
      return { id, label, tone: 'waiting', value: text.loading, note };
    case 'missing':
      return { id, label, tone: 'warn', value: text.missingCollection, hint: text.requirePlaying, note };
    case 'no-data':
      return { id, label, tone: 'warn', value: text.noData, hint: text.noLaunchDates, note };
    case 'failed':
      return { id, label, tone: 'error', value: text.failed, hint: text.checkFailed, note: error };
    default:
      return { id, label, tone: 'ok', value: text.active, note };
  }
}

function autoHoldCheck(): Check {
  const id = 'autoHold';
  const label = labels.autoHold;
  const { state, days, moved, error } = getAutoHoldState();
  const note = days ? text.sessionPauses(common.days(days), moved) : undefined;
  switch (state) {
    case 'off':
      return { id, label, tone: 'off', value: common.off };
    case 'waiting':
      return { id, label, tone: 'waiting', value: text.loading, note };
    case 'missing':
      return { id, label, tone: 'warn', value: text.missingCollections, hint: text.requirePlayingAndHold, note };
    case 'no-data':
      return { id, label, tone: 'warn', value: text.noData, hint: text.noLaunchDates, note };
    case 'failed':
      return { id, label, tone: 'error', value: text.failed, hint: text.checkFailed, note: error };
    default:
      return { id, label, tone: 'ok', value: text.active, note };
  }
}

function adultCheck(): Check {
  const label = labels.adult;
  const state = getAdultFilterState();
  if (state === 'pending') return { id: 'adult', label, tone: 'waiting', value: text.loading };
  if (state === 'failed') return { id: 'adult', label, tone: 'error', value: text.unavailable, hint: text.adultUnavailable };
  return isHidingAdult() ? { id: 'adult', label, tone: 'ok', value: text.active } : { id: 'adult', label, tone: 'off', value: common.off };
}

// Jogos privados: lidos do appStore (BIsAppPrivate) e acompanhados pelo gancho em UpdatePrivateApps.
// A nota leva só quantos são, nunca quais.
function privateCheck(): Check {
  const id = 'private';
  const label = labels.private;
  if (!isHidingAdult()) return { id, label, tone: 'off', value: common.off };
  const state = getAdultFilterState();
  if (state === 'pending') return { id, label, tone: 'waiting', value: text.loading };
  if (state === 'failed') return { id, label, tone: 'error', value: text.unavailable, hint: text.adultUnavailable };
  if (!canReadPrivate()) return { id, label, tone: 'error', value: text.unavailable, hint: text.privateUnavailable, note: 'no-private-set' };
  const note = `private=${getPrivateGames().length}`;
  if (getPrivateHookState() === 'failed') {
    return { id, label, tone: 'warn', value: text.partial, hint: text.privateLive, note: `${note} no-update-hook` };
  }
  return { id, label, tone: 'ok', value: text.active, note };
}

// Esconder em outros aparelhos: a coleção Ocultos da conta. A nota leva só quantos jogos, nunca quais.
function hideInSteamCheck(): Check {
  const id = 'hideInSteam';
  const label = labels.hideInSteam;
  const { state, count } = getSteamHiddenInfo();
  const note = `marked=${count}${hasHandHook() ? '' : ' no-hide-hook'}`;
  if (state === 'stuck') return { id, label, tone: 'error', value: text.failed, hint: text.hideInSteamStuck, note };
  if (!isHidingInSteam()) return { id, label, tone: 'off', value: common.off };
  if (state === 'failed') return { id, label, tone: 'error', value: text.failed, hint: text.hideInSteamFailed, note };
  if (state === 'waiting') return { id, label, tone: 'waiting', value: text.loadingSurface, hint: text.hideInSteamWaiting, note };
  return { id, label, tone: 'ok', value: text.active, note };
}

// ---------- Esconder ao abrir a Steam (backend) ----------
// O backend grava a hora em que escondeu os jogos. Vale se for desta sessão: entre o backend e o
// frontend carregarem, a Steam leva segundos, no máximo alguns minutos.
const START_WINDOW = 10 * 60_000;

function hideOnStartCheck(): Check {
  const id = 'hideOnStart';
  const label = labels.hideOnStart;
  if (!isHidingOnStart()) return { id, label, tone: 'off', value: common.off };
  const { onAtLoad, loadedAt, backendAt } = getHideOnStartInfo();
  if (!onAtLoad) return { id, label, tone: 'waiting', value: text.loadingSurface, hint: text.hideOnStartNextTime, note: 'next-start' };
  if (backendAt === undefined) return { id, label, tone: 'waiting', value: text.loading };
  if (typeof backendAt === 'number' && backendAt >= loadedAt - START_WINDOW) return { id, label, tone: 'ok', value: text.active };
  // A Biblioteca escondeu ao carregar, mas a Loja pode ter aberto antes dela.
  return { id, label, tone: 'warn', value: text.partial, hint: text.hideOnStartPartial, note: 'no-backend' };
}

// ---------- loja (páginas webkit) ----------
let store: StoreStatus | null = null;
let storeReadAt = 0;

function takeStoreStatus(value: unknown) {
  const next = parseStoreStatus(value);
  if (JSON.stringify(next) === JSON.stringify(store)) return;
  store = next;
  changed();
}

function readStoreStatus() {
  storeReadAt = Date.now();
  try {
    void pluginConfig.get(STORE_STATUS_CONFIG_KEY).then(takeStoreStatus, () => {});
  } catch {
    /* Millennium sem configuração de plugin */
  }
}

/** Lê como foi a última página da loja com jogos e acompanha as próximas. */
export function watchStoreStatus() {
  readStoreStatus();
  try {
    subscribePluginConfig((key, value) => {
      if (key === STORE_STATUS_CONFIG_KEY) takeStoreStatus(value);
    });
  } catch {
    /* sem aviso: o painel relê ao ser aberto */
  }
}

function storeCheck(): Check {
  const id = 'store';
  const label = labels.store;
  if (Date.now() - storeReadAt > 5000) readStoreStatus(); // o aviso pode não atravessar da loja
  if (!isHidingAdult()) return { id, label, tone: 'off', value: common.off };
  if (!store) return { id, label, tone: 'waiting', value: text.loadingSurface, note: text.notSeen, hint: text.storeOpen };
  if (store.lookup === 'failed') return { id, label, tone: 'warn', value: text.partial, hint: text.storeLookupFailed, note: 'lookup-failed' };
  return { id, label, tone: 'ok', value: text.active, note: `games=${store.games}` };
}

// ---------- exportar a lista de jogos (backend) ----------
// Só conta depois de o usuário exportar. A nota leva um código, nunca o caminho do arquivo:
// ele traz o nome de usuário do PC.
export type ExportFailure = 'backend-error' | 'not-saved';
let exportState: { used: boolean; failure: ExportFailure | null } = { used: false, failure: null };

/** Chamado a cada exportação. null = o backend gravou o arquivo. */
export function reportExport(failure: ExportFailure | null) {
  exportState = { used: true, failure };
  changed();
}

function exportCheck(): Check {
  const id = 'export';
  const label = labels.export;
  if (!exportState.used) return { id, label, tone: 'off', value: text.exportNotUsed };
  if (exportState.failure) return { id, label, tone: 'error', value: text.failed, hint: text.exportFailed, note: exportState.failure };
  return { id, label, tone: 'ok', value: text.active };
}

// ---------- notas dos jogos (arquivo do backend) ----------
// backend-error: o Lua falhou · not-saved: o Lua não gravou · corrupt: o arquivo não é JSON de notas ·
// newer: arquivo de uma versão mais nova do plugin. A nota do relatório leva só a quantidade.
export type ScoresFailure = 'backend-error' | 'not-saved' | 'corrupt' | 'newer';
let scoresState: { state: 'loading' | 'ready' | 'failed'; failure: ScoresFailure | null; count: number } = {
  state: 'loading', failure: null, count: 0,
};

/** Chamado por scores.ts ao carregar e a cada gravação. failure com state ready = a gravação falhou. */
export function reportScores(state: 'loading' | 'ready' | 'failed', failure: ScoresFailure | null, count: number) {
  scoresState = { state, failure, count };
  changed();
}

function scoresCheck(): Check {
  const id = 'scores';
  const label = labels.scores;
  const { state, failure, count } = scoresState;
  if (state === 'loading') return { id, label, tone: 'waiting', value: text.loading };
  if (state === 'failed') {
    return { id, label, tone: 'error', value: text.failed, hint: failure === 'newer' ? text.scoresNewer : text.scoresUnreadable, note: failure ?? undefined };
  }
  if (failure) return { id, label, tone: 'error', value: text.failed, hint: text.scoresNotSaved, note: failure };
  return { id, label, tone: 'ok', value: text.active, note: `scores=${count}` };
}

// ---------- notas no Save State ----------
// offline e file-write passam sozinhos ou têm a própria linha; ended, user e file param a sincronização.
// O relatório nunca leva o nome da conta, o do PC nem o código.
export type ScoreSyncKind = 'loading' | 'off' | 'on' | 'offline' | 'ended' | 'user' | 'file' | 'file-write';
let scoreSync: ScoreSyncKind = 'loading';
let scoreSyncNote = '';

/** Chamado por score-sync.ts a cada mudança. */
export function reportScoreSync(next: ScoreSyncKind, privateGames: string, watched: boolean) {
  const note = next === 'on' || next === 'offline' ? `private=${privateGames} window=${watched ? 'visible' : 'none'}` : '';
  if (next === scoreSync && note === scoreSyncNote) return;
  scoreSync = next;
  scoreSyncNote = note;
  changed();
}

function scoreSyncCheck(): Check {
  const id = 'scoreSync';
  const label = labels.scoreSync;
  switch (scoreSync) {
    case 'loading':
      return { id, label, tone: 'waiting', value: text.loading };
    case 'off':
      return { id, label, tone: 'off', value: common.off };
    case 'on':
      return { id, label, tone: 'ok', value: text.active, note: scoreSyncNote };
    case 'offline':
      return { id, label, tone: 'waiting', value: text.loadingSurface, hint: syncText.offline, note: `offline ${scoreSyncNote}` };
    default: {
      const hint = { ended: syncText.ended, user: syncText.otherUser, file: text.syncWaitsForFile, 'file-write': syncText.fileUnsaved }[scoreSync];
      return { id, label, tone: 'warn', value: text.paused, hint, note: scoreSync };
    }
  }
}

function keyboardCheck(): Check {
  const label = labels.keyboard;
  if (hasSteamKeyboardPause()) return { id: 'keyboard', label, tone: 'ok', value: text.active };
  return { id: 'keyboard', label, tone: 'warn', value: text.partial, hint: text.keyboardPartial };
}

/** Nada aqui pode lançar erro: o painel de configurações depende disso. */
export function getChecks(): Check[] {
  const safe = (id: keyof typeof labels, run: () => Check): Check => {
    try {
      return run();
    } catch (e) {
      return { id, label: labels[id], tone: 'error', value: text.failed, hint: text.cannotCheck, note: errorText(e) };
    }
  };
  return [
    safe('patches', patchesCheck),
    safe('collections', collectionsCheck),
    ...(['rowBadge', 'statusPicker', 'contextMenu', 'coverSize', 'panicButton', 'hotkey'] as const).map((id) => safe(id, () => surfaceCheck(id))),
    safe('rowArt', rowArtCheck),
    safe('exclusive', exclusiveCheck),
    safe('autoPlay', autoPlayCheck),
    safe('autoHold', autoHoldCheck),
    safe('adult', adultCheck),
    safe('private', privateCheck),
    safe('notifications', () => surfaceCheck('notifications')),
    safe('store', storeCheck),
    safe('hideInSteam', hideInSteamCheck),
    safe('hideOnStart', hideOnStartCheck),
    safe('keyboard', keyboardCheck),
    safe('scores', scoresCheck),
    safe('scoreSync', scoreSyncCheck),
    safe('export', exportCheck),
  ];
}

export function summarize(checks: readonly Check[]): { tone: Tone; text: string } {
  const problems = checks.filter((c) => c.tone === 'warn' || c.tone === 'error');
  if (problems.length) {
    return {
      tone: problems.some((c) => c.tone === 'error') ? 'error' : 'warn',
      text: text.problems(problems.length),
    };
  }
  if (checks.some((c) => c.tone === 'waiting')) return { tone: 'waiting', text: text.noProblems };
  return { tone: 'ok', text: text.allWorking };
}

// ---------- versões e relatório ----------
export interface Environment {
  millennium: string;
  steam: string;
  os: string;
}

let environment: Promise<Environment> | undefined;

/** Versões do Millennium e da Steam. Lido uma vez; nunca rejeita. */
export function loadEnvironment(): Promise<Environment> {
  return (environment ??= readEnvironment());
}

async function readEnvironment(): Promise<Environment> {
  const w = window as any; // eslint-disable-line @typescript-eslint/no-explicit-any
  const versionText = (v: unknown) => (typeof v === 'string' || typeof v === 'number') && String(v) ? String(v) : undefined;
  let millennium = text.unknownMillennium;
  try {
    // O mesmo número que o Millennium mostra em Configurações → Sobre.
    const core = versionText(w.PLUGIN_LIST?.core?.version);
    const api = versionText(w.MILLENNIUM_FRONTEND_LIB_VERSION);
    millennium = core && api ? `${core} (API ${api})` : core ?? (api ? `API ${api}` : millennium);
  } catch {
    /* fica desconhecido */
  }
  let steam = text.unknownSteam;
  let os = text.unknownOs;
  try {
    const timeout = new Promise<undefined>((resolve) => setTimeout(() => resolve(undefined), 3000));
    const info = await Promise.race([w.SteamClient?.System?.GetSystemInfo?.(), timeout]);
    const build = versionText(info?.nSteamVersion);
    const date = versionText(info?.sSteamBuildDate);
    if (build) steam = date ? `${build} (${date})` : build;
    os = versionText(info?.sOSName) ?? os;
  } catch {
    /* fica desconhecida */
  }
  return { millennium, steam, os };
}

/** Texto para colar num bug. Não inclui a lista de jogos nem os nomes das coleções.
 *  Linhas com "!" funcionam só em parte ou não funcionam. */
export function buildReport(checks: readonly Check[], env: Environment, now = new Date()): string {
  const flag = (c: Check) => (c.tone === 'warn' || c.tone === 'error' ? '! ' : '  ');
  return [
    `Save State for Steam ${PLUGIN_VERSION}`,
    `Millennium ${env.millennium}`,
    `Steam ${env.steam} · ${env.os}`,
    text.generatedAt(now.toISOString()),
    text.summary(summarize(checks).text),
    '',
    ...checks.map((c) => `${flag(c)}${c.label}: ${c.value}${c.note ? ` (${c.note})` : ''}`),
  ].join('\n');
}

/** Copia para a área de transferência. A Steam pode negar a API nova; aí tenta o jeito antigo. */
export async function copyText(text: string, doc: Document): Promise<boolean> {
  try {
    const clipboard = doc.defaultView?.navigator.clipboard;
    if (typeof clipboard?.writeText === 'function') {
      // Sem resposta (pedido de permissão sem dono): desiste e tenta o jeito antigo.
      const timeout = new Promise<never>((_, reject) => setTimeout(() => reject(new Error('timeout')), 1500));
      await Promise.race([clipboard.writeText(text), timeout]);
      return true;
    }
  } catch {
    /* sem permissão: segue para o jeito antigo */
  }
  const previous = doc.activeElement as HTMLElement | null;
  const area = doc.createElement('textarea');
  try {
    area.value = text;
    area.setAttribute('readonly', '');
    area.style.cssText = 'position:fixed;top:0;left:0;width:1px;height:1px;opacity:0;pointer-events:none';
    doc.body.appendChild(area);
    area.select();
    return doc.execCommand('copy');
  } catch {
    return false;
  } finally {
    area.remove();
    previous?.focus?.();
  }
}
