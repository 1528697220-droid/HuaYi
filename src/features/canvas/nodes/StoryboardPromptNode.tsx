import { memo, useCallback, useEffect, useMemo, useRef, useState, type UIEvent } from 'react';
import { createPortal } from 'react-dom';
import { Handle, Position, type NodeProps } from '@xyflow/react';
import { BookOpen, Film, Grid2X2, Loader2, Plus, Save, Sparkles, Video as VideoIcon, X } from 'lucide-react';

import {
  CANVAS_NODE_TYPES,
  isImportedImageNode,
  type AssetGroupKind,
  type CanvasEdge,
  type CanvasNode,
  type CanvasNodeData,
  type ImageEditNodeData,
  type ImageSize,
  type StoryboardPromptAssetSelection,
  type StoryboardPromptImageGridCount,
  type StoryboardPromptNodeData,
} from '@/features/canvas/domain/canvasNodes';
import { resolveNodeDisplayName } from '@/features/canvas/domain/nodeDisplay';
import { canvasAiGateway, canvasNodeFactory } from '@/features/canvas/application/canvasServices';
import {
  detectSpeakingRoleVoiceSources,
  rewritePromptWithDetectedRoleVoices,
  type RoleVoiceSource,
} from '@/features/canvas/application/roleVoiceBinding';
import { NodeHeader, NODE_HEADER_FLOATING_POSITION_CLASS } from '@/features/canvas/ui/NodeHeader';
import { NodeResizeHandle } from '@/features/canvas/ui/NodeResizeHandle';
import { UiButton } from '@/components/ui';
import {
  DEFAULT_IMAGE_MODEL_ID,
  DEFAULT_TEXT_MODEL_ID,
  DEFAULT_VIDEO_MODEL_ID,
  buildProviderRuntimeExtraParams,
  getImageModel,
  getTextModel,
  listImageModels,
} from '@/features/canvas/models';
import { formatImagePromptPresetTag, resolvePromptPresetGroups } from '@/features/canvas/imagePromptPresets';
import { getNodeLayoutSize } from '@/features/canvas/application/generatedNodeLayout';
import { resolveMediaCardDisplaySize } from '@/features/canvas/application/imageNodeSizing';
import { useCanvasStore } from '@/stores/canvasStore';
import { getProviderApiKey, resolveActiveImagePromptPresetOverrides, useSettingsStore } from '@/stores/settingsStore';
import {
  cleanStoryboardScenePromptText,
  cleanStoryboardVideoPromptText,
  DEFAULT_VIDEO_PROMPT_RULE,
  emptyStoryboardAssetSelection,
  renderPromptWithAtHighlights,
  resolveStoryboardGridForShotCount,
} from './storyboardPromptUtils';
import {
  isDramaWorkflowStyleEnabled,
  prependDramaWorkflowStyle,
} from '@/features/canvas/application/workflowStyle';

type StoryboardPromptNodeProps = NodeProps & {
  id: string;
  data: StoryboardPromptNodeData;
  selected?: boolean;
};

const MIN_WIDTH = 620;
const MAX_WIDTH = 760;
const MIN_HEIGHT = 460;
const MAX_NODE_HEIGHT = 1100;
const DEFAULT_WIDTH = 720;
const HEADER_HEIGHT = 40;
const SCENE_CARD_HEIGHT = 260;
const SCENE_GAP = 60;
const SCENE_LIST_PADDING_X = 18;
const SCENE_LIST_PADDING_Y = 18;
const BODY_PADDING_Y = 24;
const IMAGE_NODE_HEIGHT = SCENE_CARD_HEIGHT;
const IMAGE_NODE_WIDTH = Math.round(IMAGE_NODE_HEIGHT * 16 / 9);
const STORYBOARD_BOARD_ASPECT_RATIO = '16:9';
const STORYBOARD_BOARD_NODE_SIZE = resolveMediaCardDisplaySize(STORYBOARD_BOARD_ASPECT_RATIO);
const STORYBOARD_BOARD_NODE_WIDTH = STORYBOARD_BOARD_NODE_SIZE.width;
const STORYBOARD_BOARD_NODE_HEIGHT = STORYBOARD_BOARD_NODE_SIZE.height;
const VIDEO_NODE_WIDTH = IMAGE_NODE_WIDTH;
const VIDEO_NODE_HEIGHT = IMAGE_NODE_HEIGHT;
const STORYBOARD_SOURCE_TO_IMAGE_GAP_X = 60;
const STORYBOARD_IMAGE_TO_VIDEO_GAP_X = 90;
const STORYBOARD_GENERATED_ROW_GAP_Y = 94;
const STORYBOARD_IMAGE_GRID_COUNT_OPTIONS: StoryboardPromptImageGridCount[] = ['', 'ai', 4, 6, 9, 12];
const SMART_STORYBOARD_GRID_PRESET_ID = 'smart-storyboard-grid';
const VIDEO_ICON_STROKE_WIDTH = 2.25;
const STORYBOARD_PROMPT_SCROLL_MEMORY = new Map<string, number>();

function normalizeStoryboardPromptScrollTop(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value)
    ? Math.max(0, Math.round(value))
    : 0;
}

function resolveAutoStoryboardKeyframeCount(scene: StoryboardPromptNodeData['scenes'][number]): number {
  const shotCount = scene.shots.map((shot) => cleanStoryboardScenePromptText(shot)).filter(Boolean).length
    || extractShotLinesFromPrompt(getSceneDisplayPrompt(scene)).length
    || Math.max(1, Math.round(Number(scene.gridRows) || 1) * Math.round(Number(scene.gridCols) || 1));
  return Math.max(1, Math.min(12, Math.round(shotCount) || 1));
}

function formatStoryboardGridCountLabel(gridCount: StoryboardPromptImageGridCount | undefined): string | number {
  if (gridCount === undefined) return 9;
  if (gridCount === '') return '空';
  if (gridCount === 'ai') return 'AI';
  return gridCount;
}

function resolveStoryboardPromptVisualWidth(sourceNode: CanvasNode | undefined): number {
  const sourceSize = getNodeLayoutSize(sourceNode, { width: DEFAULT_WIDTH, height: MIN_HEIGHT });
  return Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, sourceSize.width));
}

function resolveGeneratedSceneLayout(sourceNode: CanvasNode | undefined, sceneIndex: number): {
  sceneTop: number;
  imageX: number;
  storyboardX: number;
  videoX: number;
} {
  const sourceX = sourceNode?.position.x ?? 100;
  const sourceY = sourceNode?.position.y ?? 100;
  const sourceWidth = resolveStoryboardPromptVisualWidth(sourceNode);
  const sceneTop = sourceY
    + HEADER_HEIGHT
    + SCENE_LIST_PADDING_Y
    + Math.max(0, sceneIndex) * (IMAGE_NODE_HEIGHT + STORYBOARD_GENERATED_ROW_GAP_Y);
  const sceneRight = sourceX + sourceWidth - SCENE_LIST_PADDING_X;
  const imageX = sceneRight + STORYBOARD_SOURCE_TO_IMAGE_GAP_X;

  return {
    sceneTop,
    imageX,
    storyboardX: imageX,
    videoX: imageX + IMAGE_NODE_WIDTH + STORYBOARD_IMAGE_TO_VIDEO_GAP_X,
  };
}

function modelSupportsAspectRatio(modelId: string, aspectRatio: string): boolean {
  const currentSettings = useSettingsStore.getState();
  const model = getImageModel(modelId, currentSettings.customApiProviders, currentSettings.providerEnabled);
  return model.aspectRatios.some((item) => item.value === aspectRatio);
}

function resolveStoryboardBoardImageModelId(preferredModelId: string | undefined): string {
  if (preferredModelId && modelSupportsAspectRatio(preferredModelId, STORYBOARD_BOARD_ASPECT_RATIO)) {
    return preferredModelId;
  }
  const currentSettings = useSettingsStore.getState();
  const supportedModel = listImageModels(currentSettings.customApiProviders, currentSettings.providerEnabled)
    .find((model) => model.aspectRatios.some((item) => item.value === STORYBOARD_BOARD_ASPECT_RATIO));
  return supportedModel?.id ?? preferredModelId ?? DEFAULT_IMAGE_MODEL_ID;
}

interface AssetCandidate {
  id: string;
  name: string;
  type: 'role' | 'scene' | 'prop' | 'voice';
  variantId?: string;
  variantName?: string;
  variantPrompt?: string;
  variantImageUrl?: string | null;
  variantPreviewImageUrl?: string | null;
  hasVariantImage?: boolean;
}

function pickOriginalImageUrl(
  imageUrl: string | null | undefined,
  previewImageUrl: string | null | undefined
): string | null {
  const original = typeof imageUrl === 'string' && imageUrl.trim() ? imageUrl.trim() : '';
  if (original) return original;
  const preview = typeof previewImageUrl === 'string' && previewImageUrl.trim() ? previewImageUrl.trim() : '';
  return preview || null;
}

function assetCandidateKey(candidate: AssetCandidate): string {
  return [
    candidate.type,
    candidate.id,
    candidate.variantId ?? '',
    candidate.name,
  ].join('::');
}

function makeEdge(source: string, target: string, sourceHandle = 'source'): CanvasEdge {
  return {
    id: `e-${source}-${sourceHandle}-${target}`,
    source,
    target,
    sourceHandle,
    targetHandle: 'target',
    type: 'disconnectableEdge',
  };
}

function sceneSourceHandleId(sceneId: string): string {
  return `scene-source-${sceneId}`;
}

