// Runtime do harness (roda no navegador ANTES do bundle do plugin).
// Simula o pedaço da Steam que o plugin usa: SP_REACT, MILLENNIUM_API, collectionStore e appStore.
(function () {
  const R = __require('react');
  const JSX = __require('react/jsx-runtime');
  const RD = __require('react-dom');
  const RDC = __require('react-dom/client');
  const h = JSX.jsx;
  const hs = JSX.jsxs;

  window.SP_REACT = R;
  window.SP_JSX_FACTORY = JSX;
  window.SP_REACTDOM = RD;
  window.MILLENNIUM_BACKEND_IPC = { postMessage: async () => ({}) };

  // Componentes do Millennium usados pelo painel de configurações. O Field segue a estrutura do
  // sp.js (coluna da esquerda com label, filhos "below" e descrição; filhos "inline" à direita);
  // o visual vem de harness.css, copiado das regras DesktopUI da Steam.
  const Field = (p) => {
    const below = p.childrenLayout === 'below';
    const kids = p.children == null || p.children === false ? null
      : h('div', { className: 'FieldChildrenWithIcon', children: h('div', { className: 'FieldChildrenInner', children: p.children }) });
    return hs('div', {
      'data-field': '',
      className: ['Field', below ? 'WithChildrenBelow' : 'WithChildrenInline', p.disabled && 'Disabled'].filter(Boolean).join(' '),
      style: { '--indent-level': p.indentLevel || 0 },
      children: [
        hs('div', {
          className: 'FieldLeftColumn',
          children: [
            p.label != null ? h('div', { className: 'FieldLabelRow', children: h('div', { className: 'FieldLabel', 'data-field-label': '', children: p.label }) }) : null,
            below ? kids : null,
            p.description ? h('div', { className: 'FieldDescription', 'data-field-description': '', children: p.description }) : null,
          ],
        }),
        !below && kids ? h('div', { className: 'FieldRightColumn', children: kids }) : null,
      ],
    });
  };
  const Toggle = (p) => h('button', {
    type: 'button', className: 'h-toggle', role: 'switch', 'aria-checked': !!p.value, 'data-toggle': String(!!p.value), disabled: !!p.disabled,
    onClick: () => p.onChange && p.onChange(!p.value),
  });
  const DialogButton = (p) => h('button', {
    type: 'button', className: 'h-dialog-button', 'data-dialog-button': '', style: p.style, disabled: !!p.disabled, onClick: p.onClick, 'aria-describedby': p['aria-describedby'], children: p.children,
  });
  // Dropdown: um <select> com a mesma interface (rgOptions/selectedOption/onChange(option)).
  const Dropdown = (p) => h('select', {
    className: 'h-dropdown', 'data-dropdown': '', disabled: !!p.disabled, value: String(p.selectedOption),
    onChange: (e) => p.onChange && p.onChange(p.rgOptions.find((o) => String(o.data) === e.target.value)),
    children: p.rgOptions.map((o) => h('option', { key: String(o.data), value: String(o.data), children: o.label })),
  });
  // Configuração do plugin no Millennium. O compilador põe o nome do plugin na frente de cada chamada.
  const pluginConfigStore = {};
  const configWatchers = [];
  // hideReads: leituras de hideAdult · delay: a resposta chega depois, com o valor do momento da leitura
  const configTiming = { hideReads: 0, delay: 0 };
  const pluginConfig = {
    get: async (plugin, key) => {
      const value = pluginConfigStore[plugin]?.[key];
      if (key === 'hideAdult') configTiming.hideReads++;
      if (configTiming.delay) await new Promise((r) => setTimeout(r, configTiming.delay));
      return value;
    },
    set: async (plugin, key, value) => {
      (pluginConfigStore[plugin] ||= {})[key] = value;
      configWatchers.filter((w) => w.plugin === plugin).forEach((w) => w.cb(key, value));
    },
  };
  const subscribePluginConfig = (plugin, cb) => {
    const w = { plugin, cb };
    configWatchers.push(w);
    return () => configWatchers.splice(configWatchers.indexOf(w), 1);
  };
  window.__config = {
    get: (key) => pluginConfigStore[window.__PLUGIN_ID]?.[key],
    // como a página da loja grava: passa pelo Millennium e avisa quem acompanha
    set: (key, value) => pluginConfig.set(window.__PLUGIN_ID, key, value),
    // a loja grava, mas o aviso não atravessa para a Biblioteca
    setSilently: (key, value) => {
      (pluginConfigStore[window.__PLUGIN_ID] ||= {})[key] = value;
    },
    timing: configTiming,
  };
  // Código da Steam (webpackChunksteamui): o diagnóstico procura nos módulos um trecho de cada patch
  // (frontend/patch-check.ts). Em #patches-missing e #settings-unpatched a Steam começa com o sp.js
  // original, sem nenhum.
  const PATCH_HOOKS = ['RowBadge', 'StatusPicker', 'ContextMenuItems', 'rowArtClass', 'gameRowHeight', 'CoverSizePicker', 'PanicButton', 'gameRowsChanged', 'NotificationMenu'];
  const steamChunk = (ids, hookNames) => {
    const modules = { 1: new Function('e', 't', 'n', 'return t().AppButtonsContainer') }; // eslint-disable-line no-new-func
    hookNames.forEach((name, i) => {
      modules[i + 2] = new Function('e', 't', 'n', `return (window.PLUGIN_LIST&&window.PLUGIN_LIST[n])?.SaveStateHooks?.${name}`); // eslint-disable-line no-new-func
    });
    return [ids, modules];
  };
  // #patches-esm: a Steam com módulos ES (desde dezembro de 2026). Não há webpackChunksteamui; o
  // diagnóstico lê o texto dos arquivos chunk~xxxx.js que a página carregou. Aqui a lista de recursos e
  // o fetch são simulados: esmFiles guarda o texto de cada arquivo e esmGate segura as leituras.
  const esmFiles = new Map();
  let esmGate = null;
  if (location.hash === '#patches-esm') {
    const realEntries = performance.getEntriesByType.bind(performance);
    performance.getEntriesByType = (type) =>
      type === 'resource' ? [...realEntries(type), ...[...esmFiles.keys()].map((name) => ({ name }))] : realEntries(type);
    const realFetch = window.fetch.bind(window);
    window.fetch = async (url, init) => {
      const text = esmFiles.get(String(url));
      if (text === undefined) return realFetch(url, init);
      window.__esmReads = (window.__esmReads ?? 0) + 1;
      if (esmGate) await esmGate;
      return new Response(text, { status: 200 });
    };
  } else {
    window.webpackChunksteamui = [steamChunk([3714], location.hash === '#patches-missing' || location.hash === '#settings-unpatched' ? [] : PATCH_HOOKS)];
  }
  // Texto de um arquivo de código da Steam: um trecho da biblioteca e o que cada patch inseriu.
  const esmSource = (hookNames) =>
    'import{a as q}from"./chunk~f025431ab0.js";function YHi(e){let{popupRef:t,onVisibleCallback:n}=e}' +
    hookNames.map((name) => `;(window.PLUGIN_LIST&&window.PLUGIN_LIST["x"])?.SaveStateHooks?.${name}`).join('');

  // Backend Lua (backend/main.lua): as funções ---@ffi, com os argumentos na ordem.
  // mode: ok · empty (o Lua devolveu "", não gravou) · reject (erro no Lua: o Millennium rejeita a promessa)
  // Notas: scoresFile é o arquivo; scoresRead: ok · reject; scoresWrite: ok · false (não gravou) · reject.
  // #test começa com uma nota no arquivo; #scores-locked e #settings-problems, com um arquivo estragado.
  const SCORES_AT_START = {
    test: JSON.stringify({ format: 'save-state-steam/scores', version: 1, scores: { 900003: { score: 77, at: 1765000000 } } }),
    'scores-locked': '{"format":"save-state-steam/scores","scores":{"900003":{"sco',
    'settings-problems': '{"format":"save-state-steam/scores","scores":{"900003":{"sco',
  };
  // Sincronizar com o Save State: #score-sync e as telas #settings-sync-*.
  const SYNC = /^#(settings|score)-sync/.test(location.hash);
  const syncScores = { 900002: 80, 900003: 77, 900006: 40, 900010: 60, 900012: 55 };
  if (SYNC) {
    SCORES_AT_START[location.hash.slice(1)] = JSON.stringify({
      format: 'save-state-steam/scores', version: 1,
      scores: Object.fromEntries(Object.entries(syncScores).map(([id, score], i) => [id, { score, at: 1765000000 + i }])),
    });
  }
  const STEAM_A = '76561190000000001';
  const STEAM_B = '76561190000000002';
  // O Save State de mentira. scores: os jogos de lá, com a nota ou null.
  // 900003 igual · 900002 diferente · 900015 só lá · 900006 sem nota lá · 900010 e 900012 não estão lá · 1 não está na Steam
  const site = {
    version: 7, scores: { 1: 99, 900002: 90, 900003: 77, 900006: null, 900015: 66, 900016: null },
    offline: false, revoked: false, tooMany: false, answer: 'waiting', name: 'Marina Alves', calls: [], sent: [], beforeSend: null,
    // Jogos privados: privateOk é o que a pessoa permite no site; private, os ids; heard, os que já chegaram daqui.
    // bySteam, os privados que a Steam tornou privados; hidden, as anotações de Ocultos por usuário da Steam.
    // oldWays: a permissão é de antes de valer nos dois sentidos.
    privateOk: false, oldWays: false, private: new Set(), bySteam: new Set(), archived: new Set(), heard: new Set(), hide: false, hiddenAt: null,
    privateDown: false, hidden: {},
  };
  window.__site = site;
  const backend = {
    mode: 'ok', saved: [],
    scoresFile: SCORES_AT_START[location.hash.slice(1)] ?? '', scoresRead: 'ok', scoresWrite: 'ok', scoreReads: 0, scoreWrites: 0,
  };
  const backendFunctions = {
    save_games_csv: async (csv) => {
      if (backend.mode === 'reject') throw new Error('Millennium Error: simulado');
      if (backend.mode === 'empty') return '';
      backend.saved.push(csv);
      return 'C:\\Users\\Player\\Downloads\\save-state-games-2026-12-13.csv';
    },
    load_scores: async () => {
      backend.scoreReads++;
      if (backend.scoresRead === 'reject') throw new Error('Millennium Error: simulado');
      // Como o Millennium: um retorno em texto que é JSON chega como objeto.
      try {
        return JSON.parse(backend.scoresFile);
      } catch {
        return backend.scoresFile;
      }
    },
    save_scores: async (json) => {
      if (backend.scoresWrite === 'reject') throw new Error('Millennium Error: simulado');
      if (backend.scoresWrite === 'false') return false;
      if (typeof json !== 'string') throw new Error('save_scores recebeu ' + typeof json);
      await new Promise((r) => setTimeout(r, 5)); // gravar leva um tempo: as gravações não podem se cruzar
      backend.scoresFile = json;
      backend.scoreWrites++;
      return true;
    },
    // Como backend/main.lua: {status, body}, já como objeto; 401 apaga a conexão.
    sync_account: async () => (backend.connected ? { connected: true, name: site.name } : { connected: false }),
    load_sync: async () => (backend.syncFile ? JSON.parse(backend.syncFile) : ''),
    save_sync: async (json) => {
      if (typeof json !== 'string') throw new Error('save_sync recebeu ' + typeof json);
      backend.syncFile = json;
      backend.syncSaves++;
      return true;
    },
    backup_scores: async () => {
      if (backend.backup === false) return false;
      backend.backups.push(backend.scoresFile);
      return true;
    },
    sync_connect: async () => {
      site.calls.push('connect');
      if (site.offline) return { status: 0, body: null };
      if (site.tooMany) return { status: 429, body: null };
      site.answer = 'waiting';
      return { status: 200, body: { code: 'BCDF-GHJK', expiresIn: 600, interval: 5, site: 'https://savestate.gg' } };
    },
    sync_connect_answer: async () => {
      site.calls.push('answer');
      if (site.offline) return { status: 0, body: null };
      if (site.answer !== 'connected') return { status: 200, body: { state: site.answer } };
      backend.connected = true;
      backend.canPrivate = site.privateOk;
      backend.bothWays = site.privateOk && !site.oldWays;
      return { status: 200, body: { state: 'connected', name: site.name } };
    },
    sync_disconnect: async () => {
      site.calls.push('disconnect');
      backend.connected = false;
      return !site.offline;
    },
    sync_read: async (since) => {
      site.calls.push('read ' + since);
      await new Promise((r) => setTimeout(r, 5));
      if (site.offline) return { status: 0, body: null };
      if (site.revoked) {
        backend.connected = false;
        return { status: 401, body: null };
      }
      return { status: 200, body: { version: site.version, scores: since === site.version ? null : { ...site.scores } } };
    },
    sync_send: async (json) => {
      site.calls.push('send');
      const { known, changes } = JSON.parse(json);
      site.beforeSend?.();
      await new Promise((r) => setTimeout(r, 5));
      if (site.offline) return { status: 0, body: null };
      const upToDate = known === site.version;
      const scores = {};
      const missing = [];
      for (const { app, was, score } of changes) {
        if (!(app in site.scores)) {
          missing.push(app);
          continue;
        }
        if (site.scores[app] === was) {
          site.scores[app] = score;
          site.sent.push([app, score]);
          site.version++;
        }
        scores[app] = site.scores[app];
      }
      return { status: 200, body: { version: upToDate ? site.version : null, scores, missing } };
    },
    sync_private_read: async (since) => {
      site.calls.push('private ' + since);
      await new Promise((r) => setTimeout(r, 5));
      if (site.offline || site.privateDown) return { status: 0, body: null };
      if (site.revoked) return { status: 401, body: null };
      if (!backend.canPrivate) return { status: 403, body: null };
      const all = since !== site.version;
      return { status: 200, body: {
        version: site.version, hide: site.hide, hiddenAt: site.hiddenAt, bothWays: backend.bothWays,
        apps: all ? [...site.private] : null,
        archived: all ? [...site.archived] : null,
        shown: all ? [...site.heard].filter((app) => app in site.scores && !site.private.has(app)) : null,
      } };
    },
    sync_private_send: async (json) => {
      const { apps = [], marked = [], unmarked = [], archived = [], hide, seen = null } = JSON.parse(json);
      for (const [what, list] of Object.entries({ keep: apps, mark: marked, unmark: unmarked, archive: archived })) if (list.length) site.calls.push(what + ' ' + list.length);
      if (hide !== undefined) site.calls.push(hide ? 'hide' : 'show');
      await new Promise((r) => setTimeout(r, 5));
      if (site.offline || site.privateDown) return { status: 0, body: null };
      if (!backend.canPrivate || (!backend.bothWays && (hide === false || marked.length + unmarked.length + archived.length))) return { status: 403, body: null };
      const lists = [apps, marked, unmarked, archived];
      if (lists.flat().some((app) => typeof app !== 'string') || lists.some((list) => list.length > 200)) return { status: 400, body: null };
      if (hide === undefined && !lists.flat().length) return { status: 400, body: null };
      const keep = (app) => {
        site.heard.add(app);
        if (!site.private.has(app)) site.bySteam.add(app);
        site.private.add(app);
      };
      // Cada jogo de uma lista é ouvido uma vez: tornado público no site, fica público. Marcar vale sempre.
      for (const app of apps) if (!site.heard.has(app)) keep(app);
      marked.forEach(keep);
      for (const app of unmarked) {
        site.heard.delete(app);
        if (site.bySteam.delete(app)) site.private.delete(app);
      }
      for (const app of archived) if (app in site.scores) site.archived.add(app);
      if (hide) {
        site.hide = true;
        site.hiddenAt = Date.now();
      } else if (hide === false && site.hiddenAt === seen) site.hide = false;
      site.version++;
      return { status: 200, body: { hide: site.hide, hiddenAt: site.hiddenAt } };
    },
    sync_hidden: async (json) => {
      const { steamUser, put, took } = JSON.parse(json);
      site.calls.push('notes');
      await new Promise((r) => setTimeout(r, 5));
      if (site.offline || site.privateDown) return { status: 0, body: null };
      if (!backend.bothWays) return { status: 403, body: null };
      if (!/^\d{5,20}$/.test(steamUser) || Object.keys(put).length > 200 || took.length > 200) return { status: 400, body: null };
      const notes = (site.hidden[steamUser] ??= {});
      Object.assign(notes, put);
      for (const app of took) delete notes[app];
      return { status: 200, body: { hidden: { ...notes } } };
    },
  };
  Object.assign(backend, { connected: false, syncFile: '', syncSaves: 0, canPrivate: false, bothWays: false, backups: [], backup: true });
  window.__backend = backend;
  const ffi = (plugin, route) => (...args) => plugin === window.__PLUGIN_ID && backendFunctions[route]
    ? backendFunctions[route](...args)
    : Promise.reject(new Error(`function not found: ${route}`));
  window.MILLENNIUM_API = { definePlugin: (fn) => fn, Field, Toggle, DialogButton, Dropdown, pluginConfig, subscribePluginConfig, ffi };
  window.MILLENNIUM_SIDEBAR_NAVIGATION_PANELS = {}; // onde o Millennium guarda o painel de configurações

  // Versões fictícias para o relatório de diagnóstico (onde o Millennium e a Steam as publicam).
  const ENV = { millennium: '9.9.9-test', api: '1.1.2-test', steam: 1765000000, steamDate: 'Dec 1 2026', os: 'Windows 11' };
  window.__openedFolders = [];
  window.__openedPages = [];
  window.PLUGIN_LIST = { core: { version: ENV.millennium } };
  window.MILLENNIUM_FRONTEND_LIB_VERSION = ENV.api;
  window.SteamClient = {
    System: {
      GetSystemInfo: async () => ({ nSteamVersion: ENV.steam, sSteamBuildDate: ENV.steamDate, sOSName: ENV.os, sHostname: 'nao-deve-aparecer' }),
      // Abrir a pasta do CSV: só anota o pedido.
      OpenLocalDirectoryInSystemExplorer: (path) => window.__openedFolders.push(path),
      OpenInSystemBrowser: (url) => window.__openedPages.push(url),
    },
  };

  // MobX, como na Steam (sp.js chama configure({enforceActions:"never"}))
  const mobx = __require('mobx');
  mobx.configure({ enforceActions: 'never' });

  // ---------- simulador de controle da Steam (sp.js): engole Esc/Enter/setas na captura da janela ----------
  // Mesma lógica do cliente: contador de pausa por janela (função "JC") e stopPropagation (não o Immediate).
  const kbPaused = new WeakMap();
  // prettier-ignore
  function JC(g){kbPaused.set(g,(kbPaused.get(g)??0)+1);let m=!1;return()=>{if(m)return;m=!0;const w=(kbPaused.get(g)??1)-1;w>0?kbPaused.set(g,w):kbPaused.delete(g)}}
  class KeyboardSimulator {
    constructor(win) {
      this.win = win;
      this.swallowed = [];
      win.addEventListener('keydown', (e) => this.OnKeyDown(e), { capture: true });
    }
    BShouldSwallowEventForTextInputWorkaround() {
      return false;
    }
    OnKeyDown(e) {
      if ((kbPaused.get(this.win) ?? 0) > 0 || e.altKey) return;
      if (['Enter', 'Escape', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Backspace'].includes(e.key)) {
        e.preventDefault();
        e.stopPropagation();
        this.swallowed.push(e.key);
      }
    }
  }
  const kbModule = { JC, Qh: KeyboardSimulator, RI: (b) => b };
  window.__kb = { kbPaused, sim: new KeyboardSimulator(window) };
  window.MILLENNIUM_API.findModuleDetailsByExport = (filter) => {
    for (const [k, v] of Object.entries(kbModule)) if (filter(v, k)) return [kbModule, v, k, '71141'];
    return [undefined, undefined, undefined, undefined];
  };

  // ---------- coleções simuladas, com a mesma lógica do cliente (AddApps → Save → UpdateAllApps) ----------
  const D = window.__DATA;
  const saves = [];

  // Relógio dos modos steam-hidden e de sincronização: os intervalos longos (de 10 s para cima; na
  // sincronização, de 2 s) só andam com advance().
  let clockOffset = 0;
  const longTimers = new Map();
  const STEAM_HIDDEN = location.hash.includes('steam-hidden');
  const realTimeout = window.setTimeout.bind(window);
  if (STEAM_HIDDEN || SYNC) {
    // Nos jogos privados, também o de 0,3 s que junta as mudanças do filtro: são muitas passagens.
    const long = location.hash === '#score-sync-private' ? 300 : SYNC ? 2000 : 10_000;
    const realNow = Date.now.bind(Date);
    const realSet = window.setTimeout.bind(window);
    const realClear = window.clearTimeout.bind(window);
    let nextId = 1e9;
    Date.now = () => realNow() + clockOffset;
    window.setTimeout = (fn, ms = 0, ...args) => {
      if (ms < long) return realSet(fn, ms, ...args);
      longTimers.set(++nextId, { fn, due: Date.now() + ms });
      return nextId;
    };
    window.clearTimeout = (id) => (longTimers.delete(id) ? undefined : realClear(id));
    // Conta e nuvem da Steam: a primeira sincronização da sessão ainda não terminou.
    window.App = { m_CurrentUser: { strSteamID: STEAM_A } };
    window.cloudStorageInternalState = { m_nLastSuccessfulSyncTime: undefined, m_nRequestFailures: 0 };
  }
  const advance = (ms) => {
    clockOffset += ms;
    for (const [id, t] of [...longTimers]) {
      if (t.due > Date.now()) continue;
      longTimers.delete(id);
      t.fn();
    }
  };

  window.__advance = advance;

  // ---------- jogos (CAppOverview do sp.js) ----------
  // BIsAppBlocked fica na classe base e pergunta ao Modo Família (aqui: desligado).
  const parental = { BIsAppBlocked: () => false };
  class OverviewBase {
    constructor(id, a) {
      this.appid = Number(id);
      this.display_name = a.name;
      this.app_type = 1;
      this.visible_in_game_list = true;
      this.m_setContentDescriptors = new Set(a.cd || []);
      this.rt_last_time_played = 0; // segundos; 0 = nunca aberto (os testes da pausa automática mudam)
      // Só alguns jogos têm estes campos: o CSV deixa os outros em branco.
      if (a.minutes !== undefined) this.minutes_playtime_forever = a.minutes;
      if (a.released) this.rt_original_release_date = Date.parse(a.released + 'T00:00:00Z') / 1000;
      if (a.metacritic) this.metacritic_score = a.metacritic;
      if (a.installed !== undefined) this.local_per_client_data = { installed: a.installed };
    }
    BIsAppBlocked() {
      return parental.BIsAppBlocked(this.appid);
    }
    BHasContentDescriptor(d) {
      return this.m_setContentDescriptors.has(d);
    }
    get content_descriptors() {
      return [...this.m_setContentDescriptors];
    }
  }
  class AppOverview extends OverviewBase {}
  const overviews = new Map(Object.keys(D.apps).map((id) => [Number(id), new AppOverview(id, D.apps[id])]));

  // ---------- coleções simuladas, com a mesma lógica do cliente (AddApps → Save → UpdateAllApps) ----------
  // Como na Steam: m_setApps é observável e allApps/visibleApps são computados (keepAlive).
  class BaseCollection {
    constructor(id, name) {
      this.id = id;
      this.m_strName = name;
      this.m_setApps = new Set();
      mobx.makeObservable(this, {
        m_strName: mobx.observable,
        m_setApps: mobx.observable,
        allApps: mobx.computed({ keepAlive: true }),
        visibleApps: mobx.computed({ keepAlive: true }),
      });
    }
    get displayName() {
      return this.m_strName;
    }
    get apps() {
      return this.m_setApps;
    }
    // só jogos que aparecem na biblioteca (licenças removidas ficam de fora)
    get allApps() {
      return [...this.m_setApps].map((id) => overviews.get(id)).filter(Boolean);
    }
    // igual ao sp.js: Ocultos mostra os seus menos os bloqueados; as outras usam BIsVisible
    get visibleApps() {
      return this.allApps.filter((ov) => (this.id === 'hidden' ? !ov.BIsAppBlocked() : window.collectionStore.BIsVisible(ov)));
    }
    // Como no sp.js: o total do cabeçalho fica num cache comum (não observável) até ClearAppCounts.
    GetAppCountWithToolsFilter() {
      if (this.m_nCachedCount === undefined) {
        this.m_nCachedCount = this.allApps.filter((ov) => (this.id === 'hidden' ? !ov.BIsAppBlocked() : window.collectionStore.BIsVisible(ov))).length;
      }
      return this.m_nCachedCount;
    }
    ClearAppCounts() {
      this.m_nCachedCount = undefined;
    }
  }
  class StaticCollection extends BaseCollection {
    constructor(id, name, apps) {
      super(id, name);
      this.m_setAddedManually = new Set(apps);
      this.m_setRemovedManually = new Set();
      this.m_setApps = new Set(apps);
      this.bAllowsDragAndDrop = true;
    }
    AsDragDropCollection() {
      return this.bAllowsDragAndDrop ? this : null;
    }
    // No sp.js, UpdateApps é uma action: troca o conjunto e limpa o cache de contagem no mesmo lote.
    UpdateAllApps() {
      mobx.runInAction(() => {
        this.m_setApps = new Set(this.m_setAddedManually);
        this.ClearAppCounts();
      });
    }
    async Save() {
      this.UpdateAllApps();
      saves.push(this.id);
    }
    AddApps(list) {
      for (const a of list) {
        this.m_setAddedManually.add(a.appid);
        this.m_setRemovedManually.delete(a.appid);
      }
      this.Save();
    }
    RemoveApps(list) {
      for (const a of list) {
        this.m_setAddedManually.delete(a.appid);
        this.m_setRemovedManually.add(a.appid);
      }
      this.Save();
    }
  }
  // Igual ao cliente (sp.js): AddApps/RemoveApps levam o @bind da Valve, aplicado pelo
  // __decorateClass do esbuild. No protótipo fica só um getter; o 1º acesso grava na instância
  // uma cópia somente-leitura do método já com bind.
  function valveBind(target, key, desc) {
    return {
      get() {
        const c = desc.value.bind(this);
        Object.prototype.hasOwnProperty.call(this, key) || Object.defineProperty(this, key, { value: c });
        return c;
      },
    };
  }
  function decorateClass(decorators, target, key, kind) {
    let r = kind > 1 ? undefined : kind ? Object.getOwnPropertyDescriptor(target, key) : target;
    for (let i = decorators.length - 1; i >= 0; i--) {
      const d = decorators[i];
      if (d) r = (kind ? d(target, key, r) : d(r)) || r;
    }
    if (kind && r) Object.defineProperty(target, key, r);
    return r;
  }
  decorateClass([valveBind], StaticCollection.prototype, 'AddApps', 1);
  decorateClass([valveBind], StaticCollection.prototype, 'RemoveApps', 1);

  class DynamicCollection extends BaseCollection {
    constructor(id, name) {
      super(id, name);
      this.bAllowsDragAndDrop = false;
    }
    AsDragDropCollection() {
      return null;
    }
  }

  const cols = D.collections.map((c) => (c.dynamic ? new DynamicCollection(c.id, c.name) : new StaticCollection(c.id, c.name, c.added)));
  let storageReady = true;
  let collectionReads = 0;
  window.collectionStore = {
    get userCollections() {
      collectionReads++;
      return [...this.collectionsFromStorage.values()];
    },
    get collectionsFromStorage() {
      return storageReady ? new Map(cols.map((c) => [c.id, c])) : undefined;
    },
    GetCollection: (id) => cols.find((c) => c.id === id),
    BIsSystemCollectionId: (id) => ['favorite', 'hidden', 'uncategorized'].includes(id) || id.startsWith('type-'),
    BIsHidden(app) {
      const id = typeof app === 'number' ? app : app.appid;
      const hidden = this.collectionsFromStorage.get('hidden');
      return !!hidden && hidden.apps.has(id);
    },
    // O menu Ocultar da Steam. Numa classe, como no cliente: o plugin o acompanha pelo protótipo.
    __proto__: {
      SetAppsAsHidden(ids, hide) {
        const apps = ids.map((id) => window.appStore.GetAppOverviewByAppID(id));
        const hidden = this.GetCollection('hidden').AsDragDropCollection();
        if (hide) hidden.AddApps(apps);
        else hidden.RemoveApps(apps);
      },
    },
    BIsVisible(app) {
      const ov = typeof app === 'number' ? window.appStore.GetAppOverviewByAppID(app) : app;
      if (!ov || !ov.visible_in_game_list) return false;
      return !ov.BIsAppBlocked() && !this.BIsHidden(ov.appid);
    },
  };
  // Como o CAppStore do sp.js: os jogos marcados como privados ficam num Set observável, trocado
  // inteiro por UpdatePrivateApps quando a conta muda (aqui ou em outro PC).
  class AppStore {
    constructor() {
      this.m_setPrivateApps = new Set(Object.keys(D.apps).map(Number).filter((id) => D.apps[id].private));
      mobx.makeObservable(this, { m_setPrivateApps: mobx.observable });
    }
    get allApps() {
      return [...overviews.values()];
    }
    GetAppOverviewByAppID(id) {
      return overviews.get(Number(id));
    }
    UpdatePrivateApps(apps) {
      this.m_setPrivateApps = new Set(apps);
    }
    BIsAppPrivate(id) {
      return this.m_setPrivateApps.has(id);
    }
  }
  window.appStore = new AppStore();
  // Uma coleção já usada antes do plugin carregar: o método fica preso (somente-leitura) na instância.
  // (fora dos testes, só na captura que mostra problemas: as outras telas mostram tudo funcionando)
  if (location.hash === '#test' || location.hash === '#settings-problems') void cols.find((c) => c.m_strName === 'DROPPED')?.AddApps;

  // A "biblioteca" já está na tela antes do plugin carregar: observa as listas visíveis desde já.
  // (assim o teste pega o caso real em que os valores computados existem antes do nosso gancho)
  // Cabeçalho da lista lateral, como o visibleRows do sp.js: "(mostrados/total)", ou "(n)" quando batem.
  const ui = { counts: {}, headers: {}, runs: 0 };
  mobx.autorun(() => {
    ui.runs++;
    for (const c of cols) {
      const shown = c.visibleApps.length;
      const total = c.GetAppCountWithToolsFilter();
      ui.counts[c.id] = shown;
      ui.headers[c.id] = shown === total ? `(${shown})` : `(${shown}/${total})`;
    }
  });
  window.__ui = ui;

  // ---------- utilitários ----------
  const STATUS_NAMES = ['PLAYING', 'ON HOLD', 'UP NEXT', 'BACKLOG', 'MAYBE', 'TO REPLAY', 'PLAYED', 'COMPLETED', 'RETIRED', 'DROPPED', 'IGNORED'];
  const byName = (n) => cols.find((c) => c.m_strName === n);
  const statusOf = (id) => cols.filter((c) => c instanceof StaticCollection && STATUS_NAMES.includes(c.m_strName) && c.apps.has(id)).map((c) => c.m_strName);
  const ov = (id) => window.appStore.GetAppOverviewByAppID(id);
  const wait = (ms = 60) => new Promise((r) => realTimeout(r, ms));
  const hooks = () => window.PLUGIN_LIST[window.__PLUGIN_ID].SaveStateHooks;
  const firstOf = (name) => [...byName(name).apps].find((id) => D.apps[id]);
  const sortedLibrary = () => Object.keys(D.apps).map(Number).sort((a, b) => D.apps[a].name.localeCompare(D.apps[b].name));
  /** CSV (RFC 4180) → linhas de campos, para conferir o arquivo exportado. */
  function parseCsv(text) {
    const rows = [];
    let row = [];
    let cell = '';
    let quoted = false;
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (quoted) {
        if (c !== '"') cell += c;
        else if (text[i + 1] === '"') cell += text[++i];
        else quoted = false;
      } else if (c === '"') quoted = true;
      else if (c === ',') {
        row.push(cell);
        cell = '';
      } else if (c === '\r' && text[i + 1] === '\n') {
        row.push(cell);
        rows.push(row);
        row = [];
        cell = '';
        i++;
      } else cell += c;
    }
    if (cell || row.length) rows.push([...row, cell]);
    return rows;
  }

  function mount(el) {
    const div = document.createElement('div');
    document.body.appendChild(div);
    const root = RDC.createRoot(div);
    RD.flushSync(() => root.render(el));
    return { div, root, unmount: () => { root.unmount(); div.remove(); } };
  }

  // Peças do menu da Steam: o patch 3 entrega o Submenu; MenuItem e o separador vêm nos itens de
  // rgCanAdd, montados como a Steam monta (coleções, separador, "Nova coleção…").
  function Submenu({ label, children }) {
    return hs('section', { children: [h('header', { children: label }), h('div', { children })] });
  }
  class MenuItem extends R.Component {
    OnOKButton() { this.OnClick(); }
    OnClick() { this.props.onSelected?.(); }
    render() {
      const { selected, onSelected, ...props } = this.props;
      return h('button', { ...props, onClick: () => this.OnClick() });
    }
  }
  const Separator = () => h('hr', { className: 'ContextMenuSeparator' });
  const nativeItem = (key, children) => h(MenuItem, { children }, key);
  /** O que o patch 3 passa: o Submenu e os itens nativos de "Adicionar a" (as coleções em `addTo`). */
  const steamMenu = (addTo = []) => ({
    submenu: Submenu,
    rgCanAdd: [
      ...addTo.map((c) => nativeItem('add-to-' + c.id, c.displayName)),
      h(Separator, {}, 'add-all-to-new-separator'),
      nativeItem('add-all-to-new', 'Nova coleção…'),
    ],
  });

  // Painel de configurações e as linhas do diagnóstico.
  const settingsPanel = () => window.MILLENNIUM_SIDEBAR_NAVIGATION_PANELS[window.__PLUGIN_ID];
  const fieldOf = (root, label) =>
    [...root.querySelectorAll('[data-field]')].find((f) => f.querySelector('[data-field-label]')?.textContent === label);
  // Diagnóstico: um card só. O resumo fica no topo; as linhas aparecem em "Detalhes".
  const diagCard = (root) => fieldOf(root, 'Diagnóstico') ?? fieldOf(root, 'Diagnostics');
  const diagOf = (root, label) => {
    const card = diagCard(root);
    if (!card) return null;
    if (label === 'Diagnóstico') {
      const s = card.querySelector('.ss-diag-head .ss-diag-status');
      return s ? { tone: s.dataset.tone, value: s.textContent, hint: card.querySelector('.ss-diag-tip')?.textContent ?? '' } : null;
    }
    const row = [...card.querySelectorAll('.ss-diag-row')].find((r) => r.querySelector('.ss-diag-label')?.textContent === label);
    const s = row?.querySelector('.ss-diag-status');
    return s ? { tone: s.dataset.tone, value: s.textContent, hint: row.querySelector('.ss-diag-hint')?.textContent ?? '' } : null;
  };
  const diagToggle = (root) => diagCard(root)?.querySelector('.ss-diag-head .ss-set-link');
  const diagMessage = (root) => diagCard(root)?.querySelector('[data-field-description]')?.textContent ?? '';
  async function openDiag(root) {
    const t = diagToggle(root);
    if (t?.getAttribute('aria-expanded') === 'false') {
      t.click();
      await wait();
    }
  }
  const copyButton = (root) => diagCard(root)?.querySelector('[data-dialog-button]');
  const stubClipboard = (writeText) => Object.defineProperty(navigator, 'clipboard', { configurable: true, value: writeText ? { writeText } : undefined });
  const restoreClipboard = () => {
    delete navigator.clipboard;
    delete document.execCommand;
  };
  const brokenItem = { get appid() { throw new Error('falha simulada'); } };

  async function testContextMenu(check, H) {
    // Mesmas entradas que o patch recebe, com os submenus e itens nativos simulados.
    const playing = byName('PLAYING');
    const backlog = byName('BACKLOG');
    const playingId = firstOf('PLAYING');
    const backlogId = firstOf('BACKLOG');
    const extra = new StaticCollection('uc-test-context-menu', 'COLEÇÃO COMUM', [playingId, backlogId]);
    cols.push(extra);
    const props = {
      ...steamMenu([backlog]),
      rgCanRemove: [nativeItem('remove-from-' + playing.id, 'PLAYING')],
      addLabel: 'Adicionar a',
      removeLabel: 'Remover de',
    };
    const open = (appids, overrides = {}) => mount(h(R.Fragment, {
      children: H.ContextMenuItems({ ...props, ...overrides, apps: appids.map((appid) => ({ appid })) }),
    }));
    const row = (m, key) => m.div.querySelector(`.ss-ctx-item[data-status="${key}"]`);
    const current = (m) => m.div.querySelector('.ss-ctx-label-value')?.textContent;
    const checked = (m, key) => row(m, key)?.getAttribute('aria-checked');
    const labels = (m) => [...m.div.querySelectorAll('header')].map((el) => el.textContent);

    check('menu mantém o original sem seleção ou componentes nativos', H.ContextMenuItems({ ...props, apps: [] }) === undefined &&
      H.ContextMenuItems({ ...props, apps: [ov(playingId)], submenu: undefined }) === undefined &&
      H.ContextMenuItems({ ...props, apps: [ov(playingId)], rgCanAdd: [], rgCanRemove: [] }) === undefined);
    // Sem coleções o usuário não tem o separador: o menu Status sai sem as linhas entre os grupos.
    const bare = open([playingId], { rgCanAdd: [nativeItem('add-all-to-new', 'Nova coleção…')] });
    check('sem o separador da Steam, o menu Status continua, sem as linhas', bare.div.querySelectorAll('.ss-ctx-item').length === STATUS_NAMES.length + 1 &&
      bare.div.querySelectorAll('hr').length === 0);
    bare.unmount();
    let m = open([playingId]);
    const names = [...m.div.querySelectorAll('.ss-ctx-name')].map((el) => el.textContent);
    check('menu Status mostra os itens na ordem esperada', names.join('|') === [...STATUS_NAMES, 'Sem status'].join('|'), names.join(', '));
    check('menu Status separa os quatro grupos e a opção Sem status', m.div.querySelectorAll('hr').length === 4);
    check('linha Status mostra PLAYING e só o item atual tem check',
      current(m) === 'PLAYING' && checked(m, 'playing') === 'true' && m.div.querySelectorAll('[aria-checked="true"]').length === 1);
    check('menu Status exibe a contagem visível da coleção', row(m, 'playing')?.querySelector('.ss-ctx-count')?.textContent === String(playing.visibleApps.length));
    check('menu esconde Adicionar a e Remover de quando só há coleções de status', labels(m).length === 1);
    m.unmount();

    m = open([playingId], {
      rgCanAdd: [...props.rgCanAdd, nativeItem('add-to-' + extra.id, extra.displayName)],
      rgCanRemove: [...props.rgCanRemove, nativeItem('remove-from-' + extra.id, extra.displayName)],
    });
    const native = [...m.div.querySelectorAll('section')].slice(1).map((el) => el.textContent);
    check('Adicionar a e Remover de preservam somente coleções comuns', JSON.stringify(native) ===
      JSON.stringify(['Adicionar aNova coleção…COLEÇÃO COMUM', 'Remover deCOLEÇÃO COMUM']), native.join(' | '));
    m.unmount();

    backlog.m_setAddedManually.add(playingId);
    backlog.UpdateAllApps();
    m = open([playingId]);
    check('menu marca cada status em conflito', current(m) === 'Conflito' &&
      row(m, 'playing')?.dataset.conflict === 'true' && row(m, 'backlog')?.dataset.conflict === 'true');
    row(m, 'playing')?.click();
    await wait();
    check('escolher um status resolve o conflito', statusOf(playingId).join() === 'PLAYING');
    m.unmount();

    m = open([playingId, backlogId]);
    check('seleção múltipla indica status parcial', current(m) === 'Vários' &&
      checked(m, 'playing') === 'mixed' && checked(m, 'backlog') === 'mixed' && row(m, 'playing')?.title === '1 de 2 jogos');
    row(m, 'completed')?.click();
    await wait();
    check('menu aplica o status escolhido a todos os jogos', [playingId, backlogId].every((id) => statusOf(id).join() === 'COMPLETED'));
    check('menu mostra o check quando todos têm o mesmo status', current(m) === 'COMPLETED' && checked(m, 'completed') === 'true');
    row(m, 'none')?.click();
    await wait();
    check('Sem status limpa todos os selecionados e ganha o check', [playingId, backlogId].every((id) => statusOf(id).length === 0) &&
      current(m) === 'Nenhum' && checked(m, 'none') === 'true');
    check('trocas de status preservam a coleção comum', [playingId, backlogId].every((id) => extra.apps.has(id)));
    m.unmount();

    m = open([playingId]);
    row(m, 'playing')?.click();
    await wait();
    check('menu aplica status a um jogo sem status', statusOf(playingId).join() === 'PLAYING' && checked(m, 'playing') === 'true');
    m.unmount();
    cols.pop();
  }

  // =====================================================================
  // testes de comportamento
  // =====================================================================
  async function runTests() {
    const out = [];
    let fails = 0;
    const check = (name, cond, extra) => {
      if (!cond) fails++;
      out.push(`${cond ? 'PASS' : 'FAIL'}  ${name}${extra ? `  — ${extra}` : ''}`);
    };
    const H = hooks();
    check('plugin exportou RowBadge e StatusPicker', !!H && typeof H.RowBadge === 'function' && typeof H.StatusPicker === 'function');
    check('migração copia as preferências antigas para chaves novas', [
      'enforce-exclusive', 'remembered-status-ids', 'collection-overrides',
    ].every((name) => localStorage.getItem('save-state-steam:' + name) === localStorage.getItem('shelf-status:' + name) &&
      localStorage.getItem('save-state-steam:' + name) !== null));
    check('migração preserva as chaves antigas e as preferências já renomeadas',
      localStorage.getItem('shelf-status:hide-adult') === 'true' && localStorage.getItem('save-state-steam:hide-adult') === 'false');

    const earlyBadge = mount(h(H.RowBadge, { item: { appid: firstOf('PLAYING') } }));
    check('steam inicializando: painel carrega sem acessar o getter prematuramente',
      !!window.MILLENNIUM_SIDEBAR_NAVIGATION_PANELS[window.__PLUGIN_ID] && collectionReads === 0 &&
      !earlyBadge.div.querySelector('.ss-badge'));
    const earlyPanel = mount(settingsPanel().content);
    await wait();
    const early = (label) => diagOf(earlyPanel.div, label);
    check('diagnóstico começa recolhido quando nada está errado',
      diagToggle(earlyPanel.div)?.getAttribute('aria-expanded') === 'false' && !earlyPanel.div.querySelector('.ss-diag-row'));
    await openDiag(earlyPanel.div);
    check('diagnóstico antes da Steam carregar: coleções carregando, nada com erro',
      early('Coleções')?.value === 'Carregando' && early('Diagnóstico')?.value === 'Nada de errado até agora',
      JSON.stringify([early('Coleções'), early('Diagnóstico')]));
    check('diagnóstico diz uma vez só como conferir o que ainda não apareceu',
      early('Seletor do jogo')?.tone === 'waiting' && early('Diagnóstico').hint.includes('página de um jogo') &&
      earlyPanel.div.querySelectorAll('.ss-diag-tip').length === 1 && earlyPanel.div.querySelectorAll('.ss-diag-hint').length === 0,
      JSON.stringify([early('Seletor do jogo'), early('Diagnóstico')]));
    check('painel com o diagnóstico continua sem acessar o getter prematuramente', collectionReads === 0, String(collectionReads));
    earlyPanel.unmount();
    storageReady = true;
    await wait(1600);
    check('quando as coleções ficam prontas, o selo aparece sem reiniciar',
      earlyBadge.div.querySelector('.ss-badge')?.dataset.status === 'playing');
    earlyBadge.unmount();

    // 1) dados reais: ninguém em dois status
    const multi = Object.keys(D.apps).map(Number).filter((id) => statusOf(id).length > 1);
    check('fixture inicial: nenhum jogo em 2+ status', multi.length === 0, `${multi.length} em conflito`);

    // 2) selo: jogo com status mostra o código certo; sem status não renderiza nada
    const playingId = firstOf('PLAYING');
    let m = mount(h(H.RowBadge, { item: { appid: playingId } }));
    await wait(); // deixa os efeitos (subscribe → start) rodarem: um erro ali sumiria com o selo
    const badge = m.div.querySelector('.ss-badge');
    check('selo aparece para jogo em PLAYING (e continua lá)', badge && badge.dataset.status === 'playing', badge ? badge.outerHTML : m.div.innerHTML || '(vazio)');
    check('CSS injetado no documento', !!document.getElementById('save-state-steam-css'));
    m.unmount();
    const noneId = sortedLibrary().find((id) => statusOf(id).length === 0);
    m = mount(h(H.RowBadge, { item: { appid: noneId } }));
    check('jogo sem status não ganha selo', m.div.querySelector('.ss-badge') === null, D.apps[noneId].name);
    m.unmount();
    m = mount(h(H.RowBadge, { item: undefined }));
    check('selo sem item não quebra', m.div.innerHTML === '');
    m.unmount();

    // 2b) seletor alinhado com os botões da Steam (CSS real da Steam, sem ajuda do harness)
    m = mount(h('div', { className: C.right, children: hs('div', { className: C.buttons, children: [h(H.StatusPicker, { key: 'ss', overview: { appid: playingId } }), ...steamButtons()] }) }));
    await wait();
    const chipR = m.div.querySelector('.ss-chip').getBoundingClientRect();
    const gearR = m.div.querySelector('[data-steam-button="gear"]').getBoundingClientRect();
    const mid = (r) => r.top + r.height / 2;
    check('seletor com a mesma altura dos botões da Steam', Math.abs(chipR.height - gearR.height) < 0.5, `${chipR.height} vs ${gearR.height}`);
    check('seletor centralizado com os botões da Steam', Math.abs(mid(chipR) - mid(gearR)) < 0.5, `${mid(chipR)} vs ${mid(gearR)}`);
    const scoreR = m.div.querySelector('.ss-score').getBoundingClientRect();
    check('chip da nota com a mesma altura e no mesmo centro dos botões da Steam',
      Math.abs(scoreR.height - gearR.height) < 0.5 && Math.abs(mid(scoreR) - mid(gearR)) < 0.5, `${scoreR.height}@${mid(scoreR)} vs ${gearR.height}@${mid(gearR)}`);
    check('chip da nota logo depois do status (8px)', Math.abs(scoreR.left - chipR.right - 8) < 0.5, String(scoreR.left - chipR.right));
    check('espaço até a engrenagem igual ao dos botões da Steam (10px)', Math.abs(gearR.left - scoreR.right - 10) < 0.5, String(gearR.left - scoreR.right));
    check('chip da nota estreito (até 90px), para caber na barra do Jogar', scoreR.width <= 90, String(scoreR.width));
    m.unmount();

    // 2c) selo é um ícone (svg), sem texto, e o CSS da linha da Steam não apaga a cor dele
    m = mount(h(Row, { appid: playingId, installed: true }));
    await wait();
    const svg = m.div.querySelector('.ss-badge svg');
    check('selo é um ícone svg', !!svg && m.div.querySelector('.ss-badge').textContent.trim() === '', m.div.innerHTML.slice(0, 160));
    const playingRgb = 'rgb(155, 209, 60)'; // --ss-playing #9bd13c
    const paths = svg ? [...svg.querySelectorAll('path')] : [];
    const painted = paths.map((p) => { const cs = getComputedStyle(p); return cs.fill !== 'none' ? cs.fill : cs.stroke; });
    check('ícone na linha da Steam usa a cor do status', painted.length > 0 && painted.every((c) => c === playingRgb), painted.join(' | '));
    const br = m.div.querySelector('.ss-badge').getBoundingClientRect();
    const sr = svg.getBoundingClientRect();
    check('ícone ocupa o selo (sem tamanho/margem da Steam)', Math.abs(sr.width - br.width) < 0.5 && Math.abs(sr.left - br.left) < 0.5, `svg ${sr.width}@${sr.left} selo ${br.width}@${br.left}`);
    m.unmount();

    // 3) menu "Adicionar a" da Steam (AddApps) → status exclusivo
    const backlogId = firstOf('BACKLOG');
    const name = D.apps[backlogId].name;
    byName('COMPLETED').AsDragDropCollection().AddApps([ov(backlogId)]);
    await wait();
    check('"Adicionar a COMPLETED" tira o jogo de BACKLOG', JSON.stringify(statusOf(backlogId)) === '["COMPLETED"]', `${name}: ${statusOf(backlogId).join('+')}`);
    const addDesc = Object.getOwnPropertyDescriptor(byName('COMPLETED'), 'AddApps');
    check('método na instância fica editável (gancho nosso, não a cópia travada da Steam)', !!addDesc && addDesc.writable && addDesc.configurable);

    // 3b) método usado solto (sem this), como o bind da Steam permite
    const detached = byName('ON HOLD').AsDragDropCollection().AddApps;
    detached([ov(backlogId)]);
    await wait();
    check('AddApps solto ainda aplica o status exclusivo', JSON.stringify(statusOf(backlogId)) === '["ON HOLD"]', statusOf(backlogId).join('+'));
    byName('COMPLETED').AsDragDropCollection().AddApps([ov(backlogId)]);
    await wait();

    // 3c) coleção usada antes do plugin carregar (método preso): não quebra nada
    let threw = null;
    try {
      byName('DROPPED').AsDragDropCollection().AddApps([ov(backlogId)]);
    } catch (e) {
      threw = e;
    }
    await wait();
    check('coleção usada antes do plugin carregar não dá erro', !threw && statusOf(backlogId).includes('DROPPED'), threw && String(threw));
    byName('DROPPED').AsDragDropCollection().RemoveApps([ov(backlogId)]);
    await wait();

    // 4) Favoritos não é status: não mexe no status do jogo
    byName('Favoritos') && window.collectionStore.GetCollection('favorite').AsDragDropCollection().AddApps([ov(backlogId)]);
    await wait();
    check('adicionar aos Favoritos mantém o status', JSON.stringify(statusOf(backlogId)) === '["COMPLETED"]', statusOf(backlogId).join('+'));
    window.collectionStore.GetCollection('favorite').AsDragDropCollection().RemoveApps([ov(backlogId)]);

    // 5) seletor: abrir, escolher PLAYING, depois "Sem status"
    m = mount(h(H.StatusPicker, { overview: { appid: backlogId } }));
    let chip = m.div.querySelector('.ss-chip');
    check('seletor mostra o status atual', chip && chip.textContent.includes('COMPLETED'), chip && chip.textContent);
    chip.click();
    await wait();
    let menu = document.querySelector('.ss-menu');
    check('menu abre (via portal no body)', !!menu && menu.parentElement === document.body);
    const items = [...document.querySelectorAll('.ss-menu-item')].map((b) => b.querySelector('.ss-menu-label').textContent);
    check('menu lista os 11 status na ordem + "Sem status"', JSON.stringify(items) === JSON.stringify([...STATUS_NAMES, 'Sem status']), items.join(', '));
    check('item atual vem marcado', document.querySelector('.ss-menu-item[aria-checked="true"] .ss-menu-label')?.textContent === 'COMPLETED');
    [...document.querySelectorAll('.ss-menu-item')].find((b) => b.textContent.includes('PLAYING')).click();
    await wait();
    check('escolher PLAYING deixa só PLAYING', JSON.stringify(statusOf(backlogId)) === '["PLAYING"]', statusOf(backlogId).join('+'));
    check('menu fecha depois de escolher', !document.querySelector('.ss-menu'));
    chip = m.div.querySelector('.ss-chip');
    check('chip atualiza para PLAYING', chip.dataset.status === 'playing' && chip.textContent.includes('PLAYING'));
    chip.click();
    await wait();
    [...document.querySelectorAll('.ss-menu-item')].find((b) => b.textContent.includes('Sem status')).click();
    await wait();
    check('"Sem status" tira de todas as coleções de status', statusOf(backlogId).length === 0);
    check('chip mostra "Sem status"', m.div.querySelector('.ss-chip').dataset.status === 'none');

    // 6) teclado, com o simulador de controle da Steam ligado (ele engole Esc/Enter/setas)
    const key = (k) => (document.activeElement || document.body).dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true }));
    const focusedLabel = () => document.activeElement?.querySelector?.('.ss-menu-label')?.textContent;
    m.div.querySelector('.ss-chip').click();
    await wait(150);
    check('simulador da Steam pausado com o menu aberto', (window.__kb.kbPaused.get(window) ?? 0) === 1);
    const before = focusedLabel();
    check('ao abrir, o foco vai para o item marcado', before === 'Sem status', String(before));
    key('ArrowDown');
    check('seta para baixo anda no menu', !!focusedLabel() && focusedLabel() !== before, `${before} → ${focusedLabel()}`);
    key('Escape');
    await wait();
    check('Esc fecha o menu', !document.querySelector('.ss-menu'));
    check('simulador da Steam volta ao normal depois de fechar', !window.__kb.kbPaused.has(window));
    check('foco volta para o chip', document.activeElement === m.div.querySelector('.ss-chip'));
    m.div.querySelector('.ss-chip').click();
    await wait();
    key('Home');
    key('Enter');
    await wait();
    check('Home + Enter escolhe PLAYING', JSON.stringify(statusOf(backlogId)) === '["PLAYING"]', statusOf(backlogId).join('+'));
    m.div.querySelector('.ss-chip').click();
    await wait();
    key('End');
    key('Enter');
    await wait();
    check('End + Enter escolhe "Sem status"', statusOf(backlogId).length === 0, statusOf(backlogId).join('+'));
    m.unmount();

    // 7) conflito (exclusivo desligado) → selo "!" e seletor resolve
    localStorage.setItem('save-state-steam:enforce-exclusive', 'false');
    byName('BACKLOG').AsDragDropCollection().AddApps([ov(backlogId)]);
    byName('IGNORED').AsDragDropCollection().AddApps([ov(backlogId)]);
    await wait();
    check('com exclusivo desligado, o jogo fica em 2', statusOf(backlogId).length === 2, statusOf(backlogId).join('+'));
    m = mount(h(H.RowBadge, { item: { appid: backlogId } }));
    check('selo vira conflito "!"', m.div.querySelector('.ss-badge')?.dataset.status === 'conflict');
    m.unmount();
    localStorage.setItem('save-state-steam:enforce-exclusive', 'true');
    m = mount(h(H.StatusPicker, { overview: { appid: backlogId } }));
    check('chip mostra "Em mais de uma coleção"', m.div.querySelector('.ss-chip').dataset.status === 'conflict');
    m.div.querySelector('.ss-chip').click();
    await wait();
    check('menu mostra o aviso de conflito', !!document.querySelector('.ss-menu-note'));
    check('membros do conflito marcados', document.querySelectorAll('.ss-menu-item[data-member="true"]').length === 2);
    [...document.querySelectorAll('.ss-menu-item')].find((b) => b.textContent.includes('BACKLOG')).click();
    await wait();
    check('escolher resolve o conflito', JSON.stringify(statusOf(backlogId)) === '["BACKLOG"]', statusOf(backlogId).join('+'));
    m.unmount();

    // 8) coleção nova (não-status) não interfere; ligada nas configurações vira status com cor própria
    const extra = new StaticCollection('uc-test-multi', 'MULTIPLAYER', []);
    cols.push(extra);
    extra.AddApps([ov(backlogId)]);
    await wait();
    check('coleção comum (MULTIPLAYER) não tira o status', JSON.stringify(statusOf(backlogId)) === '["BACKLOG"]');
    localStorage.setItem('save-state-steam:collection-overrides', JSON.stringify({ 'uc-test-multi': true }));
    await wait(1700); // espera a checagem periódica perceber a mudança
    m = mount(h(H.RowBadge, { item: { appid: backlogId } }));
    check('ligada como status, vira conflito com BACKLOG', m.div.querySelector('.ss-badge')?.dataset.status === 'conflict');
    m.unmount();
    localStorage.removeItem('save-state-steam:collection-overrides');
    extra.RemoveApps([ov(backlogId)]);
    cols.pop();
    await wait(1700);

    // 9) renomear: MAYBE → WISHLIST continua status (com cor/código do nome novo); voltar o nome volta o visual
    const maybe = byName('MAYBE');
    const maybeApp = firstOf('MAYBE');
    const badgeOf = (id) => {
      const mm = mount(h(H.RowBadge, { item: { appid: id } }));
      const b = mm.div.querySelector('.ss-badge');
      const r = b ? { status: b.dataset.status, code: b.dataset.code } : null;
      mm.unmount();
      return r;
    };
    maybe.m_strName = 'WISHLIST';
    await wait(1700);
    let bb = badgeOf(maybeApp);
    check('renomear MAYBE → WISHLIST mantém como status', bb && bb.status === 'custom' && bb.code === 'WI', JSON.stringify(bb));
    m = mount(h(H.StatusPicker, { overview: { appid: maybeApp } }));
    m.div.querySelector('.ss-chip').click();
    await wait();
    const labels = [...document.querySelectorAll('.ss-menu-label')].map((x) => x.textContent);
    check('WISHLIST aparece no menu (no fim, antes de "Sem status")', labels[labels.length - 2] === 'WISHLIST', labels.join(', '));
    m.unmount();
    maybe.m_strName = 'MAYBE';
    await wait(1700);
    bb = badgeOf(maybeApp);
    check('voltar o nome volta o visual de MAYBE', bb && bb.status === 'maybe', JSON.stringify(bb));
    bb = badgeOf(firstOf('PLAYED'));
    check('PLAYED é reconhecido com visual próprio (PD)', bb && bb.status === 'played' && bb.code === 'PD', JSON.stringify(bb));
    bb = badgeOf(firstOf('UP NEXT'));
    check('UP NEXT é reconhecido com visual próprio (UN)', bb && bb.status === 'up-next' && bb.code === 'UN', JSON.stringify(bb));

    // 9b) TRASH é o nome antigo de IGNORED: os dois são status, cada um com seu visual, e renomear não perde nada
    const ignored = byName('IGNORED');
    const ignoredApp = firstOf('IGNORED');
    bb = badgeOf(ignoredApp);
    check('IGNORED é reconhecido com visual próprio (IG)', bb && bb.status === 'ignored' && bb.code === 'IG', JSON.stringify(bb));
    ignored.m_strName = 'TRASH';
    await wait(1700);
    bb = badgeOf(ignoredApp);
    check('o nome antigo TRASH continua status, com o visual da lixeira (TR)', bb && bb.status === 'trash' && bb.code === 'TR', JSON.stringify(bb));
    ignored.m_strName = 'IGNORED';
    await wait(1700);
    bb = badgeOf(ignoredApp);
    check('renomear TRASH → IGNORED mantém o jogo e troca o visual', bb && bb.status === 'ignored' && statusOf(ignoredApp).join() === 'IGNORED', JSON.stringify(bb));

    // 10) apagar uma coleção de status: some do menu e os jogos ficam sem selo
    const retired = byName('RETIRED');
    const retiredApp = firstOf('RETIRED');
    cols.splice(cols.indexOf(retired), 1);
    await wait(1700);
    check('apagar RETIRED tira o selo dos jogos dela', badgeOf(retiredApp) === null);
    m = mount(h(H.StatusPicker, { overview: { appid: retiredApp } }));
    m.div.querySelector('.ss-chip').click();
    await wait();
    check('RETIRED some do menu', ![...document.querySelectorAll('.ss-menu-label')].some((x) => x.textContent === 'RETIRED'));
    m.unmount();

    // 11) criar de novo com nome conhecido (id novo, outro jeito de escrever) → vira status sozinha
    const reborn = new StaticCollection('uc-test-reborn', 'Retired', [retiredApp]);
    cols.push(reborn);
    await wait(1700);
    bb = badgeOf(retiredApp);
    check('criar "Retired" de novo já vira status RT', bb && bb.status === 'retired' && bb.code === 'RT', JSON.stringify(bb));
    cols.pop();
    cols.push(retired);
    await wait(1700);

    // 12) esconder jogos adultos (botão nas configurações do plugin)
    const isAdultData = (id) => (D.apps[id].cd || []).some((d) => d === 3 || d === 4);
    const adultIds = Object.keys(D.apps).map(Number).filter(isAdultData);
    check('fixture tem jogos com descritores adultos e leves', adultIds.length > 0, `${adultIds.length} jogos`);
    const notAdultButMild = Object.keys(D.apps).map(Number).filter((id) => !isAdultData(id) && (D.apps[id].cd || []).includes(1));
    const hiddenCol = window.collectionStore.GetCollection('hidden');
    const colWithAdult = cols.find((c) => c.id !== 'hidden' && c.allApps.some((o) => isAdultData(o.appid) && !hiddenCol?.apps.has(o.appid)));
    const adultId = colWithAdult && colWithAdult.allApps.map((o) => o.appid).find((id) => isAdultData(id) && !hiddenCol?.apps.has(id));
    const visibleIds = (c) => c.visibleApps.map((o) => o.appid);
    const adultOnly = cols.find((c) => c.id !== 'hidden' && c.allApps.length > 0 && c.allApps.every((o) => isAdultData(o.appid)));
    const adultOnlyBefore = adultOnly?.visibleApps.length;
    check('antes: o jogo adulto aparece na coleção', !!adultId && visibleIds(colWithAdult).includes(adultId), colWithAdult ? `${D.apps[adultId]?.name} em ${colWithAdult.displayName}` : 'nenhuma coleção com jogo adulto');

    const panel = window.MILLENNIUM_SIDEBAR_NAVIGATION_PANELS[window.__PLUGIN_ID];
    check('painel de configurações se chama "Save State for Steam"', panel?.title === 'Save State for Steam', String(panel?.title));
    m = mount(panel.content);
    await wait();
    const adultField = fieldOf(m.div, 'Esconder jogos privados');
    const adultToggle = adultField?.querySelector('[data-toggle]');
    const listBtn = adultField?.querySelector('.ss-set-link');
    check('botão "Esconder jogos privados" nas configurações, desligado de início', adultToggle?.dataset.toggle === 'false', adultField ? adultField.textContent.slice(0, 80) : '(não achei)');
    const visibleAdultCount = Object.keys(D.apps).filter((id) => isAdultData(id) || D.apps[id].private).length; // todos os jogos do harness estão visíveis na lista
    check('configurações mostram quantos jogos adultos há', !!listBtn?.textContent.includes(`(${visibleAdultCount})`), listBtn?.textContent);

    const uiBefore = ui.counts[colWithAdult.id];
    const hiddenBefore = JSON.stringify([...(hiddenCol?.m_setAddedManually || [])]);
    const savesBefore = saves.length;
    adultToggle.click();
    await wait();
    check('ligar esconde o jogo adulto da coleção', !visibleIds(colWithAdult).includes(adultId), D.apps[adultId].name);
    const adultsInCol = colWithAdult.allApps.filter((o) => isAdultData(o.appid) && !hiddenCol?.apps.has(o.appid)).length;
    check('a lista que já estava na tela atualiza sozinha (sem reiniciar)', ui.counts[colWithAdult.id] === uiBefore - adultsInCol, `${uiBefore} → ${ui.counts[colWithAdult.id]} (−${adultsInCol} esperados)`);
    check('cabeçalho mostra um número só, sem total velho ("42/46")', ui.headers[colWithAdult.id] === `(${uiBefore - adultsInCol})`, ui.headers[colWithAdult.id]);
    check('jogos com só "alguma nudez" (The Witcher e afins) continuam', notAdultButMild.every((id) => !ov(id).BIsAppBlocked()), `${notAdultButMild.length} jogos`);
    const otherIds = colWithAdult.allApps.map((o) => o.appid).filter((id) => !isAdultData(id) && !hiddenCol?.apps.has(id));
    check('jogos comuns da mesma coleção continuam', otherIds.every((id) => visibleIds(colWithAdult).includes(id)), `${otherIds.length} jogos`);
    check('o jogo continua na coleção (nada gravado)', colWithAdult.apps.has(adultId) && saves.length === savesBefore, `saves ${savesBefore} → ${saves.length}`);
    check('pasta Ocultos não muda', JSON.stringify([...(hiddenCol?.m_setAddedManually || [])]) === hiddenBefore);
    check('escolha fica salva neste PC', localStorage.getItem('save-state-steam:hide-adult') === 'true');
    check('botão aparece ligado', adultField.querySelector('[data-toggle]')?.dataset.toggle === 'true');

    check('lista dos jogos começa fechada', listBtn?.getAttribute('aria-expanded') === 'false' && !m.div.textContent.includes(D.apps[adultId].name), listBtn ? listBtn.textContent : '(sem botão)');
    listBtn?.click();
    await wait();
    check('"Ver a lista" mostra os nomes no mesmo card', !!adultField.querySelector('.ss-set-games')?.textContent.includes(D.apps[adultId].name) && listBtn.textContent === 'Fechar a lista', listBtn?.textContent);

    adultField.querySelector('[data-toggle]').click();
    await wait();
    check('desligar mostra o jogo de novo', visibleIds(colWithAdult).includes(adultId));
    check('uma coleção inteiramente filtrada também volta a mostrar seus jogos',
      adultOnlyBefore > 0 && adultOnly.visibleApps.length === adultOnlyBefore);
    check('a lista na tela volta ao número de antes', ui.counts[colWithAdult.id] === uiBefore, `${ui.counts[colWithAdult.id]} vs ${uiBefore}`);
    check('cabeçalho volta a um número só ("46/42" foi o bug)', ui.headers[colWithAdult.id] === `(${uiBefore})`, ui.headers[colWithAdult.id]);
    const mismatched = cols.filter((c) => /\//.test(ui.headers[c.id])).map((c) => `${c.displayName} ${ui.headers[c.id]}`);
    check('nenhuma coleção com total velho no cabeçalho', mismatched.length === 0, mismatched.join(', '));

    // 12b) os que o usuário marcou como privados na Steam somem com os adultos
    {
      const privateIds = Object.keys(D.apps).map(Number).filter((id) => D.apps[id].private);
      const privId = privateIds.find((id) => !isAdultData(id));
      const privCol = cols.find((c) => c.id !== 'hidden' && c.apps.has(privId));
      check('fixture tem um jogo privado que não é adulto, numa coleção', !!privId && !!privCol && visibleIds(privCol).includes(privId), String(privId));
      const hideToggle = () => adultField.querySelector('[data-toggle]');
      const count = () => adultField.querySelector('.ss-set-link')?.textContent;
      if (count() === 'Fechar a lista') adultField.querySelector('.ss-set-link').click();
      await wait();
      check('configurações contam os adultos e os privados juntos', count() === `Ver a lista (${visibleAdultCount})`, count());
      adultField.querySelector('.ss-set-link').click();
      await wait();
      const rows = [...adultField.querySelectorAll('.ss-set-games li')].map((li) => li.textContent);
      check('a lista diz por que cada jogo entra, em ordem alfabética',
        rows.includes(`${D.apps[privId].name} Privado`) && rows.includes(`${D.apps[adultIds[0]].name} Adulto`) && rows.join() === [...rows].sort((a, b) => a.localeCompare(b)).join(), rows.join(' | '));
      adultField.querySelector('.ss-set-link').click();
      await wait();

      const shownBefore = ui.counts[privCol.id];
      hideToggle().click();
      await wait();
      check('esconder tira também o jogo privado, com o cabeçalho certo', !visibleIds(privCol).includes(privId) && ui.headers[privCol.id] === `(${shownBefore - 1})`, ui.headers[privCol.id]);
      check('privados: a escolha não diz nada à Loja', window.__config.get('hidePrivate') === undefined);
      check('privados: o jogo continua na coleção (nada gravado)', privCol.apps.has(privId));

      // Marcar outro jogo como privado (aqui ou em outro PC): a Steam troca o conjunto inteiro.
      const markCol = byName('PLAYING');
      const markId = [...markCol.apps].find((id) => !isAdultData(id) && !privateIds.includes(id) && visibleIds(markCol).includes(id));
      const markShown = ui.counts[markCol.id];
      window.appStore.UpdatePrivateApps(new Set([...privateIds, markId]));
      await wait();
      check('marcar um jogo como privado com o filtro ligado esconde na hora, com o cabeçalho certo',
        !visibleIds(markCol).includes(markId) && ui.counts[markCol.id] === markShown - 1 && ui.headers[markCol.id] === `(${markShown - 1})`,
        `${D.apps[markId]?.name}: ${markShown} → ${ui.counts[markCol.id]} ${ui.headers[markCol.id]}`);
      check('a lista nas configurações acompanha', count() === `Ver a lista (${visibleAdultCount + 1})`, count());
      window.appStore.UpdatePrivateApps(new Set(privateIds));
      await wait();
      check('desmarcar mostra de novo, com o cabeçalho certo', visibleIds(markCol).includes(markId) && ui.headers[markCol.id] === `(${markShown})`, ui.headers[markCol.id]);

      await openDiag(m.div);
      const privDiag = diagOf(m.div, 'Jogos privados');
      check('diagnóstico: "Jogos privados" Ativo com os jogos escondidos', privDiag?.tone === 'ok' && privDiag.value === 'Ativo', JSON.stringify(privDiag));
      // A coleção do jogo privado só tem ele: com o jogo bloqueado, a Steam nem consulta Ocultos para ela,
      // então trocar só Ocultos não a redesenha.
      window.appStore.UpdatePrivateApps(new Set(privateIds.filter((id) => id !== privId)));
      await wait();
      check('desmarcar o único jogo de uma coleção a redesenha', visibleIds(privCol).includes(privId) && ui.headers[privCol.id] === `(${shownBefore})`, ui.headers[privCol.id]);
      window.appStore.UpdatePrivateApps(new Set(privateIds));
      hideToggle().click();
      await wait();
      check('mostrar de novo deixa o jogo privado à mostra, com o cabeçalho certo', visibleIds(privCol).includes(privId) && ui.headers[privCol.id] === `(${shownBefore})`, ui.headers[privCol.id]);
    }

    const colCard = fieldOf(m.div, 'Coleções de status');
    const colRow = (name) => [...(colCard?.querySelectorAll('.ss-set-row') ?? [])].find((r) => r.querySelector('.ss-set-name')?.textContent === name);
    const rowNames = () => [...(colCard?.querySelectorAll('.ss-set-name') ?? [])].map((n) => n.textContent).join('|');
    const playingRow = colRow('PLAYING');
    check('coleções de status: uma linha por coleção, num card só, com o número de jogos',
      playingRow?.dataset.on === 'true' && playingRow.dataset.status === 'playing' &&
      playingRow.querySelector('.ss-set-count')?.textContent === `(${byName('PLAYING').apps.size})` &&
      !!playingRow.querySelector('.ss-set-icon svg'), playingRow?.outerHTML.slice(0, 160));
    const namesBefore = rowNames();
    playingRow?.querySelector('[data-toggle]')?.click();
    await wait();
    check('desligar uma coleção padrão grava a exceção e não muda a ordem da lista',
      colRow('PLAYING')?.dataset.on === 'false' && rowNames() === namesBefore &&
      JSON.parse(localStorage.getItem('save-state-steam:collection-overrides') || '{}')[byName('PLAYING').id] === false);
    colRow('PLAYING')?.querySelector('[data-toggle]')?.click();
    await wait();
    check('religar volta ao padrão, sem exceção gravada',
      colRow('PLAYING')?.dataset.on === 'true' &&
      !(byName('PLAYING').id in JSON.parse(localStorage.getItem('save-state-steam:collection-overrides') || '{}')));
    const guideLink = () => [...(fieldOf(m.div, 'Coleções de status')?.querySelectorAll('.ss-set-link') ?? [])].find((b) => /status|sugestão/.test(b.textContent));
    check('sugestão de uso começa fechada quando já há status',
      guideLink()?.textContent === 'Como usar cada status' && guideLink().getAttribute('aria-expanded') === 'false' && !m.div.querySelector('.ss-guide'));
    guideLink()?.click();
    await wait();
    const guide = m.div.querySelector('.ss-guide');
    const guideNames = [...(guide?.querySelectorAll('.ss-guide-row strong') ?? [])].map((s) => s.textContent).join();
    check('sugestão de uso lista os 9 status recomendados com ícone e diz que é só uma sugestão',
      guideNames === 'PLAYING,ON HOLD,UP NEXT,BACKLOG,MAYBE,PLAYED,COMPLETED,DROPPED,IGNORED' && [...guide.querySelectorAll('.ss-guide-row')].every((r) => r.querySelector('svg')) &&
      guide.textContent.includes('Uma sugestão para começar') && guideLink()?.textContent === 'Ocultar a sugestão', guideNames);
    guideLink()?.click();
    await wait();
    check('"Ocultar a sugestão" fecha o guia', !m.div.querySelector('.ss-guide'));
    m.unmount();

    await testContextMenu(check, H);

    // Simula uma sincronização que troca membros sem passar pelos métodos interceptados.
    const playing = byName('PLAYING');
    const oldMember = firstOf('PLAYING');
    const newMember = sortedLibrary().find((id) => statusOf(id).length === 0);
    const count = playing.apps.size;
    m = mount(hs(R.Fragment, {
      children: [
        h('div', { id: 'old-member', children: h(H.RowBadge, { item: ov(oldMember) }) }),
        h('div', { id: 'new-member', children: h(H.RowBadge, { item: ov(newMember) }) }),
      ],
    }));
    const oldBadge = m.div.querySelector('#old-member .ss-badge');
    playing.m_setAddedManually.delete(oldMember);
    playing.m_setAddedManually.add(newMember);
    playing.UpdateAllApps();
    await wait(1700);
    check('sincronização com a mesma contagem atualiza os selos já montados',
      !!oldBadge && playing.apps.size === count && !m.div.querySelector('#old-member .ss-badge') &&
      m.div.querySelector('#new-member .ss-badge')?.dataset.status === 'playing');
    m.unmount();

    // 15) pausa automática: PLAYING → ON HOLD pela última vez que o jogo foi aberto (relógio simulado)
    {
      const DAY = 86400000;
      const realNow = Date.now;
      let clock = realNow();
      Date.now = () => clock;
      const secs = (ms) => Math.floor(ms / 1000);
      const statusCols = STATUS_NAMES.map(byName).filter(Boolean);
      const original = new Map();
      const touch = (id) => original.has(id) || original.set(id, statusOf(id));
      [...byName('PLAYING').apps, ...byName('ON HOLD').apps].forEach(touch);
      const free = sortedLibrary().filter((id) => statusOf(id).length === 1 && !['PLAYING', 'ON HOLD', 'DROPPED'].includes(statusOf(id)[0]));
      const [g1, g2, g3, gc] = free;
      const gh = firstOf('ON HOLD');
      [g1, g2, g3, gc].forEach(touch);
      const others = new Map(sortedLibrary().filter((id) => !original.has(id)).map((id) => [id, statusOf(id).join('+')]));
      const untouched = () => [...others].every(([id, s]) => statusOf(id).join('+') === s);

      byName('PLAYING').AddApps([ov(g1), ov(g2)]);
      await wait();
      ov(g1).rt_last_time_played = secs(clock - 40 * DAY);
      ov(g2).rt_last_time_played = secs(clock - 2 * DAY);
      ov(gh).rt_last_time_played = secs(clock - 100 * DAY);

      m = mount(settingsPanel().content);
      await wait(80);
      const holdField = () => fieldOf(m.div, 'Pausar jogos parados');
      const pickDays = async (n) => {
        const select = holdField()?.querySelector('[data-dropdown]');
        select.value = String(n);
        select.dispatchEvent(new Event('change', { bubbles: true }));
        await wait();
      };
      check('pausa automática começa desligada e não mexe em nada',
        holdField()?.querySelector('[data-dropdown]')?.value === '0' && statusOf(g1)[0] === 'PLAYING', holdField()?.textContent);

      await pickDays(30);
      check('ligada em 30 dias: jogo sem abrir há 40 dias vai para ON HOLD',
        statusOf(g1).join() === 'ON HOLD' && JSON.parse(localStorage.getItem('save-state-steam:auto-hold')).days === 30, statusOf(g1).join());
      check('jogo aberto há 2 dias continua em PLAYING e o que já estava em ON HOLD fica lá',
        statusOf(g2).join() === 'PLAYING' && statusOf(gh).join() === 'ON HOLD', `${statusOf(g2)} · ${statusOf(gh)}`);
      check('painel conta o que a pausa moveu nesta sessão', !!holdField()?.textContent.includes('Nesta sessão: 1 jogo foi para ON HOLD'), holdField()?.textContent);

      ov(g3).rt_last_time_played = secs(clock - 60 * DAY);
      byName('PLAYING').AddApps([ov(g3)]);
      await wait();
      check('jogo posto em PLAYING agora não volta para ON HOLD por causa de uma data antiga', statusOf(g3).join() === 'PLAYING', statusOf(g3).join());

      clock += 31 * DAY;
      await pickDays(60);
      check('trocar para 60 dias mantém a contagem (31 dias ainda não bastam)', statusOf(g3).join() === 'PLAYING', statusOf(g3).join());
      await pickDays(30);
      check('31 dias depois de entrar em PLAYING sem abrir, vai para ON HOLD', statusOf(g3).join() === 'ON HOLD' && statusOf(g2).join() === 'ON HOLD', `${statusOf(g3)} · ${statusOf(g2)}`);

      ov(gh).rt_last_time_played = secs(clock);
      await pickDays(60);
      check('sem "mover ao abrir", abrir um jogo em ON HOLD não muda o status', statusOf(gh).join() === 'ON HOLD', statusOf(gh).join());

      const playingCol = byName('PLAYING');
      ov(gc).rt_last_time_played = secs(clock - 300 * DAY);
      playingCol.m_setAddedManually.add(gc);
      playingCol.UpdateAllApps();
      await wait(1700);
      await pickDays(30);
      check('jogo em conflito (dois status) não é mexido pela pausa', statusOf(gc).length === 2, statusOf(gc).join('+'));
      playingCol.m_setAddedManually.delete(gc);
      playingCol.UpdateAllApps();
      await wait(1700);

      check('pausa automática nunca mexe em jogos de outros status', untouched());
      await openDiag(m.div);
      const autoDiag = diagOf(m.div, 'Pausa automática');
      check('diagnóstico mostra a pausa automática ativa', autoDiag?.tone === 'ok' && autoDiag.value === 'Ativo', JSON.stringify(autoDiag));

      await pickDays(0);
      ov(g2).rt_last_time_played = 0;
      byName('PLAYING').AddApps([ov(g2)]);
      await wait();
      ov(g2).rt_last_time_played = secs(clock - 400 * DAY);
      byName('PLAYING').AddApps([ov(g1)]);
      await wait();
      check('desligada, nada sai de PLAYING', statusOf(g1).join() === 'PLAYING' && statusOf(g2).join() === 'PLAYING' &&
        JSON.parse(localStorage.getItem('save-state-steam:auto-hold')).days === 0, `${statusOf(g1)} · ${statusOf(g2)}`);
      m.unmount();

      // Volta tudo como estava (como uma sincronização, sem passar pelos métodos interceptados).
      Date.now = realNow;
      for (const [id, names] of original) {
        ov(id).rt_last_time_played = 0;
        for (const c of statusCols) {
          if (names.includes(c.m_strName)) c.m_setAddedManually.add(id);
          else c.m_setAddedManually.delete(id);
        }
      }
      statusCols.forEach((c) => c.UpdateAllApps());
      await wait(1700);
      check('estado da biblioteca restaurado depois da pausa automática', [...original].every(([id, names]) => statusOf(id).join('+') === names.join('+')));
    }

    // 16) mover para PLAYING ao abrir: preserva COMPLETED e PLAYED (relógio simulado)
    {
      const DAY = 86400000;
      const MIN = 60000;
      const realNow = Date.now;
      let clock = realNow();
      Date.now = () => clock;
      const secs = (ms) => Math.floor(ms / 1000);
      const statusCols = STATUS_NAMES.map(byName).filter(Boolean);
      const single = (name) => sortedLibrary().find((id) => statusOf(id).join() === name);
      const [gn, gs] = sortedLibrary().filter((id) => statusOf(id).length === 0);
      const gb = single('BACKLOG');
      const gh = single('ON HOLD');
      const gt = single('IGNORED');
      const gu = single('UP NEXT');
      const gd = single('COMPLETED');
      const gPlayed = single('PLAYED');
      const gp = single('PLAYING');
      const gk = single('MAYBE');
      const opened = [gb, gh, gt, gu, gd, gPlayed, gp, gn, gs, gk];
      const original = new Map(sortedLibrary().map((id) => [id, statusOf(id)]));
      const untouched = () => [...original].every(([id, names]) => opened.includes(id) || statusOf(id).join('+') === names.join('+'));
      // gk em conflito (MAYBE e BACKLOG, como depois de uma sincronização) e gs é um programa, não um jogo
      byName('BACKLOG').m_setAddedManually.add(gk);
      byName('BACKLOG').UpdateAllApps();
      await wait(1700);
      ov(gs).app_type = 2;
      ov(gb).rt_last_time_played = secs(clock - DAY);

      m = mount(settingsPanel().content);
      await wait(80);
      const playField = () => fieldOf(m.div, 'Mover para PLAYING ao abrir');
      const playToggle = () => playField()?.querySelector('[data-toggle]');
      // Escolher o período da pausa dispara uma checagem das duas automações na hora.
      const recheck = async (days = 0) => {
        const select = fieldOf(m.div, 'Pausar jogos parados')?.querySelector('[data-dropdown]');
        select.value = String(days);
        select.dispatchEvent(new Event('change', { bubbles: true }));
        await wait();
      };
      const open = (...ids) => {
        clock += MIN;
        ids.forEach((id) => (ov(id).rt_last_time_played = secs(clock)));
      };

      check('"Mover para PLAYING ao abrir" começa desligado', playToggle()?.dataset.toggle === 'false', playField()?.textContent);
      open(gb);
      await recheck();
      check('desligado, abrir um jogo não muda o status', statusOf(gb).join() === 'BACKLOG', statusOf(gb).join());

      playToggle().click();
      await wait();
      check('ligar não move o que foi aberto antes', playToggle()?.dataset.toggle === 'true' && statusOf(gb).join() === 'BACKLOG', statusOf(gb).join());

      open(...opened);
      await recheck();
      check('abrir um jogo de UP NEXT, BACKLOG, ON HOLD, IGNORED ou sem status leva para PLAYING',
        [gu, gb, gh, gt, gn].every((id) => statusOf(id).join() === 'PLAYING'), [gu, gb, gh, gt, gn].map((id) => statusOf(id).join('+') || '-').join(' · '));
      check('COMPLETED fica, programa não ganha status e jogo em conflito não é mexido',
        statusOf(gd).join() === 'COMPLETED' && statusOf(gs).length === 0 && statusOf(gk).length === 2 && statusOf(gp).join() === 'PLAYING',
        `${statusOf(gd)} · ${statusOf(gs).join('+') || '-'} · ${statusOf(gk).join('+')}`);
      check('abrir um jogo em PLAYED mantém o status', statusOf(gPlayed).join() === 'PLAYED', statusOf(gPlayed).join());
      check('painel conta o que foi para PLAYING nesta sessão', !!playField()?.textContent.includes('Nesta sessão: 5 jogos foram para PLAYING'), playField()?.textContent);
      check('"mover ao abrir" não mexe em jogos que não foram abertos', untouched());

      byName('BACKLOG').AddApps([ov(gb)]);
      await wait();
      await recheck();
      check('tirar de PLAYING logo depois de abrir não é desfeito', statusOf(gb).join() === 'BACKLOG', statusOf(gb).join());

      await openDiag(m.div);
      const playDiag = diagOf(m.div, 'Mover ao abrir');
      check('diagnóstico mostra "mover ao abrir" ativo', playDiag?.tone === 'ok' && playDiag.value === 'Ativo', JSON.stringify(playDiag));

      await recheck(30);
      clock += 31 * DAY;
      await recheck(30);
      check('pausa de 30 dias mantém o jogo em PLAYED', statusOf(gPlayed).join() === 'PLAYED', statusOf(gPlayed).join());
      byName('PLAYING').AddApps([ov(gPlayed)]);
      await wait();
      check('jogo movido de PLAYED para PLAYING à mão começa a contagem da pausa', statusOf(gPlayed).join() === 'PLAYING', statusOf(gPlayed).join());
      clock += 31 * DAY;
      await recheck(30);
      check('pausa leva o jogo movido à mão para ON HOLD', statusOf(gPlayed).join() === 'ON HOLD', statusOf(gPlayed).join());

      playToggle().click();
      await wait();
      open(gb);
      await recheck();
      check('desligado de novo, nada se move',
        statusOf(gb).join() === 'BACKLOG' && JSON.parse(localStorage.getItem('save-state-steam:auto-play')).on === false, statusOf(gb).join());
      m.unmount();

      // Volta tudo como estava (como uma sincronização, sem passar pelos métodos interceptados).
      Date.now = realNow;
      ov(gs).app_type = 1;
      for (const [id, names] of original) {
        if (opened.includes(id)) ov(id).rt_last_time_played = 0;
        for (const c of statusCols) {
          if (names.includes(c.m_strName)) c.m_setAddedManually.add(id);
          else c.m_setAddedManually.delete(id);
        }
      }
      statusCols.forEach((c) => c.UpdateAllApps());
      await wait(1700);
      check('estado da biblioteca restaurado depois de "mover ao abrir"', [...original].every(([id, names]) => statusOf(id).join('+') === names.join('+')));
    }

    // 13) diagnóstico depois de selo, seletor e menu terem aparecido
    m = mount(settingsPanel().content);
    await wait(80);
    const diag = (label) => diagOf(m.div, label);
    check('diagnóstico abre sozinho quando algo precisa de atenção', diagToggle(m.div)?.getAttribute('aria-expanded') === 'true');
    const active = ['Coleções', 'Selo na lista', 'Seletor do jogo', 'Menu Status', 'Teclado no seletor'];
    check('diagnóstico: o que já apareceu fica Ativo', active.every((l) => diag(l)?.tone === 'ok'), active.map((l) => `${l}=${diag(l)?.value}`).join(', '));
    check('diagnóstico: filtro adulto desligado pelo usuário aparece como Desligado',
      diag('Filtro adulto')?.tone === 'off' && diag('Filtro adulto').value === 'Desligado' && diag('Filtro adulto').hint === '', JSON.stringify(diag('Filtro adulto')));
    const exclusive = diag('Exclusivo ao arrastar');
    check('diagnóstico: coleção travada deixa o exclusivo Parcial e diz como corrigir',
      exclusive?.tone === 'warn' && exclusive.hint.includes('DROPPED') && exclusive.hint.includes('Reinicie a Steam'), JSON.stringify(exclusive));
    check('diagnóstico: resumo conta o que precisa de atenção',
      diag('Diagnóstico')?.value === '1 item precisa de atenção' && diag('Diagnóstico').tone === 'warn', JSON.stringify(diag('Diagnóstico')));
    diagToggle(m.div)?.click();
    await wait();
    check('"Ocultar" recolhe as linhas e mantém o resumo', !m.div.querySelector('.ss-diag-row') && diagToggle(m.div)?.textContent === 'Detalhes' && !!diag('Diagnóstico'));

    let copied = null;
    stubClipboard(async (text) => { copied = text; });
    copyButton(m.div)?.click();
    await wait();
    check('Copiar relatório leva as versões da extensão, do Millennium e da Steam', !!copied &&
      copied.startsWith(`Save State for Steam ${window.__PLUGIN_VERSION}\n`) &&
      copied.includes(`Millennium ${ENV.millennium} (API ${ENV.api})`) &&
      copied.includes(`Steam ${ENV.steam} (${ENV.steamDate}) · ${ENV.os}`), JSON.stringify(copied));
    check('relatório lista cada integração com o detalhe técnico',
      !!copied && copied.includes('Exclusivo ao arrastar: Parcial (1 coleção travada)') && copied.includes('Coleções: Carregadas (11 coleções de status)'), JSON.stringify(copied));
    const leaked = [...Object.values(D.apps).map((a) => a.name), ...D.collections.map((c) => c.name), 'nao-deve-aparecer'].filter((n) => copied?.includes(n));
    check('relatório não leva nomes de jogos, de coleções nem do PC', !!copied && leaked.length === 0, leaked.join(', '));
    check('mensagem confirma a cópia', diagMessage(m.div).includes('Copiado.'), diagMessage(m.div));

    // A Steam pode negar a área de transferência: o relatório aparece para copiar à mão.
    stubClipboard(null);
    document.execCommand = () => false;
    copyButton(m.div)?.click();
    await wait();
    const manual = m.div.querySelector('.ss-diag-report')?.textContent;
    const withoutTime = (text) => (text ?? '').split('\n').filter((line) => !line.startsWith('Gerado em ')).join('\n');
    check('sem área de transferência, o relatório aparece para copiar à mão',
      !!manual && withoutTime(manual) === withoutTime(copied) && diagMessage(m.div).includes('Não deu para copiar'), manual?.slice(0, 80));
    restoreClipboard();
    m.unmount();

    // 14) erro dentro de uma parte da UI: o Boundary desliga só ela, e o diagnóstico mostra (por último: fica até reiniciar)
    const broken = mount(h(H.RowBadge, { item: brokenItem }));
    await wait();
    check('selo com erro some sem derrubar a página', broken.div.innerHTML === '');
    broken.unmount();
    m = mount(settingsPanel().content);
    await wait(80);
    const badgeDiag = diagOf(m.div, 'Selo na lista');
    check('diagnóstico mostra o erro no selo e o que ele significa', badgeDiag?.tone === 'error' && badgeDiag.value === 'Com erro' && badgeDiag.hint.includes('reiniciar a Steam'), JSON.stringify(badgeDiag));
    copied = null;
    stubClipboard(async (text) => { copied = text; });
    copyButton(m.div)?.click();
    await wait();
    check('relatório traz a mensagem do erro', !!copied && copied.includes('Selo na lista: Com erro (Error: falha simulada)'), JSON.stringify(copied));
    restoreClipboard();
    m.unmount();

    // 15) tamanho das capas: o seletor grava o library_display_size da Steam (0 auto, 1 P, 2 M, 3 G)
    {
      const writes = [];
      let size = 0;
      // Como o settingsStore da Steam: [valor, setter]; o valor só volta depois que a Steam grava.
      window.settingsStore = {
        GetClientSetting: (name) => name === 'library_display_size'
          ? [size, (v) => { writes.push(v); setTimeout(() => { size = v; }, 40); return Promise.resolve(); }]
          : [undefined, () => {}],
      };
      const picker = mount(h(H.CoverSizePicker, {}));
      const options = () => [...picker.div.querySelectorAll('.ss-size-option')];
      const pressed = () => options().map((b) => b.getAttribute('aria-pressed')).join();
      const heading = () => picker.div.querySelector('.ss-size-heading')?.textContent;
      check('capas: P, M e G com nome completo; no automático nenhum fica marcado e o título diz Auto',
        options().map((b) => b.textContent).join() === 'P,M,G' && options()[2].getAttribute('aria-label') === 'Capas grandes' &&
        pressed() === 'false,false,false' && picker.div.querySelector('.ss-size')?.dataset.automatic === 'true' &&
        heading() === 'Capas · Auto',
        `${options().map((b) => b.textContent).join()} ${pressed()} ${heading()}`);
      options()[2].click();
      await wait();
      check('capas: G grava 3 na Steam e fica marcado antes da resposta', writes.join() === '3' && pressed() === 'false,false,true', `${writes} ${pressed()}`);
      options()[2].click();
      await wait();
      check('capas: clicar no tamanho já escolhido não grava de novo', writes.join() === '3', String(writes));
      await wait(1200);
      check('capas: depois da resposta da Steam, G continua marcado e o título perde o Auto',
        size === 3 && pressed() === 'false,false,true' && heading() === 'Capas', `${pressed()} ${heading()}`);
      size = 1; // mudado em Configurações → Biblioteca
      await wait(1200);
      check('capas: mudança feita nas configurações da Steam aparece no seletor', pressed() === 'true,false,false', pressed());
      picker.unmount();

      window.settingsStore = {};
      const missing = mount(h(H.CoverSizePicker, {}));
      check('capas: Steam sem a configuração, o seletor não aparece', missing.div.innerHTML === '', missing.div.innerHTML);
      missing.unmount();
      m = mount(settingsPanel().content);
      await wait(80);
      await openDiag(m.div);
      const sizeDiag = diagOf(m.div, 'Tamanho das capas');
      check('diagnóstico: Steam sem a configuração deixa o tamanho das capas Indisponível',
        sizeDiag?.tone === 'error' && sizeDiag.hint.includes('não tem o tamanho das capas'), JSON.stringify(sizeDiag));
      m.unmount();
      window.settingsStore = { GetClientSetting: () => [2, () => Promise.resolve()] };
      mount(h(H.CoverSizePicker, {})).unmount();
      delete window.settingsStore;
    }

    // 16) imagens na lista de jogos: altura das linhas (patch 5), aviso de linhas mudadas (patch 8),
    //     pedido da linha (patch 1), imagem (patch 4)
    {
      const recomputed = [];
      // 'C' = linha de coleção, 'g' = linha de jogo, na ordem da lista
      const rowsOf = (spec) => [...spec].map((c, i) => ({ bIsCollection: c === 'C', rgStrNames: ['linha ' + i] }));
      const list = { visibleRows: rowsOf('CggCggg'), m_listRef: { current: null } };
      // RowHeightMeasure da Steam com o patch 5: coleção 26px, jogo pergunta à extensão
      const steamRowHeight = ({ index }) => (list.visibleRows[index].bIsCollection ? 26 : H.gameRowHeight(list, 26) ?? 26);
      // Como o List do react-virtualized: mede cada posição uma vez e guarda até alguém refazer
      const sizes = [];
      list.m_listRef.current = {
        recomputeRowHeights: (i = 0) => {
          recomputed.push(i);
          sizes.length = Math.min(sizes.length, i);
        },
      };
      const tops = () => {
        let y = 0;
        return list.visibleRows.map((_, i) => {
          if (sizes[i] === undefined) sizes[i] = steamRowHeight({ index: i });
          const top = y;
          y += sizes[i];
          return top;
        });
      };
      const expectedTops = (game) => {
        let y = 0;
        return list.visibleRows.map((row) => {
          const top = y;
          y += row.bIsCollection ? 26 : game;
          return top;
        });
      };
      check('ícones (padrão): linha de jogo com a altura da Steam e sem imagem',
        H.gameRowHeight(list, 26) === 26 && H.rowArt() === false && localStorage.getItem('save-state-steam:row-art') === null);
      m = mount(settingsPanel().content);
      await wait(80);
      const select = () => fieldOf(m.div, 'Imagens na lista de jogos')?.querySelector('select');
      const labels = () => [...(select()?.options ?? [])].map((o) => o.textContent).join();
      const choose = async (value) => {
        const el = select();
        el.value = value;
        el.dispatchEvent(new Event('change', { bubbles: true }));
        await wait();
      };
      check('painel tem a escolha Ícones, Banners e Capas, em Ícones', labels() === 'Ícones,Banners,Capas' && select()?.value === 'icon', labels());
      await choose('banner');
      check('sem o aviso de linhas mudadas (patch 8), a lista fica com a altura e os ícones da Steam',
        H.gameRowHeight(list, 26) === 26 && H.rowArt() === false && localStorage.getItem('save-state-steam:row-art') === '"banner"',
        `h=${H.gameRowHeight(list, 26)} art=${H.rowArt()}`);
      await wait(); // o diagnóstico redesenha num lote, depois das marcações
      await openDiag(m.div);
      const noSyncDiag = diagOf(m.div, 'Imagens na lista');
      check('diagnóstico: sem o aviso de linhas mudadas, imagens Indisponíveis com o motivo',
        noSyncDiag?.tone === 'error' && noSyncDiag.hint.includes('linhas da lista mudam'), JSON.stringify(noSyncDiag));

      recomputed.length = 0;
      H.gameRowsChanged(list); // a Steam monta a lista e avisa
      check('banners: linhas de 40px, a lista refaz as alturas desde o começo e a escolha fica guardada',
        recomputed.join() === '0' && H.gameRowHeight(list, 26) === 40 && H.rowArt() === 'banner' && select()?.value === 'banner',
        `recompute=${recomputed} h=${H.gameRowHeight(list, 26)}`);
      check('a imagem do banner ganha a classe do plugin', H.rowArtClass('GameIcon', 'banner') === 'GameIcon ss-row-art');
      await wait();
      const artDiag = diagOf(m.div, 'Imagens na lista');
      check('diagnóstico: imagens Ativas quando altura, aviso, linha e imagem funcionaram', artDiag?.tone === 'ok', JSON.stringify(artDiag));

      // Regressão: a mesma quantidade de linhas em outra ordem (ON HOLD aberta, Warframe e Tempest Rising)
      const same = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);
      check('banners: cada linha começa onde a de cima termina', same(tops(), expectedTops(40)), tops().join());
      list.visibleRows = rowsOf('CgggCgg');
      const stale = tops();
      check('a lista falsa repete o bug: sem refazer, as alturas velhas põem uma linha por cima da outra',
        !same(stale, expectedTops(40)), stale.join());
      recomputed.length = 0;
      H.gameRowsChanged(list);
      check('linhas em outra ordem: refaz as alturas a partir da primeira que mudou de tipo, sem sobreposição',
        recomputed.join() === '3' && same(tops(), expectedTops(40)), `recompute=${recomputed} tops=${tops()}`);
      list.visibleRows = rowsOf('CgggCC'); // fecha a segunda coleção, aparece a terceira
      recomputed.length = 0;
      H.gameRowsChanged(list);
      check('coleção fechada: refaz a partir da linha que mudou, sem sobreposição',
        recomputed.join() === '5' && same(tops(), expectedTops(40)), `recompute=${recomputed} tops=${tops()}`);
      list.visibleRows = rowsOf('CgggCC');
      recomputed.length = 0;
      H.gameRowsChanged(list);
      check('mesmos tipos de linha (só nomes ou jogos trocados): nada a refazer', recomputed.length === 0, String(recomputed));

      recomputed.length = 0;
      await choose('cover');
      check('capas: linhas de 46px, a linha pede a capa em pé e a lista refaz as alturas',
        recomputed.join() === '0' && H.gameRowHeight(list, 26) === 46 && H.rowArt() === 'cover' && same(tops(), expectedTops(46)) &&
        localStorage.getItem('save-state-steam:row-art') === '"cover"' && select()?.value === 'cover' &&
        H.rowArtClass('GameIcon', 'cover') === 'GameIcon ss-row-art ss-row-art-cover',
        `recompute=${recomputed} h=${H.gameRowHeight(list, 26)}`);

      // A regra da Steam fixa o ícone em 20×20 (2 classes); banner e capa usam proporção por padding-top.
      const steamCss = document.createElement('style');
      steamCss.textContent = '.x-row .x-icon{height:20px;width:20px;margin-inline-end:5px;border-radius:2px}' +
        '.x-asset{display:inline-block;position:relative}.x-asset.x-landscape{padding-top:46.7391304348%}' +
        '.x-asset.x-portrait{padding-top:150%}' +
        '.x-landscape .x-img,.x-portrait .x-img{position:absolute;inset:0;width:100%;height:100%;object-fit:cover}';
      document.head.appendChild(steamCss);
      const measure = (kind, shape) => {
        const row = mount(h('div', {
          className: 'x-row',
          children: h('div', {
            style: { display: 'flex', alignItems: 'center', padding: '2px 4px' },
            children: [
              h('div', { key: 'a', className: 'x-asset ' + shape + ' ' + H.rowArtClass('x-icon', kind), children: h('img', { className: 'x-img', alt: '' }) }),
              h('span', { key: 'n', children: 'Nome do jogo' }),
            ],
          }),
        }));
        const art = row.div.querySelector('.ss-row-art').getBoundingClientRect();
        const line = row.div.firstChild.getBoundingClientRect();
        row.unmount();
        return { w: art.width, h: art.height, line: line.height };
      };
      const banner = measure('banner', 'x-landscape');
      const cover = measure('cover', 'x-portrait');
      steamCss.remove();
      check('banner ganha da regra 20×20 da Steam: 77×36, numa linha de 40px', banner.w === 77 && banner.h === 36 && banner.line === 40,
        `${banner.w}×${banner.h} linha ${banner.line}`);
      check('capa ganha da regra 20×20 e da proporção da Steam: 28×42, numa linha de 46px', cover.w === 28 && cover.h === 42 && cover.line === 46,
        `${cover.w}×${cover.h} linha ${cover.line}`);

      recomputed.length = 0;
      await choose('icon');
      check('voltar para Ícones devolve a altura da Steam e refaz as alturas',
        recomputed.join() === '0' && H.gameRowHeight(list, 26) === 26 && H.rowArt() === false && same(tops(), expectedTops(26)) &&
        diagOf(m.div, 'Imagens na lista')?.tone === 'off', String(recomputed));
      list.visibleRows = rowsOf('CgCggg');
      recomputed.length = 0;
      H.gameRowsChanged(list);
      check('em Ícones todas as linhas têm 26px, como na Steam: nada a refazer', recomputed.length === 0, String(recomputed));
      list.m_listRef.current = null; // biblioteca fechada
      await choose('cover');
      list.visibleRows = rowsOf('Cg');
      H.gameRowsChanged(list);
      await choose('icon');
      check('lista fechada não quebra a troca nem o aviso e não é refeita', recomputed.length === 0, String(recomputed));
      m.unmount();
    }

    // 17) botão de pânico no topo da lista de jogos (patch 7): esconde os jogos adultos na hora
    {
      const adultish = (o) => (o.content_descriptors || []).some((d) => d === 3 || d === 4);
      const adultApp = window.appStore.allApps.find(adultish);
      const plainApp = window.appStore.allApps.find((o) => !(o.content_descriptors || []).length);
      const navigated = [];
      const pushed = [];
      const prevNav = window.MILLENNIUM_API.Navigation;
      window.MILLENNIUM_API.Navigation = { Navigate: (path) => navigated.push(path) };
      window.MainWindowBrowserManager = {
        m_lastLocation: { pathname: '/library/app/' + plainApp.appid },
        m_history: { push: (path) => pushed.push(path) },
      };
      const wentTo = () => [...navigated, ...pushed].join();
      check('pânico: começa com os jogos adultos à mostra', localStorage.getItem('save-state-steam:hide-adult') !== 'true' && !ov(adultApp.appid).BIsAppBlocked());
      check('loja: ao iniciar, a configuração do plugin recebe o filtro desligado', window.__config.get('hideAdult') === false,
        String(window.__config.get('hideAdult')));

      let panic = mount(h(H.PanicButton, {}));
      const button = () => panic.div.querySelector('.ss-panic');
      check('pânico: o olho riscado aparece, com nome para leitores de tela',
        !!button()?.querySelector('svg') && button()?.getAttribute('aria-label') === 'Esconder agora', panic.div.innerHTML.slice(0, 120));
      button().click();
      await wait();
      check('pânico: um clique esconde os jogos adultos e guarda a escolha',
        ov(adultApp.appid).BIsAppBlocked() === true && localStorage.getItem('save-state-steam:hide-adult') === 'true');
      check('pânico: a loja recebe o filtro ligado pela configuração do plugin', window.__config.get('hideAdult') === true);
      check('pânico: fora da página de um jogo adulto, a página fica onde está', wentTo() === '', wentTo());
      check('pânico: com os jogos escondidos o botão some', !button(), panic.div.innerHTML);

      m = mount(settingsPanel().content);
      await wait(80);
      const adultToggle = () => fieldOf(m.div, 'Esconder jogos privados')?.querySelector('[data-toggle]');
      check('pânico: nas configurações, "Esconder jogos privados" aparece ligado', adultToggle()?.dataset.toggle === 'true');
      adultToggle().click();
      await wait();
      check('pânico: desligar nas configurações mostra os jogos, grava a escolha e traz o botão de volta',
        !ov(adultApp.appid).BIsAppBlocked() && !!button() && localStorage.getItem('save-state-steam:hide-adult') === 'false' &&
        window.__config.get('hideAdult') === false,
        panic.div.innerHTML.slice(0, 80));

      window.MainWindowBrowserManager.m_lastLocation.pathname = '/library/app/' + adultApp.appid;
      button().click();
      await wait();
      check('pânico: na página de um jogo adulto, volta para a Página inicial', wentTo() === '/library/home', wentTo());
      await openDiag(m.div);
      const panicDiag = diagOf(m.div, 'Botão de pânico');
      check('diagnóstico: botão de pânico Ativo', panicDiag?.tone === 'ok', JSON.stringify(panicDiag));

      adultToggle().click(); // mostra de novo para as próximas telas
      await wait();
      m.unmount();
      panic.unmount();
      window.MILLENNIUM_API.Navigation = prevNav;
      delete window.MainWindowBrowserManager;
    }

    // 17b) Ctrl+Shift+A mostra os jogos adultos de novo: pela tecla na Biblioteca e pela Loja (configuração do plugin)
    {
      const adultApp = window.appStore.allApps.find((o) => (o.content_descriptors || []).some((d) => d === 3 || d === 4));
      const press = (init = {}) => {
        const e = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ctrlKey: true, shiftKey: true, key: 'A', code: 'KeyA', ...init });
        document.body.dispatchEvent(e);
        return e;
      };
      const hidden = () => ov(adultApp.appid).BIsAppBlocked() === true;
      const shown = () => !hidden() && localStorage.getItem('save-state-steam:hide-adult') === 'false' && window.__config.get('hideAdult') === false;
      const panic = mount(h(H.PanicButton, {}));
      const button = () => panic.div.querySelector('.ss-panic');
      const hideByPanic = async () => {
        button().click();
        await wait();
      };

      let e = press();
      await wait();
      check('atalho: com os jogos à mostra, Ctrl+Shift+A não esconde nada e deixa a tecla passar', shown() && !e.defaultPrevented);
      await hideByPanic();
      e = press({ altKey: true }); // AltGr nos teclados ABNT
      await wait();
      check('atalho: Ctrl+Alt+Shift+A (AltGr) não mostra', hidden() && !e.defaultPrevented);
      e = press({ key: 'Q' }); // AZERTY: a tecla na posição do A tem Q escrito
      await wait();
      check('atalho: vale a letra escrita na tecla, não a posição', hidden() && !e.defaultPrevented);
      e = press();
      await wait();
      check('atalho: Ctrl+Shift+A mostra os jogos, grava a escolha e avisa a Loja', shown() && e.defaultPrevented);
      check('atalho: com os jogos à mostra, o botão de pânico volta', !!button());
      await hideByPanic();
      e = press({ key: 'Ф' }); // teclado russo: sem letra latina, vale a posição
      await wait();
      check('atalho: em teclado sem letras latinas vale a posição da tecla', shown() && e.defaultPrevented);

      await hideByPanic();
      await window.__config.set('hideAdult', false); // como a página da Loja grava ao apertar o atalho
      await wait();
      check('atalho na Loja: a Biblioteca mostra os jogos, grava a escolha e traz o botão de volta', shown() && !!button());

      const until = async (cond, ms = 4500) => {
        for (const end = Date.now() + ms; !cond() && Date.now() < end; ) await wait(50);
        return cond();
      };
      await hideByPanic();
      window.__config.setSilently('hideAdult', false);
      check('atalho na Loja sem o aviso chegar: a Biblioteca relê a configuração e mostra em poucos segundos',
        await until(shown) && !!button());

      m = mount(settingsPanel().content);
      await wait(80);
      const adultToggle = () => fieldOf(m.div, 'Esconder jogos privados')?.querySelector('[data-toggle]');
      await hideByPanic();
      const timing = window.__config.timing;
      timing.delay = 600;
      const readsBefore = timing.hideReads;
      await until(() => timing.hideReads > readsBefore); // uma leitura começou e ainda vai trazer "esconder"
      adultToggle().click(); // enquanto isso, o usuário mostra pelas configurações
      await wait(800);
      timing.delay = 0;
      check('uma leitura antiga da configuração não esconde de novo o que o usuário acabou de mostrar',
        timing.hideReads > readsBefore && shown(), String(timing.hideReads - readsBefore));

      await openDiag(m.div);
      const hotkeyDiag = diagOf(m.div, 'Atalho Ctrl+Shift+A');
      check('diagnóstico: atalho Ativo', hotkeyDiag?.tone === 'ok', JSON.stringify(hotkeyDiag));
      check('a descrição do filtro ensina o atalho',
        /aperte Ctrl\+Shift\+A\./.test(fieldOf(m.div, 'Esconder jogos privados')?.textContent ?? ''));
      m.unmount();
      panic.unmount();
    }

    // 17c) "Esconder ao abrir a Steam": card próprio, gravado neste PC e na configuração do plugin para o backend
    {
      const adultApp = window.appStore.allApps.find((o) => (o.content_descriptors || []).some((d) => d === 3 || d === 4));
      m = mount(settingsPanel().content);
      await wait(80);
      await openDiag(m.div);
      const startToggle = () => fieldOf(m.div, 'Esconder ao abrir a Steam')?.querySelector('[data-toggle]');
      const startDiag = () => diagOf(m.div, 'Esconder ao abrir');
      check('ao abrir a Steam: começa desligado, e o backend recebe "desligado"',
        startToggle()?.dataset.toggle === 'false' && window.__config.get('hideOnStart') === false && startDiag()?.tone === 'off',
        JSON.stringify(startDiag()));
      const blockedBefore = ov(adultApp.appid).BIsAppBlocked();
      startToggle().click();
      await wait();
      check('ao abrir a Steam: ligar grava a escolha neste PC e na configuração do plugin',
        startToggle()?.dataset.toggle === 'true' && localStorage.getItem('save-state-steam:hide-on-start') === 'true' &&
        window.__config.get('hideOnStart') === true);
      check('ao abrir a Steam: ligar não esconde nada agora', ov(adultApp.appid).BIsAppBlocked() === blockedBefore);
      check('diagnóstico: ligado nesta sessão, avisa que vale na próxima vez que a Steam abrir',
        startDiag()?.tone === 'waiting' && /próxima vez que a Steam abrir/.test(startDiag()?.hint ?? ''), JSON.stringify(startDiag()));
      startToggle().click();
      await wait();
      check('ao abrir a Steam: desligar grava "desligado" nos dois lugares',
        startToggle()?.dataset.toggle === 'false' && localStorage.getItem('save-state-steam:hide-on-start') === 'false' &&
        window.__config.get('hideOnStart') === false && startDiag()?.tone === 'off');
      m.unmount();
    }

    // 18) loja: as páginas da loja (webkit) contam como foi pela configuração do plugin
    {
      m = mount(settingsPanel().content);
      await wait(80);
      await openDiag(m.div);
      const st = () => diagOf(m.div, 'Filtro na Loja');
      const adultToggle = () => fieldOf(m.div, 'Esconder jogos privados')?.querySelector('[data-toggle]');
      check('loja: Desligado com o filtro desligado', st()?.tone === 'off', JSON.stringify(st()));
      check('a descrição do filtro fala da Loja e da página de um jogo adulto',
        /da Biblioteca e dos avisos de promoção no sino os jogos adultos.*na Loja, só os adultos/.test(fieldOf(m.div, 'Esconder jogos privados')?.textContent ?? ''));
      adultToggle().click();
      await wait();
      check('loja: filtro ligado e loja ainda não aberta, Aguardando com a dica',
        st()?.tone === 'waiting' && st().hint.includes('Abra a Loja'), JSON.stringify(st()));
      const report = async (status) => {
        await window.__config.set('storeStatus', status);
        await wait();
      };
      await report({ at: Date.now(), games: 12, lookup: 'ok' });
      check('loja: Ativo quando a página achou jogos e a loja respondeu', st()?.tone === 'ok', JSON.stringify(st()));
      await report({ at: Date.now(), games: 12, lookup: 'failed' });
      check('loja: Parcial quando a loja não respondeu quais jogos são adultos',
        st()?.tone === 'warn' && st().hint.includes('não respondeu'), JSON.stringify(st()));
      await report('não é um estado');
      check('loja: um valor estranho na configuração volta para Aguardando', st()?.tone === 'waiting', JSON.stringify(st()));
      adultToggle().click();
      await wait();
      check('loja: desligar o filtro volta para Desligado e avisa a loja',
        st()?.tone === 'off' && window.__config.get('hideAdult') === false, JSON.stringify(st()));
      m.unmount();
    }

    // 19) menu do sino: o filtro recebe os grupos da Steam antes de criar as linhas.
    {
      const card = (name, appid, type = 8, appids = [appid]) => ({
        name, notifications: [{ data: { type, item: { body_data: JSON.stringify({ appid, appids }) } } }],
      });
      const groups = Object.freeze([
        card('Velvet Arcade', '990001'),
        card('Moonlit Theater', 990002, 8, [990002, 990006]),
        card('Morning Harbor', 990003, 8, [990003, 990001]),
        card('Orbit Workshop', 990004),
        card('Foggy Station', 990005),
        card('Trade offer', 990001, 9),
      ]);
      const descriptors = new Map([[990001, [3]], [990002, [4]], [990003, [1]]]);
      const requests = new Map();
      window.StoreItemCache = {
        GetApp: (id) => descriptors.has(id) ? { GetContentDescriptorIDs: () => descriptors.get(id) } : undefined,
        QueueAppRequest: (id) => new Promise((resolve) => requests.set(id, resolve)),
      };
      const SteamMenu = ({ ssGroups, onVisibleCallback }) => h('div', {
        'data-popup-props': !!onVisibleCallback,
        children: ssGroups.map((group) => h('article', { children: group.name }, group.name)),
      });
      const menu = mount(h(H.NotificationMenu, { ssMenu: SteamMenu, ssGroups: groups, onVisibleCallback: {} }));
      const cards = () => [...menu.div.querySelectorAll('article')].map((el) => el.textContent).join('|');
      const original = cards();
      m = mount(settingsPanel().content);
      await openDiag(m.div);
      const toggle = () => fieldOf(m.div, 'Esconder jogos privados').querySelector('[data-toggle]');
      check('sino: com o filtro desligado, a Steam recebe todos os avisos e as props do menu',
        original === groups.map((g) => g.name).join('|') && menu.div.querySelector('[data-popup-props]').dataset.popupProps === 'true');
      toggle().click();
      await wait();
      check('sino: esconde os cartões adultos e pendentes, mesmo fora da Biblioteca',
        cards() === 'Morning Harbor|Trade offer' && !ov(990001) && !ov(990002), cards());
      check('sino: a cache da Steam recebe apenas os appids ainda sem descritores',
        [...requests.keys()].join(',') === '990004,990005');
      descriptors.set(990004, []);
      requests.get(990004)?.();
      requests.get(990005)?.();
      await wait();
      check('sino: promoções confirmadas voltam sem reabrir o menu, e o aviso desconhecido continua oculto',
        cards() === 'Morning Harbor|Orbit Workshop|Trade offer', cards());
      check('sino: o diagnóstico registra promoções sem informação de conteúdo',
        diagOf(m.div, 'Filtro no sino')?.tone === 'warn', JSON.stringify(diagOf(m.div, 'Filtro no sino')));
      toggle().click();
      await wait();
      check('sino: desligar restaura a ordem e todos os cartões no menu aberto', cards() === original, cards());
      menu.unmount();
      m.unmount();
      delete window.StoreItemCache;
    }

    // 20) exportar a lista de jogos: o CSV para mandar a uma IA, gravado pelo backend (simulado)
    {
      const backend = window.__backend;
      const id = 900003; // tem horas, lançamento, nota e "instalado" na fixture
      const before = { name: ov(id).display_name, last: ov(id).rt_last_time_played };
      ov(id).display_name = '=Echo, the "Black" Water';
      ov(id).rt_last_time_played = Math.floor(new Date(2026, 10, 30, 23, 30).getTime() / 1000);
      backend.mode = 'ok';
      backend.saved.length = 0;
      window.__openedFolders.length = 0;

      m = mount(settingsPanel().content);
      await openDiag(m.div);
      const field = () => fieldOf(m.div, 'Exportar lista de jogos');
      const message = () => field()?.querySelector('[role="status"]')?.textContent ?? '';
      const link = (label) => [...(field()?.querySelectorAll('.ss-set-link') ?? [])].find((b) => b.textContent === label);
      const save = async () => {
        field()?.querySelector('[data-dialog-button]')?.click();
        await wait();
      };
      check('exportar: o card diz para que serve e o que fica de fora',
        /Envie para uma IA/.test(message()) && message().endsWith('Jogos ocultos ficam de fora.'), message());
      check('exportar: antes de usar, o diagnóstico mostra Não usado',
        diagOf(m.div, 'Exportar CSV')?.tone === 'off' && diagOf(m.div, 'Exportar CSV').value === 'Não usado', JSON.stringify(diagOf(m.div, 'Exportar CSV')));

      await save();
      const csv = backend.saved[0] ?? '';
      const rows = parseCsv(csv.replace(/^\uFEFF/, ''));
      const header = rows[0] ?? [];
      const col = (row, name) => row?.[header.indexOf(name)];
      const rowOf = (appid) => rows.find((r) => col(r, 'appid') === String(appid));
      check('exportar: UTF-8 com BOM, linhas CRLF e só as colunas que têm dados',
        csv.startsWith('\uFEFFname,') && csv.endsWith('\r\n') && !/[^\r]\n/.test(csv) &&
        header.join() === 'name,status,my_score,hours_played,last_played,collections,release_date,installed,metacritic,appid', header.join());
      const r = rowOf(id);
      check('exportar: nome com vírgula, aspas e = vira texto; status, horas, datas, instalado e nota',
        !!r && col(r, 'name') === `'=Echo, the "Black" Water` && col(r, 'status') === statusOf(id).join(' + ') &&
        col(r, 'hours_played') === '12.6' && col(r, 'last_played') === '2026-11-30' && col(r, 'release_date') === '2021-03-09' &&
        col(r, 'installed') === 'yes' && col(r, 'metacritic') === '84' && col(r, 'my_score') === '77', JSON.stringify(r));
      check('exportar: jogo nunca aberto fica sem data, e campos que a Steam não deu ficam vazios',
        col(rowOf(900005), 'hours_played') === '0' && col(rowOf(900005), 'last_played') === '' &&
        col(rowOf(900005), 'installed') === 'no' && col(rowOf(900001), 'hours_played') === '' && col(rowOf(900001), 'metacritic') === '',
        JSON.stringify([rowOf(900005), rowOf(900001)]));
      check('exportar: Favoritos aparece nas coleções do jogo',
        (col(rowOf(900014), 'collections') ?? '').split('; ').includes('Favoritos'), JSON.stringify(rowOf(900014)));
      const hiddenCol = byName('Ocultos');
      const expected = window.appStore.allApps.filter((o) =>
        (o.app_type === 1 || statusOf(o.appid).length) && o.visible_in_game_list && !hiddenCol.apps.has(o.appid) && !o.BIsAppBlocked());
      check('exportar: uma linha por jogo visível na Biblioteca, sem os ocultos',
        rows.length - 1 === expected.length && !rowOf(900015), `${rows.length - 1} de ${expected.length}`);
      const order = ['PLAYING', 'ON HOLD', 'UP NEXT', 'BACKLOG', 'MAYBE', 'TO REPLAY', 'PLAYED', 'COMPLETED', 'RETIRED', 'DROPPED', 'IGNORED'];
      const ranks = rows.slice(1).map((row) => {
        const s = col(row, 'status');
        return s ? Math.min(...s.split(' + ').map((n) => order.indexOf(n))) : order.length;
      });
      check('exportar: na ordem do menu Status, com os jogos sem status no fim',
        ranks.every((x, i) => i === 0 || ranks[i - 1] <= x) && ranks.at(-1) === order.length, ranks.join());
      check('exportar: a mensagem diz quantos jogos foram salvos, onde e o nome do arquivo',
        message() === `${expected.length} jogos salvos em Downloads:` &&
        field()?.querySelector('.ss-export-file')?.textContent === 'save-state-games-2026-12-13.csv', message());
      link('Abrir a pasta')?.click();
      check('exportar: Abrir a pasta pede à Steam a pasta do arquivo',
        window.__openedFolders.join() === 'C:\\Users\\Player\\Downloads', window.__openedFolders.join());
      check('exportar: o diagnóstico mostra Ativo depois de gravar', diagOf(m.div, 'Exportar CSV')?.tone === 'ok',
        JSON.stringify(diagOf(m.div, 'Exportar CSV')));

      // O backend não gravou: a mesma lista pode ir pela área de transferência.
      backend.mode = 'empty';
      await save();
      check('exportar: se o arquivo não for salvo, a mensagem diz e oferece copiar',
        message().startsWith('Não deu para salvar o arquivo.') && !!link('Copiar a lista') && !field()?.querySelector('.ss-export-file'), message());
      const failed = diagOf(m.div, 'Exportar CSV');
      check('exportar: o diagnóstico mostra o erro e aponta Copiar a lista',
        failed?.tone === 'error' && failed.value === 'Com erro' && failed.hint.includes('Copiar a lista'), JSON.stringify(failed));
      let copied = null;
      stubClipboard(async (text) => { copied = text; });
      link('Copiar a lista')?.click();
      await wait();
      check('exportar: Copiar a lista leva o mesmo CSV', copied === csv && message() === 'Lista copiada. Cole na conversa com a IA.',
        `${message()} ${String(copied).slice(0, 40)}`);

      // Erro no Lua: o Millennium rejeita a promessa. O relatório leva um código, sem o caminho.
      backend.mode = 'reject';
      await save();
      copied = null;
      copyButton(m.div)?.click();
      await wait();
      check('exportar: com erro no backend, o relatório leva só o código, sem caminho nem nomes',
        message().startsWith('Não deu para salvar o arquivo.') && !!copied && copied.includes('Exportar CSV: Com erro (backend-error)') &&
        !/Player|Downloads|save-state-games|Black/.test(copied), JSON.stringify(copied));
      restoreClipboard();
      m.unmount();

      // Com o filtro ligado, os jogos adultos também ficam de fora.
      backend.mode = 'ok';
      m = mount(settingsPanel().content);
      await wait(80);
      fieldOf(m.div, 'Esconder jogos privados')?.querySelector('[data-toggle]')?.click();
      await wait();
      check('exportar: com o filtro adulto ligado, o card avisa que os adultos ficam de fora',
        message().endsWith('Jogos ocultos, adultos e privados ficam de fora.'), message());
      await save();
      const adultRows = parseCsv((backend.saved.at(-1) ?? '').replace(/^\uFEFF/, ''));
      const adultAppid = (row) => row[adultRows[0].indexOf('appid')];
      const adultIds = Object.keys(D.apps).map(Number).filter((a) => (D.apps[a].cd || []).some((d) => d === 3 || d === 4));
      check('exportar: com o filtro adulto ligado, os jogos adultos ficam fora do arquivo',
        backend.saved.length === 2 && adultIds.length > 0 && !adultRows.some((row) => adultIds.includes(Number(adultAppid(row)))) &&
        adultRows.some((row) => adultAppid(row) === '900007'), adultIds.join());
      fieldOf(m.div, 'Esconder jogos privados')?.querySelector('[data-toggle]')?.click();
      await wait();
      m.unmount();
      ov(id).display_name = before.name;
      ov(id).rt_last_time_played = before.last;
    }

    // 21) nota de 0 a 100: chip ao lado do status, gravada no arquivo do backend, no selo e no CSV
    {
      const backend = window.__backend;
      const scored = 900003; // começa com 77 no arquivo (SCORES_AT_START)
      const fileScores = () => {
        try {
          return JSON.parse(backend.scoresFile).scores ?? {};
        } catch {
          return null;
        }
      };
      const typeInto = (input, value) => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, value);
        input.dispatchEvent(new Event('input', { bubbles: true }));
      };
      const press = (k) => (document.activeElement || document.body).dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true }));
      const pop = () => document.querySelector('.ss-score-pop');
      const input = () => pop()?.querySelector('.ss-sp-input');
      const slider = () => pop()?.querySelector('input[type="range"]');
      const msg = () => pop()?.querySelector('.ss-sp-status')?.textContent ?? '';
      const preset = (n) => [...(pop()?.querySelectorAll('.ss-sp-presets button') ?? [])].find((b) => b.textContent === String(n));
      const removeBtn = () => pop()?.querySelector('.ss-sp-clear');
      const only = (name) => sortedLibrary().find((id) => id !== scored && statusOf(id).join() === name);

      check('nota: o arquivo do backend é lido uma vez ao abrir a Steam', backend.scoreReads === 1, String(backend.scoreReads));
      m = mount(h(H.StatusPicker, { overview: { appid: scored } }));
      await wait();
      let chip = m.div.querySelector('.ss-score');
      check('nota: o chip mostra a nota do arquivo, com o anel', chip?.dataset.rated === 'true' && chip.textContent === '77' &&
        !!chip.querySelector('.ss-gauge-arc') && chip.getAttribute('aria-label') === 'Nota: 77 de 100', chip?.outerHTML.slice(0, 240));
      m.unmount();

      for (const name of ['UP NEXT', 'BACKLOG', 'IGNORED']) {
        const id = only(name);
        m = mount(h(H.StatusPicker, { overview: { appid: id } }));
        await wait();
        chip = m.div.querySelector('.ss-score');
        check(`nota: sem nota e em ${name}, o chip diz "Nota" com o anel tracejado, sem convite`,
          !!id && chip?.dataset.rated === 'false' && !chip.dataset.prompt && chip.textContent === 'Nota' && !chip.querySelector('.ss-gauge-arc'),
          `${id} ${chip?.outerHTML.slice(0, 200)}`);
        m.unmount();
      }

      const done = only('COMPLETED');
      m = mount(h(H.StatusPicker, { overview: { appid: done } }));
      await wait();
      chip = () => m.div.querySelector('.ss-score');
      check('nota: jogo COMPLETED sem nota convida com "Dar nota"', chip()?.dataset.prompt === 'true' && chip().textContent === 'Dar nota', `${done} ${chip()?.outerHTML.slice(0, 200)}`);
      check('nota: o convite nunca abre a janelinha sozinho', !pop());

      chip().click();
      await wait(120);
      check('nota: abre a janelinha (portal no body) com o campo vazio e focado',
        !!pop() && pop().parentElement === document.body && pop().getAttribute('role') === 'dialog' && document.activeElement === input() && input().value === '');
      check('nota: avisa que ainda não tem nota; Remover nota desligado', msg() === 'Sem nota ainda' && removeBtn()?.disabled === true, msg());
      check('nota: simulador da Steam pausado com a janelinha aberta', (window.__kb.kbPaused.get(window) ?? 0) === 1);
      const popBox = pop().getBoundingClientRect();
      const chipBox = chip().getBoundingClientRect();
      check('nota: a janelinha abre logo abaixo do chip, alinhada pela direita',
        Math.abs(popBox.top - chipBox.bottom - 6) < 1 && Math.abs(popBox.right - chipBox.right) < 1, `${popBox.top},${popBox.right} vs ${chipBox.bottom},${chipBox.right}`);

      const writes0 = backend.scoreWrites;
      typeInto(input(), '150');
      await wait(500);
      check('nota: acima de 100 marca o campo, avisa e não grava',
        input().getAttribute('aria-invalid') === 'true' && msg() === 'Máximo: 100' && backend.scoreWrites === writes0, `${msg()} ${backend.scoreWrites}`);
      typeInto(input(), '8a5');
      check('nota: o campo só aceita dígitos', input().value === '85', input().value);
      await wait(500);
      check('nota: 400 ms depois de digitar, grava no arquivo e mostra Salva',
        fileScores()?.[done]?.score === 85 && msg() === 'Nota salva' && chip().textContent === '85', `${backend.scoresFile.slice(0, 160)} ${msg()}`);
      check('nota: o arquivo guarda quando a nota mudou e mantém as outras notas',
        fileScores()[done].at > 1765000000 && fileScores()[scored]?.score === 77 && JSON.parse(backend.scoresFile).version === 1, backend.scoresFile.slice(0, 200));

      preset(90).click();
      await wait(50);
      check('nota: nota pronta grava na hora e fica marcada',
        fileScores()?.[done]?.score === 90 && preset(90).getAttribute('aria-pressed') === 'true' && input().value === '90', input().value);
      slider().focus();
      press('ArrowLeft');
      await wait(20);
      check('nota: seta no controle deslizante muda o número (mesmo com a Steam engolindo as setas)', input().value === '89', input().value);
      await wait(500);
      check('nota: e grava quando para de mexer', fileScores()?.[done]?.score === 89, backend.scoresFile.slice(0, 160));

      input().focus();
      typeInto(input(), '');
      const writes1 = backend.scoreWrites;
      preset(50).focus();
      await wait(50);
      check('nota: campo vazio ao sair volta para a nota salva, sem gravar',
        input().value === '89' && fileScores()?.[done]?.score === 89 && backend.scoreWrites === writes1, `${input().value} ${backend.scoreWrites - writes1}`);

      input().focus();
      typeInto(input(), '0');
      press('Enter');
      await wait(50);
      check('nota: Enter grava e fecha, com o foco de volta no chip',
        !pop() && document.activeElement === chip() && fileScores()?.[done]?.score === 0, backend.scoresFile.slice(0, 160));
      check('nota: 0 é uma nota: o chip mostra 0', chip().dataset.rated === 'true' && chip().textContent === '0', chip().outerHTML.slice(0, 200));
      check('nota: simulador da Steam volta ao normal depois de fechar', !window.__kb.kbPaused.has(window));

      chip().click();
      await wait(120);
      press('Escape');
      await wait();
      check('nota: Esc fecha, com o foco de volta no chip', !pop() && document.activeElement === chip());
      chip().click();
      await wait(120);
      document.body.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
      await wait();
      check('nota: clique fora fecha', !pop());

      m.div.querySelector('.ss-chip:not(.ss-score)').click();
      await wait();
      [...document.querySelectorAll('.ss-menu-item')].find((b) => b.textContent.includes('PLAYING')).click();
      await wait();
      check('nota: trocar o status mantém a nota', statusOf(done).join() === 'PLAYING' && chip().textContent === '0' && fileScores()?.[done]?.score === 0,
        `${statusOf(done).join()} ${chip().textContent}`);
      const badge = mount(h(H.RowBadge, { item: { appid: done } }));
      await wait();
      check('nota: a dica do selo na lista mostra a nota', badge.div.querySelector('.ss-badge')?.title === 'PLAYING · Nota 0', badge.div.querySelector('.ss-badge')?.title);
      badge.unmount();

      chip().click();
      await wait(120);
      removeBtn().click();
      await wait(50);
      check('nota: Remover nota tira o jogo do arquivo',
        !!fileScores() && !(done in fileScores()) && msg() === 'Nota removida' && input().value === '' && chip().dataset.rated === 'false', msg());
      check('nota: depois de remover, o foco vai para o campo', document.activeElement === input());
      press('Escape');
      await wait();
      check('nota: sem nota e em PLAYING, o chip volta a "Nota"', chip().textContent === 'Nota' && !chip().dataset.prompt, chip().textContent);

      backend.scoresWrite = 'false';
      chip().click();
      await wait(120);
      preset(70).click();
      await wait(50);
      check('nota: se o backend não gravar, a janelinha avisa', msg() === 'Não deu para salvar' && pop().querySelector('.ss-sp-status').dataset.tone === 'err', msg());
      let s = mount(settingsPanel().content);
      await openDiag(s.div);
      const notSaved = diagOf(s.div, 'Notas');
      check('nota: o diagnóstico mostra a gravação que falhou', notSaved?.tone === 'error' && /não foi salva/.test(notSaved.hint), JSON.stringify(notSaved));
      s.unmount();
      backend.scoresWrite = 'ok';
      preset(80).click();
      await wait(50);
      check('nota: a mudança seguinte grava tudo de novo', fileScores()?.[done]?.score === 80 && msg() === 'Nota salva', msg());
      preset(60).click();
      preset(100).click();
      preset(90).click();
      await wait(80);
      check('nota: cliques seguidos não se cruzam: o arquivo fica com a última nota', fileScores()?.[done]?.score === 90, backend.scoresFile.slice(0, 160));
      press('Escape');
      await wait();
      m.unmount();

      s = mount(settingsPanel().content);
      await wait(); // o relatório espera as versões do Millennium e da Steam
      await openDiag(s.div);
      check('nota: o diagnóstico mostra Ativo', diagOf(s.div, 'Notas')?.tone === 'ok', JSON.stringify(diagOf(s.div, 'Notas')));
      let copied = null;
      stubClipboard(async (text) => {
        copied = text;
      });
      copyButton(s.div)?.click();
      await wait();
      const scoresLine = String(copied).split('\n').find((l) => l.includes('Notas:')) ?? '';
      check('nota: o relatório leva só a quantidade de notas', scoresLine.endsWith('Notas: Ativo (scores=2)') && !/\b(77|90)\b/.test(scoresLine), scoresLine || String(copied).slice(0, 300));
      restoreClipboard();
      backend.mode = 'ok';
      fieldOf(s.div, 'Exportar lista de jogos')?.querySelector('[data-dialog-button]')?.click();
      await wait();
      const rows = parseCsv((backend.saved.at(-1) ?? '').replace(/^\uFEFF/, ''));
      const col = (row, name) => row?.[rows[0].indexOf(name)];
      const rowOf = (appid) => rows.find((r) => col(r, 'appid') === String(appid));
      check('nota: o CSV tem my_score logo depois do status', rows[0][2] === 'my_score', rows[0].join());
      check('nota: no CSV, a nota de cada jogo e vazio para quem não tem',
        col(rowOf(done), 'my_score') === '90' && col(rowOf(scored), 'my_score') === '77' && col(rowOf(only('BACKLOG')), 'my_score') === '',
        JSON.stringify([rowOf(done), rowOf(scored)]));
      s.unmount();
    }

    out.unshift(`${fails === 0 ? 'ALL PASS' : `${fails} FAIL`} (${out.length} checks)`);
    document.title = fails === 0 ? 'PASS' : 'FAIL';
    document.getElementById('results').textContent = out.join('\n');
  }

  // =====================================================================
  // tela para screenshot
  // =====================================================================
  const C = {
    row: 'h-row', installed: 'is-installed', uninstalled: 'is-uninstalled', selected: 'is-selected',
    hover: 'is-hovered', entry: 'h-entry', icon: 'h-row-icon', labels: 'h-labels',
    name: 'h-name', progress: 'h-progress', status: 'h-native-status',
    playBar: 'h-playbar', inner: 'h-playbar-inner', pbRow: 'h-playbar-row', right: 'h-right', buttons: 'h-actions',
    menuBtn: 'h-action',
  };

  // Fixture dos botões nativos com as dimensões esperadas pela integração.
  const GLYPHS = {
    gear: 'M8 5.2a2.8 2.8 0 1 0 0 5.6 2.8 2.8 0 0 0 0-5.6zm6 3.6V7.2l-1.7-.4-.5-1.2.9-1.5-1.1-1.1-1.5.9-1.2-.5L8.8 1.7H7.2l-.4 1.7-1.2.5-1.5-.9L3 4.1l.9 1.5-.5 1.2-1.7.4v1.6l1.7.4.5 1.2-.9 1.5L4.1 13l1.5-.9 1.2.5.4 1.7h1.6l.4-1.7 1.2-.5 1.5.9 1.1-1.1-.9-1.5.5-1.2z',
    info: 'M8 1.5a6.5 6.5 0 1 0 0 13 6.5 6.5 0 0 0 0-13zM7.2 7h1.6v4.8H7.2zm0-2.6h1.6V6H7.2z',
    heart: 'M8 14 2.6 8.7A3.3 3.3 0 0 1 8 4.4a3.3 3.3 0 0 1 5.4 4.3z',
  };
  const steamButton = (key) =>
    h('div', {
      key,
      className: C.menuBtn,
      'data-steam-button': key,
      children: h('svg', { viewBox: '0 0 16 16', width: 18, height: 18, fill: '#dcdedf', children: h('path', { d: GLYPHS[key] }) }),
    });
  const steamButtons = () => ['gear', 'info', 'heart'].map(steamButton);

  function Row({ appid, selected, hover, installed }) {
    const H = hooks();
    const a = D.apps[appid];
    return h('div', {
      className: [C.row, installed ? C.installed : C.uninstalled, selected && C.selected, hover && C.hover].filter(Boolean).join(' '),
      children: hs('div', {
        className: C.entry,
        children: [
          h('div', { className: C.icon, style: { '--fixture-hue': (appid * 77) % 360 } }),
          hs('div', { className: C.labels, children: [h('div', { className: C.name, children: h('span', { children: a.name }) }), h('div', { className: C.progress })] }),
          h('div', { className: C.status }),
          h(H.RowBadge, { item: { appid } }), // ← o que o patch 1 insere
        ],
      }),
    });
  }

  function Screen({ rows, selectedId }) {
    const H = hooks();
    const a = D.apps[selectedId];
    return hs('div', {
      className: 'h-app',
      children: [
        hs('div', {
          className: 'h-side',
          children: [h('div', { className: 'h-search', children: 'Buscar jogos' }), hs('div', { className: 'h-head', children: ['Biblioteca ', h('span', { children: `(${Object.keys(D.apps).length})` })] }),
            ...rows.map((id, i) => h(Row, { key: id, appid: id, selected: id === selectedId, hover: i === 3, installed: i % 3 !== 1 }))],
        }),
        hs('div', {
          className: 'h-main',
          children: [
            h('div', { className: 'h-hero', children: h('h1', { children: a.name }) }),
            h('div', {
              style: { position: 'relative', height: 80 },
              children: h('div', {
                className: C.playBar,
                children: h('div', {
                  className: C.inner,
                  style: { height: 80, display: 'flex', alignItems: 'center', padding: '0 24px' },
                  children: hs('div', {
                    className: C.pbRow,
                    style: { display: 'flex', alignItems: 'center', width: '100%' },
                    children: [
                      hs('div', { className: 'h-play', children: ['▶', ' JOGAR'] }),
                      hs('div', { className: 'h-stat', children: ['Última vez', h('b', { children: 'Hoje' })] }),
                      hs('div', { className: 'h-stat', children: ['Tempo de jogo', h('b', { children: '12,4 horas' })] }),
                      h('div', {
                        className: C.right,
                        style: { marginInlineStart: 'auto' },
                        // como no sp.js: o patch 2 põe o seletor como 1º filho do AppButtonsContainer (sem estilo extra)
                        children: hs('div', {
                          className: C.buttons,
                          children: [h(H.StatusPicker, { key: 'ss', overview: { appid: selectedId } }), ...steamButtons()],
                        }),
                      }),
                    ],
                  }),
                }),
              }),
            }),
          ],
        }),
      ],
    });
  }

  function pickRows() {
    // janela de 30 jogos em ordem alfabética com a maior variedade de status
    const lib = sortedLibrary();
    let best = 0;
    let bestScore = -1;
    for (let i = 0; i + 30 <= lib.length; i += 3) {
      const win = lib.slice(i, i + 30);
      const kinds = new Set(win.flatMap(statusOf));
      const tagged = win.filter((id) => statusOf(id).length).length;
      const score = kinds.size * 10 + Math.min(tagged, 14);
      if (score > bestScore) { bestScore = score; best = i; }
    }
    return lib.slice(best, best + 30);
  }

  async function renderVisual(conflict) {
    document.getElementById('results').remove();
    const rows = pickRows();
    let selectedId = rows.find((id) => statusOf(id)[0] === 'ON HOLD') || rows.find((id) => statusOf(id).length) || rows[0];
    if (conflict) {
      // só na simulação: coloca o jogo selecionado em mais uma coleção, sem passar pelo AddApps
      const other = byName(statusOf(selectedId)[0] === 'BACKLOG' ? 'IGNORED' : 'BACKLOG');
      other.m_setAddedManually.add(selectedId);
      other.UpdateAllApps();
    }
    const root = RDC.createRoot(document.getElementById('root'));
    RD.flushSync(() => root.render(h(Screen, { rows, selectedId })));
    await wait(50);
    document.querySelector('.ss-chip')?.click();
  }

  function renderContextMenu() {
    document.getElementById('results').remove();
    const apps = [ov(firstOf('PLAYING')), ov(firstOf('BACKLOG'))];
    const root = RDC.createRoot(document.getElementById('root'));
    const items = hooks().ContextMenuItems({ apps, ...steamMenu([byName('BACKLOG')]) });
    RD.flushSync(() => root.render(h('div', { className: 'h-context', children: items })));
  }

  // Steam abrindo com "esconder ao abrir a Steam" ligado (modos start-hidden e start-hidden-no-backend).
  async function runStartTests(mode) {
    const out = [];
    let fails = 0;
    const check = (name, cond, extra) => {
      if (!cond) fails++;
      out.push(`${cond ? 'PASS' : 'FAIL'}  ${name}${extra ? `  — ${extra}` : ''}`);
    };
    await wait(300); // o plugin carrega, lê as coleções e liga o filtro
    const adultApp = window.appStore.allApps.find((o) => (o.content_descriptors || []).some((d) => d === 3 || d === 4));
    check('ao abrir: a escolha da sessão anterior ("mostrar") vira "esconder"', localStorage.getItem('save-state-steam:hide-adult') === 'true');
    check('ao abrir: os jogos adultos começam escondidos na Biblioteca', ov(adultApp.appid).BIsAppBlocked() === true);
    check('ao abrir: a configuração diz "esconder" para a Loja, mesmo sem o backend', window.__config.get('hideAdult') === true);
    check('ao abrir: a opção continua ligada para a próxima vez', window.__config.get('hideOnStart') === true);

    const m = mount(settingsPanel().content);
    await wait(80);
    await openDiag(m.div);
    check('o card mostra a opção ligada',
      fieldOf(m.div, 'Esconder ao abrir a Steam')?.querySelector('[data-toggle]')?.dataset.toggle === 'true');
    const d = diagOf(m.div, 'Esconder ao abrir');
    if (mode === 'start-hidden') check('diagnóstico: Ativo quando o backend escondeu nesta sessão', d?.tone === 'ok', JSON.stringify(d));
    else {
      check('diagnóstico: Parcial quando o backend não agiu nesta sessão, explicando o risco na Loja',
        d?.tone === 'warn' && /A Loja pode mostrar jogos adultos/.test(d.hint), JSON.stringify(d));
    }
    const e = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ctrlKey: true, shiftKey: true, key: 'A', code: 'KeyA' });
    document.body.dispatchEvent(e);
    await wait();
    check('durante a sessão, Ctrl+Shift+A mostra os jogos como sempre',
      e.defaultPrevented && ov(adultApp.appid).BIsAppBlocked() === false && window.__config.get('hideAdult') === false);
    m.unmount();

    out.unshift(`${fails === 0 ? 'ALL PASS' : `${fails} FAIL`} (${out.length} checks)`);
    document.title = fails === 0 ? 'PASS' : 'FAIL';
    document.getElementById('results').textContent = out.join('\n');
  }

  // Esconder em outros aparelhos (modo steam-hidden): a Steam abre com o filtro e a opção ligados.
  // O usuário já tinha ocultado 900015 (comum) e 900010 (adulto); faltam 900012 (adulto) e 900002 (privado).
  async function runSteamHiddenTests() {
    const out = [];
    let fails = 0;
    const check = (name, cond, extra) => {
      if (!cond) fails++;
      out.push(`${cond ? 'PASS' : 'FAIL'}  ${name}${extra ? `  — ${extra}` : ''}`);
    };
    const cloud = window.cloudStorageInternalState;
    const hidden = window.collectionStore.GetCollection('hidden');
    const inHidden = () => [...hidden.apps].sort().join();
    const writes = () => saves.filter((id) => id === 'hidden').length;
    const ledger = () => JSON.parse(localStorage.getItem('save-state-steam:steam-hidden-apps') || '{}');
    const mine = () => [...(ledger()[window.App.m_CurrentUser.strSteamID] ?? [])].sort().join();
    const toggle = async (label) => {
      fieldOf(m.div, label).querySelector('[data-toggle]').click();
      await wait();
    };
    const ADULT = 'Esconder jogos privados';
    const PRIVATE_IDS = [900002, 900012];
    const DEVICES = 'Esconder em outros aparelhos';
    const status = () => fieldOf(m.div, DEVICES)?.querySelector('[role="status"]')?.textContent ?? '';
    const BY_USER = '900010,900015';
    const ALL = '900002,900010,900012,900015';

    await wait(300);
    const m = mount(settingsPanel().content);
    await wait(80);
    await openDiag(m.div);
    const diag = () => diagOf(m.div, 'Outros aparelhos');

    check('ao abrir: escondidos neste PC na hora, sem gravar nada na conta', ov(900012).BIsAppBlocked() && ov(900002).BIsAppBlocked() && writes() === 0);
    check('ao abrir: a opção diz que está aguardando', /Aguardando/.test(status()) && diag()?.tone === 'waiting', status());
    advance(16_000);
    await wait();
    check('sem a primeira sincronização da nuvem, continua sem gravar', writes() === 0 && /Aguardando/.test(status()));
    cloud.m_nLastSuccessfulSyncTime = 1;
    advance(31_000);
    await wait();
    check('depois da sincronização, todos os jogos entram em Ocultos numa gravação só', writes() === 1 && inHidden() === ALL, `${writes()} · ${inHidden()}`);
    check('a anotação tem só os jogos que o plugin marcou, na conta certa', mine() === '900002,900012' && Object.keys(ledger()).join() === STEAM_A, JSON.stringify(ledger()));
    check('configurações e diagnóstico mostram quantos', status() === '2 jogos colocados em Ocultos.' && diag()?.tone === 'ok', status());
    advance(600_000);
    await wait();
    check('parado, não grava de novo nem deixa timer', writes() === 1 && longTimers.size === 0, `${writes()} · ${longTimers.size}`);

    document.body.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ctrlKey: true, shiftKey: true, key: 'A', code: 'KeyA' }));
    await wait();
    check('Ctrl+Shift+A tira de Ocultos só os que o plugin marcou, na hora e numa gravação', writes() === 2 && inHidden() === BY_USER && mine() === '', `${writes()} · ${inHidden()}`);
    check('os jogos voltam às coleções, com o cabeçalho certo',
      ['MAYBE', 'IGNORED'].every((n) => byName(n).visibleApps.length === 1 && ui.headers[byName(n).id] === '(1)'), `${ui.headers[byName('MAYBE').id]} ${ui.headers[byName('IGNORED').id]}`);

    advance(31_000);
    await toggle(ADULT);
    check('esconder de novo depois do intervalo marca na hora', writes() === 3 && inHidden() === ALL, String(writes()));
    await toggle(ADULT);
    const before = writes();
    for (let i = 0; i < 9; i++) await toggle(ADULT);
    check('ligar e desligar em sequência não grava nada, e esconde neste PC na hora',
      writes() === before && ov(900012).BIsAppBlocked() && inHidden() === BY_USER && /Aguardando/.test(status()), `${before} → ${writes()}`);
    advance(31_000);
    await wait();
    check('passado o intervalo, só o estado final vira uma gravação', writes() === before + 1 && inHidden() === ALL, `${before} → ${writes()}`);

    // Privados: só eles saem; o que a Steam ainda não carregou fica anotado.
    let w = writes();
    window.appStore.UpdatePrivateApps(new Set([900012]));
    await wait();
    check('desmarcar um privado o tira de Ocultos, e só ele', writes() === w + 1 && inHidden() === '900010,900012,900015' && mine() === '900012', inHidden());
    window.appStore.UpdatePrivateApps(new Set(PRIVATE_IDS));
    advance(31_000);
    await wait();
    check('marcado de novo, volta para Ocultos', inHidden() === ALL);
    w = writes();
    const unloaded = overviews.get(900012);
    overviews.delete(900012);
    window.appStore.UpdatePrivateApps(new Set([900002]));
    await wait();
    overviews.set(900012, unloaded);
    check('um jogo que a Steam ainda não carregou não é desmarcado', writes() === w && inHidden() === ALL && mine() === '900002,900012', inHidden());

    // Tirado de Ocultos por outro aparelho: vale a escolha do usuário até o próximo "esconder".
    hidden.m_setAddedManually.delete(900012);
    hidden.UpdateAllApps();
    window.appStore.UpdatePrivateApps(new Set([900002, 900012]));
    advance(31_000);
    await wait();
    check('um jogo tirado de Ocultos em outro aparelho não é marcado de novo', writes() === w && !hidden.apps.has(900012), inHidden());
    await toggle(ADULT);
    check('mostrar limpa a anotação inteira', inHidden() === BY_USER && mine() === '');

    // A nuvem está falhando: não insiste.
    advance(31_000);
    w = writes();
    cloud.m_nRequestFailures = 2;
    await toggle(ADULT);
    advance(31_000);
    advance(31_000);
    await wait();
    check('com a nuvem falhando, não grava e segue aguardando', writes() === w && longTimers.size === 1 && diag()?.tone === 'waiting', JSON.stringify(diag()));
    cloud.m_nRequestFailures = 0;
    advance(31_000);
    await wait();
    check('quando a nuvem volta, grava uma vez', writes() === w + 1 && inHidden() === ALL);

    w = writes();
    await toggle(DEVICES);
    check('desligar a opção tira os jogos de Ocultos, mas eles continuam escondidos neste PC',
      writes() === w + 1 && inHidden() === BY_USER && ov(900012).BIsAppBlocked() && status() === '' && diag()?.tone === 'off', inHidden());
    advance(31_000);
    await toggle(DEVICES);
    check('ligar a opção com o filtro ligado marca na hora', inHidden() === ALL && localStorage.getItem('save-state-steam:hide-in-steam') === 'true');

    // Outra conta da Steam neste PC: a anotação da primeira fica guardada.
    hidden.m_setAddedManually = new Set([900015]);
    hidden.UpdateAllApps();
    window.App.m_CurrentUser.strSteamID = STEAM_B;
    advance(31_000);
    await toggle(ADULT);
    check('outra conta não mexe na anotação da primeira', inHidden() === '900015' && ledger()[STEAM_A]?.length === 2, JSON.stringify(ledger()));

    // Falhas: esconder neste PC nunca depende da conta.
    const setItem = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      if (key.endsWith('steam-hidden-apps')) throw new Error('simulado: sem espaço');
      return setItem.call(this, key, value);
    };
    const error = console.error;
    console.error = () => {};
    w = writes();
    await toggle(ADULT);
    check('sem conseguir anotar, não marca nada na conta e avisa', writes() === w && ov(900012).BIsAppBlocked() && /só neste PC/.test(status()), status());
    Storage.prototype.setItem = setItem;
    console.error = error;
    await toggle(ADULT);
    hidden.bAllowsDragAndDrop = false;
    advance(31_000);
    await toggle(ADULT);
    check('sem a coleção Ocultos, esconde neste PC e o diagnóstico acusa', ov(900012).BIsAppBlocked() && writes() === w && diag()?.tone === 'error', JSON.stringify(diag()));
    hidden.bAllowsDragAndDrop = true;
    await toggle(DEVICES);
    await toggle(DEVICES);
    advance(31_000);
    await wait();
    check('desligar e ligar a opção tenta de novo', hidden.apps.has(900012) && hidden.apps.has(900002) && diag()?.tone === 'ok', inHidden());
    hidden.bAllowsDragAndDrop = false;
    w = writes();
    await toggle(ADULT);
    check('se a Steam não tira os jogos de Ocultos ao mostrar, o card e o diagnóstico avisam e a anotação fica',
      writes() === w && /podem continuar lá/.test(status()) && diag()?.tone === 'error' && mine() !== '', status());
    await toggle(DEVICES);
    check('o aviso continua com a opção desligada', /podem continuar lá/.test(status()) && diag()?.tone === 'error');
    hidden.bAllowsDragAndDrop = true;
    await toggle(ADULT);
    await toggle(ADULT);
    check('na próxima mudança, tenta de novo e o aviso some', inHidden() === '900015' && mine() === '' && status() === '' && diag()?.tone === 'off', inHidden());
    m.unmount();

    out.unshift(`${fails === 0 ? 'ALL PASS' : `${fails} FAIL`} (${out.length} checks)`);
    document.title = fails === 0 ? 'PASS' : 'FAIL';
    document.getElementById('results').textContent = out.join('\n');
  }

  // Arquivo de notas estragado (modo scores-locked): a edição fica travada e nada é gravado por cima.
  async function runScoreLockTests() {
    const out = [];
    let fails = 0;
    const check = (name, cond, extra) => {
      if (!cond) fails++;
      out.push(`${cond ? 'PASS' : 'FAIL'}  ${name}${extra ? `  — ${extra}` : ''}`);
    };
    const H = hooks();
    const backend = window.__backend;
    await wait(300);
    check('arquivo estragado: lido uma vez, sem tentar de novo à toa', backend.scoreReads === 1, String(backend.scoreReads));
    const m = mount(h(H.StatusPicker, { overview: { appid: 900003 } }));
    await wait();
    const chip = () => m.div.querySelector('.ss-score');
    const pop = () => document.querySelector('.ss-score-pop');
    const problem = () => pop()?.querySelector('.ss-sp-problem')?.textContent ?? '';
    check('arquivo estragado: o chip aparece sem nota', chip()?.dataset.rated === 'false', chip()?.outerHTML.slice(0, 200));
    chip().click();
    await wait(150);
    check('arquivo estragado: a janelinha explica e oferece tentar de novo, sem campo para editar',
      /Não deu para ler o arquivo de notas/.test(problem()) && !pop()?.querySelector('input') && /Tentar de novo/.test(problem()), problem());
    check('arquivo estragado: abrir a janelinha tenta ler de novo', backend.scoreReads === 2, String(backend.scoreReads));

    backend.scoresFile = JSON.stringify({ format: 'save-state-steam/scores', version: 2, scores: {} });
    [...pop().querySelectorAll('button')].find((b) => b.textContent === 'Tentar de novo')?.click();
    await wait(80);
    check('arquivo de versão mais nova: pede para atualizar o plugin', /versão mais nova/.test(problem()), problem());

    const s = mount(settingsPanel().content);
    await openDiag(s.div);
    const d = diagOf(s.div, 'Notas');
    check('arquivo estragado: o diagnóstico mostra o erro', d?.tone === 'error' && /versão mais nova/.test(d.hint), JSON.stringify(d));
    fieldOf(s.div, 'Exportar lista de jogos')?.querySelector('[data-dialog-button]')?.click();
    await wait(80);
    const status = fieldOf(s.div, 'Exportar lista de jogos')?.querySelector('[role="status"]')?.textContent ?? '';
    const header = (backend.saved.at(-1) ?? '').replace(/^\uFEFF/, '').split('\r\n')[0];
    check('arquivo estragado: o CSV sai sem a coluna de notas, e o card avisa', !header.includes('my_score') && /^As notas não entraram/.test(status), `${header} | ${status}`);
    s.unmount();

    backend.scoresFile = JSON.stringify({ format: 'save-state-steam/scores', version: 1, scores: { 900003: { score: 64, at: 1765000000 } } });
    [...pop().querySelectorAll('button')].find((b) => b.textContent === 'Tentar de novo')?.click();
    await wait(150);
    const input = pop()?.querySelector('.ss-sp-input');
    check('Tentar de novo: com o arquivo bom, a janelinha mostra a nota e o campo focado',
      input?.value === '64' && document.activeElement === input && chip().textContent === '64', `${input?.value} ${chip()?.textContent}`);
    check('nada foi gravado enquanto o arquivo estava ilegível', backend.scoreWrites === 0, String(backend.scoreWrites));
    [...pop().querySelectorAll('.ss-sp-presets button')].find((b) => b.textContent === '70')?.click();
    await wait(80);
    check('depois de ler, gravar volta a funcionar', JSON.parse(backend.scoresFile).scores['900003'].score === 70 && backend.scoreWrites === 1, backend.scoresFile.slice(0, 120));
    m.unmount();

    out.unshift(`${fails === 0 ? 'ALL PASS' : `${fails} FAIL`} (${out.length} checks)`);
    document.title = fails === 0 ? 'PASS' : 'FAIL';
    document.getElementById('results').textContent = out.join('\n');
  }

  const SYNC_LABEL = { pt: 'Sincronizar com o Save State', en: 'Sync with Save State' };
  const syncCard = (root) => fieldOf(root, SYNC_LABEL.pt) ?? fieldOf(root, SYNC_LABEL.en);

  // Conectar, conferir a primeira sincronização, sincronizar sozinho, os problemas e desconectar.
  async function runSyncTests() {
    const out = [];
    let fails = 0;
    const check = (name, cond, extra) => {
      if (!cond) fails++;
      out.push(`${cond ? 'PASS' : 'FAIL'}  ${name}${extra ? `  — ${extra}` : ''}`);
    };
    const H = hooks();
    const backend = window.__backend;
    const LABEL = SYNC_LABEL.pt;
    await wait(300);
    const m = mount(settingsPanel().content);
    await openDiag(m.div);
    const card = () => fieldOf(m.div, LABEL);
    const status = () => card().querySelector('[role="status"]').textContent;
    const buttons = () => [...card().querySelectorAll('button')].map((b) => b.textContent + (b.disabled ? ' (off)' : '')).join(' | ');
    const press = async (label, ms = 80) => {
      const b = [...card().querySelectorAll('button')].find((x) => x.textContent === label);
      if (!b) throw new Error(`sem o botão ${label}: ${buttons()}`);
      b.focus();
      b.click();
      await wait(ms);
    };
    const later = async (ms) => {
      advance(ms);
      await wait(80);
    };
    const file = () => Object.fromEntries(Object.entries(JSON.parse(backend.scoresFile).scores).map(([id, e]) => [id, e.score]));
    const row = () => diagOf(m.div, 'Save State');
    const focused = () => document.activeElement?.textContent;
    const rate = async (appid, n) => {
      const p = mount(h(H.StatusPicker, { overview: { appid } }));
      await wait();
      p.div.querySelector('.ss-score').click();
      await wait(120);
      [...document.querySelectorAll('.ss-score-pop button')].find((b) => (n === null ? b.className === 'ss-sp-clear' : b.textContent === String(n))).click();
      await wait(80);
      p.unmount();
      await wait(40);
    };
    const same = (a, b) => JSON.stringify(Object.entries(a).sort()) === JSON.stringify(Object.entries(b).sort());

    check('sem conexão: explica, oferece conectar e não chama o Save State', /^Mantém as suas notas e os seus jogos privados em dia/.test(card().querySelector('.ss-sync p').textContent) && buttons() === 'Conectar' && site.calls.length === 0, `${buttons()} · ${site.calls}`);
    check('sem conexão: o diagnóstico diz Desligado', row()?.tone === 'off', JSON.stringify(row()));

    await press('Conectar');
    check('conectar: mostra o código e até quando vale', card().querySelector('.ss-sync-code')?.textContent === 'BCDF-GHJK' && /Vale até \d\d?:\d\d\. B C D F, G H J K$/.test(status()), status());
    check('o leitor de tela ouve o código letra por letra', card().querySelector('[role="status"] .ss-sr').textContent.trim() === 'B C D F, G H J K' && !!card().querySelector('.ss-sync-code[aria-hidden]'));
    check('a página abre no navegador da pessoa, com o código e no idioma da Steam', window.__openedPages.join() === 'https://savestate.gg/pt-BR/connect?code=BCDF-GHJK', window.__openedPages.join());
    check('o foco segue para o primeiro botão da nova tela', focused() === 'Abrir o navegador de novo', focused());
    await press('Abrir o navegador de novo');
    check('Abrir de novo usa o mesmo código', window.__openedPages.length === 2 && site.calls.filter((c) => c === 'connect').length === 1);
    await later(5000);
    check('sem resposta ainda: continua esperando', /código/.test(status()) && site.calls.at(-1) === 'answer', site.calls.join());
    m.unmount();
    const again = mount(settingsPanel().content);
    await wait(80);
    check('fechar e abrir as configurações não perde o código', fieldOf(again.div, LABEL).querySelector('.ss-sync-code')?.textContent === 'BCDF-GHJK');
    m.div = again.div;
    m.unmount = again.unmount;
    await openDiag(m.div);

    await press('Cancelar');
    const asked = site.calls.length;
    await later(20_000);
    check('cancelar volta ao começo e para de perguntar', buttons() === 'Conectar' && site.calls.length === asked, buttons());
    await press('Conectar');
    site.answer = 'refused';
    await later(5000);
    check('recusado no site: diz e oferece outro código', status() === 'O código foi recusado no site. Nada foi conectado.' && buttons() === 'Pedir um código novo', status());
    await press('Pedir um código novo');
    await later(601_000);
    check('código vencido', status() === 'O código venceu.', status());
    site.tooMany = true;
    await press('Pedir um código novo');
    check('tentativas demais: pede para esperar, sem insistir', /daqui a uma hora/.test(status()) && buttons() === 'Voltar', `${status()} ${buttons()}`);
    site.tooMany = false;
    await press('Voltar');
    site.offline = true;
    await press('Conectar');
    check('sem rede ao conectar', /Não deu para falar/.test(status()) && buttons() === 'Tentar de novo', status());
    site.offline = false;
    await press('Tentar de novo');

    // ---------- a primeira sincronização ----------
    const before = backend.scoresFile;
    site.answer = 'connected';
    await later(5000);
    const counts = () => [...card().querySelectorAll('.ss-sync-counts li')].map((li) => `${li.querySelector('span').textContent}: ${li.querySelector('b').textContent}`).join(' | ');
    check('conectado: mostra em números o que a primeira sincronização vai fazer', counts() === 'Do Save State para a Steam: 1 | Da Steam para o Save State: 1 | Diferentes: vale a do Save State: 1 | Ficam neste PC: 2', counts());
    check('o resumo não cita nenhum jogo, nem conta o que não está nesta Biblioteca', !Object.values(D.apps).some((a) => card().textContent.includes(a.name)) && /^Conectado como Marina Alves\./.test(status()), status());
    check('nada mudou ainda, de nenhum lado', backend.scoresFile === before && site.sent.length === 0);
    await press('Agora não');
    check('Agora não: o foco vai para o botão principal', focused() === 'Ver o que vai mudar', focused());
    await rate(900006, 50);
    await later(60_000);
    check('Agora não: nada é sincronizado, nem uma nota nova', site.sent.length === 0 && !site.calls.slice(-2).includes('send') && site.calls.at(-1) === 'private -1' && /Nada é sincronizado/.test(status()), `${site.calls.at(-1)} · ${status()}`);
    check('ainda por confirmar: o diagnóstico diz Desligado', row()?.tone === 'off', JSON.stringify(row()));
    await press('Ver o que vai mudar', 120);
    backend.backup = false;
    await press('Começar a sincronizar', 120);
    check('sem a cópia das notas, não sincroniza', site.sent.length === 0 && file()[900002] === 80 && /não deu para gravar/.test(status()), status());
    backend.backup = true;
    const copy = backend.scoresFile;
    await press('Tentar agora', 250);
    check('a primeira sincronização: Steam recebe as de lá, com a do Save State valendo nas diferentes', same(file(), { 900002: 90, 900003: 77, 900006: 50, 900010: 60, 900012: 55, 900015: 66 }), JSON.stringify(file()));
    check('o Save State recebe só a do jogo que estava sem nota lá', JSON.stringify(site.sent) === '[["900006",50]]', JSON.stringify(site.sent));
    check('as notas de antes ficam numa cópia', backend.backups.length === 1 && backend.backups[0] === copy);
    check('ligada: diz quem, quantas mudaram e quantas ficam', status() === 'Conectado como Marina Alves.Sincronizado. 3 notas atualizadas.' && /são sincronizadas sozinhas/.test(card().textContent) && /2 notas ficam neste PC/.test(card().textContent), card().textContent);
    check('o diagnóstico diz Ativo', row()?.tone === 'ok', JSON.stringify(row()));

    // ---------- sozinha ----------
    await rate(900015, 70);
    check('a nota vai uns segundos depois, não na hora', site.scores[900015] === 66);
    await later(3000);
    await wait(80);
    check('nota dada na Steam chega ao Save State', site.scores[900015] === 70, String(site.scores[900015]));
    await rate(900015, null);
    await later(3000);
    await wait(80);
    check('tirar a nota tira dos dois lados', site.scores[900015] === null && !('900015' in file()), String(site.scores[900015]));
    site.scores[900003] = 88;
    site.version++;
    await later(301_000);
    mount(h(H.StatusPicker, { overview: { appid: 900003 } })).unmount();
    await wait(600 + 80);
    check('nota dada no Save State chega à Steam quando a Biblioteca é usada', file()[900003] === 88, String(file()[900003]));
    check('sincronizar sozinha não anuncia nada', !/Sincronizado\./.test(status()), status());
    site.scores[900003] = null;
    site.version++;
    await press('Sincronizar agora', 200);
    check('nota tirada no Save State sai da Steam', !('900003' in file()) && /1 nota atualizada/.test(status()), status());
    check('o foco fica no botão depois de sincronizar', focused() === 'Sincronizar agora', focused());
    const wrote = backend.scoreWrites;
    await press('Sincronizar agora', 200);
    check('sem mudança: diz, e não grava as notas de novo', /Nada mudou/.test(status()) && backend.scoreWrites === wrote, status());

    // os dois lados mudam ao mesmo tempo, com a leitura já feita
    await rate(900002, 60);
    site.beforeSend = () => {
      site.beforeSend = null;
      site.scores[900002] = 95;
      site.version++;
    };
    await later(3000);
    await wait(150);
    check('mudou dos dois lados: vale a do Save State, mesmo no último instante', site.scores[900002] === 95 && file()[900002] === 95, `${site.scores[900002]} ${file()[900002]}`);

    site.scores[900010] = null;
    site.version++;
    await press('Sincronizar agora', 200);
    check('jogo adicionado ao Save State: a nota que esperava é enviada', site.scores[900010] === 60 && /1 nota fica neste PC/.test(card().textContent), String(site.scores[900010]));

    // ---------- problemas ----------
    site.offline = true;
    await rate(900016, 80);
    await later(3000);
    check('sem resposta: a nota fica gravada aqui e o card diz', file()[900016] === 80 && /^Sem resposta do Save State/.test(status()) && buttons() === 'Tentar agora | Desconectar', status());
    check('sem resposta: o diagnóstico aguarda, sem alarme', row()?.tone === 'waiting', JSON.stringify(row()));
    check('sem resposta: é rotina, sem a nota de problema nem a dica de abrir a Biblioteca', !card().querySelector('.ss-set-note') && !!diagCard(m.div).querySelector('.ss-diag-tip') === [...diagCard(m.div).querySelectorAll('.ss-diag-row')].some((r) => r.querySelector('[data-tone="waiting"]') && r.querySelector('.ss-diag-label').textContent !== 'Save State'));
    await press('Tentar agora', 200);
    check('Tentar agora ainda sem resposta: diz', /O Save State ainda não respondeu\.$/.test(status()) && focused() === 'Tentar agora', `${status()} ${focused()}`);
    site.offline = false;
    await later(60_000);
    await wait(100);
    check('volta sozinha e envia o que esperava', site.scores[900016] === 80 && /^Conectado como/.test(status()), status());

    window.App.m_CurrentUser.strSteamID = STEAM_B;
    const quiet = site.calls.length;
    await rate(900016, 90);
    await later(3000);
    check('outro usuário da Steam: nada sai nem entra, e o nome da conta não aparece', site.calls.length === quiet && /outro usuário da Steam/.test(status()) && !card().textContent.includes('Marina') && buttons() === 'Desconectar', `${status()} · ${buttons()}`);
    check('com problema, o card não diz também que sincronizou', !/Sincronizado\./.test(status()), status());
    check('outro usuário: o diagnóstico diz Pausado', row()?.tone === 'warn' && row()?.value === 'Pausado', JSON.stringify(row()));
    window.App.m_CurrentUser.strSteamID = STEAM_A;
    await later(301_000);
    mount(h(H.StatusPicker, { overview: { appid: 900003 } })).unmount();
    await wait(600 + 100);
    check('de volta ao usuário que conectou: continua de onde parou', site.scores[900016] === 90, String(site.scores[900016]));

    let copied = '';
    stubClipboard(async (t) => { copied = t; });
    copyButton(m.div)?.click();
    await wait(120);
    restoreClipboard();
    check('o relatório copiado tem a linha, sem o nome da conta nem o código', /Save State: Ativo/.test(copied) && !/Marina|BCDF/.test(copied), copied.match(/Save State:.*/)?.[0]);

    // ---------- desconectar ----------
    await press('Desconectar');
    check('desconectar pergunta antes, com o foco em manter', /^Desconectar este PC\?/.test(status()) && focused() === 'Manter conectado' && backend.connected, `${status()} ${focused()}`);
    document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: 'Escape' }));
    await wait(80);
    check('Esc mantém, mesmo com o simulador de controle da Steam', /^Conectado como/.test(status()) && backend.connected && !window.__kb.sim.swallowed.includes('Escape'), status());
    check('mantendo, o foco volta ao link Desconectar', focused() === 'Desconectar', focused());
    await press('Desconectar');
    const kept = JSON.stringify(file());
    await press('Desconectar', 150);
    check('desconectado: as notas ficam dos dois lados e a chave sai', status() === 'Desconectado.' && !backend.connected && JSON.stringify(file()) === kept && site.scores[900016] === 90, status());
    await rate(900016, 70);
    await later(60_000);
    check('desconectado: nada mais é enviado', site.scores[900016] === 90 && longTimers.size === 0, `${site.scores[900016]} ${longTimers.size}`);

    // de novo, e o acesso é cancelado no site
    await press('Conectar');
    site.answer = 'connected';
    await later(5000);
    await press('Começar a sincronizar', 250);
    check('conectar de novo passa pelo resumo outra vez', backend.backups.length === 2 && file()[900016] === 90, String(file()[900016]));
    site.revoked = true;
    const mine = JSON.stringify(file());
    await press('Sincronizar agora', 200);
    check('acesso cancelado no site: diz, guarda as notas e oferece conectar', /não tem mais acesso/.test(status()) && buttons() === 'Conectar de novo | Agora não' && JSON.stringify(file()) === mine, status());
    check('acesso cancelado: o diagnóstico diz Pausado', row()?.value === 'Pausado', JSON.stringify(row()));
    site.revoked = false;
    await press('Agora não');
    check('acesso cancelado, Agora não: volta ao começo, também na próxima vez', buttons() === 'Conectar' && JSON.parse(backend.syncFile).ended === false, buttons());
    await press('Conectar');
    site.offline = true;
    await later(5000);
    check('sem rede esperando a resposta: continua com o código', !!card().querySelector('.ss-sync-code'), status());
    site.offline = false;
    site.answer = 'connected';
    await later(5000);
    await press('Começar a sincronizar', 250);
    await press('Desconectar');
    site.offline = true;
    await press('Desconectar', 150);
    check('desconectar sem rede: diz como terminar no site', /Para terminar, remova-o nas Configurações/.test(status()), status());

    check('o card não diz que há jogos escondidos neste PC', !/ocult|escond/i.test(card().textContent + (row()?.hint ?? '')), card().textContent);
    m.unmount();

    out.unshift(`${fails === 0 ? 'ALL PASS' : `${fails} FAIL`} (${out.length} checks)`);
    document.title = fails === 0 ? 'PASS' : 'FAIL';
    document.getElementById('results').textContent = out.join('\n');
  }

  // Os jogos privados com o Save State (modo score-sync-private): um PC que só sincronizava notas,
  // permitir de novo, confirmar, cada mudança de um lado e do outro, e desconectar.
  // Adultos: 900010 e 900012 · privados na Steam: 900002 e 900012.
  async function runPrivateSyncTests() {
    const out = [];
    let fails = 0;
    const check = (name, cond, extra) => {
      if (!cond) fails++;
      out.push(`${cond ? 'PASS' : 'FAIL'}  ${name}${extra ? `  — ${extra}` : ''}`);
    };
    const H = hooks();
    const backend = window.__backend;
    site.scores[900012] = null;
    ov(900010).app_type = 8; // uma demo adulta que o Save State não conhece
    await wait(300);
    const m = mount(settingsPanel().content);
    await openDiag(m.div);
    const card = () => fieldOf(m.div, SYNC_LABEL.pt);
    const status = () => card().querySelector('[role="status"]').textContent;
    const text = () => card().textContent;
    const buttons = () => [...card().querySelectorAll('button')].map((b) => b.textContent + (b.disabled ? ' (off)' : '')).join(' | ');
    const focused = () => document.activeElement?.textContent;
    const press = async (label, ms = 120) => {
      const b = [...card().querySelectorAll('button')].find((x) => x.textContent === label);
      if (!b) throw new Error(`sem o botão ${label}: ${buttons()}`);
      b.focus();
      b.click();
      await wait(ms);
    };
    const later = async (ms) => {
      await wait(30);
      advance(400); // as mudanças do filtro são juntadas por 0,3 s
      await wait(30);
      advance(ms);
      await wait(120);
    };
    const toggle = async (label) => {
      fieldOf(m.div, label).querySelector('[data-toggle]').click();
      await wait(60);
    };
    const ADULT = 'Esconder jogos privados';
    const gone = (...ids) => ids.every((id) => ov(id).BIsAppBlocked());
    const shown = (...ids) => ids.every((id) => !ov(id).BIsAppBlocked());
    const there = () => [...site.private].sort().join();
    const asked = (what) => site.calls.filter((c) => c.startsWith(what)).length;
    const rate = async (appid, n) => {
      const p = mount(h(H.StatusPicker, { overview: { appid } }));
      await wait();
      p.div.querySelector('.ss-score').click();
      await wait(120);
      [...document.querySelectorAll('.ss-score-pop button')].find((b) => b.textContent === String(n)).click();
      await wait(80);
      p.unmount();
      await wait(40);
    };
    const panic = async () => {
      const p = mount(h(H.PanicButton, {}));
      await wait();
      const b = p.div.querySelector('button');
      const label = b?.getAttribute('aria-label');
      b?.click();
      await wait(200);
      p.unmount();
      return label;
    };
    const elsewhere = () => {
      site.hide = true;
      site.hiddenAt = Date.now();
      site.version++;
    };
    const allow = async (scoresOnly = false) => {
      site.privateOk = !scoresOnly;
      site.answer = 'connected';
      await later(5000);
    };

    // ---------- só notas ----------
    const file = () => JSON.parse(backend.syncFile).private;
    const minute = () => later(61_000);
    const hidden = window.collectionStore.GetCollection('hidden');
    const inHidden = (...ids) => ids.every((id) => hidden.apps.has(id));
    const dump = () => `${there()} · ocultos ${[...hidden.apps].sort().join()} · arquivados ${[...site.archived].join()} · ${site.calls.slice(-8).join()}`;
    const privateInSteam = (...ids) => window.appStore.UpdatePrivateApps(new Set(ids));
    const onSite = (change) => {
      change();
      site.version++;
    };
    const card2 = () => fieldOf(m.div, ADULT).textContent;
    window.cloudStorageInternalState.m_nLastSuccessfulSyncTime = 1;

    // ---------- só notas ----------
    check('sem a conta, a descrição não fala dela', !/Save State|em que você entrou/.test(card2()), card2());
    await press('Conectar');
    await allow(true);
    check('o site só permitiu notas: o resumo só fala de notas', !/privad|escond|arquiv/i.test(text()) && /Começar a sincronizar \| Agora não/.test(buttons()), text());
    await press('Começar a sincronizar', 300);
    check('PC só com notas: diz, e oferece permitir', /Permita este PC de novo no savestate\.gg/.test(text()) && buttons() === 'Permitir no savestate.gg | Sincronizar agora | Desconectar', `${buttons()} ${text()}`);
    await toggle(ADULT);
    await minute();
    await press('Sincronizar agora', 250);
    check('sem permissão: pergunta uma vez só e não envia nada', asked('private') === 1 && there() === '' && !asked('hide') && !asked('notes'), site.calls.join());
    check('Sincronizar agora mantém o foco', focused() === 'Sincronizar agora', focused());
    await press('Permitir no savestate.gg');
    await rate(900016, 80);
    await later(3000);
    check('com o código na tela, as notas continuam sincronizando', !!card().querySelector('.ss-sync-code') && site.scores[900016] === 80, String(site.scores[900016]));
    site.answer = 'refused';
    await later(5000);
    check('recusado: diz que as notas continuam, e dá para voltar', status() === 'Não foi permitido no site. As notas continuam sincronizando.' && buttons() === 'Pedir um código novo | Voltar', `${status()} ${buttons()}`);
    await press('Voltar');

    // ---------- permitido antes de valer nos dois sentidos ----------
    site.oldWays = true;
    await press('Permitir no savestate.gg');
    await allow();
    check('permissão antiga: as notas seguem, e pede para permitir de novo', /^Conectado como/.test(status()) && /^Permitir no savestate\.gg/.test(buttons()) && there() === '', `${status()} ${buttons()}`);
    site.oldWays = false;

    // ---------- permitir ----------
    // Escondidos aqui: 900010 (demo adulta, fora do Save State), 900002 e 900012 (privados na Steam). 900015
    // foi ocultado à mão. No Save State: 900006 privado, 900004 arquivado.
    site.scores[900004] = null;
    site.private.add('900006');
    site.archived.add('900004');
    await press('Permitir no savestate.gg');
    await allow();
    const rows = () => [...card().querySelectorAll('.ss-sync-counts li')].map((li) => li.querySelector('span').textContent + ' ' + li.querySelector('b').textContent).join(' | ');
    check('permitido: diz o que muda antes de mudar', rows() === 'Privados na Steam, ficam privados no Save State 2 | Privados no Save State, escondidos aqui também 1 | Ocultos à mão na Steam, são arquivados no Save State 1 | Arquivados no Save State, vão para Ocultos na Steam 1', rows());
    check('e o que ainda não está lá, e que vale em todos os lugares', /1 jogo ainda não está no Save State\. Isso vale quando você o adicionar\./.test(text()) && /esconder ou mostrar vale em todos os lugares/.test(text()) && buttons() === 'Confirmar mudanças | Agora não', `${text()} ${buttons()}`);
    check('nada foi enviado ainda', there() === '900006' && !asked('hide') && !asked('archive'), dump());
    await press('Agora não');
    check('Agora não: diz o que falta', /até você confirmar\./.test(text()) && buttons() === 'Ver o que vai mudar | Sincronizar agora | Desconectar', buttons());
    await minute();
    check('sem confirmar, nada é enviado', there() === '900006' && !site.hide, dump());
    await press('Ver o que vai mudar', 200);
    await press('Confirmar mudanças', 400);
    check('confirmado: os escondidos ficam privados, também os que ainda não estão lá', there() === '900002,900006,900010,900012', dump());
    check('escondidos aqui: a conta esconde em todos os lugares', site.hide && asked('hide') === 1, dump());
    check('o ocultado à mão foi arquivado, e o privado de lá some daqui', site.archived.has('900015') && gone(900006, 900010), dump());
    check('depois de confirmar: só "Sincronizado."', status() === 'Conectado como Marina Alves.Sincronizado.' && buttons() === 'Sincronizar agora | Desconectar', `${status()} ${buttons()}`);
    check('com a conta, a descrição diz que vale em todos os lugares', /Vale em todos os lugares em que você entrou/.test(card2()), card2());
    await later(31_000);
    await minute();
    check('o arquivado de lá vai para Ocultos, com a anotação na conta', inHidden(900004) && site.hidden[STEAM_A][900004] === 'archived' && site.hidden[STEAM_A][900015] === 'archived', JSON.stringify(site.hidden) + dump());
    check('arquivar não torna privado', !site.private.has('900004') && !site.private.has('900015'), there());

    // ---------- esconder e mostrar ----------
    const calls = site.calls.length;
    await toggle(ADULT);
    await wait(150);
    check('mostrar aqui mostra em todos os lugares, na hora', shown(900002, 900006, 900010) && !site.hide && asked('show') === 1, dump());
    check('mostrar não torna nada público, e os arquivados continuam em Ocultos', there() === '900002,900006,900010,900012' && inHidden(900004, 900015), dump());
    const said = text().replace(/Última sincronização [^.]*\./, '');
    elsewhere();
    await minute();
    check('escondido em outro lugar esconde aqui', gone(900006, 900010, 900012), dump());
    onSite(() => { site.hide = false; });
    await minute();
    check('mostrado em outro lugar mostra aqui', shown(900006, 900010, 900012), dump());
    check('nada daqui repetiu o que a conta mandou, e o card não conta', asked('show') === 1 && asked('hide') === 1 && text().replace(/Última sincronização [^.]*\./, '') === said, `${site.calls.slice(calls).join()} ${text()}`);
    const label = await panic();
    check('o botão daqui esconde e avisa a conta na hora', label === 'Esconder agora' && gone(900006, 900010) && asked('hide') === 2 && site.hide, `${label} ${dump()}`);
    document.body.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ctrlKey: true, shiftKey: true, key: 'A', code: 'KeyA' }));
    await wait(200);
    check('Ctrl+Shift+A mostra em todos os lugares', shown(900006) && !site.hide, dump());
    site.offline = true;
    await panic();
    check('sem resposta: esconde aqui, guarda a escolha e diz que falta salvar', gone(900006, 900010) && !site.hide && file().pressed === 'hide' && /Ainda não foi salvo na sua conta/.test(card2()), card2());
    site.offline = false;
    await minute();
    check('quando o Save State volta, a escolha chega', site.hide && file().pressed === null && !/Ainda não foi salvo/.test(card2()), dump());
    site.offline = true;
    await toggle(ADULT);
    await wait(150);
    elsewhere(); // escondido de novo em outro lugar, enquanto este PC está sem rede
    site.offline = false;
    await minute();
    check('um "mostrar" atrasado não vence um "esconder" mais novo, e o card diz o que fazer', site.hide && gone(900006, 900010) && /Desligue mais uma vez para mostrar os jogos/.test(card2()), `${card2()} ${dump()}`);
    await toggle(ADULT);
    await wait(150);
    check('desligar mais uma vez mostra', !site.hide && shown(900006) && !/mais uma vez/.test(card2()), dump());
    site.offline = true;
    await panic();
    await toggle(ADULT);
    await panic();
    site.offline = false;
    await minute();
    check('vários toques sem rede: só o último vale', site.hide && gone(900006) && file().pressed === null, dump());

    // ---------- jogo a jogo ----------
    window.MainWindowBrowserManager = { m_lastLocation: { pathname: '/library/app/900003' }, m_history: { push: (p) => window.__went.push(p) } };
    window.__went = [];
    onSite(() => site.private.add('900003'));
    await minute();
    check('privado no Save State: some daqui em até um minuto, e a página dele fecha', gone(900003) && window.__went.length === 1, window.__went.join());
    window.MainWindowBrowserManager.m_lastLocation.pathname = '/library/home';
    onSite(() => { site.private.delete('900003'); site.private.delete('900012'); site.bySteam.delete('900012'); });
    await minute();
    check('tornado público no Save State: volta aqui, mesmo adulto, e continua público', shown(900003, 900012) && !site.private.has('900012') && gone(900010), dump());
    privateInSteam(900002);
    await later(3000);
    check('desmarcar um adulto na Steam não muda nada lá', !asked('unmark') && shown(900012), dump());
    privateInSteam(900002, 900012);
    await wait(60);
    check('marcar na Steam vence: some na hora', gone(900012));
    await later(3000);
    check('e fica privado no Save State de novo', site.private.has('900012') && asked('mark') === 1, dump());
    privateInSteam(900002, 900012, 900016);
    await later(3000);
    check('marcar um jogo na Steam o torna privado lá', site.private.has('900016') && gone(900016), dump());
    privateInSteam(900002, 900012);
    await later(3000);
    check('desmarcar o torna público lá, se foi a Steam que o tornou privado', !site.private.has('900016') && shown(900016), dump());
    onSite(() => site.private.add('900016'));
    await minute();
    privateInSteam(900002, 900012, 900016);
    await later(3000);
    privateInSteam(900002, 900012);
    await later(3000);
    check('um que a pessoa tornou privado lá continua privado', site.private.has('900016') && gone(900016), dump());
    const unmarks = asked('unmark');
    privateInSteam();
    await later(3000);
    privateInSteam(900002, 900012);
    await later(3000);
    check('a lista da Steam esvaziar e voltar não muda nada', asked('unmark') === unmarks && there() === '900002,900006,900010,900012,900016', dump());
    site.privateDown = true;
    await rate(900016, 60);
    privateInSteam(900002, 900012, 900003);
    await later(3000);
    await press('Tentar agora', 250);
    check('as notas foram e os privados não: diz que o resto vai depois', site.scores[900016] === 60 && /^Não deu para salvar todos os jogos\./.test(status()), status());
    site.privateDown = false;
    await minute();
    check('o resto vai quando o Save State responde', site.private.has('900003'), dump());
    privateInSteam(900002, 900012);
    await later(3000);

    const reads = asked('private');
    const saves = backend.syncSaves;
    const notes = asked('notes');
    await minute();
    await minute();
    check('sem novidade, não lê, não anota e não grava de novo', asked('private') === reads && asked('notes') === notes && backend.syncSaves <= saves + 1 && site.calls.at(-1).startsWith('read'), `${dump()} ${saves} ${backend.syncSaves}`);
    window.dispatchEvent(new Event('focus'));
    await wait(100);
    const before = asked('read');
    advance(10_000);
    window.dispatchEvent(new Event('focus'));
    await wait(150);
    check('voltar para a janela confere na hora', asked('read') === before + 1, `${before} ${asked('read')}`);

    let copied = '';
    stubClipboard(async (t) => { copied = t; });
    copyButton(m.div)?.click();
    await wait(120);
    restoreClipboard();
    check('o relatório diz private=on, sem nomes nem números de jogos', /Save State: Ativo \(private=on window=visible\)/.test(copied) && !/Marina|9000\d\d|7656119/.test(copied) && !Object.values(D.apps).some((a) => copied.includes(a.name)), copied.match(/Save State:.*/)?.[0]);

    // ---------- Ocultos ----------
    await toggle(ADULT);
    await wait(150);
    onSite(() => { site.archived.delete('900004'); site.archived.delete('900015'); });
    await minute();
    check('trazidos de volta no site: saem de Ocultos, também o que tinha sido ocultado à mão', !inHidden(900004) && !inHidden(900015), dump());
    window.collectionStore.SetAppsAsHidden([900004], true);
    await later(3000);
    check('ocultar à mão na Steam arquiva no Save State', site.archived.has('900004') && inHidden(900004), dump());
    window.collectionStore.SetAppsAsHidden([900004], false);
    await later(31_000);
    check('tirar um arquivado de Ocultos não o desarquiva: ele volta', inHidden(900004) && site.archived.has('900004'), dump());
    window.collectionStore.SetAppsAsHidden([900010, 900012], true);
    await later(3000);
    check('um adulto ocultado à mão com os jogos à mostra também é arquivado; fora do Save State, espera', site.archived.has('900012') && !site.archived.has('900010') && file().toArchive['900010'] === true, dump());
    onSite(() => { site.scores[900010] = null; });
    await minute();
    check('adicionado ao Save State, é arquivado', site.archived.has('900010'), dump());
    onSite(() => { site.archived.clear(); });
    await minute();
    check('e tudo volta quando o site traz de volta', !inHidden(900004) && !inHidden(900010) && !inHidden(900012), dump());

    const devices = 'Esconder em outros aparelhos';
    await toggle(devices);
    await toggle(ADULT);
    await later(31_000);
    await minute();
    check('com "Esconder em outros aparelhos", os escondidos entram em Ocultos e nas anotações da conta', inHidden(900002, 900010, 900012) && site.hidden[STEAM_A][900012] === 'private', JSON.stringify(site.hidden));
    // Outro PC conectado colocou 900005 em Ocultos: a nuvem traz o jogo, e a conta diz por quê.
    onSite(() => { site.private.add('900005'); site.hidden[STEAM_A][900005] = 'private'; });
    hidden.AddApps([ov(900005)]);
    await minute();
    check('o que outro PC colocou não é arquivado', !site.archived.has('900005') && !asked('archive 5'), dump());
    await toggle(devices);
    await wait(100);
    check('desligar a opção aqui tira os jogos de Ocultos', !inHidden(900012) && !inHidden(900005) && gone(900012), dump());
    await minute();
    site.hidden[STEAM_A][900005] = 'private';
    hidden.AddApps([ov(900005)]);
    await minute();
    await toggle(ADULT);
    await later(31_000);
    await minute();
    check('mostrar tira de Ocultos também o que outro PC colocou', !inHidden(900005) && !site.archived.has('900005') && !Object.values(site.hidden[STEAM_A]).includes('private'), JSON.stringify(site.hidden) + dump());

    // ---------- outro usuário e desconectar ----------
    window.App.m_CurrentUser.strSteamID = STEAM_B;
    const quiet = site.calls.length;
    await panic();
    privateInSteam(900002);
    await minute();
    check('outro usuário da Steam: nada sai', site.calls.length === quiet, site.calls.slice(quiet).join());
    window.App.m_CurrentUser.strSteamID = STEAM_A;
    privateInSteam(900002, 900012);
    await later(301_000);
    mount(h(H.StatusPicker, { overview: { appid: 900003 } })).unmount();
    await wait(700);
    check('de volta: continua', site.calls.length > quiet && /^Conectado como/.test(status()), status());
    onSite(() => { site.archived.add('900004'); });
    if (!gone(900010)) await toggle(ADULT);
    await minute();
    await later(31_000);
    await press('Desconectar');
    check('desconectar diz que os privados continuam', /os jogos privados continuam privados/.test(status()), status());
    const kept = there();
    await press('Desconectar', 200);
    await minute();
    check('desconectado: os arquivados continuam em Ocultos', inHidden(900004), dump());
    check('desconectado: nada reaparece sozinho, nem fica timer', gone(900006, 900010) && there() === kept && longTimers.size === 0, `${there()} ${longTimers.size}`);
    await toggle(ADULT);
    await later(0);
    await toggle(ADULT);
    await wait(60);
    check('depois de a pessoa mostrar os jogos, valem só os escondidos daqui', shown(900006) && gone(900010));
    await toggle(ADULT);

    // ---------- a primeira conexão com tudo ----------
    // A conta já esconde os privados; aqui eles estão à vista.
    await later(0);
    site.hide = true;
    site.hiddenAt = Date.now();
    await press('Conectar');
    await allow();
    check('um resumo só, com as notas e os privados', /^Conectado como Marina Alves\./.test(status()) && /A sua conta está escondendo os jogos privados, então confirmar também os esconde neste PC/.test(text()) && buttons() === 'Confirmar mudanças | Agora não', text());
    check('o botão de confirmar aponta para o que muda', /^Conectado como.*A sua conta está escondendo/.test(card().querySelector('button').getAttribute('aria-describedby').split(' ').map((id) => document.getElementById(id).textContent).join(' ')));
    check('antes de confirmar, nada some', shown(900006, 900010));
    await press('Confirmar mudanças', 400);
    check('confirmado: esconde aqui o que a conta esconde', gone(900006, 900010, 900012) && there() === kept, there());

    // ---------- permitir de novo com outra conta ----------
    await press('Desconectar');
    await press('Desconectar', 200);
    await press('Conectar');
    await allow(true);
    await press('Começar a sincronizar', 300);
    await press('Permitir no savestate.gg');
    site.name = 'Outra Conta';
    site.private.clear();
    site.scores = { 900003: 10, 900012: null };
    site.version += 5;
    const local = backend.scoresFile;
    const sent = site.sent.length;
    await allow();
    check('outra conta: volta ao resumo completo, sem mexer nas notas', /^Conectado como Outra Conta\./.test(status()) && /vale a do Save State/.test(text()) && backend.scoresFile === local && site.sent.length === sent, text());
    await press('Agora não');
    await minute();
    check('sem confirmar, as notas esperam', backend.scoresFile === local && site.sent.length === sent && /Nada é sincronizado/.test(status()), status());
    m.unmount();

    out.unshift(`${fails === 0 ? 'ALL PASS' : `${fails} FAIL`} (${out.length} checks)`);
    document.title = fails === 0 ? 'PASS' : 'FAIL';
    document.getElementById('results').textContent = out.join('\n');
  }

  // As telas dos jogos privados (#settings-sync-private-<tela>).
  async function showPrivateScreen(screen, press) {
    const toggle = (label) => [fieldOf(document, label[0]), fieldOf(document, label[1])].find(Boolean).querySelector('[data-toggle]').click();
    window.cloudStorageInternalState.m_nLastSuccessfulSyncTime = 1;
    if (screen === 'none') window.appStore.UpdatePrivateApps(new Set());
    else if (!['hides-now', 'partly'].includes(screen)) toggle(['Esconder jogos privados', 'Hide private games']);
    if (screen === 'one' || screen === 'hides-now') site.scores[900012] = null;
    if (screen === 'many') for (const id of [900010, 900012]) site.scores[id] = null;
    if (screen === 'many') site.archived = new Set(['900004', '900005', '900009']);
    if (screen === 'first') site.archived = new Set(['900004']);
    if (screen === 'none') site.archived = new Set(['900015']);
    if (screen === 'hides-now') site.hide = true;
    if (screen === 'first') site.private = new Set(['900006', '900015']);
    const allow = async (ok, ms = 150) => {
      site.privateOk = ok;
      site.answer = 'connected';
      advance(5000);
      await wait(ms);
    };
    await press();
    if (screen === 'first') return allow(true);
    await allow(false);
    await press(0, 300);
    if (screen === 'scores-only') return;
    await press();
    if (screen === 'refused') {
      site.answer = 'refused';
      advance(5000);
      return wait(150);
    }
    await allow(true);
    if (['none', 'one', 'many', 'later', 'hides-now'].includes(screen)) return;
    if (screen === 'unconfirmed') return press(1);
    site.privateDown = screen === 'partly';
    await press(0, 300);
  }

  // Cada tela do card de sincronizar, para as imagens (#settings-sync-<tela>).
  async function showSyncScreen(screen) {
    const press = async (n = 0, ms = 120) => {
      syncCard(document).querySelectorAll('button')[n].click();
      await wait(ms);
    };
    if (screen === 'off') return;
    if (screen.startsWith('private-')) return showPrivateScreen(screen.slice('private-'.length), press);
    if (screen === 'unreachable') site.offline = true;
    if (screen === 'too-many') site.tooMany = true;
    if (screen === 'nothing') site.scores = {};
    if (screen === 'nothing') window.__backend.scoresFile = '';
    await press();
    if (['code', 'unreachable', 'too-many'].includes(screen)) return;
    site.answer = ['refused', 'expired'].includes(screen) ? screen : 'connected';
    advance(5000);
    await wait(150);
    if (['refused', 'expired', 'summary', 'nothing'].includes(screen)) return;
    if (screen === 'postponed') return press(1);
    await press(0, 300);
    if (screen === 'synced') return;
    if (screen === 'other-user') window.App.m_CurrentUser.strSteamID = STEAM_B;
    if (screen === 'offline') site.offline = true;
    if (screen === 'ended') site.revoked = true;
    if (screen === 'leaving') return syncCard(document).querySelector('[data-leave]').click();
    await press(0, 200);
  }

  // A Steam abriu sem os patches (#patches-missing): o diagnóstico acusa em vez de ficar em "Aguardando".
  // Depois a Steam "carrega" mais código: primeiro sem dois patches, depois com todos.
  async function runPatchTests() {
    const out = [];
    let fails = 0;
    const check = (name, cond, extra) => {
      if (!cond) fails++;
      out.push(`${cond ? 'PASS' : 'FAIL'}  ${name}${extra ? `  — ${extra}` : ''}`);
    };
    localStorage.setItem('save-state-steam:row-art', JSON.stringify('banner'));
    const surfaces = ['Selo na lista', 'Seletor do jogo', 'Menu Status', 'Tamanho das capas', 'Botão de pânico', 'Imagens na lista'];
    const show = async () => {
      const s = mount(settingsPanel().content);
      await wait(); // o relatório espera as versões do Millennium e da Steam
      await openDiag(s.div);
      return s;
    };

    let s = await show();
    const row = diagOf(s.div, 'Patches na Steam');
    check('sem patches: a linha Patches na Steam mostra o erro e o que fazer',
      row?.tone === 'error' && row.value === 'Não aplicados' && /abriu sem as mudanças da extensão/.test(row.hint) && /Steam → Sair/.test(row.hint), JSON.stringify(row));
    const first = s.div.querySelector('.ss-diag-row .ss-diag-label')?.textContent;
    check('sem patches: é a primeira linha do diagnóstico', first === 'Patches na Steam', first);
    const rows = surfaces.map((label) => [label, diagOf(s.div, label)]);
    check('sem patches: as partes que dependem deles mostram Não aplicado, não Aguardando',
      rows.every(([, d]) => d?.tone === 'error' && d.value === 'Não aplicado'), JSON.stringify(rows));
    check('sem patches: o resumo acusa problema e abre os detalhes sozinho', diagOf(s.div, 'Diagnóstico')?.tone === 'error' && diagToggle(s.div)?.getAttribute('aria-expanded') === 'true', JSON.stringify(diagOf(s.div, 'Diagnóstico')));
    check('sem patches: o atalho (que não depende de patch) continua normal', diagOf(s.div, 'Atalho Ctrl+Shift+A')?.value !== 'Não aplicado', JSON.stringify(diagOf(s.div, 'Atalho Ctrl+Shift+A')));
    let copied = null;
    stubClipboard(async (text) => {
      copied = text;
    });
    copyButton(s.div)?.click();
    await wait();
    const lines = String(copied).split('\n');
    check('sem patches: o relatório diz quais faltam', lines.includes('! Patches na Steam: Não aplicados (0/9 missing=1,2,3,4,5,6,7,8,9)'), lines.find((l) => l.includes('Patches')) ?? String(copied).slice(0, 200));
    check('sem patches: o relatório diz qual patch falta a cada parte', lines.includes('! Seletor do jogo: Não aplicado (patch 2)') && lines.includes('! Imagens na lista: Não aplicado (patch 1,4,5,8)'),
      lines.filter((l) => /Seletor|Imagens/.test(l)).join(' | '));
    restoreClipboard();
    s.unmount();

    // A Steam muda: tudo encaixa menos o tamanho das capas (6) e o sino (9).
    window.webpackChunksteamui.push(steamChunk([4000], PATCH_HOOKS.filter((n) => n !== 'CoverSizePicker' && n !== 'NotificationMenu')));
    s = await show();
    const partial = diagOf(s.div, 'Patches na Steam');
    check('Steam mudou: a linha mostra quantos entraram e pede atualização da extensão',
      partial?.tone === 'error' && partial.value === '7 de 9' && /Esta versão da Steam mudou/.test(partial.hint), JSON.stringify(partial));
    check('Steam mudou: só o tamanho das capas fica Não aplicado',
      diagOf(s.div, 'Tamanho das capas')?.value === 'Não aplicado' && diagOf(s.div, 'Seletor do jogo')?.value === 'Aguardando', `${diagOf(s.div, 'Tamanho das capas')?.value} | ${diagOf(s.div, 'Seletor do jogo')?.value}`);
    s.unmount();

    // Uma parte que a Steam chamou conta como ativa, mesmo sem achar o trecho dela.
    const H = hooks();
    mount(h(H.CoverSizePicker, {})).unmount();
    s = await show();
    const called = diagOf(s.div, 'Tamanho das capas');
    check('parte já chamada pela Steam deixa de ser Não aplicado', called && called.value !== 'Não aplicado' && called.tone !== 'waiting', JSON.stringify(called));
    s.unmount();

    window.webpackChunksteamui.push(steamChunk([4001], ['CoverSizePicker', 'NotificationMenu']));
    s = await show();
    const ok = diagOf(s.div, 'Patches na Steam');
    check('com todos os patches: Ativo, sem dica', ok?.tone === 'ok' && ok.value === 'Ativo' && !ok.hint, JSON.stringify(ok));
    check('com todos os patches: as partes voltam a Aguardando até a Steam desenhar', diagOf(s.div, 'Seletor do jogo')?.value === 'Aguardando', JSON.stringify(diagOf(s.div, 'Seletor do jogo')));
    s.unmount();

    // Sem o código da Steam (outro formato de módulos), não dá para afirmar nada.
    const saved = window.webpackChunksteamui;
    delete window.webpackChunksteamui;
    s = await show();
    check('sem webpackChunksteamui: depois de achar todos, o resultado fica guardado', diagOf(s.div, 'Patches na Steam')?.tone === 'ok', JSON.stringify(diagOf(s.div, 'Patches na Steam')));
    s.unmount();
    window.webpackChunksteamui = saved;

    out.unshift(`${fails === 0 ? 'ALL PASS' : `${fails} FAIL`} (${out.length} checks)`);
    document.title = fails === 0 ? 'PASS' : 'FAIL';
    document.getElementById('results').textContent = out.join('\n');
  }

  // A Steam com módulos ES (#patches-esm): sem webpackChunksteamui, o diagnóstico lê o texto dos
  // arquivos de código que a página carregou e só afirma o que o texto prova.
  async function runEsmPatchTests() {
    const out = [];
    let fails = 0;
    const check = (name, cond, extra) => {
      if (!cond) fails++;
      out.push(`${cond ? 'PASS' : 'FAIL'}  ${name}${extra ? `  — ${extra}` : ''}`);
    };
    const show = async () => {
      const s = mount(settingsPanel().content);
      await wait();
      await openDiag(s.div);
      return s;
    };
    const fileUrl = (hash) => `https://steamloopback.host/chunk~${hash}.js?contenthash=x`;
    const patches = (s) => diagOf(s.div, 'Patches na Steam');
    const picker = (s) => diagOf(s.div, 'Seletor do jogo');

    check('módulos ES: sem webpackChunksteamui na página', !('webpackChunksteamui' in window));
    let s = await show();
    check('nenhum arquivo da Steam carregado: Sem checagem, e as partes em Aguardando',
      patches(s)?.value === 'Sem checagem' && picker(s)?.value === 'Aguardando', `${JSON.stringify(patches(s))} | ${picker(s)?.value}`);
    s.unmount();

    // Um arquivo da biblioteca sem nenhum marcador: pode ser uma cópia sem os patches, então não acusa.
    let release;
    esmGate = new Promise((r) => {
      release = r;
    });
    esmFiles.set(fileUrl('a1b2c3d401'), esmSource([]));
    esmFiles.set('https://steamloopback.host/library.js?contenthash=x', esmSource(PATCH_HOOKS));
    s = await show();
    check('enquanto lê os arquivos: Carregando', patches(s)?.tone === 'waiting' && patches(s)?.value === 'Carregando', JSON.stringify(patches(s)));
    release();
    esmGate = null;
    await wait(80);
    check('lido sem nenhum marcador: Sem checagem, sem acusar falta, e o painel atualiza sozinho',
      patches(s)?.value === 'Sem checagem' && picker(s)?.value === 'Aguardando', `${JSON.stringify(patches(s))} | ${picker(s)?.value}`);
    check('só os arquivos chunk~ e sp.js da Steam são lidos (library.js não)', window.__esmReads === 1, String(window.__esmReads));
    s.unmount();

    // A Steam carrega outro arquivo, com 7 dos 9 patches: falta o tamanho das capas e o sino.
    esmFiles.set(fileUrl('a1b2c3d402'), esmSource(PATCH_HOOKS.filter((n) => n !== 'CoverSizePicker' && n !== 'NotificationMenu')));
    s = await show();
    await wait(80);
    check('com marcadores no texto: mostra quantos entraram', patches(s)?.tone === 'error' && patches(s)?.value === '7 de 9', JSON.stringify(patches(s)));
    check('com marcadores no texto: só o tamanho das capas fica Não aplicado',
      diagOf(s.div, 'Tamanho das capas')?.value === 'Não aplicado' && picker(s)?.value === 'Aguardando', `${diagOf(s.div, 'Tamanho das capas')?.value} | ${picker(s)?.value}`);
    check('cada arquivo é lido uma vez só', window.__esmReads === 2, String(window.__esmReads));
    s.unmount();

    esmFiles.set(fileUrl('a1b2c3d403'), esmSource(['CoverSizePicker', 'NotificationMenu']));
    s = await show();
    await wait(80);
    check('com todos os patches no texto: Ativo', patches(s)?.tone === 'ok' && patches(s)?.value === 'Ativo', JSON.stringify(patches(s)));
    s.unmount();

    esmFiles.set(fileUrl('a1b2c3d404'), esmSource([]));
    s = await show();
    await wait(80);
    check('depois de achar todos, não lê mais nada', patches(s)?.value === 'Ativo' && window.__esmReads === 3, String(window.__esmReads));
    s.unmount();

    out.unshift(`${fails === 0 ? 'ALL PASS' : `${fails} FAIL`} (${out.length} checks)`);
    document.title = fails === 0 ? 'PASS' : 'FAIL';
    document.getElementById('results').textContent = out.join('\n');
  }

  // Painel de configurações em quatro estados, dentro de uma imitação do drawer do Millennium (harness.css).
  //   settings-fresh: Steam acabou de abrir (diagnóstico recolhido)
  //   settings: tudo funcionando, com os detalhes, a lista de jogos adultos abertos e o CSV salvo
  //   settings-problems: erro no selo, menu sem peças, coleção travada, um jogo em dois status e o CSV sem gravar
  //   settings-copy-failed: cópia negada, relatório para copiar à mão
  //   settings-steam-hidden: jogos também em Ocultos · -waiting: aguardando a nuvem · -failed: a Steam não deixou
  //     · -stuck: ao mostrar, a Steam não tirou os jogos de Ocultos
  //   settings-unpatched: a Steam abriu sem os patches (nada inserido por eles foi desenhado)
  async function renderSettings(mode) {
    document.getElementById('results').remove();
    const H = hooks();
    const appid = firstOf('PLAYING');
    if (mode === 'settings-problems') {
      // só na simulação: o mesmo jogo também em BACKLOG, sem passar pelo AddApps (antes de a Steam desenhar)
      byName('BACKLOG').m_setAddedManually.add(appid);
      byName('BACKLOG').UpdateAllApps();
    }
    if (mode !== 'settings-fresh' && mode !== 'settings-unpatched') {
      // O que a Steam desenha antes de o usuário abrir as configurações.
      const seen = mount(hs(R.Fragment, {
        children: [
          h(Row, { key: 'row', appid, installed: true }),
          h(H.StatusPicker, { key: 'picker', overview: { appid } }),
          h(R.Fragment, { key: 'menu', children: H.ContextMenuItems({ ...steamMenu(), apps: [{ appid }] }) }),
        ],
      }));
      seen.unmount();
    }
    if (mode === 'settings-problems') {
      mount(h(H.RowBadge, { item: brokenItem })).unmount();
      H.ContextMenuItems({ submenu: Submenu, apps: [{ appid }] });
    }
    const root = RDC.createRoot(document.getElementById('root'));
    RD.flushSync(() => root.render(h('div', { className: 'h-settings', children: settingsPanel().content })));
    await wait(300); // checagem periódica, gancho do exclusivo e versões
    if (mode === 'settings-fresh') {
      // quem acabou de instalar: a sugestão de uso aberta
      document.querySelector('.ss-set')?.closest('[data-field]')?.querySelector('.ss-set-link')?.click();
      await wait(80);
    }
    if (mode === 'settings') {
      // as duas automações ligadas (pausa em 30 dias), uma coleção desligada pelo usuário, detalhes e lista de jogos adultos abertos
      const playField = fieldOf(document.body, 'Mover para PLAYING ao abrir') ?? fieldOf(document.body, 'Move to PLAYING on launch');
      playField?.querySelector('[data-toggle]')?.click();
      const select = document.querySelector('[data-dropdown]');
      if (select) {
        select.value = '30';
        select.dispatchEvent(new Event('change', { bubbles: true }));
      }
      [...document.querySelectorAll('.ss-set-row')].find((r) => r.querySelector('.ss-set-name')?.textContent === 'IGNORED')?.querySelector('[data-toggle]')?.click();
      document.querySelector('.ss-diag-head .ss-set-link')?.click();
      const adultField = fieldOf(document.body, 'Esconder jogos privados') ?? fieldOf(document.body, 'Hide private games');
      adultField?.querySelector('.ss-set-link')?.click();
      await wait(80);
    }
    if (mode === 'settings' || mode === 'settings-problems') {
      // CSV exportado: gravado (settings) ou o backend não gravou (settings-problems)
      window.__backend.mode = mode === 'settings' ? 'ok' : 'empty';
      const exportField = fieldOf(document.body, 'Exportar lista de jogos') ?? fieldOf(document.body, 'Export game list');
      exportField?.querySelector('[data-dialog-button]')?.click();
      await wait(80);
    }
    if (STEAM_HIDDEN) {
      if (mode === 'settings-steam-hidden-failed') window.collectionStore.GetCollection('hidden').bAllowsDragAndDrop = false;
      if (mode !== 'settings-steam-hidden-waiting') window.cloudStorageInternalState.m_nLastSuccessfulSyncTime = 1;
      advance(16_000);
      if (mode === 'settings-steam-hidden-stuck') {
        window.collectionStore.GetCollection('hidden').bAllowsDragAndDrop = false;
        (fieldOf(document.body, 'Esconder jogos privados') ?? fieldOf(document.body, 'Hide private games')).querySelector('[data-toggle]').click();
      }
      document.querySelector('.ss-diag-head .ss-set-link')?.click();
      await wait(80);
    }
    if (SYNC) await showSyncScreen(mode.slice('settings-sync-'.length));
    if (mode === 'settings-copy-failed') {
      stubClipboard(null);
      document.execCommand = () => false;
      copyButton(document.body)?.click();
      await wait(80);
    }
    document.body.dataset.ready = 'true';
  }

  window.__harnessMain = function () {
    const mode = location.hash.slice(1) || 'test';
    setTimeout(() => {
      if (mode === 'test') runTests().catch((e) => { document.title = 'FAIL'; document.getElementById('results').textContent = 'ERRO: ' + (e && e.stack || e); });
      else if (mode === 'patches-missing') runPatchTests().catch((e) => { document.title = 'FAIL'; document.getElementById('results').textContent = 'ERRO: ' + (e && e.stack || e); });
      else if (mode === 'patches-esm') runEsmPatchTests().catch((e) => { document.title = 'FAIL'; document.getElementById('results').textContent = 'ERRO: ' + (e && e.stack || e); });
      else if (mode === 'scores-locked') runScoreLockTests().catch((e) => { document.title = 'FAIL'; document.getElementById('results').textContent = 'ERRO: ' + (e && e.stack || e); });
      else if (mode === 'score-sync') runSyncTests().catch((e) => { document.title = 'FAIL'; document.getElementById('results').textContent = 'ERRO: ' + (e && e.stack || e); });
      else if (mode === 'score-sync-private') runPrivateSyncTests().catch((e) => { document.title = 'FAIL'; document.getElementById('results').textContent = 'ERRO: ' + (e && e.stack || e); });
      else if (mode === 'steam-hidden') runSteamHiddenTests().catch((e) => { document.title = 'FAIL'; document.getElementById('results').textContent = 'ERRO: ' + (e && e.stack || e); });
      else if (mode.startsWith('start-hidden')) runStartTests(mode).catch((e) => { document.title = 'FAIL'; document.getElementById('results').textContent = 'ERRO: ' + (e && e.stack || e); });
      else if (mode.startsWith('settings')) renderSettings(mode);
      else if (mode === 'context') renderContextMenu();
      else renderVisual(mode === 'conflict');
    }, 100);
  };
  // Steam abrindo com "esconder ao abrir a Steam" ligado, depois de uma sessão que terminou mostrando os jogos.
  // start-hidden: o backend (backend/main.lua) já ligou o filtro e marcou a hora · no-backend: ele não agiu
  // (a marca é de três dias atrás).
  if (location.hash.startsWith('#start-hidden')) {
    localStorage.setItem('save-state-steam:hide-on-start', 'true');
    localStorage.setItem('save-state-steam:hide-adult', 'false');
    pluginConfigStore[window.__PLUGIN_ID] = location.hash === '#start-hidden'
      ? { hideOnStart: true, hideAdult: true, hiddenOnStartAt: Date.now() - 5000 }
      : { hideOnStart: true, hideAdult: false, hiddenOnStartAt: Date.now() - 3 * 86_400_000 };
  }
  if (STEAM_HIDDEN) {
    for (const name of ['hide-adult', 'hide-private', 'hide-in-steam']) localStorage.setItem('save-state-steam:' + name, 'true');
    const hidden = window.collectionStore.GetCollection('hidden');
    hidden.m_setAddedManually.add(900010);
    hidden.UpdateAllApps();
  }
  if (location.hash === '#test') {
    storageReady = false;
    localStorage.setItem('shelf-status:enforce-exclusive', 'true');
    localStorage.setItem('shelf-status:remembered-status-ids', '["test-legacy"]');
    localStorage.setItem('shelf-status:collection-overrides', '{"test-legacy":false}');
    localStorage.setItem('shelf-status:hide-adult', 'true');
    localStorage.setItem('save-state-steam:hide-adult', 'false');
  }
})();
