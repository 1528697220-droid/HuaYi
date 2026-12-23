import { CANVAS_NODE_TYPES, type CanvasNodeType } from '@/features/canvas/domain/canvasNodes';
import {
  getAgentNodeDefinition,
  normalizeAgentTool,
} from './agentNodeCatalog';
import {
  getNodeDefinition,
  isAgentCreatableNodeType,
  nodeHasSourceHandle,
  nodeHasTargetHandle,
} from '@/features/canvas/domain/nodeRegistry';
import { runWorkflowPreview } from '@/features/canvas/workflow/runWorkflowPreview';
import { useCanvasStore } from '@/stores/canvasStore';
import { useProjectStore } from '@/stores/projectStore';
import i18n from '@/i18n';
import { isActiveAgentScope } from './agentScope';
import { useSettingsStore } from '@/stores/settingsStore';
import type {
  AgentPlan,
  AgentAttachment,
  AgentExecutionContext,
  AgentExecutionResult,
  AgentPlanStep,
} from './types';

export interface AgentMediaModelSelections {
  image?: string;
  video?: string;
  audio?: string;
}

function numericValue(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function stringValue(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

function buildNodeData(
  step: AgentPlanStep,
  mediaModelSelections: AgentMediaModelSelections = {}
): Record<string, unknown> {
  const args = step.args;
  const outputDefaults = useSettingsStore.getState().globalMediaOutputDefaults;
  const prompt = stringValue(args.prompt) ?? step.description;
  const displayName = stringValue(args.displayName) ?? step.title;
  const data: Record<string, unknown> = { displayName, prompt };

  if (step.tool === 'create_upload_node') {
    delete data.prompt;
  } else if (step.tool === 'create_image_node') {
    data.requestAspectRatio = stringValue(args.aspectRatio) ?? stringValue(args.requestAspectRatio) ?? outputDefaults.imageAspectRatio;
    data.aspectRatio = data.requestAspectRatio;
    data.size = stringValue(args.size) ?? outputDefaults.imageResolution;
    data.model = mediaModelSelections.image ?? stringValue(args.model);
  } else if (step.tool === 'create_video_node') {
    data.requestAspectRatio = stringValue(args.aspectRatio) ?? stringValue(args.requestAspectRatio) ?? outputDefaults.videoAspectRatio;
    data.aspectRatio = data.requestAspectRatio === 'auto' ? '16:9' : data.requestAspectRatio;
    data.size = stringValue(args.size) ?? outputDefaults.videoResolution;
    data.durationSeconds = numericValue(args.durationSeconds, 5);
    data.model = mediaModelSelections.video ?? stringValue(args.model);
  } else if (step.tool === 'create_audio_node') {
    data.model = mediaModelSelections.audio ?? stringValue(args.model);
  } else if (step.tool === 'create_text_node') {
    if (args.model) data.model = String(args.model);
  } else if (step.tool === 'create_script_input_node') {
    data.scriptTitle = stringValue(args.title) ?? displayName;
    data.scriptText = stringValue(args.scriptText) ?? stringValue(args.prompt) ?? '';
    data.content = data.scriptText;
    if (args.model) data.model = String(args.model);
  } else if (step.tool === 'create_script_segment_node') {
    data.scriptText = stringValue(args.scriptText) ?? stringValue(args.prompt) ?? '';
    data.segmentMode = args.segmentMode === 'fixed' ? 'fixed' : 'smart';
    data.durationMode = args.durationMode === 'target' ? 'target' : 'smart';
    data.targetDuration = stringValue(args.targetDuration) ?? '2 分钟';
    data.fixedSegmentCount = numericValue(args.fixedSegmentCount, 8);
    if (args.model) data.model = String(args.model);
    if (mediaModelSelections.image) data.agentImageModelId = mediaModelSelections.image;
  } else if (step.tool === 'create_subject_extract_node') {
    data.scriptText = stringValue(args.scriptText) ?? stringValue(args.prompt) ?? '';
    data.assetsList = [];
    if (args.model) data.model = String(args.model);
    if (mediaModelSelections.image) data.agentImageModelId = mediaModelSelections.image;
  } else if (step.tool === 'create_storyboard_prompt_node') {
    data.scenes = [];
    if (args.model) data.model = String(args.model);
    if (mediaModelSelections.image) data.agentImageModelId = mediaModelSelections.image;
    if (mediaModelSelections.video) data.agentVideoModelId = mediaModelSelections.video;
  } else if (step.tool === 'create_storyboard_node') {
    data.gridRows = Math.max(1, Math.round(numericValue(args.gridRows, 2)));
    data.gridCols = Math.max(1, Math.round(numericValue(args.gridCols, 2)));
    data.requestAspectRatio = stringValue(args.aspectRatio) ?? outputDefaults.imageAspectRatio;
    data.aspectRatio = data.requestAspectRatio === 'auto' ? outputDefaults.imageAspectRatio : data.requestAspectRatio;
    data.size = stringValue(args.size) ?? outputDefaults.imageResolution;
    data.model = mediaModelSelections.image ?? stringValue(args.model);
  } else if (step.tool === 'create_storyboard_gen_node') {
    data.gridRows = Math.max(1, Math.round(numericValue(args.gridRows, 2)));
    data.gridCols = Math.max(1, Math.round(numericValue(args.gridCols, 2)));
    data.requestAspectRatio = stringValue(args.aspectRatio) ?? outputDefaults.imageAspectRatio;
    data.aspectRatio = data.requestAspectRatio === 'auto' ? outputDefaults.imageAspectRatio : data.requestAspectRatio;
    data.size = stringValue(args.size) ?? outputDefaults.imageResolution;
    data.model = mediaModelSelections.image ?? stringValue(args.model);
  } else if (step.tool === 'create_text_annotation_node') {
    data.content = stringValue(args.content) ?? prompt;
    delete data.prompt;
  } else if (step.tool === 'create_director_desk_node') {
    data.description = stringValue(args.description) ?? prompt;
    delete data.prompt;
  } else if (step.tool === 'create_script_analysis_node') {
    data.scriptText = stringValue(args.scriptText) ?? stringValue(args.prompt) ?? '';
    data.content = '';
    if (args.model) data.model = String(args.model);
  }

  return data;
}

function persistCanvas(): void {
  const projectStore = useProjectStore.getState();
  const project = projectStore.getCurrentProject();
  if (!project) return;
  const canvas = useCanvasStore.getState();
  projectStore.saveCurrentProject(
    canvas.nodes,
    canvas.edges,
    canvas.currentViewport,
    canvas.history,
    { immediate: true }
  );
}

function createNode(
  type: CanvasNodeType,
  data: Record<string, unknown>,
  sourceNodeIds: string[]
): string {
  const canvas = useCanvasStore.getState();
  const definition = getNodeDefinition(type);
  if (!definition || !isAgentCreatableNodeType(type)) {
    throw new Error(`Agent 不允许创建节点类型：${type}。`);
  }
  const uniqueSourceNodeIds = Array.from(new Set(sourceNodeIds));
  const missingSourceIds = uniqueSourceNodeIds.filter(
    (sourceId) => !canvas.nodes.some((node) => node.id === sourceId)
  );
  if (missingSourceIds.length > 0) {
    throw new Error(`连接源节点不存在：${missingSourceIds.join('、')}。`);
  }
  if (uniqueSourceNodeIds.some((sourceId) => {
    const sourceNode = canvas.nodes.find((node) => node.id === sourceId);
    return !sourceNode || !nodeHasSourceHandle(sourceNode.type as CanvasNodeType);
  })) {
    throw new Error('至少一个源节点不支持向外连线。');
  }
  if (uniqueSourceNodeIds.length > 0 && !nodeHasTargetHandle(type)) {
    throw new Error(`节点类型 ${type} 不支持接收上游连线。`);
  }
  const anchor = uniqueSourceNodeIds
    .map((id) => canvas.nodes.find((node) => node.id === id))
    .find(Boolean);
  const position = anchor
    ? canvas.findNodePosition(anchor.id, 420, 320)
    : {
      x: Math.max(80, ...canvas.nodes.map((node) => node.position.x + 460)),
      y: 120 + (canvas.nodes.length % 6) * 360,
    };
  const nodeId = canvas.addNode(type, position, data);
  for (const sourceId of uniqueSourceNodeIds) {
    if (sourceId !== nodeId) {
      if (!canvas.addEdge(sourceId, nodeId)) {
        throw new Error(`节点 ${nodeId} 无法连接到源节点 ${sourceId}。`);
      }
    }
  }
  persistCanvas();
  return nodeId;
}

function arrangeNodes(nodeIds: string[]): void {
  const canvas = useCanvasStore.getState();
  const ids = new Set(nodeIds);
  const selected = canvas.nodes.filter((node) => ids.has(node.id));
  if (selected.length === 0) return;
  const minX = Math.min(...selected.map((node) => node.position.x));
  const minY = Math.min(...selected.map((node) => node.position.y));
  selected.forEach((node, index) => {
    canvas.updateNodePosition(node.id, {
      x: minX + (index % 3) * 480,
      y: minY + Math.floor(index / 3) * 360,
    });
  });
  persistCanvas();
}

function createExecutionContext(
  signal?: AbortSignal,
  attachments: AgentAttachment[] = []
): AgentExecutionContext {
  return {
    signal,
    getCanvasContext: () => {
      const canvas = useCanvasStore.getState();
      return {
        selectedNodeIds: canvas.selectedNodeIds,
        nodes: canvas.nodes.map((node) => ({
          id: node.id,
          type: node.type,
          position: {
            x: Math.round(node.position.x),
            y: Math.round(node.position.y),
          },
          displayName: String((node.data as Record<string, unknown>).displayName ?? node.type),
          prompt: typeof (node.data as Record<string, unknown>).prompt === 'string'
            ? String((node.data as Record<string, unknown>).prompt)
            : undefined,
          content: typeof (node.data as Record<string, unknown>).content === 'string'
            ? String((node.data as Record<string, unknown>).content).slice(0, 600)
            : undefined,
          hasImage: Boolean((node.data as Record<string, unknown>).imageUrl),
          hasVideo: Boolean((node.data as Record<string, unknown>).videoUrl),
          hasAudio: Boolean((node.data as Record<string, unknown>).audioUrl),
        })),
        edges: canvas.edges.map((edge) => ({ source: edge.source, target: edge.target })),
        attachments: attachments.map(({ id, name, type, mimeType, size, assetId }) => ({
          id,
          name,
          type,
          mimeType,
          size,
          assetId,
        })),
      };
    },
    addNode: (type, data, sourceNodeIds = []) => createNode(type, data, sourceNodeIds),
    addEdge: (source, target) => {
      const edgeId = useCanvasStore.getState().addEdge(source, target);
      persistCanvas();
      return edgeId;
    },
    runWorkflow: async (nodeIds = []) => {
      if (nodeIds.length === 0) {
        throw new Error('当前 Agent 计划没有可运行的新节点。');
      }
      const result = await runWorkflowPreview({
        signal,
        nodeIds: nodeIds.length > 0 ? nodeIds : undefined,
      });
      if (!result.ok) {
        throw new Error(result.message || '工作流运行失败。');
      }
    },
    arrangeNodes,
  };
}

function readStringArray(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
      .map((item) => item.trim())
    : [];
}

function buildAttachmentNodeData(attachment: AgentAttachment): Record<string, unknown> {
  return {
    displayName: `Agent素材：${attachment.name}`,
    sourceFileName: attachment.name,
    mediaType: attachment.type,
    sourceMimeType: attachment.mimeType ?? null,
    sourceFileSize: attachment.size ?? null,
    fileUrl: attachment.source,
    imageUrl: attachment.type === 'image' ? attachment.source : null,
    previewImageUrl: attachment.type === 'image' ? attachment.source : null,
    videoUrl: attachment.type === 'video' ? attachment.source : null,
    audioUrl: attachment.type === 'audio' ? attachment.source : null,
    agentAttachmentId: attachment.id,
    agentAttachmentAssetId: attachment.assetId ?? null,
  };
}

function materializeAttachmentNodes(
  attachmentIds: string[],
  attachments: AgentAttachment[]
): string[] {
  const requestedIds = Array.from(new Set(attachmentIds));
  if (requestedIds.length === 0) return [];
  const attachmentMap = new Map(attachments.map((attachment) => [attachment.id, attachment]));
  const canvas = useCanvasStore.getState();
  const nodeIds: string[] = [];

  for (const attachmentId of requestedIds) {
    const attachment = attachmentMap.get(attachmentId);
    if (!attachment) {
      throw new Error(`Agent 附件不存在或已被移除：${attachmentId}。`);
    }
    if (attachment.type === 'file') {
      throw new Error(`普通文件附件不能作为媒体参考素材：${attachment.name}。`);
    }

    const existingNode = canvas.nodes.find((node) => (
      node.type === CANVAS_NODE_TYPES.upload
      && (node.data as Record<string, unknown>).agentAttachmentId === attachment.id
    ));
    if (existingNode) {
      nodeIds.push(existingNode.id);
      continue;
    }

    nodeIds.push(createNode(
      CANVAS_NODE_TYPES.upload,
      buildAttachmentNodeData(attachment),
      []
    ));
  }

  return nodeIds;
}

export async function executeAgentStep(
  step: AgentPlanStep,
  scope: AgentPlan['scope'],
  signal?: AbortSignal,
  mediaModelSelections: AgentMediaModelSelections = {},
  attachments: AgentAttachment[] = [],
  createdNodeIds: string[] = []
): Promise<AgentExecutionResult> {
  if (signal?.aborted || !isActiveAgentScope(scope)) throw new Error(i18n.t('canvas.planPaused'));
  const normalizedTool = normalizeAgentTool(step.tool);
  const normalizedStep: AgentPlanStep = { ...step, tool: normalizedTool };
  const context = createExecutionContext(signal, attachments);
  switch (normalizedTool) {
    case 'inspect_canvas':
      return { message: `当前画布有 ${context.getCanvasContext().nodes.length} 个节点。` };
    case 'create_upload_node':
    case 'create_text_node':
    case 'create_image_node':
    case 'create_video_node':
    case 'create_audio_node':
    case 'create_script_input_node':
    case 'create_script_segment_node':
    case 'create_subject_extract_node':
    case 'create_script_analysis_node':
    case 'create_director_desk_node':
    case 'create_text_annotation_node':
    case 'create_storyboard_gen_node':
    case 'create_storyboard_node': {
      const nodeDefinition = getAgentNodeDefinition(normalizedTool);
      if (!nodeDefinition) {
        throw new Error(`Agent 不允许创建节点或节点未注册：${normalizedTool}。`);
      }
      const sourceNodeIds = readStringArray(normalizedStep.args.sourceNodeIds);
      const attachmentIds = readStringArray(normalizedStep.args.attachmentIds);
      const attachmentNodeIds = normalizedTool === 'create_upload_node'
        ? []
        : materializeAttachmentNodes(attachmentIds, attachments);
      const allSourceNodeIds = Array.from(new Set([...sourceNodeIds, ...attachmentNodeIds]));
      const nodeId = context.addNode(
        nodeDefinition.nodeType,
        buildNodeData(normalizedStep, mediaModelSelections),
        allSourceNodeIds
      );
      return {
        nodeIds: [...attachmentNodeIds, nodeId],
        message: `已新增${normalizedStep.title}。`,
      };
    }
    case 'connect_nodes': {
      const source = stringValue(step.args.source);
      const target = stringValue(step.args.target);
      if (!source || !target) throw new Error('连接步骤缺少 source 或 target。');
      const canvas = useCanvasStore.getState();
      const hasSource = canvas.nodes.some((node) => node.id === source);
      const hasTarget = canvas.nodes.some((node) => node.id === target);
      if (!hasSource || !hasTarget) {
        const missing = [
          !hasSource ? `源节点 ${source}` : null,
          !hasTarget ? `目标节点 ${target}` : null,
        ].filter(Boolean).join('、');
        throw new Error(`${missing} 不存在。请重置计划后重新生成，Agent 会先创建节点再自动连接。`);
      }
      const edgeId = context.addEdge(source, target);
      if (!edgeId) throw new Error('节点无法连接，请检查节点类型和 ID。');
      return { message: '节点连接完成。' };
    }
    case 'run_workflow':
      await context.runWorkflow(
        readStringArray(normalizedStep.args.nodeIds).length > 0
          ? readStringArray(normalizedStep.args.nodeIds)
          : createdNodeIds
      );
      return { message: '本次 Agent 新增工作流运行完成。' };
    case 'arrange_nodes': {
      const nodeIds = Array.isArray(step.args.nodeIds)
        ? step.args.nodeIds.filter((id): id is string => typeof id === 'string')
        : step.nodeIds;
      context.arrangeNodes(nodeIds);
      return { message: '新增节点已自动排列。' };
    }
    default:
      throw new Error('Agent 工具未实现。');
  }
}
