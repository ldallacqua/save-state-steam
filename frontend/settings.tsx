// Save State for Steam — painel nas configurações do Millennium.
//
// O painel abre num drawer estreito: cada Field vira um card com ≈240px úteis (label 14px,
// descrição 12px). Por isso: textos de 1–3 linhas, listas compactas dentro de um card só
// (em vez de um card por item) e detalhes sob demanda.
import { DialogButton, Dropdown, Field, Toggle } from 'millennium';
import { FocusEvent, MouseEvent as ReactMouseEvent, useEffect, useState, useSyncExternalStore } from 'react';
import { getAdultGames, isAdultFilterAvailable, isHidingAdult, setHideAdult } from './adult-filter';
import {
  AUTO_HOLD_DAYS,
  findAutoHoldStatuses,
  getAutoHoldDays,
  getAutoHoldState,
  getAutoHoldVersion,
  getAutoPlay,
  getAutoPlayState,
  setAutoHoldDays,
  setAutoPlay,
  subscribeAutoHold,
} from './auto-hold';
import {
  countOf,
  describeCollection,
  getConflicts,
  getOverrides,
  getVersion,
  isDefaultStatus,
  isExclusiveEnforced,
  setExclusiveEnforced,
  setOverride,
  staticCollections,
  subscribe,
} from './collections';
import { customVars, ensureStyles, StatusIcon } from './components';
import {
  buildReport,
  copyText,
  type Environment,
  getChecks,
  getDiagnosticsVersion,
  loadEnvironment,
  subscribeDiagnostics,
  summarize,
  type Tone,
  WAITING_TIP,
} from './diagnostics';

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

// O painel fica numa janela da Steam sem o nosso CSS: injeta ao montar.
const styleRef = (el: HTMLElement | null) => ensureStyles(el?.ownerDocument);

// O Field da Steam cancela o mousedown (para mover o foco do controle), o que impede selecionar
// texto com o mouse. No relatório para copiar à mão: não deixa o evento subir e seleciona tudo.
const keepMouseSelection = (e: ReactMouseEvent) => e.stopPropagation();
const selectAll = (e: FocusEvent<HTMLElement>) => e.currentTarget.ownerDocument.defaultView?.getSelection()?.selectAllChildren(e.currentTarget);

const CONFLICTS_SHOWN = 5;

// =====================================================================
// Sugestão de uso: para quem não sabe por onde começar. Cada um organiza como quiser.
// =====================================================================
const GUIDE: { key: string; name: string; text: string }[] = [
  { key: 'playing', name: 'PLAYING', text: 'está jogando agora.' },
  { key: 'on-hold', name: 'ON HOLD', text: 'começou, não terminou e quer voltar. Com as opções automáticas acima, o jogo pode entrar e sair sozinho.' },
  { key: 'backlog', name: 'BACKLOG', text: 'quer jogar e ainda não começou.' },
  { key: 'maybe', name: 'MAYBE', text: 'ainda não decidiu se vai jogar.' },
  { key: 'caught-up', name: 'CAUGHT UP', text: 'jogou tudo o que já saiu e aguarda mais conteúdo: temporada nova, DLC ou atualização.' },
  { key: 'completed', name: 'COMPLETED', text: 'terminou e não espera mais nada. Para rejogar depois, use também uma coleção comum.' },
  { key: 'dropped', name: 'DROPPED', text: 'jogou e largou. Dá para voltar quando quiser.' },
  { key: 'trash', name: 'TRASH', text: 'não vai jogar.' },
];

function StatusGuide() {
  return (
    <div className="ss-guide">
      <p>Uma sugestão para começar. Use os nomes e as coleções que fizerem sentido para você.</p>
      <ul>
        {GUIDE.map((g) => (
          <li key={g.key} className="ss-guide-row" data-status={g.key}>
            <span className="ss-set-icon" aria-hidden="true">
              <StatusIcon status={g.key} />
            </span>
            <span>
              <strong>{g.name}</strong>: {g.text}
            </span>
          </li>
        ))}
      </ul>
      <p>
        Quem já usa TO REPLAY ou RETIRED pode continuar usando. Para o que não é uma etapa, como co-op ou “quero
        rejogar”, use uma coleção comum: ela convive com qualquer status.
      </p>
    </div>
  );
}

