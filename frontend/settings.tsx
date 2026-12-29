// Save State for Steam — painel de configurações do plugin, no drawer do Millennium.
//
// Só aqui se diz o que a extensão esconde e onde os jogos estão. Nenhuma outra tela dá a entender que falta
// algo: a graça é quem usa o PC de outra pessoa não ficar sabendo.
import { Field, Toggle, DialogButton } from 'millennium';
import { useEffect, useState, useSyncExternalStore, type FocusEvent, type MouseEvent as ReactMouseEvent } from 'react';
import {
  getCoveredGames,
  isHidingAdult,
  isHidingOnStart,
  isPrivateUnknown,
  setHide,
  setHideOnStart,
} from './adult-filter';
import { getVersion, readIgnored, subscribe } from './collections';
import { ensureStyles } from './components';
import {
  buildReport,
  copyText,
  getChecks,
  getDiagnosticsVersion,
  loadEnvironment,
  subscribeDiagnostics,
  summarize,
  type Environment,
  type Tone,
} from './diagnostics';
import { strings } from './localization';
import { getHiddenState } from './steam-hidden';

const text = strings.settings;

// O painel fica numa janela da Steam sem o nosso CSS: injeta ao montar.
const styleRef = (el: HTMLElement | null) => ensureStyles(el?.ownerDocument);

// O Field da Steam cancela o mousedown (para mover o foco do controle), o que impede selecionar
// texto com o mouse. No relatório para copiar à mão: não deixa o evento subir e seleciona tudo.
const keepMouseSelection = (e: ReactMouseEvent) => e.stopPropagation();
const selectAll = (e: FocusEvent<HTMLElement>) => e.currentTarget.ownerDocument.defaultView?.getSelection()?.selectAllChildren(e.currentTarget);

// =====================================================================
// Esconder jogos privados: os adultos e os privados. A lista fica dentro do mesmo card
// =====================================================================
function PrivateSection() {
  const [showList, setShowList] = useState(false);
  const games = getCoveredGames();
  const state = getHiddenState();
  const problem = state === 'stuck' ? text.hiddenStuck : state === 'failed' ? text.hiddenFailed : null;

  const description = (
    <div ref={styleRef}>
      {text.privateDescription}
      {isPrivateUnknown() && <> {text.privateUnavailable}</>}
      {/* role="status" fica sempre montado: leitores de tela anunciam só a frase nova. */}
      <div role="status">
        {problem && <div className="ss-set-note">{problem}</div>}
        {state === 'waiting' && <div className="ss-set-moved">{text.hiddenWaiting}</div>}
      </div>
      {games.length === 0 && <div className="ss-set-moved">{text.noPrivateGames}</div>}
      {games.length > 0 && (
        <button type="button" className="ss-set-link" aria-expanded={showList} onClick={() => setShowList((v) => !v)}>
          {showList ? text.hidePrivateList : text.showPrivateList(games.length)}
        </button>
      )}
      {showList && games.length > 0 && (
        <ul className="ss-set-games" aria-label={text.privateList} tabIndex={0}>
          {games.map((g) => (
            <li key={g.appid}>
              <span>{g.name}</span> <small>{g.adult ? text.reasonAdult : text.reasonPrivate}</small>
            </li>
          ))}
        </ul>
      )}
    </div>
  );

  return (
    <Field label={text.hidePrivate} description={description}>
      <Toggle value={isHidingAdult()} onChange={setHide} />
    </Field>
  );
}

// =====================================================================
// A coleção Ignored: os jogos que "mostrar" não tira de Ocultos
// =====================================================================
function IgnoredSection() {
  const ignored = readIgnored();
  return (
    <Field
      label={text.ignored}
      description={
        <div ref={styleRef}>
          {text.ignoredDescription}
          {ignored !== undefined && <div className="ss-set-moved">{ignored ? text.ignoredFound(ignored.size) : text.ignoredMissing}</div>}
        </div>
      }
    />
  );
}

