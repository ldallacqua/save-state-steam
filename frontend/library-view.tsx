// Save State for Steam — tamanho das capas nas coleções e banners na lista de jogos.
//
// Capas: a Steam já tem o "Tamanho de exibição" da Biblioteca (library_display_size: 0 automático,
// 1 pequeno, 2 médio, 3 grande), que a grade das coleções lê para medir cada capa. O seletor só
// grava esse valor pelo settingsStore da Steam: a grade se refaz sozinha e a escolha aparece
// também em Configurações → Biblioteca.
//
// Banners: a lista da esquerda é virtualizada, com altura fixa por linha. O patch 5 pergunta aqui
// a altura das linhas de jogo, o patch 1 diz a cada linha se ela deve pedir o banner, e o patch 4
// troca o tipo de imagem do ícone (4) pelo do cabeçalho da loja (3). É o mesmo componente de
// imagem da Steam, então artes personalizadas (SteamGridDB, por exemplo) também aparecem.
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
// Banners na lista de jogos
// =====================================================================
/** 36px de banner (≈77px de largura, a proporção 460×215 da loja) + 2px de folga em cima e embaixo, como o ícone. */
export const BANNER_ROW_HEIGHT = 40;

/** A lista de jogos da Steam (componente de classe). Só o List do react-virtualized interessa. */
interface GameList {
  m_listRef?: { current?: { recomputeRowHeights?: (index?: number) => void } | null };
}

let banners = readPreference<boolean>('row-banners', false) === true;
/** Listas que já perguntaram a altura. Uma lista fechada (sem List montado) sai no próximo refresh. */
const lists = new Set<GameList>();
let listSeen = false;

const listeners = new Set<() => void>();
let version = 0;

export function subscribeLibraryView(l: () => void): () => void {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
}
export const getLibraryViewVersion = () => version;

export const getRowBanners = () => banners;

export function setRowBanners(on: boolean) {
  if (on === banners) return;
  banners = on;
  try {
    writePreference('row-banners', on);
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
  return banners ? BANNER_ROW_HEIGHT : base;
}

/** Patch 1: a linha pede o banner? Só quando a altura das linhas também está com a gente. */
export function rowArt(): boolean {
  if (!banners) return false;
  markRowArt('row');
  return listSeen;
}

/** Patch 4: classe da imagem quando ela vira banner. */
export function rowArtClass(base: string): string {
  markRowArt('art');
  return `${base} ss-row-art`;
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