function findLatestStoryboardImageNodeForScene(
  storyboardNodeId: string,
  sceneId: string,
  nodes: CanvasNode[],
  edges: CanvasEdge[]
): CanvasNode | null {
  const sceneHandleId = sceneSourceHandleId(sceneId);
  const storyboardImageNodeIds = new Set(
    edges
      .filter((edge) =>
        edge.source === storyboardNodeId
        && edge.sourceHandle === sceneHandleId
      )
      .map((edge) => edge.target)
  );

  for (let index = nodes.length - 1; index >= 0; index -= 1) {
    const node = nodes[index];
    if (
      storyboardImageNodeIds.has(node.id)
      && node.type === CANVAS_NODE_TYPES.imageEdit
    ) {
      return node;
    }
  }

  return null;
}

function uniq(values: string[]): string[] {
  return Array.from(new Set(values.filter(Boolean)));
}

function resolveParentGroupType(node: CanvasNode, nodes: CanvasNode[]): AssetGroupKind | undefined {
  const parent = node.parentId ? nodes.find((item) => item.id === node.parentId) : null;
  const data = parent?.data as { assetGroupType?: AssetGroupKind } | undefined;
  return data?.assetGroupType;
}

function collectAssetCandidates(nodes: CanvasNode[]): AssetCandidate[] {
  const candidates: AssetCandidate[] = [];
  for (const node of nodes) {
    const data = node.data as Partial<ImageEditNodeData> & Record<string, unknown>;
    const displayName = typeof data.displayName === 'string' && data.displayName.trim()
      ? data.displayName.trim()
      : node.id;
    if (node.type === CANVAS_NODE_TYPES.imageEdit || isImportedImageNode(node)) {
      const groupType = resolveParentGroupType(node, nodes);
      const hasImage = Boolean(pickOriginalImageUrl(data.imageUrl, data.previewImageUrl));
      if (groupType === 'scene' && hasImage) {
        candidates.push({ id: node.id, name: displayName, type: 'scene' });
      } else if (groupType === 'tool' && hasImage) {
        candidates.push({ id: node.id, name: displayName, type: 'prop' });
      } else if (data.imageCardType === 'roleImage' || groupType === 'role'
        || data.voiceUrl || data.voicePresetId || data.roleImageVariants?.length) {
        if (hasImage) {
          candidates.push({ id: node.id, name: displayName, type: 'role' });
          const variants = Array.isArray(data.roleImageVariants) ? data.roleImageVariants : [];
          variants.forEach((variant) => {
            if (
              !variant?.title
              || !pickOriginalImageUrl(variant.imageUrl, variant.previewImageUrl)
              || variant.source === 'original'
              || /^(?:原始造型|默认造型|基础造型|主图)$/u.test(variant.title.trim())
            ) return;
            candidates.push({
              id: node.id,
              name: `${displayName}-${variant.title}`,
              type: 'role',
              variantId: variant.id,
              variantName: variant.title,
              variantPrompt: variant.prompt || variant.description,
              variantImageUrl: pickOriginalImageUrl(variant.imageUrl, variant.previewImageUrl),
              variantPreviewImageUrl: variant.previewImageUrl || null,
              hasVariantImage: true,
            });
          });
        }
        if (data.voiceUrl || data.voicePresetId) {
          candidates.push({ id: node.id, name: `${displayName}音色`, type: 'voice' });
        }
      }
    }
    if (node.type === CANVAS_NODE_TYPES.audioGen) {
      const audioData = node.data as { audioUrl?: string | null };
      if (audioData.audioUrl) {
        candidates.push({ id: node.id, name: displayName, type: 'voice' });
      }
    }
  }
  return candidates;
}

function selectionForType(selection: StoryboardPromptAssetSelection, type: AssetCandidate['type']): string[] {
  if (type === 'role') return selection.roleAssetKeys ?? selection.roleNodeIds;
  if (type === 'scene') return selection.sceneNodeIds;
  if (type === 'prop') return selection.propNodeIds;
  return selection.voiceNodeIds;
}

function withSelectionForType(
  selection: StoryboardPromptAssetSelection,
  type: AssetCandidate['type'],
  values: string[]
): StoryboardPromptAssetSelection {
  if (type === 'role') return {
    ...selection,
    roleAssetKeys: values,
    roleNodeIds: uniq(values.map((value) => value.split('::')[1]).filter(Boolean)),
  };
  if (type === 'scene') return { ...selection, sceneNodeIds: values };
  if (type === 'prop') return { ...selection, propNodeIds: values };
  return { ...selection, voiceNodeIds: values };
}

function normalizeAssetMatchName(value: string): string {
  return value
    .replace(/^@/u, '')
    .replace(/音色$/u, '')
    .trim()
    .toLowerCase();
}

function getMentionedAssetCandidateKeys(promptText: string, assetCandidates: AssetCandidate[]): string[] {
  const sortedCandidates = assetCandidates
    .filter((candidate) => candidate.name.trim())
    .sort((left, right) => right.name.length - left.name.length);
  const keys: string[] = [];
  const mentionRegex = /@/gu;
  let match: RegExpExecArray | null;
  while ((match = mentionRegex.exec(promptText)) !== null) {
    const rest = promptText.slice(match.index + 1);
    const matchedCandidate = sortedCandidates.find((candidate) => rest.startsWith(candidate.name));
    if (matchedCandidate) {
      keys.push(assetCandidateKey(matchedCandidate));
      mentionRegex.lastIndex = match.index + 1 + matchedCandidate.name.length;
    }
  }
  return uniq(keys);
}

function promptIncludesAssetMention(
  promptText: string,
  candidateName: string,
  assetCandidates: AssetCandidate[] = [{ id: '', name: candidateName, type: 'role' }]
): boolean {
  const normalizedName = candidateName.replace(/^@/u, '').trim();
  if (!normalizedName) {
    return false;
  }
  const mentionKeys = getMentionedAssetCandidateKeys(promptText, assetCandidates);
  return assetCandidates.some((candidate) =>
    candidate.name === normalizedName && mentionKeys.includes(assetCandidateKey(candidate))
  );
}

function getBaseRoleCandidates(assetCandidates: AssetCandidate[]): AssetCandidate[] {
  return assetCandidates.filter((candidate) => candidate.type === 'role' && !candidate.variantName);
}

function hasBoundVoiceAsset(roleCandidate: AssetCandidate, assetCandidates: AssetCandidate[]): boolean {
  return assetCandidates.some((candidate) =>
    candidate.type === 'voice'
    && candidate.id === roleCandidate.id
    && candidate.name === `${roleCandidate.name}音色`
  );
}

function collectSelectedRoleVoiceSources(
  selection: StoryboardPromptAssetSelection,
  assetCandidates: AssetCandidate[]
): RoleVoiceSource[] {
  const selectedVoiceNodeIds = new Set(selection.voiceNodeIds);
  return getBaseRoleCandidates(assetCandidates)
    .filter((candidate) =>
      hasBoundVoiceAsset(candidate, assetCandidates)
      && selectedVoiceNodeIds.has(candidate.id)
    )
    .map((candidate) => ({
      nodeId: candidate.id,
      roleName: candidate.name,
    }));
}

function enhanceVideoPromptWithSpeakingVoiceAssets(
  prompt: string,
  selection: StoryboardPromptAssetSelection,
  assetCandidates: AssetCandidate[]
): { prompt: string; selection: StoryboardPromptAssetSelection } {
  const speakingVoiceRoles = detectSpeakingRoleVoiceSources(
    prompt,
    collectSelectedRoleVoiceSources(selection, assetCandidates)
  );

  if (speakingVoiceRoles.length === 0) {
    return { prompt, selection };
  }

  const nextSelection: StoryboardPromptAssetSelection = {
    ...selection,
    roleNodeIds: uniq([...selection.roleNodeIds, ...speakingVoiceRoles.map((candidate) => candidate.nodeId)]),
    voiceNodeIds: uniq([...selection.voiceNodeIds, ...speakingVoiceRoles.map((candidate) => candidate.nodeId)]),
  };

  return {
    prompt: rewritePromptWithDetectedRoleVoices(prompt, speakingVoiceRoles),
    selection: nextSelection,
  };
}

function withAutoSceneAssetSelection(
  selection: StoryboardPromptAssetSelection,
  promptText: string,
  assetCandidates: AssetCandidate[]
): StoryboardPromptAssetSelection {
  if (selection.sceneNodeIds.length > 0) {
    return selection;
  }

  const sceneCandidates = assetCandidates.filter((candidate) => candidate.type === 'scene');
  if (sceneCandidates.length === 0) {
    return selection;
  }

  const matchedSceneCandidates = sceneCandidates.filter((candidate) => {
    return promptIncludesAssetMention(promptText, candidate.name);
  });

  return {
    ...selection,
    sceneNodeIds: uniq([
      ...selection.sceneNodeIds,
      ...matchedSceneCandidates.map((candidate) => candidate.id),
    ]),
  };
}

function enhanceVideoPromptWithSceneAssets(
  prompt: string,
  selection: StoryboardPromptAssetSelection,
  assetCandidates: AssetCandidate[],
  autoSelectScenes = true
): { prompt: string; selection: StoryboardPromptAssetSelection } {
  const nextSelection = autoSelectScenes
    ? withAutoSceneAssetSelection(selection, prompt, assetCandidates)
    : sanitizeAssetSelection(selection, assetCandidates);
  const selectedSceneNames = assetCandidates
    .filter((candidate) =>
      candidate.type === 'scene'
      && nextSelection.sceneNodeIds.includes(candidate.id)
      && !promptIncludesAssetMention(prompt, candidate.name)
    )
    .map((candidate) => `@${candidate.name}`);

  if (selectedSceneNames.length === 0) {
    return { prompt, selection: nextSelection };
  }

  return {
    prompt: `${prompt.trim()}\n\n【自动场景资产】\n${uniq(selectedSceneNames).join('、')}：本 Scene 的场景空间与环境参考。`,
    selection: nextSelection,
  };
}

