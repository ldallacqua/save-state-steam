// Save State for Steam — tamanho das capas nas coleções e imagens (banners ou capas) na lista de jogos.
//
// Capas: a Steam já tem o "Tamanho de exibição" da Biblioteca (library_display_size: 0 automático,
// 1 pequeno, 2 médio, 3 grande), que a grade das coleções lê para medir cada capa. O seletor só
// grava esse valor pelo settingsStore da Steam: a grade se refaz sozinha e a escolha aparece
// também em Configurações → Biblioteca.
//
// Imagens na lista: a lista da esquerda é virtualizada, com altura fixa por linha. O patch 5
// pergunta aqui a altura das linhas de jogo, o patch 1 diz a cada linha qual imagem pedir
// ('banner' ou 'cover'), e o patch 4 troca o tipo de imagem do ícone (4) pelo do cabeçalho da loja
// (3, banner) ou pelo da capa em pé da Biblioteca (0, capa). É o mesmo componente de imagem da
// Steam, então artes personalizadas (SteamGridDB, por exemplo) também aparecem.
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { Boundary, ensureStyles } from './components';
import { markRowArt, markSeen } from './diagnostics';
import { strings } from './localization';
import { readPreference, writePreference } from './preferences';

const { coverSize: text } = strings;

// =====================================================================
// Tamanho das capas
// =====================================================================
export const COVER_SIZES = [
  { value: 1, key: 'small' },
  { value: 2, key: 'medium' },
  { value: 3, key: 'large' },
] as const;

const DISPLAY_SIZE = 'library_display_size';
/** A Steam não avisa quem está fora dela quando a configuração muda: o seletor confere de tempos em tempos. */
const POLL_MS = 1000;

type ClientSetting = [unknown, ((value: unknown) => unknown) | undefined];
interface SteamSettingsStore {
  GetClientSetting?: (name: string) => ClientSetting | undefined;
}

const settingsStore = () => (window as { settingsStore?: SteamSettingsStore }).settingsStore;

/** Valor atual na Steam. undefined: esta versão da Steam não tem a configuração. */
export function readCoverSize(): number | undefined {
  try {
    const value = settingsStore()?.GetClientSetting?.(DISPLAY_SIZE)?.[0];
    return typeof value === 'number' ? value : undefined;
  } catch {
    return undefined;
  }
}

/** Grava pela própria Steam, que guarda e devolve o valor ao settingsStore. */
export function writeCoverSize(value: number): boolean {
  try {
    const set = settingsStore()?.GetClientSetting?.(DISPLAY_SIZE)?.[1];
    if (typeof set !== 'function') return false;
    Promise.resolve(set(value)).catch((e) => console.error('[save-state-steam] tamanho das capas', e));
    return true;
  } catch (e) {
    console.error('[save-state-steam] tamanho das capas', e);
    return false;
  }
}

function subscribeCoverSize(onChange: () => void) {
  const timer = setInterval(onChange, POLL_MS);
  return () => clearInterval(timer);
}

function CoverSizePickerInner() {
  const current = useSyncExternalStore(subscribeCoverSize, readCoverSize);
  // A Steam leva um instante para devolver o valor gravado: até lá, mostra a escolha.
  const [pending, setPending] = useState<number | null>(null);
  const ref = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => ensureStyles(ref.current?.ownerDocument));
  useEffect(() => {
    if (pending === null) return undefined;
    if (current === pending) {
      setPending(null);
      return undefined;
    }
    const t = setTimeout(() => setPending(null), 4000);
    return () => clearTimeout(t);
  }, [pending, current]);

  if (current === undefined) return null;
  const shown = pending ?? current;

  return (
    <div
      ref={ref}
      className="ss-size"
      role="group"
      aria-label={text.label}
      title={shown === 0 ? text.automatic : undefined}
      data-automatic={shown === 0 ? 'true' : undefined}
    >
      <span className="ss-size-heading" aria-hidden="true">
        {text.heading}
        {shown === 0 && <span className="ss-size-auto"> · {text.auto}</span>}
      </span>
      <span className="ss-size-options">
        {COVER_SIZES.map(({ value, key }) => (
          <button
            key={key}
            type="button"
            className="ss-size-option"
            data-size={key}
            aria-pressed={shown === value}
            aria-label={text[key]}
            title={text[key]}
            onClick={() => {
              if (shown !== value && writeCoverSize(value)) setPending(value);
            }}
          >
            {text.letters[key]}
          </button>
        ))}
      </span>
    </div>
  );
}

export function CoverSizePicker() {
  markSeen('coverSize', readCoverSize() === undefined ? 'no-setting' : null);
  return (
    <Boundary where="tamanho das capas" surface="coverSize">
      <CoverSizePickerInner />
    </Boundary>
  );
}

// =====================================================================
// Imagens na lista de jogos: ícones da Steam, banners ou capas
// =====================================================================
export type RowArtMode = 'icon' | 'banner' | 'cover';
export const ROW_ART_MODES: readonly RowArtMode[] = ['icon', 'banner', 'cover'];

