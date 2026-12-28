// Save State for Steam — as chamadas ao Save State, uma por vez (sync_* em backend/main.lua).
//
// Usado pelas notas (score-sync.ts) e pelos jogos privados (private-sync.ts).

/** Sem resposta, ou uma que não dá para entender. */
export class Unreachable extends Error {}
/** O Save State não aceita mais a chave deste PC. */
export class AccessEnded extends Error {}
/** A chave vale, mas a conta não permitiu isto a este PC. */
export class NotAllowed extends Error {}
/** O Save State não conhece este endereço. */
export class Missing extends Unreachable {}

// O Lua do plugin atende uma chamada por vez: uma chamada de rede de cada vez também aqui.
let line: Promise<unknown> = Promise.resolve();
export function inLine<T>(run: () => Promise<T>): Promise<T> {
  const next = line.then(run, run);
  line = next.catch(() => {});
  return next;
}

/** O Millennium já converte em objeto um retorno que é JSON. */
export function parsed(raw: unknown): any {
  if (typeof raw !== 'string') return raw ?? null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

export async function ask(run: () => Promise<unknown>): Promise<{ status: number; body: any }> {
  try {
    const got = parsed(await inLine(run));
    return { status: Number(got?.status) || 0, body: got?.body ?? null };
  } catch {
    return { status: 0, body: null };
  }
}

/** O corpo de uma resposta boa. valid: a conexão ainda é a de quando a chamada entrou na fila; se não
 *  for, ela não sai, porque iria com a chave de outra. */
export async function answerOf(valid: () => boolean, run: () => Promise<unknown>): Promise<any> {
  const { status, body } = await ask(async () => {
    if (!valid()) throw new Error('a conexão mudou');
    return run();
  });
  if (status === 401) throw new AccessEnded();
  if (status === 403) throw new NotAllowed();
  if (status === 404) throw new Missing();
  if (status !== 200 || !body || typeof body !== 'object') throw new Unreachable();
  return body;
}
