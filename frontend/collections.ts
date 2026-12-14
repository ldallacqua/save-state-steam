// Save State for Steam — leitura/escrita das coleções da Steam.
//
// Usa a API interna do cliente (window.collectionStore / window.appStore), a mesma que a
// própria Steam usa no menu "Adicionar a" e no arrastar-e-soltar. Assim a Steam cuida de
// salvar e sincronizar com a nuvem; nunca mexemos nos arquivos diretamente.

import { findOwner, hookMethod, type MakeWrapper } from './method-hook';
import { readPreference, readRawPreference, writePreference } from './preferences';

// ---------- tipos mínimos do que usamos da Steam ----------
interface AppOverview { appid: number; display_name?: string }
interface SteamCollection {
  id: string;
  displayName: string;
  apps: ReadonlySet<number> | ReadonlyMap<number, unknown>;
  bAllowsDragAndDrop: boolean;
  /** jogos visíveis (sem ocultos/licenças removidas) — é o número que a Steam mostra */
  visibleApps?: unknown[];
  AsDragDropCollection(): DragDropCollection | null;
}
interface DragDropCollection extends SteamCollection {
  AddApps(apps: AppOverview[]): void;
  RemoveApps(apps: AppOverview[]): void;
}
interface CollectionStore {
  userCollections: SteamCollection[];
  collectionsFromStorage?: ReadonlyMap<string, SteamCollection>;
  BIsSystemCollectionId?(id: string): boolean;
}
declare global {
  interface Window {
    collectionStore?: CollectionStore;
  }
}

// ---------- definição dos status ----------
export interface StatusDef {
  /** chave visual (data-status no CSS): playing, on-hold… ou "custom" */
  key: string;
  /** id da coleção na Steam */
  collectionId: string;
  /** nome exibido (nome da coleção) */
  name: string;
  /** grupo semântico, usado para separadores no menu */
  group: number;
  /** ordem dentro do menu */
  order: number;
  /** código de 2 letras (para status sem estilo próprio no CSS) */
  code: string;
  count: number;
}

/** Status conhecidos: nome da coleção (normalizado) → chave visual + grupo. */
const KNOWN: Record<string, { key: string; group: number; code: string }> = {
  'playing':   { key: 'playing',   group: 0, code: 'PL' },
  'on-hold':   { key: 'on-hold',   group: 0, code: 'HD' },
  'up-next':   { key: 'up-next',   group: 1, code: 'UN' },
  'backlog':   { key: 'backlog',   group: 1, code: 'BL' },
  'maybe':     { key: 'maybe',     group: 1, code: 'MB' },
  'to-replay': { key: 'to-replay', group: 1, code: 'RP' },
  played: { key: 'played', group: 2, code: 'PD' },
  'completed': { key: 'completed', group: 2, code: 'CP' },
  'retired':   { key: 'retired',   group: 2, code: 'RT' },
  'dropped':   { key: 'dropped',   group: 3, code: 'DR' },
  'ignored':   { key: 'ignored',   group: 3, code: 'IG' },
  // nome antigo de IGNORED: bibliotecas que ainda usam TRASH continuam funcionando
  'trash':     { key: 'trash',     group: 3, code: 'TR' },
};
const KNOWN_ORDER = Object.keys(KNOWN);
const SYSTEM_IDS = new Set(['favorite', 'hidden', 'uncategorized']);

export const slug = (name: string) => name.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

// ---------- configurações (localStorage do SharedJSContext) ----------
/** collectionId → true (é status) / false (não é). Sem entrada = padrão (nome conhecido ou lembrado). */
export function getOverrides(): Record<string, boolean> {
  return readPreference('collection-overrides', {} as Record<string, boolean>);
}
export function setOverride(collectionId: string, isStatus: boolean | null) {
  const o = getOverrides();
  if (isStatus === null) delete o[collectionId];
  else o[collectionId] = isStatus;
  writePreference('collection-overrides', o);
  notify();
}
export function isExclusiveEnforced(): boolean {
  return readPreference('enforce-exclusive', true);
}
export function setExclusiveEnforced(v: boolean) {
  writePreference('enforce-exclusive', v);
  notify();
}

// ---------- acesso às coleções ----------
function store(): CollectionStore | undefined {
  const cs = window.collectionStore;
  return cs && (!('collectionsFromStorage' in cs) || cs.collectionsFromStorage) ? cs : undefined;
}

