import {
  CANVAS_NODE_TYPES,
  type CanvasEdge,
  type CanvasNode,
  type CanvasNodeType,
} from '@/features/canvas/domain/canvasNodes';
import {
  DEFAULT_AUDIO_MODEL_ID,
  DEFAULT_IMAGE_MODEL_ID,
  DEFAULT_TEXT_MODEL_ID,
  DEFAULT_VIDEO_MODEL_ID,
  getAudioModel,
  getImageModel,
  getModelProvider,
  getTextModel,
  getVideoModel,
} from '@/features/canvas/models';
import { getProviderApiKey, type CustomApiProvider, type ProviderApiKeys } from '@/stores/settingsStore';
import type { WorkflowPlan } from './workflowGraph';
import { collectUpstreamPayload } from './workflowData';
import { parseScriptInputOutput } from '../nodes/scriptNodeUtils';

export interface WorkflowConfigIssue {
  nodeId: string;
  nodeLabel: string;
  message: string;
  kind: 'model' | 'apiKey' | 'input';
}

export interface WorkflowConfigValidationResult {
  issues: WorkflowConfigIssue[];
  issueNodeIds: string[];
}

export function validateWorkflowConfig(input: {
  plan: WorkflowPlan;
  nodes: CanvasNode[];
  edges: CanvasEdge[];
  apiKeys: ProviderApiKeys;
  customApiProviders: CustomApiProvider[];
  providerEnabled: Record<string, boolean>;
}): WorkflowConfigValidationResult {
  const nodeMap = new Map(input.nodes.map((node) => [node.id, node] as const));
  const issues: WorkflowConfigIssue[] = [];

  for (const step of input.plan.steps) {
    const node = nodeMap.get(step.nodeId);
    if (!node) {
      continue;
    }

    const nodeData = node.data as Record<string, unknown>;
    const hasExistingImage =
      step.nodeType === CANVAS_NODE_TYPES.imageEdit
      && (hasText(nodeData.imageUrl) || hasText(nodeData.previewImageUrl));

    if (step.nodeType !== CANVAS_NODE_TYPES.exportImage && !hasExistingImage) {
      const modelInfo = resolveStepModel(step.nodeType, node, input.customApiProviders, input.providerEnabled);
      if (!modelInfo.providerId) {
        issues.push({
          nodeId: step.nodeId,
          nodeLabel: step.label,
          message: '没有找到可用模型，请先为该节点选择模型。',
          kind: 'model',
        });
        continue;
      }

      const apiKey = getProviderApiKey(
        input.apiKeys,
        input.customApiProviders,
        modelInfo.providerId
      );
      if (modelInfo.requiresApiKey && !apiKey) {
        const provider = getModelProvider(modelInfo.providerId, input.customApiProviders);
        issues.push({
          nodeId: step.nodeId,
          nodeLabel: step.label,
          message: `缺少供应商「${provider.label || provider.name}」的 API Key。`,
          kind: 'apiKey',
        });
      }
    }

    const inputIssue = validateRequiredInputs(step.nodeType, node, input.nodes, input.edges);
    if (inputIssue) {
      issues.push({
        nodeId: step.nodeId,
        nodeLabel: step.label,
        message: inputIssue,
        kind: 'input',
      });
    }
  }

  return {
    issues,
    issueNodeIds: Array.from(new Set(issues.map((issue) => issue.nodeId))),
  };
}

function hasText(value: unknown): boolean {
  return typeof value === 'string' && value.trim().length > 0;
}

