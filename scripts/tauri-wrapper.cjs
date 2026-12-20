const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const rootDir = path.resolve(__dirname, '..');
const args = process.argv.slice(2);
const tauriBin = path.join(
  rootDir,
  'node_modules',
  '@tauri-apps',
  'cli',
  'tauri.js',
);

const result = spawnSync(process.execPath, [tauriBin, ...args], {
  cwd: rootDir,
  stdio: 'inherit',
  shell: false,
});

const exitCode = typeof result.status === 'number' ? result.status : 1;

if (exitCode === 0 && shouldNormalizeInstallerNames(args)) {
  try {
    normalizeNsisInstallerName();
    normalizeMsiInstallerName();
  } catch (error) {
    console.error(`[tauri-wrapper] Failed to normalize installer name: ${error.message}`);
    process.exit(1);
  }
}

process.exit(exitCode);

function shouldNormalizeInstallerNames(argv) {
  const hasBuild = argv.includes('build');
  if (!hasBuild) return false;

  const bundlesIndex = argv.findIndex((arg) => arg === '--bundles' || arg === '-b');
  if (bundlesIndex >= 0) {
    return String(argv[bundlesIndex + 1] || '')
      .split(',')
      .map((item) => item.trim().toLowerCase())
      .some((item) => item === 'nsis' || item === 'msi');
  }

  return argv.some((arg) => {
    if (!/^--bundles=/.test(arg)) return false;
    const bundles = arg.slice(arg.indexOf('=') + 1).toLowerCase();
    return bundles.includes('nsis') || bundles.includes('msi');
  });
}

function normalizeNsisInstallerName() {
  const configPath = path.join(rootDir, 'src-tauri', 'tauri.conf.json');
  const config = JSON.parse(fs.readFileSync(configPath, 'utf8'));
  const version = String(config.version || require(path.join(rootDir, 'package.json')).version);
  const productName = String(config.productName || '');

  const nsisDir = path.join(rootDir, 'src-tauri', 'target', 'release', 'bundle', 'nsis');
  if (!fs.existsSync(nsisDir)) return;

  const targetName = `Huayi-Canvas_${version}_x64-setup.exe`;
  const targetPath = path.join(nsisDir, targetName);
  const sourceName = `${productName}_${version}_x64-setup.exe`;
  const sourcePath = path.join(nsisDir, sourceName);

  let source = fs.existsSync(sourcePath) ? sourcePath : null;
  if (!source) {
    const candidates = fs
      .readdirSync(nsisDir)
      .filter((name) => name.endsWith(`_${version}_x64-setup.exe`))
      .map((name) => {
        const filePath = path.join(nsisDir, name);
        return { filePath, mtimeMs: fs.statSync(filePath).mtimeMs };
      })
      .sort((a, b) => b.mtimeMs - a.mtimeMs);
    source = candidates[0]?.filePath || null;
  }

  if (!source || path.basename(source) === targetName) return;

  if (fs.existsSync(targetPath)) fs.rmSync(targetPath, { force: true });
  fs.renameSync(source, targetPath);
  console.log(`[tauri-wrapper] NSIS installer renamed to ${targetName}`);
}

function normalizeMsiInstallerName() {
  const configPath = path.join(rootDir, 'src-tauri', 'tauri.conf.json');
  const config = JSON.parse(fs.readFileSync(configPath, 'utf8'));
  const version = String(config.version || require(path.join(rootDir, 'package.json')).version);
  const productName = String(config.productName || '');

  const msiDir = path.join(rootDir, 'src-tauri', 'target', 'release', 'bundle', 'msi');
  if (!fs.existsSync(msiDir)) return;

  const targetName = `Huayi-Canvas_${version}_x64_zh-CN.msi`;
  const targetPath = path.join(msiDir, targetName);
  const sourceName = `${productName}_${version}_x64_zh-CN.msi`;
  const sourcePath = path.join(msiDir, sourceName);

  let source = fs.existsSync(sourcePath) ? sourcePath : null;
  if (!source) {
    const candidates = fs
      .readdirSync(msiDir)
      .filter((name) => name.endsWith(`_${version}_x64_zh-CN.msi`))
      .map((name) => {
        const filePath = path.join(msiDir, name);
        return { filePath, mtimeMs: fs.statSync(filePath).mtimeMs };
      })
      .sort((a, b) => b.mtimeMs - a.mtimeMs);
    source = candidates[0]?.filePath || null;
  }

  if (!source || path.basename(source) === targetName) return;

  if (fs.existsSync(targetPath)) fs.rmSync(targetPath, { force: true });
  fs.renameSync(source, targetPath);
  console.log(`[tauri-wrapper] MSI installer renamed to ${targetName}`);
}
