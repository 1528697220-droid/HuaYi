import {
  CANVAS_NODE_TYPES,
  type CanvasEdge,
  type CanvasNode,
  type CanvasNodeType,
} from '@/features/canvas/domain/canvasNodes';
import { isDramaProjectSettingsNode } from './projectSettings';
import { collectUpstreamPayload, type UpstreamNodePayload } from './workflowData';

export interface WorkflowPlanStep {
  nodeId: string;
  nodeType: CanvasNodeType;
  label: string;
}

export interface WorkflowPlan {
  steps: WorkflowPlanStep[];
  warnings: string[];
  missingPromptCount: number;
  missingPromptNodeIds: string[];
  waitingDependencyCount: number;
}

const RUNNABLE_NODE_TYPES = new Set<CanvasNodeType>([
  CANVAS_NODE_TYPES.scriptInput,
  CANVAS_NODE_TYPES.textGen,
  CANVAS_NODE_TYPES.scriptSegment,
  CANVAS_NODE_TYPES.scriptAnalysis,
  CANVAS_NODE_TYPES.subjectExtract,
  CANVAS_NODE_TYPES.imageEdit,
  CANVAS_NODE_TYPES.storyboardGen,
  CANVAS_NODE_TYPES.videoGen,
  CANVAS_NODE_TYPES.audioGen,
  CANVAS_NODE_TYPES.exportImage,
]);

const PROMPT_OPTIONAL_NODE_TYPES = new Set<CanvasNodeType>([
  CANVAS_NODE_TYPES.scriptInput,
  CANVAS_NODE_TYPES.exportImage,
  CANVAS_NODE_TYPES.scriptSegment,
  CANVAS_NODE_TYPES.scriptAnalysis,
  CANVAS_NODE_TYPES.subjectExtract,
]);

export function buildWorkflowPlan(nodes: CanvasNode[], edges: CanvasEdge[]): WorkflowPlan {
  const nodeMap = new Map(nodes.map((node) => [node.id, node] as const));
  const indegree = new Map<string, number>();
  const outgoing = new Map<string, string[]>();
  const warnings: string[] = [];

  for (const node of nodes) {
    indegree.set(node.id, 0);
    outgoing.set(node.id, []);
  }

  for (const edge of edges) {
    if (!nodeMap.has(edge.source) || !nodeMap.has(edge.target)) {
      warnings.push(`忽略无效连线：${edge.id}`);
      continue;
    }
    outgoing.get(edge.source)?.push(edge.target);
    indegree.set(edge.target, (indegree.get(edge.target) ?? 0) + 1);
  }

  const queue = nodes
    .filter((node) => (indegree.get(node.id) ?? 0) === 0)
    .sort((left, right) => left.position.x - right.position.x || left.position.y - right.position.y)
    .map((node) => node.id);
  const orderedIds: string[] = [];

  while (queue.length > 0) {
    const nodeId = queue.shift();
    if (!nodeId) continue;
    orderedIds.push(nodeId);

    const targets = outgoing.get(nodeId) ?? [];
    for (const targetId of targets) {
      const nextIndegree = (indegree.get(targetId) ?? 0) - 1;
      indegree.set(targetId, nextIndegree);
      if (nextIndegree === 0) {
        queue.push(targetId);
      }
    }
  }

  if (orderedIds.length !== nodes.length) {
    warnings.push('工作流存在循环连线，请删除循环后再运行。');
  }

  const steps = orderedIds
    .map((nodeId) => nodeMap.get(nodeId))
    .filter((node): node is CanvasNode => Boolean(node))
    .filter((node) => !isDramaProjectSettingsNode(node))
    .filter((node) => RUNNABLE_NODE_TYPES.has(node.type as CanvasNodeType))
    .map((node) => ({
      nodeId: node.id,
      nodeType: node.type as CanvasNodeType,
      label: typeof node.data.displayName === 'string' ? node.data.displayName : node.id,
    }));

  if (steps.length === 0) {
    warnings.push('当前画布没有可运行的 AI 节点。');
  }

  const missingPromptNodeIds = steps.filter((step) => {
    if (PROMPT_OPTIONAL_NODE_TYPES.has(step.nodeType)) {
      return false;
    }
    const node = nodeMap.get(step.nodeId);
    const prompt = node?.data && 'prompt' in node.data ? node.data.prompt : '';
    if (typeof prompt === 'string' && prompt.trim().length > 0) {
      return false;
    }
    const upstreamPayload = collectUpstreamPayload(step.nodeId, nodes, edges);
    if (hasUsableUpstreamPrompt(step.nodeType, upstreamPayload)) {
      return false;
    }
    if (step.nodeType === CANVAS_NODE_TYPES.storyboardGen) {
      const frames = node?.data && 'frames' in node.data ? node.data.frames : null;
      return !Array.isArray(frames) || !frames.some((frame) => {
        return typeof frame?.description === 'string' && frame.description.trim().length > 0;
      });
    }
    return true;
  }).map((step) => step.nodeId);
  const missingPromptCount = missingPromptNodeIds.length;
  const waitingDependencyCount = nodes.filter((node) => (indegree.get(node.id) ?? 0) > 0).length;

  if (missingPromptCount > 0) {
    warnings.push(`${missingPromptCount} 个可运行节点缺少提示词。`);
  }

  return { steps, warnings, missingPromptCount, missingPromptNodeIds, waitingDependencyCount };
}

function hasUsableUpstreamPrompt(
  nodeType: CanvasNodeType,
  payload: UpstreamNodePayload
): boolean {
  if (
    nodeType === CANVAS_NODE_TYPES.textGen
    || nodeType === CANVAS_NODE_TYPES.storyboardGen
  ) {
    return payload.texts.length > 0 || payload.shotPrompts.length > 0 || payload.dialogues.length > 0;
  }
  if (nodeType === CANVAS_NODE_TYPES.imageEdit || nodeType === CANVAS_NODE_TYPES.videoGen) {
    return (
      payload.texts.length > 0
      || payload.shotPrompts.length > 0
      || payload.dialogues.length > 0
      || payload.images.length > 0
    );
  }
  if (nodeType === CANVAS_NODE_TYPES.audioGen) {
    return payload.dialogues.length > 0 || payload.texts.length > 0;
  }
  return false;
}
