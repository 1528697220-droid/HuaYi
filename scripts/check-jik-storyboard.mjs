import assert from 'node:assert/strict';
import path from 'node:path';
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
const load = name => server.ssrLoadModule(`/src/${name}.ts`);
try {
  const { useProjectStore } = await load('stores/projectStore');
  const { useSettingsStore } = await load('stores/settingsStore');
  const { CANVAS_NODE_TYPES: T } = await load('features/canvas/domain/canvasNodes');
  const { listVideoModels } = await load('features/canvas/models/registry');
  const { canvasAiGateway } = await load('features/canvas/application/canvasServices');
  const { generateJikMedia } = await load('features/canvas/infrastructure/jikMedia');
  const { submitDramaSceneVideo, patchScene } = await load('features/drama/dramaStoryboardService');
  const { resolveSceneVideo, resolveVideoOptions, sceneModelPatch } = await load('features/drama/dramaSceneVideoSettings');
  const { defaultDramaVideoMode } = await load('features/drama/dramaReferenceAssets');
  const model = listVideoModels([], { jik: true }).find(m => m.id === 'jik/video-happywan');
  const url = file => `https://example.invalid/${file}`;
  const assets = [
    { id: 'a', type: 'role', name: '顾昭', imageUrl: url('a.jpg'), voiceUrl: url('a.mp3') },
    { id: 'b', type: 'role', name: '长随', imageUrl: url('b.jpg') },
    { id: 'c', type: 'scene', name: '顾昭书房', imageUrl: url('c.jpg') },
  ];
  const shot = { id: 's', title: '夜读', duration: '11秒', referenceAssetIds: ['a', 'b', 'c'],
    shots: ['0-11s @顾昭书房，@顾昭使用@顾昭音色说：“进来。” @长随推门。'] };
  useSettingsStore.setState({ apiKeys: { jik: 'offline' }, providerEnabled: { jik: true } });
  const bodies = [];
  globalThis.fetch = async (endpoint, init) => {
    assert.equal(endpoint, 'https://gzydjh.top/v1/videos');
    assert.equal(init.method, 'POST');
    bodies.push(JSON.parse(init.body));
    return Response.json({}, { status: 402 });
  };
  canvasAiGateway.setApiKey = async () => {};
  canvasAiGateway.submitGenerateImageJob = payload =>
    generateJikMedia(payload, payload.extraParams.custom_provider_request_model, 'offline', endpoint => endpoint);
  const submit = (mode, scene = shot, items = assets) => {
    useProjectStore.setState({ currentProject: { id: 'p', nodes: [
      { id: 'input', type: T.scriptInput, data: { dramaWorkflow: {} } },
      { id: 'assets', type: T.subjectExtract, data: { assetsList: items } },
      { id: 'shots', type: T.storyboardPrompt, data: { scenes: [scene] } },
    ] } });
    return submitDramaSceneVideo('p', 's', model.id, mode, '720p', '9:16', 11, () => true);
  };
  const mode = defaultDramaVideoMode(model);
  await assert.rejects(submit(mode), /JIK HTTP 402/);
  const body = bodies[0];
  console.log('Default mode:', mode, 'images:', body.extra_images?.length ?? 0, 'audio:', body.extra_audios?.length ?? 0);
  assert.equal(body.model, 'video-happywan-720p');
  assert.equal(body.duration, 11);
  assert.equal(body.aspect_ratio, '9:16');
  assert.deepEqual(body.extra_images, assets.map(a => a.imageUrl));
  assert.deepEqual(body.extra_audios, [assets[0].voiceUrl]);
  assert.match(body.prompt, /@Image3，@Image1使用@Audio1说.*@Image2推门/);
  assert.equal(mode, 'universal_reference');
  assert.equal(defaultDramaVideoMode({ ...model, providerId: 'other' }), model.defaultGenerationMode);
  const frameUrl = url('frame.jpg');
  await assert.rejects(submit(mode, { ...shot, imageUrl: frameUrl }), /JIK HTTP 402/);
  assert.deepEqual(bodies.at(-1).extra_images, [frameUrl, ...assets.map(a => a.imageUrl)]);
  assert.match(bodies.at(-1).prompt, /@Image4，@Image2使用@Audio1说.*@Image3推门/);
  await assert.rejects(submit(mode, { ...shot, imageUrl: assets[0].imageUrl }), /JIK HTTP 402/);
  assert.deepEqual(bodies.at(-1), body);
  await assert.rejects(submit(mode, { ...shot, referenceAssetIds: undefined }), /JIK HTTP 402/);
  assert.deepEqual(bodies.at(-1), body);
  const variant = { ...shot, shots: ['0-11s @书房内景，@长随推门。'], referenceAssetIds: ['b', 'c::variant:desk'] };
  const fallback = { ...assets[2], variants: [{ id: 'desk', title: '书房内景' }] };
  await assert.rejects(submit(mode, variant, [assets[1], fallback]), /JIK HTTP 402/);
  assert.deepEqual(bodies.at(-1).extra_images, [assets[1].imageUrl, assets[2].imageUrl]);
  assert.match(bodies.at(-1).prompt, /@Image2，@Image1推门/);
  assert.equal(bodies.at(-1).extra_audios, undefined);
  const beforeMissing = bodies.length;
  await assert.rejects(submit(mode, shot, assets.map(a => ({ ...a, imageUrl: undefined }))), /顾昭.*长随.*顾昭书房/);
  await assert.rejects(submit(mode, shot, assets.map(a => a.id === 'b' ? { ...a, imageUrl: '' } : a)), /长随/);
  assert.equal(bodies.length, beforeMissing);
  await assert.rejects(submit('text_to_video'), /JIK HTTP 402/);
  assert.equal(bodies.at(-1).extra_images, undefined);
  assert.equal(bodies.at(-1).extra_audios, undefined);
  assert.doesNotMatch(bodies.at(-1).prompt, /@顾昭音色/);
  await assert.rejects(submit('first_last_frame', { ...shot, referenceAssetIds: ['a', 'b'] }), /JIK HTTP 402/);
  assert.equal(bodies.at(-1).first_frame_url, assets[0].imageUrl);
  assert.equal(bodies.at(-1).last_frame_url, assets[1].imageUrl);
  assert.equal(bodies.at(-1).extra_images, undefined);
  assert.equal(bodies.at(-1).extra_audios, undefined);
  assert.equal(bodies.length, 7);
  const models = listVideoModels([], { jik: true });
  const defaults = resolveVideoOptions(model, mode, '720p', '9:16', []);
  const resolve = scene => resolveSceneVideo(scene, models, defaults, []).request;
  const second = { ...shot, id: 'other', segmentId: 'episode2', videoModel: 'old/result' };
  const scenes = () => useProjectStore.getState().currentProject.nodes[2].data.scenes;
  useProjectStore.setState({
    currentProjectId: 'p',
    currentProject: { id: 'p', nodes: [
      { id: 'input', type: T.scriptInput, data: { dramaWorkflow: { videoModel: model.id } } },
      { id: 'assets', type: T.subjectExtract, data: { assetsList: assets } },
      { id: 'shots', type: T.storyboardPrompt, data: { scenes: [{ ...shot, videoModel: 'old/result' }, second] } },
    ] },
    saveCurrentProject: nodes => useProjectStore.setState({ currentProject: { id: 'p', nodes: JSON.parse(JSON.stringify(nodes)) } }),
  });
  patchScene('p', shot.id, sceneModelPatch('jik/magi-2'));
  assert.equal(scenes()[0].videoModel, 'old/result');
  assert.deepEqual(scenes()[1], second);
  assert.equal(useProjectStore.getState().currentProject.nodes[0].data.dramaWorkflow.videoModel, model.id);
  const requests = scenes().map(resolve);
  assert.deepEqual(requests.map(r => r.video.modelId), ['jik/magi-2', model.id]);
  assert.deepEqual(requests.map(r => r.video.size), ['1080p', '720p']);
  assert.equal(resolve({ ...shot, videoModelOverride: 'disabled/model' }), undefined);
  patchScene('p', shot.id, sceneModelPatch(''));
  assert.equal(resolve(scenes()[0]).video.modelId, model.id);
  for (const { sceneId, video } of requests) {
    await assert.rejects(submitDramaSceneVideo('p', sceneId, video.modelId, video.mode, video.size, video.ratio, video.duration, () => true), /JIK HTTP 402/);
  }
  assert.deepEqual(bodies.slice(-2).map(b => b.model), ['magi-2-1080p', 'video-happywan-720p']);
  assert.deepEqual(bodies.slice(-2).map(b => b.aspect_ratio), ['9:16', '9:16']);
  console.log('PASS isolated model override, JSON round-trip, default reset, unavailable model and mixed request snapshots');
  console.log('PASS JIK storyboard: numbered references, frame offsets, deduplication, variant fallback, missing images, text-only and frames');
} finally {
  await server.close();
}
