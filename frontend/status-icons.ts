// Ícones dos status.
//
// Contrato (o componente StatusIcon em components.tsx desenha assim):
//   <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5"
//        stroke-linecap="round" stroke-linejoin="round">
//   - cada item é um <path d=…>
//   - fill: true  → preenchido com currentColor e sem contorno
//   - a cor vem do CSS (color: var(--c) ou var(--fg))
//
// Chaves: as mesmas de data-status (playing, on-hold, …), mais conflict e custom
// (coleção marcada como status sem visual próprio). "none" não tem ícone.

export interface IconShape {
  d: string;
  fill?: boolean;
}

export const STATUS_ICONS: Record<string, IconShape[]> = {
  // play: triângulo cheio de cantos arredondados (o único "ao vivo")
  playing: [{ d: 'M5 3.9c0-.8.9-1.3 1.6-.9l6 4.1c.6.4.6 1.2 0 1.6l-6 4.1c-.7.4-1.6-.1-1.6-.9z', fill: true }],
  // pause: duas barras cheias
  'on-hold': [
    { d: 'M5 3h1c.6 0 1 .4 1 1v8c0 .6-.4 1-1 1H5c-.6 0-1-.4-1-1V4c0-.6.4-1 1-1z', fill: true },
    { d: 'M10 3h1c.6 0 1 .4 1 1v8c0 .6-.4 1-1 1h-1c-.6 0-1-.4-1-1V4c0-.6.4-1 1-1z', fill: true },
  ],
  // seta até a barra: o próximo da fila
  'up-next': [{ d: 'M2.5 8h8' }, { d: 'M7.5 5l3 3-3 3' }, { d: 'M13.5 3.5v9' }],
  // bandeja de entrada: fila de espera
  backlog: [
    { d: 'M2.5 9.5 4.2 4.4c.2-.5.6-.9 1.2-.9h5.2c.6 0 1 .4 1.2.9l1.7 5.1V12c0 .6-.4 1-1 1h-9c-.6 0-1-.4-1-1z' },
    { d: 'M2.5 9.5h3.2l.8 1.5h3l.8-1.5h3.2' },
  ],
  // interrogação solta
  maybe: [
    { d: 'M5.5 6a2.5 2.5 0 1 1 3.9 2.1C8.5 8.7 8 9.2 8 10' },
    { d: 'M8 11.6a.9.9 0 1 0 0 1.8.9.9 0 1 0 0-1.8z', fill: true },
  ],
  // seta circular anti-horária
  'to-replay': [{ d: 'M3 8a5 5 0 1 0 1.5-3.6' }, { d: 'M3 2.5v2.8h2.8' }],
  // laço de infinito
  played: [{ d: 'M8 8c-1.2-1.6-2.3-2.5-3.6-2.5a2.5 2.5 0 0 0 0 5c1.3 0 2.4-.9 3.6-2.5zm0 0c1.2 1.6 2.3 2.5 3.6 2.5a2.5 2.5 0 0 0 0-5c-1.3 0-2.4.9-3.6 2.5z' }],
  // círculo com check
  completed: [{ d: 'M8 2.5a5.5 5.5 0 1 0 0 11 5.5 5.5 0 1 0 0-11z' }, { d: 'M5.5 8.2l1.8 1.8 3.2-3.8' }],
  // caixa de arquivo morto
  retired: [{ d: 'M2.5 3.5h11v3h-11z' }, { d: 'M3.5 6.5V12c0 .6.4 1 1 1h7c.6 0 1-.4 1-1V6.5' }, { d: 'M6.5 9h3' }],
  // x pequeno e discreto
  dropped: [{ d: 'M5 5l6 6M11 5l-6 6' }],
  // olho fechado: deixado de lado, sem julgamento
  ignored: [
    { d: 'M2.5 6.5c1.4 2.1 3.3 3.2 5.5 3.2s4.1-1.1 5.5-3.2' },
    { d: 'M8 9.7v2.3' },
    { d: 'M4.7 8.9l-1.2 1.8' },
    { d: 'M11.3 8.9l1.2 1.8' },
  ],
  // lixeira (TRASH, nome antigo de IGNORED)
  trash: [
    { d: 'M2.5 4.5h11' },
    { d: 'M6 4.5V3h4v1.5' },
    { d: 'M4 4.5l.6 7.6c0 .5.4.9 1 .9h4.8c.6 0 1-.4 1-.9l.6-7.6' },
  ],
  // aviso: triângulo com exclamação
  conflict: [
    { d: 'M8 2.5 14 13H2z' },
    { d: 'M8 6.3v2.9' },
    { d: 'M8 10.6a.85.85 0 1 0 0 1.7.85.85 0 1 0 0-1.7z', fill: true },
  ],
  // ponto
  custom: [{ d: 'M8 4.5a3.5 3.5 0 1 0 0 7 3.5 3.5 0 1 0 0-7z', fill: true }],
};
