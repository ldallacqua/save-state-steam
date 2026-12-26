// Save State for Steam — painel nas configurações do Millennium.
//
// O painel abre num drawer estreito: cada Field vira um card com ≈240px úteis (label 14px,
// descrição 12px). Por isso: textos de 1–3 linhas, listas compactas dentro de um card só
// (em vez de um card por item) e detalhes sob demanda.
import { DialogButton, Dropdown, Field, Toggle } from 'millennium';
import { FocusEvent, MouseEvent as ReactMouseEvent, useEffect, useState, useSyncExternalStore } from 'react';
import {
  getAdultGames,
  getPrivateGames,
  isAdultFilterAvailable,
  isHidingAdult,
  isHidingOnStart,
  isHidingPrivate,
  isPrivateFilterAvailable,
  setHideAdult,
  setHideOnStart,
  setHidePrivate,
} from './adult-filter';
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
} from './diagnostics';
import { canOpenFolder, exportGames, openFolder } from './export';
import { getLibraryViewVersion, getRowArt, ROW_ART_MODES, RowArtMode, setRowArt, subscribeLibraryView } from './library-view';
import { strings } from './localization';
import { getSteamHiddenInfo, isHidingInSteam, setHideInSteam } from './steam-hidden';
import { SyncSection } from './sync-settings';

const { common, guide: guideText, settings: text } = strings;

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
const GUIDE = ['playing', 'on-hold', 'up-next', 'backlog', 'maybe', 'played', 'completed', 'dropped', 'ignored'] as const;

function StatusGuide() {
  return (
    <div className="ss-guide">
      <p>{guideText.intro}</p>
      <ul>
        {GUIDE.map((key) => (
          <li key={key} className="ss-guide-row" data-status={key}>
            <span className="ss-set-icon" aria-hidden="true">
              <StatusIcon status={key} />
            </span>
            <span>
              <strong>{key.replace('-', ' ').toUpperCase()}</strong>: {guideText[key]}
            </span>
          </li>
        ))}
      </ul>
      <p>{guideText.collections}</p>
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
      label={text.collections}
      childrenLayout="below"
      description={
        <div>
          {text.collectionsDescription}
          <button type="button" className="ss-set-link" aria-expanded={showGuide} onClick={() => setGuide(!showGuide)}>
            {showGuide ? text.hideGuide : text.showGuide}
          </button>
          {showGuide && <StatusGuide />}
        </div>
      }
    >
      <div ref={styleRef} className="ss-set">
        {rows.length === 0 && <div className="ss-set-empty">{text.noCollections}</div>}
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
                <span className="ss-set-count" title={common.gameCount(n)}>({n})</span>
              </span>
              <Toggle value={on} onChange={(v) => setOverride(c.id, v === byDefault ? null : v)} />
            </div>
          );
        })}
        {conflicts.length > 0 && (
          <div className="ss-set-note" role="note">
            <strong>{text.conflicts(conflicts.length)}</strong> {text.resolveConflicts}
            <ul>
              {conflicts.slice(0, CONFLICTS_SHOWN).map((g) => (
                <li key={g.appid}>
                  {g.name} <span>({g.statuses.join(' + ')})</span>
                </li>
              ))}
              {conflicts.length > CONFLICTS_SHOWN && <li>{text.more(conflicts.length - CONFLICTS_SHOWN)}</li>}
            </ul>
          </div>
        )}
      </div>
    </Field>
  );
}

// =====================================================================
// Exportar lista de jogos: um CSV para mandar a uma IA. O resultado ocupa o lugar da descrição,
// como a cópia do relatório no diagnóstico.
// =====================================================================
type ExportView =
  | { kind: 'idle' | 'saving' | 'loading' | 'copied' | 'copy-failed' }
  | { kind: 'saved'; path: string; file: string; folder: string; games: number; noScores: boolean }
  | { kind: 'failed'; csv: string };

/** Só o nome da pasta ("Downloads"): o caminho inteiro fica no title. */
const folderName = (folder: string) => folder.split(/[\\/]/).filter(Boolean).pop() ?? folder;