// =====================================================================
// Coleções de status: uma lista compacta num card só
// =====================================================================
function CollectionsSection() {
  /** null = automático: aberta quando nenhuma coleção conta como status */
  const [guide, setGuide] = useState<boolean | null>(null);
  const overrides = getOverrides();
  const conflicts = getConflicts();
  // Ordem fixa (a do menu Status, depois as outras por nome): ligar e desligar não muda a posição.
  const rows = staticCollections()
    .map((c) => {
      const byDefault = isDefaultStatus(c);
      return { c, byDefault, on: overrides[c.id] ?? byDefault, info: describeCollection(c) };
    })
    .sort((a, b) => a.info.group - b.info.group || a.info.order - b.info.order || a.info.name.localeCompare(b.info.name));

  const showGuide = guide ?? !rows.some((r) => r.on);

  return (
    <Field
      label="Coleções de status"
      childrenLayout="below"
      description={
        <div>
          Coleções com os nomes padrão já vêm ligadas e continuam ligadas se você renomear.
          <button type="button" className="ss-set-link" aria-expanded={showGuide} onClick={() => setGuide(!showGuide)}>
            {showGuide ? 'Ocultar a sugestão' : 'Como usar cada status'}
          </button>
          {showGuide && <StatusGuide />}
        </div>
      }
    >
      <div ref={styleRef} className="ss-set">
        {rows.length === 0 && <div className="ss-set-empty">Nenhuma coleção ainda. Crie na Biblioteca da Steam.</div>}
        {rows.map(({ c, byDefault, on, info }) => {
          const n = countOf(c);
          return (
            <div
              key={c.id}
              className="ss-set-row"
              data-on={on ? 'true' : 'false'}
              data-status={on ? info.key : 'none'}
              style={on ? customVars(info) : undefined}
            >
              <span className="ss-set-icon" aria-hidden="true">
                {on && <StatusIcon status={info.key} />}
              </span>
              <span className="ss-set-title">
                <span className="ss-set-name" title={c.displayName}>{c.displayName}</span>
                <span className="ss-set-count" title={plural(n, 'jogo', 'jogos')}>({n})</span>
              </span>
              <Toggle value={on} onChange={(v) => setOverride(c.id, v === byDefault ? null : v)} />
            </div>
          );
        })}
        {conflicts.length > 0 && (
          <div className="ss-set-note" role="note">
            <strong>{plural(conflicts.length, 'jogo está', 'jogos estão')} em mais de um status.</strong> Escolha um no seletor
            ou no menu Status.
            <ul>
              {conflicts.slice(0, CONFLICTS_SHOWN).map((g) => (
                <li key={g.appid}>
                  {g.name} <span>({g.statuses.join(' + ')})</span>
                </li>
              ))}
              {conflicts.length > CONFLICTS_SHOWN && <li>e mais {conflicts.length - CONFLICTS_SHOWN}</li>}
            </ul>
          </div>
        )}
      </div>
    </Field>
  );
}

// =====================================================================
// Mover para PLAYING ao abrir: qualquer status, menos COMPLETED
// =====================================================================
function AutoPlaySection() {
  useSyncExternalStore(subscribeAutoHold, getAutoHoldVersion);
  const { playing, completed } = findAutoHoldStatuses();
  const on = getAutoPlay();
  const { moved } = getAutoPlayState();
  const name = playing?.name ?? 'PLAYING';

  const description = !playing ? (
    'Precisa da coleção PLAYING como status.'
  ) : (
    <div>
      Ao abrir um jogo, ele vai para {playing.name}, mesmo sem status.
      {completed && <> Só {completed.name} fica como está, para rejogar sem perder a marca.</>}
      {on && moved > 0 && (
        <div className="ss-set-moved">
          Nesta sessão: {plural(moved, 'jogo foi', 'jogos foram')} para {playing.name}.
        </div>
      )}
    </div>
  );

  return (
    <Field label={`Mover para ${name} ao abrir`} description={description}>
      <Toggle value={on} disabled={!playing && !on} onChange={setAutoPlay} />
    </Field>
  );
}

// =====================================================================
// Pausar jogos parados: PLAYING → ON HOLD pela última vez que o jogo foi aberto
// =====================================================================
function AutoHoldSection() {
  useSyncExternalStore(subscribeAutoHold, getAutoHoldVersion);
  const { playing, hold } = findAutoHoldStatuses();
  const days = getAutoHoldDays();
  const { moved } = getAutoHoldState();
  const returns = getAutoPlay();
  const choices: number[] = AUTO_HOLD_DAYS.includes(days as (typeof AUTO_HOLD_DAYS)[number]) || !days ? [...AUTO_HOLD_DAYS] : [...AUTO_HOLD_DAYS, days].sort((a, b) => a - b);
  const options = [{ data: 0, label: 'Desligado' }, ...choices.map((d) => ({ data: d, label: `${d} dias` }))];

  const description =
    !playing || !hold ? (
      'Precisa das coleções PLAYING e ON HOLD como status.'
    ) : (
      <div>
        Se um jogo ficar o tempo escolhido sem ser aberto, sai de {playing.name} e vai para {hold.name}.{' '}
        {returns ? `Quando você abre de novo, ele volta para ${playing.name}.` : 'Ligue a opção acima para o jogo voltar sozinho quando você abrir.'}
        {days > 0 && moved > 0 && (
          <div className="ss-set-moved">
            Nesta sessão: {plural(moved, 'jogo foi', 'jogos foram')} para {hold.name}.
          </div>
        )}
      </div>
    );

  return (
    <Field label="Pausar jogos parados" childrenLayout="below" description={description}>
      <Dropdown
        rgOptions={options}
        selectedOption={days}
        disabled={(!playing || !hold) && !days}
        onChange={(o) => setAutoHoldDays(Number(o.data) || 0)}
      />
    </Field>
  );
}

