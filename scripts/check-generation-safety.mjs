// In-memory projects and controlled responses. Never contact a provider.
import assert from 'node:assert/strict';
import path from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { createServer } from 'vite';

const storage = new Map();
const local = {
  getItem: key => storage.get(key) ?? null,
  setItem: (key, value) => storage.set(key, value),
  removeItem: key => storage.delete(key),
};
Object.defineProperty(globalThis, 'localStorage', { value: local });
globalThis.window = { localStorage: local, setTimeout, clearTimeout, confirm: () => false };
globalThis.fetch = async () => { throw Error('Network disabled'); };
const db = globalThis.testDB = new Map();
const requests = [];
globalThis.fakeGenerate = (...args) => new Promise((resolve, reject) => {
  requests.push({ project: args[0], resolve, reject });
});
const server = await createServer({
  configFile: false, envFile: false, resolve: { alias: { '@': path.resolve('src') } },
  server: { middlewareMode: true, hmr: false, watch: null },
  optimizeDeps: { noDiscovery: true, include: [] }, esbuild: { jsx: 'automatic' },
  plugins: [{
    name: 'generation-safety', enforce: 'pre',
    load(id) {
      if (id.endsWith('/commands/projectState.ts')) return `
        export const getProjectRecord=async id=>structuredClone(globalThis.testDB.get(id)),
          upsertProjectRecord=async r=>globalThis.testDB.set(r.id,structuredClone(r)),
          deleteProjectRecord=async id=>globalThis.testDB.delete(id),
          updateProjectViewportRecord=async()=>{},listProjectSummaries=async()=>[],
          renameProjectRecord=async()=>{};`;
      if (id.endsWith('/drama/dramaAssetService.ts')) return `
        import {getDramaWorkflowNodes} from './dramaEditorService';
        import {useProjectStore} from '@/stores/projectStore';
        export const generateDramaAssetImage = globalThis.fakeGenerate,
          regenerateDramaAssetImage = globalThis.fakeGenerate,
          currentDrama = id => getDramaWorkflowNodes(useProjectStore.getState().currentProject);`;
    },
  }],
});
const load = name => server.ssrLoadModule(`/src/${name}.ts`);
try {
  const { useProjectStore: P, projectSaves } = await load('stores/projectStore');
  const { useCanvasStore: C } = await load('stores/canvasStore');
  const { CANVAS_NODE_TYPES: T } = await load('features/canvas/domain/canvasNodes');
  const { beginSubmission, restoreSubmissionNodes, submitBatch, pollUniqueJobs } =
    await load('features/canvas/application/generationSubmission');
  const p = P.getState, c = C.getState;
  const node = (id, type, data = {}) => ({ id, type, data, position: { x: 0, y: 0 } });
  const reload = () => {
    const project = p().currentProject;
    c().setCanvasData(restoreSubmissionNodes(project.id, project.activeCanvasId, project.nodes), project.edges, project.history);
  };
  const reopen = async id => {
    assert.ok(await p().closeProject({ useStoredSnapshot: true }));
    p().openProject(id);
    await wait(0);
    assert.equal(p().currentProjectId, id);
    reload();
  };
  const start = () => beginSubmission('n', 'test', { generationStartedAt: Date.now() });
  const id = p().importLocalProject({ name: 'A', nodes: [node('n', T.imageEdit)], edges: [] });
  reload();
  const first = p().currentProject.activeCanvasId;
  const submission = start();
  assert.ok(submission);
  assert.equal(start(), null);
  const second = p().createCanvas();
  c().setCanvasData([node('n', T.videoGen)], []);
  submission.finish({ generationJobId: 'job-A' });
  assert.ok(!c().nodes[0].data.generationJobId);
  p().openCanvas(first);
  reload();
  assert.equal(c().nodes[0].data.generationJobId, 'job-A');
  await reopen(id);
  assert.equal(c().nodes[0].data.generationJobId, 'job-A');
  p().openCanvas(second);
  reload();
  const late = start();
  assert.ok(await p().closeProject({ useStoredSnapshot: true }));
  late.finish({ generationJobId: 'late' });
  p().openProject(id);
  await wait(0);
  reload();
  assert.equal(c().nodes[0].data.generationJobId, 'late');
  const unknown = restoreSubmissionNodes('other', 'canvas', [node('n', T.imageEdit, { isGenerating: true })]);
  assert.equal(unknown[0].data.generationUnconfirmed, true);
  assert.equal(unknown[0].data.isGenerating, false);
  c().setCanvasData(unknown, []);
  assert.equal(start(), null);
  console.log('PASS 08 cross-canvas ownership, closed project, missing receipt and resubmission guard');

  const timedSubmission = () => {
    const original = globalThis.setTimeout;
    let fire;
    globalThis.setTimeout = (fn, ms, ...args) => {
      if (ms !== 120000) return original(fn, ms, ...args);
      fire = fn;
      return undefined;
    };
    try {
      c().setCanvasData([node('n', T.imageEdit)], []);
      const sent = start();
      fire();
      assert.equal(c().nodes[0].data.generationUnconfirmed, true);
      return sent;
    } finally { globalThis.setTimeout = original; }
  };
  const expired = timedSubmission();
  assert.ok(await p().closeProject({ useStoredSnapshot: true }));
  expired.finish({ generationJobId: 'after-timeout' });
  p().openProject(id);
  await wait(0);
  reload();
  assert.equal(c().nodes[0].data.generationJobId, 'after-timeout');
  const old = timedSubmission();
  window.confirm = () => true;
  const current = start();
  old.finish({ generationJobId: 'stale' });
  assert.equal(c().nodes[0].data.generationJobId, null);
  current.finish({ generationJobId: 'current' });
  assert.equal(c().nodes[0].data.generationJobId, 'current');
  window.confirm = () => false;
  console.log('PASS 08b late receipt after timeout, closed project and superseded request');

  c().setCanvasData([node('n', T.imageEdit)], []);
  const batch = beginSubmission('n', 'test', { generationStartedAt: Date.now() }, 3);
  let sent = 0;
  const ids = await submitBatch(3, async () => {
    const index = sent++;
    if (index === 1) throw Error('timed out');
    if (index === 0) await wait(10);
    return `job-${index}`;
  }, batch.progress);
  assert.deepEqual(ids, ['job-0', 'job-2']);
  batch.finish({ generationJobIds: ids, generationJobId: ids[0] });
  assert.equal(sent, 3);
  assert.deepEqual(c().nodes[0].data.generationJobIds, ids);
  assert.equal(c().nodes[0].data.generationUnconfirmed, true);
  const polls = [];
  await pollUniqueJobs([ids[0], ...ids], async jobId => { polls.push(jobId); return { status: 'running' }; });
  assert.deepEqual(polls, ids);
  await assert.rejects(submitBatch(2, async () => { throw Error('failed'); }, () => {}));
  console.log('PASS 09 partial submission, order, single poll per ID and no automatic resubmission');

  const { useDramaTaskQueue: Q, kickDramaQueue } = await load('features/drama/dramaTaskQueue');
  const q = Q.getState;
  const inputs = (projectId, count) => Array.from({ length: count }, (_, i) =>
    ({ projectId, kind: 'assetImage', assetId: `asset-${i}`, label: `asset-${i}` }));
  q().setPaused(id, true);
  assert.equal(q().enqueue(inputs(id, 201)), 201);
  assert.equal(q().items.length, 201);
  assert.equal(requests.length, 0);
  q()._start(q().items[0].id);
  const persisted = JSON.parse(local.getItem('drama-task-queue-storage'));
  assert.equal(persisted.state.items.length, 201);
  await Q.persist.rehydrate();
  assert.equal(q().items.length, 201);
  assert.equal(q().items[0].status, 'unknown');
  assert.equal(q().items.filter(item => item.status === 'pending').length, 200);
  assert.equal(q().retryFailed(id), 0);
  assert.equal(q().enqueue(inputs(id, 1)), 0);
  assert.equal(q().pausedProjects[id], true);
  assert.equal(requests.length, 0);
  console.log('PASS 10 201 unfinished jobs, restart, unknown and duplicate suppression');

  const failedTask = (name, assetId, status = 'failed', error = 'invalid request') =>
    ({ ...inputs(id, 1)[0], id: name, assetId, status, error, createdAt: 1 });
  Q.setState({ items: [
    failedTask('superseded', 'one'), failedTask('success', 'one', 'done'),
    failedTask('old', 'two'), failedTask('latest', 'two'),
    failedTask('blocked', 'three', 'failed', 'JIK: "do_not_retry":true'),
    failedTask('receipt', 'four', 'failed', 'JIK returned no task ID'),
    failedTask('late', 'five', 'failed', 'Grsai 任务 abc 已提交，暂时无法获取结果。'),
  ] });
  q().retryTask('superseded');
  assert.equal(q().retryFailed(id), 1);
  assert.deepEqual(q().items.filter(t => t.status === 'pending').map(t => t.id), ['latest']);
  assert.equal(q().retryFailed(id), 0);
  console.log('PASS 10b retry only latest failure, preserve success, blocked and unconfirmed tasks');

  Q.setState({ items: [], pausedProjects: {} });
  q().enqueue(inputs(id, 3));
  assert.equal(requests.length, 3);
  q().setPaused(id, true);
  const b = p().createProject('B');
  q().enqueue(inputs(b, 1));
  assert.equal(requests.length, 3);
  requests[0].resolve();
  await wait(0);
  assert.equal(requests.length, 4);
  assert.equal(requests[3].project, b);
  assert.equal(q().pausedProjects[id], true);
  requests[1].resolve();
  requests[2].resolve();
  requests[3].reject(Error('network timeout'));
  await wait(0);
  assert.equal(q().items.at(-1).status, 'unknown');
  assert.equal(q().retryFailed(b), 0);
  console.log('PASS 11 three slots, project handover and independent pause');

  const { activeSceneVideoTasks, recordVideoProgress, recoverVideoTasks } = await load('features/drama/dramaVideoTasks');
  const { pollDramaSceneVideo, patchScene } = await load('features/drama/dramaStoryboardService');
  const { canvasAiGateway } = await load('features/canvas/application/canvasServices');
  const drama = p().importLocalProject({ name: 'video', edges: [], nodes: [
    node('input', T.scriptInput, { dramaWorkflow: {} }),
    node('shots', T.storyboardPrompt, { scenes: [{ id: 'scene', videoJobId: 'movie', prompt: 'test' }] }),
  ] });
  const video = { projectId: drama, sceneId: 'scene', kind: 'sceneVideo', label: 'test' };
  q().enqueue([video]);
  await wait(0);
  const task = () => q().items.find(item => item.projectId === drama);
  assert.equal(task().status, 'submitted');
  assert.equal(q().enqueue([video]), 0);
  patchScene(drama, 'scene', { videoJobId: undefined });
  await Q.persist.rehydrate();
  recoverVideoTasks(drama);
  await kickDramaQueue(drama);
  const scene = () => p().currentProject.nodes[1].data.scenes[0];
  assert.equal(scene().videoJobId, 'movie');
  const poll = async (status, result) => {
    canvasAiGateway.getGenerateImageJob = async () => ({ status, result });
    recordVideoProgress(drama, 'scene', 'movie', await pollDramaSceneVideo(drama, 'scene', 'movie'));
  };
  await poll('running');
  assert.equal(task().status, 'generating');
  await poll('not_found');
  assert.equal(task().status, 'unknown');
  assert.equal(scene().videoJobId, 'movie');
  await poll('succeeded', 'https://example.invalid/video.mp4');
  assert.equal(task().status, 'done');
  assert.equal(scene().videoUrl, 'https://example.invalid/video.mp4');
  assert.equal(scene().videoJobId, undefined);
  console.log('PASS 12 video receipt recovery, running, not found and usable result');
  patchScene(drama, 'scene', { videoJobId: 'legacy' });
  recoverVideoTasks(drama);
  recoverVideoTasks(drama);
  const legacyJobs = () => q().items.filter(item => item.receipt?.videoJobId === 'legacy');
  assert.equal(legacyJobs().length, 1);
  assert.equal(legacyJobs()[0].status, 'submitted');
  canvasAiGateway.getGenerateImageJob = async () => ({ status: 'failed', error: 'job interrupted by app restart' });
  recordVideoProgress(drama, 'scene', 'legacy', await pollDramaSceneVideo(drama, 'scene', 'legacy'));
  assert.equal(legacyJobs()[0].status, 'unknown');
  assert.equal(q().retryFailed(drama), 0);
  assert.equal(scene().videoJobId, 'legacy');
  canvasAiGateway.getGenerateImageJob = async () => ({ status: 'failed', error: 'rejected' });
  recordVideoProgress(drama, 'scene', 'legacy', await pollDramaSceneVideo(drama, 'scene', 'legacy'));
  assert.equal(legacyJobs()[0].status, 'failed');
  assert.equal(scene().videoUrl, 'https://example.invalid/video.mp4');
  console.log('PASS 12b legacy video adoption, terminal failure and previous result retention');

  const activeVideo = () => activeSceneVideoTasks(drama, q().items, [scene()]).get('scene');
  patchScene(drama, 'scene', { videoJobId: 'unconfirmed', videoError: 'unconfirmed', videoModel: 'grsai/happywan' });
  recoverVideoTasks(drama);
  await Q.persist.rehydrate();
  recoverVideoTasks(drama);
  const oldTask = activeVideo();
  assert.equal(oldTask.status, 'unknown');
  const replacement = { ...video, video: { modelId: 'other/video', mode: 'text_to_video', size: '720p', ratio: '9:16' } };
  assert.equal(q().enqueue([replacement]), 0);
  canvasAiGateway.getGenerateImageJob = async () => ({ status: 'running' });
  recordVideoProgress(drama, 'scene', 'unconfirmed', await pollDramaSceneVideo(drama, 'scene', 'unconfirmed'));
  assert.equal(scene().videoError, null);
  q().acknowledge(oldTask.id);
  assert.equal(activeVideo().status, 'generating');
  assert.equal(scene().videoJobId, 'unconfirmed');
  canvasAiGateway.getGenerateImageJob = async () => ({ status: 'failed', error: 'network error' });
  recordVideoProgress(drama, 'scene', 'unconfirmed', await pollDramaSceneVideo(drama, 'scene', 'unconfirmed'));
  assert.equal(activeVideo().status, 'unknown');
  let completeOld;
  canvasAiGateway.getGenerateImageJob = () => new Promise(resolve => { completeOld = resolve; });
  const inFlight = pollDramaSceneVideo(drama, 'scene', 'unconfirmed');
  q().acknowledge(oldTask.id);
  recoverVideoTasks(drama);
  assert.equal(activeVideo(), undefined);
  assert.equal(scene().videoJobId, undefined);
  assert.equal(scene().videoError, null);
  assert.equal(scene().videoUrl, 'https://example.invalid/video.mp4');
  q().setPaused(drama, true);
  assert.equal(q().enqueue([replacement]), 1);
  assert.equal(activeVideo().video.modelId, 'other/video');
  assert.equal(q().enqueue([replacement]), 0);
  patchScene(drama, 'scene', { videoJobId: 'replacement' });
  completeOld({ status: 'succeeded', result: 'https://example.invalid/old.mp4' });
  assert.equal(await inFlight, 'stale');
  assert.equal(scene().videoJobId, 'replacement');
  assert.equal(scene().videoUrl, 'https://example.invalid/video.mp4');
  console.log('PASS 12c restart, unlock only unknown video, switch model, suppress duplicates and ignore late results');

  recoverVideoTasks(drama);
  const currentTask = activeVideo();
  Q.setState({ items: [...q().items, { ...oldTask, id: 'other-receipt' }] });
  recoverVideoTasks(drama);
  recoverVideoTasks(drama);
  assert.equal(activeVideo().id, currentTask.id);
  assert.equal(q().items.filter(item => item.receipt?.videoJobId === 'replacement').length, 1);
  recordVideoProgress(drama, 'scene', 'replacement', 'unknown');
  q().acknowledge(currentTask.id);
  assert.equal(scene().videoJobId, undefined);
  assert.equal(activeVideo().id, 'other-receipt');
  assert.equal(activeVideo().status, 'unknown');
  q().acknowledge(activeVideo().id);
  assert.equal(activeVideo(), undefined);
  assert.equal(q().enqueue([replacement]), 1);
  console.log('PASS 12d prefer the current receipt and independently release older unconfirmed tasks');

  const models = await load('features/canvas/models/registry');
  const enabled = { agnes: true, 'model-enabled:agnes:agnes-image-2.1-flash': true };
  const disabled = models.getImageModel('agnes/agnes-image-2.0-flash', [], enabled);
  assert.equal(disabled.providerId, '');
  assert.equal(disabled.resolveRequest({ referenceImageCount: 0 }).requestModel, '');
  assert.equal(models.getImageModel('agnes/agnes-image-2.1-flash', [], enabled).providerId, 'agnes');
  assert.equal(models.getModel(models.DEFAULT_TEXT_MODEL_ID)?.mediaType, 'text');
  assert.equal(models.getTextModel(models.DEFAULT_TEXT_MODEL_ID, [], { mart: true }).providerId, 'mart');
  assert.equal(models.getTextModel('mart/gemini-3-1-pro', [], { mart: true }).providerId, '');
  assert.equal(models.getVideoModel('missing', [], { mart: true }).providerId, '');
  assert.equal(models.getAudioModel('missing', [], { mart: true }).providerId, '');
  console.log('PASS 13 registered default, disabled and missing models cannot resolve to another request');
  const params = (variant, search, model = 'gemini-3.1-flash-image-preview') => models.buildProviderRuntimeExtraParams({
    providerId: 'mart', providerApiKey: '', mediaType: 'image', requestModel: model,
    extraParams: { mart_model_variant: variant, google_search: search, google_image_search: true },
  });
  assert.equal(params('official', true).google_image_search, true);
  assert.equal(params('official', false).google_image_search, undefined);
  assert.equal(params('standard', true).google_search, undefined);
  assert.equal(params('official', true, 'gpt-image-2').google_search, undefined);
  console.log('PASS 14 official search settings and incompatible model filtering');
  assert.ok(await projectSaves.flushAll());
} finally {
  await server.close();
}