function mergeAssetSelection(
  baseSelection: StoryboardPromptAssetSelection,
  promptText: string,
  assetCandidates: AssetCandidate[]
): StoryboardPromptAssetSelection {
  const validSelection = sanitizeAssetSelection(baseSelection, assetCandidates);
  const mentionedCandidateKeys = getMentionedAssetCandidateKeys(promptText, assetCandidates);
  if (mentionedCandidateKeys.length === 0) {
    return validSelection;
  }
  const mentionedCandidateKeySet = new Set(mentionedCandidateKeys);

  let nextSelection = validSelection;
  for (const candidate of assetCandidates) {
    const candidateName = normalizeAssetMatchName(candidate.name);
    if (!candidateName) {
      continue;
    }
    const matched = mentionedCandidateKeySet.has(assetCandidateKey(candidate));
    if (!matched) {
      continue;
    }
    const currentValues = selectionForType(nextSelection, candidate.type);
    const nextValue = candidate.type === 'role' ? assetCandidateKey(candidate) : candidate.id;
    nextSelection = withSelectionForType(nextSelection, candidate.type, uniq([...currentValues, nextValue]));
  }
  return withAutoSceneAssetSelection(nextSelection, promptText, assetCandidates);
}

function sanitizeAssetSelection(
  selection: StoryboardPromptAssetSelection,
  assetCandidates: AssetCandidate[]
): StoryboardPromptAssetSelection {
  const validIdsForType = (type: AssetCandidate['type']) => new Set(
    assetCandidates.filter((item) => item.type === type).map((item) => item.id)
  );
  const validRoleIds = validIdsForType('role');
  const validSceneIds = validIdsForType('scene');
  const validPropIds = validIdsForType('prop');
  const validVoiceIds = validIdsForType('voice');
  return {
    roleNodeIds: uniq(selection.roleNodeIds.filter((item) => validRoleIds.has(item))),
    roleAssetKeys: uniq((selection.roleAssetKeys ?? selection.roleNodeIds)
      .map((item) => item.includes('::') ? item : `role::${item}::`)
      .filter((item) => {
        const [, nodeId] = item.split('::');
        return validRoleIds.has(nodeId);
      })),
    sceneNodeIds: uniq(selection.sceneNodeIds.filter((item) => validSceneIds.has(item))),
    propNodeIds: uniq(selection.propNodeIds.filter((item) => validPropIds.has(item))),
    voiceNodeIds: uniq(selection.voiceNodeIds.filter((item) => validVoiceIds.has(item))),
  };
}

function collectUnselectedVoiceNodeIds(
  selection: StoryboardPromptAssetSelection,
  assetCandidates: AssetCandidate[]
): string[] {
  const selectedVoiceNodeIds = new Set(selection.voiceNodeIds);
  return uniq(
    assetCandidates
      .filter((candidate) => candidate.type === 'voice')
      .map((candidate) => candidate.id)
      .filter((nodeId) => nodeId && !selectedVoiceNodeIds.has(nodeId))
  );
}

function defaultAssetSelectionForScene(
  scene: StoryboardPromptNodeData['scenes'][number],
  assetCandidates: AssetCandidate[]
): StoryboardPromptAssetSelection {
  const promptText = buildSceneAssetMatchText(scene);
  return mergeAssetSelection(emptyStoryboardAssetSelection(), promptText, assetCandidates);
}

function draftAssetSelectionForScene(
  scene: StoryboardPromptNodeData['scenes'][number],
  assetCandidates: AssetCandidate[]
): StoryboardPromptAssetSelection {
  if (scene.assetSelectionManual) {
    return sanitizeAssetSelection(scene.assetSelection ?? emptyStoryboardAssetSelection(), assetCandidates);
  }
  return defaultAssetSelectionForScene(scene, assetCandidates);
}

function effectiveAssetSelectionForScene(
  scene: StoryboardPromptNodeData['scenes'][number],
  assetCandidates: AssetCandidate[]
): StoryboardPromptAssetSelection {
  if (scene.assetSelectionManual) {
    return sanitizeAssetSelection(scene.assetSelection ?? emptyStoryboardAssetSelection(), assetCandidates);
  }
  return mergeAssetSelection(
    scene.assetSelection ?? emptyStoryboardAssetSelection(),
    buildSceneAssetMatchText(scene),
    assetCandidates
  );
}

function enhancePromptWithRoleVariantText(
  prompt: string,
  selection: StoryboardPromptAssetSelection,
  assetCandidates: AssetCandidate[]
): string {
  const variantLines = assetCandidates
    .filter((candidate) =>
      candidate.type === 'role'
      && candidate.variantName
      && candidate.variantPrompt
      && selection.roleNodeIds.includes(candidate.id)
      && prompt.toLowerCase().includes(candidate.variantName.toLowerCase())
      && !candidate.hasVariantImage
    )
    .map((candidate) => `@${candidate.name}：${candidate.variantPrompt}`);
  if (variantLines.length === 0) {
    return prompt;
  }
  return `${variantLines.join('\n')}\n${prompt}`;
}

function buildImageNodePrompt(
  cleanPrompt: string,
  gridCount: StoryboardPromptImageGridCount
): string {
  if (gridCount === '' || gridCount === 'ai') {
    return cleanPrompt;
  }
  return [
    formatImagePromptPresetTag(`${gridCount}宫格分镜图`),
    cleanPrompt,
  ].filter(Boolean).join('\n');
}

function buildAiStoryboardGridPrompt(input: {
  cleanPrompt: string;
  presetTitle?: string;
}): string {
  const presetTag = formatImagePromptPresetTag(input.presetTitle || '智能宫格分镜图');
  return [
    presetTag,
    input.cleanPrompt.trim(),
  ].filter(Boolean).join('\n\n');
}

function extractShotLinesFromPrompt(prompt: string): string[] {
  const timedLines = prompt
    .split(/\r?\n/u)
    .map((line) => line.trim())
    .filter((line) => /^\d+\s*[-–—~至]\s*\d+\s*(?:s|秒)?/iu.test(line));
  if (timedLines.length > 0) {
    return timedLines;
  }
  return prompt
    .split(/\r?\n/u)
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !/^photorealistic\b/iu.test(line) && !/^无水印/u.test(line));
}

function HighlightText({ text, assetNames, unavailableNames = [] }: { text: string; assetNames: string[]; unavailableNames?: string[] }) {
  return (
    <>
      {renderPromptWithAtHighlights(text, assetNames, true, unavailableNames).map((part, index) => part.unavailable ? (
        <span
          key={`${part.text}-${index}`}
          title="该音色还没绑定，不会参与配音"
          className="text-[#3b82f6]/45 underline decoration-dotted decoration-current underline-offset-2"
        >
          {part.text}
        </span>
      ) : part.highlighted ? (
        <span key={`${part.text}-${index}`} className="text-[#3b82f6]">
          {part.text}
        </span>
      ) : (
        <span key={`${part.text}-${index}`}>{part.text}</span>
      ))}
    </>
  );
}

function formatSceneTitle(title: string | undefined, index: number): string {
  const sceneLabel = `Scene ${index + 1}`;
  const rawTitle = (title ?? '').trim();
  if (!rawTitle) {
    return sceneLabel;
  }

  const titleWithoutScenePrefix = rawTitle
    .replace(/^scene\s*\d+\s*[:：.\-·、]?\s*/iu, '')
    .trim();

  if (!titleWithoutScenePrefix) {
    return sceneLabel;
  }

  return `${sceneLabel}：${titleWithoutScenePrefix}`;
}

function getSceneDisplayPrompt(scene: StoryboardPromptNodeData['scenes'][number]): string {
  const shots = scene.shots
    .map((shot) => cleanStoryboardScenePromptText(shot))
    .filter(Boolean);
  if (shots.length > 0) {
    return shots.join('\n');
  }
  return cleanStoryboardScenePromptText(scene.prompt);
}

function buildSceneAssetMatchText(scene: StoryboardPromptNodeData['scenes'][number]): string {
  return [
    getSceneDisplayPrompt(scene),
    cleanStoryboardVideoPromptText(scene.videoPrompt ?? ''),
    cleanStoryboardScenePromptText(scene.prompt),
  ].filter(Boolean).join('\n');
}

function buildSceneVideoPromptRewritePrompt(input: {
  sceneTitle: string;
  duration?: string;
  storyboardPrompt: string;
  currentVideoPrompt: string;
  assetNames: string[];
  rule?: string;
}): string {
  return [
    '你是短剧视频提示词导演。请根据当前 Scene 分镜内容，改写一个专门用于视频生成的 videoPrompt。',
    '只输出 videoPrompt 正文，不要 JSON，不要 Markdown，不要解释。',
    '必须严格遵守【视频提示词规则】，不要沿用不符合规则的已有 videoPrompt。',
    '如果已有 videoPrompt 与规则冲突，以【视频提示词规则】为准重新改写。',
    '【视频提示词规则】',
    input.rule?.trim() || DEFAULT_VIDEO_PROMPT_RULE,
    input.assetNames.length > 0 ? `【可用资产名】\n${input.assetNames.map((name) => `@${name}`).join('、')}` : '',
    '【Scene 信息】',
    `标题：${input.sceneTitle}`,
    input.duration ? `时长：${input.duration}` : '',
    `分镜内容：\n${input.storyboardPrompt}`,
    input.currentVideoPrompt ? `已有 videoPrompt：\n${input.currentVideoPrompt}` : '',
  ].filter(Boolean).join('\n\n');
}

