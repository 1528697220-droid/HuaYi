import {
  type KeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  memo,
  useState,
  useCallback,
  useEffect,
  useMemo,
  useRef,
} from 'react';
import { Handle, Position, type NodeProps } from '@xyflow/react';
import { ArrowUp, Download, FileText, Music, Settings2, Sparkles } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { isTauri } from '@tauri-apps/api/core';

import {
  CANVAS_NODE_TYPES,
  type AudioGenNodeData,
} from '@/features/canvas/domain/canvasNodes';
import { resolveNodeDisplayName } from '@/features/canvas/domain/nodeDisplay';
import { NodeHeader, NODE_HEADER_FLOATING_POSITION_CLASS } from '@/features/canvas/ui/NodeHeader';
import { NodeResizeHandle } from '@/features/canvas/ui/NodeResizeHandle';
import { NodeStatusBadge } from '@/features/canvas/ui/NodeStatusBadge';
import { canvasAiGateway } from '@/features/canvas/application/canvasServices';
import { resolveErrorContent, showErrorDialog } from '@/features/canvas/application/errorDialog';
import {
  CURRENT_RUNTIME_SESSION_ID,
  getRuntimeDiagnostics,
  type GenerationDebugContext,
} from '@/features/canvas/application/generationErrorReport';
import { beginSubmission } from '@/features/canvas/application/generationSubmission';
import {
  NODE_CONTROL_GENERATE_BUTTON_CLASS,
  NODE_CONTROL_GENERATE_ICON_CLASS,
  NODE_CONTROL_MODEL_CHIP_CLASS,
} from '@/features/canvas/ui/nodeControlStyles';
import {
  DEFAULT_AUDIO_MODEL_ID,
  type ExtraParamDefinition,
  buildProviderRuntimeExtraParams,
  getAudioModel,
  listAudioModels,
} from '@/features/canvas/models';
import { MART_FLOW_MUSIC_MODEL_ID } from '@/features/canvas/models/media/huiqu/audio/flowMusic';
import { MART_SUNO_MODEL_ID } from '@/features/canvas/models/media/huiqu/audio/suno';
import { UiButton } from '@/components/ui';
import { NodeSimpleModelSelect } from '@/features/canvas/ui/NodeSimpleModelSelect';
import { AudioMiniPlayer } from '@/features/canvas/ui/AudioMiniPlayer';
import { saveImageSourceWithDialog } from '@/commands/image';
import { useCanvasStore } from '@/stores/canvasStore';
import { getProviderApiKey, useSettingsStore } from '@/stores/settingsStore';

type AudioGenNodeProps = NodeProps & {
  id: string;
  data: AudioGenNodeData;
  selected?: boolean;
};

const AUDIO_GEN_NODE_MIN_WIDTH = 300;
const AUDIO_GEN_NODE_MIN_HEIGHT = 132;
const AUDIO_GEN_NODE_MAX_WIDTH = 800;
const AUDIO_GEN_NODE_MAX_HEIGHT = 600;
const AUDIO_GEN_NODE_DEFAULT_WIDTH = 320;
const AUDIO_GEN_NODE_DEFAULT_HEIGHT = 140;

function normalizeBooleanExtraParamValue(value: unknown): boolean {
  if (typeof value === 'boolean') {
    return value;
  }
  if (typeof value === 'string') {
    return value === 'true' || value === '1' || value === 'yes';
  }
  if (typeof value === 'number') {
    return value !== 0;
  }
  return false;
}

function downloadMediaInBrowser(source: string, fileName: string): void {
  const link = document.createElement('a');
  link.href = source;
  link.download = fileName;
  link.rel = 'noopener';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
}

