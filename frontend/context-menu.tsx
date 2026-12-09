// Save State for Steam — submenu "Status ▸" no menu do botão direito de um jogo.
//
// O patch 3 do backend troca os submenus nativos "Adicionar a ▸" / "Remover de ▸" por
//   ...(SaveStateHooks.ContextMenuItems(props) ?? [submenus originais])
// ContextMenuItems roda dentro do render da Steam, então é uma função comum (sem hooks):
// devolve os elementos e o componente com hooks fica dentro deles. Se algo der errado,
// devolve undefined e a Steam mostra o menu original.
import * as Millennium from 'millennium';
import { ComponentType, ReactElement, ReactNode } from 'react';
import { getStatusDefs, getStatusesForApp, isStatusCollectionId, setStatusMany, StatusDef } from './collections';
import { Boundary, customVars, ensureStyles, StatusIcon, useCollectionsVersion } from './components';
import { markSeen, reportRenderError } from './diagnostics';
import { strings } from './localization';

const { common: labels, contextMenu: text } = strings;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyComp = ComponentType<any>;
interface MenuParts {
  Submenu: AnyComp;
  MenuItem: AnyComp;
  Separator: AnyComp | null;
}

export interface ContextMenuProps {
  /** jogos selecionados (o menu vale para todos) */
  apps?: { appid?: number }[];
  /** itens nativos de "Adicionar a" (chaves add-to-<id>, add-all-to-new…) */
  rgCanAdd?: unknown[];
  /** itens nativos de "Remover de" (chaves remove-from-<id>) */
  rgCanRemove?: unknown[];
  /** módulo de menus da Steam e o nome minificado do Submenu dentro dele */
  menu?: Record<string, unknown>;
  submenuKey?: string;
  addLabel?: ReactNode;
  removeLabel?: ReactNode;
}

// ---------- peças do menu da Steam ----------
// Só o Submenu vem com nome pelo patch. MenuItem e Separator são achados pelo formato,
// sem ler getters (os métodos da Steam usam um decorator @bind que se instala no 1º acesso).
const hasOwnFn = (proto: object | undefined, k: string) =>
  !!proto && !!Object.getOwnPropertyDescriptor(proto, k);
const partsCache = new WeakMap<object, MenuParts | null>();

function menuParts(menu: Record<string, unknown> | undefined, submenuKey: string | undefined): MenuParts | null {
  if (!menu || !submenuKey) return null;
  if (partsCache.has(menu)) return partsCache.get(menu) ?? null;
  let parts: MenuParts | null = null;
  const Submenu = menu[submenuKey];
  let MenuItem: AnyComp | undefined;
  let Separator: AnyComp | null = null;
  for (const k of Object.keys(menu)) {
    let v: unknown;
    try {
      v = menu[k];
    } catch {
      continue;
    }
    if (typeof v !== 'function' || v === Submenu) continue;
    const proto = (v as { prototype?: object }).prototype;
    if (!MenuItem && hasOwnFn(proto, 'OnOKButton') && hasOwnFn(proto, 'OnClick')) MenuItem = v as AnyComp;
    else if (!Separator && !hasOwnFn(proto, 'render')) {
      const src = Function.prototype.toString.call(v);
      if (src.length < 400 && src.includes('ContextMenuSeparator')) Separator = v as AnyComp;
    }
  }
  if (typeof Submenu === 'function' && MenuItem) parts = { Submenu: Submenu as AnyComp, MenuItem, Separator };
  else console.warn('[save-state-steam] menu do botão direito: peças do menu da Steam não encontradas');
  partsCache.set(menu, parts);
  return parts;
}

/** Tira as coleções-status de "Adicionar a" / "Remover de". Se não sobrar nenhuma coleção
 *  de verdade, devolve [] (o submenu some, junto com o "Nova coleção…"). */
