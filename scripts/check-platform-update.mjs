import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { createServer } from 'vite';

const memory = { getItem: () => null, setItem() {}, removeItem() {} };
Object.defineProperty(globalThis, 'localStorage', { value: memory });
globalThis.window = { localStorage: memory, setTimeout, clearTimeout };
let manifest = null;
const server = await createServer({
  configFile: false,
  envFile: false,
  resolve: { alias: { '@': path.resolve('src') } },
  server: { middlewareMode: true, hmr: false, watch: null },
  optimizeDeps: { noDiscovery: true, include: [] },
  esbuild: { jsx: 'automatic' },
});
try {
  const originalLoad = server.ssrLoadModule.bind(server);
  server.ssrLoadModule = async (url, ...args) => {
    if (url === '/src/commands/update.ts') {
      return {
        fetchUpdateManifest: async requested => {
          assert.equal(requested, 'https://huayi-canvas.top/updates/latest.json');
          return manifest;
        },
      };
    }
    if (url === '@tauri-apps/api/app' || url.startsWith('@tauri-apps/api/app?')) {
      return { getVersion: async () => '2.0.12' };
    }
    return originalLoad(url, ...args);
  };
  const source = await originalLoad('/src/features/update/application/checkForUpdate.ts');
  for (const platform of ['windows', 'macos']) {
    const current = platform === 'windows'
      ? { version: '2.0.13', url: 'https://github.com/1528697220-droid/HuaYi/releases/download/v2.0.13/Huayi-Canvas_2.0.13_x64-setup.exe', size: 73000000 }
      : { version: '2.0.13', url: 'https://github.com/1528697220-droid/HuaYi/releases/download/v2.0.13/Huayi-Canvas_2.0.13_universal.dmg', size: 120000000 };
    manifest = { version: '2.0.12', url: 'legacy-windows', platforms: { [platform]: current } };
    const result = await source.checkForUpdate();
    assert.equal(result.hasUpdate, true);
    assert.equal(result.url, current.url);
    assert.equal(result.size, current.size);
    assert.equal(result.force, false);
    console.log(platform, result.latestVersion, result.url);
  }
  manifest = { version: '2.0.12', url: 'legacy-windows', force: true };
  assert.equal((await source.checkForUpdate()).hasUpdate, false);
  assert.equal((await source.checkForUpdate()).force, false);
  const app = readFileSync('src/App.tsx', 'utf8');
  const dialog = readFileSync('src/components/UpdateAvailableDialog.tsx', 'utf8');
  assert.match(app, /if \(!isHydrated \|\| !settingsReady\)/);
  assert.match(app, /onCheckUpdate=\{handleManualCheckUpdate\}/);
  assert.match(dialog, /updateSize/);
  assert.match(dialog, /onClick=\{handleUpdateNow\}/);
  console.log('PASS platform selection, optional updates, settings hydration and manual update flow');
} finally {
  await server.close();
}
