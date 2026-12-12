// Esconder jogos adultos — um botão nas configurações do plugin e o botão de pânico da lista de jogos.
//
// Quais jogos: os que a própria Steam marca com conteúdo sexual (regra em shared/adult-content.ts,
// a mesma da Loja).
//
// Como somem: toda lista da biblioteca (coleções, Página inicial, recentes, coleções dinâmicas)
// pergunta ao jogo `BIsAppBlocked()`, que é o filtro do Modo Família. Com o botão ligado, a nossa
// versão responde "bloqueado" para os jogos adultos. Nada é gravado: coleções e Ocultos continuam
// iguais, nada vai para a nuvem e vale só neste PC.
//
// Para as listas reagirem na hora: toda lista "visível" da Steam consulta a coleção Ocultos para
// cada jogo. Trocar o conjunto dela por uma cópia igual faz a Steam recalcular as listas.
//
// A Loja (webkit/index.ts) roda nas páginas dela, que não enxergam as preferências
// daqui: o valor também vai para a configuração do plugin no Millennium, que a loja lê. O caminho
// de volta é o atalho Ctrl+Shift+A apertado na Loja: ela grava "mostrar" ali, e watchSharedHide aplica.
import { pluginConfig, subscribePluginConfig } from 'millennium';
import {
  ADULT_DESCRIPTORS,
  HIDDEN_ON_START_AT_CONFIG_KEY,
  HIDE_ADULT_CONFIG_KEY,
  HIDE_ON_START_CONFIG_KEY,
} from '../shared/adult-content';
import { notify } from './collections';
import { findOwner, hookMethod } from './method-hook';
import { readPreference, writePreference } from './preferences';

const PATCHED = '__saveStateAdultPatched';

interface Overview {
  appid: number;
  display_name?: string;
  visible_in_game_list?: boolean;
  content_descriptors?: number[];
  BHasContentDescriptor?(id: number): boolean;
  BIsAppBlocked?(): boolean;
}
interface AppStore {
  allApps?: Overview[];
  GetAppOverviewByAppID?(appid: number): Overview | null | undefined;
}

let hide = readPreference('hide-adult', false);
let hideOnStart = readPreference('hide-on-start', false);
let state: 'pending' | 'ok' | 'failed' = 'pending';
let timer: ReturnType<typeof setInterval> | undefined;

const appStore = (): AppStore | undefined => (window as any).appStore;

export function isAdult(ov: Overview | null | undefined): boolean {
  if (!ov) return false;
  try {
    if (typeof ov.BHasContentDescriptor === 'function') {
      return ADULT_DESCRIPTORS.some((d) => ov.BHasContentDescriptor!(d));
    }
    const cd = ov.content_descriptors;
    return Array.isArray(cd) && cd.some((d) => ADULT_DESCRIPTORS.includes(d));
  } catch {
    return false;
  }
}

export const isHidingAdult = () => hide;
/** false = não deu para ligar o filtro nesta versão da Steam. */
export const isAdultFilterAvailable = () => state !== 'failed';
/** Para o diagnóstico: estado do gancho em BIsAppBlocked. */
export const getAdultFilterState = () => state;