/** A Steam publica o store antes de inicializar os dados usados pelos getters. */
export function readUserCollections(): SteamCollection[] | undefined {
  try {
    const collections = store()?.userCollections;
    return Array.isArray(collections) ? collections : undefined;
  } catch {
    return undefined;
  }
}

/** Coleções estáticas do usuário (exclui dinâmicas, Favoritos, Ocultos). */
export function staticCollections(collections = readUserCollections() ?? []): SteamCollection[] {
  return collections.filter(
    (c) => c && c.bAllowsDragAndDrop && !SYSTEM_IDS.has(c.id) && !window.collectionStore?.BIsSystemCollectionId?.(c.id),
  );
}

/** Mesmo número que a Steam mostra no card da coleção. */
export function countOf(c: SteamCollection): number {
  try {
    const visible = c.visibleApps;
    if (Array.isArray(visible)) return visible.length;
  } catch {
    /* getter da Steam falhou: usa o total */
  }
  return c.apps.size;
}

// ---------- coleções lembradas ----------
// Toda coleção vista com um dos nomes conhecidos tem o id guardado. Assim, se você renomear
// MAYBE para WISHLIST (ou TRASH para IGNORED), ela continua sendo status (com a cor/código do nome novo).
let remembered: Set<string> | null = null;
function rememberedIds(): Set<string> {
  if (!remembered) remembered = new Set(readPreference<string[]>('remembered-status-ids', []));
  return remembered;
}
function rememberKnownNames(collections: SteamCollection[]) {
  const ids = rememberedIds();
  let changed = false;
  for (const c of collections) {
    if (slug(c.displayName) in KNOWN && !ids.has(c.id)) {
      ids.add(c.id);
      changed = true;
    }
  }
  if (changed) writePreference('remembered-status-ids', [...ids]);
}

/** Status por padrão: tem um dos nomes conhecidos, ou já teve (foi renomeada). */
export function isDefaultStatus(c: SteamCollection): boolean {
  return slug(c.displayName) in KNOWN || rememberedIds().has(c.id);
}

function isStatusCollection(c: SteamCollection, overrides = getOverrides()): boolean {
  return overrides[c.id] ?? isDefaultStatus(c);
}

function statusCollections(collections = staticCollections()): SteamCollection[] {
  const o = getOverrides();
  return collections.filter((c) => isStatusCollection(c, o));
}

/** Visual, grupo e ordem de uma coleção (também para coleções que não são status, no painel). */
export function describeCollection(c: SteamCollection): StatusDef {
  return toDef(c);
}

function toDef(c: SteamCollection): StatusDef {
  const s = slug(c.displayName);
  const known = KNOWN[s];
  const letters = c.displayName.replace(/[^A-Za-z0-9]/g, '').toUpperCase();
  return {
    key: known?.key ?? 'custom',
    collectionId: c.id,
    name: c.displayName,
    group: known?.group ?? 4,
    order: known ? KNOWN_ORDER.indexOf(s) : 100,
    code: known?.code ?? (letters.slice(0, 2) || '??'),
    count: countOf(c),
  };
}

interface StatusCatalog {
  version: number;
  store: CollectionStore;
  defs: StatusDef[];
  ids: Set<string>;
  byApp: Map<number, StatusDef[]>;
}

let catalog: StatusCatalog | undefined;
const noStatuses: readonly StatusDef[] = [];

/** Compartilha a mesma leitura entre selos, menus e painel até as coleções mudarem. */
function statusCatalog(): StatusCatalog | undefined {
  const cs = window.collectionStore;
  if (!cs) return undefined;
  if (catalog?.version === version && catalog.store === cs) return catalog;
  const collections = readUserCollections();
  if (!collections) return undefined;

  const entries = statusCollections(staticCollections(collections))
    .map((collection) => ({ def: toDef(collection), apps: collection.apps }))
    .sort(({ def: a }, { def: b }) => a.group - b.group || a.order - b.order || a.name.localeCompare(b.name));
  const defs = entries.map(({ def }) => def);
  const byApp = new Map<number, StatusDef[]>();
  for (const { def, apps } of entries) {
    for (const id of apps.keys()) {
      const statuses = byApp.get(id);
      if (statuses) statuses.push(def);
      else byApp.set(id, [def]);
    }
  }
  catalog = { version, store: cs, defs, ids: new Set(defs.map((d) => d.collectionId)), byApp };
  return catalog;
}

export function getStatusDefs(checkForChanges = false): readonly StatusDef[] {
  // Ao abrir um menu, já inclui sincronizações que chegaram entre dois ticks.
  if (checkForChanges && catalog?.version === version && !matchesSnapshot(staticCollections())) {
    catalog = undefined;
  }
  return statusCatalog()?.defs ?? noStatuses;
}

