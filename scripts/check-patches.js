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

// O Millennium aplica os patches com o crate regex do Rust: \1 vira $1, e o Rust lê o nome do grupo
// mais longo possível. "$1SaveState" é o grupo chamado "1SaveState" (não existe: vira texto vazio),
// não o grupo 1 seguido de "SaveState", como no JavaScript. Aplicamos a mesma regra aqui, para um
// patch assim quebrar nesta checagem e não dentro da Steam (que descarta todos os patches do arquivo).
const SELF = 'window.PLUGIN_LIST[' + JSON.stringify(pluginId()) + ']';
const AMBIGUOUS = /\\\d[\w]/;
function rustReplace(text, re, replacement) {
  const template = replacement.replace(/\\(\d)/g, '$$$1');
  return text.replace(re, (...args) => {
    const groups = args.slice(1, -2);
    return template.replace(/\$(?:\$|\{([^}]*)\}|([_0-9A-Za-z]+))/g, (whole, braced, bare) => {
      if (whole === '$$') return '$';
      const name = braced ?? bare;
      return /^\d+$/.test(name) ? groups[Number(name) - 1] ?? '' : '';
    });
  });
}

// A Steam deixa arquivos de builds antigos na pasta steamui. Nos módulos ES (desde dezembro de 2026) os
// arquivos carregados citam uns aos outros pelo nome, a partir do index.html: só eles contam. No
// webpack os chunks são montados por id, sem o nome no texto; aí todos os arquivos contam.
const allFiles = fs.readdirSync(uiDir).filter((f) => f.endsWith('.js'));
function loadedFiles() {
  const seen = new Set();
  const queue = fs.readdirSync(uiDir).filter((f) => f.endsWith('.html'));
  while (queue.length) {
    const f = queue.shift();
    let src;
    try {
      src = fs.readFileSync(path.join(uiDir, f), 'utf8');
    } catch {
      continue;
    }
    for (const [, name] of src.matchAll(/["'`(/]\.?\/?((?:sp|library|chunk~[0-9a-f]+)\.js)\b/g)) {
      if (!seen.has(name) && allFiles.includes(name)) {
        seen.add(name);
        queue.push(name);
      }
    }
  }
  return [...seen].some((f) => f.startsWith('chunk~')) ? seen : new Set(allFiles);
}
const live = loadedFiles();
const files = allFiles.filter((f) => live.has(f));
const stale = allFiles.length - files.length;
if (stale) console.log(`(${stale} arquivos .js da pasta steamui não são carregados por esta versão da Steam e ficam de fora)\n`);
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
    if (AMBIGUOUS.test(t.replace)) {
      ok = false;
      console.log(`✗ ${label}: "${t.replace.match(AMBIGUOUS)[0]}" na substituição: no Rust, um grupo seguido de letra, número ou _ vira outro nome de grupo. Mude o texto para o grupo terminar antes.`);
    }
    captured = rustReplace(captured, new RegExp(t.match), t.replace.split('#{{self}}').join(SELF));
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
// Módulo ES: tem import/export no nível de cima. Sem isso, é um arquivo do webpack (script comum).
const isModule = (src) => /(?:^|[;}\n])\s*(?:import\s*[\w${*"'`]|export\s*[{*]|export\s+(?:default|const|let|var|function|class)\b)/.test(src);
for (const [f, src] of patchedFiles) {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'save-state-check-'));
  const tmp = path.join(tempDir, isModule(src) ? f.replace(/\.js$/, '.mjs') : f);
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

// --- o diagnóstico enxerga cada patch? ---
// frontend/patch-check.ts procura um marcador por patch no código das funções dos módulos da Steam
// (webpackChunksteamui). Aqui o arquivo com patches roda numa sandbox sem Node (só define os módulos;
// nenhum deles é executado) e a mesma busca é feita, para o diagnóstico não acusar falta à toa.
// Nos módulos ES o diagnóstico lê o texto do arquivo, então basta o marcador estar no texto.
const checkSource = fs.readFileSync(path.join(__dirname, '..', 'frontend', 'patch-check.ts'), 'utf8');
const markers = [...checkSource.matchAll(/\{ patch: (\d+), parts: \[[^\]]*\], marker: '([^']+)' \}/g)].map((m) => ({ patch: Number(m[1]), marker: m[2] }));
if (markers.length !== patches.length) {
  ok = false;
  console.log(`✗ frontend/patch-check.ts tem ${markers.length} marcadores para ${patches.length} patches`);
}
const vm = require('vm');
const sources = [];
for (const [f, src] of patchedFiles) {
  if (isModule(src)) {
    sources.push(src);
    continue;
  }
  const sandbox = { self: {} };
  try {
    vm.runInNewContext(src, sandbox, { timeout: 20000, filename: f });
    for (const chunk of sandbox.self.webpackChunksteamui ?? []) {
      for (const factory of Object.values(chunk?.[1] ?? {})) if (typeof factory === 'function') sources.push(Function.prototype.toString.call(factory));
    }
  } catch (e) {
    ok = false;
    console.log(`✗ ${f}: não deu para carregar os módulos para checar os marcadores: ${String(e).slice(0, 200)}`);
  }
}
if (sources.length) {
  for (const { patch, marker } of markers) {
    const seen = sources.some((s) => s.includes(marker));
    if (!seen) ok = false;
    console.log(`${seen ? '✓' : '✗'} diagnóstico: patch ${patch} visível nos módulos da Steam (${marker})`);
  }
}

console.log(ok ? '\nTudo certo: os patches encaixam nesta versão da Steam.' : '\nAlgum patch não encaixa nesta versão da Steam.');
process.exit(ok ? 0 : 1);