function withoutStatusCollections(items: unknown[] | undefined, prefix: string): unknown[] {
  if (!Array.isArray(items)) return [];
  const keyOf = (el: unknown) => String((el as ReactElement | null)?.key ?? '');
  const kept = items.filter((el) => {
    const key = keyOf(el);
    return !(key.startsWith(prefix) && isStatusCollectionId(key.slice(prefix.length)));
  });
  return kept.some((el) => keyOf(el).startsWith(prefix)) ? kept : [];
}

// ---------- linha-pai destacada enquanto o submenu está aberto ----------
// A Steam inverte o fundo da linha (#dcdedf) no :hover e também com uma classe "active"
// de nome gerado. O CSS estático só cobre o :hover; aqui buscamos o nome da classe no
// módulo de estilos dos menus e escurecemos o ícone nesse estado também.
let extraCss: string | null = null;
function steamActiveCss(): string {
  if (extraCss !== null) return extraCss;
  extraCss = '';
  try {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const api = Millennium as unknown as { findModule?: (f: (m: any) => boolean) => any };
    const styles = api.findModule?.(
      (m) =>
        !!m && typeof m === 'object' && typeof m.contextMenuItem === 'string' &&
        typeof m.ContextMenuPopup === 'string' && typeof m.active === 'string',
    );
    const active = typeof styles?.active === 'string' && /^[\w-]+$/.test(styles.active) ? styles.active : '';
    if (active) {
      const dark = 'color-mix(in srgb,var(--c) 42%,#1f2630)';
      extraCss =
        `.contextMenuItem.${active} .ss-ctx-label-icon{color:${dark}}` +
        `.contextMenuItem.${active}.ss-ctx-item{--ic:${dark};--ck:${dark}}`;
    }
  } catch {
    /* sem a classe: só o :hover escurece */
  }
  return extraCss;
}
const extraDocs = new WeakSet<Document>();
function ensureMenuStyles(doc: Document | null | undefined) {
  ensureStyles(doc);
  if (!doc || extraDocs.has(doc)) return;
  extraDocs.add(doc);
  const css = steamActiveCss();
  if (!css || doc.getElementById('save-state-steam-ctx-css')) return;
  const el = doc.createElement('style');
  el.id = 'save-state-steam-ctx-css';
  el.textContent = css;
  (doc.head ?? doc.documentElement).appendChild(el);
}

// =====================================================================
// O submenu "Status ▸"
// =====================================================================
type Checked = 'true' | 'false' | 'mixed';

interface StatusSubmenuProps {
  appids: number[];
  parts: MenuParts;
}

