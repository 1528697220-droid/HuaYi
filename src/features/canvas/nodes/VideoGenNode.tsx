import {
  type ChangeEvent,
  type KeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  memo,
  useState,
  useCallback,
  useEffect,
  useMemo,
  useRef,
} from 'react';
import { createPortal } from 'react-dom';
import { Handle, Position, useUpdateNodeInternals, type NodeProps } from '@xyflow/react';
import { ArrowRight, ArrowUp, Camera, Clock3, Download, Expand, Mic2, Minimize2, Music, Pause, Play, Plus, Settings2, Sparkles, Video as VideoIcon, Volume2, VolumeX, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { isTauri } from '@tauri-apps/api/core';

import {
  AUTO_REQUEST_ASPECT_RATIO,
  CANVAS_NODE_TYPES,
  type CanvasEdge,
  type CanvasNode,
  type VideoGenNodeData,
} from '@/features/canvas/domain/canvasNodes';
import { resolveNodeDisplayName } from '@/features/canvas/domain/nodeDisplay';
import { NodeHeader, NODE_HEADER_FLOATING_POSITION_CLASS } from '@/features/canvas/ui/NodeHeader';
import { NodeResizeHandle } from '@/features/canvas/ui/NodeResizeHandle';
import { NodeStatusBadge } from '@/features/canvas/ui/NodeStatusBadge';
import {
  canvasAiGateway,
  canvasNodeFactory,
  graphImageResolver,
} from '@/features/canvas/application/canvasServices';
import { resolveErrorContent, showErrorDialog } from '@/features/canvas/application/errorDialog';
import {
  prepareNodeImageFromFile,
  reduceAspectRatio,
  resolveOriginalFirstImageDisplayUrl,
  resolveImageDisplayUrl,
  resolvePreviewFirstImageDisplayUrl,
} from '@/features/canvas/application/imageData';
import { resolveMediaCardDisplaySize } from '@/features/canvas/application/imageNodeSizing';
import {
  CURRENT_RUNTIME_SESSION_ID,
  getRuntimeDiagnostics,
  type GenerationDebugContext,
} from '@/features/canvas/application/generationErrorReport';
import { beginSubmission } from '@/features/canvas/application/generationSubmission';
import {
  DEFAULT_VIDEO_MODEL_ID,
  buildProviderRuntimeExtraParams,
  getVideoModel,
  listVideoModels,
  resolveVideoModelCapability,
  resolveVideoModelDurationRange,
  resolveVideoModelResolutions,
  resolveVideoModeInputLimits,
  type ExtraParamDefinition,
  type VideoModelDefinition,
} from '@/features/canvas/models';
import { resolveNodeReferences } from '@/features/canvas/application/nodeReference';
import {
  appendDramaWorkflowStyle,
  expandDramaWorkflowStyleTags,
  shouldAppendDramaWorkflowStyle,
} from '@/features/canvas/application/workflowStyle';
import {
  collectRoleVoiceSources,
  detectSpeakingRoleVoiceSources,
  promptIncludesRoleVoiceMention,
  rewritePromptWithDetectedRoleVoices,
} from '@/features/canvas/application/roleVoiceBinding';
import {
  insertReferenceToken,
  removeTextRange,
  type TextRange,
} from '@/features/canvas/application/referenceTokenEditing';
import {
  NODE_CONTROL_CHIP_CLASS,
  NODE_CONTROL_GENERATE_BUTTON_CLASS,
  NODE_CONTROL_GENERATE_ICON_CLASS,
  NODE_CONTROL_MODEL_CHIP_CLASS,
  NODE_CONTROL_PARAMS_CHIP_CLASS,
} from '@/features/canvas/ui/nodeControlStyles';
import { UiButton } from '@/components/ui';
import { ModelParamsControls } from '@/features/canvas/ui/ModelParamsControls';
import { CanvasNodeImage } from '@/features/canvas/ui/CanvasNodeImage';
import { NodePriceBadge } from '@/features/canvas/ui/NodePriceBadge';
import { VideoModeChip } from '@/features/canvas/ui/VideoModeChip';
import { useModelPriceLabel } from '@/features/canvas/pricing/useModelPriceLabel';
import { jikReferencePrompt } from '@/features/canvas/models/media/jik/videoReferences';
import { persistImageBinary, persistImageSource, saveImageSourceWithDialog } from '@/commands/image';
import { useCanvasStore } from '@/stores/canvasStore';
import { getProviderApiKey, useSettingsStore } from '@/stores/settingsStore';
import {
  appendNodePayload,
  collectDirectUpstreamPayload,
  type UpstreamNodePayload,
} from '@/features/canvas/workflow/workflowData';

type VideoGenNodeProps = NodeProps & {
  id: string;
  data: VideoGenNodeData;
  selected?: boolean;
};

const VIDEO_GEN_NODE_MIN_WIDTH = 96;
const VIDEO_GEN_NODE_MIN_HEIGHT = 96;
const VIDEO_GEN_NODE_MAX_WIDTH = 1000;
const VIDEO_GEN_NODE_MAX_HEIGHT = 1200;
const VIDEO_GEN_NODE_DEFAULT_WIDTH = 288;
const VIDEO_REFERENCE_PICKER_FALLBACK_ANCHOR = { left: 8, top: 8 };
const VIDEO_REFERENCE_PICKER_X_OFFSET_PX = 6;
const VIDEO_REFERENCE_PICKER_Y_OFFSET_PX = 22;
const VIDEO_VOICE_PREVIEW_POPOVER_OFFSET_X_PX = 10;
const VIDEO_VOICE_PREVIEW_POPOVER_OFFSET_Y_PX = 12;
const VIDEO_ICON_STROKE_WIDTH = 2.25;
const VIDEO_INLINE_VERSION_PARAM_KEYS = new Set([
  'rh_veo3_channel',
  'rh_seedance_2_model',
  'rh_hailuo_23_quality',
  'rh_hailuo_02_quality',
  'mart_model_variant',
  'apilio_video_variant',
  // 即梦 CLI 的 model_version（seedance2.0 / 2.0_vip / 2.5…）：版本决定清晰度与时长上限，
  // 由主模型菜单选取，额外参数中不再重复。
  'model_version',
]);
const VIDEO_INLINE_MODE_PARAM_KEYS = new Set([
  'rh_seedance_2_mode',
  'happyhorse_mode',
  'wan27_mode',
  'kling_v3_omni_mode',
  'generation_type',
  'vidu_q3_generation_mode',
]);

const VIDEO_EXTERNAL_MODE_PARAM_BY_MODEL_ID: Record<string, string> = {
  'agnes/agnes-video-v2.0': 'agnes_video_mode',
};

function isFlexibleVideoAspectRatio(value: string | null | undefined): boolean {
  const normalized = value?.trim().toLowerCase();
  return !normalized || normalized === 'auto' || normalized === 'adaptive';
}

function normalizeBooleanExtraParamValue(value: unknown): boolean {
  if (typeof value === 'boolean') {
    return value;
  }
  if (typeof value === 'number') {
    return value !== 0;
  }
  if (typeof value === 'string') {
    const normalized = value.trim().toLowerCase();
    if (['false', '0', 'no', 'off', '否'].includes(normalized)) {
      return false;
    }
    if (['true', '1', 'yes', 'on', '是'].includes(normalized)) {
      return true;
    }
  }
  return Boolean(value);
}
type VideoFrameCaptureMode = 'current' | 'first' | 'last';

type VideoPlaybackState = {
  paused: boolean;
  muted: boolean;
  currentTime: number;
  duration: number;
  progress: number;
  canPlay: boolean;
};

type PromptVoicePreviewPopover = {
  label: string;
  previewUrl?: string;
  left: number;
  top: number;
};

type VoicePreviewStatus = 'idle' | 'loading' | 'playing' | 'error';

type VoicePreviewState = {
  status: VoicePreviewStatus;
  label?: string;
  source?: string;
  message?: string;
};

type ReferenceHoverPreview = {
  key: string;
  kind: 'image' | 'video';
  src: string;
  label: string;
  left: number;
  top: number;
  placement: 'above' | 'below';
};

const VIDEO_FRAME_CAPTURE_OPTIONS: Array<{ mode: VideoFrameCaptureMode; label: string; loadingLabel: string }> = [
  { mode: 'current', label: '截取当前帧', loadingLabel: '正在截取当前帧...' },
  { mode: 'first', label: '截取首帧', loadingLabel: '正在截取首帧...' },
  { mode: 'last', label: '截取尾帧', loadingLabel: '正在截取尾帧...' },
];

function uniqueImageUrls(images: string[]): string[] {
  return Array.from(new Set(images.map((item) => item.trim()).filter(Boolean)));
}

function uniqueStrings(values: string[]): string[] {
  return Array.from(new Set(values.map((item) => item.trim()).filter(Boolean)));
}

function createEmptyUpstreamPayload(): UpstreamNodePayload {
  return {
    texts: [],
    images: [],
    videos: [],
    audios: [],
    projectSettings: [],
    scripts: [],
    shotPrompts: [],
    dialogues: [],
  };
}

function resolveAudioReferenceTitle(node: CanvasNode): string {
  const dataRecord = node.data as Record<string, unknown>;
  const displayName = typeof dataRecord.displayName === 'string' ? dataRecord.displayName.trim() : '';
  if (displayName) {
    return displayName;
  }
  const sourceFileName = typeof dataRecord.sourceFileName === 'string' ? dataRecord.sourceFileName.trim() : '';
  if (sourceFileName) {
    return sourceFileName;
  }
  return resolveNodeDisplayName(node.type as typeof node.type, node.data) || '音频';
}

function resolvePlayableAudioSource(source: string): string {
  const playableSource = resolveImageDisplayUrl(source.trim());
  if (typeof window === 'undefined') {
    return playableSource;
  }
  return new URL(playableSource, window.location.href).href;
}

function stripVoiceFileExtension(label: string): string {
  return label.trim().replace(/\.(?:mp3|wav|m4a|aac|flac|ogg|opus|wma)$/iu, '').trim();
}

function isVoicePreviewMentionLabel(label: string): boolean {
  return label.trim().replace(/^@/u, '').endsWith('音色');
}

function collectVoicePreviewAliases(...labels: Array<string | null | undefined>): string[] {
  const aliases: string[] = [];

  labels.forEach((label) => {
    const trimmed = String(label ?? '').trim().replace(/^@/u, '');
    if (!trimmed) {
      return;
    }

    const withoutExtension = stripVoiceFileExtension(trimmed);
    const bases = uniqueStrings([trimmed, withoutExtension]);
    bases.forEach((base) => {
      if (base.endsWith('音色')) {
        aliases.push(base);
      } else {
        aliases.push(`${base}音色`);
      }
    });
  });

  return uniqueStrings(aliases).filter(isVoicePreviewMentionLabel);
}

function addVoicePreviewAliases(
  previewByLabel: Map<string, string>,
  previewUrl: string | null | undefined,
  ...labels: Array<string | null | undefined>
): void {
  const resolvedPreviewUrl = previewUrl?.trim();
  if (!resolvedPreviewUrl) {
    return;
  }

  collectVoicePreviewAliases(...labels).forEach((alias) => {
    if (!previewByLabel.has(alias)) {
      previewByLabel.set(alias, resolvedPreviewUrl);
    }
  });
}

const VIDEO_GRAPH_SIGNATURE_SEPARATOR = '\u001e';
const VIDEO_GRAPH_FIELD_SEPARATOR = '\u001f';

function compactSignatureValue(value: unknown, depth = 0): string {
  if (value == null) {
    return '';
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    return `${trimmed.length}:${trimmed.slice(0, 72)}:${trimmed.slice(-32)}`;
  }
  if (typeof value === 'number' || typeof value === 'boolean') {
    return String(value);
  }
  if (depth >= 2) {
    return Array.isArray(value) ? `array:${value.length}` : 'object';
  }
  if (Array.isArray(value)) {
    return `array:${value.length}:[${value
      .slice(0, 16)
      .map((item) => compactSignatureValue(item, depth + 1))
      .join(',')}]`;
  }
  if (typeof value === 'object') {
    return Object.entries(value as Record<string, unknown>)
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([key, item]) => `${key}:${compactSignatureValue(item, depth + 1)}`)
      .join(',');
  }
  return '';
}

