// Save State for Steam — páginas da loja (webkit).
//
// O Millennium carrega este módulo em cada página aberta na Steam. Por enquanto ele só age na lista
// de desejos da loja: com "Esconder jogos adultos" ligado (nas configurações ou pelo botão de pânico),
// os jogos que a Steam marca com conteúdo sexual somem da lista, pela mesma regra da Biblioteca.
//
// - Ligado ou não: vem da configuração do plugin no Millennium, que a Biblioteca grava a cada mudança.
//   Mostrar de novo continua só nas configurações da extensão: esta página não tem botão para isso.
// - Quais jogos são adultos: jogos da lista de desejos não estão na Biblioteca, então a extensão
//   pergunta os descritores de conteúdo à API da própria loja (IStoreBrowseService/GetItems), só
//   para os jogos que aparecem na tela. A resposta fica guardada neste PC por 30 dias, assim o
//   pânico esconde na hora os jogos que já passaram pela tela, mesmo com o filtro desligado.
// - Como somem: a lista é virtual e mede cada linha ([data-index]). A linha fica vazia, passa a medir
//   zero e a lista se ajusta. Com o filtro ligado, um jogo ainda sem resposta fica invisível sem
//   mudar de altura. Se a loja não responder, ele aparece: a lista não fica em branco.
import { pluginConfig, subscribePluginConfig } from 'millennium';
import {
  HIDE_ADULT_CONFIG_KEY,
  WISHLIST_STATUS_CONFIG_KEY,
  hasAdultDescriptor,
  type WishlistStatus,
} from '../shared/adult-content';

const STORE_HOST = 'store.steampowered.com';
const API = 'https://api.steampowered.com/IStoreBrowseService/GetItems/v1/';
/** localStorage da loja: respostas guardadas e o último valor do filtro, para começar sem piscar. */
const CACHE_KEY = 'save-state-steam:adult-apps';
const HIDE_MIRROR_KEY = 'save-state-steam:hide-adult';
const ATTR = 'data-ss-adult';
const DAY = 86_400_000;
const KEEP = 30 * DAY;
/** Jogo que a loja não descreveu (fora da loja, por exemplo): pergunta de novo amanhã. */
const UNKNOWN_KEEP = DAY;
const RETRY_AFTER = 60_000;
const MAX_CACHED = 5000;
const BATCH = 50;
const POLL = 3000;
/** Sem nenhuma linha de jogo depois disso, a página é dada como vazia ou mudada. */
const EMPTY_AFTER = 15_000;

type Mark = 'row' | 'self' | 'wait-row' | 'wait-self';
/** [1 = adulto, válido até] */
type Verdict = [0 | 1, number];

interface JsonResponse {
  ok: boolean;
  status: number;
  json(): Promise<any>;
}

export interface WishlistEnv {
  doc: Document;
  isWishlist: () => boolean;
  fetch: (url: string) => Promise<JsonResponse>;
  storage: Pick<Storage, 'getItem' | 'setItem'> | null;
  now: () => number;
  country: () => string;
  readHide: () => Promise<unknown>;
  watchHide: (cb: (value: unknown) => void) => void;
  report: (status: WishlistStatus) => void;
}

const STYLE = `
[${ATTR}="row"] > * { display: none !important; }
[${ATTR}="self"] { display: none !important; }
[${ATTR}="wait-row"] > *, [${ATTR}="wait-self"] { visibility: hidden !important; }
`;

/** País da loja (cookie da própria Steam); sem ele, EUA. */
export function storeCountry(doc: Pick<Document, 'cookie'>): string {
  try {
    const raw = /(?:^|;\s*)steamCountry=([^;]+)/.exec(doc.cookie)?.[1];
    const code = raw ? decodeURIComponent(raw).split('|')[0] : '';
    return /^[A-Z]{2}$/.test(code) ? code : 'US';
  } catch {
    return 'US';
  }
}

function defaults(): WishlistEnv {
  return {
    doc: document,
    isWishlist: () => location.hostname === STORE_HOST && /^\/wishlist(\/|$)/.test(location.pathname),
    fetch: (url) => fetch(url),
    storage: (() => {
      try {
        return window.localStorage;
      } catch {
        return null;
      }
    })(),
    now: () => Date.now(),
    country: () => storeCountry(document),
    readHide: () => pluginConfig.get(HIDE_ADULT_CONFIG_KEY),
    watchHide: (cb) => {
      subscribePluginConfig((key, value) => {
        if (key === HIDE_ADULT_CONFIG_KEY) cb(value);
      });
    },
    report: (status) => {
      // Mesmo caso da Biblioteca: a configuração guarda JSON, o tipo pede texto, a chamada fica direta.
      void pluginConfig.set(WISHLIST_STATUS_CONFIG_KEY, status as unknown as string).catch(() => {});
    },
  };
}

