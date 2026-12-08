// Gera frontend/styles.generated.ts a partir de frontend/save-state-steam.css,
// para o CSS continuar editável como arquivo normal (e revisável pelo design).
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const css = fs.readFileSync(path.join(root, 'frontend', 'save-state-steam.css'), 'utf8');
const out =
  '// GERADO por scripts/embed-css.js a partir de save-state-steam.css. Não edite à mão.\n' +
  `export const SAVE_STATE_CSS = ${JSON.stringify(css)};\n`;
fs.writeFileSync(path.join(root, 'frontend', 'styles.generated.ts'), out);
console.log(`styles.generated.ts: ${css.length} bytes de CSS`);
