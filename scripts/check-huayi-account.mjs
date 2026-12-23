import assert from 'node:assert/strict';
import path from 'node:path';
import { createServer } from 'vite';

const storage = { getItem: () => null, setItem() {}, removeItem() {} };
globalThis.window = { localStorage: storage, sessionStorage: storage, setTimeout, clearTimeout };
globalThis.localStorage = storage;
const catalog = () => Response.json({ models: [{ raw: 'demo', kind: 'text', provider: 'text', id: 'text/demo', online: true }] });

const vite = await createServer({
  configFile: false, envFile: false, resolve: { alias: { '@': path.resolve('src') } },
  server: { middlewareMode: true, hmr: false, watch: null },
  optimizeDeps: { noDiscovery: true, include: [] }, esbuild: { jsx: 'automatic' },
  define: { 'import.meta.env.VITE_API_BASE_URL': '"https://example.test"' },
});
const load = file => vite.ssrLoadModule('/src/' + file);

try {
  const { useSettingsStore: settings } = await load('stores/settingsStore.ts');
  const { useAuthStore: auth } = await load('stores/authStore.ts');
  const { syncHuayiProvider: sync } = await load('features/huayi/huayiProvider.ts');
  const { canvasAiGateway } = await load('features/canvas/application/canvasServices.ts');
  const provider = () => settings.getState().customApiProviders.find(item => item.id === 'custom-huayi');
  const saveKey = key => settings.getState().setCustomApiProviders(
    settings.getState().customApiProviders.map(item => item.id === 'custom-huayi' ? { ...item, apiKey: key } : item),
  );

  let loginUserId = 1;
  globalThis.fetch = async (url, init = {}) => {
    const target = String(url);
    if (target.endsWith('/studio/state')) return catalog();
    if (target.endsWith('/api/auth/login')) {
      const body = JSON.parse(init.body);
      loginUserId = body.username === 'other' ? 2 : 1;
      return Response.json({ access_token: `session-${loginUserId}`, token_type: 'bearer',
        user: { id: loginUserId, username: body.username, nickname: null, remaining_seconds: 0, is_admin: false } });
    }
    if (target.endsWith('/api/auth/register')) {
      return Response.json({ access_token: 'session-3', token_type: 'bearer',
        user: { id: 3, username: 'new-user', nickname: null, remaining_seconds: 0, is_admin: false } });
    }
    if (target.endsWith('/v1/models')) {
      assert.equal(init.headers.Authorization, 'Bearer manually-entered-key');
      return Response.json({ data: [] });
    }
    throw new Error(`Unexpected request ${target}`);
  };

  await sync(true);
  assert.equal(provider().apiKey, '', 'model catalog sync must leave a fresh key blank');
  assert.equal(settings.getState().apiKeys['custom-huayi'], '', 'legacy key mirror must stay blank');
  assert.ok(provider().models.some(item => item.mediaType === 'text'));

  await auth.getState().login('first', 'password');
  assert.equal(provider().apiKey, '', 'login and catalog sync must not inject the login token');
  saveKey('manually-entered-key');
  assert.equal(settings.getState().apiKeys['custom-huayi'], 'manually-entered-key');
  await sync(true);
  assert.equal(provider().apiKey, 'manually-entered-key', 'catalog sync must preserve a manual key');
  const realNow = Date.now;
  try {
    const due = realNow() + 3 * 60 * 60 * 1000;
    Date.now = () => due;
    await sync();
    assert.equal(provider().apiKey, 'manually-entered-key', 'automatic refresh must preserve a manual key');
  } finally {
    Date.now = realNow;
  }

  const { browserAiGateway } = await load('features/canvas/infrastructure/browserAiGateway.ts');
  for (const method of ['generateText', 'generateImage', 'submitGenerateImageJob']) {
    browserAiGateway[method] = async payload => payload.extraParams;
    const params = await canvasAiGateway[method]({
      model: 'custom-huayi/demo', prompt: 'test', size: '1k', aspectRatio: '1:1',
      extraParams: { custom_provider_media_type: 'text', custom_provider_api_key: 'stale-node-value', custom_provider_base_url: 'https://invalid.test', custom_provider_request_model: 'demo' },
    });
    assert.equal(params.custom_provider_api_key, 'manually-entered-key');
    assert.equal(params.custom_provider_base_url, 'https://example.test/v1');
    assert.equal(params.custom_provider_request_model, 'demo');
  }

  let requests = 0;
  browserAiGateway.generateText = async () => { requests++; return 'unexpected'; };
  saveKey('');
  await assert.rejects(canvasAiGateway.generateText({ model: 'custom-huayi/demo', prompt: 'test', extraParams: {} }), /Key/u);
  assert.equal(requests, 0, 'empty key must stop before transport');

  saveKey('manual-before-account-switch');
  await auth.getState().login('other', 'password');
  assert.equal(provider().apiKey, '', 'switching accounts must not carry a manually configured key');
  saveKey('manual-before-registration');
  await auth.getState().register('new-user', 'password', 'user@example.test', '123456');
  assert.equal(provider().apiKey, '', 'clearing account credentials must remain empty after model sync');

  const migration = settings.persist?.getOptions?.().migrate;
  assert.equal(typeof migration, 'function', 'settings migration should be available for regression checks');
  // Upgrades preserve locally configured keys, including older settings stored only in apiKeys.
  for (const apiKey of ['', 'legacy-local-key']) {
    const old = await migration({ customApiProviders: [{ id: 'custom-huayi', name: 'Huayi', apiKey, baseUrl: 'https://example.test/v1' }], apiKeys: { 'custom-huayi': 'legacy-local-key' } }, 13);
    assert.equal(old.customApiProviders.find(item => item.id === 'custom-huayi').apiKey, 'legacy-local-key');
    assert.equal(old.apiKeys['custom-huayi'], 'legacy-local-key');
  }
  const manualOld = await migration({ customApiProviders: [{ id: 'custom-huayi', name: 'Huayi', apiKey: 'legacy-manual-key', huayiKeyOwner: '1', baseUrl: 'https://example.test/v1' }] }, 13);
  assert.equal(manualOld.customApiProviders.find(item => item.id === 'custom-huayi').apiKey, 'legacy-manual-key');
  assert.equal('huayiKeyOwner' in manualOld.customApiProviders.find(item => item.id === 'custom-huayi'), false);

  console.log('PASS fresh login and catalog sync keep key empty');
  console.log('PASS manual key is preserved for requests and replaces stale node values');
  console.log('PASS empty key blocks transport, account switching and registration clear the key');
  console.log('PASS v13 migration preserves local keys and removes obsolete ownership metadata');
} finally {
  await vite.close();
}
