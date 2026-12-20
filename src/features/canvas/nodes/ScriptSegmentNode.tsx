import { memo, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Handle, Position, type NodeProps } from '@xyflow/react';
import { Boxes, CheckCircle2, History, ListChecks, Loader2, Maximize2, Save, Sparkles, X } from 'lucide-react';

import {
  CANVAS_NODE_TYPES,
  type CanvasEdge,
  type CanvasNode,
  type CanvasNodeData,
  type ImageSize,
  type ScriptSegmentHistoryItem,
  type ScriptSegmentItem,
  type ScriptSegmentNodeData,
  type RoleImageVariant,
  type SubjectAssetItem,
  type SubjectAssetType,
} from '@/features/canvas/domain/canvasNodes';
import { resolveNodeDisplayName } from '@/features/canvas/domain/nodeDisplay';
import { canvasAiGateway, canvasNodeFactory } from '@/features/canvas/application/canvasServices';
import { collectUpstreamPayload } from '@/features/canvas/workflow/workflowData';
import { NodeHeader, NODE_HEADER_FLOATING_POSITION_CLASS } from '@/features/canvas/ui/NodeHeader';
import { NodeResizeHandle } from '@/features/canvas/ui/NodeResizeHandle';
import { NodeStatusBadge } from '@/features/canvas/ui/NodeStatusBadge';
import { NodeTextModelSelect } from '@/features/canvas/ui/NodeTextModelSelect';
import { DEFAULT_IMAGE_MODEL_ID, DEFAULT_TEXT_MODEL_ID, buildProviderRuntimeExtraParams, getTextModel } from '@/features/canvas/models';
import { formatImagePromptPresetTag } from '@/features/canvas/imagePromptPresets';
import { UiButton } from '@/components/ui';
import { useCanvasStore } from '@/stores/canvasStore';
import { getProviderApiKey, useSettingsStore } from '@/stores/settingsStore';
import {
  GENERATED_NODE_GAP_X,
  getNodeLayoutSize,
} from '@/features/canvas/application/generatedNodeLayout';
import { listCanvasAssets } from '@/commands/assetLibrary';
import { useProjectStore } from '@/stores/projectStore';
import { resolveMediaCardDisplaySize } from '@/features/canvas/application/imageNodeSizing';
import {
  DRAMA_WORKFLOW_STYLE_SCOPE,
  DramaWorkflowStyleSelector,
  prependDramaWorkflowStyle,
} from '@/features/canvas/application/workflowStyle';
import {
  DEFAULT_SCRIPT_SEGMENT_RULE,
  buildScriptAssetsPrompt,
  buildScriptSegmentPrompt,
  parseSegmentsFromAiText,
  parseSubjectAssetsFromAiText,
  resolveScriptTextFromPayload,
  stringifySegments,
} from './scriptNodeUtils';
import {
  buildStoryboardPromptGenerationPrompt,
  parseStoryboardPromptScenes,
} from './storyboardPromptUtils';

type ScriptSegmentNodeProps = NodeProps & {
  id: string;
  data: ScriptSegmentNodeData & {
    generationError?: string | null;
    generationStartedAt?: number | null;
    generationDurationMs?: number;
    generationJobId?: string | null;
    isGenerating?: boolean;
    isExtractingAssets?: boolean;
    isCreatingStoryboardPrompts?: boolean;
  };
  selected?: boolean;
};

const MIN_WIDTH = 860;
const MIN_HEIGHT = 500;
const DEFAULT_WIDTH = 980;
const DEFAULT_HEIGHT = 560;
const ASSET_GROUP_PADDING_X = 60;
const ASSET_GROUP_HEADER_HEIGHT = 60;
const ASSET_GROUP_GAP_X = GENERATED_NODE_GAP_X;
const ASSET_GROUP_GAP_Y = GENERATED_NODE_GAP_X;
const ASSET_GROUP_BOTTOM_PADDING = 60;
const ASSET_GROUP_STACK_GAP = 180;
const ASSET_GROUP_COLUMNS = 2;
const ASSET_GROUP_DEFAULT_CARD_COUNT = 4;
const ASSET_GROUP_MAX_VISIBLE_CARDS = ASSET_GROUP_DEFAULT_CARD_COUNT;
const ASSET_GROUP_MAX_VISIBLE_ROWS = Math.ceil(ASSET_GROUP_MAX_VISIBLE_CARDS / ASSET_GROUP_COLUMNS);
const ASSET_GROUP_TO_STORYBOARD_GAP_X = 72;
const ASSET_GROUP_TYPE_ORDER: Record<SubjectAssetType, number> = {
  role: 0,
  scene: 1,
  tool: 2,
  creature: 3,
};

const ASSET_GROUP_CONFIG: Array<{
  type: SubjectAssetType;
  title: string;
  requestAspectRatio: string;
  size: ImageSize;
}> = [
  { type: 'role', title: '角色', requestAspectRatio: '16:9', size: '2K' },
  { type: 'scene', title: '场景', requestAspectRatio: '16:9', size: '2K' },
  { type: 'tool', title: '道具', requestAspectRatio: '4:3', size: '1K' },
];

function buildAssetImagePrompt(asset: SubjectAssetItem): string {
  const presetTag = asset.type === 'role'
    ? formatImagePromptPresetTag('角色三视图')
    : '';
  return [
    presetTag,
    asset.prompt,
    asset.desc,
  ].filter(Boolean).join('，');
}

function normalizeAssetLookupName(value: string): string {
  return value.replace(/\.[a-z0-9]+$/iu, '').replace(/\s+/gu, '').trim().toLocaleLowerCase();
}

function normalizeVariantLookupName(value: string): string {
  return value.replace(/\s+/gu, '').trim().toLocaleLowerCase();
}