/** Jogos de uma coleção de status (vazio se ela não for status). */
export function getAppsInStatus(collectionId: string): number[] {
  const collection = statusCollections().find((c) => c.id === collectionId);
  return collection ? [...collection.apps.keys()] : [];
}

/** Status atuais de um jogo (0, 1 ou — em conflito — vários). */
export function getStatusesForApp(appid: number): readonly StatusDef[] {
  return statusCatalog()?.byApp.get(appid) ?? noStatuses;
}

function overviewFor(appid: number): AppOverview | null {
  return (window.appStore?.GetAppOverviewByAppID(appid) as AppOverview | null) ?? null;
}

/** Define o status de um jogo. collectionId = null → "Sem status". */
export function setStatus(appid: number, collectionId: string | null) {
  setStatusMany([appid], collectionId);
}

/** Mesmo que setStatus, para vários jogos de uma vez (seleção múltipla na biblioteca).
 *  Uma chamada de AddApps/RemoveApps por coleção, não por jogo. */
export function setStatusMany(appids: number[], collectionId: string | null) {
  const ovs = appids.map(overviewFor).filter((o): o is AppOverview => !!o);
  if (!ovs.length) return;
  const collections = statusCollections();
  const target = collections.find((c) => c.id === collectionId)?.AsDragDropCollection();
  if (collectionId !== null && !target) return;

  let changed = false;
  suppressEnforce = true;
  try {
    if (target) {
      const missing = ovs.filter((o) => !target.apps.has(o.appid));
      if (missing.length) {
        changed = true;
        target.AddApps(missing);
      }
    }
    for (const c of collections) {
      if (c.id === collectionId) continue;
      const inside = ovs.filter((o) => c.apps.has(o.appid));
      const source = inside.length ? c.AsDragDropCollection() : null;
      if (source) {
        changed = true;
        source.RemoveApps(inside);
      }
    }
  } finally {
    suppressEnforce = false;
    if (changed) notify();
  }
}

/** Para o menu do botão direito: esconder as coleções-status de "Adicionar a" / "Remover de". */
export function isStatusCollectionId(id: string): boolean {
  return statusCatalog()?.ids.has(id) ?? false;
}

/** Lista de jogos em mais de um status (para a tela de configurações). */
export function getConflicts(): { appid: number; name: string; statuses: string[] }[] {
  const byApp = statusCatalog()?.byApp;
  const conflicts: { appid: number; name: string; statuses: string[] }[] = [];
  if (!byApp) return conflicts;
  for (const [appid, statuses] of byApp) {
    if (statuses.length > 1) {
      conflicts.push({ appid, name: overviewFor(appid)?.display_name ?? `App ${appid}`, statuses: statuses.map((d) => d.name) });
    }
  }
  return conflicts;
}

// ---------- status exclusivo: intercepta AddApps de qualquer origem ----------
// Menu "Adicionar a", arrastar-e-soltar e nosso seletor passam todos por
// Collection.prototype.AddApps. Quando um jogo entra numa coleção-status,
// tiramos ele das outras coleções-status.
let suppressEnforce = false;
let patchState: 'pending' | 'ok' | 'failed' = 'pending';
/** Coleções com a cópia travada de AddApps: o exclusivo pelo "Adicionar a" só vale depois de reiniciar. */
let lockedCollections: string[] = [];
const PATCHED = '__saveStatePatched';

/** Para o diagnóstico: estado do gancho em AddApps. */
export function getExclusiveHookState(): { state: typeof patchState; locked: readonly string[] } {
  return { state: patchState, locked: lockedCollections };
}

type AfterHook = (self: DragDropCollection, args: unknown[]) => void;

/** Embrulho que roda `after` depois do método original (AddApps/RemoveApps). */
const runAfter =
  (after: AfterHook): MakeWrapper =>
  (fn, bindTo) =>
    function (this: unknown, ...args: unknown[]) {
      const self = (bindTo ?? this) as DragDropCollection;
      const ret = fn.apply(self, args);
      try {
        after(self, args);
      } catch (e) {
        console.error('[save-state-steam] erro depois de', fn.name || 'método da coleção', e);
      }
      return ret;
    };