export const AudioGenNode = memo(({ id, data, selected, width, height }: AudioGenNodeProps) => {
  const { t } = useTranslation();
  const [, setError] = useState<string | null>(null);
  const [promptDraft, setPromptDraft] = useState(() => data.prompt ?? '');
  const [isEditorOpen, setIsEditorOpen] = useState(false);
  const [showAdvancedSettings, setShowAdvancedSettings] = useState(false);
  const [showGeneratedLyrics, setShowGeneratedLyrics] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const promptDraftRef = useRef(promptDraft);
  const generationSubmitInFlightRef = useRef(false);

  const updateNodeData = useCanvasStore((state) => state.updateNodeData);
  const setSelectedNode = useCanvasStore((state) => state.setSelectedNode);
  const apiKeys = useSettingsStore((state) => state.apiKeys);
  const customApiProviders = useSettingsStore((state) => state.customApiProviders);
  const providerEnabled = useSettingsStore((state) => state.providerEnabled);
  const setLastSelectedModelId = useSettingsStore((state) => state.setLastSelectedModelId);

  const audioModels = useMemo(() => listAudioModels(customApiProviders, providerEnabled), [customApiProviders, providerEnabled]);
  const selectedModel = useMemo(() => {
    const modelId = data.model || DEFAULT_AUDIO_MODEL_ID;
    return getAudioModel(modelId, customApiProviders, providerEnabled);
  }, [customApiProviders, data.model, providerEnabled]);

  useEffect(() => {
    if (data.model !== selectedModel.id) {
      updateNodeData(id, { model: selectedModel.id });
    }
  }, [data.model, id, selectedModel.id, updateNodeData]);

  const providerApiKey = getProviderApiKey(apiKeys, customApiProviders, selectedModel.providerId);

  useEffect(() => {
    if (!data.isGenerating) {
      generationSubmitInFlightRef.current = false;
    }
  }, [data.isGenerating]);

  const resolvedTitle = useMemo(
    () => resolveNodeDisplayName(CANVAS_NODE_TYPES.audioGen, data),
    [data]
  );

  const resolvedWidth = Math.max(AUDIO_GEN_NODE_MIN_WIDTH, Math.round(width ?? AUDIO_GEN_NODE_DEFAULT_WIDTH));
  const resolvedHeight = Math.max(AUDIO_GEN_NODE_MIN_HEIGHT, Math.round(height ?? AUDIO_GEN_NODE_DEFAULT_HEIGHT));

  useEffect(() => {
    const externalPrompt = data.prompt ?? '';
    if (externalPrompt !== promptDraftRef.current) {
      promptDraftRef.current = externalPrompt;
      setPromptDraft(externalPrompt);
    }
  }, [data.prompt]);

  useEffect(() => {
    if (!isEditorOpen && !showAdvancedSettings) {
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
      setShowAdvancedSettings(false);
    };

    document.addEventListener('mousedown', handleOutside, true);
    return () => document.removeEventListener('mousedown', handleOutside, true);
  }, [isEditorOpen, showAdvancedSettings]);

  const advancedExtraParamSchema = useMemo(
    () => selectedModel.extraParamsSchema ?? [],
    [selectedModel.extraParamsSchema]
  );
  const resolveAdvancedExtraParamValue = useCallback((definition: ExtraParamDefinition) => {
    const currentValue = data.extraParams?.[definition.key];
    if (typeof currentValue === 'boolean' || typeof currentValue === 'number' || typeof currentValue === 'string') {
      return currentValue;
    }
    const defaultValue = selectedModel.defaultExtraParams?.[definition.key];
    if (typeof defaultValue === 'boolean' || typeof defaultValue === 'number' || typeof defaultValue === 'string') {
      return defaultValue;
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

  const isFlowMusicModel = selectedModel.id === MART_FLOW_MUSIC_MODEL_ID;
  const isSunoModel = selectedModel.id === MART_SUNO_MODEL_ID;
  const isSunoCustomMode = normalizeBooleanExtraParamValue(data.extraParams?.custom);
  const lyricsDraft = data.extraParams?.lyrics;
  const hasLyricsDraft = typeof lyricsDraft === 'string' && lyricsDraft.trim().length > 0;
  const canGenerate = promptDraft.trim().length > 0
    || ((isFlowMusicModel || (isSunoModel && isSunoCustomMode)) && hasLyricsDraft);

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

    const prompt = promptDraft.trim();
    const currentLyrics = data.extraParams?.lyrics;
    const hasCurrentLyrics = typeof currentLyrics === 'string' && currentLyrics.trim().length > 0;
    const isFlowMusicRequest = selectedModel.id === MART_FLOW_MUSIC_MODEL_ID;
    const isSunoCustomRequest = selectedModel.id === MART_SUNO_MODEL_ID
      && normalizeBooleanExtraParamValue(data.extraParams?.custom);
    if (!prompt && !((isFlowMusicRequest || isSunoCustomRequest) && hasCurrentLyrics)) {
      generationSubmitInFlightRef.current = false;
      const errorMessage = t('node.imageEdit.promptRequired');
      setError(errorMessage);
      void showErrorDialog(errorMessage, t('common.error'));
      return;
    }

    if (!providerApiKey) {
      generationSubmitInFlightRef.current = false;
      const errorMessage = t('node.imageEdit.apiKeyRequired');
      setError(errorMessage);
      void showErrorDialog(errorMessage, t('common.error'));
      return;
    }

    const generationDurationMs = 60000;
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

    setShowGeneratedLyrics(false);

    try {
      const request = selectedModel.resolveRequest({ referenceImageCount: 0 });
      const requestModel = request.requestModel;
      const extraParams = buildProviderRuntimeExtraParams({
        providerId: selectedModel.providerId,
        providerApiKey,
        requestModel,
        mediaType: 'audio',
        extraParams: {
          ...(selectedModel.defaultExtraParams ?? {}),
          ...(data.extraParams ?? {}),
        },
      });
      if (
        selectedModel.providerId !== 'runninghub'
        || extraParams.runninghub_model_api !== true
      ) {
        await canvasAiGateway.setApiKey(selectedModel.providerId, providerApiKey);
      }
      const jobId = await canvasAiGateway.submitGenerateImageJob({
        prompt,
        model: requestModel,
        size: '1K',
        aspectRatio: '1:1',
        extraParams,
      });

      const generationDebugContext: GenerationDebugContext = {
        sourceType: 'audioGen',
        providerId: selectedModel.providerId,
        requestModel,
        requestSize: '1K',
        requestAspectRatio: '1:1',
        prompt,
        extraParams,
        referenceImageCount: 0,
        referenceImagePlaceholders: [],
        appVersion: runtimeDiagnostics.appVersion,
        osName: runtimeDiagnostics.osName,
        osVersion: runtimeDiagnostics.osVersion,
        osBuild: runtimeDiagnostics.osBuild,
        userAgent: runtimeDiagnostics.userAgent,
      };

      submission.finish({
        generationJobId: jobId,
        generationSourceType: 'audioGen',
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
  }, [data.extraParams, id, promptDraft, providerApiKey, selectedModel, t, updateNodeData]);

  const handlePromptKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') {
      event.preventDefault();
      void handleGenerate();
    }
  };

  const handleDownloadAudio = useCallback((event: ReactMouseEvent<HTMLButtonElement>) => {
    event.stopPropagation();
    const source = data.audioUrl?.trim();
    if (!source) {
      return;
    }
    const suggestedFileName = `${resolvedTitle || 'audio'}-${id}.mp3`.replace(/[\\/:*?"<>|]+/g, '-');
    if (isTauri()) {
      void saveImageSourceWithDialog(source, suggestedFileName, 'mp3')
        .catch((downloadError) => {
          console.error('Failed to download audio through Tauri', downloadError);
          downloadMediaInBrowser(source, suggestedFileName);
        });
      return;
    }
    downloadMediaInBrowser(source, suggestedFileName);
  }, [data.audioUrl, id, resolvedTitle]);

  const handleRemoveAudio = useCallback(() => {
    updateNodeData(id, {
      audioUrl: null,
      generatedLyrics: null,
      audioCoverUrl: null,
      audioTitle: null,
      audioDurationSeconds: null,
      generationJobId: null,
      generationStartedAt: null,
      generationError: null,
    });
    setShowGeneratedLyrics(false);
  }, [id, updateNodeData]);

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
        icon={<Music className="h-4 w-4" />}
        titleText={resolvedTitle}
        rightSlot={<NodeStatusBadge data={data as unknown as Record<string, unknown>} preferredKind="audio" />}
        editable
        onTitleChange={(nextTitle) => updateNodeData(id, { displayName: nextTitle })}
      />

      {data.audioUrl && (
        <div className="nodrag absolute left-1/2 top-0 z-30 flex -translate-x-1/2 -translate-y-[calc(100%+10px)] items-center gap-1 rounded-full border border-[rgba(255,255,255,0.14)] bg-[#111217]/95 px-1.5 py-1 shadow-2xl backdrop-blur-xl opacity-0 transition-opacity duration-150 group-hover:opacity-100">
          {data.generatedLyrics ? (
            <button
              type="button"
              className={`flex h-7 w-8 items-center justify-center rounded-full transition-colors ${
                showGeneratedLyrics ? 'bg-white/12 text-white' : 'text-text-muted hover:bg-white/10 hover:text-text-dark'
              }`}
              title={showGeneratedLyrics ? '播放音乐' : '查看歌词'}
              aria-label={showGeneratedLyrics ? '播放音乐' : '查看歌词'}
              onClick={(event) => {
                event.stopPropagation();
                setShowGeneratedLyrics((value) => !value);
              }}
            >
              <FileText className="h-3.5 w-3.5" />
            </button>
          ) : null}
          <button
            type="button"
            className="flex h-7 w-8 items-center justify-center rounded-full text-text-muted transition-colors hover:bg-white/10 hover:text-text-dark"
            title="下载"
            aria-label="下载"
            onClick={handleDownloadAudio}
          >
            <Download className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      <div
        className="relative h-full w-full cursor-pointer overflow-hidden rounded-[26px] bg-transparent transition-colors"
        onClick={(event) => {
          event.stopPropagation();
          setSelectedNode(id);
          setIsEditorOpen(true);
        }}
      >
        {data.isGenerating && !data.audioUrl ? (
          <div className="flex h-full items-center justify-center rounded-[26px] border border-white/10 bg-[#171a22] text-sm text-text-muted">
            {t('ai.generating')}
          </div>
        ) : data.generationError ? (
          <div className="flex h-full items-center justify-center rounded-[26px] border border-white/10 bg-[#171a22] p-4 text-center text-sm text-red-400">
            {data.generationError}
          </div>
        ) : data.generatedLyrics && (!data.audioUrl || showGeneratedLyrics) ? (
          <div className="ui-scrollbar h-full overflow-y-auto rounded-[26px] border border-white/10 bg-[#171a22] p-3 text-[11px] leading-5 text-white/82 whitespace-pre-wrap">
            {data.generatedLyrics}
          </div>
        ) : data.audioUrl ? (
          <AudioMiniPlayer
            src={data.audioUrl}
            artworkSrc={data.audioCoverUrl}
            onRemove={handleRemoveAudio}
            removeTitle="移除音频文件"
          />
        ) : (
          <div className="flex h-full items-center justify-center rounded-[26px] border border-white/10 bg-[#171a22]">
            <div className="text-center">
              <Music className="mx-auto h-10 w-10 text-text-muted opacity-30" />
            </div>
          </div>
        )}
      </div>

      {isEditorOpen && (
        <div className="nodrag absolute left-1/2 top-full z-40 mt-2 flex min-h-[190px] w-[min(560px,calc(100vw-48px))] -translate-x-1/2 shrink-0 flex-col gap-2 rounded-xl border border-[rgba(255,255,255,0.1)] bg-[#14151a]/95 p-2 shadow-2xl backdrop-blur-xl">
          {/* Prompt Input */}
          <div className="relative h-40 min-h-0 shrink-0 p-2">
            <textarea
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
          </div>

          {/* Controls */}
          <div className="flex shrink-0 items-center gap-1">
            <NodeSimpleModelSelect
              models={audioModels}
              selectedModel={selectedModel}
              onModelChange={(modelId) => {
                setLastSelectedModelId('audio', modelId);
                updateNodeData(id, { model: modelId, generationError: null, generationErrorDetails: null });
              }}
              modelChipClassName={`${NODE_CONTROL_MODEL_CHIP_CLASS} !min-h-7 !h-7 !rounded-md !px-2 !gap-1 !text-[10px] !leading-tight`}
            />

            <div className="ml-auto" />

            <div className="relative shrink-0">
              <button
                type="button"
                className="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-white/10 bg-white/[0.05] text-white/62 transition-colors hover:bg-white/[0.09] hover:text-white"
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
                  className="absolute right-0 top-full z-[95] mt-1.5 w-[min(360px,calc(100vw-80px))] rounded-2xl bg-[#0d0e14]/95 px-3 py-2.5 text-white shadow-[0_18px_54px_rgba(0,0,0,0.72)] backdrop-blur-xl"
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
                              {definition.description ? (
                                <div className="truncate text-[9px] leading-3 text-white/36">{definition.description}</div>
                              ) : null}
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
                            ) : definition.multiline ? (
                              <textarea
                                value={typeof value === 'string' ? value : ''}
                                rows={3}
                                className="nodrag ui-scrollbar min-h-16 w-full resize-y rounded-lg border-none bg-white/[0.08] px-2 py-1.5 text-[10px] font-medium text-white outline-none"
                                onChange={(event) => updateAdvancedExtraParam(definition.key, event.target.value)}
                              />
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
        minWidth={AUDIO_GEN_NODE_MIN_WIDTH}
        minHeight={AUDIO_GEN_NODE_MIN_HEIGHT}
        maxWidth={AUDIO_GEN_NODE_MAX_WIDTH}
        maxHeight={AUDIO_GEN_NODE_MAX_HEIGHT}
      />
    </div>
  );
});

AudioGenNode.displayName = 'AudioGenNode';















