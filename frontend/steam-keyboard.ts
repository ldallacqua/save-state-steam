// Teclado dentro da Steam.
//
// A Steam tem um "simulador de controle": um listener de keydown na captura da janela que
// transforma Esc, Enter, setas, Backspace e F1–F9 em botões de controle e chama
// stopPropagation. Por isso o onKeyDown do React nunca recebe essas teclas.
//
// O mesmo módulo exporta uma função que pausa o simulador numa janela e devolve outra para
// retomar (a Steam usa isso nos próprios campos e popups). Achamos esse módulo pela classe do
// simulador, que tem um método com nome estável: BShouldSwallowEventForTextInputWorkaround.
import * as Millennium from 'millennium';

type PauseFn = (win: Window) => () => void;

let cached: PauseFn | null | undefined;

function isSimulatorClass(v: unknown): boolean {
  try {
    return typeof v === 'function' && typeof (v as any).prototype?.BShouldSwallowEventForTextInputWorkaround === 'function';
  } catch {
    return false;
  }
}

/** A função de pausar: 1 argumento (a janela), soma 1 num contador por janela e devolve o "retomar". */
function isPauseFn(v: unknown): v is PauseFn {
  if (typeof v !== 'function' || v.length !== 1 || isSimulatorClass(v)) return false;
  try {
    return /\(\s*\w+\.get\(\s*\w+\s*\)\s*\?\?\s*0\s*\)\s*\+\s*1/.test(Function.prototype.toString.call(v));
  } catch {
    return false;
  }
}

function findPauseFn(): PauseFn | null {
  const api = Millennium as any;
  let mod: any;
  try {
    if (typeof api.findModuleDetailsByExport === 'function') {
      mod = api.findModuleDetailsByExport((e: unknown) => isSimulatorClass(e))?.[0];
    }
    if (!mod && typeof api.findModule === 'function') {
      mod = api.findModule((m: any) => {
        try {
          return !!m && typeof m === 'object' && Object.values(m).some(isSimulatorClass);
        } catch {
          return false;
        }
      });
    }
  } catch {
    return null;
  }
  if (!mod || typeof mod !== 'object') return null;
  for (const key of Object.keys(mod)) {
    let v: unknown;
    try {
      v = mod[key];
    } catch {
      continue;
    }
    if (isPauseFn(v)) return v;
  }
  return null;
}

/**
 * Pausa o simulador de controle da Steam nesta janela. Devolve a função que retoma.
 * Se não achar (outra versão da Steam), não faz nada: o menu continua funcionando pelo
 * listener de captura, só que a Steam também vê a tecla.
 */
export function pauseSteamKeyboardSimulator(win: Window): () => void {
  if (cached === undefined) cached = findPauseFn();
  if (!cached) return () => {};
  try {
    const resume = cached(win);
    return typeof resume === 'function' ? resume : () => {};
  } catch {
    return () => {};
  }
}

/** Só para diagnóstico/testes: achou a função da Steam? */
export function hasSteamKeyboardPause(): boolean {
  if (cached === undefined) cached = findPauseFn();
  return !!cached;
}
