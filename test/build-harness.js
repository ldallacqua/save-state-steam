const fs = require('node:fs');
const path = require('node:path');
const { root, pluginId, pluginVersion } = require('../scripts/starlight');
const fixture = require('./fixtures/library');

const modules = {
  react: 'react/cjs/react.production.js',
  'react/jsx-runtime': 'react/cjs/react-jsx-runtime.production.js',
  'react-dom': 'react-dom/cjs/react-dom.production.js',
  'react-dom/client': 'react-dom/cjs/react-dom-client.production.js',
  scheduler: 'scheduler/cjs/scheduler.production.js',
  mobx: 'mobx/dist/mobx.cjs.production.min.js',
};
const registry = Object.entries(modules).map(([name, file]) => {
  const code = fs.readFileSync(path.join(root, 'node_modules', file), 'utf8');
  return `${JSON.stringify(name)}:function(module,exports,require){${code}\n}`;
}).join(',\n');

const css = fs.readFileSync(path.join(__dirname, 'harness.css'), 'utf8');
const runtime = fs.readFileSync(path.join(__dirname, 'harness-runtime.js'), 'utf8');
const bundle = fs.readFileSync(path.join(root, 'dist', 'frontend.bundle.js'), 'utf8');
const data = JSON.stringify(fixture).replace(/</g, '\\u003c');
const html = `<!doctype html>
<html>
<head><meta charset="utf-8"><title>Save State for Steam · test harness</title><style>${css}</style></head>
<body><div id="root"></div><pre id="results"></pre>
<script>
  var process = { env: { NODE_ENV: 'production' } };
  document.documentElement.lang = navigator.language;
  (function () {
    const definitions = {${registry}};
    const cache = {};
    window.__require = function (name) {
      if (cache[name]) return cache[name].exports;
      const m = { exports: {} };
      cache[name] = m;
      definitions[name](m, m.exports, window.__require);
      return m.exports;
    };
  })();
  window.__DATA = ${data};
  window.__PLUGIN_ID = ${JSON.stringify(pluginId())};
  window.__PLUGIN_VERSION = ${JSON.stringify(pluginVersion())};
</script>
<script>${runtime}</script>
<script>"use strict";
${bundle}
</script>
<script>window.__harnessMain();</script>
</body></html>`;

const out = path.join(__dirname, 'out');
fs.mkdirSync(out, { recursive: true });
fs.writeFileSync(path.join(out, 'harness.html'), html);

// Página da loja: o módulo webkit numa loja de mentira (lista de desejos, busca, vitrines), sem React nem Steam.
const webkitRuntime = fs.readFileSync(path.join(__dirname, 'webkit-runtime.js'), 'utf8');
const webkitBundle = fs.readFileSync(path.join(root, 'dist', 'webkit.bundle.js'), 'utf8');
const webkitHtml = `<!doctype html>
<html>
<head><meta charset="utf-8"><title>Save State for Steam · store harness</title>
<style>body{margin:0;font:13px sans-serif}#wishlist{position:relative}#wishlist .inner{position:absolute;top:0;left:0;width:100%}</style></head>
<body><div id="wishlist"><div class="inner"></div></div><div id="store"></div><pre id="results"></pre>
<script>window.__PLUGIN_ID = ${JSON.stringify(pluginId())};</script>
<script>${webkitRuntime}</script>
<script>"use strict";
${webkitBundle}
</script>
<script>setTimeout(() => window.__webkitTests(), 0);</script>
</body></html>`;
fs.writeFileSync(path.join(out, 'webkit.html'), webkitHtml);
