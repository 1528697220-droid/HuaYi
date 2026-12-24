import { useCanvasStore } from '@/stores/canvasStore';
import { useProjectStore } from '@/stores/projectStore';
import { summarizeCanvasNode, type AgentAttachment, type AgentCanvasContext } from './types';

const MAX_CONTEXT_NODES = 80;

/**
 * 把当前画布整理成给规划器使用的上下文：完整节点、关键参数摘要、上下游关系与项目/画布信息。
 * 画布很大时保留选中节点和最近节点，控制请求体积。
 */
export function buildCanvasContext(attachments: AgentAttachment[]): AgentCanvasContext {
  const canvas = useCanvasStore.getState();
  const project = useProjectStore.getState().currentProject;
  const activeCanvas = project?.canvases?.find(item => item.id === project.activeCanvasId);
  const selectedIds = new Set(canvas.selectedNodeIds);
  let nodes = canvas.nodes;
  if (nodes.length > MAX_CONTEXT_NODES) {
    const selected = nodes.filter(node => selectedIds.has(node.id));
    const room = Math.max(0, MAX_CONTEXT_NODES - selected.length);
    const recent = nodes.filter(node => !selectedIds.has(node.id)).slice(-room);
    nodes = [...selected, ...recent];
  }
  const keptIds = new Set(nodes.map(node => node.id));
  const edges = canvas.edges
    .filter(edge => keptIds.has(edge.source) && keptIds.has(edge.target))
    .map(edge => ({ source: edge.source, target: edge.target }));
  const upstream = new Map<string, string[]>();
  const downstream = new Map<string, string[]>();
  for (const edge of edges) {
    downstream.set(edge.source, [...(downstream.get(edge.source) ?? []), edge.target]);
    upstream.set(edge.target, [...(upstream.get(edge.target) ?? []), edge.source]);
  }
  return {
    projectName: project?.name,
    canvasName: activeCanvas?.name,
    canvasCount: project?.canvases?.length,
    selectedNodeIds: canvas.selectedNodeIds.filter(id => keptIds.has(id)),
    nodes: nodes.map(node => ({
      ...summarizeCanvasNode(node),
      upstream: upstream.get(node.id) ?? [],
      downstream: downstream.get(node.id) ?? [],
    })),
    edges,
    attachments: attachments.map(({ id, name, type, mimeType, size, assetId }) => ({
      id, name, type, mimeType, size, assetId,
    })),
  };
}
