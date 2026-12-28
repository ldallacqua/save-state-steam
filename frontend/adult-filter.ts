// Esconder jogos privados — um botão nas configurações do plugin e o botão de pânico da lista de jogos.
//
// Quais jogos: os adultos (os que a própria Steam marca com conteúdo sexual; regra em
// shared/adult-content.ts, a mesma da Loja), os que o usuário marcou como privados na Steam
// (Gerenciar → Marcar como privado) e os privados no Save State (frontend/private-sync.ts). Um jogo que
// a pessoa tornou público no Save State fica à mostra, adulto ou não.
// Os privados só somem da Biblioteca: são jogos da conta, e a Loja não tem como saber quais são.
//
// Com a conta do Save State, esconder ou mostrar vale em todos os lugares: chooseHide é a escolha da
// pessoa, que vai para a conta; setHideAdult é o que a conta manda, e não volta para ela.
//
// Como somem: toda lista da biblioteca (coleções, Página inicial, recentes, coleções dinâmicas)
// pergunta ao jogo `BIsAppBlocked()`, que é o filtro do Modo Família. Com o botão ligado, a nossa
// versão responde "bloqueado" para os jogos adultos. Nada é gravado: coleções e Ocultos continuam
// iguais, nada vai para a nuvem e vale só neste PC. Com "Esconder em outros aparelhos", os mesmos
// jogos também entram na coleção Ocultos da conta (frontend/steam-hidden.ts).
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
import { readPreference, readRawPreference, writePreference } from './preferences';
import { setArchived, startSteamHidden, syncSteamHidden } from './steam-hidden';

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
/** Quem escondeu foi "Esconder ao abrir a Steam": vale só neste PC, e a conta não fica sabendo. */
let byStart = hide && readPreference('hidden-by-start', false);
/** Os privados no Save State, quando este PC os sincroniza. */
let savedPrivate: ReadonlySet<number> = new Set();
/** Os que a Steam esconderia, e que a pessoa tornou públicos no Save State. */
let savedPublic: ReadonlySet<number> = new Set();
/** Quem usava uma versão em que os privados da Steam eram uma opção à parte, desligada: agora entram. */
let privateIncluded = false;
try {
  privateIncluded = readRawPreference('hide-adult') !== null && !readPreference('hide-private', false);
} catch {
  /* a Steam pode negar o armazenamento ao abrir */
}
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

const isFilteredHere = (ov: Overview | null | undefined) => isAdult(ov) || isPrivate(ov);

/** O que o filtro esconde: os adultos e os privados, na Steam ou no Save State. */
export function isFiltered(ov: Overview | null | undefined): boolean {
  if (!ov) return false;
  return savedPrivate.has(ov.appid) || (!savedPublic.has(ov.appid) && isFilteredHere(ov));
}

export const isHidingAdult = () => hide;
/** Escondidos por escolha da pessoa ou da conta, e não só por esta Steam ter aberto assim. */
export const isHidingShared = () => hide && !byStart;
/** false = não deu para ligar o filtro nesta versão da Steam. */
export const isAdultFilterAvailable = () => state !== 'failed';
/** A Steam carregou os jogos e não diz quais são privados. */
export const isPrivateUnknown = () => state === 'ok' && !canReadPrivate();
/** Para dizer uma vez que os privados da Steam agora entram. */
export const arePrivateNewlyIncluded = () => privateIncluded && getPrivateGames().length > 0;
/** Dito: não aparece de novo. */
export function settlePrivateIncluded() {
  if (readPreference('hide-private', false)) return;
  privateIncluded = false;
  writePreference('hide-private', true);
}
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

/** Os jogos que o filtro inclui, em ordem alfabética, e por quê (para a lista nas configurações). */
export const getCoveredGames = () =>
  libraryGames(isFiltered).map((game) => ({ ...game, adult: isAdult(appStore()?.GetAppOverviewByAppID?.(game.appid)) }));

