import assert from 'node:assert/strict';
import path from 'node:path';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer } from 'vite';

const storage = { getItem: () => null, setItem() {}, removeItem() {} };
Object.defineProperty(globalThis, 'localStorage', { value: storage });
globalThis.window = { localStorage: storage, sessionStorage: storage, setTimeout, clearTimeout };
globalThis.fetch = () => { throw Error('Unexpected network request'); };
const server = await createServer({
  configFile: false, envFile: false, resolve: { alias: { '@': path.resolve('src') } },
  server: { middlewareMode: true, hmr: false, watch: null },
  optimizeDeps: { noDiscovery: true, include: [] }, esbuild: { jsx: 'automatic' },
});
const load = file => server.ssrLoadModule('/src/' + file);
try {
  const i18n = (await load('i18n/index.ts')).default;
  const { useProjectStore: store } = await load('stores/projectStore.ts');
  const { useSettingsStore: settings } = await load('stores/settingsStore.ts');
  const migrateSettings = settings.persist.getOptions().migrate;
  const huayiProvider = apiKey => ({
    id: 'custom-huayi', name: '华艺 API', baseUrl: 'https://example.test/v1', model: '', apiKey, enabled: true, models: [],
  });
  const migratedManualKey = migrateSettings({ customApiProviders: [huayiProvider('manual-huayi-key')] }, 13);
  assert.equal(migratedManualKey.customApiProviders[0].apiKey, 'manual-huayi-key');
  const migratedLegacyKey = migrateSettings({
    apiKeys: { 'custom-huayi': 'legacy-huayi-key' }, customApiProviders: [huayiProvider('')],
  }, 14);
  assert.equal(migratedLegacyKey.customApiProviders[0].apiKey, 'legacy-huayi-key');
  console.log('PASS Huayi API Key survives settings migration and legacy key fallback');
  const { CANVAS_NODE_TYPES: T } = await load('features/canvas/domain/canvasNodes.ts');
  const { canvasAiGateway: gateway } = await load('features/canvas/application/canvasServices.ts');
  const { listTextModels } = await load('features/canvas/models/index.ts');
  const { askDramaAssistant } = await load('features/drama/dramaAssistantService.ts');
  const { DramaAssistant } = await load('features/drama/DramaAssistant.tsx');
  const { applyDramaSceneVideoPrompt, resolveDramaSceneVideoPrompt } = await load('features/drama/dramaStoryboardService.ts');
  const { getDramaWorkflowNodes, patchDramaWorkflow } = await load('features/drama/dramaEditorService.ts');
  const models = listTextModels([], { runninghub: true });
  const model = models[0];
  assert.ok(model);
  settings.setState({ providerEnabled: { [model.providerId]: true }, apiKeys: { [model.providerId]: 'offline' } });
  const scenes = [{ id: 'a', title: 'Shot A', prompt: 'first' }, { id: 'b', title: 'Shot B', prompt: 'second', videoPrompt: 'second' }];
  const old = { id: 'old', role: 'assistant', text: 'old reply', createdAt: new Date().toISOString() };
  const project = () => store.getState().currentProject;
  const nodes = () => getDramaWorkflowNodes(project());
  const workflow = () => nodes().input.data.dramaWorkflow;
  store.setState({ currentProjectId: 'p', currentProject: { id: 'p', edges: [], nodes: [
    { id: 'input', type: T.scriptInput, data: { scriptTitle: 'Demo', dramaWorkflow: { step: 'script', assistantMessages: [old] } } },
    { id: 'assets', type: T.subjectExtract, data: { assetsList: [{ name: 'Alice', type: 'role', desc: 'pilot', imageUrl: 'private-image' }] } },
    { id: 'episodes', type: T.scriptSegment, data: { segments: [] } },
    { id: 'shots', type: T.storyboardPrompt, data: { scenes } },
  ] }, saveCurrentProject: nodes => store.setState({ currentProject: { ...project(), nodes } }) });
  const options = { projectId: 'p', model: model.id, question: 'Adjust lighting', episode: 'Chapter 2', sceneId: 'b',
    isActive: () => store.getState().currentProjectId === 'p' };
  for (const lang of ['zh', 'en']) {
    await i18n.changeLanguage(lang);
    const render = scenes => renderToStaticMarkup(createElement(DramaAssistant, {
      ...options, initialModel: model.id, workflow: workflow(), models, scenes, onRegenerate: () => false, busy: false,
    }));
    const view = render(scenes);
    for (const name of ['assistantTitle','assistantApplyReplace','assistantApplyAppend','assistantRegenerate','assistantPlaceholder','send']) {
      const key = 'dramaStudio.' + name;
      assert.ok(i18n.exists(key) && view.includes(i18n.t(key)), key);
    }
    assert.ok(view.includes('old reply'));
    assert.ok(!render([]).includes(i18n.t('dramaStudio.assistantRegenerate')));
  }
  console.log('PASS bilingual assistant, saved messages, shot actions and empty storyboard');
  gateway.setApiKey = async () => {};
  gateway.generateText = async ({ prompt }) => {
    for (const text of ['Demo', 'Chapter 2', 'old reply', 'Alice', 'Shot B', 'Adjust lighting']) assert.ok(prompt.includes(text), text);
    assert.doesNotMatch(prompt, /private-image|Shot A/);
    patchDramaWorkflow('p', { assistantModel: model.id, stylePrompt: 'parallel edit' });
    return '  blue light  ';
  };
  await askDramaAssistant(options);
  const saved = JSON.parse(JSON.stringify(workflow()));
  assert.equal(saved.assistantModel, model.id);
  assert.equal(saved.stylePrompt, 'parallel edit');
  assert.deepEqual(saved.assistantMessages.map(m => m.text), ['old reply', 'Adjust lighting', 'blue light']);
  assert.equal(nodes().storyboard.data.scenes[1].prompt, 'second');
  applyDramaSceneVideoPrompt('p', 'b', 'blue light', 'append');
  assert.equal(resolveDramaSceneVideoPrompt(nodes().storyboard.data.scenes[1]), 'second\nblue light');
  applyDramaSceneVideoPrompt('p', 'b', 'blue light', 'replace');
  assert.equal(resolveDramaSceneVideoPrompt(nodes().storyboard.data.scenes[1]), 'blue light');
  assert.deepEqual(nodes().storyboard.data.scenes.map(s => s.prompt), ['first', 'second']);
  console.log('PASS prompt context, text-only request, retained edits, append and replace selected shot');
  const { syncDramaSegments, analyzeDramaEpisodeAssets } = await load('features/drama/dramaEditorService.ts');
  const { episodeMessages } = await load('features/drama/dramaEpisodeReport.ts');
  await i18n.changeLanguage('zh');
  const first = { id: 'e1', title: '第1集', text: 'Alice和Bob在院子里点灯。' };
  const second = { id: 'e2', title: '第2集', text: '' };
  const sync = (items, activeId, removedSegmentId) => syncDramaSegments('p', items, { title: 'Demo', model: model.id, activeId, removedSegmentId });
  sync([first], first.id);
  const analyze = () => analyzeDramaEpisodeAssets('p', { ...first, episodeId: first.id, model: model.id }, () => {}, options.isActive);
  gateway.generateText = async () => JSON.stringify({ roles: ['Alice','Bob','Bob'], scenes: ['院子'], props: ['灯'] });
  assert.deepEqual(await analyze(), { added: 3, skipped: 2, linked: 0 });
  assert.deepEqual(workflow().episodeAnalysis, [{ episodeId: first.id, role: 2, scene: 1, tool: 1, added: 3, skipped: 2, wholeScript: false }]);
  const firstReport = episodeMessages(workflow(), first.id)[0];
  assert.ok(firstReport.report);
  for (const part of ['新增 3','跳过 2','院子','灯','素材库已有','Alice','本次分析重复','Bob']) assert.ok(firstReport.text.includes(part), part);
  assert.deepEqual(await analyze(), { added: 0, skipped: 5, linked: 0 });
  assert.equal(workflow().episodeAnalysis.length, 1);
  assert.equal(workflow().episodeAnalysis[0].added, 0);
  assert.equal(nodes().assets.data.assetsList.length, 4);
  const { analyzeProjectStoryboard } = await load('features/drama/dramaEditorService.ts');
  gateway.generateText = async () => JSON.stringify({ scenes: [
    { title: '点灯', prompt: 'Alice举起灯', duration: 5, shots: ['0-5s Alice举起灯'] },
    { title: '院中', prompt: 'Bob走进院子', duration: 5, shots: ['0-5s Bob走进院子'] },
  ] });
  const storyboard = () => analyzeProjectStoryboard('p', [first.id], model.id, () => {}, options.isActive);
  await storyboard();
  const shotReport = episodeMessages(workflow(), first.id).at(-1);
  assert.ok(shotReport.report);
  assert.match(shotReport.text, /生成 2 个分镜[\s\S]*点灯[\s\S]*院中/);
  await storyboard();
  assert.match(episodeMessages(workflow(), first.id).at(-1).text, /原有 2 个分镜已存入分析历史/);
  console.log('PASS storyboard report and archived scenes');
  gateway.generateText = async () => { sync([first, second], second.id); return '迟到的回复'; };
  await askDramaAssistant({ ...options, episodeId: first.id });
  const restored = JSON.parse(JSON.stringify(workflow()));
  assert.equal(restored.activeScriptEpisodeId, second.id);
  assert.equal(episodeMessages(restored, second.id).length, 0);
  assert.ok(!restored.episodeAnalysis.some(r => r.episodeId === second.id));
  const { DramaProjectEditor } = await load('features/drama/DramaProjectEditor.tsx');
  const sidebar = () => renderToStaticMarkup(createElement(DramaProjectEditor, {
    project: project(), onOpenCanvas() {}, onCloseProject() {},
  })).split('<aside').at(-1).split('</aside>')[0];
  const empty = sidebar();
  assert.ok(empty.includes(i18n.t('dramaStudio.analysisEmpty')));
  assert.equal((empty.match(/<span>0<\/span>/g) || []).length, 6);
  assert.doesNotMatch(empty, /本次分析重复|迟到的回复|old reply/);
  const renderEpisode = episodeId => renderToStaticMarkup(createElement(DramaAssistant, {
    ...options, episodeId, initialModel: model.id, workflow: restored, models, scenes: [], busy: false,
  }));
  assert.doesNotMatch(renderEpisode(second.id), /本次分析重复|迟到的回复|old reply/);
  assert.match(renderEpisode(first.id), /本次分析重复[\s\S]*迟到的回复/);
  gateway.generateText = async ({prompt}) => { assert.doesNotMatch(prompt, /本次分析重复|迟到的回复/); return '下一集'; };
  await askDramaAssistant({ ...options, episodeId: second.id });
  sync([first, second], first.id);
  const previous = sidebar();
  assert.ok(previous.includes(i18n.t('dramaStudio.analysisComplete')));
  assert.ok(previous.includes('跳过</span><span>5</span>'));
  assert.ok(previous.includes('分镜</span><span>2</span>'));
  assert.equal(episodeMessages(workflow(), first.id).at(-1).text, '迟到的回复');
  sync([second], second.id, first.id);
  assert.equal(episodeMessages(workflow(), first.id).length, 0);
  assert.equal(workflow().episodeAnalysis.length, 0);
  assert.equal(episodeMessages(workflow(), second.id).at(-1).text, '下一集');
  assert.equal(nodes().assets.data.assetsList.length, 4);
  console.log('PASS per-episode reports, duplicates, retained library, late replies, switching, persistence and deletion');
  await i18n.changeLanguage('en');
  gateway.generateText = async () => '';
  await assert.rejects(askDramaAssistant(options), /no text/);
  patchDramaWorkflow('p', { assistantMessages: Array.from({ length: 50 }, (_, i) => ({ ...old, id: String(i) })) });
  gateway.generateText = async () => { store.setState({ currentProjectId: 'other' }); return 'late'; };
  await askDramaAssistant(options);
  assert.equal(workflow().assistantMessages.length, 50);
  assert.equal(workflow().assistantMessages.at(-1).role, 'user');
  assert.ok(!workflow().assistantMessages.some(m => m.text === 'late'));
  console.log('PASS empty reply, bounded history, switching projects during generation');
} finally {
  await server.close();
}
