import { create } from 'zustand';
import {
  Connection,
  EdgeChange,
  NodeChange,
  type Viewport,
  addEdge,
  applyEdgeChanges,
  applyNodeChanges,
} from '@xyflow/react';

import {
  AUTO_REQUEST_ASPECT_RATIO,
  CANVAS_NODE_TYPES,
  DEFAULT_ASPECT_RATIO,
  DEFAULT_NODE_WIDTH,
  EXPORT_RESULT_NODE_MIN_HEIGHT,
  EXPORT_RESULT_NODE_MIN_WIDTH,
  type ActiveToolDialog,
  type CanvasEdge,
  type CanvasNode,
  type CanvasNodeData,
  type CanvasNodeType,
  type ExportImageNodeResultKind,
  type NodeToolType,
  type StoryboardExportOptions,
  type StoryboardFrameItem,
  isStoryboardSplitNode,
} from '@/features/canvas/domain/canvasNodes';
import {
  nodeHasSourceHandle,
  nodeHasTargetHandle,
} from '@/features/canvas/domain/nodeRegistry';
import { EXPORT_RESULT_DISPLAY_NAME } from '@/features/canvas/domain/nodeDisplay';
import { nodeCatalog } from '@/features/canvas/application/nodeCatalog';
import { canvasNodeFactory } from '@/features/canvas/application/canvasServices';
import { finishImageGeneration } from '@/features/canvas/application/imageGenerationState';
import {
  MEDIA_CARD_DEFAULT_WIDTH,
  resolveImageEditCardSize,
  resolveMediaCardDisplaySize,
} from '@/features/canvas/application/imageNodeSizing';
import { GENERATED_NODE_GAP_X } from '@/features/canvas/application/generatedNodeLayout';
import { useSettingsStore, type LastSelectedModelMediaType } from '@/stores/settingsStore';

export type {
  ActiveToolDialog,
  CanvasEdge,
  CanvasNode,
  CanvasNodeData,
  CanvasNodeType,
  NodeToolType,
  StoryboardFrameItem,
};

export interface CanvasHistorySnapshot {
  nodes: CanvasNode[];
  edges: CanvasEdge[];
}

export interface CanvasHistoryState {
  past: CanvasHistorySnapshot[];
  future: CanvasHistorySnapshot[];
}

const MAX_HISTORY_STEPS = 50;
const IMAGE_NODE_VISUAL_MIN_EDGE = 96;
const GROUP_AUTO_RIGHT_PADDING = 28;
const GROUP_AUTO_BOTTOM_PADDING = 28;
const GROUP_AUTO_MIN_HEIGHT = 140;
const NODE_COLLISION_MARGIN = 18;
const FREE_POSITION_MAX_RING = 12;
const STORYBOARD_SPLIT_DEFAULT_WIDTH = 560;
const STORYBOARD_SPLIT_DEFAULT_HEIGHT = 360;

function resolveNodeModelMediaType(type: CanvasNodeType): LastSelectedModelMediaType | null {
  switch (type) {
    case CANVAS_NODE_TYPES.imageEdit:
    case CANVAS_NODE_TYPES.storyboardGen:
      return 'image';
    case CANVAS_NODE_TYPES.videoGen:
      return 'video';
    case CANVAS_NODE_TYPES.audioGen:
      return 'audio';
    case CANVAS_NODE_TYPES.textGen:
    case CANVAS_NODE_TYPES.scriptInput:
    case CANVAS_NODE_TYPES.scriptSegment:
    case CANVAS_NODE_TYPES.storyboardPrompt:
    case CANVAS_NODE_TYPES.scriptAnalysis:
    case CANVAS_NODE_TYPES.subjectExtract:
      return 'text';
    default:
      return null;
  }
}

function rememberLastSelectedModelsFromPatch(
  type: CanvasNodeType,
  data: Partial<CanvasNodeData>,
  previous?: Partial<CanvasNodeData>
): void {
  const settings = useSettingsStore.getState();
  const directModel = (data as { model?: unknown }).model;
  const mediaType = resolveNodeModelMediaType(type);
  const previousModel = (previous as { model?: unknown } | undefined)?.model;
  // 只有真正换过模型才算「上一次选择」；项目加载时把原值重新写一遍不算，
  // 否则会把用户刚在弹窗/别处选的模型覆盖回项目旧值。
  if (mediaType && typeof directModel === 'string' && directModel.trim() && directModel !== previousModel) {
    settings.setLastSelectedModelId(mediaType, directModel);
  }

  const groupModel = (data as { imageGroupSettings?: { model?: unknown } }).imageGroupSettings?.model;
  const previousGroupModel = (previous as { imageGroupSettings?: { model?: unknown } } | undefined)
    ?.imageGroupSettings?.model;
  if (typeof groupModel === 'string' && groupModel.trim() && groupModel !== previousGroupModel) {
    settings.setLastSelectedModelId('image', groupModel);
  }

  const assetGroupSettings = (data as {
    assetGroupSettings?: Partial<Record<string, { model?: unknown }>>;
  }).assetGroupSettings;
  if (assetGroupSettings) {
    const previousAssetGroupSettings = (previous as {
      assetGroupSettings?: Partial<Record<string, { model?: unknown }>>;
    } | undefined)?.assetGroupSettings;
    Object.entries(assetGroupSettings).forEach(([key, settingsPatch]) => {
      const assetModel = settingsPatch?.model;
      if (typeof assetModel === 'string' && assetModel.trim()
        && assetModel !== previousAssetGroupSettings?.[key]?.model) {
        settings.setLastSelectedModelId('image', assetModel);
      }
    });
  }
}

interface CanvasState {
  nodes: CanvasNode[];
  edges: CanvasEdge[];
  selectedNodeId: string | null;
  selectedNodeIds: string[];
  activeToolDialog: ActiveToolDialog | null;
  history: CanvasHistoryState;
  dragHistorySnapshot: CanvasHistorySnapshot | null;
  currentViewport: Viewport;
  canvasViewportSize: { width: number; height: number };
  imageViewer: {
    isOpen: boolean;
    currentImageUrl: string | null;
    imageList: string[];
    currentIndex: number;
  };
  panoramaViewer: {
    isOpen: boolean;
    currentImageUrl: string | null;
    imageList: string[];
    currentIndex: number;
  };

  onNodesChange: (changes: NodeChange<CanvasNode>[]) => void;
  onEdgesChange: (changes: EdgeChange<CanvasEdge>[]) => void;
  onConnect: (connection: Connection) => void;

  setCanvasData: (nodes: CanvasNode[], edges: CanvasEdge[], history?: CanvasHistoryState) => void;
  appendFragment: (nodes: CanvasNode[], edges?: CanvasEdge[], selectRoots?: boolean) => void;
  updateNodes: (
    updater: (nodes: CanvasNode[]) => CanvasNode[],
    options?: {
      recordHistory?: boolean;
      selectedNodeId?: string | null;
      clearActiveToolDialog?: boolean;
    }
  ) => void;
  addNode: (
    type: CanvasNodeType,
    position: { x: number; y: number },
    data?: Partial<CanvasNodeData>,
    initialSize?: { width: number; height: number }
  ) => string;
  addEdge: (source: string, target: string) => string | null;
  findNodePosition: (sourceNodeId: string, newNodeWidth: number, newNodeHeight: number) => { x: number; y: number };
  addDerivedUploadNode: (
    sourceNodeId: string,
    imageUrl: string,
    aspectRatio: string,
    previewImageUrl?: string
  ) => string | null;
  addDerivedExportNode: (
    sourceNodeId: string,
    imageUrl: string,
    aspectRatio: string,
    previewImageUrl?: string,
    options?: {
      defaultTitle?: string;
      resultKind?: ExportImageNodeResultKind;
      aspectRatioStrategy?: 'provided' | 'derivedFromSource';
      sizeStrategy?: 'generated' | 'autoMinEdge' | 'matchSource';
      matchSourceNodeSize?: boolean;
    }
  ) => string | null;
  addStoryboardSplitNode: (
    sourceNodeId: string,
    rows: number,
    cols: number,
    frames: StoryboardFrameItem[],
    frameAspectRatio?: string
  ) => string | null;

  updateNodeData: (
    nodeId: string,
    data: Partial<CanvasNodeData>,
    options?: { recordHistory?: boolean; completedGeneration?: boolean }
  ) => void;
  updateNodePosition: (nodeId: string, position: { x: number; y: number }) => void;
  updateStoryboardFrame: (
    nodeId: string,
    frameId: string,
    data: Partial<StoryboardFrameItem>
  ) => void;
  reorderStoryboardFrame: (
    nodeId: string,
    draggedFrameId: string,
    targetFrameId: string
  ) => void;

  deleteNode: (nodeId: string) => void;
  deleteNodes: (nodeIds: string[]) => void;
  groupNodes: (nodeIds: string[]) => string | null;
  ungroupNode: (groupNodeId: string) => boolean;
  deleteEdge: (edgeId: string) => void;
  setSelectedNode: (nodeId: string | null) => void;
  setSelectedNodes: (nodeIds: string[]) => void;

  openToolDialog: (dialog: ActiveToolDialog) => void;
  closeToolDialog: () => void;
  setViewportState: (viewport: Viewport) => void;
  setCanvasViewportSize: (size: { width: number; height: number }) => void;
  openImageViewer: (imageUrl: string, imageList?: string[]) => void;
  closeImageViewer: () => void;
  navigateImageViewer: (direction: 'prev' | 'next') => void;
  openPanoramaViewer: (imageUrl: string, imageList?: string[]) => void;
  closePanoramaViewer: () => void;
  navigatePanoramaViewer: (direction: 'prev' | 'next') => void;

