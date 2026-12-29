// Save State for Steam — ponto de entrada do frontend (roda no SharedJSContext da Steam).
import { definePlugin } from 'millennium';
import { applyHideOnStart, startAdultFilter, watchSharedHide } from './adult-filter';
import { NotificationMenu } from './adult-notifications';
import { watchStoreStatus } from './diagnostics';
import { readUserCollections } from './collections';
import { PanicButton } from './panic-button';
import { SettingsPanel } from './settings';

/**
 * Componentes que os patches do backend (backend/main.lua) inserem na UI da Steam:
 *   PanicButton → olho riscado no topo da lista de jogos: esconde os jogos na hora
 *   NotificationMenu → filtro de promoções no menu do sino
 */
/** @ffi */
export const SaveStateHooks = { PanicButton, NotificationMenu };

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
  // O filtro liga assim que a Steam carregar as coleções.
  const boot = () => {
    if (!readUserCollections()) {
      setTimeout(boot, 1000);
      return;
    }
    startAdultFilter();
    // Depois de startAdultFilter: ao iniciar vale a preferência daqui, que ele acabou de gravar.
    watchSharedHide();
  };
  boot();
  watchStoreStatus();

  return {
    title: 'Save State for Steam',
    icon: <Icon />,
    content: <SettingsPanel />,
  };
});
