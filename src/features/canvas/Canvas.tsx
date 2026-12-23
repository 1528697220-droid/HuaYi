import {
  useState,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  type ChangeEvent,
  type DragEvent as ReactDragEvent,
  type MouseEvent as ReactMouseEvent,
} from 'react';
import {
  ReactFlow,
  Background,
  MiniMap,
  BackgroundVariant,
  SelectionMode,
  useReactFlow,
  type Connection,
  type EdgeChange,
  type FinalConnectionState,
  type HandleType,
  type NodeChange,
  type OnConnectStartParams,
  type Viewport,
} from '@xyflow/react';
import { isTauri } from '@tauri-apps/api/core';
import { useTranslation } from 'react-i18next';
import { Box, Bot, Check, ChevronLeft, Clipboard, Copy, Edit3, Eye, FolderOpen, Grid3X3, ImageIcon, Keyboard, Layers3, Library, Link2, Maximize, Music, Plus, Save, Scissors, Trash2, Type, Unlink2, Video, X, ZoomIn, ZoomOut } from 'lucide-react';
import '@xyflow/react/dist/style.css';

import { useCanvasStore } from '@/stores/canvasStore';
import { useProjectStore } from '@/stores/projectStore';
import { getProviderApiKey, useSettingsStore } from '@/stores/settingsStore';
import { canvasAiGateway, canvasEventBus, canvasNodeFactory } from '@/features/canvas/application/canvasServices';
import {
  CANVAS_NODE_TYPES,
  type CanvasEdge,
  type CanvasNode,
  type CanvasNodeData,
  type CanvasNodeType,
  type CanvasImageResultItem,
  DEFAULT_NODE_WIDTH,
  EXPORT_RESULT_NODE_MIN_HEIGHT,
  EXPORT_RESULT_NODE_MIN_WIDTH,
  type ImageEditNodeData,
  type RoleImageVariant,
  type StoryboardFrameItem,
  type UploadImageNodeData,
  isStoryboardSplitNode,
} from '@/features/canvas/domain/canvasNodes';
import { resolveNodeDisplayName as resolveCanvasNodeDisplayName } from '@/features/canvas/domain/nodeDisplay';
import { prepareGeneratedImages } from '@/features/canvas/application/prepareGeneratedImages';
import { prepareNodeImageFromFile, readFileAsDataUrl, reduceAspectRatio, resolveImageDisplayUrl } from '@/features/canvas/application/imageData';
import {
  MEDIA_CARD_DEFAULT_WIDTH,
  resolveMediaCardDisplaySize,
} from '@/features/canvas/application/imageNodeSizing';
import {
  buildGenerationErrorReport,
  CURRENT_RUNTIME_SESSION_ID,
} from '@/features/canvas/application/generationErrorReport';
import { showErrorDialog } from '@/features/canvas/application/errorDialog';
import {
  getConnectMenuNodeTypes,
  nodeHasSourceHandle,
  nodeHasTargetHandle,
} from '@/features/canvas/domain/nodeRegistry';
import { persistImageSource } from '@/commands/image';
import { sendImageSourceToPhotoshop } from '@/commands/photoshop';
import { listCanvasAssets, revealManagedMediaInFolder, saveCanvasAsset, updateCanvasAssetCategory, type CanvasAssetCategory, type CanvasAssetRecord } from '@/commands/assetLibrary';
import { confirmMediaRemoval, removeLibraryAsset } from './application/removeLibraryAsset';
import { finishImageGeneration } from './application/imageGenerationState';
import { pollUniqueJobs, restoreSubmissionNodes } from './application/generationSubmission';
import { isHuayiImageJob } from './infrastructure/huayiImageJobs';
import { collectCanvasMedia } from './application/canvasMedia';
import { LocateFixed } from 'lucide-react';
import { isUncertainJob } from './application/generationOutcome';
import { nodeTypes } from './nodes';
import { edgeTypes } from './edges';
import { NodeSelectionMenu } from './NodeSelectionMenu';
import { DramaNodeLibrary } from './DramaNodeLibrary';
import { basicNodeMenuItems } from './dramaNodes';
import type { CanvasAssetType, PersistedCanvasAsset } from './assets/persistentAssets';
import { upsertCharacterCacheEntry } from './workflow/characterCache';
import { collectCanvasFragment, duplicateCanvasFragment } from './application/canvasFragment';
import { registerCanvasCapture } from '@/features/project/projectSaveGuard';
import { buildStructuredScriptStatus } from './workflow/structuredScript';
import { NodeToolDialog } from './ui/NodeToolDialog';
import { AgentPanel } from '@/features/agent/AgentPanel';
import type { AgentAttachment } from '@/features/agent/types';
import { ImageViewerModal } from './ui/ImageViewerModal';
import { PanoramaViewerModal } from './ui/PanoramaViewerModal';
import { DirectorDeskModal } from '@/features/directorDesk/DirectorDeskModal';
import { copyDirectorScene } from '@/features/directorDesk/editor/store/directorStore';
import i18n from '@/i18n';
import {
  DIRECTOR_DESK_CAPTURES_ADDED_EVENT,
  DIRECTOR_DESK_CAPTURES_SENT_EVENT,
  type DirectorDeskCaptureAddedDetail,
  type DirectorDeskCaptureBatchDetail,
} from '@/features/directorDesk/editor/io/hostBridge';
import { DIRECTOR_DESK_OPEN_EVENT } from './nodes/DirectorDeskNode';

const DEFAULT_VIEWPORT: Viewport = { x: 0, y: 0, zoom: 1 };
const CANVAS_SNAP_GRID: [number, number] = [24, 24];
const EMPTY_RENDERED_EDGES: CanvasEdge[] = [];
const IMPORTED_ASSET_IMAGE_FALLBACK_SIZE = { width: 768, height: 432 };
const IMPORTED_ASSET_VIDEO_SIZE = { width: 768, height: 432 };
const NODE_ALIGNMENT_SNAP_THRESHOLD = 14;
const NODE_ALIGNMENT_GAP = 24;
const STORYBOARD_FRAME_DROP_SNAP_THRESHOLD = 24;
const ORIGINAL_ROLE_VARIANT_ID = 'role-variant-original';
const UPLOAD_MATERIAL_ACCEPT = 'image/*,video/*,audio/*,.txt,.md,.json,.pdf,.doc,.docx,.ppt,.pptx,.xls,.xlsx,.csv,.zip';
const MAX_INLINE_UPLOAD_MATERIAL_BYTES = 80 * 1024 * 1024;
const CTRL_MULTI_SELECT_LOCK_MS = 220;
const ASSET_SAVE_CATEGORY_OPTIONS: Array<{ value: CanvasAssetCategory; label: string }> = [
  { value: 'role', label: '角色' },
  { value: 'scene', label: '场景' },
  { value: 'tool', label: '道具' },
  { value: 'audio', label: '音频' },
  { value: 'other', label: '其他' },
];

interface PendingConnectStart {
  nodeId: string;
  handleType: HandleType;
  start?: {
    x: number;
    y: number;
  };
}

interface PreviewConnectionVisual {
  d: string;
  stroke: string;
  strokeWidth: number;
  strokeLinecap: 'butt' | 'round' | 'square';
  left: number;
  top: number;
  width: number;
  height: number;
}

interface NodeAlignmentGuide {
  id: string;
  orientation: 'vertical' | 'horizontal';
  position: number;
  start: number;
  end: number;
}

interface StoryboardFrameDropTarget {
  storyboardNodeId: string;
  frameId: string;
  clientRect: {
    left: number;
    top: number;
    width: number;
    height: number;
  };
}

interface StoryboardBackfillTarget {
  storyboardNodeId: string;
  frameId: string;
  exactSource: boolean;
}

interface ParseImageResultOptions {
  allowDuplicateUrls?: boolean;
}

interface SavableNodeAsset {
  source: string;
  mediaType: CanvasAssetType | 'file';
  name: string;
  metadata?: Record<string, unknown>;
}

type ManagedMediaType = CanvasAssetType | 'file';

interface ManagedMediaItem {
  sourceCanvasId?: string;
  primary?: boolean;
  id: string;
  url: string;
  type: ManagedMediaType;
  name: string;
  source: string;
  sourceNodeId?: string;
  filePath?: string;
  assetId?: string;
  category?: CanvasAssetCategory;
  createdAt?: number;
  size?: number;
  mimeType?: string;
  metadata?: Record<string, unknown> | null;
}

type AssetPagePurpose = 'canvas' | 'agent';

function toAgentAttachment(item: ManagedMediaItem): AgentAttachment {
  const type = item.type === 'image' || item.type === 'video' || item.type === 'audio'
    ? item.type
    : 'file';
  return {
    id: `agent-attachment-${item.assetId ?? item.id}`,
    name: item.name,
    type,
    source: item.url || item.filePath || '',
    mimeType: item.mimeType,
    size: item.size,
    assetId: item.assetId,
  };
}

interface ManagedMediaContextMenuState {
  item: ManagedMediaItem;
  x: number;
  y: number;
}

interface ClipboardSnapshot {
  nodes: CanvasNode[];
  edges: CanvasEdge[];
}

interface DuplicateOptions {
  explicitOffset?: { x: number; y: number };
  disableOffsetIteration?: boolean;
  suppressSelect?: boolean;
  suppressPersist?: boolean;
  includeExternalEdges?: boolean;
  titleSuffix?: string;
}

interface DuplicateResult {
  firstNodeId: string | null;
  idMap: Map<string, string>;
}

interface NodeImageSource {
  imageUrl: string;
  previewImageUrl: string | null;
  aspectRatio: string;
  sourceFileName: string | null;
}

interface DirectorDeskPanoramaPayload {
  edgeId?: string;
  sourceNodeId?: string;
  imageUrl: string;
  fileName?: string | null;
}

const ALT_DRAG_COPY_Z_INDEX = 2000;
const GENERATION_JOB_POLL_INTERVAL_MS = 1400;

function isTerminalGenerationJobError(message: string): boolean {
  const normalized = message.trim().toLowerCase();
  return normalized.includes('(1505)')
    || normalized.includes('(1519)')
    || normalized.includes('realpersonmode')
    || normalized.includes('real-person content')
    || normalized.includes('current mode does not support real-person')
    || message.includes('当前模式不支持真人素材')
    || message.includes('输出视频可能涉及版权限制')
    || message.includes('内容处理过程中发生异常')
    || normalized.includes('copyright restrictions')
    || normalized.includes('task failed')
    || normalized.includes('task_failed')
    || normalized.includes('create_failed')
    || normalized.includes('insufficient balance')
    || normalized.includes('insufficient credit')
    || normalized.includes('insufficient credits')
    || normalized.includes('insufficient quota')
    || normalized.includes('not enough balance')
    || normalized.includes('not enough credit')
    || normalized.includes('not enough credits')
    || normalized.includes('no credit')
    || normalized.includes('no credits')
    || normalized.includes('out of credit')
    || normalized.includes('out of credits')
    || normalized.includes('quota exceeded')
    || normalized.includes('credit balance')
    || normalized.includes('account balance')
    || normalized.includes('payment required')
    || normalized.includes('billing')
    || normalized.includes('recharge')
    || normalized.includes('402')
    || message.includes('余额不足')
    || message.includes('余额不够')
    || message.includes('余额已用完')
    || message.includes('余额�?')
    || message.includes('余额为0')
    || message.includes('无余额')
    || message.includes('没有余额')
    || message.includes('没余额')
    || message.includes('额度不足')
    || message.includes('额度已用完')
    || message.includes('额度不够')
    || message.includes('积分不足')
    || message.includes('积分不够')
    || message.includes('点数不足')
    || message.includes('点数不够')
    || message.includes('请充值')
    || message.includes('需要充值');
}

interface GenerationStoryboardMetadata {
  gridRows: number;
  gridCols: number;
  frameNotes: string[];
}

const IMAGE_RESULT_URL_KEYS = [
  'url',
  'imageUrl',
  'image_url',
  'outputUrl',
  'output_url',
  'downloadUrl',
  'download_url',
  'sourceUrl',
  'source_url',
] as const;

function isLikelyImageResultSource(value: string): boolean {
  const trimmed = value.trim();
  if (!trimmed) {
    return false;
  }
  if (trimmed.startsWith('data:image/')) {
    return trimmed.includes(';base64,') || trimmed.includes(',');
  }
  if (/^https?:\/\//i.test(trimmed)) {
    return true;
  }
  if (/^file:\/\//i.test(trimmed)) {
    return true;
  }
  if (/^[A-Za-z]:[\\/]/.test(trimmed) || trimmed.startsWith('\\\\') || trimmed.startsWith('/')) {
    return true;
  }
  return false;
}

function appendImageResultItem(
  output: CanvasImageResultItem[],
  seen: Set<string>,
  rawUrl: unknown,
  rawItem?: Record<string, unknown>,
  options?: ParseImageResultOptions
): void {
  const imageUrl = typeof rawUrl === 'string' ? rawUrl.trim() : '';
  if (!isLikelyImageResultSource(imageUrl) || (!options?.allowDuplicateUrls && seen.has(imageUrl))) {
    return;
  }
  if (!options?.allowDuplicateUrls) {
    seen.add(imageUrl);
  }
  const previewImageUrl =
    typeof rawItem?.previewImageUrl === 'string' && rawItem.previewImageUrl.trim()
      ? rawItem.previewImageUrl.trim()
      : typeof rawItem?.preview_url === 'string' && rawItem.preview_url.trim()
        ? rawItem.preview_url.trim()
        : typeof rawItem?.thumbUrl === 'string' && rawItem.thumbUrl.trim()
          ? rawItem.thumbUrl.trim()
          : typeof rawItem?.thumb_url === 'string' && rawItem.thumb_url.trim()
            ? rawItem.thumb_url.trim()
            : null;
  output.push({
    imageUrl,
    previewImageUrl,
    sourceUrl:
      typeof rawItem?.sourceUrl === 'string' && rawItem.sourceUrl.trim()
        ? rawItem.sourceUrl.trim()
        : imageUrl,
    thumbUrl:
      typeof rawItem?.thumbUrl === 'string' && rawItem.thumbUrl.trim()
        ? rawItem.thumbUrl.trim()
        : previewImageUrl,
    localPath:
      typeof rawItem?.localPath === 'string' && rawItem.localPath.trim()
        ? rawItem.localPath.trim()
        : null,
  });
}

function collectImageResultItemsFromValue(
  value: unknown,
  output: CanvasImageResultItem[],
  seen: Set<string>,
  depth = 0,
  options?: ParseImageResultOptions
): void {
  if (depth > 8 || value == null) {
    return;
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) {
      return;
    }
    if ((trimmed.startsWith('[') && trimmed.endsWith(']')) || (trimmed.startsWith('{') && trimmed.endsWith('}'))) {
      try {
        collectImageResultItemsFromValue(JSON.parse(trimmed), output, seen, depth + 1, options);
        return;
      } catch {
        // fall through and treat it as a direct URL
      }
    }
    appendImageResultItem(output, seen, trimmed, undefined, options);
    return;
  }
  if (Array.isArray(value)) {
    value.forEach((item) => collectImageResultItemsFromValue(item, output, seen, depth + 1, options));
    return;
  }
  if (typeof value !== 'object') {
    return;
  }
  const record = value as Record<string, unknown>;
  for (const key of IMAGE_RESULT_URL_KEYS) {
    if (typeof record[key] === 'string') {
      appendImageResultItem(output, seen, record[key], record, options);
      return;
    }
  }
  if (typeof record.b64_json === 'string' && record.b64_json.trim()) {
    appendImageResultItem(output, seen, `data:image/png;base64,${record.b64_json.trim()}`, record, options);
    return;
  }
  for (const key of ['images', 'imageUrls', 'image_urls', 'results', 'result', 'data', 'output', 'outputs', 'payload']) {
    if (record[key] != null) {
      collectImageResultItemsFromValue(record[key], output, seen, depth + 1, options);
    }
  }
}

function parseImageResultItems(result: string, options?: ParseImageResultOptions): CanvasImageResultItem[] {
  const items: CanvasImageResultItem[] = [];
  collectImageResultItemsFromValue(result, items, new Set(), 0, options);
  return items;
}

function getNodeSize(node: CanvasNode): { width: number; height: number } {
  const styleWidth = typeof node.style?.width === 'number' ? node.style.width : null;
  const styleHeight = typeof node.style?.height === 'number' ? node.style.height : null;
  return {
    width: node.measured?.width ?? styleWidth ?? DEFAULT_NODE_WIDTH,
    height: node.measured?.height ?? styleHeight ?? 200,
  };
}

function findNodeIdFromDropTarget(target: EventTarget | null): string | null {
  const element = target instanceof HTMLElement
    ? target.closest<HTMLElement>('.react-flow__node[data-id]')
    : null;
  return element?.dataset.id ?? null;
}

function hasRectCollision(
  candidateRect: { x: number; y: number; width: number; height: number },
  nodes: CanvasNode[],
  ignoreNodeIds: Set<string>
): boolean {
  const margin = 18;
  return nodes.some((node) => {
    if (ignoreNodeIds.has(node.id)) {
      return false;
    }
    const size = getNodeSize(node);
    return (
      candidateRect.x < node.position.x + size.width + margin &&
      candidateRect.x + candidateRect.width + margin > node.position.x &&
      candidateRect.y < node.position.y + size.height + margin &&
      candidateRect.y + candidateRect.height + margin > node.position.y
    );
  });
}

function resolveFreeCanvasPosition(
  requestedPosition: { x: number; y: number },
  size: { width: number; height: number },
  existingNodes: CanvasNode[],
  ignoreNodeIds: Set<string> = new Set()
): { x: number; y: number } {
  if (!hasRectCollision({ ...requestedPosition, ...size }, existingNodes, ignoreNodeIds)) {
    return requestedPosition;
  }

  const stepX = Math.max(size.width + 40, 160);
  const stepY = Math.max(size.height + 40, 120);
  let best: { x: number; y: number; score: number } | null = null;

  const evaluate = (x: number, y: number) => {
    if (hasRectCollision({ x, y, ...size }, existingNodes, ignoreNodeIds)) {
      return;
    }
    const score = Math.hypot(x - requestedPosition.x, y - requestedPosition.y);
    if (!best || score < best.score) {
      best = { x, y, score };
    }
  };

  for (let ring = 1; ring <= 12; ring += 1) {
    for (let dx = -ring; dx <= ring; dx += 1) {
      evaluate(requestedPosition.x + dx * stepX, requestedPosition.y - ring * stepY);
      evaluate(requestedPosition.x + dx * stepX, requestedPosition.y + ring * stepY);
    }
    for (let dy = -ring + 1; dy <= ring - 1; dy += 1) {
      evaluate(requestedPosition.x - ring * stepX, requestedPosition.y + dy * stepY);
      evaluate(requestedPosition.x + ring * stepX, requestedPosition.y + dy * stepY);
    }
    if (best) {
      break;
    }
  }

  return best ?? {
    x: requestedPosition.x + stepX,
    y: requestedPosition.y + stepY,
  };
}

function snapValueToGrid(value: number, gridSize: number): number {
  return Math.round(value / gridSize) * gridSize;
}

function getParentAbsoluteOffset(
  parentId: string | null | undefined,
  allNodes: CanvasNode[]
): { x: number; y: number } {
  if (!parentId) {
    return { x: 0, y: 0 };
  }

  let x = 0;
  let y = 0;
  let currentParentId: string | null | undefined = parentId;
  const visited = new Set<string>();

  while (currentParentId && !visited.has(currentParentId)) {
    visited.add(currentParentId);
    const parentNode = allNodes.find((node) => node.id === currentParentId);
    if (!parentNode) {
      break;
    }
    x += parentNode.position.x;
    y += parentNode.position.y;
    currentParentId = parentNode.parentId;
  }

  return { x, y };
}

function resolveNodeAlignmentSnap(
  movingNode: CanvasNode,
  allNodes: CanvasNode[],
  movingNodeIds: Set<string>
): {
  position: { x: number; y: number };
  guides: NodeAlignmentGuide[];
} {
  const movingSize = getNodeSize(movingNode);
  const movingRect = {
    left: movingNode.position.x,
    right: movingNode.position.x + movingSize.width,
    centerX: movingNode.position.x + movingSize.width / 2,
    top: movingNode.position.y,
    bottom: movingNode.position.y + movingSize.height,
    centerY: movingNode.position.y + movingSize.height / 2,
  };

  let bestX: { delta: number; target: number; guideStart: number; guideEnd: number } | null = null;
  let bestY: { delta: number; target: number; guideStart: number; guideEnd: number } | null = null;

  for (const targetNode of allNodes) {
    if (movingNodeIds.has(targetNode.id) || targetNode.hidden) {
      continue;
    }
    if (movingNode.parentId !== targetNode.parentId) {
      continue;
    }

    const targetSize = getNodeSize(targetNode);
    const targetRect = {
      left: targetNode.position.x,
      right: targetNode.position.x + targetSize.width,
      centerX: targetNode.position.x + targetSize.width / 2,
      top: targetNode.position.y,
      bottom: targetNode.position.y + targetSize.height,
      centerY: targetNode.position.y + targetSize.height / 2,
    };

    const xCandidates = [
      { delta: targetRect.left - movingRect.left, target: targetRect.left, guideStart: Math.min(movingRect.top, targetRect.top), guideEnd: Math.max(movingRect.bottom, targetRect.bottom) },
      { delta: targetRect.right - movingRect.right, target: targetRect.right, guideStart: Math.min(movingRect.top, targetRect.top), guideEnd: Math.max(movingRect.bottom, targetRect.bottom) },
      { delta: targetRect.centerX - movingRect.centerX, target: targetRect.centerX, guideStart: Math.min(movingRect.top, targetRect.top), guideEnd: Math.max(movingRect.bottom, targetRect.bottom) },
      { delta: targetRect.left - NODE_ALIGNMENT_GAP - movingRect.right, target: targetRect.left - NODE_ALIGNMENT_GAP, guideStart: Math.min(movingRect.top, targetRect.top), guideEnd: Math.max(movingRect.bottom, targetRect.bottom) },
      { delta: targetRect.right + NODE_ALIGNMENT_GAP - movingRect.left, target: targetRect.right + NODE_ALIGNMENT_GAP, guideStart: Math.min(movingRect.top, targetRect.top), guideEnd: Math.max(movingRect.bottom, targetRect.bottom) },
    ];

    const yCandidates = [
      { delta: targetRect.top - movingRect.top, target: targetRect.top, guideStart: Math.min(movingRect.left, targetRect.left), guideEnd: Math.max(movingRect.right, targetRect.right) },
      { delta: targetRect.bottom - movingRect.bottom, target: targetRect.bottom, guideStart: Math.min(movingRect.left, targetRect.left), guideEnd: Math.max(movingRect.right, targetRect.right) },
      { delta: targetRect.centerY - movingRect.centerY, target: targetRect.centerY, guideStart: Math.min(movingRect.left, targetRect.left), guideEnd: Math.max(movingRect.right, targetRect.right) },
      { delta: targetRect.top - NODE_ALIGNMENT_GAP - movingRect.bottom, target: targetRect.top - NODE_ALIGNMENT_GAP, guideStart: Math.min(movingRect.left, targetRect.left), guideEnd: Math.max(movingRect.right, targetRect.right) },
      { delta: targetRect.bottom + NODE_ALIGNMENT_GAP - movingRect.top, target: targetRect.bottom + NODE_ALIGNMENT_GAP, guideStart: Math.min(movingRect.left, targetRect.left), guideEnd: Math.max(movingRect.right, targetRect.right) },
    ];

    for (const candidate of xCandidates) {
      if (
        Math.abs(candidate.delta) <= NODE_ALIGNMENT_SNAP_THRESHOLD
        && (!bestX || Math.abs(candidate.delta) < Math.abs(bestX.delta))
      ) {
        bestX = candidate;
      }
    }

    for (const candidate of yCandidates) {
      if (
        Math.abs(candidate.delta) <= NODE_ALIGNMENT_SNAP_THRESHOLD
        && (!bestY || Math.abs(candidate.delta) < Math.abs(bestY.delta))
      ) {
        bestY = candidate;
      }
    }
  }

  const guides: NodeAlignmentGuide[] = [];
  const parentOffset = getParentAbsoluteOffset(movingNode.parentId, allNodes);
  if (bestX) {
    guides.push({
      id: `v-${Math.round(bestX.target + parentOffset.x)}-${Math.round(bestX.guideStart + parentOffset.y)}-${Math.round(bestX.guideEnd + parentOffset.y)}`,
      orientation: 'vertical',
      position: bestX.target + parentOffset.x,
      start: bestX.guideStart + parentOffset.y,
      end: bestX.guideEnd + parentOffset.y,
    });
  }
  if (bestY) {
    guides.push({
      id: `h-${Math.round(bestY.target + parentOffset.y)}-${Math.round(bestY.guideStart + parentOffset.x)}-${Math.round(bestY.guideEnd + parentOffset.x)}`,
      orientation: 'horizontal',
      position: bestY.target + parentOffset.y,
      start: bestY.guideStart + parentOffset.x,
      end: bestY.guideEnd + parentOffset.x,
    });
  }

  const gridX = CANVAS_SNAP_GRID[0];
  const gridY = CANVAS_SNAP_GRID[1];
  return {
    position: {
      x: bestX ? movingNode.position.x + bestX.delta : snapValueToGrid(movingNode.position.x, gridX),
      y: bestY ? movingNode.position.y + bestY.delta : snapValueToGrid(movingNode.position.y, gridY),
    },
    guides,
  };
}

function areNodeAlignmentGuidesEqual(
  previous: NodeAlignmentGuide[],
  next: NodeAlignmentGuide[]
): boolean {
  if (previous.length !== next.length) {
    return false;
  }
  return previous.every((guide, index) => {
    const candidate = next[index];
    return Boolean(
      candidate
      && guide.id === candidate.id
      && guide.orientation === candidate.orientation
      && guide.position === candidate.position
      && guide.start === candidate.start
      && guide.end === candidate.end
    );
  });
}

function cloneNodeData<T>(value: T): T {
  if (typeof structuredClone === 'function') {
    return structuredClone(value);
  }
  return JSON.parse(JSON.stringify(value)) as T;
}

function prepareDuplicatedNodeData(node: CanvasNode): CanvasNodeData {
  const nextData = cloneNodeData(node.data);
  const record = nextData as Record<string, unknown>;
  if (node.type === CANVAS_NODE_TYPES.directorDesk) {
    try {
      record.directorDeskInstanceId = copyDirectorScene(String(record.directorDeskInstanceId || node.id));
    } catch {
      record.directorDeskInstanceId = null;
      void showErrorDialog(i18n.t('canvas.directorCopyFailed'), i18n.t('common.error'));
    }
  }
  delete record.generationRequestId;
  delete record.generationUnconfirmed;
  delete record.generationUnconfirmedJobIds;
  if ('isGenerating' in record) {
    (nextData as { isGenerating?: boolean }).isGenerating = false;
  }
  if ('generationStartedAt' in record) {
    (nextData as { generationStartedAt?: number | null }).generationStartedAt = null;
  }
  if ('generationJobId' in record) {
    (nextData as { generationJobId?: string | null }).generationJobId = null;
    record.generationJobIds = [];
    delete record.generationRetryPayload;
    delete record.generationRetryCount;
    delete record.generationExpectedResultCount;
  }
  if ('generationProviderId' in record) {
    (nextData as { generationProviderId?: string | null }).generationProviderId = null;
  }
  if ('generationClientSessionId' in record) {
    (nextData as { generationClientSessionId?: string | null }).generationClientSessionId = null;
  }
  if ('generationStoryboardMetadata' in record) {
    (nextData as { generationStoryboardMetadata?: unknown }).generationStoryboardMetadata = undefined;
  }
  if ('generationError' in record) {
    (nextData as { generationError?: string | null }).generationError = null;
  }
  if ('generationErrorDetails' in record) {
    (nextData as { generationErrorDetails?: string | null }).generationErrorDetails = null;
  }
  if ('generationDebugContext' in record) {
    (nextData as { generationDebugContext?: unknown }).generationDebugContext = undefined;
  }
  return nextData;
}

function appendNodeTitleSuffix(data: CanvasNodeData, suffix: string, fallbackTitle = ''): CanvasNodeData {
  const trimmedSuffix = suffix.trim();
  if (!trimmedSuffix) {
    return data;
  }

  const nextData = cloneNodeData(data);
  const record = nextData as Record<string, unknown>;
  const currentTitle = typeof record.displayName === 'string' && record.displayName.trim()
    ? record.displayName.trim()
    : typeof record.label === 'string' && record.label.trim()
      ? record.label.trim()
      : typeof record.title === 'string' && record.title.trim()
        ? record.title.trim()
        : fallbackTitle.trim();

  if (currentTitle) {
    const baseTitle = currentTitle.replace(/\s+(复制|副本)$/u, '').trim() || currentTitle;
    record.displayName = `${baseTitle} ${trimmedSuffix}`;
  }

  return nextData;
}

function isEditableElement(element: HTMLElement | null): boolean {
  if (!element) {
    return false;
  }
  const tagName = element.tagName.toLowerCase();
  return tagName === 'input' || tagName === 'textarea' || tagName === 'select' || element.isContentEditable;
}

function isTypingTarget(target: EventTarget | null): boolean {
  return isEditableElement(target instanceof HTMLElement ? target : null);
}

function isKeyboardShortcutKey(event: KeyboardEvent, key: string, code: string): boolean {
  return event.key.toLowerCase() === key || event.code === code;
}

function isScrollableTextEditWheelTarget(target: EventTarget | null): boolean {
  const element = target instanceof HTMLElement ? target : null;
  const editable = element?.closest<HTMLElement>('textarea, [contenteditable="true"]');
  if (!editable) {
    return false;
  }
  return editable.scrollHeight > editable.clientHeight || editable.scrollWidth > editable.clientWidth;
}

function isCanvasWheelIgnoredTarget(target: EventTarget | null): boolean {
  const element = target instanceof HTMLElement ? target : null;
  if (!element) {
    return false;
  }
  return Boolean(
    element.closest(
      'input, textarea, select, [contenteditable="true"], .nowheel, [data-canvas-editor-popover="true"]'
    )
  ) || isScrollableTextEditWheelTarget(target);
}