  undo: () => boolean;
  redo: () => boolean;

  clearCanvas: () => void;
}

function normalizeHandleId(value: unknown): string | undefined {
  if (typeof value !== 'string') {
    return undefined;
  }
  const trimmed = value.trim();
  if (!trimmed || trimmed === 'null' || trimmed === 'undefined') {
    return undefined;
  }
  return trimmed;
}

function normalizeEdgesWithNodes(rawEdges: CanvasEdge[], nodes: CanvasNode[]): CanvasEdge[] {
  const nodeMap = new Map(nodes.map((node) => [node.id, node] as const));

  return rawEdges
    .filter((edge) => {
      const sourceNode = nodeMap.get(edge.source);
      const targetNode = nodeMap.get(edge.target);
      if (!sourceNode || !targetNode) {
        return false;
      }
      return nodeHasSourceHandle(sourceNode.type) && nodeHasTargetHandle(targetNode.type);
    })
    .map((edge) => ({
      ...edge,
      type: edge.type ?? 'disconnectableEdge',
      sourceHandle:
        normalizeHandleId((edge as CanvasEdge & { sourceHandle?: unknown }).sourceHandle) ?? 'source',
      targetHandle:
        normalizeHandleId((edge as CanvasEdge & { targetHandle?: unknown }).targetHandle) ?? 'target',
    }));
}

function normalizeNodes(rawNodes: CanvasNode[]): CanvasNode[] {
  return rawNodes
    .map((node) => {
      if (!Object.values(CANVAS_NODE_TYPES).includes(node.type as CanvasNodeType)) {
        return null;
      }

      const definition = nodeCatalog.getDefinition(node.type as CanvasNodeType);
      const mergedData = {
        ...definition.createDefaultData(),
        ...(node.data as Partial<CanvasNodeData>),
      } as CanvasNodeData;

      if (node.type === CANVAS_NODE_TYPES.storyboardSplit) {
        const frames = (mergedData as { frames?: StoryboardFrameItem[] }).frames ?? [];
        const firstFrameAspectRatio = frames.find((frame) => typeof frame.aspectRatio === 'string')
          ?.aspectRatio;
        const normalizedFrameAspectRatio =
          (typeof (mergedData as { frameAspectRatio?: unknown }).frameAspectRatio === 'string'
            ? (mergedData as { frameAspectRatio?: string }).frameAspectRatio
            : null) ??
          firstFrameAspectRatio ??
          DEFAULT_ASPECT_RATIO;

        (mergedData as { frameAspectRatio: string }).frameAspectRatio = normalizedFrameAspectRatio;
        (mergedData as { frames: StoryboardFrameItem[] }).frames = frames.map((frame, index) => ({
          id: frame.id,
          imageUrl: frame.imageUrl ?? null,
          previewImageUrl: frame.previewImageUrl ?? null,
          aspectRatio:
            typeof frame.aspectRatio === 'string'
              ? frame.aspectRatio
              : normalizedFrameAspectRatio,
          note: frame.note ?? '',
          order: Number.isFinite(frame.order) ? frame.order : index,
        }));

        const rawExportOptions = (mergedData as { exportOptions?: Partial<StoryboardExportOptions> })
          .exportOptions;
        const rawFontSize = Number.isFinite(rawExportOptions?.fontSize)
          ? Number(rawExportOptions?.fontSize)
          : createDefaultStoryboardExportOptions().fontSize;
        const normalizedFontSize = rawFontSize > 20
          ? Math.round(rawFontSize / 6)
          : rawFontSize;
        (mergedData as { exportOptions: StoryboardExportOptions }).exportOptions = {
          ...createDefaultStoryboardExportOptions(),
          ...(rawExportOptions ?? {}),
          fontSize: Math.max(1, Math.min(20, Math.round(normalizedFontSize))),
        };
      }

      if ('aspectRatio' in mergedData && !mergedData.aspectRatio) {
        mergedData.aspectRatio = DEFAULT_ASPECT_RATIO;
      }

      // Keep short-lived "submitting" state before a backend job id is returned.
      // Group child layout updates also pass through normalizeNodes; clearing here
      // immediately would make grouped cards look like the Generate click did
      // nothing, and the later job id would be stored while isGenerating=false.
      if ('isGenerating' in mergedData && mergedData.isGenerating) {
        const generationJobId =
          typeof (mergedData as { generationJobId?: unknown }).generationJobId === 'string'
            ? (mergedData as { generationJobId?: string }).generationJobId?.trim() ?? ''
            : '';
        const generationStartedAt =
          typeof (mergedData as { generationStartedAt?: unknown }).generationStartedAt === 'number'
            ? (mergedData as { generationStartedAt?: number }).generationStartedAt ?? 0
            : 0;
        const isRecentSubmittingState =
          generationStartedAt > 0 && Date.now() - generationStartedAt < 10 * 60 * 1000;
        if (!generationJobId && !isRecentSubmittingState) {
          mergedData.isGenerating = false;
          if ('generationStartedAt' in mergedData) {
            mergedData.generationStartedAt = null;
          }
        }
      }

      return {
        ...node,
        type: node.type as CanvasNodeType,
        data: mergedData,
      };
    })
    .filter((node): node is CanvasNode => Boolean(node));
}

function normalizeHistory(history?: CanvasHistoryState): CanvasHistoryState {
  if (!history) {
    return { past: [], future: [] };
  }

  const normalizeSnapshot = (snapshot: CanvasHistorySnapshot): CanvasHistorySnapshot => {
    const normalizedNodes = normalizeNodes(snapshot.nodes);
    return {
      nodes: normalizedNodes,
      edges: normalizeEdgesWithNodes(snapshot.edges, normalizedNodes),
    };
  };

  return {
    past: history.past.slice(-MAX_HISTORY_STEPS).map(normalizeSnapshot),
    future: history.future.slice(-MAX_HISTORY_STEPS).map(normalizeSnapshot),
  };
}

function cloneSnapshotValue<T>(value: T): T {
  if (typeof structuredClone === 'function') {
    return structuredClone(value);
  }
  return JSON.parse(JSON.stringify(value)) as T;
}

function createSnapshot(nodes: CanvasNode[], edges: CanvasEdge[]): CanvasHistorySnapshot {
  return {
    nodes: cloneSnapshotValue(nodes),
    edges: cloneSnapshotValue(edges),
  };
}

function collectNodeIdsWithDescendants(nodes: CanvasNode[], seedIds: string[]): Set<string> {
  const deleteSet = new Set(seedIds);
  let changed = true;

  while (changed) {
    changed = false;
    for (const node of nodes) {
      if (!node.parentId || deleteSet.has(node.id)) {
        continue;
      }
      if (deleteSet.has(node.parentId)) {
        deleteSet.add(node.id);
        changed = true;
      }
    }
  }

  return deleteSet;
}

function getNodeSize(node: CanvasNode): { width: number; height: number } {
  return {
    width:
      typeof node.measured?.width === 'number'
        ? node.measured.width
        : typeof node.width === 'number'
          ? node.width
          : DEFAULT_NODE_WIDTH,
    height:
      typeof node.measured?.height === 'number'
        ? node.measured.height
        : typeof node.height === 'number'
          ? node.height
          : 200,
  };
}

function getNodeStyleSize(node: CanvasNode): { width?: number; height?: number } {
  return {
    width: typeof node.style?.width === 'number' ? node.style.width : undefined,
    height: typeof node.style?.height === 'number' ? node.style.height : undefined,
  };
}

function getNodeCollisionSize(node: CanvasNode): { width: number; height: number } {
  const styleSize = getNodeStyleSize(node);
  const width = node.measured?.width ?? node.width ?? styleSize.width ?? DEFAULT_NODE_WIDTH;
  const height = node.measured?.height ?? node.height ?? styleSize.height ?? 200;

  return {
    width: Number.isFinite(width) && width > 0 ? width : DEFAULT_NODE_WIDTH,
    height: Number.isFinite(height) && height > 0 ? height : 200,
  };
}

function rectCollidesWithNodes(
  rect: { x: number; y: number; width: number; height: number },
  nodes: CanvasNode[],
  ignoreNodeIds: Set<string> = new Set()
): boolean {
  return nodes.some((node) => {
    if (ignoreNodeIds.has(node.id) || node.hidden) {
      return false;
    }

    const size = getNodeCollisionSize(node);
    return (
      rect.x < node.position.x + size.width + NODE_COLLISION_MARGIN &&
      rect.x + rect.width + NODE_COLLISION_MARGIN > node.position.x &&
      rect.y < node.position.y + size.height + NODE_COLLISION_MARGIN &&
      rect.y + rect.height + NODE_COLLISION_MARGIN > node.position.y
    );
  });
}

function resolveVisibleBounds(state: CanvasState): {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
} | null {
  const zoom = Math.max(0.01, state.currentViewport.zoom || 1);
  const viewportWidth = state.canvasViewportSize.width;
  const viewportHeight = state.canvasViewportSize.height;
  if (viewportWidth <= 0 || viewportHeight <= 0) {
    return null;
  }

  return {
    minX: -state.currentViewport.x / zoom,
    minY: -state.currentViewport.y / zoom,
    maxX: -state.currentViewport.x / zoom + viewportWidth / zoom,
    maxY: -state.currentViewport.y / zoom + viewportHeight / zoom,
  };
}

