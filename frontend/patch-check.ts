// Save State for Steam — confere se os patches do backend entraram no código que a Steam carregou.
//
// O Millennium aplica os patches no texto dos arquivos de código da Steam antes de a Steam carregá-los.
// Se um patch deixa o arquivo inválido, ele serve o original e descarta todos. Se a Steam mudou, o
// patch que não encaixa fica de fora. Nos dois casos as partes da UI nunca são chamadas, e o
// diagnóstico ficaria em "Aguardando" para sempre. Aqui procuramos o trecho que cada patch insere:
//   - webpack (a Steam até dezembro de 2026): no código das funções dos módulos (webpackChunksteamui);
//   - módulos ES (depois): não há lista de módulos, então lemos o texto dos arquivos de código que a
//     página carregou. Só afirmamos o que o texto prova: sem nenhum marcador, pode ser uma cópia sem
//     os patches, e o resultado fica "Não verificado" em vez de acusar falta.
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
  | { state: 'unknown'; reason: 'no-webpack' | 'no-steam-code' | 'no-markers' | 'pending' | 'error' };

const TOTAL = PATCH_MARKERS.length;
let cached: PatchScan | null = null;
let cachedChunks = -1;

const listeners = new Set<() => void>();
/** Avisa quando a leitura dos arquivos (módulos ES) termina e o resultado muda. */
export function subscribePatchScan(l: () => void): () => void {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
}
function scanChanged() {
  listeners.forEach((l) => {
    try {
      l();
    } catch {
      /* ignora */
    }
  });
}

/** Lido uma vez. Sem todos os patches, lê de novo quando a Steam carrega mais um arquivo de código. */
export function getPatchScan(): PatchScan {
  if (cached?.state === 'ok') return cached;
  const chunks = (window as any).webpackChunksteamui; // eslint-disable-line @typescript-eslint/no-explicit-any
  if (Array.isArray(chunks)) return webpackScan(chunks);
  return moduleScan();
}

// ---------- webpack ----------
function webpackScan(chunks: unknown[]): PatchScan {
  if (cached && cachedChunks === chunks.length) return cached;
  cachedChunks = chunks.length;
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
      if (steam && found.size === TOTAL) break outer;
    }
  }
  return summarize(steam, found, 'no-steam-code');
}

function summarize(steam: boolean, found: ReadonlySet<number>, none: 'no-steam-code' | 'no-markers'): PatchScan {
  if (found.size === TOTAL) return { state: 'ok', applied: TOTAL, total: TOTAL };
  if (!steam) return { state: 'unknown', reason: 'no-steam-code' };
  if (found.size === 0 && none === 'no-markers') return { state: 'unknown', reason: 'no-markers' };
  return { state: 'missing', applied: found.size, total: TOTAL, missing: PATCH_MARKERS.filter((p) => !found.has(p.patch)).map((p) => p.patch) };
}

// ---------- módulos ES ----------
// Os arquivos de código da Steam que esta página carregou: library.js importa os chunk~xxxx.js.
const STEAM_CODE_FILE = /\/(?:sp|chunk~[0-9a-f]+)\.js(?:[?#]|$)/;
/** Por arquivo: se é código da biblioteca e quais patches estão nele. */
const sources = new Map<string, { steam: boolean; found: readonly number[] }>();
let reading: Promise<void> | null = null;

function loadedCodeFiles(): string[] {
  const urls = new Set<string>();
  try {
    for (const e of performance.getEntriesByType('resource')) if (STEAM_CODE_FILE.test(e.name)) urls.add(e.name);
  } catch {
    /* sem a lista de recursos */
  }
  try {
    document.querySelectorAll<HTMLScriptElement | HTMLLinkElement>('script[src],link[rel="modulepreload"][href]').forEach((el) => {
      const url = el instanceof HTMLScriptElement ? el.src : el.href;
      if (url && STEAM_CODE_FILE.test(url)) urls.add(url);
    });
  } catch {
    /* sem o documento */
  }
  return [...urls];
}

async function readFiles(urls: readonly string[]): Promise<void> {
  for (const url of urls) {
    // Todos achados: os outros arquivos não mudam a resposta.
    if (foundSoFar().size === TOTAL) return;
    let entry = { steam: false, found: [] as number[] };
    try {
      const res = await fetch(url, { cache: 'force-cache' });
      const text = res.ok ? await res.text() : '';
      entry = {
        steam: STEAM_LANDMARKS.some((l) => text.includes(l)),
        found: text.includes('SaveStateHooks') ? PATCH_MARKERS.filter((p) => text.includes(p.marker)).map((p) => p.patch) : [],
      };
    } catch {
      /* arquivo que não deu para ler: não conta */
    }
    sources.set(url, entry);
  }
}

function foundSoFar(): Set<number> {
  const found = new Set<number>();
  for (const s of sources.values()) s.found.forEach((p) => found.add(p));
  return found;
}

function moduleScan(): PatchScan {
  const urls = loadedCodeFiles();
  const fresh = urls.filter((u) => !sources.has(u));
  if (fresh.length && !reading && foundSoFar().size < TOTAL) {
    reading = readFiles(fresh)
      .catch((): void => undefined)
      .finally(() => {
        reading = null;
        scanChanged();
      });
  }
  if (!urls.length && !sources.size) return { state: 'unknown', reason: 'no-webpack' };
  if (reading && !sources.size) return { state: 'unknown', reason: 'pending' };
  let steam = false;
  for (const s of sources.values()) steam ||= s.steam;
  const result = summarize(steam, foundSoFar(), 'no-markers');
  // Enquanto ainda lê, só o resultado completo vale: um arquivo a mais pode trazer o que falta.
  if (reading && result.state !== 'ok') return { state: 'unknown', reason: 'pending' };
  if (result.state === 'ok') cached = result;
  return result;
}

/** Patches que faltam a uma parte da UI, pelo número. Vazio quando estão todos ou não deu para ler. */
export function missingPatchesFor(part: PatchedPart): number[] {
  const s = getPatchScan();
  if (s.state !== 'missing') return [];
  return PATCH_MARKERS.filter((p) => p.parts.includes(part) && s.missing.includes(p.patch)).map((p) => p.patch);
}