function resolveClipboardImageFile(event: ClipboardEvent): File | null {
  const clipboardItems = event.clipboardData?.items;
  if (clipboardItems) {
    for (const item of Array.from(clipboardItems)) {
      if (!item.type.startsWith('image/')) {
        continue;
      }

      const file = item.getAsFile();
      if (!file) {
        continue;
      }

      const existingName = typeof file.name === 'string' ? file.name.trim() : '';
      if (existingName) {
        return file;
      }

      const subtype = item.type.split('/')[1]?.split('+')[0] || 'png';
      return new File([file], `pasted-image.${subtype}`, {
        type: file.type || item.type,
        lastModified: Date.now(),
      });
    }
  }

  // 从资源管理器 Ctrl+C 复制的图片文件：只在 files 里，items 里没有 image/* 项。
  // 截图工具、浏览器"复制图片"走上面的 items 分支，这里只是兜底。
  for (const file of Array.from(event.clipboardData?.files ?? [])) {
    if (file.type.startsWith('image/')) {
      return file;
    }
  }

  return null;
}

function isReplaceableImageNode(node: CanvasNode | null | undefined): node is CanvasNode {
  return Boolean(node && (
    node.type === CANVAS_NODE_TYPES.imageEdit
    || node.type === CANVAS_NODE_TYPES.exportImage
    || node.type === CANVAS_NODE_TYPES.upload
    || node.type === CANVAS_NODE_TYPES.storyboardGen
  ));
}

function isImageSourceNode(node: CanvasNode | null | undefined): boolean {
  if (!isReplaceableImageNode(node)) {
    return false;
  }
  return Boolean(getNodeImageSource(node));
}

function distanceFromPointToRect(
  point: { x: number; y: number },
  rect: DOMRect
): number {
  const clampedX = Math.max(rect.left, Math.min(point.x, rect.right));
  const clampedY = Math.max(rect.top, Math.min(point.y, rect.bottom));
  return Math.hypot(point.x - clampedX, point.y - clampedY);
}

function resolveUploadMaterialType(file: File): NonNullable<UploadImageNodeData['mediaType']> {
  if (file.type.startsWith('image/')) return 'image';
  if (file.type.startsWith('video/')) return 'video';
  if (file.type.startsWith('audio/')) return 'audio';
  return 'file';
}

function hasExternalDroppedFiles(dataTransfer: DataTransfer): boolean {
  return dataTransfer.types.includes('Files') || dataTransfer.files.length > 0;
}

function resolveExternalDroppedFiles(dataTransfer: DataTransfer): File[] {
  const directFiles = Array.from(dataTransfer.files ?? []).filter((file) => file.size > 0 || file.name);
  if (directFiles.length > 0) {
    return directFiles;
  }

  return Array.from(dataTransfer.items ?? [])
    .filter((item) => item.kind === 'file')
    .map((item) => item.getAsFile())
    .filter((file): file is File => Boolean(file && (file.size > 0 || file.name)));
}

function resolveDroppedUploadDisplayName(file: File, mediaType: NonNullable<UploadImageNodeData['mediaType']>): string {
  const name = file.name.trim();
  const prefix = mediaType === 'image'
    ? '导入图片'
    : mediaType === 'video'
      ? '导入视频'
      : mediaType === 'audio'
        ? '导入音频'
        : '导入文件';
  return name ? `${prefix}：${name}` : `${prefix}素材`;
}

async function prepareUploadMaterialData(file: File): Promise<Partial<UploadImageNodeData>> {
  const materialType = resolveUploadMaterialType(file);
  if (materialType === 'image') {
    const prepared = await prepareNodeImageFromFile(file);
    return {
      displayName: resolveDroppedUploadDisplayName(file, materialType),
      mediaType: 'image',
      imageUrl: prepared.imageUrl,
      previewImageUrl: prepared.previewImageUrl,
      videoUrl: null,
      audioUrl: null,
      fileUrl: null,
      aspectRatio: prepared.aspectRatio || '1:1',
      sourceFileName: file.name || null,
      sourceMimeType: file.type || null,
      sourceFileSize: file.size,
    };
  }

  const tauriFilePath = (file as File & { path?: string }).path;
  const normalizedPath = typeof tauriFilePath === 'string' ? tauriFilePath.trim() : '';
  if (!normalizedPath && file.size > MAX_INLINE_UPLOAD_MATERIAL_BYTES) {
    throw new Error('素材文件过大，请换较小文件或使用素材库上传。');
  }
  const materialUrl = normalizedPath || await readFileAsDataUrl(file);
  return {
    displayName: resolveDroppedUploadDisplayName(file, materialType),
    mediaType: materialType,
    imageUrl: null,
    previewImageUrl: null,
    videoUrl: materialType === 'video' ? materialUrl : null,
    audioUrl: materialType === 'audio' ? materialUrl : null,
    fileUrl: materialType === 'file' ? materialUrl : null,
    aspectRatio: materialType === 'video' ? '16:9' : '1:1',
    sourceFileName: file.name || null,
    sourceMimeType: file.type || null,
    sourceFileSize: file.size,
  };
}

function getNodeImageSource(node: CanvasNode, imageIndex?: number): NodeImageSource | null {
  const data = node.data as Record<string, unknown>;
  const rawImages = Array.isArray(data.images) ? data.images : [];
  const requestedIndex = Number.isFinite(imageIndex)
    ? Math.max(0, Math.round(Number(imageIndex)))
    : Math.max(0, Math.round(Number(data.mainImageIndex ?? 0) || 0));
  const selectedImage = rawImages[requestedIndex];
  const selectedImageRecord = selectedImage && typeof selectedImage === 'object'
    ? selectedImage as Record<string, unknown>
    : null;
  const imageUrl = typeof selectedImageRecord?.imageUrl === 'string' && selectedImageRecord.imageUrl.trim()
    ? selectedImageRecord.imageUrl.trim()
    : typeof data.imageUrl === 'string'
      ? data.imageUrl.trim()
      : '';
  if (!imageUrl) {
    return null;
  }
  const previewImageUrl = typeof selectedImageRecord?.previewImageUrl === 'string' && selectedImageRecord.previewImageUrl.trim()
    ? selectedImageRecord.previewImageUrl.trim()
    : typeof data.previewImageUrl === 'string' && data.previewImageUrl.trim()
      ? data.previewImageUrl.trim()
      : null;
  const aspectRatio = typeof data.aspectRatio === 'string' && data.aspectRatio.trim()
    ? data.aspectRatio.trim()
    : '1:1';
  const sourceFileName = typeof data.sourceFileName === 'string' && data.sourceFileName.trim()
    ? data.sourceFileName.trim()
    : null;
  return { imageUrl, previewImageUrl, aspectRatio, sourceFileName };
}

function isStoryboardFrameEmpty(frame: StoryboardFrameItem): boolean {
  return !frame.imageUrl && !frame.previewImageUrl;
}

function getStringField(data: Record<string, unknown>, key: string): string | null {
  const value = data[key];
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

function getNullableStringField(data: Record<string, unknown>, key: string): string | null {
  const value = data[key];
  return typeof value === 'string' ? value : null;
}

function getNullableNumberField(data: Record<string, unknown>, key: string): number | null {
  const value = data[key];
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function isRoleAssetMetadata(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === 'object' && (value as Record<string, unknown>).kind === 'roleImageCard');
}

function sanitizeRoleImageVariants(value: unknown): RoleImageVariant[] {
  if (!Array.isArray(value)) {
    return [];
  }
  const allowedSources = new Set(['assetExtract', 'manual', 'generated', 'original']);
  return value
    .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
    .map((item): RoleImageVariant | null => {
      const id = getStringField(item, 'id');
      if (!id) {
        return null;
      }
      const sourceValue = getStringField(item, 'source') ?? 'manual';
      const source = allowedSources.has(sourceValue) ? sourceValue as RoleImageVariant['source'] : 'manual';
      const variant: RoleImageVariant = {
        id,
        title: getStringField(item, 'title') ?? '角色造型',
        description: getNullableStringField(item, 'description') ?? '',
        prompt: getNullableStringField(item, 'prompt') ?? '',
        imageUrl: getNullableStringField(item, 'imageUrl'),
        previewImageUrl: getNullableStringField(item, 'previewImageUrl'),
        source,
        createdAt: getStringField(item, 'createdAt') ?? new Date().toISOString(),
        sourceImageUrl: getNullableStringField(item, 'sourceImageUrl'),
        isGenerating: false,
        generationError: null,
      };
      return variant;
    })
    .filter((item): item is RoleImageVariant => Boolean(item));
}

function buildRoleAssetMetadata(node: CanvasNode, data: Record<string, unknown>): Record<string, unknown> | undefined {
  if (node.type !== CANVAS_NODE_TYPES.imageEdit || data.imageCardType !== 'roleImage') {
    return undefined;
  }
  const roleImageVariants = sanitizeRoleImageVariants(data.roleImageVariants);
  const metadata: Record<string, unknown> = {
    kind: 'roleImageCard',
    version: 1,
    displayName: getStringField(data, 'displayName') ?? getStringField(data, 'sourceFileName') ?? node.id,
    imageCardType: 'roleImage',
    prompt: getNullableStringField(data, 'prompt') ?? '',
    requestAspectRatio: getNullableStringField(data, 'requestAspectRatio') ?? null,
    aspectRatio: getNullableStringField(data, 'aspectRatio') ?? null,
    size: getNullableStringField(data, 'size') ?? null,
    roleImageVariants,
    activeRoleImageVariantId: getNullableStringField(data, 'activeRoleImageVariantId'),
    voiceUrl: getNullableStringField(data, 'voiceUrl'),
    voiceFileName: getNullableStringField(data, 'voiceFileName'),
    voiceMimeType: getNullableStringField(data, 'voiceMimeType'),
    voiceFileSize: getNullableNumberField(data, 'voiceFileSize'),
    voicePresetProvider: getNullableStringField(data, 'voicePresetProvider'),
    voicePresetId: getNullableStringField(data, 'voicePresetId'),
    voicePresetName: getNullableStringField(data, 'voicePresetName'),
    voicePresetPreviewUrl: getNullableStringField(data, 'voicePresetPreviewUrl'),
  };
  if (data.extraParams && typeof data.extraParams === 'object') {
    metadata.extraParams = data.extraParams;
  }
  if (typeof data.workflowStyleScope === 'string') {
    metadata.workflowStyleScope = data.workflowStyleScope;
  }
  if (typeof data.workflowStyleInlinePrompt === 'boolean') {
    metadata.workflowStyleInlinePrompt = data.workflowStyleInlinePrompt;
  }
  return metadata;
}

function restoreRoleAssetVariants(metadata: Record<string, unknown>): RoleImageVariant[] {
  return sanitizeRoleImageVariants(metadata.roleImageVariants)
    .filter((variant) => variant.id !== ORIGINAL_ROLE_VARIANT_ID && variant.source !== 'original')
    .map((variant) => ({
      ...variant,
      isGenerating: false,
      generationError: null,
    }));
}

function getSavableNodeAsset(node: CanvasNode | null | undefined): SavableNodeAsset | null {
  if (!node) {
    return null;
  }
  const data = node.data as Record<string, unknown>;
  const displayName = typeof data.displayName === 'string' && data.displayName.trim()
    ? data.displayName.trim()
    : typeof data.sourceFileName === 'string' && data.sourceFileName.trim()
      ? data.sourceFileName.trim()
      : node.id;

  const pick = (key: string): string => (
    typeof data[key] === 'string' && data[key].trim() ? data[key].trim() : ''
  );

  if (node.type === CANVAS_NODE_TYPES.audioGen) {
    const source = pick('audioUrl');
    return source ? { source, mediaType: 'audio', name: displayName } : null;
  }

  if (node.type === CANVAS_NODE_TYPES.videoGen) {
    const source = pick('videoUrl') || pick('imageUrl');
    return source ? { source, mediaType: 'video', name: displayName } : null;
  }

  if (node.type === CANVAS_NODE_TYPES.upload) {
    const mediaType = data.mediaType === 'video' || data.mediaType === 'audio' || data.mediaType === 'file'
      ? data.mediaType
      : 'image';
    const source = mediaType === 'video'
      ? pick('videoUrl')
      : mediaType === 'audio'
        ? pick('audioUrl')
        : mediaType === 'file'
          ? pick('fileUrl')
          : pick('imageUrl');
    return source ? { source, mediaType, name: displayName } : null;
  }

  if (
    node.type === CANVAS_NODE_TYPES.imageEdit
    || node.type === CANVAS_NODE_TYPES.exportImage
    || node.type === CANVAS_NODE_TYPES.storyboardGen
  ) {
    const resultKind = typeof data.resultKind === 'string' ? data.resultKind : '';
    const source = pick('imageUrl') || pick('previewImageUrl');
    if (!source) {
      return null;
    }
    return {
      source,
      mediaType: resultKind === 'video' ? 'video' : 'image',
      name: displayName,
      metadata: buildRoleAssetMetadata(node, data),
    };
  }

  return null;
}

function readImageNaturalSize(source: string): Promise<{ width: number; height: number } | null> {
  if (typeof Image === 'undefined' || !source) {
    return Promise.resolve(null);
  }
  return new Promise((resolve) => {
    const image = new Image();
    image.onload = () => {
      const width = image.naturalWidth || image.width;
      const height = image.naturalHeight || image.height;
      resolve(width > 0 && height > 0 ? { width, height } : null);
    };
    image.onerror = () => resolve(null);
    image.src = resolveImageDisplayUrl(source);
  });
}

function resolveImportedImageCardSize(
  aspectRatio: string | null | undefined
): { width: number; height: number; aspectRatio: string } {
  const normalizedAspectRatio = typeof aspectRatio === 'string' && aspectRatio.trim()
    ? aspectRatio.trim()
    : reduceAspectRatio(IMPORTED_ASSET_IMAGE_FALLBACK_SIZE.width, IMPORTED_ASSET_IMAGE_FALLBACK_SIZE.height);
  return {
    ...resolveMediaCardDisplaySize(normalizedAspectRatio, {
      width: MEDIA_CARD_DEFAULT_WIDTH,
      minWidth: EXPORT_RESULT_NODE_MIN_WIDTH,
      minHeight: EXPORT_RESULT_NODE_MIN_HEIGHT,
    }),
    aspectRatio: normalizedAspectRatio,
  };
}

function resolveImportedImageCardSizeFromNatural(
  naturalSize: { width: number; height: number } | null
): { width: number; height: number; aspectRatio: string } {
  return resolveImportedImageCardSize(
    naturalSize ? reduceAspectRatio(naturalSize.width, naturalSize.height) : null
  );
}

function applyNodeVisualSize(node: CanvasNode, size: { width: number; height: number }): CanvasNode {
  return {
    ...node,
    width: size.width,
    height: size.height,
    style: {
      ...(node.style ?? {}),
      width: size.width,
      height: size.height,
    },
  };
}

function resolveCanvasNodeTitle(node: CanvasNode): string {
  return resolveCanvasNodeDisplayName(node.type as CanvasNodeType, node.data as Partial<CanvasNodeData>).trim() || node.id;
}

function resolveMediaDisplayUrl(url: string, type: ManagedMediaType): string {
  if (type === 'image' || type === 'video' || type === 'audio') {
    return resolveImageDisplayUrl(url);
  }
  return url;
}

function isLocalManagedMediaSource(url: string): boolean {
  const trimmed = url.trim();
  if (!trimmed) {
    return false;
  }
  if (decodeTauriAssetFileSource(trimmed)) {
    return true;
  }
  if (/^(https?:|data:|blob:|tauri:)/iu.test(trimmed)) {
    return false;
  }
  return trimmed.startsWith('file://') || /^[A-Za-z]:[\\/]/u.test(trimmed) || trimmed.startsWith('\\\\') || trimmed.startsWith('/');
}

function decodeTauriAssetFileSource(url: string): string | null {
  const trimmed = url.trim();
  if (!trimmed) {
    return null;
  }
  try {
    const parsed = new URL(trimmed);
    const isAssetHost = parsed.hostname === 'asset.localhost' || parsed.protocol === 'asset:';
    if (!isAssetHost) {
      return null;
    }
    const decodedPathname = decodeURIComponent(parsed.pathname);
    const withoutLeadingSlash = decodedPathname.replace(/^\/([A-Za-z]:[\\/])/, '$1');
    return withoutLeadingSlash || null;
  } catch {
    return null;
  }
}

function resolveManagedMediaFileSource(item: ManagedMediaItem): string {
  return item.filePath || decodeTauriAssetFileSource(item.url) || item.url;
}

function normalizeAssetNameKey(value: string | null | undefined): string {
  return (value ?? '')
    .replace(/\.[a-z0-9]+$/iu, '')
    .replace(/[：:](.*)$/u, '')
    .replace(/\s+/gu, '')
    .trim()
    .toLocaleLowerCase();
}

function normalizeRoleVariantKey(value: string | null | undefined): string {
  return (value ?? '').replace(/\s+/gu, '').trim().toLocaleLowerCase();
}

function findRoleImageNodeByName(nodes: CanvasNode[], displayName: string | null | undefined): CanvasNode | null {
  const targetKey = normalizeAssetNameKey(displayName);
  if (!targetKey) {
    return null;
  }
  return nodes.find((node) => {
    if (node.type !== CANVAS_NODE_TYPES.imageEdit) {
      return false;
    }
    const data = node.data as Partial<ImageEditNodeData>;
    if (data.imageCardType !== 'roleImage') {
      return false;
    }
    const name = typeof data.displayName === 'string'
      ? data.displayName
      : typeof data.sourceFileName === 'string'
        ? data.sourceFileName
        : '';
    return normalizeAssetNameKey(name) === targetKey;
  }) ?? null;
}

function mergeRoleImageVariants(
  currentVariants: RoleImageVariant[] | undefined,
  incomingVariants: RoleImageVariant[]
): RoleImageVariant[] {
  const now = new Date().toISOString();
  const merged = [...(currentVariants ?? []).filter((item): item is RoleImageVariant => Boolean(item?.id))];
  const keyToIndex = new Map<string, number>();
  merged.forEach((variant, index) => {
    keyToIndex.set(normalizeRoleVariantKey(variant.title || variant.prompt || variant.id), index);
  });
  incomingVariants.forEach((variant) => {
    const key = normalizeRoleVariantKey(variant.title || variant.prompt || variant.id);
    const existingIndex = keyToIndex.get(key);
    const incoming: RoleImageVariant = {
      ...variant,
      source: variant.source === 'generated' ? 'generated' : variant.imageUrl ? 'assetExtract' : variant.source,
      createdAt: variant.createdAt || now,
      isGenerating: false,
      generationError: null,
    };
    if (typeof existingIndex !== 'number') {
      keyToIndex.set(key, merged.length);
      merged.push(incoming);
      return;
    }
    const existing = merged[existingIndex];
    merged[existingIndex] = {
      ...existing,
      description: existing.description || incoming.description,
      prompt: existing.prompt || incoming.prompt,
      imageUrl: existing.imageUrl || incoming.imageUrl || null,
      previewImageUrl: existing.previewImageUrl || incoming.previewImageUrl || incoming.imageUrl || null,
      sourceImageUrl: existing.sourceImageUrl || incoming.sourceImageUrl || incoming.imageUrl || null,
      source: existing.imageUrl ? existing.source : incoming.source,
      isGenerating: false,
      generationError: null,
    };
  });
  return merged;
}

function resolveNodeIdAtClientPoint(
  wrapper: HTMLElement,
  clientX: number,
  clientY: number,
  nodes: CanvasNode[]
): string | null {
  const nodeIds = new Set(nodes.map((node) => node.id));
  const candidates = Array.from(
    wrapper.querySelectorAll<HTMLElement>('.react-flow__node[data-id]')
  )
    .map((element) => {
      const nodeId = element.dataset.id;
      if (!nodeId || !nodeIds.has(nodeId)) {
        return null;
      }
      const rect = element.getBoundingClientRect();
      const contains = clientX >= rect.left
        && clientX <= rect.right
        && clientY >= rect.top
        && clientY <= rect.bottom;
      if (!contains) {
        return null;
      }
      return {
        nodeId,
        area: Math.max(1, rect.width * rect.height),
      };
    })
    .filter((item): item is { nodeId: string; area: number } => Boolean(item));

  if (candidates.length === 0) {
    return null;
  }

  candidates.sort((a, b) => a.area - b.area);
  return candidates[0].nodeId;
}

function resolveAllowedNodeTypes(handleType: HandleType): CanvasNodeType[] {
  return getConnectMenuNodeTypes(handleType);
}

function canNodeTypeBeManualConnectionSource(type: CanvasNodeType): boolean {
  return nodeHasSourceHandle(type);
}

function canNodeBeManualConnectionSource(nodeId: string | null | undefined, nodes: CanvasNode[]): boolean {
  if (!nodeId) {
    return false;
  }
  const node = nodes.find((item) => item.id === nodeId);
  return node ? canNodeTypeBeManualConnectionSource(node.type) : false;
}

function getClientPosition(event: MouseEvent | TouchEvent): { x: number; y: number } | null {
  if ('clientX' in event && 'clientY' in event) {
    return { x: event.clientX, y: event.clientY };
  }

  const touch = 'changedTouches' in event
    ? event.changedTouches[0] ?? event.touches[0]
    : null;
  if (!touch) {
    return null;
  }

  return { x: touch.clientX, y: touch.clientY };
}

function createPreviewPath(line: PreviewConnectionLine): string {
  const { start, end, handleType } = line;
  const deltaX = end.x - start.x;
  const curveStrength = Math.max(36, Math.min(120, Math.abs(deltaX) * 0.4));
  const handleDirection = handleType === 'source' ? 1 : -1;
  const isReverseDrag = deltaX * handleDirection < 0;
  const effectiveDirection = isReverseDrag ? -handleDirection : handleDirection;
  const startControlX = start.x + effectiveDirection * curveStrength;
  const endControlX = end.x - effectiveDirection * curveStrength;

  return `M ${start.x} ${start.y} C ${startControlX} ${start.y}, ${endControlX} ${end.y}, ${end.x} ${end.y}`;
}

interface PreviewConnectionLine {
  start: { x: number; y: number };
  end: { x: number; y: number };
  handleType: HandleType;
}

interface ShortcutMenuItem {
  label: string;
  keys: string[];
  note?: string;
}

interface ShortcutMenuSection {
  title: string;
  tone: 'cyan' | 'amber' | 'violet';
  items: ShortcutMenuItem[];
}

const CANVAS_SHORTCUT_MENU_SECTIONS: ShortcutMenuSection[] = [
  {
    title: '创作',
    tone: 'cyan',
    items: [
      { label: '替换选中图片主图', keys: ['Shift', 'R'], note: '选中图片/角色图' },
      { label: '多选节点', keys: ['Ctrl', '鼠标左键'], note: '再次点击取消' },
      { label: '打组', keys: ['Ctrl', 'G'], note: '选中 2 个以上节点' },
      { label: '删除节点', keys: ['Delete'], note: '或 Backspace' },
      { label: '复制节点', keys: ['Ctrl', 'C'] },
      { label: '粘贴/创建副本', keys: ['Ctrl', 'V'] },
      { label: '创建副本', keys: ['Ctrl', 'D'] },
    ],
  },
  {
    title: '画布操作',
    tone: 'cyan',
    items: [
      { label: '适应画布', keys: ['F'] },
      { label: '显示/隐藏网格', keys: ['L'] },
      { label: '显示/隐藏小地图', keys: ['M'] },
      { label: '框选节点', keys: ['鼠标左键', '空白拖拽'] },
      { label: '拖动画布', keys: ['空格', '鼠标左键'], note: '或鼠标中键拖拽' },
      { label: '缩放画布', keys: ['鼠标滚轮'] },
    ],
  },
  {
    title: '其他',
    tone: 'violet',
    items: [
      { label: '保存画布', keys: ['Ctrl', 'S'] },
      { label: '全选节点', keys: ['Ctrl', 'A'] },
      { label: '撤销', keys: ['Ctrl', 'Z'] },
      { label: '重做', keys: ['Ctrl', 'Shift', 'Z'], note: '或 Ctrl + Y' },
      { label: '关闭菜单/弹层', keys: ['Esc'] },
      { label: '节点内生成', keys: ['Ctrl', 'Enter'], note: '文本/图片/视频/音频节点' },
      { label: '插入引用菜单', keys: ['@'], note: '支持的提示词输入框' },
    ],
  },
];

function ShortcutKeycap({ children }: { children: string }) {
  return (
    <span className="inline-flex h-7 min-w-7 items-center justify-center rounded-lg border border-white/12 bg-white/[0.075] px-2 text-[12px] font-semibold text-white/88 shadow-[inset_0_1px_0_rgba(255,255,255,0.06)]">
      {children}
    </span>
  );
}

function ShortcutKeys({ keys }: { keys: string[] }) {
  return (
    <span className="flex shrink-0 items-center gap-1.5">
      {keys.map((key, index) => (
        <span key={`${key}-${index}`} className="flex items-center gap-1.5">
          {index > 0 ? <span className="text-xs text-white/28">+</span> : null}
          <ShortcutKeycap>{key}</ShortcutKeycap>
        </span>
      ))}
    </span>
  );
}

function ShortcutMenu({
  onClose,
}: {
  onClose: () => void;
}) {
  return (
    <div
      className="pointer-events-auto absolute bottom-14 left-1/2 z-[70] w-[min(1120px,calc(100vw-32px))] -translate-x-1/2 rounded-3xl border border-white/10 bg-[#17181d]/96 p-6 text-white shadow-[0_24px_90px_rgba(0,0,0,0.68)] backdrop-blur-2xl"
      data-canvas-editor-popover="true"
      onMouseDown={(event) => event.stopPropagation()}
      onClick={(event) => event.stopPropagation()}
    >
      <button
        type="button"
        onClick={onClose}
        className="absolute right-4 top-4 flex h-8 w-8 items-center justify-center rounded-xl text-white/45 transition-colors hover:bg-white/10 hover:text-white"
        title="关闭"
      >
        <X className="h-4 w-4" />
      </button>
      <div className="grid gap-7 md:grid-cols-[1fr_1fr_1fr]">
        {CANVAS_SHORTCUT_MENU_SECTIONS.map((section, sectionIndex) => {
          const titleClassName = section.tone === 'amber'
            ? 'text-amber-300'
            : section.tone === 'violet'
              ? 'text-violet-300'
              : 'text-cyan-300';
          return (
            <section
              key={section.title}
              className={sectionIndex > 0 ? 'border-white/10 md:border-l md:pl-7' : ''}
            >
              <h3 className={`mb-6 text-[18px] font-bold ${titleClassName}`}>
                {section.title}
              </h3>
              <div className="space-y-4">
                {section.items.map((item) => (
                  <div key={item.label} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-4">
                    <div className="min-w-0">
                      <div className="truncate text-[14px] font-medium text-white/70">{item.label}</div>
                      {item.note ? (
                        <div className="mt-0.5 truncate text-[10px] text-white/32">{item.note}</div>
                      ) : null}
                    </div>
                    <ShortcutKeys keys={item.keys} />
                  </div>
                ))}
              </div>
            </section>
          );
        })}
      </div>
    </div>
  );
}

function MediaPreviewCard({
  item,
  onAddToCanvas,
  addButtonLabel = '加入',
  onContextMenu,
}: {
  item: ManagedMediaItem;
  onAddToCanvas?: (item: ManagedMediaItem) => void;
  addButtonLabel?: string;
  onContextMenu?: (event: ReactMouseEvent<HTMLDivElement>, item: ManagedMediaItem) => void;
}) {
  const displayUrl = resolveMediaDisplayUrl(item.url, item.type);
  const typeLabel = item.type === 'image' ? '图片' : item.type === 'video' ? '视频' : item.type === 'audio' ? '声音' : '文件';
  return (
    <div
      className="break-inside-avoid overflow-hidden rounded-2xl border border-white/10 bg-white/[0.045] shadow-[0_12px_32px_rgba(0,0,0,0.28)]"
      onContextMenu={(event) => onContextMenu?.(event, item)}
    >
      <div className="relative bg-black/24">
        {item.type === 'image' ? (
          <img src={displayUrl} alt={item.name} className="block w-full object-cover" loading="lazy" />
        ) : item.type === 'video' ? (
          <video src={displayUrl} className="block aspect-video w-full bg-black object-cover" muted controls preload="metadata" />
        ) : item.type === 'audio' ? (
          <div className="flex h-[132px] flex-col items-center justify-center gap-3 bg-gradient-to-br from-violet-500/14 to-cyan-500/10 px-3">
            <Music className="h-8 w-8 text-white/72" />
            <audio src={displayUrl} controls className="h-8 w-full max-w-[220px]" />
          </div>
        ) : (
          <div className="flex h-[132px] flex-col items-center justify-center gap-2 bg-white/[0.035] px-3 text-white/58">
            <Box className="h-8 w-8" />
            <span className="max-w-full truncate text-[12px]">{item.name}</span>
          </div>
        )}
        <span className="absolute left-2 top-2 rounded-full bg-black/58 px-2 py-0.5 text-[10px] font-medium text-white/80 backdrop-blur">
          {typeLabel}
        </span>
      </div>
      <div className="flex items-center justify-between gap-2 px-3 py-2">
        <div className="min-w-0">
          <div className="truncate text-[12px] font-medium text-white/82">{item.name}</div>
          {item.source ? (
            <div className="mt-0.5 truncate text-[10px] text-white/36">{item.source}</div>
          ) : null}
        </div>
        {onAddToCanvas && (item.type !== 'file' || addButtonLabel === '引入 Agent') ? (
          <button
            type="button"
            className="shrink-0 rounded-lg border border-white/10 bg-white/[0.06] px-2 py-1 text-[11px] text-white/72 transition-colors hover:bg-white/[0.12] hover:text-white"
            onClick={() => onAddToCanvas(item)}
          >
            {addButtonLabel}
          </button>
        ) : null}
      </div>
    </div>
  );
}

function ManagedMediaContextMenu({
  state,
  onClose,
  onReveal,
  onDelete,
  onPersistLocal,
  onMoveToCategory,
  categoryOptions,
  canMoveToCategory,
}: {
  state: ManagedMediaContextMenuState;
  onClose: () => void;
  onReveal: (item: ManagedMediaItem) => void;
  onDelete: (item: ManagedMediaItem) => void;
  onPersistLocal?: (item: ManagedMediaItem) => void;
  onMoveToCategory?: (item: ManagedMediaItem, category: CanvasAssetCategory) => void;
  categoryOptions?: Array<{ value: CanvasAssetCategory; label: string }>;
  canMoveToCategory?: boolean;
}) {
  const menuRef = useRef<HTMLDivElement>(null);
  const isLocal = isLocalManagedMediaSource(resolveManagedMediaFileSource(state.item));
  const { t } = useTranslation();
  const [moveMenuOpen, setMoveMenuOpen] = useState(false);
  const menuStyle = useMemo(() => {
    const width = 190;
    const height = canMoveToCategory ? 132 : 92;
    return {
      left: Math.max(8, Math.min(state.x, window.innerWidth - width - 8)),
      top: Math.max(8, Math.min(state.y, window.innerHeight - height - 8)),
      width,
    };
  }, [state.x, state.y]);

  useEffect(() => {
    const handlePointerDown = (event: MouseEvent) => {
      if (menuRef.current?.contains(event.target as Node)) {
        return;
      }
      onClose();
    };
    const handleKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key === 'Escape') {
        onClose();
      }
    };
    document.addEventListener('mousedown', handlePointerDown, true);
    document.addEventListener('keydown', handleKeyDown, true);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown, true);
      document.removeEventListener('keydown', handleKeyDown, true);
    };
  }, [onClose]);

  return (
    <div
      ref={menuRef}
      className="fixed z-[130] rounded-xl border border-white/10 bg-[#14151a]/98 p-1.5 text-white shadow-[0_18px_54px_rgba(0,0,0,0.68)] backdrop-blur-xl"
      style={menuStyle}
      data-canvas-editor-popover="true"
      onMouseDown={(event) => event.stopPropagation()}
      onClick={(event) => event.stopPropagation()}
    >
      <button
        type="button"
        className="flex h-9 w-full items-center gap-2 rounded-lg px-2 text-left text-[13px] font-semibold text-white/88 transition-colors hover:bg-white/[0.08] disabled:cursor-not-allowed disabled:text-white/30"
        disabled={!isLocal && !onPersistLocal}
        onClick={() => {
          if (isLocal) {
            onReveal(state.item);
          } else {
            onPersistLocal?.(state.item);
          }
          onClose();
        }}
      >
        <FolderOpen className="h-4 w-4 text-white/72" />
        {isLocal ? '打开资源管理器' : '保存到本地并打开'}
      </button>
      {canMoveToCategory && onMoveToCategory && categoryOptions ? (
        <div className="relative">
          <button
            type="button"
            className="flex h-9 w-full items-center gap-2 rounded-lg px-2 text-left text-[13px] font-semibold text-white/88 transition-colors hover:bg-white/[0.08]"
            onClick={() => setMoveMenuOpen((value) => !value)}
          >
            <FolderOpen className="h-4 w-4 text-white/72" />
            移动到
          </button>
          {moveMenuOpen ? (
            <div className="absolute left-full top-0 ml-2 w-[128px] rounded-xl border border-white/10 bg-[#14151a]/98 p-1.5 shadow-[0_18px_54px_rgba(0,0,0,0.68)] backdrop-blur-xl">
              {categoryOptions.map((option) => {
                const active = state.item.category === option.value;
                return (
                  <button
                    key={option.value}
                    type="button"
                    disabled={active}
                    className={`flex h-8 w-full items-center rounded-lg px-2 text-left text-[12px] font-semibold transition-colors ${
                      active
                        ? 'cursor-default text-white/32'
                        : 'text-white/82 hover:bg-white/[0.08]'
                    }`}
                    onClick={() => {
                      onMoveToCategory(state.item, option.value);
                      onClose();
                    }}
                  >
                    {option.label}
                  </button>
                );
              })}
            </div>
          ) : null}
        </div>
      ) : null}
      <button
        type="button"
        className="flex h-9 w-full items-center gap-2 rounded-lg px-2 text-left text-[13px] font-semibold text-red-200 transition-colors hover:bg-red-500/12 disabled:cursor-not-allowed disabled:text-white/30"
        onClick={() => {
          onDelete(state.item);
          onClose();
        }}
      >
        <Trash2 className="h-4 w-4 text-red-300" />
        {t(state.item.assetId ? 'canvas.removeAsset' : 'canvas.hideFile')}
      </button>
    </div>
  );
}

