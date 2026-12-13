// Save State for Steam — páginas da loja (webkit).
//
// O Millennium carrega este módulo em cada página aberta na Steam, e ele age nas páginas da loja:
// com "Esconder jogos adultos" ligado (nas configurações ou pelo botão de pânico), os jogos que a
// Steam marca com conteúdo sexual somem da loja inteira (início, busca, recomendações, lista de
// desejos...), pela mesma regra da Biblioteca. A página de um jogo adulto volta para o início da loja.
//
// - Ligado ou não: vem da configuração do plugin no Millennium, que a Biblioteca grava a cada mudança.
//   Mostrar de novo: nas configurações da extensão ou por Ctrl+Shift+A, que a página ouve. Aí a página
//   mostra na hora e grava "mostrar" na configuração, de onde a Biblioteca tira o novo valor.
//   Com "esconder ao abrir a Steam" ligado, o backend liga o filtro na configuração antes de qualquer
//   página abrir, e a página começa escondendo até a configuração responder (a cópia guardada aqui
//   é da sessão anterior). Escondendo só por isso, a página de um jogo adulto fica em branco, mas
//   só sai dela quando a configuração confirma.
// - Onde estão os jogos: o HTML antigo da loja (busca, abas do início, DLCs, lista de desejos) marca
//   cada jogo com data-ds-appid. As vitrines novas, em React, só têm o link /app/<id>, e algumas (a
//   prévia das abas, faixas animadas) nem isso: só a imagem ou o vídeo do jogo, cujo endereço traz o
//   número dele (/steam/apps/<id>/, /store_trailers/<id>/). Do link ou da imagem, a extensão sobe até
//   o maior bloco que só mostra aquele jogo (a capa com título e preço), sem chegar a um bloco que
//   mostre outro jogo ou muito mais texto. Um link só de texto, sem imagem, some sozinho.
// - Quais jogos são adultos: a busca traz os descritores de conteúdo no próprio HTML
//   (data-ds-descids). Para o resto, a extensão pergunta à API da própria loja
//   (IStoreBrowseService/GetItems), só pelos jogos que aparecem na página. A resposta fica guardada
//   neste PC por 30 dias, assim o pânico esconde na hora os jogos já vistos, mesmo com o filtro desligado.
// - Como somem: o bloco sai da página. A lista de desejos é virtual e mede cada linha ([data-index]):
//   ali a linha fica vazia, passa a medir zero e a lista se ajusta. Com o filtro ligado, um jogo ainda
//   sem resposta fica invisível sem mudar de tamanho. Se a loja não responder, ele aparece: a página
//   não fica em branco.
import { pluginConfig, subscribePluginConfig } from 'millennium';
import {
  HIDE_ADULT_CONFIG_KEY,
  HIDE_ON_START_CONFIG_KEY,
  STORE_STATUS_CONFIG_KEY,
  hasAdultDescriptor,
  isAdultHotkey,
  type StoreStatus,
} from '../shared/adult-content';

const STORE_HOST = 'store.steampowered.com';
const HOME = `https://${STORE_HOST}/`;
const API = 'https://api.steampowered.com/IStoreBrowseService/GetItems/v1/';
/** localStorage da loja: respostas guardadas, o último valor do filtro e o último aviso ao diagnóstico. */
const CACHE_KEY = 'save-state-steam:adult-apps';
const HIDE_MIRROR_KEY = 'save-state-steam:hide-adult';
const START_MIRROR_KEY = 'save-state-steam:hide-on-start';
const STATUS_MIRROR_KEY = 'save-state-steam:store-status';
const ATTR = 'data-ss-adult';
const PAGE_ATTR = 'data-ss-adult-page';
/** Um jogo na página: elemento marcado pela loja, link para a página do jogo ou imagem/vídeo dele. */
const DS = '[data-ds-appid]';
const LINK = 'a[href*="/app/"]';
const ASSET = [
  'img[src*="/apps/"]',
  'video[poster*="/apps/"]',
  'source[src*="/store_trailers/"]',
  '[style*="/apps/"]',
  '[data-background-image-url*="/apps/"]',
].join(', ');
const REF = `${DS}, ${LINK}, ${ASSET}`;
const MEDIA = 'img, video, picture';
const APP_IN_HREF = /\/app\/(\d+)/;
/**
 * Imagem ou vídeo de um jogo: /store_trailers/<jogo>/... ou /steam/apps/<jogo>/... Miniaturas de trailers
 * também ficam em /steam/apps/, mas com o número do vídeo (/steam/apps/<vídeo>/movie...): não contam.
 */