function resolveFreeNodePosition(
  state: CanvasState,
  requestedPosition: { x: number; y: number },
  size: { width: number; height: number },
  ignoreNodeIds: Set<string> = new Set()
): { x: number; y: number } {
  const nodes = state.nodes;
  const visibleBounds = resolveVisibleBounds(state);
  const overflowsVisibleBounds = (x: number, y: number): number => {
    if (!visibleBounds) {
      return 0;
    }
    const overLeft = Math.max(0, visibleBounds.minX - x);
    const overTop = Math.max(0, visibleBounds.minY - y);
    const overRight = Math.max(0, x + size.width - visibleBounds.maxX);
    const overBottom = Math.max(0, y + size.height - visibleBounds.maxY);
    return overLeft + overTop + overRight + overBottom;
  };

  const baseRect = {
    x: requestedPosition.x,
    y: requestedPosition.y,
    width: size.width,
    height: size.height,
  };
  if (!rectCollidesWithNodes(baseRect, nodes, ignoreNodeIds)) {
    return requestedPosition;
  }

  const stepX = Math.max(size.width + GENERATED_NODE_GAP_X, 160);
  const stepY = Math.max(size.height + GENERATED_NODE_GAP_X, 120);
  let bestInView: { x: number; y: number; score: number } | null = null;
  let bestOutOfView: { x: number; y: number; score: number } | null = null;

  const evaluate = (x: number, y: number) => {
    if (rectCollidesWithNodes({ x, y, width: size.width, height: size.height }, nodes, ignoreNodeIds)) {
      return;
    }
    const distance = Math.hypot(x - requestedPosition.x, y - requestedPosition.y);
    const overflow = overflowsVisibleBounds(x, y);
    const score = distance + overflow * 1000;
    const candidate = { x, y, score };
    if (overflow === 0) {
      if (!bestInView || score < bestInView.score) {
        bestInView = candidate;
      }
    } else if (!bestOutOfView || score < bestOutOfView.score) {
      bestOutOfView = candidate;
    }
  };

  const immediateOffsets = [
    { x: stepX, y: 0 },
    { x: 0, y: stepY },
    { x: -stepX, y: 0 },
    { x: 0, y: -stepY },
    { x: stepX, y: stepY },
    { x: stepX, y: -stepY },
  ];
  immediateOffsets.forEach((offset) => {
    evaluate(requestedPosition.x + offset.x, requestedPosition.y + offset.y);
  });

  for (let ring = 1; ring <= FREE_POSITION_MAX_RING; ring += 1) {
    for (let dx = -ring; dx <= ring; dx += 1) {
      evaluate(requestedPosition.x + dx * stepX, requestedPosition.y - ring * stepY);
      evaluate(requestedPosition.x + dx * stepX, requestedPosition.y + ring * stepY);
    }
    for (let dy = -ring + 1; dy <= ring - 1; dy += 1) {
      evaluate(requestedPosition.x - ring * stepX, requestedPosition.y + dy * stepY);
      evaluate(requestedPosition.x + ring * stepX, requestedPosition.y + dy * stepY);
    }
    if (bestInView) {
      break;
    }
  }

  return bestInView ?? bestOutOfView ?? {
    x: requestedPosition.x + stepX,
    y: requestedPosition.y + stepY,
  };
}

function shrinkGroupBottomBounds(nodes: CanvasNode[], candidateGroupIds?: Set<string>): CanvasNode[] {
  const groupIds = candidateGroupIds
    ? Array.from(candidateGroupIds)
    : nodes.filter((node) => node.type === CANVAS_NODE_TYPES.group).map((node) => node.id);

  if (groupIds.length === 0) {
    return nodes;
  }

  const groupedChildren = new Map<string, CanvasNode[]>();
  for (const node of nodes) {
    if (!node.parentId || node.type !== CANVAS_NODE_TYPES.imageEdit) {
      continue;
    }
    if (candidateGroupIds && !candidateGroupIds.has(node.parentId)) {
      continue;
    }
    const existing = groupedChildren.get(node.parentId) ?? [];
    existing.push(node);
    groupedChildren.set(node.parentId, existing);
  }

  let changed = false;
  const nextNodes = nodes.map((node) => {
    if (node.type !== CANVAS_NODE_TYPES.group || !groupIds.includes(node.id)) {
      return node;
    }

    const children = groupedChildren.get(node.id) ?? [];
    if (children.length === 0) {
      return node;
    }

    const maxChildBottom = children.reduce((maxBottom, child) => {
      const size = getNodeSize(child);
      return Math.max(maxBottom, child.position.y + size.height);
    }, 0);
    const currentStyleSize = getNodeStyleSize(node);
    const currentHeight = currentStyleSize.height ?? node.height ?? getNodeSize(node).height;
    const nextHeight = Math.max(GROUP_AUTO_MIN_HEIGHT, Math.ceil(maxChildBottom + GROUP_AUTO_BOTTOM_PADDING));

    if (nextHeight >= currentHeight || Math.abs(nextHeight - currentHeight) < 1) {
      return node;
    }

    changed = true;
    return {
      ...node,
      style: {
        ...(node.style ?? {}),
        ...(currentStyleSize.width ? { width: currentStyleSize.width } : {}),
        height: nextHeight,
      },
    };
  });

  return changed ? nextNodes : nodes;
}

function fitGroupBoundsToChildren(nodes: CanvasNode[], candidateGroupIds?: Set<string>): CanvasNode[] {
  const groupIds = candidateGroupIds
    ? Array.from(candidateGroupIds)
    : nodes.filter((node) => node.type === CANVAS_NODE_TYPES.group).map((node) => node.id);

  if (groupIds.length === 0) {
    return nodes;
  }

  const groupedChildren = new Map<string, CanvasNode[]>();
  for (const node of nodes) {
    if (!node.parentId) {
      continue;
    }
    if (candidateGroupIds && !candidateGroupIds.has(node.parentId)) {
      continue;
    }
    const existing = groupedChildren.get(node.parentId) ?? [];
    existing.push(node);
    groupedChildren.set(node.parentId, existing);
  }

  let changed = false;
  const nextNodes = nodes.map((node) => {
    if (node.type !== CANVAS_NODE_TYPES.group || !groupIds.includes(node.id)) {
      return node;
    }

    const children = groupedChildren.get(node.id) ?? [];
    if (children.length === 0) {
      return node;
    }

    const maxChildRight = children.reduce((maxRight, child) => {
      const size = getNodeSize(child);
      return Math.max(maxRight, child.position.x + size.width);
    }, 0);
    const maxChildBottom = children.reduce((maxBottom, child) => {
      const size = getNodeSize(child);
      return Math.max(maxBottom, child.position.y + size.height);
    }, 0);
    const currentStyleSize = getNodeStyleSize(node);
    const currentWidth = currentStyleSize.width ?? node.width ?? getNodeSize(node).width;
    const currentHeight = currentStyleSize.height ?? node.height ?? getNodeSize(node).height;
    const nextWidth = Math.max(currentWidth, Math.ceil(maxChildRight + GROUP_AUTO_RIGHT_PADDING));
    const nextHeight = Math.max(GROUP_AUTO_MIN_HEIGHT, Math.ceil(maxChildBottom + GROUP_AUTO_BOTTOM_PADDING));

    if (Math.abs(nextWidth - currentWidth) < 1 && Math.abs(nextHeight - currentHeight) < 1) {
      return node;
    }

    changed = true;
    return {
      ...node,
      style: {
        ...(node.style ?? {}),
        width: nextWidth,
        height: nextHeight,
      },
    };
  });

  return changed ? nextNodes : nodes;
}

function isImageAutoResizableType(type: CanvasNodeType): boolean {
  return type === CANVAS_NODE_TYPES.upload
    || type === CANVAS_NODE_TYPES.imageEdit
    || type === CANVAS_NODE_TYPES.exportImage;
}

function withManualSizeLock(node: CanvasNode): CanvasNode {
  const nodeData = node.data as CanvasNodeData & { isSizeManuallyAdjusted?: boolean };
  if (nodeData.isSizeManuallyAdjusted) {
    return node;
  }

  return {
    ...node,
    data: {
      ...node.data,
      isSizeManuallyAdjusted: true,
    } as CanvasNodeData,
  };
}

function resolveAutoImageNodeDimensions(
  aspectRatio: string,
  options?: {
    minWidth?: number;
    minHeight?: number;
  }
): { width: number; height: number } {
  const minWidth = options?.minWidth ?? EXPORT_RESULT_NODE_MIN_WIDTH;
  const minHeight = options?.minHeight ?? EXPORT_RESULT_NODE_MIN_HEIGHT;
  return resolveMediaCardDisplaySize(aspectRatio, {
    width: MEDIA_CARD_DEFAULT_WIDTH,
    minWidth,
    minHeight,
  });
}

function resolveGeneratedImageNodeDimensions(
  aspectRatio: string,
  options?: {
    minWidth?: number;
    minHeight?: number;
  }
): { width: number; height: number } {
  return resolveMediaCardDisplaySize(aspectRatio, {
    width: MEDIA_CARD_DEFAULT_WIDTH,
    minWidth: options?.minWidth ?? IMAGE_NODE_VISUAL_MIN_EDGE,
    minHeight: options?.minHeight ?? IMAGE_NODE_VISUAL_MIN_EDGE,
  });
}

function resolveUploadedImageNodeSize(aspectRatio: string): { width: number; height: number } {
  return resolveMediaCardDisplaySize(aspectRatio, {
    width: MEDIA_CARD_DEFAULT_WIDTH,
    minWidth: EXPORT_RESULT_NODE_MIN_WIDTH,
    minHeight: EXPORT_RESULT_NODE_MIN_HEIGHT,
  });
}

