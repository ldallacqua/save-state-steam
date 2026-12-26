// Save State for Steam — chip "Nota" ao lado do seletor de status, na barra do botão Jogar.
//
// Abre uma janelinha com o número, um controle deslizante e notas prontas. Grava sozinho: ao
// escolher uma nota pronta, ao soltar o controle, 400 ms depois de digitar, ao sair do campo e no Enter.
// Campo vazio ao sair volta para a nota salva: tirar a nota é só pelo botão "Remover nota".
import { CSSProperties, Fragment, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { strings } from './localization';
import { noticeLibraryUse } from './score-sync';
import { getScore, getScoresFailure, getScoresState, getScoresVersion, loadScores, setScore, subscribeScores } from './scores';
import { pauseSteamKeyboardSimulator } from './steam-keyboard';

const { score: text } = strings;

const PRESETS = [50, 60, 70, 80, 90, 100];
/** Status em que faz sentido pedir a nota: o jogo acabou de algum jeito. IGNORED (e TRASH) fica de fora. */
const PROMPT_STATUSES = new Set(['completed', 'played', 'dropped', 'retired']);
const TYPE_DELAY_MS = 400;

// A Steam estiliza <svg> e <circle> por CSS: o essencial vai em style inline (como em StatusIcon).
const GAUGE_STYLE: CSSProperties = { display: 'block', flex: 'none', width: 16, height: 16, margin: 0, padding: 0, overflow: 'visible' };
const TRACK_STYLE: CSSProperties = { fill: 'none' };
const ARC_STYLE: CSSProperties = { fill: 'none', transform: 'rotate(-90deg)', transformOrigin: '50% 50%' };

function Gauge({ value }: { value: number | null }) {
  return (
    <svg className="ss-gauge" viewBox="0 0 16 16" style={GAUGE_STYLE} aria-hidden="true" focusable="false">
      <circle className="ss-gauge-track" cx="8" cy="8" r="6.5" style={TRACK_STYLE} />
      {value ? <circle className="ss-gauge-arc" cx="8" cy="8" r="6.5" pathLength={100} strokeDasharray={`${value} 100`} style={ARC_STYLE} /> : null}
    </svg>
  );
}

type Message = 'none' | 'saved' | 'removed' | 'max' | 'not-saved' | null;

interface Pos {
  top: number;
  right: number;
}

export function ScoreChip({ appid, status }: { appid: number; status: string }) {
  useSyncExternalStore(subscribeScores, getScoresVersion);
  const saved = getScore(appid);
  const state = getScoresState();
  const [open, setOpen] = useState(false);
  const [shown, setShown] = useState(false);
  const [pos, setPos] = useState<Pos | null>(null);
  const [draft, setDraft] = useState('');
  const [message, setMessage] = useState<Message>(null);
  const chipRef = useRef<HTMLButtonElement>(null);
  const popRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const timer = useRef<number | undefined>(undefined);
  const alive = useRef(true);
  // Valores atuais para os listeners da janela, que são criados uma vez por abertura.
  const live = useRef({ draft, saved });
  live.current = { draft, saved };

  useEffect(() => () => {
    alive.current = false;
    window.clearTimeout(timer.current);
  }, []);

  // Olhando um jogo: hora de conferir se uma nota mudou no Save State.
  useEffect(noticeLibraryUse, [appid]);

  const win = () => chipRef.current?.ownerDocument.defaultView ?? window;
  const clearTimer = () => {
    win().clearTimeout(timer.current);
    timer.current = undefined;
  };

  const commit = (value: number | null) => {
    clearTimer();
    if (value !== null) setDraft(String(value));
    const was = live.current.saved;
    if (value === was) {
      setMessage((m) => (m === 'max' ? null : m));
      return;
    }
    setMessage(null);
    void setScore(appid, value).then((ok) => {
      if (!alive.current) return;
      setMessage(ok ? (value === null ? 'removed' : 'saved') : 'not-saved');
    });
  };

  /** O que foi digitado e ainda não gravou: grava (até 100). Vazio volta para a nota salva. */
  const flushDraft = () => {
    const { draft: typed, saved: current } = live.current;
    if (typed === '') {
      clearTimer();
      setDraft(current === null ? '' : String(current));
      setMessage((m) => (m === 'max' ? (current === null ? 'none' : null) : m));
      return;
    }
    commit(Math.min(100, Number(typed)));
  };

  const close = (refocus = false) => {
    if (live.current.draft !== '' || timer.current !== undefined) flushDraft();
    setOpen(false);
    setShown(false);
    if (refocus) chipRef.current?.focus();
  };

  const openPopover = () => {
    const chip = chipRef.current;
    const w = chip?.ownerDocument.defaultView;
    if (!chip || !w) return;
    if (getScoresState() === 'failed') void loadScores();
    const r = chip.getBoundingClientRect();
    setPos({ top: Math.round(r.bottom + 6), right: Math.max(8, Math.round(w.innerWidth - r.right)) });
    setDraft(saved === null ? '' : String(saved));
    setMessage(saved === null ? 'none' : null);
    setOpen(true);
  };

  // Ao abrir: anima, fecha em clique fora / scroll / resize, e cuida do teclado.
  useEffect(() => {
    if (!open) return undefined;
    const doc = chipRef.current?.ownerDocument;
    const w = doc?.defaultView;
    if (!doc || !w) return undefined;

    let revealed = false;
    const reveal = () => {
      if (revealed) return;
      revealed = true;
      setShown(true);
    };
    const raf = w.requestAnimationFrame(reveal);
    const fallback = w.setTimeout(reveal, 50);

    const inside = (t: EventTarget | null) =>
      t instanceof w.Node && (popRef.current?.contains(t) || chipRef.current?.contains(t));
    const onPointer = (e: MouseEvent) => {
      if (!inside(e.target)) close();
    };
    const onScroll = (e: Event) => {
      if (!inside(e.target)) close();
    };
    const onFocus = (e: FocusEvent) => {
      // Tab para fora da janelinha fecha (o foco segue para onde foi).
      if (e.target instanceof w.Node && !inside(e.target)) close();
    };
    const onResize = () => close();
    const onBlur = () => close();

    // Teclado: a Steam engole Esc, Enter e setas (ver steam-keyboard.ts). Pausamos o simulador dela
    // e tratamos essas teclas aqui, na captura da janela, para funcionar mesmo se a pausa falhar.
    const resumeSimulator = pauseSteamKeyboardSimulator(w);
    const onKey = (e: KeyboardEvent) => {
      const pop = popRef.current;
      if (!pop || e.altKey || e.ctrlKey || e.metaKey) return;
      const active = doc.activeElement as HTMLElement | null;
      if (!active || !pop.contains(active)) {
        if (e.key === 'Escape' && active === chipRef.current) {
          close(true);
          e.preventDefault();
          e.stopPropagation();
        }
        return;
      }
      if (e.key === 'Escape') {
        close(true);
      } else if (e.key === 'Enter') {
        if (active === inputRef.current) close(true);
        else if (active.tagName === 'BUTTON') active.click();
        else return;
      } else if (active instanceof w.HTMLInputElement && active.type === 'range') {
        const step = { ArrowLeft: -1, ArrowDown: -1, ArrowRight: 1, ArrowUp: 1, PageDown: -10, PageUp: 10 }[e.key];
        const current = Number(active.value);
        let next: number | undefined;
        if (step !== undefined) next = Math.max(0, Math.min(100, current + step));
        else if (e.key === 'Home') next = 0;
        else if (e.key === 'End') next = 100;
        else return;
        setDraft(String(next));
        setMessage(null);
        clearTimer();
        timer.current = w.setTimeout(() => commit(next), TYPE_DELAY_MS);
      } else {
        return;
      }
      e.preventDefault();
      e.stopPropagation();
    };

    doc.addEventListener('mousedown', onPointer, true);
    doc.addEventListener('scroll', onScroll, true);
    doc.addEventListener('focusin', onFocus, true);
    w.addEventListener('keydown', onKey, true);
    w.addEventListener('resize', onResize);
    w.addEventListener('blur', onBlur);
    return () => {
      w.cancelAnimationFrame(raf);
      w.clearTimeout(fallback);
      doc.removeEventListener('mousedown', onPointer, true);
      doc.removeEventListener('scroll', onScroll, true);
      doc.removeEventListener('focusin', onFocus, true);
      w.removeEventListener('keydown', onKey, true);
      w.removeEventListener('resize', onResize);
      w.removeEventListener('blur', onBlur);
      resumeSimulator();
    };
  }, [open]);

  // As notas terminaram de carregar com a janelinha aberta: mostra a nota do jogo.
  useEffect(() => {
    if (!open || state !== 'ready') return;
    const current = getScore(appid);
    setDraft(current === null ? '' : String(current));
    setMessage(current === null ? 'none' : null);
  }, [state]);

  // A nota mudou no Save State com a janelinha aberta: acompanha, menos se a pessoa está mexendo nela.
  const before = useRef(saved);
  useEffect(() => {
    const was = before.current;
    before.current = saved;
    if (!open || state !== 'ready' || was === saved || timer.current !== undefined) return;
    if (draft !== (was === null ? '' : String(was))) return;
    setDraft(saved === null ? '' : String(saved));
    setMessage(saved === null ? 'none' : null);
  }, [saved]);

  // Já visível: foco no número, selecionado para digitar por cima.
  useLayoutEffect(() => {
    if (!open || !shown) return;
    const input = inputRef.current;
    if (input) {
      input.focus({ preventScroll: true });
      input.select();
    } else {
      popRef.current?.querySelector<HTMLElement>('button')?.focus({ preventScroll: true });
    }
  }, [open, shown, state]);

  const rated = saved !== null;
  const prompt = !rated && PROMPT_STATUSES.has(status);
  const typed = draft === '' ? null : Number(draft);
  const over = typed !== null && typed > 100;
  const sliderValue = typed === null ? 0 : Math.min(100, typed);

  const onType = (value: string) => {
    const digits = value.replace(/\D/g, '').slice(0, 3);
    setDraft(digits);
    clearTimer();
    if (digits === '') {
      setMessage(rated ? null : 'none');
      return;
    }
    const n = Number(digits);
    if (n > 100) {
      setMessage('max');
      return;
    }
    setMessage(null);
    timer.current = win().setTimeout(() => commit(n), TYPE_DELAY_MS);
  };

  const onSlide = (value: string) => {
    const n = Number(value);
    setDraft(String(n));
    setMessage(null);
    clearTimer();
    timer.current = win().setTimeout(() => commit(n), TYPE_DELAY_MS);
  };

  const remove = () => {
    clearTimer();
    setDraft('');
    commit(null);
    inputRef.current?.focus();
  };

  const messageText =
    message === 'none' ? text.none
    : message === 'saved' ? text.saved
    : message === 'removed' ? text.removed
    : message === 'max' ? text.max
    : message === 'not-saved' ? text.notSaved
    : '';
  const tone = message === 'saved' || message === 'removed' ? 'ok' : message === 'max' || message === 'not-saved' ? 'err' : undefined;

  let body;
  if (state === 'ready') {
    body = (
      <Fragment>
        <div className="ss-sp-entry">
          <input
            ref={inputRef}
            className="ss-sp-input"
            type="text"
            inputMode="numeric"
            maxLength={3}
            autoComplete="off"
            spellCheck={false}
            aria-label={text.field}
            aria-invalid={over || undefined}
            aria-describedby="ss-score-message"
            placeholder="–"
            value={draft}
            onChange={(e) => onType(e.currentTarget.value)}
            onBlur={(e) => {
              // Ir para um botão da janelinha: o clique dele decide. Fora dela, close() já grava.
              if (e.relatedTarget instanceof Node && popRef.current?.contains(e.relatedTarget)) return flushDraft();
            }}
          />
          <span className="ss-sp-of" aria-hidden="true">{text.of}</span>
        </div>
        <div className="ss-sp-range">
          <input
            type="range"
            min={0}
            max={100}
            step={1}
            value={sliderValue}
            aria-label={text.slider}
            aria-valuetext={typed === null ? text.none : String(sliderValue)}
            data-unrated={typed === null || undefined}
            style={{ '--p': `${sliderValue}%` } as CSSProperties}
            onChange={(e) => onSlide(e.currentTarget.value)}
            onPointerUp={(e) => commit(Number(e.currentTarget.value))}
          />
          <div className="ss-sp-ticks" aria-hidden="true" />
        </div>
        <div className="ss-sp-presets" role="group" aria-label={text.presets}>
          {PRESETS.map((p) => (
            <button key={p} type="button" aria-pressed={saved === p} onClick={() => commit(p)}>
              {p}
            </button>
          ))}
        </div>
        <div className="ss-sp-foot">
          <span id="ss-score-message" className="ss-sp-status" role="status" aria-live="polite" data-tone={tone}>
            {messageText}
          </span>
          <button type="button" className="ss-sp-clear" disabled={!rated} onClick={remove}>
            {text.remove}
          </button>
        </div>
      </Fragment>
    );
  } else {
    body = (
      <div className="ss-sp-problem" role="status" aria-live="polite">
        <span>{state === 'loading' ? text.loading : getScoresFailure() === 'newer' ? text.newer : text.unreadable}</span>
        {state === 'failed' && (
          <button type="button" className="ss-sp-clear" onClick={() => void loadScores()}>
            {text.retry}
          </button>
        )}
      </div>
    );
  }

  const popover =
    open && pos ? (
      <div
        ref={popRef}
        className="ss-menu ss-score-pop"
        role="dialog"
        aria-label={text.dialog}
        data-open={shown ? 'true' : 'false'}
        style={{ position: 'fixed', top: pos.top, right: pos.right, left: 'auto' }}
      >
        <div className="ss-sp-head">
          <b>{text.heading}</b>
          <span>{text.range}</span>
        </div>
        {body}
      </div>
    ) : null;

  // Portal para o <body>, como o menu de status: a barra do Jogar cortaria a janelinha.
  const portalTarget = chipRef.current?.ownerDocument.body;
  const ReactDOM = (window as any).SP_REACTDOM;
  const rendered =
    popover && portalTarget && typeof ReactDOM?.createPortal === 'function' ? ReactDOM.createPortal(popover, portalTarget) : popover;

  return (
    <Fragment>
      <button
        ref={chipRef}
        type="button"
        className="ss-chip ss-score"
        data-rated={rated ? 'true' : 'false'}
        data-prompt={prompt ? 'true' : undefined}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={rated ? text.chipRated(saved) : text.chipUnrated}
        onClick={() => (open ? close() : openPopover())}
      >
        <Gauge value={saved} />
        <span className="ss-chip-label">{rated ? saved : prompt ? text.give : text.chip}</span>
      </button>
      {rendered}
    </Fragment>
  );
}
