// Run separately from the two other Vite regression scripts.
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
globalThis.window = { localStorage: local, setTimeout, clearTimeout };
globalThis.fetch = async () => { throw Error('Network disabled'); };
const db = globalThis.testRecords = new Map();
const writes = globalThis.testWrites = [];
const server = await createServer({
  configFile: false, envFile: false, resolve: { alias: { '@': path.resolve('src') } },
  server: { middlewareMode: true, hmr: false, watch: null },
  optimizeDeps: { noDiscovery: true, include: [] }, esbuild: { jsx: 'automatic' },
  plugins: [{
    name: 'memory-only', enforce: 'pre',
    load(id) {
      if (id.endsWith('/commands/projectState.ts')) return `
        const db = globalThis.testRecords, writes = globalThis.testWrites;
        export const getProjectRecord=async id=>structuredClone(db.get(id)),
          upsertProjectRecord=async r=>{writes.push('full');db.set(r.id,structuredClone(r))},
          deleteProjectRecord=async id=>db.delete(id),
          updateProjectViewportRecord=async (id,json)=>{writes.push('viewport');db.get(id).viewportJson=json},
          listProjectSummaries=async()=>[],renameProjectRecord=async()=>{};`;
      if (id.endsWith('/api/composeApi.ts')) return `
        export const createComposeMp4JobApi=async()=>({job_id:'mock-job'}),
          getComposeMp4JobApi=async()=>({status:'succeeded',result:{url:'https://example.invalid/merged.mp4'}});`;
    },
  }],
});
const load = name => server.ssrLoadModule(`/src/${name}.ts`);
try {
  const { useProjectStore: P, projectSaves } = await load('stores/projectStore');
  const { useCanvasStore: C } = await load('stores/canvasStore');
  const { CANVAS_NODE_TYPES: T } = await load('features/canvas/domain/canvasNodes');
  const { useAuthStore } = await load('stores/authStore');
  const compose = await load('features/drama/dramaComposeService');
  const { parseDramaDurationSeconds: seconds } = await load('features/drama/dramaStoryboardService');
  const p = P.getState, c = C.getState;
  const node = (id, type, data) => ({ id, type, data, position: { x: 0, y: 0 } });
  const shots = [
    { id: '1', segmentId: 'A', duration: '0-4s', prompt: 'not a subtitle', remoteVideoUrl: 'https://example.invalid/a.mp4' },
    { id: '2', segmentId: 'A', duration: '4-8s', videoUrl: 'https://example.invalid/b.mp4' },
    { id: '3', segmentId: 'B', duration: '9秒', videoUrl: 'http://asset.localhost/tmp.mp4' },
  ];
  const dramaId = p().importLocalProject({ name: 'studio', edges: [], nodes: [
    node('input', T.scriptInput, { scriptText: '', dramaWorkflow: { step: 'compose' } }),
    node('segments', T.scriptSegment, { segments: ['A', 'B', 'C'].map(id => ({ id, title: id, text: id })) }),
    node('board', T.storyboardPrompt, { scenes: shots }),
  ] });
  const manifest = compose.buildDramaEpisodeManifest(dramaId, 'A', 'auto');
  assert.deepEqual(manifest.assets.videos, [shots[0].remoteVideoUrl, shots[1].videoUrl]);
  assert.ok(manifest.timeline.every(item => item.keepVideoAudio && !item.text));
  for (const id of ['B', 'C']) assert.throws(() => compose.buildDramaEpisodeManifest(dramaId, id, 'auto'));
  await assert.rejects(compose.submitDramaEpisodeComposition(dramaId, 'A', 'auto'));
  useAuthStore.setState({ token: 'mock-token' });
  const job = await compose.submitDramaEpisodeComposition(dramaId, 'A', 'auto');
  await assert.rejects(compose.submitDramaEpisodeComposition(dramaId, 'A', 'auto'));
  assert.equal(await compose.pollDramaEpisodeComposition(dramaId, job), 'done');
  const result = p().currentProject.nodes[0].data.dramaWorkflow.composeJobs[0];
  assert.equal(result.episodeId, 'A');
  assert.equal(result.status, 'succeeded');
  console.log('PASS 15 episode isolation, local-only/empty/login guards, duplicate guard and mock result');

  assert.deepEqual(manifest.timeline.map(s => [s.startSeconds, s.durationSeconds]), [[0, 4], [4, 4]]);
  assert.equal(manifest.recommendedOutput.resolution, '1080x1920');
  assert.equal(compose.resolveComposeOutput('16:9').resolution, '1920x1080');
  assert.deepEqual(['0-4s', '4-8s', '8~12秒', '约 8 秒', '2.5s 至 5s', '9-2s', -2].map(v => seconds(v, 3)), [4, 4, 4, 8, 2.5, 3, 3]);
  console.log('PASS 16 intervals, plain durations, invalid durations, portrait and landscape');

  const { collectCanvasFragment, duplicateCanvasFragment } = await load('features/canvas/application/canvasFragment');
  const graph = { nodes: ['a', 'b', 'c'].map(id => node(id, T.upload, {})),
    edges: [{ id: '1', source: 'a', target: 'b' }, { id: '2', source: 'b', target: 'c' }] };
  const clip = collectCanvasFragment(graph, ['a', 'b']);
  assert.equal(clip.edges.length, 1);
  assert.equal(graph.nodes.length, 3);
  const paste = duplicateCanvasFragment(clip, { x: 10, y: 20 }, n => structuredClone(n.data));
  assert.equal(paste.edges[0].source, paste.nodes[0].id);
  assert.equal(paste.edges[0].target, paste.nodes[1].id);
  assert.equal(collectCanvasFragment(graph, ['a', 'b'], true).edges.length, 2);
  console.log('PASS 17 clipboard fragment and duplicate edge policies');

  const { copyDirectorScene } = await load('features/directorDesk/editor/store/directorStore');
  const prefix = 'storyai-3d-director-desk-demo:';
  local.setItem(prefix + 'a', '{"project":{"name":"original"}}');
  const copy = copyDirectorScene('a');
  assert.notEqual(copy, 'a');
  assert.equal(local.getItem(prefix + copy), local.getItem(prefix + 'a'));
  local.setItem(prefix + copy, '{}');
  assert.notEqual(local.getItem(prefix + copy), local.getItem(prefix + 'a'));
  console.log('PASS 18 independent director scene snapshot');

  const id = p().createProject('views');
  const first = p().currentProject.activeCanvasId;
  const firstView = { x: 12, y: -45, zoom: 1.5 };
  c().setCanvasData([], []);
  c().setViewportState(firstView);
  p().saveCurrentProjectViewport(firstView);
  const second = p().createCanvas('second');
  await projectSaves.flushAll();
  const originalHistory = db.get(id).historyJson;
  const nextView = { x: 71.1, y: -33.6, zoom: 0.45 };
  writes.length = 0;
  p().saveCurrentProjectViewport({ ...nextView, x: 72 });
  p().saveCurrentProjectViewport(nextView);
  const project = p().currentProject;
  p().saveCurrentProject(project.nodes, project.edges, { ...nextView, x: 71.10001 }, project.history);
  assert.equal(await p().closeProject({ useStoredSnapshot: true }), true);
  assert.deepEqual(writes, ['viewport']);
  assert.equal(db.get(id).historyJson, originalHistory);
  p().openProject(id);
  await wait(0);
  assert.equal(p().currentProject.activeCanvasId, second);
  assert.deepEqual(p().currentProject.viewport, nextView);
  assert.deepEqual(p().currentProject.canvases.find(item => item.id === first).viewport, firstView);
  const { decodeViewports } = await load('stores/projectViewports');
  assert.deepEqual(decodeViewports(JSON.stringify(firstView), nextView).get(second, nextView), nextView);
  console.log('PASS 19 one lightweight write, epsilon, exit flush, per-canvas reopen and legacy fallback');

  const { createProjectSaveQueue } = await load('stores/projectSaveQueue');
  const actions = [];
  let fail;
  const queue = createProjectSaveQueue(async data => {
    actions.push(['full', data.viewport.x]);
    if (actions.length === 1) await new Promise((_, reject) => { fail = reject; });
  }, async () => actions.push(['viewport']));
  const log = console.error;
  const simulated = new Error('mock full failure');
  console.error = (...args) => { if (!args.includes(simulated)) log(...args); };
  try {
    queue.enqueue({ id, viewport: firstView }, 500);
    const saving = queue.flush(id);
    await wait(0);
    queue.enqueueViewport({ id, viewport: nextView }, 500);
    fail(simulated);
    assert.equal(await saving, false);
    assert.equal(await queue.flush(id), true);
    assert.deepEqual(actions, [['full', firstView.x], ['full', nextView.x]]);
  } finally { console.error = log; }
  console.log('PASS 19b failed full save remains full after a concurrent pan');

  const { collectCanvasMedia } = await load('features/canvas/application/canvasMedia');
  const media = collectCanvasMedia({ id: first, name: 'first', nodes: [
    node('multi', T.imageEdit, { imageUrl: 'a', images: [{ imageUrl: 'a' }, { imageUrl: 'b' }] }),
    node('frames', T.storyboardSplit, { frames: [{ imageUrl: 'c' }, { previewImageUrl: 'd' }] }),
    node('video', T.storyboardPrompt, { scenes: shots.slice(0, 1) }),
  ] }, n => n.id);
  assert.deepEqual(media.map(item => item.url), ['a', 'b', 'c', 'd', shots[0].remoteVideoUrl]);
  assert.ok(media.every(item => item.sourceCanvasId === first));
  assert.equal(media[2].sourceNodeId, 'frames');
  console.log('PASS 20 multi-image results, deduplication, frames, videos and node ownership');

  const { watchAgentScope, isActiveAgentScope } = await load('features/agent/agentScope');
  const { executeAgentStep } = await load('features/agent/executor');
  const scope = { projectId: id, canvasId: second };
  let interrupted = 0;
  const stop = watchAgentScope(scope, () => { interrupted++; });
  const step = { tool: 'inspect_canvas', args: {} };
  assert.ok((await executeAgentStep(step, scope)).message);
  p().openCanvas(first);
  await assert.rejects(executeAgentStep({ tool: 'create_text_node', args: {} }, scope));
  assert.equal(c().nodes.length, 0);
  p().openCanvas(second);
  assert.ok(isActiveAgentScope(scope));
  assert.equal(interrupted, 1);
  stop();
  await assert.rejects(executeAgentStep(step, { ...scope, projectId: 'different' }));
  await assert.rejects(executeAgentStep(step, undefined));
  console.log('PASS 20b agent cross-canvas/project guard, switch-back and missing scope');
  assert.equal(await projectSaves.flushAll(), true);
} finally { await server.close(); }
