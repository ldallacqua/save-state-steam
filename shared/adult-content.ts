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
 * adultos" a cada mudança; a loja grava como foi a última página dela com jogos.
 */
export const HIDE_ADULT_CONFIG_KEY = 'hideAdult';
export const STORE_STATUS_CONFIG_KEY = 'storeStatus';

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
