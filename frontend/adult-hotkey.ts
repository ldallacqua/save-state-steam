// Save State for Steam — atalho que mostra os jogos adultos de novo (Ctrl+Shift+A).
//
// Faz o mesmo que desligar "Esconder jogos adultos" nas configurações, de qualquer tela da
// Biblioteca. Só mostra (o porquê está em shared/adult-content.ts). Na Loja, quem ouve a tecla é a
// própria página (webkit/index.ts): ela tem outro documento, e a tecla não chega até aqui.
//
// O listener fica em cada janela onde a extensão desenha algo (a principal, a das configurações, os
// menus): ensureStyles chama attachAdultHotkey ao preparar o documento. Fica na captura, como o
// simulador de controle da Steam, que só mexe em Esc, Enter, setas, Backspace e F1–F9.
import { isAdultHotkey } from '../shared/adult-content';
import { isHidingAdult, setHideAdult } from './adult-filter';
import { markSeen } from './diagnostics';

const attached = new WeakSet<Window>();

function onKeyDown(e: KeyboardEvent) {
  if (!isAdultHotkey(e) || !isHidingAdult()) return;
  e.preventDefault();
  e.stopPropagation();
  try {
    setHideAdult(false);
  } catch (err) {
    console.error('[save-state-steam] atalho dos jogos adultos', err);
  }
}

/** Liga o atalho nesta janela (uma vez por janela). */
export function attachAdultHotkey(win: Window | null | undefined) {
  if (!win || attached.has(win)) return;
  try {
    win.addEventListener('keydown', onKeyDown, true);
    attached.add(win);
    markSeen('hotkey');
  } catch (e) {
    console.warn('[save-state-steam] não deu para ligar o atalho nesta janela', e);
  }
}
