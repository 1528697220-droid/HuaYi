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
  const { DRAMA_STORYBOARD_RULE_PRESETS: rules } = await load('features/drama/dramaStoryboardRule');
  const { analyzeEpisodeStoryboard: analyze } = await load('features/project/dramaAnalysis');
  const { checkVideoDurationSupport, checkVideoTiming, resolveDurationBounds } = await load('features/drama/dramaTimeline');
  const { editVideoText, missingDialogueLines: missing } = await load('features/drama/dramaDialogue');
  const { editableVideoPrompt, dramaVideoInput } = await load('features/drama/dramaStoryboardService');
  const { buildStoryboardPromptGenerationPrompt: canvas } = await load('features/canvas/nodes/storyboardPromptUtils');
  const { mergeRecoveredImagePromptPresetOverrides: images, mergeRecoveredAiWorkflowRules: upgrade } = await load('stores/settingsStore');
  const { DEFAULT_PROMPT_PRESET_GROUPS: groups } = await load('features/canvas/imagePromptPresets');
  const episode = { id: 'ep1', title: '第一集', text: '林昭：好。苏音：好。' };
  const assets = [{ type: 'role', name: '林昭', id: 'a', voiceUrl: 'test',
    variants: [{ id: 'v', title: '林昭雨衣' }] }, { type: 'role', name: '苏音', id: 'b' }];
  const row = { title: '窗边', prompt: '@林昭站在窗边。', duration: '6秒', shots: ['0-3s 抬手', '3-6s 停顿'] };
  const json = (...scenes) => JSON.stringify({ scenes });
  const run = (generate, options = {}, source = episode) => analyze(generate, source, assets, () => true, options);
  const response = json(row, { ...row, duration: '30秒', shots: ['0-12s 看向窗外', '12-30s 交谈'] });
  const parsed = await run(async prompt => {
    assert.match(prompt, /不超过30秒/);
    assert.doesNotMatch(prompt, /视频参数|时长参考|单镜时长|固定30秒/);
    assert.match(prompt, /role按剧情状态/);
    return response;
  }, { seconds: 5 });
  assert.deepEqual(parsed.map(s => s.duration), ['6秒', '30秒']);
  for (const rule of rules) {
    const sample = rule.rule.split('\n').at(-1);
    const [scene] = await run(async () => sample, { rule: rule.rule, seconds: 6 });
    assert.equal(editableVideoPrompt(scene), scene.shots.join('\n'));
    assert.equal(scene.videoPrompt, '');
  }
  console.log('OK: flexible durations, full analysis request and built-in examples');

  for (const bad of [
    { duration: '31秒', shots: ['0-31s 超时'] },
    { shots: ['0-2s 断档', '3-6s 接续'] }, { shots: ['0-4s 重叠', '3-6s 接续'] },
    { shots: ['0-5s 未覆盖'] }, { prompt: '' }, { shots: ['只有备注'] },
  ]) {
    let attempts = 0;
    await assert.rejects(run(async () => { attempts++; return json({ ...row, ...bad }); }));
    assert.equal(attempts, 2);
  }
  let calls = 0;
  await run(async prompt => {
    if (calls++) assert.match(prompt, /上一段落点.*停顿/);
    return json(row);
  }, {}, { ...episode, text: '正文。'.repeat(750) });
  assert.equal(calls, 2);
  const model = { minDurationSeconds: 4, maxDurationSeconds: 8, durationStepSeconds: 2 };
  assert.deepEqual(resolveDurationBounds(model), { min: 3, max: 8, step: 1 });
  assert.equal(checkVideoDurationSupport(row, model), null);
  assert.ok(checkVideoTiming(row, model, 4));
  assert.ok(checkVideoTiming(parsed[1], model));
  assert.ok(checkVideoDurationSupport({ ...row, duration: '5秒', shots: ['0-5s 动作'] }, model));
  assert.equal(checkVideoTiming({ ...row, duration: '6秒', shots: ['0-6s 动作'] }, model), null);
  assert.equal(checkVideoTiming({ ...row, duration: '6秒', shots: ['旧版纯文本'] }, model), null);
  const shortened = { ...row, duration: '3秒', shots: ['0-6s 动作'] };
  assert.equal(checkVideoTiming(shortened, model)?.key, 'dramaStudio.durationUnsupported');
  assert.equal(checkVideoTiming({ ...shortened, duration: '4秒' }, model)?.key, 'dramaStudio.timelineMismatch');
  console.log('OK: timing warnings, 3-second slider lower bound and submission without timeline blocking');

  const a = '@林昭说：{好。}';
  const b = '@苏音说：{好。}';
  assert.equal(missing(`${a}\n${b}`, a), `台词：${b}`);
  assert.equal(missing(`${a}\n${a}`, a), `台词：${a}`);
  assert.equal(missing(a, '@林昭旁白：{好。}'), `台词：${a}`);
  assert.equal(missing(a, '@林昭使用@林昭音色说：{好。}'), '');
  const edited = { ...row, dialogue: a, ...editVideoText(`0-6s ${b}`) };
  assert.equal(editableVideoPrompt(edited), `0-6s ${b}`);
  const scene = { ...row, shots: ['音效：雨声', '构图：留白'], videoPrompt: '镜头缓推', dialogue: a, referenceAssetIds: ['a'] };
  const preview = dramaVideoInput(scene, assets, 'text_to_video', true, '国风');
  assert.match(preview.payloadPrompt, /^国风\n镜头缓推/);
  assert.match(preview.payloadPrompt, /@林昭使用@林昭音色/);
  assert.deepEqual(preview.referenceAudios, ['test']);
  assert.equal(dramaVideoInput(scene, assets, 'text_to_video', false, '').mutedReferences, true);
  console.log('OK: speaker, voiceover, repeats, edits, legacy prompts and reference audio');

  const joint = canvas({ segments: [episode], assetSummary: '' });
  assert.equal(joint.match(/普通中文/g)?.length, 1);
  assert.doesNotMatch(joint, /总督府|5-10s/);
  assert.equal(groups.flatMap(g => g.items).length, 15);
  assert.ok(groups.flatMap(g => g.items).every(item => !item.prompt.includes('16:9')));
  const old = '角色表情动作组：同一角色展示多种短剧情绪表情和常用动作姿态，保持脸型、发型、服装一致，设计稿排版清晰，16:9 横版构图';
  const migrated = images({ 'expression-grid': { title: '自定', prompt: old }, 'asset-grid': { prompt: '保留' } });
  assert.equal(migrated['expression-grid'].title, '自定');
  assert.doesNotMatch(migrated['expression-grid'].prompt, /16:9/);
  assert.equal(migrated['asset-grid'].prompt, '保留');
  assert.deepEqual(upgrade({ roleExtract: '自定义' }), { roleExtract: '自定义' });
  const oldRole = '角色：提取有名字的人类或拟人角色，排除无名背景路人。仅在证据明确时合并别称。name保留原名，desc简述身份和重要性，prompt用中文描述稳定外貌、体型、发型和基础服装，不写剧情、表情、环境，不臆造年龄或族属。换装、受伤等临时状态放variants。';
  const newRule = upgrade({ roleExtract: oldRole }).roleExtract;
  assert.match(newRule, /不要求有姓名/);
  assert.match(newRule, /长随、掌柜/);
  assert.equal(upgrade({ roleExtract: oldRole + '自定义' }).roleExtract, oldRole + '自定义');
  const { reviewEpisodeRoles } = await load('features/drama/dramaRoleReview');
  assert.deepEqual(reviewEpisodeRoles('', [{ ...row, shots: ['0-6s 侍从说：{找掌柜。}'] }], []).map(g => g.name), ['侍从']);
  assert.deepEqual(reviewEpisodeRoles('场景1：卧室\n旁白：入夜。', [], []), []);
  assert.deepEqual(reviewEpisodeRoles('车夫：快到了。', [{ videoPrompt: '车夫回头。' }], []).map(g => [g.name, g.count]), [['车夫', 1]]);
  console.log('OK: canvas prompt deduplication, image layouts and custom settings');
} finally {
  await server.close();
}
