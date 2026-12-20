import type { CanvasNode } from '@/features/canvas/domain/canvasNodes';

export const GENERATED_NODE_GAP_X = 40;
export const GENERATED_NODE_GAP_Y = 24;
export const GENERATED_NODE_GRID_COLUMNS = 2;

export interface GeneratedGridPositionInput {
  basePosition: { x: number; y: number };
  index: number;
  nodeWidth: number;
  nodeHeight: number;
  columns?: number;
  gapX?: number;
  gapY?: number;
}

export function resolveGeneratedGridPosition({
  basePosition,
  index,
  nodeWidth,
  nodeHeight,
  columns = GENERATED_NODE_GRID_COLUMNS,
  gapX = GENERATED_NODE_GAP_X,
  gapY = GENERATED_NODE_GAP_Y,
}: GeneratedGridPositionInput): { x: number; y: number } {
  const safeColumns = Math.max(1, Math.floor(columns));
  const safeIndex = Math.max(0, Math.floor(index));
  const col = safeIndex % safeColumns;
  const row = Math.floor(safeIndex / safeColumns);

  return {
    x: basePosition.x + col * (nodeWidth + gapX),
    y: basePosition.y + row * (nodeHeight + gapY),
  };
}

export function resolveGeneratedColumnPosition({
  basePosition,
  index,
  nodeHeight,
  gapY = GENERATED_NODE_GAP_Y,
}: Pick<GeneratedGridPositionInput, 'basePosition' | 'index' | 'nodeHeight' | 'gapY'>): { x: number; y: number } {
  const safeIndex = Math.max(0, Math.floor(index));
  return {
    x: basePosition.x,
    y: basePosition.y + safeIndex * (nodeHeight + gapY),
  };
}

export function getNodeLayoutSize(
  node: CanvasNode | undefined,
  fallback: { width: number; height: number }
): { width: number; height: number } {
  if (!node) {
    return fallback;
  }

  const style = node.style as { width?: number | string; height?: number | string } | undefined;
  const styleWidth = typeof style?.width === 'number' ? style.width : Number(style?.width);
  const styleHeight = typeof style?.height === 'number' ? style.height : Number(style?.height);
  const width = node.measured?.width ?? node.width ?? styleWidth;
  const height = node.measured?.height ?? node.height ?? styleHeight;

  return {
    width: Number.isFinite(width) && width > 0 ? width : fallback.width,
    height: Number.isFinite(height) && height > 0 ? height : fallback.height,
  };
}
