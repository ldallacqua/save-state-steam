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
  const PATCH_HOOKS = ['PanicButton', 'NotificationMenu'];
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

  const STEAM_A = '76561190000000001';
  window.App = { m_CurrentUser: { strSteamID: STEAM_A } };
  // A primeira sincronização da nuvem ainda não terminou: até lá a extensão não grava nada por conta própria.
  window.cloudStorageInternalState = { m_nLastSuccessfulSyncTime: undefined, m_nRequestFailures: 0 };
  window.MILLENNIUM_API = { definePlugin: (fn) => fn, Field, Toggle, DialogButton, pluginConfig, subscribePluginConfig };
  window.MILLENNIUM_SIDEBAR_NAVIGATION_PANELS = {}; // onde o Millennium guarda o painel de configurações

  // Versões fictícias para o relatório de diagnóstico (onde o Millennium e a Steam as publicam).
  const ENV = { millennium: '9.9.9-test', api: '1.1.2-test', steam: 1765000000, steamDate: 'Dec 1 2026', os: 'Windows 11' };
  window.PLUGIN_LIST = { core: { version: ENV.millennium } };
  window.MILLENNIUM_FRONTEND_LIB_VERSION = ENV.api;
  window.SteamClient = {
    System: {
      GetSystemInfo: async () => ({ nSteamVersion: ENV.steam, sSteamBuildDate: ENV.steamDate, sOSName: ENV.os, sHostname: 'nao-deve-aparecer' }),
    },
  };

  // MobX, como na Steam (sp.js chama configure({enforceActions:"never"}))
  const mobx = __require('mobx');
  mobx.configure({ enforceActions: 'never' });

  // ---------- coleções simuladas, com a mesma lógica do cliente (AddApps → Save → UpdateAllApps) ----------
  const D = window.__DATA;
  const saves = [];

  // Relógio dos modos steam-hidden: a checagem de Ocultos (a cada 1,5 s) só roda com advance(), duas vezes,
  // como quem olha de novo antes de seguir o que outro PC fez.
  let clockOffset = 0;
  const ticks = [];
  const STEAM_HIDDEN = location.hash.includes('steam-hidden');
  if (STEAM_HIDDEN) {
    const realNow = Date.now.bind(Date);
    const realInterval = window.setInterval.bind(window);
    Date.now = () => realNow() + clockOffset;
    window.setInterval = (fn, ms, ...args) => (ms === 1500 ? ticks.push(fn) : realInterval(fn, ms, ...args));
  }
  const advance = (ms) => {
    clockOffset += ms;
    for (let i = 0; i < 2; i++) ticks.forEach((fn) => fn());
  };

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
  const byName = (n) => cols.find((c) => c.m_strName === n);
  const ov = (id) => window.appStore.GetAppOverviewByAppID(id);
  const wait = (ms = 60) => new Promise((r) => setTimeout(r, ms));
  const hooks = () => window.PLUGIN_LIST[window.__PLUGIN_ID].SaveStateHooks;
  function mount(el) {
    const div = document.createElement('div');
    document.body.appendChild(div);
    const root = RDC.createRoot(div);
    RD.flushSync(() => root.render(el));
    return { div, root, unmount: () => { root.unmount(); div.remove(); } };
  }

  /** Anota cada checagem e, no fim, mostra o resultado na página. */
  function report() {
    const out = [];
    let fails = 0;
    return {
      out,
      check(name, cond, extra) {
        if (!cond) fails++;
        out.push(`${cond ? 'PASS' : 'FAIL'}  ${name}${extra ? `  — ${extra}` : ''}`);
      },
      finish() {
        out.unshift(`${fails === 0 ? 'ALL PASS' : `${fails} FAIL`} (${out.length} checks)`);
        document.getElementById('results').textContent = out.join('\n');
        document.title = fails === 0 ? 'PASS' : 'FAIL';
      },
    };
  }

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
  // =====================================================================
  // testes de comportamento
  // =====================================================================
  async function runTests() {
    const { check, finish } = report();
    const H = hooks();
    check('plugin exportou só o botão de pânico e o menu do sino', !!H && Object.keys(H).sort().join() === 'NotificationMenu,PanicButton', Object.keys(H ?? {}).join());
    check('migração preserva as chaves antigas e as preferências já renomeadas',
      localStorage.getItem('shelf-status:hide-adult') === 'true' && localStorage.getItem('save-state-steam:hide-adult') === 'false');

    const early = mount(settingsPanel().content);
    await wait();
    check('steam inicializando: o painel abre sem acessar o getter prematuramente', !!diagCard(early.div) && collectionReads === 0, String(collectionReads));
    check('diagnóstico começa recolhido quando nada está errado',
      diagToggle(early.div)?.getAttribute('aria-expanded') === 'false' && !early.div.querySelector('.ss-diag-row'));
    await openDiag(early.div);
    check('diagnóstico antes da Steam carregar: carregando, nada com erro',
      diagOf(early.div, 'Filtro adulto')?.value === 'Carregando' && diagOf(early.div, 'Coleção Ignored')?.value === 'Carregando' &&
      diagOf(early.div, 'Diagnóstico')?.value === 'Nada de errado até agora', JSON.stringify(diagOf(early.div, 'Diagnóstico')));
    check('diagnóstico diz uma vez só como conferir o que ainda não apareceu', early.div.querySelectorAll('.ss-diag-tip').length === 1);
    early.unmount();
    storageReady = true;
    await wait(1200);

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
    let m = mount(panel.content);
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
    check('o jogo continua na coleção (nenhuma coleção é gravada)', colWithAdult.apps.has(adultId) && saves.length === savesBefore, `saves ${savesBefore} → ${saves.length}`);
    check('antes da primeira sincronização da nuvem, Ocultos não muda', JSON.stringify([...(hiddenCol?.m_setAddedManually || [])]) === hiddenBefore);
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

    // 17) botão de pânico no topo da lista de jogos (patch 1): esconde os jogos adultos na hora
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
      check('a descrição do filtro fala da Loja e do sino',
        /os adultos também saem da Loja e dos avisos de promoção no sino/.test(fieldOf(m.div, 'Esconder jogos privados')?.textContent ?? ''));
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

    // 13) diagnóstico e relatório
    {
      m = mount(settingsPanel().content);
      await wait(80);
      await openDiag(m.div);
      const diag = (label) => diagOf(m.div, label);
      const active = ['Patches na Steam', 'Botão de pânico', 'Atalho Ctrl+Shift+A'];
      check('diagnóstico: o que já apareceu fica Ativo', active.every((l) => diag(l)?.tone === 'ok'), active.map((l) => `${l}=${diag(l)?.value}`).join(', '));
      const off = ['Filtro adulto', 'Jogos privados', 'Coleção Ocultos', 'Filtro no sino', 'Filtro na Loja', 'Esconder ao abrir'];
      check('diagnóstico: com os jogos à mostra, o filtro inteiro aparece Desligado', off.every((l) => diag(l)?.value === 'Desligado'), off.map((l) => `${l}=${diag(l)?.value}`).join(', '));
      check('diagnóstico: a coleção Ignored aparece com o número de jogos', diag('Coleção Ignored')?.value === '1 jogo', JSON.stringify(diag('Coleção Ignored')));
      check('diagnóstico: o resumo diz que tudo funciona', diag('Diagnóstico')?.value === 'Tudo funcionando' && diag('Diagnóstico').tone === 'ok', JSON.stringify(diag('Diagnóstico')));
      diagToggle(m.div)?.click();
      await wait();
      check('"Fechar detalhes" recolhe as linhas e mantém o resumo', !m.div.querySelector('.ss-diag-row') && diagToggle(m.div)?.textContent === 'Detalhes' && !!diag('Diagnóstico'));

      let copied = null;
      stubClipboard(async (text) => { copied = text; });
      copyButton(m.div)?.click();
      await wait();
      check('Copiar relatório leva as versões da extensão, do Millennium e da Steam', !!copied &&
        copied.startsWith(`Save State for Steam ${window.__PLUGIN_VERSION}\n`) &&
        copied.includes(`Millennium ${ENV.millennium} (API ${ENV.api})`) &&
        copied.includes(`Steam ${ENV.steam} (${ENV.steamDate}) · ${ENV.os}`), JSON.stringify(copied));
      // "Ignored" é o nome que a extensão pede, igual para todo mundo: a linha do relatório pode dizê-lo.
      const leaked = [...Object.values(D.apps).map((a) => a.name), ...D.collections.map((c) => c.name).filter((n) => n !== 'Ocultos'), 'nao-deve-aparecer'].filter((n) => copied?.includes(n));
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

      // Um erro numa parte da UI: o Boundary desliga só ela (por último: fica até reiniciar).
      fieldOf(m.div, 'Esconder jogos privados').querySelector('[data-toggle]').click();
      await wait();
      const error = console.error;
      console.error = () => {};
      const broken = mount(h(H.NotificationMenu, { ssMenu: () => h('p', { children: 'menu da Steam' }), ssGroups: null }));
      await wait();
      console.error = error;
      check('erro no filtro do sino: o menu da Steam aparece no lugar', broken.div.textContent === 'menu da Steam', broken.div.innerHTML);
      broken.unmount();
      await openDiag(m.div);
      const bell = diag('Filtro no sino');
      check('diagnóstico mostra o erro e o que ele significa', bell?.tone === 'error' && bell.value === 'Com erro' && bell.hint.includes('reiniciar a Steam'), JSON.stringify(bell));
      copied = null;
      stubClipboard(async (text) => { copied = text; });
      copyButton(m.div)?.click();
      await wait();
      check('relatório traz a mensagem do erro', /Filtro no sino: Com erro \(TypeError: /.test(copied ?? ''), JSON.stringify(copied));
      restoreClipboard();
      m.unmount();
    }

    finish();
  }

  // Steam abrindo com "esconder ao abrir a Steam" ligado (modos start-hidden e start-hidden-no-backend).
  async function runStartTests(mode) {
    const { check, finish } = report();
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

    finish();
  }

  // A coleção Ocultos da conta (modos steam-hidden*). Os jogos do filtro: 900010 (adulto), 900002 (privado) e
  // 900012 (os dois, e está em IGNORED). 900015 é um jogo comum que a pessoa ocultou.
  //   steam-hidden: a Steam abre com os jogos escondidos neste PC e nada em Ocultos
  //   steam-hidden-restart: outro PC mostrou os jogos enquanto este estava fechado
  //   steam-hidden-start: o mesmo, com "Esconder ao abrir a Steam" ligado
  //   steam-hidden-update: veio da versão 0.4, que tinha posto em Ocultos um jogo privado só no Save State (900016)
  async function runSteamHiddenTests(mode) {
    const { check, finish } = report();
    const cloud = window.cloudStorageInternalState;
    const hidden = window.collectionStore.GetCollection('hidden');
    const inHidden = () => [...hidden.apps].map((id) => id - 900000).sort((a, b) => a - b).join();
    const writes = () => saves.filter((id) => id === 'hidden').length;
    const list = (name) => JSON.parse(localStorage.getItem('save-state-steam:' + name) || '{}');
    const hiding = () => ov(900010).BIsAppBlocked();
    const privates = (...ids) => window.appStore.UpdatePrivateApps(new Set(ids));
    /** Outro aparelho mudou Ocultos: a Steam troca o conjunto inteiro, sem passar por AddApps/RemoveApps. */
    const synced = (...ids) => {
      hidden.m_setAddedManually = new Set(ids);
      hidden.UpdateAllApps();
    };
    await wait(300);
    const m = mount(settingsPanel().content);
    await wait(80);
    await openDiag(m.div);
    const card = () => fieldOf(m.div, 'Esconder jogos privados');
    const status = () => card().querySelector('[role="status"]').textContent;
    const diag = () => diagOf(m.div, 'Coleção Ocultos');
    const toggle = async () => {
      card().querySelector('[data-toggle]').click();
      await wait();
    };
    const later = async (ms = 31_000) => {
      advance(ms);
      await wait();
    };

    if (mode === 'steam-hidden-restart') {
      check('ao abrir, antes da nuvem: continua escondido e nada é gravado', hiding() && writes() === 0);
      cloud.m_nLastSuccessfulSyncTime = 1;
      await later();
      check('outro PC mostrou os jogos com este fechado: este mostra também, sem gravar',
        !hiding() && writes() === 0 && localStorage.getItem('save-state-steam:hide-adult') === 'false', `${writes()} · ${inHidden()}`);
      m.unmount();
      return finish();
    }
    if (mode === 'steam-hidden-start') {
      cloud.m_nLastSuccessfulSyncTime = 1;
      await later();
      check('"Esconder ao abrir a Steam" vale na conta, mesmo que outro PC tenha mostrado os jogos',
        hiding() && writes() === 1 && inHidden() === '2,10,12,15', `${writes()} · ${inHidden()}`);
      m.unmount();
      return finish();
    }
    if (mode === 'steam-hidden-update') {
      cloud.m_nLastSuccessfulSyncTime = 1;
      await later();
      check('vindo da 0.4: com tudo já em Ocultos, nada é gravado', hiding() && writes() === 0 && diag()?.tone === 'ok', inHidden());
      await toggle();
      check('vindo da 0.4: mostrar tira também o jogo que só o Save State tinha como privado, e não os de Ignored',
        inHidden() === '12,15' && writes() === 1, inHidden());
      check('vindo da 0.4: a lista antiga some', Object.keys(list('steam-hidden-apps')).length === 0);
      await later();
      await toggle();
      check('depois disso, esse jogo não entra mais em Ocultos', inHidden() === '2,10,12,15', inHidden());
      m.unmount();
      return finish();
    }

    // ---------- abrir ----------
    check('ao abrir: escondidos neste PC na hora, sem gravar nada na conta', hiding() && ov(900002).BIsAppBlocked() && writes() === 0);
    check('ao abrir: o card diz que está aguardando', /Aguardando/.test(status()) && diag()?.tone === 'waiting', status());
    await later();
    check('sem a primeira sincronização da nuvem, continua sem gravar', writes() === 0 && /Aguardando/.test(status()));
    cloud.m_nLastSuccessfulSyncTime = 1;
    await later();
    check('depois da sincronização, todos entram em Ocultos numa gravação só', writes() === 1 && inHidden() === '2,10,12,15', `${writes()} · ${inHidden()}`);
    check('com tudo certo, o card não diz mais nada e o diagnóstico fica Ativo', status() === '' && diag()?.tone === 'ok', status());
    await later(600_000);
    check('parado, não grava de novo', writes() === 1, String(writes()));

    // ---------- mostrar ----------
    const key = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ctrlKey: true, shiftKey: true, key: 'A', code: 'KeyA' });
    document.body.dispatchEvent(key);
    await wait();
    check('mostrar tira os adultos e os privados numa gravação, na hora', writes() === 2 && !hiding(), String(writes()));
    check('mostrar deixa em Ocultos o jogo da coleção Ignored, e o comum que a pessoa ocultou', inHidden() === '12,15', inHidden());
    check('o jogo de Ignored aparece nos jogos ocultos da Steam, para a pessoa tirar à mão', hidden.visibleApps.some((o) => o.appid === 900012));
    check('os outros voltam às coleções, com o cabeçalho certo', ui.headers[byName('MAYBE').id] === '(1)', ui.headers[byName('MAYBE').id]);
    hidden.RemoveApps([ov(900012)]);
    await later();
    check('tirado à mão de Ocultos, o jogo de Ignored fica fora enquanto os jogos estão à mostra', inHidden() === '15' && !hiding(), inHidden());

    // ---------- ligar e desligar várias vezes ----------
    let w = writes();
    await toggle();
    check('esconder de novo depois do intervalo grava na hora', writes() === w + 1 && inHidden() === '2,10,12,15');
    await toggle();
    w = writes();
    for (let i = 0; i < 9; i++) await toggle();
    check('ligar e desligar em sequência não grava nada, e esconde neste PC na hora', writes() === w && hiding() && /Aguardando/.test(status()), `${w} → ${writes()}`);
    await later();
    check('passado o intervalo, só o estado final vira uma gravação', writes() === w + 1 && inHidden() === '2,10,12,15', `${w} → ${writes()}`);

    // ---------- privados ----------
    await later();
    w = writes();
    privates(900002, 900012, 900004);
    await wait();
    check('marcar um jogo como privado o põe em Ocultos', writes() === w + 1 && inHidden() === '2,4,10,12,15', inHidden());
    privates(900002, 900012);
    await wait();
    check('desmarcar tira só ele', writes() === w + 2 && inHidden() === '2,10,12,15', inHidden());
    await later();
    byName('IGNORED').m_setAddedManually.add(900004);
    byName('IGNORED').UpdateAllApps();
    privates(900002, 900012, 900004);
    await wait();
    privates(900002, 900012);
    await later();
    check('desmarcar um jogo que está em Ignored o deixa em Ocultos', inHidden() === '2,4,10,12,15', inHidden());
    byName('IGNORED').m_setAddedManually.delete(900004);
    byName('IGNORED').UpdateAllApps();
    privates(900002, 900012, 900004);
    await later();
    w = writes();
    privates();
    await later();
    check('a lista de privados inteira some de uma vez: é a Steam que ainda não a trouxe, e nada sai', writes() === w && inHidden() === '2,4,10,12,15', inHidden());
    await toggle();
    check('se ela sumiu mesmo, mostrar traz esses jogos de volta', inHidden() === '12,15', inHidden());
    await toggle();
    privates(900002, 900012, 900004);
    await later();

    // ---------- outro PC ----------
    await later();
    w = writes();
    synced(900010, 900012, 900004, 900015);
    await later(1000);
    check('um jogo só tirado de Ocultos por outro aparelho volta para lá, e os jogos continuam escondidos', hiding() && inHidden() === '2,4,10,12,15', inHidden());
    await later();
    w = writes();
    synced(900012, 900015);
    await later(1000);
    check('outro PC mostrou os jogos: este mostra também, sem gravar',
      !hiding() && writes() === w && inHidden() === '12,15' && window.__config.get('hideAdult') === false, `${w} → ${writes()} · ${inHidden()}`);
    synced(900002, 900012, 900015);
    await later();
    check('um jogo só ocultado à mão não esconde os outros', !hiding() && writes() === w);
    synced(900002, 900004, 900010, 900012, 900015);
    await later(1000);
    check('outro PC escondeu os jogos: este esconde também, sem gravar',
      hiding() && writes() === w && localStorage.getItem('save-state-steam:hide-adult') === 'true' && window.__config.get('hideAdult') === true, `${w} → ${writes()}`);
    await toggle();
    check('e mostrar daqui vale para os dois', inHidden() === '12,15' && writes() === w + 1, inHidden());

    // ---------- a nuvem falhando ----------
    await later();
    w = writes();
    cloud.m_nRequestFailures = 2;
    await toggle();
    await later();
    check('com a nuvem falhando, não grava e segue aguardando', writes() === w && diag()?.tone === 'waiting', JSON.stringify(diag()));
    cloud.m_nRequestFailures = 0;
    await later();
    check('quando a nuvem volta, grava uma vez', writes() === w + 1 && inHidden() === '2,4,10,12,15');

    // ---------- a coleção Ignored ----------
    const ignoredCard = () => fieldOf(m.div, 'Jogos que nunca voltam sozinhos').textContent;
    check('o card da coleção Ignored diz quantos jogos ela tem', /A sua coleção Ignored tem 1 jogo\./.test(ignoredCard()), ignoredCard());
    const store = window.collectionStore;
    const getter = Object.getOwnPropertyDescriptor(store, 'userCollections');
    Object.defineProperty(store, 'userCollections', { configurable: true, get() { throw new Error('carregando'); } });
    w = writes();
    await toggle();
    check('sem conseguir ler a coleção Ignored, nada sai de Ocultos, e o card avisa', writes() === w && /não tirou/.test(status()) && diag()?.tone === 'error', status());
    Object.defineProperty(store, 'userCollections', getter);
    await later();
    check('quando ela volta, os jogos saem sozinhos', inHidden() === '12,15' && status() === '', inHidden());
    byName('IGNORED').m_strName = ' ignored ';
    await later();
    await toggle();
    await toggle();
    check('o nome da coleção vale com maiúsculas ou sem', inHidden() === '12,15', inHidden());
    cols.find((c) => c.id === 'test-ignored').m_strName = 'Outra';
    await later();
    check('sem a coleção, o card ensina a criar', /ainda não tem uma coleção Ignored/.test(ignoredCard()) && diagOf(m.div, 'Coleção Ignored')?.tone === 'off', ignoredCard());
    await toggle();
    await toggle();
    check('sem a coleção, mostrar tira todos os adultos e privados', inHidden() === '15', inHidden());
    cols.find((c) => c.id === 'test-ignored').m_strName = 'IGNORED';

    // ---------- a Steam não deixa ----------
    await later();
    hidden.bAllowsDragAndDrop = false;
    w = writes();
    await toggle();
    check('sem a coleção Ocultos, esconde neste PC e avisa', hiding() && writes() === w && /só neste PC/.test(status()) && diag()?.tone === 'error', status());
    hidden.bAllowsDragAndDrop = true;
    await toggle();
    await toggle();
    check('desligar e ligar tenta de novo', inHidden() === '2,4,10,12,15' && status() === '' && diag()?.tone === 'ok', inHidden());
    hidden.bAllowsDragAndDrop = false;
    await toggle();
    check('se a Steam não tira os jogos de Ocultos, o card e o diagnóstico avisam', /podem continuar lá/.test(status()) && diag()?.tone === 'error', status());
    hidden.bAllowsDragAndDrop = true;
    await later();
    check('e a extensão tenta de novo sozinha', inHidden() === '12,15' && status() === '' && !hiding(), inHidden());

    hidden.AsDragDropCollection = () => ({ apps: hidden.apps, AddApps() {}, RemoveApps() {} }); // a coleção existe, mas a Steam não muda nada
    await toggle();
    check('a Steam ignora o pedido: esconde neste PC e avisa', hiding() && inHidden() === '12,15' && /só neste PC/.test(status()), status());
    delete hidden.AsDragDropCollection;
    await toggle();
    await toggle();
    check('desligar e ligar tenta na hora também nesse caso', inHidden() === '2,4,10,12,15' && status() === '', inHidden());
    await toggle();
    await later();

    // ---------- sem gravar neste PC ----------
    const setItem = Storage.prototype.setItem;
    const warn = console.warn;
    Storage.prototype.setItem = () => {
      throw new Error('simulado: sem espaço');
    };
    console.warn = () => {};
    await toggle();
    Storage.prototype.setItem = setItem;
    console.warn = warn;
    check('sem espaço para gravar neste PC, esconder funciona do mesmo jeito', hiding() && inHidden() === '2,4,10,12,15', inHidden());
    m.unmount();
    finish();
  }

  async function runPatchTests() {
    const { check, finish } = report();
    const show = async () => {
      const s = mount(settingsPanel().content);
      await wait(); // o relatório espera as versões do Millennium e da Steam
      await openDiag(s.div);
      return s;
    };

    let s = await show();
    fieldOf(s.div, 'Esconder jogos privados').querySelector('[data-toggle]').click(); // o filtro do sino só conta ligado
    await wait();
    const row = diagOf(s.div, 'Patches na Steam');
    check('sem patches: a linha Patches na Steam mostra o erro e o que fazer',
      row?.tone === 'error' && row.value === 'Não aplicados' && /abriu sem as mudanças da extensão/.test(row.hint) && /Steam → Sair/.test(row.hint), JSON.stringify(row));
    const first = s.div.querySelector('.ss-diag-row .ss-diag-label')?.textContent;
    check('sem patches: é a primeira linha do diagnóstico', first === 'Patches na Steam', first);
    const rows = ['Botão de pânico', 'Filtro no sino'].map((label) => [label, diagOf(s.div, label)]);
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
    check('sem patches: o relatório diz quais faltam, e a que parte', lines.includes('! Patches na Steam: Não aplicados (0/2 missing=1,2)') && lines.includes('! Botão de pânico: Não aplicado (patch 1)'),
      lines.filter((l) => l.startsWith('!')).join(' | '));
    restoreClipboard();
    s.unmount();

    // A Steam muda: o botão de pânico encaixa, o menu do sino não.
    window.webpackChunksteamui.push(steamChunk([4000], ['PanicButton']));
    s = await show();
    const partial = diagOf(s.div, 'Patches na Steam');
    check('Steam mudou: a linha mostra quantos entraram e pede atualização da extensão',
      partial?.tone === 'error' && partial.value === '1 de 2' && /Esta versão da Steam mudou/.test(partial.hint), JSON.stringify(partial));
    check('Steam mudou: só o filtro do sino fica Não aplicado',
      diagOf(s.div, 'Filtro no sino')?.value === 'Não aplicado' && diagOf(s.div, 'Botão de pânico')?.value === 'Aguardando');
    s.unmount();

    // Uma parte que a Steam chamou conta como ativa, mesmo sem achar o trecho dela.
    mount(h(hooks().NotificationMenu, { ssMenu: () => null, ssGroups: [] })).unmount();
    s = await show();
    const called = diagOf(s.div, 'Filtro no sino');
    check('parte já chamada pela Steam deixa de ser Não aplicado', called?.tone === 'ok', JSON.stringify(called));
    s.unmount();

    window.webpackChunksteamui.push(steamChunk([4001], ['NotificationMenu']));
    s = await show();
    const ok = diagOf(s.div, 'Patches na Steam');
    check('com todos os patches: Ativo, sem dica', ok?.tone === 'ok' && ok.value === 'Ativo' && !ok.hint, JSON.stringify(ok));
    check('com todos os patches: o botão fica Aguardando até a Steam desenhar', diagOf(s.div, 'Botão de pânico')?.value === 'Aguardando');
    s.unmount();

    delete window.webpackChunksteamui;
    s = await show();
    check('sem webpackChunksteamui: depois de achar todos, o resultado fica guardado', diagOf(s.div, 'Patches na Steam')?.tone === 'ok', JSON.stringify(diagOf(s.div, 'Patches na Steam')));
    s.unmount();
    finish();
  }

  // A Steam com módulos ES (#patches-esm): sem webpackChunksteamui, o diagnóstico lê o texto dos
  // arquivos de código que a página carregou e só afirma o que o texto prova.
  async function runEsmPatchTests() {
    const { check, finish } = report();
    const show = async () => {
      const s = mount(settingsPanel().content);
      await wait();
      await openDiag(s.div);
      return s;
    };
    const fileUrl = (hash) => `https://steamloopback.host/chunk~${hash}.js?contenthash=x`;
    const patches = (s) => diagOf(s.div, 'Patches na Steam');
    const picker = (s) => diagOf(s.div, 'Botão de pânico');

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

    // A Steam carrega outro arquivo, com um dos dois patches: falta o do sino.
    esmFiles.set(fileUrl('a1b2c3d402'), esmSource(['PanicButton']));
    s = await show();
    await wait(80);
    check('com marcadores no texto: mostra quantos entraram', patches(s)?.tone === 'error' && patches(s)?.value === '1 de 2', JSON.stringify(patches(s)));
    check('com marcadores no texto: a parte que entrou continua Aguardando', picker(s)?.value === 'Aguardando', picker(s)?.value);
    check('cada arquivo é lido uma vez só', window.__esmReads === 2, String(window.__esmReads));
    s.unmount();

    esmFiles.set(fileUrl('a1b2c3d403'), esmSource(['NotificationMenu']));
    s = await show();
    await wait(80);
    check('com todos os patches no texto: Ativo', patches(s)?.tone === 'ok' && patches(s)?.value === 'Ativo', JSON.stringify(patches(s)));
    s.unmount();

    esmFiles.set(fileUrl('a1b2c3d404'), esmSource([]));
    s = await show();
    await wait(80);
    check('depois de achar todos, não lê mais nada', patches(s)?.value === 'Ativo' && window.__esmReads === 3, String(window.__esmReads));
    s.unmount();

    finish();
  }

  // ---------- telas para olhar (npm run shots) ----------
  // O topo da lista de jogos, com o botão de pânico depois do botão de coleções da Steam (o que o patch 1 insere).
  async function renderLibrary() {
    document.getElementById('results').remove();
    const rows = Object.keys(D.apps).map(Number).sort((a, b) => D.apps[a].name.localeCompare(D.apps[b].name));
    const root = RDC.createRoot(document.getElementById('root'));
    RD.flushSync(() => root.render(hs('div', {
      className: 'h-app',
      children: [
        hs('div', {
          className: 'h-side',
          children: [
            hs('div', {
              className: 'h-top',
              children: [
                h('div', { className: 'h-home', children: 'Home' }),
                h('div', { className: 'h-collections', children: h('svg', { viewBox: '0 0 16 16', width: 14, height: 14, fill: 'currentColor', 'aria-hidden': true, children: h('path', { d: 'M1 1h6v6H1zM9 1h6v6H9zM1 9h6v6H1zM9 9h6v6H9z' }) }) }),
                h(hooks().PanicButton, {}),
              ],
            }),
            hs('div', { className: 'h-head', children: ['Library ', h('span', { children: `(${rows.length})` })] }),
            ...rows.map((id) => hs('div', {
              className: 'h-row' + (id === rows[4] ? ' is-selected' : ''),
              children: [h('span', { className: 'h-row-icon', style: { '--fixture-hue': (id * 77) % 360 } }), h('span', { className: 'h-labels', children: D.apps[id].name })],
            }, id)),
          ],
        }),
        h('div', { className: 'h-main', children: h('div', { className: 'h-hero', children: h('h1', { children: D.apps[rows[4]].name }) }) }),
      ],
    })));
    await wait(1200);
    document.body.dataset.ready = 'true';
  }

  // Painel de configurações, dentro de uma imitação do drawer do Millennium (harness.css).
  //   settings-fresh: Steam acabou de abrir (diagnóstico recolhido) · settings-no-ignored: sem a coleção Ignored
  //   settings-steam-hidden: escondendo, com a lista e os detalhes abertos · -waiting: aguardando a nuvem
  //     · -failed: a Steam não deixou · -stuck: ao mostrar, ela não tirou os jogos de Ocultos
  //   settings-problems: erro no filtro do sino e a Loja sem resposta · settings-copy-failed: relatório para copiar à mão
  //   settings-unpatched: a Steam abriu sem os patches
  async function renderSettings(mode) {
    document.getElementById('results').remove();
    const root = RDC.createRoot(document.getElementById('root'));
    RD.flushSync(() => root.render(h('div', { className: 'h-settings', children: settingsPanel().content })));
    await wait(300);
    const hideCard = () => fieldOf(document.body, 'Esconder jogos privados') ?? fieldOf(document.body, 'Hide private games');
    const hidden = window.collectionStore.GetCollection('hidden');
    const H = hooks();
    if (mode !== 'settings-fresh' && mode !== 'settings-unpatched' && mode !== 'settings-no-ignored') {
      // O que a Steam desenha antes de o usuário abrir as configurações.
      mount(h(H.PanicButton, {})).unmount();
      mount(h(H.NotificationMenu, { ssMenu: () => null, ssGroups: [] })).unmount();
    }
    if (STEAM_HIDDEN) {
      if (mode.endsWith('-failed')) hidden.bAllowsDragAndDrop = false;
      if (!mode.endsWith('-waiting')) window.cloudStorageInternalState.m_nLastSuccessfulSyncTime = 1;
      await window.__config.set('storeStatus', { at: Date.now(), games: 12, lookup: 'ok' });
      advance(16_000);
      if (mode.endsWith('-stuck')) {
        hidden.bAllowsDragAndDrop = false;
        hideCard().querySelector('[data-toggle]').click();
      }
      await wait(80);
      if (mode === 'settings-steam-hidden') hideCard().querySelector('.ss-set-link').click();
      await openDiag(document.body);
    }
    if (mode === 'settings-problems') {
      hideCard().querySelector('[data-toggle]').click();
      await wait();
      mount(h(H.NotificationMenu, { ssMenu: () => null, ssGroups: null })).unmount();
      await window.__config.set('storeStatus', { at: Date.now(), games: 12, lookup: 'failed' });
    }
    if (mode === 'settings-copy-failed') {
      stubClipboard(null);
      document.execCommand = () => false;
      copyButton(document.body)?.click();
    }
    await wait(120);
    document.body.dataset.ready = 'true';
  }

  window.__harnessMain = function () {
    const mode = location.hash.slice(1) || 'test';
    const run = { test: runTests, 'patches-missing': runPatchTests, 'patches-esm': runEsmPatchTests, library: renderLibrary }[mode] ??
      (mode.startsWith('settings') ? renderSettings : mode.startsWith('steam-hidden') ? runSteamHiddenTests : runStartTests);
    setTimeout(() => {
      run(mode).catch((e) => {
        document.title = 'FAIL';
        const results = document.getElementById('results');
        if (results) results.textContent = 'ERRO: ' + ((e && e.stack) || e);
        else throw e;
      });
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
    const save = (name, value) => localStorage.setItem('save-state-steam:' + name, JSON.stringify(value));
    const start = (...ids) => {
      const hidden = window.collectionStore.GetCollection('hidden');
      hidden.m_setAddedManually = new Set([900015, ...ids]);
      hidden.UpdateAllApps();
    };
    save('hide-adult', true);
    if (location.hash === '#steam-hidden-restart' || location.hash === '#steam-hidden-start') {
      save('hidden-seen', { [STEAM_A]: [900002, 900010, 900012] });
      if (location.hash === '#steam-hidden-start') save('hide-on-start', true);
      start(900012);
    }
    if (location.hash === '#steam-hidden-update') {
      save('steam-hidden-apps', { [STEAM_A]: [900002, 900012, 900016] });
      start(900002, 900010, 900012, 900016);
    }
  }
  if (location.hash === '#settings-no-ignored') cols.splice(cols.findIndex((c) => c.id === 'test-ignored'), 1);
  if (location.hash === '#test') {
    storageReady = false;
    localStorage.setItem('shelf-status:hide-adult', 'true');
    localStorage.setItem('save-state-steam:hide-adult', 'false');
  }
})();