function resolveDerivedAspectRatio(
  sourceNode: CanvasNode | undefined,
  fallbackAspectRatio: string
): string {
  if (!sourceNode) {
    return fallbackAspectRatio;
  }

  if (sourceNode.type === CANVAS_NODE_TYPES.storyboardGen) {
    const data = sourceNode.data as { requestAspectRatio?: string; aspectRatio?: string };
    const preferred = data.requestAspectRatio && data.requestAspectRatio !== 'auto'
      ? data.requestAspectRatio
      : data.aspectRatio;
    return preferred || fallbackAspectRatio;
  }

  if (sourceNode.type === CANVAS_NODE_TYPES.storyboardSplit) {
    const data = sourceNode.data as { frameAspectRatio?: string; aspectRatio?: string };
    return data.frameAspectRatio || data.aspectRatio || fallbackAspectRatio;
  }

  if (sourceNode.type === CANVAS_NODE_TYPES.imageEdit) {
    const data = sourceNode.data as { requestAspectRatio?: string; aspectRatio?: string };
    const preferred = data.requestAspectRatio && data.requestAspectRatio !== 'auto'
      ? data.requestAspectRatio
      : data.aspectRatio;
    return preferred || fallbackAspectRatio;
  }

  const imageLikeAspect = (sourceNode.data as { aspectRatio?: string }).aspectRatio;
  return imageLikeAspect || fallbackAspectRatio;
}

function maybeApplyImageAutoResize(node: CanvasNode, patch: Partial<CanvasNodeData>): CanvasNode {
  if (!isImageAutoResizableType(node.type)) {
    return node;
  }

  const nodeData = node.data as CanvasNodeData & {
    imageUrl?: string | null;
    aspectRatio?: string;
    isSizeManuallyAdjusted?: boolean;
  };
  const patchData = patch as Partial<CanvasNodeData> & {
    imageUrl?: string | null;
    aspectRatio?: string;
    isSizeManuallyAdjusted?: boolean;
  };

  const hasImageRelatedChange = 'imageUrl' in patchData || 'previewImageUrl' in patchData || 'aspectRatio' in patchData;
  if (node.type === CANVAS_NODE_TYPES.imageEdit) {
    const requested = nodeData.requestAspectRatio;
    const changedRatio = 'requestAspectRatio' in patchData;
    if (!changedRatio && (!hasImageRelatedChange || nodeData.isSizeManuallyAdjusted)) {
      return node;
    }
    const ratio = typeof requested === 'string' && requested && requested !== AUTO_REQUEST_ASPECT_RATIO
      ? requested
      : nodeData.aspectRatio || DEFAULT_ASPECT_RATIO;
    const shortEdge = nodeData.isSizeManuallyAdjusted && node.width && node.height
      ? Math.min(node.width, node.height)
      : undefined;
    const size = resolveImageEditCardSize(ratio, shortEdge);
    if (node.width === size.width && node.height === size.height
      && node.style?.width === size.width && node.style.height === size.height) {
      return node;
    }
    return { ...node, ...size, style: { ...node.style, ...size } };
  }

  if (!hasImageRelatedChange) {
    return node;
  }

  const isSizeManuallyAdjusted = patchData.isSizeManuallyAdjusted ?? nodeData.isSizeManuallyAdjusted ?? false;
  if (isSizeManuallyAdjusted) {
    return node;
  }

  const nextImageUrl = patchData.imageUrl ?? nodeData.imageUrl;
  if (typeof nextImageUrl !== 'string' || nextImageUrl.trim().length === 0) {
    return node;
  }

  const nextAspectRatio = patchData.aspectRatio ?? nodeData.aspectRatio ?? DEFAULT_ASPECT_RATIO;
  const isImportedImagePatch = Boolean(
    ('imageUrl' in patchData || 'previewImageUrl' in patchData)
    && ('sourceFileName' in patchData || 'sourceMimeType' in patchData || 'sourceFileSize' in patchData)
  );
  const nextSize = isImportedImagePatch
    ? resolveUploadedImageNodeSize(nextAspectRatio)
    : node.type === CANVAS_NODE_TYPES.exportImage
    ? resolveAutoImageNodeDimensions(nextAspectRatio, {
      minWidth: EXPORT_RESULT_NODE_MIN_WIDTH,
      minHeight: EXPORT_RESULT_NODE_MIN_HEIGHT,
    })
    : resolveAutoImageNodeDimensions(nextAspectRatio);

  return {
    ...node,
    width: nextSize.width,
    height: nextSize.height,
    style: {
      ...(node.style ?? {}),
      width: nextSize.width,
      height: nextSize.height,
    },
  };
}

function resolveAbsolutePosition(
  node: CanvasNode,
  nodeMap: Map<string, CanvasNode>
): { x: number; y: number } {
  let x = node.position.x;
  let y = node.position.y;
  let currentParentId = node.parentId;
  const visited = new Set<string>();

  while (currentParentId && !visited.has(currentParentId)) {
    visited.add(currentParentId);
    const parent = nodeMap.get(currentParentId);
    if (!parent) {
      break;
    }
    x += parent.position.x;
    y += parent.position.y;
    currentParentId = parent.parentId;
  }

  return { x, y };
}

function pushSnapshot(
  snapshots: CanvasHistorySnapshot[],
  snapshot: CanvasHistorySnapshot
): CanvasHistorySnapshot[] {
  const last = snapshots[snapshots.length - 1];
  if (last && last.nodes === snapshot.nodes && last.edges === snapshot.edges) {
    return snapshots;
  }

  const next = [...snapshots, snapshot];
  if (next.length > MAX_HISTORY_STEPS) {
    next.shift();
  }
  return next;
}

function resolveActiveToolDialog(
  activeToolDialog: ActiveToolDialog | null,
  nodes: CanvasNode[]
): ActiveToolDialog | null {
  if (!activeToolDialog) {
    return null;
  }
  return nodes.some((node) => node.id === activeToolDialog.nodeId) ? activeToolDialog : null;
}

function createDefaultStoryboardExportOptions(): StoryboardExportOptions {
  return {
    showFrameIndex: false,
    showFrameNote: false,
    notePlacement: 'overlay',
    imageFit: 'cover',
    frameIndexPrefix: 'S',
    cellGap: 8,
    outerPadding: 0,
    fontSize: 4,
    backgroundColor: '#0f1115',
    textColor: '#f8fafc',
  };
}

