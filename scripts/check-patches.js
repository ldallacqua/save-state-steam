// Confere se os patches de backend/main.lua ainda encaixam no JS atual da Steam.
// Rode depois de uma atualização da Steam:  npm run check-patches [-- "C:\caminho\Steam"]
//
// Para cada patch: o `find` precisa aparecer exatamente 1 vez em algum arquivo da steamui,
// cada `match` precisa aparecer dentro do trecho capturado, e o arquivo resultante
// precisa continuar sendo JavaScript válido.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const { pluginId } = require('./starlight');

const steamDir = process.argv[2] || process.env.STEAM_PATH ||
  (process.platform === 'win32' ? path.join(process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)', 'Steam') : undefined);
if (!steamDir) throw new Error('Pass the Steam folder: npm run check-patches -- "/path/to/Steam"');
const uiDir = path.join(steamDir, 'steamui');
const lua = fs.readFileSync(path.join(__dirname, '..', 'backend', 'main.lua'), 'utf8');

// --- extrai find/file/match/replace do Lua (strings longas [=[ ... ]=]) ---
const tokens = [...lua.matchAll(/(find|file|match|replace|STEAM_UI_FILES)\s*=\s*\[=\[([\s\S]*?)\]=\]/g)].map((m) => ({ k: m[1], v: m[2] }));
const fileDefault = tokens.find((t) => t.k === 'STEAM_UI_FILES')?.v;
const patches = [];
for (const t of tokens) {
  if (t.k === 'find') patches.push({ find: t.v, file: fileDefault, transforms: [] });
  else if (t.k === 'file' && patches.length) patches[patches.length - 1].file = t.v;
  else if (t.k === 'match') patches[patches.length - 1].transforms.push({ match: t.v });
  else if (t.k === 'replace') {
    const tr = patches[patches.length - 1].transforms;
    tr[tr.length - 1].replace = t.v;
  }
}

// RE2 usa \1 na substituição; em JS é $1.
const toJsReplace = (s) => s.replace(/\$/g, '$$$$').replace(/\\(\d)/g, '$$$1');
const SELF = 'window.PLUGIN_LIST[' + JSON.stringify(pluginId()) + ']';

const files = fs.readdirSync(uiDir).filter((f) => f.endsWith('.js'));
let ok = true;
const patchedFiles = new Map();

patches.forEach((p, i) => {
  const fileRe = new RegExp(p.file);
  const findRe = new RegExp(p.find, 'g');
  const hits = [];
  for (const f of files) {
    if (!fileRe.test(f)) continue;
    const src = patchedFiles.get(f) ?? fs.readFileSync(path.join(uiDir, f), 'utf8');
    const m = [...src.matchAll(findRe)];
    if (m.length) hits.push({ f, src, m });
  }
  const total = hits.reduce((n, h) => n + h.m.length, 0);
  const label = `patch ${i + 1}`;
  if (total !== 1) {
    ok = false;
    console.log(`✗ ${label}: find casou ${total}x (esperado 1) ${hits.map((h) => `${h.f}:${h.m.length}`).join(' ')}`);
    return;
  }
  const { f, src, m } = hits[0];
  let captured = m[0][0];
  for (const t of p.transforms) {
    const before = captured;
    captured = captured.replace(new RegExp(t.match), toJsReplace(t.replace).split('#{{self}}').join(SELF));
    if (captured === before) {
      ok = false;
      console.log(`✗ ${label}: match não encontrou nada dentro do trecho do find`);
      return;
    }
  }
  patchedFiles.set(f, src.slice(0, m[0].index) + captured + src.slice(m[0].index + m[0][0].length));
  console.log(`✓ ${label}: ${f}\n    antes:  ${m[0][0]}\n    depois: ${captured}`);
});

// --- valida sintaxe do JS resultante ---
for (const [f, src] of patchedFiles) {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'save-state-check-'));
  const tmp = path.join(tempDir, f);
  fs.writeFileSync(tmp, src);
  try {
    execFileSync(process.execPath, ['--check', tmp], { stdio: 'pipe' });
    console.log(`✓ ${f} continua com sintaxe JS válida depois dos patches`);
  } catch (e) {
    ok = false;
    console.log(`✗ ${f} ficou com sintaxe inválida:\n${String(e.stderr).slice(0, 800)}`);
  } finally {
    fs.unlinkSync(tmp);
    fs.rmdirSync(tempDir);
  }
}

console.log(ok ? '\nTudo certo: os patches encaixam nesta versão da Steam.' : '\nAlgum patch não encaixa nesta versão da Steam.');
process.exit(ok ? 0 : 1);