function AssetPageModal({
  wholeProject, onScopeChange, onLocate,
  page,
  fileFilter,
  onFileFilterChange,
  fileItems,
  assetFilter,
  onAssetFilterChange,
  assetItems,
  onClose,
  onAddAsset,
  purpose,
  onRevealFile,
  onPersistLocal,
  onDeleteFile,
  onMoveAssetToCategory,
}: {
  page: 'fileManager' | 'assetLibrary';
  wholeProject: boolean;
  onScopeChange: (value: boolean) => void;
  onLocate: (item: ManagedMediaItem) => void;
  fileFilter: 'all' | ManagedMediaType;
  onFileFilterChange: (value: 'all' | ManagedMediaType) => void;
  fileItems: ManagedMediaItem[];
  assetFilter: CanvasAssetCategory;
  onAssetFilterChange: (value: CanvasAssetCategory) => void;
  assetItems: CanvasAssetRecord[];
  onClose: () => void;
  onAddAsset: (item: ManagedMediaItem) => void;
  purpose: AssetPagePurpose;
  onRevealFile: (item: ManagedMediaItem) => void;
  onPersistLocal: (item: ManagedMediaItem) => void;
  onDeleteFile: (item: ManagedMediaItem) => void;
  onMoveAssetToCategory: (item: ManagedMediaItem, category: CanvasAssetCategory) => void;
}) {
  const { t } = useTranslation();
  const [contextMenu, setContextMenu] = useState<ManagedMediaContextMenuState | null>(null);
  const isFileManager = page === 'fileManager';
  const fileFilterOptions: Array<{ value: 'all' | ManagedMediaType; label: string }> = [
    { value: 'all', label: '全部' },
    { value: 'image', label: '图片' },
    { value: 'video', label: '视频' },
    { value: 'audio', label: '声音' },
    { value: 'file', label: '文件' },
  ];
  const assetCategoryOptions: Array<{ value: CanvasAssetCategory; label: string; empty: string }> = [
    { value: 'role', label: '人物', empty: '暂无人物资产' },
    { value: 'scene', label: '场景', empty: '暂无场景资产' },
    { value: 'tool', label: '道具', empty: '暂无道具资产' },
    { value: 'audio', label: '声音', empty: '暂无声音资产' },
    { value: 'other', label: '其他', empty: '暂无其他资产' },
  ];
  const managedAssetItems: ManagedMediaItem[] = assetItems.map((asset) => ({
    id: asset.id,
    url: asset.url,
    type: asset.mediaType,
    name: asset.name,
    source: '资产库',
    filePath: asset.path,
    assetId: asset.id,
    category: asset.category,
    createdAt: asset.createdAt,
    size: asset.size,
    mimeType: asset.mimeType,
    metadata: asset.metadata ?? null,
  }));
  const emptyAssetText = assetCategoryOptions.find((item) => item.value === assetFilter)?.empty ?? '暂无资产';
  const activeItems = isFileManager ? fileItems : managedAssetItems;
  const handleCardContextMenu = useCallback((event: ReactMouseEvent<HTMLDivElement>, item: ManagedMediaItem) => {
    event.preventDefault();
    event.stopPropagation();
    setContextMenu({ item, x: event.clientX, y: event.clientY });
  }, []);

  return (
    <div
      className="pointer-events-auto fixed inset-0 z-[90] flex items-center justify-center bg-black/58 p-5 text-white backdrop-blur-sm"
      data-canvas-editor-popover="true"
      onMouseDown={onClose}
    >
      <div
        className="flex h-[min(820px,calc(100vh-42px))] w-[min(1180px,calc(100vw-42px))] flex-col overflow-hidden rounded-[28px] border border-white/10 bg-[#14151a] shadow-[0_30px_110px_rgba(0,0,0,0.72)]"
        onMouseDown={(event) => event.stopPropagation()}
        onClick={(event) => event.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-white/10 px-7 py-5">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-2xl bg-white/[0.075] text-white/82">
              {isFileManager ? <Box className="h-5 w-5" /> : <Library className="h-5 w-5" />}
            </div>
            <div>
              <div className="text-[22px] font-semibold tracking-wide">{isFileManager ? '文件管理' : '资产'}</div>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="flex h-9 w-9 items-center justify-center rounded-xl text-[24px] leading-none text-white/46 transition-colors hover:bg-white/10 hover:text-white"
            title="关闭"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {isFileManager ? (
          <>
            <div className="flex items-center justify-between gap-4 px-7 py-3">
              <div className="flex gap-2">
                {[t('canvas.mediaCurrent'), t('canvas.mediaProject')].map((tab, index) => (
                  <button
                    key={tab}
                    type="button"
                    onClick={() => onScopeChange(index === 1)}
                    aria-pressed={wholeProject === (index === 1)}
                    className={`rounded-xl px-4 py-2 text-[13px] font-medium ${
                      wholeProject === (index === 1)
                        ? 'bg-white/12 text-white'
                        : 'text-white/42 hover:bg-white/[0.06] hover:text-white/72'
                    }`}
                  >
                    {tab}
                  </button>
                ))}
              </div>
              <div className="flex gap-1.5 rounded-2xl bg-black/18 p-1">
                {fileFilterOptions.map((item) => (
                  <button
                    key={item.value}
                    type="button"
                    className={`rounded-xl px-3 py-1.5 text-[12px] font-medium transition-colors ${
                      fileFilter === item.value
                        ? 'bg-white/14 text-white'
                        : 'text-white/45 hover:bg-white/[0.06] hover:text-white/72'
                    }`}
                    onClick={() => onFileFilterChange(item.value)}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto px-7 py-5">
              {activeItems.length > 0 ? (
                <div className="columns-2 gap-4 [column-fill:_balance] lg:columns-3 xl:columns-4">
                  {activeItems.map((item) => (
                    <div key={item.id} className="mb-4">
                    <MediaPreviewCard
                      item={item}
                      onAddToCanvas={purpose === 'agent' ? onAddAsset : undefined}
                      addButtonLabel="引入 Agent"
                      onContextMenu={handleCardContextMenu}
                    />
                    {item.sourceNodeId && purpose === 'canvas' && (
                      <button type="button" onClick={() => onLocate(item)} title={t('canvas.locateNode')}
                        className="flex w-full items-center gap-1 px-1 py-1.5 text-xs text-white/60 hover:text-white">
                        <LocateFixed className="h-3.5 w-3.5 shrink-0" />
                        <span className="truncate">{wholeProject ? `${item.source} · ` : ''}{t('canvas.locateNode')}</span>
                      </button>
                    )}
                    </div>
                  ))}
                </div>
              ) : (
                <div className="flex h-full items-center justify-center text-[13px] text-white/36">暂无文件</div>
              )}
            </div>
          </>
        ) : (
          <>
            <div className="flex items-center justify-between gap-4 px-7 py-3">
              <div className="flex gap-2">
                {assetCategoryOptions.map((item) => (
                  <button
                    key={item.value}
                    type="button"
                    className={`rounded-xl px-4 py-2 text-[13px] font-medium transition-colors ${
                      assetFilter === item.value
                        ? 'bg-white/12 text-white'
                        : 'text-white/42 hover:bg-white/[0.06] hover:text-white/72'
                    }`}
                    onClick={() => onAssetFilterChange(item.value)}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto px-7 py-5">
              {activeItems.length > 0 ? (
                <div className="grid grid-cols-2 gap-4 lg:grid-cols-3 xl:grid-cols-4">
                  {activeItems.map((item) => (
                    <MediaPreviewCard
                      key={item.id}
                      item={item}
                      onAddToCanvas={onAddAsset}
                      addButtonLabel={purpose === 'agent' ? '引入 Agent' : '加入'}
                      onContextMenu={handleCardContextMenu}
                    />
                  ))}
                </div>
              ) : (
                <div className="flex h-full items-center justify-center text-[13px] text-white/36">{emptyAssetText}</div>
              )}
            </div>
          </>
        )}
        {contextMenu ? (
          <ManagedMediaContextMenu
            state={contextMenu}
            onClose={() => setContextMenu(null)}
            onReveal={onRevealFile}
            onDelete={onDeleteFile}
            onPersistLocal={isFileManager ? onPersistLocal : undefined}
            onMoveToCategory={onMoveAssetToCategory}
            categoryOptions={assetCategoryOptions.map(({ value, label }) => ({ value, label }))}
            canMoveToCategory={!isFileManager && contextMenu.item.source === '资产库'}
          />
        ) : null}
      </div>
    </div>
  );
}

export function Canvas() {
  const { t } = useTranslation();
  const reactFlowInstance = useReactFlow();
  const wrapperRef = useRef<HTMLDivElement>(null);
  const replaceImageInputRef = useRef<HTMLInputElement>(null);
  const uploadMaterialInputRef = useRef<HTMLInputElement>(null);
  const canvasRenameInputRef = useRef<HTMLInputElement>(null);
  const pendingReplaceImageTargetIdRef = useRef<string | null>(null);
  const pendingUploadMaterialNodeIdRef = useRef<string | null>(null);
  const agentAssetSelectionRef = useRef<((attachment: AgentAttachment) => void) | null>(null);
  const suppressNextPaneClickRef = useRef(false);
  const suppressNextEdgeClickRef = useRef(false);

  const [showNodeMenu, setShowNodeMenu] = useState(false);
  const [showCanvasMinimap, setShowCanvasMinimap] = useState(false);
  const [showCanvasGrid, setShowCanvasGrid] = useState(true);
  const [showCanvasEdges, setShowCanvasEdges] = useState(true);
  const [isCanvasPerformanceMode] = useState(true);
  const [showShortcutMenu, setShowShortcutMenu] = useState(false);
  const [showDirectorDesk, setShowDirectorDesk] = useState(false);
  const [showAgentPanel, setShowAgentPanel] = useState(false);
  const [activeDirectorDeskInstanceId, setActiveDirectorDeskInstanceId] = useState<string | null>(null);
  const [activeDirectorDeskNodeId, setActiveDirectorDeskNodeId] = useState<string | null>(null);
  const [clipboardVersion, setClipboardVersion] = useState(0);
  const [nodeContextMenu, setNodeContextMenu] = useState<{
    x: number;
    y: number;
    nodeId: string;
    mode: 'node' | 'selection';
    selectionNodeIds?: string[];
    imageIndex?: number;
  } | null>(null);
  const [menuPosition, setMenuPosition] = useState({ x: 0, y: 0 });
  const [nodeMenuPlacement, setNodeMenuPlacement] = useState<'below' | 'above'>('below');
  const [nodeMenuAlign, setNodeMenuAlign] = useState<'start' | 'center'>('start');
  const [flowPosition, setFlowPosition] = useState({ x: 0, y: 0 });
  const [menuAllowedTypes, setMenuAllowedTypes] = useState<CanvasNodeType[] | undefined>(
    undefined
  );
  const [pendingConnectStart, setPendingConnectStart] = useState<PendingConnectStart | null>(
    null
  );
  const [previewConnectionVisual, setPreviewConnectionVisual] =
    useState<PreviewConnectionVisual | null>(null);
  const [alignmentGuides, setAlignmentGuides] = useState<NodeAlignmentGuide[]>([]);
  const [spaceHeld, setSpaceHeld] = useState(false);
  const [isManualPanning, setIsManualPanning] = useState(false);

  const isRestoringCanvasRef = useRef(true);
  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const copiedSnapshotRef = useRef<ClipboardSnapshot | null>(null);
  const pasteIterationRef = useRef(0);
  const clipboardLabel = useRef<string | null>(null);
  const pasteFallback = useRef<number | undefined>(undefined);
  // 记录画布上最后一次鼠标位置（屏幕坐标），粘贴图片时用来决定新节点落点
  const canvasPointerClientRef = useRef<{ x: number; y: number } | null>(null);
  const activeGenerationPollNodeIdsRef = useRef(new Set<string>());
  const duplicateNodesRef = useRef<((sourceNodeIds: string[], options?: DuplicateOptions) => string | null) | null>(null);
  const storyboardFrameDropElementRef = useRef<HTMLElement | null>(null);
  const altDragCopyRef = useRef<{
    sourceNodeIds: string[];
    startPositions: Map<string, { x: number; y: number }>;
    copiedNodeIds: string[];
    sourceToCopyIdMap: Map<string, string>;
  } | null>(null);
  const ctrlImageReplaceDragRef = useRef<{
    sourceNodeId: string;
    sourceImage: NodeImageSource;
    startPositions: Map<string, { x: number; y: number }>;
    blockedNodeIds: Set<string>;
  } | null>(null);
  const edgePanGestureRef = useRef<{
    active: boolean;
    pointerId: number;
    startClientX: number;
    startClientY: number;
    startViewportX: number;
    startViewportY: number;
    zoom: number;
    moved: boolean;
  } | null>(null);
  const spaceHeldRef = useRef(false);
  const ctrlMultiSelectLockUntilRef = useRef(0);
  const ctrlMultiSelectSuppressSelectUntilRef = useRef(0);
  const manualPanGestureRef = useRef<{
    pointerId: number;
    startClientX: number;
    startClientY: number;
    startViewportX: number;
    startViewportY: number;
    zoom: number;
    moved: boolean;
  } | null>(null);
  const viewportUpdateFrameRef = useRef<number | null>(null);
  const pendingViewportRef = useRef<Viewport | null>(null);
  const alignmentLastComputedAtRef = useRef(0);

  const nodes = useCanvasStore((state) => state.nodes);
  const edges = useCanvasStore((state) => state.edges);
  const storeSelectedNodeIds = useCanvasStore((state) => state.selectedNodeIds);
  const selectedNodeIds = useMemo(
    () => storeSelectedNodeIds.filter((nodeId) => nodes.some((node) => node.id === nodeId)),
    [nodes, storeSelectedNodeIds]
  );
  const selectedNodeIdsRef = useRef<string[]>([]);
  useEffect(() => {
    selectedNodeIdsRef.current = selectedNodeIds;
  }, [selectedNodeIds]);
  const selectedNodeIdSet = useMemo(() => new Set(selectedNodeIds), [selectedNodeIds]);
  const [imageReplaceHoverTargetId, setImageReplaceHoverTargetId] = useState<string | null>(null);
  const renderedNodeCacheRef = useRef(new Map<string, {
    sourceNode: CanvasNode;
    selected: boolean;
    zIndex: number;
    className?: string;
    renderedNode: CanvasNode;
  }>());
  const renderedNodes = useMemo(
    () => {
      const previousCache = renderedNodeCacheRef.current;
      const nextCache = new Map<string, {
        sourceNode: CanvasNode;
        selected: boolean;
        zIndex: number;
        className?: string;
        renderedNode: CanvasNode;
      }>();
      const nextRenderedNodes = nodes.map((node) => {
        const selected = Boolean(node.selected || selectedNodeIdSet.has(node.id));
        const zIndex = node.id === imageReplaceHoverTargetId
          ? 35
          : selected
            ? 20
            : 10;
        const className = [
          typeof node.className === 'string' ? node.className : '',
          node.id === imageReplaceHoverTargetId ? 'canvas-image-replace-target' : '',
        ].filter(Boolean).join(' ') || undefined;
        const cached = previousCache.get(node.id);
        if (
          cached
          && cached.sourceNode === node
          && cached.selected === selected
          && cached.zIndex === zIndex
          && cached.className === className
        ) {
          nextCache.set(node.id, cached);
          return cached.renderedNode;
        }

        const renderedNode = {
          ...node,
          selected,
          zIndex,
          className,
        };
        nextCache.set(node.id, {
          sourceNode: node,
          selected,
          zIndex,
          className,
          renderedNode,
        });
        return renderedNode;
      });
      renderedNodeCacheRef.current = nextCache;
      return nextRenderedNodes;
    },
    [imageReplaceHoverTargetId, nodes, selectedNodeIdSet]
  );
  const renderedEdges = showCanvasEdges ? edges : EMPTY_RENDERED_EDGES;
  const history = useCanvasStore((state) => state.history);
  const dragHistorySnapshot = useCanvasStore((state) => state.dragHistorySnapshot);
  const applyNodesChange = useCanvasStore((state) => state.onNodesChange);
  const applyEdgesChange = useCanvasStore((state) => state.onEdgesChange);
  const connectNodes = useCanvasStore((state) => state.onConnect);
  const setCanvasData = useCanvasStore((state) => state.setCanvasData);
  const appendFragment = useCanvasStore((state) => state.appendFragment);
  const updateNodeData = useCanvasStore((state) => state.updateNodeData);
  const updateStoryboardFrame = useCanvasStore((state) => state.updateStoryboardFrame);
  const addNode = useCanvasStore((state) => state.addNode);
  const setSelectedNode = useCanvasStore((state) => state.setSelectedNode);
  const setSelectedNodes = useCanvasStore((state) => state.setSelectedNodes);
  const selectedNodeId = useCanvasStore((state) => state.selectedNodeId);
  const currentViewport = useCanvasStore((state) => state.currentViewport);
  const deleteEdge = useCanvasStore((state) => state.deleteEdge);
  const deleteNode = useCanvasStore((state) => state.deleteNode);
  const deleteNodes = useCanvasStore((state) => state.deleteNodes);
  const groupNodes = useCanvasStore((state) => state.groupNodes);
  const ungroupNode = useCanvasStore((state) => state.ungroupNode);
  const undo = useCanvasStore((state) => state.undo);
  const redo = useCanvasStore((state) => state.redo);
  const openToolDialog = useCanvasStore((state) => state.openToolDialog);
  const closeToolDialog = useCanvasStore((state) => state.closeToolDialog);
  const setViewportState = useCanvasStore((state) => state.setViewportState);
  const setCanvasViewportSize = useCanvasStore((state) => state.setCanvasViewportSize);
  const imageViewer = useCanvasStore((state) => state.imageViewer);
  const closeImageViewer = useCanvasStore((state) => state.closeImageViewer);
  const navigateImageViewer = useCanvasStore((state) => state.navigateImageViewer);
  const panoramaViewer = useCanvasStore((state) => state.panoramaViewer);
  const closePanoramaViewer = useCanvasStore((state) => state.closePanoramaViewer);
  const navigatePanoramaViewer = useCanvasStore((state) => state.navigatePanoramaViewer);
  const apiKeys = useSettingsStore((state) => state.apiKeys);
  const customApiProviders = useSettingsStore((state) => state.customApiProviders);
  const [assetSaveCategoryMenu, setAssetSaveCategoryMenu] = useState<{
    nodeId: string;
    x: number;
    y: number;
  } | null>(null);
  const [assetSaveNotice, setAssetSaveNotice] = useState<string | null>(null);
  const [activeAssetPage, setActiveAssetPage] = useState<'fileManager' | 'assetLibrary' | null>(null);
  const [assetPagePurpose, setAssetPagePurpose] = useState<AssetPagePurpose>('canvas');
  const [fileManagerFilter, setFileManagerFilter] = useState<'all' | ManagedMediaType>('all');
  const [wholeProject, setWholeProject] = useState(false);
  const [locateTarget, setLocateTarget] = useState<ManagedMediaItem | null>(null);
  const [assetLibraryFilter, setAssetLibraryFilter] = useState<CanvasAssetCategory>('role');
  const [globalAssetRecords, setGlobalAssetRecords] = useState<CanvasAssetRecord[]>([]);
  const [hiddenMediaUrls, setHiddenMediaUrls] = useState<Set<string>>(() => new Set());
  const [isCanvasListCollapsed, setIsCanvasListCollapsed] = useState(false);
  const [canvasActionDialog, setCanvasActionDialog] = useState<{
    type: 'rename' | 'delete';
    canvasId: string;
    name: string;
  } | null>(null);
  const [canvasRenameDraft, setCanvasRenameDraft] = useState<{
    canvasId: string;
    name: string;
  } | null>(null);

  const getCurrentProject = useProjectStore((state) => state.getCurrentProject);
  const currentProject = useProjectStore((state) => state.currentProject);
  const currentProjectId = useProjectStore((state) => state.currentProjectId);
  const activeCanvasId = currentProject?.activeCanvasId ?? null;
  const projectCanvases = currentProject?.canvases ?? [];
  const createProjectCanvas = useProjectStore((state) => state.createCanvas);
  const openProjectCanvas = useProjectStore((state) => state.openCanvas);
  const renameProjectCanvas = useProjectStore((state) => state.renameCanvas);
  const deleteProjectCanvas = useProjectStore((state) => state.deleteCanvas);
  const saveCurrentProject = useProjectStore((state) => state.saveCurrentProject);
  const saveCurrentProjectViewport = useProjectStore((state) => state.saveCurrentProjectViewport);
  const restoredSnapshot = useRef<{
    projectId: string; canvasId: string; nodes: CanvasNode[]; edges: CanvasEdge[]; history: typeof history;
  } | null>(null);

  useEffect(() => { setHiddenMediaUrls(new Set()); }, [activeCanvasId, currentProjectId]);
  const currentProjectMediaItems = useMemo(
    () => activeAssetPage !== 'fileManager' ? [] : projectCanvases.flatMap((canvas) =>
      canvas.id === activeCanvasId ? collectCanvasMedia({ ...canvas, nodes }, resolveCanvasNodeTitle)
        : wholeProject ? collectCanvasMedia(canvas, resolveCanvasNodeTitle) : []
    ),
    [activeAssetPage, nodes, projectCanvases, activeCanvasId, wholeProject]
  );
  const visibleFileManagerItems = useMemo(
    () => currentProjectMediaItems.filter((item) => (
      !hiddenMediaUrls.has(`${item.sourceCanvasId}:${item.url}`)
      && (fileManagerFilter === 'all' || item.type === fileManagerFilter)
    )),
    [currentProjectMediaItems, hiddenMediaUrls, fileManagerFilter]
  );
  const visibleAssetLibraryItems = useMemo(
    () => globalAssetRecords.filter((item) => item.category === assetLibraryFilter),
    [assetLibraryFilter, globalAssetRecords]
  );
  const hasCopiedNodes = clipboardVersion >= 0 && Boolean(copiedSnapshotRef.current?.nodes.length);
  const handleCreateProjectCanvas = useCallback(() => {
    const nextIndex = projectCanvases.length + 1;
    const canvasId = createProjectCanvas(`画布 ${nextIndex}`);
    if (canvasId) {
      window.setTimeout(() => {
        const nextProject = useProjectStore.getState().getCurrentProject();
        const canvas = nextProject?.canvases.find((item) => item.id === canvasId);
        if (!canvas) return;
        setCanvasData(canvas.nodes, canvas.edges, canvas.history);
        setViewportState(canvas.viewport ?? DEFAULT_VIEWPORT);
        reactFlowInstance.setViewport(canvas.viewport ?? DEFAULT_VIEWPORT, { duration: 0 });
      }, 0);
    }
  }, [createProjectCanvas, projectCanvases.length, reactFlowInstance, setCanvasData, setViewportState]);

  const handleOpenProjectCanvas = useCallback((canvasId: string) => {
    if (canvasId === activeCanvasId) {
      return;
    }
    openProjectCanvas(canvasId);
  }, [activeCanvasId, openProjectCanvas]);

  const handleRenameProjectCanvas = useCallback((canvasId: string, currentName: string) => {
    setCanvasRenameDraft({ canvasId, name: currentName });
    setCanvasActionDialog(null);
  }, []);

  const handleDeleteProjectCanvas = useCallback((canvasId: string) => {
    if (projectCanvases.length <= 1) {
      return;
    }
    const canvas = projectCanvases.find((item) => item.id === canvasId);
    setCanvasActionDialog({ type: 'delete', canvasId, name: canvas?.name || '画布' });
  }, [projectCanvases]);

  const confirmCanvasRenameDraft = useCallback(() => {
    if (!canvasRenameDraft) {
      return;
    }

    const nextName = canvasRenameDraft.name.trim();
    if (nextName) {
      renameProjectCanvas(canvasRenameDraft.canvasId, nextName);
    }
    setCanvasRenameDraft(null);
  }, [canvasRenameDraft, renameProjectCanvas]);

  const cancelCanvasRenameDraft = useCallback(() => {
    setCanvasRenameDraft(null);
  }, []);

  const confirmCanvasActionDialog = useCallback(() => {
    if (!canvasActionDialog) {
      return;
    }
    if (canvasActionDialog.type === 'delete') {
      deleteProjectCanvas(canvasActionDialog.canvasId);
    }
    setCanvasActionDialog(null);
  }, [canvasActionDialog, deleteProjectCanvas]);

  useEffect(() => {
    if (!canvasRenameDraft) {
      return;
    }
    window.setTimeout(() => {
      canvasRenameInputRef.current?.focus();
      canvasRenameInputRef.current?.select();
    }, 0);
  }, [canvasRenameDraft?.canvasId]);

  useEffect(() => {
    if (activeAssetPage !== 'assetLibrary') {
      return;
    }
    let disposed = false;
    listCanvasAssets(currentProjectId)
      .then((records) => {
        if (!disposed) {
          setGlobalAssetRecords(records);
        }
      })
      .catch((error) => {
        console.error('[Canvas] load asset library failed', error);
        if (!disposed) {
          setGlobalAssetRecords([]);
        }
      });
    return () => {
      disposed = true;
    };
  }, [activeAssetPage, assetSaveNotice, currentProjectId]);

  const persistCanvasSnapshot = useCallback((options?: {
    immediate?: boolean;
    nodesOverride?: CanvasNode[];
    edgesOverride?: CanvasEdge[];
  }) => {
    if (isRestoringCanvasRef.current) {
      return;
    }

    const currentProject = getCurrentProject();
    if (!currentProject) {
      return;
    }

    const currentNodes = options?.nodesOverride ?? useCanvasStore.getState().nodes;
    const currentEdges = options?.edgesOverride ?? useCanvasStore.getState().edges;
    const currentHistory = useCanvasStore.getState().history;
    const baseline = restoredSnapshot.current;
    if (baseline && (baseline.projectId !== currentProject.id || baseline.canvasId !== currentProject.activeCanvasId)) return;
    if (baseline && baseline.nodes === currentNodes && baseline.edges === currentEdges && baseline.history === currentHistory) {
      saveCurrentProject(currentProject.nodes, currentProject.edges, reactFlowInstance.getViewport(), currentProject.history, options);
      return;
    }
    saveCurrentProject(
      currentNodes,
      currentEdges,
      reactFlowInstance.getViewport(),
      currentHistory,
      options
    );
  }, [getCurrentProject, reactFlowInstance, saveCurrentProject]);

  const scheduleCanvasPersist = useCallback(
    (delayMs = 140) => {
      if (saveTimerRef.current) {
        clearTimeout(saveTimerRef.current);
      }

      saveTimerRef.current = setTimeout(() => {
        saveTimerRef.current = null;
        persistCanvasSnapshot();
      }, delayMs);
    },
    [persistCanvasSnapshot]
  );

  const persistNodePatchSnapshot = useCallback((nodeId: string, patch: Partial<CanvasNodeData>) => {
    const canvasState = useCanvasStore.getState();
    const patchedNodes = canvasState.nodes.map((node) => (
      node.id === nodeId
        ? {
          ...node,
          data: {
            ...node.data,
            ...patch,
          } as CanvasNodeData,
        }
        : node
    ));
    persistCanvasSnapshot({
      immediate: true,
      nodesOverride: patchedNodes,
      edgesOverride: canvasState.edges,
    });
  }, [persistCanvasSnapshot]);

  useEffect(() => {
    const handleBeforeUnload = () => {
      persistCanvasSnapshot({ immediate: true });
    };
    const unregister = registerCanvasCapture(handleBeforeUnload);
    window.addEventListener('pagehide', handleBeforeUnload);
    document.addEventListener('visibilitychange', handleBeforeUnload);

    return () => {
      unregister();
      window.removeEventListener('pagehide', handleBeforeUnload);
      document.removeEventListener('visibilitychange', handleBeforeUnload);
      persistCanvasSnapshot({ immediate: true });
    };
  }, [persistCanvasSnapshot]);

  useEffect(() => {
    const unsubscribeOpen = canvasEventBus.subscribe('tool-dialog/open', (payload) => {
      openToolDialog(payload);
    });
    const unsubscribeClose = canvasEventBus.subscribe('tool-dialog/close', () => {
      closeToolDialog();
    });

    return () => {
      unsubscribeOpen();
      unsubscribeClose();
    };
  }, [openToolDialog, closeToolDialog]);

  useEffect(() => {
    isRestoringCanvasRef.current = true;
    const project = getCurrentProject();
    if (project) {
      const restored = restoreSubmissionNodes(project.id, project.activeCanvasId, project.nodes);
      setCanvasData(restored, project.edges, project.history);
      const loaded = useCanvasStore.getState();
      restoredSnapshot.current = {
        projectId: project.id, canvasId: project.activeCanvasId, nodes: loaded.nodes, edges: loaded.edges, history: loaded.history,
      };
      if (restored.some((node, index) => node !== project.nodes[index])) {
        saveCurrentProject(loaded.nodes, loaded.edges, project.viewport, loaded.history);
      }
      setViewportState(project.viewport ?? DEFAULT_VIEWPORT);
      requestAnimationFrame(() => {
        reactFlowInstance.setViewport(project.viewport ?? DEFAULT_VIEWPORT, { duration: 0 });
      });
    } else {
      setViewportState(DEFAULT_VIEWPORT);
    }
    const restoreTimer = setTimeout(() => {
      isRestoringCanvasRef.current = false;
    }, 0);

    return () => {
      clearTimeout(restoreTimer);
      if (saveTimerRef.current) {
        clearTimeout(saveTimerRef.current);
        saveTimerRef.current = null;
      }
      closeImageViewer();
      closePanoramaViewer();
    };
  }, [
    closeImageViewer,
    closePanoramaViewer,
    getCurrentProject,
    currentProjectId,
    activeCanvasId,
    persistCanvasSnapshot,
    reactFlowInstance,
    setCanvasData,
    setViewportState,
  ]);

  useEffect(() => {
    if (isRestoringCanvasRef.current || dragHistorySnapshot) {
      return;
    }

    scheduleCanvasPersist();
  }, [nodes, edges, history, dragHistorySnapshot, scheduleCanvasPersist]);

  useEffect(() => {
    const sleep = (delayMs: number) =>
      new Promise<void>((resolve) => {
        window.setTimeout(resolve, delayMs);
      });

    const pendingExportNodes = nodes.filter((node) => {
      const isExportNode = node.type === CANVAS_NODE_TYPES.exportImage;
      const isImageEditNode = node.type === CANVAS_NODE_TYPES.imageEdit;
      const isStoryboardGenNode = node.type === CANVAS_NODE_TYPES.storyboardGen;
      const isTextGenNode = node.type === CANVAS_NODE_TYPES.textGen;
      const isVideoGenNode = node.type === CANVAS_NODE_TYPES.videoGen;
      const isAudioGenNode = node.type === CANVAS_NODE_TYPES.audioGen;
      if (!isExportNode && !isImageEditNode && !isStoryboardGenNode && !isTextGenNode && !isVideoGenNode && !isAudioGenNode) {
        return false;
      }
      const data = node.data as Record<string, unknown>;
      return data.isGenerating === true && typeof data.generationJobId === 'string' && data.generationJobId.length > 0;
    });

    for (const pendingNode of pendingExportNodes) {
      const pendingJobId = (pendingNode.data as Record<string, unknown>).generationJobId;
      const pollKey = JSON.stringify([currentProjectId, activeCanvasId, pendingNode.id, pendingJobId]);
      if (activeGenerationPollNodeIdsRef.current.has(pollKey)) continue;
      activeGenerationPollNodeIdsRef.current.add(pollKey);
      const isCurrent = () => {
        const project = useProjectStore.getState();
        const node = useCanvasStore.getState().nodes.find((item) => item.id === pendingNode.id);
        const data = node?.data as Record<string, unknown> | undefined;
        return project.currentProjectId === currentProjectId
          && (project.currentProject?.activeCanvasId ?? null) === activeCanvasId
          && data?.isGenerating === true && data.generationJobId === pendingJobId;
      };

      void (async () => {
        try {
          while (isCurrent()) {
            const currentNode = useCanvasStore.getState().nodes.find((node) => node.id === pendingNode.id);
            if (!currentNode) {
              break;
            }

            const currentData = currentNode.data as Record<string, unknown>;
            const jobId = typeof currentData.generationJobId === 'string' ? currentData.generationJobId : '';
            const isGenerating = currentData.isGenerating === true;
            if (!jobId || !isGenerating) {
              break;
            }

            const generationProviderId = typeof currentData.generationProviderId === 'string'
              ? currentData.generationProviderId
              : '';
            if (generationProviderId) {
              const providerApiKey = getProviderApiKey(
                apiKeys,
                customApiProviders,
                generationProviderId
              );
              if (providerApiKey) {
                await canvasAiGateway.setApiKey(generationProviderId, providerApiKey).catch((error) => {
                  console.warn('[GenerationJob] set_api_key failed before poll', {
                    nodeId: pendingNode.id,
                    generationProviderId,
                    error,
                  });
                });
              }
            }

            const jobIds = Array.isArray(currentData.generationJobIds)
              ? currentData.generationJobIds
                .filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
              : [];
            const effectiveJobIds = Array.from(new Set([jobId, ...jobIds]));
            const statuses = await pollUniqueJobs(effectiveJobIds, id => canvasAiGateway.getGenerateImageJob(id));
            let status = statuses[0];
            let partialError = '';
            if (!isCurrent()) break;
            const currentNodeType = currentNode.type;
            const isMultiImageGeneration =
              effectiveJobIds.length > 1
              && (
                currentNodeType === CANVAS_NODE_TYPES.imageEdit
                || currentNodeType === CANVAS_NODE_TYPES.exportImage
                || currentNodeType === CANVAS_NODE_TYPES.storyboardGen
              );
            if (isMultiImageGeneration) {
              const finishedStatuses = statuses.filter(Boolean);
              const succeededResults = finishedStatuses
                .filter((item) => item?.status === 'succeeded' && typeof item.result === 'string' && item.result.trim())
                .flatMap((item) => parseImageResultItems(
                  item?.result?.trim() ?? '',
                  { allowDuplicateUrls: true }
                ).map((resultItem) => resultItem.imageUrl));
              const expectedResultCount = typeof currentData.generationExpectedResultCount === 'number'
                && Number.isFinite(currentData.generationExpectedResultCount)
                ? Math.max(1, Math.round(currentData.generationExpectedResultCount))
                : effectiveJobIds.length;
              const hasRunningJob = statuses.some((item) => !item || item.status === 'queued' || item.status === 'running');
              if (hasRunningJob) {
                if (succeededResults.length > 0) {
                  updateNodeData(pendingNode.id, {
                    generationErrorDetails: `多图生成中：已完成 ${succeededResults.length}/${expectedResultCount}`,
                  } as Partial<CanvasNodeData>, { recordHistory: false });
                }
                await sleep(GENERATION_JOB_POLL_INTERVAL_MS);
                continue;
              }
              if (succeededResults.length > 0 && succeededResults.length < expectedResultCount) {
                partialError = t('ai.partialResults', { received: succeededResults.length, expected: expectedResultCount });
              }
              if (succeededResults.length > 0) {
                status = {
                  job_id: jobId,
                  status: 'succeeded',
                  result: JSON.stringify(succeededResults),
                  error: null,
                };
              } else {
                const failedStatus = finishedStatuses.find((item) => item?.status === 'failed' || item?.status === 'not_found');
                status = failedStatus ?? status;
              }
            }
            if (statuses.some(isUncertainJob)) {
              updateNodeData(pendingNode.id, {
                generationUnconfirmed: true,
                generationUnconfirmedJobIds: effectiveJobIds.filter((id, index) => isUncertainJob(statuses[index])
                  || (isHuayiImageJob(id) && statuses[index]?.status === 'succeeded')),
              }, { recordHistory: false });
              if (status?.status !== 'succeeded' || !status.result?.trim()) {
                updateNodeData(pendingNode.id, {
                  isGenerating: false, generationJobId: null, generationJobIds: [],
                  generationError: (status?.uncertain || status?.error?.startsWith('视频查询待核实')) && status.error
                    ? status.error : t('ai.unknownSubmission'),
                  generationErrorDetails: null,
                }, { recordHistory: false });
                persistCanvasSnapshot({ immediate: true });
                break;
              }
            }
            if (!status) {
              await sleep(GENERATION_JOB_POLL_INTERVAL_MS);
              continue;
            }

            if (status.status === 'queued' || status.status === 'running') {
              if (typeof status.error === 'string' && status.error.trim()) {
                const runningErrorMessage = status.error.trim();
                if (isTerminalGenerationJobError(runningErrorMessage)) {
                  const generationClientSessionId = typeof currentData.generationClientSessionId === 'string'
                    ? currentData.generationClientSessionId
                    : '';
                  const shouldShowDialog = generationClientSessionId === CURRENT_RUNTIME_SESSION_ID;
                  if (shouldShowDialog) {
                    const reportText = buildGenerationErrorReport({
                      errorMessage: runningErrorMessage,
                      errorDetails: runningErrorMessage,
                      context: currentData.generationDebugContext,
                    });
                    void showErrorDialog(runningErrorMessage, t('common.error'), runningErrorMessage, reportText);
                  }
                  updateNodeData(pendingNode.id, {
                    isGenerating: false,
                    generationStartedAt: null,
                    generationJobId: null,
                    generationJobIds: [],
                    generationExpectedResultCount: undefined,
                    generationRetryPayload: undefined,
                    generationRetryCount: undefined,
                    generationProviderId: null,
                    generationClientSessionId: null,
                    generationStoryboardMetadata: undefined,
                    generationError: runningErrorMessage,
                    generationErrorDetails: runningErrorMessage,
                  }, { recordHistory: false });
                  persistCanvasSnapshot({ immediate: true });
                  break;
                }
                const runningErrorPatch: Partial<CanvasNodeData> = {
                  generationErrorDetails: runningErrorMessage,
                };
                if (currentData.generationErrorDetails !== runningErrorMessage) {
                  updateNodeData(pendingNode.id, runningErrorPatch, { recordHistory: false });
                }
              } else if (currentNodeType === CANVAS_NODE_TYPES.videoGen && currentData.generationErrorDetails) {
                updateNodeData(pendingNode.id, { generationErrorDetails: null }, { recordHistory: false });
              }
              await sleep(GENERATION_JOB_POLL_INTERVAL_MS);
              continue;
            }

            if (status.status === 'succeeded' && typeof status.result === 'string' && status.result.trim()) {
              const result = status.result.trim();
              const nodeType = currentNode.type;

              // Handle different node types
              if (nodeType === CANVAS_NODE_TYPES.textGen) {
                // Text generation - update content field
                const structuredStatus = buildStructuredScriptStatus({ text: result });
                const textResultPatch: Partial<CanvasNodeData> = {
                  content: structuredStatus.content,
                  structuredScript: structuredStatus.payload,
                  structuredScriptError: structuredStatus.error,
                  structuredScriptUpdatedAt: structuredStatus.updatedAt,
                  isGenerating: false,
                  generationStartedAt: null,
                  generationJobId: null,
                  generationJobIds: [],
                  generationExpectedResultCount: undefined,
                  generationRetryPayload: undefined,
                  generationRetryCount: undefined,
                  generationProviderId: null,
                  generationClientSessionId: null,
                  generationError: null,
                };
                updateNodeData(pendingNode.id, textResultPatch, { recordHistory: false });
                persistNodePatchSnapshot(pendingNode.id, textResultPatch);
                break;
              } else if (nodeType === CANVAS_NODE_TYPES.audioGen) {
                let audioResult: Record<string, unknown> | null = null;
                try {
                  const parsedResult: unknown = JSON.parse(result);
                  if (parsedResult && typeof parsedResult === 'object' && !Array.isArray(parsedResult)) {
                    audioResult = parsedResult as Record<string, unknown>;
                  }
                } catch {
                  // Other audio providers return a URL or data URL directly.
                }
                const isApilioSunoLyrics = currentData.model === 'apilio/suno_lyrics';
                const audioUrl = typeof audioResult?.audio_url === 'string'
                  ? audioResult.audio_url
                  : typeof audioResult?.wav_url === 'string'
                    ? audioResult.wav_url
                    : result;
                const durationValue = audioResult?.duration_seconds;
                const audioDurationSeconds = typeof durationValue === 'number'
                  ? durationValue
                  : typeof durationValue === 'string'
                    ? Number.parseFloat(durationValue)
                    : Number.NaN;
                const audioResultPatch: Partial<CanvasNodeData> = {
                  audioUrl: isApilioSunoLyrics ? null : audioUrl,
                  generatedLyrics: isApilioSunoLyrics
                    ? result
                    : typeof audioResult?.lyrics === 'string'
                      ? audioResult.lyrics
                      : null,
                  audioCoverUrl: typeof audioResult?.image_url === 'string' ? audioResult.image_url : null,
                  audioTitle: typeof audioResult?.title === 'string' ? audioResult.title : null,
                  audioDurationSeconds: Number.isFinite(audioDurationSeconds) ? audioDurationSeconds : null,
                  isGenerating: false,
                  generationStartedAt: null,
                  generationJobId: null,
                  generationJobIds: [],
                  generationExpectedResultCount: undefined,
                  generationRetryPayload: undefined,
                  generationRetryCount: undefined,
                  generationProviderId: null,
                  generationClientSessionId: null,
                  generationError: null,
                };
                updateNodeData(pendingNode.id, audioResultPatch, { recordHistory: false });
                persistNodePatchSnapshot(pendingNode.id, audioResultPatch);
                break;
              } else if (nodeType === CANVAS_NODE_TYPES.videoGen) {
                let localVideoUrl = result;
                if (isTauri()) {
                  try {
                    localVideoUrl = await persistImageSource(result);
                  } catch (persistError) {
                    console.warn('[Canvas] failed to persist generated video locally; using remote result', persistError);
                  }
                }
                if (!isCurrent()) break;
                const videoResultPatch: Partial<CanvasNodeData> = {
                  videoUrl: localVideoUrl,
                  imageUrl: localVideoUrl,
                  previewImageUrl: null,
                  localVideoPath: localVideoUrl,
                  remoteVideoUrl: result,
                  aspectRatio: typeof currentData.requestAspectRatio === 'string'
                    && !['auto', 'adaptive'].includes(currentData.requestAspectRatio.trim().toLowerCase())
                    ? currentData.requestAspectRatio
                    : '16:9',
                  isGenerating: false,
                  generationStartedAt: null,
                  generationJobId: null,
                  generationJobIds: [],
                  generationExpectedResultCount: undefined,
                  generationRetryPayload: undefined,
                  generationRetryCount: undefined,
                  generationProviderId: null,
                  generationClientSessionId: null,
                  generationError: null,
                  generationErrorDetails: null,
                  generationDebugContext: undefined,
                };
                updateNodeData(pendingNode.id, videoResultPatch, { recordHistory: false });
                persistNodePatchSnapshot(pendingNode.id, videoResultPatch);
                break;
              } else {
                // Image generation results are normalized into local image assets.
                const targetAspectRatio = typeof currentData.requestAspectRatio === 'string'
                  && currentData.requestAspectRatio !== 'auto'
                  ? currentData.requestAspectRatio
                  : '';
                const resultItems = parseImageResultItems(result, { allowDuplicateUrls: true });
                const expectedResultCount = typeof currentData.generationExpectedResultCount === 'number'
                  && Number.isFinite(currentData.generationExpectedResultCount)
                  ? Math.max(1, Math.round(currentData.generationExpectedResultCount))
                  : 0;
                const sources = expectedResultCount > 0 ? resultItems.slice(0, expectedResultCount) : resultItems;
                const metadata = currentData.generationStoryboardMetadata as GenerationStoryboardMetadata | undefined;
                const storyboard = metadata && Number.isFinite(metadata.gridRows) && Number.isFinite(metadata.gridCols)
                  && Array.isArray(metadata.frameNotes) ? {
                    gridRows: Math.max(1, Math.round(metadata.gridRows)),
                    gridCols: Math.max(1, Math.round(metadata.gridCols)),
                    frameNotes: metadata.frameNotes,
                  } : undefined;
                const replacingImage = nodeType === CANVAS_NODE_TYPES.imageEdit
                  && Boolean(currentData.imageUrl || currentData.previewImageUrl || (Array.isArray(currentData.images) && currentData.images.length));
                const prepared = await prepareGeneratedImages(sources, {
                  targetAspectRatio,
                  storyboard,
                  panorama: currentData.panoramaPostProcess === true && currentData.imageViewMode === 'panorama'
                    && nodeType === CANVAS_NODE_TYPES.imageEdit,
                  disablePreview: currentData.disablePreviewImage === true,
                  isCurrent,
                  showFirst: (item, ratio) => !replacingImage && updateNodeData(pendingNode.id, {
                    imageUrl: item.imageUrl,
                    previewImageUrl: item.previewImageUrl ?? null,
                    images: [item],
                    mainImageIndex: 0,
                    aspectRatio: ratio || undefined,
                  }, { recordHistory: false }),
                });
                if (!prepared || !isCurrent()) break;
                const mainPreparedItem = prepared.images[0];
                if (!mainPreparedItem) {
                  const errorPatch = {
                    ...finishImageGeneration(),
                    ...(effectiveJobIds.every(isHuayiImageJob)
                      ? { generationUnconfirmed: true, generationUnconfirmedJobIds: effectiveJobIds } : {}),
                    generationError: t('ai.missingImageResult'),
                  };
                  updateNodeData(pendingNode.id, errorPatch, { recordHistory: false });
                  persistNodePatchSnapshot(pendingNode.id, errorPatch);
                  break;
                }
                const characterCacheKey = typeof currentData.characterCacheKey === 'string'
                  ? currentData.characterCacheKey
                  : '';
                if (characterCacheKey) {
                  const prompt = typeof currentData.prompt === 'string' ? currentData.prompt : '';
                  upsertCharacterCacheEntry({
                    key: characterCacheKey,
                    prompt,
                    imageUrl: mainPreparedItem.imageUrl,
                    updatedAt: Date.now(),
                  });
                }

                const imageResultPatch: Partial<CanvasNodeData> = {
                  imageUrl: mainPreparedItem.imageUrl,
                  previewImageUrl: mainPreparedItem.previewImageUrl ?? null,
                  images: prepared.images,
                  characterCacheHit: false,
                  mainImageIndex: 0,
                  isImagesExpanded: false,
                  aspectRatio: targetAspectRatio || prepared.aspectRatio || undefined,
                  ...finishImageGeneration(),
                  generationErrorDetails: [partialError, ...prepared.errors].filter(Boolean).join('\n') || null,
                  panoramaPostProcessError: prepared.panoramaPostProcessError,
                };
                updateNodeData(pendingNode.id, imageResultPatch, { recordHistory: replacingImage, completedGeneration: replacingImage });
                persistNodePatchSnapshot(pendingNode.id, imageResultPatch);
                if (partialError) void showErrorDialog(partialError, t('common.error'));
                break;
              }
            }

            const errorMessage = status.error ?? (status.status === 'not_found' ? 'generation job not found' : 'generation failed');
            const generationClientSessionId = typeof currentData.generationClientSessionId === 'string'
              ? currentData.generationClientSessionId
              : '';
            const shouldShowDialog = generationClientSessionId === CURRENT_RUNTIME_SESSION_ID;
            if (shouldShowDialog) {
              const reportText = buildGenerationErrorReport({
                errorMessage,
                errorDetails: status.error ?? undefined,
                context: currentData.generationDebugContext,
              });
              void showErrorDialog(errorMessage, t('common.error'), status.error ?? undefined, reportText);
            }

            // Handle error for different node types
            const nodeType = currentNode.type;
            if (nodeType === CANVAS_NODE_TYPES.textGen || nodeType === CANVAS_NODE_TYPES.audioGen) {
              updateNodeData(pendingNode.id, {
                isGenerating: false,
                generationStartedAt: null,
                generationJobId: null,
                generationJobIds: [],
                generationExpectedResultCount: undefined,
                generationRetryPayload: undefined,
                generationRetryCount: undefined,
                generationProviderId: null,
                generationClientSessionId: null,
                generationError: errorMessage,
              }, { recordHistory: false });
              persistCanvasSnapshot({ immediate: true });
            } else {
              updateNodeData(pendingNode.id, {
                isGenerating: false,
                generationStartedAt: null,
                generationJobId: null,
                generationJobIds: [],
                generationExpectedResultCount: undefined,
                generationRetryPayload: undefined,
                generationRetryCount: undefined,
                generationProviderId: null,
                generationClientSessionId: null,
                generationStoryboardMetadata: undefined,
                generationError: errorMessage,
                generationErrorDetails: status.error ?? null,
              }, { recordHistory: false });
              persistCanvasSnapshot({ immediate: true });
            }
            break;
          }
        } finally {
          activeGenerationPollNodeIdsRef.current.delete(pollKey);
        }
      })();
    }
  }, [activeCanvasId, apiKeys, currentProjectId, customApiProviders, nodes, persistCanvasSnapshot, persistNodePatchSnapshot, updateNodeData, t]);

  useEffect(() => {
    const element = wrapperRef.current;
    if (!element) {
      return;
    }

    const updateSize = () => {
      const rect = element.getBoundingClientRect();
      setCanvasViewportSize({
        width: Math.max(0, Math.round(rect.width)),
        height: Math.max(0, Math.round(rect.height)),
      });
    };

    updateSize();
    const observer = new ResizeObserver(updateSize);
    observer.observe(element);

    return () => {
      observer.disconnect();
    };
  }, [setCanvasViewportSize]);

  const handleNodesChange = useCallback(
    (changes: NodeChange<CanvasNode>[]) => {
      if (
        Date.now() < ctrlMultiSelectSuppressSelectUntilRef.current &&
        changes.length > 0 &&
        changes.every((change) => change.type === 'select')
      ) {
        return;
      }

      applyNodesChange(changes);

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

      if (hasInteractionMove) {
        return;
      }

      if (hasInteractionEnd) {
        scheduleCanvasPersist(0);
        return;
      }

      scheduleCanvasPersist();
    },
    [applyNodesChange, scheduleCanvasPersist]
  );

  const handleEdgesChange = useCallback(
    (changes: EdgeChange<CanvasEdge>[]) => {
      applyEdgesChange(changes);
      scheduleCanvasPersist();
    },
    [applyEdgesChange, scheduleCanvasPersist]
  );

  const handleEdgeDoubleClick = useCallback(
    (event: ReactMouseEvent, edge: CanvasEdge) => {
      event.preventDefault();
      event.stopPropagation();
      deleteEdge(edge.id);
      scheduleCanvasPersist(0);
    },
    [deleteEdge, scheduleCanvasPersist]
  );

  const handleEdgeClick = useCallback((event: ReactMouseEvent) => {
    if (!suppressNextEdgeClickRef.current) {
      return;
    }
    suppressNextEdgeClickRef.current = false;
    event.preventDefault();
    event.stopPropagation();
  }, []);

  const handleConnect = useCallback(
    (connection: Connection) => {
      if (!canNodeBeManualConnectionSource(connection.source, nodes)) {
        return;
      }
      connectNodes(connection);
      scheduleCanvasPersist(0);
    },
    [connectNodes, nodes, scheduleCanvasPersist]
  );

  const handleMoveEnd = useCallback(
    (_event: unknown, viewport: Viewport) => {
      if (viewportUpdateFrameRef.current !== null) {
        window.cancelAnimationFrame(viewportUpdateFrameRef.current);
        viewportUpdateFrameRef.current = null;
      }
      pendingViewportRef.current = null;
      setViewportState(viewport);
      const project = getCurrentProject();
      if (!project || isRestoringCanvasRef.current) {
        return;
      }
      saveCurrentProjectViewport(viewport);
    },
    [getCurrentProject, saveCurrentProjectViewport, setViewportState]
  );

  const handleMove = useCallback(
    (_event: unknown, viewport: Viewport) => {
      if (alignmentGuides.length > 0) {
        pendingViewportRef.current = viewport;
        if (viewportUpdateFrameRef.current !== null) {
          return;
        }
        viewportUpdateFrameRef.current = window.requestAnimationFrame(() => {
          viewportUpdateFrameRef.current = null;
          const nextViewport = pendingViewportRef.current;
          pendingViewportRef.current = null;
          if (nextViewport) {
            setViewportState(nextViewport);
          }
        });
      }
    },
    [alignmentGuides.length, setViewportState]
  );

  const handleMoveStart = useCallback(() => {
    setNodeContextMenu(null);
  }, []);

  useEffect(() => () => {
    if (viewportUpdateFrameRef.current !== null) {
      window.cancelAnimationFrame(viewportUpdateFrameRef.current);
      viewportUpdateFrameRef.current = null;
    }
  }, []);

  const handleFitCanvas = useCallback(() => {
    const hasNodes = useCanvasStore.getState().nodes.length > 0;
    if (hasNodes) {
      void reactFlowInstance.fitView({ padding: 0.18, duration: 220 });
      return;
    }
    reactFlowInstance.setViewport(DEFAULT_VIEWPORT, { duration: 220 });
  }, [reactFlowInstance]);

  const handleZoomSliderChange = useCallback(
    (event: React.ChangeEvent<HTMLInputElement>) => {
      const nextZoom = Number(event.target.value) / 100;
      if (!Number.isFinite(nextZoom)) {
        return;
      }
      void reactFlowInstance.zoomTo(nextZoom, { duration: 80 });
    },
    [reactFlowInstance]
  );

  useEffect(() => {
    const wrapperElement = wrapperRef.current;
    if (!wrapperElement) {
      return;
    }

    const edgePathSelector = '.react-flow__edge-path, .react-flow__edge-interaction';
    const dragThreshold = 4;

    const handlePointerDown = (event: PointerEvent) => {
      if (event.button !== 0) {
        return;
      }

      const target = event.target as HTMLElement | null;
      if (!target) {
        return;
      }

      if (target.closest('.react-flow__edgeupdater')) {
        return;
      }

      const edgePathElement = target.closest(edgePathSelector);
      if (!edgePathElement) {
        return;
      }

      const viewport = reactFlowInstance.getViewport();
      edgePanGestureRef.current = {
        active: true,
        pointerId: event.pointerId,
        startClientX: event.clientX,
        startClientY: event.clientY,
        startViewportX: viewport.x,
        startViewportY: viewport.y,
        zoom: viewport.zoom,
        moved: false,
      };
    };

    const handlePointerMove = (event: PointerEvent) => {
      const gesture = edgePanGestureRef.current;
      if (!gesture || !gesture.active || event.pointerId !== gesture.pointerId) {
        return;
      }

      const deltaX = event.clientX - gesture.startClientX;
      const deltaY = event.clientY - gesture.startClientY;

      if (!gesture.moved && Math.hypot(deltaX, deltaY) >= dragThreshold) {
        gesture.moved = true;
      }
      if (!gesture.moved) {
        return;
      }

      suppressNextEdgeClickRef.current = true;
      reactFlowInstance.setViewport(
        {
          x: gesture.startViewportX + deltaX,
          y: gesture.startViewportY + deltaY,
          zoom: gesture.zoom,
        },
        { duration: 0 }
      );
    };

    const completeEdgePanGesture = () => {
      const gesture = edgePanGestureRef.current;
      if (!gesture) {
        return;
      }

      edgePanGestureRef.current = null;
      if (!gesture.moved) {
        return;
      }

      const viewport = reactFlowInstance.getViewport();
      setViewportState(viewport);
      const project = getCurrentProject();
      if (!project || isRestoringCanvasRef.current) {
        return;
      }
      saveCurrentProjectViewport(viewport);
    };

    const handlePointerUp = (event: PointerEvent) => {
      const gesture = edgePanGestureRef.current;
      if (!gesture || event.pointerId !== gesture.pointerId) {
        return;
      }
      completeEdgePanGesture();
    };

    const handlePointerCancel = (event: PointerEvent) => {
      const gesture = edgePanGestureRef.current;
      if (!gesture || event.pointerId !== gesture.pointerId) {
        return;
      }
      completeEdgePanGesture();
    };

    wrapperElement.addEventListener('pointerdown', handlePointerDown, true);
    window.addEventListener('pointermove', handlePointerMove, true);
    window.addEventListener('pointerup', handlePointerUp, true);
    window.addEventListener('pointercancel', handlePointerCancel, true);

    return () => {
      wrapperElement.removeEventListener('pointerdown', handlePointerDown, true);
      window.removeEventListener('pointermove', handlePointerMove, true);
      window.removeEventListener('pointerup', handlePointerUp, true);
      window.removeEventListener('pointercancel', handlePointerCancel, true);
    };
  }, [
    getCurrentProject,
    reactFlowInstance,
    saveCurrentProjectViewport,
    setViewportState,
  ]);

  const selectedUploadNodeId = useMemo(() => {
    if (selectedNodeIds.length !== 1) {
      return null;
    }
    const selectedNode = nodes.find((node) => node.id === selectedNodeIds[0]);
    if (!selectedNode || selectedNode.type !== CANVAS_NODE_TYPES.upload) {
      return null;
    }
    return selectedNode.id;
  }, [nodes, selectedNodeIds]);

  const replaceNodeMainImage = useCallback((
    targetNodeId: string,
    image: NodeImageSource
  ) => {
    const targetNode = nodes.find((node) => node.id === targetNodeId);
    if (!isReplaceableImageNode(targetNode)) {
      return;
    }

    const patch: Partial<CanvasNodeData> = {
      imageUrl: image.imageUrl,
      previewImageUrl: image.previewImageUrl,
      sourceFileName: image.sourceFileName,
      images: [{
        imageUrl: image.imageUrl,
        previewImageUrl: image.previewImageUrl,
        sourceUrl: image.imageUrl,
        thumbUrl: image.previewImageUrl ?? image.imageUrl,
        localPath: image.imageUrl,
      }],
      mainImageIndex: 0,
      isImagesExpanded: false,
      aspectRatio: image.aspectRatio,
      isGenerating: false,
      generationStartedAt: null,
      generationJobId: null,
      generationError: null,
    };

    updateNodeData(targetNode.id, patch);
    scheduleCanvasPersist(0);
  }, [nodes, scheduleCanvasPersist, updateNodeData]);

  const handleReplaceImageFileChange = useCallback((event: ChangeEvent<HTMLInputElement>) => {
    const file = event.currentTarget.files?.[0] ?? null;
    const targetNodeId = pendingReplaceImageTargetIdRef.current;
    event.currentTarget.value = '';
    pendingReplaceImageTargetIdRef.current = null;
    if (!file || !targetNodeId || !file.type.startsWith('image/')) {
      return;
    }

    void prepareNodeImageFromFile(file)
      .then((prepared) => {
        replaceNodeMainImage(targetNodeId, {
          imageUrl: prepared.imageUrl,
          previewImageUrl: prepared.previewImageUrl,
          aspectRatio: prepared.aspectRatio,
          sourceFileName: file.name || null,
        });
      })
      .catch((error) => {
        console.error('Failed to replace node main image', error);
      });
  }, [replaceNodeMainImage]);

  const handleUploadMaterialFileChange = useCallback((event: ChangeEvent<HTMLInputElement>) => {
    const file = event.currentTarget.files?.[0] ?? null;
    const targetNodeId = pendingUploadMaterialNodeIdRef.current;
    event.currentTarget.value = '';
    pendingUploadMaterialNodeIdRef.current = null;
    if (!file || !targetNodeId) {
      return;
    }

    void prepareUploadMaterialData(file)
      .then((prepared) => {
        updateNodeData(targetNodeId, prepared as Partial<CanvasNodeData>);
        scheduleCanvasPersist(0);
      })
      .catch((error) => {
        console.error('Failed to upload material node file', error);
        const message = error instanceof Error ? error.message : String(error);
        void showErrorDialog(message || '上传素材失败', '上传素材失败');
      });
  }, [scheduleCanvasPersist, updateNodeData]);

  const triggerSelectedMainImageReplace = useCallback(() => {
    const selectedNodes = nodes.filter((node) => selectedNodeIds.includes(node.id));
    if (selectedNodes.length === 1) {
      const targetNode = selectedNodes[0];
      if (!isReplaceableImageNode(targetNode)) {
        return false;
      }
      pendingReplaceImageTargetIdRef.current = targetNode.id;
      replaceImageInputRef.current?.click();
      return true;
    }

    if (selectedNodeIds.length === 2) {
      const [sourceNodeId, targetNodeId] = selectedNodeIds;
      const sourceNode = nodes.find((node) => node.id === sourceNodeId) ?? null;
      const targetNode = nodes.find((node) => node.id === targetNodeId) ?? null;
      const image = sourceNode ? getNodeImageSource(sourceNode) : null;
      if (!sourceNode || !targetNode || !isImageSourceNode(sourceNode) || !isReplaceableImageNode(targetNode) || !image) {
        return false;
      }
      replaceNodeMainImage(targetNode.id, image);
      return true;
    }

    return false;
  }, [nodes, replaceNodeMainImage, selectedNodeIds]);

  const canvasShortcutsBlocked = useCallback(() => {
    const state = useCanvasStore.getState();
    return !!(showDirectorDesk || activeAssetPage || canvasActionDialog || state.activeToolDialog
      || state.imageViewer.isOpen || state.panoramaViewer.isOpen || document.querySelector('[aria-modal="true"],dialog[open]'));
  }, [showDirectorDesk, activeAssetPage, canvasActionDialog]);

  const copyNodesToClipboard = useCallback((sourceNodeIds: string[]) => {
    const snapshot = collectCanvasFragment({ nodes, edges }, sourceNodeIds);
    if (snapshot.nodes.length === 0) {
      return false;
    }
    copiedSnapshotRef.current = snapshot;
    // Only write titles to the OS clipboard. Keep node data and edges in memory.
    const label = snapshot.nodes.map(resolveCanvasNodeTitle).join('\n') || '华艺画布';
    clipboardLabel.current = null;
    void navigator.clipboard?.writeText?.(label).then(() => {
      if (copiedSnapshotRef.current === snapshot) clipboardLabel.current = label;
    }).catch(() => { /* WebView may disallow OS clipboard writes. */ });
    pasteIterationRef.current = 0;
    setClipboardVersion((value) => value + 1);
    return true;
  }, [edges, nodes]);

  const pasteClipboardSnapshot = useCallback(() => {
    const snapshot = copiedSnapshotRef.current;
    if (!snapshot || snapshot.nodes.length === 0) {
      return null as DuplicateResult | null;
    }

    const baseOffset = { x: 44 + pasteIterationRef.current * 8, y: 30 + pasteIterationRef.current * 6 };
    const copy = duplicateCanvasFragment(snapshot, baseOffset, prepareDuplicatedNodeData);
    appendFragment(copy.nodes, copy.edges);
    pasteIterationRef.current += 1;
    scheduleCanvasPersist(0);
    return copy;
  }, [appendFragment, scheduleCanvasPersist]);

  const toggleNodeSelection = useCallback((nodeId: string) => {
    const selectedSet = new Set(useCanvasStore.getState().selectedNodeIds);
    if (selectedSet.has(nodeId)) {
      selectedSet.delete(nodeId);
    } else {
      selectedSet.add(nodeId);
    }
    setSelectedNodes(Array.from(selectedSet));
  }, [setSelectedNodes]);

  useEffect(() => {
    if (selectedNodeIds.length === 1) {
      if (selectedNodeId !== selectedNodeIds[0]) {
        setSelectedNode(selectedNodeIds[0]);
      }
      return;
    }

    if (selectedNodeIds.length === 0 && selectedNodeId !== null) {
      setSelectedNode(null);
    }
  }, [selectedNodeId, selectedNodeIds, setSelectedNode]);

  useEffect(() => {
    const handleCtrlNodePointerDown = (event: PointerEvent) => {
      if (event.button !== 0 || !(event.ctrlKey || event.metaKey)) {
        return;
      }
      const wrapper = wrapperRef.current;
      if (!wrapper || !event.target || !wrapper.contains(event.target as Node)) {
        return;
      }
      const targetElement = event.target instanceof HTMLElement ? event.target : null;
      const targetNodeId = targetElement?.closest<HTMLElement>('.react-flow__node[data-id]')?.dataset.id ?? null;
      const nodeId = targetNodeId ?? resolveNodeIdAtClientPoint(wrapper, event.clientX, event.clientY, nodes);
      if (!nodeId || !nodes.some((node) => node.id === nodeId)) {
        return;
      }

      event.preventDefault();
      event.stopPropagation();
      ctrlMultiSelectLockUntilRef.current = Date.now() + CTRL_MULTI_SELECT_LOCK_MS;
      ctrlMultiSelectSuppressSelectUntilRef.current = Date.now() + CTRL_MULTI_SELECT_LOCK_MS;
      toggleNodeSelection(nodeId);
    };

    document.addEventListener('pointerdown', handleCtrlNodePointerDown, true);
    return () => document.removeEventListener('pointerdown', handleCtrlNodePointerDown, true);
  }, [nodes, toggleNodeSelection]);

  useEffect(() => {
    const wrapper = wrapperRef.current;
    if (!wrapper) {
      return;
    }

    const shouldIgnoreManualPanTarget = (target: EventTarget | null): boolean => {
      const element = target instanceof HTMLElement ? target : null;
      if (!element) {
        return true;
      }
      return Boolean(
        element.closest(
          'input, textarea, select, [contenteditable="true"], button, a, [role="button"], .react-flow__handle, .react-flow__edgeupdater, .canvas-minimap, [data-canvas-editor-popover="true"]'
        )
      );
    };

    const finishManualPanGesture = (persistViewport: boolean) => {
      const gesture = manualPanGestureRef.current;
      manualPanGestureRef.current = null;
      setIsManualPanning(false);
      document.body.style.cursor = '';
      wrapper.style.cursor = '';

      if (!gesture || !persistViewport || !gesture.moved) {
        return;
      }

      const viewport = reactFlowInstance.getViewport();
      setViewportState(viewport);
      const project = getCurrentProject();
      if (!project || isRestoringCanvasRef.current) {
        return;
      }
      saveCurrentProjectViewport(viewport);
    };

    const handlePointerDown = (event: PointerEvent) => {
      if (!wrapper.contains(event.target as Node | null)) {
        return;
      }

      const isMiddlePan = event.button === 1;
      const isSpaceLeftPan = spaceHeldRef.current && event.button === 0;
      if (!isMiddlePan && !isSpaceLeftPan) {
        return;
      }

      if (shouldIgnoreManualPanTarget(event.target)) {
        return;
      }

      const viewport = reactFlowInstance.getViewport();
      manualPanGestureRef.current = {
        pointerId: event.pointerId,
        startClientX: event.clientX,
        startClientY: event.clientY,
        startViewportX: viewport.x,
        startViewportY: viewport.y,
        zoom: viewport.zoom,
        moved: false,
      };

      event.preventDefault();
      event.stopPropagation();
      event.stopImmediatePropagation();
      setIsManualPanning(true);
      document.body.style.cursor = 'grabbing';
      wrapper.style.cursor = 'grabbing';
      try {
        wrapper.setPointerCapture(event.pointerId);
      } catch {
        // Pointer capture is best-effort; window listeners still finish the gesture.
      }
    };

    const handlePointerMove = (event: PointerEvent) => {
      const gesture = manualPanGestureRef.current;
      if (!gesture || event.pointerId !== gesture.pointerId) {
        return;
      }

      const deltaX = event.clientX - gesture.startClientX;
      const deltaY = event.clientY - gesture.startClientY;
      if (!gesture.moved && Math.hypot(deltaX, deltaY) >= 2) {
        gesture.moved = true;
      }

      event.preventDefault();
      event.stopPropagation();
      event.stopImmediatePropagation();
      reactFlowInstance.setViewport(
        {
          x: gesture.startViewportX + deltaX,
          y: gesture.startViewportY + deltaY,
          zoom: gesture.zoom,
        },
        { duration: 0 }
      );
    };

    const handlePointerUp = (event: PointerEvent) => {
      const gesture = manualPanGestureRef.current;
      if (!gesture || event.pointerId !== gesture.pointerId) {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      finishManualPanGesture(true);
    };

    const handlePointerCancel = (event: PointerEvent) => {
      const gesture = manualPanGestureRef.current;
      if (!gesture || event.pointerId !== gesture.pointerId) {
        return;
      }
      finishManualPanGesture(false);
    };

    const handleAuxClick = (event: MouseEvent) => {
      if (event.button !== 1 || !wrapper.contains(event.target as Node | null)) {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      event.stopImmediatePropagation();
    };

    const handleWheel = (event: WheelEvent) => {
      if (!wrapper.contains(event.target as Node | null)) {
        return;
      }
      if (!isCanvasWheelIgnoredTarget(event.target)) {
        return;
      }
      event.stopPropagation();
    };

    const handleBlur = () => {
      finishManualPanGesture(false);
    };

    wrapper.addEventListener('pointerdown', handlePointerDown, true);
    wrapper.addEventListener('auxclick', handleAuxClick, true);
    wrapper.addEventListener('wheel', handleWheel, { capture: true, passive: false });
    window.addEventListener('pointermove', handlePointerMove, true);
    window.addEventListener('pointerup', handlePointerUp, true);
    window.addEventListener('pointercancel', handlePointerCancel, true);
    window.addEventListener('blur', handleBlur);

    return () => {
      wrapper.removeEventListener('pointerdown', handlePointerDown, true);
      wrapper.removeEventListener('auxclick', handleAuxClick, true);
      wrapper.removeEventListener('wheel', handleWheel, true);
      window.removeEventListener('pointermove', handlePointerMove, true);
      window.removeEventListener('pointerup', handlePointerUp, true);
      window.removeEventListener('pointercancel', handlePointerCancel, true);
      window.removeEventListener('blur', handleBlur);
      finishManualPanGesture(false);
      wrapper.style.cursor = '';
      if (document.body.style.cursor === 'grabbing') {
        document.body.style.cursor = '';
      }
    };
  }, [
    getCurrentProject,
    reactFlowInstance,
    saveCurrentProjectViewport,
    setViewportState,
  ]);

  // 从系统剪贴板粘贴图片时，在鼠标位置创建一个上传节点（与拖拽导入一致的处理）
  const createUploadNodeFromPastedImage = useCallback(async (file: File) => {
    try {
      const canvasId = useProjectStore.getState().currentProject?.activeCanvasId;
      const materialType = resolveUploadMaterialType(file);
      const prepared = await prepareUploadMaterialData(file);
      if (!canvasId || canvasId !== useProjectStore.getState().currentProject?.activeCanvasId) return;
      const wrapper = wrapperRef.current;
      const centerClient = wrapper
        ? (() => {
          const rect = wrapper.getBoundingClientRect();
          return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
        })()
        : { x: window.innerWidth / 2, y: window.innerHeight / 2 };
      const basePosition = reactFlowInstance.screenToFlowPosition(
        canvasPointerClientRef.current ?? centerClient
      );
      const nodeSize = materialType === 'video'
        ? IMPORTED_ASSET_VIDEO_SIZE
        : materialType === 'audio'
          ? { width: 384, height: 188 }
          : materialType === 'file'
            ? { width: 384, height: 220 }
            : resolveImportedImageCardSize(prepared.aspectRatio);
      const state = useCanvasStore.getState();
      const resolvedPosition = resolveFreeCanvasPosition(basePosition, nodeSize, state.nodes);
      const node = canvasNodeFactory.createNode(CANVAS_NODE_TYPES.upload, basePosition, {
        ...prepared,
        // 粘贴进来的图片用统一名字，避免显示 "导入图片：pasted-image.png" 这种临时名
        displayName: materialType === 'image'
          ? '粘贴图片'
          : prepared.displayName ?? resolveDroppedUploadDisplayName(file, materialType),
        isSizeManuallyAdjusted: true,
      });
      node.position = resolvedPosition;
      const sizedNode = applyNodeVisualSize(node, nodeSize);
      appendFragment([sizedNode]);
      scheduleCanvasPersist(0);
    } catch (error) {
      console.error('[Canvas] failed to import pasted image', error);
      void showErrorDialog('粘贴的图片导入失败，请重试，或直接把图片拖进画布。', '粘贴图片失败');
    }
  }, [reactFlowInstance, scheduleCanvasPersist, appendFragment]);

  useEffect(() => {
    const handlePaste = (event: ClipboardEvent) => {
      window.clearTimeout(pasteFallback.current);
      if (event.defaultPrevented || canvasShortcutsBlocked() || isTypingTarget(event.target)) {
        return;
      }

      const imageFile = resolveClipboardImageFile(event);
      if (!imageFile) {
        const text = event.clipboardData?.getData('text/plain').replace(/\r\n/g, '\n');
        if (copiedSnapshotRef.current && (!clipboardLabel.current || text === clipboardLabel.current.replace(/\r\n/g, '\n'))) {
          event.preventDefault();
          pasteClipboardSnapshot();
        }
        return;
      }

      // 选中了上传节点：图片替换该节点的素材（原有行为）
      if (selectedUploadNodeId) {
        event.preventDefault();
        canvasEventBus.publish('upload-node/paste-image', {
          nodeId: selectedUploadNodeId,
          file: imageFile,
        });
        return;
      }

      // 没有选中上传节点：从外部复制来的图片直接在画布上建一个素材节点
      event.preventDefault();
      void createUploadNodeFromPastedImage(imageFile);
    };

    document.addEventListener('paste', handlePaste);
    return () => {
      window.clearTimeout(pasteFallback.current);
      document.removeEventListener('paste', handlePaste);
    };
  }, [createUploadNodeFromPastedImage, selectedUploadNodeId, canvasShortcutsBlocked, pasteClipboardSnapshot]);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || canvasShortcutsBlocked() || isTypingTarget(event.target)) return;
      if (event.code === 'Space' && !isTypingTarget(event.target)) {
        spaceHeldRef.current = true;
        setSpaceHeld(true);
      }

      const commandPressed = event.ctrlKey || event.metaKey;
      const key = event.key.toLowerCase();
      const isSave = commandPressed && isKeyboardShortcutKey(event, 's', 'KeyS') && !event.shiftKey;

      if (isSave) {
        event.preventDefault();
        persistCanvasSnapshot({ immediate: true });
        return;
      }

      if (isTypingTarget(event.target)) {
        return;
      }

      if (event.key === 'Escape') {
        spaceHeldRef.current = false;
        setSpaceHeld(false);
        manualPanGestureRef.current = null;
        setIsManualPanning(false);
        if (document.body.style.cursor === 'grabbing') {
          document.body.style.cursor = '';
        }
        if (wrapperRef.current?.style.cursor === 'grabbing') {
          wrapperRef.current.style.cursor = '';
        }
        setShowShortcutMenu(false);
        setShowNodeMenu(false);
        setNodeContextMenu(null);
        setMenuAllowedTypes(undefined);
        setPendingConnectStart(null);
        setPreviewConnectionVisual(null);
        return;
      }

      const isUndo = commandPressed && isKeyboardShortcutKey(event, 'z', 'KeyZ') && !event.shiftKey;
      const isRedo = commandPressed && (
        isKeyboardShortcutKey(event, 'y', 'KeyY') ||
        (isKeyboardShortcutKey(event, 'z', 'KeyZ') && event.shiftKey)
      );
      const isGroup = commandPressed && isKeyboardShortcutKey(event, 'g', 'KeyG');
      const isCopy = commandPressed && isKeyboardShortcutKey(event, 'c', 'KeyC') && !event.shiftKey;
      const isCut = commandPressed && isKeyboardShortcutKey(event, 'x', 'KeyX') && !event.shiftKey;
      const isPaste = commandPressed && isKeyboardShortcutKey(event, 'v', 'KeyV') && !event.shiftKey;
      const isSelectAll = commandPressed && isKeyboardShortcutKey(event, 'a', 'KeyA') && !event.shiftKey;
      const isDuplicate = commandPressed && isKeyboardShortcutKey(event, 'd', 'KeyD') && !event.shiftKey;
      const isReplaceMainImage = !commandPressed && !event.altKey && event.shiftKey && isKeyboardShortcutKey(event, 'r', 'KeyR');

      if (isReplaceMainImage) {
        if (triggerSelectedMainImageReplace()) {
          event.preventDefault();
        }
        return;
      }

      if (!commandPressed && !event.altKey && !event.shiftKey) {
        if (key === 'm') {
          event.preventDefault();
          setShowCanvasMinimap((value) => !value);
          return;
        }
        if (key === 'l') {
          event.preventDefault();
          setShowCanvasGrid((value) => !value);
          return;
        }
        if (key === 'f') {
          event.preventDefault();
          handleFitCanvas();
          return;
        }
      }

      if (isSelectAll) {
        if (nodes.length === 0) {
          return;
        }
        event.preventDefault();
        applyNodesChange(nodes.map((node) => ({
          id: node.id,
          type: 'select' as const,
          selected: true,
        })));
        return;
      }

      if (isCopy) {
        if (selectedNodeIds.length === 0) {
          return;
        }
        event.preventDefault();
        copyNodesToClipboard(selectedNodeIds);
        return;
      }

      if (isCut) {
        if (selectedNodeIds.length === 0) {
          return;
        }
        event.preventDefault();
        if (copyNodesToClipboard(selectedNodeIds)) {
          if (selectedNodeIds.length > 1) {
            deleteNodes(selectedNodeIds);
          } else {
            deleteNode(selectedNodeIds[0]);
          }
          setSelectedNode(null);
          scheduleCanvasPersist(0);
        }
        return;
      }

      if (isDuplicate) {
        if (selectedNodeIds.length === 0) {
          return;
        }
        event.preventDefault();
        void duplicateNodesRef.current?.(selectedNodeIds, {
          titleSuffix: '副本',
          includeExternalEdges: true,
        });
        return;
      }

      if (isPaste) {
        if (copiedSnapshotRef.current && !clipboardLabel.current) {
          // Empty OS clipboards may not dispatch paste. A real paste event cancels this fallback.
          window.clearTimeout(pasteFallback.current);
          const origin = getCurrentProject();
          pasteFallback.current = window.setTimeout(() => {
            if (origin?.activeCanvasId === getCurrentProject()?.activeCanvasId
              && origin?.id === getCurrentProject()?.id && !canvasShortcutsBlocked()
              && !isTypingTarget(document.activeElement)) pasteClipboardSnapshot();
          }, 50);
        }
        return;
      }

      if (isUndo || isRedo) {
        event.preventDefault();
        const changed = isUndo ? undo() : redo();
        if (changed) {
          scheduleCanvasPersist(0);
        }
        return;
      }

      if (isGroup) {
        if (selectedNodeIds.length < 2) {
          return;
        }
        event.preventDefault();
        const createdGroupId = groupNodes(selectedNodeIds);
        if (createdGroupId) {
          scheduleCanvasPersist(0);
        }
        return;
      }

      if (event.key !== 'Delete' && event.key !== 'Backspace') {
        return;
      }

      const idsToDelete = selectedNodeIds.length > 0
        ? selectedNodeIds
        : selectedNodeId
          ? [selectedNodeId]
          : [];
      if (idsToDelete.length === 0) {
        return;
      }

      event.preventDefault();
      if (idsToDelete.length === 1) {
        deleteNode(idsToDelete[0]);
      } else {
        deleteNodes(idsToDelete);
      }
      scheduleCanvasPersist(0);
    };

    const handleKeyUp = (event: KeyboardEvent) => {
      if (event.code !== 'Space') {
        return;
      }
      spaceHeldRef.current = false;
      setSpaceHeld(false);
    };

    const clearSpaceHeld = () => {
      spaceHeldRef.current = false;
      setSpaceHeld(false);
      manualPanGestureRef.current = null;
      setIsManualPanning(false);
      if (document.body.style.cursor === 'grabbing') {
        document.body.style.cursor = '';
      }
      if (wrapperRef.current?.style.cursor === 'grabbing') {
        wrapperRef.current.style.cursor = '';
      }
    };

    document.addEventListener('keydown', handleKeyDown, true);
    document.addEventListener('keyup', handleKeyUp);
    window.addEventListener('blur', clearSpaceHeld);
    return () => {
      document.removeEventListener('keydown', handleKeyDown, true);
      document.removeEventListener('keyup', handleKeyUp);
      window.removeEventListener('blur', clearSpaceHeld);
    };
  }, [
    edges,
    nodes,
    applyNodesChange,
    selectedNodeId,
    selectedNodeIds,
    deleteNode,
    deleteNodes,
    groupNodes,
    undo,
    redo,
    persistCanvasSnapshot,
    scheduleCanvasPersist,
    selectedUploadNodeId,
    setSelectedNode,
    handleFitCanvas,
    triggerSelectedMainImageReplace,
    getCurrentProject,
    canvasShortcutsBlocked,
    copyNodesToClipboard,
    pasteClipboardSnapshot,
  ]);

  const handleNodeClick = useCallback((event: ReactMouseEvent, node: CanvasNode) => {
    if (event.ctrlKey || event.metaKey) {
      event.preventDefault();
      event.stopPropagation();
      if (Date.now() < ctrlMultiSelectLockUntilRef.current) {
        return;
      }
      ctrlMultiSelectLockUntilRef.current = Date.now() + CTRL_MULTI_SELECT_LOCK_MS;
      toggleNodeSelection(node.id);
      return;
    }

    if (Date.now() < ctrlMultiSelectLockUntilRef.current) {
      return;
    }

    setSelectedNode(node.id);
  }, [setSelectedNode, toggleNodeSelection]);

  const openNodeMenuAtClientPosition = useCallback((
    clientX: number,
    clientY: number,
    options?: {
      flowClientPosition?: { x: number; y: number };
      placement?: 'below' | 'above';
      align?: 'start' | 'center';
    }
  ) => {
    const containerRect = wrapperRef.current?.getBoundingClientRect();
    if (!containerRect) {
      return;
    }

    const flowPos = reactFlowInstance.screenToFlowPosition({
      x: options?.flowClientPosition?.x ?? clientX,
      y: options?.flowClientPosition?.y ?? clientY,
    });

    setFlowPosition(flowPos);
    setMenuPosition({
      x: clientX - containerRect.left,
      y: clientY - containerRect.top,
    });
    setNodeMenuPlacement(options?.placement ?? 'below');
    setNodeMenuAlign(options?.align ?? 'start');
    setMenuAllowedTypes(undefined);
    setPendingConnectStart(null);
    setPreviewConnectionVisual(null);
    setNodeContextMenu(null);
    setAssetSaveCategoryMenu(null);
    setShowNodeMenu(true);
  }, [reactFlowInstance]);

  useEffect(() => {
    const handleOpenDirectorDeskEvent = (event: Event) => {
      const detail = (event as CustomEvent<{ instanceId?: string; nodeId?: string }>).detail;
      const instanceId = detail?.instanceId || null;
      const currentNodes = useCanvasStore.getState().nodes;
      const nodeId = detail?.nodeId
        || currentNodes.find((node) => (
          node.type === CANVAS_NODE_TYPES.directorDesk
          && typeof node.data.directorDeskInstanceId === 'string'
          && node.data.directorDeskInstanceId === instanceId
        ))?.id
        || instanceId;
      setActiveDirectorDeskInstanceId(instanceId);
      setActiveDirectorDeskNodeId(nodeId);
      setShowDirectorDesk(true);
    };
    window.addEventListener(DIRECTOR_DESK_OPEN_EVENT, handleOpenDirectorDeskEvent);
    return () => {
      window.removeEventListener(DIRECTOR_DESK_OPEN_EVENT, handleOpenDirectorDeskEvent);
    };
  }, []);

  const activeDirectorDeskPanorama = useMemo<DirectorDeskPanoramaPayload | null>(() => {
    if (!activeDirectorDeskNodeId) {
      return null;
    }

    const incomingEdge = edges.find((edge) => edge.target === activeDirectorDeskNodeId);
    if (!incomingEdge) {
      return null;
    }

    const sourceNode = nodes.find((node) => node.id === incomingEdge.source);
    const sourceImage = sourceNode ? getNodeImageSource(sourceNode) : null;
    if (!sourceNode || !sourceImage) {
      return null;
    }

    return {
      edgeId: incomingEdge.id,
      sourceNodeId: sourceNode.id,
      imageUrl: resolveImageDisplayUrl(sourceImage.imageUrl),
      fileName: sourceImage.sourceFileName ?? '画布全景图.png',
    };
  }, [activeDirectorDeskNodeId, edges, nodes]);

  const handleDirectorDeskCapturesToCanvas = useCallback(async (detail: DirectorDeskCaptureBatchDetail | undefined) => {
    const captures = detail?.captures?.filter((capture) => capture.dataUrl?.trim()) ?? [];
    if (captures.length === 0) {
      return;
    }

    const state = useCanvasStore.getState();
    const anchorNode = activeDirectorDeskNodeId
      ? state.nodes.find((node) => node.id === activeDirectorDeskNodeId)
      : null;
    const fallbackCenter = wrapperRef.current
      ? reactFlowInstance.screenToFlowPosition({
        x: wrapperRef.current.getBoundingClientRect().left + wrapperRef.current.getBoundingClientRect().width / 2,
        y: wrapperRef.current.getBoundingClientRect().top + wrapperRef.current.getBoundingClientRect().height / 2,
      })
      : reactFlowInstance.screenToFlowPosition({ x: window.innerWidth / 2, y: window.innerHeight / 2 });
    const basePosition = anchorNode
      ? {
        x: anchorNode.position.x + Math.max(Number(anchorNode.width) || 500, 360) + 56,
        y: anchorNode.position.y,
      }
      : fallbackCenter;

    let offsetY = 0;
    let lastCreatedNodeId: string | null = null;
    for (const [index, capture] of captures.entries()) {
      const naturalSize = await readImageNaturalSize(capture.dataUrl);
      const fittedSize = resolveImportedImageCardSizeFromNatural(naturalSize);
      const requestedPosition = {
        x: basePosition.x,
        y: basePosition.y + offsetY,
      };
      lastCreatedNodeId = addNode(CANVAS_NODE_TYPES.exportImage, requestedPosition, {
        displayName: captures.length > 1 ? `导演台截图 ${index + 1}` : '导演台截图',
        imageUrl: capture.dataUrl,
        previewImageUrl: null,
        aspectRatio: fittedSize.aspectRatio,
        isSizeManuallyAdjusted: true,
        resultKind: 'generic',
        sourceFileName: capture.fileName || `director-desk-capture-${index + 1}.png`,
      });
      offsetY += fittedSize.height + 24;
    }

    if (lastCreatedNodeId) {
      setSelectedNode(lastCreatedNodeId);
    }
    scheduleCanvasPersist(0);
    window.dispatchEvent(new CustomEvent<DirectorDeskCaptureAddedDetail>(DIRECTOR_DESK_CAPTURES_ADDED_EVENT, {
      detail: { count: captures.length },
    }));
  }, [activeDirectorDeskNodeId, addNode, reactFlowInstance, scheduleCanvasPersist, setSelectedNode]);

  useEffect(() => {
    const handleCapturesSent = (event: Event) => {
      void handleDirectorDeskCapturesToCanvas((event as CustomEvent<DirectorDeskCaptureBatchDetail>).detail);
    };
    window.addEventListener(DIRECTOR_DESK_CAPTURES_SENT_EVENT, handleCapturesSent);
    return () => {
      window.removeEventListener(DIRECTOR_DESK_CAPTURES_SENT_EVENT, handleCapturesSent);
    };
  }, [handleDirectorDeskCapturesToCanvas]);

  const handleToolbarAddNodeClick = useCallback((event: ReactMouseEvent<HTMLButtonElement>) => {
    event.preventDefault();
    event.stopPropagation();

    const buttonRect = event.currentTarget.getBoundingClientRect();
    const wrapperRect = wrapperRef.current?.getBoundingClientRect();
    const menuClientX = buttonRect.left + buttonRect.width / 2;
    const menuClientY = buttonRect.top - 14;
    const flowClientPosition = wrapperRect
      ? {
          x: wrapperRect.left + wrapperRect.width / 2,
          y: wrapperRect.top + wrapperRect.height / 2,
        }
      : {
          x: window.innerWidth / 2,
          y: window.innerHeight / 2,
        };

    setSelectedNode(null);
    setShowShortcutMenu(false);
    openNodeMenuAtClientPosition(menuClientX, menuClientY, {
      flowClientPosition,
      placement: 'above',
      align: 'center',
    });
  }, [openNodeMenuAtClientPosition, setSelectedNode]);

  const handlePaneClick = useCallback((event: ReactMouseEvent) => {
    if (suppressNextPaneClickRef.current) {
      suppressNextPaneClickRef.current = false;
      return;
    }

    if (event.detail >= 2) {
      openNodeMenuAtClientPosition(event.clientX, event.clientY);
      return;
    }

    setSelectedNode(null);
    setShowShortcutMenu(false);
    setShowNodeMenu(false);
    setNodeContextMenu(null);
    setAssetSaveCategoryMenu(null);
    setMenuAllowedTypes(undefined);
    setPendingConnectStart(null);
    setPreviewConnectionVisual(null);
  }, [openNodeMenuAtClientPosition, setSelectedNode]);

  const handlePaneContextMenu = useCallback((event: MouseEvent | ReactMouseEvent) => {
    event.preventDefault();
    event.stopPropagation();
    const state = useCanvasStore.getState();
    const liveSelectedNodeIds = Array.from(new Set([
      ...selectedNodeIdsRef.current,
      ...state.selectedNodeIds,
      ...state.nodes.filter((node) => Boolean(node.selected)).map((node) => node.id),
    ])).filter((nodeId) => state.nodes.some((node) => node.id === nodeId));
    if (liveSelectedNodeIds.length > 1) {
      const containerRect = wrapperRef.current?.getBoundingClientRect();
      setShowNodeMenu(false);
      setMenuAllowedTypes(undefined);
      setPendingConnectStart(null);
      setPreviewConnectionVisual(null);
      setAssetSaveCategoryMenu(null);
      setNodeContextMenu({
        x: containerRect ? event.clientX - containerRect.left : event.clientX,
        y: containerRect ? event.clientY - containerRect.top : event.clientY,
        nodeId: liveSelectedNodeIds[0],
        mode: 'selection',
        selectionNodeIds: liveSelectedNodeIds,
      });
      return;
    }
    setSelectedNode(null);
    setNodeContextMenu(null);
    setAssetSaveCategoryMenu(null);
    openNodeMenuAtClientPosition(event.clientX, event.clientY);
  }, [openNodeMenuAtClientPosition, setSelectedNode]);

  const handleNodeContextMenu = useCallback((event: ReactMouseEvent, node: CanvasNode) => {
    event.preventDefault();
    event.stopPropagation();
    const state = useCanvasStore.getState();
    const currentSelectedNodeIds = Array.from(new Set([
      ...selectedNodeIdsRef.current,
      ...state.selectedNodeIds,
      ...state.nodes.filter((item) => Boolean(item.selected)).map((item) => item.id),
    ])).filter((nodeId) => state.nodes.some((item) => item.id === nodeId));
    const isSelectionContext = currentSelectedNodeIds.length > 1 && currentSelectedNodeIds.includes(node.id);
    if (!isSelectionContext) {
      setSelectedNode(node.id);
    }
    setShowNodeMenu(false);
    setMenuAllowedTypes(undefined);
    setPendingConnectStart(null);
    setPreviewConnectionVisual(null);

    const containerRect = wrapperRef.current?.getBoundingClientRect();
    const imageElement = event.target instanceof Element
      ? event.target.closest<HTMLElement>('[data-image-index]')
      : null;
    const parsedImageIndex = imageElement?.dataset.imageIndex;
    const imageIndex = parsedImageIndex != null && Number.isFinite(Number(parsedImageIndex))
      ? Math.max(0, Math.round(Number(parsedImageIndex)))
      : undefined;
    setNodeContextMenu({
      x: containerRect ? event.clientX - containerRect.left : event.clientX,
      y: containerRect ? event.clientY - containerRect.top : event.clientY,
      nodeId: node.id,
      mode: isSelectionContext ? 'selection' : 'node',
      selectionNodeIds: isSelectionContext ? currentSelectedNodeIds : undefined,
      imageIndex: isSelectionContext ? undefined : imageIndex,
    });
    setAssetSaveCategoryMenu(null);
  }, [setSelectedNode]);

  const handleNodeSelect = useCallback(
    (type: CanvasNodeType, data?: Partial<CanvasNodeData>) => {
      const newNodeId = addNode(type, flowPosition, data);
      if (pendingConnectStart) {
        if (pendingConnectStart.handleType === 'source') {
          connectNodes({
            source: pendingConnectStart.nodeId,
            target: newNodeId,
            sourceHandle: 'source',
            targetHandle: 'target',
          });
        } else {
          connectNodes({
            source: newNodeId,
            target: pendingConnectStart.nodeId,
            sourceHandle: 'source',
            targetHandle: 'target',
          });
        }
      }

      scheduleCanvasPersist(0);
      if (type === CANVAS_NODE_TYPES.upload) {
        pendingUploadMaterialNodeIdRef.current = newNodeId;
        requestAnimationFrame(() => {
          uploadMaterialInputRef.current?.click();
        });
      }
      setShowNodeMenu(false);
      setMenuAllowedTypes(undefined);
      setPendingConnectStart(null);
      setPreviewConnectionVisual(null);
    },
    [
      addNode,
      connectNodes,
      flowPosition,
      pendingConnectStart,
      scheduleCanvasPersist,
      setPreviewConnectionVisual,
    ]
  );

  const handleAddDramaNode = useCallback(
    (type: CanvasNodeType, data?: Partial<CanvasNodeData>) => {
      const wrapperRect = wrapperRef.current?.getBoundingClientRect();
      const center = wrapperRect
        ? {
            x: wrapperRect.left + wrapperRect.width / 2,
            y: wrapperRect.top + wrapperRect.height / 2,
          }
        : {
            x: window.innerWidth / 2,
            y: window.innerHeight / 2,
          };
      const position = reactFlowInstance.screenToFlowPosition(center);
      addNode(type, position, data);
      scheduleCanvasPersist(0);
    },
    [addNode, reactFlowInstance, scheduleCanvasPersist]
  );

  const handleAddAssetNode = useCallback(
    async (assetUrl: string, assetType: CanvasAssetType, assetMeta?: Partial<PersistedCanvasAsset>) => {
      const canvasId = useProjectStore.getState().currentProject?.activeCanvasId;
      const wrapperRect = wrapperRef.current?.getBoundingClientRect();
      const center = wrapperRect
        ? {
            x: wrapperRect.left + wrapperRect.width / 2,
            y: wrapperRect.top + wrapperRect.height / 2,
          }
        : {
            x: window.innerWidth / 2,
            y: window.innerHeight / 2,
          };
      const position = reactFlowInstance.screenToFlowPosition(center);
      if (assetType === 'audio') {
        const size = { width: 384, height: 188 };
        const state = useCanvasStore.getState();
        addNode(CANVAS_NODE_TYPES.audioGen, resolveFreeCanvasPosition(position, size, state.nodes), {
          displayName: assetMeta?.name ? `导入音频：${assetMeta.name}` : '导入音频素材',
          audioUrl: assetUrl,
          prompt: '',
          sourceFileName: assetMeta?.name ?? null,
          sourceMimeType: assetMeta?.mimeType ?? null,
          sourceFileSize: assetMeta?.size ?? null,
        });
      } else if (assetType === 'image' && isRoleAssetMetadata(assetMeta?.metadata)) {
        const metadata = assetMeta.metadata;
        const naturalSize = await readImageNaturalSize(assetUrl);
        if (!canvasId || canvasId !== useProjectStore.getState().currentProject?.activeCanvasId) return;
        const metadataAspectRatio = getStringField(metadata, 'aspectRatio') ?? getStringField(metadata, 'requestAspectRatio');
        const fittedSize = naturalSize
          ? resolveImportedImageCardSizeFromNatural(naturalSize)
          : resolveImportedImageCardSize(metadataAspectRatio);
        const state = useCanvasStore.getState();
        const resolvedPosition = resolveFreeCanvasPosition(position, fittedSize, state.nodes);
        const restoredVariants = restoreRoleAssetVariants(metadata);
        const activeRoleImageVariantId = getStringField(metadata, 'activeRoleImageVariantId');
        const hasActiveVariant = activeRoleImageVariantId
          ? restoredVariants.some((variant) => variant.id === activeRoleImageVariantId)
          : false;
        const displayName = getStringField(metadata, 'displayName') ?? assetMeta?.name ?? null;
        const existingRoleNode = findRoleImageNodeByName(state.nodes, displayName);
        if (existingRoleNode) {
          const existingData = existingRoleNode.data as ImageEditNodeData;
          const mergedVariants = mergeRoleImageVariants(existingData.roleImageVariants, restoredVariants);
          updateNodeData(existingRoleNode.id, {
            roleImageVariants: mergedVariants,
            imageUrl: existingData.imageUrl || assetUrl,
            previewImageUrl: existingData.previewImageUrl ?? null,
            generationError: '发现新造型，已加入造型列表，可单独生成',
          } as Partial<CanvasNodeData>);
          window.setTimeout(() => {
            useCanvasStore.getState().setSelectedNode(existingRoleNode.id);
          }, 0);
          scheduleCanvasPersist(0);
          return;
        }
        const node = canvasNodeFactory.createNode(CANVAS_NODE_TYPES.imageEdit, position, {
          displayName: displayName ?? (assetMeta?.name ? `图片：${assetMeta.name}` : '图片'),
          imageCardType: 'roleImage',
          imageUrl: assetUrl,
          previewImageUrl: null,
          aspectRatio: fittedSize.aspectRatio,
          requestAspectRatio: getStringField(metadata, 'requestAspectRatio') ?? fittedSize.aspectRatio,
          isSizeManuallyAdjusted: true,
          prompt: getNullableStringField(metadata, 'prompt') ?? '',
          size: (getStringField(metadata, 'size') ?? '2K') as ImageEditNodeData['size'],
          roleImageVariants: restoredVariants,
          activeRoleImageVariantId: hasActiveVariant ? activeRoleImageVariantId : null,
          voiceUrl: getNullableStringField(metadata, 'voiceUrl'),
          voiceFileName: getNullableStringField(metadata, 'voiceFileName'),
          voiceMimeType: getNullableStringField(metadata, 'voiceMimeType'),
          voiceFileSize: getNullableNumberField(metadata, 'voiceFileSize'),
          voicePresetProvider: getNullableStringField(metadata, 'voicePresetProvider'),
          voicePresetId: getNullableStringField(metadata, 'voicePresetId'),
          voicePresetName: getNullableStringField(metadata, 'voicePresetName'),
          voicePresetPreviewUrl: getNullableStringField(metadata, 'voicePresetPreviewUrl'),
          sourceFileName: assetMeta?.name ?? null,
          sourceMimeType: assetMeta?.mimeType ?? null,
          sourceFileSize: assetMeta?.size ?? null,
          ...(metadata.extraParams && typeof metadata.extraParams === 'object' ? { extraParams: metadata.extraParams as Record<string, unknown> } : {}),
          ...(typeof metadata.workflowStyleScope === 'string' ? { workflowStyleScope: metadata.workflowStyleScope } : {}),
          ...(typeof metadata.workflowStyleInlinePrompt === 'boolean' ? { workflowStyleInlinePrompt: metadata.workflowStyleInlinePrompt } : {}),
        } as Partial<CanvasNodeData>);
        node.position = resolvedPosition;
        const sizedNode = applyNodeVisualSize(node, fittedSize);
        appendFragment([sizedNode]);
      } else {
        const naturalSize = assetType === 'image' ? await readImageNaturalSize(assetUrl) : null;
        if (!canvasId || canvasId !== useProjectStore.getState().currentProject?.activeCanvasId) return;
        const fittedSize = assetType === 'image'
          ? resolveImportedImageCardSizeFromNatural(naturalSize)
          : { ...IMPORTED_ASSET_VIDEO_SIZE, aspectRatio: '16:9' };
        const state = useCanvasStore.getState();
        const resolvedPosition = resolveFreeCanvasPosition(position, fittedSize, state.nodes);
        const node = canvasNodeFactory.createNode(CANVAS_NODE_TYPES.exportImage, position, {
          displayName: assetMeta?.name
            ? `${assetType === 'video' ? '导入视频' : '导入图片'}：${assetMeta.name}`
            : assetType === 'video' ? '导入视频素材' : '导入图片素材',
          imageUrl: assetUrl,
          previewImageUrl: null,
          aspectRatio: fittedSize.aspectRatio,
          isSizeManuallyAdjusted: true,
          resultKind: assetType === 'video' ? 'video' : 'generic',
          importedFromAssetLibrary: assetType === 'image',
          sourceFileName: assetMeta?.name ?? null,
          sourceMimeType: assetMeta?.mimeType ?? null,
          sourceFileSize: assetMeta?.size ?? null,
        });
        node.position = resolvedPosition;
        const sizedNode = applyNodeVisualSize(node, fittedSize);
        appendFragment([sizedNode]);
      }
      scheduleCanvasPersist(0);
    },
    [addNode, reactFlowInstance, scheduleCanvasPersist, appendFragment, updateNodeData]
  );

  const handleAddManagedAssetToCanvas = useCallback((item: ManagedMediaItem) => {
    if (item.type === 'file') {
      return;
    }
    void handleAddAssetNode(item.url, item.type, {
      name: item.name,
      size: item.size ?? 0,
      mimeType: item.mimeType ?? '',
      path: item.filePath,
      category: item.category,
      metadata: item.metadata ?? undefined,
    });
  }, [handleAddAssetNode]);

  const handleAddManagedAssetToActiveTarget = useCallback((item: ManagedMediaItem) => {
    if (assetPagePurpose === 'agent' && agentAssetSelectionRef.current) {
      const onSelect = agentAssetSelectionRef.current;
      agentAssetSelectionRef.current = null;
      onSelect(toAgentAttachment(item));
      setActiveAssetPage(null);
      setAssetPagePurpose('canvas');
      return;
    }
    handleAddManagedAssetToCanvas(item);
  }, [assetPagePurpose, handleAddManagedAssetToCanvas]);

  const handleOpenAgentFileManager = useCallback((
    onSelect: (attachment: AgentAttachment) => void
  ) => {
    agentAssetSelectionRef.current = onSelect;
    setAssetPagePurpose('agent');
    setFileManagerFilter('all');
    setActiveAssetPage('fileManager');
  }, []);

  const handleRevealManagedMediaFile = useCallback((item: ManagedMediaItem) => {
    void revealManagedMediaInFolder(resolveManagedMediaFileSource(item)).catch((error) => {
      console.error('[Canvas] reveal managed media failed', error);
      void showErrorDialog(error instanceof Error ? error.message : String(error), '打开失败');
    });
  }, []);

  useEffect(() => {
    const id = locateTarget?.sourceNodeId;
    if (!id || activeCanvasId !== locateTarget.sourceCanvasId) return;
    const frame = requestAnimationFrame(() => {
      if (getCurrentProject()?.activeCanvasId === activeCanvasId && useCanvasStore.getState().nodes.some(node => node.id === id)) {
        setSelectedNode(id);
        void reactFlowInstance.fitView({ nodes: [{ id }], padding: 0.35, maxZoom: 1.2, duration: 250 });
      }
      setLocateTarget(null);
    });
    return () => cancelAnimationFrame(frame);
  }, [locateTarget, activeCanvasId, getCurrentProject, reactFlowInstance, setSelectedNode]);

  const handlePersistManagedMediaFile = useCallback((item: ManagedMediaItem) => {
    const origin = getCurrentProject();
    void saveCanvasAsset({
      source: item.url,
      projectId: getCurrentProject()?.id ?? null,
      mediaType: item.type,
      category: item.type === 'audio' ? 'audio' : 'other',
      name: item.name,
      sourceNodeId: item.sourceNodeId,
      metadata: item.metadata ?? undefined,
    })
      .then((result) => {
        const localPath = result.asset.path || result.asset.url;
        const project = getCurrentProject();
        if (!project || project.id !== origin?.id) return;
        const source = useCanvasStore.getState().nodes.find(node => node.id === item.sourceNodeId);
        if (item.primary && item.sourceNodeId && project.activeCanvasId === item.sourceCanvasId && source
          && collectCanvasMedia({ id: project.activeCanvasId, name: '', nodes: [source] }, resolveCanvasNodeTitle)
            .some(media => media.primary && media.type === item.type && media.url === item.url)) {
          const patchKey = item.type === 'video'
            ? 'localVideoPath'
            : item.type === 'audio'
              ? 'localAudioPath'
              : item.type === 'file'
                ? 'localFilePath'
                : 'localImagePath';
          const patch: Partial<CanvasNodeData> = {
            [patchKey]: localPath,
          } as Partial<CanvasNodeData>;
          if (item.type === 'video') {
            patch.videoUrl = result.asset.url;
            if (source.data.imageUrl === item.url) patch.imageUrl = result.asset.url;
          }
          updateNodeData(item.sourceNodeId, patch);
          persistNodePatchSnapshot(item.sourceNodeId, patch);
        }
        setGlobalAssetRecords((previous) => {
          const existingIndex = previous.findIndex((asset) =>
            asset.id === result.asset.id || asset.url === result.asset.url || asset.path === result.asset.path
          );
          if (existingIndex < 0) {
            return [result.asset, ...previous];
          }
          return previous.map((asset, index) => index === existingIndex ? result.asset : asset);
        });
        void revealManagedMediaInFolder(localPath).catch((error) => {
          console.error('[Canvas] reveal persisted managed media failed', error);
          void showErrorDialog(error instanceof Error ? error.message : String(error), '打开失败');
        });
      })
      .catch((error) => {
        console.error('[Canvas] persist managed media failed', error);
          void showErrorDialog(error instanceof Error ? error.message : String(error), '保存到本地失败');
      });
  }, [getCurrentProject, persistNodePatchSnapshot, updateNodeData]);

  const handleRemoveMedia = useCallback(async (item: ManagedMediaItem) => {
    if (!currentProjectId) return;
    const message = t(item.assetId ? 'canvas.removeAssetConfirm' : 'canvas.hideFileConfirm', { name: item.name });
    try {
      if (!await confirmMediaRemoval(message, t(item.assetId ? 'canvas.removeAsset' : 'canvas.hideFile'))) return;
      const project = getCurrentProject();
      if (project?.id !== currentProjectId || project.activeCanvasId !== activeCanvasId) return;
      if (!item.assetId) {
        setHiddenMediaUrls((previous) => new Set(previous).add(`${item.sourceCanvasId}:${item.url}`));
        return;
      }
      await removeLibraryAsset(currentProjectId, item.assetId);
      if (getCurrentProject()?.id === currentProjectId) {
        setGlobalAssetRecords((previous) => previous.filter((asset) => asset.id !== item.assetId));
      }
    } catch (error) {
      void showErrorDialog(error instanceof Error ? error.message : String(error), t('canvas.removeAssetFailed'));
    }
  }, [activeCanvasId, currentProjectId, getCurrentProject, t]);

  const handleMoveAssetToCategory = useCallback((item: ManagedMediaItem, category: CanvasAssetCategory) => {
    const source = item.assetId || item.filePath || item.url;
    void updateCanvasAssetCategory(source, category)
      .then((updatedAsset) => {
        setGlobalAssetRecords((previous) => previous.map((asset) => (
          asset.id === updatedAsset.id || asset.url === updatedAsset.url || asset.path === updatedAsset.path
            ? updatedAsset
            : asset
        )));
        setAssetLibraryFilter(category);
      })
      .catch((error) => {
        console.error('[Canvas] move asset category failed', error);
        void showErrorDialog(error instanceof Error ? error.message : String(error), '移动失败');
      });
  }, []);

  const handleCanvasDragOver = useCallback((event: ReactDragEvent<HTMLDivElement>) => {
    if (
      event.dataTransfer.types.includes('application/x-suifeng-canvas-asset')
      || hasExternalDroppedFiles(event.dataTransfer)
    ) {
      event.preventDefault();
      event.dataTransfer.dropEffect = 'copy';
    }
  }, []);

  const handleCanvasDrop = useCallback(async (event: ReactDragEvent<HTMLDivElement>) => {
    const rawPayload = event.dataTransfer.getData('application/x-suifeng-canvas-asset');
    const droppedFiles = resolveExternalDroppedFiles(event.dataTransfer);
    if (!rawPayload && droppedFiles.length === 0) {
      return;
    }
    event.preventDefault();
    const canvasId = useProjectStore.getState().currentProject?.activeCanvasId;
    const commitDrop = (batch: CanvasNode[], target: string | null | undefined) => {
      if (!batch.length || !canvasId || canvasId !== useProjectStore.getState().currentProject?.activeCanvasId) return;
      const links = target && batch.length === 1
        ? [{ id: crypto.randomUUID(), source: batch[0].id, target }]
        : [];
      appendFragment(batch, links);
      scheduleCanvasPersist(0);
    };
    if (droppedFiles.length > 0) {
      const dropTargetNodeId = findNodeIdFromDropTarget(event.target);
      const basePosition = reactFlowInstance.screenToFlowPosition({
        x: event.clientX,
        y: event.clientY,
      });
      const batch: CanvasNode[] = [];
      const failedFiles: string[] = [];

      for (const [index, file] of droppedFiles.entries()) {
        try {
          const materialType = resolveUploadMaterialType(file);
          const prepared = await prepareUploadMaterialData(file);
          if (canvasId !== useProjectStore.getState().currentProject?.activeCanvasId) return;
          const row = Math.floor(index / 3);
          const column = index % 3;
          const position = {
            x: basePosition.x + column * 260,
            y: basePosition.y + row * 300,
          };
          const nodeSize = materialType === 'video'
            ? IMPORTED_ASSET_VIDEO_SIZE
            : materialType === 'audio'
              ? { width: 384, height: 188 }
              : materialType === 'file'
                ? { width: 384, height: 220 }
                : resolveImportedImageCardSize(prepared.aspectRatio);
          const state = useCanvasStore.getState();
          const resolvedPosition = resolveFreeCanvasPosition(position, nodeSize, [...state.nodes, ...batch]);
          const node = canvasNodeFactory.createNode(CANVAS_NODE_TYPES.upload, position, {
            ...prepared,
            displayName: prepared.displayName ?? resolveDroppedUploadDisplayName(file, materialType),
            isSizeManuallyAdjusted: true,
          });
          node.position = resolvedPosition;
          const sizedNode = applyNodeVisualSize(node, nodeSize);
          batch.push(sizedNode);
        } catch (error) {
          console.error('[Canvas] failed to import dropped file', error);
          failedFiles.push(file.name || '未命名文件');
        }
      }

      commitDrop(batch, dropTargetNodeId);

      if (failedFiles.length > 0) {
        void showErrorDialog(
          `以下文件导入失败：\n${failedFiles.join('\n')}`,
          '拖入文件失败'
        );
      }
      return;
    }

    try {
      const payload = JSON.parse(rawPayload) as {
        url?: string;
        type?: CanvasAssetType;
        name?: string;
        mimeType?: string;
        size?: number;
      };
      if (!payload.url || (payload.type !== 'image' && payload.type !== 'video' && payload.type !== 'audio')) {
        return;
      }
      const dropTargetNodeId = findNodeIdFromDropTarget(event.target);
      const position = reactFlowInstance.screenToFlowPosition({
        x: event.clientX,
        y: event.clientY,
      });
      if (payload.type === 'audio') {
        const state = useCanvasStore.getState();
        const audio = canvasNodeFactory.createNode(CANVAS_NODE_TYPES.audioGen, resolveFreeCanvasPosition(
          position,
          { width: 384, height: 188 },
          state.nodes
        ), {
          displayName: payload.name ? `导入音频：${payload.name}` : '导入音频素材',
          audioUrl: payload.url,
          prompt: '',
          sourceFileName: payload.name ?? null,
          sourceMimeType: payload.mimeType ?? null,
          sourceFileSize: payload.size ?? null,
        });
        commitDrop([audio], dropTargetNodeId);
      } else {
        const naturalSize = payload.type === 'image' ? await readImageNaturalSize(payload.url) : null;
        const fittedSize = payload.type === 'image'
          ? resolveImportedImageCardSizeFromNatural(naturalSize)
          : { ...IMPORTED_ASSET_VIDEO_SIZE, aspectRatio: '16:9' };
        const state = useCanvasStore.getState();
        const resolvedPosition = resolveFreeCanvasPosition(position, fittedSize, state.nodes);
        const node = canvasNodeFactory.createNode(CANVAS_NODE_TYPES.exportImage, position, {
          displayName: payload.name
            ? `${payload.type === 'video' ? '导入视频' : '导入图片'}：${payload.name}`
            : payload.type === 'video' ? '导入视频素材' : '导入图片素材',
          imageUrl: payload.url,
          previewImageUrl: null,
          aspectRatio: fittedSize.aspectRatio,
          isSizeManuallyAdjusted: true,
          resultKind: payload.type === 'video' ? 'video' : 'generic',
          importedFromAssetLibrary: payload.type === 'image',
          sourceFileName: payload.name ?? null,
          sourceMimeType: payload.mimeType ?? null,
          sourceFileSize: payload.size ?? null,
        });
        node.position = resolvedPosition;
        const sizedNode = applyNodeVisualSize(node, fittedSize);
        commitDrop([sizedNode], dropTargetNodeId);
      }
    } catch {
      // Ignore malformed drag payloads from outside the app.
    }
  }, [appendFragment, reactFlowInstance, scheduleCanvasPersist]);

  const duplicateNodes = useCallback(
    (sourceNodeIds: string[], options: DuplicateOptions = {}) => {
      const dedupedIds = Array.from(new Set(sourceNodeIds));
      if (dedupedIds.length === 0) {
        return null as DuplicateResult | null;
      }

      const fragment = collectCanvasFragment({ nodes, edges }, dedupedIds, options.includeExternalEdges);
      const sourceNodes = fragment.nodes.filter((node) => !node.parentId);
      if (sourceNodes.length === 0) {
        return null as DuplicateResult | null;
      }

      const sourceIdSet = new Set(sourceNodes.map((node) => node.id));

      const baseOffsets = [
        { x: 44, y: 30 },
        { x: 72, y: 8 },
        { x: 18, y: 68 },
        { x: 96, y: 42 },
      ];
      const existingNodes = useCanvasStore.getState().nodes;
      const ignoreNodeIds = options.includeExternalEdges
        ? new Set<string>()
        : sourceIdSet;
      const offsetStep = options.disableOffsetIteration ? 0 : pasteIterationRef.current;
      let chosenOffset = options.explicitOffset ?? baseOffsets[0];

      const isOffsetAvailable = (offset: { x: number; y: number }) => sourceNodes.every((node) => {
        const size = getNodeSize(node);
        return !hasRectCollision(
          {
            x: node.position.x + offset.x + offsetStep * 8,
            y: node.position.y + offset.y + offsetStep * 6,
            width: size.width,
            height: size.height,
          },
          existingNodes,
          ignoreNodeIds
        );
      });

      if (!options.explicitOffset) {
        const matchedBaseOffset = baseOffsets.find((offset) => isOffsetAvailable(offset));
        if (matchedBaseOffset) {
          chosenOffset = matchedBaseOffset;
        } else {
          const maxStep = 16;
          for (let step = 1; step <= maxStep; step += 1) {
            const candidate = { x: 24 + step * 26, y: 16 + step * 18 };
            if (isOffsetAvailable(candidate)) {
              chosenOffset = candidate;
              break;
            }
          }
        }
      }

      const copy = duplicateCanvasFragment(fragment, {
        x: chosenOffset.x + offsetStep * 8, y: chosenOffset.y + offsetStep * 6,
      }, (sourceNode) => appendNodeTitleSuffix(
          prepareDuplicatedNodeData(sourceNode),
          sourceNode.parentId ? '' : options.titleSuffix ?? '',
          resolveCanvasNodeTitle(sourceNode)
        ));
      appendFragment(copy.nodes, copy.edges, !options.suppressSelect);

      if (!options.disableOffsetIteration) {
        pasteIterationRef.current += 1;
      }
      if (!options.suppressPersist) {
        scheduleCanvasPersist(0);
      }
      return copy;
    },
    [appendFragment, edges, nodes, scheduleCanvasPersist]
  );

  useEffect(() => {
    duplicateNodesRef.current = (sourceNodeIds: string[], options?: DuplicateOptions) =>
      duplicateNodes(sourceNodeIds, options)?.firstNodeId ?? null;
  }, [duplicateNodes]);

  const resolveImageReplaceDragTargetId = useCallback(
    (
      draggedNode: CanvasNode,
      dragState = ctrlImageReplaceDragRef.current
    ): string | null => {
      if (!dragState) {
        return null;
      }

      const draggedSize = getNodeSize(draggedNode);
      const dragRect = {
        left: draggedNode.position.x,
        top: draggedNode.position.y,
        right: draggedNode.position.x + draggedSize.width,
        bottom: draggedNode.position.y + draggedSize.height,
      };
      const dragCenter = {
        x: dragRect.left + draggedSize.width / 2,
        y: dragRect.top + draggedSize.height / 2,
      };

      let bestOverlapTarget: { nodeId: string; area: number } | null = null;
      for (const candidate of nodes) {
        if (
          dragState.blockedNodeIds.has(candidate.id)
          || candidate.id === dragState.sourceNodeId
          || !isReplaceableImageNode(candidate)
        ) {
          continue;
        }

        const candidateSize = getNodeSize(candidate);
        const candidateRect = {
          left: candidate.position.x,
          top: candidate.position.y,
          right: candidate.position.x + candidateSize.width,
          bottom: candidate.position.y + candidateSize.height,
        };

        if (
          dragCenter.x >= candidateRect.left
          && dragCenter.x <= candidateRect.right
          && dragCenter.y >= candidateRect.top
          && dragCenter.y <= candidateRect.bottom
        ) {
          return candidate.id;
        }

        const overlapWidth = Math.max(
          0,
          Math.min(dragRect.right, candidateRect.right) - Math.max(dragRect.left, candidateRect.left)
        );
        const overlapHeight = Math.max(
          0,
          Math.min(dragRect.bottom, candidateRect.bottom) - Math.max(dragRect.top, candidateRect.top)
        );
        const overlapArea = overlapWidth * overlapHeight;
        if (overlapArea > 0 && (!bestOverlapTarget || overlapArea > bestOverlapTarget.area)) {
          bestOverlapTarget = { nodeId: candidate.id, area: overlapArea };
        }
      }

      return bestOverlapTarget?.nodeId ?? null;
    },
    [nodes]
  );

  const setStoryboardFrameDropElement = useCallback((element: HTMLElement | null) => {
    const previous = storyboardFrameDropElementRef.current;
    if (previous === element) {
      return;
    }
    previous?.classList.remove('canvas-storyboard-frame-drop-target');
    element?.classList.add('canvas-storyboard-frame-drop-target');
    storyboardFrameDropElementRef.current = element;
  }, []);

  const resolveStoryboardFrameDropTarget = useCallback((draggedNode: CanvasNode): StoryboardFrameDropTarget | null => {
    if (!wrapperRef.current || !isImageSourceNode(draggedNode)) {
      return null;
    }

    const nodeElement = wrapperRef.current.querySelector<HTMLElement>(
      `.react-flow__node[data-id="${CSS.escape(draggedNode.id)}"]`
    );
    const nodeRect = nodeElement?.getBoundingClientRect();
    if (!nodeRect) {
      return null;
    }

    const nodeCenter = {
      x: nodeRect.left + nodeRect.width / 2,
      y: nodeRect.top + nodeRect.height / 2,
    };

    let best: {
      element: HTMLElement;
      storyboardNodeId: string;
      frameId: string;
      distance: number;
      containsCenter: boolean;
      rect: DOMRect;
    } | null = null;

    const frameElements = wrapperRef.current.querySelectorAll<HTMLElement>(
      '[data-storyboard-frame-id][data-storyboard-frame-empty="true"]'
    );
    for (const element of Array.from(frameElements)) {
      const storyboardNodeId = element.dataset.storyboardNodeId;
      const frameId = element.dataset.storyboardFrameId;
      if (!storyboardNodeId || !frameId) {
        continue;
      }

      const rect = element.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) {
        continue;
      }

      const containsCenter =
        nodeCenter.x >= rect.left
        && nodeCenter.x <= rect.right
        && nodeCenter.y >= rect.top
        && nodeCenter.y <= rect.bottom;
      const distance = distanceFromPointToRect(nodeCenter, rect);
      if (!containsCenter && distance > STORYBOARD_FRAME_DROP_SNAP_THRESHOLD) {
        continue;
      }

      if (
        !best
        || (containsCenter && !best.containsCenter)
        || (containsCenter === best.containsCenter && distance < best.distance)
      ) {
        best = { element, storyboardNodeId, frameId, distance, containsCenter, rect };
      }
    }

    setStoryboardFrameDropElement(best?.element ?? null);

    if (!best) {
      return null;
    }

    return {
      storyboardNodeId: best.storyboardNodeId,
      frameId: best.frameId,
      clientRect: {
        left: best.rect.left,
        top: best.rect.top,
        width: best.rect.width,
        height: best.rect.height,
      },
    };
  }, [setStoryboardFrameDropElement]);

  const handleConnectStart = useCallback(
    (event: MouseEvent | TouchEvent, params: OnConnectStartParams) => {
      setShowNodeMenu(false);
      setMenuAllowedTypes(undefined);
      setPreviewConnectionVisual(null);

      if (!params.nodeId || !params.handleType) {
        setPendingConnectStart(null);
        return;
      }

      if (
        params.handleType === 'source'
        && !canNodeBeManualConnectionSource(params.nodeId, nodes)
      ) {
        setPendingConnectStart(null);
        return;
      }

      const containerRect = wrapperRef.current?.getBoundingClientRect();
      const eventTarget = event.target as Element | null;
      const handleElement = eventTarget?.closest?.('.react-flow__handle') as HTMLElement | null;
      const clientPosition = getClientPosition(event);
      let start: { x: number; y: number } | undefined;
      if (containerRect && handleElement) {
        const handleRect = handleElement.getBoundingClientRect();
        start = {
          x: handleRect.left - containerRect.left + handleRect.width / 2,
          y: handleRect.top - containerRect.top + handleRect.height / 2,
        };
      } else if (containerRect && clientPosition) {
        start = {
          x: clientPosition.x - containerRect.left,
          y: clientPosition.y - containerRect.top,
        };
      }

      setPendingConnectStart({
        nodeId: params.nodeId,
        handleType: params.handleType,
        start,
      });
    },
    [nodes]
  );

  const handleNodeDragStart = useCallback(
    (event: ReactMouseEvent, node: CanvasNode) => {
      ctrlImageReplaceDragRef.current = null;
      setImageReplaceHoverTargetId(null);
      setStoryboardFrameDropElement(null);

      if ((event.ctrlKey || event.metaKey) && !event.altKey) {
        const sourceImage = isImageSourceNode(node) ? getNodeImageSource(node) : null;
        if (!sourceImage) {
          return;
        }

        const sourceNodeIds = selectedNodeIds.includes(node.id)
          ? selectedNodeIds
          : [node.id];
        const startPositions = new Map<string, { x: number; y: number }>();
        for (const sourceNodeId of sourceNodeIds) {
          const sourceNode = nodes.find((item) => item.id === sourceNodeId);
          if (!sourceNode) {
            continue;
          }
          startPositions.set(sourceNodeId, {
            x: sourceNode.position.x,
            y: sourceNode.position.y,
          });
        }
        if (startPositions.size === 0) {
          return;
        }

        ctrlImageReplaceDragRef.current = {
          sourceNodeId: node.id,
          sourceImage,
          startPositions,
          blockedNodeIds: new Set(sourceNodeIds),
        };
        return;
      }

      if (!event.altKey) {
        altDragCopyRef.current = null;
        return;
      }

      const sourceNodeIds = selectedNodeIds.includes(node.id)
        ? selectedNodeIds
        : [node.id];
      if (sourceNodeIds.length === 0) {
        altDragCopyRef.current = null;
        return;
      }
      const startPositions = new Map<string, { x: number; y: number }>();
      for (const sourceNodeId of sourceNodeIds) {
        const sourceNode = nodes.find((item) => item.id === sourceNodeId);
        if (!sourceNode) {
          continue;
        }
        startPositions.set(sourceNodeId, {
          x: sourceNode.position.x,
          y: sourceNode.position.y,
        });
      }
      if (startPositions.size === 0) {
        altDragCopyRef.current = null;
        return;
      }

      const duplicateResult = duplicateNodes(sourceNodeIds, {
        explicitOffset: { x: 0, y: 0 },
        disableOffsetIteration: true,
        suppressPersist: true,
        suppressSelect: true,
      });
      if (!duplicateResult) {
        altDragCopyRef.current = null;
        return;
      }

      const copiedNodeIds = sourceNodeIds
        .map((sourceId) => duplicateResult.idMap.get(sourceId))
        .filter((id): id is string => Boolean(id));
      if (copiedNodeIds.length === 0) {
        altDragCopyRef.current = null;
        return;
      }

      // Keep the duplicated nodes visually above the original dragged node.
      useCanvasStore.setState((state) => ({
        nodes: state.nodes.map((currentNode) => {
          if (!copiedNodeIds.includes(currentNode.id)) {
            return currentNode;
          }
          return {
            ...currentNode,
            zIndex: ALT_DRAG_COPY_Z_INDEX,
            style: {
              ...(currentNode.style ?? {}),
              zIndex: ALT_DRAG_COPY_Z_INDEX,
            },
          };
        }),
      }));

      altDragCopyRef.current = {
        sourceNodeIds,
        startPositions,
        copiedNodeIds,
        sourceToCopyIdMap: duplicateResult.idMap,
      };
    },
    [duplicateNodes, nodes, selectedNodeIds, setStoryboardFrameDropElement]
  );

  const handleNodeDrag = useCallback(
    (_event: ReactMouseEvent, node: CanvasNode) => {
      const ctrlReplaceState = ctrlImageReplaceDragRef.current;
      if (ctrlReplaceState) {
        setStoryboardFrameDropElement(null);
        const targetId = resolveImageReplaceDragTargetId(node, ctrlReplaceState);
        setImageReplaceHoverTargetId((previous) => previous === targetId ? previous : targetId);
        return;
      }

      const altCopyState = altDragCopyRef.current;
      if (!altCopyState) {
        if (isImageSourceNode(node)) {
          resolveStoryboardFrameDropTarget(node);
        } else {
          setStoryboardFrameDropElement(null);
        }
        const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
        if (now - alignmentLastComputedAtRef.current < 16) {
          return;
        }
        alignmentLastComputedAtRef.current = now;
        const movingNodeIds = new Set(selectedNodeIds.includes(node.id) ? selectedNodeIds : [node.id]);
        const currentNode = nodes.find((item) => item.id === node.id) ?? node;
        const snapResult = resolveNodeAlignmentSnap(
          { ...currentNode, position: node.position },
          nodes,
          movingNodeIds
        );
        const deltaX = snapResult.position.x - node.position.x;
        const deltaY = snapResult.position.y - node.position.y;
        setAlignmentGuides((previous) =>
          areNodeAlignmentGuidesEqual(previous, snapResult.guides)
            ? previous
            : snapResult.guides
        );

        if (Math.abs(deltaX) < 0.5 && Math.abs(deltaY) < 0.5) {
          return;
        }

        const snapChanges = nodes
          .filter((item) => movingNodeIds.has(item.id))
          .map((item) => {
            const itemPosition = item.id === node.id ? node.position : item.position;
            return {
              id: item.id,
              type: 'position' as const,
              position: {
                x: itemPosition.x + deltaX,
                y: itemPosition.y + deltaY,
              },
              dragging: true,
            };
          });
        if (snapChanges.length > 0) {
          applyNodesChange(snapChanges);
        }
        return;
      }

      setStoryboardFrameDropElement(null);
      const startPosition = altCopyState.startPositions.get(node.id);
      if (!startPosition) {
        return;
      }

      const deltaX = node.position.x - startPosition.x;
      const deltaY = node.position.y - startPosition.y;

      const restoreSourceChanges = altCopyState.sourceNodeIds
        .map((sourceId) => {
          const sourceStart = altCopyState.startPositions.get(sourceId);
          if (!sourceStart) {
            return null;
          }
          return {
            id: sourceId,
            type: 'position' as const,
            position: sourceStart,
            dragging: true,
          };
        })
        .filter((change): change is {
          id: string;
          type: 'position';
          position: { x: number; y: number };
          dragging: true;
        } => Boolean(change));

      const moveCopyChanges = altCopyState.sourceNodeIds
        .map((sourceId) => {
          const sourceStart = altCopyState.startPositions.get(sourceId);
          const copyId = altCopyState.sourceToCopyIdMap.get(sourceId);
          if (!sourceStart || !copyId) {
            return null;
          }
          return {
            id: copyId,
            type: 'position' as const,
            position: { x: sourceStart.x + deltaX, y: sourceStart.y + deltaY },
            dragging: true,
          };
        })
        .filter((change): change is {
          id: string;
          type: 'position';
          position: { x: number; y: number };
          dragging: true;
        } => Boolean(change));

      const allChanges = [...restoreSourceChanges, ...moveCopyChanges];
      if (allChanges.length > 0) {
        applyNodesChange(allChanges);
      }
    },
    [
      applyNodesChange,
      nodes,
      resolveImageReplaceDragTargetId,
      resolveStoryboardFrameDropTarget,
      selectedNodeIds,
      setStoryboardFrameDropElement,
    ]
  );

  const handleNodeDragStop = useCallback(
    (_event: ReactMouseEvent, node: CanvasNode) => {
      setAlignmentGuides([]);
      const ctrlReplaceState = ctrlImageReplaceDragRef.current;
      if (ctrlReplaceState) {
        ctrlImageReplaceDragRef.current = null;
        setImageReplaceHoverTargetId(null);

        const targetId = resolveImageReplaceDragTargetId(node, ctrlReplaceState);
        const restoreSourceChanges = Array.from(ctrlReplaceState.startPositions.entries()).map(([
          sourceId,
          sourceStart,
        ]) => ({
          id: sourceId,
          type: 'position' as const,
          position: sourceStart,
          dragging: false,
        }));
        if (restoreSourceChanges.length > 0) {
          applyNodesChange(restoreSourceChanges);
        }
        if (targetId) {
          replaceNodeMainImage(targetId, ctrlReplaceState.sourceImage);
          setSelectedNode(targetId);
        }
        scheduleCanvasPersist(0);
        return;
      }

      const altCopyState = altDragCopyRef.current;
      if (altCopyState) {
        setStoryboardFrameDropElement(null);
      } else {
        const storyboardDropTarget = resolveStoryboardFrameDropTarget(node);
        setStoryboardFrameDropElement(null);
        if (storyboardDropTarget) {
          const image = getNodeImageSource(node);
          if (image) {
            updateStoryboardFrame(storyboardDropTarget.storyboardNodeId, storyboardDropTarget.frameId, {
              imageUrl: image.imageUrl,
              previewImageUrl: image.previewImageUrl,
            });

            const nodeElement = wrapperRef.current?.querySelector<HTMLElement>(
              `.react-flow__node[data-id="${CSS.escape(node.id)}"]`
            );
            const nodeRect = nodeElement?.getBoundingClientRect();
            if (nodeRect && currentViewport.zoom > 0) {
              const targetCenter = {
                x: storyboardDropTarget.clientRect.left + storyboardDropTarget.clientRect.width / 2,
                y: storyboardDropTarget.clientRect.top + storyboardDropTarget.clientRect.height / 2,
              };
              const nodeCenter = {
                x: nodeRect.left + nodeRect.width / 2,
                y: nodeRect.top + nodeRect.height / 2,
              };
              applyNodesChange([{
                id: node.id,
                type: 'position' as const,
                position: {
                  x: node.position.x + (targetCenter.x - nodeCenter.x) / currentViewport.zoom,
                  y: node.position.y + (targetCenter.y - nodeCenter.y) / currentViewport.zoom,
                },
                dragging: false,
              }]);
            }

            setSelectedNode(node.id);
            scheduleCanvasPersist(0);
          }
        }
      }

      if (!altCopyState) {
        return;
      }
      altDragCopyRef.current = null;

      const startPosition = altCopyState.startPositions.get(node.id);
      if (!startPosition) {
        return;
      }

      const offset = {
        x: node.position.x - startPosition.x,
        y: node.position.y - startPosition.y,
      };

      const restoreSourceChanges = altCopyState.sourceNodeIds
        .map((sourceId) => {
          const sourceStart = altCopyState.startPositions.get(sourceId);
          if (!sourceStart) {
            return null;
          }
          return {
            id: sourceId,
            type: 'position' as const,
            position: sourceStart,
            dragging: false,
          };
        })
        .filter((change): change is {
          id: string;
          type: 'position';
          position: { x: number; y: number };
          dragging: false;
        } => Boolean(change));

      const finalizeCopyChanges = altCopyState.sourceNodeIds
        .map((sourceId) => {
          const sourceStart = altCopyState.startPositions.get(sourceId);
          const copyId = altCopyState.sourceToCopyIdMap.get(sourceId);
          if (!sourceStart || !copyId) {
            return null;
          }
          return {
            id: copyId,
            type: 'position' as const,
            position: { x: sourceStart.x + offset.x, y: sourceStart.y + offset.y },
            dragging: false,
          };
        })
        .filter((change): change is {
          id: string;
          type: 'position';
          position: { x: number; y: number };
          dragging: false;
        } => Boolean(change));

      const allChanges = [...restoreSourceChanges, ...finalizeCopyChanges];
      if (allChanges.length > 0) {
        applyNodesChange(allChanges);
      }
      if (altCopyState.copiedNodeIds.length > 0) {
        setSelectedNode(altCopyState.copiedNodeIds[0]);
      }
      scheduleCanvasPersist(0);
    },
    [
      applyNodesChange,
      currentViewport.zoom,
      replaceNodeMainImage,
      resolveImageReplaceDragTargetId,
      resolveStoryboardFrameDropTarget,
      scheduleCanvasPersist,
      setSelectedNode,
      setStoryboardFrameDropElement,
      updateStoryboardFrame,
    ]
  );

  const resolveContextNodeIds = useCallback(() => {
    const nodeId = nodeContextMenu?.nodeId;
    if (!nodeId) {
      return [] as string[];
    }
    if (nodeContextMenu?.mode === 'selection') {
      return (nodeContextMenu.selectionNodeIds ?? []).filter((selectedId) =>
        nodes.some((node) => node.id === selectedId)
      );
    }
    return [nodeId];
  }, [nodeContextMenu, nodes]);

  const resolveStoryboardBackfillTarget = useCallback((imageNode: CanvasNode | null | undefined): StoryboardBackfillTarget | null => {
    if (!imageNode || !isImageSourceNode(imageNode)) {
      return null;
    }

    const data = imageNode.data as Record<string, unknown>;
    const sourceStoryboardNodeId = typeof data.sourceStoryboardNodeId === 'string'
      ? data.sourceStoryboardNodeId
      : null;
    const sourceStoryboardFrameId = typeof data.sourceStoryboardFrameId === 'string'
      ? data.sourceStoryboardFrameId
      : null;

    if (sourceStoryboardNodeId && sourceStoryboardFrameId) {
      const storyboardNode = nodes.find((node) => node.id === sourceStoryboardNodeId);
      if (isStoryboardSplitNode(storyboardNode)) {
        const sourceFrame = storyboardNode.data.frames.find((frame) => frame.id === sourceStoryboardFrameId);
        if (sourceFrame && isStoryboardFrameEmpty(sourceFrame)) {
          return {
            storyboardNodeId: storyboardNode.id,
            frameId: sourceFrame.id,
            exactSource: true,
          };
        }
      }
    }

    const upstreamStoryboardIds = edges
      .filter((edge) => edge.target === imageNode.id)
      .map((edge) => edge.source);
    for (const storyboardNodeId of upstreamStoryboardIds) {
      const storyboardNode = nodes.find((node) => node.id === storyboardNodeId);
      if (!isStoryboardSplitNode(storyboardNode)) {
        continue;
      }
      const emptyFrame = [...storyboardNode.data.frames]
        .sort((a, b) => a.order - b.order)
        .find(isStoryboardFrameEmpty);
      if (emptyFrame) {
        return {
          storyboardNodeId: storyboardNode.id,
          frameId: emptyFrame.id,
          exactSource: false,
        };
      }
    }

    return null;
  }, [edges, nodes]);

  const handleBackfillContextNodeToStoryboard = useCallback(() => {
    const nodeId = nodeContextMenu?.nodeId;
    const targetNode = nodeId ? nodes.find((node) => node.id === nodeId) : null;
    const image = targetNode ? getNodeImageSource(targetNode) : null;
    const backfillTarget = resolveStoryboardBackfillTarget(targetNode);
    if (!targetNode || !image || !backfillTarget) {
      setNodeContextMenu(null);
      return;
    }

    updateStoryboardFrame(backfillTarget.storyboardNodeId, backfillTarget.frameId, {
      imageUrl: image.imageUrl,
      previewImageUrl: image.previewImageUrl,
    });
    updateNodeData(targetNode.id, {
      sourceStoryboardNodeId: backfillTarget.storyboardNodeId,
      sourceStoryboardFrameId: backfillTarget.frameId,
    });
    setNodeContextMenu(null);
    scheduleCanvasPersist(0);
  }, [
    nodeContextMenu?.nodeId,
    nodes,
    resolveStoryboardBackfillTarget,
    scheduleCanvasPersist,
    updateNodeData,
    updateStoryboardFrame,
  ]);

  const handleCopyContextNode = useCallback(() => {
    const idsToCopy = resolveContextNodeIds();
    if (idsToCopy.length > 0) {
      copyNodesToClipboard(idsToCopy);
    }
    setNodeContextMenu(null);
  }, [copyNodesToClipboard, resolveContextNodeIds]);

  const handleCutContextNode = useCallback(() => {
    const idsToCut = resolveContextNodeIds();
    if (idsToCut.length > 0 && copyNodesToClipboard(idsToCut)) {
      if (idsToCut.length > 1) {
        deleteNodes(idsToCut);
      } else {
        deleteNode(idsToCut[0]);
      }
      setSelectedNode(null);
      scheduleCanvasPersist(0);
    }
    setNodeContextMenu(null);
  }, [copyNodesToClipboard, deleteNode, deleteNodes, resolveContextNodeIds, scheduleCanvasPersist, setSelectedNode]);

  const handlePasteContextNode = useCallback(() => {
    pasteClipboardSnapshot();
    setNodeContextMenu(null);
  }, [pasteClipboardSnapshot]);

  const handleDuplicateContextNode = useCallback(() => {
    const idsToDuplicate = resolveContextNodeIds();
    if (idsToDuplicate.length > 0) {
      void duplicateNodesRef.current?.(idsToDuplicate, {
        titleSuffix: '副本',
        includeExternalEdges: true,
      });
    }
    setNodeContextMenu(null);
  }, [resolveContextNodeIds]);

  const handleRevealContextNodeAsset = useCallback(() => {
    const nodeId = nodeContextMenu?.nodeId;
    const targetNode = nodeId ? nodes.find((node) => node.id === nodeId) : null;
    const asset = getSavableNodeAsset(targetNode);
    setNodeContextMenu(null);
    if (!asset) {
      return;
    }
    void revealManagedMediaInFolder(asset.source).catch((error) => {
      console.error('[Canvas] reveal node asset failed', error);
      void showErrorDialog(error instanceof Error ? error.message : String(error), '打开失败');
    });
  }, [nodeContextMenu?.nodeId, nodes]);

  const handleSendContextNodeToPhotoshop = useCallback(async () => {
    const nodeId = nodeContextMenu?.nodeId;
    const targetNode = nodeId ? nodes.find((node) => node.id === nodeId) : null;
    const image = targetNode && isImageSourceNode(targetNode)
      ? getNodeImageSource(targetNode, nodeContextMenu?.imageIndex)
      : null;
    const label = targetNode ? resolveCanvasNodeTitle(targetNode) : '画布图片';
    setNodeContextMenu(null);
    if (!image) {
      return;
    }

    try {
      const baseName = label.replace(/\.[a-z0-9]+$/iu, '').trim() || '画布图片';
      await sendImageSourceToPhotoshop(image.imageUrl, baseName);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      void showErrorDialog(message || '发送到 Photoshop 失败', '发送到 Photoshop 失败');
    }
  }, [nodeContextMenu?.imageIndex, nodeContextMenu?.nodeId, nodes]);

  const handleGroupContextNodes = useCallback(() => {
    const idsToGroup = resolveContextNodeIds();
    if (idsToGroup.length < 2) {
      return;
    }
    const createdGroupId = groupNodes(idsToGroup);
    if (createdGroupId) {
      scheduleCanvasPersist(0);
    }
    setNodeContextMenu(null);
  }, [groupNodes, resolveContextNodeIds, scheduleCanvasPersist]);

  const handleUngroupContextNode = useCallback(() => {
    const nodeId = nodeContextMenu?.nodeId;
    if (!nodeId) {
      return;
    }
    const contextNodeIds = resolveContextNodeIds();
    const targetNode = nodes.find((node) => node.id === nodeId);
    const selectedGroupNode = contextNodeIds
      .map((selectedId) => nodes.find((node) => node.id === selectedId))
      .find((node): node is CanvasNode => node !== undefined && node.type === CANVAS_NODE_TYPES.group);
    const targetGroupId = targetNode?.type === CANVAS_NODE_TYPES.group
      ? targetNode.id
      : targetNode?.parentId
        ?? selectedGroupNode?.id;
    const targetGroup = targetGroupId
      ? nodes.find((node) => node.id === targetGroupId && node.type === CANVAS_NODE_TYPES.group)
      : null;
    if (!targetGroup) {
      return;
    }
    if (ungroupNode(targetGroup.id)) {
      scheduleCanvasPersist(0);
    }
    setNodeContextMenu(null);
  }, [nodeContextMenu?.nodeId, nodes, resolveContextNodeIds, scheduleCanvasPersist, ungroupNode]);

  const handleOpenSaveAssetMenu = useCallback(() => {
    if (!nodeContextMenu) {
      return;
    }
    setAssetSaveCategoryMenu({
      nodeId: nodeContextMenu.nodeId,
      x: nodeContextMenu.x + 126,
      y: nodeContextMenu.y,
    });
  }, [nodeContextMenu]);

  const handleSaveContextNodeAsAsset = useCallback(async (category: CanvasAssetCategory) => {
    const nodeId = assetSaveCategoryMenu?.nodeId;
    const targetNode = nodeId ? nodes.find((node) => node.id === nodeId) : null;
    const asset = getSavableNodeAsset(targetNode);
    if (!targetNode || !asset) {
      setNodeContextMenu(null);
      setAssetSaveCategoryMenu(null);
      return;
    }

    try {
      const resolvedCategory = asset.mediaType === 'audio' ? 'audio' : category;
      const result = await saveCanvasAsset({
        source: asset.source,
        projectId: getCurrentProject()?.id ?? null,
        mediaType: asset.mediaType,
        category: resolvedCategory,
        name: asset.name,
        sourceNodeId: targetNode.id,
        metadata: asset.metadata,
      });
      setAssetSaveNotice(result.reused ? '资产库已存在' : '已保存到资产库');
      window.setTimeout(() => setAssetSaveNotice(null), 1800);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      void showErrorDialog(message || '保存资产失败', '保存资产失败');
    } finally {
      setNodeContextMenu(null);
      setAssetSaveCategoryMenu(null);
    }
  }, [assetSaveCategoryMenu?.nodeId, getCurrentProject, nodes]);

  const handleDeleteContextNode = useCallback(() => {
    const idsToDelete = resolveContextNodeIds();
    const nodeId = idsToDelete[0];
    if (!nodeId) return;
    if (idsToDelete.length > 1) {
      deleteNodes(idsToDelete);
    } else {
      deleteNode(nodeId);
    }
    setNodeContextMenu(null);
    setSelectedNode(null);
    scheduleCanvasPersist(0);
  }, [deleteNode, deleteNodes, resolveContextNodeIds, scheduleCanvasPersist, setSelectedNode]);

  const handleConnectEnd = useCallback(
    (event: MouseEvent | TouchEvent, connectionState: FinalConnectionState) => {
      if (connectionState.isValid || !pendingConnectStart) {
        setPendingConnectStart(null);
        setPreviewConnectionVisual(null);
        return;
      }

      const clientPosition = getClientPosition(event);
      const containerRect = wrapperRef.current?.getBoundingClientRect();
      if (!clientPosition || !containerRect) {
        setPendingConnectStart(null);
        setPreviewConnectionVisual(null);
        return;
      }

      const eventTarget = event.target as Element | null;
      const nodeElementFromTarget = eventTarget?.closest?.('.react-flow__node[data-id]') as HTMLElement | null;
      const nodeElementFromPoint = document.elementFromPoint(clientPosition.x, clientPosition.y)
        ?.closest?.('.react-flow__node[data-id]') as HTMLElement | null;
      const dropNodeElement = nodeElementFromTarget ?? nodeElementFromPoint;
      const dropNodeId = dropNodeElement?.dataset?.id ?? null;

      if (dropNodeId && dropNodeId !== pendingConnectStart.nodeId) {
        const sourceNode =
          pendingConnectStart.handleType === 'source'
            ? nodes.find((node) => node.id === pendingConnectStart.nodeId)
            : nodes.find((node) => node.id === dropNodeId);
        const targetNode =
          pendingConnectStart.handleType === 'source'
            ? nodes.find((node) => node.id === dropNodeId)
            : nodes.find((node) => node.id === pendingConnectStart.nodeId);

        if (
          sourceNode &&
          targetNode &&
          canNodeTypeBeManualConnectionSource(sourceNode.type) &&
          nodeHasSourceHandle(sourceNode.type) &&
          nodeHasTargetHandle(targetNode.type)
        ) {
          connectNodes({
            source: sourceNode.id,
            target: targetNode.id,
            sourceHandle: 'source',
            targetHandle: 'target',
          });
          scheduleCanvasPersist(0);
          setPendingConnectStart(null);
          setPreviewConnectionVisual(null);
          return;
        }
      }

      const allowedTypes = resolveAllowedNodeTypes(pendingConnectStart.handleType);
      if (allowedTypes.length === 0) {
        setPendingConnectStart(null);
        setPreviewConnectionVisual(null);
        return;
      }

      const endX = clientPosition.x - containerRect.left;
      const endY = clientPosition.y - containerRect.top;
      let startX: number | null = pendingConnectStart.start?.x ?? null;
      let startY: number | null = pendingConnectStart.start?.y ?? null;

      if (startX === null || startY === null) {
        const nodeElement = wrapperRef.current?.querySelector<HTMLElement>(
          `.react-flow__node[data-id="${pendingConnectStart.nodeId}"]`
        );
        const handleElement = nodeElement?.querySelector<HTMLElement>(
          `.react-flow__handle-${pendingConnectStart.handleType}`
        );
        if (handleElement) {
          const handleRect = handleElement.getBoundingClientRect();
          startX = handleRect.left - containerRect.left + handleRect.width / 2;
          startY = handleRect.top - containerRect.top + handleRect.height / 2;
        } else if (nodeElement) {
          const nodeRect = nodeElement.getBoundingClientRect();
          startX =
            pendingConnectStart.handleType === 'source'
              ? nodeRect.right - containerRect.left
              : nodeRect.left - containerRect.left;
          startY = nodeRect.top - containerRect.top + nodeRect.height / 2;
        } else if (connectionState.from) {
          startX = connectionState.from.x;
          startY = connectionState.from.y;
        }
      }

      if (startX === null || startY === null) {
        setPreviewConnectionVisual(null);
      } else {
        setPreviewConnectionVisual({
          d: createPreviewPath({
            start: { x: startX, y: startY },
            end: { x: endX, y: endY },
            handleType: pendingConnectStart.handleType,
          }),
          stroke: 'rgba(255,255,255,0.9)',
          strokeWidth: 1,
          strokeLinecap: 'round',
          left: 0,
          top: 0,
          width: containerRect.width,
          height: containerRect.height,
        });
      }

      const flowPos = reactFlowInstance.screenToFlowPosition(clientPosition);
      setFlowPosition(flowPos);
      setMenuPosition({
        x: clientPosition.x - containerRect.left,
        y: clientPosition.y - containerRect.top,
      });
      setMenuAllowedTypes(allowedTypes);
      suppressNextPaneClickRef.current = true;
      setShowNodeMenu(true);
    },
    [connectNodes, nodes, pendingConnectStart, reactFlowInstance, scheduleCanvasPersist]
  );

  const emptyHint = useMemo(
    () => (
      <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
        <div className="flex flex-col items-center gap-3 text-center">
          <div className="pointer-events-auto rounded-2xl border border-white/10 bg-[#14151a]/72 px-5 py-4 shadow-[0_18px_48px_rgba(0,0,0,0.42)] backdrop-blur-xl">
            <div className="mx-auto mb-2 flex h-10 w-10 items-center justify-center rounded-xl border border-accent/20 bg-accent/10 text-lg font-semibold text-accent">
              +
            </div>
            <div className="text-[15px] font-semibold text-white/88">点击 / 右键添加节点</div>
            <div className="mt-1 text-[11px] text-white/42">
              也可以点击左侧 +，选择文本、图片、视频、音频节点
            </div>
            <div className="mt-3 grid grid-cols-4 gap-1.5">
              {[
                { id: 'basic-text', label: '文本', icon: Type },
                { id: 'basic-image', label: '图片', icon: ImageIcon },
                { id: 'basic-video', label: '视频', icon: Video },
                { id: 'basic-audio', label: '音频', icon: Music },
              ].map((quickItem) => {
                const menuItem = basicNodeMenuItems.find((item) => item.id === quickItem.id);
                const Icon = quickItem.icon;
                return (
                  <button
                    key={quickItem.id}
                    type="button"
                    className="nodrag flex h-[54px] w-[58px] flex-col items-center justify-center gap-1 rounded-xl border border-white/10 bg-white/[0.045] text-[10px] font-medium text-white/62 transition-colors hover:border-accent/45 hover:bg-accent/12 hover:text-white"
                    onClick={(event) => {
                      event.stopPropagation();
                      if (!menuItem) return;
                      handleAddDramaNode(menuItem.type, menuItem.defaultData);
                    }}
                  >
                    <Icon className="h-4 w-4" />
                    <span>{quickItem.label}</span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      </div>
    ),
    [handleAddDramaNode]
  );

  return (
    <div
      ref={wrapperRef}
      className="relative h-full w-full"
      onDragOver={handleCanvasDragOver}
      onDrop={handleCanvasDrop}
      onPointerMove={(event) => {
        canvasPointerClientRef.current = { x: event.clientX, y: event.clientY };
      }}
      onContextMenu={(event) => {
        if ((event.target as HTMLElement | null)?.closest('[data-canvas-editor-popover="true"]')) {
          return;
        }
        handlePaneContextMenu(event);
      }}
    >
      <input
        ref={replaceImageInputRef}
        type="file"
        accept={UPLOAD_MATERIAL_ACCEPT}
        className="hidden"
        onChange={handleReplaceImageFileChange}
      />
      <input
        ref={uploadMaterialInputRef}
        type="file"
        accept={UPLOAD_MATERIAL_ACCEPT}
        className="hidden"
        onChange={handleUploadMaterialFileChange}
      />
      <ReactFlow
        nodes={renderedNodes}
        edges={renderedEdges}
        onNodesChange={handleNodesChange}
        onEdgesChange={handleEdgesChange}
        onEdgeClick={handleEdgeClick}
        onEdgeDoubleClick={handleEdgeDoubleClick}
        onConnect={handleConnect}
        onConnectStart={handleConnectStart}
        onConnectEnd={handleConnectEnd}
        onNodeClick={handleNodeClick}
        onNodeDragStart={handleNodeDragStart}
        onNodeDrag={handleNodeDrag}
        onNodeDragStop={handleNodeDragStop}
        onNodeContextMenu={handleNodeContextMenu}
        onPaneClick={handlePaneClick}
        onPaneContextMenu={handlePaneContextMenu}
        onMove={handleMove}
        onMoveStart={handleMoveStart}
        onMoveEnd={handleMoveEnd}
        nodeTypes={nodeTypes}
        edgeTypes={edgeTypes}
        defaultEdgeOptions={{ type: 'disconnectableEdge' }}
        defaultViewport={DEFAULT_VIEWPORT}
        minZoom={0.1}
        maxZoom={5}
        selectionOnDrag
        panOnDrag={false}
        snapToGrid
        snapGrid={CANVAS_SNAP_GRID}
         selectionMode={SelectionMode.Partial}
         multiSelectionKeyCode={['Control', 'Meta']}
         selectionKeyCode={null}
         onlyRenderVisibleElements={isCanvasPerformanceMode || renderedNodes.length > 60}
         elevateNodesOnSelect={false}
         elevateEdgesOnSelect={false}
         deleteKeyCode={null}
        zoomOnDoubleClick={false}
        proOptions={{ hideAttribution: true }}
        className={`ai-canvaspro-flow bg-bg-dark ${isCanvasPerformanceMode ? 'ai-canvaspro-flow--performance' : ''} ${
          isManualPanning ? 'is-manual-panning' : spaceHeld ? 'is-space-panning-ready' : ''
        }`}
      >
        {showCanvasGrid ? (
          <Background variant={BackgroundVariant.Dots} gap={CANVAS_SNAP_GRID[0]} size={1.05} color="rgba(255,255,255,0.06)" />
        ) : null}
        {showCanvasMinimap ? (
          <MiniMap
            className="canvas-minimap nopan nowheel !border-border-dark !bg-surface-dark"
            style={{ pointerEvents: 'all', zIndex: 10000 }}
            nodeColor="rgba(120, 120, 120, 0.92)"
            maskColor="rgba(0, 0, 0, 0.62)"
            pannable
            zoomable
          />
        ) : null}

      </ReactFlow>

      {alignmentGuides.length > 0 ? (
        <div className="pointer-events-none absolute inset-0 z-[35] overflow-hidden">
          {alignmentGuides.map((guide) => {
            const zoom = currentViewport.zoom;
            if (guide.orientation === 'vertical') {
              return (
                <div
                  key={guide.id}
                  className="absolute w-px bg-cyan-300/70 shadow-[0_0_10px_rgba(103,232,249,0.45)]"
                  style={{
                    left: currentViewport.x + guide.position * zoom,
                    top: currentViewport.y + guide.start * zoom,
                    height: Math.max(12, (guide.end - guide.start) * zoom),
                  }}
                />
              );
            }
            return (
              <div
                key={guide.id}
                className="absolute h-px bg-cyan-300/70 shadow-[0_0_10px_rgba(103,232,249,0.45)]"
                style={{
                  left: currentViewport.x + guide.start * zoom,
                  top: currentViewport.y + guide.position * zoom,
                  width: Math.max(12, (guide.end - guide.start) * zoom),
                }}
              />
            );
          })}
        </div>
      ) : null}

      {nodes.length === 0 && emptyHint}
      <DramaNodeLibrary
        onAddNode={handleAddDramaNode}
        onAddAsset={handleAddAssetNode}
      />
      {!showAgentPanel ? (
        <button
          type="button"
          className="pointer-events-auto absolute bottom-3 right-3 z-40 flex h-9 items-center gap-1.5 rounded-xl border border-accent/30 bg-[#101219]/88 px-3 text-xs font-medium text-accent shadow-[0_14px_42px_rgba(0,0,0,0.42)] backdrop-blur-xl transition-colors hover:bg-accent/12"
          onMouseDown={(event) => event.stopPropagation()}
          onClick={() => setShowAgentPanel(true)}
          title="打开画布 Agent"
        >
          <Bot className="h-4 w-4" />
          Agent
        </button>
      ) : null}
      <AgentPanel
        open={showAgentPanel}
        onClose={() => setShowAgentPanel(false)}
        onOpenFileManager={handleOpenAgentFileManager}
      />
      {currentProject ? (
        <>
          {isCanvasListCollapsed ? (
            <button
              type="button"
              className="pointer-events-auto absolute left-3 top-24 z-40 flex h-9 w-9 items-center justify-center rounded-xl border border-cyan-300/20 bg-[#101219]/86 text-cyan-100 shadow-[0_14px_42px_rgba(0,0,0,0.48)] backdrop-blur-xl hover:bg-cyan-300/10"
              title="展开画布列表"
              onMouseDown={(event) => event.stopPropagation()}
              onClick={() => setIsCanvasListCollapsed(false)}
            >
              <Layers3 className="h-4 w-4 text-blue-400" />
            </button>
          ) : (
            <div
              className="pointer-events-auto absolute left-3 top-24 z-40 flex max-h-[min(640px,calc(100vh-220px))] w-56 flex-col rounded-2xl border border-white/10 bg-[#101219]/82 p-2 text-white/72 shadow-[0_18px_54px_rgba(0,0,0,0.48)] backdrop-blur-xl"
              onMouseDown={(event) => event.stopPropagation()}
            >
              <div className="mb-2 flex items-center justify-between gap-2">
                <div className="flex min-w-0 items-center gap-1.5 text-[11px] font-semibold text-white/82">
                  <Layers3 className="h-3.5 w-3.5 text-blue-400" />
                  <span className="truncate">画布列表</span>
                </div>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    className="flex h-6 w-6 items-center justify-center rounded-lg border border-white/10 bg-white/[0.04] text-white/55 hover:bg-white/[0.08] hover:text-white"
                    title="新增画布"
                    onClick={handleCreateProjectCanvas}
                  >
                    <Plus className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    className="flex h-6 w-6 items-center justify-center rounded-lg border border-white/10 bg-white/[0.04] text-white/55 hover:bg-white/[0.08] hover:text-white"
                    title="收起面板"
                    onClick={() => setIsCanvasListCollapsed(true)}
                  >
                    <ChevronLeft className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
              <div className="ui-scrollbar min-h-0 flex-1 space-y-1 overflow-y-auto pr-1">
                {projectCanvases.map((canvas, index) => {
                  const isActive = canvas.id === activeCanvasId;
                  const isRenaming = canvasRenameDraft?.canvasId === canvas.id;
                  return (
                    <div
                      key={canvas.id}
                      className={`group/canvas flex items-center gap-1 rounded-xl border px-2 py-1.5 text-[11px] transition-colors ${
                        isActive
                          ? 'border-accent/70 bg-accent/10 text-white shadow-[0_0_0_1px_rgba(59,130,246,0.24)]'
                          : 'border-[rgba(148,163,184,0.38)] bg-white/[0.025] text-white/62 hover:border-[rgba(148,163,184,0.56)] hover:bg-white/[0.055] hover:text-white/82'
                      }`}
                    >
                      {isRenaming ? (
                        <>
                          <input
                            ref={canvasRenameInputRef}
                            className="min-w-0 flex-1 rounded-md border border-accent/55 bg-white/[0.08] px-1.5 py-0.5 text-left text-[11px] font-medium text-white outline-none selection:bg-accent selection:text-white"
                            value={canvasRenameDraft.name}
                            onChange={(event) => setCanvasRenameDraft((current) => (
                              current?.canvasId === canvas.id ? { ...current, name: event.target.value } : current
                            ))}
                            onClick={(event) => event.stopPropagation()}
                            onMouseDown={(event) => event.stopPropagation()}
                            onBlur={confirmCanvasRenameDraft}
                            onKeyDown={(event) => {
                              if (event.key === 'Enter') {
                                confirmCanvasRenameDraft();
                              }
                              if (event.key === 'Escape') {
                                cancelCanvasRenameDraft();
                              }
                            }}
                          />
                          <button
                            type="button"
                            className="flex h-5 w-5 shrink-0 items-center justify-center rounded-md text-white/80 hover:bg-white/10 hover:text-white"
                            title="完成"
                            onMouseDown={(event) => event.preventDefault()}
                            onClick={confirmCanvasRenameDraft}
                          >
                            <Check className="h-3.5 w-3.5" />
                          </button>
                        </>
                      ) : (
                        <>
                          <button
                            type="button"
                            className="min-w-0 flex-1 truncate text-left"
                            title={canvas.name}
                            onClick={() => handleOpenProjectCanvas(canvas.id)}
                          >
                            {canvas.name || `画布 ${index + 1}`}
                          </button>
                          <button
                            type="button"
                            className="flex h-5 w-5 shrink-0 items-center justify-center rounded-md text-white/38 opacity-0 hover:bg-white/10 hover:text-white/80 group-hover/canvas:opacity-100"
                            title="重命名"
                            onClick={() => handleRenameProjectCanvas(canvas.id, canvas.name || `画布 ${index + 1}`)}
                          >
                            <Edit3 className="h-3 w-3" />
                          </button>
                          <button
                            type="button"
                            className="flex h-5 w-5 shrink-0 items-center justify-center rounded-md text-white/34 opacity-0 hover:bg-red-400/12 hover:text-red-200 disabled:cursor-not-allowed disabled:opacity-20 group-hover/canvas:opacity-100"
                            title="删除画布"
                            disabled={projectCanvases.length <= 1}
                            onClick={() => handleDeleteProjectCanvas(canvas.id)}
                          >
                            <Trash2 className="h-3 w-3" />
                          </button>
                        </>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </>
      ) : null}
      <div
        className="pointer-events-auto absolute bottom-3 left-1/2 z-40 flex -translate-x-1/2 items-center gap-1 rounded-2xl border border-white/10 bg-[#15161b]/90 px-2.5 py-1.5 text-[12px] font-medium text-white/62 shadow-[0_16px_44px_rgba(0,0,0,0.46)] backdrop-blur-xl"
        onMouseDown={(event) => event.stopPropagation()}
      >
        <button type="button" onClick={handleFitCanvas} className="flex h-8 w-8 items-center justify-center rounded-lg hover:bg-white/10" title="适应画布">
          <Maximize className="h-4 w-4" />
        </button>
        <button type="button" onClick={() => setShowCanvasMinimap((value) => !value)} className={`flex h-8 w-8 items-center justify-center rounded-lg ${showCanvasMinimap ? 'bg-white/12 text-white' : 'hover:bg-white/10'}`} title="预览">
          <Eye className="h-4 w-4" />
        </button>
        <button type="button" onClick={() => setShowCanvasGrid((value) => !value)} className={`flex h-8 w-8 items-center justify-center rounded-lg ${showCanvasGrid ? 'bg-white/12 text-white' : 'hover:bg-white/10'}`} title="网格">
          <Grid3X3 className="h-4 w-4" />
        </button>
        <button
          type="button"
          className={`flex h-8 w-8 items-center justify-center rounded-lg transition-colors ${
            showShortcutMenu ? 'bg-white/12 text-white' : 'hover:bg-white/10'
          }`}
          title="快捷键"
          onClick={(event) => {
            event.stopPropagation();
            setShowShortcutMenu((value) => !value);
          }}
        >
          <Keyboard className="h-4 w-4" />
        </button>
        <button
          type="button"
          onClick={() => setShowCanvasEdges((value) => !value)}
          className={`flex h-8 w-8 items-center justify-center rounded-lg transition-colors ${
            showCanvasEdges ? 'hover:bg-white/10' : 'bg-white/12 text-white'
          }`}
          title={showCanvasEdges ? '隐藏连线' : '显示连线'}
        >
          {showCanvasEdges ? <Unlink2 className="h-4 w-4" /> : <Link2 className="h-4 w-4" />}
        </button>
        <div className="mx-1 h-5 w-px bg-white/10" />
        <button
          type="button"
          className={`flex h-8 items-center gap-1.5 rounded-lg px-2 transition-colors ${
            showNodeMenu ? 'bg-white/12 text-white' : 'hover:bg-white/10'
          }`}
          title="添加节点"
          onClick={handleToolbarAddNodeClick}
        >
          <Plus className="h-4 w-4" />
        </button>
        <button
          type="button"
          className="flex h-8 items-center gap-1.5 rounded-lg px-2 hover:bg-white/10"
          title="文件管理"
          onClick={() => {
            setAssetPagePurpose('canvas');
            setActiveAssetPage('fileManager');
          }}
        >
          <Box className="h-4 w-4" />
          文件管理
        </button>
        <button
          type="button"
          className="flex h-8 items-center gap-1.5 rounded-lg px-2 hover:bg-white/10"
          title="资产库"
          onClick={() => {
            setAssetPagePurpose('canvas');
            setActiveAssetPage('assetLibrary');
          }}
        >
          <Library className="h-4 w-4" />
          资产库
        </button>
      </div>
      {showShortcutMenu ? (
        <ShortcutMenu onClose={() => setShowShortcutMenu(false)} />
      ) : null}
      <div className="pointer-events-auto absolute bottom-3 left-[128px] z-40 flex items-center gap-0.5 rounded-lg border border-white/10 bg-[#14151a]/82 px-1 py-0.5 text-white/60 shadow-[0_10px_26px_rgba(0,0,0,0.42)] backdrop-blur-xl">
        <ZoomOut className="h-2.5 w-2.5 text-white/35" />
        <input
          type="range"
          min={10}
          max={300}
          value={Math.round((currentViewport.zoom || 1) * 100)}
          onChange={handleZoomSliderChange}
          className="ai-canvaspro-zoom-slider nodrag nowheel h-4 w-16"
          title="缩放画布"
        />
        <ZoomIn className="h-2.5 w-2.5 text-white/35" />
        <span className="ml-0.5 w-8 text-right text-[9px] tabular-nums text-white/55">
          {Math.round((currentViewport.zoom || 1) * 100)}%
        </span>
      </div>

      {showNodeMenu && previewConnectionVisual && (
        <svg
          className="pointer-events-none absolute z-40 overflow-visible"
          style={{
            left: previewConnectionVisual.left,
            top: previewConnectionVisual.top,
            width: previewConnectionVisual.width,
            height: previewConnectionVisual.height,
          }}
          width={previewConnectionVisual.width}
          height={previewConnectionVisual.height}
        >
          <path
            className="pointer-events-none"
            d={previewConnectionVisual.d}
            fill="none"
            stroke={previewConnectionVisual.stroke}
            strokeWidth={previewConnectionVisual.strokeWidth}
            strokeLinecap={previewConnectionVisual.strokeLinecap}
          />
        </svg>
      )}

      {showNodeMenu && (
        <NodeSelectionMenu
          position={menuPosition}
          placement={nodeMenuPlacement}
          align={nodeMenuAlign}
          allowedTypes={menuAllowedTypes}
          onSelect={handleNodeSelect}
          onClose={() => {
            setShowNodeMenu(false);
            setMenuAllowedTypes(undefined);
            setPendingConnectStart(null);
            setPreviewConnectionVisual(null);
          }}
        />
      )}

      {nodeContextMenu ? (
        <div
          data-canvas-editor-popover="true"
          className="pointer-events-auto absolute z-50 w-[228px] rounded-xl border border-white/10 bg-[#14151a]/96 p-1 text-[11px] text-white/72 shadow-[0_18px_48px_rgba(0,0,0,0.55)] backdrop-blur-2xl"
          style={{
            left: Math.max(8, Math.min(nodeContextMenu.x, (wrapperRef.current?.clientWidth ?? window.innerWidth) - 236)),
            top: Math.max(8, Math.min(nodeContextMenu.y, (wrapperRef.current?.clientHeight ?? window.innerHeight) - 300)),
          }}
          onMouseDown={(event) => event.stopPropagation()}
          onClick={(event) => event.stopPropagation()}
        >
          {(() => {
            const targetNode = nodes.find((node) => node.id === nodeContextMenu.nodeId);
            const savableAsset = getSavableNodeAsset(targetNode);
            const isImageMenuNode = Boolean(targetNode && isImageSourceNode(targetNode));
            const storyboardBackfillTarget = isImageMenuNode
              ? resolveStoryboardBackfillTarget(targetNode)
              : null;
            const contextNodeIds = resolveContextNodeIds();
            const isSelectionMenu = nodeContextMenu.mode === 'selection';
            const canGroup = contextNodeIds.length > 1;
            const hasSelectedGroup = contextNodeIds.some((selectedId) =>
              nodes.some((node) => node.id === selectedId && node.type === CANVAS_NODE_TYPES.group)
            );
            const canUngroup = targetNode?.type === CANVAS_NODE_TYPES.group || Boolean(targetNode?.parentId) || hasSelectedGroup;
            const menuItemClass = 'flex h-7 w-full items-center gap-2 rounded-lg px-2 text-left transition-colors hover:bg-white/[0.07] hover:text-white';
            const shortcutClass = 'ml-auto text-[10px] text-white/32';
            if (isSelectionMenu) {
              return (
                <>
                  {canGroup ? (
                    <button
                      type="button"
                      className={menuItemClass}
                      onClick={handleGroupContextNodes}
                    >
                      <Box className="h-3.5 w-3.5" />
                      <span>打组</span>
                    </button>
                  ) : null}
                  {canUngroup ? (
                    <button
                      type="button"
                      className={menuItemClass}
                      onClick={handleUngroupContextNode}
                    >
                      <Box className="h-3.5 w-3.5" />
                      <span>解组</span>
                    </button>
                  ) : null}
                </>
              );
            }
            return (
              <>
                <button
                  type="button"
                  className={menuItemClass}
                  onClick={handleCopyContextNode}
                >
                  <Copy className="h-3.5 w-3.5" />
                  <span>复制节点</span>
                  <span className={shortcutClass}>Ctrl C</span>
                </button>
                <button
                  type="button"
                  className={menuItemClass}
                  onClick={handleCutContextNode}
                >
                  <Scissors className="h-3.5 w-3.5" />
                  <span>剪切节点</span>
                  <span className={shortcutClass}>Ctrl X</span>
                </button>
                <button
                  type="button"
                  disabled={!hasCopiedNodes}
                  className={`${menuItemClass} disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-transparent disabled:hover:text-white/72`}
                  onClick={handlePasteContextNode}
                >
                  <Clipboard className="h-3.5 w-3.5" />
                  <span>粘贴</span>
                  <span className={shortcutClass}>Ctrl V</span>
                </button>
                <div className="my-1 h-px bg-white/8" />
                {isImageMenuNode ? (
                  <button
                    type="button"
                    className={menuItemClass}
                    onClick={() => void handleSendContextNodeToPhotoshop()}
                  >
                    <ImageIcon className="h-3.5 w-3.5" />
                    <span>发送到 PS</span>
                  </button>
                ) : null}
                {isImageMenuNode ? (
                  <button
                    type="button"
                    disabled={!storyboardBackfillTarget}
                    className={`${menuItemClass} disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-transparent disabled:hover:text-white/72`}
                    title={storyboardBackfillTarget ? '自动回填到上游分镜空格' : '没有可回填的上游宫格空位'}
                    onClick={handleBackfillContextNodeToStoryboard}
                  >
                    <Grid3X3 className="h-3.5 w-3.5" />
                    <span>回填宫格</span>
                    {storyboardBackfillTarget ? (
                      <span className={shortcutClass}>{storyboardBackfillTarget.exactSource ? '原格' : '空格'}</span>
                    ) : null}
                  </button>
                ) : null}
                {savableAsset ? (
                  <>
                    <button
                      type="button"
                      className={menuItemClass}
                      onClick={handleRevealContextNodeAsset}
                    >
                      <FolderOpen className="h-3.5 w-3.5" />
                      <span>在资源管理器中打开</span>
                    </button>
                    <button
                      type="button"
                      className={menuItemClass}
                      onClick={handleOpenSaveAssetMenu}
                    >
                      <Save className="h-3.5 w-3.5" />
                      <span>保存为资产</span>
                    </button>
                  </>
                ) : null}
                {canGroup ? (
                  <button
                    type="button"
                    className={menuItemClass}
                    onClick={handleGroupContextNodes}
                  >
                    <Box className="h-3.5 w-3.5" />
                    <span>打组</span>
                  </button>
                ) : null}
                {canUngroup ? (
                  <button
                    type="button"
                    className={menuItemClass}
                    onClick={handleUngroupContextNode}
                  >
                    <Box className="h-3.5 w-3.5" />
                    <span>解组</span>
                  </button>
                ) : null}
                <button
                  type="button"
                  className={menuItemClass}
                  onClick={handleDuplicateContextNode}
                >
                  <Copy className="h-3.5 w-3.5" />
                  <span>创建副本</span>
                </button>
                <button
                  type="button"
                  className="flex h-7 w-full items-center gap-2 rounded-lg px-2 text-left text-red-200/78 transition-colors hover:bg-red-500/15 hover:text-red-100"
                  onClick={handleDeleteContextNode}
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  <span>删除节点</span>
                </button>
              </>
            );
          })()}
        </div>
      ) : null}

      {assetSaveCategoryMenu ? (
        <div
          data-canvas-editor-popover="true"
          className="pointer-events-auto absolute z-[55] w-[92px] rounded-xl border border-white/10 bg-[#14151a]/96 p-1 text-[11px] text-white/72 shadow-[0_18px_48px_rgba(0,0,0,0.55)] backdrop-blur-2xl"
          style={{
            left: Math.max(8, Math.min(assetSaveCategoryMenu.x, (wrapperRef.current?.clientWidth ?? window.innerWidth) - 100)),
            top: Math.max(8, Math.min(assetSaveCategoryMenu.y, (wrapperRef.current?.clientHeight ?? window.innerHeight) - 160)),
          }}
          onMouseDown={(event) => event.stopPropagation()}
          onClick={(event) => event.stopPropagation()}
        >
          {ASSET_SAVE_CATEGORY_OPTIONS.map((item) => (
            <button
              key={item.value}
              type="button"
              className="flex h-7 w-full items-center rounded-lg px-2 text-left transition-colors hover:bg-white/[0.07] hover:text-white"
              onClick={() => void handleSaveContextNodeAsAsset(item.value)}
            >
              {item.label}
            </button>
          ))}
        </div>
      ) : null}

      {assetSaveNotice ? (
        <div className="pointer-events-none absolute bottom-16 left-1/2 z-[60] flex -translate-x-1/2 items-center gap-1.5 rounded-full border border-emerald-400/25 bg-emerald-500/12 px-3 py-1.5 text-[12px] font-medium text-emerald-100 shadow-[0_14px_40px_rgba(0,0,0,0.42)] backdrop-blur-xl">
          <Check className="h-3.5 w-3.5" />
          {assetSaveNotice}
        </div>
      ) : null}

      {canvasActionDialog?.type === 'delete' ? (
        <div
          className="pointer-events-auto fixed inset-0 z-[90] flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) {
              setCanvasActionDialog(null);
            }
          }}
        >
          <div className="w-80 rounded-2xl border border-white/10 bg-[#14151a]/96 p-4 text-white/82 shadow-[0_24px_80px_rgba(0,0,0,0.62)] backdrop-blur-2xl">
            <div className="mb-3 text-sm font-semibold text-white/90">
              删除画布
            </div>
            <div className="text-xs leading-5 text-white/55">
              确定删除「{canvasActionDialog.name}」吗？此操作不可恢复。
            </div>
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                className="rounded-lg px-3 py-1.5 text-xs text-white/50 transition-colors hover:bg-white/[0.06] hover:text-white"
                onClick={() => setCanvasActionDialog(null)}
              >
                取消
              </button>
              <button
                type="button"
                className="rounded-lg bg-red-400/14 px-3 py-1.5 text-xs font-medium text-red-100 transition-colors hover:bg-red-400/20"
                onClick={confirmCanvasActionDialog}
              >
                确定
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {activeAssetPage ? (
        <AssetPageModal
          page={activeAssetPage}
          wholeProject={wholeProject}
          onScopeChange={setWholeProject}
          onLocate={(item) => {
            if (!item.sourceCanvasId || !item.sourceNodeId) return;
            setActiveAssetPage(null);
            setLocateTarget(item);
            if (activeCanvasId !== item.sourceCanvasId) openProjectCanvas(item.sourceCanvasId);
          }}
          fileFilter={fileManagerFilter}
          onFileFilterChange={setFileManagerFilter}
          fileItems={visibleFileManagerItems}
          assetFilter={assetLibraryFilter}
          onAssetFilterChange={setAssetLibraryFilter}
          assetItems={visibleAssetLibraryItems}
          onClose={() => {
            agentAssetSelectionRef.current = null;
            setActiveAssetPage(null);
            setAssetPagePurpose('canvas');
          }}
          purpose={assetPagePurpose}
          onAddAsset={handleAddManagedAssetToActiveTarget}
          onRevealFile={handleRevealManagedMediaFile}
          onPersistLocal={handlePersistManagedMediaFile}
          onDeleteFile={handleRemoveMedia}
          onMoveAssetToCategory={handleMoveAssetToCategory}
        />
      ) : null}

      <DirectorDeskModal
        open={showDirectorDesk}
        instanceId={activeDirectorDeskInstanceId}
        panorama={activeDirectorDeskPanorama}
        onClose={() => setShowDirectorDesk(false)}
      />

      <NodeToolDialog />

      <ImageViewerModal
        open={imageViewer.isOpen}
        imageUrl={imageViewer.currentImageUrl || ''}
        imageList={imageViewer.imageList}
        currentIndex={imageViewer.currentIndex}
        onClose={closeImageViewer}
        onNavigate={navigateImageViewer}
      />
      <PanoramaViewerModal
        open={panoramaViewer.isOpen}
        imageUrl={panoramaViewer.currentImageUrl || ''}
        imageList={panoramaViewer.imageList}
        currentIndex={panoramaViewer.currentIndex}
        onClose={closePanoramaViewer}
        onNavigate={navigatePanoramaViewer}
      />
    </div>
  );
}