// =====================================================================
// Esconder ao abrir a Steam: cada sessão neste PC começa com os jogos escondidos
// =====================================================================
function HideOnStartSection() {
  return (
    <Field label={text.hideOnStart} description={text.hideOnStartDescription}>
      <Toggle value={isHidingOnStart()} onChange={setHideOnStart} />
    </Field>
  );
}

// =====================================================================
// Diagnóstico: resumo, detalhes sob demanda e o relatório
// =====================================================================
function DiagStatus({ tone, children }: { tone: Tone; children: string }) {
  return (
    <span className="ss-diag-status" data-tone={tone}>
      {children}
    </span>
  );
}

type CopyState = 'idle' | 'copied' | 'failed';

function DiagnosticsSection() {
  useSyncExternalStore(subscribeDiagnostics, getDiagnosticsVersion);
  const [env, setEnv] = useState<Environment | null>(null);
  const [copy, setCopy] = useState<CopyState>('idle');
  /** null = automático: aberto quando algo precisa de atenção */
  const [expanded, setExpanded] = useState<boolean | null>(null);

  useEffect(() => {
    let alive = true;
    loadEnvironment().then((e) => alive && setEnv(e));
    return () => {
      alive = false;
    };
  }, []);

  // "Copiado" some sozinho; a falha fica, porque o texto para copiar à mão continua na tela.
  useEffect(() => {
    if (copy !== 'copied') return undefined;
    const t = setTimeout(() => setCopy('idle'), 5000);
    return () => clearTimeout(t);
  }, [copy]);

  const checks = getChecks();
  const summary = summarize(checks);
  const report = env ? buildReport(checks, env) : null;
  const open = expanded ?? (summary.tone === 'warn' || summary.tone === 'error');

  const onCopy = async (e: ReactMouseEvent<HTMLButtonElement>) => {
    if (!report) return;
    const doc = e.currentTarget?.ownerDocument ?? document;
    setCopy((await copyText(report, doc)) ? 'copied' : 'failed');
  };

  // role="status": leitores de tela anunciam a confirmação ou a falha da cópia (só a frase, não o relatório).
  const reportDescription = (
    <div>
      <div role="status">
        {copy === 'copied'
          ? text.copied
          : copy === 'failed'
            ? text.copyFailed
            : text.reportDescription}
      </div>
      {copy === 'failed' && (
        <pre
          className="ss-diag-report"
          tabIndex={0}
          aria-label={text.report}
          onMouseDown={keepMouseSelection}
          onFocus={selectAll}
        >
          {report}
        </pre>
      )}
    </div>
  );

  return (
    <Field label={text.diagnostics} childrenLayout="below" description={reportDescription}>
      <div ref={styleRef} className="ss-diag">
        <div className="ss-diag-head">
          <DiagStatus tone={summary.tone}>{summary.text}</DiagStatus>
          <button type="button" className="ss-set-link" aria-expanded={open} onClick={() => setExpanded(!open)}>
            {open ? text.hideDetails : text.details}
          </button>
        </div>
        {checks.some((c) => c.tone === 'waiting' && (c.id === 'panicButton' || c.id === 'notifications')) && <p className="ss-diag-tip">{strings.diagnostics.waitingTip}</p>}
        {open && (
          <ul className="ss-diag-list">
            {checks.map((c) => (
              <li key={c.id} className="ss-diag-row">
                <span className="ss-diag-label">{c.label}</span>
                <DiagStatus tone={c.tone}>{c.value}</DiagStatus>
                {c.hint && (c.tone === 'warn' || c.tone === 'error' || c.tone === 'waiting') && <p className="ss-diag-hint">{c.hint}</p>}
              </li>
            ))}
          </ul>
        )}
        {/* inline: o CSS dos botões da Steam ganharia de uma classe nossa */}
        <DialogButton style={{ width: '100%', minWidth: 0, marginTop: 10 }} disabled={!report} onClick={onCopy}>
          {text.copyReport}
        </DialogButton>
      </div>
    </Field>
  );
}

export function SettingsPanel() {
  useSyncExternalStore(subscribe, getVersion);

  return (
    <>
      <PrivateSection />
      <IgnoredSection />
      <HideOnStartSection />
      <DiagnosticsSection />
    </>
  );
}
