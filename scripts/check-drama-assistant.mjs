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
  const { applyDramaSceneVideoPrompt, resolveDramaSceneVideoPrompt, restoreDramaSceneVideo, patchScene } = await load('features/drama/dramaStoryboardService.ts');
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
    for (const name of ['assistantTitle','assistantRewrite','assistantApplyReplace','assistantPlaceholder','send']) {
      const key = 'dramaStudio.' + name;
      assert.ok(i18n.exists(key) && view.includes(i18n.t(key)), key);
    }
    assert.ok(view.includes(i18n.t('nodeToolbar.copy')));
    assert.ok(view.includes('old reply'));
    for (const name of ['assistantApplyAppend', 'assistantRegenerate']) {
      assert.ok(!view.includes(i18n.t('dramaStudio.' + name)));
    }
    assert.ok(!render([]).includes(i18n.t('dramaStudio.assistantRewrite')));
  }
  console.log('PASS bilingual assistant, saved messages, shot actions and empty storyboard');
  gateway.setApiKey = async () => {};
  gateway.generateText = async ({ prompt }) => {
    for (const text of ['Demo', 'Chapter 2', 'old reply', 'Alice', 'Shot B', 'Adjust lighting', '视频提示词开头', '人物站位',
      '【本集分镜总览】', '#1 Shot A｜', '【本集角色核对】', '【画布与漫剧工作台逻辑】', '{"reply":"给用户的简短答复","shots":[],"memory":""}']) {
      assert.ok(prompt.includes(text), text);
    }
    assert.doesNotMatch(prompt, /private-image|【当前首帧】first/);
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
  assert.equal(nodes().storyboard.data.scenes[1].videoPromptBaseline?.prompt, 'second');
  const videoVersions = [
    { id: 'v2', videoUrl: 'new.mp4', prompt: '0-3s 新动作', createdAt: '2026-12-25T02:00:00.000Z' },
    { id: 'v1', videoUrl: 'old.mp4', prompt: '0-3s 旧动作\n3-6s 旧尾', createdAt: '2026-12-25T01:00:00.000Z' },
  ];
  patchScene('p', 'b', { duration: '6秒', videoHistory: videoVersions, videoUrl: 'new.mp4' });
  restoreDramaSceneVideo('p', 'b', videoVersions[1]);
  const restoredScene = nodes().storyboard.data.scenes[1];
  assert.equal(restoredScene.videoUrl, 'old.mp4');
  assert.equal(resolveDramaSceneVideoPrompt(restoredScene), '0-3s 旧动作\n3-6s 旧尾');
  assert.deepEqual(restoredScene.videoHistory.map(v => v.id), ['v2', 'v1']);
  assert.equal(restoredScene.videoPromptBaseline?.prompt, 'second');
  restoreDramaSceneVideo('p', 'b', { ...videoVersions[0], prompt: '' });
  assert.equal(nodes().storyboard.data.scenes[1].videoUrl, 'new.mp4');
  assert.equal(resolveDramaSceneVideoPrompt(nodes().storyboard.data.scenes[1]), '0-3s 旧动作\n3-6s 旧尾');
  console.log('PASS prompt context, text-only request, retained edits, append and replace selected shot');
  const { cleanAssistantReply, fitShotTimeline, recoverDuplicateTail, appendShots } = await load('features/drama/dramaAssistantText.ts');
  const { storyboardContext } = await load('features/project/dramaAnalysis.ts');
  const { validDramaTimeline } = await load('features/drama/dramaTimeline.ts');
  const contextRule = storyboardContext([{ name: 'Alice', type: 'role' }, { name: '书房', type: 'scene' }], { seconds: 6 }).context;
  assert.match(contextRule, /视频提示词开头/);
  assert.match(contextRule, /人物站位/);
  assert.match(contextRule, /左\/右/);
  assert.equal(cleanAssistantReply('<think>hidden</think>正文\n\n正文'), '正文');
  assert.equal(cleanAssistantReply('The user just typed "1"\n\n## 答复\n已调整'), '## 答复\n已调整');
  assert.equal(cleanAssistantReply('The user just typed "1"'), '');
  const full = ['0-3s 空镜', '3-7s 靠窗', '7-12s 闪回', '12-15s 落杯', '15-30s 起身'];
  const broken = [...full, '30-30.1s 靠窗', '30.1-30.200000000000003s 闪回', '30.200000000000003-30.300000000000004s 落杯', '30.300000000000004-30s 起身'];
  assert.equal(recoverDuplicateTail(broken,30),full.join('\n'));
  assert.equal(recoverDuplicateTail([...full,'30-31s 新镜头','31-32s 新内容'],30),'');
  assert.throws(() => fitShotTimeline(broken.join('\n'),30));
  assert.throws(() => fitShotTimeline('0-30s 主体\n0-5s 又一版',30));
  assert.throws(() => fitShotTimeline('0-10s A\n12-30s B',30));
  assert.equal(fitShotTimeline('0-2s 动作\n2-6s 对白', 30), '0-10s 动作\n10-30s 对白');
  assert.equal(appendShots(full.join('\n'),full.join('\n'),30),full.join('\n'));
  assert.ok(validDramaTimeline(appendShots(full.join('\n'),'0-3s 新镜头',30).split('\n'),30,true));
  const long = { ...old, sceneId:'b', text:'说明'.repeat(900) + '\n1. 从窗内看雪\n2. 从外景推进' };
  patchDramaWorkflow('p', { storyboardRule: '固定机位，保留原话', assistantMessages: [long] });
  patchScene('p','b',{duration:'30秒',shots:full,videoPrompt:''});
  gateway.generateText = async ({prompt}) => {
    for (const item of ['用户选定的原方案，按这一项执行：1. 从窗内看雪','固定机位，保留原话','固定总长30秒','15-30s 起身','parallel edit']) assert.ok(prompt.includes(item),item);
    return '<think>hidden</think>' + JSON.stringify({reply:'已调整开头。',shots:['0-3s 窗内看雪','3-30s Alice转身']});
  };
  await askDramaAssistant({...options,question:'1'});
  const draft = workflow().assistantMessages.at(-1);
  assert.equal(draft.text,'已调整开头。');
  assert.equal(draft.videoDraft,'0-3s 窗内看雪\n3-30s @Alice转身');
  assert.equal(draft.sceneId,'b');
  const { DramaStoryboard } = await load('features/drama/DramaStoryboard.tsx');
  const { DramaRoleReviewBar } = await load('features/drama/DramaRoleReviewBar.tsx');
  const { getRoleReviewSignature, reviewEpisodeRoles } = await load('features/drama/dramaRoleReview.ts');
  const roleReviewGaps = reviewEpisodeRoles('小林：你好。', [], []);
  assert.deepEqual(roleReviewGaps.map(gap => [gap.name, gap.existing, gap.count]), [['小林', false, 0]]);
  const roleReviewSignature = getRoleReviewSignature(roleReviewGaps);
  const renderRoleReview = dismissedSignature => renderToStaticMarkup(createElement(DramaRoleReviewBar, {
    episode: { id: 'role-episode', title: '角色核对', text: '小林：你好。' }, scenes: [], assets: [], busy: false,
    dismissedSignature, onRepair: () => {}, onDismiss: () => {},
  }));
  assert.ok(renderRoleReview().includes(i18n.t('common.cancel')));
  assert.equal(renderRoleReview(roleReviewSignature), '');
  assert.notEqual(getRoleReviewSignature(reviewEpisodeRoles('小林：你好。', [{ prompt: '小林说：你好。' }], [])), roleReviewSignature);
  console.log('PASS dismissible role review persists by episode and reappears when its content changes');
  const renderShot = shots => renderToStaticMarkup(createElement(DramaStoryboard, {
    projectId:'p', models:[], initialModel:'', imageModels:[], videoModels:[], assets:[],
    presetSettings:{items:[]}, storyboardImageModel:'', scenes:[{...scenes[1], duration:'30秒', shots}],
  }));
  for (const language of ['en','zh']) {
    await i18n.changeLanguage(language);
    const label = i18n.t('dramaStudio.removeDuplicateTail');
    assert.ok(renderShot(broken).includes(label));
    assert.ok(!renderShot(full).includes(label));
    const renderVideoBaseline = shots => renderToStaticMarkup(createElement(DramaStoryboard, {
      projectId: 'p', models: [], initialModel: '', imageModels: [], videoModels: [], assets: [],
      presetSettings: { items: [] }, storyboardImageModel: '',
      scenes: [{ ...scenes[1], duration: '30秒', prompt: 'first', promptBaseline: { prompt: 'first', createdAt: 'x' },
        videoPromptBaseline: { prompt: '0-30s 分析稿', createdAt: 'x' }, shots }],
    }));
    assert.ok(renderVideoBaseline(['0-30s 改过的镜头']).includes(i18n.t('dramaStudio.restoreAnalysisPrompt')));
    assert.ok(!renderVideoBaseline(['0-30s 分析稿']).includes(i18n.t('dramaStudio.restoreAnalysisPrompt')));
    const markup = renderToStaticMarkup(createElement(DramaAssistant, {
      ...options, initialModel:model.id, workflow:workflow(), models, scenes:[scenes[1]], busy:false,
    }));
    assert.ok(markup.includes(i18n.t('dramaStudio.previewDraft')));
    assert.ok(markup.includes(i18n.t('dramaStudio.assistantApplyReplace')));
    assert.doesNotMatch(markup, /<think>|&lt;think&gt;/);
  }
  assert.throws(()=>applyDramaSceneVideoPrompt('p','b',draft.videoDraft,'replace','stale'));
  assert.throws(()=>applyDramaSceneVideoPrompt('p','b',broken.join('\n'),'replace',full.join('\n')));
  assert.deepEqual(nodes().storyboard.data.scenes[1].shots,full);
  applyDramaSceneVideoPrompt('p','b',draft.videoDraft,'replace',full.join('\n'));
  assert.equal(resolveDramaSceneVideoPrompt(nodes().storyboard.data.scenes[1]), draft.videoDraft);
  patchScene('p','b',{shots:['0-30s @Alice说：{保留。}']});
  gateway.generateText = async () => JSON.stringify({reply:'改完了',shots:['0-30s @Alice转身']});
  await assert.rejects(askDramaAssistant(options),/台词|dialogue/);
  patchDramaWorkflow('p',{storyboardRule:undefined,assistantMessages:saved.assistantMessages});
  console.log('PASS option selection, project rule, isolated draft, duplicate tail, timing, dialogue and concurrent edit protection');
  patchDramaWorkflow('p', { assistantMemories: [], assistantMessages: [], assistantModel: model.id });
  let capturedPrompt = '';
  gateway.generateText = async ({ prompt }) => {
    capturedPrompt = prompt;
    return JSON.stringify({ reply: '已记住画风偏好。', shots: [], memory: '画风：冷色调雪夜；按剧情自然分镜，不强行套固定秒数，仅遵循用户明确的时长要求。' });
  };
  await askDramaAssistant({ ...options, episodeId: 'ep-memory', sceneId: 'a', question: '我喜欢冷色调雪夜，每镜不超过6秒' });
  assert.equal(workflow().assistantMemories.length, 1);
  assert.equal(workflow().assistantMemories[0].episodeId, 'ep-memory');
  assert.match(workflow().assistantMemories[0].summary, /冷色调雪夜/);
  assert.match(capturedPrompt, /【本集素材】\n- Alice（角色；已生成图片）：pilot/);
  assert.match(capturedPrompt, /#1 Shot A｜.*当前目标分镜/);
  assert.match(capturedPrompt, /#2 Shot B｜/);
  gateway.generateText = async ({ prompt }) => {
    capturedPrompt = prompt;
    return JSON.stringify({ reply: '记得，冷色调雪夜。', shots: [] });
  };
  await askDramaAssistant({ ...options, episodeId: 'ep-memory', sceneId: 'b', question: '还记得我的画风偏好吗？' });
  assert.match(capturedPrompt, /【已记住的本集约定与偏好】\n画风：冷色调雪夜/);
  assert.match(capturedPrompt, /用户（#1 Shot A）：我喜欢冷色调雪夜/);
  assert.match(capturedPrompt, /助手（#1 Shot A）：已记住画风偏好。/);
  assert.equal(workflow().assistantMemories.length, 1);
  assert.equal(workflow().assistantMemories[0].summary.includes('记得，冷色调雪夜'), false);
  patchDramaWorkflow('p', { assistantMessages: Array.from({ length: 8 }, (_, i) => ({
    id: 'memory-' + i, episodeId: 'ep-memory', role: i % 2 ? 'assistant' : 'user', text: '跨轮对话标记' + i, createdAt: new Date().toISOString(),
  })) });
  gateway.generateText = async ({ prompt }) => { capturedPrompt = prompt; return JSON.stringify({ reply: '记得。', shots: [] }); };
  await askDramaAssistant({ ...options, episodeId: 'ep-memory', sceneId: 'b', question: '最早聊了什么？' });
  assert.match(capturedPrompt, /跨轮对话标记0/);
  assert.match(capturedPrompt, /跨轮对话标记7/);
  patchDramaWorkflow('p', { assistantMemories: [], assistantMessages: [] });
  console.log('PASS cross-scene conversation memory, durable per-episode memory and full episode context');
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
  const analyzedScene = nodes().storyboard.data.scenes.find(scene => scene.title === '点灯');
  assert.ok(analyzedScene?.videoPromptBaseline?.prompt);
  assert.equal(analyzedScene.videoPromptBaseline.prompt, analyzedScene.shots.join('\n'));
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
  patchDramaWorkflow('p', { assistantMessages: Array.from({ length: 120 }, (_, i) => ({ ...old, id: String(i) })) });
  gateway.generateText = async () => { store.setState({ currentProjectId: 'other' }); return 'late'; };
  await askDramaAssistant(options);
  assert.equal(workflow().assistantMessages.length, 120);
  assert.equal(workflow().assistantMessages.at(-1).role, 'user');
  assert.ok(!workflow().assistantMessages.some(m => m.text === 'late'));
  console.log('PASS empty reply, bounded history, switching projects during generation');
} finally {
  await server.close();
}
