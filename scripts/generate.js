// Gera os arquivos *.generated.ts do frontend:
//   styles.generated.ts     ← frontend/save-state-steam.css (o CSS continua editável como arquivo normal)
//   build-info.generated.ts ← versão do millennium.toml (aparece no relatório de diagnóstico)
const fs = require('fs');
const path = require('path');
const { root, pluginVersion } = require('./starlight');

const header = (source) => `// GERADO por scripts/generate.js a partir de ${source}. Não edite à mão.\n`;
const write = (name, body) => fs.writeFileSync(path.join(root, 'frontend', name), body);

const css = fs.readFileSync(path.join(root, 'frontend', 'save-state-steam.css'), 'utf8');
write('styles.generated.ts', header('save-state-steam.css') + `export const SAVE_STATE_CSS = ${JSON.stringify(css)};\n`);

const version = pluginVersion();
write('build-info.generated.ts', header('millennium.toml') + `export const PLUGIN_VERSION = ${JSON.stringify(version)};\n`);

console.log(`styles.generated.ts: ${css.length} bytes de CSS · build-info.generated.ts: ${version}`);
