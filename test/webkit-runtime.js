// Runtime do harness da loja (webkit). Roda ANTES do bundle: simula o Millennium da página e monta uma
// lista de desejos no formato da loja (lista virtual com linhas [data-index] e o jogo em data-ds-appid).
(function () {
  // ---------- Millennium: configuração do plugin, com o nome do plugin na frente de cada chamada ----------
  const store = {};
  const watchers = [];
  const pluginConfig = {
    get: async (plugin, key) => store[plugin]?.[key],
    set: async (plugin, key, value) => {
      (store[plugin] ||= {})[key] = value;
      watchers.filter((w) => w.plugin === plugin).forEach((w) => w.cb(key, value));
    },
  };
  window.MILLENNIUM_API = {
    pluginConfig,
    subscribePluginConfig: (plugin, cb) => {
      watchers.push({ plugin, cb });
      return () => {};
    },
    ffi: () => async () => undefined,
  };
  const config = {
    get: (key) => store[window.__PLUGIN_ID]?.[key],
    set: (key, value) => pluginConfig.set(window.__PLUGIN_ID, key, value),
  };

  // ---------- API da loja: descritores por país; null = não vendido lá ----------
  const catalog = {
    10: { BR: [3], US: [3] }, // adulto
    20: { BR: [], US: [] }, // sem descritores
    30: { BR: null, US: [4] }, // adulto, só a loja dos EUA descreve
    40: { BR: null, US: null }, // fora da loja
    50: { BR: [1, 5], US: [1, 5] }, // alguma nudez e maduro: não conta como adulto
    60: { BR: [4], US: [4] }, // adulto
    70: { BR: [3, 4], US: [3, 4] }, // adulto (aparece rolando)
    80: { BR: [2], US: [2] }, // violência: não conta
    90: { BR: [3], US: [3] }, // adulto, mas a loja vai falhar
  };
  const api = { calls: [], hold: null, fail: false };
  window.fetch = async (url) => {
    const input = JSON.parse(new URL(url).searchParams.get('input_json'));
    const country = input.context.country_code;
    api.calls.push({ country, ids: input.ids.map((i) => i.appid) });
    if (api.hold) await api.hold;
    if (api.fail) return { ok: false, status: 503, json: async () => ({}) };
    const store_items = input.ids.map(({ appid }) => {
      const cd = catalog[appid]?.[country];
      if (cd === undefined || cd === null) return { success: 15, visible: false };
      return { appid, success: 1, visible: true, ...(cd.length ? { content_descriptorids: cd } : {}) };
    });
    return { ok: true, status: 200, json: async () => ({ response: { store_items } }) };
  };

  // ---------- lista de desejos: total virtual, bloco deslocado e linhas medidas ----------
  const ROW = 160;
  const list = document.getElementById('wishlist');
  const inner = list.querySelector('.inner');
  const row = (index, appid) => {
    const outer = document.createElement('div');
    outer.className = 'Panel';
    outer.dataset.index = String(index);
    outer.innerHTML = `<div data-rfd-draggable-id="WishlistItem-${appid}-0"><div class="item" role="button" data-ds-appid="${appid}" style="height:${ROW}px">` +
      `<a href="https://store.steampowered.com/app/${appid}/jogo/">jogo ${appid}</a></div></div>`;
    inner.appendChild(outer);
    return outer;
  };
  const rows = () => [...inner.children];
  const rowFor = (appid) => inner.querySelector(`[data-ds-appid="${appid}"]`)?.closest('[data-index]');
  const top = (el) => Math.round(el.getBoundingClientRect().top - inner.getBoundingClientRect().top);

  const wait = (ms = 30) => new Promise((r) => setTimeout(r, ms));
  const out = [];
  let fails = 0;
  const check = (name, cond, extra) => {
    if (!cond) fails++;
    out.push(`${cond ? 'PASS' : 'FAIL'}  ${name}${extra ? `  — ${extra}` : ''}`);
  };

  window.__webkitTests = async function () {
    const plugin = window.PLUGIN_LIST?.[window.__PLUGIN_ID];
    const start = (overrides = {}) => plugin.startWishlistFilter({ isWishlist: () => onWishlist, country: () => 'BR', ...overrides });
    let onWishlist = false;
    try {
      check('o bundle da loja expõe o filtro da lista de desejos', typeof plugin?.startWishlistFilter === 'function');
      check('país da loja vem do cookie steamCountry; sem ele, EUA',
        plugin.storeCountry({ cookie: 'a=1; steamCountry=BR%7Cabc123' }) === 'BR' && plugin.storeCountry({ cookie: 'a=1' }) === 'US' &&
        plugin.storeCountry({ cookie: 'steamCountry=xx%7C1' }) === 'US');

      [10, 20, 30, 40, 50, 60].forEach((appid, i) => row(i, appid));
      await config.set('hideAdult', false);

      // fora da lista de desejos: nada acontece
      let stop = start();
      await wait(200);
      check('fora da lista de desejos não pergunta nada à loja nem mexe nas linhas',
        api.calls.length === 0 && !document.querySelector('[data-ss-adult]'), JSON.stringify(api.calls));
      stop();

      onWishlist = true;
      stop = start();
      await wait(200);
      check('com o filtro desligado, pergunta à loja os jogos da tela num lote, no país da conta',
        api.calls[0]?.country === 'BR' && api.calls[0].ids.join() === '10,20,30,40,50,60', JSON.stringify(api.calls));
      check('jogo sem resposta no país da conta: pergunta de novo à loja dos EUA',
        api.calls[1]?.country === 'US' && api.calls[1].ids.join() === '30,40' && api.calls.length === 2, JSON.stringify(api.calls));
      check('com o filtro desligado, nenhuma linha some', !document.querySelector('[data-ss-adult]') && rows().every((r) => r.offsetHeight === ROW));
      const cached = JSON.parse(localStorage.getItem('save-state-steam:adult-apps') || '{}');
      check('as respostas ficam guardadas neste PC: adulto 1, o resto 0',
        cached[10]?.[0] === 1 && cached[30]?.[0] === 1 && cached[60]?.[0] === 1 && cached[20]?.[0] === 0 && cached[40]?.[0] === 0 && cached[50]?.[0] === 0,
        JSON.stringify(cached));
      check('diagnóstico recebe a lista vista: 6 jogos, loja respondeu, página reconhecida',
        JSON.stringify({ ...config.get('wishlistStatus'), at: 0 }) === JSON.stringify({ at: 0, rows: 6, lookup: 'ok', structure: 'ok' }),
        JSON.stringify(config.get('wishlistStatus')));

      const topOf20 = top(rowFor(20));
      await config.set('hideAdult', true); // a Biblioteca liga o filtro (botão de pânico)
      check('pânico: os jogos adultos somem na hora e a linha vazia mede zero',
        [10, 30, 60].every((a) => rowFor(a).getAttribute('data-ss-adult') === 'row' && rowFor(a).offsetHeight === 0),
        [10, 30, 60].map((a) => `${a}:${rowFor(a).getAttribute('data-ss-adult')}/${rowFor(a).offsetHeight}`).join(' '));
      check('os outros jogos continuam, inclusive “alguma nudez” e jogo fora da loja',
        [20, 40, 50].every((a) => !rowFor(a).hasAttribute('data-ss-adult') && rowFor(a).offsetHeight === ROW));
      check('a lista se ajusta: o jogo de baixo sobe para o lugar do adulto', top(rowFor(20)) === topOf20 - ROW && top(rowFor(20)) === 0,
        `${topOf20} → ${top(rowFor(20))}`);
      check('o filtro ligado fica guardado na página, para a próxima abrir sem piscar', localStorage.getItem('save-state-steam:hide-adult') === 'true');

      // rolando: linhas novas, a loja demora a responder
      let release;
      api.hold = new Promise((r) => (release = r));
      const r70 = row(6, 70);
      const r80 = row(7, 80);
      await wait(5);
      check('jogo novo sem resposta, com o filtro ligado: invisível e com a mesma altura',
        r70.getAttribute('data-ss-adult') === 'wait-row' && r80.getAttribute('data-ss-adult') === 'wait-row' &&
        r70.offsetHeight === ROW && getComputedStyle(r70.firstElementChild).visibility === 'hidden',
        `${r70.getAttribute('data-ss-adult')} ${r70.offsetHeight}`);
      await wait(150);
      release();
      api.hold = null;
      await wait(60);
      check('quando a loja responde: o adulto some e o outro aparece',
        r70.getAttribute('data-ss-adult') === 'row' && r70.offsetHeight === 0 && !r80.hasAttribute('data-ss-adult') && r80.offsetHeight === ROW,
        `${r70.getAttribute('data-ss-adult')} ${r80.getAttribute('data-ss-adult')}`);

      // a lista reaproveita a mesma linha para outro jogo
      const cell20 = rowFor(20).querySelector('[data-ds-appid]');
      const reused = rowFor(20);
      cell20.setAttribute('data-ds-appid', '10');
      await wait(5);
      check('linha reaproveitada para um jogo adulto some', reused.getAttribute('data-ss-adult') === 'row');
      cell20.setAttribute('data-ds-appid', '20');
      await wait(5);
      check('e volta quando a linha passa a mostrar outro jogo', !reused.hasAttribute('data-ss-adult') && reused.offsetHeight === ROW);

      // a loja falha: o jogo sem resposta aparece e o diagnóstico fica sabendo
      api.fail = true;
      const callsBefore = api.calls.length;
      const r90 = row(8, 90);
      await wait(200);
      check('loja fora do ar: o jogo sem resposta aparece, a lista não fica em branco',
        !r90.hasAttribute('data-ss-adult') && r90.offsetHeight === ROW, String(r90.getAttribute('data-ss-adult')));
      check('diagnóstico recebe a falha da loja', config.get('wishlistStatus')?.lookup === 'failed', JSON.stringify(config.get('wishlistStatus')));
      row(9, 91);
      await wait(200);
      check('depois de uma falha, espera antes de perguntar de novo', api.calls.length === callsBefore + 1, `${api.calls.length - callsBefore} chamadas`);
      check('os jogos já respondidos continuam escondidos durante a falha', rowFor(10).getAttribute('data-ss-adult') === 'row');
      api.fail = false;
      stop();
      check('ao desligar o módulo, as linhas voltam ao normal', !document.querySelector('[data-ss-adult]'));

      // nova página: as respostas guardadas valem e o filtro começa ligado, sem esperar a configuração
      r90.remove();
      inner.lastElementChild.remove();
      const callsAtReload = api.calls.length;
      stop = start({ readHide: () => new Promise(() => {}) });
      check('página nova: os adultos já vistos somem antes de qualquer resposta',
        [10, 30, 60, 70].every((a) => rowFor(a).getAttribute('data-ss-adult') === 'row'),
        [10, 30, 60, 70].map((a) => rowFor(a).getAttribute('data-ss-adult')).join());
      await wait(200);
      check('página nova: não pergunta de novo o que já está guardado', api.calls.length === callsAtReload, `${api.calls.length - callsAtReload} chamadas`);
      stop();

      // a configuração desliga o filtro (só pelas configurações da extensão)
      stop = start();
      await wait(20);
      await config.set('hideAdult', false);
      check('desligar nas configurações mostra todos os jogos de novo',
        !document.querySelector('[data-ss-adult]') && rows().every((r) => r.offsetHeight === ROW));
      await config.set('hideAdult', true);
      check('ligado de novo, os adultos somem', rowFor(10).getAttribute('data-ss-adult') === 'row');
      onWishlist = false;
      inner.appendChild(document.createElement('div')); // a loja troca de página sem recarregar
      await wait(5);
      check('saindo da lista de desejos, as marcas saem das linhas', !document.querySelector('[data-ss-adult]'));
      stop();

      // página da lista sem as linhas conhecidas: avisa que a Steam mudou a página
      onWishlist = true;
      inner.innerHTML = '<div><a href="https://store.steampowered.com/app/10/jogo/">jogo</a></div>';
      await config.set('wishlistStatus', null);
      let now = 0;
      stop = start({ now: () => now });
      now = 16_000;
      inner.appendChild(document.createElement('span'));
      await wait(10);
      check('links de jogos sem as linhas conhecidas: diagnóstico fica sabendo que a página mudou',
        config.get('wishlistStatus')?.structure === 'missing', JSON.stringify(config.get('wishlistStatus')));
      stop();
    } catch (e) {
      fails++;
      out.push('ERRO  ' + (e && e.stack || e));
    }
    out.unshift(`${fails === 0 ? 'ALL PASS' : `${fails} FAIL`} (${out.length} checks)`);
    document.getElementById('results').textContent = out.join('\n');
    document.title = fails === 0 ? 'PASS' : 'FAIL';
  };
})();