/** Jogos marcados como privados na Steam, em ordem alfabética (adultos ou não). */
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
 * Esconde na hora, porque a conta pediu, e, se a página aberta for de um dos jogos, volta para a Página
 * inicial da Biblioteca. Devolve true quando pediu para sair da página.
 */
export function hideAdultNow(navigate: (path: string) => void): boolean {
  setHideAdult(true);
  return leaveFilteredPage(navigate);
}

/** Sai da página de um jogo que o filtro esconde, se for a que está aberta. */
export function leaveFilteredPage(navigate: (path: string) => void): boolean {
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

/** Os jogos que o filtro esconde, ou esconderia, se estivesse ligado. null: ainda não dá para saber. */
export function getFilteredApps(): number[] | null {
  if (state !== 'ok') return null;
  return libraryGames(isFiltered).map((game) => game.appid);
}

/** Os marcados como privados na Steam. */
export const getSteamPrivateApps = (): number[] => (state === 'ok' ? getPrivateGames().map((game) => game.appid) : []);

/** O filtro esconde este jogo, ou esconderia, se estivesse ligado? */
export const isFilteredApp = (appid: number): boolean => isFiltered(appStore()?.GetAppOverviewByAppID?.(appid));

/** Quantos destes jogos da Biblioteca só somem por estarem nesta lista. */
export const countHiddenBy = (apps: ReadonlySet<number>): number =>
  libraryGames((ov) => apps.has(ov.appid) && !isFilteredHere(ov)).length;

/** O que "Esconder em outros aparelhos" deve ocultar na Steam agora (contrato em steam-hidden.ts). */
function wantedInSteam(): Overview[] | null | undefined {
  // Esconder ao abrir vale só neste PC, e Ocultos é da conta inteira.
  if (!hide || byStart) return null;
  if (state !== 'ok') return undefined;
  return (appStore()?.allApps ?? []).filter((ov) => ov && ov.visible_in_game_list !== false && isFiltered(ov));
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
    startSteamHidden(wantedInSteam);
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
  const shownAgain = startSteamHidden(wantedInSteam);
  if (!ok) {
    console.warn('[save-state-steam] não deu para ligar o filtro de jogos adultos nesta versão da Steam');
  } else {
    console.log('[save-state-steam] filtro de jogos adultos pronto' + (hide ? ' (escondendo)' : ''));
    if (hide || shownAgain) refreshLibrary();
  }
  notify();
}

const readPrivateSet = (): ReadonlySet<number> => {
  try {
    return new Set(appStore()?.m_setPrivateApps ?? []);
  } catch {
    return new Set();
  }
};

type PrivateMarks = (marked: number[], unmarked: number[]) => void;
const marksListeners = new Set<PrivateMarks>();
/** Jogos que a pessoa acabou de marcar ou desmarcar como privados na Steam. */
export const onPrivateMarks = (listener: PrivateMarks): void => {
  marksListeners.add(listener);
};

/** Sem a lista anterior, a que chega nos primeiros segundos é a da conta sendo carregada. */
const LOADING_FOR = 60_000;
let privateLoadedAt = Infinity;

/** A Steam troca a lista inteira. Carregar ou esvaziar a lista não é a pessoa marcando nada. */
function tellPrivateMarks(before: ReadonlySet<number>, after: ReadonlySet<number>) {
  const marked = [...after].filter((id) => !before.has(id));
  const unmarked = [...before].filter((id) => !after.has(id));
  const loading = !before.size && (marked.length > 1 || Date.now() < privateLoadedAt);
  const emptied = !after.size && unmarked.length > 1;
  privateLoadedAt = 0;
  if (loading || emptied || !(marked.length + unmarked.length)) return;
  // Um adulto continua escondido, desmarcado ou não.
  const back = unmarked.filter((id) => !isAdult(appStore()?.GetAppOverviewByAppID?.(id)));
  marksListeners.forEach((listener) => listener(marked, back));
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
      function (this: AppStore, ...args: unknown[]): unknown {
        const before = readPrivateSet();
        const result = fn.apply(bindTo ?? this, args);
        tellPrivateMarks(before, readPrivateSet());
        notify(); // a lista nas configurações
        if (hide && state === 'ok') {
          syncSteamHidden(true);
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
  privateLoadedAt = readPrivateSet().size ? 0 : Date.now() + LOADING_FOR;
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
/** Gravações em andamento: o aviso de uma delas pode trazer um valor que já mudou. */
let sharing = 0;

/** Leva o valor para a configuração do plugin, onde as páginas da loja leem. */
function shareHide() {
  shareGen++;
  sharing++;
  const done = () => {
    shareGen++;
    sharing--;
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

function setByStart(v: boolean) {
  byStart = v;
  writePreference('hidden-by-start', v);
}

const choiceListeners = new Set<(hiding: boolean) => void>();
/** A pessoa escolheu esconder ou mostrar, aqui ou na Loja. */
export const onHideChosen = (listener: (hiding: boolean) => void): void => {
  choiceListeners.add(listener);
};

/** A escolha da pessoa: vale aqui na hora e, com a conta, em todos os lugares. */
export function chooseHide(v: boolean) {
  setHideAdult(v);
  choiceListeners.forEach((listener) => listener(v));
}

/** A conta mostrou os jogos com a Steam fechada, e esta abriu escondendo: daqui em diante é só deste PC. */
export function keepHiddenByStart() {
  if (!hide || byStart) return;
  setByStart(true);
  syncSteamHidden();
  if (state === 'ok') refreshLibrary(true);
  notify();
}

/** start: só este PC, por ter aberto assim. */
export function setHideAdult(v: boolean, start = false) {
  hide = v;
  setByStart(v && start);
  writePreference('hide-adult', v);
  shareHide();
  install();
  syncSteamHidden(); // antes de recalcular: ao mostrar, os jogos já saíram de Ocultos
  if (state === 'ok') refreshLibrary();
  notify();
}

const sameApps = (a: ReadonlySet<number>, b: ReadonlySet<number>) => a.size === b.size && [...a].every((app) => b.has(app));

/** Os privados no Save State mudaram, ou os que a pessoa tornou públicos lá. */
export function setSavedPrivate(apps: ReadonlySet<number>, shown: ReadonlySet<number>) {
  if (sameApps(apps, savedPrivate) && sameApps(shown, savedPublic)) return;
  savedPrivate = new Set(apps);
  savedPublic = new Set(shown);
  syncSteamHidden(true);
  if (hide && state === 'ok') refreshLibrary(true);
  notify();
}

/** Os arquivados no Save State: ficam em Ocultos na Steam, com o filtro ligado ou não. */
export function setSavedArchived(apps: ReadonlySet<number> | null, owner: string) {
  if (setArchived(apps, owner) && state === 'ok') refreshLibrary(true);
  notify();
}

/** As anotações de Ocultos mudaram com as da conta: sai de lá o que não devia mais estar. */
export function settleSteamHidden() {
  if (syncSteamHidden(true) && state === 'ok') refreshLibrary(true);
  notify();
}

/** Valor lido da configuração do plugin. Gravar o mesmo valor de volta não muda nada: não há eco. */
function takeSharedHide(value: unknown) {
  if (typeof value !== 'boolean' || value === hide) return;
  console.log('[save-state-steam] jogos adultos ' + (value ? 'escondidos' : 'à mostra') + ' pela configuração do plugin');
  if (!value) return chooseHide(false); // o atalho na Loja
  // Só o backend liga daqui, ao abrir a Steam.
  setHideAdult(true, true);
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
      if (key === HIDE_ADULT_CONFIG_KEY && !sharing) takeSharedHide(value);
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
  if (!privateIncluded) settlePrivateIncluded();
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
      setByStart(true);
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
