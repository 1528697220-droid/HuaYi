import { memo, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { ImageIcon, LayoutGrid, Loader2, Maximize2, Plus, Save, SlidersHorizontal, Sparkles, X } from 'lucide-react';

import { NodeHeader, NODE_HEADER_FLOATING_POSITION_CLASS } from '@/features/canvas/ui/NodeHeader';
import { NodeResizeHandle } from '@/features/canvas/ui/NodeResizeHandle';
import {
  AUTO_REQUEST_ASPECT_RATIO,
  CANVAS_NODE_TYPES,
  IMAGE_ASPECT_RATIOS,
  IMAGE_SIZES,
  type CanvasNode,
  type CanvasNodeData,
  type GroupNodeData,
  type ImageEditNodeData,
  type ImageSize,
} from '@/features/canvas/domain/canvasNodes';
import { resolveNodeDisplayName } from '@/features/canvas/domain/nodeDisplay';
import { useCanvasStore } from '@/stores/canvasStore';
import { getProviderApiKey, resolveActiveImagePromptPresetOverrides, useSettingsStore } from '@/stores/settingsStore';
import {
  DEFAULT_IMAGE_MODEL_ID,
  buildProviderRuntimeExtraParams,
  getImageModel,
  listImageModels,
  resolveImageModelResolution,
  resolveImageModelResolutions,
  type ExtraParamDefinition,
} from '@/features/canvas/models';
import { ModelParamsControls } from '@/features/canvas/ui/ModelParamsControls';
import { normalizeImageQuality, resetImageSelection } from '../models/imageQuality';
import { CanvasNodeImage } from '@/features/canvas/ui/CanvasNodeImage';
import { UiCheckbox, UiInput } from '@/components/ui';
import { expandImagePromptPresetTags } from '@/features/canvas/imagePromptPresets';
import {
  GENERATED_NODE_GAP_X,
} from '@/features/canvas/application/generatedNodeLayout';
import {
  resolveOriginalFirstImageDisplayUrl,
  resolvePreviewFirstImageDisplayUrl,
} from '@/features/canvas/application/imageData';
import { canvasAiGateway, canvasNodeFactory, graphImageResolver } from '@/features/canvas/application/canvasServices';
import {
  CURRENT_RUNTIME_SESSION_ID,
  createReferenceImagePlaceholders,
  getRuntimeDiagnostics,
  type GenerationDebugContext,
} from '@/features/canvas/application/generationErrorReport';
import { beginSubmission } from '@/features/canvas/application/generationSubmission';
import {
  appendDramaWorkflowStyle,
  expandDramaWorkflowStyleTags,
  shouldAppendDramaWorkflowStyle,
} from '@/features/canvas/application/workflowStyle';
import { resolveMediaCardDisplaySize } from '@/features/canvas/application/imageNodeSizing';
import { listCanvasAssets, saveCanvasAsset, type CanvasAssetCategory } from '@/commands/assetLibrary';
import { useProjectStore } from '@/stores/projectStore';

type GroupNodeProps = {
  id: string;
  data: GroupNodeData;
  selected?: boolean;
};

const GROUP_PADDING_X = 60;
const GROUP_HEADER_HEIGHT = 60;
const GROUP_GAP_X = GENERATED_NODE_GAP_X;
const GROUP_GAP_Y = GENERATED_NODE_GAP_X;
const GROUP_BOTTOM_PADDING = 60;
const GROUP_EXTRA_SIDE_PADDING = 0;
const GROUP_EXTRA_BOTTOM_PADDING = 0;
const GROUP_COLUMNS = 2;
const GROUP_MAX_VISIBLE_CARDS = 4;
const GROUP_MAX_VISIBLE_ROWS = Math.ceil(GROUP_MAX_VISIBLE_CARDS / GROUP_COLUMNS);
const ASSET_GROUP_HEADER_CLASS = 'absolute -top-6 left-1 right-12 z-50';
const NODE_SIGNATURE_SEPARATOR = '\u001e';
const NODE_FIELD_SEPARATOR = '\u001f';

function resolveGroupImageCardSize(requestAspectRatio: string): { width: number; height: number } {
  return resolveMediaCardDisplaySize(requestAspectRatio, {
    width: 288,
    minWidth: 288,
    minHeight: 162,
  });
}

function resolveGroupWidth(cardWidth: number): number {
  return GROUP_PADDING_X * 2
    + GROUP_COLUMNS * cardWidth
    + (GROUP_COLUMNS - 1) * GROUP_GAP_X
    + GROUP_EXTRA_SIDE_PADDING;
}

function getAssetGroupChildIndex(node: CanvasNode, cardSize = resolveGroupImageCardSize('16:9')): number {
  const index = (node.data as ImageEditNodeData & { assetGroupIndex?: unknown }).assetGroupIndex;
  if (typeof index === 'number' && Number.isFinite(index)) {
    return index;
  }
  const fallbackCardHeight = typeof node.height === 'number'
    ? node.height
    : typeof node.style?.height === 'number'
      ? node.style.height
      : cardSize.height;
  const row = Math.max(0, Math.round((node.position.y - GROUP_HEADER_HEIGHT) / (fallbackCardHeight + GROUP_GAP_Y)));
  const col = Math.max(0, Math.round((node.position.x - GROUP_PADDING_X) / (cardSize.width + GROUP_GAP_X)));
  return row * GROUP_COLUMNS + col;
}

function resolveGroupExtraParamValue(
  definition: ExtraParamDefinition,
  settingsExtraParams: Record<string, unknown> | undefined,
  modelDefaultExtraParams: Record<string, unknown> | undefined
): boolean | number | string | undefined {
  const currentValue = settingsExtraParams?.[definition.key];
  if (typeof currentValue === 'boolean' || typeof currentValue === 'number' || typeof currentValue === 'string') {
    return currentValue;
  }

  const defaultValue = modelDefaultExtraParams?.[definition.key];
  if (typeof defaultValue === 'boolean' || typeof defaultValue === 'number' || typeof defaultValue === 'string') {
    return defaultValue;
  }

  return definition.defaultValue;
}

type ImageGroupSettings = {
  model: string;
  requestAspectRatio: string;
  size: ImageSize;
  extraParams?: Record<string, unknown>;
};

function isRoleAssetGroup(data: GroupNodeData, resolvedTitle: string): boolean {
  const explicitType = typeof data.assetGroupType === 'string' ? data.assetGroupType : '';
  if (explicitType === 'role') {
    return true;
  }
  if (explicitType && explicitType !== 'normal') {
    return false;
  }
  const titleText = [
    resolvedTitle,
    typeof data.label === 'string' ? data.label : '',
    typeof data.displayName === 'string' ? data.displayName : '',
  ].join(' ');
  return /角色|人物|人设|role|character/i.test(titleText);
}

function isManagedAssetGroup(data: GroupNodeData): boolean {
  return data.assetGroupType === 'role' || data.assetGroupType === 'scene' || data.assetGroupType === 'tool' || data.assetGroupType === 'creature';
}

function resolveAssetGroupCategory(data: GroupNodeData): CanvasAssetCategory | null {
  if (data.assetGroupType === 'creature') return 'tool';
  if (data.assetGroupType === 'role' || data.assetGroupType === 'scene' || data.assetGroupType === 'tool') {
    return data.assetGroupType;
  }
  return null;
}

function normalizeAssetName(value: string): string {
  return value.replace(/\.[a-z0-9]+$/iu, '').replace(/\s+/gu, '').trim().toLocaleLowerCase();
}

function buildRoleAssetMetadata(node: CanvasNode, data: ImageEditNodeData): Record<string, unknown> | undefined {
  if (data.imageCardType !== 'roleImage') {
    return undefined;
  }
  return {
    kind: 'roleImageCard',
    version: 1,
    displayName: data.displayName || node.id,
    imageCardType: 'roleImage',
    prompt: data.prompt || '',
    requestAspectRatio: data.requestAspectRatio ?? null,
    aspectRatio: data.aspectRatio ?? null,
    size: data.size ?? null,
    roleImageVariants: Array.isArray(data.roleImageVariants) ? data.roleImageVariants : [],
    activeRoleImageVariantId: data.activeRoleImageVariantId ?? null,
    voiceUrl: data.voiceUrl ?? null,
    voiceFileName: data.voiceFileName ?? null,
    voiceMimeType: data.voiceMimeType ?? null,
    voiceFileSize: data.voiceFileSize ?? null,
    voicePresetProvider: data.voicePresetProvider ?? null,
    voicePresetId: data.voicePresetId ?? null,
    voicePresetName: data.voicePresetName ?? null,
  };
}

function buildRoleMainImagePrompt(rawPrompt: string): string {
  return [
    rawPrompt,
    '',
    '如果提示词中出现多套服装或多个造型，只采用第一套明确服装作为主图造型，其余服装/造型只作后续变化参考，不要同时画出。',
  ].join('\n').trim();
}

function buildGroupNodeSubscriptionSignature(groupId: string, nodes: CanvasNode[]): string {
  return nodes
    .filter((node) => node.id === groupId || node.parentId === groupId)
    .map((node) => {
      const nodeData = node.data as ImageEditNodeData & { assetGroupIndex?: unknown };
      const isGroupNode = node.id === groupId;
      return [
        node.id,
        node.parentId ?? '',
        node.type,
        node.hidden === true ? '1' : '0',
        isGroupNode && typeof (node.data as GroupNodeData).assetGroupScrollRow === 'number'
          ? (node.data as GroupNodeData).assetGroupScrollRow
          : '',
        isGroupNode ? JSON.stringify((node.data as GroupNodeData).imageGroupSettings ?? null) : '',
        isGroupNode ? node.position.x : '',
        isGroupNode ? node.position.y : '',
        isGroupNode && typeof node.width === 'number' ? node.width : '',
        isGroupNode && typeof node.height === 'number' ? node.height : '',
        isGroupNode && typeof node.style?.width === 'number' ? node.style.width : '',
        isGroupNode && typeof node.style?.height === 'number' ? node.style.height : '',
        typeof nodeData.assetGroupIndex === 'number' ? nodeData.assetGroupIndex : '',
        typeof nodeData.imageCardType === 'string' ? nodeData.imageCardType : '',
        typeof nodeData.imageUrl === 'string' ? nodeData.imageUrl : '',
        typeof nodeData.previewImageUrl === 'string' ? nodeData.previewImageUrl : '',
        typeof nodeData.prompt === 'string' ? nodeData.prompt : '',
      ].join(NODE_FIELD_SEPARATOR);
    })
    .join(NODE_SIGNATURE_SEPARATOR);
}

export const GroupNode = memo(({ id, data, selected }: GroupNodeProps) => {
  const rootRef = useRef<HTMLDivElement>(null);
  const groupParamsButtonRef = useRef<HTMLButtonElement | null>(null);
  const groupParamsPanelRef = useRef<HTMLDivElement | null>(null);
  const [isGeneratingGroup, setIsGeneratingGroup] = useState(false);
  const [isSavingGroupAssets, setIsSavingGroupAssets] = useState(false);
  const [isGroupParamsOpen, setIsGroupParamsOpen] = useState(false);
  const [isGroupExtraParamsOpen, setIsGroupExtraParamsOpen] = useState(false);
  const [isFullscreenPreviewOpen, setIsFullscreenPreviewOpen] = useState(false);
  const previousGroupImageSettingsRef = useRef<ImageGroupSettings | null>(null);
  const updateNodeData = useCanvasStore((state) => state.updateNodeData);
  const updateNodes = useCanvasStore((state) => state.updateNodes);
  const getCurrentProject = useProjectStore((state) => state.getCurrentProject);
  const groupNodeSubscriptionSignature = useCanvasStore((state) =>
    buildGroupNodeSubscriptionSignature(id, state.nodes)
  );
  const nodes = useMemo(() => useCanvasStore.getState().nodes, [groupNodeSubscriptionSignature]);
  const apiKeys = useSettingsStore((state) => state.apiKeys);
  const customApiProviders = useSettingsStore((state) => state.customApiProviders);
  const providerEnabled = useSettingsStore((state) => state.providerEnabled);
  const rawImagePromptPresetOverrides = useSettingsStore((state) => state.imagePromptPresetOverrides);
  const imagePromptPresetOverrides = useMemo(
    () => resolveActiveImagePromptPresetOverrides(rawImagePromptPresetOverrides),
    [rawImagePromptPresetOverrides]
  );
  const globalImageStyle = useSettingsStore((state) => state.globalImageStyle);
  const lastSelectedModelIds = useSettingsStore((state) => state.lastSelectedModelIds);
  const setLastSelectedModelId = useSettingsStore((state) => state.setLastSelectedModelId);
  const setGlobalMediaOutputDefaults = useSettingsStore((state) => state.setGlobalMediaOutputDefaults);
  const resolvedTitle = useMemo(
    () => resolveNodeDisplayName(CANVAS_NODE_TYPES.group, data),
    [data]
  );

  useEffect(() => {
    if (!isGroupParamsOpen || typeof document === 'undefined') {
      return;
    }

    const handlePointerDown = (event: PointerEvent) => {
      const target = event.target instanceof Node ? event.target : null;
      if (!target) {
        return;
      }
      if (target instanceof Element && target.closest('[data-canvas-editor-popover="true"]')) {
        return;
      }
      if (groupParamsPanelRef.current?.contains(target)) {
        return;
      }
      if (groupParamsButtonRef.current?.contains(target)) {
        return;
      }
      setIsGroupParamsOpen(false);
      setIsGroupExtraParamsOpen(false);
    };

    document.addEventListener('pointerdown', handlePointerDown, true);
    return () => document.removeEventListener('pointerdown', handlePointerDown, true);
  }, [isGroupParamsOpen]);
  const isAssetGroup = useMemo(() => isManagedAssetGroup(data), [data]);
  const imageModels = useMemo(
    () => listImageModels(customApiProviders, providerEnabled),
    [customApiProviders, providerEnabled]
  );
  const groupImageSettings: ImageGroupSettings = useMemo(() => ({
    model: data.imageGroupSettings?.model || lastSelectedModelIds.image || DEFAULT_IMAGE_MODEL_ID,
    requestAspectRatio: data.imageGroupSettings?.requestAspectRatio || '16:9',
    size: (IMAGE_SIZES.includes(data.imageGroupSettings?.size as ImageSize)
      ? data.imageGroupSettings?.size
      : '2K') as ImageSize,
    extraParams: data.imageGroupSettings?.extraParams,
  }), [data.imageGroupSettings, lastSelectedModelIds.image]);
  const groupCardSize = useMemo(
    () => resolveGroupImageCardSize(groupImageSettings.requestAspectRatio || '16:9'),
    [groupImageSettings.requestAspectRatio]
  );
  const groupWidth = useMemo(() => resolveGroupWidth(groupCardSize.width), [groupCardSize.width]);
  const groupCardHeight = groupCardSize.height;
  const imageChildren = useMemo(
    () => nodes
      .filter((node) => node.parentId === id && node.type === CANVAS_NODE_TYPES.imageEdit)
      .sort((left, right) => getAssetGroupChildIndex(left, groupCardSize) - getAssetGroupChildIndex(right, groupCardSize)),
    [groupCardSize, id, nodes]
  );
  const emptyImageChildren = useMemo(
    () => imageChildren.filter((node) => {
      const nodeData = node.data as ImageEditNodeData;
      return !nodeData.imageUrl && !nodeData.previewImageUrl;
    }),
    [imageChildren]
  );
  const isRoleGroup = useMemo(
    () => isRoleAssetGroup(data, resolvedTitle),
    [data, resolvedTitle]
  );
  const selectedGroupModel = useMemo(
    () => getImageModel(groupImageSettings.model, customApiProviders, providerEnabled),
    [customApiProviders, groupImageSettings.model, providerEnabled]
  );
  const groupAspectRatioOptions = useMemo(
    () => [{
      value: AUTO_REQUEST_ASPECT_RATIO,
      label: '自动',
    }, ...(selectedGroupModel.aspectRatios.length > 0
      ? selectedGroupModel.aspectRatios
      : IMAGE_ASPECT_RATIOS.map((value) => ({ value, label: value })))],
    [selectedGroupModel]
  );
  const groupSizeOptions = useMemo(() => {
    const options = resolveImageModelResolutions(selectedGroupModel, {
      extraParams: {
        ...(selectedGroupModel.defaultExtraParams ?? {}),
        ...(groupImageSettings.extraParams ?? {}),
      },
    });
    return options.length > 0 ? options : IMAGE_SIZES.map((value) => ({ value, label: value }));
  }, [groupImageSettings.extraParams, selectedGroupModel]);
  const selectedGroupResolution = useMemo(
    () => resolveImageModelResolution(selectedGroupModel, groupImageSettings.size, {
      extraParams: {
        ...(selectedGroupModel.defaultExtraParams ?? {}),
        ...(groupImageSettings.extraParams ?? {}),
      },
    }),
    [groupImageSettings.extraParams, groupImageSettings.size, selectedGroupModel]
  );
  const groupPanelExtraParamSchema = useMemo(
    () => (selectedGroupModel.extraParamsSchema ?? []).filter(
      (definition) => ['runninghub_model_variant', 'mart_model_variant'].includes(definition.key)
    ),
    [selectedGroupModel.extraParamsSchema]
  );
  const groupVersionParam = groupPanelExtraParamSchema[0] ?? null;
  const selectedGroupVersionValue = String(
    groupVersionParam
      ? groupImageSettings.extraParams?.[groupVersionParam.key] ??
        selectedGroupModel.defaultExtraParams?.[groupVersionParam.key] ??
        groupVersionParam.defaultValue ??
        ''
      : ''
  );
  const selectedGroupVersionLabel = groupVersionParam?.options?.find(
    (option) => option.value === selectedGroupVersionValue
  )?.label ?? selectedGroupVersionValue;
  const groupParamsControlModel = useMemo(
    () => ({
      ...selectedGroupModel,
      extraParamsSchema: selectedGroupModel.extraParamsSchema?.filter(item => item.key === 'quality'),
    }),
    [selectedGroupModel]
  );
  const selectedGroupAspectRatio = useMemo(
    () => groupAspectRatioOptions.find((option) => option.value === groupImageSettings.requestAspectRatio)
      ?? groupAspectRatioOptions.find((option) => option.value === selectedGroupModel.defaultAspectRatio)
      ?? groupAspectRatioOptions[0],
    [groupAspectRatioOptions, groupImageSettings.requestAspectRatio, selectedGroupModel.defaultAspectRatio]
  );
const assetGroupMaxScrollRow = useMemo(
    () => {
      const maxIndex = imageChildren.reduce((max, node) => Math.max(max, getAssetGroupChildIndex(node, groupCardSize)), -1);
      return Math.max(0, Math.ceil((maxIndex + 1) / GROUP_COLUMNS) - GROUP_MAX_VISIBLE_ROWS);
    },
    [groupCardSize, imageChildren]
  );
  const assetGroupScrollRow = useMemo(() => {
    const value = typeof data.assetGroupScrollRow === 'number' ? data.assetGroupScrollRow : 0;
    return Math.max(0, Math.min(assetGroupMaxScrollRow, Math.floor(value)));
  }, [assetGroupMaxScrollRow, data.assetGroupScrollRow]);
  const expectedAssetGroupHeight = useMemo(
    () => GROUP_HEADER_HEIGHT
      + GROUP_MAX_VISIBLE_ROWS * groupCardHeight
      + Math.max(0, GROUP_MAX_VISIBLE_ROWS - 1) * GROUP_GAP_Y
      + GROUP_BOTTOM_PADDING
      + GROUP_EXTRA_BOTTOM_PADDING,
    [groupCardHeight]
  );
  const expectedAssetGroupWidth = groupWidth;

  useEffect(() => {
    if (!isAssetGroup) {
      return;
    }
    updateNodes((currentNodes) => {
      let changed = false;
      const nextNodes = currentNodes.map((node) => {
        if (node.id !== id) {
          return node;
        }
        const currentWidth = typeof node.style?.width === 'number' ? node.style.width : undefined;
        const currentHeight = typeof node.style?.height === 'number' ? node.style.height : undefined;
        if (currentWidth === expectedAssetGroupWidth && currentHeight === expectedAssetGroupHeight) {
          return node;
        }
        changed = true;
        return {
          ...node,
          style: {
            ...(node.style ?? {}),
            width: expectedAssetGroupWidth,
            height: expectedAssetGroupHeight,
          },
        };
      });
      return changed ? nextNodes : currentNodes;
    });
  }, [expectedAssetGroupHeight, expectedAssetGroupWidth, id, isAssetGroup, updateNodes]);

  useEffect(() => {
    if (!isAssetGroup) {
      return;
    }
    updateNodes((currentNodes) => {
      const currentChildren = currentNodes
        .filter((node) => node.parentId === id && node.type === CANVAS_NODE_TYPES.imageEdit)
        .sort((left, right) => getAssetGroupChildIndex(left, groupCardSize) - getAssetGroupChildIndex(right, groupCardSize));
      if (currentChildren.length === 0) {
        return currentNodes;
      }

      const visibleStart = assetGroupScrollRow * GROUP_COLUMNS;
      const visibleEnd = visibleStart + GROUP_MAX_VISIBLE_CARDS;
      let changed = false;
      const nextNodes = currentNodes.map((node) => {
        if (node.parentId !== id || node.type !== CANVAS_NODE_TYPES.imageEdit) {
          return node;
        }
        const orderedIndex = getAssetGroupChildIndex(node, groupCardSize);
        if (orderedIndex < 0) {
          return node;
        }
        const visible = orderedIndex >= visibleStart && orderedIndex < visibleEnd;
        const viewportIndex = orderedIndex - visibleStart;
        const col = ((viewportIndex % GROUP_COLUMNS) + GROUP_COLUMNS) % GROUP_COLUMNS;
        const row = Math.max(0, Math.floor(viewportIndex / GROUP_COLUMNS));
        const nextPosition = {
          x: GROUP_PADDING_X + col * (groupCardSize.width + GROUP_GAP_X),
          y: GROUP_HEADER_HEIGHT + row * (groupCardHeight + GROUP_GAP_Y),
        };
        const nodeData = node.data as ImageEditNodeData & { assetGroupIndex?: number };
        const nextData = typeof nodeData.assetGroupIndex === 'number'
          ? node.data
          : { ...node.data, assetGroupIndex: orderedIndex };
        const nextHidden = !visible;
        const nextNodePosition = visible ? nextPosition : node.position;
        if (
          node.hidden === nextHidden
          && node.position.x === nextNodePosition.x
          && node.position.y === nextNodePosition.y
          && node.width === groupCardSize.width
          && node.height === groupCardHeight
          && node.extent === 'parent'
          && nextData === node.data
        ) {
          return node;
        }
        changed = true;
        return {
          ...node,
          hidden: nextHidden,
          extent: 'parent' as const,
          position: nextNodePosition,
          width: groupCardSize.width,
          height: groupCardHeight,
          style: {
            ...(node.style ?? {}),
            width: groupCardSize.width,
            height: groupCardHeight,
          },
          data: nextData,
        };
      });
      return changed ? nextNodes : currentNodes;
    });
  }, [assetGroupScrollRow, groupCardHeight, groupCardSize, id, isAssetGroup, updateNodes]);

  useEffect(() => {
    if (!isRoleGroup) {
      return;
    }

    imageChildren.forEach((node) => {
      const nodeData = node.data as ImageEditNodeData;
      if (nodeData.imageCardType !== 'roleImage') {
        updateNodeData(node.id, { imageCardType: 'roleImage' });
      }
    });
  }, [imageChildren, isRoleGroup, updateNodeData]);


  const resolveNextGroupImageSettings = (patch: Partial<ImageGroupSettings>): ImageGroupSettings => {
    const requestedModelId = patch.model ?? groupImageSettings.model;
    const nextModel = getImageModel(requestedModelId, customApiProviders, providerEnabled);
    const allowedExtraParamKeys = new Set(
      (nextModel.extraParamsSchema ?? [])
        .map((definition) => definition.key)
        .filter((key) => key !== 'batchSize')
    );
    const rawExtraParams = patch.extraParams ?? (nextModel.id !== selectedGroupModel.id
      ? resetImageSelection(groupImageSettings.extraParams) : groupImageSettings.extraParams ?? {});
    const nextExtraParams = normalizeImageQuality(nextModel, Object.fromEntries(
      Object.entries(rawExtraParams).filter(([key]) => allowedExtraParamKeys.has(key))
    ));
    const resolution = resolveImageModelResolution(
      nextModel,
      patch.size ?? groupImageSettings.size,
      {
        extraParams: {
          ...(nextModel.defaultExtraParams ?? {}),
          ...nextExtraParams,
        },
      }
    );
    const aspectRatioValues = [
      AUTO_REQUEST_ASPECT_RATIO,
      ...(nextModel.aspectRatios.length > 0
        ? nextModel.aspectRatios.map((option) => option.value)
        : Array.from(IMAGE_ASPECT_RATIOS)),
    ];
    const requestedAspectRatio = patch.requestAspectRatio ?? groupImageSettings.requestAspectRatio;
    const nextAspectRatio = aspectRatioValues.includes(requestedAspectRatio)
      ? requestedAspectRatio
      : nextModel.defaultAspectRatio || aspectRatioValues[0] || '16:9';

    return {
      model: nextModel.id || requestedModelId,
      requestAspectRatio: nextAspectRatio,
      size: resolution.value as ImageSize,
      extraParams: nextExtraParams,
    };
  };

  const syncGroupSettingsToChildren = (nextSettings: ImageGroupSettings) => {
    const currentChildren = useCanvasStore
      .getState()
      .nodes
      .filter((node) => node.parentId === id && node.type === CANVAS_NODE_TYPES.imageEdit);

    currentChildren.forEach((node) => {
      const nodeData = node.data as ImageEditNodeData;
      const nextChildData: Partial<ImageEditNodeData> = {};

      if (nodeData.model !== nextSettings.model) {
        nextChildData.model = nextSettings.model;
      }
      if (nodeData.requestAspectRatio !== nextSettings.requestAspectRatio) {
        nextChildData.requestAspectRatio = nextSettings.requestAspectRatio;
      }
      if (nodeData.aspectRatio !== nextSettings.requestAspectRatio) {
        nextChildData.aspectRatio = nextSettings.requestAspectRatio;
      }
      if (nodeData.size !== nextSettings.size) {
        nextChildData.size = nextSettings.size;
      }
      const nextExtraParams = nextSettings.extraParams ?? {};
      const currentExtraParams = nodeData.extraParams ?? {};
      if (JSON.stringify(currentExtraParams) !== JSON.stringify(nextExtraParams)) {
        nextChildData.extraParams = nextExtraParams;
      }

      if (Object.keys(nextChildData).length > 0) {
        updateNodeData(node.id, nextChildData as Partial<CanvasNodeData>);
      }
    });
  };

  useEffect(() => {
    const previous = previousGroupImageSettingsRef.current;
    previousGroupImageSettingsRef.current = groupImageSettings;

    if (!isAssetGroup && !previous) {
      return;
    }

    const settingsChanged = !previous
      || previous.model !== groupImageSettings.model
      || previous.requestAspectRatio !== groupImageSettings.requestAspectRatio
      || previous.size !== groupImageSettings.size
      || JSON.stringify(previous.extraParams ?? {}) !== JSON.stringify(groupImageSettings.extraParams ?? {});

    if (!settingsChanged) {
      return;
    }

    syncGroupSettingsToChildren(groupImageSettings);
  }, [groupImageSettings, isAssetGroup, syncGroupSettingsToChildren]);

  const applyGroupImageSettings = (patch: Partial<ImageGroupSettings>) => {
    const nextSettings = resolveNextGroupImageSettings(patch);
    updateNodeData(id, { imageGroupSettings: nextSettings } as Partial<CanvasNodeData>);
    syncGroupSettingsToChildren(nextSettings);
  };

  const applyGroupExtraParam = (key: string, value: boolean | number | string) => {
    applyGroupImageSettings({
      extraParams: {
        ...(groupImageSettings.extraParams ?? {}),
        [key]: value,
      },
    });
  };

  const addImageCardToGroup = () => {
    updateNodes((currentNodes) => {
      const groupNode = currentNodes.find((node) => node.id === id);
      if (!groupNode) {
        return currentNodes;
      }

      const currentChildren = currentNodes
        .filter((node) => node.parentId === id && node.type === CANVAS_NODE_TYPES.imageEdit)
        .sort((left, right) => getAssetGroupChildIndex(left, groupCardSize) - getAssetGroupChildIndex(right, groupCardSize));
      const usedIndexes = new Set(currentChildren.map((node) => getAssetGroupChildIndex(node, groupCardSize)));
      let nextIndex = 0;
      while (usedIndexes.has(nextIndex)) {
        nextIndex += 1;
      }
      const groupData = groupNode.data as GroupNodeData;
      const nextMaxScrollRow = Math.max(0, Math.ceil((nextIndex + 1) / GROUP_COLUMNS) - GROUP_MAX_VISIBLE_ROWS);
      const currentScrollRow = Math.max(
        0,
        Math.min(
          nextMaxScrollRow,
          typeof groupData.assetGroupScrollRow === 'number' ? Math.floor(groupData.assetGroupScrollRow) : 0
        )
      );
      const visibleStart = currentScrollRow * GROUP_COLUMNS;
      const visibleEnd = visibleStart + GROUP_MAX_VISIBLE_CARDS;
      const visible = !isAssetGroup || (nextIndex >= visibleStart && nextIndex < visibleEnd);
      const viewportIndex = isAssetGroup ? nextIndex - visibleStart : nextIndex;
      const col = ((viewportIndex % GROUP_COLUMNS) + GROUP_COLUMNS) % GROUP_COLUMNS;
      const row = Math.max(0, Math.floor(viewportIndex / GROUP_COLUMNS));
      const allRows = Math.floor(nextIndex / GROUP_COLUMNS) + 1;
      const visibleRows = isAssetGroup ? GROUP_MAX_VISIBLE_ROWS : Math.max(1, allRows);
      const nextGroupHeight = GROUP_HEADER_HEIGHT
        + visibleRows * groupCardHeight
        + Math.max(0, visibleRows - 1) * GROUP_GAP_Y
        + GROUP_BOTTOM_PADDING
        + GROUP_EXTRA_BOTTOM_PADDING;
      const nextGroupWidth = groupWidth;

      const imageNode = canvasNodeFactory.createNode(
        CANVAS_NODE_TYPES.imageEdit,
        {
          x: GROUP_PADDING_X + col * (groupCardSize.width + GROUP_GAP_X),
          y: GROUP_HEADER_HEIGHT + row * (groupCardHeight + GROUP_GAP_Y),
        },
        {
          displayName: `${resolvedTitle}${nextIndex + 1}`,
          imageCardType: 'roleImage',
          model: groupImageSettings.model,
          prompt: '',
          requestAspectRatio: groupImageSettings.requestAspectRatio,
          aspectRatio: groupImageSettings.requestAspectRatio,
          size: groupImageSettings.size,
          extraParams: groupImageSettings.extraParams ?? {},
          imageUrl: null,
          previewImageUrl: null,
          assetGroupIndex: nextIndex,
        } as Partial<CanvasNodeData>
      );
      imageNode.parentId = id;
      imageNode.extent = 'parent';
      imageNode.hidden = !visible;
      imageNode.width = groupCardSize.width;
      imageNode.height = groupCardHeight;
      imageNode.style = {
        ...(imageNode.style ?? {}),
        width: groupCardSize.width,
        height: groupCardHeight,
      };

      const resizedGroupNode: CanvasNode = {
        ...groupNode,
        data: currentScrollRow === groupData.assetGroupScrollRow
          ? groupNode.data
          : { ...groupNode.data, assetGroupScrollRow: currentScrollRow },
        style: {
          ...(groupNode.style ?? {}),
          width: Math.max(
            typeof groupNode.style?.width === 'number' ? groupNode.style.width : 0,
            nextGroupWidth
          ),
          height: Math.max(
            typeof groupNode.style?.height === 'number' ? groupNode.style.height : 0,
            nextGroupHeight
          ),
        },
      };

      return currentNodes.map((node) => (node.id === id ? resizedGroupNode : node)).concat(imageNode);
    }, { recordHistory: true });
  };

  const updateAssetGroupScrollRowFromClientY = (clientY: number) => {
    if (!rootRef.current || assetGroupMaxScrollRow <= 0) {
      return;
    }
    const rect = rootRef.current.getBoundingClientRect();
    const trackTop = rect.top + 20;
    const trackHeight = Math.max(1, rect.height - 40);
    const ratio = Math.max(0, Math.min(1, (clientY - trackTop) / trackHeight));
    const nextRow = Math.max(0, Math.min(assetGroupMaxScrollRow, Math.round(ratio * assetGroupMaxScrollRow)));
    if (nextRow !== assetGroupScrollRow) {
      updateNodeData(id, { assetGroupScrollRow: nextRow } as Partial<CanvasNodeData>);
    }
  };

  const generateGroupImages = async () => {
    if (emptyImageChildren.length === 0 || isGeneratingGroup) {
      return;
    }

    setIsGeneratingGroup(true);
    const sourceCanvas = getCurrentProject()?.activeCanvasId;
    try {
      const runtimeDiagnostics = await getRuntimeDiagnostics();
      for (const node of emptyImageChildren) {
        if (!sourceCanvas || getCurrentProject()?.activeCanvasId !== sourceCanvas) break;
        const nodeData = node.data as ImageEditNodeData;
        const visiblePrompt = (nodeData.prompt ?? '').replace(/@(?=图\\d+)/g, '').trim();
        const expandedPrompt = expandDramaWorkflowStyleTags(
          expandImagePromptPresetTags(visiblePrompt, imagePromptPresetOverrides),
          globalImageStyle
        );
        const rawPrompt = isRoleGroup ? buildRoleMainImagePrompt(expandedPrompt) : expandedPrompt;
        const prompt = shouldAppendDramaWorkflowStyle(nodeData)
          ? appendDramaWorkflowStyle(rawPrompt, globalImageStyle?.prompt)
          : rawPrompt;
        if (!prompt) {
          updateNodeData(node.id, { generationError: '缺少提示词，无法整组生成。' });
          continue;
        }

        const selectedModel = getImageModel(nodeData.model ?? DEFAULT_IMAGE_MODEL_ID, customApiProviders, providerEnabled);
        if (!selectedModel.providerId) {
          updateNodeData(node.id, { generationError: selectedModel.displayName }, { recordHistory: false });
          continue;
        }
        const providerApiKey = getProviderApiKey(apiKeys, customApiProviders, selectedModel.providerId);
        if (!providerApiKey) {
          updateNodeData(node.id, { generationError: '缺少 API Key，请先在密钥设置里填写该供应商密钥。' });
          continue;
        }

        const extraParams = {
          ...(selectedModel.defaultExtraParams ?? {}),
          ...(nodeData.extraParams ?? {}),
        };
        const graphState = useCanvasStore.getState();
        const referenceImages = graphImageResolver.collectInputImages(node.id, graphState.nodes, graphState.edges);
        const selectedResolution = resolveImageModelResolution(selectedModel, nodeData.size, {
          extraParams,
        });
        const requestResolution = selectedModel.resolveRequest({
          referenceImageCount: referenceImages.length,
          resolution: selectedResolution.value,
        });
        const requestAspectRatio =
          nodeData.requestAspectRatio && nodeData.requestAspectRatio !== AUTO_REQUEST_ASPECT_RATIO
            ? nodeData.requestAspectRatio
            : nodeData.aspectRatio || selectedModel.defaultAspectRatio || '16:9';
        const runtimeExtraParams = buildProviderRuntimeExtraParams({
          providerId: selectedModel.providerId,
          providerApiKey,
          requestModel: requestResolution.requestModel,
          mediaType: 'image',
          extraParams,
        });
        const generationStartedAt = Date.now();

        const submission = beginSubmission(node.id, selectedModel.providerId, {
          generationStartedAt,
          characterCacheKey: null,
          generationDurationMs: selectedModel.expectedDurationMs ?? 60000,
          generationError: null,
        });
        if (!submission) continue;

        try {
          await canvasAiGateway.setApiKey(selectedModel.providerId, providerApiKey);
          const jobId = await canvasAiGateway.submitGenerateImageJob({
            prompt,
            model: requestResolution.requestModel,
            size: selectedResolution.value,
            aspectRatio: requestAspectRatio,
            referenceImages,
            extraParams: runtimeExtraParams,
          });
          const generationDebugContext: GenerationDebugContext = {
            sourceType: 'imageEdit',
            providerId: selectedModel.providerId,
            requestModel: requestResolution.requestModel,
            requestSize: selectedResolution.value,
            requestAspectRatio,
            prompt,
            extraParams: runtimeExtraParams,
            referenceImageCount: referenceImages.length,
            referenceImagePlaceholders: createReferenceImagePlaceholders(referenceImages.length),
            appVersion: runtimeDiagnostics.appVersion,
            osName: runtimeDiagnostics.osName,
            osVersion: runtimeDiagnostics.osVersion,
            osBuild: runtimeDiagnostics.osBuild,
            userAgent: runtimeDiagnostics.userAgent,
          };
          submission.finish({
            generationJobId: jobId,
            generationSourceType: 'imageEdit',
            generationProviderId: selectedModel.providerId,
            generationClientSessionId: CURRENT_RUNTIME_SESSION_ID,
            generationDebugContext,
          });
        } catch (error) {
          submission.finish({
            isGenerating: false,
            generationStartedAt: null,
            generationJobId: null,
            generationError: error instanceof Error ? error.message : String(error),
          });
        }
      }
    } finally {
      setIsGeneratingGroup(false);
    }
  };

  const saveGroupAssetsToLibrary = async () => {
    const category = resolveAssetGroupCategory(data);
    const project = getCurrentProject();
    if (!category || !project || isSavingGroupAssets) {
      return;
    }
    const candidates = imageChildren
      .map((node) => ({ node, nodeData: node.data as ImageEditNodeData }))
      .filter(({ nodeData }) => Boolean(nodeData.imageUrl || nodeData.previewImageUrl));
    if (candidates.length === 0) {
      return;
    }
    setIsSavingGroupAssets(true);
    try {
      const existingAssets = await listCanvasAssets(project.id);
      const existingNames = new Set(
        existingAssets
          .filter((asset) => asset.category === category)
          .map((asset) => normalizeAssetName(asset.name))
      );
      for (const { node, nodeData } of candidates) {
        const name = (nodeData.displayName || node.id).trim();
        const nameKey = normalizeAssetName(name);
        if (!nameKey || existingNames.has(nameKey)) {
          continue;
        }
        await saveCanvasAsset({
          source: nodeData.imageUrl || nodeData.previewImageUrl || '',
          projectId: project.id,
          mediaType: 'image',
          category,
          name,
          sourceNodeId: node.id,
          metadata: category === 'role' ? buildRoleAssetMetadata(node, nodeData) : undefined,
        });
        existingNames.add(nameKey);
      }
    } catch (error) {
      console.error('[GroupNode] save group assets failed', error);
    } finally {
      setIsSavingGroupAssets(false);
    }
  };

  const headerRightSlot: ReactNode = (
    <div className="nodrag flex max-w-full flex-nowrap items-center justify-end gap-1.5 overflow-hidden">
      <span className="rounded-full border border-white/10 bg-white/[0.06] px-2 py-0.5 text-[10px] font-medium text-white/58">
        {imageChildren.length} 张
      </span>
      <button
        type="button"
        className="inline-flex h-6 items-center gap-1 rounded-full border border-white/12 bg-white/[0.07] px-2 text-[10px] font-medium text-white/72 transition-colors hover:border-blue-300/28 hover:bg-blue-300/12 hover:text-blue-100"
        title="全屏预览该组卡片"
        onMouseDown={(event) => event.stopPropagation()}
        onClick={(event) => {
          event.stopPropagation();
          setIsFullscreenPreviewOpen(true);
        }}
      >
        <Maximize2 className="h-3 w-3" />
        预览
      </button>
      <button
        type="button"
        className="inline-flex h-6 items-center gap-1 rounded-full border border-white/16 bg-white/[0.07] px-2 text-[10px] font-medium text-white/78 transition-colors hover:border-white/28 hover:bg-white/[0.12] hover:text-white"
        title="在该组末尾新增一个图片卡片"
        onMouseDown={(event) => event.stopPropagation()}
        onClick={(event) => {
          event.stopPropagation();
          addImageCardToGroup();
        }}
      >
        <Plus className="h-3 w-3" />
        新增
      </button>
      {isAssetGroup ? (
        <button
          type="button"
          disabled={isSavingGroupAssets}
          className="inline-flex h-6 items-center gap-1 rounded-full border border-emerald-300/20 bg-emerald-300/10 px-2 text-[10px] font-medium text-emerald-100 transition-colors hover:bg-emerald-300/16 disabled:cursor-wait disabled:opacity-50"
          title="将本组已有图片一键保存到当前项目资产库，同名自动跳过"
          onMouseDown={(event) => event.stopPropagation()}
          onClick={(event) => {
            event.stopPropagation();
            void saveGroupAssetsToLibrary();
          }}
        >
          {isSavingGroupAssets ? <Loader2 className="h-3 w-3 animate-spin" /> : <Save className="h-3 w-3" />}
          入库
        </button>
      ) : null}
      <button
        ref={groupParamsButtonRef}
        type="button"
        className={`inline-flex h-6 items-center gap-1 rounded-full border px-2 text-[10px] font-medium transition-colors ${isGroupParamsOpen
          ? 'border-amber-300/38 bg-amber-300/16 text-amber-100'
          : 'border-white/12 bg-white/[0.07] text-white/72 hover:border-amber-300/28 hover:bg-amber-300/12 hover:text-amber-100'
        }`}
        title="调整该组所有图片的模型、比例、尺寸"
        onMouseDown={(event) => event.stopPropagation()}
        onClick={(event) => {
          event.stopPropagation();
          setIsGroupParamsOpen((value) => {
            const nextValue = !value;
            if (!nextValue) {
              setIsGroupExtraParamsOpen(false);
            }
            return nextValue;
          });
        }}
      >
        <SlidersHorizontal className="h-3 w-3" />
        整组调参
      </button>
      <button
        type="button"
        disabled={emptyImageChildren.length === 0 || isGeneratingGroup}
        className="inline-flex h-6 shrink-0 items-center gap-1 rounded-full border border-cyan-300/24 bg-cyan-300/10 px-2 text-[10px] font-medium text-cyan-100 transition-colors hover:bg-cyan-300/16 disabled:cursor-not-allowed disabled:opacity-45"
        title="只生成空卡片，已有图片自动跳过"
        onMouseDown={(event) => event.stopPropagation()}
        onClick={(event) => {
          event.stopPropagation();
          void generateGroupImages();
        }}
      >
        {isGeneratingGroup ? <Loader2 className="h-3 w-3 animate-spin" /> : <Sparkles className="h-3 w-3" />}
        整组生成
      </button>
    </div>
  );
  const groupParamsPanel: ReactNode = (
    <div
      className="nodrag flex items-center gap-2"
      onMouseDown={(event) => event.stopPropagation()}
      onClick={(event) => event.stopPropagation()}
    >
      <ModelParamsControls
        imageModels={imageModels}
        selectedModel={groupParamsControlModel}
        extraParams={groupImageSettings.extraParams}
        onExtraParamChange={applyGroupExtraParam}
        resolutionOptions={groupSizeOptions}
        selectedResolution={selectedGroupResolution}
        selectedAspectRatio={selectedGroupAspectRatio}
        aspectRatioOptions={groupAspectRatioOptions}
        onModelChange={(modelId) => {
          setLastSelectedModelId('image', modelId);
          applyGroupImageSettings({ model: modelId });
        }}
        onResolutionChange={(resolution) => {
          applyGroupImageSettings({ size: resolution as ImageSize });
          setGlobalMediaOutputDefaults({ imageResolution: resolution });
        }}
        onAspectRatioChange={(aspectRatio) => {
          applyGroupImageSettings({ requestAspectRatio: aspectRatio });
          if (aspectRatio !== AUTO_REQUEST_ASPECT_RATIO) setGlobalMediaOutputDefaults({ imageAspectRatio: aspectRatio });
        }}
        triggerSize="sm"
        showProviderName={false}
        chipClassName="!min-h-9 !h-9 !rounded-md !px-2 !text-[13px] !leading-tight !gap-1 border border-white/10 bg-[#101116] text-white hover:border-white/22"
        modelChipClassName="!min-w-[240px] !max-w-[360px] !justify-start"
        paramsChipClassName="!min-w-[150px] !justify-start"
        modelPanelAlign="start"
        paramsPanelAlign="start"
        panelPlacement="above"
      />
      {groupPanelExtraParamSchema.length > 0 ? (
        <div className="relative">
          <button
            type="button"
            className={`inline-flex h-8 items-center gap-1 rounded-md border px-2 text-[11px] font-semibold transition-colors ${
              isGroupExtraParamsOpen
                ? 'border-amber-300/38 bg-amber-300/16 text-amber-100'
                : 'border-white/10 bg-[#101116] text-white/78 hover:border-white/22 hover:text-white'
            }`}
            onClick={(event) => {
              event.stopPropagation();
              setIsGroupExtraParamsOpen((value) => !value);
            }}
          >
            {selectedGroupVersionLabel}
          </button>
          {isGroupExtraParamsOpen ? (
            <div
              data-canvas-editor-popover="true"
              className="absolute left-0 bottom-full z-[100001] mb-2 w-[260px] rounded-xl border border-white/10 bg-[#0b0d12] p-3 shadow-[0_18px_54px_rgba(0,0,0,0.72)]"
              onMouseDown={(event) => event.stopPropagation()}
              onClick={(event) => event.stopPropagation()}
            >
              <div className="mb-2 text-[10px] font-semibold text-white/45">版本</div>
              <div className="max-h-[320px] space-y-3 overflow-y-auto pr-1">
                {groupPanelExtraParamSchema.map((definition) => {
                  const resolvedValue = resolveGroupExtraParamValue(
                    definition,
                    groupImageSettings.extraParams,
                    selectedGroupModel.defaultExtraParams
                  );

                  return (
                    <div key={definition.key} className="space-y-1.5">
                      <div className="text-[11px] font-medium text-white/78">{definition.label}</div>
                      {definition.description ? (
                        <div className="text-[10px] leading-4 text-white/42">{definition.description}</div>
                      ) : null}
                      {definition.type === 'enum' && definition.options ? (
                        <div className="grid grid-cols-2 gap-1">
                          {definition.options.map((option) => {
                            const active = String(resolvedValue ?? '') === option.value;
                            return (
                              <button
                                key={option.value}
                                type="button"
                                className={`h-8 rounded-lg px-2 text-[10px] font-semibold transition-colors ${
                                  active
                                    ? 'bg-white/14 text-white'
                                    : 'bg-white/[0.04] text-white/55 hover:bg-white/[0.08] hover:text-white/86'
                                }`}
                                onClick={() => applyGroupExtraParam(definition.key, option.value)}
                              >
                                {option.label}
                              </button>
                            );
                          })}
                        </div>
                      ) : null}
                      {definition.type === 'boolean' ? (
                        <label className="flex h-8 cursor-pointer items-center gap-2 rounded-lg bg-white/[0.04] px-2 text-[11px] text-white/72">
                          <UiCheckbox
                            checked={Boolean(resolvedValue)}
                            onCheckedChange={(checked) => applyGroupExtraParam(definition.key, checked)}
                          />
                          <span>{definition.label}</span>
                        </label>
                      ) : null}
                      {definition.type === 'number' ? (
                        <UiInput
                          type="number"
                          min={definition.min}
                          max={definition.max}
                          step={definition.step}
                          value={typeof resolvedValue === 'number' ? String(resolvedValue) : ''}
                          onChange={(event) => applyGroupExtraParam(definition.key, Number(event.target.value))}
                          className="h-8 rounded-lg border-white/10 bg-white/[0.06] text-xs"
                        />
                      ) : null}
                      {definition.type === 'string' ? (
                        <UiInput
                          value={typeof resolvedValue === 'string' ? resolvedValue : ''}
                          onChange={(event) => applyGroupExtraParam(definition.key, event.target.value)}
                          className="h-8 rounded-lg border-white/10 bg-white/[0.06] text-xs"
                        />
                      ) : null}
                    </div>
                  );
                })}
              </div>
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );

  return (
    <div
      ref={rootRef}
      className={`group relative h-full w-full rounded-2xl border border-dashed bg-white/[0.025] shadow-[0_10px_30px_rgba(0,0,0,0.18)] backdrop-blur-sm ${
        isAssetGroup ? 'overflow-visible' : 'overflow-visible'
      } ${selected
        ? 'border-white/35 shadow-[0_0_0_1px_rgba(255,255,255,0.12),0_14px_42px_rgba(0,0,0,0.35)]'
        : 'border-white/14 hover:border-white/24'
        }`}
      style={{
        background:
          'linear-gradient(135deg, rgba(var(--accent-rgb),0.055), rgba(255,255,255,0.018))',
      }}
      onWheelCapture={(event) => {
        if (!isAssetGroup || assetGroupMaxScrollRow <= 0) {
          return;
        }
        const targetElement = event.target instanceof HTMLElement ? event.target : null;
        if (targetElement?.closest('input, textarea, select, [contenteditable="true"], [data-canvas-editor-popover="true"]')) {
          return;
        }
        if (targetElement?.closest('[data-asset-group-scrollbar="true"]')) {
          return;
        }
        event.stopPropagation();
        event.preventDefault();
        const delta = event.deltaY > 0 ? 1 : -1;
        const nextRow = Math.max(0, Math.min(assetGroupMaxScrollRow, assetGroupScrollRow + delta));
        if (nextRow !== assetGroupScrollRow) {
          updateNodeData(id, { assetGroupScrollRow: nextRow } as Partial<CanvasNodeData>);
        }
      }}
    >
      <div className="pointer-events-none absolute inset-2 rounded-xl border border-white/[0.035]" />
      {isAssetGroup && assetGroupMaxScrollRow > 0 ? (
        <div
          data-asset-group-scrollbar="true"
          className="nodrag absolute bottom-5 right-1 top-5 z-30 flex w-[7px] cursor-pointer justify-center rounded-full"
          onWheelCapture={(event) => {
            event.stopPropagation();
            event.preventDefault();
            const delta = event.deltaY > 0 ? 1 : -1;
            const nextRow = Math.max(0, Math.min(assetGroupMaxScrollRow, assetGroupScrollRow + delta));
            if (nextRow !== assetGroupScrollRow) {
              updateNodeData(id, { assetGroupScrollRow: nextRow } as Partial<CanvasNodeData>);
            }
          }}
          onMouseDown={(event) => {
            event.stopPropagation();
            event.preventDefault();
            updateAssetGroupScrollRowFromClientY(event.clientY);
            const handleMouseMove = (moveEvent: MouseEvent) => {
              moveEvent.preventDefault();
              updateAssetGroupScrollRowFromClientY(moveEvent.clientY);
            };
            const handleMouseUp = () => {
              window.removeEventListener('mousemove', handleMouseMove);
              window.removeEventListener('mouseup', handleMouseUp);
            };
            window.addEventListener('mousemove', handleMouseMove);
            window.addEventListener('mouseup', handleMouseUp);
          }}
        >
          <div className="relative h-full w-[7px] rounded-full bg-transparent">
          <div
            className="absolute left-0 right-0 rounded-full bg-slate-400/50 transition-colors hover:bg-slate-400/70"
            style={{
              height: `${Math.max(18, 100 / (assetGroupMaxScrollRow + 1))}%`,
              top: `${(assetGroupScrollRow / assetGroupMaxScrollRow) * (100 - Math.max(18, 100 / (assetGroupMaxScrollRow + 1)))}%`,
            }}
          />
          </div>
        </div>
      ) : null}
      <NodeHeader
        className={isAssetGroup ? ASSET_GROUP_HEADER_CLASS : NODE_HEADER_FLOATING_POSITION_CLASS}
        icon={<LayoutGrid className="h-4 w-4" />}
        titleText={resolvedTitle}
        headerAdjust={isAssetGroup ? { y: 6 } : undefined}
        editable
        onTitleChange={(nextTitle) => updateNodeData(id, {
          displayName: nextTitle,
          label: nextTitle,
        })}
      />
      <div className="nodrag pointer-events-none absolute -top-6 left-1 right-12 z-[60] flex justify-end overflow-visible">
        <div className="pointer-events-auto max-w-full overflow-hidden">
          {headerRightSlot}
        </div>
      </div>
      {isGroupParamsOpen ? (
        <div
          ref={groupParamsPanelRef}
          data-group-params-panel="true"
          className={`nodrag absolute right-8 z-[100000] ${isAssetGroup ? 'bottom-full mb-9' : 'bottom-full mb-12'}`}
          onPointerDown={(event) => event.stopPropagation()}
          onMouseDown={(event) => event.stopPropagation()}
          onClick={(event) => event.stopPropagation()}
        >
          {groupParamsPanel}
        </div>
      ) : null}
      {isFullscreenPreviewOpen && typeof document !== 'undefined' ? createPortal(
        <div
          className="nodrag fixed inset-0 z-[9999] flex items-center justify-center bg-black/70 p-6 backdrop-blur-sm"
          onMouseDown={(event) => event.stopPropagation()}
          onClick={(event) => {
            if (event.target === event.currentTarget) {
              setIsFullscreenPreviewOpen(false);
            }
          }}
        >
          <div className="flex h-[min(86vh,760px)] w-[min(1080px,calc(100vw-40px))] flex-col overflow-hidden rounded-2xl border border-white/12 bg-[#111217] shadow-2xl">
            <div className="flex h-12 shrink-0 items-center justify-between border-b border-white/10 px-4">
              <div className="flex items-center gap-2 text-sm font-semibold text-white/88">
                <LayoutGrid className="h-4 w-4 text-white/55" />
                {resolvedTitle}
                <span className="rounded-full border border-white/10 bg-white/[0.06] px-2 py-0.5 text-[10px] text-white/55">
                  {imageChildren.length} 张
                </span>
              </div>
              <button
                type="button"
                className="flex h-8 w-8 items-center justify-center rounded-lg text-white/55 transition-colors hover:bg-white/10 hover:text-white"
                onClick={() => setIsFullscreenPreviewOpen(false)}
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="ui-scrollbar min-h-0 flex-1 overflow-y-auto p-4 pr-5 [scrollbar-gutter:stable]">
              <div
                className="grid content-start gap-4"
                style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(168px, 1fr))' }}
              >
                {Array.from({ length: Math.max(GROUP_MAX_VISIBLE_CARDS, imageChildren.length) }).map((_, index) => {
                  const node = imageChildren[index];
                  const nodeData = node?.data as ImageEditNodeData | undefined;
                  const imageUrl = nodeData?.imageUrl ?? null;
                  const previewImageUrl = nodeData?.previewImageUrl ?? null;
                  const displayImageUrl = resolvePreviewFirstImageDisplayUrl(imageUrl, previewImageUrl);
                  const viewerImageUrl = resolveOriginalFirstImageDisplayUrl(imageUrl, previewImageUrl);
                  const displayTitle = nodeData && typeof nodeData.displayName === 'string' && nodeData.displayName.trim()
                    ? nodeData.displayName
                    : node ? `${resolvedTitle}${index + 1}` : `空位${index + 1}`;
                  return (
                    <div
                      key={node?.id ?? `empty-${index}`}
                      className="break-inside-avoid overflow-hidden rounded-2xl border border-white/10 bg-white/[0.045] shadow-[0_12px_32px_rgba(0,0,0,0.28)]"
                    >
                      <div className="relative aspect-[4/3] bg-black/24">
                        {displayImageUrl ? (
                          <CanvasNodeImage
                            src={displayImageUrl}
                            viewerSourceUrl={viewerImageUrl}
                            alt={displayTitle}
                            className="block h-full w-full object-contain"
                            draggable={false}
                          />
                        ) : (
                          <div className="flex h-full w-full flex-col items-center justify-center gap-2 text-white/42">
                            <ImageIcon className="h-8 w-8" />
                            <span className="text-[12px]">{node ? '暂无图片' : '空位'}</span>
                          </div>
                        )}
                      </div>
                      <div className="flex items-center gap-2 border-t border-white/8 px-3 py-2">
                        <span className="min-w-0 flex-1 truncate text-[12px] font-medium text-white/82" title={displayTitle}>
                          {displayTitle}
                        </span>
                        <span className="shrink-0 rounded-full border border-white/10 bg-white/[0.06] px-1.5 py-0.5 text-[10px] leading-none text-white/45">
                          {index + 1}
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        </div>,
        document.body
      ) : null}
      <NodeResizeHandle minWidth={220} minHeight={140} maxWidth={2200} maxHeight={1600} />
    </div>
  );
});

GroupNode.displayName = 'GroupNode';












