import assert from 'node:assert/strict';
import path from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { createServer } from 'vite';

const storage = new Map();
globalThis.localStorage = {
  getItem: key => storage.get(key) ?? null,
  setItem: (key, value) => storage.set(key, value),
  removeItem: key => storage.delete(key),
};
globalThis.window = { localStorage, setTimeout, clearTimeout };
globalThis.Image = class {
  naturalWidth = 1;
  naturalHeight = 1;
  set src(value) { queueMicrotask(() => this.onload()); }
};
globalThis.FileReader = class {
  async readAsDataURL(blob) {
    this.result = 'data:' + blob.type + ';base64,' + Buffer.from(await blob.arrayBuffer()).toString('base64');
    this.onload();
  }
};
const vite = await createServer({
  configFile: false, envFile: false, resolve: { alias: { '@': path.resolve('src') } },
  server: { middlewareMode: true, hmr: false, watch: null },
  optimizeDeps: { noDiscovery: true, include: [] }, esbuild: { jsx: 'automatic' },
  define: { 'import.meta.env.VITE_API_BASE_URL': '"https://example.test"' },
});
const load = file => vite.ssrLoadModule('/src/' + file);
const now = Date.now, timer = globalThis.setTimeout;
const calls = [];
let mode = 'unavailable';
globalThis.fetch = async (url, init) => {
  const params = new URL(url).searchParams;
  const id = params.get('request_id') || init.headers['Idempotency-Key'];
  calls.push({ url, id, init });
  if (params.has('capabilities')) return Response.json({ async_images: mode === 'unavailable' ? 0 : 1 });
  if (init.method === 'POST') {
    if (mode === 'lost') throw Error('lost acknowledgement');
    return Response.json({ request_id: id, status: 'submitting' }, { status: 202 });
  }
  if (params.has('content')) return new Response('image', { headers: { 'Content-Type': 'image/png' } });
  if (mode === 'expired') return Response.json({}, { status: 410 });
  if (mode === 'lost') { mode = 'completed'; throw Error('offline'); }
  return Response.json({ request_id: id, status: mode });
};
try {
  const { useProjectStore: project } = await load('stores/projectStore.ts');
  const { useSettingsStore: settings } = await load('stores/settingsStore.ts');
  const { useAuthStore: auth } = await load('stores/authStore.ts');
  const { CANVAS_NODE_TYPES: T } = await load('features/canvas/domain/canvasNodes.ts');
  const { useDramaTaskQueue: queue, kickDramaQueue } = await load('features/drama/dramaTaskQueue.ts');
  const { canvasAiGateway: gateway } = await load('features/canvas/application/canvasServices.ts');
  const { isUncertainError } = await load('features/canvas/application/generationOutcome.ts');
  assert.ok(isUncertainError('error sending request for url (https://example.test/v1/images/generations)'));
  const key = 'fixture-key';
  auth.setState({ token: 'local-session' });
  const provider = { id: 'custom-huayi', name: 'Huayi', apiKey: key, baseUrl: 'https://example.test/v1', enabled: true,
    models: [{ id: 'demo', displayName: 'Demo', requestModel: 'demo', mediaType: 'image', enabled: true,
      variants: [{ value: '2K', label: '2K', requestModel: 'demo/2k' }] }] };
  settings.setState({ apiKeys: { 'custom-huayi': key }, customApiProviders: [provider] });
  const model = 'custom-huayi/demo';
  const opened = () => project.getState().currentProject;
  project.setState({ currentProjectId: 'p', currentProject: { id: 'p', edges: [], nodes: [
    { id: 'input', type: T.scriptInput, data: { dramaWorkflow: { imageModel: model, aspectRatio: '16:9', size: '2K' } } },
    { id: 'shots', type: T.storyboardPrompt, data: { scenes: [{ id: 's', title: 'shot', prompt: 'first' }] } },
    { id: 'assets', type: T.subjectExtract, data: { assetsList: [{ id: 'a', type: 'role', name: 'actor', prompt: 'original' }] } },
  ] }, saveCurrentProject: nodes => project.setState({ currentProject: { ...opened(), nodes } }) });
  const q = queue.getState;
  const last = () => q().items.at(-1);
  const posts = () => calls.filter(c => c.init.method === 'POST');
  const shot = { kind: 'sceneImage', sceneId: 's', projectId: 'p', label: 'test' };
  const history = () => opened().nodes[1].data.scenes[0].imageHistory;
  const image = 'data:image/png;base64,aW1hZ2U=';
  let clock = now();
  Date.now = () => clock;
  globalThis.setTimeout = (fn, ms, ...args) => {
    if (ms === 1200) return timer(() => { clock += 5000; fn(...args); }, 3);
    if (ms === 180000) return timer(fn, ms, ...args).unref();
    return timer(fn, ms, ...args);
  };
  async function until(predicate) {
    for (let i = 0; i < 150; i++) { if (predicate()) return; await wait(5); }
    assert.fail(JSON.stringify({ task: last(), count: calls.length }));
  }
  const payload = { model, prompt: 'test', size: '2K', aspectRatio: '16:9', extraParams: {
    custom_provider_media_type: 'image', custom_provider_api_key: 'wrong', quality: 'high', output_format: 'webp' } };
  await assert.rejects(gateway.submitGenerateImageJob(payload));
  assert.equal(posts().length, 0);
  mode = 'lost';
  assert.equal(q().enqueue([shot, shot]), 1);
  await until(() => last().status === 'done');
  assert.equal(posts().length, 1);
  assert.equal(JSON.parse(posts()[0].init.body).model, 'demo/2k');
  assert.equal(JSON.parse(posts()[0].init.body).size, '16:9');
  assert.ok(calls.filter(c => c.id).every(c => c.id === posts()[0].id));
  assert.equal(history()[0].imageUrl, image);
  console.log('PASS old gateway blocked, lost POST acknowledgement, interrupted query, one POST, correct model and shot');
  mode = 'unknown';
  q().enqueue([shot]);
  await until(() => last().status === 'unknown');
  const persisted = storage.get('drama-task-queue-storage');
  assert.ok(!persisted.includes(key));
  const stored = JSON.parse(persisted).state;
  assert.equal(stored.items.at(-1).imageReceipt.id, posts()[1].id);
  assert.equal(q().retryFailed('p'), 0);
  assert.equal(q().enqueue([shot]), 0);
  mode = 'completed';
  q().retrieveImage(last().id);
  q().retrieveImage(last().id);
  await until(() => last().status === 'done');
  assert.equal(posts().length, 2);
  assert.equal(history()[0].imageUrl, image);
  console.log('PASS manual retrieve and double click are GET-only, no key in persisted receipt');
  const receipt = { id: 'hyimg_' + crypto.randomUUID(), prompt: 'before restart', model };
  const restart = (input, value) => {
    const merge = queue.persist.getOptions().merge;
    queue.setState(merge({ items: [{ ...input, id: crypto.randomUUID(), createdAt: clock,
      status: 'running', imageReceipt: value }] }, q()));
    assert.equal(last().status, 'pending');
    void kickDramaQueue('p');
  };
  settings.setState({ customApiProviders: [{ ...provider, models: [] }] });
  restart(shot, receipt);
  await until(() => last().status === 'done');
  assert.equal(history()[0].prompt, 'before restart');
  assert.equal(posts().length, 2);
  restart({ projectId: 'p', kind: 'assetImage', assetId: 'a', label: 'actor' }, { ...receipt, id: 'hyimg_' + crypto.randomUUID() });
  await until(() => last().status === 'done');
  assert.equal(opened().nodes[2].data.assetsList[0].imageUrl, image);
  assert.equal(posts().length, 2);
  console.log('PASS cold receipt recovery after delisting for storyboard and asset');
  mode = 'expired';
  restart(shot, { ...receipt, id: 'hyimg_' + crypto.randomUUID() });
  await until(() => last().status === 'unknown');
  assert.match(last().error, /24/);
  assert.equal(q().retryFailed('p'), 0);
  mode = 'failed';
  restart(shot, { ...receipt, id: 'hyimg_' + crypto.randomUUID() });
  await until(() => last().status === 'failed');
  assert.equal(last().imageReceipt, undefined);
  assert.equal(posts().length, 2);
  mode = 'completed';
  const nodeId = await gateway.submitGenerateImageJob(payload);
  await until(() => posts().length === 3);
  clock += 5000;
  await Promise.all([gateway.getGenerateImageJob(nodeId), gateway.getGenerateImageJob(nodeId)]);
  await wait(20);
  assert.equal((await gateway.getGenerateImageJob(nodeId)).result, image);
  assert.equal(calls.filter(c => c.id === nodeId && c.url.includes('content=1')).length, 1);
  assert.equal(JSON.parse(posts()[2].init.body).output_format, 'webp');
  assert.equal(JSON.parse(posts()[2].init.body).quality, 'high');
  assert.ok(calls.every(c => c.url.startsWith('https://example.test/v1/images/generations?')
    && c.init.headers.Authorization === 'Bearer ' + key && c.init.redirect === 'error'));
  console.log('PASS expired results, explicit failure, canvas deduplication, image params and auth');
  auth.setState({ token: null });
  assert.equal((await gateway.getGenerateImageJob(nodeId)).result, undefined);
  auth.setState({ token: 'second-session' });
  settings.setState({ customApiProviders: [provider] });
  mode = 'submitting';
  q().enqueue([shot]);
  await until(() => posts().length === 4);
  const originalProject = opened();
  project.setState({ currentProjectId: 'other', currentProject: { id: 'other', nodes: [] } });
  await until(() => last().status === 'pending');
  assert.equal(last().imageReceipt.id, posts()[3].id);
  assert.deepEqual(opened().nodes, []);
  project.setState({ currentProjectId: 'p', currentProject: originalProject });
  mode = 'completed';
  void kickDramaQueue('p');
  await until(() => last().status === 'done');
  assert.equal(posts().length, 4);
  assert.equal(history()[0].imageUrl, image);
  console.log('PASS logout clears cached results, closing and reopening the project only queries the paid task');
} finally {
  Date.now = now;
  globalThis.setTimeout = timer;
  await vite.close();
}
