// Save State for Steam — diagnóstico: o que a extensão conseguiu ligar nesta sessão da Steam.
//
// Os patches do backend só rodam quando a Steam desenha a parte da UI onde eles ficam. Por isso
// os componentes avisam aqui quando são chamados ("visto") e quando caem num caminho alternativo.
// Os ganchos de métodos (AddApps, BIsAppBlocked, teclado) já guardam o próprio estado.
import { getAdultFilterState, isHidingAdult } from './adult-filter';
import { getAutoHoldState, getAutoPlayState } from './auto-hold';
import { PLUGIN_VERSION } from './build-info.generated';
import { getExclusiveHookState, getStatusDefs, isExclusiveEnforced, readUserCollections } from './collections';
import { hasSteamKeyboardPause } from './steam-keyboard';

// ---------- partes da UI inseridas pelos patches ----------
export type Surface = 'rowBadge' | 'statusPicker' | 'contextMenu';
/** no-portal: menu do seletor sem portal · menu-parts: peças do menu da Steam não encontradas · render-error: Boundary pegou um erro */
export type SurfaceIssue = 'no-portal' | 'menu-parts' | 'render-error';

interface SurfaceState {
  seen: boolean;
  issue: SurfaceIssue | null;
  error?: string;
}
const surfaces: Record<Surface, SurfaceState> = {
  rowBadge: { seen: false, issue: null },
  statusPicker: { seen: false, issue: null },
  contextMenu: { seen: false, issue: null },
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

/** Uma dica só para tudo que está em "Aguardando" (em vez de repetir em cada linha). */
export const WAITING_TIP =
  'Abra a Biblioteca, a página de um jogo e o menu do botão direito para concluir a checagem.';

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
const list = (names: readonly string[]) =>
  names.length <= 1 ? names.join('') : `${names.slice(0, -1).join(', ')} e ${names[names.length - 1]}`;

const LABELS = {
  collections: 'Coleções',
  rowBadge: 'Selo na lista',
  statusPicker: 'Seletor do jogo',
  contextMenu: 'Menu Status',
  exclusive: 'Exclusivo ao arrastar',
  autoPlay: 'Mover ao abrir',
  autoHold: 'Pausa automática',
  adult: 'Filtro adulto',
  keyboard: 'Teclado no seletor',
} as const;

const SURFACE_ISSUES: Record<Surface, Partial<Record<SurfaceIssue, Pick<Check, 'tone' | 'value' | 'hint'>>>> = {
  rowBadge: {},
  statusPicker: {
    'no-portal': { tone: 'warn', value: 'Parcial', hint: 'O menu do seletor pode ficar cortado pela barra do Jogar.' },
  },
  contextMenu: {
    'menu-parts': { tone: 'error', value: 'Indisponível', hint: 'A Steam mostra “Adicionar a” e “Remover de” no lugar do menu Status.' },
  },
};

function surfaceCheck(id: Surface): Check {
  const label = LABELS[id];
  const s = surfaces[id];
  if (s.issue === 'render-error') {
    return {
      id, label, tone: 'error', value: 'Com erro',
      hint: 'Deu erro e esta parte foi desligada até você reiniciar a Steam. O resto continua normal.',
      note: s.error,
    };
  }
  if (s.issue) {
    const issue = SURFACE_ISSUES[id][s.issue];
    if (issue) return { id, label, ...issue, note: s.issue };
  }
  if (s.seen) return { id, label, tone: 'ok', value: 'Ativo' };
  return { id, label, tone: 'waiting', value: 'Aguardando', note: 'não visto nesta sessão' };
}

function collectionsCheck(): Check {
  const label = LABELS.collections;
  if (!readUserCollections()) return { id: 'collections', label, tone: 'waiting', value: 'Carregando' };
  const n = getStatusDefs().length;
  if (n === 0) {
    return {
      id: 'collections', label, tone: 'warn', value: 'Nenhum status',
      hint: 'Nenhuma coleção conta como status. Ligue alguma em Coleções de status, acima.',
    };
  }
  return { id: 'collections', label, tone: 'ok', value: 'Carregadas', note: plural(n, 'coleção de status', 'coleções de status') };
}

function exclusiveCheck(): Check {
  const label = LABELS.exclusive;
  const { state, locked } = getExclusiveHookState();
  if (state === 'pending') return { id: 'exclusive', label, tone: 'waiting', value: 'Carregando' };
  if (state === 'failed') {
    return {
      id: 'exclusive', label, tone: 'error', value: 'Indisponível',
      hint: 'Arrastar para uma coleção de status não tira o jogo das outras. O seletor e o menu Status continuam certos.',
    };
  }
  if (!isExclusiveEnforced()) return { id: 'exclusive', label, tone: 'off', value: 'Desligado' };
  if (locked.length) {
    return {
      id: 'exclusive', label, tone: 'warn', value: 'Parcial',
      hint: `Ao arrastar para ${list(locked)}, o jogo ainda não sai dos outros status. Reinicie a Steam para corrigir.`,
      note: plural(locked.length, 'coleção travada', 'coleções travadas'),
    };
  }
  return { id: 'exclusive', label, tone: 'ok', value: 'Ativo' };
}

function autoPlayCheck(): Check {
  const id = 'autoPlay';
  const label = LABELS.autoPlay;
  const { state, moved, error } = getAutoPlayState();
  // Sem nomes de coleção: o relatório não leva nada que identifique a biblioteca.
  const note = state === 'off' ? undefined : `nesta sessão: ${plural(moved, 'movido', 'movidos')}`;
  switch (state) {
    case 'off':
      return { id, label, tone: 'off', value: 'Desligado' };
    case 'waiting':
      return { id, label, tone: 'waiting', value: 'Carregando', note };
    case 'missing':
      return { id, label, tone: 'warn', value: 'Coleção ausente', hint: 'Precisa de PLAYING como status para funcionar.', note };
    case 'no-data':
      return { id, label, tone: 'warn', value: 'Sem dados', hint: 'A Steam não informou quando os jogos foram abertos, então nada é movido.', note };
    case 'failed':
      return { id, label, tone: 'error', value: 'Com erro', hint: 'Deu erro na última checagem. Ela tenta de novo a cada minuto.', note: error };
    default:
      return { id, label, tone: 'ok', value: 'Ativo', note };
  }
}

function autoHoldCheck(): Check {
  const id = 'autoHold';
  const label = LABELS.autoHold;
  const { state, days, moved, error } = getAutoHoldState();
  const note = days ? `${days} dias · nesta sessão: ${plural(moved, 'pausado', 'pausados')}` : undefined;
  switch (state) {
    case 'off':
      return { id, label, tone: 'off', value: 'Desligado' };
    case 'waiting':
      return { id, label, tone: 'waiting', value: 'Carregando', note };
    case 'missing':
      return { id, label, tone: 'warn', value: 'Coleções ausentes', hint: 'Precisa de PLAYING e ON HOLD como status para funcionar.', note };
    case 'no-data':
      return { id, label, tone: 'warn', value: 'Sem dados', hint: 'A Steam não informou quando os jogos foram abertos, então nada é movido.', note };
    case 'failed':
      return { id, label, tone: 'error', value: 'Com erro', hint: 'Deu erro na última checagem. Ela tenta de novo a cada minuto.', note: error };
    default:
      return { id, label, tone: 'ok', value: 'Ativo', note };
  }
}

function adultCheck(): Check {
  const label = LABELS.adult;
  const state = getAdultFilterState();
  if (state === 'pending') return { id: 'adult', label, tone: 'waiting', value: 'Carregando' };
  if (state === 'failed') return { id: 'adult', label, tone: 'error', value: 'Indisponível', hint: 'Esta versão da Steam não deixou ligar o filtro.' };
  return isHidingAdult() ? { id: 'adult', label, tone: 'ok', value: 'Ativo' } : { id: 'adult', label, tone: 'off', value: 'Desligado' };
}

function keyboardCheck(): Check {
  const label = LABELS.keyboard;
  if (hasSteamKeyboardPause()) return { id: 'keyboard', label, tone: 'ok', value: 'Ativo' };
  return { id: 'keyboard', label, tone: 'warn', value: 'Parcial', hint: 'A Steam também reage às setas e ao Enter enquanto o seletor está aberto.' };
}

/** Nada aqui pode lançar erro: o painel de configurações depende disso. */
export function getChecks(): Check[] {
  const safe = (id: keyof typeof LABELS, run: () => Check): Check => {
    try {
      return run();
    } catch (e) {
      return { id, label: LABELS[id], tone: 'error', value: 'Com erro', hint: 'Não deu para checar.', note: errorText(e) };
    }
  };
  return [
    safe('collections', collectionsCheck),
    ...(['rowBadge', 'statusPicker', 'contextMenu'] as const).map((id) => safe(id, () => surfaceCheck(id))),
    safe('exclusive', exclusiveCheck),
    safe('autoPlay', autoPlayCheck),
    safe('autoHold', autoHoldCheck),
    safe('adult', adultCheck),
    safe('keyboard', keyboardCheck),
  ];
}

export function summarize(checks: readonly Check[]): { tone: Tone; text: string } {
  const problems = checks.filter((c) => c.tone === 'warn' || c.tone === 'error');
  if (problems.length) {
    return {
      tone: problems.some((c) => c.tone === 'error') ? 'error' : 'warn',
      text: problems.length === 1 ? '1 item precisa de atenção' : `${problems.length} itens precisam de atenção`,
    };
  }
  if (checks.some((c) => c.tone === 'waiting')) return { tone: 'waiting', text: 'Nada de errado até agora' };
  return { tone: 'ok', text: 'Tudo funcionando' };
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
  const text = (v: unknown) => (typeof v === 'string' || typeof v === 'number') && String(v) ? String(v) : undefined;
  let millennium = 'desconhecido';
  try {
    // O mesmo número que o Millennium mostra em Configurações → Sobre.
    const core = text(w.PLUGIN_LIST?.core?.version);
    const api = text(w.MILLENNIUM_FRONTEND_LIB_VERSION);
    millennium = core && api ? `${core} (API ${api})` : core ?? (api ? `API ${api}` : millennium);
  } catch {
    /* fica desconhecido */
  }
  let steam = 'desconhecida';
  let os = 'sistema desconhecido';
  try {
    const timeout = new Promise<undefined>((resolve) => setTimeout(() => resolve(undefined), 3000));
    const info = await Promise.race([w.SteamClient?.System?.GetSystemInfo?.(), timeout]);
    const build = text(info?.nSteamVersion);
    const date = text(info?.sSteamBuildDate);
    if (build) steam = date ? `${build} (${date})` : build;
    os = text(info?.sOSName) ?? os;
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
    `Gerado em ${now.toISOString()}`,
    `Resumo: ${summarize(checks).text}`,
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
