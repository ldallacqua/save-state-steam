// Save State for Steam — troca a página da janela principal da Steam.
import * as Millennium from 'millennium';

/** Pelo Millennium e, sem ele, pelo histórico da própria Steam. */
export function navigate(path: string) {
  try {
    const nav = (Millennium as any).Navigation;
    if (typeof nav?.Navigate === 'function') {
      nav.Navigate(path);
      return;
    }
  } catch {
    /* tenta o histórico da Steam */
  }
  try {
    (window as any).MainWindowBrowserManager?.m_history?.push?.(path);
  } catch (e) {
    console.error('[save-state-steam] não deu para trocar de página', e);
  }
}
