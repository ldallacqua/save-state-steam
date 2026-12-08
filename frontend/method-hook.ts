// Troca um método de uma classe da Steam por uma versão nossa, sem quebrar o @bind da Valve.

type Fn = (...args: any[]) => any;

/**
 * Recebe o método original e devolve o que deve ficar no lugar.
 * `bindTo` é a instância quando o método veio com bind (getter da Valve); senão é null e o
 * embrulho deve usar o próprio `this`.
 */
export type MakeWrapper = (original: Fn, bindTo: object | null) => Fn;

/** Primeiro objeto na cadeia de protótipos que tem `prop` como propriedade própria. */
export function findOwner(obj: object, prop: string): any {
  let p = Object.getPrototypeOf(obj);
  while (p && !Object.prototype.hasOwnProperty.call(p, prop)) p = Object.getPrototypeOf(p);
  return p;
}

/**
 * Coloca `makeWrapper(original)` no lugar de `proto[key]`.
 *
 * Método comum: troca direto no protótipo.
 *
 * Método com o @bind da Valve: o protótipo tem só um getter que, no 1º acesso, faz bind e grava
 * uma cópia somente-leitura na própria instância. Atribuir (proto.AddApps = …) dá erro. Por isso
 * trocamos o getter: ele reserva a vaga na instância, chama o getter original (que vê a vaga
 * ocupada e não grava nada) e guarda lá a versão embrulhada.
 */
export function hookMethod(proto: any, key: string, makeWrapper: MakeWrapper): boolean {
  const desc = Object.getOwnPropertyDescriptor(proto, key);
  if (!desc) return false;

  if (typeof desc.value === 'function') {
    if (!desc.writable && !desc.configurable) return false;
    Object.defineProperty(proto, key, { ...desc, value: makeWrapper(desc.value, null) });
    return true;
  }

  const origGet = desc.get;
  if (typeof origGet !== 'function' || !desc.configurable) return false;
  Object.defineProperty(proto, key, {
    configurable: true,
    enumerable: desc.enumerable,
    set: desc.set,
    get(this: any) {
      const self = this;
      const hasOwn = Object.prototype.hasOwnProperty.call(self, key);
      if (!hasOwn) {
        try {
          Object.defineProperty(self, key, { value: undefined, configurable: true, writable: true });
        } catch {
          return origGet.call(self); // instância travada: segue sem o nosso gancho
        }
      }
      let fn: unknown;
      try {
        const bound = origGet.call(self);
        fn = typeof bound === 'function' ? makeWrapper(bound, self) : bound;
      } catch (e) {
        if (!hasOwn) delete self[key];
        throw e;
      }
      if (!hasOwn) Object.defineProperty(self, key, { value: fn, configurable: true, writable: true });
      return fn;
    },
  });
  return true;
}