/**
 * Altura das linhas de jogo em cada modo, com 2px de folga em cima e embaixo, como o ícone.
 * Banner: 77×36, a proporção 460×215 da loja. Capa: 28×42, a proporção 600×900 da Biblioteca.
 */
export const ROW_ART_HEIGHTS: Record<Exclude<RowArtMode, 'icon'>, number> = { banner: 40, cover: 46 };

const isRowArtMode = (value: unknown): value is RowArtMode => ROW_ART_MODES.includes(value as RowArtMode);

/** A lista de jogos da Steam (componente de classe): as linhas visíveis e o List do react-virtualized. */
interface GameList {
  visibleRows?: ArrayLike<{ bIsCollection?: boolean } | null | undefined>;
  m_listRef?: { current?: { recomputeRowHeights?: (index?: number) => void } | null };
}

const stored = readPreference<unknown>('row-art', 'icon');
let mode: RowArtMode = isRowArtMode(stored) ? stored : 'icon';
/** Listas que já perguntaram a altura. Uma lista fechada (sem List montado) sai no próximo refresh. */
const lists = new Set<GameList>();
let listSeen = false;
/**
 * Se a Steam avisa quando as linhas mudam (patch 8). Sem o aviso, as alturas guardadas ficariam velhas
 * ao abrir ou fechar uma coleção, e as linhas se sobreporiam: a lista fica com a altura e os ícones da Steam.
 */
let rowsSeen = false;
/** Tipo de cada linha (coleção ou jogo) da última vez que a lista avisou, para achar a primeira que mudou. */
const layouts = new WeakMap<GameList, boolean[]>();

const listeners = new Set<() => void>();
let version = 0;

export function subscribeLibraryView(l: () => void): () => void {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
}
export const getLibraryViewVersion = () => version;

export const getRowArt = () => mode;

export function setRowArt(next: RowArtMode) {
  if (!isRowArtMode(next) || next === mode) return;
  mode = next;
  try {
    writePreference('row-art', next);
  } catch {
    // Sem armazenamento: a escolha vale até reiniciar a Steam.
  }
  version++;
  listeners.forEach((l) => {
    try {
      l();
    } catch {
      /* ignora */
    }
  });
  refreshGameLists();
}

/** Patch 5: altura de cada linha de jogo. `list` é a lista que pergunta, guardada para refazer as alturas. */
export function gameRowHeight(list: GameList, base: number): number {
  if (list && typeof list === 'object') lists.add(list);
  listSeen = true;
  markRowArt('list');
  return mode !== 'icon' && rowsSeen ? ROW_ART_HEIGHTS[mode] : base;
}

/**
 * Patch 8: a Steam avisa que as linhas visíveis mudaram (coleção aberta ou fechada, filtro, ordem, jogo
 * mudando de coleção). A Steam usa 26px em toda linha e nunca refaz as alturas que o List guardou por
 * posição. Com banners ou capas, as linhas de jogo são mais altas que as de coleção, então as alturas
 * guardadas a partir da primeira linha que mudou de tipo são refeitas.
 */
export function gameRowsChanged(list: GameList) {
  if (!list || typeof list !== 'object') return;
  rowsSeen = true;
  markRowArt('rows');
  try {
    const kinds = Array.from(list.visibleRows ?? [], (row) => !!row?.bIsCollection);
    const before = layouts.get(list);
    layouts.set(list, kinds);
    lists.add(list);
    const view = list.m_listRef?.current;
    if (mode === 'icon' || !view) return;
    let from = 0;
    if (before) {
      while (from < kinds.length && from < before.length && kinds[from] === before[from]) from++;
      if (from === kinds.length && from === before.length) return; // mesmos tipos, só nomes ou jogos trocados
    }
    view.recomputeRowHeights?.(from);
  } catch (e) {
    console.error('[save-state-steam] linhas da lista', e);
  }
}

/**
 * Patch 1: qual imagem a linha pede no lugar do ícone ('banner' ou 'cover'), ou false para o ícone.
 * Só depois que a altura das linhas e o aviso de linhas mudadas também estão com a gente: uma capa numa
 * linha de 26px não cabe.
 */
export function rowArt(): Exclude<RowArtMode, 'icon'> | false {
  if (mode === 'icon') return false;
  markRowArt('row');
  return listSeen && rowsSeen ? mode : false;
}

/** Patch 4: classe da imagem quando ela vira banner ou capa. `kind` é o que a linha recebeu do patch 1. */
export function rowArtClass(base: string, kind?: unknown): string {
  markRowArt('art');
  return kind === 'cover' ? `${base} ss-row-art ss-row-art-cover` : `${base} ss-row-art`;
}

/** O List guarda as alturas medidas: avisa que mudaram e redesenha as linhas visíveis. */
function refreshGameLists() {
  for (const list of [...lists]) {
    try {
      const view = list.m_listRef?.current;
      // Sem List montado (biblioteca fechada): ao voltar, a lista pergunta a altura de novo.
      if (!view) lists.delete(list);
      else view.recomputeRowHeights?.(0);
    } catch (e) {
      console.error('[save-state-steam] altura das linhas', e);
    }
  }
}
