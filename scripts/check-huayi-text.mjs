import assert from 'node:assert/strict';
import path from 'node:path';
import { readFileSync } from 'node:fs';
import { createServer } from 'vite';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

const storage = { getItem: () => null, setItem() {}, removeItem() {} };
Object.defineProperty(globalThis, 'localStorage', { value: storage });
globalThis.window = { localStorage: storage, sessionStorage: storage, setTimeout, clearTimeout };
const row = raw => ({ raw, kind: 'text', provider: 'text', id: 'text/' + raw, online: true, priceIn: 1800000, priceOut: 7200000 });
let rows = [row('alpha'), row('alpha'), row('beta'), { ...row('gone'), online: false }];
let catalogRequests = 0;
globalThis.fetch = async url => {
  assert.equal(String(url), 'https://example.test/studio/state');
  catalogRequests++;
  if (!rows) throw new Error('offline');
  return Response.json({ models: rows });
};
const vite = await createServer({
  configFile: false, envFile: false, resolve: { alias: { '@': path.resolve('src') } },
  server: { middlewareMode: true, hmr: false, watch: null },
  optimizeDeps: { noDiscovery: true, include: [] }, esbuild: { jsx: 'automatic' },
  define: { 'import.meta.env.VITE_API_BASE_URL': '"https://example.test"' },
});
const load = name => vite.ssrLoadModule('/src/' + name);
try {
  const i18n = (await load('i18n/index.ts')).default;
  await i18n.changeLanguage('zh');
  const { useSettingsStore: store } = await load('stores/settingsStore.ts');
  const { syncHuayiProvider, clearHuayiProvider } = await load('features/huayi/huayiProvider.ts');
  const { listTextModels, listVideoModels, listImageModels } = await load('features/canvas/models/registry.ts');
  const { ModelPriceBadge } = await load('features/canvas/ui/ModelPriceBadge.tsx');
  const providers = () => store.getState().customApiProviders;
  const mine = model => model.providerId === 'custom-huayi';
  const list = () => listTextModels(providers()).filter(mine);
  const sync = () => syncHuayiProvider(true);
  store.setState({ showNodePrice: true });
  await sync();
  assert.deepEqual(list().map(m => m.id), ['custom-huayi/alpha', 'custom-huayi/beta']);
  assert.equal(listImageModels(providers()).filter(mine).length, 0);
  assert.equal(listVideoModels(providers()).filter(mine).length, 0);
  const model = list()[0];
  assert.equal(model.defaultExtraParams.custom_provider_request_model, 'alpha');
  assert.equal(model.defaultExtraParams.custom_provider_base_url, 'https://example.test/v1');
  assert.equal(model.defaultExtraParams.custom_provider_interface_template, 'openai-chat');
  assert.match(renderToStaticMarkup(createElement(ModelPriceBadge, { model })), /按 Token 计费/u);
  store.getState().setLastSelectedModelId('text', model.id);
  store.getState().setCustomApiProviders(providers().map(p => p.id !== 'custom-huayi' ? p : ({
    ...p, models: p.models.map(m => ({ ...m, enabled: m.requestModel !== 'alpha' })),
  })));
  await sync();
  assert.deepEqual(list().map(m => m.id), ['custom-huayi/beta']);
  assert.equal(store.getState().lastSelectedModelIds.text, 'custom-huayi/beta');
  const realNow = Date.now;
  try {
    let now = realNow();
    Date.now = () => now;
    const minute = 60_000;
    await sync();
    const initial = catalogRequests;
    rows = [row('alpha'), row('gamma')];
    for (let i = 1; i < 180; i++) {
      now += minute;
      await syncHuayiProvider();
    }
    assert.equal(catalogRequests, initial);
    now += minute;
    await Promise.all([syncHuayiProvider(), syncHuayiProvider(true)]);
    assert.equal(catalogRequests, initial + 1);
    assert.deepEqual(list().map(m => m.id), ['custom-huayi/gamma']);
    rows = null;
    now += 180 * minute;
    await syncHuayiProvider();
    assert.equal(catalogRequests, initial + 2);
    assert.deepEqual(list().map(m => m.id), ['custom-huayi/gamma']);
    rows = [];
    now += 4 * minute;
    await syncHuayiProvider();
    assert.equal(catalogRequests, initial + 2);
    now += minute;
    await syncHuayiProvider();
    assert.equal(list().length, 0);
    rows = [row('beta')];
    await sync();
    assert.equal(catalogRequests, initial + 4);
    assert.equal(list().length, 1);
    console.log('PASS 3h refresh, shared request, 5min retry and manual override');
  } finally {
    Date.now = realNow;
  }
  rows = null;
  await sync();
  assert.equal(list().length, 1);
  rows = [];
  await sync();
  assert.equal(list().length, 0);
  rows = process.argv[2] ? JSON.parse(readFileSync(process.argv[2], 'utf8')) : [row('alpha')];
  await sync();
  const expected = rows.filter(m => m.kind === 'text' && m.online).map(m => m.raw).sort();
  assert.ok(expected.length);
  assert.deepEqual(list().map(m => m.defaultExtraParams.custom_provider_request_model).sort(), expected);
  const { browserAiGateway } = await load('features/canvas/infrastructure/browserAiGateway.ts');
  const { buildProviderRuntimeExtraParams } = await load('features/canvas/models/registry.ts');
  for (const entry of list()) {
    const raw = entry.defaultExtraParams.custom_provider_request_model;
    globalThis.fetch = async (url, init) => {
      const target = new URL(url, 'https://example.test');
      assert.equal(target.searchParams.get('url'), 'https://example.test/v1/chat/completions');
      const data = JSON.parse(init.body);
      assert.equal(data.model, raw);
      assert.equal(data.messages.at(-1).content, 'ping');
      return Response.json({ choices: [{ message: { role: 'assistant', content: 'pong' } }] });
    };
    const { requestModel } = entry.resolveRequest({ referenceImageCount: 0 });
    const extraParams = buildProviderRuntimeExtraParams({
      providerId: entry.providerId, providerApiKey: 'offline-test', requestModel, mediaType: 'text',
      extraParams: entry.defaultExtraParams,
    });
    const result = await browserAiGateway.generateText({
      model: requestModel, prompt: 'ping', referenceImages: [], size: '1K', aspectRatio: '1:1', extraParams,
    });
    assert.equal(result, 'pong');
  }
  console.log('PASS chat request and response mapping for', expected.length, 'models');
  clearHuayiProvider();
  assert.equal(providers().find(p => p.id === 'custom-huayi').apiKey, '');
  console.log('PASS text catalog, template, pricing badge, preferences, offline cache, delisting, logout');
} finally {
  await vite.close();
}