async function hydrateAssetsFromProjectLibrary(assetsList: SubjectAssetItem[]): Promise<SubjectAssetItem[]> {
  const projectId = useProjectStore.getState().getCurrentProject()?.id ?? null;
  if (!projectId || assetsList.length === 0) {
    return assetsList;
  }
  try {
    const records = await listCanvasAssets(projectId);
    const recordsByCategory = new Map<SubjectAssetType, typeof records>();
    (['role', 'scene', 'tool'] as SubjectAssetType[]).forEach((type) => {
      recordsByCategory.set(type, records.filter((record) => record.category === type));
    });
    return assetsList.map((asset) => {
      const categoryRecords = recordsByCategory.get(asset.type) ?? [];
      const matched = categoryRecords.find((record) =>
        normalizeAssetLookupName(record.name) === normalizeAssetLookupName(asset.name)
      );
      if (!matched) {
        return asset;
      }
      if (asset.type !== 'role') {
        return {
          ...asset,
          imageUrl: asset.imageUrl || matched.url,
          previewImageUrl: asset.previewImageUrl || matched.url,
        };
      }
      const metadata = matched.metadata && typeof matched.metadata === 'object'
        ? matched.metadata as Record<string, unknown>
        : {};
      const libraryVariants = Array.isArray(metadata.roleImageVariants)
        ? metadata.roleImageVariants.filter((item): item is RoleImageVariant => Boolean(item && typeof item === 'object' && (item as RoleImageVariant).id))
        : [];
      const mergedVariants = [...(asset.variants ?? [])];
      const variantIndex = new Map(
        mergedVariants.map((variant, index) => [normalizeVariantLookupName(variant.title || variant.prompt || variant.id), index])
      );
      libraryVariants.forEach((variant) => {
        const key = normalizeVariantLookupName(variant.title || variant.prompt || variant.id);
        const existingIndex = variantIndex.get(key);
        const restoredVariant: RoleImageVariant = {
          ...variant,
          imageUrl: variant.imageUrl || (variant.source === 'original' ? matched.url : null),
          previewImageUrl: variant.previewImageUrl || variant.imageUrl || (variant.source === 'original' ? matched.url : null),
          source: 'assetExtract',
          isGenerating: false,
          generationError: null,
        };
        if (typeof existingIndex === 'number') {
          mergedVariants[existingIndex] = {
            ...mergedVariants[existingIndex],
            imageUrl: mergedVariants[existingIndex].imageUrl || restoredVariant.imageUrl || null,
            previewImageUrl: mergedVariants[existingIndex].previewImageUrl || restoredVariant.previewImageUrl || null,
            sourceImageUrl: mergedVariants[existingIndex].sourceImageUrl || restoredVariant.sourceImageUrl || restoredVariant.imageUrl || null,
            source: restoredVariant.imageUrl ? 'assetExtract' : mergedVariants[existingIndex].source,
          };
        } else {
          variantIndex.set(key, mergedVariants.length);
          mergedVariants.push(restoredVariant);
        }
      });
      return {
        ...asset,
        imageUrl: asset.imageUrl || matched.url,
        previewImageUrl: asset.previewImageUrl || matched.url,
        variants: mergedVariants,
      };
    });
  } catch (error) {
    console.warn('[ScriptSegmentNode] load project asset library failed', error);
    return assetsList;
  }
}

function getAssetCardSize(requestAspectRatio: string): { width: number; height: number } {
  return resolveMediaCardDisplaySize(requestAspectRatio, {
    width: 288,
    minWidth: 288,
    minHeight: 162,
  });
}

function getAssetGroupWidth(cardWidth: number): number {
  return ASSET_GROUP_PADDING_X * 2
    + ASSET_GROUP_COLUMNS * cardWidth
    + (ASSET_GROUP_COLUMNS - 1) * ASSET_GROUP_GAP_X;
}

function getAssetGroupHeight(cardHeight: number): number {
  return ASSET_GROUP_HEADER_HEIGHT
    + ASSET_GROUP_MAX_VISIBLE_ROWS * cardHeight
    + Math.max(0, ASSET_GROUP_MAX_VISIBLE_ROWS - 1) * ASSET_GROUP_GAP_Y
    + ASSET_GROUP_BOTTOM_PADDING;
}

function isSubjectAssetType(value: unknown): value is SubjectAssetType {
  return value === 'role' || value === 'scene' || value === 'tool' || value === 'creature';
}

function resolveNumericSize(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value;
  }
  if (typeof value === 'string') {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : undefined;
  }
  return undefined;
}

