import { type CanvasNodeData, CANVAS_NODE_TYPES } from '@/features/canvas/domain/canvasNodes';
import { formatImagePromptPresetTag } from '@/features/canvas/imagePromptPresets';
import { DEFAULT_IMAGE_MODEL_ID } from '@/features/canvas/models';
import { useCanvasStore } from '@/stores/canvasStore';
import {
  DRAMA_WORKFLOW_STYLE_SCOPE,
  formatDramaWorkflowStylePrefix,
  isDramaWorkflowStyleEnabled,
  prependDramaWorkflowStyle,
} from './workflowStyle';
import { useSettingsStore } from '@/stores/settingsStore';

export interface ImageActionPreset {
  promptTag?: string;
  fallbackPrompt: string;
  imageCardType?: 'image' | 'roleImage';
  displayName?: string;
  internalGenerationPrompt?: string;
  requestAspectRatio?: string;
  aspectRatio?: string;
  imageViewMode?: 'normal' | 'panorama';
  panoramaPostProcess?: boolean;
}

export const PANORAMA_PROMPT_TAG = '【720°全景图】';
export const LINE_ART_DISPLAY_NAME = '线稿图';
const lineArtPrompt = `${formatImagePromptPresetTag(LINE_ART_DISPLAY_NAME)}\n生成 @${LINE_ART_DISPLAY_NAME}，保持原图主体轮廓和关键结构。`;

export const panoramaPreset: ImageActionPreset = {
  fallbackPrompt: PANORAMA_PROMPT_TAG,
  displayName: '720°全景图',
  requestAspectRatio: '2:1',
  aspectRatio: '2:1',
  imageViewMode: 'panorama',
  panoramaPostProcess: true,
};

export const lineArtPreset: ImageActionPreset = {
  fallbackPrompt: lineArtPrompt,
  displayName: LINE_ART_DISPLAY_NAME,
  internalGenerationPrompt: `将参考图转换为清晰线稿图，保留主体结构、轮廓、比例和关键细节，黑白线条干净明确，无多余背景。\n${lineArtPrompt}`,
};

export function createDownstreamImageNodeWithPresetTag(input: ImageActionPreset & { sourceNodeId: string }): string | null {
  const store = useCanvasStore.getState();
  const rawPrompt = input.promptTag
    ? formatImagePromptPresetTag(input.promptTag)
    : input.fallbackPrompt;
  const sourceNode = store.nodes.find((node) => node.id === input.sourceNodeId);
  const settings = useSettingsStore.getState();
  const sourcePrompt = typeof (sourceNode?.data as { prompt?: unknown } | undefined)?.prompt === 'string'
    ? ((sourceNode?.data as { prompt?: string }).prompt ?? '')
    : '';
  const stylePrefix = formatDramaWorkflowStylePrefix(settings.globalImageStyle);
  const stylePrompt = settings.globalImageStyle?.prompt?.trim() ?? '';
  const sourceStillHasWorkflowStyle =
    Boolean(stylePrefix && sourcePrompt.includes(stylePrefix))
    || Boolean(stylePrompt && sourcePrompt.includes(stylePrompt));
  const workflowStyleScope = isDramaWorkflowStyleEnabled(sourceNode?.data) && sourceStillHasWorkflowStyle
    ? DRAMA_WORKFLOW_STYLE_SCOPE
    : undefined;
  const prompt = workflowStyleScope
    ? prependDramaWorkflowStyle(rawPrompt, settings.globalImageStyle)
    : rawPrompt;
  const position = store.findNodePosition(input.sourceNodeId, 426, 240);
  const targetId = store.addNode(CANVAS_NODE_TYPES.imageEdit, position, {
    displayName: input.displayName ?? input.promptTag ?? '图像',
    imageCardType: input.imageCardType ?? 'roleImage',
    ...(workflowStyleScope ? { workflowStyleScope } : {}),
    ...(workflowStyleScope ? { workflowStyleInlinePrompt: true } : {}),
    model: settings.lastSelectedModelIds.image || DEFAULT_IMAGE_MODEL_ID,
    prompt,
    ...(input.internalGenerationPrompt ? { internalGenerationPrompt: input.internalGenerationPrompt } : {}),
    requestAspectRatio: input.requestAspectRatio ?? '16:9',
    aspectRatio: input.aspectRatio ?? input.requestAspectRatio ?? '16:9',
    ...(input.imageViewMode ? { imageViewMode: input.imageViewMode } : {}),
    ...(typeof input.panoramaPostProcess === 'boolean' ? { panoramaPostProcess: input.panoramaPostProcess } : {}),
    size: '2K',
  } as Partial<CanvasNodeData>);
  store.addEdge(input.sourceNodeId, targetId);
  store.setSelectedNode(targetId);
  return targetId;
}
