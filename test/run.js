const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { chromium } = require('playwright');
const fixture = require('./fixtures/library');

const out = path.join(__dirname, 'out');
const harness = pathToFileURL(path.join(out, 'harness.html')).href;
const storeHarness = pathToFileURL(path.join(out, 'webkit.html')).href;

const menuOpen = '.ss-menu[data-open="true"]';
const settingsReady = 'body[data-ready="true"]';
const SHOTS = [
  { mode: 'visual', ready: menuOpen },
  { mode: 'conflict', ready: menuOpen },
  { mode: 'context', ready: '.ss-ctx-label', element: '.h-context' },
  ...['settings-fresh', 'settings', 'settings-problems', 'settings-copy-failed', 'settings-unpatched', 'settings-steam-hidden', 'settings-steam-hidden-waiting', 'settings-steam-hidden-failed', 'settings-steam-hidden-stuck',
    ...['off', 'code', 'refused', 'too-many', 'unreachable', 'summary', 'nothing', 'postponed', 'synced', 'offline', 'other-user', 'ended', 'leaving',
      'private-first', 'private-hides-now', 'private-scores-only', 'private-refused', 'private-none', 'private-one', 'private-many', 'private-later', 'private-unconfirmed', 'private-partly', 'private-on'].map((screen) => 'settings-sync-' + screen),
  ].map((mode) => ({ mode, ready: settingsReady, element: '.h-settings' })),
];

async function verifyEnglish(browser) {
  const page = await browser.newPage({ locale: 'pt-BR', viewport: { width: 1180, height: 800 } });
  const errors = [];
  page.on('pageerror', (error) => errors.push(error));
  const open = async (mode, language = 'english') => {
    // Cada modo começa com um documento novo, mesmo quando muda só o fragmento do URL.
    await page.goto('about:blank');
    await page.goto(harness + '?LANGUAGE=' + language + '#' + mode);
  };
  try {
    // O idioma da Steam tem prioridade sobre o idioma do navegador.
    await open('settings-fresh');
    await page.locator(settingsReady).waitFor();
    assert.deepEqual(await page.locator('[data-field-label]').allTextContents(), [
      'Exclusive status', 'Move to PLAYING on launch', 'Pause idle games',
      'Status collections', 'Export game list', 'Game list images', 'Sync with Save State', 'Hide private games', 'Hide on other devices', 'Hide when Steam starts', 'Diagnostics',
    ]);
    const privateCard = page.locator('[data-field]').filter({ has: page.getByText('Hide private games', { exact: true }) });
    assert.match(await privateCard.textContent(), /^Hide private gamesHides adult games and games you marked private in Steam from the Library .* press Ctrl\+Shift\+A to show them\..*See the list \(3\)$/);
    const exportCard = page.locator('[data-field]').filter({ has: page.getByText('Export game list', { exact: true }) });
    assert.match(await exportCard.locator('[role="status"]').textContent(), /^Saves a CSV file .* Send it to an AI .* Hidden games are left out\.$/);
    assert.equal(await exportCard.locator('[data-dialog-button]').textContent(), 'Save CSV');
    const played = page.locator('.ss-guide-row[data-status="played"]');
    assert.match(await played.textContent(), /^PLAYED: you played it and have no pending goal/);
    assert.equal(await page.locator('[data-dropdown] option[value="30"]').textContent(), '30 days');

    await open('conflict');
    const menu = page.locator(menuOpen);
    await menu.waitFor();
    assert.equal(await menu.getAttribute('aria-label'), 'Game status');
    assert.equal(await menu.locator('.ss-menu-note').textContent(), 'This game is in 2 status collections. Choose one to keep.');
    assert.equal(await menu.locator('[data-status="none"]').textContent(), 'No status');
    assert.equal(await menu.locator('[data-member="true"] .ss-menu-label').first().evaluate(
      (el) => getComputedStyle(el, '::after').content), '"CURRENT"');
    const score = page.locator('.ss-score');
    assert.equal(await score.textContent(), 'Score');
    assert.equal(await score.getAttribute('aria-label'), 'Score: not rated. Set');
    await score.click();
    const scorePopover = page.locator('.ss-score-pop[data-open="true"]');
    await scorePopover.waitFor();
    assert.equal(await scorePopover.getAttribute('aria-label'), 'Game score');
    assert.equal(await scorePopover.locator('.ss-sp-status').textContent(), 'Not rated yet');
    assert.equal(await scorePopover.locator('.ss-sp-clear').textContent(), 'Clear score');
    assert.equal(await scorePopover.locator('.ss-sp-input').getAttribute('aria-label'), 'Score from 0 to 100');

    await open('context');
    await page.locator('.ss-ctx-label').waitFor();
    assert.equal(await page.locator('.ss-ctx-label-value').textContent(), 'Mixed');
    assert.equal(await page.locator('.ss-ctx-item[data-status="playing"]').getAttribute('title'), '1 of 2 games');
    assert.equal(await page.locator('.ss-ctx-item[data-status="none"]').textContent(), 'No status');

    await open('settings-copy-failed');
    await page.locator(settingsReady).waitFor();
    const report = await page.getByLabel('Diagnostic report').textContent();
    assert.match(report, /^Generated at /m);
    assert.match(report, /Collections: Loaded \(11 status collections\)/);
    assert.match(report, /Status picker: Active/);
    const names = [...Object.values(fixture.apps).map((app) => app.name), ...fixture.collections.map((col) => col.name)];
    assert.deepEqual(names.filter((name) => report.includes(name)), []);
    const diagnosticsCard = page.locator('[data-field]').filter({ has: page.getByText('Diagnostics', { exact: true }) });
    assert.match(await diagnosticsCard.locator('[role="status"]').textContent(), /Couldn’t copy the report/);

    await open('settings-fresh', 'german');
    await page.locator(settingsReady).waitFor();
    assert.equal(await page.locator('[data-field-label]').first().textContent(), 'Exclusive status');
    if (errors.length) throw new AggregateError(errors, 'Unhandled errors in the English browser harness');
  } finally {
    await page.close();
  }
  console.log('PASS  English settings, picker, context menu, private diagnostics, and fallback');
}