export const ScriptSegmentNode = memo(({ id, data, selected, width, height }: ScriptSegmentNodeProps) => {
  const [isFullscreenEditorOpen, setIsFullscreenEditorOpen] = useState(false);
  const [isHistoryOpen, setIsHistoryOpen] = useState(false);
  const [fullscreenDraft, setFullscreenDraft] = useState('');
  const assetExtractionInFlightRef = useRef(false);
  const storyboardPromptInFlightRef = useRef(false);

  const updateNodeData = useCanvasStore((state) => state.updateNodeData);
  const updateNodes = useCanvasStore((state) => state.updateNodes);
  const setSelectedNode = useCanvasStore((state) => state.setSelectedNode);
  const setCanvasData = useCanvasStore((state) => state.setCanvasData);
  const nodes = useCanvasStore((state) => state.nodes);
  const edges = useCanvasStore((state) => state.edges);
  const customProviders = useSettingsStore((state) => state.customApiProviders);
  const providerEnabled = useSettingsStore((state) => state.providerEnabled);
  const apiKeys = useSettingsStore((state) => state.apiKeys);
  const aiWorkflowRules = useSettingsStore((state) => state.aiWorkflowRules);
  const lastSelectedModelIds = useSettingsStore((state) => state.lastSelectedModelIds);
  const agentImageModelId = typeof data.agentImageModelId === 'string' && data.agentImageModelId.trim()
    ? data.agentImageModelId.trim()
    : '';
  const globalImageStyle = useSettingsStore((state) => state.globalImageStyle);

  const title = useMemo(() => resolveNodeDisplayName(CANVAS_NODE_TYPES.scriptSegment, data), [data]);
  const upstreamText = useMemo(
    () => resolveScriptTextFromPayload(collectUpstreamPayload(id, nodes, edges).texts),
    [edges, id, nodes]
  );
  const activeScriptText = data.scriptText?.trim() || upstreamText;
  const rule = aiWorkflowRules.scriptSegment?.trim() || data.segmentRule?.trim() || DEFAULT_SCRIPT_SEGMENT_RULE;
  const durationMode = data.durationMode || 'smart';
  const targetDuration = data.targetDuration || '2 分钟';
  const segmentMode = data.segmentMode || 'smart';
  const fixedSegmentCount = data.fixedSegmentCount ?? 8;
  const isExtractingAssets = data.isExtractingAssets === true;
  const isCreatingStoryboardPrompts = data.isCreatingStoryboardPrompts === true;
  const isBusy = data.isSegmenting === true || data.isGenerating === true || isExtractingAssets || isCreatingStoryboardPrompts;
  const historyItems = data.history ?? [];
  const extractedAssetImageNodes = useMemo(
    () =>
      nodes.filter((node) => {
        if (node.type !== CANVAS_NODE_TYPES.imageEdit) {
          return false;
        }
        if (!edges.some((edge) => edge.source === id && edge.target === node.id)) {
          return false;
        }
        if (!node.parentId) {
          return false;
        }
        const nodeData = node.data as { imageUrl?: string | null; previewImageUrl?: string | null };
        if (!nodeData.imageUrl && !nodeData.previewImageUrl) {
          return false;
        }
        const parentNode = nodes.find((item) => item.id === node.parentId);
        return parentNode?.type === CANVAS_NODE_TYPES.group
          && typeof parentNode.data.assetGroupType === 'string'
          && parentNode.data.assetGroupType !== 'normal';
      }),
    [edges, id, nodes]
  );
  const canCreateStoryboard = data.segments.length > 0 && extractedAssetImageNodes.length > 0;

  useEffect(() => {
    const sourceNode = nodes.find((node) => node.id === id);
    if (!sourceNode) {
      return;
    }

    const connectedChildIds = new Set(
      edges.filter((edge) => edge.source === id).map((edge) => edge.target)
    );
    if (connectedChildIds.size === 0) {
      return;
    }

    const assetGroups = nodes
      .filter((node) => {
        if (node.type !== CANVAS_NODE_TYPES.group) {
          return false;
        }
        const assetGroupType = (node.data as { assetGroupType?: unknown }).assetGroupType;
        if (!isSubjectAssetType(assetGroupType)) {
          return false;
        }
        return nodes.some((childNode) =>
          childNode.parentId === node.id
          && childNode.type === CANVAS_NODE_TYPES.imageEdit
          && connectedChildIds.has(childNode.id)
        );
      })
      .sort((left, right) => {
        const leftType = (left.data as { assetGroupType?: unknown }).assetGroupType;
        const rightType = (right.data as { assetGroupType?: unknown }).assetGroupType;
        const leftOrder = isSubjectAssetType(leftType) ? ASSET_GROUP_TYPE_ORDER[leftType] : 99;
        const rightOrder = isSubjectAssetType(rightType) ? ASSET_GROUP_TYPE_ORDER[rightType] : 99;
        return leftOrder - rightOrder || left.position.y - right.position.y || left.position.x - right.position.x;
      });

    if (assetGroups.length === 0) {
      return;
    }

    let nextGroupY = assetGroups[0]?.position.y ?? sourceNode.position.y;
    const expectedLayout = new Map<string, { x: number; y: number; width: number; height: number }>();

    assetGroups.forEach((groupNode) => {
      const groupData = groupNode.data as {
        assetGroupType?: unknown;
        imageGroupSettings?: { requestAspectRatio?: string };
      };
      const assetGroupType = groupData.assetGroupType;
      const config = isSubjectAssetType(assetGroupType)
        ? ASSET_GROUP_CONFIG.find((item) => item.type === assetGroupType)
        : undefined;
      const cardSize = getAssetCardSize(groupData.imageGroupSettings?.requestAspectRatio || config?.requestAspectRatio || '16:9');
      const groupHeight = getAssetGroupHeight(cardSize.height);
      expectedLayout.set(groupNode.id, {
        x: groupNode.position.x,
        y: nextGroupY,
        width: getAssetGroupWidth(cardSize.width),
        height: groupHeight,
      });
      nextGroupY += groupHeight + ASSET_GROUP_STACK_GAP;
    });

    updateNodes((currentNodes) => {
      let changed = false;
      const nextNodes = currentNodes.map((node) => {
        const layout = expectedLayout.get(node.id);
        if (!layout) {
          return node;
        }
        const styleWidth = resolveNumericSize(node.style?.width);
        const styleHeight = resolveNumericSize(node.style?.height);
        if (
          node.position.x === layout.x
          && node.position.y === layout.y
          && node.width === layout.width
          && node.height === layout.height
          && styleWidth === layout.width
          && styleHeight === layout.height
        ) {
          return node;
        }
        changed = true;
        return {
          ...node,
          position: { x: layout.x, y: layout.y },
          width: layout.width,
          height: layout.height,
          style: {
            ...(node.style ?? {}),
            width: layout.width,
            height: layout.height,
          },
        };
      });
      return changed ? nextNodes : currentNodes;
    });
  }, [edges, id, nodes, updateNodes]);

  const formatHistoryTime = (createdAt: string) => {
    const date = new Date(createdAt);
    if (Number.isNaN(date.getTime())) {
      return createdAt;
    }
    return date.toLocaleString('zh-CN', {
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    });
  };

  const restoreHistoryItem = (item: ScriptSegmentHistoryItem) => {
    updateNodeData(id, {
      content: item.content,
      segments: item.segments,
      model: item.model || data.model,
      durationMode: item.durationMode || data.durationMode,
      targetDuration: item.targetDuration || data.targetDuration,
      segmentMode: item.segmentMode || data.segmentMode,
      fixedSegmentCount: item.fixedSegmentCount ?? data.fixedSegmentCount,
      generationError: null,
    } as Partial<CanvasNodeData>);
    setIsHistoryOpen(false);
  };

  const openFullscreenEditor = () => {
    setFullscreenDraft(data.content || stringifySegments(data.segments));
    setIsFullscreenEditorOpen(true);
  };

  const saveFullscreenEditor = () => {
    const nextContent = fullscreenDraft.trim();
    const parsedSegments = nextContent ? parseSegmentsFromAiText(nextContent) : [];
    updateNodeData(id, {
      content: fullscreenDraft,
      segments: parsedSegments.length > 0 ? parsedSegments : data.segments,
      generationError: null,
    } as Partial<CanvasNodeData>);
    setIsFullscreenEditorOpen(false);
  };

  const updateSegment = (index: number, patch: Partial<ScriptSegmentItem>) => {
    const nextSegments = data.segments.map((segment, segmentIndex) =>
      segmentIndex === index ? { ...segment, ...patch } : segment
    );
    updateNodeData(id, {
      segments: nextSegments,
      content: stringifySegments(nextSegments),
      generationError: null,
    } as Partial<CanvasNodeData>);
  };

  const parseCharactersDraft = (value: string): string[] => (
    value
      .split(/[、,，\n]/u)
      .map((item) => item.trim())
      .filter(Boolean)
  );

  const stripEditableFieldPrefix = (value: string, prefix: string): string => (
    value
      .trim()
      .replace(new RegExp(`^${prefix}\\s*[：:]?\\s*`, 'u'), '')
      .trim()
  );

  const runAiSegment = async () => {
    const scriptText = activeScriptText.trim();
    if (!scriptText) {
      updateNodeData(id, { generationError: '请先连接上一个剧本节点，或在剧本分段节点里写入剧本文本。' } as Partial<CanvasNodeData>);
      return;
    }

    const model = getTextModel(data.model || DEFAULT_TEXT_MODEL_ID, customProviders, providerEnabled);
    const providerApiKey = getProviderApiKey(apiKeys, customProviders, model.providerId);
    if (!providerApiKey) {
      updateNodeData(id, { generationError: '缺少 API Key，请先在密钥设置里填写该供应商密钥。' } as Partial<CanvasNodeData>);
      return;
    }

    const request = model.resolveRequest({ referenceImageCount: 0 });
    const extraParams = buildProviderRuntimeExtraParams({
      providerId: model.providerId,
      providerApiKey,
      requestModel: request.requestModel,
      mediaType: 'text',
      extraParams: model.defaultExtraParams,
    });
    const prompt = buildScriptSegmentPrompt({
      scriptText,
      rule,
      targetDuration,
      durationMode,
      mode: segmentMode,
      fixedSegmentCount,
    });

    updateNodeData(id, {
      scriptText,
      isSegmenting: true,
      isGenerating: true,
      generationStartedAt: Date.now(),
      generationDurationMs: model.expectedDurationMs ?? 20000,
      generationError: null,
    } as Partial<CanvasNodeData>);

    try {
      await canvasAiGateway.setApiKey(model.providerId, providerApiKey);
      const result = await canvasAiGateway.generateImage({
        prompt,
        model: request.requestModel,
        size: '1K',
        aspectRatio: '1:1',
        extraParams,
      });
      const segments = parseSegmentsFromAiText(result);
      if (segments.length === 0) {
        throw new Error('模型没有返回可用分段结果。');
      }
      const content = stringifySegments(segments);
      const historyItem: ScriptSegmentHistoryItem = {
        id: `segment-history-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        createdAt: new Date().toISOString(),
        model: data.model || DEFAULT_TEXT_MODEL_ID,
        segmentCount: segments.length,
        content,
        segments,
        rule,
        durationMode,
        targetDuration,
        segmentMode,
        fixedSegmentCount,
      };
      updateNodeData(id, {
        scriptText,
        segments,
        content,
        history: [historyItem, ...historyItems].slice(0, 20),
        isSegmenting: false,
        isGenerating: false,
        generationStartedAt: null,
        generationJobId: null,
        generationError: null,
      } as Partial<CanvasNodeData>);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      updateNodeData(id, {
        isSegmenting: false,
        isGenerating: false,
        generationStartedAt: null,
        generationJobId: null,
        generationError: message,
      } as Partial<CanvasNodeData>);
    }
  };

  const createAssetGroups = (assetsList: SubjectAssetItem[]) => {
    const latestState = useCanvasStore.getState();
    const latestNodes = latestState.nodes;
    const latestEdges = latestState.edges;
    const sourceNode = latestNodes.find((node) => node.id === id);
    const sourceX = sourceNode?.position.x ?? 100;
    const sourceY = sourceNode?.position.y ?? 100;
    const sourceSize = getNodeLayoutSize(sourceNode, { width: DEFAULT_WIDTH, height: DEFAULT_HEIGHT });
    const baseX = sourceX + sourceSize.width + GENERATED_NODE_GAP_X;
    let nextGroupY = sourceY;
    const nextNodes: CanvasNode[] = [];
    const nextEdges: CanvasEdge[] = [];

    ASSET_GROUP_CONFIG.forEach((groupConfig) => {
      const groupAssets = assetsList.filter((asset) => asset.type === groupConfig.type);
      const cardSize = getAssetCardSize(groupConfig.requestAspectRatio);
      const groupWidth = getAssetGroupWidth(cardSize.width);

      const groupHeight = getAssetGroupHeight(cardSize.height);
      const groupNode = canvasNodeFactory.createNode(
        CANVAS_NODE_TYPES.group,
        { x: baseX, y: nextGroupY },
        {
          displayName: groupConfig.title,
          label: groupConfig.title,
          assetGroupType: groupConfig.type,
          workflowStyleScope: DRAMA_WORKFLOW_STYLE_SCOPE,
          imageGroupSettings: {
            model: agentImageModelId || lastSelectedModelIds.image || DEFAULT_IMAGE_MODEL_ID,
            requestAspectRatio: groupConfig.requestAspectRatio,
            size: groupConfig.size,
          },
        } as Partial<CanvasNodeData>
      );
      groupNode.width = groupWidth;
      groupNode.height = groupHeight;
      groupNode.style = { width: groupWidth, height: groupHeight };
      nextNodes.push(groupNode);

      groupAssets.forEach((asset, index) => {
        const col = index % ASSET_GROUP_COLUMNS;
        const row = Math.floor(index / ASSET_GROUP_COLUMNS);
        const childX = ASSET_GROUP_PADDING_X + col * (cardSize.width + ASSET_GROUP_GAP_X);
        const childY = ASSET_GROUP_HEADER_HEIGHT + row * (cardSize.height + ASSET_GROUP_GAP_Y);
        const imageNode = canvasNodeFactory.createNode(
          CANVAS_NODE_TYPES.imageEdit,
          { x: childX, y: childY },
          {
            displayName: asset.name,
            imageCardType: 'roleImage',
            model: agentImageModelId || lastSelectedModelIds.image || DEFAULT_IMAGE_MODEL_ID,
            prompt: prependDramaWorkflowStyle(buildAssetImagePrompt(asset), globalImageStyle),
            workflowStyleScope: DRAMA_WORKFLOW_STYLE_SCOPE,
            workflowStyleInlinePrompt: true,
            requestAspectRatio: groupConfig.requestAspectRatio,
            aspectRatio: groupConfig.requestAspectRatio,
            size: groupConfig.size,
            imageUrl: asset.imageUrl ?? null,
            previewImageUrl: asset.previewImageUrl ?? null,
            roleImageVariants: asset.variants ?? [],
            activeRoleImageVariantId: null,
            assetGroupIndex: index,
          } as Partial<CanvasNodeData>
        );
        imageNode.parentId = groupNode.id;
        imageNode.extent = 'parent';
        imageNode.width = cardSize.width;
        imageNode.height = cardSize.height;
        imageNode.style = {
          ...(imageNode.style ?? {}),
          width: cardSize.width,
          height: cardSize.height,
        };
        nextNodes.push(imageNode);
        nextEdges.push({
          id: `e-${id}-${imageNode.id}`,
          source: id,
          target: imageNode.id,
          sourceHandle: 'source',
          targetHandle: 'target',
          type: 'disconnectableEdge',
        });
      });

      nextGroupY += groupHeight + ASSET_GROUP_STACK_GAP;
    });

    if (nextNodes.length === 0) {
      throw new Error('没有可创建的角色、场景或道具资产。');
    }
    const existingEdgeIds = new Set(latestEdges.map((edge) => edge.id));
    setCanvasData(
      [...latestNodes, ...nextNodes],
      [...latestEdges, ...nextEdges.filter((edge) => !existingEdgeIds.has(edge.id))]
    );
  };

  const runAssetExtraction = async () => {
    if (assetExtractionInFlightRef.current || data.isExtractingAssets === true) {
      return;
    }
    const sourceText = (data.content || activeScriptText).trim();
    if (!sourceText) {
      updateNodeData(id, { generationError: '请先生成剧本段落，或连接上游剧本内容后再提取资产。' } as Partial<CanvasNodeData>);
      return;
    }

    const model = getTextModel(data.model || DEFAULT_TEXT_MODEL_ID, customProviders, providerEnabled);
    const providerApiKey = getProviderApiKey(apiKeys, customProviders, model.providerId);
    if (!providerApiKey) {
      updateNodeData(id, { generationError: '缺少 API Key，请先在密钥设置里填写该供应商密钥。' } as Partial<CanvasNodeData>);
      return;
    }

    const request = model.resolveRequest({ referenceImageCount: 0 });
    const extraParams = buildProviderRuntimeExtraParams({
      providerId: model.providerId,
      providerApiKey,
      requestModel: request.requestModel,
      mediaType: 'text',
      extraParams: model.defaultExtraParams,
    });
    const prompt = buildScriptAssetsPrompt({
      scriptText: sourceText,
      roleRule: aiWorkflowRules.roleExtract,
      sceneRule: aiWorkflowRules.sceneExtract,
      propRule: aiWorkflowRules.propExtract,
    });

    assetExtractionInFlightRef.current = true;
    updateNodeData(id, {
      isExtractingAssets: true,
      generationError: null,
      generationStartedAt: Date.now(),
      generationDurationMs: model.expectedDurationMs ?? 20000,
    } as Partial<CanvasNodeData>);
    try {
      await canvasAiGateway.setApiKey(model.providerId, providerApiKey);
      const result = await canvasAiGateway.generateImage({
        prompt,
        model: request.requestModel,
        size: '1K',
        aspectRatio: '1:1',
        extraParams,
      });
      const assetsList = await hydrateAssetsFromProjectLibrary(parseSubjectAssetsFromAiText(result));
      if (assetsList.length === 0) {
        throw new Error('模型没有返回可用资产表。');
      }
      createAssetGroups(assetsList);
    } catch (error) {
      updateNodeData(id, { generationError: error instanceof Error ? error.message : String(error) } as Partial<CanvasNodeData>);
    } finally {
      assetExtractionInFlightRef.current = false;
      updateNodeData(id, {
        isExtractingAssets: false,
        generationStartedAt: null,
      } as Partial<CanvasNodeData>);
    }
  };

  const createStoryboardGenNode = async () => {
    if (storyboardPromptInFlightRef.current || data.isCreatingStoryboardPrompts === true) {
      return;
    }
    if (!canCreateStoryboard) {
      updateNodeData(id, {
        generationError: '请先生成剧本分段并完成资产提取。',
      } as Partial<CanvasNodeData>);
      return;
    }

    const sourceNode = nodes.find((node) => node.id === id);
    const sourceX = sourceNode?.position.x ?? 100;
    const sourceY = sourceNode?.position.y ?? 100;
    const assetGroupRightEdges = extractedAssetImageNodes
      .map((node) => node.parentId ? nodes.find((item) => item.id === node.parentId) : null)
      .filter((node, index, list): node is CanvasNode =>
        Boolean(node) && list.findIndex((item) => item?.id === node?.id) === index
      )
      .map((groupNode) => {
        const groupSize = getNodeLayoutSize(groupNode, { width: getAssetGroupWidth(getAssetCardSize('16:9').width), height: 0 });
        return groupNode.position.x + groupSize.width;
      });
    const rightMostAsset = extractedAssetImageNodes.reduce((rightMost, node) => {
      const absoluteX = node.parentId
        ? (nodes.find((item) => item.id === node.parentId)?.position.x ?? 0) + node.position.x
        : node.position.x;
      const nodeWidth = typeof node.style?.width === 'number'
        ? node.style.width
        : typeof node.width === 'number'
          ? node.width
          : getAssetCardSize('16:9').width;
      return Math.max(rightMost, absoluteX + nodeWidth);
    }, Math.max(
      sourceX + (sourceNode?.measured?.width ?? sourceNode?.width ?? DEFAULT_WIDTH),
      ...assetGroupRightEdges
    ));
    const assetSummary = extractedAssetImageNodes
      .map((node) => {
        const assetData = node.data as Partial<CanvasNodeData> & {
          displayName?: string;
          prompt?: string;
          imageUrl?: string | null;
        };
        const title = assetData.displayName || '资产';
        const prompt = typeof assetData.prompt === 'string' ? assetData.prompt.replace(/【[^】]+】/g, '').trim() : '';
        return `${title}${prompt ? `：${prompt}` : ''}`;
      })
      .filter(Boolean)
      .join('\n');

    const model = getTextModel(data.model || DEFAULT_TEXT_MODEL_ID, customProviders, providerEnabled);
    const providerApiKey = getProviderApiKey(apiKeys, customProviders, model.providerId);
    if (!providerApiKey) {
      updateNodeData(id, { generationError: '缺少 API Key，请先在密钥设置里填写该供应商密钥。' } as Partial<CanvasNodeData>);
      return;
    }

    const request = model.resolveRequest({ referenceImageCount: 0 });
    const extraParams = buildProviderRuntimeExtraParams({
      providerId: model.providerId,
      providerApiKey,
      requestModel: request.requestModel,
      mediaType: 'text',
      extraParams: model.defaultExtraParams,
    });
    const prompt = buildStoryboardPromptGenerationPrompt({
      segments: data.segments,
      assetSummary,
      rule: aiWorkflowRules.storyboardPrompt,
      videoRule: aiWorkflowRules.videoPrompt,
    });

    storyboardPromptInFlightRef.current = true;
    updateNodeData(id, {
      isCreatingStoryboardPrompts: true,
      generationError: null,
      generationStartedAt: Date.now(),
      generationDurationMs: model.expectedDurationMs ?? 20000,
    } as Partial<CanvasNodeData>);
    try {
      await canvasAiGateway.setApiKey(model.providerId, providerApiKey);
      const result = await canvasAiGateway.generateImage({
        prompt,
        model: request.requestModel,
        size: '1K',
        aspectRatio: '1:1',
        extraParams,
      });
      const scenes = parseStoryboardPromptScenes(result, data.segments);
      if (scenes.length === 0) {
        throw new Error('模型没有返回可用分镜提示词。');
      }

      const storyboardNode = canvasNodeFactory.createNode(
        CANVAS_NODE_TYPES.storyboardPrompt,
        {
          x: rightMostAsset + ASSET_GROUP_TO_STORYBOARD_GAP_X,
          y: sourceY,
        },
        {
          displayName: '分镜脚本',
          sourceSegmentNodeId: id,
          workflowStyleScope: DRAMA_WORKFLOW_STYLE_SCOPE,
          model: data.model || DEFAULT_TEXT_MODEL_ID,
          scenes,
          autoOpenAssetDialog: true,
          isGenerating: false,
          generationError: null,
        } as Partial<CanvasNodeData>
      );
      storyboardNode.width = 900;
      storyboardNode.height = 640;
      storyboardNode.style = {
        ...(storyboardNode.style ?? {}),
        width: 900,
        height: 640,
      };

      const latestState = useCanvasStore.getState();
      const latestNodes = latestState.nodes;
      const latestEdges = latestState.edges;
      const existingEdgeIds = new Set(latestEdges.map((edge) => edge.id));
      const storyboardEdges: CanvasEdge[] = [
        {
          id: `e-${id}-${storyboardNode.id}`,
          source: id,
          target: storyboardNode.id,
          sourceHandle: 'source',
          targetHandle: 'target',
          type: 'disconnectableEdge',
        },
      ].filter((edge) => !existingEdgeIds.has(edge.id));

      setCanvasData(
        [...latestNodes, storyboardNode],
        [...latestEdges, ...storyboardEdges]
      );
      setSelectedNode(storyboardNode.id);
    } catch (error) {
      updateNodeData(id, { generationError: error instanceof Error ? error.message : String(error) } as Partial<CanvasNodeData>);
    } finally {
      storyboardPromptInFlightRef.current = false;
      updateNodeData(id, {
        isCreatingStoryboardPrompts: false,
        generationStartedAt: null,
      } as Partial<CanvasNodeData>);
    }
  };

  return (
    <div
      className={`group relative overflow-visible rounded-xl border bg-transparent p-0 transition-colors duration-150 ${
        selected
          ? 'border-accent shadow-[0_0_0_1px_rgba(59,130,246,0.32)]'
          : 'border-[rgba(148,163,184,0.42)] hover:border-[rgba(148,163,184,0.58)]'
      }`}
      style={{ width: Math.max(MIN_WIDTH, width ?? DEFAULT_WIDTH), height: Math.max(MIN_HEIGHT, height ?? DEFAULT_HEIGHT) }}
      onClick={(event) => {
        if (event.button === 0 && !event.ctrlKey && !event.metaKey && !event.shiftKey) {
          setSelectedNode(id);
        }
      }}
    >
      <NodeHeader
        className={NODE_HEADER_FLOATING_POSITION_CLASS}
        icon={<ListChecks className="h-4 w-4" />}
        titleText={title}
        rightSlot={
          <div className="flex items-center gap-1">
            <span className="rounded-full border border-[rgba(148,163,184,0.34)] bg-white/[0.06] px-1.5 py-0.5 text-[10px] font-medium text-white/50">
              {data.segments.length} 段
            </span>
            <NodeStatusBadge data={data as Record<string, unknown>} preferredKind="text" />
          </div>
        }
        editable
        onTitleChange={(value) => updateNodeData(id, { displayName: value } as Partial<CanvasNodeData>)}
      />
      <div className="relative flex h-full w-full flex-col overflow-hidden rounded-xl border border-[rgba(148,163,184,0.38)] bg-[#111217]/95 shadow-[0_18px_52px_rgba(0,0,0,0.42)]">
        <div className="flex min-h-0 flex-1 flex-col px-3 pb-0 pt-5">
          <div className="flex h-full min-h-0 flex-col overflow-hidden rounded-xl border border-[rgba(148,163,184,0.42)] bg-[#101116]">
            <div className="flex h-11 shrink-0 items-center justify-end gap-2 px-3">
              <DramaWorkflowStyleSelector className="mr-1" menuPlacement="bottom" />
              <div className="flex items-center gap-1.5 text-[10px] text-white/36">

                <button
                  type="button"
                  className="nodrag flex h-7 items-center gap-1 rounded-md border border-[rgba(148,163,184,0.34)] bg-white/[0.045] px-2 text-[10px] text-white/62 transition-colors hover:bg-white/[0.08] hover:text-white/82"
                  title="历史记录"
                  onMouseDown={(event) => event.stopPropagation()}
                  onClick={(event) => {
                    event.stopPropagation();
                    setIsHistoryOpen(true);
                  }}
                >
                  <History className="h-3.5 w-3.5" />
                  历史 {historyItems.length}
                </button>
                <button
                  type="button"
                  className="nodrag flex h-7 w-7 items-center justify-center rounded-md border border-[rgba(148,163,184,0.34)] bg-white/[0.045] text-white/62 transition-colors hover:bg-white/[0.08] hover:text-white"
                  title="全屏编辑剧本段落"
                  onMouseDown={(event) => event.stopPropagation()}
                  onClick={(event) => {
                    event.stopPropagation();
                    openFullscreenEditor();
                  }}
                >
                  <Maximize2 className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
            <div className="ui-scrollbar nowheel min-h-0 flex-1 overflow-y-auto p-3">
              {data.segments.length === 0 ? (
                <div className="flex h-full min-h-[180px] items-start px-3 py-5 text-[15px] leading-6 text-white/46">
                  整理结果会显示在这里...
                </div>
              ) : (
                <div className="space-y-2">
                  {data.segments.map((segment: ScriptSegmentItem, index: number) => (
                    <div key={`${segment.id}-${index}`} className="rounded-lg border border-[rgba(148,163,184,0.30)] bg-white/[0.035] p-2.5">
                      <div className="flex items-center gap-2">
                        <span className="rounded-md bg-white/10 px-1.5 py-0.5 text-[10px] font-semibold text-white/70">
                          Scene {index + 1}
                        </span>
                        <div
                          key={`title-${segment.id}-${segment.title}`}
                          contentEditable
                          suppressContentEditableWarning
                          onMouseDown={(event) => event.stopPropagation()}
                          onKeyDown={(event) => {
                            if (event.key === 'Enter') {
                              event.preventDefault();
                              event.currentTarget.blur();
                            }
                          }}
                          onBlur={(event) => updateSegment(index, { title: event.currentTarget.textContent?.trim() || segment.title })}
                          className="nodrag min-w-0 flex-1 truncate text-[12px] font-semibold text-white/88 outline-none"
                        >
                          {segment.title}
                        </div>
                        <div
                          key={`duration-${segment.id}-${segment.duration ?? ''}`}
                          contentEditable
                          suppressContentEditableWarning
                          onMouseDown={(event) => event.stopPropagation()}
                          onKeyDown={(event) => {
                            if (event.key === 'Enter') {
                              event.preventDefault();
                              event.currentTarget.blur();
                            }
                          }}
                          onBlur={(event) => updateSegment(index, { duration: event.currentTarget.textContent?.trim() ?? '' })}
                          className="nodrag min-w-[48px] text-right text-[10px] text-white/42 outline-none"
                        >
                          {segment.duration}
                        </div>
                      </div>
                      <div
                        key={`text-${segment.id}-${segment.text}`}
                        contentEditable
                        suppressContentEditableWarning
                        onMouseDown={(event) => event.stopPropagation()}
                        onBlur={(event) => updateSegment(index, { text: event.currentTarget.innerText.trim() || segment.text })}
                        className="nodrag mt-1.5 whitespace-pre-wrap text-[11px] leading-5 text-white/56 outline-none"
                      >
                        {segment.text}
                      </div>
                      <div className="mt-2 grid gap-1 text-[10px] text-white/38">
                        {segment.characters?.length ? (
                          <div
                            key={`characters-${segment.id}-${segment.characters.join('、')}`}
                            contentEditable
                            suppressContentEditableWarning
                            onMouseDown={(event) => event.stopPropagation()}
                            onKeyDown={(event) => {
                              if (event.key === 'Enter') {
                                event.preventDefault();
                                event.currentTarget.blur();
                              }
                            }}
                            onBlur={(event) => updateSegment(index, {
                              characters: parseCharactersDraft(stripEditableFieldPrefix(event.currentTarget.textContent ?? '', '角色')),
                            })}
                            className="nodrag text-[10px] text-white/38 outline-none"
                          >
                            角色：{segment.characters.join('、')}
                          </div>
                        ) : null}
                        {segment.transitionLogic ? (
                          <div
                            key={`transition-${segment.id}-${segment.transitionLogic}`}
                            contentEditable
                            suppressContentEditableWarning
                            onMouseDown={(event) => event.stopPropagation()}
                            onKeyDown={(event) => {
                              if (event.key === 'Enter') {
                                event.preventDefault();
                                event.currentTarget.blur();
                              }
                            }}
                            onBlur={(event) => updateSegment(index, {
                              transitionLogic: stripEditableFieldPrefix(event.currentTarget.textContent ?? '', '衔接'),
                            })}
                            className="nodrag text-[10px] text-white/38 outline-none"
                          >
                            衔接：{segment.transitionLogic}
                          </div>
                        ) : null}
                        {segment.endingBeat ? (
                          <div
                            key={`ending-${segment.id}-${segment.endingBeat}`}
                            contentEditable
                            suppressContentEditableWarning
                            onMouseDown={(event) => event.stopPropagation()}
                            onKeyDown={(event) => {
                              if (event.key === 'Enter') {
                                event.preventDefault();
                                event.currentTarget.blur();
                              }
                            }}
                            onBlur={(event) => updateSegment(index, {
                              endingBeat: stripEditableFieldPrefix(event.currentTarget.textContent ?? '', '落点'),
                            })}
                            className="nodrag text-[10px] text-white/38 outline-none"
                          >
                            落点：{segment.endingBeat}
                          </div>
                        ) : null}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>

        {data.generationError ? (
          <div className="mx-3 mb-2 rounded-lg border border-red-400/25 bg-red-500/10 px-3 py-2 text-[11px] leading-5 text-red-100/80">
            {data.generationError}
          </div>
        ) : null}

        <div className="flex min-h-[58px] shrink-0 flex-nowrap items-center overflow-x-auto overflow-y-hidden gap-2 px-3 py-2">
          <NodeTextModelSelect
            value={data.model || DEFAULT_TEXT_MODEL_ID}
            onChange={(value) => updateNodeData(id, {
              model: value,
              generationError: null,
              generationErrorDetails: null,
            } as Partial<CanvasNodeData>)}
          />
          <div className="flex shrink-0 items-start gap-1 text-[10px]">
            <button
              type="button"
              className={`nodrag h-7 w-[72px] whitespace-nowrap rounded-md border px-2.5 transition-colors ${
                durationMode === 'smart'
                  ? 'border-cyan-300/35 bg-cyan-300/14 text-cyan-100'
                  : 'border-[rgba(148,163,184,0.34)] bg-white/[0.035] text-white/48 hover:bg-white/[0.07] hover:text-white/75'
              }`}
              title="由 AI 分析剧情后自动决定总时长和每段时长"
              onMouseDown={(event) => event.stopPropagation()}
              onClick={(event) => {
                event.stopPropagation();
                updateNodeData(id, { durationMode: 'smart' } as Partial<CanvasNodeData>);
              }}
            >
              智能时长
            </button>
            <div className="flex shrink-0 flex-col gap-1">
              <button
                type="button"
                className={`nodrag h-7 w-[72px] whitespace-nowrap rounded-md border px-2.5 transition-colors ${
                  durationMode === 'target'
                    ? 'border-cyan-300/35 bg-cyan-300/14 text-cyan-100'
                    : 'border-[rgba(148,163,184,0.34)] bg-white/[0.035] text-white/48 hover:bg-white/[0.07] hover:text-white/75'
                }`}
                title="由用户输入目标总时长"
                onMouseDown={(event) => event.stopPropagation()}
                onClick={(event) => {
                  event.stopPropagation();
                  updateNodeData(id, { durationMode: 'target' } as Partial<CanvasNodeData>);
                }}
              >
                目标时长
              </button>
              {durationMode === 'target' ? (
                <input
                  value={targetDuration}
                  onChange={(event) => updateNodeData(id, { targetDuration: event.target.value } as Partial<CanvasNodeData>)}
                  onMouseDown={(event) => event.stopPropagation()}
                  className="nodrag h-7 w-[72px] rounded-md border border-[rgba(148,163,184,0.34)] bg-white/[0.035] px-2 text-center text-[10px] text-white/70 outline-none focus:border-cyan-300/40"
                />
              ) : null}
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-1 text-[10px]">
            <button
              type="button"
              title="智能分段：每段按剧情节奏在 4-15 秒内浮动，总时长保持目标时长。"
              className={`nodrag h-7 whitespace-nowrap rounded-md border px-2.5 transition-colors ${
                segmentMode === 'smart'
                  ? 'border-cyan-300/35 bg-cyan-300/14 text-cyan-100'
                  : 'border-[rgba(148,163,184,0.34)] bg-white/[0.035] text-white/48 hover:bg-white/[0.07] hover:text-white/75'
              }`}
              onMouseDown={(event) => event.stopPropagation()}
              onClick={(event) => {
                event.stopPropagation();
                updateNodeData(id, { segmentMode: 'smart' } as Partial<CanvasNodeData>);
              }}
            >
              智能分段
            </button>
            <div className="flex shrink-0 flex-col gap-1">
              <button
                type="button"
                title={`自定义分段：用户输入段数，每段固定 15 秒，共 ${fixedSegmentCount} 段。`}
                className={`nodrag h-7 whitespace-nowrap rounded-md border px-2.5 transition-colors ${
                  segmentMode === 'fixed'
                    ? 'border-cyan-300/35 bg-cyan-300/14 text-cyan-100'
                    : 'border-[rgba(148,163,184,0.34)] bg-white/[0.035] text-white/48 hover:bg-white/[0.07] hover:text-white/75'
                }`}
                onMouseDown={(event) => event.stopPropagation()}
                onClick={(event) => {
                  event.stopPropagation();
                  updateNodeData(id, { segmentMode: 'fixed' } as Partial<CanvasNodeData>);
                }}
              >
                自定义分段
              </button>
              {segmentMode === 'fixed' ? (
                <label
                  className="nodrag flex h-7 items-center gap-1 rounded-md border border-[rgba(148,163,184,0.34)] bg-white/[0.035] px-2 text-[10px] text-white/55"
                  onMouseDown={(event) => event.stopPropagation()}
                >
                  <input
                    type="number"
                    min={1}
                    max={200}
                    value={fixedSegmentCount}
                    onChange={(event) => {
                      const value = Math.max(1, Math.min(200, Number(event.target.value) || 1));
                      updateNodeData(id, { fixedSegmentCount: value } as Partial<CanvasNodeData>);
                    }}
                    className="w-8 bg-transparent text-center text-white/75 outline-none"
                  />
                  <span>段</span>
                </label>
              ) : null}
            </div>
          </div>

          <UiButton
            type="button"
            size="sm"
            variant="primary"
            disabled={!activeScriptText.trim() || isBusy || isExtractingAssets}
            className="nodrag !h-8 !rounded-full !px-4 !text-[11px] gap-1 bg-cyan-500 hover:bg-cyan-400"
            onMouseDown={(event) => event.stopPropagation()}
            onClick={(event) => {
              event.stopPropagation();
              void runAiSegment();
            }}
          >
            {isBusy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <CheckCircle2 className="h-3.5 w-3.5" />}
            生成剧本段落
          </UiButton>
          <UiButton
            type="button"
            size="sm"
            disabled={!(data.content || activeScriptText).trim() || isBusy || isExtractingAssets}
            className="nodrag !h-8 !rounded-full border border-[rgba(148,163,184,0.34)] bg-white/[0.06] !px-4 !text-[11px] text-white/78 hover:bg-white/[0.1] gap-1"
            onMouseDown={(event) => event.stopPropagation()}
            onClick={(event) => {
              event.stopPropagation();
              void runAssetExtraction();
            }}
          >
            {isExtractingAssets ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Boxes className="h-3.5 w-3.5" />}
            资产提取
          </UiButton>
          <UiButton
            type="button"
            size="sm"
            disabled={!canCreateStoryboard || isBusy || isExtractingAssets || isCreatingStoryboardPrompts}
            className="nodrag !h-8 !rounded-full border border-cyan-300/24 bg-cyan-300/10 !px-4 !text-[11px] text-cyan-100 hover:bg-cyan-300/16 gap-1 disabled:cursor-not-allowed disabled:opacity-45"
            onMouseDown={(event) => event.stopPropagation()}
            onClick={(event) => {
              event.stopPropagation();
              void createStoryboardGenNode();
            }}
          >
            {isCreatingStoryboardPrompts ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5" />}
            生成分镜
          </UiButton>
        </div>
      </div>

      <Handle type="target" id="target" position={Position.Left} className="!h-2 !w-2 !border-surface-dark !bg-accent" />
      <Handle type="source" id="source" position={Position.Right} className="!h-2 !w-2 !border-surface-dark !bg-accent" />
      <NodeResizeHandle minWidth={MIN_WIDTH} minHeight={MIN_HEIGHT} maxWidth={1400} maxHeight={1000} />

      {isHistoryOpen && typeof document !== 'undefined'
        ? createPortal(
            <div
              className="nodrag fixed inset-0 z-[9999] flex items-center justify-center bg-black/52 p-6 backdrop-blur-sm"
              onMouseDown={(event) => event.stopPropagation()}
              onClick={(event) => event.stopPropagation()}
            >
              <div className="flex max-h-[82vh] w-[720px] max-w-[calc(100vw-48px)] flex-col overflow-hidden rounded-2xl border border-white/10 bg-[#101116] shadow-[0_24px_80px_rgba(0,0,0,0.55)]">
                <div className="flex shrink-0 items-center justify-between border-b border-white/10 px-4 py-3">
                  <div className="flex min-w-0 items-center gap-2">
                    <History className="h-4 w-4 shrink-0 text-white/78" />
                    <div className="min-w-0">
                      <div className="truncate text-[13px] font-semibold text-white">剧本分段历史</div>
                      <div className="truncate text-[10px] text-white/40">可查看并恢复之前生成过的剧本段落。</div>
                    </div>
                  </div>
                  <button
                    type="button"
                    className="nodrag inline-flex h-8 w-8 items-center justify-center rounded-lg border border-[rgba(148,163,184,0.34)] bg-white/[0.045] text-white/62 transition-colors hover:bg-white/[0.08] hover:text-white"
                    title="关闭"
                    onMouseDown={(event) => event.stopPropagation()}
                    onClick={(event) => {
                      event.stopPropagation();
                      setIsHistoryOpen(false);
                    }}
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
                <div className="ui-scrollbar min-h-0 flex-1 overflow-y-auto p-4">
                  {historyItems.length === 0 ? (
                    <div className="rounded-xl border border-[rgba(148,163,184,0.30)] bg-white/[0.035] px-4 py-8 text-center text-[12px] text-white/46">
                      暂无历史记录。生成一次剧本段落后会自动保存到这里。
                    </div>
                  ) : (
                    <div className="space-y-3">
                      {historyItems.map((item, index) => (
                        <div key={item.id} className="rounded-xl border border-[rgba(148,163,184,0.30)] bg-white/[0.035] p-3">
                          <div className="flex items-center justify-between gap-3">
                            <div className="min-w-0">
                              <div className="truncate text-[12px] font-semibold text-white/86">
                                历史 {index + 1} · {item.segmentCount} 段
                              </div>
                              <div className="mt-1 truncate text-[10px] text-white/38">
                                {formatHistoryTime(item.createdAt)}
                                {item.model ? ` · ${item.model}` : ''}
                              </div>
                            </div>
                            <button
                              type="button"
                              className="nodrag shrink-0 rounded-lg border border-cyan-300/25 bg-cyan-400/12 px-3 py-1.5 text-[11px] font-medium text-cyan-100 transition-colors hover:bg-cyan-400/18"
                              onMouseDown={(event) => event.stopPropagation()}
                              onClick={(event) => {
                                event.stopPropagation();
                                restoreHistoryItem(item);
                              }}
                            >
                              恢复
                            </button>
                          </div>
                          <div className="mt-3 max-h-28 overflow-hidden whitespace-pre-wrap rounded-lg border border-white/8 bg-black/16 p-3 text-[11px] leading-5 text-white/55">
                            {item.content}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </div>,
            document.body
          )
        : null}

      {isFullscreenEditorOpen && typeof document !== 'undefined'
        ? createPortal(
            <div
              className="nodrag fixed inset-0 z-[9999] flex bg-black/72 p-6 backdrop-blur-md"
              onMouseDown={(event) => event.stopPropagation()}
              onClick={(event) => event.stopPropagation()}
            >
              <div className="flex h-full w-full flex-col overflow-hidden rounded-2xl border border-white/10 bg-[#101116] shadow-[0_24px_80px_rgba(0,0,0,0.55)]">
                <div className="flex shrink-0 items-center justify-between border-b border-white/10 px-4 py-3">
                  <div className="flex min-w-0 items-center gap-2">
                    <ListChecks className="h-4 w-4 shrink-0 text-white/78" />
                    <div className="min-w-0">
                      <div className="truncate text-[13px] font-semibold text-white">剧本分段 · 全屏编辑</div>
                      <div className="truncate text-[10px] text-white/40">可直接修改剧本段落内容，保存后会回写到当前卡片。</div>
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    <button
                      type="button"
                      className="nodrag inline-flex h-8 items-center gap-1.5 rounded-lg border border-cyan-300/24 bg-cyan-400/12 px-3 text-[12px] font-medium text-cyan-100 transition-colors hover:bg-cyan-400/18"
                      onMouseDown={(event) => event.stopPropagation()}
                      onClick={(event) => {
                        event.stopPropagation();
                        saveFullscreenEditor();
                      }}
                    >
                      <Save className="h-3.5 w-3.5" />
                      保存
                    </button>
                    <button
                      type="button"
                      className="nodrag inline-flex h-8 w-8 items-center justify-center rounded-lg border border-[rgba(148,163,184,0.34)] bg-white/[0.045] text-white/62 transition-colors hover:bg-white/[0.08] hover:text-white"
                      title="关闭"
                      onMouseDown={(event) => event.stopPropagation()}
                      onClick={(event) => {
                        event.stopPropagation();
                        setIsFullscreenEditorOpen(false);
                      }}
                    >
                      <X className="h-4 w-4" />
                    </button>
                  </div>
                </div>
                <textarea
                  value={fullscreenDraft}
                  onChange={(event) => setFullscreenDraft(event.target.value)}
                  onMouseDown={(event) => event.stopPropagation()}
                  className="nodrag nowheel ui-scrollbar min-h-0 flex-1 resize-none bg-transparent p-5 text-[13px] leading-6 text-white/78 outline-none placeholder:text-white/30"
                  placeholder="在这里编辑剧本段落..."
                />
              </div>
            </div>,
            document.body
          )
        : null}
    </div>
  );
});

ScriptSegmentNode.displayName = 'ScriptSegmentNode';








