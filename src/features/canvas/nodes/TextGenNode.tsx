import {
  type ChangeEvent,
  type KeyboardEvent,
  memo,
  useState,
  useCallback,
  useEffect,
  useMemo,
  useRef,
} from 'react';
import { Handle, Position, type NodeProps } from '@xyflow/react';
import { ArrowUp, Film, Plus, Settings2, Sparkles, Type, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import {
  CANVAS_NODE_TYPES,
  type TextGenNodeData,
} from '@/features/canvas/domain/canvasNodes';
import { resolveNodeDisplayName } from '@/features/canvas/domain/nodeDisplay';
import { NodeHeader, NODE_HEADER_FLOATING_POSITION_CLASS } from '@/features/canvas/ui/NodeHeader';
import { NodeResizeHandle } from '@/features/canvas/ui/NodeResizeHandle';
import { NodeStatusBadge } from '@/features/canvas/ui/NodeStatusBadge';
import {
  canvasAiGateway,
  graphImageResolver,
} from '@/features/canvas/application/canvasServices';
import { resolveErrorContent, showErrorDialog } from '@/features/canvas/application/errorDialog';
import {
  prepareNodeImageFromFile,
  resolveOriginalFirstImageDisplayUrl,
  resolveImageDisplayUrl,
  resolvePreviewFirstImageDisplayUrl,
} from '@/features/canvas/application/imageData';
import {
  CURRENT_RUNTIME_SESSION_ID,
  getRuntimeDiagnostics,
  type GenerationDebugContext,
} from '@/features/canvas/application/generationErrorReport';
import { beginSubmission } from '@/features/canvas/application/generationSubmission';
import {
  DEFAULT_TEXT_MODEL_ID,
  buildProviderRuntimeExtraParams,
  getTextModel,
  listTextModels,
  type ExtraParamDefinition,
} from '@/features/canvas/models';
import { resolveNodeReferences } from '@/features/canvas/application/nodeReference';
import { MentionMenu, getCursorRect } from '@/features/canvas/ui/MentionMenu';
import {
  NODE_CONTROL_CHIP_CLASS,
  NODE_CONTROL_GENERATE_BUTTON_CLASS,
  NODE_CONTROL_GENERATE_ICON_CLASS,
  NODE_CONTROL_MODEL_CHIP_CLASS,
} from '@/features/canvas/ui/nodeControlStyles';
import { UiButton } from '@/components/ui';
import { NodeSimpleModelSelect } from '@/features/canvas/ui/NodeSimpleModelSelect';
import { CanvasNodeImage } from '@/features/canvas/ui/CanvasNodeImage';
import { NodePriceBadge } from '@/features/canvas/ui/NodePriceBadge';
import { useModelPriceLabel } from '@/features/canvas/pricing/useModelPriceLabel';
import { useCanvasStore } from '@/stores/canvasStore';
import { getProviderApiKey, useSettingsStore } from '@/stores/settingsStore';
import {
  getDramaProjectSettingsText,
  isDramaProjectSettingsData,
  parseDramaProjectSettingsText,
} from '@/features/canvas/workflow/projectSettings';

type TextGenNodeProps = NodeProps & {
  id: string;
  data: TextGenNodeData;
  selected?: boolean;
};

const TEXT_GEN_NODE_MIN_WIDTH = 360;
const TEXT_GEN_NODE_MIN_HEIGHT = 200;
const TEXT_GEN_NODE_MAX_WIDTH = 1200;
const TEXT_GEN_NODE_MAX_HEIGHT = 900;
const TEXT_GEN_NODE_DEFAULT_WIDTH = 480;
const TEXT_GEN_NODE_DEFAULT_HEIGHT = 360;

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

function uniqueImageUrls(images: string[]): string[] {
  return Array.from(new Set(images.map((item) => item.trim()).filter(Boolean)));
}

function ProjectSettingsNodeCard({
  settings,
  text,
}: {
  settings: Record<string, string>;
  text: string;
}) {
  const rows = [
    { label: '剧名', value: settings['短剧项目'] ?? '未设置' },
    { label: '集数', value: settings['目标集数'] ?? '未设置' },
    { label: '时长', value: settings['单集时长'] ?? '未设置' },
    { label: '比例', value: settings['默认画面比例'] ?? '未设置' },
  ];
  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="mb-3 flex items-center gap-2">
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-accent/20 text-accent">
          <Film className="h-4.5 w-4.5" />
        </span>
        <div className="min-w-0">
          <div className="truncate text-sm font-semibold text-text-dark">短剧全局设定</div>
          <div className="text-[11px] text-text-muted">连接后自动传递给下游 AI 节点</div>
        </div>
      </div>
      <div className="grid grid-cols-2 gap-2">
        {rows.map((row) => (
          <div key={row.label} className="rounded-lg border border-white/10 bg-black/20 px-2 py-2">
            <div className="text-[10px] text-text-muted">{row.label}</div>
            <div className="mt-1 truncate text-xs font-medium text-text-dark" title={row.value}>
              {row.value}
            </div>
          </div>
        ))}
      </div>
      <div className="mt-3 min-h-0 flex-1 overflow-hidden rounded-lg border border-white/10 bg-black/20 px-3 py-2">
        <div className="text-[10px] text-text-muted">视觉风格 / 设定摘要</div>
        <div className="mt-1 line-clamp-4 text-xs leading-5 text-text-dark">
          {settings['默认视觉风格'] ?? text}
        </div>
      </div>
    </div>
  );
}

