const fs = require('node:fs');
const path = require('node:path');
const { root, pluginId, starlight } = require('./starlight');

if (process.argv.includes('--install')) {
  starlight(['pack', '--release'], { stdio: 'inherit' });
} else {
  const out = path.join(root, 'dist');
  fs.mkdirSync(out, { recursive: true });
  starlight(['pack', '--release', '-o', out], { stdio: 'inherit' });
  const archive = path.join(out, pluginId() + '.star');
  const bundle = starlight(['-i', archive, '-q', 'frontend:bundle.js'], { maxBuffer: 64 << 20 });
  fs.writeFileSync(path.join(out, 'frontend.bundle.js'), bundle);
  const webkit = starlight(['-i', archive, '-q', 'webkit:bundle.js'], { maxBuffer: 64 << 20 });
  fs.writeFileSync(path.join(out, 'webkit.bundle.js'), webkit);
}
