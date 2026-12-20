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
  AgentPlan,
  AgentPlanStep,
  AgentToolName,
} from './types';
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

function buildPlannerPrompt(
  task: string,
  context: AgentCanvasContext,
  skill: AgentSkillDefinition | null
): string {
  const skillInstructions = skill
    ? `当前匹配 Skill：${skill.name}\n${skill.instructions}`
    : '当前没有匹配的专用 Skill，请根据通用画布工具规划任务。';
  return [
    '你是华艺画布的工作流规划器。',
    '请把用户任务拆解成最多 12 个可执行步骤，只能使用下列工具：',
    `${[
      'inspect_canvas',
      ...getAgentNodeToolNames(),
      'run_workflow',
      'arrange_nodes',
    ].join(', ')}。`,
    '禁止删除、覆盖、清空画布、执行代码、访问文件系统、发送到 Photoshop 或输出任何 API Key。',
    '不要把连接节点规划成独立步骤。需要连接时，只能在创建新节点的 args.sourceNodeIds 中填写当前画布里已经存在的源节点 ID；新建节点会自动连接到这些源节点。',
    '如果使用当前附件作为图片、视频或音频参考素材，请在对应创建步骤 args.attachmentIds 中填写附件 ID。',
    '普通文件附件只能作为上下文，不得作为图片、视频或音频参考素材。',
    '结果必须只返回 JSON，不要 Markdown，不要解释。格式：',
    JSON.stringify({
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
    `用户任务：${task.trim()}`,
    skillInstructions,
    `当前画布上下文：${JSON.stringify(context)}`,
    '规则：',
    '1. 需要生成内容时创建对应节点，并把具体提示词写入 args.prompt。',
    '2. 如果要让新节点引用现有节点，在 args.sourceNodeIds 中填写当前画布上下文里已经存在的节点 ID。',
    '3. 不要虚构未来节点 ID，不要引用尚未创建的节点 ID。',
    '4. 生成节点创建完成后使用 run_workflow 执行；该工具只会运行本次计划新增的节点。',
    '5. 不确定时优先生成最小可执行计划。',
  ].join('\n\n');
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

export async function planAgentTask(
  task: string,
  context: AgentCanvasContext,
  modelId?: string,
  selectedSkillId?: string
): Promise<AgentPlan> {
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
    prompt: buildPlannerPrompt(trimmedTask, context, skill),
    model: request.requestModel,
    size: '1K',
    aspectRatio: '1:1',
    extraParams,
  });

  // Keep this local reference so the planner always reads the latest settings
  // snapshot before a request; the key itself is never put into the plan.
  void settings;
  return validateAndNormalizePlan(trimmedTask, extractJsonObject(result), skill);
}

export { MAX_AGENT_STEPS };
