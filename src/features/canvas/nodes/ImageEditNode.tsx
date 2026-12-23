import {
  type ChangeEvent,
  type KeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
  type WheelEvent as ReactWheelEvent,
  memo,
  useMemo,
  useState,
  useCallback,
  useEffect,
  useRef,
} from 'react';
import { createPortal } from 'react-dom';
import { Handle, Position, useReactFlow, useUpdateNodeInternals, useViewport, type NodeProps } from '@xyflow/react';
import { ArrowUp, Camera, ChevronDown, Expand, Fullscreen, Grid3X3, Image as ImageIcon, LayoutGrid, Minimize2, Plus, RotateCcw, Sparkles, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { RetrieveImageButton } from './RetrieveImageButton';
import { normalizeImageQuality, resetImageSelection } from '../models/imageQuality';
import { isTauri } from '@tauri-apps/api/core';

import {
  AUTO_REQUEST_ASPECT_RATIO,
  CANVAS_NODE_TYPES,
  isExportImageNode,
  isImageEditNode,
  isUploadNode,
  type CanvasNode,
  type CanvasImageResultItem,
  type ImageEditNodeData,
  type ImageSize,
} from '@/features/canvas/domain/canvasNodes';
import { resolveNodeDisplayName } from '@/features/canvas/domain/nodeDisplay';
import { NodeHeader, NODE_HEADER_FLOATING_POSITION_CLASS } from '@/features/canvas/ui/NodeHeader';
import { NodeResizeHandle } from '@/features/canvas/ui/NodeResizeHandle';
import { NodeStatusBadge } from '@/features/canvas/ui/NodeStatusBadge';
import {
  canvasAiGateway,
  canvasNodeFactory,
} from '@/features/canvas/application/canvasServices';
import { resolveErrorContent, showErrorDialog } from '@/features/canvas/application/errorDialog';
import {
  detectAspectRatio,
  parseAspectRatio,
  prepareNodeImageFromFile,
  prepareNodeImage,
  resolveCanvasLodImageDisplayUrl,
  resolveOriginalFirstImageDisplayUrl,
  resolveImageDisplayUrl,
  resolvePreviewFirstImageDisplayUrl,
} from '@/features/canvas/application/imageData';
import { resolveImageEditCardSize } from '@/features/canvas/application/imageNodeSizing';
import {
  appendDramaWorkflowStyle,
  expandDramaWorkflowStyleTags,
  isDramaWorkflowStyleEnabled,
  prependDramaWorkflowStyle,
  shouldAppendDramaWorkflowStyle,
} from '@/features/canvas/application/workflowStyle';
import { PANORAMA_PROMPT_TAG, LINE_ART_DISPLAY_NAME, type ImageActionPreset } from '@/features/canvas/application/quickImagePresetNode';
import {
  buildGenerationErrorReport,
  CURRENT_RUNTIME_SESSION_ID,
  createReferenceImagePlaceholders,
  getRuntimeDiagnostics,
  type GenerationDebugContext,
} from '@/features/canvas/application/generationErrorReport';
import { startImageGeneration, finishImageGeneration } from '@/features/canvas/application/imageGenerationState';
import { beginSubmission, submitBatch } from '@/features/canvas/application/generationSubmission';
import {
  insertReferenceToken,
  removeTextRange,
  type TextRange,
} from '@/features/canvas/application/referenceTokenEditing';
import {
  collectRoleVoiceSources,
  roleVoiceMentionName,
} from '@/features/canvas/application/roleVoiceBinding';
import {
  DEFAULT_IMAGE_MODEL_ID,
  buildProviderRuntimeExtraParams,
  getImageModel,
  getModelProvider,
  listImageModels,
  resolveImageModelResolution,
  resolveImageModelResolutions,
} from '@/features/canvas/models';
import {
  NODE_CONTROL_CHIP_CLASS,
  NODE_CONTROL_GENERATE_BUTTON_CLASS,
  NODE_CONTROL_GENERATE_ICON_CLASS,
  NODE_CONTROL_MODEL_CHIP_CLASS,
  NODE_CONTROL_PARAMS_CHIP_CLASS,
} from '@/features/canvas/ui/nodeControlStyles';
import { ModelParamsControls } from '@/features/canvas/ui/ModelParamsControls';
import { CanvasNodeImage } from '@/features/canvas/ui/CanvasNodeImage';
import { ImageActionToolbar } from '../ui/imageActions/ImageActionToolbar';
import { useImagePresetOverrides } from '../ui/useImagePresetOverrides';
import { ensureRoleThreeViewTag, makeRoleVariantId } from '../application/imageRoleVariants';
import { NodePriceBadge } from '@/features/canvas/ui/NodePriceBadge';
import { useModelPriceLabel } from '@/features/canvas/pricing/useModelPriceLabel';
import {
  clampPanoramaValue,
  renderPanorama,
} from '@/features/canvas/ui/PanoramaViewerModal';
import { UiButton } from '@/components/ui';
import { loadImageSourceAsDataUrl } from '@/commands/image';
import { useCanvasStore } from '@/stores/canvasStore';
import { useSettingsStore } from '@/stores/settingsStore';
import {
  expandImagePromptPresetTags,
  formatImagePromptPresetTag,
} from '@/features/canvas/imagePromptPresets';

type ImageEditNodeProps = NodeProps & {
  id: string;
  data: ImageEditNodeData;
  selected?: boolean;
};

interface AspectRatioChoice {
  value: string;
  label: string;
}

interface PickerAnchor {
  left: number;
  top: number;
}

type ReferenceHoverPreview = {
  key: string;
  src: string;
  label: string;
  left: number;
  top: number;
  placement: 'above' | 'below';
};

function normalizeImageResultItemsFromNodeData(data: ImageEditNodeData): CanvasImageResultItem[] {
  const rawItems = Array.isArray(data.images) ? data.images : [];
  const items: CanvasImageResultItem[] = [];
  const rawItemUrls = new Set<string>();
  for (const rawItem of rawItems) {
    const imageUrl = typeof rawItem?.imageUrl === 'string' ? rawItem.imageUrl.trim() : '';
    if (!imageUrl) {
      continue;
    }
    rawItemUrls.add(imageUrl);
    const previewImageUrl =
      typeof rawItem.previewImageUrl === 'string' && rawItem.previewImageUrl.trim()
        ? rawItem.previewImageUrl.trim()
        : null;
    items.push({
      imageUrl,
      previewImageUrl,
      sourceUrl:
        typeof rawItem.sourceUrl === 'string' && rawItem.sourceUrl.trim()
          ? rawItem.sourceUrl.trim()
          : imageUrl,
      thumbUrl:
        typeof rawItem.thumbUrl === 'string' && rawItem.thumbUrl.trim()
          ? rawItem.thumbUrl.trim()
          : previewImageUrl ?? imageUrl,
      localPath:
        typeof rawItem.localPath === 'string' && rawItem.localPath.trim()
          ? rawItem.localPath.trim()
          : null,
    });
  }
  const fallbackImageUrl = typeof data.imageUrl === 'string' ? data.imageUrl.trim() : '';
  if (fallbackImageUrl && !rawItemUrls.has(fallbackImageUrl)) {
    const previewImageUrl =
      typeof data.previewImageUrl === 'string' && data.previewImageUrl.trim()
        ? data.previewImageUrl.trim()
        : null;
    items.unshift({
      imageUrl: fallbackImageUrl,
      previewImageUrl,
      sourceUrl: fallbackImageUrl,
      thumbUrl: previewImageUrl ?? fallbackImageUrl,
      localPath: fallbackImageUrl,
    });
  }
  return items;
}

const MULTI_RESULT_MAX_VISIBLE_ITEMS = 12;
const MULTI_RESULT_MAX_BACKPLATES = MULTI_RESULT_MAX_VISIBLE_ITEMS - 1;
const MULTI_RESULT_EXPANDED_NODE_ROW = 2;
const MULTI_RESULT_EXPANDED_GAP = 15;
const RESULT_IMAGE_DRAG_OUT_THRESHOLD_PX = 6;

type MultiResultStackItem = CanvasImageResultItem & {
  imageIndex: number;
};

type MultiResultGridSlot = {
  r: number;
  c: number;
};

type MultiResultExpandedSlot = {
  order: number;
  top: number;
  left: number;
};

type ResultImageDragState = {
  imageIndex: number;
  startX: number;
  startY: number;
  pointerId: number;
  targetEl: HTMLElement;
  sourceEl: HTMLElement;
  dragging: boolean;
  ghostEl: HTMLDivElement | null;
};

const FOUR_IMAGE_GRID_SLOT_ORDER: readonly MultiResultGridSlot[] = Object.freeze([
  Object.freeze({ r: 1, c: 1 }),
  Object.freeze({ r: 0, c: 0 }),
  Object.freeze({ r: 0, c: 1 }),
]);

const EXPANDED_GRID_SLOT_ORDER: readonly MultiResultGridSlot[] = Object.freeze([
  Object.freeze({ r: 2, c: 1 }),
  Object.freeze({ r: 2, c: 2 }),
  Object.freeze({ r: 1, c: 0 }),
  Object.freeze({ r: 1, c: 1 }),
  Object.freeze({ r: 1, c: 2 }),
  Object.freeze({ r: 0, c: 0 }),
  Object.freeze({ r: 0, c: 1 }),
  Object.freeze({ r: 0, c: 2 }),
  Object.freeze({ r: 2, c: 3 }),
  Object.freeze({ r: 1, c: 3 }),
  Object.freeze({ r: 0, c: 3 }),
]);

function toFiniteImageCount(value: unknown): number {
  const count = Number(value);
  if (!Number.isFinite(count) || count <= 0) {
    return 0;
  }
  return Math.floor(count);
}

function normalizeMultiResultMainIndex(index: unknown, imageCount: number): number {
  const rawIndex = Number(index);
  if (Number.isFinite(rawIndex) && rawIndex >= 0 && rawIndex < imageCount) {
    return Math.floor(rawIndex);
  }
  return 0;
}

function buildMultiResultCollapsedFrame(stackIndex = 1) {
  const count = Math.min(
    MULTI_RESULT_MAX_BACKPLATES,
    Math.max(1, Math.floor(Number(stackIndex) || 1))
  );
  const i = count - 1;
  return {
    x: Math.min(10 + i * 7, 66),
    y: Math.min(i * 3, 24),
    rotate: Math.min(4 + i * 2.2, 18),
    scale: Math.max(0.99 - i * 0.016, 0.86),
    opacity: Math.max(0.86 - i * 0.07, 0.28),
  };
}

function buildMultiResultBackplateItems(
  items: CanvasImageResultItem[],
  mainIndex: number
): MultiResultStackItem[] {
  const imageCount = toFiniteImageCount(items.length);
  if (imageCount <= 1) {
    return [];
  }
  const normalizedMainIndex = normalizeMultiResultMainIndex(mainIndex, imageCount);
  const backplates: MultiResultStackItem[] = [];
  for (let imageIndex = 0; imageIndex < imageCount; imageIndex += 1) {
    if (imageIndex === normalizedMainIndex) {
      continue;
    }
    const item = items[imageIndex];
    if (!item) {
      continue;
    }
    backplates.push({ ...item, imageIndex });
    if (backplates.length >= MULTI_RESULT_MAX_BACKPLATES) {
      break;
    }
  }
  return backplates;
}

function buildMultiResultExpandedSlotMap({
  imageCount,
  mainIndex,
  previewWidth,
  previewHeight,
  gap,
}: {
  imageCount: number;
  mainIndex: number;
  previewWidth: number;
  previewHeight: number;
  gap: number;
}): Map<number, MultiResultExpandedSlot> {
  const count = toFiniteImageCount(imageCount);
  const normalizedMainIndex = normalizeMultiResultMainIndex(mainIndex, count);
  const slots = new Map<number, MultiResultExpandedSlot>();
  if (count <= 1) {
    return slots;
  }

  const resolvedWidth = Math.max(1, Number(previewWidth) || 1);
  const resolvedHeight = Math.max(1, Number(previewHeight) || 1);
  const resolvedGap = Math.max(0, Number(gap) || 0);
  const slotOrder = count === 4 ? FOUR_IMAGE_GRID_SLOT_ORDER : EXPANDED_GRID_SLOT_ORDER;
  const nodeRow = count === 4 ? 1 : MULTI_RESULT_EXPANDED_NODE_ROW;
  let order = 0;
  for (let imageIndex = 0; imageIndex < count; imageIndex += 1) {
    if (imageIndex === normalizedMainIndex) {
      continue;
    }
    const slot = slotOrder[order];
    if (!slot) {
      break;
    }
    slots.set(imageIndex, {
      order,
      top: (slot.r - nodeRow) * (resolvedHeight + resolvedGap),
      left: slot.c * (resolvedWidth + resolvedGap),
    });
    order += 1;
  }
  return slots;
}

function createResultImageDragGhost({
  sourceEl,
  fallbackSrc,
  width,
  height,
}: {
  sourceEl: HTMLElement;
  fallbackSrc: string;
  width: number;
  height: number;
}): HTMLDivElement {
  const ghostEl = document.createElement('div');
  ghostEl.className = 'v2-ghost-image result-image-drag-ghost';
  Object.assign(ghostEl.style, {
    position: 'fixed',
    left: '0',
    top: '0',
    width: `${Math.max(1, Math.round(width) || 120)}px`,
    height: `${Math.max(1, Math.round(height) || 120)}px`,
    opacity: '0.92',
    pointerEvents: 'none',
    zIndex: '10000',
    borderRadius: '8px',
    overflow: 'hidden',
    background: '#14151a',
    boxShadow: '0 0 0 2px rgba(255,255,255,0.8), 0 0 30px rgba(255,255,255,0.4), 0 12px 40px rgba(0,0,0,0.6)',
    willChange: 'transform,opacity',
    transition: 'opacity 0.16s cubic-bezier(0.4, 0, 0.2, 1)',
  });

  const img = document.createElement('img');
  const sourceImg = sourceEl instanceof HTMLImageElement
    ? sourceEl
    : sourceEl.querySelector('img');
  const source = sourceImg?.currentSrc || sourceImg?.src || fallbackSrc;
  if (source) {
    img.src = source;
  }
  Object.assign(img.style, {
    width: '100%',
    height: '100%',
    objectFit: 'cover',
    display: 'block',
    pointerEvents: 'none',
  });
  ghostEl.appendChild(img);
  return ghostEl;
}

function removeResultImageDragGhost(ghostEl: HTMLDivElement | null): void {
  if (!ghostEl) {
    return;
  }
  ghostEl.style.opacity = '0';
  window.setTimeout(() => ghostEl.remove(), 160);
}

const IMAGE_EDIT_NODE_MIN_WIDTH = 96;
const IMAGE_EDIT_NODE_MIN_HEIGHT = 96;
const IMAGE_EDIT_NODE_MAX_WIDTH = 960;
const IMAGE_EDIT_NODE_MAX_HEIGHT = 960;
const PANORAMA_PROMPT =
  '生成 720° 全景图 / 360-degree equirectangular spherical panorama，2:1 横版比例，可用于 VR panorama environment，画面边缘自然衔接，空间连续完整，无文字，无水印。';
const PANORAMA_CARD_MIN_FOV = 35;
const PANORAMA_CARD_MAX_FOV = 105;

function expandPanoramaPromptTag(prompt: string): string {
  return prompt.includes(PANORAMA_PROMPT_TAG)
    ? prompt.split(PANORAMA_PROMPT_TAG).join(PANORAMA_PROMPT).trim()
    : prompt;
}

function compactPanoramaPrompt(prompt: string): string {
  return prompt.includes(PANORAMA_PROMPT)
    ? prompt.split(PANORAMA_PROMPT).join(PANORAMA_PROMPT_TAG).trim()
    : prompt;
}
const PICKER_FALLBACK_ANCHOR: PickerAnchor = { left: 8, top: 8 };
const PICKER_X_OFFSET_PX = 6;
const PICKER_Y_OFFSET_PX = 22;
const STORYBOARD_BOARD_TAG = formatImagePromptPresetTag('故事板分镜');

function compactStoryboardBoardVisiblePrompt(prompt: string): string {
  if (!prompt.includes(STORYBOARD_BOARD_TAG)) {
    return prompt;
  }
  const lines = prompt.split(/\r?\n/);
  const firstTagLine = lines.find((line) => line.includes(STORYBOARD_BOARD_TAG)) ?? prompt;
  const tags = firstTagLine.match(/\u3010[^\u3011]+\u3011/g);
  const tagLine = (tags?.join(' ') ?? STORYBOARD_BOARD_TAG).trim();
  const contentLines: string[] = [];
  let skipVideoReference = false;

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.includes(STORYBOARD_BOARD_TAG)) {
      continue;
    }
    if (line === '??? Scene ???' || line === '????????') {
      skipVideoReference = false;
      continue;
    }
    if (/^\u6807\u9898[:\uFF1A]/u.test(line) || /^\u65F6\u957F[:\uFF1A]/u.test(line)) {
      continue;
    }
    if (/^\u89C6\u9891\u63D0\u793A\u8BCD\u53C2\u8003[:\uFF1A]/u.test(line)) {
      skipVideoReference = true;
      continue;
    }
    if (skipVideoReference) {
      continue;
    }
    contentLines.push(rawLine);
  }

  return [tagLine, contentLines.join('\n').trim()].filter(Boolean).join('\n\n').trim();
}

