import { memo, useEffect, useMemo, useRef, useState } from 'react';
import { Handle, Position, type NodeProps } from '@xyflow/react';
import { Boxes, ImagePlus, MapPinned, Package, Sparkles, UserRound, type LucideIcon } from 'lucide-react';

import {
  CANVAS_NODE_TYPES,
  IMAGE_ASPECT_RATIOS,
  IMAGE_SIZES,
  type ImageSize,
  type SubjectAssetItem,
  type SubjectAssetType,
  type SubjectExtractNodeData,
} from '@/features/canvas/domain/canvasNodes';
import { resolveNodeDisplayName } from '@/features/canvas/domain/nodeDisplay';
import { collectUpstreamPayload } from '@/features/canvas/workflow/workflowData';
import { resolveGeneratedGridPosition } from '@/features/canvas/application/generatedNodeLayout';
import { resolveMediaCardDisplaySize } from '@/features/canvas/application/imageNodeSizing';
import { NodeHeader, NODE_HEADER_FLOATING_POSITION_CLASS } from '@/features/canvas/ui/NodeHeader';
import { NodeResizeHandle } from '@/features/canvas/ui/NodeResizeHandle';
import { NodeStatusBadge } from '@/features/canvas/ui/NodeStatusBadge';
import { ImageQualitySettings } from '../ui/ImageQualityControl';
import { normalizeImageQuality } from '../models/imageQuality';
import { UiButton } from '@/components/ui';
import { useCanvasStore } from '@/stores/canvasStore';
import { getProviderApiKey, useSettingsStore } from '@/stores/settingsStore';
import {
  buildScriptAssetsPrompt,
  parseSubjectAssetsFromAiText,
  resolveScriptTextFromPayload,
} from './scriptNodeUtils';
import { NodeTextModelSelect } from '@/features/canvas/ui/NodeTextModelSelect';
import {
  DEFAULT_IMAGE_MODEL_ID,
  DEFAULT_TEXT_MODEL_ID,
  buildProviderRuntimeExtraParams,
  getImageModel,
  getTextModel,
  listImageModels,
  resolveImageModelResolutions,
} from '@/features/canvas/models';
import { canvasAiGateway } from '@/features/canvas/application/canvasServices';
import {
  DRAMA_WORKFLOW_STYLE_SCOPE,
  isDramaWorkflowStyleEnabled,
  prependDramaWorkflowStyle,
} from '@/features/canvas/application/workflowStyle';

type SubjectExtractNodeProps = NodeProps & {
  id: string;
  data: SubjectExtractNodeData;
  selected?: boolean;
};

const MIN_WIDTH = 390;
const MIN_HEIGHT = 320;
const DEFAULT_WIDTH = 520;
const DEFAULT_HEIGHT = 430;
const GENERATED_IMAGE_NODE_WIDTH = 384;

interface AssetGroupImageSettings {
  model: string;
  extraParams?: Record<string, unknown>;
  requestAspectRatio: string;
  size: ImageSize;
}

const TYPE_LABEL: Record<SubjectAssetType, string> = {
  role: '角色',
  scene: '场景',
  tool: '道具',
  creature: '生物',
};

const TYPE_STYLE: Record<SubjectAssetType, {
  icon: LucideIcon;
  tone: string;
  preview: string;
}> = {
  role: {
    icon: UserRound,
    tone: 'text-cyan-100 border-cyan-300/18 bg-cyan-300/[0.075]',
    preview: 'border-cyan-300/16 bg-cyan-300/10 text-cyan-100',
  },
  scene: {
    icon: MapPinned,
    tone: 'text-emerald-100 border-emerald-300/18 bg-emerald-300/[0.075]',
    preview: 'border-emerald-300/16 bg-emerald-300/10 text-emerald-100',
  },
  creature: { icon: Package, tone: 'text-violet-100 border-violet-300/18 bg-violet-300/[0.075]', preview: 'border-violet-300/16 bg-violet-300/10 text-violet-100' },
  tool: {
    icon: Package,
    tone: 'text-amber-100 border-amber-300/18 bg-amber-300/[0.075]',
    preview: 'border-amber-300/16 bg-amber-300/10 text-amber-100',
  },
};