function enforceAfterAdd(self: DragDropCollection, args: unknown[]) {
  const apps = args[0] as AppOverview[] | undefined;
  if (!suppressEnforce && isExclusiveEnforced() && Array.isArray(apps) && isStatusCollection(self)) {
    suppressEnforce = true;
    try {
      for (const other of statusCollections()) {
        if (other.id === self.id) continue;
        const toRemove = apps.filter((a) => a && other.apps.has(a.appid));
        if (toRemove.length) other.AsDragDropCollection()?.RemoveApps(toRemove);
      }
    } finally {
      suppressEnforce = false;
    }
  }
  notifySoon();
}

function installExclusivePatch(collections: SteamCollection[]) {
  const sample = collections[0];
  if (!sample) return; // coleções ainda não carregaram: tenta no próximo tick

  const addOwner = findOwner(sample, 'AddApps');
  if (addOwner?.[PATCHED]) {
    patchState = 'ok';
    return;
  }
  const okAdd = !!addOwner && hookMethod(addOwner, 'AddApps', runAfter(enforceAfterAdd));
  const removeOwner = findOwner(sample, 'RemoveApps');
  if (removeOwner) hookMethod(removeOwner, 'RemoveApps', runAfter(() => notifySoon()));
  if (addOwner) addOwner[PATCHED] = true;
  patchState = okAdd ? 'ok' : 'failed';

  if (!okAdd) {
    console.warn('[save-state-steam] não deu para interceptar AddApps; o status exclusivo vale só pelo seletor');
    return;
  }
  // Coleção já usada antes do plugin carregar fica com a cópia antiga (somente-leitura) do método.
  const locked = collections.filter((c) => {
    const d = Object.getOwnPropertyDescriptor(c, 'AddApps');
    return d && !d.configurable && !d.writable;
  });
  lockedCollections = locked.map((c) => c.displayName);
  if (locked.length) {
    console.warn(
      '[save-state-steam] status exclusivo pelo menu "Adicionar a" só vale depois de recarregar a Steam para:',
      locked.map((c) => c.displayName).join(', '),
    );
  }
  console.log('[save-state-steam] status exclusivo ativo');
}

// ---------- assinatura de mudanças (para re-render) ----------
type Listener = () => void;
const listeners = new Set<Listener>();
let version = 0;
let timer: ReturnType<typeof setInterval> | undefined;

interface CollectionSnapshot {
  collection: SteamCollection;
  name: string;
  apps: SteamCollection['apps'];
  size: number;
}

let previous: CollectionSnapshot[] = [];
let previousOverrides: string | null = null;

function matchesSnapshot(collections: SteamCollection[]): boolean {
  if (collections.length !== previous.length) return false;
  return collections.every((collection, index) => {
    const saved = previous[index];
    const apps = collection.apps;
    // O cliente substitui a coleção ao sincronizar e o conjunto ao trocar jogos.
    return collection === saved.collection && collection.displayName === saved.name &&
      apps === saved.apps && apps.size === saved.size;
  });
}

function synchronize(collections: SteamCollection[], force = false) {
  const overrides = readRawPreference('collection-overrides');
  if (!force && overrides === previousOverrides && matchesSnapshot(collections)) return;
  rememberKnownNames(collections);
  previous = collections.map((collection) => {
    const apps = collection.apps;
    return { collection, name: collection.displayName, apps, size: apps.size };
  });
  previousOverrides = overrides;
  version++;
  listeners.forEach((l) => {
    try {
      l();
    } catch {
      /* ignora */
    }
  });
}

export function notify() {
  synchronize(staticCollections(), true);
}

let pending = false;
function notifySoon() {
  if (suppressEnforce || pending) return;
  pending = true;
  setTimeout(() => {
    pending = false;
    notify();
  }, 0);
}

// Nada aqui pode lançar erro: tick roda dentro do subscribe do React, e um erro derrubaria
// todos os selos e o seletor.
function tick() {
  try {
    const collections = staticCollections();
    if (patchState === 'pending') {
      try {
        installExclusivePatch(collections);
      } catch (e) {
        patchState = 'failed';
        console.error('[save-state-steam] não consegui ligar o status exclusivo', e);
      }
    }
    synchronize(collections);
  } catch (e) {
    console.error('[save-state-steam] erro ao checar as coleções', e);
  }
}

/** Liga o observador (idempotente). Também chamado no carregamento do plugin. */
export function start() {
  if (timer) return;
  // Mudanças vindas da nuvem (outro PC) não passam pelo AddApps: checagem leve periódica.
  timer = setInterval(tick, 1500);
  tick();
}

export function subscribe(l: Listener): () => void {
  listeners.add(l);
  start();
  return () => {
    listeners.delete(l);
  };
}

export const getVersion = () => version;