const APP_IN_ASSET = /\/(?:store_trailers\/(\d+)\/|steam\/apps\/(\d+)\/(?!(?:[0-9a-f]+\/)?movie))/i;
const ASSET_ATTRS = ['src', 'poster', 'data-background-image-url', 'style'];
const PAGE_APP = /^\/(?:agecheck\/)?app\/(\d+)/;
const DAY = 86_400_000;
const KEEP = 30 * DAY;
/** Jogo que a loja não descreveu (fora da loja, por exemplo): pergunta de novo amanhã. */
const UNKNOWN_KEEP = DAY;
const RETRY_AFTER = 60_000;
const MAX_CACHED = 5000;
const BATCH = 50;
const POLL = 3000;
/** Do link até o bloco do jogo: no máximo tantos níveis, e o bloco não pode ter muito mais texto. */
const MAX_CLIMB = 10;
const MAX_EXTRA_TEXT = 300;
/** O diagnóstico só precisa saber de mudança; sem mudança, um aviso a cada tantas horas basta. */
const REPORT_EVERY = 6 * 3_600_000;

type Mark = 'row' | 'self' | 'wait-row' | 'wait-self';
/** [1 = adulto, válido até] */
type Verdict = [0 | 1, number];

interface JsonResponse {
  ok: boolean;
  status: number;
  json(): Promise<any>;
}

export interface StoreEnv {
  doc: Document;
  /** O jogo da página aberta (/app/<id>), ou null fora da página de um jogo. */
  pageApp: () => number | null;
  /** Sai da página de um jogo adulto. */
  leave: () => void;
  fetch: (url: string) => Promise<JsonResponse>;
  storage: Pick<Storage, 'getItem' | 'setItem'> | null;
  now: () => number;
  country: () => string;
  readHide: () => Promise<unknown>;
  /** "Esconder ao abrir a Steam", gravado pela Biblioteca. */
  readHideOnStart: () => Promise<unknown>;
  watchHide: (cb: (value: unknown) => void) => void;
  /** Grava "esconder" na configuração do plugin (o atalho grava false). */
  writeHide: (value: boolean) => Promise<unknown>;
  report: (status: StoreStatus) => void;
}

