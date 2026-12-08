const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { chromium } = require('playwright');

const out = path.join(__dirname, 'out');
const harness = pathToFileURL(path.join(out, 'harness.html')).href;

async function main() {
  const executablePath = process.env.CHROMIUM_PATH;
  const browser = await chromium.launch({ executablePath });
  try {
    if (process.argv.includes('--shots')) {
      for (const mode of ['visual', 'conflict']) {
        // Fresh page so the plugin starts with a fresh collection store in each view.
        const preview = await browser.newPage({ viewport: { width: 1180, height: 800 } });
        await preview.goto(harness + '#' + mode);
        await preview.locator('.ss-menu[data-open="true"]').waitFor({ timeout: 10000 });
        await preview.screenshot({ path: path.join(out, mode + '.png'), animations: 'disabled' });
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
