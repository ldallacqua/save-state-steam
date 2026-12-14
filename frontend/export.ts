// Save State for Steam — exportar a lista de jogos em CSV.
//
// Para mandar a uma IA e pedir ajuda para escolher o próximo jogo: uma linha por jogo, com o status,
// a nota que você deu, as outras coleções, as horas jogadas e a última vez que foi aberto. O frontend monta o arquivo e o
// backend (save_games_csv em backend/main.lua) grava na pasta Downloads, porque a Biblioteca da
// Steam não baixa arquivos. Se a gravação falhar, o painel oferece copiar o mesmo texto.
//
// Fica de fora o que a Biblioteca também esconde: jogos ocultos e, com o filtro ligado, os adultos.
import { isFiltered, isHidingAdult } from './adult-filter';
import { getStatusDefs, getStatusesForApp, isStatusCollectionId, readUserCollections, staticCollections, type StatusDef } from './collections';
import { reportExport } from './diagnostics';
import { getScore, getScoresState, loadScores } from './scores';

/** Campos do CAppOverview da Steam que entram no arquivo. Todos opcionais: a Steam muda entre versões. */
interface Overview {
  appid: number;
  display_name?: string;
  sort_as?: string;
  app_type?: number;
  visible_in_game_list?: boolean;
  minutes_playtime_forever?: unknown;
  minutes_playtime_last_two_weeks?: unknown;
  rt_last_time_played?: unknown;
  rt_original_release_date?: unknown;
  rt_steam_release_date?: unknown;
  metacritic_score?: unknown;
  review_percentage_without_bombs?: unknown;
  installed?: unknown;
  local_per_client_data?: { installed?: unknown };
  BIsAppBlocked?(): boolean;
}

/** EAppType da Steam: jogos entram sempre; programas, demos e atalhos só se tiverem status ou nota. */
const APP_GAME = 1;

type Row = Record<Column, string>;
type Column =
  | 'name' | 'status' | 'my_score' | 'hours_played' | 'last_played' | 'collections' | 'release_date'
  | 'installed' | 'metacritic' | 'steam_reviews_percent' | 'hours_last_2_weeks' | 'appid';

/** Ordem das colunas. As opcionais saem do arquivo quando ficam vazias em todos os jogos. */
const COLUMNS: { id: Column; optional?: true }[] = [
  { id: 'name' },
  { id: 'status' },
  { id: 'my_score', optional: true },
  { id: 'hours_played' },
  { id: 'last_played' },
  { id: 'collections', optional: true },
  { id: 'release_date', optional: true },
  { id: 'installed', optional: true },
  { id: 'metacritic', optional: true },
  { id: 'steam_reviews_percent', optional: true },
  { id: 'hours_last_2_weeks', optional: true },
  { id: 'appid' },
];

// ---------- formatação ----------
const pad = (n: number) => String(n).padStart(2, '0');

/** Data (AAAA-MM-DD) de um rt_* da Steam, em segundos. 0 ou ausente = vazio.
 *  Local para quando o jogo foi aberto. UTC para o lançamento, que é um dia do calendário: no
 *  horário de Brasília, a meia-noite UTC cairia no dia anterior. */