const STYLE = `
[${ATTR}="row"] > * { display: none !important; }
[${ATTR}="self"] { display: none !important; }
[${ATTR}="wait-row"] > *, [${ATTR}="wait-self"] { visibility: hidden !important; }
html[${PAGE_ATTR}] body { visibility: hidden !important; }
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

function defaults(): StoreEnv {
  return {
    doc: document,
    pageApp: () => {
      const m = PAGE_APP.exec(location.pathname);
      return m ? Number(m[1]) : null;
    },
    // replace: voltar no histórico não traz a página do jogo de novo
    leave: () => location.replace(HOME),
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
    readHideOnStart: () => pluginConfig.get(HIDE_ON_START_CONFIG_KEY),
    watchHide: (cb) => {
      subscribePluginConfig((key, value) => {
        if (key === HIDE_ADULT_CONFIG_KEY) cb(value);
      });
    },
    // Mesmo caso da Biblioteca: a configuração guarda JSON, o tipo pede texto, a chamada fica direta.
    writeHide: (value) => pluginConfig.set(HIDE_ADULT_CONFIG_KEY, value as unknown as string),
    report: (status) => {
      void pluginConfig.set(STORE_STATUS_CONFIG_KEY, status as unknown as string).catch(() => {});
    },
  };
}

/** Os jogos de um elemento: a lista de data-ds-appid (pacotes têm vários), o jogo do link ou o da imagem. */
function appsOf(el: Element): number[] {
  const ds = el.getAttribute('data-ds-appid');
  if (ds !== null) return ds.split(',').map(Number).filter((id) => Number.isInteger(id) && id > 0);
  let raw = el.tagName === 'A' ? APP_IN_HREF.exec(el.getAttribute('href') ?? '')?.[1] : undefined;
  for (const name of ASSET_ATTRS) {
    if (raw) break;
    const m = APP_IN_ASSET.exec(el.getAttribute(name) ?? '');
    raw = m?.[1] ?? m?.[2];
  }
  const id = Number(raw);
  return Number.isInteger(id) && id > 0 ? [id] : [];
}

/** O bloco mostra algum jogo além deste? (A página do próprio jogo conta como outro.) */
function showsOther(el: Element, appid: number): boolean {
  for (const ref of Array.from(el.querySelectorAll(REF))) {
    if (appsOf(ref).some((id) => id !== appid)) return true;
  }
  return false;
}

/** Tamanho do texto visível; blocos enormes nem são medidos. */
function textSize(el: Element): number {
  const raw = el.textContent ?? '';
  return raw.length > 20_000 ? Infinity : raw.replace(/\s+/g, ' ').trim().length;
}

/** Liga o filtro nesta página. Devolve uma função que desliga tudo (usada nos testes). */
export function startStoreFilter(overrides: Partial<StoreEnv> = {}): () => void {
  const env: StoreEnv = { ...defaults(), ...overrides };
  const { doc } = env;
  const verdicts = new Map<number, Verdict>();
  const queue = new Set<number>();
  const asking = new Set<number>();
  const cards = new WeakMap<Element, { sig: string; el: Element }>();
  let hide = false;
  /** Escondendo só por "esconder ao abrir a Steam", sem a configuração confirmar: não sai da página. */
  let assumed = false;
  let lookup: 'pending' | 'ok' | 'failed' = 'pending';
  let retryAt = 0;
  let inflight = false;
  let marked = false;
  let left = false;
  let reported = '';
  let flushTimer: ReturnType<typeof setTimeout> | undefined;
  let saveTimer: ReturnType<typeof setTimeout> | undefined;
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
    // A cópia do filtro é da sessão anterior. Com "esconder ao abrir a Steam" ligado, esta pode ser a
    // primeira página depois de a Steam abrir: começa escondendo até a configuração responder.
    if (!hide && env.storage?.getItem(START_MIRROR_KEY) === 'true') hide = assumed = true;
  } catch {
    /* começa desligado até a configuração responder */
  }

  const saveCache = () => {
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = undefined;
    try {
      const entries = [...verdicts.entries()].sort((a, b) => b[1][1] - a[1][1]).slice(0, MAX_CACHED);
      env.storage?.setItem(CACHE_KEY, JSON.stringify(Object.fromEntries(entries)));
    } catch {
      /* sem espaço: as respostas valem até fechar a página */
    }
  };
  const saveSoon = () => {
    if (!saveTimer) saveTimer = setTimeout(saveCache, 1000);
  };

  const known = (appid: number): Verdict | undefined => {
    const v = verdicts.get(appid);
    return v && v[1] > env.now() ? v : undefined;
  };

  /** A busca traz os descritores no HTML: nem precisa perguntar. */
  const learnInline = (appid: number, raw: string | null) => {
    if (raw === null) return;
    let cd: unknown;
    try {
      cd = JSON.parse(raw);
    } catch {
      return;
    }
    if (!Array.isArray(cd)) return;
    const adult = hasAdultDescriptor(cd) ? 1 : 0;
    if (known(appid)?.[0] === adult) return;
    verdicts.set(appid, [adult, env.now() + KEEP]);
    saveSoon();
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

  // ---------- blocos ----------
  /** O que esconder para tirar um jogo da página. */
  const cardOf = (ref: Element, ids: number[]): { el: Element; kind: 'row' | 'self' } => {
    // Linha de lista virtual (lista de desejos): esvazia a linha para a lista medir zero.
    const row = ref.closest('[data-index]');
    if (row) return { el: row, kind: 'row' };
    if (ref.hasAttribute('data-ds-appid')) return { el: ref.closest('[data-rfd-draggable-id]') ?? ref, kind: 'self' };
    // Link só de texto (numa descrição, numa lista de nomes): some só ele.
    if (ref.tagName === 'A' && !ref.querySelector(MEDIA)) return { el: ref, kind: 'self' };
    const appid = ids[0];
    const sig = ids.join();
    const hit = cards.get(ref);
    if (hit && hit.sig === sig && hit.el.contains(ref) && (hit.el === ref || !showsOther(hit.el, appid))) {
      return { el: hit.el, kind: 'self' };
    }
    // Capa em React ou imagem solta: sobe enquanto o bloco de cima só mostra este jogo e quase não tem mais texto.
    let el: Element = ref;
    const base = textSize(ref);
    for (let i = 0; i < MAX_CLIMB; i++) {
      const up = el.parentElement;
      if (!up || up === doc.body || up === doc.documentElement) break;
      if (textSize(up) > base + MAX_EXTRA_TEXT || showsOther(up, appid)) break;
      el = up;
    }
    cards.set(ref, { sig, el });
    return { el, kind: 'self' };
  };

  const ensureStyle = () => {
    if (doc.getElementById('ss-store-style')) return;
    const parent = doc.head ?? doc.documentElement;
    if (!parent) return;
    const style = doc.createElement('style');
    style.id = 'ss-store-style';
    style.textContent = STYLE;
    parent.appendChild(style);
  };

  const unmarkAll = () => {
    doc.documentElement?.removeAttribute(PAGE_ATTR);
    if (!marked) return;
    for (const el of Array.from(doc.querySelectorAll(`[${ATTR}]`))) el.removeAttribute(ATTR);
    marked = false;
  };

  const report = (games: number) => {
    if (games === 0 || lookup === 'pending' || reported === lookup) return;
    reported = lookup;
    const now = env.now();
    try {
      const last = JSON.parse(env.storage?.getItem(STATUS_MIRROR_KEY) ?? 'null');
      if (last?.lookup === lookup && typeof last.at === 'number' && now - last.at < REPORT_EVERY && now >= last.at) return;
      env.storage?.setItem(STATUS_MIRROR_KEY, JSON.stringify({ lookup, at: now }));
    } catch {
      /* sem a cópia na página: avisa mesmo assim */
    }
    try {
      env.report({ at: now, games, lookup });
    } catch {
      /* o diagnóstico fica sem notícia desta página */
    }
  };

  function scan() {
    if (stopped) return;
    const page = env.pageApp();
    const marks = new Map<Element, Mark>();
    const seen = new Set<number>();
    for (const ref of Array.from(doc.querySelectorAll(REF))) {
      const ds = ref.hasAttribute('data-ds-appid');
      // O link ou a imagem dentro de um jogo já marcado pela loja (ou de um link) é o mesmo jogo.
      if (!ds && ref.parentElement?.closest(ref.tagName === 'A' ? DS : `${DS}, ${LINK}`)) continue;
      // Na página de um jogo, os links para ele mesmo são a própria página (tratada abaixo).
      const ids = appsOf(ref).filter((id) => id !== page);
      if (!ids.length) continue;
      if (ds && ids.length === 1) learnInline(ids[0], ref.getAttribute('data-ds-descids'));
      let adult = false;
      let waiting = false;
      for (const id of ids) {
        seen.add(id);
        const v = known(id);
        if (!v) {
          want(id);
          waiting = true;
        } else if (v[0] === 1) adult = true;
      }
      if (!hide) continue;
      // Ainda sem resposta: invisível, a menos que a loja tenha falhado (aí aparece)
      if (!adult && !(waiting && env.now() >= retryAt)) continue;
      const { el, kind } = cardOf(ref, ids);
      if (adult) marks.set(el, kind);
      else if (!marks.has(el)) marks.set(el, kind === 'row' ? 'wait-row' : 'wait-self');
    }

    // A página de um jogo: adulto sai para o início da loja; sem resposta, fica em branco até ela chegar.
    let blank = false;
    if (page !== null) {
      const v = known(page);
      if (!v) want(page);
      if (hide && v?.[0] === 1) {
        blank = true;
        if (!left && !assumed) {
          left = true;
          try {
            env.leave();
          } catch (e) {
            console.error('[save-state-steam] saída da página de um jogo adulto', e);
          }
        }
      } else if (hide && !v && env.now() >= retryAt) blank = true;
    }

    const games = seen.size || (page !== null ? 1 : 0);
    if (games > 0 && lookup === 'pending' && queue.size === 0 && asking.size === 0) lookup = 'ok';
    if (marks.size || blank) ensureStyle();
    const root = doc.documentElement;
    if (root && blank !== root.hasAttribute(PAGE_ATTR)) {
      if (blank) root.setAttribute(PAGE_ATTR, '');
      else root.removeAttribute(PAGE_ATTR);
    }
    if (marked) {
      for (const el of Array.from(doc.querySelectorAll(`[${ATTR}]`))) if (!marks.has(el)) el.removeAttribute(ATTR);
    }
    for (const [el, mark] of marks) if (el.getAttribute(ATTR) !== mark) el.setAttribute(ATTR, mark);
    marked = marks.size > 0;
    report(games);
  }

  // ---------- ligado ou não ----------
  // O atalho grava daqui: uma leitura que começou antes da gravação terminar traria o valor velho.
  let hideGen = 0;
  const setHide = (value: unknown) => {
    const next = value === true;
    try {
      env.storage?.setItem(HIDE_MIRROR_KEY, String(next));
    } catch {
      /* ignora */
    }
    const wasAssumed = assumed;
    assumed = false; // o valor agora veio da configuração (ou do atalho)
    if (next === hide && !wasAssumed) return;
    hide = next;
    scan(); // confirmado: na página de um jogo adulto, agora sai
  };
  const readHide = () => {
    const gen = hideGen;
    try {
      env.readHide().then((value) => {
        if (gen === hideGen) setHide(value);
      }, () => {});
    } catch {
      /* sem configuração do plugin: fica com o último valor */
    }
  };
  // Ctrl+Shift+A: mostra os jogos na hora e leva o "mostrar" para a Biblioteca pela configuração.
  // Se a gravação falhar, a próxima leitura traz o valor da Biblioteca de volta.
  const onKey = (e: KeyboardEvent) => {
    if (stopped || !hide || !isAdultHotkey(e)) return;
    e.preventDefault();
    e.stopPropagation();
    hideGen++;
    setHide(false);
    const done = (err?: unknown) => {
      hideGen++;
      if (err) console.warn('[save-state-steam] a Biblioteca não recebeu o atalho da Loja', err);
    };
    try {
      env.writeHide(false).then(() => done(), (err) => done(err ?? 'erro'));
    } catch (err) {
      done(err ?? 'erro');
    }
  };
  doc.addEventListener('keydown', onKey, true);
  try {
    env.watchHide((value) => {
      if (!stopped) setHide(value);
    });
  } catch {
    /* sem aviso de mudança: a leitura periódica cobre */
  }
  readHide();
  // A cópia de "esconder ao abrir a Steam" serve à próxima página: basta ler uma vez por página.
  try {
    env.readHideOnStart().then((value) => {
      try {
        env.storage?.setItem(START_MIRROR_KEY, String(value === true));
      } catch {
        /* ignora */
      }
    }, () => {});
  } catch {
    /* sem configuração do plugin: fica a cópia anterior */
  }

  // A loja muda a página conforme a rolagem e os carrosséis: o observador roda antes da tela ser pintada.
  const observer = new MutationObserver(scan);
  observer.observe(doc.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ['data-ds-appid', 'href', 'src'] });
  // O pânico acontece na Biblioteca: a página confere o valor enquanto está à vista.
  const poll = setInterval(() => {
    if (doc.hidden) return;
    readHide();
    scan();
  }, POLL);
  const onVisible = () => {
    if (!doc.hidden) readHide();
  };
  doc.addEventListener('visibilitychange', onVisible);
  scan();

  return () => {
    stopped = true;
    observer.disconnect();
    clearInterval(poll);
    if (flushTimer) clearTimeout(flushTimer);
    if (saveTimer) saveCache();
    doc.removeEventListener('visibilitychange', onVisible);
    doc.removeEventListener('keydown', onKey, true);
    unmarkAll();
  };
}

export default async function WebkitMain() {
  if (location.hostname !== STORE_HOST) return;
  try {
    startStoreFilter();
  } catch (e) {
    console.error('[save-state-steam] loja', e);
  }
}
