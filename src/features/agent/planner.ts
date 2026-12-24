import { v4 as uuidv4 } from 'uuid';

import {
  DEFAULT_TEXT_MODEL_ID,
  buildProviderRuntimeExtraParams,
  getTextModel,
} from '@/features/canvas/models';
import { canvasAiGateway } from '@/features/canvas/application/canvasServices';
import { getProviderApiKey, useSettingsStore } from '@/stores/settingsStore';
import type {
  AgentCanvasContext,
  AgentConversationContext,
  AgentPlan,
  AgentPlanStep,
  AgentToolName,
} from './types';
import {
  AGENT_WORKFLOW_GUIDE,
  buildAgentToolGuide,
  buildCanvasContextPrompt,
  buildConversationPrompt,
} from './agentKnowledge';
import {
  getAgentNodeToolNames,
  isAgentNodeTool,
  normalizeAgentTool,
} from './agentNodeCatalog';
import { getAgentSkill, resolveAgentSkill, type AgentSkillDefinition } from './skills/manjuWorkflow';

const MAX_AGENT_STEPS = 12;
const ALLOWED_TOOLS = new Set<AgentToolName>([
  'inspect_canvas',
  ...getAgentNodeToolNames(),
  // Kept only so historical plans can still be restored and executed.
  'connect_nodes',
  'run_workflow',
  'arrange_nodes',
]);

function resolveAgentTextModel(modelId?: string) {
  const settings = useSettingsStore.getState();
  const model = getTextModel(
    modelId?.trim() || settings.lastSelectedModelIds?.text || DEFAULT_TEXT_MODEL_ID,
    settings.customApiProviders,
    settings.providerEnabled
  );
  const apiKey = getProviderApiKey(settings.apiKeys, settings.customApiProviders, model.providerId);
  if (!apiKey) {
    throw new Error('缺少文本模型 API Key，请先在设置中配置文本模型供应商。');
  }
  return { settings, model, apiKey };
}

export function buildPlannerPrompt(
  task: string,
  context: AgentCanvasContext,
  skill: AgentSkillDefinition | null,
  conversation?: AgentConversationContext
): string {
  const skillInstructions = skill
    ? `当前匹配 Skill：${skill.name}\n${skill.instructions}`
    : '当前没有匹配的专用 Skill，请根据通用画布工具规划任务。';
  return [
    '你是华艺画布的 AI 助手，负责理解用户的创作目标，基于真实画布状态回答咨询，并在需要时规划可执行的画布步骤。默认用简体中文，先理解上下文再行动。',
    AGENT_WORKFLOW_GUIDE,
    '可用工具（steps[].tool 只能使用下列名称）：\n' + buildAgentToolGuide(),
    '禁止删除、覆盖、清空画布、执行代码、访问文件系统、发送到 Photoshop 或输出任何 API Key。',
    '不要把连接节点规划成独立步骤。需要连接时，只能在创建新节点的 args.sourceNodeIds 中填写当前画布里已经存在的源节点 ID；新建节点会自动连接到这些源节点。',
    '如果使用当前附件作为图片、视频或音频参考素材，请在对应创建步骤 args.attachmentIds 中填写附件 ID。普通文件附件只能作为上下文，不得作为图片、视频或音频参考素材。',
    buildConversationPrompt(conversation),
    `用户当前任务：\n${task.trim()}`,
    skillInstructions,
    buildCanvasContextPrompt(context),
    '结果必须只返回一个 JSON 对象，不要 Markdown，不要解释。格式：',
    JSON.stringify({
      reply: '给用户的简短中文答复；只咨询不建节点时把答案写在这里',
      steps: [
        {
          id: 'step-1',
          tool: 'create_text_node',
          title: '生成宣传文案',
          description: '创建一个文本生成节点',
          args: { prompt: '...', displayName: '宣传文案' },
        },
      ],
    }),
    '规则：',
    '1. 需要创建或生成内容时规划创建步骤，把完整、具体可执行的提示词写入 args.prompt（或其他对应参数字段）。',
    '2. 如果用户只是询问或确认画布内容、工作流、已有节点，或让你解释、给建议、列方案，不需要新增节点：steps 返回空数组 []，把回答写入 reply；回答必须基于上下文中真实的信息，不编造节点、参数或结果。',
    '3. 连续对话：后一句可能是在修改/延续上一轮方案或补充条件。参考【对话记忆】【上一轮计划】和当前画布节点，弄清用户指代的“它/刚才/前面”是哪个节点或镜头；尽量复用已有节点 ID 作为 args.sourceNodeIds，不重复创建已存在且可复用的节点；Agent 不能修改已有节点，需要调整结果时创建新的下游节点并引用它。',
    '4. 引用现有节点时必须在画布上下文的 nodes[].id 中真实存在；不要虚构未来节点 ID，不要引用尚未创建的节点 ID。',
    '5. 生成节点创建完成后使用 run_workflow 执行；该工具只会运行本次计划新增的节点。大量图片、视频或音频生成要拆成独立步骤。',
    '6. 不确定时优先生成最小可执行计划，最多 12 步；每个创建步骤只负责一个节点。reply 默认 1 至 2 句，说明将做什么或直接回答用户。',
  ].filter(Boolean).join('\n\n');
}

