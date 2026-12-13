// Save State for Steam — regra de "jogo adulto" e chaves compartilhadas entre a Biblioteca
// (frontend, SharedJSContext) e as páginas da loja (webkit).
//
// Adulto = a Steam marca o jogo com o descritor de conteúdo
//   3 = conteúdo sexual só para adultos, ou
//   4 = nudez ou conteúdo sexual frequente.
// São os dois que a loja da Steam já esconde por padrão. "Alguma nudez" (1), violência (2) e
// "conteúdo maduro" (5) ficam de fora: pegariam The Witcher, Baldur's Gate e afins.

export const ADULT_DESCRIPTORS: readonly number[] = [3, 4];

export function hasAdultDescriptor(ids: unknown): boolean {
  return Array.isArray(ids) && ids.some((d) => ADULT_DESCRIPTORS.includes(d));
}

/**
 * Atalho que mostra os jogos adultos de novo, na Biblioteca e na Loja. Só mostra: quem esconde é o
 * botão de pânico, e uma tecla que alternasse revelaria os jogos se apertada às pressas com eles já
 * escondidos. A letra vale pelo que está escrito na tecla (key), e pela posição (code) em teclados sem
 * letras latinas. Ctrl+Alt fica de fora porque é o AltGr dos teclados ABNT.
 */
export const ADULT_HOTKEY_LABEL = 'Ctrl+Shift+A';

export function isAdultHotkey(e: Pick<KeyboardEvent, 'key' | 'code' | 'ctrlKey' | 'shiftKey' | 'altKey' | 'metaKey'>): boolean {
  if (!e.ctrlKey || !e.shiftKey || e.altKey || e.metaKey) return false;
  const key = typeof e.key === 'string' ? e.key : '';
  return /^[a-z]$/i.test(key) ? key.toLowerCase() === 'a' : e.code === 'KeyA';
}

/**
 * Configuração do plugin no Millennium, que os dois lados leem. A Biblioteca grava "esconder
 * adultos" a cada mudança; a loja grava como foi a última página dela com jogos.
 * hideOnStart: "Esconder ao abrir a Steam", gravado pela Biblioteca. O backend (backend/main.lua) lê
 * ao carregar, antes de qualquer página, liga hideAdult e grava a hora em hiddenOnStartAt (ms).
 */
export const HIDE_ADULT_CONFIG_KEY = 'hideAdult';
export const STORE_STATUS_CONFIG_KEY = 'storeStatus';
export const HIDE_ON_START_CONFIG_KEY = 'hideOnStart';
export const HIDDEN_ON_START_AT_CONFIG_KEY = 'hiddenOnStartAt';

/**
 * Como foi a última página da loja com jogos. Sem nomes nem IDs de jogos.
 * games: jogos diferentes na página · lookup: a loja respondeu quais são adultos.
 */
export interface StoreStatus {
  at: number;
  games: number;
  lookup: 'ok' | 'failed';
}

export function parseStoreStatus(value: unknown): StoreStatus | null {
  const v = typeof value === 'string' ? safeJson(value) : value;
  if (!v || typeof v !== 'object') return null;
  const { at, games, lookup } = v as Record<string, unknown>;
  if (typeof at !== 'number' || typeof games !== 'number') return null;
  if (lookup !== 'ok' && lookup !== 'failed') return null;
  return { at, games, lookup };
}

function safeJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}
