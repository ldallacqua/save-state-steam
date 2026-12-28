// Save State for Steam — componentes encaixados na UI da Steam pelos patches do backend.
import {
  Component,
  CSSProperties,
  Fragment,
  ReactNode,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import { attachAdultHotkey } from './adult-hotkey';
import { getStatusDefs, getStatusesForApp, getVersion, setStatus, StatusDef, subscribe } from './collections';
import { markSeen, reportRenderError, type Surface } from './diagnostics';
import { strings } from './localization';
import { ScoreChip } from './score-picker';
import { watchWindow } from './score-sync';
import { getScore, getScoresVersion, subscribeScores } from './scores';
import { STATUS_ICONS } from './status-icons';
import { pauseSteamKeyboardSimulator } from './steam-keyboard';
import { SAVE_STATE_CSS } from './styles.generated';

const { common, picker: text, score: scoreText } = strings;

// ---------- CSS: injetado uma vez por documento (a Steam desenha em janelas separadas) ----------
// Cada janela preparada aqui também ganha o atalho que mostra os jogos adultos de novo.
const styledDocs = new WeakSet<Document>();
export function ensureStyles(doc: Document | null | undefined) {
  if (!doc || styledDocs.has(doc)) return;
  styledDocs.add(doc);
  attachAdultHotkey(doc.defaultView);
  watchWindow(doc.defaultView);
  if (doc.getElementById('save-state-steam-css')) return;
  const el = doc.createElement('style');
  el.id = 'save-state-steam-css';
  el.textContent = SAVE_STATE_CSS;
  (doc.head ?? doc.documentElement).appendChild(el);
}

// ---------- hooks ----------
export function useCollectionsVersion() {
  return useSyncExternalStore(subscribe, getVersion);
}

/** Cor estável para coleções marcadas como status mas sem paleta própria. */
export function customVars(def: StatusDef): CSSProperties | undefined {
  if (def.key !== 'custom') return undefined;
  let h = 0;
  for (const ch of def.name) h = (h * 31 + ch.charCodeAt(0)) % 360;
  return { '--c': `hsl(${h} 62% 62%)`, '--fg': `hsl(${h} 85% 82%)` } as CSSProperties;
}

// ---------- ícone do status (desenhos em status-icons.ts) ----------
// A Steam estiliza todo <svg> dentro da linha da lista (tamanho, margem, cor e stroke dos
// paths), e CSS ganha dos atributos do SVG. Por isso o essencial vai em style inline.
const ICON_SVG_STYLE: CSSProperties = {
  display: 'block', width: '100%', height: '100%', margin: 0, padding: 0,
  color: 'inherit', overflow: 'visible', strokeWidth: 1.5,
};
const STROKE_STYLE: CSSProperties = { fill: 'none', stroke: 'currentColor' };
const FILL_STYLE: CSSProperties = { fill: 'currentColor', stroke: 'none' };

export function StatusIcon({ status }: { status: string }) {
  if (status === 'none') return null;
  const shapes = STATUS_ICONS[status] ?? STATUS_ICONS.custom;
  return (
    <svg
      className="ss-icon"
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.5}
      strokeLinecap="round"
      strokeLinejoin="round"
      style={ICON_SVG_STYLE}
      aria-hidden="true"
      focusable="false"
    >
      {shapes.map((s, i) => (
        <path key={i} d={s.d} style={s.fill ? FILL_STYLE : STROKE_STYLE} />
      ))}
    </svg>
  );
}

// ---------- proteção: um erro nosso nunca pode derrubar a lista de jogos ----------
export class Boundary extends Component<{ where: string; surface?: Surface; children?: ReactNode; fallback?: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidCatch(error: unknown) {
    console.error(`[save-state-steam] erro em ${this.props.where}`, error);
    if (this.props.surface) reportRenderError(this.props.surface, error);
  }
  render() {
    return this.state.failed ? this.props.fallback ?? null : this.props.children;
  }
}

// =====================================================================
// Selo na linha da lista de jogos
// =====================================================================
interface RowBadgeProps {
  item?: { appid?: number };
}

function RowBadgeInner({ item }: RowBadgeProps) {
  useCollectionsVersion();
  useSyncExternalStore(subscribeScores, getScoresVersion);
  const appid = item?.appid;
  if (!appid) return null;
  const statuses = getStatusesForApp(appid);
  if (statuses.length === 0) return null; // sem status = nada na linha

  const conflict = statuses.length > 1;
  const def = statuses[0];
  const score = getScore(appid);
  return (
    <span
      ref={(el) => ensureStyles(el?.ownerDocument)}
      className="ss-badge"
      data-status={conflict ? 'conflict' : def.key}
      data-code={conflict ? '!' : def.code}
      style={conflict ? undefined : customVars(def)}
      title={conflict ? text.conflictTitle(statuses.map((s) => s.name).join(' + ')) : score === null ? def.name : scoreText.badge(def.name, score)}
    >
      <StatusIcon status={conflict ? 'conflict' : def.key} />
    </span>
  );
}