function extractJsonObject(raw: string): unknown {
  const trimmed = raw.trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)\s*```/iu)?.[1]?.trim();
  const candidate = fenced || trimmed;
  try {
    return JSON.parse(candidate);
  } catch {
    const start = candidate.indexOf('{');
    const end = candidate.lastIndexOf('}');
    if (start >= 0 && end > start) {
      return JSON.parse(candidate.slice(start, end + 1));
    }
    throw new Error('Agent 返回的计划不是有效 JSON。');
  }
}

function normalizeString(value: unknown, fallback: string): string {
  return typeof value === 'string' && value.trim() ? value.trim() : fallback;
}

function normalizeArgs(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? { ...(value as Record<string, unknown>) }
    : {};
}

function validateAndNormalizePlan(
  task: string,
  raw: unknown,
  skill: AgentSkillDefinition | null
): AgentPlan {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error('Agent 计划格式错误。');
  }
  const rawSteps = (raw as { steps?: unknown }).steps;
  if (!Array.isArray(rawSteps) || rawSteps.length === 0) {
    throw new Error('Agent 没有生成可执行步骤。');
  }
  if (rawSteps.length > MAX_AGENT_STEPS) {
    throw new Error(`Agent 计划最多允许 ${MAX_AGENT_STEPS} 个步骤。`);
  }

  const steps: AgentPlanStep[] = rawSteps.map((value, index) => {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      throw new Error(`第 ${index + 1} 个 Agent 步骤格式错误。`);
    }
    const item = value as Record<string, unknown>;
    const rawTool = normalizeString(item.tool, '') as AgentToolName;
    const tool = normalizeAgentTool(rawTool);
    if (!ALLOWED_TOOLS.has(tool)) {
      throw new Error(`Agent 使用了不允许的工具：${tool || '未知工具'}。`);
    }
    if (skill?.id === 'manju-workflow' && tool === 'create_script_analysis_node') {
      throw new Error('漫剧 Skill 不允许单独创建剧本分析节点，剧本分析应由剧本分段流程完成。');
    }
    if (
      tool === 'create_storyboard_prompt_node'
      || (tool.startsWith('create_') && !isAgentNodeTool(tool))
    ) {
      throw new Error(`Agent 使用了不可直接创建的内部节点或工具：${tool}。`);
    }
    const args = normalizeArgs(item.args);
    return {
      id: normalizeString(item.id, `step-${index + 1}`),
      tool,
      title: normalizeString(item.title, `执行步骤 ${index + 1}`),
      description: normalizeString(item.description, tool),
      args,
      status: 'pending',
      nodeIds: [],
      error: null,
    };
  });

  return {
    id: `agent-plan-${uuidv4()}`,
    task: task.trim(),
    createdAt: Date.now(),
    steps,
    createdNodeIds: [],
    skillId: skill?.id,
  };
}

export interface AgentPlanResult {
  plan: AgentPlan | null;
  reply: string;
}

export async function planAgentTask(
  task: string,
  context: AgentCanvasContext,
  modelId?: string,
  selectedSkillId?: string,
  conversation?: AgentConversationContext
): Promise<AgentPlanResult> {
  const trimmedTask = task.trim();
  if (!trimmedTask) {
    throw new Error('请输入 Agent 任务。');
  }

  const skill = getAgentSkill(selectedSkillId ?? '') ?? resolveAgentSkill(trimmedTask);
  const { settings, model, apiKey } = resolveAgentTextModel(modelId);
  const request = model.resolveRequest({ referenceImageCount: 0 });
  const extraParams = buildProviderRuntimeExtraParams({
    providerId: model.providerId,
    providerApiKey: apiKey,
    requestModel: request.requestModel,
    mediaType: 'text',
    extraParams: model.defaultExtraParams,
  });

  await canvasAiGateway.setApiKey(model.providerId, apiKey);
  const result = await canvasAiGateway.generateText({
    prompt: buildPlannerPrompt(trimmedTask, context, skill, conversation),
    model: request.requestModel,
    size: '1K',
    aspectRatio: '1:1',
    extraParams,
  });

  // Keep this local reference so the planner always reads the latest settings
  // snapshot before a request; the key itself is never put into the plan.
  void settings;
  const parsed = extractJsonObject(result);
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('Agent 计划格式错误。');
  }
  const record = parsed as Record<string, unknown>;
  const reply = typeof record.reply === 'string' ? record.reply.trim().slice(0, 1000) : '';
  const rawSteps = record.steps;
  if (rawSteps == null || (Array.isArray(rawSteps) && rawSteps.length === 0)) {
    if (!reply) throw new Error('Agent 没有生成可执行步骤。');
    return { plan: null, reply };
  }
  return { plan: validateAndNormalizePlan(trimmedTask, parsed, skill), reply };
}

export { MAX_AGENT_STEPS };