function StatusSubmenuInner({ appids, parts }: StatusSubmenuProps) {
  useCollectionsVersion();
  const { Submenu, MenuItem, Separator } = parts;
  const defs = getStatusDefs();
  const per = appids.map((id) => getStatusesForApp(id));
  const total = appids.length;
  const clean = per.every((s) => s.length <= 1); // nenhum jogo em 2+ status
  const stateFor = (n: number): Checked => (n === 0 ? 'false' : n === total && clean ? 'true' : 'mixed');

  // Status em comum: def (todos iguais), null (todos sem status) ou undefined (misturado/conflito).
  const first = per[0]?.[0] ?? null;
  const common: StatusDef | null | undefined =
    clean && per.every((s) => (s[0]?.collectionId ?? null) === (first?.collectionId ?? null)) ? first : undefined;

  const styleRef = (el: HTMLElement | null) => ensureMenuStyles(el?.ownerDocument);
  const choose = (collectionId: string | null) => () => setStatusMany(appids, collectionId);
  // Um jogo só, em 2+ status: cada status em que ele está ganha o "!" rosa.
  const conflictIds = total === 1 && per[0].length > 1 ? new Set(per[0].map((d) => d.collectionId)) : null;

  // Linha-pai: "[ícone] Status ........ BACKLOG ▸"
  const labelKey = common ? common.key : common === null ? 'none' : conflictIds ? 'conflict' : 'mixed';
  const labelValue = common ? common.name : common === null ? text.none : conflictIds ? text.conflict : text.mixed;
  const label = (
    <span ref={styleRef} className="ss-ctx-label">
      <span
        className="ss-ctx-label-icon"
        data-status={labelKey}
        style={common ? customVars(common) : undefined}
        aria-hidden="true"
      >
        <StatusIcon status={labelKey === 'mixed' ? 'none' : labelKey} />
      </span>
      <span className="ss-ctx-label-text">{labels.status}</span>
      <span className="ss-ctx-label-value">{labelValue}</span>
    </span>
  );

  const items: ReactNode[] = [];
  let lastGroup: number | null = null;
  for (const d of defs) {
    if (lastGroup !== null && d.group !== lastGroup) {
      items.push(Separator ? <Separator key={`sep-${d.collectionId}`} /> : null);
    }
    lastGroup = d.group;
    const n = per.filter((s) => s.some((x) => x.collectionId === d.collectionId)).length;
    const checked = stateFor(n);
    items.push(
      <MenuItem
        key={d.collectionId}
        className="ss-ctx-item"
        data-status={d.key}
        data-conflict={conflictIds?.has(d.collectionId) ? 'true' : undefined}
        title={checked === 'mixed' && total > 1 ? text.selectedCount(n, total) : undefined}
        role="menuitemradio"
        aria-checked={checked}
        selected={checked === 'true'}
        style={customVars(d)}
        onSelected={choose(d.collectionId)}
      >
        <span ref={styleRef} className="ss-ctx-icon" aria-hidden="true">
          <StatusIcon status={d.key} />
        </span>
        <span className="ss-ctx-name">{d.name}</span>
        <span className="ss-ctx-count">{d.count}</span>
        <span className="ss-ctx-check" aria-hidden="true" />
      </MenuItem>,
    );
  }
  const nNone = per.filter((s) => s.length === 0).length;
  const none = stateFor(nNone);
  items.push(Separator ? <Separator key="sep-none" /> : null);
  items.push(
    <MenuItem
      key="none"
      className="ss-ctx-item"
      data-status="none"
      role="menuitemradio"
      title={none === 'mixed' ? text.selectedCount(nNone, total) : undefined}
      aria-checked={none}
      selected={none === 'true'}
      onSelected={choose(null)}
    >
      <span ref={styleRef} className="ss-ctx-icon" aria-hidden="true" />
      <span className="ss-ctx-name">{labels.noStatus}</span>
      <span className="ss-ctx-check" aria-hidden="true" />
    </MenuItem>,
  );

  return <Submenu label={label}>{items}</Submenu>;
}

function StatusSubmenu(props: StatusSubmenuProps) {
  return (
    <Boundary where="menu do botão direito" surface="contextMenu">
      <StatusSubmenuInner {...props} />
    </Boundary>
  );
}

/** Chamado pelo patch 3 dentro do render do menu da Steam. */
export function ContextMenuItems(p: ContextMenuProps): ReactNode[] | undefined {
  try {
    const parts = menuParts(p?.menu, p?.submenuKey);
    markSeen('contextMenu', parts ? null : 'menu-parts');
    if (!parts) return undefined;
    const appids = (p.apps ?? []).map((a) => a?.appid).filter((id): id is number => typeof id === 'number');
    if (!appids.length || !getStatusDefs(true).length) return undefined;
    const { Submenu } = parts;
    const add = withoutStatusCollections(p.rgCanAdd, 'add-to-');
    const remove = withoutStatusCollections(p.rgCanRemove, 'remove-from-');
    return [
      <StatusSubmenu key="ss-status" appids={appids} parts={parts} />,
      add.length > 0 && <Submenu key="ss-add" label={p.addLabel}>{add}</Submenu>,
      remove.length > 0 && <Submenu key="ss-remove" label={p.removeLabel}>{remove}</Submenu>,
    ];
  } catch (e) {
    console.error('[save-state-steam] menu do botão direito', e);
    reportRenderError('contextMenu', e);
    return undefined;
  }
}