function ExportSection() {
  const [view, setView] = useState<ExportView>({ kind: 'idle' });

  const onSave = async () => {
    setView({ kind: 'saving' });
    const result = await exportGames();
    if (result.status === 'saved') setView({ ...result, kind: 'saved' });
    else if (result.status === 'failed') setView({ kind: 'failed', csv: result.csv });
    else setView({ kind: 'loading' });
  };

  const onCopy = async (e: ReactMouseEvent<HTMLButtonElement>) => {
    if (view.kind !== 'failed') return;
    const doc = e.currentTarget?.ownerDocument ?? document;
    setView((await copyText(view.csv, doc)) ? { kind: 'copied' } : { kind: 'copy-failed' });
  };

  // role="status" fica sempre no mesmo elemento: leitores de tela anunciam só a frase nova.
  const message =
    view.kind === 'saved' ? text.csvSaved(view.games, folderName(view.folder))
      : view.kind === 'failed' ? text.csvFailed
        : view.kind === 'loading' ? text.csvLoading
          : view.kind === 'copied' ? text.csvCopied
            : view.kind === 'copy-failed' ? text.csvCopyFailed
              : `${text.exportDescription} ${text.exportLeavesOut(isHidingAdult(), isHidingAdult() && isHidingPrivate())}`;

  const description = (
    <div ref={styleRef}>
      <div role="status">
        {/* As notas ficaram de fora (arquivo de notas ilegível): vem antes, para não separar a frase do arquivo. */}
        {view.kind === 'saved' && view.noScores && <span className="ss-export-warn">{text.csvNoScores}</span>}
        {message}
      </div>
      {view.kind === 'saved' && (
        <>
          <div className="ss-export-file" title={view.path} onMouseDown={keepMouseSelection}>
            {view.file}
          </div>
          {canOpenFolder() && (
            <button type="button" className="ss-set-link" onClick={() => openFolder(view.folder)}>
              {text.openFolder}
            </button>
          )}
        </>
      )}
      {view.kind === 'failed' && (
        <button type="button" className="ss-set-link" onClick={onCopy}>
          {text.copyCsv}
        </button>
      )}
    </div>
  );

  return (
    <Field label={text.exportList} childrenLayout="below" description={description}>
      {/* inline: o CSS dos botões da Steam ganharia de uma classe nossa */}
      <DialogButton style={{ width: '100%', minWidth: 0 }} disabled={view.kind === 'saving'} onClick={onSave}>
        {view.kind === 'saving' ? text.savingCsv : text.saveCsv}
      </DialogButton>
    </Field>
  );
}