/** Steam abrindo com "esconder ao abrir a Steam" ligado (com o backend agindo e sem ele), com o
 *  arquivo de notas ilegível, sem os patches e com os jogos também em Ocultos. */
async function verifyStartHidden(browser) {
  await Promise.all([
    'start-hidden', 'start-hidden-no-backend', 'scores-locked', 'patches-missing', 'patches-esm', 'steam-hidden', 'score-sync', 'score-sync-private',
  ].map(async (mode) => {
    const page = await browser.newPage({ viewport: { width: 1180, height: 800 } });
    const errors = [];
    page.on('pageerror', (error) => errors.push(error));
    try {
      await page.goto(harness + '?LANGUAGE=brazilian#' + mode);
      await page.waitForFunction(() => document.title === 'PASS' || document.title === 'FAIL', null, { timeout: 30000 });
      const result = await page.locator('#results').textContent();
      console.log(`[${mode}] ${result}`);
      if (errors.length) throw new AggregateError(errors, `Unhandled errors in the ${mode} harness`);
      if (!result?.startsWith('ALL PASS')) process.exitCode = 1;
    } finally {
      await page.close();
    }
  }));
}

/** Os marcadores que o diagnóstico procura (frontend/patch-check.ts) acompanham os patches do
 *  backend: um por patch, na ordem, dentro do texto que o patch insere. Sem isso, o diagnóstico
 *  acusaria "Não aplicado" para um patch que entrou. */
