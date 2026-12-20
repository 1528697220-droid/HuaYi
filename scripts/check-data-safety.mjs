// Run from the repository root: node scripts/check-data-safety.mjs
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
const db = new Map();
const offline = new Error('Simulated storage failure');
const records = globalThis.records = {
  writes: 0, fail: false, block: null,
  async write(record) {
    this.writes++;
    if (this.block) await this.block;
    if (this.fail) throw offline;
    db.set(record.id, structuredClone(record));
  },
  get: id => structuredClone(db.get(id)),
  delete: id => db.delete(id),
};
const server = await createServer({
  configFile: false, envFile: false, resolve: { alias: { '@': path.resolve('src') } },
  server: { middlewareMode: true, hmr: false, watch: null },
  optimizeDeps: { noDiscovery: true, include: [] }, esbuild: { jsx: 'automatic' },
  plugins: [{
    name: 'memory-projects', enforce: 'pre',
    load(id) {
      if (id.endsWith('/commands/projectState.ts')) return `
        export const getProjectRecord=async id=>globalThis.records.get(id),
          upsertProjectRecord=r=>globalThis.records.write(r),
          deleteProjectRecord=async id=>globalThis.records.delete(id),
          updateProjectViewportRecord=async()=>{},listProjectSummaries=async()=>[],
          renameProjectRecord=async()=>{};`;
    },
  }],
});
const load = name => server.ssrLoadModule(`/src/${name}.ts`);
const logError = console.error;
console.error = (...args) => { if (!args.includes(offline)) logError(...args); };
try {
  const { useProjectStore: P, projectSaves } = await load('stores/projectStore');
  const { useProjectSaveStatus: status } = await load('stores/projectSaveQueue');
  const { useCanvasStore: C } = await load('stores/canvasStore');
  const { CANVAS_NODE_TYPES: T } = await load('features/canvas/domain/canvasNodes');
  const d = await load('features/drama/dramaEditorService');
  const { useDramaTaskQueue: Q } = await load('features/drama/dramaTaskQueue');
  const p = P.getState, c = C.getState;
  const node = (id, type, data = {}, parentId) => ({ id, type, data, parentId, position: { x: 10, y: 20 } });
  const reopen = async id => {
    assert.equal(await p().closeProject({ useStoredSnapshot: true }), true);
    assert.equal(p().currentProject, null);
    p().openProject(id);
    await wait(0);
    assert.equal(p().currentProject?.id, id);
  };
  const ep = { id: 'A', title: '第1集', text: '原文' };
  const second = { id: 'B', title: '第2集', text: '第二集内容' };
  const full = '角色设定\n第1集｜开场\n原文\n第2集｜转折\n第二集内容';
  const start = (text, segments, drafts = segments, scenes = []) => p().importLocalProject({
    name: 'test', edges: [], nodes: [
      node('in', T.scriptInput, { scriptText: text, dramaWorkflow: {
        step: 'script', scriptEpisodes: drafts, activeScriptEpisodeId: drafts?.[0]?.id,
        composeJobs: segments.map(({ id }) => ({ episodeId: id })),
      } }),
      node('seg', T.scriptSegment, { segments, scriptText: text }),
      node('shots', T.storyboardPrompt, { scenes, analysisHistory: segments.map(({ id }) => ({ episodeId: id })) }),
    ],
  });
  const current = () => d.getDramaWorkflowNodes(p().currentProject);
  const sync = (id, episodes, extra) => d.syncDramaSegments(id, episodes,
    { activeId: episodes[0].id, title: 'test', model: 'offline', ...extra });
  const solo = start(ep.text, [ep]);
  const edit = { ...ep, text: '手动 编辑' };
  sync(solo, [edit], { setup: '角色设定' });
  await reopen(solo);
  assert.equal(d.repairDramaEpisodes(solo), false);
  assert.equal(current().episodes.data.segments[0].text, edit.text);
  assert.equal(current().episodes.data.scriptText, edit.text);
  assert.equal(current().input.data.scriptText, '角色设定\n\n手动 编辑');
  assert.equal(current().input.data.wordCount, 8);
  assert.equal(JSON.parse(current().input.data.content).scriptText, current().input.data.scriptText);
  const legacy = start(full, [{ ...ep, text: full }], null);
  assert.equal(d.repairDramaEpisodes(legacy), true);
  await reopen(legacy);
  assert.equal(d.repairDramaEpisodes(legacy), false);
  assert.equal(current().episodes.data.segments.length, 2);
  assert.equal(current().episodes.data.segments[0].id, 'A');
  assert.equal(current().input.data.dramaWorkflow.legacyScriptBackup.scriptText, full);
  assert.equal(d.repairDramaEpisodes(start(full, [edit], null)), false);
  console.log('PASS 01 single episode, setup and one-time legacy migration');

  const shots = Array.from({ length: 9 }, (_, i) => ({ id: `s${i}`, segmentId: 'A' }));
  const oldDraft = { ...ep, id: 'old-draft' };
  const blank = { ...second, text: '' };
  const multi = start(full, [ep, blank], [oldDraft, blank], shots);
  sync(multi, [oldDraft, blank], { activeId: 'B' });
  await reopen(multi);
  assert.equal(current().input.data.dramaWorkflow.activeScriptEpisodeId, 'B');
  assert.equal(current().storyboard.data.scenes.filter(s => s.segmentId === 'B').length, 0);
  assert.equal(current().storyboard.data.scenes.filter(s => s.segmentId === 'A').length, 9);
  const sceneB = { id: 'keep', segmentId: 'B', videoUrl: 'b.mp4' };
  d.updateDramaNodes(multi, nodes => nodes.map(n => n.id !== 'shots' ? n
    : { ...n, data: { ...n.data, scenes: [...shots, sceneB] } }));
  Q.setState({ paused: true, items: [shots[0], sceneB].map(s => ({
    id: s.id, sceneId: s.id, projectId: multi, kind: 'sceneVideo', status: 'pending',
  })) });
  const removed = d.matchDramaSegments([oldDraft, second], current().episodes.data.segments).get(oldDraft.id).id;
  assert.equal(removed, 'A');
  sync(multi, [second], { removedSegmentId: removed });
  Q.getState().cancelScenes(multi, shots.map(s => s.id));
  assert.deepEqual(Q.getState().items.map(t => t.sceneId), ['keep']);
  await reopen(multi);
  assert.equal(d.repairDramaEpisodes(multi), false);
  assert.deepEqual(current().episodes.data.segments, [second]);
  assert.deepEqual(current().storyboard.data.scenes, [sceneB]);
  assert.deepEqual(current().storyboard.data.analysisHistory, [{ episodeId: 'B' }]);
  assert.deepEqual(current().input.data.dramaWorkflow.composeJobs, [{ episodeId: 'B' }]);
  const tail = start(full, [ep, second], [oldDraft, second], shots);
  sync(tail, [oldDraft], { removedSegmentId: 'B' });
  await reopen(tail);
  assert.equal(d.repairDramaEpisodes(tail), false);
  assert.deepEqual(current().episodes.data.segments, [ep]);
  assert.equal(current().storyboard.data.scenes.length, 9);
  sync(multi, [edit]);
  assert.deepEqual(current().episodes.data.segments, [ep]);
  console.log('PASS 02 blank episode, legacy IDs, deletion of first or last and dependent records');

  const { reviewEpisodeRoles } = await load('features/drama/dramaRoleReview');
  const castText = [
    '长随在一旁整理床铺。', '长随（门外）：天亮了。', '长随：好。掌柜（低声）：进来吧。',
    '侍卫甲转身离开。', '女子：民女阿宁，见过大人。', '画外音（小林内心）：真的吗？',
    '音效：脚步声。', '梦境画面切入：房间。', '嬷嬷吓得后退。', '小林：李嬷嬷，请坐。',
  ].join('\n');
  const cast = ['小林', '李嬷嬷', '阿宁', '掌柜'].map(name => ({ id: name, type: 'role', name, prompt: 'original', desc: '' }));
  const castShot = { id: 'shot1', segmentId: 'B', title: '试镜', referenceAssetIds: ['manual', '小林', '李嬷嬷'],
    prompt: '@小林和长随在书房，@李嬷嬷在门口。', shots: ['0-3s 长随转身，掌柜递出茶杯。', '3-6s 长随说：{请找长随。}'],
    dialogue: '长随说：{请找长随。}', videoPrompt: '长随低头。', imageUrl: 'keep', videoUrl: 'keep-video',
    promptBaseline: { prompt: '长随原稿', createdAt: 'yesterday' } };
  const otherShot = { ...castShot, segmentId: 'A', id: 'other' };
  const castProject = p().importLocalProject({ name: 'review', edges: [], nodes: [
    node('in', T.scriptInput, { scriptText: castText, dramaWorkflow: { step: 'storyboard' } }),
    node('seg', T.scriptSegment, { segments: [ep, { ...second, text: castText }] }),
    node('assets', T.subjectExtract, { assetsList: cast }),
    node('shots', T.storyboardPrompt, { scenes: [otherShot, castShot], analysisHistory: [{ episodeId: 'B', scenes: [castShot] }] }),
  ] });
  const review = () => reviewEpisodeRoles(castText, current().storyboard.data.scenes.slice(1), current().assets.data.assetsList);
  assert.deepEqual(review().map(g => [g.name, g.existing, g.count]), [['长随', false, 1], ['掌柜', true, 1], ['侍卫甲', false, 0]]);
  assert.equal(d.repairEpisodeRoles(castProject, 'deleted', ['长随']).added, 0);
  assert.deepEqual(d.repairEpisodeRoles(castProject, 'B', ['长随', '长随', '不存在']), { added: 1, skipped: 0, linked: 1 });
  assert.equal(d.repairEpisodeRoles(castProject, 'B', ['长随']).added, 0);
  await reopen(castProject);
  const [other, changed] = current().storyboard.data.scenes;
  const extra = current().assets.data.assetsList.at(-1);
  assert.equal(extra.name, '长随');
  assert.match(extra.prompt, /长随/);
  assert.equal(JSON.parse(current().assets.data.content).length, cast.length + 1);
  assert.deepEqual(other, otherShot);
  assert.deepEqual(current().storyboard.data.analysisHistory[0].scenes[0], castShot);
  assert.deepEqual(changed, { ...castShot, referenceAssetIds: [...castShot.referenceAssetIds, extra.id],
    prompt: '@小林和@长随在书房，@李嬷嬷在门口。', videoPrompt: '@长随低头。', dialogue: '@长随说：{请找长随。}',
    shots: ['0-3s @长随转身，掌柜递出茶杯。', '3-6s @长随说：{请找长随。}'] });
  assert.deepEqual(d.repairEpisodeRoles(castProject, 'B', ['掌柜', '侍卫甲']), { added: 1, skipped: 0, linked: 1 });
  assert.deepEqual(review(), []);
  console.log('PASS 02b episode role detection, selective repair, persistence, quoted speech and isolation');

  const { collectCanvasFragment, duplicateCanvasFragment } = await load('features/canvas/application/canvasFragment');
  const flow = duplicateCanvasFragment({
    nodes: [node('script', T.scriptInput, { dramaWorkflow: { nodeIds: {
      episodes: 'episodes', assets: 'external', storyboard: 'shots',
    } } }), node('episodes', T.scriptSegment), node('shots', T.storyboardPrompt)], edges: [],
  }, { x: 0, y: 0 }, n => structuredClone(n.data));
  assert.deepEqual(flow.nodes[0].data.dramaWorkflow.nodeIds, {
    episodes: flow.idMap.get('episodes'), assets: 'external', storyboard: flow.idMap.get('shots'),
  });
  const plain = p().createProject('canvas');
  const capture = () => p().saveCurrentProject(c().nodes, c().edges, c().currentViewport, c().history, { immediate: true });
  const reload = async () => {
    capture();
    await reopen(plain);
    const project = p().currentProject;
    c().setCanvasData(project.nodes, project.edges, project.history);
  };
  c().setCanvasData([
    node('root', T.group), node('inner', T.group, {}, 'root'),
    node('a', T.upload, { imageUrl: 'a.png' }, 'inner'), node('b', T.imageEdit, {}, 'root'),
  ], [{ id: 'edge', source: 'a', target: 'b' }]);
  c().setSelectedNode('root');
  const fragment = collectCanvasFragment(c(), c().selectedNodeIds);
  assert.equal(fragment.nodes.length, 4);
  assert.equal(fragment.edges.length, 1);
  assert.deepEqual(collectCanvasFragment(c(), ['a']).nodes[0].position, { x: 30, y: 60 });
  c().deleteNodes(c().selectedNodeIds);
  assert.equal(c().nodes.length, 0);
  const paste = () => {
    const copy = duplicateCanvasFragment(fragment, { x: 50, y: 50 }, n => structuredClone(n.data));
    c().appendFragment(copy.nodes, copy.edges);
    return copy.idMap;
  };
  const map = paste();
  assert.equal(c().nodes.find(n => n.id === map.get('a')).parentId, map.get('inner'));
  assert.deepEqual(c().nodes.find(n => n.id === map.get('a')).position, { x: 10, y: 20 });
  assert.deepEqual(c().selectedNodeIds, [map.get('root')]);
  assert.equal(c().edges[0].source, map.get('a'));
  assert.equal(c().edges[0].target, map.get('b'));
  assert.notEqual(paste().get('root'), map.get('root'));
  assert.equal(new Set(c().nodes.map(n => n.id)).size, 8);
  assert.ok(c().undo());
  await reload();
  assert.equal(c().nodes.length, 4);
  assert.ok(c().undo());
  assert.equal(c().nodes.length, 0);
  assert.ok(c().undo());
  assert.equal(c().edges[0].source, 'a');
  assert.ok(c().redo());
  assert.ok(c().redo());
  console.log('PASS 03 nested group cut, repeated paste, undo and redo after reopen');

  const past = c().history.past.length;
  c().appendFragment([node('one', T.upload), node('two', T.upload)],
    [{ id: 'link', source: 'one', target: map.get('b') }]);
  assert.equal(c().history.past.length, past + 1);
  assert.equal(c().edges.length, 2);
  await reload();
  assert.ok(c().undo());
  assert.equal(c().nodes.length, 4);
  assert.equal(c().edges.length, 1);
  assert.equal(c().history.past.length, past);
  assert.ok(c().undo());
  assert.equal(c().nodes.length, 0);
  console.log('PASS 04 batch import and link undo without losing previous history');

  const { startImageGeneration, finishImageGeneration } = await load('features/canvas/application/imageGenerationState');
  const old = { imageUrl: 'old.png', previewImageUrl: 'preview.png', mainImageIndex: 1,
    images: [{ imageUrl: 'alt.png' }, { imageUrl: 'old.png' }] };
  c().setCanvasData([node('img', T.imageEdit, old)], []);
  const progress = patch => c().updateNodeData('img', patch, { recordHistory: false });
  const checkOld = () => {
    for (const key of Object.keys(old)) assert.deepEqual(c().nodes[0].data[key], old[key]);
  };
  progress(startImageGeneration(100, 5000));
  checkOld();
  progress({ ...finishImageGeneration(), generationError: 'offline' });
  await reload();
  checkOld();
  progress({ ...startImageGeneration(300, 5000), generationJobId: 'job', generationJobIds: ['job'] });
  c().updateNodeData('img', { ...finishImageGeneration(), imageUrl: 'new.png' }, { completedGeneration: true });
  await reload();
  assert.equal(c().nodes[0].data.imageUrl, 'new.png');
  assert.ok(c().undo());
  checkOld();
  assert.equal(c().nodes[0].data.isGenerating, false);
  assert.equal(c().nodes[0].data.generationJobId, null);
  console.log('PASS 05 regeneration failure, previous images and undo after success');

  const { registerCanvasCapture, saveBeforeExit } = await load('features/project/projectSaveGuard');
  const unregister = registerCanvasCapture(capture);
  records.fail = true;
  assert.equal(await saveBeforeExit(), false);
  assert.equal(status.getState()[plain], 'failed');
  assert.equal(await p().closeProject({ useStoredSnapshot: true }), false);
  assert.equal(p().currentProjectId, plain);
  records.fail = false;
  const count = records.writes;
  capture();
  await wait(0);
  assert.equal(records.writes, count + 1);
  assert.equal(status.getState()[plain], 'saved');
  let release;
  records.block = new Promise(resolve => { release = resolve; });
  c().appendFragment([node('before', T.upload)]);
  const saving = saveBeforeExit();
  await wait(0);
  c().appendFragment([node('during', T.upload)]);
  release();
  assert.equal(await saving, true);
  unregister();
  await reopen(plain);
  assert.deepEqual(p().currentProject.nodes.map(n => n.id), ['img', 'before', 'during']);
  records.fail = true;
  p().saveCurrentProject([node('v1', T.upload)], []);
  assert.equal(await projectSaves.flush(plain), false);
  records.fail = false;
  await wait(1150);
  assert.equal(status.getState()[plain], 'saved');
  assert.equal(JSON.parse(db.get(plain).nodesJson)[0].id, 'v1');
  records.fail = true;
  p().saveCurrentProject([node('v2', T.upload)], []);
  assert.equal(await projectSaves.flush(plain), false);
  p().deleteProject(plain);
  records.fail = false;
  await wait(1150);
  assert.equal(db.has(plain), false);
  assert.equal(projectSaves.hasChanges(plain), false);
  console.log('PASS 06 exit guard, same-snapshot retry, late edits, automatic retry and discard');

  const { parseProjectBackup, serializeProjectBackup } = await load('features/project/projectBackup');
  const originalId = p().createProject('backup');
  c().setCanvasData([node('first', T.upload)], []);
  const secondId = p().createCanvas('second');
  c().setCanvasData([], []);
  c().appendFragment([node('second', T.upload, { imageUrl: 'old.png' })]);
  capture();
  p().saveCurrentProjectAgentState({ ...p().currentProject.agentState,
    messages: [{ id: 'msg', role: 'user', content: 'test', createdAt: 1 }] });
  const json = serializeProjectBackup(p().currentProject);
  assert.throws(() => parseProjectBackup('{"kind":"wrong"}'));
  const broken = JSON.parse(json);
  broken.project.canvases[0].nodes = null;
  assert.throws(() => parseProjectBackup(JSON.stringify(broken)));
  assert.ok(await p().closeProject({ useStoredSnapshot: true }));
  const before = structuredClone(db.get(originalId));
  const recovered = p().importLocalProject(parseProjectBackup(json));
  assert.notEqual(recovered, originalId);
  await reopen(recovered);
  assert.notEqual(p().currentProject.activeCanvasId, secondId);
  assert.deepEqual(p().currentProject.canvases.map(canvas => canvas.nodes[0].id), ['first', 'second']);
  assert.equal(p().currentProject.nodes[0].id, 'second');
  assert.equal(p().currentProject.history.past.length, 1);
  assert.equal(p().currentProject.agentState.messages[0].content, 'test');
  assert.deepEqual(db.get(originalId), before);
  console.log('PASS 06b backup round trip, separate project, active canvas, history and assistant');

  const { removeLibraryAsset } = await load('features/canvas/application/removeLibraryAsset');
  const legacyKey = 'huayi:canvas-asset-library:v1';
  const shared = [{ projectId: 'p1', id: 'one', url: 'shared.png' }, { projectId: 'p2', id: 'two', url: 'shared.png' }];
  local.setItem(legacyKey, JSON.stringify(shared));
  const assets = new Map(shared.map(asset => [asset.id, asset]));
  globalThis.indexedDB = {
    open() {
      const result = {
        close() {},
        transaction() {
          const transaction = { objectStore: () => ({
            get(id) {
              const read = { result: assets.get(id) };
              queueMicrotask(() => { read.onsuccess(); transaction.oncomplete(); });
              return read;
            },
            delete: id => assets.delete(id),
          }) };
          return transaction;
        },
      };
      const request = { result };
      queueMicrotask(() => request.onsuccess());
      return request;
    },
  };
  await removeLibraryAsset('p1', 'two');
  assert.equal(assets.size, 2);
  await removeLibraryAsset('p1', 'one');
  assert.deepEqual([...assets.values()], [shared[1]]);
  assert.deepEqual(JSON.parse(local.getItem(legacyKey)), [shared[1]]);
  console.log('PASS 07 scoped asset removal in web and legacy stores');
} finally {
  console.error = logError;
  await server.close();
}