export const TextGenNode = memo(({ id, data, selected, width, height }: TextGenNodeProps) => {
  const { t } = useTranslation();
  const [, setError] = useState<string | null>(null);
  const [promptDraft, setPromptDraft] = useState(() => data.prompt ?? '');
  const [isEditorOpen, setIsEditorOpen] = useState(false);
  const [showAdvancedSettings, setShowAdvancedSettings] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const promptDraftRef = useRef(promptDraft);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const referenceInputRef = useRef<HTMLInputElement>(null);
  const generationSubmitInFlightRef = useRef(false);

  // Mention menu state
  const [showMentionMenu, setShowMentionMenu] = useState(false);
  const [mentionCursorRect, setMentionCursorRect] = useState<DOMRect | null>(null);

  const updateNodeData = useCanvasStore((state) => state.updateNodeData);
  const setSelectedNode = useCanvasStore((state) => state.setSelectedNode);
  const nodes = useCanvasStore((state) => state.nodes);
  const edges = useCanvasStore((state) => state.edges);
  const apiKeys = useSettingsStore((state) => state.apiKeys);
  const customApiProviders = useSettingsStore((state) => state.customApiProviders);
  const providerEnabled = useSettingsStore((state) => state.providerEnabled);
  const setLastSelectedModelId = useSettingsStore((state) => state.setLastSelectedModelId);

  useEffect(() => {
    if (!data.isGenerating) {
      generationSubmitInFlightRef.current = false;
    }
  }, [data.isGenerating]);

  const textModels = useMemo(() => listTextModels(customApiProviders, providerEnabled), [customApiProviders, providerEnabled]);
  const incomingImages = useMemo(
    () => graphImageResolver.collectInputImages(id, nodes, edges),
    [id, nodes, edges]
  );
  const manualReferenceImages = useMemo(
    () => uniqueImageUrls(data.referenceImages ?? []),
    [data.referenceImages]
  );
  const allReferenceImages = useMemo(
    () => uniqueImageUrls([...incomingImages, ...manualReferenceImages]),
    [incomingImages, manualReferenceImages]
  );
  const referenceImagePreviewByUrl = useMemo(() => {
    const previewByUrl = new Map<string, string>();
    nodes.forEach((node) => {
      const nodeData = node.data as Record<string, unknown>;
      const imageUrl = typeof nodeData.imageUrl === 'string' && nodeData.imageUrl.trim()
        ? nodeData.imageUrl.trim()
        : '';
      const previewImageUrl = typeof nodeData.previewImageUrl === 'string' && nodeData.previewImageUrl.trim()
        ? nodeData.previewImageUrl.trim()
        : '';
      if (imageUrl && previewImageUrl && !previewByUrl.has(imageUrl)) {
        previewByUrl.set(imageUrl, previewImageUrl);
      }
    });
    return previewByUrl;
  }, [nodes]);
  const referenceItems = useMemo(
    () => allReferenceImages.map((imageUrl) => {
      const previewImageUrl = referenceImagePreviewByUrl.get(imageUrl) ?? null;
      return {
        imageUrl,
        previewImageUrl,
        displayUrl: resolvePreviewFirstImageDisplayUrl(imageUrl, previewImageUrl) ?? resolveImageDisplayUrl(imageUrl),
        label: '图',
      };
    }),
    [allReferenceImages, referenceImagePreviewByUrl]
  );
  const referenceViewerList = useMemo(
    () => referenceItems.map((item) => resolveOriginalFirstImageDisplayUrl(item.imageUrl, item.previewImageUrl)).filter(Boolean),
    [referenceItems]
  );
  const selectedModel = useMemo(() => {
    const modelId = data.model || DEFAULT_TEXT_MODEL_ID;
    return getTextModel(modelId, customApiProviders, providerEnabled);
  }, [customApiProviders, data.model, providerEnabled]);
  const advancedExtraParamSchema = useMemo(
    () => (selectedModel.extraParamsSchema ?? []).filter(
      (definition) => definition.key !== 'thinking_level'
    ),
    [selectedModel.extraParamsSchema]
  );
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

  useEffect(() => {
    if (data.model !== selectedModel.id) {
      updateNodeData(id, { model: selectedModel.id });
    }
  }, [data.model, id, selectedModel.id, updateNodeData]);

  const providerApiKey = getProviderApiKey(apiKeys, customApiProviders, selectedModel.providerId);
  const modelPrice = useModelPriceLabel({ model: selectedModel });
  const resolvedTitle = useMemo(
    () => resolveNodeDisplayName(CANVAS_NODE_TYPES.textGen, data),
    [data]
  );
  const isProjectSettingsNode = useMemo(
    () => isDramaProjectSettingsData(data as unknown as Record<string, unknown>),
    [data]
  );
  const projectSettingsText = useMemo(
    () => getDramaProjectSettingsText(data as unknown as Record<string, unknown>),
    [data]
  );
  const projectSettings = useMemo(
    () => parseDramaProjectSettingsText(projectSettingsText),
    [projectSettingsText]
  );

  const resolvedWidth = Math.max(TEXT_GEN_NODE_MIN_WIDTH, Math.round(width ?? TEXT_GEN_NODE_DEFAULT_WIDTH));
  const resolvedHeight = Math.max(TEXT_GEN_NODE_MIN_HEIGHT, Math.round(height ?? TEXT_GEN_NODE_DEFAULT_HEIGHT));

  useEffect(() => {
    const externalPrompt = data.prompt ?? '';
    if (externalPrompt !== promptDraftRef.current) {
      promptDraftRef.current = externalPrompt;
      setPromptDraft(externalPrompt);
    }
  }, [data.prompt]);

  useEffect(() => {
    if (!isEditorOpen && !showMentionMenu) {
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
      setShowMentionMenu(false);
    };

    document.addEventListener('mousedown', handleOutside, true);
    return () => document.removeEventListener('mousedown', handleOutside, true);
  }, [isEditorOpen, showMentionMenu]);

  const canGenerate = promptDraft.trim().length > 0 || allReferenceImages.length > 0;

  const commitPromptDraft = useCallback((nextPrompt: string) => {
    promptDraftRef.current = nextPrompt;
    updateNodeData(id, { prompt: nextPrompt });
  }, [id, updateNodeData]);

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
    const prompt = resolveNodeReferences(rawPrompt);

    if (!providerApiKey) {
      generationSubmitInFlightRef.current = false;
      const errorMessage = t('node.imageEdit.apiKeyRequired');
      setError(errorMessage);
      void showErrorDialog(errorMessage, t('common.error'));
      return;
    }

    const generationDurationMs = selectedModel.expectedDurationMs ?? 10000;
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
      await canvasAiGateway.setApiKey(selectedModel.providerId, providerApiKey);

      const requestModel = selectedModel.resolveRequest({ referenceImageCount: allReferenceImages.length });
      const extraParams = buildProviderRuntimeExtraParams({
        providerId: selectedModel.providerId,
        providerApiKey,
        requestModel: requestModel.requestModel,
        mediaType: 'text',
        extraParams: {
          ...(selectedModel.defaultExtraParams ?? {}),
          ...(data.extraParams ?? {}),
        },
      });
      const jobId = await canvasAiGateway.submitGenerateImageJob({
        prompt,
        model: requestModel.requestModel,
        size: '1K',
        aspectRatio: '1:1',
        referenceImages: allReferenceImages,
        extraParams,
      });

      const generationDebugContext: GenerationDebugContext = {
        sourceType: 'textGen',
        providerId: selectedModel.providerId,
        requestModel: requestModel.requestModel,
        requestSize: '1K',
        requestAspectRatio: '1:1',
        prompt,
        extraParams,
        referenceImageCount: allReferenceImages.length,
        referenceImagePlaceholders: allReferenceImages.map(() => '图'),
        appVersion: runtimeDiagnostics.appVersion,
        osName: runtimeDiagnostics.osName,
        osVersion: runtimeDiagnostics.osVersion,
        osBuild: runtimeDiagnostics.osBuild,
        userAgent: runtimeDiagnostics.userAgent,
      };

      submission.finish({
        generationJobId: jobId,
        generationSourceType: 'textGen',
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
  }, [id, promptDraft, providerApiKey, selectedModel, allReferenceImages, t, updateNodeData, data.extraParams]);

  const handleReferenceFileChange = useCallback(async (event: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(event.target.files ?? []).filter((file) => file.type.startsWith('image/'));
    event.target.value = '';
    if (files.length === 0) {
      return;
    }

    try {
      const preparedImages = await Promise.all(files.map((file) => prepareNodeImageFromFile(file)));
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
  }, [id, manualReferenceImages, t, updateNodeData]);

  const removeManualReferenceImage = useCallback((imageUrl: string) => {
    updateNodeData(id, {
      referenceImages: manualReferenceImages.filter((item) => item !== imageUrl),
    });
  }, [id, manualReferenceImages, updateNodeData]);

  const handlePromptKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') {
      event.preventDefault();
      void handleGenerate();
    }
    // Show mention menu when @ is typed
    if (event.key === '@') {
      const textarea = textareaRef.current;
      if (textarea) {
        const rect = getCursorRect(textarea);
        if (rect) {
          setMentionCursorRect(rect);
          setShowMentionMenu(true);
        }
      }
    }
    // Close mention menu on Escape
    if (event.key === 'Escape' && showMentionMenu) {
      event.preventDefault();
      setShowMentionMenu(false);
    }
  };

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
        }
      }}
      onClick={(event) => {
        if (event.button === 0 && !event.ctrlKey && !event.metaKey && !event.shiftKey) {
          setSelectedNode(id);
        }
      }}
    >
      <NodeHeader
        className={NODE_HEADER_FLOATING_POSITION_CLASS}
        icon={isProjectSettingsNode ? <Settings2 className="h-4 w-4" /> : <Type className="h-4 w-4" />}
        titleText={resolvedTitle}
        rightSlot={isProjectSettingsNode
          ? <span className="rounded-full border border-accent/30 bg-accent/10 px-2 py-0.5 text-[10px] font-medium text-accent">全局设定</span>
          : <NodeStatusBadge data={data as unknown as Record<string, unknown>} preferredKind="text" />}
        editable
        onTitleChange={(nextTitle) => updateNodeData(id, { displayName: nextTitle })}
      />

      <div
        className={`relative h-full w-full cursor-pointer overflow-hidden rounded-xl border p-2.5 transition-colors hover:border-accent/70 ${
          isProjectSettingsNode
            ? 'border-accent/30 bg-gradient-to-br from-accent/12 via-[#16161a]/88 to-[#121216]/82'
            : 'border-white/10 bg-[#16161a]/88'
        }`}
        onClick={(event) => {
          event.stopPropagation();
          setSelectedNode(id);
          setIsEditorOpen(true);
        }}
      >
        {isProjectSettingsNode ? (
          <ProjectSettingsNodeCard settings={projectSettings} text={projectSettingsText} />
        ) : data.isGenerating && !data.content ? (
          <div className="flex h-full items-center justify-center text-sm text-text-muted">
            {t('ai.generating')}
          </div>
        ) : data.generationError ? (
          <div className="flex h-full items-center justify-center text-sm text-red-400">
            {data.generationError}
          </div>
        ) : data.content ? (
          <textarea
            value={data.content}
            onChange={(event) => updateNodeData(id, { content: event.target.value })}
            onMouseDown={(event) => event.stopPropagation()}
            onClick={(event) => event.stopPropagation()}
            placeholder="在这里编辑文本内容..."
            className="ui-scrollbar nodrag nowheel h-full w-full resize-none border-none bg-transparent text-[12px] leading-5 text-white/88 caret-white outline-none placeholder:text-white/32"
          />
        ) : (
          <div className="flex h-full w-full flex-col items-center justify-center gap-2 px-5 text-center text-text-muted">
            <Type className="h-10 w-10 opacity-30" />
          </div>
        )}
      </div>

      {isEditorOpen && isProjectSettingsNode && (
      <div className="nodrag absolute left-1/2 top-full z-40 mt-2 flex min-h-[190px] w-[min(560px,calc(100vw-48px))] -translate-x-1/2 shrink-0 flex-col gap-2 rounded-xl border border-[rgba(255,255,255,0.1)] bg-[#14151a]/95 p-2 shadow-2xl backdrop-blur-xl">
          <div className="text-xs font-semibold text-text-dark">编辑短剧项目设定</div>
          <textarea
            value={projectSettingsText}
            onChange={(event) => {
              const nextValue = event.target.value;
              setPromptDraft(nextValue);
              commitPromptDraft(nextValue);
              updateNodeData(id, { content: '' });
            }}
            onMouseDown={(event) => event.stopPropagation()}
            className="ui-scrollbar nodrag nowheel h-40 w-full resize-none rounded-lg border border-[rgba(255,255,255,0.08)] bg-black/10 px-2 py-2 text-[12px] leading-5 text-white/88 outline-none placeholder:text-white/30 focus:border-accent/70"
          />
          <div className="rounded-lg border border-accent/20 bg-accent/10 px-3 py-2 text-[11px] leading-5 text-accent">
            此节点不会运行 AI。连接到后续节点后，会作为全局设定自动加入提示词。
          </div>
        </div>
      )}

      {isEditorOpen && !isProjectSettingsNode && (
      <div className="nodrag absolute left-1/2 top-full z-40 mt-2 flex min-h-[190px] w-[min(560px,calc(100vw-48px))] -translate-x-1/2 shrink-0 flex-col gap-2 rounded-xl border border-[rgba(255,255,255,0.1)] bg-[#14151a]/95 p-2 shadow-2xl backdrop-blur-xl">
        <div className="flex shrink-0 items-center gap-2 overflow-x-auto pb-0.5">
          {referenceItems.map((item) => {
            const isManual = manualReferenceImages.includes(item.imageUrl);
            return (
              <div
                key={item.imageUrl}
                className="group/ref relative h-12 w-12 shrink-0 overflow-hidden rounded-lg border border-[rgba(255,255,255,0.16)] bg-surface-dark"
                title={item.label}
              >
                <CanvasNodeImage
                  src={item.displayUrl}
                  alt={item.label}
                  viewerSourceUrl={resolveOriginalFirstImageDisplayUrl(item.imageUrl, item.previewImageUrl)}
                  viewerImageList={referenceViewerList}
                  className="h-full w-full object-cover"
                  draggable={false}
                />
                <span className="absolute bottom-0 left-0 right-0 bg-black/55 px-1 py-0.5 text-center text-[10px] leading-none text-white">
                  {item.label}
                </span>
                {isManual && (
                  <button
                    type="button"
                    className="absolute right-0.5 top-0.5 hidden h-4 w-4 items-center justify-center rounded-full bg-black/65 text-white group-hover/ref:flex"
                    onClick={(event) => {
                      event.stopPropagation();
                      removeManualReferenceImage(item.imageUrl);
                    }}
                    title={t('common.delete')}
                  >
                    <X className="h-3 w-3" />
                  </button>
                )}
              </div>
            );
          })}
          <button
            type="button"
            className="nodrag flex h-12 w-12 shrink-0 flex-col items-center justify-center rounded-lg border border-dashed border-[rgba(255,255,255,0.2)] bg-surface-dark/70 text-text-muted transition-colors hover:border-accent/70 hover:text-text-dark"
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

        <div className="relative h-40 min-h-0 shrink-0 p-2">
          <textarea
            ref={textareaRef}
            value={promptDraft}
            onChange={(event) => {
              const nextValue = event.target.value;
              setPromptDraft(nextValue);
              commitPromptDraft(nextValue);
            }}
            onKeyDown={handlePromptKeyDown}
            onMouseDown={(event) => event.stopPropagation()}
            placeholder={t('node.imageEdit.promptPlaceholder')}
            className="ui-scrollbar nodrag nowheel h-full w-full resize-none border-none bg-transparent text-[12px] leading-5 text-white/88 caret-white outline-none placeholder:text-white/32 whitespace-pre-wrap break-words"
          />
          <MentionMenu
            visible={showMentionMenu}
            cursorRect={mentionCursorRect}
            onSelect={(nodeId) => {
              const mentionText = `@${nodeId}`;
              const textarea = textareaRef.current;
              if (textarea) {
                const cursorPos = textarea.selectionStart;
                const textBefore = promptDraft.substring(0, cursorPos);
                const textAfter = promptDraft.substring(cursorPos);
                const atIndex = textBefore.lastIndexOf('@');
                if (atIndex !== -1) {
                  const newText = textBefore.substring(0, atIndex) + mentionText + textAfter;
                  setPromptDraft(newText);
                  commitPromptDraft(newText);
                }
              }
              setShowMentionMenu(false);
            }}
            onClose={() => setShowMentionMenu(false)}
          />
        </div>

        <div className="flex shrink-0 items-center gap-1">
          <NodeSimpleModelSelect
            models={textModels}
            selectedModel={selectedModel}
            onModelChange={(modelId) => {
              setLastSelectedModelId('text', modelId);
              updateNodeData(id, { model: modelId, generationError: null, generationErrorDetails: null });
            }}
            chipClassName={NODE_CONTROL_CHIP_CLASS}
            modelChipClassName={NODE_CONTROL_MODEL_CHIP_CLASS}
          />

          <div className="relative shrink-0">
            <button
              type="button"
              className="inline-flex h-7 w-7 items-center justify-center rounded-full border border-white/10 bg-white/[0.055] p-0 text-white/72 transition-colors hover:bg-white/[0.08] hover:text-white"
              title="额外参数"
              aria-label="额外参数"
              onClick={(event) => {
                event.stopPropagation();
                setShowAdvancedSettings((value) => !value);
              }}
            >
              <Settings2 className="h-3.5 w-3.5" />
            </button>
            {showAdvancedSettings ? (
              <div
                data-canvas-editor-popover="true"
                className="absolute left-0 top-full z-[95] mt-1.5 w-[min(360px,calc(100vw-80px))] rounded-2xl bg-[#0d0e14]/95 px-3 py-2.5 text-white shadow-[0_18px_54px_rgba(0,0,0,0.72)] backdrop-blur-xl"
                onMouseDown={(event) => event.stopPropagation()}
                onClick={(event) => event.stopPropagation()}
              >
                {advancedExtraParamSchema.length > 0 ? (
                  <div className="max-h-[210px] space-y-0.5 overflow-y-auto">
                    {advancedExtraParamSchema.map((definition) => {
                      const value = resolveAdvancedExtraParamValue(definition);
                      return (
                        <div key={definition.key} className="grid grid-cols-[92px_minmax(0,1fr)] items-center gap-2 px-0.5 py-1">
                          <div className="min-w-0">
                            <div className="text-[10px] font-medium leading-4 text-white/78">{definition.label}</div>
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
                              onChange={(event) => updateAdvancedExtraParam(definition.key, event.target.value === '' ? '' : Number(event.target.value))}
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

          <div className="ml-auto" />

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
        minWidth={TEXT_GEN_NODE_MIN_WIDTH}
        minHeight={TEXT_GEN_NODE_MIN_HEIGHT}
        maxWidth={TEXT_GEN_NODE_MAX_WIDTH}
        maxHeight={TEXT_GEN_NODE_MAX_HEIGHT}
      />
    </div>
  );
});

TextGenNode.displayName = 'TextGenNode';