function verifyPatchMarkers() {
  const fs = require('node:fs');
  const lua = fs.readFileSync(path.join(__dirname, '..', 'backend', 'main.lua'), 'utf8');
  const check = fs.readFileSync(path.join(__dirname, '..', 'frontend', 'patch-check.ts'), 'utf8');
  const markers = [...check.matchAll(/\{ patch: (\d+), parts: \[[^\]]*\], marker: '([^']+)' \}/g)].map((m) => ({ patch: Number(m[1]), marker: m[2] }));
  const replaces = lua.split(/\bfind\s*=\s*\[=\[/).slice(1).map((p) => [...p.matchAll(/replace\s*=\s*\[=\[([\s\S]*?)\]=\]/g)].map((m) => m[1]).join('\n'));
  assert.equal(markers.length, replaces.length, 'um marcador por patch');
  markers.forEach(({ patch, marker }, i) => {
    assert.equal(patch, i + 1, 'marcadores na ordem dos patches');
    const owners = replaces.map((text, j) => (text.includes(marker) ? j + 1 : 0)).filter(Boolean);
    assert.deepEqual(owners, [patch], `o marcador ${marker} está só no patch ${patch}`);
  });
  const hooks = fs.readFileSync(path.join(__dirname, 'harness-runtime.js'), 'utf8').match(/const PATCH_HOOKS = (\[[^\]]+\])/)[1];
  assert.deepEqual(JSON.parse(hooks.replace(/'/g, '"')).map((n) => `SaveStateHooks?.${n}`), markers.map((m) => m.marker), 'o harness simula os mesmos marcadores');
  console.log(`PASS  ${markers.length} patch markers match backend/main.lua`);
}

/** Módulo das páginas da loja (webkit): filtro adulto na loja e na lista de desejos. */
async function verifyStore(browser) {
  const page = await browser.newPage({ viewport: { width: 1180, height: 1600 } });
  const errors = [];
  page.on('pageerror', (error) => errors.push(error));
  try {
    await page.goto(storeHarness);
    await page.waitForFunction(() => document.title === 'PASS' || document.title === 'FAIL', null, { timeout: 20000 });
    const result = await page.locator('#results').textContent();
    console.log(result);
    if (errors.length) throw new AggregateError(errors, 'Unhandled errors in the store harness');
    if (!result?.startsWith('ALL PASS')) process.exitCode = 1;
  } finally {
    await page.close();
  }
}

/** A Biblioteca e o painel, com os textos em português. */
async function verifyLibrary(browser) {
  const page = await browser.newPage({ viewport: { width: 1180, height: 800 } });
  const errors = [];
  page.on('pageerror', (error) => errors.push(error));
  try {
    await page.goto(harness + '?LANGUAGE=brazilian#test');
    // ~40 s numa máquina comum: alguns casos esperam timers reais (a releitura de 3 s da configuração, por exemplo).
    await page.waitForFunction(() => document.title === 'PASS' || document.title === 'FAIL', null, { timeout: 60000 });
    const result = await page.locator('#results').textContent();
    console.log(result);
    if (errors.length) throw new AggregateError(errors, 'Unhandled errors in the browser harness');
    if (!result?.startsWith('ALL PASS')) process.exitCode = 1;
  } finally {
    await page.close();
  }
}

async function main() {
  const executablePath = process.env.CHROMIUM_PATH;
  const browser = await chromium.launch({ executablePath });
  try {
    if (process.argv.includes('--shots')) {
      for (const [language, suffix] of [['brazilian', ''], ['english', '-en']]) {
        for (const shot of SHOTS) {
          // Fresh page so the plugin starts with a fresh collection store in each view.
          const preview = await browser.newPage({ viewport: { width: 1180, height: 800 } });
          await preview.goto(harness + '?LANGUAGE=' + language + '#' + shot.mode);
          await preview.locator(shot.ready).waitFor({ timeout: 10000 });
          const target = shot.element ? preview.locator(shot.element) : preview;
          await target.screenshot({ path: path.join(out, shot.mode + suffix + '.png'), animations: 'disabled' });
          await preview.close();
        }
      }
    } else {
      verifyPatchMarkers();
      // Páginas independentes, ao mesmo tempo: o tempo todo é o da mais demorada.
      await Promise.all([verifyLibrary(browser), verifyEnglish(browser), verifyStartHidden(browser), verifyStore(browser)]);
    }
  } finally {
    await browser.close();
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