function getTextareaCaretOffset(
  textarea: HTMLTextAreaElement,
  caretIndex: number
): DOMRect | null {
  const mirror = document.createElement('div');
  const computed = window.getComputedStyle(textarea);
  const textareaRect = textarea.getBoundingClientRect();
  const mirrorStyle = mirror.style;

  mirrorStyle.position = 'absolute';
  mirrorStyle.visibility = 'hidden';
  mirrorStyle.pointerEvents = 'none';
  mirrorStyle.left = `${textareaRect.left}px`;
  mirrorStyle.top = `${textareaRect.top}px`;
  mirrorStyle.whiteSpace = 'pre-wrap';
  mirrorStyle.overflowWrap = 'break-word';
  mirrorStyle.wordBreak = 'break-word';
  mirrorStyle.boxSizing = computed.boxSizing;
  mirrorStyle.width = `${textarea.clientWidth}px`;
  mirrorStyle.minHeight = `${textarea.clientHeight}px`;
  mirrorStyle.font = computed.font;
  mirrorStyle.lineHeight = computed.lineHeight;
  mirrorStyle.letterSpacing = computed.letterSpacing;
  mirrorStyle.padding = computed.padding;
  mirrorStyle.border = computed.border;
  mirrorStyle.textTransform = computed.textTransform;
  mirrorStyle.textIndent = computed.textIndent;

  mirror.textContent = textarea.value.slice(0, caretIndex);
  mirror.scrollTop = textarea.scrollTop;
  mirror.scrollLeft = textarea.scrollLeft;

  const marker = document.createElement('span');
  marker.textContent = textarea.value.slice(caretIndex, caretIndex + 1) || ' ';
  mirror.appendChild(marker);

  document.body.appendChild(mirror);

  const rect = marker.getBoundingClientRect();
  const result = rect.width || rect.height
    ? new DOMRect(
      rect.left - textarea.scrollLeft,
      rect.top - textarea.scrollTop,
      rect.width,
      rect.height
    )
    : null;

  document.body.removeChild(mirror);

  return result;
}

