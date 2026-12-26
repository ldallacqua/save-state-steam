// Save State for Steam — ponto de entrada do frontend (roda no SharedJSContext da Steam).
import { definePlugin } from 'millennium';
import { applyHideOnStart, startAdultFilter, watchSharedHide } from './adult-filter';
import { NotificationMenu } from './adult-notifications';
import { watchStoreStatus } from './diagnostics';
import { startAutoHold } from './auto-hold';
import { readUserCollections, start } from './collections';
import { ContextMenuItems } from './context-menu';
import { RowBadge, StatusPicker } from './components';
import { CoverSizePicker, gameRowHeight, gameRowsChanged, rowArt, rowArtClass } from './library-view';
import { PanicButton } from './panic-button';
import { startScoreSync } from './score-sync';
import { loadScores } from './scores';
import { SettingsPanel } from './settings';

/**
 * Componentes que os patches do backend (backend/main.lua) inserem na UI da Steam:
 *   RowBadge     → fim de cada linha da lista de jogos
 *   StatusPicker → barra do botão Jogar, na página do jogo
 *   ContextMenuItems → submenu "Status ▸" no menu do botão direito (troca Adicionar a / Remover de)
 *   CoverSizePicker  → P/M/G no cabeçalho das coleções, ao lado de "Ordenar por"
 *   rowArt, rowArtClass, gameRowHeight, gameRowsChanged → banners ou capas no lugar dos ícones da lista de jogos
 *   PanicButton → olho riscado no topo da lista de jogos: esconde os jogos adultos na hora
 *   NotificationMenu → filtro de promoções no menu do sino
 */
/** @ffi */
export const SaveStateHooks = { RowBadge, StatusPicker, ContextMenuItems, CoverSizePicker, rowArt, rowArtClass, gameRowHeight, gameRowsChanged, PanicButton, NotificationMenu };

const Icon = () => (
  <svg viewBox="0 0 16 16" width="16" height="16" style={{ marginRight: 5 }} aria-hidden="true">
    <rect x="1.5" y="2" width="3.5" height="12" rx="1" fill="#9bd13c" />
    <rect x="6.25" y="4" width="3.5" height="10" rx="1" fill="#7a9cff" />
    <rect x="11" y="3" width="3.5" height="11" rx="1" fill="#3ecfa8" />
  </svg>
);

export default definePlugin(() => {
  // "Esconder ao abrir a Steam": antes de tudo, sem esperar as coleções.
  applyHideOnStart();
  // Liga o status exclusivo, o observador de mudanças, o filtro de jogos adultos e a
  // pausa automática assim que a Steam carregar as coleções.
  const boot = () => {
    if (!readUserCollections()) {
      setTimeout(boot, 1000);
      return;
    }
    start();
    startAdultFilter();
    // Depois de startAdultFilter: ao iniciar vale a preferência daqui, que ele acabou de gravar.
    watchSharedHide();
    startAutoHold();
  };
  boot();
  watchStoreStatus();
  // Notas dos jogos: o arquivo do backend, lido uma vez.
  void loadScores();
  // E as mesmas notas no Save State, se este PC estiver conectado a uma conta.
  void startScoreSync();

  return {
    title: 'Save State for Steam',
    icon: <Icon />,
    content: <SettingsPanel />,
  };
});
