// Save State for Steam — painel nas configurações do Millennium.
import { DialogButton, Field, Toggle } from 'millennium';
import { useState, useSyncExternalStore } from 'react';
import { getAdultGames, isAdultFilterAvailable, isHidingAdult, setHideAdult } from './adult-filter';
import {
  countOf,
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

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

function AdultSection() {
  const [showList, setShowList] = useState(false);
  const games = getAdultGames();
  const available = isAdultFilterAvailable();

  const description = !available
    ? 'Não deu para ligar nesta versão da Steam.'
    : 'Tira da biblioteca os jogos que a Steam marca com conteúdo sexual adulto ou nudez frequente, o mesmo critério ' +
      'que a loja usa para esconder +18. Suas coleções e a pasta Ocultos não mudam, e vale só neste PC. ' +
      (games.length ? `${plural(games.length, 'jogo', 'jogos')} na sua biblioteca.` : 'Nenhum jogo assim na sua biblioteca.');

  return (
    <>
      <Field label="Esconder jogos adultos" description={description} bottomSeparator={games.length ? 'none' : 'standard'}>
        <Toggle value={isHidingAdult()} disabled={!available} onChange={setHideAdult} />
      </Field>
      {games.length > 0 && (
        <Field
          label="Quais jogos"
          description={showList ? games.map((g) => g.name).join(' · ') : undefined}
          indentLevel={1}
        >
          <DialogButton
            style={{ minWidth: 0, width: 'auto', padding: '0 16px', whiteSpace: 'nowrap', flex: 'none' }}
            onClick={() => setShowList((v) => !v)}
          >
            {showList ? 'Esconder lista' : 'Mostrar lista'}
          </DialogButton>
        </Field>
      )}
    </>
  );
}

export function SettingsPanel() {
  useSyncExternalStore(subscribe, getVersion);

  const collections = staticCollections();
  const overrides = getOverrides();
  const conflicts = getConflicts();

  return (
    <>
      <AdultSection />

      <Field
        label="Status exclusivo"
        description="Ao colocar um jogo numa coleção de status (pelo menu “Adicionar a”, arrastando ou pelo seletor), ele sai das outras coleções de status automaticamente."
      >
        <Toggle value={isExclusiveEnforced()} onChange={setExclusiveEnforced} />
      </Field>

      <Field
        label="Jogos em mais de um status"
        description={
          conflicts.length === 0
            ? 'Nenhum. Cada jogo está em no máximo uma coleção de status.'
            : conflicts.map((c) => `${c.name} (${c.statuses.join(' + ')})`).join(' · ')
        }
      >
        <span style={{ fontVariantNumeric: 'tabular-nums' }}>{conflicts.length}</span>
      </Field>

      <Field
        label="Coleções que contam como status"
        description="PLAYING, ON HOLD, BACKLOG, MAYBE, TO REPLAY, COMPLETED, RETIRED, DROPPED e TRASH já vêm ligadas e continuam ligadas se você renomear. Coleções novas com outro nome ficam desligadas até você marcar."
        bottomSeparator="none"
      />
      {collections.length === 0 && <Field label="Nenhuma coleção encontrada" indentLevel={1} />}
      {collections.map((c) => {
        const def = isDefaultStatus(c);
        const value = overrides[c.id] ?? def;
        return (
          <Field key={c.id} label={c.displayName} description={`${countOf(c)} jogos`} indentLevel={1}>
            <Toggle value={value} onChange={(v) => setOverride(c.id, v === def ? null : v)} />
          </Field>
        );
      })}
    </>
  );
}