// =====================================================================
// Mover para PLAYING ao abrir: mantém COMPLETED e PLAYED
// =====================================================================
function AutoPlaySection() {
  useSyncExternalStore(subscribeAutoHold, getAutoHoldVersion);
  const { playing, completed, played } = findAutoHoldStatuses();
  const on = getAutoPlay();
  const { moved } = getAutoPlayState();
  const name = playing?.name ?? 'PLAYING';
  const stays = [completed?.name, played?.name].filter((name): name is string => !!name);

  const description = !playing ? (
    text.launchRequiresPlaying
  ) : (
    <div>
      {text.launchDescription(playing.name)}
      {stays.length > 0 && <> {text.keepsStatus(stays)}</>}
      {on && moved > 0 && (
        <div className="ss-set-moved">
          {text.movedThisSession(moved, playing.name)}
        </div>
      )}
    </div>
  );

  return (
    <Field label={text.moveOnLaunch(name)} description={description}>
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
  const options = [{ data: 0, label: common.off }, ...choices.map((d) => ({ data: d, label: common.days(d) }))];

  const description =
    !playing || !hold ? (
      text.pauseRequiresCollections
    ) : (
      <div>
        {text.pauseDescription(playing.name, hold.name)}{' '}
        {returns ? text.resumeOnLaunch(playing.name) : text.enableResume}
        {days > 0 && moved > 0 && (
          <div className="ss-set-moved">
            {text.movedThisSession(moved, hold.name)}
          </div>
        )}
      </div>
    );

  return (
    <Field label={text.pause} childrenLayout="below" description={description}>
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
// Imagens na lista de jogos: ícones da Steam, banners ou capas, em linhas mais altas
// =====================================================================
function RowArtSection() {
  useSyncExternalStore(subscribeLibraryView, getLibraryViewVersion);
  const options = ROW_ART_MODES.map((m) => ({ data: m, label: text.rowArtModes[m] }));
  return (
    <Field label={text.rowArt} childrenLayout="below" description={text.rowArtDescription}>
      <Dropdown rgOptions={options} selectedOption={getRowArt()} onChange={(o) => setRowArt(o.data as RowArtMode)} />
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
    text.adultUnavailable
  ) : (
    <div ref={styleRef}>
      {text.adultDescription}
      {games.length === 0 ? (
        <> {text.noAdultGames}</>
      ) : (
        <button type="button" className="ss-set-link" aria-expanded={showList} onClick={() => setShowList((v) => !v)}>
          {showList ? text.hideAdultList : text.showAdultList(games.length)}
        </button>
      )}
      {showList && games.length > 0 && (
        <ul className="ss-set-games" aria-label={text.adultList}>
          {games.map((g) => (
            <li key={g.appid}>{g.name}</li>
          ))}
        </ul>
      )}
    </div>
  );

  return (
    <Field label={text.hideAdult} description={description}>
      <Toggle value={isHidingAdult()} disabled={!available} onChange={setHideAdult} />
    </Field>
  );
}

// =====================================================================
// Esconder também os privados: os que o usuário marcou como privados na Steam somem com os adultos
// =====================================================================
function PrivateSection() {
  const [showList, setShowList] = useState(false);
  const available = isPrivateFilterAvailable();
  const on = isHidingPrivate();
  const games = available ? getPrivateGames() : [];

  const description = !available ? (
    text.privateUnavailable
  ) : (
    <div ref={styleRef}>
      {text.privateDescription}
      {games.length === 0 ? (
        <> {text.noPrivateGames}</>
      ) : (
        <button type="button" className="ss-set-link" aria-expanded={showList} onClick={() => setShowList((v) => !v)}>
          {showList ? text.hideAdultList : text.showAdultList(games.length)}
        </button>
      )}
      {showList && games.length > 0 && (
        <ul className="ss-set-games" aria-label={text.privateList}>
          {games.map((g) => (
            <li key={g.appid}>{g.name}</li>
          ))}
        </ul>
      )}
    </div>
  );

  return (
    <Field label={text.hidePrivate} description={description}>
      <Toggle value={on} disabled={!available && !on} onChange={setHidePrivate} />
    </Field>
  );
}

// =====================================================================
// Esconder em outros aparelhos: os mesmos jogos entram na coleção Ocultos da conta
// =====================================================================
function HideInSteamSection() {
  const available = isAdultFilterAvailable();
  const on = isHidingInSteam();
  const { state, count } = getSteamHiddenInfo();
  // Jogos que ficaram em Ocultos ao mostrar: avisa mesmo com o filtro ou a opção desligados.
  const active = on && isHidingAdult();
  const problem = state === 'stuck' ? text.hideInSteamStuck : active && state === 'failed' ? text.hideInSteamFailed : null;
  const status = !active || problem ? null
    : state === 'waiting' ? text.hideInSteamWaiting
      : count > 0 ? text.hideInSteamCount(count) : null;

  return (
    <Field
      label={text.hideInSteam}
      description={
        <div ref={styleRef}>
          {available ? text.hideInSteamDescription : text.adultUnavailable}
          {/* role="status" fica sempre montado: leitores de tela anunciam só a frase nova. */}
          <div role="status">
            {problem && <div className="ss-set-note">{problem}</div>}
            {status && <div className="ss-set-moved">{status}</div>}
          </div>
        </div>
      }
    >
      <Toggle value={on} disabled={!available && !on} onChange={setHideInSteam} />
    </Field>
  );
}

// =====================================================================
// Esconder ao abrir a Steam: cada sessão começa com os jogos adultos escondidos
// =====================================================================
function HideOnStartSection() {
  const available = isAdultFilterAvailable();
  const on = isHidingOnStart();
  return (
    <Field label={text.hideOnStart} description={available ? text.hideOnStartDescription : text.adultUnavailable}>
      <Toggle value={on} disabled={!available && !on} onChange={setHideOnStart} />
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
  useSyncExternalStore(subscribeLibraryView, getLibraryViewVersion);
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
        {checks.some((c) => c.tone === 'waiting' && c.id !== 'scoreSync') && <p className="ss-diag-tip">{strings.diagnostics.waitingTip}</p>}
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
      <Field label={text.exclusive} description={text.exclusiveDescription}>
        <Toggle value={isExclusiveEnforced()} onChange={setExclusiveEnforced} />
      </Field>
      <AutoPlaySection />
      <AutoHoldSection />
      <SyncSection />
      <CollectionsSection />
      <ExportSection />
      <RowArtSection />
      <AdultSection />
      <PrivateSection />
      <HideInSteamSection />
      <HideOnStartSection />
      <DiagnosticsSection />
    </>
  );
}