function resolvePickerAnchor(
  container: HTMLElement | null,
  textarea: HTMLTextAreaElement,
  caretIndex: number
): PickerAnchor {
  if (!container) {
    return PICKER_FALLBACK_ANCHOR;
  }

  const containerRect = container.getBoundingClientRect();
  const caretRect = getTextareaCaretOffset(textarea, caretIndex);
  if (!caretRect) {
    return PICKER_FALLBACK_ANCHOR;
  }

  return {
    left: Math.max(0, caretRect.left - containerRect.left + PICKER_X_OFFSET_PX),
    top: Math.max(0, caretRect.top - containerRect.top + PICKER_Y_OFFSET_PX),
  };
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function uniqueStrings(values: string[]): string[] {
  return Array.from(new Set(values.map((value) => value.trim()).filter(Boolean)));
}

function resolvePlayableAudioSource(source: string): string {
  const playableSource = resolveImageDisplayUrl(source.trim());
  if (typeof window === 'undefined') {
    return playableSource;
  }
  return new URL(playableSource, window.location.href).href;
}

function findImageReferenceTokenRanges(text: string, referenceLabels: string[]): TextRange[] {
  const labels = uniqueStrings(referenceLabels).sort((left, right) => right.length - left.length);
  if (labels.length === 0) {
    return [];
  }

  const tokenPattern = new RegExp(`@(?:${labels.map(escapeRegExp).join('|')})`, 'gu');
  const ranges: TextRange[] = [];
  let match: RegExpExecArray | null;
  while ((match = tokenPattern.exec(text)) !== null) {
    ranges.push({
      start: match.index,
      end: match.index + match[0].length,
    });
  }
  return ranges;
}

function findImageReferenceTokenRangeAtPoint(
  textarea: HTMLTextAreaElement,
  text: string,
  referenceLabels: string[],
  clientX: number,
  clientY: number
): { range: TextRange; label: string } | null {
  const labels = uniqueStrings(referenceLabels).sort((left, right) => right.length - left.length);
  const ranges = findImageReferenceTokenRanges(text, labels);
  if (ranges.length === 0) {
    return null;
  }

  const textareaRect = textarea.getBoundingClientRect();
  const computed = window.getComputedStyle(textarea);
  const mirror = document.createElement('div');
  const mirrorStyle = mirror.style;

  mirrorStyle.position = 'fixed';
  mirrorStyle.left = `${textareaRect.left - textarea.scrollLeft}px`;
  mirrorStyle.top = `${textareaRect.top - textarea.scrollTop}px`;
  mirrorStyle.width = `${textarea.clientWidth}px`;
  mirrorStyle.minHeight = `${textarea.scrollHeight}px`;
  mirrorStyle.opacity = '0';
  mirrorStyle.pointerEvents = 'none';
  mirrorStyle.zIndex = '-1';
  mirrorStyle.whiteSpace = 'pre-wrap';
  mirrorStyle.overflowWrap = 'break-word';
  mirrorStyle.wordBreak = 'break-word';
  mirrorStyle.boxSizing = computed.boxSizing;
  mirrorStyle.font = computed.font;
  mirrorStyle.lineHeight = computed.lineHeight;
  mirrorStyle.letterSpacing = computed.letterSpacing;
  mirrorStyle.padding = computed.padding;
  mirrorStyle.border = computed.border;
  mirrorStyle.textTransform = computed.textTransform;
  mirrorStyle.textIndent = computed.textIndent;

  let lastIndex = 0;
  ranges.forEach((range, index) => {
    if (range.start > lastIndex) {
      mirror.append(document.createTextNode(text.slice(lastIndex, range.start)));
    }
    const token = document.createElement('span');
    token.dataset.rangeIndex = String(index);
    token.textContent = text.slice(range.start, range.end);
    mirror.appendChild(token);
    lastIndex = range.end;
  });
  if (lastIndex < text.length) {
    mirror.append(document.createTextNode(text.slice(lastIndex)));
  }

  document.body.appendChild(mirror);
  let result: { range: TextRange; label: string } | null = null;
  const elements = Array.from(mirror.querySelectorAll<HTMLSpanElement>('span[data-range-index]'));
  for (const element of elements) {
    const rects = Array.from(element.getClientRects());
    if (!rects.some((rect) => clientX >= rect.left && clientX <= rect.right && clientY >= rect.top && clientY <= rect.bottom)) {
      continue;
    }
    const rangeIndex = Number(element.dataset.rangeIndex);
    const range = ranges[rangeIndex];
    if (range) {
      const tokenText = text.slice(range.start, range.end);
      result = {
        range,
        label: tokenText.startsWith('@') ? tokenText.slice(1) : tokenText,
      };
    }
    break;
  }
  document.body.removeChild(mirror);
  return result;
}

function resolveImageReferenceAwareDeleteRange(
  text: string,
  selectionStart: number,
  selectionEnd: number,
  direction: 'backward' | 'forward',
  referenceLabels: string[]
): TextRange | null {
  const safeStart = Math.max(0, Math.min(selectionStart, text.length));
  const safeEnd = Math.max(0, Math.min(selectionEnd, text.length));
  const selectionMin = Math.min(safeStart, safeEnd);
  const selectionMax = Math.max(safeStart, safeEnd);
  const tokenRanges = findImageReferenceTokenRanges(text, referenceLabels).map((range) => ({
    start: range.start,
    end: range.end,
    blockStart: range.start > 0 && text[range.start - 1] === ' ' ? range.start - 1 : range.start,
    blockEnd: range.end < text.length && text[range.end] === ' ' ? range.end + 1 : range.end,
  }));

  if (selectionMin !== selectionMax) {
    let expandedStart = selectionMin;
    let expandedEnd = selectionMax;
    let touchedToken = false;
    for (const tokenRange of tokenRanges) {
      if (tokenRange.blockEnd <= expandedStart || tokenRange.blockStart >= expandedEnd) {
        continue;
      }
      touchedToken = true;
      expandedStart = Math.min(expandedStart, tokenRange.blockStart);
      expandedEnd = Math.max(expandedEnd, tokenRange.blockEnd);
    }
    return touchedToken ? { start: expandedStart, end: expandedEnd } : null;
  }

  const point = direction === 'backward'
    ? Math.max(0, selectionMin - 1)
    : selectionMin;
  for (const tokenRange of tokenRanges) {
    if (point >= tokenRange.blockStart && point < tokenRange.blockEnd) {
      return {
        start: tokenRange.blockStart,
        end: tokenRange.blockEnd,
      };
    }
  }
  return null;
}

function renderPromptWithHighlights(
  prompt: string,
  referenceLabels: string[],
  voiceReferenceLabels: Set<string> = new Set()
): ReactNode {
  if (!prompt) {
    return ' ';
  }

  const segments: ReactNode[] = [];
  let lastIndex = 0;
  const presetTagTokens = Array.from(prompt.matchAll(/\u3010[^\u3011]+\u3011/gu)).map((match) => ({
    start: match.index ?? 0,
    token: match[0],
    kind: 'preset' as const,
  }));
  const referenceTokens = findImageReferenceTokenRanges(prompt, referenceLabels).map((token) => ({
    start: token.start,
    token: prompt.slice(token.start, token.end),
    kind: 'reference' as const,
  }));
  const highlightTokens = [...referenceTokens, ...presetTagTokens].sort((a, b) => a.start - b.start);
  for (const token of highlightTokens) {
    const matchStart = token.start;
    const matchText = token.token;

    if (matchStart > lastIndex) {
      segments.push(
        <span key={`plain-${lastIndex}`}>{prompt.slice(lastIndex, matchStart)}</span>
      );
    }

    segments.push(
      <span
        key={`ref-${matchStart}`}
        className={`relative z-0 ${voiceReferenceLabels.has(matchText.startsWith('@') ? matchText.slice(1) : matchText)
          ? 'text-[#60a5fa] underline decoration-[#60a5fa]/50 underline-offset-2'
          : 'text-[#3b82f6]'}`}
      >
        {matchText}
      </span>
    );

    lastIndex = matchStart + matchText.length;
  }

  if (lastIndex < prompt.length) {
    segments.push(<span key={`plain-${lastIndex}`}>{prompt.slice(lastIndex)}</span>);
  }

  return segments;
}

function pickClosestAspectRatio(
  targetRatio: number,
  supportedAspectRatios: string[]
): string {
  const supported = supportedAspectRatios.length > 0 ? supportedAspectRatios : ['1:1'];
  let bestValue = supported[0];
  let bestDistance = Number.POSITIVE_INFINITY;

  for (const aspectRatio of supported) {
    const ratio = parseAspectRatio(aspectRatio);
    const distance = Math.abs(Math.log(ratio / targetRatio));
    if (distance < bestDistance) {
      bestDistance = distance;
      bestValue = aspectRatio;
    }
  }

  return bestValue;
}

function buildAiResultNodeTitle(prompt: string, fallbackTitle: string): string {
  const normalizedPrompt = prompt.trim();
  if (!normalizedPrompt) {
    return fallbackTitle;
  }

  return normalizedPrompt;
}

function uniqueImageUrls(images: string[]): string[] {
  return Array.from(new Set(images.map((item) => item.trim()).filter(Boolean)));
}

function resolveReferenceAssetLabel(node: CanvasNode | undefined, fallback: string): string {
  if (!node) {
    return fallback;
  }
  const data = node.data as Record<string, unknown>;
  const displayName = typeof data.displayName === 'string' ? data.displayName.trim() : '';
  const sourceFileName = typeof data.sourceFileName === 'string' ? data.sourceFileName.trim() : '';
  const label = displayName || sourceFileName || fallback;
  return label.replace(/\.[a-z0-9]+$/iu, '').trim() || fallback;
}

function collectInputImageItems(
  nodeId: string,
  nodes: CanvasNode[],
  edges: Array<{ id?: string; source: string; target: string }>
): Array<{ imageUrl: string; previewImageUrl: string | null; label: string; edgeId: string | null }> {
  const nodeById = new Map(nodes.map((node) => [node.id, node]));
  const seen = new Set<string>();
  const items: Array<{ imageUrl: string; previewImageUrl: string | null; label: string; edgeId: string | null }> = [];

  edges
    .filter((edge) => edge.target === nodeId)
    .forEach((edge) => {
      const sourceNode = nodeById.get(edge.source);
      if (!sourceNode || !(isUploadNode(sourceNode) || isImageEditNode(sourceNode) || isExportImageNode(sourceNode))) {
        return;
      }
      const imageUrl = sourceNode.data.imageUrl || sourceNode.data.previewImageUrl;
      if (!imageUrl || seen.has(imageUrl)) {
        return;
      }
      seen.add(imageUrl);
      items.push({
        imageUrl,
        previewImageUrl: sourceNode.data.previewImageUrl || null,
        label: resolveReferenceAssetLabel(sourceNode, `图 ${items.length + 1}`),
        edgeId: edge.id ?? null,
      });
    });

  return items;
}

function buildIncomingImageSignature(
  nodeId: string,
  nodes: CanvasNode[],
  edges: Array<{ source: string; target: string }>
): string {
  const nodeById = new Map(nodes.map((node) => [node.id, node]));
  return edges
    .filter((edge) => edge.target === nodeId)
    .map((edge) => {
      const sourceNode = nodeById.get(edge.source);
      if (!sourceNode || !(isUploadNode(sourceNode) || isImageEditNode(sourceNode) || isExportImageNode(sourceNode))) {
        return null;
      }
      const data = sourceNode.data as Record<string, unknown>;
      return [
        sourceNode.id,
        typeof data.imageUrl === 'string' ? data.imageUrl : '',
        typeof data.previewImageUrl === 'string' ? data.previewImageUrl : '',
        typeof data.displayName === 'string' ? data.displayName : '',
        typeof data.sourceFileName === 'string' ? data.sourceFileName : '',
      ].join('\u001f');
    })
    .filter((value): value is string => Boolean(value))
    .join('\u001e');
}

function buildImageNodeOrderSignature(nodes: CanvasNode[]): string {
  return nodes
    .filter((node) => node.type === CANVAS_NODE_TYPES.imageEdit)
    .map((node) => node.id)
    .join('\u001e');
}
function isGenericImageTitle(title: string): boolean {
  const normalized = title.trim().replace(/\s+/g, '');
  return !normalized || normalized === '图像' || normalized === '图片' || normalized === 'AI图片' || normalized.toLowerCase() === 'image';
}

export const ImageEditNode = memo(({ id, data, selected, width, height }: ImageEditNodeProps) => {
  const { t } = useTranslation();
  const updateNodeInternals = useUpdateNodeInternals();
  const reactFlowInstance = useReactFlow();
  const { zoom } = useViewport();
  const [, setError] = useState<string | null>(null);

  const rootRef = useRef<HTMLDivElement>(null);
  const editorRef = useRef<HTMLDivElement>(null);
  const promptRef = useRef<HTMLTextAreaElement>(null);
  const promptAreaRef = useRef<HTMLDivElement>(null);
  const promptHighlightRef = useRef<HTMLDivElement>(null);
  const referenceInputRef = useRef<HTMLInputElement>(null);
  const panoramaCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const panoramaImageRef = useRef<HTMLImageElement | null>(null);
  const panoramaContainerRef = useRef<HTMLDivElement | null>(null);
  const panoramaDragRef = useRef<{ x: number; y: number; yaw: number; pitch: number } | null>(null);
  const redrawPanoramaCardRef = useRef<(() => void) | null>(null);
  const panoramaHoverHideTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const voicePreviewCacheRef = useRef<Map<string, HTMLAudioElement>>(new Map());
  const activeVoicePreviewAudioRef = useRef<HTMLAudioElement | null>(null);
  const activePromptVoicePreviewLabelRef = useRef<string | null>(null);
  const resultImageDragStateRef = useRef<ResultImageDragState | null>(null);
  const suppressNextResultImageClickRef = useRef(false);
  const [promptDraft, setPromptDraft] = useState(() => data.prompt ?? '');
  const promptDraftRef = useRef(promptDraft);
  const generationSubmitInFlightRef = useRef(false);
  const [showImagePicker, setShowImagePicker] = useState(false);
  const [pickerCursor, setPickerCursor] = useState<number | null>(null);
  const [pickerActiveIndex, setPickerActiveIndex] = useState(0);
  const [pickerAnchor, setPickerAnchor] = useState<PickerAnchor>(PICKER_FALLBACK_ANCHOR);
  const [isImageHovered, setIsImageHovered] = useState(false);
  const [isPanoramaMenuHovered, setIsPanoramaMenuHovered] = useState(false);
  const [showImageVersionMenu, setShowImageVersionMenu] = useState(false);
  const [showBatchSizeMenu, setShowBatchSizeMenu] = useState(false);
  const [isEditorOpen, setIsEditorOpen] = useState(false);
  const [isEditorExpanded, setIsEditorExpanded] = useState(false);
  const [isTitleEditing, setIsTitleEditing] = useState(false);
  const [referenceHoverPreview, setReferenceHoverPreview] = useState<ReferenceHoverPreview | null>(null);
  const [panoramaYaw, setPanoramaYaw] = useState(0);
  const [panoramaPitch, setPanoramaPitch] = useState(0);
  const [panoramaFov, setPanoramaFov] = useState(76);
  const [showPanoramaGrid, setShowPanoramaGrid] = useState(false);

  useEffect(() => {
    return () => {
      if (panoramaHoverHideTimerRef.current) {
        clearTimeout(panoramaHoverHideTimerRef.current);
        panoramaHoverHideTimerRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    if (!data.isGenerating) {
      generationSubmitInFlightRef.current = false;
    }
  }, [data.isGenerating]);

  const incomingImageSignature = useCanvasStore((state) =>
    buildIncomingImageSignature(id, state.nodes, state.edges)
  );
  const imageNodeOrderSignature = useCanvasStore((state) => buildImageNodeOrderSignature(state.nodes));
  const setSelectedNode = useCanvasStore((state) => state.setSelectedNode);
  const addDerivedExportNode = useCanvasStore((state) => state.addDerivedExportNode);
  const addEdge = useCanvasStore((state) => state.addEdge);
  const updateNodePosition = useCanvasStore((state) => state.updateNodePosition);
  const updateNodeData = useCanvasStore((state) => state.updateNodeData);
  const setCanvasData = useCanvasStore((state) => state.setCanvasData);
  const deleteEdge = useCanvasStore((state) => state.deleteEdge);
  const apiKeys = useSettingsStore((state) => state.apiKeys);
  const customApiProviders = useSettingsStore((state) => state.customApiProviders);
  const providerEnabled = useSettingsStore((state) => state.providerEnabled);
  const globalImageStyle = useSettingsStore((state) => state.globalImageStyle);
  const shouldApplyDramaWorkflowStyle = isDramaWorkflowStyleEnabled(data);
  const shouldAppendDramaStyleAtRequest = shouldAppendDramaWorkflowStyle(data);
  const imagePromptPresetOverrides = useImagePresetOverrides();
  const setLastSelectedModelId = useSettingsStore((state) => state.setLastSelectedModelId);
  const setGlobalMediaOutputDefaults = useSettingsStore((state) => state.setGlobalMediaOutputDefaults);

  const incomingImageAssetItems = useMemo(
    () => {
      const { nodes, edges } = useCanvasStore.getState();
      return collectInputImageItems(id, nodes, edges);
    },
    [id, incomingImageSignature]
  );
  const incomingImages = useMemo(
    () => incomingImageAssetItems.map((item) => item.imageUrl),
    [incomingImageAssetItems]
  );

  const manualReferenceImages = useMemo(
    () => uniqueImageUrls(data.referenceImages ?? []),
    [data.referenceImages]
  );
  const allReferenceImages = useMemo(
    () => uniqueImageUrls([...incomingImages, ...manualReferenceImages]),
    [incomingImages, manualReferenceImages]
  );

  const incomingImageItems = useMemo(
    () => {
      const incomingAssetByUrl = new Map(incomingImageAssetItems.map((item) => [item.imageUrl, item]));
      return allReferenceImages.map((imageUrl, index) => ({
        imageUrl,
        previewImageUrl: incomingAssetByUrl.get(imageUrl)?.previewImageUrl ?? null,
        displayUrl: resolvePreviewFirstImageDisplayUrl(imageUrl, incomingAssetByUrl.get(imageUrl)?.previewImageUrl) ?? resolveImageDisplayUrl(imageUrl),
        label: incomingAssetByUrl.get(imageUrl)?.label ?? `图 ${index + 1}`,
        edgeId: incomingAssetByUrl.get(imageUrl)?.edgeId ?? null,
      }));
    },
    [allReferenceImages, incomingImageAssetItems]
  );
  const canGenerate = promptDraft.trim().length > 0 || allReferenceImages.length > 0;

  const incomingImageViewerList = useMemo(
    () => incomingImageItems.map((item) => resolveOriginalFirstImageDisplayUrl(item.imageUrl, item.previewImageUrl)).filter(Boolean),
    [incomingImageItems]
  );
  const imageReferenceLabels = useMemo(
    () => incomingImageItems.map((item) => item.label),
    [incomingImageItems]
  );
  const voicePreviewUrlByMentionLabel = useMemo(() => {
    const { nodes } = useCanvasStore.getState();
    const previewByLabel = new Map<string, string>();

    collectRoleVoiceSources(nodes).forEach((source) => {
      const previewUrl = source.voiceUrl?.trim() || source.voicePresetPreviewUrl?.trim() || '';
      if (!previewUrl) {
        return;
      }
      if (source.roleName) {
        previewByLabel.set(roleVoiceMentionName(source.roleName), previewUrl);
      }
      if (source.voicePresetName) {
        previewByLabel.set(`${source.voicePresetName}音色`, previewUrl);
      }
    });

    const selfPreviewUrl = data.voiceUrl?.trim() || (typeof data.voicePresetPreviewUrl === 'string' ? data.voicePresetPreviewUrl.trim() : '');
    if (selfPreviewUrl) {
      const selfName = data.displayName?.trim() || resolveNodeDisplayName(CANVAS_NODE_TYPES.imageEdit, data).trim();
      if (selfName) {
        previewByLabel.set(roleVoiceMentionName(selfName), selfPreviewUrl);
      }
      if (data.voicePresetName?.trim()) {
        previewByLabel.set(`${data.voicePresetName.trim()}音色`, selfPreviewUrl);
      }
    }

    return previewByLabel;
  }, [
    data.displayName,
    data.voicePresetName,
    data.voicePresetPreviewUrl,
    data.voiceUrl,
    imageNodeOrderSignature,
    incomingImageSignature,
  ]);
  const voiceReferenceLabelSet = useMemo(
    () => new Set(voicePreviewUrlByMentionLabel.keys()),
    [voicePreviewUrlByMentionLabel]
  );
  const promptReferenceLabels = useMemo(
    () => uniqueStrings([...imageReferenceLabels, ...voiceReferenceLabelSet, LINE_ART_DISPLAY_NAME]),
    [imageReferenceLabels, voiceReferenceLabelSet]
  );

  const imageModels = useMemo(() => listImageModels(customApiProviders, providerEnabled), [customApiProviders, providerEnabled]);

  const selectedModel = useMemo(() => {
    const modelId = data.model || DEFAULT_IMAGE_MODEL_ID;
    return getImageModel(modelId, customApiProviders, providerEnabled);
  }, [customApiProviders, data.model, providerEnabled]);
  const selectedCustomProvider = useMemo(
    () => customApiProviders.find((provider) => provider.id === selectedModel.providerId),
    [customApiProviders, selectedModel.providerId]
  );
  const providerApiKey = selectedCustomProvider?.apiKey || apiKeys[selectedModel.providerId] || '';
  const providerDisplayName = useMemo(() => {
    const provider = getModelProvider(selectedModel.providerId, customApiProviders);
    return provider.label || provider.name || selectedModel.providerId;
  }, [customApiProviders, selectedModel.providerId]);
  const effectiveExtraParams = useMemo(
    () => {
      const mergedExtraParams = {
        ...(selectedModel.defaultExtraParams ?? {}),
        ...(data.extraParams ?? {}),
      };

      if (selectedModel.providerId.startsWith('custom-')) {
        return {
          ...mergedExtraParams,
          ...(selectedModel.defaultExtraParams ?? {}),
        };
      }

      return normalizeImageQuality(selectedModel, mergedExtraParams);
    },
    [data.extraParams, selectedModel]
  );
  const resolutionOptions = useMemo(
    () => resolveImageModelResolutions(selectedModel, { extraParams: effectiveExtraParams }),
    [effectiveExtraParams, selectedModel]
  );

  const selectedResolution = useMemo(
    () => resolveImageModelResolution(selectedModel, data.size, { extraParams: effectiveExtraParams }),
    [data.size, effectiveExtraParams, selectedModel]
  );

  const imageVersionParam = useMemo(
    () => selectedModel.extraParamsSchema?.find(
      (definition) =>
      (definition.key === 'runninghub_model_variant' || definition.key === 'mart_model_variant' || definition.key === 'apilio_image_variant')
        && definition.type === 'enum'
    ),
    [selectedModel.extraParamsSchema]
  );
  const batchSizeParam = useMemo(
    () => selectedModel.extraParamsSchema?.find((definition) => definition.key === 'batchSize'),
    [selectedModel.extraParamsSchema]
  );
  const imageParamsControlModel = useMemo(
    () => ({
      ...selectedModel,
      extraParamsSchema: selectedModel.extraParamsSchema?.filter(
        (definition) =>
          definition.key !== 'runninghub_model_variant'
          && definition.key !== 'apilio_image_variant'
          && definition.key !== 'mart_model_variant'
          && definition.key !== 'batchSize'
          // 版本已经提到控制条的独立芯片上，参数面板不再重复列一次。
          && definition.key !== 'model_version'
          && (definition.key !== 'google_search' || effectiveExtraParams.mart_model_variant === 'official')
          && (definition.key !== 'google_image_search'
            || (effectiveExtraParams.mart_model_variant === 'official' && effectiveExtraParams.google_search === true))
      ),
    }),
    [selectedModel, effectiveExtraParams.mart_model_variant, effectiveExtraParams.google_search]
  );
  const selectedImageVersionValue = String(
    (imageVersionParam ? data.extraParams?.[imageVersionParam.key] : undefined) ??
    (imageVersionParam ? selectedModel.defaultExtraParams?.[imageVersionParam.key] : undefined) ??
    imageVersionParam?.defaultValue ??
    ''
  );
  const selectedImageVersionLabel = imageVersionParam?.options?.find((option) => option.value === selectedImageVersionValue)?.label
    ?? selectedImageVersionValue;
  const batchSizeOptions = useMemo(
    () => {
      const schemaOptions = batchSizeParam?.options
        ?.map((option) => Number(option.value))
        .filter((value) => Number.isFinite(value) && value > 0);
      const baseOptions = schemaOptions?.length ? schemaOptions : [1, 2, 4];
      return Array.from(new Set(baseOptions)).filter((value) => {
        const min = typeof batchSizeParam?.min === 'number' ? batchSizeParam.min : 1;
        const max = typeof batchSizeParam?.max === 'number' ? batchSizeParam.max : 4;
        return value >= min && value <= max;
      }).sort((a, b) => a - b);
    },
    [batchSizeParam]
  );
  const selectedBatchSize = Number(
    data.extraParams?.batchSize ??
    selectedModel.defaultExtraParams?.batchSize ??
    batchSizeParam?.defaultValue ??
    1
  ) || 1;
  const resolvedBatchSize = Math.max(1, Math.min(4, Math.round(selectedBatchSize) || 1));
  const modelPrice = useModelPriceLabel({
    model: selectedModel,
    resolution: selectedResolution.value,
    itemCount: resolvedBatchSize,
    extraParams: effectiveExtraParams,
  });

  const aspectRatioOptions = useMemo<AspectRatioChoice[]>(
    () => {
      const options = [{
      value: AUTO_REQUEST_ASPECT_RATIO,
      label: t('modelParams.autoAspectRatio'),
      }, ...selectedModel.aspectRatios];
      if (data.imageViewMode === 'panorama' && !options.some((item) => item.value === '2:1')) {
        options.push({ value: '2:1', label: '2:1' });
      }
      return options;
    },
    [data.imageViewMode, selectedModel.aspectRatios, t]
  );

  const selectedAspectRatio = useMemo(
    () =>
      aspectRatioOptions.find((item) => item.value === data.requestAspectRatio) ??
      aspectRatioOptions[0],
    [aspectRatioOptions, data.requestAspectRatio]
  );
  const requestResolution = selectedModel.resolveRequest({
    referenceImageCount: allReferenceImages.length,
    resolution: selectedResolution.value,
  });
  const webSearchEnabled = Boolean(data.extraParams?.enable_web_search);
  const supportedAspectRatioValues = useMemo(
    () => {
      const values = selectedModel.aspectRatios.map((item) => item.value);
      return data.imageViewMode === 'panorama' && !values.includes('2:1')
        ? [...values, '2:1']
        : values;
    },
    [data.imageViewMode, selectedModel.aspectRatios]
  );

  const resolvedTitle = useMemo(
    () => resolveNodeDisplayName(CANVAS_NODE_TYPES.imageEdit, data),
    [data]
  );
  const downloadBaseFileName = useMemo(() => {
    const imageNodeIndex = useCanvasStore.getState().nodes
      .filter((node) => node.type === CANVAS_NODE_TYPES.imageEdit)
      .findIndex((node) => node.id === id);
    const downloadBaseName = isGenericImageTitle(resolvedTitle)
      ? `图像${imageNodeIndex >= 0 ? imageNodeIndex + 1 : ''}`
      : resolvedTitle;
    return downloadBaseName;
  }, [id, imageNodeOrderSignature, resolvedTitle]);

  const imageResultItems = useMemo(() => normalizeImageResultItemsFromNodeData(data), [data]);
  const imageResultCount = imageResultItems.length;
  const activeImageIndex = Math.min(
    Math.max(0, Math.round(Number(data.mainImageIndex ?? 0) || 0)),
    Math.max(0, imageResultCount - 1)
  );
  const activeImageItem = imageResultItems[activeImageIndex] ?? null;
  const hasImageResult = Boolean(activeImageItem?.imageUrl || activeImageItem?.previewImageUrl);
  const previewAspectRatio = selectedAspectRatio.value === AUTO_REQUEST_ASPECT_RATIO
    ? (data.aspectRatio || selectedModel.defaultAspectRatio || '1:1')
    : selectedAspectRatio.value;
  const defaultDisplaySize = resolveImageEditCardSize(previewAspectRatio);
  const resolvedWidth = Math.round(data.isSizeManuallyAdjusted
    ? Math.max(IMAGE_EDIT_NODE_MIN_WIDTH, width ?? defaultDisplaySize.width)
    : defaultDisplaySize.width);
  const resolvedHeight = Math.max(
    1,
    Math.round(data.isSizeManuallyAdjusted ? (height ?? defaultDisplaySize.height) : defaultDisplaySize.height)
  );
  const previewAreaHeight = resolvedHeight;
  const mainImageSource = useMemo(() => (
    resolveCanvasLodImageDisplayUrl({
      imageUrl: activeImageItem?.imageUrl,
      previewImageUrl: activeImageItem?.previewImageUrl,
      zoom,
      forceOriginal: selected || isImageHovered,
      disablePreviewImage: data.disablePreviewImage,
    })
  ), [activeImageItem?.imageUrl, activeImageItem?.previewImageUrl, data.disablePreviewImage, isImageHovered, selected, zoom]);
  const mainImageViewerSource = useMemo(() => (
    resolveOriginalFirstImageDisplayUrl(activeImageItem?.imageUrl, activeImageItem?.previewImageUrl)
  ), [activeImageItem?.imageUrl, activeImageItem?.previewImageUrl]);
  const resultImageViewerList = useMemo(
    () => imageResultItems.map((item) => resolveOriginalFirstImageDisplayUrl(item.imageUrl, item.previewImageUrl)),
    [imageResultItems]
  );
  const isPanoramaCard = data.imageViewMode === 'panorama';
  const activePanoramaSource = isPanoramaCard ? mainImageViewerSource : null;
  const activePanoramaRawSource = isPanoramaCard
    ? (activeImageItem?.imageUrl || activeImageItem?.previewImageUrl || null)
    : null;
  const imageStackDisplayCount = data.isGenerating
    ? Math.max(imageResultCount, Math.round(Number(data.generationExpectedResultCount ?? selectedBatchSize) || 1))
    : imageResultCount;
  const shouldShowImageStack = hasImageResult && imageStackDisplayCount > 1;
  const multiResultBackplateItems = useMemo(() => (
    buildMultiResultBackplateItems(imageResultItems, activeImageIndex)
  ), [activeImageIndex, imageResultItems]);
  const multiResultExpandedSlotMap = useMemo(() => (
    buildMultiResultExpandedSlotMap({
      imageCount: imageResultCount,
      mainIndex: activeImageIndex,
      previewWidth: resolvedWidth,
      previewHeight: previewAreaHeight,
      gap: MULTI_RESULT_EXPANDED_GAP,
    })
  ), [activeImageIndex, imageResultCount, previewAreaHeight, resolvedWidth]);

  const selectResultImage = useCallback((index: number, keepExpanded = false) => {
    const item = imageResultItems[index];
    if (!item) {
      return;
    }
    updateNodeData(id, {
      mainImageIndex: index,
      isImagesExpanded: keepExpanded,
      imageUrl: item.imageUrl,
      previewImageUrl: item.previewImageUrl ?? null,
    } as Partial<ImageEditNodeData>);
  }, [id, imageResultItems, updateNodeData]);

  const handleDetachResultImage = useCallback((index: number, screenPosition?: { x: number; y: number }) => {
    const item = imageResultItems[index];
    if (!item?.imageUrl) {
      return;
    }
    const nextNodes = useCanvasStore.getState().nodes;
    const sourceNode = nextNodes.find((node) => node.id === id);
    const sourcePosition = sourceNode?.position ?? { x: 100, y: 100 };
    const detachedSize = resolveImageEditCardSize(data.aspectRatio || previewAspectRatio || '16:9');
    const pointerPosition = screenPosition
      ? reactFlowInstance.screenToFlowPosition(screenPosition)
      : null;
    const row = Math.floor(index / 2);
    const col = index % 2;
    const position = pointerPosition
      ? {
        x: pointerPosition.x - detachedSize.width / 2,
        y: pointerPosition.y - detachedSize.height / 2,
      }
      : {
        x: sourcePosition.x + resolvedWidth + 48 + col * (detachedSize.width + 24),
        y: sourcePosition.y + row * (detachedSize.height + 24),
      };
    const detachedPrompt = data.prompt || resolvedTitle || `图片 ${index + 1}`;
    const detachedNode = canvasNodeFactory.createNode(CANVAS_NODE_TYPES.imageEdit, position, {
      displayName: `图片 ${index + 1}`,
      imageCardType: 'roleImage',
      imageUrl: item.imageUrl,
      previewImageUrl: item.previewImageUrl ?? null,
      sourceUrl: item.sourceUrl ?? item.imageUrl,
      thumbUrl: item.thumbUrl ?? item.previewImageUrl ?? item.imageUrl,
      localPath: item.localPath ?? item.imageUrl,
      aspectRatio: data.aspectRatio || previewAspectRatio || '16:9',
      requestAspectRatio: data.requestAspectRatio || data.aspectRatio || previewAspectRatio || '16:9',
      prompt: detachedPrompt,
      model: data.model,
      size: data.size,
      extraParams: data.extraParams ?? {},
      isGenerating: false,
      generationStartedAt: null,
      generationDurationMs: data.generationDurationMs ?? 60000,
      images: [{
        imageUrl: item.imageUrl,
        previewImageUrl: item.previewImageUrl ?? null,
        sourceUrl: item.sourceUrl ?? item.imageUrl,
        thumbUrl: item.thumbUrl ?? item.previewImageUrl ?? item.imageUrl,
        localPath: item.localPath ?? item.imageUrl,
      }],
      mainImageIndex: 0,
      isImagesExpanded: false,
      ...{
        roleImageVariants: [{
          id: makeRoleVariantId(`图片 ${index + 1}`),
          title: `造型 ${index + 1}` ,
          description: detachedPrompt,
          prompt: ensureRoleThreeViewTag(detachedPrompt),
          imageUrl: item.imageUrl,
          previewImageUrl: item.previewImageUrl ?? null,
          source: 'generated' as const,
          createdAt: new Date().toISOString(),
          sourceImageUrl: item.imageUrl,
        }],
        activeRoleImageVariantId: null,
        voiceUrl: data.voiceUrl ?? null,
        voiceFileName: data.voiceFileName ?? null,
        voiceMimeType: data.voiceMimeType ?? null,
        voiceFileSize: data.voiceFileSize ?? null,
        voicePresetProvider: data.voicePresetProvider ?? null,
        voicePresetId: data.voicePresetId ?? null,
        voicePresetName: data.voicePresetName ?? null,
        voicePresetPreviewUrl: typeof data.voicePresetPreviewUrl === 'string' ? data.voicePresetPreviewUrl : null,
      },
    });
    detachedNode.width = detachedSize.width;
    detachedNode.height = detachedSize.height;
    detachedNode.style = {
      ...(detachedNode.style ?? {}),
      width: detachedSize.width,
      height: detachedSize.height,
    };
    const latestState = useCanvasStore.getState();
    setCanvasData([...latestState.nodes, detachedNode], latestState.edges);
    setSelectedNode(detachedNode.id);
  }, [
    data.aspectRatio,
    data.extraParams,
    data.generationDurationMs,
    data.model,
    data.prompt,
    data.requestAspectRatio,
    data.size,
    data.voiceFileName,
    data.voiceFileSize,
    data.voiceMimeType,
    data.voicePresetId,
    data.voicePresetName,
    data.voicePresetPreviewUrl,
    data.voicePresetProvider,
    data.voiceUrl,
    id,
    imageResultItems,
    previewAspectRatio,
    reactFlowInstance,
    resolvedHeight,
    resolvedWidth,
    resolvedTitle,
    setCanvasData,
    setSelectedNode,
  ]);

  const handleResultImagePointerDown = useCallback((
    event: ReactPointerEvent<HTMLElement>,
    index: number
  ) => {
    if (!data.isImagesExpanded || event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey) {
      return;
    }
    const item = imageResultItems[index];
    if (!item?.imageUrl || index === activeImageIndex) {
      return;
    }

    event.preventDefault();
    event.stopPropagation();
    const targetEl = event.currentTarget;
    const sourceEl = (targetEl.querySelector('img') as HTMLElement | null) ?? targetEl;
    resultImageDragStateRef.current = {
      imageIndex: index,
      startX: event.clientX,
      startY: event.clientY,
      pointerId: event.pointerId,
      targetEl,
      sourceEl,
      dragging: false,
      ghostEl: null,
    };
    try {
      targetEl.setPointerCapture(event.pointerId);
    } catch {
      // Ignore capture failures; document-level pointer events are not needed here.
    }
  }, [activeImageIndex, data.isImagesExpanded, imageResultItems]);

  const handleResultImagePointerMove = useCallback((event: ReactPointerEvent<HTMLElement>) => {
    const dragState = resultImageDragStateRef.current;
    if (!dragState || dragState.pointerId !== event.pointerId) {
      return;
    }
    const distance = Math.hypot(event.clientX - dragState.startX, event.clientY - dragState.startY);
    if (!dragState.dragging) {
      if (distance <= RESULT_IMAGE_DRAG_OUT_THRESHOLD_PX) {
        return;
      }
      const item = imageResultItems[dragState.imageIndex];
      if (!item?.imageUrl) {
        resultImageDragStateRef.current = null;
        return;
      }
      dragState.dragging = true;
      suppressNextResultImageClickRef.current = true;
      dragState.targetEl.classList.add('is-result-drag-source');
      const rect = dragState.targetEl.getBoundingClientRect();
      dragState.ghostEl = createResultImageDragGhost({
        sourceEl: dragState.sourceEl,
        fallbackSrc: resolveOriginalFirstImageDisplayUrl(item.imageUrl, item.previewImageUrl) ?? item.imageUrl,
        width: rect.width,
        height: rect.height,
      });
      document.body.appendChild(dragState.ghostEl);
    }

    event.preventDefault();
    event.stopPropagation();
    if (dragState.ghostEl) {
      dragState.ghostEl.style.transform = `translate(${event.clientX}px, ${event.clientY}px) translate(-50%, -50%)`;
    }
  }, [imageResultItems]);

  const handleResultImagePointerEnd = useCallback((event: ReactPointerEvent<HTMLElement>) => {
    const dragState = resultImageDragStateRef.current;
    if (!dragState || dragState.pointerId !== event.pointerId) {
      return;
    }
    resultImageDragStateRef.current = null;
    try {
      dragState.targetEl.releasePointerCapture(event.pointerId);
    } catch {
      // Ignore capture failures.
    }
    dragState.targetEl.classList.remove('is-result-drag-source');
    removeResultImageDragGhost(dragState.ghostEl);
    if (!dragState.dragging) {
      return;
    }

    event.preventDefault();
    event.stopPropagation();
    handleDetachResultImage(dragState.imageIndex, {
      x: event.clientX,
      y: event.clientY,
    });
  }, [handleDetachResultImage]);

  const handleResultImagePointerCancel = useCallback((event: ReactPointerEvent<HTMLElement>) => {
    const dragState = resultImageDragStateRef.current;
    if (!dragState || dragState.pointerId !== event.pointerId) {
      return;
    }
    resultImageDragStateRef.current = null;
    try {
      dragState.targetEl.releasePointerCapture(event.pointerId);
    } catch {
      // Ignore capture failures.
    }
    dragState.targetEl.classList.remove('is-result-drag-source');
    removeResultImageDragGhost(dragState.ghostEl);
  }, []);

  useEffect(() => {
    updateNodeInternals(id);
  }, [id, resolvedHeight, resolvedWidth, updateNodeInternals]);

  const redrawPanoramaCard = useCallback(() => {
    const canvas = panoramaCanvasRef.current;
    const image = panoramaImageRef.current;
    const container = panoramaContainerRef.current;
    if (!canvas || !image || !container || !image.complete || !activePanoramaSource) {
      return;
    }
    const rect = container.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const targetWidth = Math.max(160, Math.round(rect.width * dpr));
    const targetHeight = Math.max(120, Math.round(rect.height * dpr));
    if (canvas.width !== targetWidth || canvas.height !== targetHeight) {
      canvas.width = targetWidth;
      canvas.height = targetHeight;
    }
    renderPanorama(canvas, image, panoramaYaw, panoramaPitch, panoramaFov, showPanoramaGrid);
  }, [activePanoramaSource, panoramaFov, panoramaPitch, panoramaYaw, showPanoramaGrid]);

  useEffect(() => {
    redrawPanoramaCardRef.current = redrawPanoramaCard;
  }, [redrawPanoramaCard]);

  const loadPanoramaImageElement = useCallback(async (
    displaySource: string,
    rawSource: string | null
  ): Promise<HTMLImageElement> => {
    const shouldUseTauriDataUrl = isTauri() && Boolean(rawSource);
    const source = shouldUseTauriDataUrl
      ? await loadImageSourceAsDataUrl(rawSource ?? displaySource)
      : displaySource;

    return await new Promise<HTMLImageElement>((resolve, reject) => {
      const image = new Image();
      if (!source.startsWith('data:')) {
        image.crossOrigin = 'anonymous';
      }
      image.onload = () => resolve(image);
      image.onerror = () => reject(new Error('全景图片加载失败'));
      image.src = source;
    });
  }, []);

  const loadPanoramaPreviewImageElement = useCallback(async (displaySource: string): Promise<HTMLImageElement> => {
    return await new Promise<HTMLImageElement>((resolve, reject) => {
      const image = new Image();
      image.crossOrigin = 'anonymous';
      image.onload = () => resolve(image);
      image.onerror = () => reject(new Error('全景图片加载失败'));
      image.src = displaySource;
    });
  }, []);

  useEffect(() => {
    if (!isPanoramaCard || !activePanoramaSource) {
      panoramaImageRef.current = null;
      return;
    }
    let cancelled = false;
    panoramaImageRef.current = null;
    void loadPanoramaPreviewImageElement(activePanoramaSource)
      .then((image) => {
        if (cancelled) {
          return;
        }
        panoramaImageRef.current = image;
        redrawPanoramaCardRef.current?.();
      })
      .catch((error) => {
        if (!cancelled) {
          console.warn('[PanoramaCard] failed to load panorama source', error);
        }
      });
    return () => {
      cancelled = true;
      panoramaImageRef.current = null;
    };
  }, [activePanoramaSource, isPanoramaCard, loadPanoramaPreviewImageElement]);

  useEffect(() => {
    if (!isPanoramaCard) {
      return;
    }
    redrawPanoramaCard();
  }, [isPanoramaCard, redrawPanoramaCard, resolvedHeight, resolvedWidth]);

  useEffect(() => {
    if (data.isSizeManuallyAdjusted) {
      return;
    }
    const node = useCanvasStore.getState().nodes.find((item) => item.id === id);
    const currentWidth = typeof node?.style?.width === 'number'
      ? node.style.width
      : typeof node?.width === 'number'
        ? node.width
        : undefined;
    const currentHeight = typeof node?.style?.height === 'number'
      ? node.style.height
      : typeof node?.height === 'number'
        ? node.height
        : undefined;
    if (currentWidth === resolvedWidth && currentHeight === resolvedHeight) {
      return;
    }
    useCanvasStore.getState().updateNodes(
      (nodes) => nodes.map((nodeItem) => nodeItem.id === id
        ? {
          ...nodeItem,
          width: resolvedWidth,
          height: resolvedHeight,
          style: {
            ...(nodeItem.style ?? {}),
            width: resolvedWidth,
            height: resolvedHeight,
          },
        }
        : nodeItem)
    );
  }, [data.isSizeManuallyAdjusted, id, resolvedHeight, resolvedWidth]);

  useEffect(() => {
    if (typeof document === 'undefined' || !selected) {
      return;
    }

    const escapedId = typeof CSS !== 'undefined' && typeof CSS.escape === 'function'
      ? CSS.escape(id)
      : id.replace(/"/g, '\\"');
    const nodeElement = document.querySelector<HTMLElement>(
      `.react-flow__node[data-id="${escapedId}"]`
    );
    if (!nodeElement) {
      return;
    }

    const previousZIndex = nodeElement.style.zIndex;
    nodeElement.style.zIndex = '10000';

    return () => {
      if (nodeElement.style.zIndex === '10000') {
        nodeElement.style.zIndex = previousZIndex;
      }
    };
  }, [id, selected]);

  useEffect(() => {
    const externalPrompt = compactPanoramaPrompt(data.prompt ?? '');
    if (externalPrompt !== (data.prompt ?? '')) {
      updateNodeData(id, { prompt: externalPrompt } as Partial<ImageEditNodeData>);
      return;
    }
    if (externalPrompt !== promptDraftRef.current) {
      promptDraftRef.current = externalPrompt;
      setPromptDraft(externalPrompt);
    }
  }, [data.prompt, id, updateNodeData]);

  useEffect(() => {
    const stylePrompt = globalImageStyle?.prompt?.trim();
    if (!shouldApplyDramaWorkflowStyle || data.workflowStyleInlinePrompt === true || !stylePrompt) {
      return;
    }
    const currentPrompt = data.prompt ?? '';
    const nextPrompt = prependDramaWorkflowStyle(currentPrompt, globalImageStyle);
    const nextPatch: Partial<ImageEditNodeData> = nextPrompt !== currentPrompt.trim()
      ? { prompt: nextPrompt, workflowStyleInlinePrompt: true } as Partial<ImageEditNodeData>
      : { workflowStyleInlinePrompt: true } as Partial<ImageEditNodeData>;
    if (typeof nextPatch.prompt === 'string') {
      promptDraftRef.current = nextPatch.prompt;
      setPromptDraft(nextPatch.prompt);
    }
    updateNodeData(id, nextPatch);
  }, [
    data.prompt,
    data.workflowStyleInlinePrompt,
    globalImageStyle,
    id,
    shouldApplyDramaWorkflowStyle,
    updateNodeData,
  ]);

  const commitPromptDraft = useCallback((nextPrompt: string) => {
    promptDraftRef.current = nextPrompt;
    updateNodeData(id, { prompt: nextPrompt });
  }, [id, updateNodeData]);

  useEffect(() => {
    const compactPrompt = compactStoryboardBoardVisiblePrompt(data.prompt ?? '');
    if (compactPrompt === (data.prompt ?? '')) {
      return;
    }
    promptDraftRef.current = compactPrompt;
    setPromptDraft(compactPrompt);
    updateNodeData(id, { prompt: compactPrompt } as Partial<ImageEditNodeData>);
  }, [data.prompt, id, updateNodeData]);

  useEffect(() => {
    if (!selectedModel.providerId) return;
    if (data.model !== selectedModel.id) {
      updateNodeData(id, { model: selectedModel.id });
    }

    if (data.size !== selectedResolution.value) {
      updateNodeData(id, { size: selectedResolution.value as ImageSize });
    }

    if (data.requestAspectRatio !== selectedAspectRatio.value) {
      updateNodeData(id, { requestAspectRatio: selectedAspectRatio.value });
    }
  }, [
    data.model,
    data.requestAspectRatio,
    data.size,
    id,
    selectedAspectRatio.value,
    selectedModel.id,
    selectedResolution.value,
    updateNodeData,
  ]);

  useEffect(() => {
    if (allReferenceImages.length === 0) {
      setShowImagePicker(false);
      setPickerCursor(null);
      setPickerActiveIndex(0);
      return;
    }

    setPickerActiveIndex((previous) => Math.min(previous, allReferenceImages.length - 1));
  }, [allReferenceImages.length]);

  useEffect(() => {
    const hasOpenFloatingUi = (
      isEditorOpen
      || showImagePicker
      || showImageVersionMenu
      || showBatchSizeMenu
    );
    if (!hasOpenFloatingUi) {
      return;
    }

    const handleOutside = (event: MouseEvent) => {
      const target = event.target as HTMLElement | null;
      if (rootRef.current?.contains(target as globalThis.Node)) {
        return;
      }
      if (target?.closest('[data-canvas-editor-popover="true"]')) {
        return;
      }

      setShowImagePicker(false);
      setPickerCursor(null);
      setIsEditorOpen(false);
      setShowImageVersionMenu(false);
      setShowBatchSizeMenu(false);
    };

    document.addEventListener('mousedown', handleOutside, true);
    return () => {
      document.removeEventListener('mousedown', handleOutside, true);
    };
  }, [
    isEditorOpen,
    showImagePicker,
    showImageVersionMenu,
    showBatchSizeMenu,
  ]);

  const handleGenerate = useCallback(async (
    overridePrompt?: string,
    overrideReferenceImages?: string[]
  ) => {
    const latestNodeData = useCanvasStore.getState().nodes.find((node) => node.id === id)?.data as
      | { isGenerating?: boolean; generationJobId?: string | null }
      | undefined;
    if (
      generationSubmitInFlightRef.current
      || latestNodeData?.isGenerating === true
      || (typeof latestNodeData?.generationJobId === 'string' && latestNodeData.generationJobId.trim().length > 0)
    ) {
      return;
    }
    generationSubmitInFlightRef.current = true;
    if (!selectedModel.providerId) {
      generationSubmitInFlightRef.current = false;
      void showErrorDialog(selectedModel.displayName, t('common.error'));
      return;
    }

    const visiblePrompt = (
      overridePrompt ?? data.internalGenerationPrompt ?? promptDraft
    ).trim();
    const expandedPrompt = expandDramaWorkflowStyleTags(
      expandPanoramaPromptTag(expandImagePromptPresetTags(visiblePrompt, imagePromptPresetOverrides)),
      globalImageStyle
    );
    const rawPrompt = expandedPrompt;
    const prompt = shouldAppendDramaStyleAtRequest
      ? appendDramaWorkflowStyle(rawPrompt, globalImageStyle?.prompt)
      : rawPrompt;
    const generationReferenceImages = overrideReferenceImages ?? allReferenceImages;
    if (!prompt) {
      generationSubmitInFlightRef.current = false;
      const errorMessage = t('node.imageEdit.promptRequired');
      setError(errorMessage);
      void showErrorDialog(errorMessage, t('common.error'));
      return;
    }

    if (!providerApiKey && selectedModel.providerId !== 'dreamina') {
      generationSubmitInFlightRef.current = false;
      const errorMessage = `请先配置 ${providerDisplayName} 的 API Key`;
      setError(errorMessage);
      void showErrorDialog(errorMessage, t('common.error'));
      return;
    }

    const generationDurationMs = selectedModel.expectedDurationMs ?? 60000;
    const generationStartedAt = Date.now();
    const resultNodeTitle = buildAiResultNodeTitle(prompt, t('node.imageEdit.resultTitle'));
    const submission = beginSubmission(id, selectedModel.providerId, {
      displayName: data.displayName ?? resultNodeTitle,
      ...startImageGeneration(generationStartedAt, generationDurationMs * Math.max(1, Math.ceil(resolvedBatchSize / 2))),
      characterCacheKey: null,
    }, resolvedBatchSize);
    if (!submission) { generationSubmitInFlightRef.current = false; return; }
    let runtimeDiagnostics: Awaited<ReturnType<typeof getRuntimeDiagnostics>>;
    try {
      runtimeDiagnostics = await getRuntimeDiagnostics();
    } catch (diagnosticsError) {
      generationSubmitInFlightRef.current = false;
      submission.finish({ generationError: String(diagnosticsError) });
      throw diagnosticsError;
    }
    setError(null);

    try {
      if (providerApiKey) {
        await canvasAiGateway.setApiKey(selectedModel.providerId, providerApiKey);
      }

      let resolvedRequestAspectRatio = selectedAspectRatio.value;
      if (resolvedRequestAspectRatio === AUTO_REQUEST_ASPECT_RATIO) {
        if (generationReferenceImages.length > 0) {
          try {
            const sourceAspectRatio = await detectAspectRatio(generationReferenceImages[0]);
            const sourceAspectRatioValue = parseAspectRatio(sourceAspectRatio);
            resolvedRequestAspectRatio = pickClosestAspectRatio(
              sourceAspectRatioValue,
              supportedAspectRatioValues
            );
          } catch {
            resolvedRequestAspectRatio = pickClosestAspectRatio(1, supportedAspectRatioValues);
          }
        } else {
          resolvedRequestAspectRatio = pickClosestAspectRatio(1, supportedAspectRatioValues);
        }
      }

      const runtimeExtraParams = buildProviderRuntimeExtraParams({
        providerId: selectedModel.providerId,
        providerApiKey,
        requestModel: requestResolution.requestModel,
        mediaType: 'image',
        extraParams: {
          ...effectiveExtraParams,
          batchSize: resolvedBatchSize,
        },
      });
      const submitSingleJob = (extraParams: Record<string, unknown>) =>
        canvasAiGateway.submitGenerateImageJob({
          prompt,
          model: requestResolution.requestModel,
          size: selectedResolution.value,
          aspectRatio: resolvedRequestAspectRatio,
          referenceImages: generationReferenceImages,
          extraParams,
        });
      const singleImageJobParams = {
        ...runtimeExtraParams,
        batchSize: 1,
        batch_size: 1,
        n: 1,
        nImages: 1,
      };
      const generationJobIds = await submitBatch(resolvedBatchSize,
        () => submitSingleJob(resolvedBatchSize > 1 ? singleImageJobParams : runtimeExtraParams), submission.progress);
      const jobId = generationJobIds[0];
      const generationDebugContext: GenerationDebugContext = {
        sourceType: 'imageEdit',
        providerId: selectedModel.providerId,
        requestModel: requestResolution.requestModel,
        requestSize: selectedResolution.value,
        requestAspectRatio: resolvedRequestAspectRatio,
        prompt,
        extraParams: runtimeExtraParams,
        referenceImageCount: generationReferenceImages.length,
        referenceImagePlaceholders: createReferenceImagePlaceholders(generationReferenceImages.length),
        appVersion: runtimeDiagnostics.appVersion,
        osName: runtimeDiagnostics.osName,
        osVersion: runtimeDiagnostics.osVersion,
        osBuild: runtimeDiagnostics.osBuild,
        userAgent: runtimeDiagnostics.userAgent,
      };
      submission.finish({
        generationJobId: jobId,
        generationJobIds,
        generationExpectedResultCount: resolvedBatchSize,
        generationRetryPayload: undefined,
        generationSourceType: 'imageEdit',
        generationProviderId: selectedModel.providerId,
        generationClientSessionId: CURRENT_RUNTIME_SESSION_ID,
        generationDebugContext,
      });
      if (generationJobIds.length < resolvedBatchSize) {
        void showErrorDialog(t('ai.partialSubmission', {
          received: generationJobIds.length, missing: resolvedBatchSize - generationJobIds.length,
        }), t('common.error'));
      }
    } catch (generationError) {
      const resolvedError = resolveErrorContent(generationError, t('ai.error'));
      const generationDebugContext: GenerationDebugContext = {
        sourceType: 'imageEdit',
        providerId: selectedModel.providerId,
        requestModel: requestResolution.requestModel,
        requestSize: selectedResolution.value,
        requestAspectRatio: selectedAspectRatio.value,
        prompt,
        extraParams: {
          ...effectiveExtraParams,
          batchSize: resolvedBatchSize,
        },
        referenceImageCount: generationReferenceImages.length,
        referenceImagePlaceholders: createReferenceImagePlaceholders(generationReferenceImages.length),
        appVersion: runtimeDiagnostics.appVersion,
        osName: runtimeDiagnostics.osName,
        osVersion: runtimeDiagnostics.osVersion,
        osBuild: runtimeDiagnostics.osBuild,
        userAgent: runtimeDiagnostics.userAgent,
      };
      const reportText = buildGenerationErrorReport({
        errorMessage: resolvedError.message,
        errorDetails: resolvedError.details,
        context: generationDebugContext,
      });
      setError(resolvedError.message);
      void showErrorDialog(
        resolvedError.message,
        t('common.error'),
        resolvedError.details,
        reportText
      );
      submission.finish({
        ...finishImageGeneration(),
        generationError: resolvedError.message,
        generationErrorDetails: resolvedError.details ?? null,
        generationDebugContext,
      });
    }
  }, [
    providerApiKey,
    providerDisplayName,
    globalImageStyle,
    imagePromptPresetOverrides,
    shouldAppendDramaStyleAtRequest,
    data.imageUrl,
    data.previewImageUrl,
    data.displayName,
    promptDraft,
    effectiveExtraParams,
    id,
    allReferenceImages,
    requestResolution.requestModel,
    selectedAspectRatio.value,
    resolvedBatchSize,
    selectedModel.id,
    selectedModel.expectedDurationMs,
    selectedModel.providerId,
    selectedResolution.value,
    supportedAspectRatioValues,
    t,
    updateNodeData,
  ]);

  const applyPresetToEmptyCard = (preset: ImageActionPreset) => {
    const current = promptDraftRef.current.trim();
    const text = preset.promptTag ? formatImagePromptPresetTag(preset.promptTag) : preset.fallbackPrompt;
    const next = current.includes(text) ? current : [current, text].filter(Boolean).join(' ');
    setPromptDraft(next);
    commitPromptDraft(next);
    if (preset.displayName) {
      updateNodeData(id, {
        displayName: data.displayName ?? preset.displayName,
        ...(preset.internalGenerationPrompt && { internalGenerationPrompt: preset.internalGenerationPrompt }),
        ...(preset.imageViewMode && { imageViewMode: preset.imageViewMode, panoramaPostProcess: preset.panoramaPostProcess,
          aspectRatio: preset.aspectRatio, requestAspectRatio: preset.requestAspectRatio }),
      });
    }
    setIsEditorOpen(true);
    requestAnimationFrame(() => {
      promptRef.current?.focus();
      syncPromptHighlightScroll();
    });
  };

  const syncPromptHighlightScroll = () => {
    if (!promptRef.current || !promptHighlightRef.current) {
      return;
    }

    promptHighlightRef.current.scrollTop = promptRef.current.scrollTop;
    promptHighlightRef.current.scrollLeft = promptRef.current.scrollLeft;
  };

  const insertImageReference = useCallback((imageIndex: number) => {
    const marker = `@${incomingImageItems[imageIndex]?.label || `?${imageIndex + 1}`}`;
    const currentPrompt = promptDraftRef.current;
    const cursor = pickerCursor ?? currentPrompt.length;
    const { nextText: nextPrompt, nextCursor } = insertReferenceToken(currentPrompt, cursor, marker);

    setPromptDraft(nextPrompt);
    commitPromptDraft(nextPrompt);
    setShowImagePicker(false);
    setPickerCursor(null);
    setPickerActiveIndex(0);

    requestAnimationFrame(() => {
      promptRef.current?.focus();
      promptRef.current?.setSelectionRange(nextCursor, nextCursor);
      syncPromptHighlightScroll();
    });
  }, [commitPromptDraft, incomingImageItems, pickerCursor]);



  const handleReferenceFileChange = useCallback(async (event: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(event.target.files ?? []).filter((file) => file.type.startsWith('image/'));
    event.target.value = '';
    if (files.length === 0) {
      return;
    }

    try {
      const maxReferenceImages = selectedModel.inputLimits?.maxImages ?? Number.POSITIVE_INFINITY;
      const remainingSlots = Math.max(0, maxReferenceImages - manualReferenceImages.length);
      if (remainingSlots <= 0) {
        return;
      }
      const preparedImages = await Promise.all(
        files.slice(0, remainingSlots).map((file) => prepareNodeImageFromFile(file))
      );
      updateNodeData(id, {
        referenceImages: uniqueImageUrls([
          ...manualReferenceImages,
          ...preparedImages.map((item) => item.imageUrl),
        ]),
      });
      setError(null);
    } catch (uploadError) {
      const errorMessage = resolveErrorContent(uploadError, t('ai.error')).message;
      setError(errorMessage);
      void showErrorDialog(errorMessage, t('common.error'));
    }
  }, [id, manualReferenceImages, selectedModel.inputLimits?.maxImages, t, updateNodeData]);

  const stopVoicePreview = useCallback(() => {
    const audio = activeVoicePreviewAudioRef.current;
    if (!audio) {
      return;
    }
    audio.pause();
    audio.currentTime = 0;
    activeVoicePreviewAudioRef.current = null;
  }, []);

  const startVoicePreview = useCallback((voiceUrlOrEvent?: string | ReactMouseEvent<HTMLElement>) => {
    const voiceUrl = typeof voiceUrlOrEvent === 'string' ? voiceUrlOrEvent : '';
    const previewSource = (voiceUrl || data.voiceUrl || (typeof data.voicePresetPreviewUrl === 'string' ? data.voicePresetPreviewUrl : '')).trim();
    if (!previewSource) {

      return;
    }

    const resolvedSource = resolvePlayableAudioSource(previewSource);
    let audio = voicePreviewCacheRef.current.get(resolvedSource);
    if (!audio) {
      audio = new Audio();
      audio.src = resolvedSource;
      audio.preload = 'auto';
      audio.load();
      voicePreviewCacheRef.current.set(resolvedSource, audio);
    }

    if (activeVoicePreviewAudioRef.current && activeVoicePreviewAudioRef.current !== audio) {
      activeVoicePreviewAudioRef.current.pause();
      activeVoicePreviewAudioRef.current.currentTime = 0;
    }

    activeVoicePreviewAudioRef.current = audio;
    try {
      audio.currentTime = 0;
    } catch {
      // Some local/streaming sources do not allow seeking before metadata is ready.
    }

    void audio.play().catch((error) => {
      console.warn('[ImageEditNode] voice preview play failed', { source: previewSource, error });

    });
  }, [data.voicePresetPreviewUrl, data.voiceUrl]);

  useEffect(() => stopVoicePreview, [stopVoicePreview]);

  useEffect(() => {
    const cache = voicePreviewCacheRef.current;
    const sources = uniqueStrings([
      data.voiceUrl ?? '',
      typeof data.voicePresetPreviewUrl === 'string' ? data.voicePresetPreviewUrl : '',
      ...voicePreviewUrlByMentionLabel.values(),
    ]).map(resolvePlayableAudioSource);
    const nextSources = new Set(sources);

    nextSources.forEach((source) => {
      if (cache.has(source)) {
        return;
      }
      const audio = new Audio(source);
      audio.preload = 'auto';
      audio.load();
      cache.set(source, audio);
    });

    Array.from(cache.entries()).forEach(([source, audio]) => {
      if (nextSources.has(source)) {
        return;
      }
      audio.pause();
      audio.src = '';
      cache.delete(source);
    });
  }, [data.voicePresetPreviewUrl, data.voiceUrl, voicePreviewUrlByMentionLabel]);

  const stopPromptVoicePreview = useCallback(() => {
    if (activePromptVoicePreviewLabelRef.current) {
      activePromptVoicePreviewLabelRef.current = null;
      stopVoicePreview();
    }
  }, [stopVoicePreview]);

  const handlePromptMouseMove = useCallback((event: ReactMouseEvent<HTMLTextAreaElement>) => {
    const textarea = event.currentTarget;
    const matchedToken = findImageReferenceTokenRangeAtPoint(
      textarea,
      promptDraftRef.current,
      promptReferenceLabels,
      event.clientX,
      event.clientY
    );
    const previewUrl = matchedToken ? voicePreviewUrlByMentionLabel.get(matchedToken.label) : undefined;

    if (!matchedToken || !previewUrl) {
      textarea.style.cursor = '';
      stopPromptVoicePreview();
      return;
    }

    textarea.style.cursor = 'help';
    if (activePromptVoicePreviewLabelRef.current === matchedToken.label) {
      return;
    }

    activePromptVoicePreviewLabelRef.current = matchedToken.label;
    startVoicePreview(previewUrl);
  }, [promptReferenceLabels, startVoicePreview, stopPromptVoicePreview, voicePreviewUrlByMentionLabel]);

  const handlePromptMouseLeave = useCallback((event: ReactMouseEvent<HTMLTextAreaElement>) => {
    event.currentTarget.style.cursor = '';
    stopPromptVoicePreview();
  }, [stopPromptVoicePreview]);

  const removeManualReferenceImage = useCallback((imageUrl: string) => {
    updateNodeData(id, {
      referenceImages: manualReferenceImages.filter((item) => item !== imageUrl),
    });
  }, [id, manualReferenceImages, updateNodeData]);

  const showReferenceImagePreview = useCallback((
    event: ReactMouseEvent<HTMLElement>,
    preview: { key: string; src: string; label: string }
  ) => {
    if (!preview.src.trim()) {
      return;
    }

    const rect = event.currentTarget.getBoundingClientRect();
    const previewWidth = 360;
    const previewHeight = 252;
    const gap = 8;
    const viewportWidth = window.innerWidth || document.documentElement.clientWidth || 0;
    const viewportHeight = window.innerHeight || document.documentElement.clientHeight || 0;
    const preferredAbove = rect.top >= previewHeight + gap + 8;
    const placement: ReferenceHoverPreview['placement'] = preferredAbove ? 'above' : 'below';
    const left = Math.min(
      Math.max(rect.left + rect.width / 2, previewWidth / 2 + 8),
      Math.max(previewWidth / 2 + 8, viewportWidth - previewWidth / 2 - 8)
    );
    const top = placement === 'above'
      ? Math.max(8, rect.top - gap)
      : Math.min(viewportHeight - 8, rect.bottom + gap);
    setReferenceHoverPreview({
      ...preview,
      src: preview.src.trim(),
      left,
      top,
      placement,
    });
  }, []);

  const hideReferenceImagePreview = useCallback((key?: string) => {
    setReferenceHoverPreview((current) => {
      if (key && current?.key !== key) {
        return current;
      }
      return null;
    });
  }, []);

  const disconnectReferenceImage = useCallback((imageUrl: string, edgeId: string | null) => {
    if (manualReferenceImages.includes(imageUrl)) {
      removeManualReferenceImage(imageUrl);
      return;
    }
    if (edgeId) {
      deleteEdge(edgeId);
    }
  }, [deleteEdge, manualReferenceImages, removeManualReferenceImage]);

  const resetPanoramaCardView = useCallback(() => {
    setPanoramaYaw(0);
    setPanoramaPitch(0);
    setPanoramaFov(76);
  }, []);

  const keepPanoramaHoverVisible = useCallback(() => {
    if (panoramaHoverHideTimerRef.current) {
      clearTimeout(panoramaHoverHideTimerRef.current);
      panoramaHoverHideTimerRef.current = null;
    }
    setIsImageHovered(true);
  }, []);

  const schedulePanoramaHoverHide = useCallback(() => {
    if (panoramaHoverHideTimerRef.current) {
      clearTimeout(panoramaHoverHideTimerRef.current);
    }
    panoramaHoverHideTimerRef.current = window.setTimeout(() => {
      panoramaHoverHideTimerRef.current = null;
      setIsImageHovered(false);
      setIsPanoramaMenuHovered(false);
    }, 180);
  }, []);

  const capturePanoramaCardView = useCallback(async (options?: {
    yaw?: number;
    pitch?: number;
    fov?: number;
    title?: string;
    position?: { x: number; y: number };
  }): Promise<string | null> => {
    let image = panoramaImageRef.current;
    if (!image || !image.complete || image.naturalWidth <= 0 || image.naturalHeight <= 0) {
      if (activePanoramaSource) {
        try {
          image = await loadPanoramaImageElement(activePanoramaSource, activePanoramaRawSource);
        } catch (error) {
          const message = resolveErrorContent(error, '全景图片加载失败').message;
          void showErrorDialog(message, t('common.error'));
          return null;
        }
      }
    }
    if (!image || !image.complete || image.naturalWidth <= 0 || image.naturalHeight <= 0) {
      void showErrorDialog('请先加载全景图片', t('common.error'));
      return null;
    }
    try {
      if (activePanoramaSource && isTauri() && !image.src.startsWith('data:')) {
        image = await loadPanoramaImageElement(activePanoramaSource, activePanoramaRawSource);
      }
      const canvas = document.createElement('canvas');
      canvas.width = 1280;
      canvas.height = 720;
      renderPanorama(
        canvas,
        image,
        options?.yaw ?? panoramaYaw,
        options?.pitch ?? panoramaPitch,
        options?.fov ?? panoramaFov,
        showPanoramaGrid
      );
      const prepared = await prepareNodeImage(canvas.toDataURL('image/png'));
      const createdNodeId = addDerivedExportNode(
        id,
        prepared.imageUrl,
        prepared.aspectRatio,
        prepared.previewImageUrl,
        {
          defaultTitle: options?.title ?? '全景截图',
          resultKind: 'generic',
          sizeStrategy: 'generated',
        }
      );
      if (createdNodeId) {
        addEdge(id, createdNodeId);
        if (options?.position) {
          updateNodePosition(createdNodeId, options.position);
        }
        setSelectedNode(createdNodeId);
      }
      return createdNodeId;
    } catch (error) {
      const message = resolveErrorContent(error, '全景截图失败').message;
      void showErrorDialog(message, t('common.error'));
      return null;
    }
  }, [
    activePanoramaRawSource,
    activePanoramaSource,
    addDerivedExportNode,
    addEdge,
    id,
    loadPanoramaImageElement,
    panoramaFov,
    panoramaPitch,
    panoramaYaw,
    setSelectedNode,
    showPanoramaGrid,
    t,
    updateNodePosition,
  ]);

  const capturePanoramaCardViews = useCallback((views: Array<{
    yaw: number;
    pitch?: number;
    fov?: number;
    title: string;
  }>) => {
    void (async () => {
      const state = useCanvasStore.getState();
      const sourceNode = state.nodes.find((node) => node.id === id);
      const sourceWidth = Math.max(
        1,
        Math.round(sourceNode?.measured?.width ?? sourceNode?.width ?? resolvedWidth)
      );
      const sourceHeight = Math.max(
        1,
        Math.round(sourceNode?.measured?.height ?? sourceNode?.height ?? resolvedHeight)
      );
      const cardWidth = 512;
      const cardHeight = 288;
      const gap = 32;
      const columns = views.length <= 4 ? 2 : 4;
      const startX = (sourceNode?.position.x ?? 0) + sourceWidth + 80;
      const startY = (sourceNode?.position.y ?? 0) + Math.min(0, (sourceHeight - Math.ceil(views.length / columns) * (cardHeight + gap)) / 2);
      for (const [index, view] of views.entries()) {
        await capturePanoramaCardView({
          ...view,
          position: {
            x: startX + (index % columns) * (cardWidth + gap),
            y: startY + Math.floor(index / columns) * (cardHeight + gap),
          },
        });
      }
    })();
  }, [capturePanoramaCardView, id, resolvedHeight, resolvedWidth]);

  const capturePanoramaCardFourViews = useCallback(() => {
    capturePanoramaCardViews([
      { yaw: 0, pitch: 0, fov: 76, title: '全景截图-前方' },
      { yaw: 270, pitch: 0, fov: 76, title: '全景截图-左侧' },
      { yaw: 180, pitch: 0, fov: 76, title: '全景截图-后方' },
      { yaw: 90, pitch: 0, fov: 76, title: '全景截图-右侧' },
    ]);
  }, [capturePanoramaCardViews]);

  const capturePanoramaCardTwelveViews = useCallback(() => {
    capturePanoramaCardViews(Array.from({ length: 12 }, (_, index) => {
      const yaw = index * 30;
      return {
        yaw,
        pitch: 0,
        fov: 76,
        title: `全景截图-${yaw}°`,
      };
    }));
  }, [capturePanoramaCardViews]);

  const openPanoramaCardFullscreen = useCallback(() => {
    const imageSource = mainImageViewerSource;
    if (!imageSource) {
      return;
    }
    useCanvasStore.getState().openPanoramaViewer(
      imageSource,
      resultImageViewerList.filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
    );
  }, [mainImageViewerSource, resultImageViewerList]);

  const handlePanoramaPointerDown = useCallback((event: ReactPointerEvent<HTMLCanvasElement>) => {
    event.stopPropagation();
    event.currentTarget.setPointerCapture(event.pointerId);
    panoramaDragRef.current = {
      x: event.clientX,
      y: event.clientY,
      yaw: panoramaYaw,
      pitch: panoramaPitch,
    };
  }, [panoramaPitch, panoramaYaw]);

  const handlePanoramaPointerMove = useCallback((event: ReactPointerEvent<HTMLCanvasElement>) => {
    const drag = panoramaDragRef.current;
    if (!drag) {
      return;
    }
    event.stopPropagation();
    setPanoramaYaw(drag.yaw - (event.clientX - drag.x) * 0.16);
    setPanoramaPitch(clampPanoramaValue(drag.pitch + (event.clientY - drag.y) * 0.12, -82, 82));
  }, []);

  const handlePanoramaPointerEnd = useCallback((event: ReactPointerEvent<HTMLCanvasElement>) => {
    panoramaDragRef.current = null;
    try {
      event.currentTarget.releasePointerCapture(event.pointerId);
    } catch {
      // pointer may already be released
    }
  }, []);

  const handlePanoramaWheel = useCallback((event: ReactWheelEvent<HTMLElement>) => {
    event.preventDefault();
    event.stopPropagation();
    setPanoramaFov((value) => clampPanoramaValue(value + Math.sign(event.deltaY) * 5, PANORAMA_CARD_MIN_FOV, PANORAMA_CARD_MAX_FOV));
  }, []);

  const handlePromptKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Backspace' || event.key === 'Delete') {
      const currentPrompt = promptDraftRef.current;
      const selectionStart = event.currentTarget.selectionStart ?? currentPrompt.length;
      const selectionEnd = event.currentTarget.selectionEnd ?? selectionStart;
      const deletionDirection = event.key === 'Backspace' ? 'backward' : 'forward';
      const deleteRange = resolveImageReferenceAwareDeleteRange(
        currentPrompt,
        selectionStart,
        selectionEnd,
        deletionDirection,
        promptReferenceLabels
      );
      if (deleteRange) {
        event.preventDefault();
        const { nextText, nextCursor } = removeTextRange(currentPrompt, deleteRange);
        setPromptDraft(nextText);
        commitPromptDraft(nextText);
        requestAnimationFrame(() => {
          promptRef.current?.focus();
          promptRef.current?.setSelectionRange(nextCursor, nextCursor);
          syncPromptHighlightScroll();
        });
        return;
      }
    }

    if (showImagePicker && allReferenceImages.length > 0) {
      if (event.key === 'ArrowDown') {
        event.preventDefault();
        setPickerActiveIndex((previous) => (previous + 1) % allReferenceImages.length);
        return;
      }

      if (event.key === 'ArrowUp') {
        event.preventDefault();
        setPickerActiveIndex((previous) =>
          previous === 0 ? allReferenceImages.length - 1 : previous - 1
        );
        return;
      }

      if (event.key === 'Enter') {
        event.preventDefault();
        insertImageReference(pickerActiveIndex);
        return;
      }
    }


    if (event.key === '@' && allReferenceImages.length > 0) {
      event.preventDefault();
      const cursor = event.currentTarget.selectionStart ?? promptDraftRef.current.length;
      setPickerAnchor(resolvePickerAnchor(promptAreaRef.current, event.currentTarget, cursor));
      setPickerCursor(cursor);
      setShowImagePicker(true);
      setPickerActiveIndex(0);
      return;
    }

    if (event.key === 'Escape' && showImagePicker) {
      event.preventDefault();
      setShowImagePicker(false);
      setPickerCursor(null);
      setPickerActiveIndex(0);
      return;
    }

    if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') {
      event.preventDefault();
      void handleGenerate();
    }
  };


  // 当前展示图片的真实像素尺寸，用于在节点头部显示「1280×720」这类标注
  const currentImageSource = (
    activeImageItem?.imageUrl
    || activeImageItem?.previewImageUrl
    || data.imageUrl
    || data.previewImageUrl
    || ''
  ).trim();
  const [imagePixelSize, setImagePixelSize] = useState<{ width: number; height: number } | null>(null);
  useEffect(() => {
    if (!currentImageSource) {
      setImagePixelSize(null);
      return;
    }
    let cancelled = false;
    const probe = new Image();
    probe.onload = () => {
      if (cancelled) {
        return;
      }
      if (probe.naturalWidth > 0 && probe.naturalHeight > 0) {
        setImagePixelSize({ width: probe.naturalWidth, height: probe.naturalHeight });
      } else {
        setImagePixelSize(null);
      }
    };
    probe.onerror = () => {
      if (!cancelled) {
        setImagePixelSize(null);
      }
    };
    probe.src = resolveImageDisplayUrl(currentImageSource);
    return () => {
      cancelled = true;
    };
  }, [currentImageSource]);

  return (
    <div
      ref={rootRef}
      data-canvas-media-node="true"
      className={`
        group relative overflow-visible rounded-xl border bg-transparent p-0 transition-colors duration-150
        ${selected
          ? 'border-accent shadow-[0_0_0_1px_rgba(59,130,246,0.32)]'
          : 'border-[rgba(15,23,42,0.22)] hover:border-[rgba(15,23,42,0.34)] dark:border-[rgba(255,255,255,0.22)] dark:hover:border-[rgba(255,255,255,0.34)]'}
      `}
      style={{ width: `${resolvedWidth}px`, height: `${resolvedHeight}px` }}
      onMouseDownCapture={(event) => {
        const target = event.target instanceof HTMLElement ? event.target : null;
        if (target?.closest('.nodrag, [data-canvas-editor-popover="true"]')) {
          return;
        }
        if (event.button === 0 && !event.ctrlKey && !event.metaKey && !event.shiftKey) {
          setSelectedNode(id);
        }
      }}
      onClick={(event) => {
        const target = event.target instanceof HTMLElement ? event.target : null;
        if (target?.closest('.nodrag, [data-canvas-editor-popover="true"]')) {
          return;
        }
        if (event.button === 0 && !event.ctrlKey && !event.metaKey && !event.shiftKey) {
          setSelectedNode(id);
        }
      }}
    >
      <NodeHeader
        className={NODE_HEADER_FLOATING_POSITION_CLASS}
        titleText={resolvedTitle}
        rightSlot={
          !data.isGenerating && (data.imageUrl || data.previewImageUrl) ? (
            <div className="flex items-center gap-1.5">
            {imagePixelSize && (
              <span
                className="text-[10px] font-medium leading-none tabular-nums text-white/45"
                title="图片像素尺寸"
              >
                {imagePixelSize.width}×{imagePixelSize.height}
              </span>
            )}
            <span
              className="inline-flex h-5 items-center gap-1 rounded-full border border-emerald-400/30 bg-emerald-400/10 px-1.5 text-[10px] font-medium leading-none text-emerald-300 shadow-sm backdrop-blur"
              title="节点状态：图片"
            >
              <ImageIcon className="h-3 w-3" />
              图片
            </span>
            </div>
          ) : (
            <div className="flex items-center gap-1">
              <NodeStatusBadge data={data as unknown as Record<string, unknown>} preferredKind="image" />
            </div>
          )
        }
        editable
        onTitleChange={(nextTitle) => updateNodeData(id, { displayName: nextTitle })}
        onTitleEditingChange={setIsTitleEditing}
      />

      {selected && !isTitleEditing && !isPanoramaCard && (
        <ImageActionToolbar id={id} data={data} title={resolvedTitle} downloadName={downloadBaseFileName}
          source={activeImageItem?.imageUrl || data.imageUrl || data.previewImageUrl} onEmptyPreset={applyPresetToEmptyCard} />
      )}

      {(selected || isImageHovered || isPanoramaMenuHovered) && !isTitleEditing && isPanoramaCard && activePanoramaSource ? (
        <div
          className="nodrag nowheel absolute left-1/2 top-0 z-[120] flex max-w-[min(720px,calc(100vw-64px))] origin-bottom -translate-x-1/2 -translate-y-[calc(100%+30px)] scale-[0.7] items-center gap-0.5 rounded-xl border border-white/10 bg-[#15161b]/94 px-1.5 py-1 shadow-[0_14px_42px_rgba(0,0,0,0.48)] backdrop-blur-xl"
          data-canvas-editor-popover="true"
          onMouseEnter={() => {
            setIsPanoramaMenuHovered(true);
            keepPanoramaHoverVisible();
          }}
          onMouseLeave={schedulePanoramaHoverHide}
          onMouseDown={(event) => event.stopPropagation()}
          onClick={(event) => event.stopPropagation()}
          onWheel={(event) => event.stopPropagation()}
        >
          <button
            type="button"
            className="inline-flex h-7 shrink-0 items-center gap-1 whitespace-nowrap rounded-lg px-2 text-[9px] font-medium text-white/72 transition-colors hover:bg-white/[0.07] hover:text-white"
            title="截取当前画面"
            onClick={() => void capturePanoramaCardView()}
          >
            <Camera className="h-4 w-4" style={{ color: '#3265bc' }} />
            当前截图
          </button>
          <button
            type="button"
            className="inline-flex h-7 shrink-0 items-center gap-1 whitespace-nowrap rounded-lg px-2 text-[9px] font-medium text-white/72 transition-colors hover:bg-white/[0.07] hover:text-white"
            title="截取前、左、后、右 4 个视角"
            onClick={capturePanoramaCardFourViews}
          >
            <LayoutGrid className="h-4 w-4" style={{ color: '#3265bc' }} />
            4视角
          </button>
          <button
            type="button"
            className="inline-flex h-7 shrink-0 items-center gap-1 whitespace-nowrap rounded-lg px-2 text-[9px] font-medium text-white/72 transition-colors hover:bg-white/[0.07] hover:text-white"
            title="每隔 30° 截取一张，共 12 个视角"
            onClick={capturePanoramaCardTwelveViews}
          >
            <Grid3X3 className="h-4 w-4" style={{ color: '#3265bc' }} />
            12视角
          </button>
          <button
            type="button"
            className="inline-flex h-7 shrink-0 items-center gap-1 whitespace-nowrap rounded-lg px-2 text-[9px] font-medium text-white/72 transition-colors hover:bg-white/[0.07] hover:text-white"
            title="恢复初始视角"
            onClick={resetPanoramaCardView}
          >
            <RotateCcw className="h-4 w-4" style={{ color: '#3265bc' }} />
            重置
          </button>
          <button
            type="button"
            className={`inline-flex h-7 shrink-0 items-center gap-1 whitespace-nowrap rounded-lg px-2 text-[9px] font-medium transition-colors hover:bg-white/[0.07] hover:text-white ${
              showPanoramaGrid ? 'text-[#7fb1ff]' : 'text-white/72'
            }`}
            title="显示/隐藏全景网格"
            onClick={() => setShowPanoramaGrid((value) => !value)}
          >
            <Grid3X3 className="h-4 w-4" style={{ color: '#3265bc' }} />
            网格
          </button>
          <button
            type="button"
            className="inline-flex h-7 shrink-0 items-center gap-1 whitespace-nowrap rounded-lg px-2 text-[9px] font-medium text-white/72 transition-colors hover:bg-white/[0.07] hover:text-white"
            title="全屏全景查看"
            onClick={openPanoramaCardFullscreen}
          >
            <Fullscreen className="h-4 w-4" style={{ color: '#3265bc' }} />
            全屏
          </button>
        </div>
      ) : null}

      <div
        className={`relative h-full w-full cursor-pointer rounded-xl border border-white/10 bg-[#16161a]/88 transition-colors hover:border-accent/70 ${shouldShowImageStack ? 'overflow-visible' : 'overflow-hidden'}`}
        style={{ height: `${previewAreaHeight}px` }}
        onClick={(event) => {
          if (event.ctrlKey || event.metaKey || event.shiftKey) {
            return;
          }
          event.stopPropagation();
          setSelectedNode(id);
          setIsEditorOpen(true);
        }}
        onMouseEnter={isPanoramaCard ? keepPanoramaHoverVisible : () => setIsImageHovered(true)}
        onMouseLeave={isPanoramaCard ? schedulePanoramaHoverHide : () => setIsImageHovered(false)}
      >
        {data.isGenerating && !hasImageResult ? (
          <div className="flex h-full w-full items-center justify-center text-sm text-text-muted">
            {t('ai.generating')}
          </div>
        ) : hasImageResult ? (
          <div className="relative h-full w-full overflow-visible">
            {isPanoramaCard && activePanoramaSource ? (
              <div
                ref={panoramaContainerRef}
                className="nodrag nowheel group/panorama relative h-full w-full overflow-hidden rounded-[18px] bg-[#090b10] shadow-[0_4px_12px_rgba(0,0,0,0.4)]"
                onWheel={handlePanoramaWheel}
                onClick={(event) => {
                  event.preventDefault();
                  event.stopPropagation();
                }}
                onDoubleClick={(event) => {
                  event.preventDefault();
                  event.stopPropagation();
                  openPanoramaCardFullscreen();
                }}
              >
                <canvas
                  ref={panoramaCanvasRef}
                  className="nodrag nowheel h-full w-full cursor-grab select-none active:cursor-grabbing"
                  onPointerDown={handlePanoramaPointerDown}
                  onPointerMove={handlePanoramaPointerMove}
                  onPointerUp={handlePanoramaPointerEnd}
                  onPointerCancel={handlePanoramaPointerEnd}
                  onWheel={handlePanoramaWheel}
                  onClick={(event) => {
                    event.preventDefault();
                    event.stopPropagation();
                  }}
                  onDoubleClick={(event) => {
                    event.preventDefault();
                    event.stopPropagation();
                    openPanoramaCardFullscreen();
                  }}
                />
              </div>
            ) : shouldShowImageStack ? (
              <div className={`multi-stack-wrap relative h-full w-full overflow-visible ${data.isImagesExpanded ? 'is-expanded' : ''}`}>
                <div
                  className={`multi-stack-backplates absolute inset-0 z-[1] overflow-visible ${data.isImagesExpanded ? 'pointer-events-auto' : 'pointer-events-none'}`}
                  style={{
                    clipPath: data.isImagesExpanded ? 'none' : 'inset(0 -70% 0 0)',
                    transformOrigin: 'center right',
                  }}
                  aria-hidden={!data.isImagesExpanded}
                >
                  {multiResultBackplateItems.map((item, backplateIndex) => {
                    const stackIndex = backplateIndex + 1;
                    const collapsedFrame = buildMultiResultCollapsedFrame(stackIndex);
                    const expandedSlot = data.isImagesExpanded ? multiResultExpandedSlotMap.get(item.imageIndex) : undefined;
                    const isExpandedCard = Boolean(expandedSlot);
                    const imageSource = resolveOriginalFirstImageDisplayUrl(
                      item.imageUrl,
                      data.disablePreviewImage ? null : (item.previewImageUrl ?? null)
                    ) ?? '';
                    return (
                      <div
                        key={`${item.imageUrl}-${item.imageIndex}`}
                        role={isExpandedCard ? 'button' : undefined}
                        tabIndex={isExpandedCard ? 0 : -1}
                        className={`multi-stack-backplate nodrag group/multi-layer absolute overflow-hidden border bg-[linear-gradient(180deg,rgba(255,255,255,0.20),rgba(255,255,255,0.08))] transition-[opacity,filter,border-radius,box-shadow] duration-200 ${
                          isExpandedCard
                            ? 'is-expanded-card rounded-[18px] border-white/10 shadow-[0_20px_60px_rgba(0,0,0,0.8)] backdrop-blur-xl'
                            : 'rounded-r-2xl border-white/20 border-l-0 shadow-[0_16px_36px_rgba(0,0,0,0.4),inset_1px_0_0_rgba(255,255,255,0.10)]'
                        }`}
                        data-image-index={item.imageIndex}
                        data-stack-index={stackIndex}
                        style={{
                          top: isExpandedCard ? `${expandedSlot?.top ?? 0}px` : 0,
                          left: isExpandedCard ? `${expandedSlot?.left ?? 0}px` : 0,
                          width: '100%',
                          height: '100%',
                          zIndex: isExpandedCard ? 2 + (expandedSlot?.order ?? 0) : stackIndex,
                          opacity: isExpandedCard ? 1 : collapsedFrame.opacity,
                          pointerEvents: isExpandedCard ? 'auto' : 'none',
                          borderRadius: isExpandedCard ? '18px' : '0 16px 16px 0',
                          transform: isExpandedCard
                            ? 'translate(0px, 0px) rotate(0deg) scale(1)'
                            : `translate(${collapsedFrame.x}px, ${collapsedFrame.y}px) rotate(${collapsedFrame.rotate}deg) scale(${collapsedFrame.scale})`,
                          transformOrigin: isExpandedCard ? 'center center' : 'center right',
                          filter: isExpandedCard ? 'brightness(1) saturate(1)' : 'brightness(0.86) saturate(0.92)',
                        }}
                        onClick={(event) => {
                          event.preventDefault();
                          event.stopPropagation();
                          if (!isExpandedCard) {
                            return;
                          }
                          if (suppressNextResultImageClickRef.current) {
                            suppressNextResultImageClickRef.current = false;
                            return;
                          }
                          selectResultImage(item.imageIndex, true);
                        }}
                        onPointerDown={(event) => handleResultImagePointerDown(event, item.imageIndex)}
                        onPointerMove={handleResultImagePointerMove}
                        onPointerUp={handleResultImagePointerEnd}
                        onPointerCancel={handleResultImagePointerCancel}
                        title={isExpandedCard ? `第 ${item.imageIndex + 1} 张：拖拽可移出，点击设为主图` : undefined}
                      >
                        <CanvasNodeImage
                          src={imageSource}
                          viewerSourceUrl={resolveOriginalFirstImageDisplayUrl(item.imageUrl, item.previewImageUrl)}
                          viewerImageList={resultImageViewerList}
                          viewerMode={data.imageViewMode === 'panorama' ? 'panorama' : 'normal'}
                          alt={`第 ${item.imageIndex + 1} 张生成图片`}
                          className="multi-stack-backplate-media h-full w-full object-cover transition-[opacity,transform] duration-200"
                          style={{
                            opacity: isExpandedCard ? 1 : 0,
                            transform: isExpandedCard ? 'scale(1)' : 'scale(1.02)',
                          }}
                          draggable={false}
                          disableViewer={!isExpandedCard}
                        />
                      </div>
                    );
                  })}
                </div>
                <CanvasNodeImage
                  src={mainImageSource ?? ''}
                  viewerSourceUrl={mainImageViewerSource}
                  viewerImageList={resultImageViewerList}
                  viewerMode={data.imageViewMode === 'panorama' ? 'panorama' : 'normal'}
                  alt={t('node.imageNode.generatedAlt')}
                  className="v2-media-preview relative z-[20] h-full w-full rounded-[18px] bg-[#14151a] object-cover shadow-[0_4px_12px_rgba(0,0,0,0.4)]"
                  draggable={false}
                />
                <button
                  type="button"
                  className={`multi-toggle-btn nodrag absolute right-2 top-2 z-[1005] inline-flex items-center gap-1.5 rounded-md border px-3 py-1.5 text-[15px] font-medium leading-none backdrop-blur transition ${
                    data.isImagesExpanded
                      ? 'border-transparent bg-black/70 text-white/80'
                      : 'border-white/15 bg-black/45 text-white/90 hover:bg-black/70'
                  }`}
                  onClick={(event) => {
                    event.preventDefault();
                    event.stopPropagation();
                    updateNodeData(id, { isImagesExpanded: !data.isImagesExpanded } as Partial<ImageEditNodeData>);
                  }}
                  title={data.isImagesExpanded ? '收起图片堆叠' : '展开图片堆叠'}
                >
                  {imageStackDisplayCount}张                  <ChevronDown className={`h-4 w-4 transition-transform ${data.isImagesExpanded ? 'rotate-180' : ''}`} />
                </button>
              </div>
            ) : (
              <CanvasNodeImage
                src={mainImageSource ?? ''}
                viewerSourceUrl={mainImageViewerSource}
                viewerImageList={resultImageViewerList}
                viewerMode={data.imageViewMode === 'panorama' ? 'panorama' : 'normal'}
                alt={t('node.imageNode.generatedAlt')}
                className="relative z-[3] h-full w-full object-contain"
                draggable={false}
              />
            )}
          </div>
        ) : (
          <div className="flex h-full w-full flex-col items-center justify-center gap-2 text-center text-text-muted">
            <ImageIcon className="h-10 w-10 opacity-35" />
            {data.generationError ? (
              <div className="max-w-[82%] rounded-lg border border-red-400/20 bg-red-500/10 px-3 py-2 text-xs leading-5 text-red-300">
                {data.generationError}
              </div>
            ) : null}
          </div>
        )}
      </div>

      {isEditorOpen && (
      <div
        ref={editorRef}
        className={`nodrag absolute left-1/2 top-full z-40 mt-2 flex -translate-x-1/2 flex-col gap-2 rounded-xl border border-[rgba(148,163,184,0.32)] bg-[#14151a]/95 p-2 shadow-2xl backdrop-blur-xl ${
          isEditorExpanded
            ? 'h-[min(520px,calc(100vh-120px))] w-[min(860px,calc(100vw-96px))]'
            : 'min-h-[190px] w-[min(560px,calc(100vw-48px))]'
        }`}
      >
        <button
          type="button"
          className="absolute right-3 top-3 z-10 flex h-7 w-7 items-center justify-center rounded-lg text-white/45 transition-colors hover:bg-white/10 hover:text-white"
          onClick={(event) => {
            event.stopPropagation();
            setIsEditorExpanded((value) => !value);
          }}
          title={isEditorExpanded ? '收起编辑器' : '展开编辑器'}
          aria-label={isEditorExpanded ? '收起编辑器' : '展开编辑器'}
        >
          {isEditorExpanded ? <Minimize2 className="h-4 w-4" /> : <Expand className="h-4 w-4" />}
        </button>

        <div className="flex shrink-0 items-center gap-2 overflow-x-auto pb-0.5 pr-10">
          {incomingImageItems.map((item, index) => {
            const isManual = manualReferenceImages.includes(item.imageUrl);
            const referenceNumber = index + 1;
            const previewSource = resolveOriginalFirstImageDisplayUrl(item.imageUrl, item.previewImageUrl) || item.displayUrl;
            const referenceTitle = item.label?.trim() || `参考图 ${referenceNumber}`;
            return (
              <div
                key={item.imageUrl}
                className="group/ref relative h-12 w-12 shrink-0 overflow-hidden rounded-lg border border-[rgba(148,163,184,0.38)] bg-surface-dark"
                title={referenceTitle}
                onMouseEnter={(event) => {
                  showReferenceImagePreview(event, {
                    key: item.imageUrl,
                    src: previewSource,
                    label: referenceTitle,
                  });
                }}
                onMouseLeave={() => hideReferenceImagePreview(item.imageUrl)}
              >
                <CanvasNodeImage
                  src={item.displayUrl}
                  alt={item.label}
                  viewerSourceUrl={resolveOriginalFirstImageDisplayUrl(item.imageUrl, item.previewImageUrl)}
                  viewerImageList={incomingImageViewerList}
                  className="h-full w-full object-cover"
                  draggable={false}
                />
                <span className="pointer-events-none absolute right-0.5 top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-black/72 px-1 text-[10px] font-semibold leading-none text-white shadow">
                  {referenceNumber}
                </span>
                <button
                  type="button"
                  className="absolute left-0.5 top-0.5 flex h-4 w-4 items-center justify-center rounded-full bg-black/72 text-white/90 opacity-85 shadow transition-opacity hover:bg-red-500 hover:text-white group-hover/ref:opacity-100"
                  onClick={(event) => {
                    event.stopPropagation();
                    disconnectReferenceImage(item.imageUrl, item.edgeId);
                    hideReferenceImagePreview(item.imageUrl);
                  }}
                  title={isManual ? t('common.delete') : '断开连线'}
                >
                  <X className="h-3 w-3" />
                </button>
              </div>
            );
          })}
          <button
            type="button"
            className="nodrag flex h-12 w-12 shrink-0 flex-col items-center justify-center rounded-lg border border-dashed border-[rgba(148,163,184,0.40)] bg-surface-dark/70 text-text-muted transition-colors hover:border-[rgba(148,163,184,0.58)] hover:text-text-dark"
            onClick={(event) => {
              event.stopPropagation();
              referenceInputRef.current?.click();
            }}
            title={t('node.imageNode.addReference')}
          >
            <Plus className="h-4 w-4" />
            <span className="text-[10px]">{t('node.imageNode.add')}</span>
          </button>
          <input
            ref={referenceInputRef}
            type="file"
            accept="image/*"
            multiple
            className="hidden"
            onChange={handleReferenceFileChange}
          />
        </div>

        {referenceHoverPreview && typeof document !== 'undefined' ? createPortal(
          <div
            className={`pointer-events-none fixed z-[9999] max-h-[252px] max-w-[360px] -translate-x-1/2 overflow-hidden rounded-2xl border border-[rgba(148,163,184,0.42)] bg-[#111217]/96 p-1.5 shadow-2xl ring-1 ring-black/40 backdrop-blur-xl ${
              referenceHoverPreview.placement === 'above' ? '-translate-y-full' : ''
            }`}
            style={{ left: referenceHoverPreview.left, top: referenceHoverPreview.top }}
          >
            <img
              src={referenceHoverPreview.src}
              alt={referenceHoverPreview.label}
              className="block max-h-[232px] max-w-[344px] rounded-xl object-contain"
              draggable={false}
            />
            <div className="max-w-[344px] truncate px-1 pb-0.5 pt-1 text-center text-[11px] font-medium leading-4 text-white/85">
              {referenceHoverPreview.label}
            </div>
          </div>,
          document.body
        ) : null}

        <div ref={promptAreaRef} className={`relative min-h-0 p-2 ${isEditorExpanded ? 'flex-1' : 'h-40 shrink-0'}`}>
          <div className="relative h-full min-h-0">
          <div
            ref={promptHighlightRef}
            aria-hidden="true"
            className="prompt-editor-scrollbar pointer-events-none absolute inset-0 overflow-y-auto overflow-x-hidden text-[12px] leading-5 text-white/78"
          >
            <div className="min-h-full whitespace-pre-wrap break-words px-1 py-0.5">
          {renderPromptWithHighlights(promptDraft, promptReferenceLabels, voiceReferenceLabelSet)}
            </div>
          </div>

          <textarea
            ref={promptRef}
            value={promptDraft}
            onChange={(event) => {
              const nextValue = event.target.value;
              setPromptDraft(nextValue);
              commitPromptDraft(nextValue);
            }}
            onKeyDown={handlePromptKeyDown}
            onScroll={syncPromptHighlightScroll}
            onMouseMove={handlePromptMouseMove}
            onMouseLeave={handlePromptMouseLeave}
            onMouseDown={(event) => event.stopPropagation()}
            placeholder={t('node.imageEdit.promptPlaceholder')}
            className="prompt-editor-scrollbar nodrag nowheel relative z-10 h-full w-full resize-none overflow-y-auto overflow-x-hidden border-none bg-transparent px-1 py-0.5 text-[12px] leading-5 text-transparent caret-white outline-none placeholder:text-white/32 focus:border-transparent whitespace-pre-wrap break-words"
            style={{ WebkitTextFillColor: 'transparent' }}
          />
        </div>

        {showImagePicker && incomingImageItems.length > 0 && (
          <div
            className="nowheel absolute z-30 w-[120px] overflow-hidden rounded-xl border border-[rgba(148,163,184,0.38)] bg-surface-dark shadow-xl"
            style={{ left: pickerAnchor.left, top: pickerAnchor.top }}
            onMouseDown={(event) => event.stopPropagation()}
            onWheelCapture={(event) => event.stopPropagation()}
          >
            <div
              className="ui-scrollbar nowheel max-h-[180px] overflow-y-auto"
              onWheelCapture={(event) => event.stopPropagation()}
            >
              {incomingImageItems.map((item, index) => (
                <button
                  key={`${item.imageUrl}-${index}`}
                  type="button"
                  onClick={(event) => {
                    event.stopPropagation();
                    insertImageReference(index);
                  }}
                  onMouseEnter={() => setPickerActiveIndex(index)}
                  className={`flex w-full items-center gap-2 border border-transparent bg-bg-dark/70 px-2 py-2 text-left text-sm text-text-dark transition-colors hover:border-[rgba(255,255,255,0.18)] ${pickerActiveIndex === index
                      ? 'border-[rgba(255,255,255,0.24)] bg-bg-dark'
                      : ''
                    }`}
                >
                  <CanvasNodeImage
                    src={item.displayUrl}
                    alt={item.label}
                    viewerSourceUrl={resolveOriginalFirstImageDisplayUrl(item.imageUrl, item.previewImageUrl)}
                    viewerImageList={incomingImageViewerList}
                    className="h-8 w-8 rounded object-cover"
                    draggable={false}
                  />
                  <span>{item.label}</span>
                </button>
              ))}
            </div>
          </div>
        )}
      </div>

      <div className="mt-2 flex shrink-0 items-center gap-1">
        <ModelParamsControls
          imageModels={imageModels}
          selectedModel={imageParamsControlModel}
          resolutionOptions={resolutionOptions}
          selectedResolution={selectedResolution}
          selectedAspectRatio={selectedAspectRatio}
          aspectRatioOptions={aspectRatioOptions}
          expandDreaminaVersions
          onModelChange={(modelId, version) => {
            setLastSelectedModelId('image', modelId);
            updateNodeData(id, {
              model: modelId,
              ...((modelId !== selectedModel.id || version) && {
                extraParams: {
                  ...(modelId !== selectedModel.id ? resetImageSelection(data.extraParams) : data.extraParams),
                  ...(version ? { model_version: version } : {}),
                },
              }),
              generationError: null,
              generationErrorDetails: null,
            });
          }}
          onResolutionChange={(resolution) => {
            updateNodeData(id, { size: resolution as ImageSize });
            setGlobalMediaOutputDefaults({ imageResolution: resolution });
          }
          }
          onAspectRatioChange={(aspectRatio) => {
            updateNodeData(id, { requestAspectRatio: aspectRatio });
            if (aspectRatio !== AUTO_REQUEST_ASPECT_RATIO) setGlobalMediaOutputDefaults({ imageAspectRatio: aspectRatio });
          }
          }
          extraParams={data.extraParams}
          onExtraParamChange={(key, value) =>
            updateNodeData(id, {
              extraParams: {
                ...(data.extraParams ?? {}),
                [key]: value,
              },
            })
          }
          webSearchEnabled={webSearchEnabled}
          onWebSearchToggle={(enabled) =>
            updateNodeData(id, {
              extraParams: {
                ...(data.extraParams ?? {}),
                enable_web_search: enabled,
              },
            })
          }
          triggerSize="sm"
          showProviderName={false}
          chipClassName={NODE_CONTROL_CHIP_CLASS}
          modelChipClassName={NODE_CONTROL_MODEL_CHIP_CLASS}
          paramsChipClassName={NODE_CONTROL_PARAMS_CHIP_CLASS}
        />

        {imageVersionParam?.options?.length ? (
          <div className="relative shrink-0">
            <button
              type="button"
              className={`${NODE_CONTROL_CHIP_CLASS} inline-flex items-center gap-1 rounded-md px-1.5 text-[10px] font-semibold text-white/78 transition-colors hover:bg-white/[0.07] hover:text-white`}
              onClick={(event) => {
                event.stopPropagation();
                setShowBatchSizeMenu(false);
                setShowImageVersionMenu((value) => !value);
              }}
            >
              <span>{selectedImageVersionLabel}</span>
            </button>
            {showImageVersionMenu ? (
              <div
                data-canvas-editor-popover="true"
                className="absolute left-0 bottom-full z-[90] mb-1.5 min-w-[92px] rounded-xl border border-white/10 bg-[#0b0d12] p-1.5 shadow-[0_18px_54px_rgba(0,0,0,0.72)]"
              >
                {imageVersionParam.options.map((option) => (
                  <button
                    key={option.value}
                    type="button"
                    className={`flex h-8 w-full items-center rounded-lg px-2 text-left text-[10px] font-semibold transition-colors ${
                      option.value === selectedImageVersionValue
                        ? 'bg-white/12 text-white'
                        : 'text-white/50 hover:bg-white/[0.07] hover:text-white/82'
                    }`}
                    onClick={(event) => {
                      event.stopPropagation();
                      updateNodeData(id, {
                        extraParams: normalizeImageQuality(selectedModel, {
                          ...(data.extraParams ?? {}),
                          [imageVersionParam.key]: option.value,
                        }),
                      });
                      setShowImageVersionMenu(false);
                    }}
                  >
                    {option.label}
                  </button>
                ))}
              </div>
            ) : null}
          </div>
        ) : null}

        <div className="ml-auto" />

        {batchSizeOptions.length > 1 ? (
          <div className="relative shrink-0">
            <button
              type="button"
              className={`${NODE_CONTROL_CHIP_CLASS} inline-flex items-center gap-1 rounded-md px-1.5 text-[10px] font-semibold text-white/78 transition-colors hover:bg-white/[0.07] hover:text-white`}
              onClick={(event) => {
                event.stopPropagation();
                setShowImageVersionMenu(false);
                setShowBatchSizeMenu((value) => !value);
              }}
            >
              <span>{resolvedBatchSize}x</span>
            </button>
            {showBatchSizeMenu ? (
              <div
                data-canvas-editor-popover="true"
                className="absolute right-0 bottom-full z-[90] mb-1.5 min-w-[72px] rounded-xl border border-white/10 bg-[#0b0d12] p-1.5 shadow-[0_18px_54px_rgba(0,0,0,0.72)]"
              >
                {batchSizeOptions.map((value) => (
                  <button
                    key={value}
                    type="button"
                    className={`flex h-8 w-full items-center rounded-lg px-2 text-left text-[10px] font-semibold transition-colors ${
                      value === selectedBatchSize
                        ? 'bg-white/12 text-white'
                        : 'text-white/50 hover:bg-white/[0.07] hover:text-white/82'
                    }`}
                    onClick={(event) => {
                      event.stopPropagation();
                      updateNodeData(id, {
                        extraParams: {
                          ...(data.extraParams ?? {}),
                          batchSize: value,
                        },
                      });
                      setShowBatchSizeMenu(false);
                    }}
                  >
                    {value}x
                  </button>
                ))}
              </div>
            ) : null}
          </div>
        ) : null}

        <RetrieveImageButton id={id} data={data} />
        {modelPrice.show && modelPrice.label ? <NodePriceBadge label={modelPrice.label} title={modelPrice.title} /> : null}
        <UiButton
          onClick={(event) => {
            event.stopPropagation();
            void handleGenerate();
          }}
          variant="primary"
          title="生成"
          aria-label="生成"
          disabled={data.isGenerating || !canGenerate}
          className={`shrink-0 ${NODE_CONTROL_GENERATE_BUTTON_CLASS}`}
        >
          {data.isGenerating ? (
            <Sparkles className={`${NODE_CONTROL_GENERATE_ICON_CLASS} animate-spin`} strokeWidth={2.8} />
          ) : (
            <ArrowUp className={NODE_CONTROL_GENERATE_ICON_CLASS} strokeWidth={2.6} />
          )}
        </UiButton>
      </div>
      </div>
      )}

      <Handle
        type="target"
        id="target"
        position={Position.Left}
        className="!h-2 !w-2 !border-surface-dark !bg-accent !pointer-events-auto !z-[1000]"
      />
      <Handle
        type="source"
        id="source"
        position={Position.Right}
        className="!h-2 !w-2 !border-surface-dark !bg-accent !pointer-events-auto !z-[1000]"
      />
      <NodeResizeHandle
        minWidth={IMAGE_EDIT_NODE_MIN_WIDTH}
        minHeight={IMAGE_EDIT_NODE_MIN_HEIGHT}
        maxWidth={IMAGE_EDIT_NODE_MAX_WIDTH}
        maxHeight={IMAGE_EDIT_NODE_MAX_HEIGHT}
      />
    </div>
  );
});

ImageEditNode.displayName = 'ImageEditNode';
