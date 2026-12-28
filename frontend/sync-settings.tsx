// Save State for Steam — o card "Sincronizar com o Save State" nas configurações.
//
// Um Field só, que troca de conteúdo conforme o estado (frontend/score-sync.ts). Cada tela diz numa
// frase o que está acontecendo e traz o botão do que fazer agora; o resto é link.
import { DialogButton, Field } from 'millennium';
import { type KeyboardEvent, type MouseEvent as ReactMouseEvent, type ReactNode, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { ensureStyles } from './components';
import { locale, strings } from './localization';
import { changesGames, type FirstPrivate } from './private-sync';
import {
  cancelConnect,
  compare,
  confirmFirstSync,
  connect,
  disconnect,
  dismissEnded,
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

function Counts({ of }: { of: readonly (readonly [string, number])[] }) {
  const rows = of.filter(([, n]) => n > 0);
  if (!rows.length) return null;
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

/** O botão de confirmar aponta para a frase do estado e para cá: o leitor de tela lê isto junto dele. */
const TERMS = 'ss-sync-terms';
const SAY = 'ss-sync-status';

/** O que confirmar faz com os jogos privados e os arquivados, dito antes de fazer. */
const PrivateTerms = ({ games }: { games: FirstPrivate }) => (
  <div id={TERMS} className={TERMS}>
    {games.hidesNow && <p className="ss-sync-said">{text.hidesNow}</p>}
    <Counts of={[[text.hiddenHere, games.hidden], [text.markedInSteam, games.marked], [text.toHide, games.take]]} />
    <p>
      {games.included && games.marked > 0 && `${text.markedIncluded} `}
      {text.privateWhy} {text.unmarkWhy}
    </p>
    <Counts of={[[text.byHand, games.byHand], [text.toArchive, games.archive]]} />
    {games.byHand + games.archive > 0 && <p>{text.archiveWhy}</p>}
    {games.later > 0 && <p>{text.later(games.later)}</p>}
    <p className="ss-sync-said">{text.everywhere}</p>
  </div>
);

/** Muda algo além das notas? */
const changesMore = (games: FirstPrivate | null) => !!games && (games.hidesNow || changesGames(games));

const Main = ({ disabled, onClick, terms, children }: { disabled?: boolean; onClick?: () => void; terms?: boolean; children: string }) => (
  // inline: o CSS dos botões da Steam ganharia de uma classe nossa
  <DialogButton style={{ width: '100%', minWidth: 0 }} disabled={disabled} onClick={onClick} aria-describedby={terms ? `${SAY} ${TERMS}` : undefined}>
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
  // Um pedido de código que não deu em nada, com as notas ainda sincronizando: dá para voltar a elas.
  const back = view.live && <Minor key="back" onClick={cancelConnect}>{text.back}</Minor>;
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
      return { id: 'asking', say: <span className="ss-sr" data-silent>{text.asking}</span>, body: <p>{view.live ? text.scoresOnly : text.intro}</p>, actions: <Main disabled>{text.asking}</Main> };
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
      return { id: view.phase, say: view.phase === 'expired' ? text.expired : view.live ? text.refusedLive : text.refused, actions: <><Main key="main" onClick={start}>{text.newCode}</Main>{back}</> };
    case 'too-many':
      return { id: 'too-many', say: text.tooMany, actions: <Main onClick={cancelConnect}>{text.back}</Main> };
    case 'unreachable':
    case 'not-kept':
      return { id: view.phase, say: view.phase === 'unreachable' ? text.unreachable : text.notKept, actions: <><Main key="main" onClick={start}>{text.tryAgain}</Main>{back}</> };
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
      const { privateGames } = first;
      const scores = first.take + first.send + first.differ + first.waiting > 0;
      const nothing = !scores && !changesMore(privateGames) && !privateGames?.later;
      return {
        id: 'summary',
        say: problem ?? (nothing ? (first.scores ? text.nothingToDo(view.name) : text.nothingNow(view.name)) : text.willDo(view.name)),
        problem: alarming,
        body: !stuck && (
          <>
            <Counts of={[[text.toSteam, first.take], [text.toSaveState, first.send], [text.differ, first.differ], [text.stay, first.waiting]]} />
            {first.waiting > 0 && <p>{text.stayWhy}</p>}
            {privateGames && <PrivateTerms games={privateGames} />}
          </>
        ),
        actions: (
          <>
            {!stuck && (
              <Main key="main" disabled={view.busy} terms={!!privateGames} onClick={() => void confirmFirstSync()}>
                {view.busy ? text.saving : problem ? text.tryNow : changesMore(privateGames) ? text.confirmChanges : text.startSyncing}
              </Main>
            )}
            {stuck ? leave : <Minor key="notnow" onClick={postpone}>{text.notNow}</Minor>}
          </>
        ),
      };
    }
    case 'on': {
      // Sem os privados, o botão principal é o do passo que falta.
      const next = problem ? undefined : view.privateGames === 'only-scores' ? 'allow' : view.privateGames === 'unconfirmed' ? 'confirm' : undefined;
      const syncLabel = view.busy ? text.syncing : text.syncNow;
      return {
        id: next ? `on-${next}` : 'on',
        say: (
          <>
            {problem
              ? <span className={alarming ? undefined : 'ss-sync-said'}>{view.partly ? text.partly : problem}</span>
              : <span className="ss-diag-status" data-tone="ok">{text.connectedAs(view.name)}</span>}
            {view.busy && <span className="ss-sr">{text.syncing}</span>}
            {view.problem === 'offline' && view.noAnswer && !view.partly && <span className="ss-sync-said ss-sync-result">{text.noAnswer}</span>}
            {!problem && view.updated !== null && <span className="ss-sync-said ss-sync-result">{view.moved && view.updated === 0 ? text.syncedPlain : text.synced(view.updated)}</span>}
          </>
        ),
        problem: alarming,
        body: !problem && (
          <>
            <p>{view.lastAt !== null && view.updated === null && `${text.lastSynced(ago(view.lastAt, now))} `}{text.onTheirOwn}</p>
            {view.waiting > 0 && <p>{text.waiting(view.waiting)}</p>}
            {next && <p>{next === 'allow' ? text.scoresOnly : text.unconfirmed}</p>}
          </>
        ),
        actions: (
          <>
            {next && (
              <>
                <Main key="main" onClick={next === 'allow' ? start : () => void compare()}>
                  {next === 'allow' ? text.allowPrivate : text.seeChanges}
                </Main>
                <Minor key="sync" onClick={() => void syncNow()}>{syncLabel}</Minor>
              </>
            )}
            {!next && !stuck && (
              <Main key="main" disabled={view.busy} onClick={() => void syncNow()}>
                {problem && !view.busy ? text.tryNow : syncLabel}
              </Main>
            )}
            {leave}
          </>
        ),
      };
    }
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
        <div id={SAY} role="status" aria-atomic="false" className={screen.problem ? 'ss-set-note' : 'ss-sync-say'}>
          {screen.say}
        </div>
        {screen.body}
        <div className="ss-sync-actions">{screen.actions}</div>
      </div>
    </Field>
  );
}