/** Jogos adultos da biblioteca, em ordem alfabética (para a lista nas configurações). */
export function getAdultGames(): { appid: number; name: string }[] {
  let apps: Overview[] = [];
  try {
    apps = appStore()?.allApps ?? [];
  } catch {
    return [];
  }
  return apps
    .filter((ov) => ov && ov.visible_in_game_list !== false && isAdult(ov))
    .map((ov) => ({ appid: ov.appid, name: ov.display_name || `App ${ov.appid}` }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** Há algum jogo adulto na biblioteca? Para o botão de pânico aparecer só quando faz sentido. */
export function hasAdultGames(): boolean {
  try {
    return (appStore()?.allApps ?? []).some((ov) => ov && ov.visible_in_game_list !== false && isAdult(ov));
  } catch {
    return false;
  }
}

/** Rota da janela principal da Steam ("/library/app/570", por exemplo). */
function currentPath(): string {
  try {
    return String((window as any).MainWindowBrowserManager?.m_lastLocation?.pathname ?? '');
  } catch {
    return '';
  }
}

/**
 * Botão de pânico: esconde os jogos adultos na hora e, se a página aberta for de um deles, volta
 * para a Página inicial da Biblioteca. Mostrar de novo: pelas configurações ou por Ctrl+Shift+A.
 * Devolve true quando pediu para sair da página.
 */
export function hideAdultNow(navigate: (path: string) => void): boolean {
  setHideAdult(true);
  const appid = Number(/\/app\/(\d+)/.exec(currentPath())?.[1]);
  if (!appid) return false;
  let ov: Overview | null | undefined;
  try {
    ov = appStore()?.GetAppOverviewByAppID?.(appid);
  } catch {
    return false;
  }
  if (!isAdult(ov)) return false;
  navigate('/library/home');
  return true;
}

function install() {
  if (state !== 'pending') return;
  let sample: Overview | undefined;
  try {
    sample = appStore()?.allApps?.[0];
  } catch {
    /* ainda carregando */
  }
  if (!sample) return;

  const owner = findOwner(sample, 'BIsAppBlocked');
  if (owner?.[PATCHED]) {
    state = 'ok';
    return;
  }
  const ok =
    !!owner &&
    hookMethod(owner, 'BIsAppBlocked', (fn, bindTo) =>
      function (this: Overview, ...args: unknown[]) {
        const self = (bindTo ?? this) as Overview;
        if (hide && isAdult(self)) return true;
        return fn.apply(self, args);
      },
    );
  if (owner) owner[PATCHED] = true;
  state = ok ? 'ok' : 'failed';
  if (!ok) {
    console.warn('[save-state-steam] não deu para ligar o filtro de jogos adultos nesta versão da Steam');
  } else {
    console.log('[save-state-steam] filtro de jogos adultos pronto' + (hide ? ' (escondendo)' : ''));
    if (hide) refreshLibrary();
  }
  notify();
}

/** Faz a Steam recalcular as listas da biblioteca, sem mudar nenhum dado. */
function refreshLibrary() {
  const cs = (window as any).collectionStore;
  if (!cs) return;
  const collections = reachableCollections(cs);
  // 1º limpa os totais que a Steam guarda em cache por coleção. Tem que ser antes: a troca abaixo
  // recalcula as listas na hora, e o cabeçalho leria o total velho ("42/46").
  for (const c of collections) {
    try {
      c.ClearAppCounts?.();
    } catch {
      /* ignora */
    }
  }
  try {
    const hidden = cs.collectionsFromStorage?.get?.('hidden') ?? cs.GetCollection?.('hidden');
    if (hide && hidden?.m_setApps && typeof hidden.m_setApps[Symbol.iterator] === 'function') {
      hidden.m_setApps = new Set(hidden.m_setApps);
    } else {
      // Uma coleção inteiramente bloqueada deixa de depender de Ocultos.
      // Ao mostrar os jogos de novo, invalida também as listas dessas coleções.
      for (const c of collections) {
        if (c.m_setApps && typeof c.m_setApps[Symbol.iterator] === 'function') {
          c.m_setApps = new Set(c.m_setApps);
        }
      }
    }
  } catch (e) {
    console.error('[save-state-steam] não consegui atualizar a biblioteca', e);
  }
}

// Coleções que a lista lateral e a Página inicial usam (GetCollectionList do sp.js e afins).
const COLLECTION_GETTERS = [
  'userCollections',
  'uncategorizedCollection',
  'myGamesCollection',
  'allGamesCollection',
  'allAppsCollection',
  'localGamesCollection',
  'recentAppsCollection',
  'recentAppCollections',
  'appTypeCollections',
  'siteLicenseCollection',
  'sharedLibrariesCollections',
];

function reachableCollections(cs: any): any[] {
  const out = new Set<any>();
  const add = (v: any) => {
    if (!v) return;
    if (v instanceof Map) v.forEach(add);
    else if (Array.isArray(v)) v.forEach(add);
    else if (typeof v === 'object' && typeof v.id === 'string') out.add(v);
  };
  try {
    cs.collectionsFromStorage?.forEach?.(add);
  } catch {
    /* ignora */
  }
  for (const key of COLLECTION_GETTERS) {
    try {
      add(cs[key]);
    } catch {
      /* getter da Steam falhou: pula */
    }
  }
  return [...out];
}

// Muda a cada gravação daqui, no começo e no fim: uma leitura da configuração que começou antes
// da gravação terminar traria o valor velho (e o pânico podia ser desfeito por ele).
let shareGen = 0;

/** Leva o valor para a configuração do plugin, onde as páginas da loja leem. */
function shareHide() {
  shareGen++;
  const done = () => {
    shareGen++;
  };
  try {
    // O tipo do Millennium só aceita texto na forma curta, mas a configuração guarda qualquer JSON.
    // A chamada fica direta: o compilador do Millennium acrescenta o nome do plugin nela.
    void pluginConfig
      .set(HIDE_ADULT_CONFIG_KEY, hide as unknown as string)
      .catch((e: unknown) => {
        console.warn('[save-state-steam] a loja não recebeu o filtro adulto', e);
      })
      .finally(done);
  } catch (e) {
    // Millennium sem configuração de plugin: a loja fica sem o filtro.
    done();
    console.warn('[save-state-steam] a loja não recebeu o filtro adulto', e);
  }
}

export function setHideAdult(v: boolean) {
  hide = v;
  writePreference('hide-adult', v);
  shareHide();
  install();
  if (state === 'ok') refreshLibrary();
  notify();
}

/** Valor lido da configuração do plugin. Gravar o mesmo valor de volta não muda nada: não há eco. */
function takeSharedHide(value: unknown) {
  if (typeof value !== 'boolean' || value === hide) return;
  console.log('[save-state-steam] jogos adultos ' + (value ? 'escondidos' : 'à mostra') + ' pela configuração do plugin');
  setHideAdult(value);
}

let sharedTimer: ReturnType<typeof setInterval> | undefined;
const SHARED_POLL = 3000;

/**
 * Acompanha a configuração do plugin: o atalho apertado numa página da Loja grava lá que é para
 * mostrar. O aviso de mudança pode não atravessar da Loja para cá, então, enquanto os jogos estão
 * escondidos, a Biblioteca também relê o valor a cada poucos segundos (mostrados, não há o que ler:
 * a Loja só grava "mostrar").
 */
export function watchSharedHide() {
  try {
    subscribePluginConfig((key, value) => {
      if (key === HIDE_ADULT_CONFIG_KEY) takeSharedHide(value);
    });
  } catch (e) {
    console.warn('[save-state-steam] a Biblioteca não recebe o aviso do filtro gravado pela Loja', e);
  }
  if (sharedTimer) return;
  sharedTimer = setInterval(() => {
    if (!hide) return;
    const gen = shareGen;
    try {
      void pluginConfig.get(HIDE_ADULT_CONFIG_KEY).then((value) => {
        if (gen === shareGen) takeSharedHide(value);
      }, () => {});
    } catch {
      /* Millennium sem configuração de plugin: o atalho na Loja só vale na própria página */
    }
  }, SHARED_POLL);
}

// ---------- Esconder ao abrir a Steam ----------
// O backend liga hideAdult na configuração antes de qualquer página abrir (backend/main.lua). Aqui a
// Biblioteca faz o mesmo ao carregar, sem esperar os jogos: vale mesmo se o backend não conseguir.

export const isHidingOnStart = () => hideOnStart;

/** Para o diagnóstico: a opção estava ligada quando o plugin carregou, e o backend agiu nesta sessão? */
const startInfo: { onAtLoad: boolean; loadedAt: number; backendAt: number | null | undefined } = {
  onAtLoad: false,
  loadedAt: 0,
  backendAt: undefined, // undefined: ainda lendo · null: sem notícia do backend
};
export const getHideOnStartInfo = () => startInfo;

function shareHideOnStart() {
  try {
    void pluginConfig.set(HIDE_ON_START_CONFIG_KEY, hideOnStart as unknown as string).catch((e: unknown) => {
      console.warn('[save-state-steam] o backend não recebeu "esconder ao abrir"', e);
    });
  } catch (e) {
    console.warn('[save-state-steam] o backend não recebeu "esconder ao abrir"', e);
  }
}

export function setHideOnStart(v: boolean) {
  hideOnStart = v;
  writePreference('hide-on-start', v);
  shareHideOnStart();
  notify();
}

/** Chamado ao carregar o plugin, antes de tudo. Com a opção ligada, a sessão começa escondendo. */
export function applyHideOnStart() {
  startInfo.onAtLoad = hideOnStart;
  startInfo.loadedAt = Date.now();
  shareHideOnStart(); // a preferência daqui é a que vale para a próxima vez
  if (hideOnStart) {
    try {
      void pluginConfig.get(HIDDEN_ON_START_AT_CONFIG_KEY).then(
        (at: unknown) => {
          startInfo.backendAt = typeof at === 'number' ? at : null;
          notify();
        },
        () => {
          startInfo.backendAt = null;
        },
      );
    } catch {
      startInfo.backendAt = null;
    }
    if (!hide) {
      hide = true;
      writePreference('hide-adult', true);
      console.log('[save-state-steam] jogos adultos escondidos ao abrir a Steam');
    }
  }
  shareHide();
}

/** Liga o filtro assim que a Steam carregar os jogos (idempotente). */
export function startAdultFilter() {
  shareHide(); // a preferência daqui é a que vale, inclusive se a configuração do Millennium foi perdida
  if (timer || state !== 'pending') return;
  install();
  if (state !== 'pending') return;
  timer = setInterval(() => {
    try {
      install();
    } catch (e) {
      state = 'failed';
      console.error('[save-state-steam] erro no filtro de jogos adultos', e);
    }
    if (state !== 'pending') {
      clearInterval(timer);
      timer = undefined;
    }
  }, 1000);
}
