// Runtime do harness da loja (webkit). Roda ANTES do bundle: simula o Millennium da página e monta uma
// loja de mentira com as estruturas da Steam: a lista de desejos (lista virtual com linhas [data-index]
// e o jogo em data-ds-appid), a busca (data-ds-appid com os descritores em data-ds-descids), vitrines em
// React (só o link /app/<id> dentro de um carrossel), a prévia das abas e uma faixa animada (só a imagem
// ou o vídeo do jogo, sem link), pacotes com vários jogos e links soltos no texto.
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
    130: { BR: [], US: [] }, // página de um jogo ainda sem resposta
    140: { BR: [], US: [] }, // página de um jogo com o filtro desligado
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
  const asked = (id) => api.calls.some((c) => c.ids.includes(id));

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

  // ---------- resto da loja ----------
  const app = (id) => `https://store.steampowered.com/app/${id}/jogo/?snr=1_4_4__100`;
  const capsule = (slideId, appid) =>
    `<div class="carousel__slide" id="${slideId}" style="width:200px;flex:none"><div class="carousel__inner-slide"><div class="Panel Focusable">` +
    `<div class="ImpressionTrackedElement"><div><a href="${app(appid)}"><img alt="" width="180" height="80"><div>Jogo ${appid}</div></a></div>` +
    `<div class="price">-50% R$ 10,00</div></div></div></div></div>`;
  // Endereços das imagens e vídeos da Steam, num host que não existe para o teste não sair à rede.
  const art = (id, file = 'capsule.jpg') => `https://cdn.invalid/store_item_assets/steam/apps/${id}/${file}`;
  const trailer = (id) => `https://video.invalid/store_trailers/${id}/1125099875/abc/movie480.webm`;
  const marquee = (id) =>
    `<div id="m${id}" style="display:inline-block;width:120px;height:60px;background-image:url(${art(id, 'header.jpg')})">` +
    `<div><img alt="Jogo ${id}" src="${art(id)}" width="40" height="20"></div><div>Jogo ${id}</div></div>`;
  const LONG = 'Um texto comprido sobre outra coisa, com bastante conteúdo para não ser a capa de um jogo. '.repeat(6);
  const STORE_HTML =
    `<div id="search">` +
    `<a class="search_result_row" id="search110" href="${app(110)}" data-ds-appid="110" data-ds-descids="[3,5]" style="display:block;height:40px">jogo 110</a>` +
    `<a class="search_result_row" id="search120" href="${app(120)}" data-ds-appid="120" data-ds-descids="[2]" style="display:block;height:40px">jogo 120</a></div>` +
    `<div class="carousel__slider-tray" style="display:flex">${capsule('slide60', 60)}${capsule('slide20', 20)}</div>` +
    `<div id="bundles">` +
    `<a class="tab_item" id="bundleAdult" data-ds-appid="20,70" data-ds-bundleid="5" href="https://store.steampowered.com/bundle/5/" style="display:block;height:30px">pacote</a>` +
    `<a class="tab_item" id="bundleOk" data-ds-appid="20,50" data-ds-bundleid="6" href="https://store.steampowered.com/bundle/6/" style="display:block;height:30px">pacote</a></div>` +
    `<div id="article"><p id="para">Veja também <a id="textLink" href="${app(10)}">jogo 10</a> e outros.</p><p>${LONG}</p></div>` +
    `<div id="article2"><p>${LONG}</p><a id="mediaLink" href="${app(30)}"><img alt="" width="100" height="40"></a></div>` +
    `<div id="tabs"><div id="tabRows"><a class="tab_item" data-ds-appid="20" href="${app(20)}" style="display:block;height:30px">jogo 20</a></div>` +
    `<div id="previewWrap"><div class="tab_preview focus" id="preview" style="height:120px"><h2>Jogo 60</h2><span>Ação, Simulação</span>` +
    `<video class="tab_preview_video"><source id="previewVideo" src="${trailer(60)}"></video>` +
    `<div class="screenshot" id="previewShot" style="height:40px;background-image:url(${art(60, 'ss_1.jpg')})"></div></div></div></div>` +
    `<div id="marquee" style="overflow:hidden;white-space:nowrap">${marquee(60)}${marquee(20)}</div>` +
    // miniaturas de trailers: o número em /steam/apps/ é do vídeo, não de um jogo (aqui, o mesmo de um jogo adulto)
    `<div id="gallery"><div id="movie1"><img alt="" src="${art(10, 'movie.184x123.jpg')}" width="40" height="20"></div>` +
    `<div id="movie2"><img alt="" src="${art(10, 'd3648c90317ee936369fd886a02a0f54c0a86395/movie_232x130.jpg')}" width="40" height="20"></div>` +
    `<div id="movie3" style="height:20px;background-image:url(${art(150, 'movie.184x123.jpg')})"></div></div>`;
  const $ = (id) => document.getElementById(id);
  const shown = (el) => !!el && !el.hasAttribute('data-ss-adult') && el.offsetHeight > 0;
  const gone = (el) => !!el && el.getAttribute('data-ss-adult') === 'self' && el.offsetHeight === 0;

  const wait = (ms = 30) => new Promise((r) => setTimeout(r, ms));
  const out = [];
  let fails = 0;
  const check = (name, cond, extra) => {
    if (!cond) fails++;
    out.push(`${cond ? 'PASS' : 'FAIL'}  ${name}${extra ? `  — ${extra}` : ''}`);
  };

  window.__webkitTests = async function () {
    const plugin = window.PLUGIN_LIST?.[window.__PLUGIN_ID];
    let pageApp = null;
    let leaves = 0;
    const start = (overrides = {}) =>
      plugin.startStoreFilter({ pageApp: () => pageApp, leave: () => leaves++, country: () => 'BR', ...overrides });
    try {
      check('o bundle da loja expõe o filtro da loja', typeof plugin?.startStoreFilter === 'function');
      check('país da loja vem do cookie steamCountry; sem ele, EUA',
        plugin.storeCountry({ cookie: 'a=1; steamCountry=BR%7Cabc123' }) === 'BR' && plugin.storeCountry({ cookie: 'a=1' }) === 'US' &&
        plugin.storeCountry({ cookie: 'steamCountry=xx%7C1' }) === 'US');

      // ===== lista de desejos =====
      [10, 20, 30, 40, 50, 60].forEach((appid, i) => row(i, appid));
      await config.set('hideAdult', false);

      let stop = start();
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
      check('diagnóstico recebe a página vista: 6 jogos e a loja respondeu',
        JSON.stringify({ ...config.get('storeStatus'), at: 0 }) === JSON.stringify({ at: 0, games: 6, lookup: 'ok' }),
        JSON.stringify(config.get('storeStatus')));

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
      check('diagnóstico recebe a falha da loja', config.get('storeStatus')?.lookup === 'failed', JSON.stringify(config.get('storeStatus')));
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
      check('diagnóstico fica sabendo que a loja voltou a responder', config.get('storeStatus')?.lookup === 'ok', JSON.stringify(config.get('storeStatus')));
      stop();

      // a configuração desliga o filtro (só pelas configurações da extensão)
      stop = start();
      await wait(20);
      await config.set('hideAdult', false);
      check('desligar nas configurações mostra todos os jogos de novo',
        !document.querySelector('[data-ss-adult]') && rows().every((r) => r.offsetHeight === ROW));
      await config.set('hideAdult', true);
      check('ligado de novo, os adultos somem', rowFor(10).getAttribute('data-ss-adult') === 'row');

      // Ctrl+Shift+A na loja: mostra na hora e leva o "mostrar" para a Biblioteca pela configuração
      const key = (init = {}) => {
        const e = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ctrlKey: true, shiftKey: true, key: 'A', code: 'KeyA', ...init });
        document.body.dispatchEvent(e);
        return e;
      };
      const allShown = () => !document.querySelector('[data-ss-adult]') && rows().every((r) => r.offsetHeight === ROW);
      let ev = key({ altKey: true });
      check('atalho: Ctrl+Alt+Shift+A (AltGr) não mostra', rowFor(10).getAttribute('data-ss-adult') === 'row' && !ev.defaultPrevented);
      ev = key({ key: 'q' });
      check('atalho: vale a letra escrita na tecla, não a posição', rowFor(10).getAttribute('data-ss-adult') === 'row' && !ev.defaultPrevented);
      ev = key();
      check('atalho: Ctrl+Shift+A mostra os jogos na hora', allShown() && ev.defaultPrevented);
      await wait(20);
      check('atalho: grava "mostrar" na configuração, de onde a Biblioteca lê',
        config.get('hideAdult') === false && localStorage.getItem('save-state-steam:hide-adult') === 'false');
      ev = key();
      check('atalho: com os jogos à mostra, a tecla passa e nada muda', !ev.defaultPrevented && allShown());
      await config.set('hideAdult', true);
      stop();

      // uma leitura que começou antes do atalho terminar de gravar não traz o valor velho de volta
      let staleRead;
      stop = start({ readHide: () => new Promise((r) => (staleRead = r)) });
      key();
      await wait(20);
      staleRead(true);
      await wait(20);
      check('atalho: uma leitura antiga da configuração não esconde de novo', allShown() && config.get('hideAdult') === false);
      stop();

      // a gravação falha: a página segue o valor da Biblioteca na próxima leitura
      await config.set('hideAdult', true);
      stop = start({ writeHide: () => Promise.reject(new Error('falha simulada')) });
      await wait(20);
      key();
      check('atalho com a gravação falhando: mostra na página', allShown());
      await wait(20);
      document.dispatchEvent(new Event('visibilitychange'));
      await wait(20);
      check('e a próxima leitura traz o valor da Biblioteca de volta', rowFor(10).getAttribute('data-ss-adult') === 'row');
      stop();
      inner.innerHTML = '';

      // ===== resto da loja: busca, vitrines em React, pacotes e links no texto =====
      const statusBefore = JSON.stringify(config.get('storeStatus'));
      const callsAtStore = api.calls.length;
      $('store').innerHTML = STORE_HTML;
      stop = start();
      await wait(50);
      check('busca: o jogo com descritores adultos no HTML some, o outro fica', gone($('search110')) && shown($('search120')),
        `${$('search110').getAttribute('data-ss-adult')} ${$('search120').getAttribute('data-ss-adult')}`);
      check('busca: os descritores do HTML bastam, sem perguntar à loja', !asked(110) && !asked(120) && api.calls.length === callsAtStore,
        JSON.stringify(api.calls.slice(callsAtStore)));
      check('vitrine em React: some a capa inteira do jogo adulto, com título e preço, e só ela',
        gone($('slide60')) && shown($('slide20')),
        `${$('slide60').getAttribute('data-ss-adult')} ${$('slide20').getAttribute('data-ss-adult')}`);
      check('pacote com um jogo adulto some; pacote sem nenhum fica', gone($('bundleAdult')) && shown($('bundleOk')));
      check('link só de texto para um jogo adulto: some o link, o parágrafo fica',
        gone($('textLink')) && shown($('para')) && $('para').textContent.includes('Veja também'));
      check('imagem de um jogo adulto num bloco de texto: some a imagem, o texto fica', gone($('mediaLink')) && shown($('article2')));
      check('prévia das abas mostrando um jogo adulto, só com vídeo e imagens: some inteira, as abas ficam',
        $('preview').offsetHeight === 0 && !!$('tabs').querySelector('[data-ss-adult="self"]') && shown($('tabRows')),
        String($('tabs').querySelector('[data-ss-adult]')?.id));
      check('faixa animada sem links: some o jogo adulto, pela imagem, com o nome; o outro fica', gone($('m60')) && shown($('m20')),
        `${$('m60').getAttribute('data-ss-adult')} ${$('m20').getAttribute('data-ss-adult')}`);
      check('miniatura de trailer não conta como jogo, mesmo com o número de um jogo adulto',
        shown($('movie1')) && shown($('movie2')) && shown($('movie3')) && !asked(150));
      $('previewVideo').setAttribute('src', trailer(20)); // o mouse passa para um jogo comum: a Steam troca o vídeo e as imagens
      $('previewShot').style.backgroundImage = `url(${art(20, 'ss_1.jpg')})`;
      await wait(5);
      check('a prévia volta quando passa a mostrar um jogo comum', $('preview').offsetHeight > 0 && !$('tabs').querySelector('[data-ss-adult]'));
      check('a próxima página com a mesma notícia não grava o diagnóstico de novo', JSON.stringify(config.get('storeStatus')) === statusBefore,
        JSON.stringify(config.get('storeStatus')));

      // o React troca o jogo de uma capa sem recriá-la
      const link20 = $('slide20').querySelector('a');
      link20.setAttribute('href', app(10));
      await wait(5);
      check('capa reaproveitada para um jogo adulto some', gone($('slide20')));
      link20.setAttribute('href', app(20));
      await wait(5);
      check('e volta quando mostra outro jogo de novo', shown($('slide20')));
      stop();
      const learned = JSON.parse(localStorage.getItem('save-state-steam:adult-apps') || '{}');
      check('os descritores da busca ficam guardados como as respostas da loja', learned[110]?.[0] === 1 && learned[120]?.[0] === 0, JSON.stringify(learned));

      // ===== página de um jogo =====
      pageApp = 20;
      stop = start();
      await wait(20);
      check('página de um jogo comum: fica, e a capa dele na página não some', leaves === 0 && !document.documentElement.hasAttribute('data-ss-adult-page') && shown($('slide20')));
      stop();

      pageApp = 60;
      stop = start();
      await wait(20);
      $('store').appendChild(document.createElement('span'));
      await wait(20);
      check('página de um jogo adulto: fica em branco e volta para o início da loja, uma vez só',
        leaves === 1 && document.documentElement.hasAttribute('data-ss-adult-page') && getComputedStyle(document.body).visibility === 'hidden',
        `${leaves} saídas`);
      stop();
      check('ao desligar o módulo, a página volta a aparecer', !document.documentElement.hasAttribute('data-ss-adult-page'));

      leaves = 0;
      pageApp = 130;
      api.hold = new Promise((r) => (release = r));
      stop = start();
      await wait(20);
      check('página de um jogo ainda sem resposta, com o filtro ligado: em branco enquanto a loja responde',
        document.documentElement.hasAttribute('data-ss-adult-page') && getComputedStyle(document.body).visibility === 'hidden');
      await wait(100);
      release();
      api.hold = null;
      await wait(60);
      check('a loja responde que não é adulto: a página aparece e fica',
        asked(130) && leaves === 0 && !document.documentElement.hasAttribute('data-ss-adult-page') && getComputedStyle(document.body).visibility === 'visible');
      stop();

      await config.set('hideAdult', false);
      pageApp = 140;
      stop = start();
      await wait(200);
      check('com o filtro desligado, a página de um jogo aparece, mas a extensão já pergunta por ele',
        !document.documentElement.hasAttribute('data-ss-adult-page') && asked(140) && leaves === 0);
      stop();

      // ===== "esconder ao abrir a Steam": a primeira página depois de a Steam abrir =====
      // A cópia do filtro é da sessão anterior, que terminou mostrando; a cópia da opção está ligada.
      const firstPage = () => {
        localStorage.setItem('save-state-steam:hide-adult', 'false');
        localStorage.setItem('save-state-steam:hide-on-start', 'true');
        let answer;
        const stopIt = start({ readHide: () => new Promise((r) => (answer = r)), readHideOnStart: async () => true });
        return { stop: stopIt, answer: (v) => answer(v) };
      };
      pageApp = null;
      leaves = 0;
      let first = firstPage();
      await wait(20);
      check('ao abrir com a opção ligada: a página começa escondendo, antes de a configuração responder',
        gone($('slide60')) && shown($('slide20')), `${$('slide60').getAttribute('data-ss-adult')}`);
      first.answer(false);
      await wait(20);
      check('se a configuração disser "mostrar", os jogos aparecem', shown($('slide60')));
      first.stop();

      pageApp = 60;
      first = firstPage();
      await wait(20);
      check('página de um jogo adulto escondendo só pela opção: fica em branco, mas não sai dela',
        leaves === 0 && document.documentElement.hasAttribute('data-ss-adult-page'));
      first.answer(true);
      await wait(20);
      check('quando a configuração confirma "esconder", sai da página', leaves === 1);
      first.stop();

      leaves = 0;
      first = firstPage();
      await wait(20);
      first.answer(false);
      await wait(20);
      check('se a configuração disser "mostrar", a página do jogo aparece e fica',
        leaves === 0 && !document.documentElement.hasAttribute('data-ss-adult-page'));
      first.stop();

      pageApp = null;
      stop = start({ readHideOnStart: async () => false });
      await wait(20);
      check('a cópia da opção acompanha a configuração, para a próxima página',
        localStorage.getItem('save-state-steam:hide-on-start') === 'false');
      stop();
      localStorage.removeItem('save-state-steam:hide-on-start');
      pageApp = null;
      $('store').innerHTML = '';
    } catch (e) {
      fails++;
      out.push('ERRO  ' + (e && e.stack || e));
    }
    out.unshift(`${fails === 0 ? 'ALL PASS' : `${fails} FAIL`} (${out.length} checks)`);
    document.getElementById('results').textContent = out.join('\n');
    document.title = fails === 0 ? 'PASS' : 'FAIL';
  };
})();