export const useCanvasStore = create<CanvasState>((set, get) => ({
  nodes: [],
  edges: [],
  selectedNodeId: null,
  selectedNodeIds: [],
  activeToolDialog: null,
  history: { past: [], future: [] },
  dragHistorySnapshot: null,
  currentViewport: { x: 0, y: 0, zoom: 1 },
  canvasViewportSize: { width: 0, height: 0 },
  imageViewer: {
    isOpen: false,
    currentImageUrl: null,
    imageList: [],
    currentIndex: 0,
  },
  panoramaViewer: {
    isOpen: false,
    currentImageUrl: null,
    imageList: [],
    currentIndex: 0,
  },

    onNodesChange: (changes) => {
      set((state) => {
        const hasSelectChange = changes.some((change) => change.type === 'select');
        const hasNonSelectChange = changes.some((change) => change.type !== 'select');
        const shouldApplySelectChanges = hasSelectChange && !hasNonSelectChange;
        const resizedNodeIds = new Set(
          changes
          .filter(
            (change): change is NodeChange<CanvasNode> & { id: string } =>
              change.type === 'dimensions'
              && 'resizing' in change
              && change.resizing === false
              && typeof change.id === 'string'
          )
          .map((change) => change.id)
      );

        let nextNodes = shouldApplySelectChanges
          ? state.nodes.map((node) => {
            const selectChange = changes.find((change) =>
              change.type === 'select' && 'id' in change && change.id === node.id
            ) as (NodeChange<CanvasNode> & { selected?: boolean }) | undefined;
            if (!selectChange || typeof selectChange.selected !== 'boolean') {
              return node;
            }
            return node.selected === selectChange.selected
              ? node
              : { ...node, selected: selectChange.selected };
          })
          : applyNodeChanges<CanvasNode>(
            changes.filter((change) => change.type !== 'select'),
            state.nodes
          );
      if (resizedNodeIds.size > 0) {
        nextNodes = nextNodes.map((node) => {
          if (!resizedNodeIds.has(node.id) || !isImageAutoResizableType(node.type)) {
            return node;
          }
          return withManualSizeLock(node);
        });
      }
        const hasMeaningfulChange = hasNonSelectChange;
      const hasDragMove = changes.some(
        (change) =>
          change.type === 'position' &&
          'dragging' in change &&
          Boolean(change.dragging)
      );
      const hasDragEnd = changes.some(
        (change) =>
          change.type === 'position' &&
          'dragging' in change &&
          change.dragging === false
      );
      const hasResizeMove = changes.some(
        (change) =>
          change.type === 'dimensions' &&
          'resizing' in change &&
          Boolean(change.resizing)
      );
      const hasResizeEnd = changes.some(
        (change) =>
          change.type === 'dimensions' &&
          'resizing' in change &&
          change.resizing === false
      );
      const hasInteractionMove = hasDragMove || hasResizeMove;
      const hasInteractionEnd = hasDragEnd || hasResizeEnd;

      let nextHistory = state.history;
      let nextDragHistorySnapshot = state.dragHistorySnapshot;

      if (hasInteractionMove && !nextDragHistorySnapshot) {
        nextDragHistorySnapshot = createSnapshot(state.nodes, state.edges);
      }

      if (hasInteractionEnd) {
        const snapshot = nextDragHistorySnapshot ?? createSnapshot(state.nodes, state.edges);
        nextHistory = {
          past: pushSnapshot(state.history.past, snapshot),
          future: [],
        };
        nextDragHistorySnapshot = null;
      } else if (hasMeaningfulChange && !hasInteractionMove) {
        nextHistory = {
          past: pushSnapshot(state.history.past, createSnapshot(state.nodes, state.edges)),
          future: [],
        };
        nextDragHistorySnapshot = null;
      }

      const selectedNodeIds = nextNodes.filter((node) => Boolean(node.selected)).map((node) => node.id);

      return {
        nodes: nextNodes,
        selectedNodeId: selectedNodeIds[0] ?? null,
        selectedNodeIds,
        activeToolDialog: resolveActiveToolDialog(state.activeToolDialog, nextNodes),
        history: nextHistory,
        dragHistorySnapshot: nextDragHistorySnapshot,
      };
    });
  },

  onEdgesChange: (changes) => {
    set((state) => {
      const nextEdges = applyEdgeChanges<CanvasEdge>(changes, state.edges);
      const hasMeaningfulChange = changes.some((change) => change.type !== 'select');

      if (!hasMeaningfulChange) {
        return { edges: nextEdges };
      }

      return {
        edges: nextEdges,
        history: {
          past: pushSnapshot(state.history.past, createSnapshot(state.nodes, state.edges)),
          future: [],
        },
        dragHistorySnapshot: null,
      };
    });
  },

  onConnect: (connection) => {
    const sourceHandle = normalizeHandleId(connection.sourceHandle) ?? 'source';
    const targetHandle = normalizeHandleId(connection.targetHandle) ?? 'target';
    set((state) => ({
      edges: addEdge<CanvasEdge>(
        { ...connection, sourceHandle, targetHandle, type: 'disconnectableEdge' },
        state.edges
      ),
      history: {
        past: pushSnapshot(state.history.past, createSnapshot(state.nodes, state.edges)),
        future: [],
      },
      dragHistorySnapshot: null,
    }));
  },

  setCanvasData: (nodes, edges, history) => {
    const normalizedNodes = normalizeNodes(nodes);
    const normalizedEdges = normalizeEdgesWithNodes(edges, normalizedNodes);

    set({
      nodes: normalizedNodes,
      edges: normalizedEdges,
      selectedNodeId: normalizedNodes.find((node) => node.selected)?.id ?? null,
      selectedNodeIds: normalizedNodes.filter((node) => node.selected).map((node) => node.id),
      activeToolDialog: null,
      history: normalizeHistory(history),
      dragHistorySnapshot: null,
    });
  },

  appendFragment: (incoming, edges = [], selectRoots = true) => {
    if (!incoming.length) return;
    set((state) => {
      const roots = incoming.filter((node) => !node.parentId).map((node) => node.id);
      const nodes = selectRoots ? [
        ...state.nodes.map((node) => node.selected ? { ...node, selected: false } : node),
        ...incoming.map((node) => ({ ...node, selected: !node.parentId })),
      ] : [...state.nodes, ...incoming];
      return {
        nodes,
        edges: edges.length ? [...state.edges, ...normalizeEdgesWithNodes(edges, nodes)] : state.edges,
        ...(selectRoots ? { selectedNodeIds: roots, selectedNodeId: roots[0] ?? null } : {}),
        history: { past: pushSnapshot(state.history.past, createSnapshot(state.nodes, state.edges)), future: [] },
        dragHistorySnapshot: null,
      };
    });
  },

  updateNodes: (updater, options = {}) => {
    set((state) => {
      const nextRawNodes = updater(state.nodes);
      if (nextRawNodes === state.nodes) {
        return {};
      }

      const nextNodes = normalizeNodes(nextRawNodes);
      const nextEdges = normalizeEdgesWithNodes(state.edges, nextNodes);
      const nextState: Partial<CanvasState> = {
        nodes: nextNodes,
        edges: nextEdges,
      };

      if (options.selectedNodeId !== undefined) {
        nextState.selectedNodeId = options.selectedNodeId;
      }
      if (options.clearActiveToolDialog) {
        nextState.activeToolDialog = null;
      }
      if (options.recordHistory) {
        nextState.history = {
          past: pushSnapshot(state.history.past, createSnapshot(state.nodes, state.edges)),
          future: [],
        };
        nextState.dragHistorySnapshot = null;
      }

      return nextState;
    });
  },

  setViewportState: (viewport) => {
    set((state) => (
      Math.abs(state.currentViewport.x - viewport.x) < 0.01
      && Math.abs(state.currentViewport.y - viewport.y) < 0.01
      && Math.abs(state.currentViewport.zoom - viewport.zoom) < 0.0001
        ? state
        : { currentViewport: viewport }
    ));
  },

  setCanvasViewportSize: (size) => {
    set((state) => (
      state.canvasViewportSize.width === size.width
      && state.canvasViewportSize.height === size.height
        ? state
        : { canvasViewportSize: size }
    ));
  },

  openImageViewer: (imageUrl, imageList = []) => {
    const list = imageList.length > 0 ? imageList : [imageUrl];
    const index = list.indexOf(imageUrl);
    set({
      imageViewer: {
        isOpen: true,
        currentImageUrl: imageUrl,
        imageList: list,
        currentIndex: index >= 0 ? index : 0,
      },
    });
  },

  closeImageViewer: () => {
    set({
      imageViewer: {
        isOpen: false,
        currentImageUrl: null,
        imageList: [],
        currentIndex: 0,
      },
    });
  },

  navigateImageViewer: (direction) => {
    const state = get();
    const { currentIndex, imageList } = state.imageViewer;
    if (direction === 'prev' && currentIndex > 0) {
      const newIndex = currentIndex - 1;
      set({
        imageViewer: {
          ...state.imageViewer,
          currentIndex: newIndex,
          currentImageUrl: imageList[newIndex],
        },
      });
    } else if (direction === 'next' && currentIndex < imageList.length - 1) {
      const newIndex = currentIndex + 1;
      set({
        imageViewer: {
          ...state.imageViewer,
          currentIndex: newIndex,
          currentImageUrl: imageList[newIndex],
        },
      });
    }
  },

  openPanoramaViewer: (imageUrl, imageList = []) => {
    const list = imageList.length > 0 ? imageList : [imageUrl];
    const index = list.indexOf(imageUrl);
    set({
      panoramaViewer: {
        isOpen: true,
        currentImageUrl: imageUrl,
        imageList: list,
        currentIndex: index >= 0 ? index : 0,
      },
    });
  },

  closePanoramaViewer: () => {
    set({
      panoramaViewer: {
        isOpen: false,
        currentImageUrl: null,
        imageList: [],
        currentIndex: 0,
      },
    });
  },

  navigatePanoramaViewer: (direction) => {
    const state = get();
    const { currentIndex, imageList } = state.panoramaViewer;
    if (direction === 'prev' && currentIndex > 0) {
      const newIndex = currentIndex - 1;
      set({
        panoramaViewer: {
          ...state.panoramaViewer,
          currentIndex: newIndex,
          currentImageUrl: imageList[newIndex],
        },
      });
    } else if (direction === 'next' && currentIndex < imageList.length - 1) {
      const newIndex = currentIndex + 1;
      set({
        panoramaViewer: {
          ...state.panoramaViewer,
          currentIndex: newIndex,
          currentImageUrl: imageList[newIndex],
        },
      });
    }
  },

  addNode: (type, position, data = {}, initialSize) => {
    const state = get();
    rememberLastSelectedModelsFromPatch(type, data);
    const newNode = canvasNodeFactory.createNode(type, position, data);
    if (initialSize) {
      Object.assign(newNode, initialSize);
      newNode.style = { ...newNode.style, ...initialSize };
    }
    const resolvedSize = getNodeCollisionSize(newNode);
    newNode.position = resolveFreeNodePosition(state, position, resolvedSize);
    set({
      nodes: [...state.nodes, newNode],
      history: {
        past: pushSnapshot(state.history.past, createSnapshot(state.nodes, state.edges)),
        future: [],
      },
      dragHistorySnapshot: null,
    });
    return newNode.id;
  },

  addEdge: (source, target) => {
    const state = get();
    // Check if both nodes exist
    const sourceNode = state.nodes.find((n) => n.id === source);
    const targetNode = state.nodes.find((n) => n.id === target);
    if (!sourceNode || !targetNode) {
      return null;
    }
    if (!nodeHasSourceHandle(sourceNode.type) || !nodeHasTargetHandle(targetNode.type)) {
      return null;
    }

    const edgeId = `e-${source}-${target}`;
    // Check if edge already exists
    if (state.edges.some((e) => e.id === edgeId)) {
      return edgeId;
    }

    const newEdge: CanvasEdge = {
      id: edgeId,
      source,
      target,
      sourceHandle: 'source',
      targetHandle: 'target',
      type: 'disconnectableEdge',
    };

    set({
      edges: [...state.edges, newEdge],
    });

    return edgeId;
  },

  findNodePosition: (sourceNodeId, newNodeWidth, newNodeHeight) => {
    const state = get();
    const sourceNode = state.nodes.find((n) => n.id === sourceNodeId);
    if (!sourceNode) {
      return { x: 100, y: 100 };
    }

    // Helper to check if a position collides with existing nodes.
    const collides = (x: number, y: number, width: number, height: number) => {
      return state.nodes.some((node) => {
        const nodeWidth = node.measured?.width ?? DEFAULT_NODE_WIDTH;
        const nodeHeight = node.measured?.height ?? 200;
        const margin = 8;
        return (
          x < node.position.x + nodeWidth + margin &&
          x + width + margin > node.position.x &&
          y < node.position.y + nodeHeight + margin &&
          y + height + margin > node.position.y
        );
      });
    };

    const sourceWidth = sourceNode.measured?.width ?? DEFAULT_NODE_WIDTH;
    const sourceHeight = sourceNode.measured?.height ?? 200;
    const anchorX = sourceNode.position.x + sourceWidth + GENERATED_NODE_GAP_X;
    const anchorY = sourceNode.position.y;

    const zoom = Math.max(0.01, state.currentViewport.zoom || 1);
    const viewportWidth = state.canvasViewportSize.width;
    const viewportHeight = state.canvasViewportSize.height;
    const hasViewportBounds = viewportWidth > 0 && viewportHeight > 0;
    const visibleBounds = hasViewportBounds
      ? {
          minX: -state.currentViewport.x / zoom,
          minY: -state.currentViewport.y / zoom,
          maxX: -state.currentViewport.x / zoom + viewportWidth / zoom,
          maxY: -state.currentViewport.y / zoom + viewportHeight / zoom,
        }
      : null;

    const overflowAmount = (x: number, y: number): number => {
      if (!visibleBounds) {
        return 0;
      }
      const overLeft = Math.max(0, visibleBounds.minX - x);
      const overTop = Math.max(0, visibleBounds.minY - y);
      const overRight = Math.max(0, x + newNodeWidth - visibleBounds.maxX);
      const overBottom = Math.max(0, y + newNodeHeight - visibleBounds.maxY);
      return overLeft + overTop + overRight + overBottom;
    };

    const stepX = Math.max(newNodeWidth + 12, 110);
    const stepY = Math.max(Math.round(newNodeHeight * 0.35), 54);
    const baseCandidates = [
      { x: anchorX, y: anchorY },
      { x: sourceNode.position.x, y: sourceNode.position.y + sourceHeight + 20 },
      { x: sourceNode.position.x - newNodeWidth - 20, y: sourceNode.position.y },
      { x: sourceNode.position.x, y: sourceNode.position.y - newNodeHeight - 20 },
    ];

    let bestInView: { x: number; y: number; score: number } | null = null;
    let bestOutOfView: { x: number; y: number; score: number } | null = null;

    const evaluateCandidate = (x: number, y: number) => {
      if (collides(x, y, newNodeWidth, newNodeHeight)) {
        return;
      }

      const dx = x - anchorX;
      const dy = y - anchorY;
      const distanceScore = Math.hypot(dx, dy);
      const upwardPenalty = dy < 0 ? Math.abs(dy) * 0.25 : 0;
      const overflow = overflowAmount(x, y);
      const score = distanceScore + upwardPenalty + overflow * 1000;
      const candidate = { x, y, score };

      if (overflow === 0) {
        if (!bestInView || score < bestInView.score) {
          bestInView = candidate;
        }
      } else if (!bestOutOfView || score < bestOutOfView.score) {
        bestOutOfView = candidate;
      }
    };

    for (const base of baseCandidates) {
      evaluateCandidate(base.x, base.y);
    }

    for (let ring = 1; ring <= 8; ring += 1) {
      const offsets = [
        { x: ring, y: 0 },
        { x: ring, y: 1 },
        { x: ring, y: -1 },
        { x: 0, y: ring },
        { x: 0, y: -ring },
        { x: -ring, y: 0 },
        { x: ring, y: 2 },
        { x: ring, y: -2 },
        { x: -ring, y: 1 },
        { x: -ring, y: -1 },
      ];
      for (const offset of offsets) {
        evaluateCandidate(anchorX + offset.x * stepX, anchorY + offset.y * stepY);
      }
    }

    // If ring sampling misses an available slot in current viewport,
    // run a denser viewport sweep before falling back outside view.
    if (!bestInView && visibleBounds) {
      const padding = 8;
      const minX = visibleBounds.minX + padding;
      const maxX = visibleBounds.maxX - newNodeWidth - padding;
      const minY = visibleBounds.minY + padding;
      const maxY = visibleBounds.maxY - newNodeHeight - padding;

      if (maxX >= minX && maxY >= minY) {
        const scanStepX = Math.max(42, Math.round(newNodeWidth * 0.32));
        const scanStepY = Math.max(42, Math.round(newNodeHeight * 0.32));

        for (let y = minY; y <= maxY; y += scanStepY) {
          for (let x = minX; x <= maxX; x += scanStepX) {
            evaluateCandidate(x, y);
          }
        }

        // Ensure boundary positions are also considered.
        evaluateCandidate(minX, minY);
        evaluateCandidate(maxX, minY);
        evaluateCandidate(minX, maxY);
        evaluateCandidate(maxX, maxY);
      }
    }

    const resolvedCandidate = (bestInView || bestOutOfView) as
      | { x: number; y: number; score: number }
      | null;
    if (resolvedCandidate) {
      return { x: resolvedCandidate.x, y: resolvedCandidate.y };
    }

    return { x: anchorX + 2 * stepX, y: anchorY };
  },

  addDerivedUploadNode: (sourceNodeId, imageUrl, aspectRatio, previewImageUrl) => {
    const state = get();
    const sourceNode = state.nodes.find((node) => node.id === sourceNodeId);
    const resolvedAspectRatio = resolveDerivedAspectRatio(sourceNode, aspectRatio);
    const derivedSize = resolveGeneratedImageNodeDimensions(resolvedAspectRatio);
    const position = state.findNodePosition(sourceNodeId, derivedSize.width, derivedSize.height);
    const node = canvasNodeFactory.createNode(CANVAS_NODE_TYPES.upload, position, {
      imageUrl,
      previewImageUrl: previewImageUrl ?? null,
      aspectRatio: resolvedAspectRatio,
    });
    node.width = derivedSize.width;
    node.height = derivedSize.height;
    node.style = {
      ...(node.style ?? {}),
      width: derivedSize.width,
      height: derivedSize.height,
    };

    set({
      nodes: [...state.nodes, node],
      selectedNodeId: node.id,
      activeToolDialog: null,
      history: {
        past: pushSnapshot(state.history.past, createSnapshot(state.nodes, state.edges)),
        future: [],
      },
      dragHistorySnapshot: null,
    });

    return node.id;
  },

  addDerivedExportNode: (sourceNodeId, imageUrl, aspectRatio, previewImageUrl, options) => {
    const state = get();
    const sourceNode = state.nodes.find((node) => node.id === sourceNodeId);
    const aspectRatioStrategy = options?.aspectRatioStrategy ?? 'provided';
    const resolvedAspectRatio = aspectRatioStrategy === 'derivedFromSource'
      ? resolveDerivedAspectRatio(sourceNode, aspectRatio)
      : (aspectRatio || resolveDerivedAspectRatio(sourceNode, DEFAULT_ASPECT_RATIO));
    const autoSize = resolveAutoImageNodeDimensions(resolvedAspectRatio, {
      minWidth: EXPORT_RESULT_NODE_MIN_WIDTH,
      minHeight: EXPORT_RESULT_NODE_MIN_HEIGHT,
    });
    const generatedSize = resolveGeneratedImageNodeDimensions(resolvedAspectRatio, {
      minWidth: EXPORT_RESULT_NODE_MIN_WIDTH,
      minHeight: EXPORT_RESULT_NODE_MIN_HEIGHT,
    });
    const sourceSize = sourceNode ? getNodeSize(sourceNode) : null;
    const sizeStrategy = options?.sizeStrategy
      ?? (options?.matchSourceNodeSize ? 'matchSource' : 'generated');
    let derivedSize = generatedSize;
    if (sizeStrategy === 'autoMinEdge') {
      derivedSize = autoSize;
    } else if (sizeStrategy === 'matchSource' && sourceSize) {
      derivedSize = {
        width: Math.max(1, Math.round(sourceSize.width)),
        height: Math.max(1, Math.round(sourceSize.height)),
      };
    }
    const position = state.findNodePosition(
      sourceNodeId,
      derivedSize.width,
      derivedSize.height
    );
    const exportNodeData: Partial<CanvasNodeData> = {
      imageUrl,
      previewImageUrl: previewImageUrl ?? null,
      aspectRatio: resolvedAspectRatio,
    };
    if (options?.defaultTitle) {
      (exportNodeData as { displayName?: string }).displayName = options.defaultTitle;
    }
    if (options?.resultKind) {
      (exportNodeData as { resultKind?: ExportImageNodeResultKind }).resultKind = options.resultKind;
      if (!options.defaultTitle) {
        (exportNodeData as { displayName?: string }).displayName =
          EXPORT_RESULT_DISPLAY_NAME[options.resultKind];
      }
    }
    const node = canvasNodeFactory.createNode(CANVAS_NODE_TYPES.exportImage, position, {
      ...exportNodeData,
    });
    node.width = derivedSize.width;
    node.height = derivedSize.height;
    node.style = {
      ...(node.style ?? {}),
      width: derivedSize.width,
      height: derivedSize.height,
    };

    set({
      nodes: [...state.nodes, node],
      selectedNodeId: node.id,
      activeToolDialog: null,
      history: {
        past: pushSnapshot(state.history.past, createSnapshot(state.nodes, state.edges)),
        future: [],
      },
      dragHistorySnapshot: null,
    });

    return node.id;
  },

  addStoryboardSplitNode: (sourceNodeId, rows, cols, frames, frameAspectRatio) => {
    const state = get();
    const resolvedFrameAspectRatio =
      frameAspectRatio ??
      frames.find((frame) => typeof frame.aspectRatio === 'string')?.aspectRatio ??
      DEFAULT_ASPECT_RATIO;
    const position = state.findNodePosition(
      sourceNodeId,
      STORYBOARD_SPLIT_DEFAULT_WIDTH,
      STORYBOARD_SPLIT_DEFAULT_HEIGHT
    );

    const node = canvasNodeFactory.createNode(CANVAS_NODE_TYPES.storyboardSplit, position, {
      gridRows: rows,
      gridCols: cols,
      frames,
      aspectRatio: resolvedFrameAspectRatio,
      frameAspectRatio: resolvedFrameAspectRatio,
      exportOptions: createDefaultStoryboardExportOptions(),
    });
    node.width = STORYBOARD_SPLIT_DEFAULT_WIDTH;
    node.height = STORYBOARD_SPLIT_DEFAULT_HEIGHT;
    node.style = {
      ...(node.style ?? {}),
      width: STORYBOARD_SPLIT_DEFAULT_WIDTH,
      height: STORYBOARD_SPLIT_DEFAULT_HEIGHT,
    };

    set({
      nodes: [...state.nodes, node],
      selectedNodeId: node.id,
      activeToolDialog: null,
      history: {
        past: pushSnapshot(state.history.past, createSnapshot(state.nodes, state.edges)),
        future: [],
      },
      dragHistorySnapshot: null,
    });

    return node.id;
  },

  updateNodeData: (nodeId, data, options = {}) => {
    const currentNode = get().nodes.find((node) => node.id === nodeId);
    if (currentNode) {
      rememberLastSelectedModelsFromPatch(currentNode.type, data, currentNode.data);
    }
    set((state) => {
      let changed = false;
      const nextNodes = state.nodes.map((node) => {
        if (node.id !== nodeId) {
          return node;
        }

        const hasDataChange = Object.entries(data).some(([key, nextValue]) => {
          const previousValue = (node.data as Record<string, unknown>)[key];
          return !Object.is(previousValue, nextValue);
        });
        const reselectedImageRatio = node.type === CANVAS_NODE_TYPES.imageEdit && 'requestAspectRatio' in data;
        if (!hasDataChange && !reselectedImageRatio) {
          return node;
        }

        const resizedNode = maybeApplyImageAutoResize(
          hasDataChange ? { ...node, data: { ...node.data, ...data } as CanvasNodeData } : node,
          data
        );

        changed = resizedNode !== node;
        return resizedNode;
      });

      if (!changed) {
        return {};
      }

      const affectedGroupIds = new Set(
        nextNodes
          .filter((node) => node.id === nodeId && node.parentId)
          .map((node) => node.parentId as string)
      );
      const fittedNodes = fitGroupBoundsToChildren(nextNodes, affectedGroupIds);
      const previousNodes = options.completedGeneration ? state.nodes.map((node) =>
        node.id === nodeId ? { ...node, data: { ...node.data, ...finishImageGeneration() } } : node) : state.nodes;

      return {
        nodes: fittedNodes,
        ...(options.recordHistory === false ? {} : {
          history: {
            past: pushSnapshot(state.history.past, createSnapshot(previousNodes, state.edges)),
            future: [],
          },
        }),
        dragHistorySnapshot: null,
      };
    });
  },

  updateNodePosition: (nodeId, position) => {
    set((state) => {
      let changed = false;
      const nextNodes = state.nodes.map((node) => {
        if (node.id !== nodeId) {
          return node;
        }

        if (node.position.x === position.x && node.position.y === position.y) {
          return node;
        }

        changed = true;
        return {
          ...node,
          position,
        };
      });

      if (!changed) {
        return {};
      }

      return { nodes: nextNodes };
    });
  },

  updateStoryboardFrame: (nodeId, frameId, data) => {
    set((state) => {
      let changed = false;
      const nextNodes = state.nodes.map((node) => {
        if (node.id !== nodeId || !isStoryboardSplitNode(node)) {
          return node;
        }

        const nextFrames = node.data.frames.map((frame) => {
          if (frame.id !== frameId) {
            return frame;
          }

          const patchEntries = Object.entries(data) as Array<
            [keyof StoryboardFrameItem, StoryboardFrameItem[keyof StoryboardFrameItem]]
          >;
          const hasFrameChange = patchEntries.some(([key, nextValue]) =>
            !Object.is(frame[key], nextValue)
          );
          if (!hasFrameChange) {
            return frame;
          }

          changed = true;
          return {
            ...frame,
            ...data,
          };
        });

        return {
          ...node,
          data: {
            ...node.data,
            frames: nextFrames,
          },
        };
      });

      if (!changed) {
        return {};
      }

      return {
        nodes: nextNodes,
        history: {
          past: pushSnapshot(state.history.past, createSnapshot(state.nodes, state.edges)),
          future: [],
        },
        dragHistorySnapshot: null,
      };
    });
  },

  reorderStoryboardFrame: (nodeId, draggedFrameId, targetFrameId) => {
    set((state) => {
      let changed = false;
      const nextNodes = state.nodes.map((node) => {
        if (node.id !== nodeId || !isStoryboardSplitNode(node)) {
          return node;
        }

        const frames = [...node.data.frames].sort((a, b) => a.order - b.order);
        const fromIndex = frames.findIndex((frame) => frame.id === draggedFrameId);
        const toIndex = frames.findIndex((frame) => frame.id === targetFrameId);

        if (fromIndex < 0 || toIndex < 0 || fromIndex === toIndex) {
          return node;
        }

        changed = true;
        const [movedFrame] = frames.splice(fromIndex, 1);
        frames.splice(toIndex, 0, movedFrame);

        return {
          ...node,
          data: {
            ...node.data,
            frames: frames.map((frame, index) => ({
              ...frame,
              order: index,
            })),
          },
        };
      });

      if (!changed) {
        return {};
      }

      return {
        nodes: nextNodes,
        history: {
          past: pushSnapshot(state.history.past, createSnapshot(state.nodes, state.edges)),
          future: [],
        },
        dragHistorySnapshot: null,
      };
    });
  },

  deleteNode: (nodeId) => {
    get().deleteNodes([nodeId]);
  },

  deleteNodes: (nodeIds) => {
    const uniqueIds = Array.from(new Set(nodeIds.filter((nodeId) => nodeId.trim().length > 0)));
    if (uniqueIds.length === 0) {
      return;
    }

    set((state) => {
      const existingIds = uniqueIds.filter((nodeId) => state.nodes.some((node) => node.id === nodeId));
      if (existingIds.length === 0) {
        return {};
      }

      const deleteSet = collectNodeIdsWithDescendants(state.nodes, existingIds);
      const affectedGroupIds = new Set(
        state.nodes
          .filter((node) => deleteSet.has(node.id) && node.parentId)
          .map((node) => node.parentId as string)
      );
      const nextNodes = shrinkGroupBottomBounds(
        state.nodes.filter((node) => !deleteSet.has(node.id)),
        affectedGroupIds
      );
      const nextEdges = state.edges.filter(
        (edge) => !deleteSet.has(edge.source) && !deleteSet.has(edge.target)
      );

      return {
        nodes: nextNodes,
        edges: nextEdges,
        selectedNodeId:
          state.selectedNodeId && deleteSet.has(state.selectedNodeId) ? null : state.selectedNodeId,
        selectedNodeIds: state.selectedNodeIds.filter((id) => !deleteSet.has(id)),
        activeToolDialog:
          state.activeToolDialog && deleteSet.has(state.activeToolDialog.nodeId)
            ? null
            : state.activeToolDialog,
        history: {
          past: pushSnapshot(state.history.past, createSnapshot(state.nodes, state.edges)),
          future: [],
        },
        dragHistorySnapshot: null,
      };
    });
  },

  groupNodes: (nodeIds) => {
    const uniqueIds = Array.from(new Set(nodeIds.filter((nodeId) => nodeId.trim().length > 0)));
    if (uniqueIds.length < 2) {
      return null;
    }

    const state = get();
    const nodeMap = new Map(state.nodes.map((node) => [node.id, node] as const));
    const existingIds = uniqueIds.filter((nodeId) => nodeMap.has(nodeId));
    if (existingIds.length < 2) {
      return null;
    }

    const selectedSet = new Set(existingIds);
    const memberIds = existingIds.filter((nodeId) => {
      let currentParentId = nodeMap.get(nodeId)?.parentId;
      const visited = new Set<string>();
      while (currentParentId && !visited.has(currentParentId)) {
        if (selectedSet.has(currentParentId)) {
          return false;
        }
        visited.add(currentParentId);
        currentParentId = nodeMap.get(currentParentId)?.parentId;
      }
      return true;
    });
    if (memberIds.length < 2) {
      return null;
    }

    const memberSet = new Set(memberIds);
    const members = memberIds
      .map((id) => nodeMap.get(id))
      .filter((node): node is CanvasNode => Boolean(node));

    const absoluteBounds = members.reduce(
      (acc, node) => {
        const absolute = resolveAbsolutePosition(node, nodeMap);
        const size = getNodeSize(node);
        return {
          minX: Math.min(acc.minX, absolute.x),
          minY: Math.min(acc.minY, absolute.y),
          maxX: Math.max(acc.maxX, absolute.x + size.width),
          maxY: Math.max(acc.maxY, absolute.y + size.height),
        };
      },
      {
        minX: Number.POSITIVE_INFINITY,
        minY: Number.POSITIVE_INFINITY,
        maxX: Number.NEGATIVE_INFINITY,
        maxY: Number.NEGATIVE_INFINITY,
      }
    );

    if (!Number.isFinite(absoluteBounds.minX) || !Number.isFinite(absoluteBounds.minY)) {
      return null;
    }

    const SIDE_PADDING = 20;
    const TOP_PADDING = 34;
    const BOTTOM_PADDING = 20;
    const groupX = Math.round(absoluteBounds.minX - SIDE_PADDING);
    const groupY = Math.round(absoluteBounds.minY - TOP_PADDING);
    const groupWidth = Math.round(
      Math.max(220, absoluteBounds.maxX - absoluteBounds.minX + SIDE_PADDING * 2)
    );
    const groupHeight = Math.round(
      Math.max(140, absoluteBounds.maxY - absoluteBounds.minY + TOP_PADDING + BOTTOM_PADDING)
    );

    const existingGroupCount = state.nodes.filter((node) => node.type === CANVAS_NODE_TYPES.group).length;
    const groupDisplayName = `组 ${existingGroupCount + 1}`;
    const groupNode = canvasNodeFactory.createNode(
      CANVAS_NODE_TYPES.group,
      { x: groupX, y: groupY },
      {
        label: groupDisplayName,
        displayName: groupDisplayName,
      }
    );
    groupNode.style = { width: groupWidth, height: groupHeight };
    groupNode.selected = true;

    const updatedMemberMap = new Map<string, CanvasNode>();
    for (const node of members) {
      const absolute = resolveAbsolutePosition(node, nodeMap);
      updatedMemberMap.set(node.id, {
        ...node,
        parentId: groupNode.id,
        extent: 'parent',
        position: {
          x: Math.round(absolute.x - groupX),
          y: Math.round(absolute.y - groupY),
        },
        selected: false,
      });
    }

    const firstMemberIndex = state.nodes.reduce((acc, node, index) => {
      if (!memberSet.has(node.id)) {
        return acc;
      }
      return acc === -1 ? index : Math.min(acc, index);
    }, -1);

    const nextNodes: CanvasNode[] = [];
    let insertedGroup = false;
    for (let index = 0; index < state.nodes.length; index += 1) {
      const node = state.nodes[index];
      if (!insertedGroup && index === firstMemberIndex) {
        nextNodes.push(groupNode);
        insertedGroup = true;
      }

      const updatedMember = updatedMemberMap.get(node.id);
      if (updatedMember) {
        nextNodes.push(updatedMember);
      } else {
        nextNodes.push({
          ...node,
          selected: false,
        });
      }
    }

    if (!insertedGroup) {
      nextNodes.push(groupNode);
    }

    set({
      nodes: nextNodes,
      selectedNodeId: groupNode.id,
      selectedNodeIds: [groupNode.id],
      activeToolDialog:
        state.activeToolDialog && memberSet.has(state.activeToolDialog.nodeId)
          ? null
          : state.activeToolDialog,
      history: {
        past: pushSnapshot(state.history.past, createSnapshot(state.nodes, state.edges)),
        future: [],
      },
      dragHistorySnapshot: null,
    });

    return groupNode.id;
  },

  ungroupNode: (groupNodeId) => {
    const state = get();
    const groupNode = state.nodes.find(
      (node) => node.id === groupNodeId && node.type === CANVAS_NODE_TYPES.group
    );
    if (!groupNode) {
      return false;
    }

    const nodeMap = new Map(state.nodes.map((node) => [node.id, node] as const));
    const children = state.nodes.filter((node) => node.parentId === groupNodeId);
    if (children.length === 0) {
      return false;
    }

    const nextNodes = state.nodes
      .filter((node) => node.id !== groupNodeId)
      .map((node) => {
        if (node.parentId !== groupNodeId) {
          return node;
        }

        const absolute = resolveAbsolutePosition(node, nodeMap);
        return {
          ...node,
          parentId: undefined,
          extent: undefined,
          position: {
            x: Math.round(absolute.x),
            y: Math.round(absolute.y),
          },
          selected: false,
        };
      });

    const nextEdges = state.edges.filter(
      (edge) => edge.source !== groupNodeId && edge.target !== groupNodeId
    );

    set({
      nodes: nextNodes,
      edges: nextEdges,
      selectedNodeId: state.selectedNodeId === groupNodeId ? null : state.selectedNodeId,
      selectedNodeIds: nextNodes.filter((node) => node.selected).map((node) => node.id),
      activeToolDialog:
        state.activeToolDialog?.nodeId === groupNodeId ? null : state.activeToolDialog,
      history: {
        past: pushSnapshot(state.history.past, createSnapshot(state.nodes, state.edges)),
        future: [],
      },
      dragHistorySnapshot: null,
    });

    return true;
  },

  deleteEdge: (edgeId) => {
    set((state) => {
      const hasEdge = state.edges.some((edge) => edge.id === edgeId);
      if (!hasEdge) {
        return {};
      }

      return {
        edges: state.edges.filter((edge) => edge.id !== edgeId),
        history: {
          past: pushSnapshot(state.history.past, createSnapshot(state.nodes, state.edges)),
          future: [],
        },
        dragHistorySnapshot: null,
      };
    });
  },

  setSelectedNode: (nodeId) => {
    set((state) => {
      const selectedNodeIds = state.nodes
        .filter((node) => Boolean(node.selected))
        .map((node) => node.id);
      const keepExistingMultiSelection = Boolean(
        nodeId
        && selectedNodeIds.length > 1
        && selectedNodeIds.includes(nodeId)
      );
      const nextSelectedNodeIds = keepExistingMultiSelection ? selectedNodeIds : nodeId ? [nodeId] : [];
      const hasSelectionChange =
        state.selectedNodeId !== nodeId
        || state.selectedNodeIds.length !== nextSelectedNodeIds.length
        || state.selectedNodeIds.some((selectedId, index) => selectedId !== nextSelectedNodeIds[index]);
      if (
        !hasSelectionChange
        && state.nodes.every((node) => node.selected === (nodeId === null ? false : node.id === nodeId))
      ) {
        return state;
      }

      return {
        selectedNodeId: nodeId,
        selectedNodeIds: nextSelectedNodeIds,
        nodes: keepExistingMultiSelection
          ? state.nodes
          : state.nodes.map((node) => {
            const selected = nodeId === null ? false : node.id === nodeId;
            return node.selected === selected ? node : { ...node, selected };
          }),
      };
    });
  },

  setSelectedNodes: (nodeIds) => {
    set((state) => {
      const selectedSet = new Set(nodeIds);
      const firstSelectedId = nodeIds.find((nodeId) => state.nodes.some((node) => node.id === nodeId)) ?? null;
      const nextSelectedNodeIds = nodeIds.filter((nodeId) => state.nodes.some((node) => node.id === nodeId));
      if (
        state.selectedNodeId === firstSelectedId
        && state.selectedNodeIds.length === nextSelectedNodeIds.length
        && state.selectedNodeIds.every((selectedId, index) => selectedId === nextSelectedNodeIds[index])
        && state.nodes.every((node) => node.selected === selectedSet.has(node.id))
      ) {
        return state;
      }
      return {
        selectedNodeId: firstSelectedId,
        selectedNodeIds: nextSelectedNodeIds,
        nodes: state.nodes.map((node) => {
          const selected = selectedSet.has(node.id);
          return node.selected === selected ? node : { ...node, selected };
        }),
      };
    });
  },

  openToolDialog: (dialog) => {
    set({ activeToolDialog: dialog });
  },

  closeToolDialog: () => {
    set({ activeToolDialog: null });
  },

  undo: () => {
    const state = get();
    const target = state.history.past[state.history.past.length - 1];
    if (!target) {
      return false;
    }

    const currentSnapshot = createSnapshot(state.nodes, state.edges);
    const nextPast = state.history.past.slice(0, -1);

    set({
      nodes: target.nodes,
      edges: target.edges,
      selectedNodeId: target.nodes.find((node) => node.selected)?.id ?? null,
      selectedNodeIds: target.nodes.filter((node) => node.selected).map((node) => node.id),
      activeToolDialog: resolveActiveToolDialog(state.activeToolDialog, target.nodes),
      history: {
        past: nextPast,
        future: pushSnapshot(state.history.future, currentSnapshot),
      },
      dragHistorySnapshot: null,
    });
    return true;
  },

  redo: () => {
    const state = get();
    const target = state.history.future[state.history.future.length - 1];
    if (!target) {
      return false;
    }

    const currentSnapshot = createSnapshot(state.nodes, state.edges);
    const nextFuture = state.history.future.slice(0, -1);

    set({
      nodes: target.nodes,
      edges: target.edges,
      selectedNodeId: target.nodes.find((node) => node.selected)?.id ?? null,
      selectedNodeIds: target.nodes.filter((node) => node.selected).map((node) => node.id),
      activeToolDialog: resolveActiveToolDialog(state.activeToolDialog, target.nodes),
      history: {
        past: pushSnapshot(state.history.past, currentSnapshot),
        future: nextFuture,
      },
      dragHistorySnapshot: null,
    });
    return true;
  },

  clearCanvas: () => {
    set((state) => {
      if (state.nodes.length === 0 && state.edges.length === 0) {
        return {};
      }

      return {
        nodes: [],
        edges: [],
        selectedNodeId: null,
        selectedNodeIds: [],
        activeToolDialog: null,
        history: {
          past: pushSnapshot(state.history.past, createSnapshot(state.nodes, state.edges)),
          future: [],
        },
        dragHistorySnapshot: null,
      };
    });
  },
}));