function day(seconds: unknown, utc = false): string {
  const s = Number(seconds);
  if (!Number.isFinite(s) || s <= 0) return '';
  const d = new Date(s * 1000);
  return utc
    ? `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`
    : `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** Minutos → horas com uma casa. Qualquer tempo jogado aparece (no mínimo 0.1). */
function hours(minutes: unknown): string {
  if (minutes === undefined || minutes === null || minutes === '') return '';
  const m = Number(minutes);
  if (!Number.isFinite(m) || m < 0) return '';
  return m === 0 ? '0' : String(Math.max(0.1, Math.round(m / 6) / 10));
}

/** Nota de 1 a 100; 0 é "sem nota" para a Steam. */
function score(value: unknown): string {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 && n <= 100 ? String(Math.round(n)) : '';
}

function installed(ov: Overview): string {
  const flag = ov.local_per_client_data?.installed ?? ov.installed;
  return typeof flag === 'boolean' ? (flag ? 'yes' : 'no') : '';
}

// Um nome que começa com = + - @ viraria fórmula numa planilha: o apóstrofo mantém como texto.
const FORMULA = /^[=+\-@\t\r]/;

/** Campo CSV (RFC 4180): aspas quando há vírgula, aspas, quebra de linha ou espaço nas pontas. */
export function csvCell(value: string): string {
  const text = FORMULA.test(value) ? `'${value}` : value;
  return /[",\r\n]|^\s|\s$/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

// ---------- leitura da biblioteca ----------
const allApps = (): Overview[] => (((window as any).appStore?.allApps as Overview[] | undefined) ?? []).filter(Boolean);

/** Mesmo critério da Biblioteca: fora os ocultos, os bloqueados (Modo Família) e, com o filtro, os adultos (e os privados, se incluídos). */
function visible(ov: Overview, hidden: ReadonlySet<number> | undefined): boolean {
  if (ov.visible_in_game_list === false) return false;
  if (hidden?.has(ov.appid)) return false;
  if (isHidingAdult() && isFiltered(ov)) return false;
  return !ov.BIsAppBlocked?.();
}

type SteamCollection = NonNullable<ReturnType<typeof readUserCollections>>[number];
const appsOf = (c: SteamCollection | undefined): ReadonlySet<number> | undefined =>
  c ? new Set(c.apps.keys()) : undefined;

/** appid → nomes das coleções comuns (as que não são status), com Favoritos. */
function otherCollections(collections: SteamCollection[]): Map<number, string[]> {
  const byApp = new Map<number, string[]>();
  const favorite = collections.find((c) => c?.id === 'favorite');
  const ordinary = staticCollections(collections)
    .filter((c) => !isStatusCollectionId(c.id))
    .sort((a, b) => a.displayName.localeCompare(b.displayName));
  for (const c of favorite ? [favorite, ...ordinary] : ordinary) {
    for (const appid of c.apps.keys()) {
      const names = byApp.get(appid);
      if (names) names.push(c.displayName);
      else byApp.set(appid, [c.displayName]);
    }
  }
  return byApp;
}

export interface GamesCsv {
  csv: string;
  games: number;
}

/** Monta o CSV com os jogos da Biblioteca, na ordem do menu Status e depois por nome.
 *  undefined enquanto a Steam ainda não carregou as coleções. */
export function buildGamesCsv(): GamesCsv | undefined {
  const collections = readUserCollections();
  if (!collections) return undefined;
  const defs = getStatusDefs(true);
  const rank = new Map(defs.map((d, i) => [d.collectionId, i]));
  const hidden = appsOf(collections.find((c) => c?.id === 'hidden'));
  const others = otherCollections(collections);

  const entries: { rank: number; sort: string; row: Row }[] = [];
  for (const ov of allApps()) {
    try {
      if (typeof ov.appid !== 'number') continue;
      const statuses: readonly StatusDef[] = getStatusesForApp(ov.appid);
      const mine = getScore(ov.appid);
      if (ov.app_type !== APP_GAME && statuses.length === 0 && mine === null) continue;
      if (!visible(ov, hidden)) continue;
      const name = ov.display_name || `App ${ov.appid}`;
      entries.push({
        rank: statuses.length ? Math.min(...statuses.map((s) => rank.get(s.collectionId) ?? defs.length)) : defs.length,
        sort: ov.sort_as || name,
        row: {
          name,
          // Em conflito, todos os status, como o seletor mostra.
          status: statuses.map((s) => s.name).join(' + '),
          // 0 é nota; sem nota fica vazio.
          my_score: mine === null ? '' : String(mine),
          hours_played: hours(ov.minutes_playtime_forever),
          last_played: day(ov.rt_last_time_played),
          collections: (others.get(ov.appid) ?? []).join('; '),
          release_date: day(ov.rt_original_release_date, true) || day(ov.rt_steam_release_date, true),
          installed: installed(ov),
          metacritic: score(ov.metacritic_score),
          steam_reviews_percent: score(ov.review_percentage_without_bombs),
          hours_last_2_weeks: hours(ov.minutes_playtime_last_two_weeks),
          appid: String(ov.appid),
        },
      });
    } catch {
      /* um jogo com dados estranhos não derruba o arquivo inteiro */
    }
  }
  entries.sort((a, b) => a.rank - b.rank || a.sort.localeCompare(b.sort, undefined, { sensitivity: 'base' }));

  const columns = COLUMNS.filter((c) => !c.optional || entries.some((e) => e.row[c.id] !== '')).map((c) => c.id);
  const lines = [columns.join(','), ...entries.map((e) => columns.map((c) => csvCell(e.row[c])).join(','))];
  // BOM: o Excel abre os acentos certos. CRLF: o padrão do CSV.
  return { csv: '\uFEFF' + lines.join('\r\n') + '\r\n', games: entries.length };
}

// ---------- gravar (backend) e abrir a pasta ----------
/** saved: o backend gravou · loading: a Steam ainda não carregou as coleções · failed: não gravou; csv para copiar */
export type ExportResult =
  | { status: 'saved'; path: string; file: string; folder: string; games: number; noScores: boolean }
  | { status: 'loading' }
  | { status: 'failed'; csv: string };

/** Pasta e nome do arquivo de um caminho do Windows ou do Linux. */
function splitPath(path: string): { folder: string; file: string } {
  const cut = Math.max(path.lastIndexOf('\\'), path.lastIndexOf('/'));
  return { folder: path.slice(0, cut), file: path.slice(cut + 1) };
}

export async function exportGames(): Promise<ExportResult> {
  // As notas carregam ao abrir a Steam. Se ainda estiverem carregando (ou falharam), espera/tenta de novo.
  await loadScores();
  const built = buildGamesCsv();
  if (!built) return { status: 'loading' };
  let path: unknown;
  try {
    // backend.*: as funções ---@ffi de backend/main.lua (o Starlight gera os tipos). Os argumentos vão na ordem.
    path = await backend.save_games_csv(built.csv);
  } catch (e) {
    console.error('[save-state-steam] não deu para gravar o CSV', e);
    reportExport('backend-error');
    return { status: 'failed', csv: built.csv };
  }
  if (typeof path !== 'string' || !path) {
    reportExport('not-saved');
    return { status: 'failed', csv: built.csv };
  }
  reportExport(null);
  return { status: 'saved', path, ...splitPath(path), games: built.games, noScores: getScoresState() !== 'ready' };
}

type SteamSystem = { OpenLocalDirectoryInSystemExplorer?(path: string): unknown };
const steamSystem = (): SteamSystem | undefined => (window as any).SteamClient?.System;

/** A Steam abre a pasta no Explorer (ou no gerenciador de arquivos do Linux). */
export const canOpenFolder = () => typeof steamSystem()?.OpenLocalDirectoryInSystemExplorer === 'function';

export function openFolder(folder: string): boolean {
  try {
    steamSystem()?.OpenLocalDirectoryInSystemExplorer?.(folder);
    return true;
  } catch (e) {
    console.error('[save-state-steam] não deu para abrir a pasta do CSV', e);
    return false;
  }
}
