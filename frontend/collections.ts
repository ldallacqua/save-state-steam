// Save State for Steam — o que a extensão lê das coleções da Steam: se já carregaram e quais jogos estão
// na coleção "Ignored". Também avisa a interface quando algo muda. Nada aqui grava em coleção nenhuma.

interface SteamCollection {
  id: string;
  displayName: string;
  apps: ReadonlySet<number> | ReadonlyMap<number, unknown>;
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

/** A Steam publica o store antes de inicializar os dados usados pelos getters. */
export function readUserCollections(): SteamCollection[] | undefined {
  try {
    const cs = window.collectionStore;
    if (!cs || ('collectionsFromStorage' in cs && !cs.collectionsFromStorage)) return undefined;
    const collections = cs.userCollections;
    return Array.isArray(collections) ? collections : undefined;
  } catch {
    return undefined;
  }
}

/** O nome que o usuário dá à coleção, em qualquer idioma. Maiúsculas não importam. */
export const IGNORED_NAME = 'Ignored';
const isIgnored = (c: SteamCollection) =>
  !window.collectionStore?.BIsSystemCollectionId?.(c.id) && c.displayName.trim().toLowerCase() === IGNORED_NAME.toLowerCase();

/** Os jogos da coleção Ignored. null: ela não existe · undefined: a Steam ainda não carregou as coleções. */
export function readIgnored(): ReadonlySet<number> | null | undefined {
  try {
    const found = readUserCollections()?.filter((c) => c && isIgnored(c));
    if (!found) return undefined;
    return found.length ? new Set(found.flatMap((c) => [...c.apps.keys()])) : null;
  } catch {
    return undefined;
  }
}

// ---------- assinatura de mudanças (para re-render) ----------
type Listener = () => void;
const listeners = new Set<Listener>();
let version = 0;

export function notify() {
  version++;
  listeners.forEach((l) => {
    try {
      l();
    } catch {
      /* ignora */
    }
  });
}

export function subscribe(l: Listener): () => void {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
}

export const getVersion = () => version;
