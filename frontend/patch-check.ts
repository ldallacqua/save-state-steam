// Save State for Steam — confere se os patches do backend entraram no código que a Steam carregou.
//
// O Millennium aplica os patches no texto do sp.js antes de a Steam carregar o arquivo. Se um patch
// deixa o arquivo inválido, ele serve o original e descarta todos. Se a Steam mudou, o patch que
// não encaixa fica de fora. Nos dois casos as partes da UI nunca são chamadas, e o diagnóstico
// ficaria em "Aguardando" para sempre. Aqui lemos o código das funções dos módulos da Steam
// (webpackChunksteamui) e procuramos o trecho que cada patch insere.
//
// PATCH_MARKERS precisa acompanhar os patches de backend/main.lua: o teste do harness confere que
// cada patch tem exatamente um marcador e que o marcador está no texto que ele insere.

/** Partes do diagnóstico que dependem de patch. rowArt depende de quatro. */
export type PatchedPart = 'rowBadge' | 'statusPicker' | 'contextMenu' | 'rowArt' | 'coverSize' | 'panicButton' | 'notifications';

export const PATCH_MARKERS: readonly { patch: number; parts: readonly PatchedPart[]; marker: string }[] = [
  { patch: 1, parts: ['rowBadge', 'rowArt'], marker: 'SaveStateHooks?.RowBadge' },
  { patch: 2, parts: ['statusPicker'], marker: 'SaveStateHooks?.StatusPicker' },
  { patch: 3, parts: ['contextMenu'], marker: 'SaveStateHooks?.ContextMenuItems' },
  { patch: 4, parts: ['rowArt'], marker: 'SaveStateHooks?.rowArtClass' },
  { patch: 5, parts: ['rowArt'], marker: 'SaveStateHooks?.gameRowHeight' },
  { patch: 6, parts: ['coverSize'], marker: 'SaveStateHooks?.CoverSizePicker' },
  { patch: 7, parts: ['panicButton'], marker: 'SaveStateHooks?.PanicButton' },
  { patch: 8, parts: ['rowArt'], marker: 'SaveStateHooks?.gameRowsChanged' },
  { patch: 9, parts: ['notifications'], marker: 'SaveStateHooks?.NotificationMenu' },
];

// Trechos da Steam que existem com ou sem os patches (vêm dos finds). Sem nenhum deles, o que lemos
// não é o código da biblioteca, e não dá para afirmar que os patches faltam.
const STEAM_LANDMARKS = ['AppButtonsContainer', 'RowHeightMeasure', 'CollectionsButton', 'onVisibleCallback'];

/** ok: todos entraram · missing: a Steam carregou sem algum · unknown: não deu para ler o código da Steam */
export type PatchScan =
  | { state: 'ok'; applied: number; total: number }
  | { state: 'missing'; applied: number; total: number; missing: readonly number[] }
  | { state: 'unknown'; reason: 'no-webpack' | 'no-steam-code' | 'error' };

let cached: PatchScan | null = null;
let cachedChunks = -1;

/** Lido uma vez. Sem todos os patches, lê de novo quando a Steam carrega mais um arquivo de código. */
export function getPatchScan(): PatchScan {
  const chunks = (window as any).webpackChunksteamui; // eslint-disable-line @typescript-eslint/no-explicit-any
  const count = Array.isArray(chunks) ? chunks.length : 0;
  if (cached && (cached.state === 'ok' || count === cachedChunks)) return cached;
  cachedChunks = count;
  try {
    cached = scan(chunks);
  } catch {
    cached = { state: 'unknown', reason: 'error' };
  }
  return cached;
}

function scan(chunks: unknown): PatchScan {
  if (!Array.isArray(chunks)) return { state: 'unknown', reason: 'no-webpack' };
  const found = new Set<number>();
  const toSource = Function.prototype.toString;
  let steam = false;
  // Cada item é [ids, módulos, runtime?]. Só os módulos têm o código da Steam.
  outer: for (const chunk of chunks) {
    const modules = Array.isArray(chunk) ? chunk[1] : undefined;
    if (!modules || typeof modules !== 'object') continue;
    for (const id of Object.keys(modules)) {
      const factory = modules[id];
      if (typeof factory !== 'function') continue;
      let source: string;
      try {
        source = toSource.call(factory);
      } catch {
        continue;
      }
      if (!steam && STEAM_LANDMARKS.some((l) => source.includes(l))) steam = true;
      if (source.includes('SaveStateHooks')) {
        for (const p of PATCH_MARKERS) if (source.includes(p.marker)) found.add(p.patch);
      }
      if (steam && found.size === PATCH_MARKERS.length) break outer;
    }
  }
  const total = PATCH_MARKERS.length;
  if (found.size === total) return { state: 'ok', applied: total, total };
  if (!steam) return { state: 'unknown', reason: 'no-steam-code' };
  return { state: 'missing', applied: found.size, total, missing: PATCH_MARKERS.filter((p) => !found.has(p.patch)).map((p) => p.patch) };
}

/** Patches que faltam a uma parte da UI, pelo número. Vazio quando estão todos ou não deu para ler. */
export function missingPatchesFor(part: PatchedPart): number[] {
  const s = getPatchScan();
  if (s.state !== 'missing') return [];
  return PATCH_MARKERS.filter((p) => p.parts.includes(part) && s.missing.includes(p.patch)).map((p) => p.patch);
}
