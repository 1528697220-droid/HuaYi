import assert from 'node:assert/strict';
import path from 'node:path';
import { createServer } from 'vite';

const storage = { getItem: () => null, setItem() {}, removeItem() {} };
Object.defineProperty(globalThis, 'localStorage', { value: storage });
globalThis.window = { localStorage: storage, sessionStorage: storage, setTimeout, clearTimeout };
globalThis.fetch = async () => { throw Error('Unexpected network request'); };
const server = await createServer({
  configFile: false, envFile: false, resolve: { alias: { '@': path.resolve('src') } },
  server: { middlewareMode: true, hmr: false, watch: null },
  optimizeDeps: { noDiscovery: true, include: [] }, esbuild: { jsx: 'automatic' },
});
const load = file => server.ssrLoadModule('/src/' + file + '.ts');
try {
  const { useCanvasStore } = await load('stores/canvasStore');
  const { useProjectStore } = await load('stores/projectStore');
  const { useSettingsStore } = await load('stores/settingsStore');
  const { canvasAiGateway } = await load('features/canvas/application/canvasServices');
  const { listTextModels } = await load('features/canvas/models/index');
  const { buildCanvasContext } = await load('features/agent/agentContext');
  const { planAgentTask } = await load('features/agent/planner');

  const nodes = [
    { id: 'script-1', type: 'scriptInputNode', position: { x: 0, y: 0 }, data: {
      displayName: '雪夜剧本', scriptTitle: '雪夜归人', scriptText: '第1集 雪夜，沈清推门。', model: 'text-model' } },
    { id: 'seg-1', type: 'scriptSegmentNode', position: { x: 300, y: 0 }, data: {
      displayName: '剧本分段', segments: [{ id: 'e1', title: '第1集', text: '雪夜' }, { id: 'e2', title: '第2集', text: '归人' }],
      segmentMode: 'smart', durationMode: 'target', targetDuration: '2 分钟', model: 'text-model' } },
    { id: 'assets-1', type: 'subjectExtractNode', position: { x: 600, y: 0 }, data: {
      displayName: '主体提取', assetsList: [{ name: '沈清', type: 'role' }, { name: '雪院', type: 'scene' }], model: 'text-model' } },
    { id: 'img-1', type: 'imageNode', position: { x: 900, y: 0 }, data: {
      displayName: '角色设定图', prompt: '沈清全身定妆照', model: 'img-model', requestAspectRatio: '9:16', size: '1K',
      imageUrl: 'file:///img.png', referenceImages: ['ref.png'] } },
    { id: 'video-1', type: 'videoGenNode', position: { x: 1200, y: 0 }, data: {
      displayName: '开场视频', prompt: '雪夜，沈清推门', model: 'vid-model', size: '720p', requestAspectRatio: '9:16',
      durationSeconds: 5, videoUrl: 'file:///v.mp4', referenceImages: ['a.png', 'b.png'], extraParams: {} } },
    { id: 'text-1', type: 'textGenNode', position: { x: 300, y: 400 }, data: {
      displayName: '宣传文案', prompt: '写一段文案', model: 'txt-model', content: '雪落无声。' } },
  ];
  const edges = [
    { id: 'e1', source: 'script-1', target: 'seg-1' },
    { id: 'e2', source: 'seg-1', target: 'assets-1' },
    { id: 'e3', source: 'assets-1', target: 'img-1' },
    { id: 'e4', source: 'img-1', target: 'video-1' },
  ];
  useCanvasStore.setState({ nodes, edges, selectedNodeIds: ['video-1'], currentViewport: { x: 0, y: 0, zoom: 1 } });
  useProjectStore.setState({
    currentProjectId: 'agent-project',
    currentProject: {
      id: 'agent-project', name: '雪夜漫剧',
      canvases: [{ id: 'c1', name: '主画布' }, { id: 'c2', name: '备用画布' }], activeCanvasId: 'c1',
      nodes: [], edges: [],
    },
  });
  const attachments = [{ id: 'att-1', name: '参考.png', type: 'image', source: 'file:///ref.png', mimeType: 'image/png', size: 12 }];
  const context = buildCanvasContext(attachments);
  assert.equal(context.projectName, '雪夜漫剧');
  assert.equal(context.canvasName, '主画布');
  assert.equal(context.canvasCount, 2);
  assert.deepEqual(context.selectedNodeIds, ['video-1']);
  assert.equal(context.nodes.length, 6);
  assert.deepEqual(context.attachments.map(item => item.id), ['att-1']);
  const byId = new Map(context.nodes.map(node => [node.id, node]));
  assert.equal(byId.get('seg-1').summary, '分段数:2 · 分段标题:第1集、第2集 · 分段方式:smart · 时长模式:target · 目标时长:2 分钟 · 模型:text-model');
  assert.equal(byId.get('assets-1').summary, '素材数:2 · 素材名:沈清、雪院 · 模型:text-model');
  assert.match(byId.get('img-1').summary, /模型:img-model · 比例:9:16 · 分辨率:1K · 参考图数:1/);
  assert.match(byId.get('video-1').summary, /模型:vid-model · 比例:9:16 · 分辨率:720p · 时长\(秒\):5 · 参考图数:2/);
  assert.equal(byId.get('video-1').hasVideo, true);
  assert.equal(byId.get('video-1').hasImage, false);
  assert.deepEqual(byId.get('video-1').upstream, ['img-1']);
  assert.deepEqual(byId.get('video-1').downstream, []);
  assert.deepEqual(byId.get('img-1').upstream, ['assets-1']);
  assert.deepEqual(byId.get('img-1').downstream, ['video-1']);
  assert.match(byId.get('text-1').summary, /模型:txt-model/);
  assert.match(byId.get('text-1').summary, /输出字数:5/);
  assert.match(byId.get('script-1').summary, /剧本标题:雪夜归人/);
  console.log('PASS canvas context: node parameters, upstream/downstream graph, selection and attachments');

  const model = listTextModels([], { runninghub: true })[0];
  assert.ok(model);
  useSettingsStore.setState({ providerEnabled: { [model.providerId]: true }, apiKeys: { [model.providerId]: 'offline' } });
  canvasAiGateway.setApiKey = async () => {};
  const conversation = {
    messages: [
      { role: 'user', content: '先做一张沈清的角色设定图' },
      { role: 'assistant', content: '已创建角色设定图节点 img-1。' },
    ],
    plan: {
      id: 'previous-plan', task: '角色设定图', createdAt: 1, steps: [{
        id: 'step-1', tool: 'create_image_node', title: '生成角色图', description: '沈清定妆照', args: {},
        status: 'completed', nodeIds: ['img-1'], error: null,
      }], createdNodeIds: ['img-1'],
    },
    previousConversations: [{
      title: '雪夜漫剧分镜', messages: [{ role: 'user', content: '上一会话讨论过冷色雪夜画风' }],
    }],
  };
  let captured = '';
  canvasAiGateway.generateText = async ({ prompt }) => {
    captured = prompt;
    return JSON.stringify({
      reply: '基于已有的沈清设定图，为她创建 5 秒开场视频节点。',
      steps: [
        { id: 'step-1', tool: 'create_video_node', title: '生成开场视频', description: '以角色设定图为参考', args: {
          prompt: '雪夜，沈清推门，固定机位。', displayName: '开场视频', sourceNodeIds: ['img-1'], durationSeconds: 5 } },
        { id: 'step-2', tool: 'run_workflow', title: '运行新增节点', description: '执行开场视频生成', args: {} },
      ],
    });
  };
  const planned = await planAgentTask('给沈清生成一个 5 秒开场视频', context, model.id, '', conversation);
  for (const item of [
    '【华艺画布的工作流逻辑】', 'create_video_node（视频生成）', 'run_workflow：运行本次计划新增的工作流节点',
    '【对话记忆（本轮会话，按时间顺序）】', '用户：先做一张沈清的角色设定图', '助手：已创建角色设定图节点 img-1。',
    '【上一轮计划：角色设定图】', '[completed] 生成角色图（create_image_node）', '已创建节点 ID：img-1',
    '【更早的历史会话摘要', '上一会话讨论过冷色雪夜画风', '项目「雪夜漫剧」', '画布「主画布」（共 2 个画布）',
    '"summary":"模型:vid-model', '"upstream":["img-1"]', 'steps 返回空数组 []', '{"reply":',
  ]) assert.ok(captured.includes(item), item);
  assert.ok(planned.plan);
  assert.equal(planned.plan.steps.length, 2);
  assert.equal(planned.plan.steps[0].tool, 'create_video_node');
  assert.deepEqual(planned.plan.steps[0].args.sourceNodeIds, ['img-1']);
  assert.match(planned.reply, /沈清设定图/);
  console.log('PASS planner receives conversation memory, previous plan and enriched canvas context');

  canvasAiGateway.generateText = async () => JSON.stringify({ reply: '当前画布有 6 个节点，开场视频已生成。', steps: [] });
  const answerOnly = await planAgentTask('现在画布上有什么？', context, model.id, '', conversation);
  assert.equal(answerOnly.plan, null);
  assert.match(answerOnly.reply, /6 个节点/);
  canvasAiGateway.generateText = async () => JSON.stringify({ reply: '', steps: [] });
  await assert.rejects(planAgentTask('没有内容的空计划', context, model.id, '', conversation), /没有生成可执行步骤/);
  canvasAiGateway.generateText = async () => JSON.stringify({ steps: [{ id: 'step-1', tool: 'delete_canvas', title: '删除', description: '', args: {} }] });
  await assert.rejects(planAgentTask('删除画布', context, model.id, '', conversation), /不允许的工具/);
  console.log('PASS Q&A without nodes, empty-plan guard and tool safety');
} finally {
  await server.close();
}
