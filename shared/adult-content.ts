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
 * Configuração do plugin no Millennium, que os dois lados leem. A Biblioteca grava "esconder
 * adultos" a cada mudança; a loja grava como foi a última vez que abriu a lista de desejos.
 */
export const HIDE_ADULT_CONFIG_KEY = 'hideAdult';
export const WISHLIST_STATUS_CONFIG_KEY = 'wishlistStatus';

/**
 * Como foi a última lista de desejos aberta. Sem nomes nem IDs de jogos.
 * rows: jogos na tela · lookup: a loja respondeu quais são adultos · structure: 'missing' quando a
 * página tem links de jogos mas a extensão não achou as linhas (a Steam mudou a página).
 */
export interface WishlistStatus {
  at: number;
  rows: number;
  lookup: 'ok' | 'failed';
  structure: 'ok' | 'missing';
}

export function parseWishlistStatus(value: unknown): WishlistStatus | null {
  const v = typeof value === 'string' ? safeJson(value) : value;
  if (!v || typeof v !== 'object') return null;
  const { at, rows, lookup, structure } = v as Record<string, unknown>;
  if (typeof at !== 'number' || typeof rows !== 'number') return null;
  if (lookup !== 'ok' && lookup !== 'failed') return null;
  if (structure !== 'ok' && structure !== 'missing') return null;
  return { at, rows, lookup, structure };
}

function safeJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}
