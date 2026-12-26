// Save State for Steam — o que muda, e de que lado, para as notas ficarem iguais aqui e no Save State.
//
// Três lados por jogo: a nota daqui, a do Save State agora e a que o Save State tinha na última
// sincronização (a base). Só um lado mudou: o outro acompanha. Os dois mudaram: vale a do Save State.
// Sem Steam, rede ou relógio aqui dentro: quem chama é frontend/score-sync.ts.

/** Nota de 0 a 100, ou null para um jogo sem nota. */
export type Score = number | null;
export type Scores = ReadonlyMap<number, Score>;

export interface Local {
  /** Notas deste PC, com a hora (segundos) em que mudaram. */
  scores: ReadonlyMap<number, { score: number; at: number }>;
  /** Notas que a pessoa tirou aqui desde a última sincronização, com a hora. Uma nota que falta sem
   *  estar nesta lista não foi tirada por ninguém (arquivo perdido, jogo novo na conta). */
  cleared: ReadonlyMap<number, number>;
  /** O jogo está nesta Biblioteca? Uma nota de fora dela não entra no arquivo. */
  owns(appid: number): boolean;
}

export interface Send {
  appid: number;
  score: Score;
}

export interface Plan {
  /** Notas que vêm do Save State para cá. */
  take: Map<number, Score>;
  /** Notas que vão daqui, da mais recente para a mais antiga. */
  send: Send[];
  /** Das que vêm, as que trocam uma nota que mudou aqui. */
  differ: number;
  /** Notas de jogos que não estão no Save State: ficam aqui. */
  waiting: number;
}

export function plan(local: Local, base: Scores, remote: Scores): Plan {
  const take = new Map<number, Score>();
  const send: (Send & { at: number })[] = [];
  let differ = 0;
  for (const [appid, theirs] of remote) {
    const entry = local.scores.get(appid);
    const mine = entry?.score ?? null;
    if (mine === theirs) continue;
    const was = base.get(appid) ?? null;
    const changedHere = mine === null ? was !== null && local.cleared.has(appid) : mine !== was;
    if (changedHere && theirs === was) {
      send.push({ appid, score: mine, at: entry?.at ?? local.cleared.get(appid) ?? 0 });
    } else if (mine !== null || local.owns(appid)) {
      take.set(appid, theirs);
      if (changedHere) differ++;
    }
  }
  send.sort((a, b) => b.at - a.at);
  let waiting = 0;
  for (const appid of local.scores.keys()) if (!remote.has(appid)) waiting++;
  return { take, send: send.map(({ appid, score }) => ({ appid, score })), differ, waiting };
}
