import assert from 'node:assert/strict';
import path from 'node:path';
import { createServer } from 'vite';

const local = { getItem: () => null, setItem() {}, removeItem() {} };
Object.defineProperty(globalThis, 'localStorage', { value: local });
globalThis.window = { localStorage: local, sessionStorage: local, setTimeout, clearTimeout };
globalThis.fetch = async () => { throw Error('Unexpected network request'); };
const server = await createServer({
  configFile: false, envFile: false, resolve: { alias: { '@': path.resolve('src') } },
  server: { middlewareMode: true, hmr: false, watch: null },
  optimizeDeps: { noDiscovery: true, include: [] }, esbuild: { jsx: 'automatic' },
});
const load = name => server.ssrLoadModule('/src/' + name + '.ts');
try {
  const { createShotSubjects } = await load('features/drama/dramaShotSubjects');
  const { dramaShotImageInput, dramaVideoInput, generateDramaStoryboardImage, submitDramaSceneVideo } =
    await load('features/drama/dramaStoryboardService');
  const { buildDramaReferenceImages, dramaReferenceMentionLabel } = await load('features/drama/dramaReferenceAssets');
  const { jikReferencePrompt } = await load('features/canvas/models/media/jik/videoReferences');
  const assets = [
    { id: 'a', type: 'role', name: '顾昭', voiceUrl: 'a.wav', imageUrl: 'a.png' },
    { id: 'b', type: 'role', name: '顾老太太', voiceUrl: 'b.wav', imageUrl: 'b.png' },
    { id: 'house', type: 'scene', name: '定国公府', imageUrl: 'outside.png', variants: [
      { id: 'room', title: '福安堂内室', imageUrl: 'inside.png' },
      { id: 'yard', title: '檐下雪院', imageUrl: 'yard.png' },
      { id: 'gate', title: '大门近景' },
    ] },
    { id: 'street', type: 'scene', name: '东街', imageUrl: 'street.png' },
  ];
  const room = 'house::variant:room';
  const shot = { id: 's', title: '祖孙重逢', duration: '7秒', prompt: '@定国公府 @福安堂内室，@顾老太太看着@顾昭',
    shots: ['0-7s @定国公府 @福安堂内室，@顾昭使用@顾昭音色说：{祖母安好。}'],
    referenceAssetIds: ['a', 'b', 'house', room] };
  const subjects = createShotSubjects(assets);
  const mode = 'universal_reference';
  const images = ['a.png', 'b.png', 'inside.png'];
  const labels = buildDramaReferenceImages(assets);
  assert.equal(labels[3].title, '定国公府 · 福安堂内室');
  assert.equal(dramaReferenceMentionLabel(labels[3]), '福安堂内室');
  assert.equal(labels[5].fallbackUrl, 'outside.png');
  for (const scene of [shot, { ...shot, referenceAssetIds: undefined },
    subjects.bind({ ...shot, referenceAssetIds: undefined }, ['定国公府', '福安堂内室'])]) {
    const image = dramaShotImageInput(scene, assets);
    const video = dramaVideoInput(scene, assets, mode, true, '', 'custom-huayi');
    assert.deepEqual(image.references, images);
    assert.deepEqual(video.references, images);
    assert.deepEqual(video.referenceAudios, ['a.wav', 'b.wav']);
    assert.deepEqual(video.imageNames, ['顾昭', '顾老太太', '福安堂内室']);
    for (const text of [image.prompt, video.payloadPrompt]) {
      assert.match(text, /定国公府 @福安堂内室/);
      assert.doesNotMatch(text, /@定国公府/);
    }
  }
  assert.deepEqual(shot.referenceAssetIds, ['a', 'b', 'house', room]);
  const framed = { ...shot, imageUrl: 'frame.png' };
  const disabled = JSON.parse(JSON.stringify({ ...framed, useShotImageForVideo: false }));
  for (const selectedMode of [mode, 'image_to_video', 'first_last_frame', 'image_reference']) {
    const input = value => dramaVideoInput(value, assets, selectedMode, true, '', 'custom-huayi');
    assert.deepEqual(input(framed).references, ['frame.png', ...images]);
    assert.deepEqual(input(disabled).references, images);
    assert.deepEqual(input(disabled).imageNames, ['顾昭', '顾老太太', '福安堂内室']);
    assert.deepEqual(input(disabled).referenceAudios, ['a.wav', 'b.wav']);
    assert.deepEqual(input({ ...disabled, useShotImageForVideo: true }).references, ['frame.png', ...images]);
  }
  assert.deepEqual(dramaVideoInput(framed, assets, 'text_to_video', true, '').references, []);
  assert.deepEqual(dramaVideoInput(disabled, [], 'image_to_video', false, '').references, []);
  assert.deepEqual(dramaShotImageInput(disabled, assets).references, images);
  assert.equal(disabled.imageUrl, 'frame.png');
  console.log('PASS per-shot video image toggle, legacy default, text mode, preserved subjects and audio');
  const toggle = (s, id, checked) => ({ ...s, ...subjects.toggle(s, id, checked) });
  const both = JSON.parse(JSON.stringify(toggle(shot, 'house', true)));
  assert.deepEqual(dramaShotImageInput(both, assets).references, ['a.png', 'b.png', 'outside.png', 'inside.png']);
  assert.deepEqual(dramaShotImageInput(toggle(both, 'house', false), assets).references, images);
  const base = toggle(both, room, false);
  assert.deepEqual(dramaShotImageInput(base, assets).references, ['a.png', 'b.png', 'outside.png']);
  assert.deepEqual(dramaShotImageInput(toggle(base, room, true), assets).references, images);
  const other = toggle(toggle(shot, 'house::variant:yard', true), 'street', true);
  assert.deepEqual(dramaShotImageInput(other, assets).references, [...images, 'yard.png', 'street.png']);
  const missing = { ...shot, prompt: '@大门近景', shots: ['0-7s @大门近景'], referenceAssetIds: ['house', 'house::variant:gate'] };
  assert.deepEqual(dramaShotImageInput(missing, assets).references, ['outside.png']);
  const video = dramaVideoInput({ ...missing, imageUrl: 'frame.png' }, assets, mode, false, '', 'jik');
  assert.deepEqual(video.references, ['frame.png', 'outside.png']);
  assert.equal(jikReferencePrompt(video.payloadPrompt, video.imageNames, [], []), '0-7s @Image2');
  const changed = subjects.edit(shot, { prompt: '@檐下雪院' });
  assert.deepEqual(dramaShotImageInput(changed, assets).references, [...images, 'yard.png']);
  const edited = subjects.edit(changed, { shots: ['0-7s @檐下雪院，@顾昭说：{定国公府}'] });
  assert.deepEqual(dramaShotImageInput(edited, assets).references, ['a.png', 'b.png', 'yard.png']);
  assert.match(subjects.resolve(edited).shots[0], /{定国公府}/);
  const revert = subjects.edit({ ...shot, shots: [] }, { prompt: '@定国公府' });
  assert.deepEqual(revert.referenceAssetIds, ['a', 'b', 'house']);
  const role = { ...assets[0], variants: [{ id: 'v', title: '顾昭冬装', imageUrl: 'coat.png' }] };
  const costume = { ...shot, referenceAssetIds: ['a', 'a::variant:v', 'house', room] };
  assert.deepEqual(dramaShotImageInput(costume, [role, assets[2]]).references, ['a.png', 'coat.png', 'inside.png']);
  console.log('PASS scene views, legacy shots, manual selection, fallback, edits and reference order');

  const { useProjectStore } = await load('stores/projectStore');
  const { useSettingsStore } = await load('stores/settingsStore');
  const { CANVAS_NODE_TYPES: T } = await load('features/canvas/domain/canvasNodes');
  const { canvasAiGateway } = await load('features/canvas/application/canvasServices');
  useProjectStore.setState({ currentProjectId: 'p', currentProject: { id: 'p', nodes: [
    { id: 'input', type: T.scriptInput, data: { dramaWorkflow: { imageModel: 'custom-huayi/test-image' } } },
    { id: 'assets', type: T.subjectExtract, data: { assetsList: assets } },
    { id: 'shots', type: T.storyboardPrompt, data: { scenes: [shot] } },
  ] } });
  useSettingsStore.setState({ customApiProviders: [{ id: 'custom-huayi', name: '华艺 API', enabled: true,
    baseUrl: 'https://example.invalid/v1', apiKey: 'offline', protocol: 'openai-image', models: [
      { mediaType: 'image', requestModel: 'test-image', huayiRefs: [4, 0, 0] },
      { mediaType: 'video', requestModel: 'test-video', generationModes: [mode], huayiRefs: [3, 0, 2] },
    ] }] });
  const calls = [];
  canvasAiGateway.setApiKey = async () => {};
  canvasAiGateway.generateImage = canvasAiGateway.submitGenerateImageJob = async payload => {
    calls.push(payload);
    throw Error('Offline capture');
  };
  await assert.rejects(generateDramaStoryboardImage('p', 's', () => true), /Offline capture/);
  await assert.rejects(submitDramaSceneVideo('p', 's', 'custom-huayi/test-video', mode, '720p', '9:16', 7, () => true), /Offline capture/);
  assert.deepEqual(calls.map(call => call.referenceImages), [images, images]);
  assert.deepEqual(calls[1].referenceAudios, ['a.wav', 'b.wav']);
  assert.equal(calls[1].extraParams.duration, 7);
  assert.equal(calls[1].extraParams.duration_seconds, 7);
  for (const call of calls) assert.doesNotMatch(call.prompt, /@定国公府/);
  const updateShot = value => useProjectStore.setState(state => ({
    currentProject: { ...state.currentProject, nodes: state.currentProject.nodes.map(node =>
      node.id === 'shots' ? { ...node, data: { scenes: [value] } } : node) },
  }));
  const submit = () => submitDramaSceneVideo('p', 's', 'custom-huayi/test-video', mode, '720p', '9:16', 7, () => true);
  updateShot({ ...shot, duration: '3秒', shots: ['0-7s @定国公府 @福安堂内室，@顾昭使用@顾昭音色说：{祖母安好。}'] });
  await assert.rejects(submitDramaSceneVideo('p', 's', 'custom-huayi/test-video', mode, '720p', '9:16', 3, () => true), /Offline capture/);
  assert.equal(calls.at(-1).extraParams.duration, 3);
  assert.equal(calls.at(-1).extraParams.duration_seconds, 3);
  assert.match(calls.at(-1).prompt, /0-7s/);
  updateShot(framed);
  await assert.rejects(submit());
  assert.equal(calls.length, 3, 'four images exceed the three-image model limit');
  updateShot(disabled);
  await assert.rejects(submit(), /Offline capture/);
  assert.deepEqual(calls[3].referenceImages, images);
  assert.deepEqual(calls[3].referenceAudios, ['a.wav', 'b.wav']);
  console.log('PASS offline Huayi image and video requests');
} finally {
  await server.close();
}