function waitForRetry(ms: number): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}

function isTransientTextGenerationError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return /(?:\b502\b|\b503\b|\b504\b|terminated|timeout|timed?\s*out|temporar|网关|超时|临时|连接.*断开)/iu.test(message);
}

async function retryTransientTextGeneration<T>(operation: () => Promise<T>, maxAttempts = 3): Promise<T> {
  let lastError: unknown;
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      return await operation();
    } catch (error) {
      lastError = error;
      if (attempt >= maxAttempts || !isTransientTextGenerationError(error)) {
        throw error;
      }
      await waitForRetry(700 * attempt);
    }
  }
  throw lastError;
}

export const StoryboardPromptNode = memo(({ id, data, selected, width }: StoryboardPromptNodeProps) => {
  const nodes = useCanvasStore((state) => state.nodes);
  const edges = useCanvasStore((state) => state.edges);
  const setCanvasData = useCanvasStore((state) => state.setCanvasData);
  const updateNodes = useCanvasStore((state) => state.updateNodes);
  const updateNodeData = useCanvasStore((state) => state.updateNodeData);
  const setSelectedNode = useCanvasStore((state) => state.setSelectedNode);
  const lastSelectedModelIds = useSettingsStore((state) => state.lastSelectedModelIds);
  const agentImageModelId = typeof data.agentImageModelId === 'string' && data.agentImageModelId.trim()
    ? data.agentImageModelId.trim()
    : '';
  const agentVideoModelId = typeof data.agentVideoModelId === 'string' && data.agentVideoModelId.trim()
    ? data.agentVideoModelId.trim()
    : '';
  const [editingSceneId, setEditingSceneId] = useState<string | null>(null);
  const [draftPrompt, setDraftPrompt] = useState('');
  const [isAssetDialogOpen, setIsAssetDialogOpen] = useState(false);
  const [selectionDraft, setSelectionDraft] = useState<Record<string, StoryboardPromptAssetSelection>>({});
  const [openGridMenuSceneId, setOpenGridMenuSceneId] = useState<string | null>(null);
  const [rewritingVideoSceneId, setRewritingVideoSceneId] = useState<string | null>(null);
  const [isGeneratingAllImages, setIsGeneratingAllImages] = useState(false);
  const [isGeneratingAllVideos, setIsGeneratingAllVideos] = useState(false);
  const sceneListRef = useRef<HTMLDivElement | null>(null);
  const sceneListRestoreFrameRef = useRef<number | null>(null);
  const sceneListScrollPersistTimeoutRef = useRef<number | null>(null);
  const latestSceneListScrollTopRef = useRef(
    STORYBOARD_PROMPT_SCROLL_MEMORY.get(id)
      ?? normalizeStoryboardPromptScrollTop(data.storyboardPromptScrollTop)
  );
  const title = useMemo(() => resolveNodeDisplayName(CANVAS_NODE_TYPES.storyboardPrompt, data), [data]);
  const assetCandidates = useMemo(() => collectAssetCandidates(nodes), [nodes]);
  const assetMentionNames = useMemo(
    () => uniq(assetCandidates.map((item) => item.name)),
    [assetCandidates]
  );
  /** 角色在画布里存在、但还没绑定音色：@X音色 这类引用要弱化显示，而不是掉成普通文字 */
  const unavailableMentionNames = useMemo(() => {
    const voiceNames = new Set(
      assetCandidates.filter((item) => item.type === 'voice').map((item) => item.name)
    );
    return uniq(
      getBaseRoleCandidates(assetCandidates)
        .map((item) => `${item.name}音色`)
        .filter((name) => !voiceNames.has(name))
    );
  }, [assetCandidates]);

  const updateScenes = (scenes: StoryboardPromptNodeData['scenes']) => {
    updateNodeData(id, { scenes } as Partial<CanvasNodeData>);
  };

  const persistSceneListScrollTop = useCallback((scrollTop: number) => {
    const nextScrollTop = normalizeStoryboardPromptScrollTop(scrollTop);
    latestSceneListScrollTopRef.current = nextScrollTop;
    STORYBOARD_PROMPT_SCROLL_MEMORY.set(id, nextScrollTop);
    updateNodes((currentNodes) => {
      let changed = false;
      const nextNodes = currentNodes.map((node) => {
        if (node.id !== id) {
          return node;
        }
        const currentScrollTop = normalizeStoryboardPromptScrollTop(
          (node.data as Partial<StoryboardPromptNodeData>).storyboardPromptScrollTop
        );
        if (currentScrollTop === nextScrollTop) {
          return node;
        }
        changed = true;
        return {
          ...node,
          data: {
            ...node.data,
            storyboardPromptScrollTop: nextScrollTop,
          } as CanvasNodeData,
        };
      });
      return changed ? nextNodes : currentNodes;
    }, { recordHistory: false });
  }, [id, updateNodes]);

  const handleSceneListScroll = useCallback((event: UIEvent<HTMLDivElement>) => {
    const nextScrollTop = normalizeStoryboardPromptScrollTop(event.currentTarget.scrollTop);
    latestSceneListScrollTopRef.current = nextScrollTop;
    STORYBOARD_PROMPT_SCROLL_MEMORY.set(id, nextScrollTop);
    if (sceneListScrollPersistTimeoutRef.current !== null) {
      return;
    }
    sceneListScrollPersistTimeoutRef.current = window.setTimeout(() => {
      sceneListScrollPersistTimeoutRef.current = null;
      persistSceneListScrollTop(latestSceneListScrollTopRef.current);
    }, 120);
  }, [id, persistSceneListScrollTop]);

  useEffect(() => {
    const storedScrollTop = STORYBOARD_PROMPT_SCROLL_MEMORY.get(id);
    const nextScrollTop = storedScrollTop
      ?? normalizeStoryboardPromptScrollTop(data.storyboardPromptScrollTop);
    latestSceneListScrollTopRef.current = nextScrollTop;
    if (sceneListRestoreFrameRef.current !== null) {
      window.cancelAnimationFrame(sceneListRestoreFrameRef.current);
    }
    sceneListRestoreFrameRef.current = window.requestAnimationFrame(() => {
      sceneListRestoreFrameRef.current = null;
      const element = sceneListRef.current;
      if (element && Math.abs(element.scrollTop - nextScrollTop) > 1) {
        element.scrollTop = nextScrollTop;
      }
    });

    return () => {
      if (sceneListRestoreFrameRef.current !== null) {
        window.cancelAnimationFrame(sceneListRestoreFrameRef.current);
        sceneListRestoreFrameRef.current = null;
      }
    };
  });

  useEffect(() => () => {
    if (sceneListScrollPersistTimeoutRef.current !== null) {
      window.clearTimeout(sceneListScrollPersistTimeoutRef.current);
      sceneListScrollPersistTimeoutRef.current = null;
    }
    persistSceneListScrollTop(latestSceneListScrollTopRef.current);
  }, [persistSceneListScrollTop]);
  const customProviders = useSettingsStore((state) => state.customApiProviders);
  const providerEnabled = useSettingsStore((state) => state.providerEnabled);
  const apiKeys = useSettingsStore((state) => state.apiKeys);
  const aiWorkflowRules = useSettingsStore((state) => state.aiWorkflowRules);
  const rawImagePromptPresetOverrides = useSettingsStore((state) => state.imagePromptPresetOverrides);
  const globalImageStyle = useSettingsStore((state) => state.globalImageStyle);
  const imagePromptPresetOverrides = useMemo(
    () => resolveActiveImagePromptPresetOverrides(rawImagePromptPresetOverrides),
    [rawImagePromptPresetOverrides]
  );
  const preferredTextModelId = lastSelectedModelIds.text || data.model || DEFAULT_TEXT_MODEL_ID;
  const smartStoryboardGridPreset = useMemo(
    () => resolvePromptPresetGroups(imagePromptPresetOverrides)
      .flatMap((group) => group.items)
      .find((item) => item.id === SMART_STORYBOARD_GRID_PRESET_ID),
    [imagePromptPresetOverrides]
  );

  useEffect(() => {
    if (data.model === preferredTextModelId) {
      return;
    }
    updateNodeData(id, {
      model: preferredTextModelId,
      generationError: null,
    } as Partial<CanvasNodeData>);
  }, [data.model, id, preferredTextModelId, updateNodeData]);

  const autoFitHeight = Math.max(
    MIN_HEIGHT,
    HEADER_HEIGHT + BODY_PADDING_Y + (data.scenes.length * SCENE_CARD_HEIGHT) + Math.max(0, data.scenes.length - 1) * SCENE_GAP
  );
  const resolvedHeight = Math.min(MAX_NODE_HEIGHT, autoFitHeight);

  useEffect(() => {
    if (!data.autoOpenAssetDialog) {
      return;
    }
    const draft: Record<string, StoryboardPromptAssetSelection> = {};
    for (const scene of data.scenes) {
      draft[scene.id] = draftAssetSelectionForScene(scene, assetCandidates);
    }
    setSelectionDraft(draft);
    setIsAssetDialogOpen(true);
    updateNodeData(id, { autoOpenAssetDialog: false } as Partial<CanvasNodeData>);
  }, [assetCandidates, data.autoOpenAssetDialog, data.scenes, id, updateNodeData]);

  const openEdit = (sceneId: string, prompt: string) => {
    setEditingSceneId(sceneId);
    const scene = data.scenes.find((item) => item.id === sceneId);
    setDraftPrompt(scene ? getSceneDisplayPrompt(scene) : cleanStoryboardScenePromptText(prompt));
  };

  const saveEdit = () => {
    if (!editingSceneId) return;
    const nextShots = extractShotLinesFromPrompt(draftPrompt);
    updateScenes(data.scenes.map((scene) => (
      scene.id === editingSceneId
        ? (() => {
          const fallbackShots = draftPrompt
            .split(/\r?\n/u)
            .map((line) => cleanStoryboardScenePromptText(line.trim()))
            .filter(Boolean);
          const effectiveShots = nextShots.length > 0 ? nextShots : fallbackShots;
          const nextGrid = resolveStoryboardGridForShotCount(effectiveShots.length);
          return {
            ...scene,
            prompt: draftPrompt,
            videoPrompt: draftPrompt,
            shots: effectiveShots,
            gridRows: nextGrid.rows,
            gridCols: nextGrid.cols,
          };
        })()
        : scene
    )));
    setEditingSceneId(null);
    setDraftPrompt('');
  };

  const openAssetDialog = () => {
    const draft: Record<string, StoryboardPromptAssetSelection> = {};
    for (const scene of data.scenes) {
      draft[scene.id] = draftAssetSelectionForScene(scene, assetCandidates);
    }
    setSelectionDraft(draft);
    setIsAssetDialogOpen(true);
  };

  const saveAssetDialog = () => {
    updateScenes(data.scenes.map((scene) => ({
      ...scene,
      assetSelection: selectionDraft[scene.id] ?? emptyStoryboardAssetSelection(),
      assetSelectionManual: true,
    })));
    setIsAssetDialogOpen(false);
  };

  const setDraftSelection = (sceneId: string, type: AssetCandidate['type'], nodeId: string, checked: boolean) => {
    setSelectionDraft((previous) => {
      const current = previous[sceneId] ?? emptyStoryboardAssetSelection();
      const currentValues = selectionForType(current, type);
      const nextValues = checked ? uniq([...currentValues, nodeId]) : currentValues.filter((item) => item !== nodeId);
      return {
        ...previous,
        [sceneId]: withSelectionForType(current, type, nextValues),
      };
    });
  };

  const setSceneStoryboardGridCount = (sceneId: string, gridCount: StoryboardPromptImageGridCount) => {
    updateScenes(data.scenes.map((scene) => (
      scene.id === sceneId
        ? { ...scene, storyboardImageGridCount: gridCount }
        : scene
    )));
  };

  const addScene = () => {
    const nextIndex = data.scenes.length + 1;
    const now = Date.now();
    const newScene = {
      id: `storyboard-prompt-manual-scene-${now}`,
      title: `Scene ${nextIndex}`,
      duration: '',
      prompt: '',
      videoPrompt: '',
      shots: [],
      gridRows: 1,
      gridCols: 1,
      storyboardImageGridCount: 9 as StoryboardPromptImageGridCount,
      assetSelection: emptyStoryboardAssetSelection(),
    };
    updateNodeData(id, {
      scenes: [...data.scenes, newScene],
      hasManualScene: true,
    } as Partial<CanvasNodeData>);
  };

  const createSceneEdges = (sceneSelection: StoryboardPromptAssetSelection, targetId: string): CanvasEdge[] => {
    const selectedIds = uniq([
      ...sceneSelection.roleNodeIds,
      ...sceneSelection.sceneNodeIds,
      ...sceneSelection.propNodeIds,
      ...sceneSelection.voiceNodeIds,
    ]);
    return selectedIds.map((sourceId) => makeEdge(sourceId, targetId));
  };

  const createVariantReferenceNodes = (
    sceneSelection: StoryboardPromptAssetSelection,
    targetId: string,
    targetX: number,
    targetY: number,
    promptText: string
  ): { nodes: CanvasNode[]; edges: CanvasEdge[] } => {
    const variantCandidates = assetCandidates.filter((candidate) =>
      candidate.type === 'role'
      && candidate.variantImageUrl
      && candidate.variantName
      && (sceneSelection.roleAssetKeys ?? []).includes(assetCandidateKey(candidate))
      && promptText.toLowerCase().includes(candidate.variantName.toLowerCase())
    );
    const variantNodes = variantCandidates.map((candidate, index) => {
      const node = canvasNodeFactory.createNode(
        CANVAS_NODE_TYPES.imageEdit,
        { x: targetX - 260, y: targetY + index * 88 },
        {
          displayName: candidate.name,
          imageCardType: 'roleImage',
          prompt: candidate.variantPrompt || candidate.name,
          workflowStyleScope: data.workflowStyleScope,
          model: agentImageModelId || lastSelectedModelIds.image || DEFAULT_IMAGE_MODEL_ID,
          size: '2K' as ImageSize,
          requestAspectRatio: '16:9',
          aspectRatio: '16:9',
          imageUrl: candidate.variantImageUrl,
          previewImageUrl: candidate.variantPreviewImageUrl ?? null,
        } as Partial<CanvasNodeData>
      );
      node.width = 96;
      node.height = 54;
      node.style = { ...(node.style ?? {}), width: 96, height: 54 };
      return node;
    });
    return {
      nodes: variantNodes,
      edges: variantNodes.map((node) => makeEdge(node.id, targetId)),
    };
  };

  const createStoryboardImageForScene = (
    scene: StoryboardPromptNodeData['scenes'][number],
    sceneIndex: number,
    baseNodes: CanvasNode[],
    baseEdges: CanvasEdge[]
  ) => {
    const cleanPrompt = getSceneDisplayPrompt(scene);
    const rawGridCount = scene.storyboardImageGridCount === undefined ? 9 : scene.storyboardImageGridCount;
    const aiKeyframeCount = resolveAutoStoryboardKeyframeCount(scene);
    const resolvedGridCount = rawGridCount === 'ai' ? aiKeyframeCount : rawGridCount;
    const rawImagePrompt = rawGridCount === 'ai'
        ? buildAiStoryboardGridPrompt({
          cleanPrompt,
          presetTitle: smartStoryboardGridPreset?.title,
        })
        : buildImageNodePrompt(cleanPrompt, rawGridCount);
    const imagePrompt = isDramaWorkflowStyleEnabled(data)
      ? prependDramaWorkflowStyle(rawImagePrompt, globalImageStyle)
      : rawImagePrompt;
    const sourceNode = baseNodes.find((node) => node.id === id);
    const generatedLayout = resolveGeneratedSceneLayout(sourceNode, sceneIndex);
    const node = canvasNodeFactory.createNode(
      CANVAS_NODE_TYPES.imageEdit,
      { x: generatedLayout.imageX, y: generatedLayout.sceneTop },
      {
        displayName: rawGridCount === ''
          ? `${scene.title} 分镜图`
          : rawGridCount === 'ai'
            ? `${scene.title} ${smartStoryboardGridPreset?.title || `AI${resolvedGridCount}帧分镜图`}`
            : `${scene.title} ${resolvedGridCount}宫格分镜图`,
        imageCardType: 'roleImage',
        prompt: imagePrompt,
        workflowStyleScope: data.workflowStyleScope,
        ...(isDramaWorkflowStyleEnabled(data) ? { workflowStyleInlinePrompt: true } : {}),
        model: agentImageModelId || lastSelectedModelIds.image || DEFAULT_IMAGE_MODEL_ID,
        size: '2K' as ImageSize,
        requestAspectRatio: '16:9',
        aspectRatio: '16:9',
        imageUrl: null,
        previewImageUrl: null,
        disablePreviewImage: true,
        isSizeManuallyAdjusted: false,
        extraParams: {},
        isGenerating: false,
        generationStartedAt: null,
        generationDurationMs: 60000,
      } as Partial<CanvasNodeData>
    );
    node.width = IMAGE_NODE_WIDTH;
    node.height = IMAGE_NODE_HEIGHT;
    node.style = { ...(node.style ?? {}), width: IMAGE_NODE_WIDTH, height: IMAGE_NODE_HEIGHT };

    const mergedSelection = effectiveAssetSelectionForScene(scene, assetCandidates);
    const sceneEnhanced = enhanceVideoPromptWithSceneAssets(imagePrompt, mergedSelection, assetCandidates, !scene.assetSelectionManual);
    const finalImagePrompt = enhancePromptWithRoleVariantText(sceneEnhanced.prompt, sceneEnhanced.selection, assetCandidates);
    node.data = {
      ...node.data,
      prompt: finalImagePrompt,
    } as typeof node.data;
    const variantRefs = createVariantReferenceNodes(sceneEnhanced.selection, node.id, node.position.x, node.position.y, imagePrompt);
    const newEdges = [
      makeEdge(id, node.id, sceneSourceHandleId(scene.id)),
      ...createSceneEdges(sceneEnhanced.selection, node.id),
      ...variantRefs.edges,
    ];
    const edgeIds = new Set(baseEdges.map((edge) => edge.id));
    return {
      nodes: [...baseNodes, ...variantRefs.nodes, node],
      edges: [...baseEdges, ...newEdges.filter((edge) => !edgeIds.has(edge.id))],
      selectedNodeId: node.id,
    };
  };

  const generateStoryboardImage = (sceneId: string) => {
    const scene = data.scenes.find((item) => item.id === sceneId);
    if (!scene) return;
    const sceneIndex = data.scenes.findIndex((item) => item.id === sceneId);
    const result = createStoryboardImageForScene(scene, sceneIndex, nodes, edges);
    setCanvasData(result.nodes, result.edges);
    setSelectedNode(result.selectedNodeId);
  };

  const generateAllStoryboardImages = () => {
    if (data.scenes.length === 0) return;
    setIsGeneratingAllImages(true);
    try {
      let nextNodes = nodes;
      let nextEdges = edges;
      let selectedNodeId: string | null = null;
      data.scenes.forEach((scene, sceneIndex) => {
        const result = createStoryboardImageForScene(scene, sceneIndex, nextNodes, nextEdges);
        nextNodes = result.nodes;
        nextEdges = result.edges;
        selectedNodeId = result.selectedNodeId;
      });
      setCanvasData(nextNodes, nextEdges);
      setSelectedNode(selectedNodeId);
    } finally {
      setIsGeneratingAllImages(false);
    }
  };

  const buildStoryboardBoardPrompt = (
    scene: StoryboardPromptNodeData['scenes'][number],
    sceneSelection: StoryboardPromptAssetSelection
  ): string => {
    const selectedNames = assetCandidates
      .filter((candidate) => {
        if (candidate.type === 'role') return (sceneSelection.roleAssetKeys ?? sceneSelection.roleNodeIds).includes(assetCandidateKey(candidate)) || sceneSelection.roleNodeIds.includes(candidate.id);
        if (candidate.type === 'scene') return sceneSelection.sceneNodeIds.includes(candidate.id);
        if (candidate.type === 'prop') return sceneSelection.propNodeIds.includes(candidate.id);
        return false;
      })
      .map((candidate) => `@${candidate.name}`);
    return [
      formatImagePromptPresetTag('故事板'),
      '【当前 Scene 剧情】',
      `标题：${scene.title}`,
      scene.duration ? `时长：${scene.duration}` : '',
      getSceneDisplayPrompt(scene),
      cleanStoryboardVideoPromptText(scene.videoPrompt ?? '') ? `视频提示词参考：\n${cleanStoryboardVideoPromptText(scene.videoPrompt ?? '')}` : '',
      selectedNames.length > 0 ? `【参考图与资产】\n${selectedNames.join('、')}` : '',
    ].filter(Boolean).join('\n\n');
  };

  const createStoryboardBoardForScene = (
    scene: StoryboardPromptNodeData['scenes'][number],
    sceneIndex: number,
    baseNodes: CanvasNode[],
    baseEdges: CanvasEdge[]
  ) => {
    const sourceNode = baseNodes.find((node) => node.id === id);
    const generatedLayout = resolveGeneratedSceneLayout(sourceNode, sceneIndex);
    const mergedSelection = effectiveAssetSelectionForScene(scene, assetCandidates);
    const rawPrompt = buildStoryboardBoardPrompt(scene, mergedSelection);
    const enhancedPrompt = enhancePromptWithRoleVariantText(rawPrompt, mergedSelection, assetCandidates);
    const finalPrompt = isDramaWorkflowStyleEnabled(data)
      ? prependDramaWorkflowStyle(enhancedPrompt, globalImageStyle)
      : enhancedPrompt;
    const visiblePromptBody = cleanStoryboardScenePromptText(getSceneDisplayPrompt(scene));
    const visiblePrompt = [
      isDramaWorkflowStyleEnabled(data)
        ? prependDramaWorkflowStyle(formatImagePromptPresetTag('故事板'), globalImageStyle)
        : formatImagePromptPresetTag('故事板'),
      visiblePromptBody,
    ].filter(Boolean).join('\n\n');
    const storyboardImageModelId = resolveStoryboardBoardImageModelId(
      agentImageModelId || lastSelectedModelIds.image
    );
    const node = canvasNodeFactory.createNode(
      CANVAS_NODE_TYPES.imageEdit,
      { x: generatedLayout.storyboardX, y: generatedLayout.sceneTop },
      {
        displayName: `${scene.title} 故事板`,
        imageCardType: 'roleImage',
        prompt: visiblePrompt,
        internalGenerationPrompt: finalPrompt,
        workflowStyleScope: data.workflowStyleScope,
        ...(isDramaWorkflowStyleEnabled(data) ? { workflowStyleInlinePrompt: true } : {}),
        model: storyboardImageModelId,
        size: '2K' as ImageSize,
        requestAspectRatio: STORYBOARD_BOARD_ASPECT_RATIO,
        aspectRatio: STORYBOARD_BOARD_ASPECT_RATIO,
        imageUrl: null,
        previewImageUrl: null,
        disablePreviewImage: true,
        isSizeManuallyAdjusted: false,
        extraParams: {},
        isGenerating: false,
        generationStartedAt: null,
        generationDurationMs: 60000,
      } as Partial<CanvasNodeData>
    );
    node.width = STORYBOARD_BOARD_NODE_WIDTH;
    node.height = STORYBOARD_BOARD_NODE_HEIGHT;
    node.style = { ...(node.style ?? {}), width: STORYBOARD_BOARD_NODE_WIDTH, height: STORYBOARD_BOARD_NODE_HEIGHT };

    const variantRefs = createVariantReferenceNodes(mergedSelection, node.id, node.position.x, node.position.y, rawPrompt);
    const latestStoryboardImageNode = findLatestStoryboardImageNodeForScene(id, scene.id, baseNodes, baseEdges);
    const newEdges = [
      makeEdge(id, node.id, sceneSourceHandleId(scene.id)),
      ...(latestStoryboardImageNode ? [makeEdge(latestStoryboardImageNode.id, node.id)] : []),
      ...createSceneEdges(mergedSelection, node.id),
      ...variantRefs.edges,
    ];
    const edgeIds = new Set(baseEdges.map((edge) => edge.id));
    return {
      nodes: [...baseNodes, ...variantRefs.nodes, node],
      edges: [...baseEdges, ...newEdges.filter((edge) => !edgeIds.has(edge.id))],
      selectedNodeId: node.id,
    };
  };

  const generateStoryboardBoard = (sceneId: string) => {
    const scene = data.scenes.find((item) => item.id === sceneId);
    if (!scene) return;
    const sceneIndex = data.scenes.findIndex((item) => item.id === sceneId);
    const result = createStoryboardBoardForScene(scene, sceneIndex, nodes, edges);
    setCanvasData(result.nodes, result.edges);
    setSelectedNode(result.selectedNodeId);
  };

  const createVideoForScene = async (
    scene: StoryboardPromptNodeData['scenes'][number],
    sceneIndex: number,
    baseNodes: CanvasNode[],
    baseEdges: CanvasEdge[],
    baseScenes: StoryboardPromptNodeData['scenes']
  ): Promise<{
    nodes: CanvasNode[];
    edges: CanvasEdge[];
    scenes: StoryboardPromptNodeData['scenes'];
    selectedNodeId: string;
  } | null> => {
    const storyboardPrompt = getSceneDisplayPrompt(scene);
    let baseVideoPrompt = '';
    let updatedScenesForStore: StoryboardPromptNodeData['scenes'] | null = null;
    const textModel = getTextModel(preferredTextModelId, customProviders, providerEnabled);
    const providerApiKey = getProviderApiKey(apiKeys, customProviders, textModel.providerId);
    if (!providerApiKey) {
      updateNodeData(id, { generationError: '缺少 API Key，请先在密钥设置里填写该供应商密钥。' } as Partial<CanvasNodeData>);
      return null;
    }
    const textRequest = textModel.resolveRequest({ referenceImageCount: 0 });
    const textExtraParams = buildProviderRuntimeExtraParams({
      providerId: textModel.providerId,
      providerApiKey,
      requestModel: textRequest.requestModel,
      mediaType: 'text',
      extraParams: textModel.defaultExtraParams,
    });
    setRewritingVideoSceneId(scene.id);
    updateNodeData(id, { generationError: null } as Partial<CanvasNodeData>);
    try {
      await canvasAiGateway.setApiKey(textModel.providerId, providerApiKey);
      const rewritePrompt = buildSceneVideoPromptRewritePrompt({
        sceneTitle: scene.title,
        duration: scene.duration,
        storyboardPrompt,
        currentVideoPrompt: cleanStoryboardVideoPromptText(scene.videoPrompt ?? ''),
        assetNames: assetMentionNames,
        rule: aiWorkflowRules.videoPrompt,
      });
      const rewrittenPrompt = await retryTransientTextGeneration(() =>
        canvasAiGateway.generateImage({
          prompt: rewritePrompt,
          model: textRequest.requestModel,
          size: '1K',
          aspectRatio: '1:1',
          extraParams: textExtraParams,
        })
      );
      const cleanedPrompt = cleanStoryboardVideoPromptText(rewrittenPrompt).trim();
      if (cleanedPrompt) {
        baseVideoPrompt = cleanedPrompt;
        updatedScenesForStore = baseScenes.map((item) => (
          item.id === scene.id ? { ...item, videoPrompt: cleanedPrompt } : item
        ));
      }
    } catch (error) {
      updateNodeData(id, { generationError: error instanceof Error ? error.message : String(error) } as Partial<CanvasNodeData>);
      return null;
    } finally {
      setRewritingVideoSceneId(null);
    }
    if (!baseVideoPrompt.trim()) {
      updateNodeData(id, { generationError: '视频提示词改写失败：模型未返回内容，请重试或检查视频提示词规则。' } as Partial<CanvasNodeData>);
      return null;
    }

    // 视频提示词改写是异步的。创建视频卡前必须读取最新画布，
    // 避免用点击瞬间的旧 nodes/edges 覆盖掉这期间新生成的分镜图卡。
    const latestCanvasState = useCanvasStore.getState();
    const workingNodes = latestCanvasState.nodes.length > 0 ? latestCanvasState.nodes : baseNodes;
    const workingEdges = latestCanvasState.edges.length > 0 ? latestCanvasState.edges : baseEdges;
    const sourceNode = workingNodes.find((node) => node.id === id);
    const generatedLayout = resolveGeneratedSceneLayout(sourceNode, sceneIndex);
    const node = canvasNodeFactory.createNode(
      CANVAS_NODE_TYPES.videoGen,
      {
        x: generatedLayout.videoX,
        y: generatedLayout.sceneTop,
      },
      {
        displayName: `${scene.title} 视频`,
        prompt: baseVideoPrompt,
        workflowStyleScope: data.workflowStyleScope,
        model: agentVideoModelId || lastSelectedModelIds.video || DEFAULT_VIDEO_MODEL_ID,
        size: '720p',
        requestAspectRatio: '16:9',
        aspectRatio: '16:9',
        imageUrl: null,
        previewImageUrl: null,
        isSizeManuallyAdjusted: false,
        extraParams: {},
        isGenerating: false,
        generationStartedAt: null,
        generationDurationMs: 120000,
      } as Partial<CanvasNodeData>
    );
    node.width = VIDEO_NODE_WIDTH;
    node.height = VIDEO_NODE_HEIGHT;
    node.style = { ...(node.style ?? {}), width: VIDEO_NODE_WIDTH, height: VIDEO_NODE_HEIGHT };

    const explicitSceneSelection = sanitizeAssetSelection(
      scene.assetSelection ?? emptyStoryboardAssetSelection(),
      assetCandidates
    );
    const mergedSelection = effectiveAssetSelectionForScene(scene, assetCandidates);
    const videoSelection: StoryboardPromptAssetSelection = {
      ...mergedSelection,
      voiceNodeIds: explicitSceneSelection.voiceNodeIds,
    };
    const excludedRoleVoiceNodeIds = collectUnselectedVoiceNodeIds(videoSelection, assetCandidates);
    const sceneEnhanced = enhanceVideoPromptWithSceneAssets(baseVideoPrompt, videoSelection, assetCandidates, !scene.assetSelectionManual);
    const voiceEnhanced = enhanceVideoPromptWithSpeakingVoiceAssets(sceneEnhanced.prompt, sceneEnhanced.selection, assetCandidates);
    const enhancedVideoPrompt = enhancePromptWithRoleVariantText(voiceEnhanced.prompt, voiceEnhanced.selection, assetCandidates);
    const finalVideoPrompt = cleanStoryboardVideoPromptText(isDramaWorkflowStyleEnabled(data)
      ? prependDramaWorkflowStyle(enhancedVideoPrompt, globalImageStyle)
      : enhancedVideoPrompt);
    node.data = {
      ...node.data,
      prompt: finalVideoPrompt,
      excludedRoleVoiceNodeIds,
      ...(isDramaWorkflowStyleEnabled(data) ? { workflowStyleInlinePrompt: true } : {}),
    } as typeof node.data;
    const variantRefs = createVariantReferenceNodes(voiceEnhanced.selection, node.id, node.position.x, node.position.y, baseVideoPrompt);
    const latestStoryboardImageNode = findLatestStoryboardImageNodeForScene(id, scene.id, workingNodes, workingEdges);
    const newEdges = [
      makeEdge(id, node.id, sceneSourceHandleId(scene.id)),
      ...(latestStoryboardImageNode ? [makeEdge(latestStoryboardImageNode.id, node.id)] : []),
      ...createSceneEdges(voiceEnhanced.selection, node.id),
      ...variantRefs.edges,
    ];
    const edgeIds = new Set(workingEdges.map((edge) => edge.id));
    const nextBaseNodes = updatedScenesForStore
      ? workingNodes.map((item) => item.id === id
        ? { ...item, data: { ...item.data, scenes: updatedScenesForStore } as typeof item.data }
        : item
      )
      : workingNodes;
    return {
      nodes: [...nextBaseNodes, ...variantRefs.nodes, node],
      edges: [...workingEdges, ...newEdges.filter((edge) => !edgeIds.has(edge.id))],
      scenes: updatedScenesForStore ?? baseScenes,
      selectedNodeId: node.id,
    };
  };

  const generateVideo = async (sceneId: string) => {
    const scene = data.scenes.find((item) => item.id === sceneId);
    if (!scene) return;
    const sceneIndex = data.scenes.findIndex((item) => item.id === sceneId);
    const result = await createVideoForScene(scene, sceneIndex, nodes, edges, data.scenes);
    if (!result) return;
    setCanvasData(result.nodes, result.edges);
    setSelectedNode(result.selectedNodeId);
  };

  const generateAllVideos = async () => {
    if (data.scenes.length === 0) return;
    setIsGeneratingAllVideos(true);
    try {
      let nextNodes = nodes;
      let nextEdges = edges;
      let nextScenes = data.scenes;
      for (let sceneIndex = 0; sceneIndex < nextScenes.length; sceneIndex += 1) {
        const scene = nextScenes[sceneIndex];
        const result = await createVideoForScene(scene, sceneIndex, nextNodes, nextEdges, nextScenes);
        if (!result) {
          return;
        }
        nextNodes = result.nodes;
        nextEdges = result.edges;
        nextScenes = result.scenes;
        setCanvasData(nextNodes, nextEdges);
        setSelectedNode(result.selectedNodeId);
      }
    } finally {
      setIsGeneratingAllVideos(false);
    }
  };

  return (
    <div
      data-storyboard-prompt-node="true"
      className={`group relative overflow-visible rounded-xl border bg-transparent p-0 transition-colors ${
        selected ? 'border-blue-400/70 shadow-[0_0_0_1px_rgba(96,165,250,0.3)]' : 'border-white/55'
      }`}
      style={{
        width: Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, width ?? DEFAULT_WIDTH)),
        height: resolvedHeight,
      }}
      onClick={(event) => {
        if (event.button === 0 && !event.ctrlKey && !event.metaKey && !event.shiftKey) {
          setSelectedNode(id);
        }
      }}
    >
      <NodeHeader
        className={NODE_HEADER_FLOATING_POSITION_CLASS}
        icon={<Film className="h-4 w-4" />}
        titleText={title}
        metaText={`${data.scenes.length} 段`}
      />

      <div
        data-storyboard-prompt-surface="true"
        className="flex h-full w-full flex-col overflow-hidden rounded-xl border border-white/60 bg-[#111217]"
        style={{
          backfaceVisibility: 'hidden',
          transform: 'translateZ(0)',
          isolation: 'isolate',
        }}
      >
        <div className="flex h-10 shrink-0 items-center justify-between gap-3 border-b border-zinc-500/45 px-3">
          <div className="flex min-w-0 items-center gap-2">
            <Film className="h-4 w-4 shrink-0 text-white/78" />
            <span className="truncate text-[14px] font-semibold text-white/92">{title || '分镜脚本'}</span>
            <span className="shrink-0 text-[11px] text-white/38">{data.scenes.length} 段</span>
          </div>
          <div className="flex items-center gap-2">
            {data.isGenerating ? <Loader2 className="h-3.5 w-3.5 animate-spin text-white/78" /> : null}
            <button
              type="button"
              className="nodrag inline-flex h-7 items-center gap-1 rounded-lg border border-cyan-300/24 bg-cyan-300/10 px-2 text-[11px] font-semibold text-cyan-100 hover:bg-cyan-300/16 disabled:cursor-not-allowed disabled:opacity-45"
              disabled={data.scenes.length === 0 || isGeneratingAllImages || isGeneratingAllVideos}
              onClick={(event) => {
                event.stopPropagation();
                generateAllStoryboardImages();
              }}
            >
              {isGeneratingAllImages ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Grid2X2 className="h-3.5 w-3.5" />}
              整组生图
            </button>
            <button
              type="button"
              className="nodrag inline-flex h-7 items-center gap-1 rounded-lg border border-cyan-300/24 bg-cyan-300/10 px-2 text-[11px] font-semibold text-cyan-100 hover:bg-cyan-300/16 disabled:cursor-not-allowed disabled:opacity-45"
              disabled={data.scenes.length === 0 || isGeneratingAllImages || isGeneratingAllVideos}
              onClick={(event) => {
                event.stopPropagation();
                void generateAllVideos();
              }}
            >
              {isGeneratingAllVideos ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5" />}
              整组生视频
            </button>
            <button
              type="button"
              className="nodrag inline-flex h-7 items-center gap-1 rounded-lg border border-white/10 bg-white/[0.06] px-2 text-[11px] font-semibold text-white/78 hover:bg-white/[0.1]"
              onClick={(event) => {
                event.stopPropagation();
                addScene();
              }}
            >
              <Plus className="h-3.5 w-3.5" />
              新增
            </button>
            <UiButton type="button" size="sm" className="nodrag !h-7 !text-[11px]" onClick={(event) => {
              event.stopPropagation();
              openAssetDialog();
            }}>
              资产匹配
            </UiButton>
          </div>
        </div>

        {data.generationError ? (
          <div className="mx-3 mt-3 rounded-lg border border-red-400/25 bg-red-500/10 px-3 py-2 text-[11px] text-red-100/80">
            {data.generationError}
          </div>
        ) : null}

        <div
          ref={sceneListRef}
          className="ui-scrollbar nodrag nowheel flex min-h-0 flex-1 flex-col overflow-x-hidden overflow-y-auto"
          onScroll={handleSceneListScroll}
          style={{
            gap: SCENE_GAP,
            padding: `${SCENE_LIST_PADDING_Y}px ${SCENE_LIST_PADDING_X}px`,
          }}
        >
          {data.scenes.map((scene, index) => (
            <div key={scene.id} className="relative flex min-h-[260px] shrink-0 flex-col rounded-xl border border-white/60 bg-[#18191f]">
              <Handle
                type="source"
                id={sceneSourceHandleId(scene.id)}
                position={Position.Right}
                className="!right-[-18px] !h-3 !w-3 !border-2 !border-[#111217] !bg-cyan-300"
              />
              <div className="flex shrink-0 items-center justify-between border-b border-zinc-500/45 px-3 py-2">
                <div className="min-w-0">
                  <div className="truncate text-[13px] font-semibold text-white">{formatSceneTitle(scene.title, index)}</div>
                </div>
              </div>
              <div className="flex min-h-0 flex-1">
                <div className="ui-scrollbar min-h-0 flex-1 overflow-y-auto whitespace-pre-wrap px-3 py-3 text-[12px] leading-6 text-white/82">
                  <HighlightText text={getSceneDisplayPrompt(scene)} assetNames={assetMentionNames} unavailableNames={unavailableMentionNames} />
                </div>
                <div className="flex w-36 shrink-0 flex-col gap-2 border-l border-zinc-500/45 p-2">
                  <div className="flex gap-1">
                    <UiButton type="button" size="sm" className="nodrag !h-8 min-w-0 flex-1 justify-center gap-1 !px-2 !text-[11px] whitespace-nowrap" onClick={(event) => {
                      event.stopPropagation();
                      openEdit(scene.id, scene.prompt);
                    }}>
                      <Save className="h-3.5 w-3.5" />
                      修改
                    </UiButton>
                    <div className="relative">
                      <button
                        type="button"
                        className="nodrag flex h-8 w-12 items-center justify-center rounded-lg border border-white/10 bg-white/[0.06] text-[11px] font-semibold text-white/78 outline-none hover:bg-white/[0.1]"
                        title="宫格数量"
                        onClick={(event) => {
                          event.stopPropagation();
                          setOpenGridMenuSceneId((current) => current === scene.id ? null : scene.id);
                        }}
                      >
                        {formatStoryboardGridCountLabel(scene.storyboardImageGridCount)}
                      </button>
                      {openGridMenuSceneId === scene.id ? (
                        <div className="absolute right-0 top-9 z-50 w-12 overflow-hidden rounded-lg border border-white/12 bg-[#16171d] shadow-xl">
                          {STORYBOARD_IMAGE_GRID_COUNT_OPTIONS.map((option) => (
                            <button
                              key={option === '' ? 'empty' : option}
                              type="button"
                              className="nodrag block h-7 w-full text-center text-[11px] font-semibold text-white/78 hover:bg-cyan-300/16 hover:text-cyan-100"
                              title={option === 'ai' ? '由AI智能决定宫格数量' : undefined}
                              onClick={(event) => {
                                event.stopPropagation();
                                setSceneStoryboardGridCount(scene.id, option);
                                setOpenGridMenuSceneId(null);
                              }}
                            >
                              {formatStoryboardGridCountLabel(option)}
                            </button>
                          ))}
                        </div>
                      ) : null}
                    </div>
                  </div>
                  <UiButton type="button" size="sm" className="nodrag !h-8 w-full justify-center gap-1 !text-[11px] whitespace-nowrap" onClick={(event) => {
                    event.stopPropagation();
                    generateStoryboardImage(scene.id);
                  }}>
                    <Grid2X2 className="h-3.5 w-3.5" />
                    生成分镜图
                  </UiButton>
                  <UiButton type="button" size="sm" className="nodrag !h-8 w-full justify-center gap-1 !text-[11px] whitespace-nowrap" onClick={(event) => {
                    event.stopPropagation();
                    generateStoryboardBoard(scene.id);
                  }}>
                    <BookOpen className="h-3.5 w-3.5" />
                    生成故事板
                  </UiButton>
                  <UiButton type="button" size="sm" className="nodrag !h-8 w-full justify-start gap-1 !text-[11px]" onClick={(event) => {
                    event.stopPropagation();
                    void generateVideo(scene.id);
                  }}>
                    {rewritingVideoSceneId === scene.id
                      ? <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      : <VideoIcon className="h-3.5 w-3.5" strokeWidth={VIDEO_ICON_STROKE_WIDTH} />}
                    {rewritingVideoSceneId === scene.id ? '生成中' : '生成视频'}
                  </UiButton>
                </div>
              </div>
            </div>
          ))}
        </div>
      </div>

      <Handle type="target" id="target" position={Position.Left} className="!h-2 !w-2 !border-surface-dark !bg-accent" />
      <NodeResizeHandle minWidth={MIN_WIDTH} minHeight={MIN_HEIGHT} maxWidth={MAX_WIDTH} maxHeight={MAX_NODE_HEIGHT} />

      {editingSceneId && typeof document !== 'undefined' ? createPortal(
        <div className="nodrag fixed inset-0 z-[9999] flex items-center justify-center bg-black/55 p-6" onMouseDown={(event) => event.stopPropagation()}>
          <div className="flex h-[72vh] w-[760px] max-w-[calc(100vw-48px)] flex-col overflow-hidden rounded-2xl border border-white/10 bg-[#101116]">
            <div className="flex h-12 shrink-0 items-center justify-between border-b border-white/10 px-4">
              <div className="text-[13px] font-semibold text-white">修改 Scene 提示词</div>
              <button type="button" className="rounded-lg p-2 text-white/60 hover:bg-white/10" onClick={() => setEditingSceneId(null)}>
                <X className="h-4 w-4" />
              </button>
            </div>
            <textarea
              className="ui-scrollbar min-h-0 flex-1 resize-none bg-transparent p-4 text-[13px] leading-6 text-white/82 outline-none"
              value={draftPrompt}
              onChange={(event) => setDraftPrompt(event.target.value)}
            />
            <div className="flex justify-end gap-2 border-t border-white/10 p-3">
              <UiButton type="button" size="sm" onClick={() => setEditingSceneId(null)}>取消</UiButton>
              <UiButton type="button" size="sm" variant="primary" onClick={saveEdit}>保存</UiButton>
            </div>
          </div>
        </div>,
        document.body
      ) : null}

      {isAssetDialogOpen && typeof document !== 'undefined' ? createPortal(
        <div className="nodrag fixed inset-0 z-[9999] flex items-center justify-center bg-black/55 p-6" onMouseDown={(event) => event.stopPropagation()}>
          <div className="flex max-h-[82vh] w-[980px] max-w-[calc(100vw-48px)] flex-col overflow-hidden rounded-2xl border border-white/10 bg-[#101116]">
            <div className="flex h-12 shrink-0 items-center justify-between border-b border-white/10 px-4">
              <div className="text-[13px] font-semibold text-white">资产匹配</div>
              <button type="button" className="rounded-lg p-2 text-white/60 hover:bg-white/10" onClick={() => setIsAssetDialogOpen(false)}>
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="ui-scrollbar min-h-0 flex-1 overflow-auto p-3">
              <table className="w-full border-separate border-spacing-0 text-left text-[12px] text-white/78">
                <thead className="sticky top-0 bg-[#101116] text-white/50">
                  <tr>
                    <th className="min-w-[140px] border-b border-white/10 p-2">Scene</th>
                    <th className="border-b border-white/10 p-2">角色</th>
                    <th className="border-b border-white/10 p-2">场景</th>
                    <th className="border-b border-white/10 p-2">道具</th>
                    <th className="border-b border-white/10 p-2">音色</th>
                  </tr>
                </thead>
                <tbody>
                  {data.scenes.map((scene, index) => (
                    <tr key={scene.id} className="align-top">
                      <td className="border-b border-white/8 p-2 font-semibold text-white">Scene {index + 1}<div className="mt-1 text-white/45">{scene.title}</div></td>
                      {(['role', 'scene', 'prop', 'voice'] as const).map((type) => (
                        <td key={type} className="border-b border-white/8 p-2">
                          <div className="flex max-h-36 flex-col gap-1 overflow-auto pr-1">
                            {assetCandidates.filter((item) => item.type === type).map((asset) => {
                              const selectedIds = selectionForType(selectionDraft[scene.id] ?? emptyStoryboardAssetSelection(), type);
                              const assetSelectionValue = type === 'role' ? assetCandidateKey(asset) : asset.id;
                              return (
                                <label key={`${scene.id}-${type}-${assetSelectionValue}`} className="flex items-center gap-1.5 rounded-md px-1.5 py-1 hover:bg-white/6">
                                  <input
                                    type="checkbox"
                                    checked={selectedIds.includes(assetSelectionValue)}
                                    onChange={(event) => setDraftSelection(scene.id, type, assetSelectionValue, event.target.checked)}
                                  />
                                  <span className="truncate">
                                    {asset.name}
                                    {asset.variantName && !asset.hasVariantImage ? '（待生成）' : ''}
                                  </span>
                                </label>
                              );
                            })}
                          </div>
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="flex justify-end gap-2 border-t border-white/10 p-3">
              <UiButton type="button" size="sm" onClick={() => setIsAssetDialogOpen(false)}>取消</UiButton>
              <UiButton type="button" size="sm" variant="primary" onClick={saveAssetDialog}>保存匹配</UiButton>
            </div>
          </div>
        </div>,
        document.body
      ) : null}
    </div>
  );
});

StoryboardPromptNode.displayName = 'StoryboardPromptNode';



