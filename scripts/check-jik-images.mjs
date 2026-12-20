import assert from 'node:assert/strict';
import path from 'node:path';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer } from 'vite';

const local = { getItem: () => null, setItem() {}, removeItem() {} };
Object.defineProperty(globalThis, 'localStorage', { value: local });
globalThis.window = { localStorage: local, setTimeout, clearTimeout };
globalThis.fetch = async () => { throw Error('Network disabled'); };
const server = await createServer({
  configFile: false, envFile: false, resolve: { alias: { '@': path.resolve('src') } },
  server: { middlewareMode: true, hmr: false, watch: null },
  optimizeDeps: { noDiscovery: true, include: [] }, esbuild: { jsx: 'automatic' },
});
const load = name => server.ssrLoadModule(`/src/${name}`);
const originalTimeout = globalThis.setTimeout;
try {
  const i18n = (await load('i18n/index.ts')).default;
  const registry = await load('features/canvas/models/registry.ts');
  const { jikImageEstimate } = await load('features/canvas/models/media/jik/spec.ts');
  const { jikRequestParameters } = await load('features/canvas/infrastructure/jikRequest.ts');
  const { browserAiGateway } = await load('features/canvas/infrastructure/browserAiGateway.ts');
  const { DramaJikStoryboardSize } = await load('features/drama/DramaJikImagePrice.tsx');
  const { readJikPrices, useJikAccountPrices } = await load('features/canvas/pricing/jikAccountPrices.ts');
  const models = registry.listImageModels([], { jik: true });
  const basicRatios = ['1:1', '16:9', '9:16', '4:3', '3:4', '21:9'];
  const gptRatios = [...basicRatios, '3:2', '2:3', '9:21', '4:5', '5:4', '1:2', '2:1', '1:3', '3:1'];
  const standardSizes = ['1K', '2K', '4K'];
  const cases = [
    ['jik/image-2.5', 'GPT Image 2.5', standardSizes, [0.10, 0.14, 0.19], gptRatios, '9:21'],
    ['jik/image-2.6', 'GPT Image 2.6', standardSizes, [0.22, 0.41, 0.54], gptRatios, '9:21'],
    ['jik/image-seedream55', 'Seedream 5.5', ['1.5K', '2K', '3K'], [0.07, 0.13, 0.31], basicRatios, '21:9'],
    ['jik/image-nb3', 'Nano Banana 3.0', standardSizes, [0.16, 0.26, 0.55], basicRatios, '9:16'],
    ['jik/image-nb21', 'Nano Banana 2.1', standardSizes, [0.16, 0.26, 0.55], basicRatios, '16:9'],
    ['jik/image-nbpro', 'Nano Banana Pro', standardSizes, [0.32, 0.37, 0.79], basicRatios, '3:4'],
  ];
  const refs = ['https://example.invalid/first.png', 'https://example.invalid/second.png'];
  const result = 'https://example.invalid/done.png';
  const payloads = [];
  for (const [family, displayName, sizes, prices, ratios, ratio] of cases) {
    const model = models.find(m => m.id === family);
    assert.equal(model.displayName, displayName);
    assert.equal(model.defaultAspectRatio, '1:1');
    assert.equal(model.defaultResolution, sizes[0]);
    assert.deepEqual(model.resolutions.map(item => item.value), sizes);
    assert.deepEqual(new Set(model.aspectRatios.map(item => item.value)), new Set(ratios));
    for (const [i, size] of sizes.entries()) {
      const referenceImages = refs.slice(0, i);
      const { requestModel } = model.resolveRequest({ referenceImageCount: i, resolution: size });
      assert.equal(requestModel, `${family}-${size}`);
      const apiId = requestModel.slice(4);
      const extraParams = registry.buildProviderRuntimeExtraParams({
        providerId: 'jik', providerApiKey: 'offline', mediaType: 'image', requestModel,
        extraParams: { quality: 'high', batchSize: 3 },
      });
      assert.equal(extraParams.custom_provider_request_model, apiId);
      assert.equal(extraParams.quality, undefined);
      const quote = model.pricing.quote({ resolution: size, settings: {}, extraParams });
      assert.equal(quote.amount, prices[i]);
      assert.equal(quote.metadata.unit, 'image');
      assert.equal(jikImageEstimate(family, size).amount, prices[i]);
      assert.equal(jikImageEstimate(family, size, { [apiId]: 0.08 }).amount, 0.08);
      const prompt = i === 2 ? '图片1的主体，图片2的背景' : 'test';
      const payload = { model: requestModel, size, aspectRatio: ratio, prompt, extraParams, referenceImages };
      assert.throws(() => jikRequestParameters({ ...payload, prompt: '  ' }));
      assert.throws(() => jikRequestParameters({ ...payload, referenceVideos: [refs[0]] }));
      assert.throws(() => jikRequestParameters({ ...payload, referenceAudios: [refs[0]] }));
      for (const aspectRatio of ratios) {
        assert.deepEqual(jikRequestParameters({ ...payload, aspectRatio }), { aspect_ratio: aspectRatio, async: true });
      }
      assert.equal(jikRequestParameters({ ...payload, aspectRatio: 'auto' }).aspect_ratio, '1:1');
      assert.throws(() => jikRequestParameters({ ...payload, aspectRatio: '7:11' }));
      if (!ratios.includes('9:21')) assert.throws(() => jikRequestParameters({ ...payload, aspectRatio: '9:21' }));
      payloads.push(payload);
    }
  }
  const model = models.find(m => m.id === 'jik/image-2.6');
  const seedream = models.find(m => m.id === 'jik/image-seedream55');
  const [nb3, nb21, nbPro] = ['nb3', 'nb21', 'nbpro'].map(id => models.find(m => m.id === `jik/image-${id}`));
  globalThis.fetch = async url => {
    assert.ok(decodeURIComponent(url).endsWith('/v1/pricing'));
    return Response.json({ items: [
      { model: 'image-nb3-2K', price: 21 }, { model: 'image-nb21-2K', price: 23 }, { model: 'image-nbpro-2K', price: 33 },
    ] });
  };
  const bananaRates = await readJikPrices('offline');
  const render = (size, selected = model) => renderToStaticMarkup(createElement(DramaJikStoryboardSize, {
    model: selected, size, defaultSize: '4K', disabled: false, onChange() {},
  }));
  const snapshot = useJikAccountPrices.getInitialState();
  for (const lang of ['zh', 'en']) {
    await i18n.changeLanguage(lang);
    snapshot.rates = undefined;
    assert.match(render(), /4K · ¥0\.54/);
    assert.match(render('2K'), /2K · ¥0\.41/);
    assert.match(render(undefined, seedream), /1\.5K · ¥0\.07/);
    assert.match(render('3K', seedream), /3K · ¥0\.31/);
    assert.match(render(undefined, nb3), /4K · ¥0\.55/);
    assert.match(render('2K', nb21), /2K · ¥0\.26/);
    assert.match(render('1K', nbPro), /1K · ¥0\.32/);
    snapshot.rates = { ...bananaRates, 'image-2.6-2K': 0.36, 'image-seedream55-2K': 0.11 };
    assert.match(render('2K', nb3), /2K · ¥0\.21/);
    assert.match(render('2K', nb21), /2K · ¥0\.23/);
    assert.match(render('2K', nbPro), /2K · ¥0\.33/);
    assert.match(render(undefined, nbPro), /4K · ¥0\.79/);
    assert.match(render('2K', seedream), /2K · ¥0\.11/);
    assert.match(render('2K'), /2K · ¥0\.36/);
    assert.ok(render('2K').includes(i18n.t('pricing.jikAccount')));
    assert.ok(render('1K').includes(i18n.t('pricing.jikStandard')));
  }
  assert.equal(payloads.length, 18);
  console.log('PASS JIK GPT, Seedream and Nano Banana: 18 rates and IDs, 15/6 ratios, bilingual sizes and per-model account pricing');

  const posts = [];
  let polls = 0;
  let waits = 0;
  globalThis.setTimeout = (fn, ms, ...args) => {
    if (ms === 5000) { waits++; return originalTimeout(fn, 0, ...args); }
    return originalTimeout(fn, ms, ...args);
  };
  globalThis.fetch = async (url, init) => {
    const target = decodeURIComponent(url);
    if (init.method === 'POST') {
      assert.ok(target.endsWith('/v1/images/generations'));
      posts.push(JSON.parse(init.body));
      return Response.json({ status: 'processing', task_id: 'test-img' }, { status: 202 });
    }
    if (++polls > payloads.length * 2) return Response.json({ status: 'failed', error: 'Unexpected poll' });
    assert.ok(target.endsWith('/v1/images/generations/test-img'));
    return Response.json(polls % 2 ? { status: 'processing' } : { status: 'completed', data: [{ url: result }] });
  };
  for (const payload of payloads) {
    assert.equal(await browserAiGateway.generateImage(payload), result);
    assert.deepEqual(posts.at(-1), {
      model: payload.model.slice(4), prompt: payload.prompt, aspect_ratio: payload.aspectRatio, async: true,
      ...(payload.referenceImages.length ? { image_url: payload.referenceImages } : {}),
    });
  }
  assert.equal(posts.length, payloads.length);
  assert.equal(polls, payloads.length * 2);
  assert.equal(waits, polls);
  let submissions = 0;
  let queries = 0;
  globalThis.fetch = async (_, init) => {
    if (init.method === 'POST') {
      assert.equal(++submissions, 1);
      return Response.json({ task_id: 'blocked', status: 'processing' });
    }
    queries++;
    return Response.json({ status: 'failed', error: { message: 'Content rejected' } });
  };
  await assert.rejects(browserAiGateway.generateImage(payloads.at(-1)), /Content rejected/);
  assert.equal(submissions, 1);
  assert.equal(queries, 1);
  globalThis.setTimeout = originalTimeout;
  console.log('PASS HTTP 202, 5s polls, reference order, no quality or duplicate size, no resubmit on rejection');

  const { useProjectStore } = await load('stores/projectStore.ts');
  const { useSettingsStore } = await load('stores/settingsStore.ts');
  const { CANVAS_NODE_TYPES: T } = await load('features/canvas/domain/canvasNodes.ts');
  const { canvasAiGateway } = await load('features/canvas/application/canvasServices.ts');
  const { generateDramaStoryboardImage } = await load('features/drama/dramaStoryboardService.ts');
  useSettingsStore.setState({ apiKeys: { jik: 'offline' }, providerEnabled: { jik: true } });
  canvasAiGateway.setApiKey = async () => {};
  const calls = [];
  canvasAiGateway.generateImage = async payload => { calls.push(payload); throw Error('Intercepted'); };
  const switches = [
    [model, undefined, '4K'], [model, '2K', '2K'], [model, undefined, '4K'],
    [seedream, undefined, '1.5K'], [seedream, '3K', '3K'], [seedream, undefined, '1.5K'],
    [nb3, undefined, '4K'], [nb21, '2K', '2K'], [nbPro, '1K', '1K'], [nbPro, undefined, '4K'],
  ];
  for (const [selected, size, expected] of switches) {
    const dramaWorkflow = { imageModel: 'jik/image-2.5', size: '4K', storyboardImageModel: selected.id, storyboardImageSize: size };
    useProjectStore.setState({ currentProject: { id: 'test', nodes: [
      { id: 'input', type: T.scriptInput, data: { dramaWorkflow } },
      { id: 'shots', type: T.storyboardPrompt, data: { scenes: [{ id: 's', prompt: 'test' }] } },
    ] } });
    await assert.rejects(generateDramaStoryboardImage('test', 's', () => true), /Intercepted/);
    assert.equal(calls.at(-1).model, `${selected.id}-${expected}`);
  }
  assert.equal(calls.length, switches.length);
  console.log('PASS storyboard request follows asset size, switches independently, then returns to inherited size');
} finally {
  globalThis.setTimeout = originalTimeout;
  await server.close();
}
