import assert from 'node:assert/strict';
import path from 'node:path';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { setTimeout as wait } from 'node:timers/promises';
import { createServer } from 'vite';

const local = { getItem: () => null, setItem() {}, removeItem() {} };
Object.defineProperty(globalThis, 'localStorage', { value: local });
globalThis.window = { localStorage: local, setTimeout, clearTimeout };
globalThis.fetch = async () => { throw Error('Network disabled'); };
globalThis.Image = class {
  naturalWidth = 1;
  naturalHeight = 1;
  set src(value) { queueMicrotask(() => value.startsWith('data:text/html') ? this.onerror() : this.onload()); }
};
const server = await createServer({
  // JIK is no longer listed. Load its legacy fixtures only in this isolated regression suite.
  plugins: [{ name: 'legacy-jik-fixtures', enforce: 'pre', transform(code, id) {
    if (id.endsWith('/canvas/models/registry.ts')) return code.replace(/^  'jik',\r?$/m, '');
  } }],
  configFile: false, envFile: false, resolve: { alias: { '@': path.resolve('src') } },
  server: { middlewareMode: true, hmr: false, watch: null },
  optimizeDeps: { noDiscovery: true, include: [] }, esbuild: { jsx: 'automatic' },
});
const load = name => server.ssrLoadModule(`/src/${name}`);
const originalNow = Date.now;
const originalTimeout = globalThis.setTimeout;
try {
  const i18n = (await load('i18n/index.ts')).default;
  const { useProjectStore } = await load('stores/projectStore.ts');
  const { useSettingsStore } = await load('stores/settingsStore.ts');
  const { CANVAS_NODE_TYPES: T } = await load('features/canvas/domain/canvasNodes.ts');
  const { canvasAiGateway } = await load('features/canvas/application/canvasServices.ts');
  const { resolveImageTimeoutMs } = await load('features/drama/dramaAssetService.ts');
  const { useDramaTaskQueue } = await load('features/drama/dramaTaskQueue.ts');
  const { sceneImageTasks, canQueueSceneImage } = await load('features/drama/dramaImageTasks.ts');
  const { DramaSceneImageStatus, DramaSceneTaskStatus, DramaSceneImageError } = await load('features/drama/DramaSceneImageStatus.tsx');
  const q = useDramaTaskQueue.getState;
  const p = useProjectStore.getState;
  const shot = { id: 's', title: 'Shot', prompt: 'test', videoError: 'unrelated' };
  const input = { projectId: 'p', sceneId: shot.id, kind: 'sceneImage', label: 'image' };
  const task = () => sceneImageTasks('p', q().items).get('s');
  const status = (item, paused = false, hasImage = false) =>
    renderToStaticMarkup(createElement(DramaSceneImageStatus, { task: item, paused, hasImage }));
  const workflow = { imageModel: 'jik/image-2.6', size: '1K', aspectRatio: '1:1' };
  useProjectStore.setState({ currentProjectId: 'p', currentProject: { id: 'p', edges: [], nodes: [
    { id: 'input', type: T.scriptInput, data: { dramaWorkflow: workflow } },
    { id: 'shots', type: T.storyboardPrompt, data: { scenes: [shot] } },
  ] }, saveCurrentProject: nodes => useProjectStore.setState({ currentProject: { ...p().currentProject, nodes } }) });
  useSettingsStore.setState({ apiKeys: { jik: 'offline' }, providerEnabled: { jik: true } });
  const calls = [];
  canvasAiGateway.setApiKey = async () => {};
  canvasAiGateway.generateImage = payload => new Promise((resolve, reject) => calls.push({ payload, resolve, reject }));
  assert.equal(resolveImageTimeoutMs(), 120000);
  assert.equal(resolveImageTimeoutMs(500000, 'mart'), 240000);
  assert.equal(resolveImageTimeoutMs(undefined, 'jik'), 900000);
  const deadlines = [];
  globalThis.setTimeout = (fn, ms, ...args) => {
    if (ms >= 90000) deadlines.push(ms);
    return originalTimeout(fn, ms, ...args);
  };
  q().setPaused('p', true);
  assert.equal(q().enqueue([input, input]), 1);
  assert.equal(task().status, 'pending');
  assert.equal(canQueueSceneImage(shot, task()), false);
  assert.equal(sceneImageTasks('other', q().items).size, 0);
  assert.equal(sceneImageTasks('p', [{ ...task(), kind: 'sceneVideo' }]).size, 0);
  q().setPaused('p', false);
  await wait(0);
  assert.equal(task().status, 'running');
  assert.equal(calls.length, 1);
  assert.equal(calls[0].payload.model, 'jik/image-2.6-1K');
  assert.equal(calls[0].payload.timeoutMs, 900000);
  assert.ok(deadlines.includes(920000));
  const start = task().startedAt;
  Date.now = () => start + 392000;
  for (const lang of ['zh', 'en']) {
    await i18n.changeLanguage(lang);
    assert.ok(status(undefined).includes(i18n.t('dramaStudio.waitingImage')));
    for (const [state, key] of [['pending', 'taskPending'], ['running', 'taskRunning'], ['unknown', 'imageUnconfirmed'], ['failed', 'taskFailed']]) {
      const view = status({ ...task(), status: state });
      assert.ok(view.includes(i18n.t(`dramaStudio.${key}`)));
      assert.ok(!view.includes(i18n.t('dramaStudio.waitingImage')));
    }
    assert.ok(status({ ...task(), status: 'pending' }, true).includes(i18n.t('dramaStudio.taskPaused')));
    assert.match(status(task(), false, true), /392/);
  }
  assert.equal(q().enqueue([input]), 0);
  assert.equal(canQueueSceneImage(shot, task()), false);
  const image = 'data:image/png;base64,AA==';
  calls[0].resolve(image);
  await wait(0);
  assert.equal(task().status, 'done');
  const written = p().currentProject.nodes[1].data.scenes[0];
  assert.equal(written.imageUrl, image);
  assert.equal(written.videoError, 'unrelated');
  assert.equal(written.imageHistory.length, 1);
  assert.equal(status(task(), false, true), '');
  const videoStatus = renderToStaticMarkup(createElement(DramaSceneTaskStatus, {
    task: { ...task(), kind: 'sceneVideo', status: 'generating' }, paused: false, placement: 'video-overlay',
    runningLabel: i18n.t('dramaStudio.videoGenerating'),
  }));
  assert.ok(videoStatus.includes(i18n.t('dramaStudio.videoGenerating')));
  assert.match(videoStatus, /392/);
  assert.match(videoStatus, /bottom-8/);
  assert.equal(calls.length, 1);
  console.log('PASS queued, paused, 392s elapsed, 15min JIK deadline, one request, image writeback and video isolation');
  assert.equal(q().enqueue([input]), 1);
  await wait(0);
  calls[1].reject(Error('图片生成超时'));
  await wait(0);
  assert.equal(task().status, 'unknown');
  assert.equal(q().retryFailed('p'), 0);
  assert.equal(q().enqueue([input]), 0);
  assert.equal(canQueueSceneImage(shot, task()), false);
  q().acknowledge(task().id);
  assert.equal(task().status, 'canceled');
  assert.equal(calls.length, 2);
  assert.equal(canQueueSceneImage(shot, task()), true);
  assert.equal(q().enqueue([input]), 1);
  await wait(0);
  calls[2].reject(Error('invalid request'));
  await wait(0);
  assert.equal(task().status, 'failed');
  assert.match(renderToStaticMarkup(createElement(DramaSceneImageError, { task: task() })), /invalid request/);
  assert.equal(p().currentProject.nodes[1].data.scenes[0].imageUrl, image);
  assert.equal(calls.length, 3);
  console.log('PASS timeout blocks resubmit until verified, no automatic retry, failed regeneration keeps previous image');
  const { patchScene } = await load('features/drama/dramaStoryboardService.ts');
  const { patchDramaWorkflow } = await load('features/drama/dramaEditorService.ts');
  const { sceneImageSettings } = await load('features/drama/dramaSceneImageSettings.ts');
  const { listImageModels } = await load('features/canvas/models/registry.ts');
  const { DramaStoryboard } = await load('features/drama/DramaStoryboard.tsx');
  const scenes = () => p().currentProject.nodes[1].data.scenes;
  const other = { ...shot, id: 'second', title: 'Second', videoModelOverride: 'jik/magi-2' };
  p().saveCurrentProject(p().currentProject.nodes.map(node => node.id === 'shots'
    ? { ...node, data: { scenes: [shot, other] } } : node));
  patchDramaWorkflow('p', { storyboardImageModel: 'jik/image-2.6', storyboardImageSize: '4K',
    storyboardImageAspectRatio: '9:16', storyboardImageOptions: { quality: 'high' } });
  patchScene('p', 's', { imageModelOverride: 'jik/image-seedream55', imageOptionsOverride: {} });
  const restored = JSON.parse(JSON.stringify(scenes()));
  assert.equal(restored[0].imageModelOverride, 'jik/image-seedream55');
  assert.deepEqual(restored[1], other);
  const top = p().currentProject.nodes[0].data.dramaWorkflow;
  assert.equal(top.storyboardImageModel, 'jik/image-2.6');
  assert.deepEqual(sceneImageSettings(restored[0], top).options, {});
  assert.deepEqual(sceneImageSettings(restored[1], top).options, { quality: 'high' });
  const imageModels = listImageModels([], { jik: true });
  const settings = useSettingsStore.getInitialState();
  settings.apiKeys = { jik: 'offline' };
  const render = (items, modelId) => renderToStaticMarkup(createElement(DramaStoryboard, {
    projectId: 'offline', models: [], initialModel: '', imageModels, videoModels: [], assets: [],
    presetSettings: { items: [] }, storyboardImageModel: modelId, scenes: items,
  }));
  for (const lang of ['zh', 'en']) {
    await i18n.changeLanguage(lang);
    const view = render(restored, top.storyboardImageModel);
    const label = i18n.t('dramaStudio.useShotImageForVideo');
    assert.ok(!view.includes(label));
    for (const value of [undefined, false, true]) {
      const withImage = render([{ ...shot, imageUrl: image, useShotImageForVideo: value }], top.storyboardImageModel);
      const checkbox = withImage.split('<label').find(part => part.split('</label>')[0].includes(label));
      assert.ok(checkbox);
      assert.equal(checkbox.split('</label>')[0].includes('checked=""'), value !== false);
    }
    assert.match(view, /GPT Image 2\.6.*Seedream 5\.5.*GPT Image 2\.6/s);
    const buttons = render(restored, 'disabled/model').match(/<button[^>]*drama-generate-btn[^>]*>.*?<\/button>/gs)
      .filter(button => button.includes(i18n.t('dramaStudio.generateStoryboardImage')));
    assert.equal(buttons.length, 2);
    assert.doesNotMatch(buttons[0], /\bdisabled=""/);
    assert.match(buttons[1], /\bdisabled=""/);
    assert.ok(render([{ ...shot, imageModelOverride: 'disabled/model' }], top.storyboardImageModel)
      .includes(i18n.t('dramaStudio.sceneImageModelUnavailable')));
  }
  q().setPaused('p', true);
  assert.equal(q().enqueue([input, { ...input, sceneId: other.id }]), 2);
  assert.equal(task().image.model, 'jik/image-seedream55');
  patchScene('p', 's', { imageModelOverride: undefined });
  patchDramaWorkflow('p', { storyboardImageModel: 'jik/image-2.5', storyboardImageSize: '2K', storyboardImageAspectRatio: '1:1' });
  assert.equal(sceneImageSettings(scenes()[0], p().currentProject.nodes[0].data.dramaWorkflow).model, 'jik/image-2.5');
  q().setPaused('p', false);
  await wait(0);
  assert.deepEqual(calls.slice(3).map(c => [c.payload.model, c.payload.aspectRatio]), [
    ['jik/image-seedream55-1.5K', '9:16'], ['jik/image-2.6-4K', '9:16'],
  ]);
  calls.slice(3).forEach(call => call.resolve(image));
  await wait(0);
  assert.deepEqual(scenes().map(scene => scene.imageHistory[0].model), ['jik/image-seedream55', 'jik/image-2.6']);
  assert.equal(scenes()[0].imageModelOverride, undefined);
  assert.equal(scenes()[1].videoModelOverride, other.videoModelOverride);
  console.log('PASS isolated image selection, reset, disabled default, separate video, mixed queued models and history');
  const { imageResultAvailable } = await load('features/drama/dramaImageResult.ts');
  const url = 'https://example.invalid/output?sig=private-value';
  const reads = [];
  const fresh = 'data:image/png;base64,AQ==';
  let reply = () => new Response('<html>not ready</html>', { headers: { 'Content-Type': 'text/html' } });
  globalThis.fetch = async (address, options) => {
    reads.push([address, options.method, options.credentials]);
    return reply();
  };
  globalThis.FileReader = class {
    readAsDataURL(blob) {
      this.result = blob.type === 'text/html' ? 'data:text/html;base64,AA==' : fresh;
      queueMicrotask(() => this.onload());
    }
  };
  globalThis.setTimeout = (fn, ms, ...args) => originalTimeout(fn, ms === 1200 ? 0 : ms, ...args);
  const submitResult = async () => {
    patchScene('p', 's', { imageModelOverride: 'jik/image-seedream55' });
    assert.equal(q().enqueue([input]), 1);
    await wait(0);
    assert.match(calls.at(-1).payload.model, /seedream55/);
    calls.at(-1).resolve(url);
    await wait(30);
    assert.equal(task().status, 'unknown');
    assert.equal(imageResultAvailable(task()), true);
    assert.doesNotMatch(JSON.stringify(q().items), /private-value/);
  };
  const original = scenes()[0].imageUrl;
  await submitResult();
  assert.equal(task().imageIssue, 'format');
  assert.equal(reads.length, 2);
  assert.equal(scenes()[0].imageUrl, original);
  assert.equal(q().retryFailed('p'), 0);
  assert.equal(q().enqueue([input]), 0);
  const failed = task();
  for (const lang of ['zh', 'en']) {
    await i18n.changeLanguage(lang);
    assert.ok(status(failed).includes(i18n.t('dramaStudio.imageResult.format')));
  }
  const count = calls.length;
  patchScene('p', 's', { prompt: 'edited', imageModelOverride: 'jik/image-2.6' });
  reply = () => new Response('bytes', { headers: { 'Content-Type': 'image/png' } });
  q().retrieveImage(failed.id);
  q().retrieveImage(failed.id);
  await wait(20);
  assert.equal(task().status, 'done');
  assert.equal(calls.length, count);
  assert.deepEqual(reads, Array(3).fill([url, 'GET', 'omit']));
  assert.equal(imageResultAvailable(failed), false);
  assert.equal(scenes()[0].imageUrl, fresh);
  assert.equal(scenes()[0].imageHistory[0].model, 'jik/image-seedream55');
  assert.doesNotMatch(scenes()[0].imageHistory[0].prompt, /edited/);
  assert.equal(scenes()[0].imageModelOverride, 'jik/image-2.6');
  assert.equal(scenes()[1].imageUrl, original);
  console.log('PASS Seedream HTML response, bounded GET retry, no signed URL persisted, double click fetches once with original metadata');
  reply = () => new Response('', { status: 403 });
  await submitResult();
  assert.equal(task().imageIssue, 'access');
  const project = p().currentProject;
  const last = task();
  let finish;
  reply = () => new Promise(resolve => { finish = resolve; });
  q().retrieveImage(last.id);
  await wait(0);
  useProjectStore.setState({ currentProjectId: 'other', currentProject: { ...project, id: 'other' } });
  finish(new Response('bytes', { headers: { 'Content-Type': 'image/png' } }));
  await wait(20);
  assert.equal(task().status, 'unknown');
  assert.equal(p().currentProject.nodes, project.nodes);
  useProjectStore.setState({ currentProjectId: 'p', currentProject: project });
  Date.now = () => start + 7 * 3600000;
  q().retrieveImage(last.id);
  assert.equal(task().imageIssue, 'expired');
  assert.equal(calls.length, count + 1);
  q().acknowledge(last.id);
  assert.equal(task().status, 'canceled');
  console.log('PASS inaccessible link, project switch, six-hour expiry and explicit unlock without resubmitting');
  const merge = useDramaTaskQueue.persist.getOptions().merge;
  const legacy = { ...last, status: 'failed', imageIssue: undefined, error: '生成结果无法解析为图片' };
  const restoredTasks = merge({ items: [
    legacy, { ...legacy, id: 'latest' }, { ...last, sceneId: 'queued', status: 'pending' },
    { ...legacy, sceneId: 'unrelated', image: { model: 'mart/gpt-image-2' } },
  ] }, q()).items;
  assert.deepEqual(restoredTasks.map(t => t.status), ['canceled', 'unknown', 'unknown', 'failed']);
  assert.equal(restoredTasks[1].imageIssue, 'expired');
  assert.equal(restoredTasks[2].imageIssue, 'expired');
  const restoredAsset = merge({ items: [{ ...last, kind: 'assetImage', assetId: 'r', imageIssue: 'save' }] }, q()).items[0];
  assert.equal(restoredAsset.status, 'unknown');
  assert.equal(restoredAsset.error, i18n.t('dramaStudio.assetResultUnavailable'));
  console.log('PASS restart protects legacy JIK parsing failures and pending retrieval without locking unrelated models');
  const { prepareShotResult, prepareAssetResult, forgetImageResult } = await load('features/drama/dramaImageResult.ts');
  const target = { id: 'native', sceneId: 's', projectId: 'p' };
  const batch = JSON.stringify([null, { url: fresh }, image]);
  const multi = await prepareShotResult(target, { model: 'grsai/nano-banana-3', source: batch, prompt: 'test' });
  assert.equal(multi.image.imageUrl, fresh);
  assert.equal((await prepareAssetResult(batch, 'grsai/nano-banana-3')).imageUrl, fresh);
  await assert.rejects(prepareAssetResult('[]', 'grsai/nano-banana-3'), e => e.issue === 'invalid');
  const { regenerateDramaAssetImage } = await load('features/drama/dramaAssetService.ts');
  p().saveCurrentProject([...p().currentProject.nodes, { id: 'a', type: T.subjectExtract,
    data: { assetsList: [{ id: 'r', name: 'actor', type: 'role', prompt: 'test' }] } }]);
  const beforeCancel = calls.length;
  let active = true;
  const regen = regenerateDramaAssetImage('p', 'r', undefined, {
    count: 3, prompt: 'test', modelId: 'jik/image-2.6', referenceImages: [], useReference: false,
  }, n => { if (n === 2) active = false; }, () => active);
  await wait(0);
  assert.equal(calls.length, beforeCancel + 1);
  calls.at(-1).resolve(fresh);
  await regen;
  assert.equal(calls.length, beforeCancel + 1);
  assert.equal(p().currentProject.nodes.at(-1).data.assetsList[0].imageHistory.length, 1);
  console.log('PASS multi-result selection and cancellation before second paid generation');
  const assetInput = { projectId: 'p', kind: 'assetImage', assetId: 'r', label: 'role',
    asset: { count: 2, modelId: 'jik/image-2.6', prompt: 'test', referenceImages: [], useReference: false } };
  const beforePartial = calls.length;
  assert.equal(q().enqueue([assetInput]), 1);
  await wait(0);
  calls.at(-1).resolve(fresh);
  await wait(0);
  assert.equal(calls.length, beforePartial + 2);
  calls.at(-1).reject(Error('invalid request'));
  await wait(0);
  assert.equal(q().items.at(-1).assetRemaining, 1);
  useDramaTaskQueue.setState(merge({ items: JSON.parse(JSON.stringify(q().items)) }, q()));
  assert.equal(q().retryFailed('p'), 1);
  await wait(0);
  calls.at(-1).resolve(image);
  await wait(0);
  assert.equal(calls.length, beforePartial + 3);
  assert.equal(q().items.at(-1).status, 'done');
  assert.equal(q().enqueue([input]), 1);
  await wait(0);
  calls.at(-1).reject(Error('JIK submission unconfirmed: HTTP 503: {"do_not_retry":true,"message":"network timeout"}'));
  await wait(0);
  assert.equal(task().status, 'failed');
  assert.equal(q().retryFailed('p'), 0);
  assert.ok(renderToStaticMarkup(createElement(DramaSceneImageError, { task: task() })).includes(i18n.t('dramaStudio.jikNoRetry')));
  console.log('PASS restart retries remaining asset only, explicit no-retry takes priority over network error');
  const output = { source: url, model: 'jik/image-seedream55', prompt: 'offline' };
  const native = [];
  globalThis.isTauri = true;
  globalThis.document = { createElement: () => ({ getContext: () => ({ drawImage() {} }), toDataURL: () => fresh }) };
  window.__TAURI_INTERNALS__ = { invoke: async (cmd, args) => {
    native.push(cmd);
    if (cmd === 'load_image_source_as_data_url') return 'data:image/webp;base64,AA==';
    if (args.source === url) throw 'Failed to parse image dimensions';
    assert.equal(args.source, fresh);
    return { imagePath: 'local.png', previewImagePath: 'preview.png', aspectRatio: '1:1' };
  } };
  try {
    await assert.rejects(prepareShotResult(target, { ...output, source: 'file:///C:/invalid' }), e => e.issue === 'invalid');
    assert.equal((await prepareShotResult(target, output)).image.imageUrl, 'local.png');
    assert.deepEqual(native, ['prepare_node_image_source', 'load_image_source_as_data_url', 'prepare_node_image_source']);
    window.__TAURI_INTERNALS__.invoke = async () => { throw 'Failed to persist generated image: disk full'; };
    await assert.rejects(prepareShotResult(target), e => e.issue === 'save');
    console.log('PASS simulated desktop decoder fallback, native persistence failure and local path rejection');
  } finally {
    forgetImageResult(target.id);
    globalThis.isTauri = false;
    delete globalThis.document;
  }
} finally {
  Date.now = originalNow;
  globalThis.setTimeout = originalTimeout;
  await server.close();
}