function validateRequiredInputs(
  nodeType: CanvasNodeType,
  node: CanvasNode,
  nodes: CanvasNode[],
  edges: CanvasEdge[]
): string | null {
  const payload = collectUpstreamPayload(node.id, nodes, edges);
  const data = node.data as Record<string, unknown>;

  if (nodeType === CANVAS_NODE_TYPES.scriptInput) {
    const content = typeof data.content === 'string' ? data.content : '';
    const parsedContent = content ? parseScriptInputOutput(content) : null;
    const scriptText = typeof data.scriptText === 'string'
      ? data.scriptText
      : parsedContent?.scriptText ?? '';
    if (!scriptText.trim()) {
      return '剧本节点缺少剧本原文，请粘贴文本或上传剧本文件。';
    }
  }

  if (nodeType === CANVAS_NODE_TYPES.videoGen) {
    const hasManualReferenceImages = Array.isArray(data.referenceImages) && data.referenceImages.length > 0;
    const prompt = typeof data.prompt === 'string' ? data.prompt.trim() : '';
    const hasTextPrompt =
      Boolean(prompt)
      || payload.texts.length > 0
      || payload.shotPrompts.length > 0
      || payload.dialogues.length > 0;
    if (payload.images.length === 0 && !hasManualReferenceImages && !hasTextPrompt) {
      return '视频节点缺少图片或提示词，请连接上游图片/文本，或在节点里填写视频提示词。';
    }
  }

  if (nodeType === CANVAS_NODE_TYPES.audioGen) {
    const prompt = typeof data.prompt === 'string' ? data.prompt.trim() : '';
    if (!prompt && payload.dialogues.length === 0 && payload.texts.length === 0) {
      return 'AI 配音节点缺少台词，请连接剧本节点或填写配音文本。';
    }
  }

  if (nodeType === CANVAS_NODE_TYPES.exportImage) {
    if (payload.videos.length === 0 && payload.images.length === 0 && payload.audios.length === 0) {
      return '合成导出节点缺少上游素材，请连接视频、图片或音频节点。';
    }
  }

  return null;
}

function resolveStepModel(
  nodeType: CanvasNodeType,
  node: CanvasNode,
  customApiProviders: CustomApiProvider[],
  providerEnabled: Record<string, boolean>
): { providerId: string; modelId: string; requiresApiKey: boolean } {
  const nodeData = node.data as { model?: unknown };
  const modelId = typeof nodeData.model === 'string' ? nodeData.model : '';
  if (nodeType === CANVAS_NODE_TYPES.scriptInput) {
    return { providerId: 'local-script-input', modelId: 'local-script-input', requiresApiKey: false };
  }
  if (
    nodeType === CANVAS_NODE_TYPES.textGen
    || nodeType === CANVAS_NODE_TYPES.scriptSegment
    || nodeType === CANVAS_NODE_TYPES.scriptAnalysis
    || nodeType === CANVAS_NODE_TYPES.subjectExtract
  ) {
    const model = getTextModel(modelId || DEFAULT_TEXT_MODEL_ID, customApiProviders, providerEnabled);
    return {
      providerId: model.providerId,
      modelId: model.id,
      // 当前剧本分段是本地处理；剧本解析/主体提取走后端固定 Prompt。
      // 保留模型选择 UI，但运行工作流不应因前端模型 Key 缺失而误拦截。
      requiresApiKey: nodeType === CANVAS_NODE_TYPES.textGen,
    };
  }
  if (nodeType === CANVAS_NODE_TYPES.imageEdit || nodeType === CANVAS_NODE_TYPES.storyboardGen) {
    const model = getImageModel(modelId || DEFAULT_IMAGE_MODEL_ID, customApiProviders, providerEnabled);
    return { providerId: model.providerId, modelId: model.id, requiresApiKey: true };
  }
  if (nodeType === CANVAS_NODE_TYPES.videoGen) {
    const model = getVideoModel(modelId || DEFAULT_VIDEO_MODEL_ID, customApiProviders, providerEnabled);
    return { providerId: model.providerId, modelId: model.id, requiresApiKey: true };
  }
  if (nodeType === CANVAS_NODE_TYPES.audioGen) {
    const model = getAudioModel(modelId || DEFAULT_AUDIO_MODEL_ID, customApiProviders, providerEnabled);
    return { providerId: model.providerId, modelId: model.id, requiresApiKey: true };
  }
  return { providerId: '', modelId: '', requiresApiKey: false };
}