// =====================================================================
// Esconder jogos adultos: a lista fica dentro do mesmo card
// =====================================================================
function AdultSection() {
  const [showList, setShowList] = useState(false);
  const games = getAdultGames();
  const available = isAdultFilterAvailable();

  const description = !available ? (
    'Não deu para ligar nesta versão da Steam.'
  ) : (
    <div ref={styleRef}>
      Esconde da Biblioteca os jogos com conteúdo sexual adulto ou nudez frequente. Não mexe nas coleções e vale só neste PC.
      {games.length === 0 ? (
        ' Nenhum jogo assim na sua biblioteca.'
      ) : (
        <button type="button" className="ss-set-link" aria-expanded={showList} onClick={() => setShowList((v) => !v)}>
          {showList ? 'Ocultar a lista' : games.length === 1 ? 'Ver o jogo' : `Ver os ${games.length} jogos`}
        </button>
      )}
      {showList && games.length > 0 && (
        <ul className="ss-set-games" aria-label="Jogos adultos na sua biblioteca">
          {games.map((g) => (
            <li key={g.appid}>{g.name}</li>
          ))}
        </ul>
      )}
    </div>
  );

  return (
    <Field label="Esconder jogos adultos" description={description}>
      <Toggle value={isHidingAdult()} disabled={!available} onChange={setHideAdult} />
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
  useSyncExternalStore(subscribeAutoHold, getAutoHoldVersion);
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
          ? 'Copiado. Cole ao relatar o problema no GitHub do projeto.'
          : copy === 'failed'
            ? 'Não deu para copiar. Selecione o texto abaixo e copie com Ctrl+C.'
            : 'Se algo sumir depois de uma atualização da Steam, envie o relatório no GitHub do projeto. Ele não inclui a lista de jogos nem os nomes das suas coleções.'}
      </div>
      {copy === 'failed' && (
        <pre
          className="ss-diag-report"
          tabIndex={0}
          aria-label="Relatório de diagnóstico"
          onMouseDown={keepMouseSelection}
          onFocus={selectAll}
        >
          {report}
        </pre>
      )}
    </div>
  );

  return (
    <Field label="Diagnóstico" childrenLayout="below" description={reportDescription}>
      <div ref={styleRef} className="ss-diag">
        <div className="ss-diag-head">
          <DiagStatus tone={summary.tone}>{summary.text}</DiagStatus>
          <button type="button" className="ss-set-link" aria-expanded={open} onClick={() => setExpanded(!open)}>
            {open ? 'Ocultar' : 'Detalhes'}
          </button>
        </div>
        {checks.some((c) => c.tone === 'waiting') && <p className="ss-diag-tip">{WAITING_TIP}</p>}
        {open && (
          <ul className="ss-diag-list">
            {checks.map((c) => (
              <li key={c.id} className="ss-diag-row">
                <span className="ss-diag-label">{c.label}</span>
                <DiagStatus tone={c.tone}>{c.value}</DiagStatus>
                {c.hint && (c.tone === 'warn' || c.tone === 'error') && <p className="ss-diag-hint">{c.hint}</p>}
              </li>
            ))}
          </ul>
        )}
        {/* inline: o CSS dos botões da Steam ganharia de uma classe nossa */}
        <DialogButton style={{ width: '100%', minWidth: 0, marginTop: 10 }} disabled={!report} onClick={onCopy}>
          Copiar relatório
        </DialogButton>
      </div>
    </Field>
  );
}

export function SettingsPanel() {
  useSyncExternalStore(subscribe, getVersion);

  return (
    <>
      <Field label="Status exclusivo" description="Ao entrar numa coleção de status, o jogo sai das outras.">
        <Toggle value={isExclusiveEnforced()} onChange={setExclusiveEnforced} />
      </Field>
      <AutoPlaySection />
      <AutoHoldSection />
      <CollectionsSection />
      <AdultSection />
      <DiagnosticsSection />
    </>
  );
}
