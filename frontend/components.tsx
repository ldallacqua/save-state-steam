// Save State for Steam — o que todo componente nosso dentro da Steam usa.
import { Component, type ReactNode } from 'react';
import { attachAdultHotkey } from './adult-hotkey';
import { reportRenderError, type Surface } from './diagnostics';
import { SAVE_STATE_CSS } from './styles.generated';

// A Steam desenha em mais de uma janela, cada uma com o próprio documento.
const styledDocs = new WeakSet<Document>();
export function ensureStyles(doc: Document | null | undefined) {
  if (!doc || styledDocs.has(doc)) return;
  styledDocs.add(doc);
  attachAdultHotkey(doc.defaultView);
  if (doc.getElementById('save-state-steam-css')) return;
  const el = doc.createElement('style');
  el.id = 'save-state-steam-css';
  el.textContent = SAVE_STATE_CSS;
  (doc.head ?? doc.documentElement).appendChild(el);
}

/** Um erro nosso nunca pode derrubar a interface da Steam. */
export class Boundary extends Component<{ where: string; surface: Surface; children?: ReactNode; fallback?: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidCatch(error: unknown) {
    console.error(`[save-state-steam] erro em ${this.props.where}`, error);
    reportRenderError(this.props.surface, error);
  }
  render() {
    return this.state.failed ? this.props.fallback ?? null : this.props.children;
  }
}
