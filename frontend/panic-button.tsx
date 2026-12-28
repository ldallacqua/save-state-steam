// Save State for Steam — botão de pânico.
//
// Fica no topo da lista de jogos, ao lado do botão de coleções (patch 7), e copia o visual dele.
// Um clique liga "Esconder jogos privados" na hora e sai da página de um deles, se estiver aberta. Com a
// conta do Save State, vale em todos os lugares, como nas configurações. Enquanto os jogos estão
// escondidos o botão some: mostrar de novo é pelas configurações ou por Ctrl+Shift+A (adult-hotkey.ts).
// Também some quando não há o que esconder ou o filtro não funciona nesta Steam.
import { useLayoutEffect, useRef, useSyncExternalStore } from 'react';
import { chooseHide, hasAdultGames, isAdultFilterAvailable, isHidingAdult, leaveFilteredPage } from './adult-filter';
import { getVersion, subscribe } from './collections';
import { Boundary, ensureStyles } from './components';
import { markSeen } from './diagnostics';
import { strings } from './localization';
import { navigate } from './navigate';

const text = strings.panic;

/** Olho riscado: diz "esconder" sem dizer o quê. */
const EyeOff = () => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12Z" />
    <circle cx="12" cy="12" r="3" />
    <path d="M4 4l16 16" />
  </svg>
);

function PanicButtonInner() {
  useSyncExternalStore(subscribe, getVersion);
  const ref = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => ensureStyles(ref.current?.ownerDocument));
  if (!isAdultFilterAvailable() || isHidingAdult() || !hasAdultGames()) return null;
  return (
    <div className="ss-panic-box">
      <button
        ref={ref}
        type="button"
        className="ss-panic"
        aria-label={text.label}
        title={text.label}
        onClick={() => {
          chooseHide(true);
          leaveFilteredPage(navigate);
        }}
      >
        <EyeOff />
      </button>
    </div>
  );
}

export function PanicButton() {
  markSeen('panicButton');
  return (
    <Boundary where="botão de pânico" surface="panicButton">
      <PanicButtonInner />
    </Boundary>
  );
}