export function RowBadge(props: RowBadgeProps) {
  markSeen('rowBadge');
  return (
    <Boundary where="selo da lista" surface="rowBadge">
      <RowBadgeInner {...props} />
    </Boundary>
  );
}

// =====================================================================
// Seletor de status na barra do botão Jogar
// =====================================================================
interface StatusPickerProps {
  overview?: { appid?: number };
}

interface MenuPos {
  top: number;
  right: number;
  maxHeight: number;
}

function StatusPickerInner({ overview }: StatusPickerProps) {
  useCollectionsVersion();
  const appid = overview?.appid;
  const [open, setOpen] = useState(false);
  const [shown, setShown] = useState(false); // dispara a transição de entrada
  const [pos, setPos] = useState<MenuPos | null>(null);
  const chipRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => ensureStyles(chipRef.current?.ownerDocument));

  const close = (refocus = false) => {
    setOpen(false);
    setShown(false);
    if (refocus) chipRef.current?.focus();
  };

  const openMenu = () => {
    const chip = chipRef.current;
    const win = chip?.ownerDocument.defaultView;
    if (!chip || !win) return;
    const r = chip.getBoundingClientRect();
    setPos({
      top: Math.round(r.bottom + 6),
      right: Math.max(8, Math.round(win.innerWidth - r.right)),
      maxHeight: Math.max(160, Math.round(win.innerHeight - r.bottom - 18)),
    });
    setOpen(true);
  };

  // Ao abrir: anima, foca o item marcado e fecha em clique fora / Esc / scroll / resize.
  useEffect(() => {
    if (!open) return undefined;
    const doc = chipRef.current?.ownerDocument;
    const win = doc?.defaultView;
    if (!doc || !win) return undefined;

    // Mostra no próximo frame (para a transição de entrada rodar). O timeout cobre janelas
    // em segundo plano, onde requestAnimationFrame pode não disparar.
    let revealed = false;
    const reveal = () => {
      if (revealed) return;
      revealed = true;
      setShown(true); // o foco vai no efeito abaixo: antes disso o menu ainda está visibility:hidden
    };
    const raf = win.requestAnimationFrame(reveal);
    const fallback = win.setTimeout(reveal, 50);

    const inside = (t: EventTarget | null) =>
      t instanceof win.Node && (menuRef.current?.contains(t) || chipRef.current?.contains(t));
    const onPointer = (e: MouseEvent) => {
      if (!inside(e.target)) close();
    };
    const onScroll = (e: Event) => {
      if (!inside(e.target)) close();
    };
    const onResize = () => close();
    const onBlur = () => close();

    // Teclado: a Steam engole Esc/Enter/setas antes do React (ver steam-keyboard.ts).
    // Pausamos o simulador dela e tratamos as teclas na captura da janela. Isso funciona
    // mesmo se a pausa falhar, porque a Steam usa stopPropagation e não stopImmediatePropagation.
    const resumeSimulator = pauseSteamKeyboardSimulator(win);
    const onKey = (e: KeyboardEvent) => {
      const menu = menuRef.current;
      if (!menu || e.altKey || e.ctrlKey || e.metaKey) return;
      const items = Array.from(menu.querySelectorAll<HTMLElement>('.ss-menu-item'));
      if (!items.length) return;
      const i = items.indexOf(doc.activeElement as HTMLElement);
      const go = (n: number) => items[(n + items.length) % items.length]?.focus({ preventScroll: false });
      switch (e.key) {
        case 'ArrowDown': go(i + 1); break;
        case 'ArrowUp': go(i < 0 ? items.length - 1 : i - 1); break;
        case 'Home': go(0); break;
        case 'End': go(items.length - 1); break;
        case 'Enter':
          if (i < 0) return;
          items[i].click();
          break;
        case 'Escape':
        case 'Tab':
          close(true);
          break;
        default:
          return;
      }
      e.preventDefault();
      e.stopPropagation();
    };

    doc.addEventListener('mousedown', onPointer, true);
    doc.addEventListener('scroll', onScroll, true);
    win.addEventListener('keydown', onKey, true);
    win.addEventListener('resize', onResize);
    win.addEventListener('blur', onBlur);
    return () => {
      win.cancelAnimationFrame(raf);
      win.clearTimeout(fallback);
      doc.removeEventListener('mousedown', onPointer, true);
      doc.removeEventListener('scroll', onScroll, true);
      win.removeEventListener('keydown', onKey, true);
      win.removeEventListener('resize', onResize);
      win.removeEventListener('blur', onBlur);
      resumeSimulator();
    };
  }, [open]);

  // Menu já visível no DOM: foca o item marcado (elemento com visibility:hidden não recebe foco).
  useLayoutEffect(() => {
    if (!open || !shown) return;
    const menu = menuRef.current;
    const target =
      menu?.querySelector<HTMLElement>('.ss-menu-item[aria-checked="true"]') ??
      menu?.querySelector<HTMLElement>('.ss-menu-item');
    target?.focus({ preventScroll: true });
  }, [open, shown]);

  if (!appid) return null;

  const defs = getStatusDefs();
  if (defs.length === 0) return null; // nenhuma coleção de status configurada
  const current = getStatusesForApp(appid);
  const conflict = current.length > 1;
  const single = current.length === 1 ? current[0] : null;
  const memberIds = new Set(current.map((d) => d.collectionId));

  const chipStatus = conflict ? 'conflict' : single ? single.key : 'none';
  const chipLabel = conflict ? text.conflict : single ? single.name : common.noStatus;

  const choose = (collectionId: string | null) => {
    setStatus(appid, collectionId);
    close(true);
  };

  const menuItems: ReactNode[] = [];
  let lastGroup: number | null = null;
  for (const d of defs) {
    if (lastGroup !== null && d.group !== lastGroup) {
      menuItems.push(<div key={`sep-${d.collectionId}`} className="ss-menu-sep" role="separator" />);
    }
    lastGroup = d.group;
    const checked = !conflict && single?.collectionId === d.collectionId;
    menuItems.push(
      <button
        key={d.collectionId}
        type="button"
        className="ss-menu-item"
        role="menuitemradio"
        aria-checked={checked}
        data-status={d.key}
        data-member={conflict && memberIds.has(d.collectionId) ? 'true' : undefined}
        style={customVars(d)}
        onClick={() => choose(d.collectionId)}
      >
        <span className="ss-menu-dot" aria-hidden="true">
          <StatusIcon status={d.key} />
        </span>
        <span className="ss-menu-label" data-member-label={text.current}>{d.name}</span>
        <span className="ss-menu-count">{d.count}</span>
        <span className="ss-menu-check" aria-hidden="true" />
      </button>,
    );
  }

  const menu =
    open && pos ? (
      <div
        ref={menuRef}
        className="ss-menu"
        role="menu"
        aria-label={text.menuLabel}
        data-open={shown ? 'true' : 'false'}
        style={{ position: 'fixed', top: pos.top, right: pos.right, left: 'auto', maxHeight: pos.maxHeight }}
      >
        {conflict && (
          <div className="ss-menu-note">
            {text.chooseOne(current.length)}
          </div>
        )}
        {menuItems}
        <div className="ss-menu-sep" role="separator" />
        <button
          type="button"
          className="ss-menu-item"
          role="menuitemradio"
          aria-checked={current.length === 0}
          data-status="none"
          onClick={() => choose(null)}
        >
          <span className="ss-menu-dot" aria-hidden="true" />
          <span className="ss-menu-label">{common.noStatus}</span>
          <span className="ss-menu-check" aria-hidden="true" />
        </button>
      </div>
    ) : null;

  // O menu vai para o <body> da janela via portal: a barra do Jogar tem blur/overflow
  // que cortaria um dropdown posicionado dentro dela.
  const portalTarget = chipRef.current?.ownerDocument.body;
  const ReactDOM = (window as any).SP_REACTDOM;
  const renderedMenu =
    menu && portalTarget && typeof ReactDOM?.createPortal === 'function' ? ReactDOM.createPortal(menu, portalTarget) : menu;

  return (
    <div className="ss-picker" data-open={open && shown ? 'true' : undefined}>
      <span className="ss-picker-label" aria-hidden="true">{common.status}</span>
      <button
        ref={chipRef}
        type="button"
        className="ss-chip"
        data-status={chipStatus}
        style={single ? customVars(single) : undefined}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={conflict ? text.conflictLabel(current.map((d) => d.name).join(', ')) : text.statusLabel(chipLabel)}
        title={conflict ? current.map((d) => d.name).join(' + ') : undefined}
        onClick={() => (open ? close() : openMenu())}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown' && !open) {
            e.preventDefault();
            openMenu();
          }
        }}
      >
        <span className="ss-chip-dot" aria-hidden="true">
          <StatusIcon status={chipStatus} />
        </span>
        <span className="ss-chip-label">{chipLabel}</span>
        <span className="ss-chip-caret" aria-hidden="true" />
      </button>
      <Fragment>{renderedMenu}</Fragment>
      <ScoreChip appid={appid} status={chipStatus} />
    </div>
  );
}

export function StatusPicker(props: StatusPickerProps) {
  markSeen('statusPicker', typeof (window as any).SP_REACTDOM?.createPortal === 'function' ? null : 'no-portal');
  return (
    <Boundary where="seletor de status" surface="statusPicker">
      <StatusPickerInner {...props} />
    </Boundary>
  );
}
