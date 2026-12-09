const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { chromium } = require('playwright');

const out = path.join(__dirname, 'out');
const harness = pathToFileURL(path.join(out, 'harness.html')).href;

const menuOpen = '.ss-menu[data-open="true"]';
const settingsReady = 'body[data-ready="true"]';
const SHOTS = [
  { mode: 'visual', ready: menuOpen },
  { mode: 'conflict', ready: menuOpen },
  ...['settings-fresh', 'settings', 'settings-problems', 'settings-copy-failed'].map((mode) => ({ mode, ready: settingsReady, element: '.h-settings' })),
];

async function main() {
  const executablePath = process.env.CHROMIUM_PATH;
  const browser = await chromium.launch({ executablePath });
  try {
    if (process.argv.includes('--shots')) {
      for (const shot of SHOTS) {
        // Fresh page so the plugin starts with a fresh collection store in each view.
        const preview = await browser.newPage({ viewport: { width: 1180, height: 800 } });
        await preview.goto(harness + '#' + shot.mode);
        await preview.locator(shot.ready).waitFor({ timeout: 10000 });
        const target = shot.element ? preview.locator(shot.element) : preview;
        await target.screenshot({ path: path.join(out, shot.mode + '.png'), animations: 'disabled' });
        await preview.close();
      }
    } else {
      const page = await browser.newPage({ viewport: { width: 1180, height: 800 } });
      const errors = [];
      page.on('pageerror', (error) => errors.push(error));
      await page.goto(harness + '#test');
      await page.waitForFunction(() => document.title === 'PASS' || document.title === 'FAIL', null, { timeout: 35000 });
      const result = await page.locator('#results').textContent();
      console.log(result);
      if (errors.length) throw new AggregateError(errors, 'Unhandled errors in the browser harness');
      if (!result?.startsWith('ALL PASS')) process.exitCode = 1;
    }
  } finally {
    await browser.close();
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
