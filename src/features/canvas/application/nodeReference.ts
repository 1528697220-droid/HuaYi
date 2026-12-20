/**
 * 节点引用解析工具。
 * 支持在 prompt 中使用 @nodeId 或 @nodeId.field 引用其它节点的输出。
 */

import { useCanvasStore } from '@/stores/canvasStore';
import type { CanvasNode } from '@/features/canvas/domain/canvasNodes';

/**
 * 从 prompt 中提取所有 @nodeId 引用。
 * 匹配模式：@nodeId 或 @nodeId.field，例如 @abc.content、@abc.imageUrl、@abc.audioUrl。
 */
export function extractNodeReferences(prompt: string): Array<{ nodeId: string; field: string | null }> {
  const references: Array<{ nodeId: string; field: string | null }> = [];
  const regex = /@([a-zA-Z0-9_-]+)(?:\.([a-zA-Z_][a-zA-Z0-9_]*))?/g;
  let match;
  while ((match = regex.exec(prompt)) !== null) {
    references.push({
      nodeId: match[1],
      field: match[2] || null,
    });
  }
  return references;
}

/** 获取指定节点的输出字段值。 */
function getNodeFieldValue(node: CanvasNode, field: string | null): string | null {
  const data = node.data as Record<string, unknown>;

  if (field) {
    return (data[field] as string) ?? null;
  }

  const nodeType = node.type;

  if (nodeType === 'textGenNode' || nodeType === 'textAnnotationNode') {
    return (data.content as string) ?? null;
  }

  if (nodeType === 'videoGenNode') {
    return (data.videoUrl as string) ?? (data.imageUrl as string) ?? null;
  }

  if (nodeType === 'imageNode' || nodeType === 'exportImageNode') {
    return (data.imageUrl as string) ?? null;
  }

  if (nodeType === 'audioGenNode') {
    return (data.audioUrl as string) ?? null;
  }

  if (
    nodeType === 'uploadNode'
  ) {
    return (
      (data.content as string) ??
      (data.imageUrl as string) ??
      (data.videoUrl as string) ??
      (data.audioUrl as string) ??
      (data.fileUrl as string) ??
      null
    );
  }

  if (
    nodeType === 'storyboardNode' ||
    nodeType === 'storyboardGenNode' ||
    nodeType === 'groupNode'
  ) {
    return (data.content as string) ?? (data.imageUrl as string) ?? null;
  }

  return (
    (data.content as string) ??
    (data.videoUrl as string) ??
    (data.imageUrl as string) ??
    (data.audioUrl as string) ??
    null
  );
}

/**
 * 将 prompt 中的 @nodeId 引用替换为对应节点输出。
 */
export function resolveNodeReferences(
  prompt: string,
  _options: { resolveField?: boolean } = {}
): string {
  const nodes = useCanvasStore.getState().nodes;
  const nodeMap = new Map(nodes.map((node) => [node.id, node] as const));

  return prompt.replace(
    /@([a-zA-Z0-9_-]+)(?:\.([a-zA-Z_][a-zA-Z0-9_]*))?/g,
    (match, nodeId, field) => {
      const node = nodeMap.get(nodeId);
      if (!node) {
        console.warn(`[NodeReference] Node not found: ${nodeId}`);
        return match;
      }

      const value = getNodeFieldValue(node, field ?? null);
      if (value === null) {
        console.warn(`[NodeReference] No value for node ${nodeId}${field ? `.${field}` : ''}`);
        return match;
      }

      return value;
    }
  );
}
