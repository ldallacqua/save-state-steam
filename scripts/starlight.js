const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const root = path.resolve(__dirname, '..');
const packageDir = path.join(root, 'node_modules', '@steambrew', 'starlight');

const manifest = () => fs.readFileSync(path.join(root, 'millennium.toml'), 'utf8');

function pluginId() {
  const id = manifest().match(/^id\s*=\s*"([a-z0-9.-]+)"\s*$/m)?.[1];
  if (!id) throw new Error('Missing or invalid plugin ID in millennium.toml.');
  return id;
}

function pluginVersion() {
  const version = manifest().match(/^version\s*=\s*"([^"]+)"\s*$/m)?.[1];
  if (!version) throw new Error('Missing plugin version in millennium.toml.');
  return version;
}

function starlight(args, options = {}) {
  const windows = process.platform === 'win32';
  const extension = windows ? '.exe' : '';
  const source = path.join(packageDir, 'binaries', 'starlight-' + process.platform + '-' + process.arch + extension);
  if (!fs.existsSync(source)) {
    throw new Error('This Starlight release provides Windows and Linux x64 binaries. Run npm ci on a supported host.');
  }

  // A short executable path avoids Windows failures in deeply nested checkouts.
  const tempDir = windows ? fs.mkdtempSync(path.join(os.tmpdir(), 'save-state-')) : null;
  const executable = tempDir ? path.join(tempDir, 'starlight.exe') : source;
  try {
    if (tempDir) fs.copyFileSync(source, executable);
    return execFileSync(executable, args, {
      cwd: root,
      env: { ...process.env, STARLIGHT_TYPES_DIR: path.join(packageDir, 'bin', 'millennium', 'types') },
      ...options,
    });
  } finally {
    if (tempDir) {
      if (fs.existsSync(executable)) fs.unlinkSync(executable);
      fs.rmdirSync(tempDir);
    }
  }
}

if (require.main === module) starlight(process.argv.slice(2), { stdio: 'inherit' });
module.exports = { root, pluginId, pluginVersion, starlight };
