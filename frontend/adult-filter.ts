// Esconder jogos adultos — um botão nas configurações do plugin e o botão de pânico da lista de jogos.
//
// Quais jogos: os que a própria Steam marca com conteúdo sexual (regra em shared/adult-content.ts,
// a mesma da Loja). Com "Esconder também os privados", também os que o usuário marcou como privados na
// Steam (Gerenciar → Marcar como privado): o jeito de esconder um jogo +18 que a Steam não marca.
// Os privados só somem da Biblioteca: são jogos da conta, e a Loja não tem como saber quais são.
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
const PRIVATE_PATCHED = '__saveStatePrivatePatched';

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
  /** CAppStore do sp.js: jogos marcados como privados (observável, trocado a cada mudança). */
  BIsAppPrivate?(appid: number): boolean;
  m_setPrivateApps?: Set<number>;
  UpdatePrivateApps?(apps: Set<number>): void;
}

let hide = readPreference('hide-adult', false);
let hidePrivate = readPreference('hide-private', false);
let hideOnStart = readPreference('hide-on-start', false);
let state: 'pending' | 'ok' | 'failed' = 'pending';
/** Gancho em UpdatePrivateApps: marcar ou desmarcar um jogo como privado atualiza as listas na hora. */
let privateHook: 'pending' | 'ok' | 'failed' = 'pending';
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

/** A Steam diz quais jogos são privados? (BIsAppPrivate chegou na Steam em 2024) */
export function canReadPrivate(): boolean {
  try {
    const store = appStore();
    return typeof store?.BIsAppPrivate === 'function' || typeof store?.m_setPrivateApps?.has === 'function';
  } catch {
    return false;
  }
}

export function isPrivate(ov: Overview | null | undefined): boolean {
  if (!ov) return false;
  try {
    const store = appStore();
    if (typeof store?.BIsAppPrivate === 'function') return !!store.BIsAppPrivate(ov.appid);
    return !!store?.m_setPrivateApps?.has?.(ov.appid);
  } catch {
    return false;
  }
}

/** O que o filtro esconde: os jogos adultos e, com a opção ligada, os privados. */
export function isFiltered(ov: Overview | null | undefined): boolean {
  return isAdult(ov) || (hidePrivate && isPrivate(ov));
}

export const isHidingAdult = () => hide;
export const isHidingPrivate = () => hidePrivate;
/** false = não deu para ligar o filtro nesta versão da Steam. */
export const isAdultFilterAvailable = () => state !== 'failed';
/** false = o filtro não liga, ou a Steam não diz quais jogos são privados. */
export const isPrivateFilterAvailable = () => state === 'pending' || (state === 'ok' && canReadPrivate());
/** Para o diagnóstico: estado do gancho em BIsAppBlocked. */
export const getAdultFilterState = () => state;
/** Para o diagnóstico: estado do gancho em UpdatePrivateApps. */
export const getPrivateHookState = () => privateHook;

function libraryGames(match: (ov: Overview) => boolean): { appid: number; name: string }[] {
  let apps: Overview[] = [];
  try {
    apps = appStore()?.allApps ?? [];
  } catch {
    return [];
  }
  return apps
    .filter((ov) => ov && ov.visible_in_game_list !== false && match(ov))
    .map((ov) => ({ appid: ov.appid, name: ov.display_name || `App ${ov.appid}` }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** Jogos adultos da biblioteca, em ordem alfabética (para a lista nas configurações). */
export const getAdultGames = () => libraryGames(isAdult);

/** Jogos marcados como privados, em ordem alfabética (adultos ou não). */
export const getPrivateGames = () => libraryGames(isPrivate);

/** Há algum jogo para esconder? Para o botão de pânico aparecer só quando faz sentido. */
export function hasAdultGames(): boolean {
  try {
    return (appStore()?.allApps ?? []).some((ov) => ov && ov.visible_in_game_list !== false && isFiltered(ov));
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
 * Botão de pânico: esconde os jogos adultos (e os privados, se incluídos) na hora e, se a página
 * aberta for de um deles, volta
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
  if (!isFiltered(ov)) return false;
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
        if (hide && isFiltered(self)) return true;
        return fn.apply(self, args);
      },
    );
  if (owner) owner[PATCHED] = true;
  state = ok ? 'ok' : 'failed';
  if (ok) installPrivateHook();
  if (!ok) {
    console.warn('[save-state-steam] não deu para ligar o filtro de jogos adultos nesta versão da Steam');
  } else {
    console.log('[save-state-steam] filtro de jogos adultos pronto' + (hide ? ' (escondendo)' : ''));
    if (hide) refreshLibrary();
  }
  notify();
}

/**
 * Quando um jogo é marcado ou desmarcado como privado (aqui ou em outro PC), a Steam troca o conjunto
 * de privados e avisa só os jogos que mudaram. Com os privados escondidos, as listas e os totais do
 * cabeçalho precisam ser recalculados, como ao ligar o filtro.
 */
function installPrivateHook() {
  if (privateHook !== 'pending') return;
  let owner: any;
  try {
    const store = appStore();
    owner = store && findOwner(store, 'UpdatePrivateApps');
  } catch {
    owner = null;
  }
  if (owner?.[PRIVATE_PATCHED]) {
    privateHook = 'ok';
    return;
  }
  const ok =
    !!owner &&
    hookMethod(owner, 'UpdatePrivateApps', (fn, bindTo) =>
      function (this: AppStore, ...args: unknown[]) {
        const result = fn.apply(bindTo ?? this, args);
        notify(); // a lista de privados nas configurações
        if (hide && hidePrivate && state === 'ok') {
          try {
            refreshLibrary(true); // marcar esconde, desmarcar mostra
          } catch (e) {
            console.error('[save-state-steam] não consegui atualizar a biblioteca depois de mudar os privados', e);
          }
        }
        return result;
      },
    );
  if (owner) owner[PRIVATE_PATCHED] = true;
  privateHook = ok ? 'ok' : 'failed';
  if (!ok) console.warn('[save-state-steam] marcar um jogo como privado só esconde depois de ligar o filtro de novo');
}

/**
 * Faz a Steam recalcular as listas da biblioteca, sem mudar nenhum dado.
 * showAgain: algum jogo pode voltar a aparecer (o padrão é "ao mostrar os jogos").
 */
function refreshLibrary(showAgain = !hide) {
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
    const swap = (c: any) => {
      if (c?.m_setApps && typeof c.m_setApps[Symbol.iterator] === 'function') c.m_setApps = new Set(c.m_setApps);
    };
    if (hide) swap(hidden);
    if (showAgain) {
      // Uma coleção inteiramente bloqueada deixa de depender de Ocultos. Quando algum jogo pode
      // voltar a aparecer (mostrar tudo, desligar os privados, desmarcar um privado), invalida
      // também as listas dessas coleções.
      for (const c of collections) if (!hide || c !== hidden) swap(c);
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

/** Incluir os jogos privados no filtro. Só vale na Biblioteca, então não vai para a Loja. */
export function setHidePrivate(v: boolean) {
  hidePrivate = v;
  writePreference('hide-private', v);
  if (hide && state === 'ok') refreshLibrary(!v);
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