function buildVideoGraphSubscriptionSignature(nodes: CanvasNode[], edges: CanvasEdge[]): string {
  const edgeSignature = edges
    .map((edge) => [edge.id, edge.source, edge.target, edge.sourceHandle ?? '', edge.targetHandle ?? ''].join(VIDEO_GRAPH_FIELD_SEPARATOR))
    .join(VIDEO_GRAPH_SIGNATURE_SEPARATOR);
  const nodeSignature = nodes
    .map((node) => [
      node.id,
      node.type,
      compactSignatureValue(node.data),
    ].join(VIDEO_GRAPH_FIELD_SEPARATOR))
    .join(VIDEO_GRAPH_SIGNATURE_SEPARATOR);
  return `${edgeSignature}${VIDEO_GRAPH_SIGNATURE_SEPARATOR}${nodeSignature}`;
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

function resolveReferencePickerAnchor(
  container: HTMLElement | null,
  textarea: HTMLTextAreaElement,
  caretIndex: number
): { left: number; top: number } {
  if (!container) {
    return VIDEO_REFERENCE_PICKER_FALLBACK_ANCHOR;
  }

  const containerRect = container.getBoundingClientRect();
  const caretRect = getTextareaCaretOffset(textarea, caretIndex);
  if (!caretRect) {
    return VIDEO_REFERENCE_PICKER_FALLBACK_ANCHOR;
  }

  return {
    left: Math.max(0, caretRect.left - containerRect.left + VIDEO_REFERENCE_PICKER_X_OFFSET_PX),
    top: Math.max(0, caretRect.top - containerRect.top + VIDEO_REFERENCE_PICKER_Y_OFFSET_PX),
  };
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function findVideoReferenceTokenRanges(text: string, referenceLabels: string[]): TextRange[] {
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

function removeReferenceTokensByLabels(text: string, labels: string[]): string {
  let nextText = text;
  const sortedLabels = uniqueStrings(labels).sort((left, right) => right.length - left.length);
  sortedLabels.forEach((label) => {
    nextText = nextText
      .replace(new RegExp(`\\s*@${escapeRegExp(label)}(?=\\s|$|[，,。；;！!？?])`, 'gu'), '')
      .replace(new RegExp(`@${escapeRegExp(label)}\\s*`, 'gu'), '');
  });
  return nextText.replace(/[ \t]{2,}/gu, ' ').trim();
}

function extractVideoVoiceMentionLabels(prompt: string): string[] {
  const labels: string[] = [];
  const mentionPattern = /@([^\s@，,。；;！!？?\n\r"'“”‘’「」『』（）()【】[\]{}]+音色)/gu;
  let match: RegExpExecArray | null;
  while ((match = mentionPattern.exec(prompt)) !== null) {
    const label = match[1]?.trim();
    if (label) {
      labels.push(label);
    }
  }
  return uniqueStrings(labels);
}

function findVideoReferenceTokenRangeAtPoint(
  textarea: HTMLTextAreaElement,
  text: string,
  referenceLabels: string[],
  clientX: number,
  clientY: number
): { range: TextRange; label: string } | null {
  const ranges = findVideoReferenceTokenRanges(text, referenceLabels);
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
  try {
    const tokenElements = Array.from(mirror.querySelectorAll<HTMLSpanElement>('span[data-range-index]'));
    for (const tokenElement of tokenElements) {
      const rangeIndex = Number(tokenElement.dataset.rangeIndex ?? '-1');
      const tokenRange = ranges[rangeIndex];
      if (!tokenRange) {
        continue;
      }
      const tokenLabel = text.slice(tokenRange.start + 1, tokenRange.end);
      for (const rect of Array.from(tokenElement.getClientRects())) {
        if (
          clientX >= rect.left
          && clientX <= rect.right
          && clientY >= rect.top
          && clientY <= rect.bottom
        ) {
          return { range: tokenRange, label: tokenLabel };
        }
      }
    }
  } finally {
    document.body.removeChild(mirror);
  }

  return null;
}

function resolveVideoReferenceAwareDeleteRange(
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
  const tokenRanges = findVideoReferenceTokenRanges(text, referenceLabels).map((range) => ({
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

function renderVideoPromptWithReferenceHighlights(
  prompt: string,
  referenceLabels: string[],
  voiceReferenceLabels: Set<string> = new Set(),
  playableVoiceReferenceLabels: Set<string> = new Set(),
  onVoiceReferenceClick?: (label: string) => void
) {
  if (!prompt) {
    return ' ';
  }

  const ranges = findVideoReferenceTokenRanges(prompt, referenceLabels);
  if (ranges.length === 0) {
    return prompt;
  }

  const segments: Array<string | JSX.Element> = [];
  let lastIndex = 0;
  ranges.forEach((range, index) => {
    if (range.start < lastIndex) {
      return;
    }
    if (range.start > lastIndex) {
      segments.push(prompt.slice(lastIndex, range.start));
    }
    const tokenText = prompt.slice(range.start, range.end);
    const tokenLabel = tokenText.startsWith('@') ? tokenText.slice(1) : tokenText;
    const isVoiceReference = voiceReferenceLabels.has(tokenLabel);
    const isPlayableVoiceReference = isVoiceReference && playableVoiceReferenceLabels.has(tokenLabel);
    segments.push(
      <span
        key={`video-ref-${range.start}-${index}`}
        className={isPlayableVoiceReference
          ? 'pointer-events-auto cursor-pointer text-[#60a5fa] underline decoration-[#60a5fa]/50 underline-offset-2 hover:text-[#93c5fd]'
          : isVoiceReference
            ? 'pointer-events-auto cursor-help text-white/42 underline decoration-white/25 decoration-dashed underline-offset-2'
          : 'text-[#3b82f6]'}
        title={isPlayableVoiceReference ? '点击试听 / 停止音色' : isVoiceReference ? '未找到可试听音频' : undefined}
        onMouseDown={isVoiceReference ? (event) => {
          event.preventDefault();
          event.stopPropagation();
        } : undefined}
        onClick={isVoiceReference ? (event) => {
          event.preventDefault();
          event.stopPropagation();
          onVoiceReferenceClick?.(tokenLabel);
        } : undefined}
      >
        {tokenText}
      </span>
    );
    lastIndex = range.end;
  });

  if (lastIndex < prompt.length) {
    segments.push(prompt.slice(lastIndex));
  }

  return segments;
}

function sanitizeMediaDownloadFileName(name: string): string {
  const sanitized = name.trim().replace(/[\\/:*?"<>|]+/g, '-').replace(/\s+/g, ' ').replace(/^\.+|\.+$/g, '');
  return sanitized || 'video';
}

function guessVideoExtensionFromSource(source: string): string {
  const dataMime = source.match(/^data:([^;,]+)/iu)?.[1]?.toLowerCase();
  if (dataMime) {
    if (dataMime.includes('webm')) {
      return 'webm';
    }
    if (dataMime.includes('quicktime')) {
      return 'mov';
    }
    if (dataMime.includes('x-m4v')) {
      return 'm4v';
    }
    if (dataMime.includes('mp4')) {
      return 'mp4';
    }
  }
  const clean = source.split('#')[0]?.split('?')[0] ?? source;
  const match = clean.match(/\.([a-z0-9]{2,5})$/iu);
  const ext = match?.[1]?.toLowerCase();
  if (ext && ['mp4', 'webm', 'mov', 'm4v', 'avi', 'mkv'].includes(ext)) {
    return ext;
  }
  return 'mp4';
}

function ensureFileExtension(fileName: string, extension: string): string {
  const currentExt = fileName.match(/\.([a-z0-9]{2,5})$/iu)?.[1]?.toLowerCase();
  return currentExt && ['mp4', 'webm', 'mov', 'm4v', 'avi', 'mkv'].includes(currentExt)
    ? fileName
    : `${fileName}.${extension}`;
}

async function downloadMediaInBrowser(source: string, fileName: string): Promise<void> {
  let objectUrl: string | null = null;
  let href = source;
  try {
    if (!source.startsWith('data:') && !source.startsWith('blob:')) {
      const response = await fetch(source);
      if (response.ok) {
        const blob = await response.blob();
        if (blob.size > 0) {
          objectUrl = URL.createObjectURL(blob);
          href = objectUrl;
        }
      }
    }
  } catch {
    // Cross-origin downloads may not be fetchable in browser preview; fall back to direct link.
  }

  const link = document.createElement('a');
  link.href = href;
  link.download = fileName;
  link.rel = 'noopener';
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  if (objectUrl) {
    window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
  }
}

function isImageToVideoModelId(modelId: string): boolean {
  const normalized = modelId.toLowerCase();
  return /(^|[-_/])i2v($|[-_/])|image[-_/]?to[-_/]?video|img2video/u.test(normalized);
}

function isHappyHorseVideoModel(model: { providerId: string; defaultExtraParams?: Record<string, unknown> }): boolean {
  return model.providerId === 'runninghub'
    && model.defaultExtraParams?.runninghub_request_model === 'alibaba/happyhorse-1.0';
}

function getRunningHubVideoModeExtraParams(
  model: { providerId: string; defaultExtraParams?: Record<string, unknown> },
  mode: string
): Record<string, unknown> {
  if (model.providerId !== 'runninghub') {
    return {};
  }
  const requestModel = String(model.defaultExtraParams?.runninghub_request_model ?? '');
  if (requestModel === 'alibaba/happyhorse-1.0') {
    return { happyhorse_mode: mode };
  }
  if (requestModel === 'kling-video-o3-std') {
    return { kling_v3_omni_mode: mode };
  }
  if (requestModel === 'alibaba/wan-2.7') {
    return { wan27_mode: mode };
  }
  if (requestModel === 'rhart-video-v3.1-fast') {
    const generationType = mode === 'image_reference'
      ? 'reference'
      : mode === 'video_extend'
        ? 'extend'
        : 'frame';
    return { generation_type: generationType };
  }
  if (requestModel === 'rhart-video/sparkvideo-2.0-fast') {
    const seedanceMode = mode === 'universal_reference'
      ? 'multimodal2video'
      : mode === 'first_last_frame'
        ? 'frames2video'
        : mode === 'image_to_video'
          ? 'image2video'
          : 'text2video';
    return { rh_seedance_2_mode: seedanceMode };
  }
  return {};
}

function getMartVideoModeExtraParams(model: { providerId: string; id: string }, mode: string): Record<string, unknown> {
  if (model.providerId !== 'mart') {
    return {};
  }
  if (model.id === 'mart/veo3') {
    return { generation_type: mode === 'image_reference' ? 'reference' : 'frame' };
  }
  if (model.id === 'mart/wan2.7') {
    if (mode === 'video_extend') return { wan27_mode: 'video' };
    if (mode === 'reference_video') return { wan27_mode: 'reference' };
    if (mode === 'video_edit') return { wan27_mode: 'edit' };
    return { wan27_mode: 'image' };
  }
  if (model.id === 'mart/kling-v3-omni') {
    if (mode === 'reference_video') return { kling_v3_omni_mode: 'reference' };
    if (mode === 'video_edit') return { kling_v3_omni_mode: 'edit' };
    return { kling_v3_omni_mode: 'image' };
  }
  if (model.id === 'mart/vidu-q3') {
    return { vidu_q3_generation_mode: mode === 'reference_video' ? 'reference' : 'video' };
  }
  return {};
}

function resolveResolutionAwareVideoDurationBounds(
  model: { id: string; providerId: string; maxDurationSeconds?: number; minDurationSeconds?: number },
  resolution: string,
  extraParams?: Record<string, unknown>
): { minDurationSeconds?: number; maxDurationSeconds?: number } {
  if (model.providerId !== 'mart') {
    // 非中转站（含本机即梦 CLI）：让模型自己按版本决定范围（seedance2.5 可到 30 秒），
    // 没有版本差异的模型回退到模型自身的 min/max。
    return resolveVideoModelDurationRange(
      model as VideoModelDefinition,
      { extraParams }
    );
  }

  const normalizedResolution = resolution.trim().toLowerCase();
  if (model.id === 'mart/hailuo-02' && normalizedResolution === '1080p') {
    return { minDurationSeconds: 5, maxDurationSeconds: 5 };
  }
  if (model.id === 'mart/hailuo-2.3' && normalizedResolution === '1080p') {
    return { minDurationSeconds: 6, maxDurationSeconds: 6 };
  }

  return {
    minDurationSeconds: model.minDurationSeconds,
    maxDurationSeconds: model.maxDurationSeconds,
  };
}

function describeVideoElementError(video: HTMLVideoElement, fallback: string): string {
  const mediaError = video.error;
  if (!mediaError) {
    return fallback;
  }
  const detail = (() => {
    switch (mediaError.code) {
      case MediaError.MEDIA_ERR_ABORTED:
        return '视频加载被中断';
      case MediaError.MEDIA_ERR_NETWORK:
        return '视频网络加载失败';
      case MediaError.MEDIA_ERR_DECODE:
        return '视频解码失败，当前系统播放器可能不支持该编码';
      case MediaError.MEDIA_ERR_SRC_NOT_SUPPORTED:
        return '视频地址或格式不受支持';
      default:
        return `视频错误码 ${mediaError.code}`;
    }
  })();
  return `${fallback}：${detail}`;
}

function formatVideoPlaybackTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) {
    return '0:00';
  }
  const totalSeconds = Math.max(0, Math.floor(seconds));
  const minutes = Math.floor(totalSeconds / 60);
  const remainingSeconds = totalSeconds % 60;
  return `${minutes}:${String(remainingSeconds).padStart(2, '0')}`;
}

function getVideoElementPlaybackState(video: HTMLVideoElement | null): VideoPlaybackState {
  const duration = video && Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 0;
  const currentTime = video && Number.isFinite(video.currentTime) && video.currentTime > 0 ? video.currentTime : 0;
  const progress = duration > 0 ? Math.min(1, Math.max(0, currentTime / duration)) : 0;
  return {
    paused: video ? video.paused : true,
    muted: video ? video.muted : false,
    currentTime,
    duration,
    progress,
    canPlay: Boolean(video && video.readyState >= 2),
  };
}

async function readBlobBytes(blob: Blob): Promise<Uint8Array> {
  return new Uint8Array(await blob.arrayBuffer());
}

interface RoleVoiceBinding {
  nodeId: string;
  imageUrl: string;
  voiceUrl?: string;
  voicePresetId?: string;
  voicePresetName?: string;
  voicePresetPreviewUrl?: string;
  voiceLabel: string;
}

function collectRoleVoiceBindings(input: {
  nodeId: string;
  prompt: string;
  nodes: CanvasNode[];
  edges: CanvasEdge[];
}): RoleVoiceBinding[] {
  const nodeMap = new Map(input.nodes.map((node) => [node.id, node] as const));
  // 音色必须是显式的「@角色音色」引用才绑定。
  // 只连接了图片 / 资产图片时，不应自动把卡里绑定的音色也带到视频卡。
  const mentionedRoleVoiceIds = collectRoleVoiceSources(input.nodes)
    .filter((source) =>
      promptIncludesRoleVoiceMention(input.prompt, source.roleName)
    )
    .map((source) => source.nodeId);
  const candidateIds = Array.from(new Set(mentionedRoleVoiceIds));

  return candidateIds.flatMap((nodeId) => {
    const node = nodeMap.get(nodeId);
    if (!node) {
      return [];
    }
    const data = node.data as Record<string, unknown>;
    const imageUrl = typeof data.imageUrl === 'string' ? data.imageUrl.trim() : '';
    const voiceUrl = typeof data.voiceUrl === 'string' ? data.voiceUrl.trim() : '';
    const voicePresetId = typeof data.voicePresetId === 'string' ? data.voicePresetId.trim() : '';
    const voicePresetName = typeof data.voicePresetName === 'string' ? data.voicePresetName.trim() : '';
    const voicePresetPreviewUrl = typeof data.voicePresetPreviewUrl === 'string'
      ? data.voicePresetPreviewUrl.trim()
      : '';
    const voiceFileName = typeof data.voiceFileName === 'string' ? data.voiceFileName.trim() : '';
    if (!imageUrl || (!voiceUrl && !voicePresetPreviewUrl)) {
      return [];
    }
    return [{
      nodeId,
      imageUrl,
      ...(voiceUrl ? { voiceUrl } : {}),
      ...(voicePresetId ? { voicePresetId } : {}),
      ...(voicePresetName ? { voicePresetName } : {}),
      ...(voicePresetPreviewUrl ? { voicePresetPreviewUrl } : {}),
      voiceLabel: voicePresetName || voiceFileName || '\u97f3\u8272',
    }];
  });
}

function collectVoiceBindingForVideo(input: {
  nodeId: string;
  prompt: string;
  nodes: CanvasNode[];
  edges: CanvasEdge[];
}): Record<string, unknown> {
  const [binding] = collectRoleVoiceBindings(input);
  if (binding) {
    const bindingAudio = binding.voiceUrl?.trim() || binding.voicePresetPreviewUrl?.trim() || '';
    return {
      bound_voice_node_id: binding.nodeId,
      ...(bindingAudio ? {
        reference_voice: bindingAudio,
        voice_url: bindingAudio,
        reference_audio: bindingAudio,
        audio_url: bindingAudio,
      } : {}),
      ...(binding.voicePresetId ? { voice_preset_id: binding.voicePresetId } : {}),
      ...(binding.voicePresetName ? { voice_preset_name: binding.voicePresetName } : {}),
    };
  }
  return {};
}

export const VideoGenNode = memo(({ id, data, selected, width, height }: VideoGenNodeProps) => {
  const { t } = useTranslation();
  const updateNodeInternals = useUpdateNodeInternals();
  const [, setError] = useState<string | null>(null);
  const [promptDraft, setPromptDraft] = useState(() => data.prompt ?? '');
  const [isEditorOpen, setIsEditorOpen] = useState(false);
  const [isEditorExpanded, setIsEditorExpanded] = useState(false);
  const [showVideoModeMenu, setShowVideoModeMenu] = useState(false);
  const [showVideoVersionMenu, setShowVideoVersionMenu] = useState(false);
  const [showAdvancedSettings, setShowAdvancedSettings] = useState(false);
  const [showFrameCaptureMenu, setShowFrameCaptureMenu] = useState(false);
  const [capturingFrameMode, setCapturingFrameMode] = useState<VideoFrameCaptureMode | null>(null);
  const [playbackState, setPlaybackState] = useState<VideoPlaybackState>(() => getVideoElementPlaybackState(null));
  const [promptVoicePreviewPopover, setPromptVoicePreviewPopover] = useState<PromptVoicePreviewPopover | null>(null);
  const [voicePreviewState, setVoicePreviewStateInternal] = useState<VoicePreviewState>({ status: 'idle' });
  const rootRef = useRef<HTMLDivElement>(null);
  const editorRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const progressBarRef = useRef<HTMLDivElement>(null);
  const progressDragRef = useRef(false);
  const voicePreviewRef = useRef<HTMLAudioElement | null>(null);
  const voicePreviewCacheRef = useRef<Map<string, HTMLAudioElement>>(new Map());
  const activeVoicePreviewAudioRef = useRef<HTMLAudioElement | null>(null);
  const activePromptVoicePreviewLabelRef = useRef<string | null>(null);
  const voicePreviewStateRef = useRef<VoicePreviewState>({ status: 'idle' });
  const previousUpstreamRoleVoiceNodeIdsRef = useRef<Set<string>>(new Set());
  const promptDraftRef = useRef(promptDraft);
  const generationSubmitInFlightRef = useRef(false);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const promptAreaRef = useRef<HTMLLabelElement>(null);
  const promptHighlightRef = useRef<HTMLDivElement>(null);
  const referenceInputRef = useRef<HTMLInputElement>(null);

  const setVoicePreviewState = useCallback((nextState: VoicePreviewState) => {
    voicePreviewStateRef.current = nextState;
    setVoicePreviewStateInternal(nextState);
  }, []);

  const [showReferencePicker, setShowReferencePicker] = useState(false);
  const [referencePickerCursor, setReferencePickerCursor] = useState<number | null>(null);
  const [referencePickerActiveIndex, setReferencePickerActiveIndex] = useState(0);
  const [referencePickerAnchor, setReferencePickerAnchor] = useState(VIDEO_REFERENCE_PICKER_FALLBACK_ANCHOR);
  const [referenceHoverPreview, setReferenceHoverPreview] = useState<ReferenceHoverPreview | null>(null);

  const updateNodeData = useCanvasStore((state) => state.updateNodeData);
  const pendingVideoId = data.generationUnconfirmed && Array.isArray(data.generationUnconfirmedJobIds)
    && typeof data.generationError === 'string' && data.generationError.startsWith('视频查询待核实')
    ? data.generationUnconfirmedJobIds[0] : null;
  const resumeVideo = async () => {
    if (typeof pendingVideoId !== 'string' || data.isGenerating) return;
    try {
      const status = await canvasAiGateway.getGenerateImageJob(pendingVideoId, true);
      const latest = useCanvasStore.getState().nodes.find(node => node.id === id)?.data;
      if (!latest || latest.isGenerating || !Array.isArray(latest.generationUnconfirmedJobIds)
        || latest.generationUnconfirmedJobIds[0] !== pendingVideoId || status.status === 'not_found') return;
      updateNodeData(id, {
        generationJobId: pendingVideoId, generationJobIds: [pendingVideoId], isGenerating: true,
        generationUnconfirmed: false, generationUnconfirmedJobIds: [], generationError: null,
        generationErrorDetails: null, generationClientSessionId: CURRENT_RUNTIME_SESSION_ID,
      }, { recordHistory: false });
    } catch (error) {
      void showErrorDialog(String(error), t('common.error'));
    }
  };
  const setSelectedNode = useCanvasStore((state) => state.setSelectedNode);
  const setCanvasData = useCanvasStore((state) => state.setCanvasData);
  const deleteEdge = useCanvasStore((state) => state.deleteEdge);
  const graphSubscriptionSignature = useCanvasStore((state) =>
    buildVideoGraphSubscriptionSignature(state.nodes, state.edges)
  );
  const graphSnapshot = useMemo(() => {
    const { nodes, edges } = useCanvasStore.getState();
    return { nodes, edges };
  }, [graphSubscriptionSignature]);
  const { nodes, edges } = graphSnapshot;
  const apiKeys = useSettingsStore((state) => state.apiKeys);
  const customApiProviders = useSettingsStore((state) => state.customApiProviders);
  const providerEnabled = useSettingsStore((state) => state.providerEnabled);
  const globalImageStyle = useSettingsStore((state) => state.globalImageStyle);
  const setLastSelectedModelId = useSettingsStore((state) => state.setLastSelectedModelId);
  const setGlobalMediaOutputDefaults = useSettingsStore((state) => state.setGlobalMediaOutputDefaults);

  useEffect(() => {
    if (!data.isGenerating) {
      generationSubmitInFlightRef.current = false;
    }
  }, [data.isGenerating]);

  const videoModels = useMemo(() => listVideoModels(customApiProviders, providerEnabled), [customApiProviders, providerEnabled]);
  const incomingImages = useMemo(
    () => graphImageResolver.collectInputImages(id, nodes, edges),
    [id, nodes, edges]
  );
  const upstreamPayload = useMemo(
    () => collectDirectUpstreamPayload(id, nodes, edges),
    [id, nodes, edges]
  );
  const manualReferenceImages = useMemo(
    () => uniqueImageUrls(data.referenceImages ?? []),
    [data.referenceImages]
  );
  const allReferenceImages = useMemo(
    () => uniqueImageUrls([...incomingImages, ...upstreamPayload.images, ...manualReferenceImages]),
    [incomingImages, upstreamPayload.images, manualReferenceImages]
  );
  const allReferenceVideos = useMemo(
    () => uniqueStrings(upstreamPayload.videos),
    [upstreamPayload.videos]
  );
  const manualReferenceAudios = useMemo(
    () => uniqueStrings(data.referenceAudios ?? []),
    [data.referenceAudios]
  );
  const excludedRoleVoiceNodeIds = useMemo(
    () => uniqueStrings(data.excludedRoleVoiceNodeIds ?? []),
    [data.excludedRoleVoiceNodeIds]
  );
  const excludedRoleVoiceNodeIdSet = useMemo(
    () => new Set(excludedRoleVoiceNodeIds),
    [excludedRoleVoiceNodeIds]
  );
  const roleVoiceSources = useMemo(
    () => collectRoleVoiceSources(nodes),
    [nodes]
  );
  const detectedRoleVoiceSources = useMemo(
    () => detectSpeakingRoleVoiceSources(promptDraft, roleVoiceSources).filter((source) =>
      promptIncludesRoleVoiceMention(promptDraft, source.roleName)
      && !excludedRoleVoiceNodeIdSet.has(source.nodeId)
    ),
    [excludedRoleVoiceNodeIdSet, promptDraft, roleVoiceSources]
  );
  const promptWithAutoRoleVoices = useMemo(
    () => rewritePromptWithDetectedRoleVoices(promptDraft, detectedRoleVoiceSources),
    [detectedRoleVoiceSources, promptDraft]
  );
  const roleVoiceReferenceAudios = useMemo(
    () => detectedRoleVoiceSources
      .map((source) => source.voiceUrl?.trim() || source.voicePresetPreviewUrl?.trim() || '')
      .filter(Boolean),
    [detectedRoleVoiceSources]
  );
  const upstreamConnectedRoleVoiceSources = useMemo(
    () => {
      const upstreamImageSet = new Set(upstreamPayload.images.map((imageUrl) => imageUrl.trim()).filter(Boolean));
      return roleVoiceSources.filter((source) => {
        const imageUrl = source.imageUrl?.trim() || '';
        return imageUrl && upstreamImageSet.has(imageUrl);
      });
    },
    [roleVoiceSources, upstreamPayload.images]
  );
  const upstreamRoleVoiceSources = useMemo(
    () => upstreamConnectedRoleVoiceSources.filter((source) => !excludedRoleVoiceNodeIdSet.has(source.nodeId)),
    [excludedRoleVoiceNodeIdSet, upstreamConnectedRoleVoiceSources]
  );
  const upstreamRoleVoiceReferenceAudios = useMemo(
    () => upstreamRoleVoiceSources
      .map((source) => source.voiceUrl?.trim() || source.voicePresetPreviewUrl?.trim() || '')
      .filter(Boolean),
    [upstreamRoleVoiceSources]
  );
  const roleVoiceReferenceAudioSet = useMemo(
    () => new Set([...roleVoiceReferenceAudios, ...upstreamRoleVoiceReferenceAudios]),
    [roleVoiceReferenceAudios, upstreamRoleVoiceReferenceAudios]
  );
  useEffect(() => {
    const connectedRoleVoiceNodeIds = new Set(upstreamConnectedRoleVoiceSources.map((source) => source.nodeId));
    const staleExcludedNodeIds = excludedRoleVoiceNodeIds.filter((nodeId) => !connectedRoleVoiceNodeIds.has(nodeId));
    if (staleExcludedNodeIds.length === 0) {
      return;
    }
    updateNodeData(id, {
      excludedRoleVoiceNodeIds: excludedRoleVoiceNodeIds.filter((nodeId) => connectedRoleVoiceNodeIds.has(nodeId)),
    });
  }, [excludedRoleVoiceNodeIds, id, upstreamConnectedRoleVoiceSources, updateNodeData]);
  const allReferenceAudios = useMemo(
    () => uniqueStrings([
      ...roleVoiceReferenceAudios,
      ...upstreamRoleVoiceReferenceAudios,
      ...upstreamPayload.audios,
      ...manualReferenceAudios,
    ]),
    [manualReferenceAudios, roleVoiceReferenceAudios, upstreamPayload.audios, upstreamRoleVoiceReferenceAudios]
  );
  const referenceAudioLabelByUrl = useMemo(() => {
    const labelByUrl = new Map<string, string>();

    nodes.forEach((node) => {
      const dataRecord = node.data as Record<string, unknown>;
      const audioUrl = typeof dataRecord.audioUrl === 'string' && dataRecord.audioUrl.trim()
        ? dataRecord.audioUrl.trim()
        : '';
      if (!audioUrl || labelByUrl.has(audioUrl)) {
        return;
      }
      labelByUrl.set(audioUrl, resolveAudioReferenceTitle(node));
    });

    manualReferenceAudios.forEach((audioUrl, index) => {
      if (!labelByUrl.has(audioUrl)) {
        labelByUrl.set(audioUrl, `音频${index + 1}`);
      }
    });

    return labelByUrl;
  }, [manualReferenceAudios, nodes]);
  const roleVoiceBindings = useMemo(
    () => collectRoleVoiceBindings({
      nodeId: id,
      prompt: promptWithAutoRoleVoices,
      nodes,
      edges,
    }).filter((binding) => !excludedRoleVoiceNodeIdSet.has(binding.nodeId)),
    [edges, excludedRoleVoiceNodeIdSet, id, nodes, promptWithAutoRoleVoices]
  );
  const referenceImageLabelByUrl = useMemo(() => {
    const labelByUrl = new Map<string, string>();

    nodes.forEach((node) => {
      const dataRecord = node.data as Record<string, unknown>;
      const imageUrl = typeof dataRecord.imageUrl === 'string' && dataRecord.imageUrl.trim()
        ? dataRecord.imageUrl.trim()
        : typeof dataRecord.previewImageUrl === 'string' && dataRecord.previewImageUrl.trim()
          ? dataRecord.previewImageUrl.trim()
          : '';
      if (!imageUrl || labelByUrl.has(imageUrl)) {
        return;
      }

      const displayName = typeof dataRecord.displayName === 'string' && dataRecord.displayName.trim()
        ? dataRecord.displayName.trim()
        : resolveNodeDisplayName(node.type as typeof node.type, node.data);
      labelByUrl.set(imageUrl, displayName || '\u56fe');
    });

    manualReferenceImages.forEach((imageUrl, index) => {
      if (!labelByUrl.has(imageUrl)) {
        labelByUrl.set(imageUrl, `参考图${index + 1}`);
      }
    });

    return labelByUrl;
  }, [manualReferenceImages, nodes]);
  const referenceImagePreviewByUrl = useMemo(() => {
    const previewByUrl = new Map<string, string>();

    nodes.forEach((node) => {
      const dataRecord = node.data as Record<string, unknown>;
      const imageUrl = typeof dataRecord.imageUrl === 'string' && dataRecord.imageUrl.trim()
        ? dataRecord.imageUrl.trim()
        : '';
      const previewImageUrl = typeof dataRecord.previewImageUrl === 'string' && dataRecord.previewImageUrl.trim()
        ? dataRecord.previewImageUrl.trim()
        : '';
      if (imageUrl && previewImageUrl && !previewByUrl.has(imageUrl)) {
        previewByUrl.set(imageUrl, previewImageUrl);
      }
    });

    return previewByUrl;
  }, [nodes]);
  const referenceItems = useMemo(
    () => {
      // 只把「已经显式引用/绑定」的角色音色放进当前视频卡。
      // 新建空视频卡不应自动把画布中所有角色/音色文件都带进来。
      const activeRoleVoiceNodeIds = new Set([
        ...detectedRoleVoiceSources.map((source) => source.nodeId),
        ...upstreamRoleVoiceSources.map((source) => source.nodeId),
        ...roleVoiceBindings.map((binding) => binding.nodeId),
      ]);
      const sourceVoiceItems = roleVoiceSources.filter((source) => activeRoleVoiceNodeIds.has(source.nodeId)).map((source) => {
        const label = source.roleName ? `${source.roleName}音色` : source.voicePresetName || source.voiceFileName || '音色';
        const title = source.voicePresetName || source.voiceFileName || label;
        return {
          type: 'voice' as const,
          key: `voice-${source.nodeId}-${source.voiceUrl || source.voicePresetPreviewUrl || source.voicePresetId || label}`,
          nodeId: source.nodeId,
          imageUrl: source.imageUrl ?? '',
          voiceUrl: source.voiceUrl,
          voicePresetId: source.voicePresetId,
          voicePresetPreviewUrl: source.voicePresetPreviewUrl,
          displayUrl: '',
          label,
          title,
        };
      });
      const sourceVoiceItemsByImage = new Map<string, typeof sourceVoiceItems>();
      sourceVoiceItems.forEach((item) => {
        const imageUrl = item.imageUrl.trim();
        if (!imageUrl) {
          return;
        }
        const items = sourceVoiceItemsByImage.get(imageUrl) ?? [];
        items.push(item);
        sourceVoiceItemsByImage.set(imageUrl, items);
      });
      const appendedVoiceKeys = new Set<string>();
      const imageAndVoiceItems = allReferenceImages.flatMap((imageUrl) => {
        const previewImageUrl = referenceImagePreviewByUrl.get(imageUrl) ?? null;
        const imageItem = {
          type: 'image' as const,
          key: `image-${imageUrl}`,
          imageUrl,
          previewImageUrl,
          displayUrl: resolvePreviewFirstImageDisplayUrl(imageUrl, previewImageUrl) ?? resolveImageDisplayUrl(imageUrl),
          label: referenceImageLabelByUrl.get(imageUrl) ?? '\u56fe',
        };
        const matchedVoices = roleVoiceBindings
          .filter((binding) => binding.imageUrl === imageUrl)
          .map((binding) => {
            const roleNode = nodes.find((node) => node.id === binding.nodeId);
            const dataRecord = roleNode?.data as Record<string, unknown> | undefined;
            const displayName = typeof dataRecord?.displayName === 'string' && dataRecord.displayName.trim()
              ? dataRecord.displayName.trim()
              : roleNode
                ? resolveNodeDisplayName(roleNode.type as typeof roleNode.type, roleNode.data)
                : '';
            return {
              type: 'voice' as const,
              key: `voice-${binding.nodeId}-${binding.voiceUrl || binding.voicePresetPreviewUrl || binding.voicePresetId || binding.voiceLabel}`,
              nodeId: binding.nodeId,
              imageUrl,
              voiceUrl: binding.voiceUrl,
              voicePresetId: binding.voicePresetId,
              voicePresetPreviewUrl: binding.voicePresetPreviewUrl,
              displayUrl: '',
              label: displayName ? `${displayName}音色` : binding.voiceLabel,
              title: binding.voiceLabel,
            };
        });
        const sourceVoicesForImage = (sourceVoiceItemsByImage.get(imageUrl) ?? []).filter((item) => {
          if (matchedVoices.some((voice) => voice.key === item.key)) {
            return false;
          }
          appendedVoiceKeys.add(item.key);
          return true;
        });
        matchedVoices.forEach((item) => appendedVoiceKeys.add(item.key));
        return [imageItem, ...matchedVoices, ...sourceVoicesForImage];
      });
      const existingVoiceKeys = new Set([
        ...imageAndVoiceItems.filter((item) => item.type === 'voice').map((item) => item.key),
        ...appendedVoiceKeys,
      ]);
      const extraVoiceItems = detectedRoleVoiceSources.flatMap((source) => {
        const key = `voice-${source.nodeId}-${source.voiceUrl || source.voicePresetPreviewUrl || source.voicePresetId || source.voiceMentionName}`;
        if (existingVoiceKeys.has(key)) {
          return [];
        }
        return [{
          type: 'voice' as const,
          key,
          nodeId: source.nodeId,
          imageUrl: source.imageUrl ?? '',
          voiceUrl: source.voiceUrl,
          voicePresetId: source.voicePresetId,
          voicePresetPreviewUrl: source.voicePresetPreviewUrl,
          displayUrl: '',
          label: source.voiceMentionName,
          title: source.voicePresetName || source.voiceFileName || source.voiceMentionName,
        }];
      });
      const upstreamVideoItems = allReferenceVideos.map((videoUrl, index) => ({
        type: 'video' as const,
        key: `video-${videoUrl}`,
        videoUrl,
        displayUrl: resolveImageDisplayUrl(videoUrl),
        label: `视频${index + 1}`,
        title: `参考视频${index + 1}`,
      }));
      const visibleAudioUrls = allReferenceAudios.filter(
        (audioUrl) => !roleVoiceReferenceAudioSet.has(audioUrl)
      );
      const upstreamAudioItems = visibleAudioUrls.map((audioUrl, index) => {
        const title = referenceAudioLabelByUrl.get(audioUrl) ?? `音频${index + 1}`;
        return {
          type: 'audio' as const,
          key: `audio-${audioUrl}`,
          audioUrl,
          displayUrl: resolveImageDisplayUrl(audioUrl),
          label: title,
          title,
        };
      });
      return [...imageAndVoiceItems, ...upstreamVideoItems, ...upstreamAudioItems, ...extraVoiceItems];
    },
    [allReferenceAudios, allReferenceImages, allReferenceVideos, detectedRoleVoiceSources, nodes, referenceAudioLabelByUrl, referenceImageLabelByUrl, referenceImagePreviewByUrl, roleVoiceBindings, roleVoiceReferenceAudioSet, roleVoiceSources, upstreamRoleVoiceSources]
  );
  const mediaReferenceNumberByKey = useMemo(() => {
    const numberByKey = new Map<string, number>();
    let index = 1;

    referenceItems.forEach((item) => {
      if (item.type !== 'image' && item.type !== 'video') {
        return;
      }
      numberByKey.set(item.key, index);
      index += 1;
    });

    return numberByKey;
  }, [referenceItems]);
  const referencePickerItems = useMemo(
    () => {
      const seenLabels = new Set<string>();
      return referenceItems.filter((item) => {
        const label = item.label.trim();
        if (!label || seenLabels.has(label)) {
          return false;
        }
        seenLabels.add(label);
        return true;
      });
    },
    [referenceItems]
  );
  const previewAudioSources = useMemo(
    () => uniqueStrings(referenceItems.flatMap((item) => {
      if (item.type === 'voice') {
        return [item.voiceUrl ?? '', item.voicePresetPreviewUrl ?? ''];
      }
      if (item.type === 'audio') {
        return [item.audioUrl];
      }
      return [];
    })),
    [referenceItems]
  );
  const imageReferenceLabels = useMemo(
    () => uniqueStrings(referencePickerItems.map((item) => item.label)),
    [referencePickerItems]
  );
  const inlineVoiceMentionLabels = useMemo(
    () => extractVideoVoiceMentionLabels(promptDraft),
    [promptDraft]
  );
  const voicePreviewUrlByMentionLabel = useMemo(() => {
    const previewByLabel = new Map<string, string>();

    roleVoiceSources.forEach((source) => {
      const previewUrl = source.voiceUrl?.trim() || source.voicePresetPreviewUrl?.trim() || '';
      addVoicePreviewAliases(
        previewByLabel,
        previewUrl,
        source.roleName,
        source.roleName ? `${source.roleName}音色` : '',
        source.voicePresetName,
        source.voiceFileName
      );
    });

    detectedRoleVoiceSources.forEach((source) => {
      const previewUrl = source.voiceUrl?.trim() || source.voicePresetPreviewUrl?.trim() || '';
      addVoicePreviewAliases(
        previewByLabel,
        previewUrl,
        source.voiceMentionName,
        source.voicePresetName,
        source.voiceFileName
      );
    });

    roleVoiceBindings.forEach((binding) => {
      const roleNode = nodes.find((node) => node.id === binding.nodeId);
      const dataRecord = roleNode?.data as Record<string, unknown> | undefined;
      const displayName = typeof dataRecord?.displayName === 'string' && dataRecord.displayName.trim()
        ? dataRecord.displayName.trim()
        : roleNode
          ? resolveNodeDisplayName(roleNode.type as typeof roleNode.type, roleNode.data)
          : '';
      const mentionLabel = displayName ? `${displayName}音色` : '';
      const previewUrl = binding.voiceUrl?.trim() || binding.voicePresetPreviewUrl?.trim() || '';
      addVoicePreviewAliases(
        previewByLabel,
        previewUrl,
        displayName,
        mentionLabel,
        binding.voicePresetName,
        binding.voiceLabel
      );
    });

    referenceItems.forEach((item) => {
      if (item.type === 'voice') {
        addVoicePreviewAliases(
          previewByLabel,
          item.voiceUrl?.trim() || item.voicePresetPreviewUrl?.trim() || '',
          item.label,
          item.title
        );
      }
      if (item.type === 'audio') {
        addVoicePreviewAliases(previewByLabel, item.audioUrl, item.label, item.title);
      }
    });

    return previewByLabel;
  }, [detectedRoleVoiceSources, nodes, referenceItems, roleVoiceBindings, roleVoiceSources]);
  const voiceReferenceLabelSet = useMemo(
    () => new Set([
      ...referenceItems
        .filter((item) => item.type === 'voice')
        .map((item) => item.label)
        .filter(isVoicePreviewMentionLabel),
      ...Array.from(voicePreviewUrlByMentionLabel.keys()).filter(isVoicePreviewMentionLabel),
      ...inlineVoiceMentionLabels.filter(isVoicePreviewMentionLabel),
    ]),
    [inlineVoiceMentionLabels, referenceItems, voicePreviewUrlByMentionLabel]
  );
  const playableVoiceReferenceLabelSet = useMemo(
    () => new Set(Array.from(voicePreviewUrlByMentionLabel.keys()).filter(isVoicePreviewMentionLabel)),
    [voicePreviewUrlByMentionLabel]
  );
  const promptReferenceLabels = useMemo(
    () => uniqueStrings([
      ...imageReferenceLabels,
      ...Array.from(voiceReferenceLabelSet),
    ]),
    [imageReferenceLabels, voiceReferenceLabelSet]
  );
  const referenceViewerList = useMemo(
    () => referenceItems
      .filter((item) => item.type === 'image')
      .map((item) => resolveOriginalFirstImageDisplayUrl(item.imageUrl, item.previewImageUrl))
      .filter(Boolean),
    [referenceItems]
  );
  const selectedModel = useMemo(() => {
    const modelId = data.model || DEFAULT_VIDEO_MODEL_ID;
    return getVideoModel(modelId, customApiProviders, providerEnabled);
  }, [customApiProviders, data.model, providerEnabled]);
  // 版本相关的运行时参数（如即梦 model_version）：默认值打底，节点上的选择覆盖。
  const videoRuntimeExtraParams = useMemo(
    () => ({
      ...(selectedModel.defaultExtraParams ?? {}),
      ...(data.extraParams ?? {}),
    }),
    [data.extraParams, selectedModel.defaultExtraParams]
  );
  // 同一模型 id 下不同版本支持的清晰度不同（即梦 2.0 只有 720p/2.0_vip 有 4K/2.5 有 480p），按版本收窄。
  const videoResolutionOptions = useMemo(
    () => resolveVideoModelResolutions(selectedModel, { extraParams: videoRuntimeExtraParams }),
    [selectedModel, videoRuntimeExtraParams]
  );
  const videoVersionParam = useMemo(
    () => selectedModel.extraParamsSchema?.find(
      (definition) => definition.key !== 'model_version' && VIDEO_INLINE_VERSION_PARAM_KEYS.has(definition.key) && definition.type === 'enum'
    ),
    [selectedModel.extraParamsSchema]
  );
  const videoParamsControlModel = useMemo(
    () => ({
      ...selectedModel,
      extraParamsSchema: selectedModel.extraParamsSchema?.filter(
        (definition) => !VIDEO_INLINE_VERSION_PARAM_KEYS.has(definition.key)
      ),
    }),
    [selectedModel]
  );
  const advancedExtraParamSchema = useMemo(
    () => (selectedModel.extraParamsSchema ?? []).filter(
      (definition) =>
        !VIDEO_INLINE_VERSION_PARAM_KEYS.has(definition.key)
        && !VIDEO_INLINE_MODE_PARAM_KEYS.has(definition.key)
        && definition.key !== 'runninghub_model_variant'
        && definition.key !== 'batchSize'
    ),
    [selectedModel.extraParamsSchema]
  );
  const selectedVideoVersionValue = useMemo(() => {
    if (!videoVersionParam) {
      return '';
    }
    const currentValue = data.extraParams?.[videoVersionParam.key];
    const currentValueText = typeof currentValue === 'string' ? currentValue : '';
    const hasCurrentOption = videoVersionParam.options?.some(
      (option) => String(option.value) === currentValueText
    );
    if (hasCurrentOption) {
      return currentValueText;
    }
    return String(
      selectedModel.defaultExtraParams?.[videoVersionParam.key] ??
      videoVersionParam.defaultValue ??
      videoVersionParam.options?.[0]?.value ??
      ''
    );
  }, [data.extraParams, selectedModel.defaultExtraParams, videoVersionParam]);
  const selectedVideoVersionLabel = videoVersionParam?.options?.find(
    (option) => option.value === selectedVideoVersionValue
  )?.label ?? selectedVideoVersionValue;
  const resolveAdvancedExtraParamValue = useCallback((definition: ExtraParamDefinition) => {
    const currentValue = data.extraParams?.[definition.key];
    if (typeof currentValue === 'boolean' || typeof currentValue === 'number' || typeof currentValue === 'string') {
      return currentValue;
    }
    const modelDefaultValue = selectedModel.defaultExtraParams?.[definition.key];
    if (typeof modelDefaultValue === 'boolean' || typeof modelDefaultValue === 'number' || typeof modelDefaultValue === 'string') {
      return modelDefaultValue;
    }
    return definition.defaultValue;
  }, [data.extraParams, selectedModel.defaultExtraParams]);
  const updateAdvancedExtraParam = useCallback((key: string, value: boolean | number | string) => {
    updateNodeData(id, {
      extraParams: {
        ...(data.extraParams ?? {}),
        [key]: value,
      },
    });
  }, [data.extraParams, id, updateNodeData]);
  const isHappyHorseModel = isHappyHorseVideoModel(selectedModel);

  const providerApiKey = getProviderApiKey(apiKeys, customApiProviders, selectedModel.providerId);
    const resolvedTitle = useMemo(
    () => resolveNodeDisplayName(CANVAS_NODE_TYPES.videoGen, data),
    [data]
  );

  const selectedAspectRatioOption = useMemo(() => {
    const requestedAspectRatio = data.requestAspectRatio;
    return (
      (requestedAspectRatio
        ? selectedModel.aspectRatios.find((item) => item.value === requestedAspectRatio)
        : undefined) ??
      selectedModel.aspectRatios.find((item) => item.value === selectedModel.defaultAspectRatio) ??
      selectedModel.aspectRatios[0] ??
      { value: '16:9', label: '16:9' }
    );
  }, [data.requestAspectRatio, selectedModel.aspectRatios, selectedModel.defaultAspectRatio]);
  const selectedAspectRatio = selectedAspectRatioOption.value;
  const videoSource = data.videoUrl || data.imageUrl;
  const storedVideoAspectRatio = typeof data.aspectRatio === 'string'
    ? data.aspectRatio.trim()
    : '';
  const displayAspectRatio = videoSource
    ? (isFlexibleVideoAspectRatio(storedVideoAspectRatio) ? '16:9' : storedVideoAspectRatio)
    : (isFlexibleVideoAspectRatio(selectedAspectRatio) ? '16:9' : selectedAspectRatio);
  const defaultDisplaySize = resolveMediaCardDisplaySize(displayAspectRatio, {
    width: VIDEO_GEN_NODE_DEFAULT_WIDTH,
    minWidth: 96,
    minHeight: VIDEO_GEN_NODE_MIN_HEIGHT,
    maxHeight: VIDEO_GEN_NODE_MAX_HEIGHT,
  });
  const resolvedWidth = Math.round(data.isSizeManuallyAdjusted
    ? Math.max(VIDEO_GEN_NODE_MIN_WIDTH, width ?? defaultDisplaySize.width)
    : defaultDisplaySize.width);
  const selectedResolutionOption = useMemo(() => (
    (data.size
      ? videoResolutionOptions.find((item) => item.value === data.size)
      : undefined) ??
    videoResolutionOptions.find((item) => item.value === selectedModel.defaultResolution) ??
    videoResolutionOptions[0] ??
    { value: selectedModel.defaultResolution || '720p', label: selectedModel.defaultResolution || '720p' }
  ), [data.size, selectedModel.defaultResolution, videoResolutionOptions]);
  const selectedResolution = selectedResolutionOption.value;
  const videoModeOptions = selectedModel.generationModes?.length
    ? selectedModel.generationModes
    : [{ value: 'universal_reference', label: '\u4e07\u80fd\u53c2\u8003' }];
  const selectedVideoModeOption = useMemo(() => (
    (data.generationMode
      ? videoModeOptions.find((item) => item.value === data.generationMode)
      : undefined) ??
    videoModeOptions.find((item) => item.value === selectedModel.defaultGenerationMode) ??
    videoModeOptions[0]
  ), [data.generationMode, selectedModel.defaultGenerationMode, videoModeOptions]);
  const externalVideoModeParamKey = VIDEO_EXTERNAL_MODE_PARAM_BY_MODEL_ID[selectedModel.id];
  const selectedModelAutoCapability = useMemo(
    () => resolveVideoModelCapability({
      modelId: selectedModel.id,
      displayName: selectedModel.displayName,
      providerId: selectedModel.providerId,
    }),
    [selectedModel.displayName, selectedModel.id, selectedModel.providerId]
  );
  const activeInputLimits = useMemo(
    () => selectedModel.providerId === 'custom-huayi' && selectedModel.id.includes('/pear/') && selectedVideoModeOption.value === 'image_to_video'
      ? { maxImages: 1, maxVideos: 0, maxAudios: 0 }
      : resolveVideoModeInputLimits(
      { inputLimits: selectedModel.inputLimits ?? selectedModelAutoCapability.inputLimits },
      selectedVideoModeOption.value
    ),
    [selectedModel.id, selectedModel.providerId, selectedModel.inputLimits, selectedModelAutoCapability.inputLimits, selectedVideoModeOption.value]
  );
  const isFirstLastFrameMode = selectedVideoModeOption.value === 'first_last_frame';
  const orderedReferenceImages = useMemo(() => {
    const first = (data.frameImages?.first ?? '').trim();
    const last = (data.frameImages?.last ?? '').trim();
    if (!first && !last) {
      return allReferenceImages;
    }
    const rest = allReferenceImages.filter((imageUrl) => imageUrl !== first && imageUrl !== last);
    return [...(first ? [first] : []), ...(last ? [last] : []), ...rest];
  }, [allReferenceImages, data.frameImages?.first, data.frameImages?.last]);
  const effectiveReferenceImages = useMemo(
    () => orderedReferenceImages.slice(0, activeInputLimits.maxImages),
    [activeInputLimits.maxImages, orderedReferenceImages]
  );
  const effectiveReferenceVideos = useMemo(
    () => allReferenceVideos.slice(0, activeInputLimits.maxVideos),
    [activeInputLimits.maxVideos, allReferenceVideos]
  );
  // LibTV 的 @素材名 是按画布节点的"显示名"解析的，所以上传素材时必须带上原名，
  // 否则节点会叫 huayi-xxx-img-0，提示词里的 @祝清瑜 就全失效了。
  const referenceImageNameByUrl = useMemo(() => {
    const map = new Map<string, string>();
    const nodeById = new Map(nodes.map((node) => [node.id, node]));
    const collectUrls = (node: CanvasNode): string[] => {
      const nodeData = node.data as Record<string, unknown>;
      const urls: string[] = [];
      for (const key of ['imageUrl', 'previewImageUrl']) {
        const value = nodeData[key];
        if (typeof value === 'string' && value.trim()) urls.push(value.trim());
      }
      const images = nodeData.images;
      if (Array.isArray(images)) {
        for (const item of images) {
          if (typeof item === 'string' && item.trim()) urls.push(item.trim());
        }
      }
      return urls;
    };
    const register = (node: CanvasNode) => {
      const name = resolveNodeDisplayName(node.type as typeof node.type, node.data);
      if (!name) return;
      for (const url of collectUrls(node)) {
        if (!map.has(url)) map.set(url, name);
      }
    };
    // 先认直接连线的上游（最准确），再补全其它节点：
    // 参考图可能经过中间节点转发，只认直接边会漏掉名字，退回成 huayi-xxx 时间戳名。
    for (const edge of edges) {
      if (edge.target !== id) continue;
      const source = nodeById.get(edge.source);
      if (source) register(source);
    }
    for (const node of nodes) {
      if (node.id !== id) register(node);
    }
    return map;
  }, [edges, id, nodes]);
  /**
   * 素材名：优先节点显示名；手动上传的图没有节点，退一步用文件名。
   * 「祝清瑜.png」→「祝清瑜」，这样 @祝清瑜 还有机会挂上；
   * 截图/哈希这类无意义文件名直接放弃，避免把垃圾名字写进 LibTV 画布。
   */
  const referenceAssetNameForUrl = useCallback((url: string) => {
    const fromNode = referenceImageNameByUrl.get(url);
    if (fromNode) return fromNode;
    const bare = url.split(/[?#]/)[0];
    if (!bare || bare.startsWith('data:')) return '';
    const base = bare.split(/[\\/]/).pop() ?? '';
    let name = base;
    try {
      name = decodeURIComponent(base);
    } catch {
      name = base;
    }
    name = name.replace(/\.[a-z0-9]{2,5}$/i, '').trim();
    if (name.length < 2 || name.length > 24) return '';
    // 纯哈希、纯数字、截图/剪贴板/上传临时名都不是素材名
    if (/^[0-9a-f-]{8,}$/i.test(name) || /^\d+$/.test(name)) return '';
    if (/^(image|img|upload|clipboard|screenshot|paste)[-_ ]?\d*$/i.test(name)) return '';
    return name;
  }, [referenceImageNameByUrl]);
  const effectiveReferenceAudios = useMemo(
    () => {
      if (selectedModel.providerId === 'jik' && selectedVideoModeOption.value !== 'universal_reference') return [];
      const hasRoleVoiceAudio = roleVoiceReferenceAudios.length > 0 || upstreamRoleVoiceReferenceAudios.length > 0;
      const audioLimit = hasRoleVoiceAudio && selectedModel.providerId !== 'custom-huayi'
        ? Math.max(1, activeInputLimits.maxAudios)
        : activeInputLimits.maxAudios;
      return allReferenceAudios.slice(0, audioLimit);
    },
    [activeInputLimits.maxAudios, allReferenceAudios, selectedVideoModeOption.value, selectedModel.providerId, roleVoiceReferenceAudios.length, upstreamRoleVoiceReferenceAudios.length]
  );
  const canGenerate = promptDraft.trim().length > 0 || effectiveReferenceImages.length > 0 || effectiveReferenceVideos.length > 0 || effectiveReferenceAudios.length > 0;

  const primaryRoleVoiceSource = [...detectedRoleVoiceSources, ...upstreamRoleVoiceSources].find((source) => (
    source.voiceUrl || source.voicePresetPreviewUrl
  ));
  const canAddReferenceImage = activeInputLimits.maxImages <= 0
    ? false
    : manualReferenceImages.length < activeInputLimits.maxImages;
  const durationBounds = resolveResolutionAwareVideoDurationBounds(
    selectedModel,
    selectedResolution,
    videoRuntimeExtraParams
  );
  const maxDurationSeconds = Math.max(1, Math.round(durationBounds.maxDurationSeconds ?? 10));
  const minDurationSeconds = Math.max(
    1,
    Math.min(
      maxDurationSeconds,
      Math.round(durationBounds.minDurationSeconds ?? selectedModel.durationStepSeconds ?? 1)
    )
  );
  const durationStepSeconds = Math.max(1, Math.round(selectedModel.durationStepSeconds ?? 1));
  const selectedDurationSeconds = Math.min(
    maxDurationSeconds,
    Math.max(minDurationSeconds, Math.round(data.durationSeconds ?? selectedModel.defaultDurationSeconds ?? maxDurationSeconds))
  );
  useEffect(() => {
    const patch: Partial<VideoGenNodeData> = {};
    if (!selectedModel.providerId) return;
    if (data.model !== selectedModel.id) {
      patch.model = selectedModel.id;
    }
    if (data.size !== selectedResolution) {
      patch.size = selectedResolution;
    }
    if (data.requestAspectRatio !== selectedAspectRatio) {
      patch.requestAspectRatio = selectedAspectRatio;
    }
    if (data.generationMode !== selectedVideoModeOption.value) {
      patch.generationMode = selectedVideoModeOption.value;
    }
    if (data.durationSeconds !== selectedDurationSeconds) {
      patch.durationSeconds = selectedDurationSeconds;
    }
    if (
      videoVersionParam
      && selectedVideoVersionValue
      && data.extraParams?.[videoVersionParam.key] !== selectedVideoVersionValue
    ) {
      patch.extraParams = {
        ...(data.extraParams ?? {}),
        [videoVersionParam.key]: selectedVideoVersionValue,
      };
    }
    if (
      externalVideoModeParamKey
      && data.extraParams?.[externalVideoModeParamKey] !== selectedVideoModeOption.value
    ) {
      patch.extraParams = {
        ...(data.extraParams ?? {}),
        ...(patch.extraParams ?? {}),
        [externalVideoModeParamKey]: selectedVideoModeOption.value,
      };
    }
    const runningHubModeExtraParams = getRunningHubVideoModeExtraParams(selectedModel, selectedVideoModeOption.value);
    const shouldSyncRunningHubModeParams = Object.entries(runningHubModeExtraParams).some(
      ([key, value]) => data.extraParams?.[key] !== value
    );
    if (shouldSyncRunningHubModeParams) {
      patch.extraParams = {
        ...(data.extraParams ?? {}),
        ...runningHubModeExtraParams,
      };
    }
    if (Object.keys(patch).length > 0) {
      updateNodeData(id, patch);
    }
  }, [
    data.model,
    data.requestAspectRatio,
    data.size,
    data.durationSeconds,
    data.extraParams,
    data.generationMode,
    id,
    externalVideoModeParamKey,
    selectedAspectRatio,
    selectedDurationSeconds,
    selectedVideoVersionValue,
    selectedModel,
    selectedModel.id,
    selectedResolution,
    selectedVideoModeOption.value,
    videoVersionParam,
    updateNodeData,
  ]);
  const resolvedHeight = Math.max(
    VIDEO_GEN_NODE_MIN_HEIGHT,
    Math.round(data.isSizeManuallyAdjusted ? (height ?? defaultDisplaySize.height) : defaultDisplaySize.height)
  );
  const previewAreaHeight = resolvedHeight;

  useEffect(() => {
    updateNodeInternals(id);
  }, [id, previewAreaHeight, resolvedHeight, resolvedWidth, updateNodeInternals]);

  useEffect(() => {
    if (data.isSizeManuallyAdjusted) {
      return;
    }
    const state = useCanvasStore.getState();
    const node = state.nodes.find((item) => item.id === id);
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
    state.setCanvasData(
      state.nodes.map((nodeItem) => nodeItem.id === id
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
        : nodeItem),
      state.edges
    );
  }, [data.isSizeManuallyAdjusted, id, resolvedHeight, resolvedWidth]);
  const modelPrice = useModelPriceLabel({
    model: selectedModel,
    resolution: selectedResolution,
    durationSeconds: selectedDurationSeconds,
    extraParams: data.extraParams,
    referenceVideoCount: effectiveReferenceVideos.length,
  });

  useEffect(() => {
    const externalPrompt = data.prompt ?? '';
    if (externalPrompt !== promptDraftRef.current) {
      promptDraftRef.current = externalPrompt;
      setPromptDraft(externalPrompt);
    }
  }, [data.prompt]);

  useEffect(() => {
    const hasOpenFloatingUi = isEditorOpen || showVideoModeMenu || showVideoVersionMenu || showAdvancedSettings || showReferencePicker || promptVoicePreviewPopover;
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
      setIsEditorOpen(false);
      setIsEditorExpanded(false);
      setShowVideoModeMenu(false);
      setShowVideoVersionMenu(false);
      setShowAdvancedSettings(false);
      setShowReferencePicker(false);
      setPromptVoicePreviewPopover(null);
      setReferencePickerCursor(null);
      setReferencePickerActiveIndex(0);
    };

    document.addEventListener('mousedown', handleOutside, true);
    return () => document.removeEventListener('mousedown', handleOutside, true);
  }, [isEditorOpen, promptVoicePreviewPopover, showAdvancedSettings, showReferencePicker, showVideoModeMenu, showVideoVersionMenu]);

  const commitPromptDraft = useCallback((nextPrompt: string) => {
    promptDraftRef.current = nextPrompt;
    updateNodeData(id, { prompt: nextPrompt });
  }, [id, updateNodeData]);

  const syncPromptHighlightScroll = useCallback(() => {
    const textarea = textareaRef.current;
    const highlight = promptHighlightRef.current;
    if (!textarea || !highlight) {
      return;
    }
    highlight.scrollTop = textarea.scrollTop;
    highlight.scrollLeft = textarea.scrollLeft;
  }, []);

  const insertVideoReference = useCallback((referenceIndex: number) => {
    const item = referencePickerItems[referenceIndex];
    const label = item?.label;
    if (!label) {
      return;
    }

    const marker = `@${label}`;
    const currentPrompt = promptDraftRef.current;
    const cursor = referencePickerCursor ?? currentPrompt.length;
    const { nextText: nextPrompt, nextCursor } = insertReferenceToken(currentPrompt, cursor, marker);
    setPromptDraft(nextPrompt);
    const nextData: Partial<VideoGenNodeData> = { prompt: nextPrompt };
    if (item.type === 'voice') {
      const voiceReferenceAudio = item.voiceUrl?.trim() || item.voicePresetPreviewUrl?.trim() || '';
      if (voiceReferenceAudio) {
        nextData.referenceAudios = uniqueStrings([
          ...manualReferenceAudios,
          voiceReferenceAudio,
        ]);
      }
      if (item.nodeId) {
        nextData.excludedRoleVoiceNodeIds = excludedRoleVoiceNodeIds.filter((nodeId) => nodeId !== item.nodeId);
      }
    }
    promptDraftRef.current = nextPrompt;
    updateNodeData(id, nextData);
    setShowReferencePicker(false);
    setReferencePickerCursor(null);
    setReferencePickerActiveIndex(0);

    requestAnimationFrame(() => {
      textareaRef.current?.focus();
      textareaRef.current?.setSelectionRange(nextCursor, nextCursor);
      syncPromptHighlightScroll();
    });
  }, [excludedRoleVoiceNodeIds, id, manualReferenceAudios, referencePickerItems, referencePickerCursor, syncPromptHighlightScroll, updateNodeData]);

  const handleGenerate = useCallback(async () => {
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

    const rawPrompt = promptDraft.trim();
    if (!rawPrompt) {
      generationSubmitInFlightRef.current = false;
      const errorMessage = t('node.imageEdit.promptRequired');
      setError(errorMessage);
      void showErrorDialog(errorMessage, t('common.error'));
      return;
    }

    // Resolve @nodeId references before sending to API
      const roleVoicePrompt = promptWithAutoRoleVoices.trim();
      if (roleVoicePrompt && roleVoicePrompt !== rawPrompt) {
        setPromptDraft(roleVoicePrompt);
        commitPromptDraft(roleVoicePrompt);
      }
      const resolvedPrompt = expandDramaWorkflowStyleTags(
        resolveNodeReferences(roleVoicePrompt || rawPrompt),
        globalImageStyle
      );
      const prompt = shouldAppendDramaWorkflowStyle(data)
        ? appendDramaWorkflowStyle(resolvedPrompt, globalImageStyle?.prompt)
        : resolvedPrompt;
      const voiceExtraParams = collectVoiceBindingForVideo({
        nodeId: id,
        prompt: roleVoicePrompt || rawPrompt,
        nodes,
        edges,
      });
      const primaryRoleVoiceAudio =
        primaryRoleVoiceSource?.voiceUrl?.trim()
        || primaryRoleVoiceSource?.voicePresetPreviewUrl?.trim()
        || '';
      const roleVoiceExtraParams = primaryRoleVoiceSource
        ? {
          bound_voice_node_id: primaryRoleVoiceSource.nodeId,
          ...(primaryRoleVoiceAudio ? {
            reference_voice: primaryRoleVoiceAudio,
            voice_url: primaryRoleVoiceAudio,
            reference_audio: primaryRoleVoiceAudio,
            audio_url: primaryRoleVoiceAudio,
          } : {}),
          ...(primaryRoleVoiceSource.voicePresetId ? { voice_preset_id: primaryRoleVoiceSource.voicePresetId } : {}),
          ...(primaryRoleVoiceSource.voicePresetName ? { voice_preset_name: primaryRoleVoiceSource.voicePresetName } : {}),
        }
        : {};

      if (!providerApiKey && selectedModel.providerId !== 'dreamina') {
      generationSubmitInFlightRef.current = false;
      const errorMessage = t('node.imageEdit.apiKeyRequired');
      setError(errorMessage);
      void showErrorDialog(errorMessage, t('common.error'));
      return;
    }

    const generationDurationMs = selectedModel.expectedDurationMs ?? 120000;
    const generationStartedAt = Date.now();
    const submission = beginSubmission(id, selectedModel.providerId, { generationStartedAt, generationDurationMs, generationError: null });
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

      if (selectedModel.providerId === 'custom-huayi') {
        const preset = customApiProviders.find(p => p.id === selectedModel.providerId)?.models
          ?.find(m => m.mediaType === 'video' && 'custom-huayi/' + m.requestModel === selectedModel.id);
        const numImages = orderedReferenceImages.length;
        const numVideos = allReferenceVideos.length;
        const numAudios = allReferenceAudios.length;
        if (numImages > activeInputLimits.maxImages || numVideos > activeInputLimits.maxVideos || numAudios > activeInputLimits.maxAudios) {
          throw new Error(t('huayiMedia.limits', { ...activeInputLimits }));
        }
        if (preset?.huayiTotal && numImages + numVideos + numAudios > preset.huayiTotal) {
          throw new Error(t('huayiMedia.total', { limit: preset.huayiTotal }));
        }
        if (numAudios && !numVideos && !numImages && preset?.huayiAudioNeedsVisual) {
          throw new Error(t('huayiMedia.audio'));
        }
        if (selectedVideoModeOption.value === 'video_edit' && !numVideos) throw new Error(t('huayiMedia.edit'));
      }
      const requestModel = selectedModel.resolveRequest({ referenceImageCount: effectiveReferenceImages.length, resolution: selectedResolution });
      if (
        (selectedVideoModeOption.value === 'image_to_video' || isImageToVideoModelId(requestModel.requestModel)
          || (selectedModel.providerId === 'custom-huayi' && selectedModel.id.includes('/pear/')
            && selectedVideoModeOption.value === 'universal_reference'
            && !selectedModel.generationModes?.some(mode => mode.value === 'text_to_video')))
        && effectiveReferenceImages.length === 0
      ) {
        throw new Error('\u56fe\u751f\u89c6\u9891\u9700\u8981\u5148\u4e0a\u4f20\u56fe\u7247\u6216\u8fde\u63a5\u4e0a\u6e38\u56fe\u7247\u3002');
      }
      if (
        selectedModel.id === 'mart/seedance-2.5'
        && (selectedVideoModeOption.value === 'video_edit' || selectedVideoModeOption.value === 'video_extend')
        && effectiveReferenceVideos.length === 0
      ) {
        throw new Error('Seedance 2.5 \u89c6\u9891\u7f16\u8f91\u6216\u7eed\u5199\u9700\u8981\u81f3\u5c11 1 \u4e2a\u53c2\u8003\u89c6\u9891\u3002');
      }
      if (
        (selectedModel.id === 'mart/MiniMax-H3' || selectedModel.id === 'mart/wan3.0-video')
        && selectedVideoModeOption.value === 'first_last_frame'
        && effectiveReferenceImages.length === 0
      ) {
        throw new Error('\u9996\u5c3e\u5e27\u6a21\u5f0f\u9700\u8981\u81f3\u5c11 1 \u5f20\u53c2\u8003\u56fe\u7247\u3002');
      }
      if (
        selectedModel.id === 'mart/flux-3-video'
        && selectedVideoModeOption.value === 'image_to_video'
        && effectiveReferenceImages.length === 0
      ) {
        throw new Error('FLUX 3 \u56fe\u751f\u89c6\u9891\u9700\u8981\u81f3\u5c11 1 \u5f20\u53c2\u8003\u56fe\u7247\u3002');
      }
      if (
        selectedModel.id === 'mart/flux-3-video'
        && selectedVideoModeOption.value === 'video_to_video'
        && effectiveReferenceVideos.length === 0
      ) {
        throw new Error('FLUX 3 \u89c6\u9891\u751f\u6210\u9700\u8981\u81f3\u5c11 1 \u4e2a\u53c2\u8003\u89c6\u9891\u3002');
      }
      if (isHappyHorseModel) {
        if (
          selectedVideoModeOption.value === 'edit'
          && effectiveReferenceVideos.length === 0
          && effectiveReferenceImages.length > 0
        ) {
          throw new Error('HappyHorse 视频编辑需要先连接 1 个参考视频。');
        }
      }
      const extraParams = {
        ...(selectedModel.defaultExtraParams ?? {}),
        ...(data.extraParams ?? {}),
        resolution: selectedResolution,
        video_generation_mode: selectedVideoModeOption.value,
        video_generation_mode_label: selectedVideoModeOption.label,
        ...(externalVideoModeParamKey ? { [externalVideoModeParamKey]: selectedVideoModeOption.value } : {}),
        ...getRunningHubVideoModeExtraParams(selectedModel, selectedVideoModeOption.value),
        ...getMartVideoModeExtraParams(selectedModel, selectedVideoModeOption.value),
        duration: selectedDurationSeconds,
        duration_seconds: selectedDurationSeconds,
        ...(selectedModel.providerId === 'libtv' ? {
          // 与 referenceImages 同序；空字符串表示该素材没拿到原名，后端会退回默认命名。
          libtv_asset_names: effectiveReferenceImages.map(referenceAssetNameForUrl),
          // 音频同理：@角色音色 要按「角色名音色」这个节点名才能挂上。
          libtv_audio_names: effectiveReferenceAudios.map(
            (url) => referenceAudioLabelByUrl.get(url) ?? ''
          ),
        } : {}),
        ...(effectiveReferenceVideos[0] ? {
          video: effectiveReferenceVideos[0],
          video_url: effectiveReferenceVideos[0],
          reference_video: effectiveReferenceVideos[0],
          reference_videos: effectiveReferenceVideos,
        } : {}),
        ...(effectiveReferenceAudios[0] ? {
          // audio 是布尔开关（是否生成音轨），传 URL 会被服务端拒绝：
          // 「参数 audio 必须是布尔值」。音频参考只能走 audio_url / audios / reference_audios。
          audio_url: effectiveReferenceAudios[0],
          reference_audio: effectiveReferenceAudios[0],
          reference_audios: effectiveReferenceAudios,
        } : {}),
        ...voiceExtraParams,
        ...roleVoiceExtraParams,
      };
      const runtimeExtraParams = buildProviderRuntimeExtraParams({
        providerId: selectedModel.providerId,
        providerApiKey,
        requestModel: requestModel.requestModel,
        mediaType: 'video',
        extraParams,
      });
      const jobId = await canvasAiGateway.submitGenerateImageJob({
        prompt: selectedModel.providerId === 'jik' && selectedVideoModeOption.value === 'universal_reference' ? jikReferencePrompt(
          prompt,
          effectiveReferenceImages.map(url => referenceImageLabelByUrl.get(url) || referenceAssetNameForUrl(url)),
          effectiveReferenceVideos.map((_, index) => `视频${index + 1}`),
          effectiveReferenceAudios.map(url => referenceAudioLabelByUrl.get(url) ?? referenceItems.find(item =>
            item.type === 'audio' ? item.audioUrl === url
              : item.type === 'voice' && (item.voiceUrl === url || item.voicePresetPreviewUrl === url)
          )?.label ?? '')
        ) : prompt,
        model: requestModel.requestModel,
        size: selectedResolution,
        aspectRatio: selectedAspectRatio,
        referenceImages: effectiveReferenceImages,
        referenceVideos: effectiveReferenceVideos,
        referenceAudios: effectiveReferenceAudios,
        extraParams: runtimeExtraParams,
      });

      const generationDebugContext: GenerationDebugContext = {
        sourceType: 'videoGen',
        providerId: selectedModel.providerId,
        requestModel: requestModel.requestModel,
        requestSize: selectedResolution,
        requestAspectRatio: selectedAspectRatio,
        prompt,
        extraParams: Object.fromEntries(Object.entries(runtimeExtraParams ?? {}).filter(([key]) => key !== 'custom_provider_api_key')),
        referenceImageCount: effectiveReferenceImages.length,
        referenceVideoCount: effectiveReferenceVideos.length,
        referenceAudioCount: effectiveReferenceAudios.length,
        referenceImagePlaceholders: effectiveReferenceImages.map(() => '\u56fe'),
        referenceVideoPlaceholders: effectiveReferenceVideos.map(() => '\u89c6\u9891'),
        referenceAudioPlaceholders: effectiveReferenceAudios.map(() => '\u97f3\u9891'),
        appVersion: runtimeDiagnostics.appVersion,
        osName: runtimeDiagnostics.osName,
        osVersion: runtimeDiagnostics.osVersion,
        osBuild: runtimeDiagnostics.osBuild,
        userAgent: runtimeDiagnostics.userAgent,
      };

      submission.finish({
        generationJobId: jobId,
        generationSourceType: 'videoGen',
        generationProviderId: selectedModel.providerId,
        generationClientSessionId: CURRENT_RUNTIME_SESSION_ID,
        generationDebugContext,
      });
    } catch (generationError) {
      generationSubmitInFlightRef.current = false;
      const resolvedError = resolveErrorContent(generationError, t('ai.error'));
      setError(resolvedError.message);
      void showErrorDialog(resolvedError.message, t('common.error'), resolvedError.details);
      submission.finish({
        isGenerating: false,
        generationStartedAt: null,
        generationJobId: null,
        generationError: resolvedError.message,
      });
    }
  }, [id, promptDraft, promptWithAutoRoleVoices, commitPromptDraft, providerApiKey, selectedModel, selectedResolution, selectedAspectRatio, data, globalImageStyle?.prompt, isHappyHorseModel, selectedVideoModeOption.value, selectedVideoModeOption.label, externalVideoModeParamKey, selectedDurationSeconds, effectiveReferenceImages, effectiveReferenceVideos, effectiveReferenceAudios, primaryRoleVoiceSource, nodes, edges, t, updateNodeData,
    customApiProviders, orderedReferenceImages, allReferenceVideos, allReferenceAudios, activeInputLimits,
    referenceItems, referenceImageLabelByUrl, referenceAudioLabelByUrl, referenceAssetNameForUrl]);

  const handleReferenceFileChange = useCallback(async (event: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(event.target.files ?? []).filter((file) => file.type.startsWith('image/'));
    event.target.value = '';
    if (files.length === 0) {
      return;
    }

    try {
      const remainingSlots = Math.max(0, activeInputLimits.maxImages - manualReferenceImages.length);
      if (remainingSlots <= 0) {
        return;
      }
      const preparedImages = await Promise.all(files.slice(0, remainingSlots).map((file) => prepareNodeImageFromFile(file)));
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
  }, [activeInputLimits.maxImages, id, manualReferenceImages, t, updateNodeData]);

  const removeManualReferenceImage = useCallback((imageUrl: string) => {
    const nextFrames = { ...(data.frameImages ?? {}) };
    let framesChanged = false;
    (['first', 'last'] as const).forEach((role) => {
      if ((nextFrames[role] ?? '').trim() === imageUrl.trim()) {
        delete nextFrames[role];
        framesChanged = true;
      }
    });
    updateNodeData(id, {
      referenceImages: manualReferenceImages.filter((item) => item !== imageUrl),
      ...(framesChanged ? { frameImages: nextFrames } : {}),
    });
  }, [data.frameImages, id, manualReferenceImages, updateNodeData]);

  const frameInputRoleRef = useRef<'first' | 'last' | null>(null);
  const frameFileInputRef = useRef<HTMLInputElement>(null);
  const firstFrameImage = (data.frameImages?.first ?? '').trim();
  const lastFrameImage = (data.frameImages?.last ?? '').trim();

  const openFrameFilePicker = useCallback((role: 'first' | 'last') => {
    frameInputRoleRef.current = role;
    frameFileInputRef.current?.click();
  }, []);

  const handleFrameFileChange = useCallback(async (event: ChangeEvent<HTMLInputElement>) => {
    const role = frameInputRoleRef.current;
    const file = Array.from(event.target.files ?? []).find((item) => item.type.startsWith('image/'));
    event.target.value = '';
    frameInputRoleRef.current = null;
    if (!file || !role) {
      return;
    }
    try {
      const prepared = await prepareNodeImageFromFile(file);
      updateNodeData(id, {
        referenceImages: uniqueImageUrls([...manualReferenceImages, prepared.imageUrl]),
        frameImages: { ...(data.frameImages ?? {}), [role]: prepared.imageUrl },
      });
      setError(null);
    } catch (uploadError) {
      const errorMessage = resolveErrorContent(uploadError, t('ai.error')).message;
      setError(errorMessage);
      void showErrorDialog(errorMessage, t('common.error'));
    }
  }, [data.frameImages, id, manualReferenceImages, t, updateNodeData]);

  const clearFrameImage = useCallback((role: 'first' | 'last') => {
    const next = { ...(data.frameImages ?? {}) };
    const removed = (next[role] ?? '').trim();
    delete next[role];
    const stillReferenced = Object.values(next).some((value) => (value ?? '').trim() === removed);
    updateNodeData(id, {
      frameImages: next,
      ...(removed && !stillReferenced && manualReferenceImages.includes(removed)
        ? { referenceImages: manualReferenceImages.filter((item) => item !== removed) }
        : {}),
    });
  }, [data.frameImages, id, manualReferenceImages, updateNodeData]);

  const renderFrameSlot = (role: 'first' | 'last', label: string) => {
    const url = role === 'first' ? firstFrameImage : lastFrameImage;
    const previewUrl = url ? referenceImagePreviewByUrl.get(url) ?? null : null;
    const displayUrl = url
      ? resolvePreviewFirstImageDisplayUrl(url, previewUrl) ?? resolveImageDisplayUrl(url)
      : '';
    return (
      <div className="relative shrink-0">
        <button
          type="button"
          className={`nodrag relative flex h-[42px] w-[74px] items-center justify-center overflow-hidden rounded-md border transition-colors ${
            url
              ? 'border-[rgba(148,163,184,0.45)] bg-black'
              : 'border-dashed border-[rgba(148,163,184,0.42)] bg-surface-dark/70 text-text-muted hover:border-[rgba(148,163,184,0.6)] hover:text-text-dark'
          }`}
          title={url ? `点击更换${label}` : `上传${label}图片`}
          onClick={(event) => {
            event.stopPropagation();
            openFrameFilePicker(role);
          }}
        >
          {url ? (
            <img src={displayUrl} alt={label} className="h-full w-full object-cover" draggable={false} />
          ) : (
            <Plus className="h-3.5 w-3.5" />
          )}
          <span className="pointer-events-none absolute inset-x-0 bottom-0 bg-black/62 py-[1px] text-center text-[9px] font-medium leading-3 text-white/90">
            {label}
          </span>
        </button>
        {url ? (
          <button
            type="button"
            className="absolute -right-1 -top-1 flex h-4 w-4 items-center justify-center rounded-full bg-black/80 text-white/85 shadow transition-colors hover:bg-red-500 hover:text-white"
            title={`清除${label}`}
            onClick={(event) => {
              event.stopPropagation();
              clearFrameImage(role);
            }}
          >
            <X className="h-2.5 w-2.5" />
          </button>
        ) : null}
      </div>
    );
  };

  const removeManualReferenceAudio = useCallback((audioUrl: string) => {
    updateNodeData(id, {
      referenceAudios: manualReferenceAudios.filter((item) => item !== audioUrl),
    });
  }, [id, manualReferenceAudios, updateNodeData]);

  const branchContainsReferenceMedia = useCallback((sourceNodeId: string, mediaUrl: string, kind: 'image' | 'video' | 'audio') => {
    const sourceNode = nodes.find((node) => node.id === sourceNodeId);
    const directPayload = createEmptyUpstreamPayload();
    if (sourceNode) {
      appendNodePayload(sourceNode, directPayload);
    }

    const candidates = kind === 'image'
      ? directPayload.images
      : kind === 'video'
        ? directPayload.videos
        : directPayload.audios;

    return candidates.some((item) => item.trim() === mediaUrl);
  }, [nodes]);

  const disconnectReferenceMedia = useCallback((kind: 'image' | 'video' | 'audio', mediaUrl: string) => {
    const normalizedMediaUrl = mediaUrl.trim();
    if (!normalizedMediaUrl) {
      return;
    }

    edges
      .filter((edge) => edge.target === id && branchContainsReferenceMedia(edge.source, normalizedMediaUrl, kind))
      .forEach((edge) => deleteEdge(edge.id));

    if (kind === 'image' && manualReferenceImages.includes(normalizedMediaUrl)) {
      removeManualReferenceImage(normalizedMediaUrl);
    }
    if (kind === 'audio' && manualReferenceAudios.includes(normalizedMediaUrl)) {
      removeManualReferenceAudio(normalizedMediaUrl);
    }
  }, [branchContainsReferenceMedia, deleteEdge, edges, id, manualReferenceAudios, manualReferenceImages, removeManualReferenceAudio, removeManualReferenceImage]);

  const showReferenceMediaPreview = useCallback((
    event: ReactMouseEvent<HTMLElement>,
    preview: { key: string; kind: 'image' | 'video'; src: string; label: string }
  ) => {
    if (!preview.src.trim()) {
      return;
    }

    const rect = event.currentTarget.getBoundingClientRect();
    const previewWidth = 360;
    const previewHeight = 232;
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

  const hideReferenceMediaPreview = useCallback((key?: string) => {
    setReferenceHoverPreview((current) => {
      if (key && current?.key !== key) {
        return current;
      }
      return null;
    });
  }, []);

  const stopVoicePreview = useCallback(() => {
    const audio = activeVoicePreviewAudioRef.current ?? voicePreviewRef.current;
    if (!audio) {
      activePromptVoicePreviewLabelRef.current = null;
      setVoicePreviewState({ status: 'idle' });
      return;
    }
    audio.pause();
    try {
      audio.currentTime = 0;
    } catch {
      // Some streaming/local sources do not allow seeking before metadata is ready.
    }
    activeVoicePreviewAudioRef.current = null;
    activePromptVoicePreviewLabelRef.current = null;
    setVoicePreviewState({ status: 'idle' });
  }, [setVoicePreviewState]);

  const removeRoleVoiceReference = useCallback((nodeId: string, labels: string[], audioUrls: string[] = []) => {
    const nextPrompt = removeReferenceTokensByLabels(promptDraftRef.current, labels);
    promptDraftRef.current = nextPrompt;
    setPromptDraft(nextPrompt);
    stopVoicePreview();
    const audioUrlSet = new Set(audioUrls.map((item) => item.trim()).filter(Boolean));
    updateNodeData(id, {
      prompt: nextPrompt,
      ...(audioUrlSet.size > 0 ? {
        referenceAudios: manualReferenceAudios.filter((item) => !audioUrlSet.has(item)),
      } : {}),
      excludedRoleVoiceNodeIds: uniqueStrings([
        ...excludedRoleVoiceNodeIds,
      nodeId,
      ]),
    });
  }, [excludedRoleVoiceNodeIds, id, manualReferenceAudios, stopVoicePreview, updateNodeData]);

  useEffect(() => {
    const currentNodeIds = new Set(upstreamConnectedRoleVoiceSources.map((source) => source.nodeId));
    const previousNodeIds = previousUpstreamRoleVoiceNodeIdsRef.current;
    const removedNodeIds = Array.from(previousNodeIds).filter((nodeId) => !currentNodeIds.has(nodeId));
    previousUpstreamRoleVoiceNodeIdsRef.current = currentNodeIds;
    if (removedNodeIds.length === 0) {
      return;
    }

    const removedSourceById = new Map(roleVoiceSources.map((source) => [source.nodeId, source] as const));
    const removedSources = removedNodeIds
      .map((nodeId) => removedSourceById.get(nodeId))
      .filter(Boolean);
    if (removedSources.length === 0) {
      return;
    }

    const labelsToRemove = uniqueStrings(
      removedSources.flatMap((source) => [
        source?.roleName ? `${source.roleName}音色` : '',
        source?.voicePresetName ?? '',
        source?.voiceFileName ?? '',
      ])
    );
    const removedAudioUrls = new Set(
      removedSources.flatMap((source) => [
        source?.voiceUrl?.trim() ?? '',
        source?.voicePresetPreviewUrl?.trim() ?? '',
      ]).filter(Boolean)
    );
    const nextPrompt = removeReferenceTokensByLabels(promptDraftRef.current, labelsToRemove);
    const nextExcludedNodeIds = excludedRoleVoiceNodeIds.filter((nodeId) => !removedNodeIds.includes(nodeId));
    const nextReferenceAudios = manualReferenceAudios.filter((audioUrl) => !removedAudioUrls.has(audioUrl));
    const patch: Partial<VideoGenNodeData> = {};
    if (nextPrompt !== promptDraftRef.current) {
      promptDraftRef.current = nextPrompt;
      setPromptDraft(nextPrompt);
      patch.prompt = nextPrompt;
    }
    if (nextExcludedNodeIds.length !== excludedRoleVoiceNodeIds.length) {
      patch.excludedRoleVoiceNodeIds = nextExcludedNodeIds;
    }
    if (nextReferenceAudios.length !== manualReferenceAudios.length) {
      patch.referenceAudios = nextReferenceAudios;
    }
    if (Object.keys(patch).length > 0) {
      stopVoicePreview();
      updateNodeData(id, patch);
    }
  }, [excludedRoleVoiceNodeIds, id, manualReferenceAudios, roleVoiceSources, stopVoicePreview, upstreamConnectedRoleVoiceSources, updateNodeData]);

  const preloadVoicePreview = useCallback((voiceUrl?: string) => {
    const previewSource = voiceUrl?.trim();
    if (!previewSource) {
      return null;
    }

    const resolvedSource = resolvePlayableAudioSource(previewSource);
    let audio = voicePreviewCacheRef.current.get(resolvedSource);
    if (!audio) {
      audio = new Audio(resolvedSource);
      audio.preload = 'auto';
      audio.load();
      voicePreviewCacheRef.current.set(resolvedSource, audio);
    }
    return { audio, resolvedSource, previewSource };
  }, []);

  const startVoicePreview = useCallback((voiceUrl?: string, label = '音色') => {
    const loaded = preloadVoicePreview(voiceUrl);
    if (!loaded) {
      activePromptVoicePreviewLabelRef.current = null;
      setVoicePreviewState({ status: 'error', label, message: '未找到可试听音频' });
      return;
    }

    const { audio, previewSource } = loaded;
    if (activeVoicePreviewAudioRef.current && activeVoicePreviewAudioRef.current !== audio) {
      activeVoicePreviewAudioRef.current.pause();
      try {
        activeVoicePreviewAudioRef.current.currentTime = 0;
      } catch {
        // Some streaming/local sources do not allow seeking before metadata is ready.
      }
    }
    activeVoicePreviewAudioRef.current = audio;
    audio.muted = false;
    audio.volume = 1;
    setVoicePreviewState({ status: 'loading', label, source: previewSource });
    audio.onended = () => {
      if (activeVoicePreviewAudioRef.current === audio) {
        activeVoicePreviewAudioRef.current = null;
        activePromptVoicePreviewLabelRef.current = null;
        setVoicePreviewState({ status: 'idle' });
      }
    };
    audio.oncanplay = () => {
      if (activeVoicePreviewAudioRef.current === audio) {
        setVoicePreviewState({ status: 'playing', label, source: previewSource });
      }
    };
    audio.onerror = () => {
      if (activeVoicePreviewAudioRef.current === audio) {
        activeVoicePreviewAudioRef.current = null;
        activePromptVoicePreviewLabelRef.current = null;
        setVoicePreviewState({
          status: 'error',
          label,
          source: previewSource,
          message: '音频加载失败，请检查音色文件是否可访问',
        });
      }
    };
    try {
      audio.currentTime = 0;
    } catch {
      // Some streaming/local sources do not allow seeking before metadata is ready.
    }
    void audio.play().catch((error) => {
      console.warn('[VideoGenNode] voice preview play failed', {
        source: previewSource,
        error,
      });
      if (activeVoicePreviewAudioRef.current === audio) {
        activeVoicePreviewAudioRef.current = null;
        activePromptVoicePreviewLabelRef.current = null;
        setVoicePreviewState({
          status: 'error',
          label,
          source: previewSource,
          message: error instanceof Error && error.message
            ? `音频播放失败：${error.message}`
            : '音频播放失败，请再次点击或检查音色文件',
        });
      }
    });
    if (audio.readyState >= HTMLMediaElement.HAVE_FUTURE_DATA) {
      setVoicePreviewState({ status: 'playing', label, source: previewSource });
    }
  }, [preloadVoicePreview, setVoicePreviewState]);

  useEffect(() => {
    const cache = voicePreviewCacheRef.current;
    const nextSources = new Set(previewAudioSources.map(resolvePlayableAudioSource));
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
      const wasActivePreview = activeVoicePreviewAudioRef.current === audio;
      audio.pause();
      audio.src = '';
      cache.delete(source);
      if (wasActivePreview) {
        activeVoicePreviewAudioRef.current = null;
        activePromptVoicePreviewLabelRef.current = null;
        setVoicePreviewState({ status: 'idle' });
      }
    });
  }, [previewAudioSources, setVoicePreviewState]);

  useEffect(() => {
    if (!isEditorOpen || selected === false) {
      stopVoicePreview();
    }
  }, [isEditorOpen, selected, stopVoicePreview]);

  useEffect(() => stopVoicePreview, [stopVoicePreview]);

  const openPromptVoicePreviewPopover = useCallback((input: {
    textarea: HTMLTextAreaElement;
    label: string;
    previewUrl?: string;
    clientX: number;
    clientY: number;
  }) => {
    const promptAreaRect = promptAreaRef.current?.getBoundingClientRect();
    const textareaRect = input.textarea.getBoundingClientRect();
    const anchorRect = promptAreaRect ?? textareaRect;
    const rawLeft = input.clientX - anchorRect.left + VIDEO_VOICE_PREVIEW_POPOVER_OFFSET_X_PX;
    const rawTop = input.clientY - anchorRect.top + VIDEO_VOICE_PREVIEW_POPOVER_OFFSET_Y_PX;

    setPromptVoicePreviewPopover({
      label: input.label,
      previewUrl: input.previewUrl,
      left: Math.max(8, Math.min(rawLeft, Math.max(8, anchorRect.width - 176))),
      top: Math.max(8, Math.min(rawTop, Math.max(8, anchorRect.height - 90))),
    });
  }, []);

  const stopPromptVoicePreview = useCallback(() => {
    stopVoicePreview();
  }, [stopVoicePreview]);

  const togglePromptVoicePreview = useCallback((label: string, previewUrl?: string) => {
    const trimmedLabel = label.trim();
    const resolvedPreviewUrl = previewUrl?.trim() || voicePreviewUrlByMentionLabel.get(trimmedLabel)?.trim() || '';
    if (!trimmedLabel || !resolvedPreviewUrl) {
      activePromptVoicePreviewLabelRef.current = null;
      stopVoicePreview();
      setVoicePreviewState({
        status: 'error',
        label: trimmedLabel || '音色',
        message: '未找到可试听音频',
      });
      return;
    }
    if (
      activePromptVoicePreviewLabelRef.current === trimmedLabel
      && (voicePreviewStateRef.current.status === 'playing' || voicePreviewStateRef.current.status === 'loading')
    ) {
      stopVoicePreview();
      return;
    }
    activePromptVoicePreviewLabelRef.current = trimmedLabel;
    startVoicePreview(resolvedPreviewUrl, trimmedLabel);
  }, [setVoicePreviewState, startVoicePreview, stopVoicePreview, voicePreviewUrlByMentionLabel]);

  const toggleReferenceVoicePreview = useCallback((label: string, previewUrl?: string) => {
    const trimmedLabel = label.trim() || '音色';
    const resolvedPreviewUrl = previewUrl?.trim();
    if (!resolvedPreviewUrl) {
      activePromptVoicePreviewLabelRef.current = null;
      stopVoicePreview();
      setVoicePreviewState({
        status: 'error',
        label: trimmedLabel,
        message: '未找到可试听音频',
      });
      return;
    }
    if (
      activePromptVoicePreviewLabelRef.current === trimmedLabel
      && (voicePreviewStateRef.current.status === 'playing' || voicePreviewStateRef.current.status === 'loading')
    ) {
      stopVoicePreview();
      return;
    }
    activePromptVoicePreviewLabelRef.current = trimmedLabel;
    startVoicePreview(resolvedPreviewUrl, trimmedLabel);
  }, [setVoicePreviewState, startVoicePreview, stopVoicePreview]);

  const closePromptVoicePreviewPopover = useCallback(() => {
    setPromptVoicePreviewPopover(null);
    stopPromptVoicePreview();
  }, [stopPromptVoicePreview]);

  const handlePromptMouseMove = useCallback((event: ReactMouseEvent<HTMLTextAreaElement>) => {
    const textarea = event.currentTarget;
    const matchedToken = findVideoReferenceTokenRangeAtPoint(
      textarea,
      promptDraftRef.current,
      promptReferenceLabels,
      event.clientX,
      event.clientY
    );

    if (!matchedToken || !voiceReferenceLabelSet.has(matchedToken.label)) {
      textarea.style.cursor = '';
      return;
    }

    textarea.style.cursor = playableVoiceReferenceLabelSet.has(matchedToken.label) ? 'pointer' : 'help';
  }, [playableVoiceReferenceLabelSet, promptReferenceLabels, voiceReferenceLabelSet]);

  const handlePromptClick = useCallback((event: ReactMouseEvent<HTMLTextAreaElement>) => {
    const textarea = event.currentTarget;
    const matchedToken = findVideoReferenceTokenRangeAtPoint(
      textarea,
      promptDraftRef.current,
      promptReferenceLabels,
      event.clientX,
      event.clientY
    );

    if (!matchedToken) {
      closePromptVoicePreviewPopover();
      return;
    }

    const previewUrl = voicePreviewUrlByMentionLabel.get(matchedToken.label);
    if (!previewUrl && !voiceReferenceLabelSet.has(matchedToken.label)) {
      closePromptVoicePreviewPopover();
      return;
    }

    event.stopPropagation();
    if (previewUrl) {
      setPromptVoicePreviewPopover(null);
      togglePromptVoicePreview(matchedToken.label, previewUrl);
      return;
    }
    togglePromptVoicePreview(matchedToken.label, previewUrl);
    openPromptVoicePreviewPopover({
      textarea,
      label: matchedToken.label,
      previewUrl,
      clientX: event.clientX,
      clientY: event.clientY,
    });
  }, [
    closePromptVoicePreviewPopover,
    promptReferenceLabels,
    openPromptVoicePreviewPopover,
    togglePromptVoicePreview,
    voicePreviewUrlByMentionLabel,
    voiceReferenceLabelSet,
  ]);

  const handlePromptMouseLeave = useCallback((event: ReactMouseEvent<HTMLTextAreaElement>) => {
    event.currentTarget.style.cursor = '';
  }, []);

  const handlePromptVoiceReferenceClick = useCallback((label: string) => {
    togglePromptVoicePreview(label, voicePreviewUrlByMentionLabel.get(label));
  }, [togglePromptVoicePreview, voicePreviewUrlByMentionLabel]);

  const handlePromptKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Backspace' || event.key === 'Delete') {
      const currentPrompt = promptDraftRef.current;
      const selectionStart = event.currentTarget.selectionStart ?? currentPrompt.length;
      const selectionEnd = event.currentTarget.selectionEnd ?? selectionStart;
      const deletionDirection = event.key === 'Backspace' ? 'backward' : 'forward';
      const deleteRange = resolveVideoReferenceAwareDeleteRange(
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
          textareaRef.current?.focus();
          textareaRef.current?.setSelectionRange(nextCursor, nextCursor);
          syncPromptHighlightScroll();
        });
        return;
      }
    }

    if (showReferencePicker && referencePickerItems.length > 0) {
      if (event.key === 'ArrowDown') {
        event.preventDefault();
        setReferencePickerActiveIndex((previous) => (previous + 1) % referencePickerItems.length);
        return;
      }

      if (event.key === 'ArrowUp') {
        event.preventDefault();
        setReferencePickerActiveIndex((previous) =>
          previous === 0 ? referencePickerItems.length - 1 : previous - 1
        );
        return;
      }

      if (event.key === 'Enter') {
        event.preventDefault();
        insertVideoReference(referencePickerActiveIndex);
        return;
      }
    }

    if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') {
      event.preventDefault();
      void handleGenerate();
      return;
    }

    if (event.key === '@' && referencePickerItems.length > 0) {
      event.preventDefault();
      const cursor = event.currentTarget.selectionStart ?? promptDraftRef.current.length;
      setReferencePickerAnchor(resolveReferencePickerAnchor(promptAreaRef.current, event.currentTarget, cursor));
      setReferencePickerCursor(cursor);
      setShowReferencePicker(true);
      setReferencePickerActiveIndex(0);
      return;
    }

    if (event.key === 'Escape' && showReferencePicker) {
      event.preventDefault();
      setShowReferencePicker(false);
      setReferencePickerCursor(null);
      setReferencePickerActiveIndex(0);
    }
  };

  useEffect(() => {
    if (!showReferencePicker) {
      return undefined;
    }

    const closePicker = (event: PointerEvent) => {
      const target = event.target as globalThis.Node | null;
      if (target && editorRef.current?.contains(target)) {
        return;
      }
      setShowReferencePicker(false);
      setReferencePickerCursor(null);
      setReferencePickerActiveIndex(0);
    };

    const closeOnWindowChange = () => {
      setShowReferencePicker(false);
      setReferencePickerCursor(null);
      setReferencePickerActiveIndex(0);
    };

    document.addEventListener('pointerdown', closePicker, true);
    window.addEventListener('blur', closeOnWindowChange);
    return () => {
      document.removeEventListener('pointerdown', closePicker, true);
      window.removeEventListener('blur', closeOnWindowChange);
    };
  }, [showReferencePicker]);

  const handleOpenVideoFullscreen = useCallback((event: ReactMouseEvent<HTMLElement>) => {
    event.stopPropagation();
    void videoRef.current?.requestFullscreen?.();
  }, []);

  const videoDisplayUrl = videoSource ? resolveImageDisplayUrl(videoSource) : '';

  // 读取成片的真实像素尺寸，在头部「视频」徽标左侧显示（如 1280×720）。
  // 用隐藏的 <video> 只加载 metadata，不下载整片，也不会打断节点里的播放状态。
  const [videoPixelSize, setVideoPixelSize] = useState<{ width: number; height: number } | null>(null);
  useEffect(() => {
    const source = data.videoUrl ? videoDisplayUrl : '';
    if (!source) {
      setVideoPixelSize(null);
      return;
    }
    let cancelled = false;
    const probe = document.createElement('video');
    probe.preload = 'metadata';
    probe.muted = true;
    const handleLoaded = () => {
      if (cancelled) return;
      if (probe.videoWidth > 0 && probe.videoHeight > 0) {
        setVideoPixelSize({ width: probe.videoWidth, height: probe.videoHeight });
      } else {
        setVideoPixelSize(null);
      }
      probe.removeAttribute('src');
      probe.load();
    };
    const handleError = () => {
      if (!cancelled) setVideoPixelSize(null);
    };
    probe.addEventListener('loadedmetadata', handleLoaded);
    probe.addEventListener('error', handleError);
    probe.src = source;
    return () => {
      cancelled = true;
      probe.removeEventListener('loadedmetadata', handleLoaded);
      probe.removeEventListener('error', handleError);
      probe.removeAttribute('src');
      probe.load();
    };
  }, [data.videoUrl, videoDisplayUrl]);

  const syncVideoPlaybackState = useCallback(() => {
    setPlaybackState(getVideoElementPlaybackState(videoRef.current));
  }, []);

  const handleVideoLoadedMetadata = useCallback(() => {
    syncVideoPlaybackState();
    const video = videoRef.current;
    if (!video || video.videoWidth <= 0 || video.videoHeight <= 0) {
      return;
    }
    const actualAspectRatio = reduceAspectRatio(video.videoWidth, video.videoHeight);
    if (data.aspectRatio === actualAspectRatio) {
      return;
    }
    updateNodeData(id, {
      aspectRatio: actualAspectRatio,
    }, { recordHistory: false });
  }, [data.aspectRatio, id, syncVideoPlaybackState, updateNodeData]);

  useEffect(() => {
    setPlaybackState(getVideoElementPlaybackState(null));
  }, [videoDisplayUrl]);

  const toggleVideoPlayback = useCallback((event?: ReactMouseEvent<HTMLElement>) => {
    event?.stopPropagation();
    const video = videoRef.current;
    if (!video) {
      return;
    }
    if (video.paused) {
      video.play()
        .then(syncVideoPlaybackState)
        .catch((playError) => {
          console.warn('Failed to play video preview', playError);
          syncVideoPlaybackState();
        });
      return;
    }
    video.pause();
    syncVideoPlaybackState();
  }, [syncVideoPlaybackState]);

  const handleVideoPreviewMouseEnter = useCallback(() => {
    const video = videoRef.current;
    if (!video || !videoDisplayUrl) {
      return;
    }
    video.play()
      .then(syncVideoPlaybackState)
      .catch(() => {
        video.muted = true;
        void video.play()
          .then(syncVideoPlaybackState)
          .catch(syncVideoPlaybackState);
      });
  }, [syncVideoPlaybackState, videoDisplayUrl]);

  const handleVideoPreviewMouseLeave = useCallback(() => {
    const video = videoRef.current;
    if (!video) {
      return;
    }
    video.pause();
    syncVideoPlaybackState();
  }, [syncVideoPlaybackState]);

  const toggleVideoMuted = useCallback((event: ReactMouseEvent<HTMLButtonElement>) => {
    event.stopPropagation();
    const video = videoRef.current;
    if (!video) {
      return;
    }
    video.muted = !video.muted;
    syncVideoPlaybackState();
  }, [syncVideoPlaybackState]);

  const seekVideoByClientX = useCallback((clientX: number) => {
    const video = videoRef.current;
    const bar = progressBarRef.current;
    if (!video || !bar) {
      return;
    }
    const duration = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 0;
    if (duration <= 0) {
      return;
    }
    const rect = bar.getBoundingClientRect();
    const ratio = rect.width > 0 ? Math.min(1, Math.max(0, (clientX - rect.left) / rect.width)) : 0;
    video.currentTime = ratio * duration;
    syncVideoPlaybackState();
  }, [syncVideoPlaybackState]);

  const handleVideoProgressPointerDown = useCallback((event: ReactPointerEvent<HTMLDivElement>) => {
    event.stopPropagation();
    event.preventDefault();
    progressDragRef.current = true;
    seekVideoByClientX(event.clientX);
    const handlePointerMove = (moveEvent: PointerEvent) => {
      if (!progressDragRef.current) {
        return;
      }
      seekVideoByClientX(moveEvent.clientX);
    };
    const handlePointerUp = () => {
      progressDragRef.current = false;
      window.removeEventListener('pointermove', handlePointerMove, true);
      window.removeEventListener('pointerup', handlePointerUp, true);
    };
    window.addEventListener('pointermove', handlePointerMove, true);
    window.addEventListener('pointerup', handlePointerUp, true);
  }, [seekVideoByClientX]);

  const seekVideoForFrameCapture = useCallback((video: HTMLVideoElement, targetTime: number) => new Promise<void>((resolve, reject) => {
    const duration = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 0;
    const safeTime = duration > 0 ? Math.min(Math.max(0, targetTime), Math.max(0, duration - 0.12)) : 0;
    let timeoutId: number | null = null;
    const cleanup = () => {
      video.removeEventListener('seeked', handleSeeked);
      video.removeEventListener('error', handleError);
      if (timeoutId !== null) {
        window.clearTimeout(timeoutId);
      }
    };
    const handleSeeked = () => {
      cleanup();
      resolve();
    };
    const handleError = () => {
      cleanup();
      reject(new Error('视频帧定位失败'));
    };
    const handleTimeout = () => {
      cleanup();
      if (video.readyState >= 2 && Math.abs(video.currentTime - safeTime) < 0.2) {
        resolve();
        return;
      }
      reject(new Error('视频定位超时，无法截帧'));
    };

    if (Math.abs(video.currentTime - safeTime) < 0.035 && video.readyState >= 2) {
      resolve();
      return;
    }

    video.addEventListener('seeked', handleSeeked, { once: true });
    video.addEventListener('error', handleError, { once: true });
    video.currentTime = safeTime;
    timeoutId = window.setTimeout(handleTimeout, 5000);
  }), []);

  const captureFrameImage = useCallback(async (mode: VideoFrameCaptureMode) => {
    const source = videoSource?.trim();
    if (!source) {
      return;
    }

    setShowFrameCaptureMenu(false);
    setCapturingFrameMode(mode);

    const visibleVideo = videoRef.current;
    const currentFrameTime = visibleVideo && Number.isFinite(visibleVideo.currentTime)
      ? visibleVideo.currentTime
      : 0;
    const captureVideo = document.createElement('video');
    captureVideo.preload = 'auto';
    captureVideo.muted = true;
    captureVideo.playsInline = true;
    captureVideo.crossOrigin = 'anonymous';

    try {
      const exportFrameFromVideo = async (activeVideo: HTMLVideoElement) => {
        const frameWidth = activeVideo.videoWidth || Math.round(resolvedWidth);
        const frameHeight = activeVideo.videoHeight || Math.round(resolvedHeight);
        if (frameWidth <= 0 || frameHeight <= 0) {
          throw new Error('未读取到视频画面尺寸，无法截帧');
        }

        const canvas = document.createElement('canvas');
        canvas.width = frameWidth;
        canvas.height = frameHeight;
        const context = canvas.getContext('2d');
        if (!context) {
          throw new Error('浏览器不支持视频截帧画布');
        }
        try {
          context.drawImage(activeVideo, 0, 0, frameWidth, frameHeight);
        } catch (drawError) {
          throw new Error(`视频画面读取失败，无法截帧：${drawError instanceof Error ? drawError.message : String(drawError)}`);
        }

        let imageUrl = '';
        try {
          if (isTauri() && canvas.toBlob) {
            const frameBlob = await new Promise<Blob | null>((resolve) => {
              canvas.toBlob(resolve, 'image/png');
            });
            if (!frameBlob) {
              throw new Error('视频截帧 Blob 导出为空');
            }
            imageUrl = await persistImageBinary(await readBlobBytes(frameBlob), 'png');
          } else {
            imageUrl = canvas.toDataURL('image/png');
          }
        } catch (canvasError) {
          const fallbackMessage = canvasError instanceof Error ? canvasError.message : String(canvasError);
          if (isTauri()) {
            try {
              imageUrl = canvas.toDataURL('image/png');
            } catch {
              throw new Error(`视频截帧导出失败，可能是跨域视频限制或视频编码不支持：${fallbackMessage}`);
            }
          } else {
            throw new Error(`视频截帧导出失败，可能是跨域视频限制：${fallbackMessage}`);
          }
        }

        return {
          imageUrl,
          frameWidth,
          frameHeight,
          frameTime: Number.isFinite(activeVideo.currentTime) ? activeVideo.currentTime : 0,
        };
      };

      let capturedFrame: Awaited<ReturnType<typeof exportFrameFromVideo>> | null = null;
      if (
        mode === 'current'
        && visibleVideo
        && visibleVideo.readyState >= 2
        && visibleVideo.videoWidth > 0
        && visibleVideo.videoHeight > 0
      ) {
        try {
          capturedFrame = await exportFrameFromVideo(visibleVideo);
        } catch (visibleCaptureError) {
          console.warn('Failed to capture current visible video frame; retrying with local hidden video', visibleCaptureError);
        }
      }

      let captureSource = videoDisplayUrl || resolveImageDisplayUrl(source);
      if (!capturedFrame && isTauri() && !source.startsWith('blob:') && !source.startsWith('data:')) {
        try {
          const localSource = await persistImageSource(source);
          captureSource = resolveImageDisplayUrl(localSource);
        } catch (persistError) {
          console.warn('Failed to persist video before frame capture; using display source as fallback', persistError);
        }
      }
      const activeVideo = captureVideo;
      if (!capturedFrame) {
        captureVideo.src = captureSource;
      }

      if (!capturedFrame && activeVideo.readyState < 1) {
        await new Promise<void>((resolve, reject) => {
          let timeoutId: number | null = null;
          const cleanup = () => {
            activeVideo.removeEventListener('loadedmetadata', handleLoadedMetadata);
            activeVideo.removeEventListener('loadeddata', handleLoadedMetadata);
            activeVideo.removeEventListener('error', handleError);
            if (timeoutId !== null) {
              window.clearTimeout(timeoutId);
            }
          };
          const handleLoadedMetadata = () => {
            cleanup();
            resolve();
          };
          const handleError = () => {
            cleanup();
            reject(new Error(describeVideoElementError(activeVideo, '视频加载失败，无法截帧')));
          };
          activeVideo.addEventListener('loadedmetadata', handleLoadedMetadata, { once: true });
          activeVideo.addEventListener('loadeddata', handleLoadedMetadata, { once: true });
          activeVideo.addEventListener('error', handleError, { once: true });
          timeoutId = window.setTimeout(() => {
            cleanup();
            reject(new Error('视频加载超时，无法截帧'));
          }, 8000);
          activeVideo.load();
        });
      }

      if (!capturedFrame) {
        const duration = Number.isFinite(activeVideo.duration) && activeVideo.duration > 0 ? activeVideo.duration : 0;
        const targetTime = mode === 'first'
          ? (duration > 0 ? Math.min(0.08, Math.max(0, duration - 0.12)) : 0)
          : mode === 'last'
            ? Math.max(0, duration - 0.12)
            : currentFrameTime;
        await seekVideoForFrameCapture(activeVideo, targetTime);
        capturedFrame = await exportFrameFromVideo(activeVideo);
      }
      const { imageUrl, frameWidth, frameHeight, frameTime } = capturedFrame;
      const aspectRatio = reduceAspectRatio(frameWidth, frameHeight);
      const imageSize = resolveMediaCardDisplaySize(aspectRatio, {
        width: VIDEO_GEN_NODE_DEFAULT_WIDTH,
        minWidth: 96,
        minHeight: 96,
        maxHeight: VIDEO_GEN_NODE_MAX_HEIGHT,
      });
      const state = useCanvasStore.getState();
      const position = state.findNodePosition(id, imageSize.width, imageSize.height);
      const option = VIDEO_FRAME_CAPTURE_OPTIONS.find((item) => item.mode === mode);
      const imageNode = canvasNodeFactory.createNode(CANVAS_NODE_TYPES.imageEdit, position, {
        displayName: option?.label ?? '视频截帧',
        imageUrl,
        previewImageUrl: imageUrl,
        aspectRatio,
        requestAspectRatio: aspectRatio,
        prompt: `${resolvedTitle || '视频'} · ${option?.label ?? '视频截帧'}`,
        generationSourceType: 'videoFrameCapture',
        sourceVideoNodeId: id,
        sourceVideoFrameMode: mode,
        sourceVideoFrameTime: frameTime,
      });
      imageNode.width = imageSize.width;
      imageNode.height = imageSize.height;
      imageNode.style = {
        ...(imageNode.style ?? {}),
        width: imageSize.width,
        height: imageSize.height,
      };
      const edge: CanvasEdge = {
        id: `e-${id}-${imageNode.id}`,
        source: id,
        target: imageNode.id,
        sourceHandle: 'source',
        targetHandle: 'target',
        type: 'disconnectableEdge',
      };
      setCanvasData(
        [...state.nodes, imageNode],
        state.edges.some((item) => item.id === edge.id) ? state.edges : [...state.edges, edge]
      );
      setSelectedNode(imageNode.id);
    } catch (error) {
      const rawMessage = error instanceof Error ? error.message : String(error);
      const message = rawMessage.trim()
        ? rawMessage
        : '视频加载失败，无法截帧。请先点播放让视频加载完成，或下载视频后重新导入再截帧。';
      setError(message);
      void showErrorDialog(message, '视频截帧失败');
    } finally {
      if (captureVideo.src) {
        captureVideo.removeAttribute('src');
        captureVideo.load();
      }
      setCapturingFrameMode(null);
    }
  }, [id, resolvedHeight, resolvedTitle, resolvedWidth, seekVideoForFrameCapture, setCanvasData, setSelectedNode, videoDisplayUrl, videoSource]);

  const handleDownloadVideo = useCallback((event: ReactMouseEvent<HTMLButtonElement>) => {
    event.stopPropagation();
    const source = videoSource?.trim();
    if (!source) {
      return;
    }
    const baseName = sanitizeMediaDownloadFileName(resolvedTitle || 'video');
    const suggestedFileName = ensureFileExtension(baseName, guessVideoExtensionFromSource(source));
    if (isTauri()) {
      saveImageSourceWithDialog(source, suggestedFileName, guessVideoExtensionFromSource(source))
        .catch((downloadError) => {
          console.error('Failed to download video through Tauri', downloadError);
          void downloadMediaInBrowser(resolveImageDisplayUrl(source), suggestedFileName);
        });
      return;
    }
    void downloadMediaInBrowser(resolveImageDisplayUrl(source), suggestedFileName);
  }, [resolvedTitle, videoSource]);

  return (
    <div
      ref={rootRef}
      className={`
        group relative overflow-visible rounded-xl border bg-transparent p-0 transition-colors duration-150
        ${selected
          ? 'border-accent shadow-[0_0_0_1px_rgba(59,130,246,0.32)]'
          : 'border-[rgba(15,23,42,0.22)] hover:border-[rgba(15,23,42,0.34)] dark:border-[rgba(255,255,255,0.22)] dark:hover:border-[rgba(255,255,255,0.34)]'}
      `}
      style={{ width: `${resolvedWidth}px`, height: `${resolvedHeight}px` }}
      onMouseDownCapture={(event) => {
        if (event.button === 0 && !event.ctrlKey && !event.metaKey && !event.shiftKey) {
          setSelectedNode(id);
          setIsEditorOpen(true);
        }
      }}
      onClick={(event) => {
        if (event.button === 0 && !event.ctrlKey && !event.metaKey && !event.shiftKey) {
          setSelectedNode(id);
          setIsEditorOpen(true);
        }
      }}
    >
      <NodeHeader
        className={NODE_HEADER_FLOATING_POSITION_CLASS}
        icon={<VideoIcon className="h-4 w-4" strokeWidth={VIDEO_ICON_STROKE_WIDTH} />}
        titleText={resolvedTitle}
        rightSlot={(
          <div className="flex items-center gap-1.5">
            {videoPixelSize && (
              <span
                className="text-[10px] font-medium leading-none tabular-nums text-white/45"
                title="视频像素尺寸"
              >
                {videoPixelSize.width}×{videoPixelSize.height}
              </span>
            )}
            <NodeStatusBadge data={data as unknown as Record<string, unknown>} preferredKind="video" />
          </div>
        )}
        editable
        onTitleChange={(nextTitle) => updateNodeData(id, { displayName: nextTitle })}
      />

      {videoSource && (
        <div className="nodrag absolute left-1/2 top-0 z-30 flex -translate-x-1/2 -translate-y-[calc(100%+10px)] items-center gap-1 rounded-full border border-[rgba(255,255,255,0.14)] bg-[#111217]/95 px-1.5 py-1 shadow-2xl backdrop-blur-xl opacity-0 transition-opacity duration-150 group-hover:opacity-100">
          <button
            type="button"
            className="flex h-7 w-8 items-center justify-center rounded-full text-text-muted transition-colors hover:bg-white/10 hover:text-text-dark"
            title={'\u5168\u5c4f\u663e\u793a'}
            aria-label={'\u5168\u5c4f\u663e\u793a'}
            onClick={handleOpenVideoFullscreen}
          >
            <Expand className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            className="flex h-7 w-8 items-center justify-center rounded-full text-text-muted transition-colors hover:bg-white/10 hover:text-text-dark"
            title={'\u4e0b\u8f7d'}
            aria-label={'\u4e0b\u8f7d'}
            onClick={handleDownloadVideo}
          >
            <Download className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      <div
        className="relative h-full w-full cursor-pointer overflow-hidden rounded-xl border border-[rgba(148,163,184,0.42)] bg-[#16161a]/88 transition-colors hover:border-accent/70"
        style={{ height: `${previewAreaHeight}px` }}
        onClick={(event) => {
          event.stopPropagation();
          setSelectedNode(id);
          setIsEditorOpen(true);
        }}
        onMouseEnter={handleVideoPreviewMouseEnter}
        onMouseLeave={handleVideoPreviewMouseLeave}
      >
        {data.isGenerating && !videoSource ? (
          <div className="flex h-full items-center justify-center p-4 text-center text-sm text-text-muted">
            <div>
              <div>{t('ai.generating')}</div>
              {typeof data.generationErrorDetails === 'string' && data.generationErrorDetails.trim() ? (
                <div className="mt-2 max-w-[520px] text-xs leading-relaxed text-amber-300/90">
                  最近查询异常：{data.generationErrorDetails.trim()}
                </div>
              ) : null}
            </div>
          </div>
        ) : data.generationError ? (
          <div className="flex h-full flex-col gap-2 items-center justify-center p-4 text-sm text-red-400 text-center">
            {data.generationError}
            {pendingVideoId && (
              <button type="button" className="nodrag rounded-md border border-current px-3 py-1 text-text-primary"
                onClick={(event) => { event.stopPropagation(); void resumeVideo(); }}>
                {t('ai.resumeVideo')}
              </button>
            )}
          </div>
        ) : videoDisplayUrl ? (
          <>
            <video
              ref={videoRef}
              src={videoDisplayUrl}
              preload="metadata"
              playsInline
              loop
              controls={false}
              controlsList="nodownload noplaybackrate noremoteplayback"
              disablePictureInPicture
              className="h-full w-full object-contain"
              onClick={(event) => {
                event.stopPropagation();
                setSelectedNode(id);
                setIsEditorOpen(true);
              }}
              onDoubleClick={handleOpenVideoFullscreen}
              onMouseDown={(e) => e.stopPropagation()}
              onLoadedMetadata={handleVideoLoadedMetadata}
              onLoadedData={syncVideoPlaybackState}
              onCanPlay={syncVideoPlaybackState}
              onTimeUpdate={syncVideoPlaybackState}
              onPlay={syncVideoPlaybackState}
              onPause={syncVideoPlaybackState}
              onEnded={syncVideoPlaybackState}
              onVolumeChange={syncVideoPlaybackState}
            />
            <button
              type="button"
              className="nodrag absolute left-3 top-3 z-20 flex h-8 w-8 items-center justify-center rounded-full border border-white/10 bg-black/42 text-white shadow-lg backdrop-blur transition-colors hover:bg-black/58"
              title={playbackState.muted ? '取消静音' : '静音'}
              aria-label={playbackState.muted ? '取消静音' : '静音'}
              onClick={toggleVideoMuted}
              onMouseDown={(event) => event.stopPropagation()}
            >
              {playbackState.muted ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}
            </button>
            {playbackState.paused ? (
              <button
                type="button"
                className="nodrag absolute left-1/2 top-1/2 z-20 flex h-14 w-14 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border border-white/12 bg-black/38 text-white shadow-2xl backdrop-blur transition-all duration-150 hover:scale-105 hover:bg-black/55"
                title="播放"
                aria-label="播放"
                onClick={toggleVideoPlayback}
                onMouseDown={(event) => event.stopPropagation()}
              >
                <Play className="ml-0.5 h-6 w-6" />
              </button>
            ) : null}
            <div
              className="nodrag absolute inset-x-0 bottom-0 z-20 flex items-center gap-2 bg-gradient-to-t from-black/82 via-black/52 to-transparent px-4 pb-3 pt-10 text-[12px] font-semibold text-white"
              onMouseDown={(event) => event.stopPropagation()}
              onClick={(event) => event.stopPropagation()}
            >
              <button
                type="button"
                className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-white/10 text-white transition-colors hover:bg-white/18"
                title={playbackState.paused ? '播放' : '暂停'}
                aria-label={playbackState.paused ? '播放' : '暂停'}
                onClick={toggleVideoPlayback}
              >
                {playbackState.paused ? <Play className="ml-0.5 h-3.5 w-3.5" /> : <Pause className="h-3.5 w-3.5" />}
              </button>
              <span className="w-10 shrink-0 tabular-nums text-white/90">
                {formatVideoPlaybackTime(playbackState.currentTime)}
              </span>
              <div
                ref={progressBarRef}
                className="relative h-5 flex-1 cursor-pointer py-2"
                role="slider"
                aria-label="视频进度"
                aria-valuemin={0}
                aria-valuemax={Math.max(0, Math.round(playbackState.duration))}
                aria-valuenow={Math.max(0, Math.round(playbackState.currentTime))}
                onPointerDown={handleVideoProgressPointerDown}
              >
                <div className="h-1 rounded-full bg-white/22">
                  <div
                    className="relative h-full rounded-full bg-blue-400"
                    style={{ width: `${Math.round(playbackState.progress * 10000) / 100}%` }}
                  >
                    <span className="absolute right-0 top-1/2 h-3 w-3 -translate-y-1/2 translate-x-1/2 rounded-full bg-blue-300 shadow-[0_0_8px_rgba(96,165,250,0.75)]" />
                  </div>
                </div>
              </div>
              <span className="w-10 shrink-0 text-right tabular-nums text-white/76">
                {formatVideoPlaybackTime(playbackState.duration)}
              </span>
              <button
                type="button"
                className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full transition-colors ${
                  showFrameCaptureMenu || capturingFrameMode
                    ? 'bg-blue-500/28 text-blue-100'
                    : 'bg-white/10 text-white hover:bg-white/18'
                }`}
                title="视频截帧"
                aria-label="视频截帧"
                onClick={(event) => {
                  event.stopPropagation();
                  setShowFrameCaptureMenu((value) => !value);
                }}
              >
                {capturingFrameMode ? <Sparkles className="h-3.5 w-3.5 animate-spin" /> : <Camera className="h-3.5 w-3.5" />}
              </button>
              {showFrameCaptureMenu ? (
                <div
                  className="absolute bottom-[46px] right-3 z-[80] w-[122px] overflow-hidden rounded-lg border border-white/25 bg-[#05070c]/98 py-1 text-[11px] font-semibold text-white shadow-[0_14px_42px_rgba(0,0,0,0.82)] backdrop-blur-xl"
                  onMouseDown={(event) => event.stopPropagation()}
                  onClick={(event) => event.stopPropagation()}
                >
                  {VIDEO_FRAME_CAPTURE_OPTIONS.map((item) => (
                    <button
                      key={item.mode}
                      type="button"
                      disabled={capturingFrameMode !== null}
                      className="flex w-full items-center px-3 py-1.5 text-left text-white transition-colors hover:bg-blue-500/30 disabled:cursor-not-allowed disabled:opacity-60"
                      onClick={() => void captureFrameImage(item.mode)}
                    >
                      {capturingFrameMode === item.mode ? item.loadingLabel : item.label}
                    </button>
                  ))}
                </div>
              ) : null}
            </div>
          </>
        ) : (
          <div className="flex h-full items-center justify-center text-center text-text-muted">
            <div>
              <VideoIcon className="mx-auto h-12 w-12 opacity-30" strokeWidth={VIDEO_ICON_STROKE_WIDTH} />
            </div>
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
          title={isEditorExpanded ? '\u6536\u8d77\u7f16\u8f91\u533a' : '\u5c55\u5f00\u7f16\u8f91\u533a'}
          aria-label={isEditorExpanded ? '\u6536\u8d77\u7f16\u8f91\u533a' : '\u5c55\u5f00\u7f16\u8f91\u533a'}
        >
          {isEditorExpanded ? <Minimize2 className="h-4 w-4" /> : <Expand className="h-4 w-4" />}
        </button>

        {isFirstLastFrameMode ? (
          <div className="nodrag flex shrink-0 items-center gap-2 rounded-lg border border-sky-400/25 bg-sky-500/[0.07] px-2 py-1.5">
            <span className="shrink-0 text-[10px] font-semibold tracking-wide text-sky-100/80">首尾帧</span>
            {renderFrameSlot('first', '首帧')}
            <ArrowRight className="h-3.5 w-3.5 shrink-0 text-white/25" />
            {renderFrameSlot('last', '尾帧')}
            <span className="ml-auto max-w-[132px] text-[9px] leading-[1.35] text-white/38">
              点击槽位上图，留空则按参考图顺序
            </span>
          </div>
        ) : null}
        <input
          ref={frameFileInputRef}
          type="file"
          accept="image/*"
          className="hidden"
          onChange={handleFrameFileChange}
        />
        <div className="video-reference-scrollbar flex shrink-0 items-center gap-1.5 overflow-x-auto pb-1 pr-10">
          {referenceItems.map((item) => {
            const isImageItem = item.type === 'image';
            const isAudioItem = item.type === 'audio';
            const isVideoItem = item.type === 'video';
            const isVoiceItem = item.type === 'voice';
            const isMediaReferenceItem = isImageItem || isVideoItem;
            const canDisconnectReferenceItem = isImageItem || isVideoItem || isAudioItem || isVoiceItem;
            const isManual = (isImageItem && manualReferenceImages.includes(item.imageUrl))
              || (isAudioItem && manualReferenceAudios.includes(item.audioUrl));
            const mediaReferenceNumber = mediaReferenceNumberByKey.get(item.key);
            const mediaPreviewSource = isImageItem
              ? resolveOriginalFirstImageDisplayUrl(item.imageUrl, item.previewImageUrl) || item.displayUrl
              : isVideoItem
                ? item.displayUrl
                : '';
            const mediaReferenceTitle = isMediaReferenceItem
              ? (item.label || (isVideoItem ? item.title : '') || `参考${mediaReferenceNumber ?? ''}`).trim()
              : '';
            const previewVoiceUrl = isVoiceItem
              ? item.voiceUrl || item.voicePresetPreviewUrl || ''
              : isAudioItem
                ? item.audioUrl
                : '';
            const previewVoiceLabel = (isVoiceItem || isAudioItem)
              ? item.label || item.title || '音色'
              : '';
            const isActiveVoicePreview = Boolean(
              previewVoiceLabel
              && activePromptVoicePreviewLabelRef.current === previewVoiceLabel
              && (voicePreviewState.status === 'playing' || voicePreviewState.status === 'loading')
            );
            return (
              <div
                key={item.key}
                className={`group/ref relative h-10 w-10 shrink-0 overflow-hidden rounded-md border ${
                  isImageItem
                    ? 'border-[rgba(148,163,184,0.38)] bg-surface-dark'
                    : isAudioItem
                      ? 'border-fuchsia-400/35 bg-fuchsia-500/12'
                      : isVideoItem
                        ? 'border-amber-400/35 bg-amber-500/12'
                        : 'border-violet-400/35 bg-violet-500/12'
                } ${
                  isActiveVoicePreview
                    ? 'ring-2 ring-blue-400/80'
                    : ''
                } ${
                  (isVoiceItem || isAudioItem) && !previewVoiceUrl
                    ? 'cursor-help opacity-60'
                    : (isVoiceItem || isAudioItem)
                      ? 'cursor-pointer'
                      : ''
                }`}
                title={isMediaReferenceItem
                  ? mediaReferenceTitle
                  : previewVoiceUrl
                    ? `${item.title}：点击试听 / 停止`
                    : `${item.title}：未找到可试听音频`}
                onClick={(event) => {
                  if (item.type !== 'voice' && item.type !== 'audio') {
                    return;
                  }
                  event.stopPropagation();
                  toggleReferenceVoicePreview(previewVoiceLabel, previewVoiceUrl);
                }}
                onMouseEnter={(event) => {
                  if (isMediaReferenceItem) {
                    showReferenceMediaPreview(event, {
                      key: item.key,
                      kind: isImageItem ? 'image' : 'video',
                      src: mediaPreviewSource,
                      label: mediaReferenceTitle,
                    });
                  } else if (item.type === 'voice' || item.type === 'audio') {
                    preloadVoicePreview(previewVoiceUrl);
                  }
                }}
                onMouseLeave={() => {
                  if (isMediaReferenceItem) {
                    hideReferenceMediaPreview(item.key);
                  }
                }}
              >
                {isImageItem ? (
                  <CanvasNodeImage
                    src={item.displayUrl}
                    alt={item.label}
                    viewerSourceUrl={resolveOriginalFirstImageDisplayUrl(item.imageUrl, item.previewImageUrl)}
                    viewerImageList={referenceViewerList}
                    className="h-full w-full object-cover"
                    draggable={false}
                  />
                ) : isVideoItem ? (
                  <div className="relative h-full w-full bg-black">
                    <video
                      src={item.displayUrl}
                      muted
                      playsInline
                      preload="metadata"
                      className="h-full w-full object-cover opacity-90"
                      onMouseDown={(event) => event.stopPropagation()}
                    />
                    <span className="absolute bottom-0.5 left-0.5 flex h-3.5 w-3.5 items-center justify-center rounded-full bg-black/65 text-amber-100">
                      <VideoIcon className="h-2 w-2" strokeWidth={VIDEO_ICON_STROKE_WIDTH} />
                    </span>
                  </div>
                ) : isAudioItem ? (
                  <div className="flex h-full w-full flex-col items-center justify-center gap-0.5 text-fuchsia-100">
                    <Music className="h-3.5 w-3.5" />
                    <span className="max-w-[34px] truncate text-[7px] leading-none text-fuchsia-100/70">
                      {item.title}
                    </span>
                  </div>
                ) : (
                  <div className="flex h-full w-full flex-col items-center justify-center gap-0.5 text-violet-100">
                    <Mic2 className="h-3.5 w-3.5" />
                    <span className="max-w-[34px] truncate text-[7px] leading-none text-violet-100/70">
                      {item.title}
                    </span>
                  </div>
                )}
                {isMediaReferenceItem ? (
                  <span className="pointer-events-none absolute right-0.5 top-0.5 flex h-3.5 min-w-3.5 items-center justify-center rounded-full bg-black/72 px-0.5 text-[9px] font-semibold leading-none text-white shadow">
                    {mediaReferenceNumber}
                  </span>
                ) : null}
                {canDisconnectReferenceItem && (
                  <button
                    type="button"
                    className={`absolute top-0.5 flex h-3.5 w-3.5 items-center justify-center rounded-full bg-black/72 text-white/90 opacity-85 shadow transition-opacity hover:bg-red-500 hover:text-white group-hover/ref:opacity-100 ${
                      isVoiceItem ? 'right-0.5' : 'left-0.5'
                    }`}
                    onClick={(event) => {
                      event.stopPropagation();
                      event.preventDefault();
                      if (isImageItem) {
                        disconnectReferenceMedia('image', item.imageUrl);
                      } else if (isVideoItem) {
                        disconnectReferenceMedia('video', item.videoUrl);
                      } else if (isAudioItem) {
                        stopVoicePreview();
                        disconnectReferenceMedia('audio', item.audioUrl);
                      } else if (isVoiceItem) {
                        removeRoleVoiceReference(
                          item.nodeId,
                          [item.label, item.title].filter(Boolean),
                          [item.voiceUrl ?? '', item.voicePresetPreviewUrl ?? '']
                        );
                      }
                      hideReferenceMediaPreview(item.key);
                    }}
                    title={isVoiceItem ? '移除音色参考' : isManual ? t('common.delete') : '断开连线'}
                  >
                    <X className="h-2.5 w-2.5" />
                  </button>
                )}
              </div>
            );
          })}
          {canAddReferenceImage && (
            <button
              type="button"
              className="nodrag flex h-10 w-10 shrink-0 flex-col items-center justify-center rounded-md border border-dashed border-[rgba(148,163,184,0.40)] bg-surface-dark/70 text-text-muted transition-colors hover:border-[rgba(148,163,184,0.58)] hover:text-text-dark"
              onClick={(event) => {
                event.stopPropagation();
                referenceInputRef.current?.click();
              }}
              title={t('node.imageNode.addReference')}
            >
              <Plus className="h-3.5 w-3.5" />
              <span className="text-[9px]">{t('node.imageNode.add')}</span>
            </button>
          )}
          <input
            ref={referenceInputRef}
            type="file"
            accept="image/*"
            multiple
            className="hidden"
            onChange={handleReferenceFileChange}
          />
          <audio
            ref={voicePreviewRef}
            preload="metadata"
            className="hidden"
          />
        </div>

        {referenceHoverPreview && typeof document !== 'undefined' ? createPortal(
          <div
            className={`pointer-events-none fixed z-[9999] max-h-[232px] max-w-[360px] -translate-x-1/2 overflow-hidden rounded-2xl border border-[rgba(148,163,184,0.42)] bg-[#111217]/96 p-1.5 shadow-2xl ring-1 ring-black/40 backdrop-blur-xl ${
              referenceHoverPreview.placement === 'above' ? '-translate-y-full' : ''
            }`}
            style={{ left: referenceHoverPreview.left, top: referenceHoverPreview.top }}
          >
            {referenceHoverPreview.kind === 'image' ? (
              <img
                src={referenceHoverPreview.src}
                alt={referenceHoverPreview.label}
                className="block max-h-[204px] max-w-[344px] rounded-xl object-contain"
                draggable={false}
              />
            ) : (
              <video
                src={referenceHoverPreview.src}
                muted
                autoPlay
                loop
                playsInline
                preload="metadata"
                className="block max-h-[204px] max-w-[344px] rounded-xl object-contain"
              />
            )}
            <div className="max-w-[344px] truncate px-1 pb-0.5 pt-1 text-center text-[11px] font-medium leading-4 text-white/85">
              {referenceHoverPreview.label}
            </div>
          </div>,
          document.body
        ) : null}

        <label ref={promptAreaRef} className={`relative min-h-0 p-2 ${isEditorExpanded ? 'flex-1' : 'h-40 shrink-0'}`}>
          <div className="relative h-full min-h-0">
            <div
              ref={promptHighlightRef}
              aria-hidden="true"
              className="prompt-editor-scrollbar pointer-events-none absolute inset-0 z-20 overflow-y-auto overflow-x-hidden text-[12px] leading-5 text-white/78"
            >
              <div className="min-h-full whitespace-pre-wrap break-words px-1 py-0.5">
                {renderVideoPromptWithReferenceHighlights(
                  promptDraft,
                  promptReferenceLabels,
                  voiceReferenceLabelSet,
                  playableVoiceReferenceLabelSet,
                  handlePromptVoiceReferenceClick
                )}
              </div>
            </div>
            <textarea
              ref={textareaRef}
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
              onClick={handlePromptClick}
              onMouseDown={(event) => event.stopPropagation()}
              placeholder={t('node.imageEdit.promptPlaceholder')}
              className="prompt-editor-scrollbar nodrag nowheel relative z-10 h-full w-full resize-none overflow-y-auto overflow-x-hidden border-none bg-transparent px-1 py-0.5 text-[12px] leading-5 text-transparent caret-white outline-none placeholder:text-white/32 focus:border-transparent whitespace-pre-wrap break-words"
              style={{ WebkitTextFillColor: 'transparent' }}
            />
            {promptVoicePreviewPopover && (
              <div
                className="nodrag nowheel absolute z-40 w-[168px] rounded-xl border border-[rgba(96,165,250,0.38)] bg-[#111827]/95 p-2 text-white shadow-2xl backdrop-blur"
                style={{ left: promptVoicePreviewPopover.left, top: promptVoicePreviewPopover.top }}
                data-canvas-editor-popover="true"
                onMouseDown={(event) => event.stopPropagation()}
                onClick={(event) => event.stopPropagation()}
              >
                <div className="mb-1.5 flex items-center gap-1.5 text-[11px] font-medium text-blue-100">
                  <Mic2 className="h-3.5 w-3.5 text-blue-300" />
                  <span className="min-w-0 flex-1 truncate">@{promptVoicePreviewPopover.label}</span>
                  <button
                    type="button"
                    className="rounded p-0.5 text-white/55 hover:bg-white/10 hover:text-white"
                    onClick={closePromptVoicePreviewPopover}
                    title="鍏抽棴"
                  >
                    <X className="h-3 w-3" />
                  </button>
                </div>
                {promptVoicePreviewPopover.previewUrl ? (
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      className="flex flex-1 items-center justify-center gap-1 rounded-lg bg-blue-500/20 px-2 py-1.5 text-[11px] text-blue-50 transition-colors hover:bg-blue-500/32"
                      onClick={() => {
                        togglePromptVoicePreview(promptVoicePreviewPopover.label, promptVoicePreviewPopover.previewUrl);
                      }}
                    >
                      <Play className="h-3 w-3" />
                      试听
                    </button>
                    <button
                      type="button"
                      className="rounded-lg bg-white/8 px-2 py-1.5 text-[11px] text-white/75 transition-colors hover:bg-white/14 hover:text-white"
                      onClick={stopPromptVoicePreview}
                    >
                      停止
                    </button>
                  </div>
                ) : (
                  <div className="rounded-lg bg-white/6 px-2 py-1.5 text-[11px] leading-4 text-white/62">
                    该音色暂无可试听音频
                  </div>
                )}
              </div>
            )}
            {showReferencePicker && referencePickerItems.length > 0 && (
              <div
                className="nodrag nowheel absolute z-30 w-[112px] overflow-hidden rounded-xl border border-[rgba(255,255,255,0.16)] bg-surface-dark shadow-xl"
                style={{ left: referencePickerAnchor.left, top: referencePickerAnchor.top }}
                onMouseDown={(event) => event.stopPropagation()}
                onWheelCapture={(event) => {
                  event.stopPropagation();
                }}
              >
                <div
                  className="ui-scrollbar nowheel max-h-[180px] overflow-y-auto"
                  onWheelCapture={(event) => {
                    event.stopPropagation();
                  }}
                >
                  {referencePickerItems.map((item, index) => (
                    <button
                      key={`${item.key}-${index}`}
                      type="button"
                      onClick={(event) => {
                        event.stopPropagation();
                        const previewUrl = item.type === 'voice'
                          ? item.voiceUrl || item.voicePresetPreviewUrl
                          : item.type === 'audio'
                            ? item.audioUrl
                            : '';
                        if (item.type === 'voice') {
                          toggleReferenceVoicePreview(item.label || item.title || '音色', previewUrl);
                        } else if (item.type === 'audio') {
                          toggleReferenceVoicePreview(item.label || item.title || '音色', previewUrl);
                        }
                        insertVideoReference(index);
                      }}
                      onMouseEnter={() => {
                        setReferencePickerActiveIndex(index);
                        if (item.type === 'voice') {
                          preloadVoicePreview(item.voiceUrl || item.voicePresetPreviewUrl);
                        } else if (item.type === 'audio') {
                          preloadVoicePreview(item.audioUrl);
                        }
                      }}
                      className={`flex w-full items-center gap-1.5 border border-transparent bg-bg-dark/70 px-1.5 py-1.5 text-left text-[11px] leading-tight text-text-dark transition-colors hover:border-[rgba(255,255,255,0.18)] ${
                        referencePickerActiveIndex === index
                          ? 'border-[rgba(255,255,255,0.24)] bg-bg-dark'
                          : ''
                      }`}
                    >
                      {item.type === 'image' ? (
                        <CanvasNodeImage
                          src={item.displayUrl}
                          alt={item.label}
                          viewerSourceUrl={resolveOriginalFirstImageDisplayUrl(item.imageUrl, item.previewImageUrl)}
                          viewerImageList={referenceViewerList}
                          className="h-7 w-7 rounded object-cover"
                          draggable={false}
                        />
                      ) : (
                        <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded bg-violet-500/15 text-violet-100">
                          {item.type === 'audio' ? (
                            <Music className="h-3.5 w-3.5" />
                          ) : item.type === 'video' ? (
                            <VideoIcon className="h-3.5 w-3.5" strokeWidth={VIDEO_ICON_STROKE_WIDTH} />
                          ) : (
                            <Mic2 className="h-3.5 w-3.5" />
                          )}
                        </span>
                      )}
                      <span className="min-w-0 flex-1 truncate">{item.label}</span>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        </label>

        {voicePreviewState.status !== 'idle' ? (
          <div
            className={`flex shrink-0 items-center gap-2 rounded-lg border px-2 py-1 text-[11px] leading-4 ${
              voicePreviewState.status === 'error'
                ? 'border-red-400/24 bg-red-500/10 text-red-100'
                : 'border-blue-400/24 bg-blue-500/10 text-blue-100'
            }`}
            onMouseDown={(event) => event.stopPropagation()}
          >
            <span className="min-w-0 flex-1 truncate">
              {voicePreviewState.status === 'error'
                ? voicePreviewState.message ?? '音频播放失败，请检查音色文件'
                : voicePreviewState.status === 'loading'
                  ? `正在加载试听：${voicePreviewState.label ?? '音色'}...`
                  : `正在试听：${voicePreviewState.label ?? '音色'}，再次点击同一个音色可停止`}
            </span>
            {voicePreviewState.status === 'loading' || voicePreviewState.status === 'playing' ? (
              <button
                type="button"
                className="shrink-0 rounded-md bg-white/10 px-1.5 py-0.5 text-[10px] text-white/80 transition-colors hover:bg-white/18 hover:text-white"
                onClick={(event) => {
                  event.stopPropagation();
                  stopVoicePreview();
                }}
              >
                停止
              </button>
            ) : null}
          </div>
        ) : null}

        <div className="mt-2 flex shrink-0 flex-wrap items-center gap-1">
          <ModelParamsControls
            imageModels={videoModels}
            selectedModel={videoParamsControlModel}
            resolutionOptions={videoResolutionOptions}
            selectedResolution={selectedResolutionOption}
            selectedAspectRatio={selectedAspectRatioOption}
            aspectRatioOptions={selectedModel.aspectRatios}
            expandDreaminaVersions
            onModelChange={(modelId, version) => {
              setLastSelectedModelId('video', modelId);
              updateNodeData(id, {
                model: modelId,
                ...(version ? { extraParams: { ...data.extraParams, model_version: version } } : {}),
                generationError: null,
                generationErrorDetails: null,
              });
            }}
            onResolutionChange={(resolution) => {
              updateNodeData(id, { size: resolution });
              setGlobalMediaOutputDefaults({ videoResolution: resolution });
            }}
            onAspectRatioChange={(aspectRatio) => {
              updateNodeData(id, { requestAspectRatio: aspectRatio });
              if (aspectRatio !== AUTO_REQUEST_ASPECT_RATIO) setGlobalMediaOutputDefaults({ videoAspectRatio: aspectRatio });
            }}
            extraParams={data.extraParams}
            onExtraParamChange={(key, value) =>
              updateNodeData(id, {
                extraParams: {
                  ...(data.extraParams ?? {}),
                  [key]: value,
                },
              })
            }
            triggerSize="sm"
            chipClassName={NODE_CONTROL_CHIP_CLASS}
            modelChipClassName={`${NODE_CONTROL_MODEL_CHIP_CLASS} !h-7 !rounded-lg !px-2`}
            paramsChipClassName={NODE_CONTROL_PARAMS_CHIP_CLASS}
            showProviderName={false}
            showExtraParamsInParamsPanel={false}
          />

          {videoVersionParam?.options?.length ? (
            <div className="relative shrink-0">
              <button
                type="button"
                className={`${NODE_CONTROL_CHIP_CLASS} inline-flex h-7 items-center gap-1 rounded-lg px-2 text-[10px] font-medium text-white/76 transition-colors hover:bg-white/[0.07] hover:text-white`}
                onClick={(event) => {
                  event.stopPropagation();
                  setShowReferencePicker(false);
                  setShowVideoModeMenu(false);
                  setShowVideoVersionMenu((value) => !value);
                }}
              >
                <span>{selectedVideoVersionLabel}</span>
              </button>
              {showVideoVersionMenu ? (
                <div
                  data-canvas-editor-popover="true"
                  className="absolute left-0 bottom-full z-[90] mb-1.5 min-w-[112px] rounded-xl border border-white/10 bg-[#0b0d12] p-1.5 shadow-[0_18px_54px_rgba(0,0,0,0.72)]"
                >
                  {videoVersionParam.options.map((option) => (
                    <button
                      key={option.value}
                      type="button"
                      className={`flex h-8 w-full items-center rounded-lg px-2 text-left text-[10px] font-semibold transition-colors ${
                        option.value === selectedVideoVersionValue
                          ? 'bg-white/12 text-white'
                          : 'text-white/50 hover:bg-white/[0.07] hover:text-white/82'
                      }`}
                      onClick={(event) => {
                        event.stopPropagation();
                        updateNodeData(id, {
                          extraParams: {
                            ...(data.extraParams ?? {}),
                            [videoVersionParam.key]: option.value,
                          },
                        });
                        setShowVideoVersionMenu(false);
                      }}
                    >
                      {option.label}
                    </button>
                  ))}
                </div>
              ) : null}
            </div>
          ) : null}

          <VideoModeChip
            options={videoModeOptions}
            value={selectedVideoModeOption.value}
            open={showVideoModeMenu}
            onOpenChange={(open) => {
              setShowReferencePicker(false);
              setShowVideoVersionMenu(false);
              setShowVideoModeMenu(open);
            }}
            onChange={(mode) => {
              updateNodeData(id, {
                generationMode: mode,
                extraParams: {
                  ...(data.extraParams ?? {}),
                  ...getRunningHubVideoModeExtraParams(selectedModel, mode),
                  ...getMartVideoModeExtraParams(selectedModel, mode),
                },
              });
            }}
          />

          <div
            className={`${NODE_CONTROL_CHIP_CLASS} inline-flex h-7 shrink-0 cursor-default select-none items-center gap-1 rounded-lg px-2 text-[10px] font-medium text-white/76`}
            title={`Max duration: ${maxDurationSeconds}s`}
          >
            <Clock3 className="h-3 w-3 text-white/62" />
            <input
              type="range"
              min={minDurationSeconds}
              max={maxDurationSeconds}
              step={durationStepSeconds}
              value={selectedDurationSeconds}
              className="ai-video-duration-slider nodrag nowheel h-1 w-16 cursor-pointer accent-[rgb(50,101,188)]"
              onMouseDown={(event) => event.stopPropagation()}
              onPointerDown={(event) => event.stopPropagation()}
              onChange={(event) => updateNodeData(id, { durationSeconds: Number(event.target.value) })}
            />
            <span className="min-w-[28px] cursor-default select-none text-right">{selectedDurationSeconds}S</span>
          </div>

          <div className="ml-auto" />

          <div className="relative shrink-0">
            <button
              type="button"
              className={`${NODE_CONTROL_CHIP_CLASS} inline-flex h-7 w-7 items-center justify-center rounded-full border border-white/10 p-0 text-white/72 transition-colors hover:bg-white/[0.08] hover:text-white`}
              title="额外参数"
              aria-label="额外参数"
              onClick={(event) => {
                event.stopPropagation();
                setShowReferencePicker(false);
                setShowVideoModeMenu(false);
                setShowVideoVersionMenu(false);
                setShowAdvancedSettings((value) => !value);
              }}
            >
              <Settings2 className="h-3.5 w-3.5" />
            </button>
            {showAdvancedSettings ? (
              <div
                data-canvas-editor-popover="true"
                className="absolute right-0 top-full z-[95] mt-1.5 w-[min(360px,calc(100vw-80px))] rounded-2xl bg-[#0d0e14]/95 px-3 py-2.5 text-white shadow-[0_18px_54px_rgba(0,0,0,0.72)] backdrop-blur-xl"
                onMouseDown={(event) => event.stopPropagation()}
                onClick={(event) => event.stopPropagation()}
              >
                {advancedExtraParamSchema.length > 0 ? (
                  <div className="max-h-[210px] space-y-0.5 overflow-y-auto">
                    {advancedExtraParamSchema.map((definition) => {
                      const value = resolveAdvancedExtraParamValue(definition);
                      const label = definition.label;
                      return (
                        <div key={definition.key} className="grid grid-cols-[92px_minmax(0,1fr)] items-center gap-2 px-0.5 py-1">
                          <div className="min-w-0">
                            <div className="text-[10px] font-medium leading-4 text-white/78">{label}</div>
                          </div>

                          {definition.type === 'boolean' ? (
                            <div className="flex justify-end gap-1.5">
                              {[true, false].map((option) => {
                                const active = normalizeBooleanExtraParamValue(value) === option;
                                return (
                                  <button
                                    key={String(option)}
                                    type="button"
                                    className={`h-6 min-w-7 rounded-xl px-2 text-[10px] font-semibold transition-colors ${
                                      active
                                        ? 'bg-[#2d2e35] text-white shadow-[inset_0_0_0_1px_rgba(255,255,255,0.04)]'
                                        : 'bg-transparent text-white/34 hover:text-white/62'
                                    }`}
                                    onClick={(event) => {
                                      event.preventDefault();
                                      event.stopPropagation();
                                      updateAdvancedExtraParam(definition.key, option);
                                    }}
                                  >
                                    {option ? '是' : '否'}
                                  </button>
                                );
                              })}
                            </div>
                          ) : definition.type === 'enum' && definition.options ? (
                            <select
                              value={String(value ?? '')}
                              className="nodrag h-6 w-full rounded-lg border-none bg-white/[0.08] px-2 text-[10px] font-medium text-white outline-none"
                              onChange={(event) => updateAdvancedExtraParam(definition.key, event.target.value)}
                            >
                              {definition.options.map((option) => (
                                <option key={option.value} value={option.value}>{option.label}</option>
                              ))}
                            </select>
                          ) : definition.type === 'number' ? (
                            <input
                              type="number"
                              min={definition.min}
                              max={definition.max}
                              step={definition.step}
                              value={typeof value === 'number' ? String(value) : ''}
                              className="nodrag h-6 w-full rounded-lg border-none bg-white/[0.08] px-2 text-[10px] font-medium text-white outline-none"
                              onChange={(event) => updateAdvancedExtraParam(definition.key, Number(event.target.value))}
                            />
                          ) : (
                            <input
                              value={typeof value === 'string' ? value : ''}
                              className="nodrag h-6 w-full rounded-lg border-none bg-white/[0.08] px-2 text-[10px] font-medium text-white outline-none"
                              onChange={(event) => updateAdvancedExtraParam(definition.key, event.target.value)}
                            />
                          )}
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <div className="px-3 py-4 text-center text-sm text-white/45">
                    当前模型暂无高级参数。
                  </div>
                )}
              </div>
            ) : null}
          </div>

          <div className="inline-flex shrink-0 items-center gap-1">
            {modelPrice.show && modelPrice.label && <NodePriceBadge label={modelPrice.label} title={modelPrice.title} />}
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
      </div>
      )}

      <Handle
        type="target"
        id="target"
        position={Position.Left}
        className="!h-2 !w-2 !border-surface-dark !bg-accent"
      />
      <Handle
        type="source"
        id="source"
        position={Position.Right}
        className="!h-2 !w-2 !border-surface-dark !bg-accent"
      />
      <NodeResizeHandle
        minWidth={VIDEO_GEN_NODE_MIN_WIDTH}
        minHeight={VIDEO_GEN_NODE_MIN_HEIGHT}
        maxWidth={VIDEO_GEN_NODE_MAX_WIDTH}
        maxHeight={VIDEO_GEN_NODE_MAX_HEIGHT}
      />
    </div>
  );
});

VideoGenNode.displayName = 'VideoGenNode';













