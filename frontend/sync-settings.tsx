// Save State for Steam — o card "Sincronizar notas com o Save State" nas configurações.
//
// Um Field só, que troca de conteúdo conforme o estado (frontend/score-sync.ts). Cada tela diz numa
// frase o que está acontecendo e traz o botão do que fazer agora; o resto é link.
import { DialogButton, Field } from 'millennium';
import { type KeyboardEvent, type MouseEvent as ReactMouseEvent, type ReactNode, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { ensureStyles } from './components';
import { locale, strings } from './localization';
import {
  cancelConnect,
  compare,
  confirmFirstSync,
  connect,
  disconnect,
  dismissEnded,
  type FirstSync,
  getSyncView,
  noticePanel,
  openConnectPage,
  postpone,
  subscribeSync,
  syncNow,
  type SyncView,
} from './score-sync';
import { pauseSteamKeyboardSimulator } from './steam-keyboard';

const text = strings.sync;

const clock = (ms: number) => new Date(ms).toLocaleTimeString(locale, { hour: 'numeric', minute: '2-digit' });

function ago(ms: number, now: number): string {
  const minutes = Math.floor((now - ms) / 60_000);
  if (minutes < 1) return text.justNow;
  const format = new Intl.RelativeTimeFormat(locale, { numeric: 'auto' });
  if (minutes < 60) return format.format(-minutes, 'minute');
  if (minutes < 24 * 60) return format.format(-Math.floor(minutes / 60), 'hour');
  return format.format(-Math.floor(minutes / (24 * 60)), 'day');
}

/** O código em blocos. O leitor de tela o ouve letra por letra, junto da frase (spelled). */
function Code({ code }: { code: string }) {
  return (
    // O Field cancela o mousedown, o que impediria selecionar o código.
    <div className="ss-sync-code" aria-hidden="true" onMouseDown={(e: ReactMouseEvent) => e.stopPropagation()}>
      {code}
    </div>
  );
}
const spelled = (code: string) => code.split('-').map((half) => [...half].join(' ')).join(', ');

function Counts({ first }: { first: FirstSync }) {
  const rows = ([[text.toSteam, first.take], [text.toSaveState, first.send], [text.differ, first.differ], [text.stay, first.waiting]] as const).filter(([, n]) => n > 0);
  return (
    <ul className="ss-sync-counts">
      {rows.map(([label, n]) => (
        <li key={label}>
          <span>{label}</span>
          <b>{n}</b>
        </li>
      ))}
    </ul>
  );
}

const Main = ({ disabled, onClick, children }: { disabled?: boolean; onClick?: () => void; children: string }) => (
  // inline: o CSS dos botões da Steam ganharia de uma classe nossa
  <DialogButton style={{ width: '100%', minWidth: 0 }} disabled={disabled} onClick={onClick}>
    {children}
  </DialogButton>
);

const Minor = ({ onClick, leave, children }: { onClick: () => void; leave?: boolean; children: string }) => (
  <button type="button" className="ss-set-link" data-leave={leave || undefined} onClick={onClick}>
    {children}
  </button>
);

interface Screen {
  /** Muda quando os controles mudam: é quando o foco pode precisar de um novo lugar. */
  id: string;
  /** A frase do estado, anunciada pelo leitor de tela. */
  say: ReactNode;
  /** Um problema: a frase vai numa nota destacada. */
  problem?: boolean;
  body?: ReactNode;
  actions?: ReactNode;
}

function problemOf(view: SyncView): string | null {
  switch (view.problem) {
    case 'user':
      return text.otherUser;
    case 'file':
      return text.fileUnread;
    case 'file-write':
      return text.fileUnsaved;
    case 'offline':
      return view.phase === 'on' ? text.offline : text.unreachable;
    default:
      return null;
  }
}

function screenOf(view: SyncView, now: number, askToLeave: () => void): Screen {
  const start = (): void => {
    void connect(locale);
  };
  // Cada botão com a sua key: o React não aproveita o de uma tela (e o foco dele) para outro de outra.
  const leave = <Minor key="leave" leave onClick={askToLeave}>{text.disconnect}</Minor>;
  const problem = problemOf(view);
  // Nada a tentar daqui: só outro usuário ou o arquivo de notas resolvem.
  const stuck = view.problem === 'user' || view.problem === 'file';
  // Ficar sem resposta é rotina, e passa sozinho: sem a nota de problema.
  const alarming = !!problem && view.problem !== 'offline';

  switch (view.phase) {
    case 'loading':
      return { id: 'loading', say: text.intro, actions: <Main disabled>{text.connect}</Main> };
    case 'off':
      return {
        id: 'off',
        say: view.left ? <span className="ss-sync-said">{view.left === 'told' ? text.disconnected : text.disconnectedHere}</span> : null,
        body: <p>{text.intro}</p>,
        actions: <Main onClick={start}>{text.connect}</Main>,
      };
    case 'ended':
      return { id: 'ended', say: text.ended, problem: true, actions: (
        <>
          <Main key="main" onClick={start}>{text.connectAgain}</Main>
          <Minor key="dismiss" onClick={dismissEnded}>{text.notNow}</Minor>
        </>
      ) };
    case 'asking':
      return { id: 'asking', say: <span className="ss-sr" data-silent>{text.asking}</span>, body: <p>{text.intro}</p>, actions: <Main disabled>{text.asking}</Main> };
    case 'code':
      return {
        id: 'code',
        say: (
          <>
            {text.checkCode(clock(view.until))}
            <span className="ss-sr"> {spelled(view.code)}</span>
          </>
        ),
        body: <Code code={view.code} />,
        actions: (
          <>
            <Main key="main" onClick={openConnectPage}>{text.openAgain}</Main>
            <p>{text.noBrowser}</p>
            <Minor key="cancel" onClick={cancelConnect}>{text.cancel}</Minor>
          </>
        ),
      };
    case 'expired':
    case 'refused':
      return { id: view.phase, say: view.phase === 'expired' ? text.expired : text.refused, actions: <Main onClick={start}>{text.newCode}</Main> };
    case 'too-many':
      return { id: 'too-many', say: text.tooMany, actions: <Main onClick={cancelConnect}>{text.back}</Main> };
    case 'unreachable':
    case 'not-kept':
      return { id: view.phase, say: view.phase === 'unreachable' ? text.unreachable : text.notKept, actions: <Main onClick={start}>{text.tryAgain}</Main> };
    case 'comparing':
      return { id: 'comparing', say: text.comparing, actions: <Main disabled>{text.wait}</Main> };
    case 'postponed':
      return {
        id: 'postponed',
        say: problem ? <span className="ss-sync-said">{problem}</span> : text.notYet(view.name),
        problem: alarming,
        actions: (
          <>
            {!stuck && <Main key="main" onClick={() => void compare()}>{problem ? text.tryNow : text.seeChanges}</Main>}
            {leave}
          </>
        ),
      };
    case 'summary': {
      const first = view.first!;
      const nothing = first.take + first.send + first.differ + first.waiting === 0;
      return {
        id: 'summary',
        say: problem ?? (nothing ? text.nothingToDo(view.name) : text.willDo(view.name)),
        problem: alarming,
        body: !stuck && !nothing && (
          <>
            <Counts first={first} />
            {first.waiting > 0 && <p>{text.stayWhy}</p>}
          </>
        ),
        actions: (
          <>
            {!stuck && (
              <Main key="main" disabled={view.busy} onClick={() => void confirmFirstSync()}>
                {view.busy ? text.syncing : problem ? text.tryNow : first.take + first.send + first.differ === 0 ? text.turnOn : text.syncScores}
              </Main>
            )}
            {stuck ? leave : <Minor key="notnow" onClick={postpone}>{text.notNow}</Minor>}
          </>
        ),
      };
    }
    case 'on':
      return {
        id: 'on',
        say: (
          <>
            {problem
              ? <span className={alarming ? undefined : 'ss-sync-said'}>{problem}</span>
              : <span className="ss-diag-status" data-tone="ok">{text.connectedAs(view.name)}</span>}
            {view.busy && <span className="ss-sr">{text.syncing}</span>}
            {view.problem === 'offline' && view.noAnswer && <span className="ss-sync-said ss-sync-result">{text.noAnswer}</span>}
            {!problem && view.updated !== null && <span className="ss-sync-said ss-sync-result">{text.synced(view.updated)}</span>}
          </>
        ),
        problem: alarming,
        body: !problem && (
          <>
            <p>{view.lastAt !== null && view.updated === null && `${text.lastSynced(ago(view.lastAt, now))} `}{text.onTheirOwn}</p>
            {view.waiting > 0 && <p>{text.waiting(view.waiting)}</p>}
          </>
        ),
        actions: (
          <>
            {!stuck && (
              <Main key="main" disabled={view.busy} onClick={() => void syncNow()}>
                {view.busy ? text.syncing : problem ? text.tryNow : text.syncNow}
              </Main>
            )}
            {leave}
          </>
        ),
      };
  }
}

export function SyncSection() {
  const view = useSyncExternalStore(subscribeSync, getSyncView);
  const [now, setNow] = useState(() => Date.now());
  const [leaving, setLeaving] = useState<'asking' | 'working' | null>(null);
  const card = useRef<HTMLDivElement>(null);
  /** O foco está (ou estava, quando o controle sumiu) neste card. */
  const inside = useRef(false);
  /** Desistiu de desconectar: o foco volta ao link de onde veio. */
  const kept = useRef(false);
  const keep = () => {
    kept.current = true;
    setLeaving(null);
  };

  useEffect(() => {
    noticePanel();
    const timer = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(timer);
  }, []);
  useEffect(() => setNow(Date.now()), [view.lastAt]);

  const connected = view.phase === 'on' || view.phase === 'postponed' || view.phase === 'summary';
  const asking = leaving !== null && connected;
  const screen: Screen = asking
    ? {
        id: 'leaving',
        say: text.leaveQuestion,
        actions: (
          <>
            <Main key="keep" disabled={leaving === 'working'} onClick={keep}>{text.keep}</Main>
            <Main
              key="confirm"
              disabled={leaving === 'working' || view.busy}
              onClick={() => {
                setLeaving('working');
                void disconnect().finally(() => setLeaving(null));
              }}
            >
              {leaving === 'working' ? text.disconnecting : text.disconnect}
            </Main>
          </>
        ),
      }
    : screenOf(view, now, () => setLeaving('asking'));

  // O controle com o foco sumiu com a tela anterior: o foco vai para o primeiro da nova. Uma mudança
  // que acontece com a pessoa em outro lugar não puxa o foco.
  useLayoutEffect(() => {
    const el = card.current;
    const back = kept.current;
    kept.current = false;
    // Em andamento, o botão volta já já: o foco não pula para o link ao lado.
    if (!el || !inside.current || view.busy) return;
    const active = el.ownerDocument.activeElement as HTMLElement | null;
    if (active && el.contains(active) && !active.hasAttribute('disabled')) return;
    if (active && active !== el.ownerDocument.body && !el.contains(active)) return;
    const link = back ? el.querySelector<HTMLElement>('[data-leave]') : null;
    (link ?? el.querySelector<HTMLElement>('button:not([disabled])'))?.focus();
  }, [screen.id, view.busy]);

  // Esc na pergunta é "manter". O simulador de controle da Steam engoliria a tecla.
  useEffect(() => {
    const win = card.current?.ownerDocument.defaultView;
    return asking && win ? pauseSteamKeyboardSimulator(win) : undefined;
  }, [asking]);
  const onKeyDown = (e: KeyboardEvent) => {
    if (!asking || leaving === 'working' || e.key !== 'Escape') return;
    e.preventDefault();
    e.stopPropagation();
    keep();
  };

  return (
    <Field label={text.label} childrenLayout="below">
      <div
        className="ss-sync"
        ref={(el) => {
          card.current = el;
          if (el) ensureStyles(el.ownerDocument);
        }}
        onFocus={() => {
          inside.current = true;
        }}
        onBlur={(e) => {
          // Só quando a pessoa sai: um botão que some ou desliga também perde o foco.
          const left = e.target as HTMLElement;
          if (left.isConnected && !left.hasAttribute('disabled') && !card.current?.contains(e.relatedTarget as Node | null)) inside.current = false;
        }}
        onKeyDown={onKeyDown}
      >
        {/* role="status" fica sempre no mesmo elemento: leitores de tela anunciam só a frase nova. */}
        <div role="status" aria-atomic="false" className={screen.problem ? 'ss-set-note' : 'ss-sync-say'}>
          {screen.say}
        </div>
        {screen.body}
        <div className="ss-sync-actions">{screen.actions}</div>
      </div>
    </Field>
  );
}