function getDefaultAssetGroupSettings(type: SubjectAssetType): AssetGroupImageSettings {
  return {
    model: DEFAULT_IMAGE_MODEL_ID,
    requestAspectRatio: type === 'tool' ? '4:3' : '16:9',
    size: type === 'tool' ? '1K' : '2K',
  };
}

export const SubjectExtractNode = memo(({ id, data, selected, width, height }: SubjectExtractNodeProps) => {
  const rootRef = useRef<HTMLDivElement>(null);
  const [isEditorOpen, setIsEditorOpen] = useState(false);
  const [editingGroupType, setEditingGroupType] = useState<SubjectAssetType | null>(null);
  const updateNodeData = useCanvasStore((state) => state.updateNodeData);
  const setSelectedNode = useCanvasStore((state) => state.setSelectedNode);
  const addNode = useCanvasStore((state) => state.addNode);
  const addEdge = useCanvasStore((state) => state.addEdge);
  const findNodePosition = useCanvasStore((state) => state.findNodePosition);
  const nodes = useCanvasStore((state) => state.nodes);
  const edges = useCanvasStore((state) => state.edges);
  const customProviders = useSettingsStore((state) => state.customApiProviders);
  const providerEnabled = useSettingsStore((state) => state.providerEnabled);
  const apiKeys = useSettingsStore((state) => state.apiKeys);
  const aiWorkflowRules = useSettingsStore((state) => state.aiWorkflowRules);
  const lastSelectedModelIds = useSettingsStore((state) => state.lastSelectedModelIds);
  const setLastSelectedModelId = useSettingsStore((state) => state.setLastSelectedModelId);
  const globalImageStyle = useSettingsStore((state) => state.globalImageStyle);
  const agentImageModelId = typeof data.agentImageModelId === 'string' && data.agentImageModelId.trim()
    ? data.agentImageModelId.trim()
    : '';
  const imageModels = useMemo(
    () => listImageModels(customProviders, providerEnabled),
    [customProviders, providerEnabled]
  );
  const title = useMemo(() => resolveNodeDisplayName(CANVAS_NODE_TYPES.subjectExtract, data), [data]);
  const upstreamPayload = useMemo(
    () => collectUpstreamPayload(id, nodes, edges),
    [edges, id, nodes]
  );
  const upstreamText = useMemo(
    () => resolveScriptTextFromPayload(upstreamPayload.texts),
    [upstreamPayload.texts]
  );
  const activeScriptText = data.scriptText?.trim() || upstreamText;

  const getGroupSettings = (type: SubjectAssetType): AssetGroupImageSettings => ({
    ...getDefaultAssetGroupSettings(type),
    model: agentImageModelId || lastSelectedModelIds.image || DEFAULT_IMAGE_MODEL_ID,
    ...(data.assetGroupSettings?.[type] ?? {}),
  });

  const updateGroupSettings = (type: SubjectAssetType, patch: Partial<AssetGroupImageSettings>) => {
    updateNodeData(id, {
      assetGroupSettings: {
        ...(data.assetGroupSettings ?? {}),
        [type]: {
          ...getGroupSettings(type),
          ...patch,
        },
      },
    });
  };

  const grouped = useMemo<Record<SubjectAssetType, SubjectAssetItem[]>>(() => ({
    role: data.assetsList.filter((asset) => asset.type === 'role'),
    scene: data.assetsList.filter((asset) => asset.type === 'scene'),
    // 历史数据里的生物也显示在道具分组
    tool: data.assetsList.filter((asset) => asset.type === 'tool' || asset.type === 'creature'),
    creature: [],
  }), [data.assetsList]);

  useEffect(() => {
    const handleOutside = (event: MouseEvent) => {
      const target = event.target as HTMLElement | null;
      if (rootRef.current?.contains(target as globalThis.Node)) {
        return;
      }
      if (target?.closest('[data-canvas-editor-popover="true"]')) {
        return;
      }
      setIsEditorOpen(false);
    };

    document.addEventListener('mousedown', handleOutside, true);
    return () => document.removeEventListener('mousedown', handleOutside, true);
  }, []);

  const runExtract = async () => {
    const scriptText = activeScriptText.trim();
    if (!scriptText) {
      updateNodeData(id, { extractError: '请先连接剧本分段节点，或输入可供提取的剧本文本。' });
      return;
    }

    const model = getTextModel(data.model || DEFAULT_TEXT_MODEL_ID, customProviders, providerEnabled);
    const providerApiKey = getProviderApiKey(apiKeys, customProviders, model.providerId);
    if (!providerApiKey) {
      updateNodeData(id, { extractError: '缺少 API Key，请先在密钥设置里填写该供应商密钥。' });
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
      scriptText,
      roleRule: aiWorkflowRules.roleExtract,
      sceneRule: aiWorkflowRules.sceneExtract,
      propRule: aiWorkflowRules.propExtract,
    });

    updateNodeData(id, { isExtracting: true, extractError: null, scriptText });
    try {
      await canvasAiGateway.setApiKey(model.providerId, providerApiKey);
      const resultText = await canvasAiGateway.generateImage({
        prompt,
        model: request.requestModel,
        size: '1K',
        aspectRatio: '1:1',
        extraParams,
      });
      const assetsList = parseSubjectAssetsFromAiText(resultText);
      if (assetsList.length === 0) {
        throw new Error('模型没有返回可用资产表。');
      }
      updateNodeData(id, {
        isExtracting: false,
        assetsList,
        content: JSON.stringify(assetsList, null, 2),
      });
    } catch (error) {
      updateNodeData(id, {
        isExtracting: false,
        extractError: error instanceof Error ? error.message : '主体提取失败',
      });
    }
  };

  const createRolesFromStructuredScript = () => {
    const structuredScript = upstreamPayload.scripts[0];
    const roleAssets = buildRoleAssetsFromStructuredScript(structuredScript);
    if (roleAssets.length === 0) {
      updateNodeData(id, {
        extractError: '上游剧本没有可用结构化角色。请先运行小说剧本节点生成分镜 JSON。',
      });
      return;
    }
    const nextAssets = [
      ...roleAssets,
      ...data.assetsList.filter((asset) => asset.type !== 'role'),
    ];
    updateNodeData(id, {
      assetsList: nextAssets,
      content: JSON.stringify(nextAssets, null, 2),
      extractError: null,
      isExtracting: false,
      scriptText: activeScriptText,
    });
  };

  const createImageNodes = (type: SubjectAssetType) => {
    const assets = grouped[type];
    if (assets.length === 0) {
      return;
    }
    const settings = getGroupSettings(type);
    const nodeSize = resolveMediaCardDisplaySize(settings.requestAspectRatio, {
      width: GENERATED_IMAGE_NODE_WIDTH,
      minWidth: 320,
      minHeight: 168,
    });
    const nodeWidth = nodeSize.width;
    const nodeHeight = nodeSize.height;
    const basePosition = findNodePosition(id, nodeWidth, nodeHeight);
    assets.forEach((asset, index) => {
      const position = resolveGeneratedGridPosition({
        basePosition,
        index,
        nodeWidth,
        nodeHeight,
      });
      const workflowStyleScope = isDramaWorkflowStyleEnabled(data) ? DRAMA_WORKFLOW_STYLE_SCOPE : undefined;
      const targetId = addNode(CANVAS_NODE_TYPES.imageEdit, position, {
        displayName: `${asset.name} · ${TYPE_LABEL[type]}生成`,
        imageCardType: 'roleImage',
        model: settings.model,
        extraParams: settings.extraParams,
        prompt: workflowStyleScope
          ? prependDramaWorkflowStyle(buildAssetPrompt(asset), globalImageStyle)
          : buildAssetPrompt(asset),
        ...(workflowStyleScope ? { workflowStyleScope, workflowStyleInlinePrompt: true } : {}),
        requestAspectRatio: settings.requestAspectRatio,
        aspectRatio: settings.requestAspectRatio,
        size: settings.size,
        roleImageVariants: asset.variants ?? [],
        activeRoleImageVariantId: null,
      });
      addEdge(id, targetId);
    });
  };

  return (
    <div
      ref={rootRef}
      className={`group relative overflow-visible rounded-xl border bg-transparent p-0 transition-colors duration-150 ${
        selected ? 'border-accent shadow-[0_0_0_1px_rgba(59,130,246,0.32)]' : 'border-[rgba(255,255,255,0.22)] hover:border-[rgba(255,255,255,0.34)]'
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
        icon={<Boxes className="h-4 w-4" />}
        titleText={title}
        rightSlot={
          <div className="flex items-center gap-1">
            <span className="rounded-full border border-red-400/30 bg-red-400/10 px-2 py-0.5 text-[10px] text-red-200">主体提取</span>
            <NodeStatusBadge data={data as unknown as Record<string, unknown>} preferredKind="text" />
          </div>
        }
        editable
        onTitleChange={(displayName) => updateNodeData(id, { displayName })}
      />

      <div
        className="relative flex h-full w-full cursor-pointer flex-col gap-2 rounded-xl border border-white/10 bg-[#16161a]/88 p-2.5 transition-colors hover:border-accent/70"
        onClick={(event) => {
          event.stopPropagation();
          setSelectedNode(id);
          setIsEditorOpen((value) => !value);
        }}
      >
        <div className="flex shrink-0 items-center gap-2">
          <span className="rounded-lg border border-red-400/25 bg-red-400/10 px-2 py-1 text-[10px] font-medium text-red-200">
            角色 / 场景 / 道具
          </span>
          <span className="min-w-0 truncate text-[10px] text-white/42">点击卡片打开生成与模型设置。</span>
        </div>

        <div className="ui-scrollbar nowheel min-h-0 flex-1 overflow-y-auto rounded-lg border border-white/10 bg-white/[0.04] p-2">
          {data.extractError ? (
            <div className="text-xs leading-5 text-red-300">{data.extractError}</div>
          ) : data.assetsList.length === 0 ? (
            <div className="flex h-full items-center justify-center px-4 text-center text-xs leading-5 text-text-muted">
              点击「生成资产表」后会得到资产列表：角色、场景、道具。每一项会显示预览小图、名称和简单介绍。
            </div>
          ) : (
            <div className="space-y-3">
              {(['role', 'scene', 'tool'] as SubjectAssetType[]).map((type) => (
                <AssetGroup key={type} label={TYPE_LABEL[type]} assets={grouped[type]} />
              ))}
            </div>
          )}
        </div>
      </div>

      {isEditorOpen && (
        <div className="nodrag absolute left-1/2 top-full z-40 mt-2 flex min-h-[162px] w-[min(420px,calc(100vw-48px))] -translate-x-1/2 shrink-0 flex-col gap-2 rounded-xl border border-[rgba(255,255,255,0.1)] bg-[#14151a]/95 p-2 shadow-2xl backdrop-blur-xl">
          <div className="flex shrink-0 flex-wrap items-center gap-1">
            <NodeTextModelSelect
              value={data.model}
              label="主体"
              onChange={(model) => updateNodeData(id, { model, extractError: null })}
            />
            <div className="ml-auto" />
            <UiButton
              type="button"
              size="sm"
              className="nodrag !h-6 !rounded-md !px-1.5 !text-[10px] gap-1 border border-cyan-300/25 bg-cyan-400/10 text-cyan-100 hover:bg-cyan-400/20"
              onClick={(event) => {
                event.stopPropagation();
                createRolesFromStructuredScript();
              }}
            >
              <UserRound className="h-3.5 w-3.5" />
              从剧本角色生成
            </UiButton>
            <UiButton
              type="button"
              size="sm"
              variant="primary"
              disabled={data.isExtracting}
              className="nodrag !h-6 !rounded-md !px-1.5 !text-[10px] gap-1"
              onClick={(event) => {
                event.stopPropagation();
                void runExtract();
              }}
            >
              <Sparkles className="h-3.5 w-3.5" />
              {data.isExtracting ? '提取中...' : '提取主体'}
            </UiButton>
          </div>

          <div className="grid shrink-0 grid-cols-1 gap-1.5">
            {(['role', 'scene', 'tool'] as SubjectAssetType[]).map((type) => {
              const settings = getGroupSettings(type);
              const selectedModel = getImageModel(settings.model, customProviders, providerEnabled);
              const resolutionOptions = resolveImageModelResolutions(selectedModel, selectedModel.defaultExtraParams);
              const aspectRatioOptions = selectedModel.aspectRatios.length > 0
                ? selectedModel.aspectRatios
                : IMAGE_ASPECT_RATIOS.map((value) => ({ value, label: value }));
              const sizeOptions = resolutionOptions.length > 0
                ? resolutionOptions
                : IMAGE_SIZES.map((value) => ({ value, label: value }));
              return (
                <div key={type} className="rounded-lg border border-white/8 bg-white/[0.025] p-1.5">
                  <div className="flex items-center gap-1.5">
                    <UiButton
                      type="button"
                      size="sm"
                      className="nodrag min-w-0 flex-1 gap-1 border border-red-400/30 bg-red-500/10 px-1 text-[10px] text-red-100 hover:bg-red-500/20"
                      disabled={grouped[type].length === 0}
                      onClick={(event) => {
                        event.stopPropagation();
                        createImageNodes(type);
                      }}
                    >
                      <ImagePlus className="h-3 w-3" />
                      新增{TYPE_LABEL[type]}({grouped[type].length})
                    </UiButton>
                    <button
                      type="button"
                      className={`nodrag rounded-md border px-2 py-1 text-[10px] font-semibold transition-colors ${
                        editingGroupType === type
                          ? 'border-accent/45 bg-accent/14 text-accent'
                          : 'border-white/10 bg-white/[0.04] text-white/55 hover:bg-white/[0.08] hover:text-white/82'
                      }`}
                      onClick={(event) => {
                        event.stopPropagation();
                        setEditingGroupType((current) => current === type ? null : type);
                      }}
                    >
                      调参
                    </button>
                  </div>
                  {editingGroupType === type && (
                    <div className="mt-2 grid grid-cols-3 gap-1.5">
                      <label className="text-[10px] text-white/45">
                        模型
                        <select
                          value={settings.model}
                          onChange={(event) => {
                            setLastSelectedModelId('image', event.target.value);
                            updateGroupSettings(type, {
                              model: event.target.value,
                              extraParams: {},
                            });
                          }}
                          className="mt-1 h-7 w-full rounded-md border border-white/10 bg-[#101116] px-1.5 text-[10px] text-white outline-none [color-scheme:dark]"
                        >
                          {imageModels.map((model) => (
                            <option key={model.id} value={model.id}>
                              {model.displayName}
                            </option>
                          ))}
                        </select>
                      </label>
                      <label className="text-[10px] text-white/45">
                        比例
                        <select
                          value={settings.requestAspectRatio}
                          onChange={(event) => updateGroupSettings(type, {
                            requestAspectRatio: event.target.value,
                          })}
                          className="mt-1 h-7 w-full rounded-md border border-white/10 bg-[#101116] px-1.5 text-[10px] text-white outline-none [color-scheme:dark]"
                        >
                          {aspectRatioOptions.map((option) => (
                            <option key={option.value} value={option.value}>
                              {option.label}
                            </option>
                          ))}
                        </select>
                      </label>
                      <label className="text-[10px] text-white/45">
                        尺寸
                        <select
                          value={settings.size}
                          onChange={(event) => updateGroupSettings(type, {
                            size: event.target.value as ImageSize,
                          })}
                          className="mt-1 h-7 w-full rounded-md border border-white/10 bg-[#101116] px-1.5 text-[10px] text-white outline-none [color-scheme:dark]"
                        >
                          {sizeOptions.map((option) => (
                            <option key={option.value} value={option.value}>
                              {option.label}
                            </option>
                          ))}
                        </select>
                      </label>
                      {selectedModel.extraParamsSchema?.some(field => field.key === 'quality') && (
                        <div className="col-span-3">
                          <ImageQualitySettings compact model={selectedModel} params={settings.extraParams}
                            onSelect={(key, value) => updateGroupSettings(type, {
                              extraParams: normalizeImageQuality(selectedModel, { ...settings.extraParams, [key]: value }),
                            })} />
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      <Handle type="target" id="target" position={Position.Left} className="!h-2 !w-2 !border-surface-dark !bg-accent" />
      <Handle type="source" id="source" position={Position.Right} className="!h-2 !w-2 !border-surface-dark !bg-accent" />
      <NodeResizeHandle minWidth={MIN_WIDTH} minHeight={MIN_HEIGHT} maxWidth={1000} maxHeight={1000} />
    </div>
  );
});

function AssetGroup({ label, assets }: { label: string; assets: SubjectAssetItem[] }) {
  if (assets.length === 0) {
    return null;
  }
  return (
    <div>
      <div className="mb-1 text-[11px] font-semibold text-red-200">{label}</div>
      <div className="space-y-2">
        {assets.map((asset) => {
          const style = TYPE_STYLE[asset.type];
          const Icon = style.icon;
          const imageUrl = asset.previewImageUrl || asset.imageUrl;
          return (
          <div key={`${asset.type}-${asset.name}`} className="flex gap-2 rounded-lg border border-white/8 bg-black/18 p-2 text-xs leading-5">
            <div className={`flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-lg border ${style.preview}`}>
              {imageUrl ? (
                <img src={imageUrl} alt={asset.name} className="h-full w-full object-cover" draggable={false} />
              ) : (
                <Icon className="h-5 w-5" />
              )}
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5">
                <span className={`rounded-md border px-1.5 py-0.5 text-[9px] ${style.tone}`}>{label}</span>
                <div className="truncate font-semibold text-text-dark">{asset.name}</div>
              </div>
              <div className="mt-0.5 line-clamp-2 text-text-muted">{asset.desc}</div>
              {asset.type === 'role' && asset.variants?.length ? (
                <div className="mt-1 flex flex-wrap gap-1">
                  {asset.variants.slice(0, 4).map((variant) => (
                    <span
                      key={variant.id}
                      className="rounded-full border border-blue-300/25 bg-blue-400/10 px-1.5 py-0.5 text-[9px] text-blue-200"
                    >
                      {variant.title}
                    </span>
                  ))}
                </div>
              ) : null}
            </div>
          </div>
          );
        })}
      </div>
    </div>
  );
}

function buildAssetPrompt(asset: SubjectAssetItem): string {
  return `${asset.prompt}, ${asset.desc}, cinematic short drama style, high detail, consistent asset design`;
}

function buildRoleAssetsFromStructuredScript(
  structuredScript: ReturnType<typeof collectUpstreamPayload>['scripts'][number] | undefined
): SubjectAssetItem[] {
  const characters = structuredScript?.characters ?? [];
  return characters
    .map((character, index): SubjectAssetItem | null => {
      const name = character.name?.trim() || `角色${index + 1}`;
      const description = character.description?.trim() || '短剧角色，外貌和气质需要在后续画面中保持一致。';
      if (!name.trim()) return null;
      const voice = character.voice?.trim();
      const prompt = [
        `${name}，${description}`,
        voice ? `声音气质：${voice}` : '',
        '短剧角色定妆照，写实摄影质感，清晰半身像，五官、发型、服装特征稳定，干净背景，适合后续分镜保持角色一致性',
      ].filter(Boolean).join('，');
      return {
        name,
        type: 'role',
        desc: description,
        prompt,
        variants: [{
          id: `role-variant-${sanitizeRoleAssetId(name)}-base`,
          title: '基础造型',
          description,
          prompt: `【角色三视图】，${prompt}`,
          imageUrl: null,
          previewImageUrl: null,
          source: 'assetExtract',
          createdAt: new Date().toISOString(),
          sourceImageUrl: null,
        }],
        previewImageUrl: null,
        imageUrl: null,
      };
    })
    .filter((item): item is SubjectAssetItem => Boolean(item))
    .slice(0, 40);
}

function sanitizeRoleAssetId(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 36) || Math.random().toString(36).slice(2, 8);
}

SubjectExtractNode.displayName = 'SubjectExtractNode';