/** A linha da lista virtual que contém o jogo; sem ela, o maior bloco do jogo. */
function rowOf(cell: Element): { el: Element; kind: 'row' | 'self' } {
  const row = cell.closest('[data-index]');
  if (row) return { el: row, kind: 'row' };
  return { el: cell.closest('[data-rfd-draggable-id]') ?? cell, kind: 'self' };
}

/** Liga o filtro nesta página. Devolve uma função que desliga tudo (usada nos testes). */
export function startWishlistFilter(overrides: Partial<WishlistEnv> = {}): () => void {
  const env: WishlistEnv = { ...defaults(), ...overrides };
  const { doc } = env;
  const verdicts = new Map<number, Verdict>();
  const queue = new Set<number>();
  const asking = new Set<number>();
  let hide = false;
  let lookup: 'pending' | 'ok' | 'failed' = 'pending';
  let retryAt = 0;
  let inflight = false;
  let marked = false;
  let rows = 0;
  let startedAt = env.now();
  let reported = '';
  let flushTimer: ReturnType<typeof setTimeout> | undefined;
  let stopped = false;

  // ---------- respostas guardadas ----------
  try {
    const saved = JSON.parse(env.storage?.getItem(CACHE_KEY) ?? 'null');
    const now = env.now();
    if (saved && typeof saved === 'object') {
      for (const [id, v] of Object.entries(saved)) {
        if (Array.isArray(v) && (v[0] === 0 || v[0] === 1) && typeof v[1] === 'number' && v[1] > now) {
          verdicts.set(Number(id), [v[0], v[1]]);
        }
      }
    }
  } catch {
    /* começa sem respostas */
  }
  try {
    hide = env.storage?.getItem(HIDE_MIRROR_KEY) === 'true';
  } catch {
    /* começa desligado até a configuração responder */
  }

  const saveCache = () => {
    try {
      const entries = [...verdicts.entries()].sort((a, b) => b[1][1] - a[1][1]).slice(0, MAX_CACHED);
      env.storage?.setItem(CACHE_KEY, JSON.stringify(Object.fromEntries(entries)));
    } catch {
      /* sem espaço: as respostas valem até fechar a página */
    }
  };

  const known = (appid: number): Verdict | undefined => {
    const v = verdicts.get(appid);
    return v && v[1] > env.now() ? v : undefined;
  };

  // ---------- perguntas à loja ----------
  async function ask(ids: number[], country: string): Promise<Map<number, number[]>> {
    const input = { ids: ids.map((appid) => ({ appid })), context: { country_code: country } };
    const res = await env.fetch(`${API}?input_json=${encodeURIComponent(JSON.stringify(input))}`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const body = await res.json();
    const found = new Map<number, number[]>();
    for (const item of body?.response?.store_items ?? []) {
      // success 1 = a loja descreveu o jogo neste país; sem descritores, ele simplesmente não tem nenhum
      if (item && item.success === 1 && typeof item.appid === 'number') {
        found.set(item.appid, Array.isArray(item.content_descriptorids) ? item.content_descriptorids : []);
      }
    }
    return found;
  }

  async function flush() {
    flushTimer = undefined;
    if (stopped || inflight || queue.size === 0) return;
    const ids = [...queue].slice(0, BATCH);
    for (const id of ids) {
      queue.delete(id);
      asking.add(id);
    }
    inflight = true;
    try {
      const country = env.country();
      const found = await ask(ids, country);
      // Jogo que não é vendido no país da conta: a loja dos EUA costuma descrevê-lo.
      const missing = ids.filter((id) => !found.has(id));
      if (missing.length && country !== 'US') {
        for (const [id, cd] of await ask(missing, 'US')) found.set(id, cd);
      }
      const now = env.now();
      for (const id of ids) {
        const cd = found.get(id);
        verdicts.set(id, cd ? [hasAdultDescriptor(cd) ? 1 : 0, now + KEEP] : [0, now + UNKNOWN_KEEP]);
      }
      lookup = 'ok';
      saveCache();
    } catch (e) {
      lookup = 'failed';
      retryAt = env.now() + RETRY_AFTER;
      queue.clear();
      console.warn('[save-state-steam] a loja não respondeu quais jogos são adultos', e);
    } finally {
      for (const id of ids) asking.delete(id);
      inflight = false;
    }
    if (stopped) return;
    scan();
    if (queue.size) flushTimer = setTimeout(flush, 0);
  }

  const want = (appid: number) => {
    if (queue.has(appid) || asking.has(appid) || env.now() < retryAt) return;
    queue.add(appid);
    if (!flushTimer) flushTimer = setTimeout(flush, 100);
  };

  // ---------- linhas ----------
  const ensureStyle = () => {
    if (!doc.head || doc.getElementById('ss-wishlist-style')) return;
    const style = doc.createElement('style');
    style.id = 'ss-wishlist-style';
    style.textContent = STYLE;
    doc.head.appendChild(style);
  };

  const unmarkAll = () => {
    if (!marked) return;
    for (const el of Array.from(doc.querySelectorAll(`[${ATTR}]`))) el.removeAttribute(ATTR);
    marked = false;
  };

  const report = () => {
    if (!env.isWishlist()) return;
    let status: WishlistStatus | null = null;
    if (rows > 0 && lookup !== 'pending') {
      status = { at: env.now(), rows, lookup, structure: 'ok' };
    } else if (rows === 0 && env.now() - startedAt >= EMPTY_AFTER) {
      // Links de jogos sem linhas: a Steam mudou a página. Sem links: a lista está vazia.
      const links = doc.querySelectorAll('a[href*="/app/"]').length;
      status = { at: env.now(), rows: 0, lookup: lookup === 'failed' ? 'failed' : 'ok', structure: links > 0 ? 'missing' : 'ok' };
    }
    if (!status) return;
    const key = `${status.lookup}|${status.structure}`;
    if (key === reported) return;
    reported = key;
    try {
      env.report(status);
    } catch {
      /* o diagnóstico fica sem notícia desta página */
    }
  };

  function scan() {
    if (stopped) return;
    if (!env.isWishlist()) {
      unmarkAll();
      rows = 0;
      return;
    }
    const marks = new Map<Element, Mark>();
    let count = 0;
    for (const cell of Array.from(doc.querySelectorAll('[data-ds-appid]'))) {
      const appid = Number(cell.getAttribute('data-ds-appid'));
      if (!Number.isInteger(appid) || appid <= 0) continue;
      count++;
      const v = known(appid);
      if (!v) want(appid);
      if (!hide) continue;
      const { el, kind } = rowOf(cell);
      if (v?.[0] === 1) marks.set(el, kind);
      // Ainda sem resposta: invisível, a menos que a loja tenha falhado (aí aparece)
      else if (!v && env.now() >= retryAt && !marks.has(el)) marks.set(el, kind === 'row' ? 'wait-row' : 'wait-self');
    }
    rows = count;
    if (count > 0 && lookup === 'pending' && queue.size === 0 && asking.size === 0) lookup = 'ok';
    if (marks.size) ensureStyle();
    if (marked) {
      for (const el of Array.from(doc.querySelectorAll(`[${ATTR}]`))) if (!marks.has(el)) el.removeAttribute(ATTR);
    }
    for (const [el, mark] of marks) if (el.getAttribute(ATTR) !== mark) el.setAttribute(ATTR, mark);
    marked = marks.size > 0;
    report();
  }

  // ---------- ligado ou não ----------
  const setHide = (value: unknown) => {
    const next = value === true;
    try {
      env.storage?.setItem(HIDE_MIRROR_KEY, String(next));
    } catch {
      /* ignora */
    }
    if (next === hide) return;
    hide = next;
    scan();
  };
  const readHide = () => {
    try {
      env.readHide().then(setHide, () => {});
    } catch {
      /* sem configuração do plugin: fica com o último valor */
    }
  };
  try {
    env.watchHide((value) => {
      if (!stopped) setHide(value);
    });
  } catch {
    /* sem aviso de mudança: a leitura periódica cobre */
  }
  readHide();

  // A lista entra e sai da página conforme a rolagem: o observador roda antes da tela ser pintada.
  const observer = new MutationObserver(scan);
  observer.observe(doc.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ['data-ds-appid'] });
  // O pânico acontece na Biblioteca: a página confere o valor enquanto está à vista.
  const poll = setInterval(() => {
    if (doc.hidden || !env.isWishlist()) return;
    readHide();
    scan();
  }, POLL);
  const onVisible = () => {
    if (doc.hidden) return;
    if (env.isWishlist() && rows === 0) startedAt = env.now();
    readHide();
  };
  doc.addEventListener('visibilitychange', onVisible);
  scan();

  return () => {
    stopped = true;
    observer.disconnect();
    clearInterval(poll);
    if (flushTimer) clearTimeout(flushTimer);
    doc.removeEventListener('visibilitychange', onVisible);
    unmarkAll();
  };
}

export default async function WebkitMain() {
  if (location.hostname !== STORE_HOST) return;
  try {
    startWishlistFilter();
  } catch (e) {
    console.error('[save-state-steam] lista de desejos', e);
  }
}
