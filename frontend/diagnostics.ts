// Save State for Steam — diagnóstico: o que a extensão conseguiu ligar nesta sessão da Steam.
//
// Os patches do backend só rodam quando a Steam desenha a parte da UI onde eles ficam. Por isso
// os componentes avisam aqui quando são chamados ("visto") e quando caem num caminho alternativo.
// Os ganchos de métodos (BIsAppBlocked, UpdatePrivateApps) já guardam o próprio estado.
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
import { PLUGIN_VERSION } from './build-info.generated';
import { readIgnored } from './collections';
import { strings } from './localization';
import { getPatchScan, missingPatchesFor, subscribePatchScan } from './patch-check';
import { getHiddenState } from './steam-hidden';

const { common, diagnostics: text, labels } = strings;

// ---------- partes da UI inseridas pelos patches ----------
export type Surface = 'panicButton' | 'hotkey' | 'notifications';
/** notification-lookup: a Steam não disse o conteúdo de uma promoção · render-error: Boundary pegou um erro */
export type SurfaceIssue = 'render-error' | 'notification-lookup';

interface SurfaceState {
  seen: boolean;
  issue: SurfaceIssue | null;
  error?: string;
}
const surfaces: Record<Surface, SurfaceState> = {
  panicButton: { seen: false, issue: null },
  hotkey: { seen: false, issue: null },
  notifications: { seen: false, issue: null },
};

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

function adultCheck(): Check {
  const label = labels.adult;
  const state = getAdultFilterState();
  if (state === 'pending') return { id: 'adult', label, tone: 'waiting', value: text.loading };
  if (state === 'failed') return { id: 'adult', label, tone: 'warn', value: text.partial, hint: text.adultUnavailable };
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
  if (!canReadPrivate()) return { id, label, tone: 'error', value: text.unavailable, hint: text.privateUnavailable, note: 'no-private-set' };
  const note = `private=${getPrivateGames().length}`;
  if (getPrivateHookState() === 'failed') {
    return { id, label, tone: 'warn', value: text.partial, hint: text.privateLive, note: `${note} no-update-hook` };
  }
  return { id, label, tone: 'ok', value: text.active, note };
}

// A coleção Ocultos da conta. Nada aqui leva nomes de jogos.
function hiddenCheck(): Check {
  const id = 'hidden';
  const label = labels.hidden;
  const state = getHiddenState();
  if (state === 'stuck') return { id, label, tone: 'error', value: text.failed, hint: text.hiddenStuck, note: state };
  if (!isHidingAdult()) return { id, label, tone: 'off', value: common.off };
  if (state === 'failed') return { id, label, tone: 'error', value: text.failed, hint: text.hiddenFailed, note: state };
  if (state === 'waiting') return { id, label, tone: 'waiting', value: text.loadingSurface, hint: text.hiddenWaiting };
  return { id, label, tone: 'ok', value: text.active };
}

function ignoredCheck(): Check {
  const id = 'ignored';
  const label = labels.ignored;
  const ignored = readIgnored();
  if (ignored === undefined) return { id, label, tone: 'waiting', value: text.loading };
  return ignored ? { id, label, tone: 'ok', value: common.gameCount(ignored.size) } : { id, label, tone: 'off', value: text.ignoredNone };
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
    ...(['panicButton', 'hotkey'] as const).map((id) => safe(id, () => surfaceCheck(id))),
    safe('adult', adultCheck),
    safe('private', privateCheck),
    safe('hidden', hiddenCheck),
    safe('ignored', ignoredCheck),
    safe('notifications', () => surfaceCheck('notifications')),
    safe('store', storeCheck),
    safe('hideOnStart', hideOnStartCheck),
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
