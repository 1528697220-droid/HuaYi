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
  const { CANVAS_NODE_TYPES: T } = await load('features/canvas/domain/canvasNodes.ts');
  const { canvasAiGateway: gateway } = await load('features/canvas/application/canvasServices.ts');
  const { listTextModels } = await load('features/canvas/models/index.ts');
  const { askDramaAssistant } = await load('features/drama/dramaAssistantService.ts');
  const { DramaAssistant } = await load('features/drama/DramaAssistant.tsx');
  const { applyDramaScenePrompt } = await load('features/drama/dramaStoryboardService.ts');
  const { getDramaWorkflowNodes, patchDramaWorkflow } = await load('features/drama/dramaEditorService.ts');
  const models = listTextModels([], { runninghub: true });
  const model = models[0];
  assert.ok(model);
  settings.setState({ providerEnabled: { [model.providerId]: true }, apiKeys: { [model.providerId]: 'offline' } });
  const scenes = [{ id: 'a', title: 'Shot A', prompt: 'first' }, { id: 'b', title: 'Shot B', prompt: 'second' }];
  const old = { id: 'old', role: 'assistant', text: 'old reply', createdAt: new Date().toISOString() };
  const project = () => store.getState().currentProject;
  const nodes = () => getDramaWorkflowNodes(project());
  const workflow = () => nodes().input.data.dramaWorkflow;
  store.setState({ currentProjectId: 'p', currentProject: { id: 'p', edges: [], nodes: [
    { id: 'input', type: T.scriptInput, data: { scriptTitle: 'Demo', dramaWorkflow: { assistantMessages: [old] } } },
    { id: 'assets', type: T.subjectExtract, data: { assetsList: [{ name: 'Alice', type: 'role', desc: 'pilot', imageUrl: 'private-image' }] } },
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
  applyDramaScenePrompt('p', 'b', 'blue light', 'append');
  assert.equal(nodes().storyboard.data.scenes[1].prompt, 'second\nblue light');
  applyDramaScenePrompt('p', 'b', 'blue light', 'replace');
  assert.deepEqual(nodes().storyboard.data.scenes.map(s => s.prompt), ['first', 'blue light']);
  console.log('PASS prompt context, text-only request, retained edits, append and replace selected shot');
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
