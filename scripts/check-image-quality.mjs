import assert from 'node:assert/strict';
import path from 'node:path';
import { createServer } from 'vite';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

const local = { getItem: () => null, setItem() {}, removeItem() {} };
Object.defineProperty(globalThis, 'localStorage', { value: local });
globalThis.window = { localStorage: local, setTimeout, clearTimeout };
const requests = [];
globalThis.fetch = async (url, init) => {
  requests.push(JSON.parse(init.body));
  throw Error('Offline interception');
};
const server = await createServer({
  configFile: false, envFile: false, resolve: { alias: { '@': path.resolve('src') } },
  server: { middlewareMode: true, hmr: false, watch: null },
  optimizeDeps: { noDiscovery: true, include: [] }, esbuild: { jsx: 'automatic' },
});
const load = name => server.ssrLoadModule(`/src/features/${name}`);
try {
  const registry = await load('canvas/models/registry.ts');
  const { imageQuality, resetImageSelection } = await load('canvas/models/imageQuality.ts');
  const { grsaiDesktopExtras } = await load('canvas/infrastructure/grsaiParameters.ts');
  const { browserAiGateway } = await load('canvas/infrastructure/browserAiGateway.ts');
  const { dramaImageParams } = await load('drama/dramaImageOptions.ts');
  const { ImageQualityControl } = await load('canvas/ui/ImageQualityControl.tsx');
  const { ModelParamsControls } = await load('canvas/ui/ModelParamsControls.tsx');
  const i18n = (await server.ssrLoadModule('/src/i18n/index.ts')).default;
  const { humanizeDramaError } = await load('drama/dramaErrorMessage.ts');
  for (const lang of ['zh', 'en']) {
    await i18n.changeLanguage(lang);
    const msg = humanizeDramaError('Grsai HTTP 400 Bad Request: {"id":"","status":"failed","error":"Parameter data type error"}');
    assert.match(msg, /Grsai.*400/);
    assert.match(msg, /参数类型|parameter type/);
    assert.doesNotMatch(msg, /密钥|API key/);
  }
  const providers = ['mart', 'grsai', 'runninghub', 'ark', 'agnes', 'jik', 'dreamina'];
  const models = registry.listImageModels([], Object.fromEntries(providers.map(id => [id, true])));
  const full = ['auto', 'low', 'medium', 'high', 'xhigh', 'max'];
  const four = full.slice(0, 4);
  const cases = {
    'grsai/gpt-image-2.5-flare': [four, 'auto'],
    'grsai/gpt-image-2.5-sunburst': [full, 'auto'],
    'grsai/gpt-image-2.6-flare': [four, 'auto'],
    'grsai/gpt-image-2.6-sunburst': [four, 'auto'],
    'runninghub-model/gpt-image-2': [four.slice(1), 'medium', 'official'],
    'runninghub-model/midjourney-v8-1': [['1', '4'], '1'],
    'runninghub-model/midjourney-v7': [['1', '2', '4'], '1'],
    'mart/gpt-image-2': [four, 'medium', 'official'],
    'mart/gpt-image-2.5': [full, 'medium'],
    'mart/gpt-image-2.6-flare': [full, 'medium'],
    'mart/gpt-image-2.6-sunburst': [full, 'high'],
  };
  const runtime = (model, extraParams, count = 0) => {
    const { requestModel } = model.resolveRequest({ referenceImageCount: count, resolution: '2K' });
    return registry.buildProviderRuntimeExtraParams({
      providerId: model.providerId, providerApiKey: 'offline', requestModel, mediaType: 'image', extraParams,
    });
  };
  const render = (model, params) => renderToStaticMarkup(createElement(ImageQualityControl, { model, params, onChange() {} }));
  const toolbar = (model, params) => renderToStaticMarkup(createElement(ModelParamsControls, {
    imageModels: [model], selectedModel: model, extraParams: params,
    resolutionOptions: model.resolutions, selectedResolution: { value: '2K', label: '2K' },
    aspectRatioOptions: model.aspectRatios, selectedAspectRatio: { value: '21:9', label: '21:9' },
    triggerSize: 'sm', showProviderName: false, onExtraParamChange() {},
  }));
  // Exercise the retired Grsai adapter directly without listing it for users.
  for (const id of Object.keys(cases)) {
    if (id.startsWith('grsai/') && !models.some(model => model.id === id)) {
      const fixture = await load('canvas/models/media/grsai/image/' + id.slice(6) + '.ts');
      models.push(fixture.imageModel);
    }
    assert.ok(models.some(model => model.id === id), id);
  }
  for (const model of models) {
    const [options, fallback, variant] = cases[model.id] ?? [];
    if (!options || variant) {
      const stale = { ...model.defaultExtraParams, quality: 'high' };
      assert.equal(render(model, stale), '', model.id);
      assert.doesNotMatch(toolbar(model, stale), /aria-expanded=/, model.id);
      assert.equal(runtime(model, stale).quality, undefined, model.id);
      if (!options) continue;
    }
    const params = dramaImageParams(model, { variant, quality: 'invalid' });
    assert.deepEqual(imageQuality(model, params).options.map(o => o.value), options, model.id);
    assert.equal(runtime(model, params).quality, fallback, model.id);
    for (const quality of options) {
      const selected = dramaImageParams(model, { variant, quality });
      assert.equal(runtime(model, selected).quality, quality, model.id);
      for (const language of ['zh', 'en']) {
        await i18n.changeLanguage(language);
        const markup = render(model, selected);
        assert.equal(markup.match(/aria-pressed=/g)?.length, options.length);
        assert.equal(markup.match(/aria-pressed="true"/g)?.length, 1);
        assert.doesNotMatch(markup, /modelParams\./);
        const buttons = toolbar(model, selected).match(/<button\b.*?<\/button>/g);
        const label = /^\d+$/.test(quality) ? quality : i18n.t(`modelParams.levels.${quality}`);
        assert.match(buttons[1], /21:9.*2K/, model.id);
        assert.ok(buttons[2].includes(`aria-label="${i18n.t('modelParams.quality')} · ${label}"`), model.id);
        assert.ok(buttons[2].includes(`>${label}</span>`), model.id);
      }
    }
  }
  console.log(`OK: ${models.length} built-in images; ${Object.keys(cases).length} selectable models, defaults, invalid values and bilingual rendering`);
  assert.deepEqual(resetImageSelection({ quality: 'high', mart_model_variant: 'official', batchSize: 2 }), { batchSize: 2 });
  const rh = models.find(model => model.id === 'runninghub-model/gpt-image-2');
  assert.equal(runtime(rh, dramaImageParams(rh, { variant: 'official' })).runninghub_request_model, 'rhart-image-g-2-official');
  assert.equal(runtime(rh, dramaImageParams(rh, { quality: 'high' })).runninghub_request_model, 'rhart-image-g-2');
  const mart = models.find(model => model.id === 'mart/gpt-image-2.5');
  const quote = quality => mart.pricing.quote({ resolution: '1K', extraParams: dramaImageParams(mart, { quality }) }).amount;
  assert.ok(quote('high') > quote('low'));
  const { buildCharacterCacheKey } = await load('canvas/workflow/characterCache.ts');
  const cacheKey = (quality, variant) => buildCharacterCacheKey('same prompt', mart.id, mart.providerId,
    dramaImageParams(mart, { quality, variant }), '2K', '16:9');
  assert.notEqual(cacheKey('low', 'flare'), cacheKey('high', 'flare'));
  assert.notEqual(cacheKey('high', 'sunburst'), cacheKey('high', 'flare'));
  for (const model of models.filter(m => /^(mart|grsai)\/gpt-image/.test(m.id))) {
    const [levels, , required] = cases[model.id] ?? [];
    const variants = model.id === mart.id ? ['flare', 'sunburst'] : required ? [undefined, required] : [undefined];
    for (const variant of variants) {
      const allowed = !required || variant ? levels : undefined;
      const quality = allowed?.at(-1) ?? 'high';
      const params = dramaImageParams(model, { quality, variant });
      for (const referenceImages of [[], ['https://example.invalid/test.png']]) {
        const { requestModel } = model.resolveRequest({ referenceImageCount: referenceImages.length });
        const extraParams = runtime(model, params, referenceImages.length);
        const payload = { model: requestModel, size: '2K', aspectRatio: '16:9', prompt: 'offline', extraParams, referenceImages };
        const before = requests.length;
        await assert.rejects(browserAiGateway.generateImage(payload), /Offline interception/);
        assert.equal(requests.length, before + 1);
        const body = requests.at(-1);
        if (model.providerId === 'grsai') {
          assert.equal(body.quality, allowed ? quality : 'auto');
          assert.equal(grsaiDesktopExtras(payload).grsai_parameters.quality, body.quality);
          assert.equal(body.aspectRatio, allowed ? '2048x1152' : '16:9');
        } else {
          assert.equal(body.quality, allowed ? quality : undefined);
          assert.equal(body.resolution, '2k');
          assert.deepEqual(body.image_urls ?? [], referenceImages);
          if (variant) assert.ok(body.model.endsWith(`-${variant}`), body.model);
        }
      }
    }
  }
  console.log(`OK: ${requests.length} offline POST bodies, desktop Grsai fields, version routing and pricing`);
} finally {
  await server.close();
}
