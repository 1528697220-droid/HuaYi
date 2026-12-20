import assert from 'node:assert/strict';
import path from 'node:path';
import { createServer } from 'vite';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

const local = { getItem: () => null, setItem() {}, removeItem() {} };
Object.defineProperty(globalThis, 'localStorage', { value: local });
globalThis.window = { localStorage: local, setTimeout, clearTimeout };
globalThis.fetch = async () => { throw Error('Network disabled'); };
const server = await createServer({
  configFile: false, envFile: false, resolve: { alias: { '@': path.resolve('src') } },
  server: { middlewareMode: true, hmr: false, watch: null },
  optimizeDeps: { noDiscovery: true, include: [] }, esbuild: { jsx: 'automatic' },
});
const load = name => server.ssrLoadModule(`/src/features/${name}`);
const originalTimeout = globalThis.setTimeout;
try {
  const i18n = (await server.ssrLoadModule('/src/i18n/index.ts')).default;
  const { videoModels } = await load('canvas/models/media/jik/video.ts');
  const { jikVideoEstimate, withJikBilling } = await load('canvas/models/media/jik/spec.ts');
  const { jikRequestParameters, prepareJikParameters } = await load('canvas/infrastructure/jikRequest.ts');
  const { jikReferencePrompt } = await load('canvas/models/media/jik/videoReferences.ts');
  const { generateJikMedia } = await load('canvas/infrastructure/jikMedia.ts');
  const { readJikPrices, useJikAccountPrices } = await load('canvas/pricing/jikAccountPrices.ts');
  const { DramaStoryboard } = await load('drama/DramaStoryboard.tsx');
  const { videoFrameIssue } = await load('drama/dramaTimeline.ts');
  const id = 'jik/video-happywan';
  const model = 'video-happywan-720p';
  const size = '720p';
  const props = {
    projectId: 'offline', videoModelId: id, videoSize: size, videoModels,
    models: [], imageModels: [], assets: [], initialModel: '', presetSettings: { items: [] },
    scenes: [{ id: 'shot', title: 'Test', prompt: 'Test', duration: '11秒', shots: ['0-11s Test'], referenceAssetIds: [] }],
  };
  for (const [family, prices] of [[id, [0.15, 0.24, 0.45]], [id + '-prime', [0.195, 0.31, 0.5]]]) {
    const def = videoModels.find(m => m.id === family);
    assert.equal(def.minDurationSeconds, 4);
    assert.equal(def.maxDurationSeconds, 45);
    for (const [i, resolution] of ['480p', '720p', '1080p'].entries()) {
      assert.equal(def.resolveRequest({ resolution }).requestModel, `${family}-${resolution}`);
      assert.equal(jikVideoEstimate(family, resolution, 11).amount, prices[i]);
      assert.equal(def.pricing.quote({ resolution, settings: {}, referenceVideoCount: 1 }).amount, prices[i] * 2);
    }
  }
  assert.equal(jikVideoEstimate(id, size, 11).total, 2.64);
  assert.equal(jikVideoEstimate('jik/happywan', size, 11).total, 14.3);
  assert.equal(jikVideoEstimate(id, size, 3), undefined);
  const seedance = [
    ['video-mini', '2.0 Mini', [0.08, 0.14], 15, 9, 3, 3, 12],
    ['video-fast', '2.0 Fast', [0.13, 0.20], 15, 9, 3, 3, 12],
    ['video-pro', '2.0 Pro', [0.25, 0.38, 0.65, 2.20], 15, 9, 3, 3, 12],
    ['video-flash-2.5', '2.5 Flash', [0.17, 0.23], 30, 10, 5, 5, 20],
    ['video-pro-2.5', '2.5 Pro', [0.28, 0.45, 0.84, 2.35], 30, 30, 10, 10, 50],
  ];
  const refs = n => Array.from({ length: n }, (_, i) => `https://example.invalid/${i}`);
  const posts = [];
  globalThis.fetch = async (url, init) => {
    assert.equal(url, 'https://gzydjh.top/v1/videos');
    posts.push(JSON.parse(init.body));
    return Response.json({}, { status: 402 });
  };
  for (const [name, label, prices, max, images, videos, audios, total] of seedance) {
    const family = `jik/${name}`;
    const def = videoModels.find(m => m.id === family);
    assert.equal(def.displayName, `Seedance ${label}`);
    assert.equal(def.minDurationSeconds, 4);
    assert.equal(def.maxDurationSeconds, max);
    assert.equal(def.defaultDurationSeconds, 5);
    assert.ok(def.generationModes.some(m => m.value === 'first_last_frame'));
    assert.deepEqual(def.inputLimits, { maxImages: images, maxVideos: videos, maxAudios: audios });
    const sizes = ['480p', '720p', '1080p', '4k'].slice(0, prices.length);
    assert.deepEqual(def.resolutions.map(r => r.value), sizes);
    for (const [i, resolution] of sizes.entries()) {
      const apiModel = `${name}-${resolution}`;
      const request = def.resolveRequest({ resolution });
      assert.equal(request.requestModel, `jik/${apiModel}`);
      const estimate = jikVideoEstimate(family, resolution, 11);
      assert.equal(estimate.unit, 'second');
      assert.equal(estimate.amount, prices[i]);
      assert.equal(estimate.total, Math.round(prices[i] * 1100) / 100);
      const quote = (count, rates) => def.pricing.quote({
        resolution, settings: { jikUnitPrices: rates }, referenceVideoCount: count,
      }).amount;
      assert.equal(quote(0), prices[i]);
      assert.equal(quote(2), prices[i] * 2);
      assert.equal(quote(1, { [apiModel]: 0.12 }), 0.24);
      const payload = { model: request.requestModel, prompt: '@Image1 @Video1 @Audio1', aspectRatio: '9:16',
        extraParams: { duration_seconds: max, resolution, video_generation_mode: 'universal_reference' },
        referenceImages: refs(images), referenceVideos: refs(videos), referenceAudios: refs(total - images - videos) };
      const params = overrides => jikRequestParameters({ ...payload, ...overrides });
      assert.deepEqual(params({}), { duration: max, aspect_ratio: '9:16' });
      assert.equal(params({ extraParams: { duration_seconds: 4 } }).duration, 4);
      for (const seconds of [3, 4.5, max + 1]) assert.throws(() => params({ extraParams: { duration_seconds: seconds } }));
      assert.throws(() => params({ referenceImages: refs(images + 1), referenceVideos: [], referenceAudios: [] }));
      assert.throws(() => params({ referenceVideos: refs(videos + 1), referenceImages: [], referenceAudios: [] }));
      assert.throws(() => params({ referenceAudios: refs(audios + 1), referenceImages: [], referenceVideos: [] }));
      assert.throws(() => params({ referenceAudios: refs(total - images - videos + 1) }));
      const multi = { ...payload, referenceImages: refs(1), referenceVideos: refs(1), referenceAudios: refs(1) };
      await assert.rejects(generateJikMedia(multi, apiModel, 'offline', url => url), /JIK HTTP 402/);
      assert.deepEqual(posts.at(-1), { model: apiModel, prompt: payload.prompt, duration: max, aspect_ratio: '9:16',
        extra_images: refs(1), extra_videos: refs(1), extra_audios: refs(1) });
    }
  }
  assert.equal(posts.length, 14);
  console.log('PASS Seedance 2.0/2.5: 14 rates, exact request IDs, duration and reference limits, 14 intercepted POSTs');
  globalThis.fetch = async url => {
    assert.ok(decodeURIComponent(url).endsWith('/v1/pricing'));
    return Response.json({ items: [{ model, price: 23 }, { model: 'invalid', price: -1 }] });
  };
  const rates = await readJikPrices('offline');
  assert.deepEqual(rates, { [model]: 0.23 });
  assert.equal(jikVideoEstimate(id, size, 11, rates).total, 2.53);
  globalThis.fetch = async url => decodeURIComponent(url).endsWith('/pricing')
    ? new Response(null, { status: 404 })
    : Response.json({ data: [{ id: model, pricing: { your_price: 0.25 } }] });
  assert.deepEqual(await readJikPrices('offline'), { [model]: 0.25 });
  // React server rendering reads Zustand's initial snapshot instead of the live store.
  const snapshot = useJikAccountPrices.getInitialState();
  const { useSettingsStore } = await server.ssrLoadModule('/src/stores/settingsStore.ts');
  const settings = useSettingsStore.getInitialState();
  const renderScene = overrides => renderToStaticMarkup(createElement(DramaStoryboard, { ...props, ...overrides }));
  for (const lang of ['zh', 'en']) {
    await i18n.changeLanguage(lang);
    assert.ok(withJikBilling(id, 'video-happywan', i18n.t).startsWith(lang === 'zh' ? '按秒' : 'Per sec'));
    assert.ok(withJikBilling('jik/happywan', 'happywan', i18n.t).startsWith(lang === 'zh' ? '按次' : 'Per run'));
    for (const prices of [undefined, rates]) {
      snapshot.rates = prices;
      const markup = renderScene();
      const total = prices ? '¥2.53' : '¥2.64';
      assert.deepEqual(markup.match(/¥[\d.]+/g), [total]);
      const button = markup.split(`>${total}</span>`)[1];
      assert.match(button, /^<button\b[^>]*drama-generate-btn/);
      assert.ok(button.split('</button>')[0].includes(i18n.t('dramaStudio.generateVideo')));
      assert.match(markup, />11S</);
      assert.ok(!markup.includes(i18n.t('pricing.jikStandard')));
      assert.ok(!markup.includes(i18n.t('pricing.jikAccount')));
      assert.doesNotMatch(markup, /本次参考|Next request:|jikVideoInputs/);
    }
    assert.match(renderScene({ videoSize: '480p' }), />¥1\.65</);
    assert.match(renderScene({ videoModelId: 'jik/magi-2', videoSize: '1080p' }), />¥5\.00</);
    const mixed = renderScene({ scenes: [
      { ...props.scenes[0], videoModelOverride: 'jik/magi-2' },
      { ...props.scenes[0], id: 'other', videoModel: 'jik/magi-2' },
    ] });
    assert.deepEqual(mixed.match(/¥[\d.]+/g), ['¥5.00', '¥2.53']);
    assert.ok(i18n.exists('dramaStudio.followVideoModel'));
    const afterFirstModel = mixed.slice(mixed.indexOf('MAGI-2'));
    assert.match(afterFirstModel, /MAGI-2.*¥5\.00.*video-happywan.*¥2\.53/s);
    const missing = renderScene({ scenes: [{ ...props.scenes[0], videoModelOverride: 'disabled/model' }] });
    assert.ok(missing.includes(i18n.t('dramaStudio.sceneVideoModelUnavailable')));
    assert.doesNotMatch(missing, /¥/);
    assert.match(renderScene({ scenes: [{ ...props.scenes[0], duration: '10秒' }] }), />¥2\.30</);
    settings.showNodePrice = false;
    assert.doesNotMatch(renderScene(), /¥/);
    settings.showNodePrice = true;
  }
  console.log('PASS six variants, account and fallback rates, per-call/second, reference multiplier, inline total before generation and no reference summary in zh/en');
  const input = { model: 'jik/' + model, prompt: 'sample', aspectRatio: '16:9', extraParams: { duration_seconds: 11 } };
  for (const seconds of [3, 4.5, 46]) {
    assert.throws(() => jikRequestParameters({ ...input, extraParams: { duration_seconds: seconds } }));
  }
  assert.equal(videoFrameIssue('jik', 'first_last_frame', 1), undefined);
  assert.ok(videoFrameIssue('jik', 'first_last_frame', 3));
  assert.ok(videoFrameIssue('grsai', 'first_last_frame', 1));
  const frame = { ...input, extraParams: { ...input.extraParams, video_generation_mode: 'first_last_frame' },
    referenceImages: ['https://example.invalid/first.jpg'] };
  assert.throws(() => jikRequestParameters({ ...frame, referenceAudios: ['audio'] }));
  const bodies = [];
  globalThis.fetch = async (url, init) => {
    assert.ok(url.endsWith('/v1/videos'));
    bodies.push(JSON.parse(init.body));
    return Response.json({ code: 'INSUFFICIENT_BALANCE' }, { status: 402 });
  };
  for (const payload of [input, frame]) {
    await assert.rejects(generateJikMedia(payload, model, 'offline', url => url), /JIK HTTP 402/);
  }
  assert.deepEqual(bodies, [
    { model, prompt: 'sample', duration: 11, aspect_ratio: '16:9' },
    { model, prompt: 'sample', duration: 11, first_frame_url: frame.referenceImages[0] },
  ]);
  console.log('PASS duration limits, single first frame, exclusive fields, no resubmit after HTTP 402');
  const magi = videoModels.find(m => m.id === 'jik/magi-2');
  const apiId = 'magi-2-1080p';
  assert.equal(magi.displayName, 'MAGI-2');
  assert.equal(magi.resolveRequest({}).requestModel, `jik/${apiId}`);
  assert.deepEqual(magi.resolutions.map(r => r.value), ['1080p']);
  assert.deepEqual(magi.aspectRatios.map(r => r.value), ['16:9', '9:16', '1:1', '4:3', '3:4', '21:9']);
  assert.deepEqual(magi.generationModes.map(m => m.value), ['text_to_video', 'universal_reference']);
  assert.ok(!magi.extraParamsSchema.some(p => p.key === 'generate_audio'));
  assert.equal(jikRequestParameters({ ...input, extraParams: { generate_audio: false } }).generate_audio, false);
  const prompt = jikReferencePrompt('@顾昭使用@顾昭音色说，@视频1 @Image1 @布景(夜)',
    ['', '顾昭', '布景(夜)'], ['视频1'], ['顾昭音色']);
  assert.equal(prompt, '@Image2使用@Audio1说，@Video1 @Image1 @Image3');
  assert.equal(jikReferencePrompt('@同名 @顾昭音色', ['同名', '同名', '顾昭'], [], []), '@同名 @顾昭音色');
  const full = { model: `jik/${apiId}`, aspectRatio: '21:9', prompt,
    referenceImages: refs(10), referenceVideos: refs(5), referenceAudios: refs(3),
    extraParams: { duration_seconds: 30, resolution: '1080p', generate_audio: true, video_generation_mode: 'universal_reference' } };
  const params = changes => jikRequestParameters({ ...full, ...changes });
  for (const { value } of magi.aspectRatios) {
    assert.deepEqual(params({ aspectRatio: value }), { duration: 30, aspect_ratio: value });
  }
  assert.equal(params({ extraParams: {} }).duration, 5);
  assert.throws(() => params({ aspectRatio: '9:21' }));
  assert.throws(() => params({ prompt: '  ' }));
  for (const mode of ['first_last_frame', 'video_extend']) {
    assert.throws(() => params({ referenceImages: refs(1), referenceVideos: [], referenceAudios: [],
      extraParams: { video_generation_mode: mode } }));
  }
  for (const [field, count] of [['referenceImages', 11], ['referenceVideos', 6], ['referenceAudios', 4]]) {
    assert.throws(() => params({ referenceImages: [], referenceVideos: [], referenceAudios: [], [field]: refs(count) }));
  }
  const account = { [apiId]: 4.8 };
  for (const seconds of [4, 5, 11, 30]) {
    assert.equal(params({ extraParams: { duration_seconds: seconds, generate_audio: false } }).duration, seconds);
    assert.deepEqual(jikVideoEstimate(magi.id, '1080p', seconds), { unit: 'run', amount: 5, total: 5, account: false });
    assert.equal(jikVideoEstimate(magi.id, '1080p', seconds, account).total, 4.8);
  }
  for (const seconds of [3, 4.5, 31]) {
    assert.throws(() => params({ extraParams: { duration_seconds: seconds } }));
    assert.equal(jikVideoEstimate(magi.id, '1080p', seconds), undefined);
  }
  for (const referenceVideoCount of [0, 1, 5]) {
    const quote = jikUnitPrices => magi.pricing.quote({ resolution: '1080p', settings: { jikUnitPrices }, referenceVideoCount });
    assert.equal(quote().amount, 5);
    assert.equal(quote(account).amount, 4.8);
  }
  const probe = (video, audio) => prepareJikParameters(full, async (_, kind) => kind === 'video' ? video : audio);
  assert.deepEqual(await probe(6, 2), { duration: 30, aspect_ratio: '21:9' });
  assert.deepEqual(await probe(undefined, undefined), params({}));
  for (const lang of ['zh', 'en']) {
    await i18n.changeLanguage(lang);
    assert.equal(withJikBilling(magi.id, magi.displayName, i18n.t), `${lang === 'zh' ? '按次' : 'Per run'} · MAGI-2`);
    await assert.rejects(probe(6.01, 2), /MAGI-2.*30/);
    await assert.rejects(probe(1.99, 2), /MAGI-2.*(视频|video)/);
    await assert.rejects(probe(6, 1.99), /MAGI-2.*(音频|audio)/);
  }
  console.log('PASS MAGI-2 flat rate, account override, reference mapping, modes, 18 inputs and media durations');
  let waits = 0;
  globalThis.setTimeout = (fn, ms, ...args) => {
    if (ms === 8000) {
      if (++waits > 8) throw Error('Excess polls');
      return originalTimeout(fn, 0, ...args);
    }
    return originalTimeout(fn, ms, ...args);
  };
  for (const failed of [false, true]) {
    const calls = [];
    const result = failed ? { status: 'failed', error: { code: 'BLOCKED', message: 'rejected' }, do_not_retry: true }
      : { status: 'completed', video_url: 'https://example.invalid/result.mp4' };
    const responses = [{ task_id: 'task_magi', status: 'processing' }, { status: 'queued' },
      { status: 'dispatched' }, { status: 'running' }, result];
    globalThis.fetch = async (url, init) => {
      calls.push({ url, method: init.method ?? 'GET', body: init.body && JSON.parse(init.body) });
      const response = responses.shift();
      return Response.json(response, { status: response?.do_not_retry ? 503 : 200 });
    };
    const task = generateJikMedia(full, apiId, 'offline', url => url);
    if (failed) await assert.rejects(task, /"do_not_retry":true.*BLOCKED.*rejected/);
    else assert.equal(await task, result.video_url);
    assert.deepEqual(calls[0], { url: 'https://gzydjh.top/v1/videos', method: 'POST', body: {
      model: apiId, prompt, aspect_ratio: '21:9', duration: 30, extra_images: refs(10), extra_videos: refs(5), extra_audios: refs(3),
    } });
    assert.equal(calls.length, 5);
    assert.ok(calls.slice(1).every(call => call.method === 'GET' && call.url === 'https://gzydjh.top/v1/videos/task_magi'));
  }
  assert.equal(waits, 8);
  console.log('PASS MAGI-2 one POST per task, 8s polling, successful result and terminal failure without resubmit');
} finally {
  globalThis.setTimeout = originalTimeout;
  await server.close();
}
