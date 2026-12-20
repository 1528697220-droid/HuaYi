import {
  AUTO_REQUEST_ASPECT_RATIO,
  CANVAS_NODE_TYPES,
  type AudioGenNodeData,
  type CanvasNode,
  type ImageEditNodeData,
  type ScriptInputNodeData,
  type ScriptAnalysisNodeData,
  type ScriptSegmentHistoryItem,
  type ScriptSegmentItem,
  type ScriptSegmentNodeData,
  type SubjectExtractNodeData,
  type StoryboardGenNodeData,
  type TextGenNodeData,
  type VideoGenNodeData,
} from '@/features/canvas/domain/canvasNodes';
import { canvasAiGateway, graphImageResolver } from '@/features/canvas/application/canvasServices';
import {
  CURRENT_RUNTIME_SESSION_ID,
  getRuntimeDiagnostics,
  type GenerationDebugContext,
} from '@/features/canvas/application/generationErrorReport';
import {
  DEFAULT_AUDIO_MODEL_ID,
  DEFAULT_IMAGE_MODEL_ID,
  DEFAULT_TEXT_MODEL_ID,
  DEFAULT_VIDEO_MODEL_ID,
  buildProviderRuntimeExtraParams,
  getAudioModel,
  getImageModel,
  getTextModel,
  getVideoModel,
  resolveImageModelResolution,
} from '@/features/canvas/models';
import { useCanvasStore } from '@/stores/canvasStore';
import { getProviderApiKey, resolveActiveImagePromptPresetOverrides, useSettingsStore } from '@/stores/settingsStore';
import { buildPromptWithUpstream, collectDirectUpstreamPayload, collectUpstreamPayload } from './workflowData';
import {
  buildCharacterPortraitPrompt,
  buildShotVisualPrompt,
  buildStructuredScriptStatus,
  parseStructuredScript,
} from './structuredScript';
import { buildComposeProjectManifest } from './composeManifest';
import { buildNovelScriptStructuredPrompt, isNovelScriptNodeName } from './scriptPrompt';
import { expandImagePromptPresetTags } from '../imagePromptPresets';
import { analyzeScriptApi } from '@/api/scriptAnalysisApi';
import { extractScriptAssetsApi } from '@/api/scriptAssetsApi';
import {
  buildScriptInputOutput,
  buildScriptSegmentPrompt,
  DEFAULT_SCRIPT_SEGMENT_RULE,
  parseSegmentsFromAiText,
  resolveScriptTextFromPayload,
  splitScriptIntoSegments,
  stringifySegments,
} from '../nodes/scriptNodeUtils';
import {
  buildCharacterCacheKey,
  getCharacterCacheEntry,
  isCharacterDesignNodeName,
} from './characterCache';
import { normalizeImageQuality } from '../models/imageQuality';
import {
  appendDramaWorkflowStyle,
  isDramaWorkflowStyleEnabled,
} from '../application/workflowStyle';

const MAX_SCRIPT_SEGMENT_HISTORY = 20;

function createScriptSegmentHistoryItem(input: {
  segments: ScriptSegmentItem[];
  content: string;
  model: string;
  rule?: string;
  durationMode?: 'smart' | 'target';
  targetDuration?: string;
  segmentMode?: 'smart' | 'fixed';
  fixedSegmentCount?: number;
}): ScriptSegmentHistoryItem {
  return {
    id: `segment-history-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    createdAt: new Date().toISOString(),
    model: input.model,
    segmentCount: input.segments.length,
    content: input.content,
    segments: input.segments,
    rule: input.rule,
    durationMode: input.durationMode,
    targetDuration: input.targetDuration,
    segmentMode: input.segmentMode,
    fixedSegmentCount: input.fixedSegmentCount,
  };
}

export async function runWorkflowNode(node: CanvasNode): Promise<void> {
  switch (node.type) {
    case CANVAS_NODE_TYPES.scriptInput:
      await runScriptInputNode(node);
      return;
    case CANVAS_NODE_TYPES.textGen:
      await runTextNode(node);
      return;
    case CANVAS_NODE_TYPES.scriptSegment:
      await runScriptSegmentNode(node);
      return;
    case CANVAS_NODE_TYPES.scriptAnalysis:
      await runScriptAnalysisNode(node);
      return;
    case CANVAS_NODE_TYPES.subjectExtract:
      await runSubjectExtractNode(node);
      return;
    case CANVAS_NODE_TYPES.imageEdit:
      await runImageNode(node);
      return;
    case CANVAS_NODE_TYPES.storyboardGen:
      await runStoryboardNode(node);
      return;
    case CANVAS_NODE_TYPES.videoGen:
      await runVideoNode(node);
      return;
    case CANVAS_NODE_TYPES.audioGen:
      await runAudioNode(node);
      return;
    case CANVAS_NODE_TYPES.exportImage:
      runComposeExportNode(node);
      return;
    default:
      return;
  }
}

async function runScriptInputNode(node: CanvasNode): Promise<void> {
  const data = node.data as ScriptInputNodeData;
  const scriptTitle = data.scriptTitle ?? '';
  const scriptText = resolveUpstreamScriptText(node, data.scriptText);
  if (!scriptText.trim()) {
    markNodeFailed(node.id, '剧本节点缺少剧本原文，请粘贴文本、上传剧本文件或连接上游文本节点。');
    return;
  }
  const updateNodeData = useCanvasStore.getState().updateNodeData;
  const output = buildScriptInputOutput(scriptTitle, scriptText);
  const existingStructuredScript = data.structuredScript ?? (data.content ? parseStructuredScript(data.content) : null);
  const settings = useSettingsStore.getState();
  const customProviders = settings.customApiProviders;
  const model = getTextModel(data.model || DEFAULT_TEXT_MODEL_ID, customProviders, settings.providerEnabled);
  const providerApiKey = resolveProviderApiKey(model.providerId);
  if (!providerApiKey) {
    const fallbackStructuredStatus = existingStructuredScript
      ? buildStructuredScriptStatus({
        text: JSON.stringify(existingStructuredScript),
        fallback: existingStructuredScript,
      })
      : null;
    updateNodeData(node.id, {
      scriptTitle: scriptTitle || fallbackStructuredStatus?.payload?.title || '',
      scriptText,
      wordCount: output.wordCount,
      content: fallbackStructuredStatus?.content ?? JSON.stringify(output, null, 2),
      structuredScript: fallbackStructuredStatus?.payload ?? null,
      structuredScriptError: fallbackStructuredStatus ? null : '缺少 API Key，未生成结构化分镜',
      structuredScriptUpdatedAt: fallbackStructuredStatus?.updatedAt ?? null,
      isGenerating: false,
      generationStartedAt: null,
      generationError: fallbackStructuredStatus ? null : '缺少 API Key，未生成结构化分镜。请在密钥设置里填写文本模型供应商密钥。',
    } as Partial<ScriptInputNodeData> & Record<string, unknown>);
    return;
  }

  const request = model.resolveRequest({ referenceImageCount: 0 });
  const extraParams = buildProviderRuntimeExtraParams({
    providerId: model.providerId,
    providerApiKey,
    requestModel: request.requestModel,
    mediaType: 'text',
    extraParams: {
      ...(model.defaultExtraParams ?? {}),
      ...(data.extraParams ?? {}),
    },
  });
  updateNodeData(node.id, {
    scriptTitle,
    scriptText,
    wordCount: output.wordCount,
    isGenerating: true,
    generationStartedAt: Date.now(),
    generationDurationMs: model.expectedDurationMs ?? 20000,
    generationError: null,
  } as Partial<ScriptInputNodeData> & Record<string, unknown>);

  try {
    await canvasAiGateway.setApiKey(model.providerId, providerApiKey);
    const result = await canvasAiGateway.generateImage({
      prompt: buildNovelScriptStructuredPrompt(scriptText),
      model: request.requestModel,
      size: '1K',
      aspectRatio: '1:1',
      extraParams,
    });
    const structuredStatus = buildStructuredScriptStatus({ text: result });
    updateNodeData(node.id, {
      scriptTitle: scriptTitle || structuredStatus.payload?.title || '',
      scriptText,
      wordCount: output.wordCount,
      content: structuredStatus.content,
      structuredScript: structuredStatus.payload,
      structuredScriptError: structuredStatus.error,
      structuredScriptUpdatedAt: structuredStatus.updatedAt,
      isGenerating: false,
      generationStartedAt: null,
      generationJobId: null,
      generationError: structuredStatus.error,
    } as Partial<ScriptInputNodeData> & Record<string, unknown>);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    updateNodeData(node.id, {
      isGenerating: false,
      generationStartedAt: null,
      generationJobId: null,
      generationError: message,
    } as Partial<ScriptInputNodeData> & Record<string, unknown>);
  }
}

function resolveUpstreamScriptText(node: CanvasNode, fallback?: string): string {
  const payload = collectUpstreamPayload(
    node.id,
    useCanvasStore.getState().nodes,
    useCanvasStore.getState().edges
  );
  return (fallback?.trim() || resolveScriptTextFromPayload(payload.texts)).trim();
}

async function runScriptSegmentNode(node: CanvasNode): Promise<void> {
  const data = node.data as ScriptSegmentNodeData;
  const scriptText = resolveUpstreamScriptText(node, data.scriptText);
  if (!scriptText) {
    markNodeFailed(node.id, '剧本分段缺少剧本文本，请连接剧本节点或填写剧本。');
    return;
  }
  const updateNodeData = useCanvasStore.getState().updateNodeData;
  const settings = useSettingsStore.getState();
  const customProviders = settings.customApiProviders;
  const model = getTextModel(data.model || DEFAULT_TEXT_MODEL_ID, customProviders, settings.providerEnabled);
  const providerApiKey = resolveProviderApiKey(model.providerId);

  if (!providerApiKey) {
    const segments = splitScriptIntoSegments(scriptText);
    const content = stringifySegments(segments);
    const historyItem = createScriptSegmentHistoryItem({
      segments,
      content,
      model: data.model || DEFAULT_TEXT_MODEL_ID,
      rule: settings.aiWorkflowRules.scriptSegment?.trim() || data.segmentRule?.trim() || DEFAULT_SCRIPT_SEGMENT_RULE,
      durationMode: data.durationMode || 'smart',
      targetDuration: data.targetDuration || '2 分钟',
      segmentMode: data.segmentMode || 'smart',
      fixedSegmentCount: data.fixedSegmentCount ?? 8,
    });
    updateNodeData(node.id, {
      scriptText,
      segments,
      content,
      history: [historyItem, ...(data.history ?? [])].slice(0, MAX_SCRIPT_SEGMENT_HISTORY),
      isSegmenting: false,
      isGenerating: false,
      generationStartedAt: null,
      generationError: '缺少 API Key，已使用本地兜底分段。请在密钥设置里填写供应商密钥后可使用 AI 分段。',
    } as Partial<ScriptSegmentNodeData> & Record<string, unknown>);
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
    rule: settings.aiWorkflowRules.scriptSegment?.trim() || data.segmentRule?.trim() || DEFAULT_SCRIPT_SEGMENT_RULE,
    targetDuration: data.targetDuration || '2 分钟',
    durationMode: data.durationMode || 'smart',
    mode: data.segmentMode || 'smart',
    fixedSegmentCount: data.fixedSegmentCount ?? 8,
  });

  updateNodeData(node.id, {
    scriptText,
    isSegmenting: true,
    isGenerating: true,
    generationStartedAt: Date.now(),
    generationDurationMs: model.expectedDurationMs ?? 20000,
    generationError: null,
  } as Partial<ScriptSegmentNodeData> & Record<string, unknown>);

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
    const historyItem = createScriptSegmentHistoryItem({
      segments,
      content,
      model: data.model || DEFAULT_TEXT_MODEL_ID,
      rule: settings.aiWorkflowRules.scriptSegment?.trim() || data.segmentRule?.trim() || DEFAULT_SCRIPT_SEGMENT_RULE,
      durationMode: data.durationMode || 'smart',
      targetDuration: data.targetDuration || '2 分钟',
      segmentMode: data.segmentMode || 'smart',
      fixedSegmentCount: data.fixedSegmentCount ?? 8,
    });
    updateNodeData(node.id, {
      scriptText,
      segments,
      content,
      history: [historyItem, ...(data.history ?? [])].slice(0, MAX_SCRIPT_SEGMENT_HISTORY),
      isSegmenting: false,
      isGenerating: false,
      generationStartedAt: null,
      generationJobId: null,
      generationError: null,
    } as Partial<ScriptSegmentNodeData> & Record<string, unknown>);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    updateNodeData(node.id, {
      isSegmenting: false,
      isGenerating: false,
      generationStartedAt: null,
      generationJobId: null,
      generationError: message,
    } as Partial<ScriptSegmentNodeData> & Record<string, unknown>);
  }
}

async function runScriptAnalysisNode(node: CanvasNode): Promise<void> {
  const data = node.data as ScriptAnalysisNodeData;
  const scriptText = resolveUpstreamScriptText(node, data.scriptText);
  if (!scriptText) {
    markNodeFailed(node.id, '剧本解析缺少剧本文本，请连接剧本/分段节点或填写剧本。');
    return;
  }
  const updateNodeData = useCanvasStore.getState().updateNodeData;
  updateNodeData(node.id, {
    scriptText,
    isAnalyzing: true,
    isGenerating: true,
    generationStartedAt: Date.now(),
    generationDurationMs: 15000,
    analysisError: null,
    generationError: null,
  } as Partial<ScriptAnalysisNodeData> & Record<string, unknown>);
  try {
    const result = await analyzeScriptApi(scriptText);
    updateNodeData(node.id, {
      isAnalyzing: false,
      isGenerating: false,
      generationStartedAt: null,
      analysisResult: result,
      content: JSON.stringify(result, null, 2),
      generationError: null,
    } as Partial<ScriptAnalysisNodeData> & Record<string, unknown>);
  } catch (error) {
    const message = error instanceof Error ? error.message : '剧本解析失败';
    updateNodeData(node.id, {
      isAnalyzing: false,
      isGenerating: false,
      generationStartedAt: null,
      analysisError: message,
      generationError: message,
    } as Partial<ScriptAnalysisNodeData> & Record<string, unknown>);
  }
}

async function runSubjectExtractNode(node: CanvasNode): Promise<void> {
  const data = node.data as SubjectExtractNodeData;
  const scriptText = resolveUpstreamScriptText(node, data.scriptText);
  if (!scriptText) {
    markNodeFailed(node.id, '主体提取缺少剧本文本，请连接剧本分段节点或填写剧本。');
    return;
  }
  const updateNodeData = useCanvasStore.getState().updateNodeData;
  updateNodeData(node.id, {
    scriptText,
    isExtracting: true,
    isGenerating: true,
    generationStartedAt: Date.now(),
    generationDurationMs: 15000,
    extractError: null,
    generationError: null,
  } as Partial<SubjectExtractNodeData> & Record<string, unknown>);
  try {
    const result = await extractScriptAssetsApi(scriptText);
    updateNodeData(node.id, {
      isExtracting: false,
      isGenerating: false,
      generationStartedAt: null,
      assetsList: result.assetsList,
      content: JSON.stringify(result.assetsList, null, 2),
      generationError: null,
    } as Partial<SubjectExtractNodeData> & Record<string, unknown>);
  } catch (error) {
    const message = error instanceof Error ? error.message : '主体提取失败';
    updateNodeData(node.id, {
      isExtracting: false,
      isGenerating: false,
      generationStartedAt: null,
      extractError: message,
      generationError: message,
    } as Partial<SubjectExtractNodeData> & Record<string, unknown>);
  }
}

function runComposeExportNode(node: CanvasNode): void {
  const { nodes, edges, updateNodeData } = useCanvasStore.getState();
  const payload = collectUpstreamPayload(node.id, nodes, edges);
  const summary = {
    videos: payload.videos,
    audios: payload.audios,
    images: payload.images,
    texts: payload.texts,
    projectSettings: payload.projectSettings,
    generatedAt: new Date().toISOString(),
  };
  const composeManifest = buildComposeProjectManifest(payload, {
    aspectRatio: typeof node.data.aspectRatio === 'string' ? node.data.aspectRatio : '9:16',
  });
  updateNodeData(node.id, {
    isGenerating: false,
    generationStartedAt: null,
    generationError: null,
    composeSummary: summary,
    composeManifest,
    displayName: typeof node.data.displayName === 'string'
      ? node.data.displayName
      : '素材合成导出节点',
  });
}

async function runTextNode(node: CanvasNode): Promise<void> {
  const data = node.data as TextGenNodeData;
  const basePrompt = resolveWorkflowPrompt(node, data.prompt, '上游小说/分镜内容');
  const prompt = isNovelScriptNodeName(data.displayName)
    ? buildNovelScriptStructuredPrompt(basePrompt)
    : basePrompt;
  if (!prompt.trim()) {
    markNodeFailed(node.id, '提示词为空，无法运行。');
    return;
  }

  const settings = useSettingsStore.getState();
  const customProviders = settings.customApiProviders;
  const model = getTextModel(data.model || DEFAULT_TEXT_MODEL_ID, customProviders, settings.providerEnabled);
  const providerApiKey = resolveProviderApiKey(model.providerId);
  const request = model.resolveRequest({ referenceImageCount: 0 });
  const extraParams = buildProviderRuntimeExtraParams({
    providerId: model.providerId,
    providerApiKey,
    requestModel: request.requestModel,
    mediaType: 'text',
    extraParams: model.defaultExtraParams,
  });

  await submitNodeJob({
    node,
    prompt,
    providerId: model.providerId,
    providerApiKey,
    requestModel: request.requestModel,
    size: '1K',
    aspectRatio: '1:1',
    sourceType: 'textGen',
    extraParams,
    generationDurationMs: model.expectedDurationMs ?? 10000,
  });
}

async function runImageNode(node: CanvasNode): Promise<void> {
  const data = node.data as ImageEditNodeData;
  const settings = useSettingsStore.getState();
  const upstreamPayload = collectUpstreamPayload(
    node.id,
    useCanvasStore.getState().nodes,
    useCanvasStore.getState().edges
  );
  const isCharacterNode = isCharacterDesignNodeName(data.displayName);
  const structuredCharacterPrompt = isCharacterNode && upstreamPayload.scripts[0]
    ? buildCharacterPortraitPrompt(upstreamPayload.scripts[0])
    : '';
  const baseImagePrompt = structuredCharacterPrompt.trim()
    ? structuredCharacterPrompt
    : buildPromptWithUpstream(data.prompt ?? '', upstreamPayload, '上游角色/剧情设定').trim();
  const expandedPrompt = expandImagePromptPresetTags(
    baseImagePrompt,
    resolveActiveImagePromptPresetOverrides(
      settings.imagePromptPresetOverrides
    )
  );
  const prompt = isDramaWorkflowStyleEnabled(data)
    ? appendDramaWorkflowStyle(expandedPrompt, settings.globalImageStyle?.prompt)
    : expandedPrompt;
  if (!prompt.trim()) {
    markNodeFailed(node.id, '提示词为空，无法运行。');
    return;
  }

  const customProviders = settings.customApiProviders;
  const model = getImageModel(data.model || DEFAULT_IMAGE_MODEL_ID, customProviders, settings.providerEnabled);
  const providerApiKey = resolveProviderApiKey(model.providerId);
  const baseExtraParams = normalizeImageQuality(model, { ...model.defaultExtraParams, ...data.extraParams });
  const selectedResolution = resolveImageModelResolution(model, data.size, { extraParams: baseExtraParams });
  const aspectRatio = data.requestAspectRatio && data.requestAspectRatio !== AUTO_REQUEST_ASPECT_RATIO
    ? data.requestAspectRatio
    : model.defaultAspectRatio;
  if (isCharacterNode) {
    if (structuredCharacterPrompt.trim()) {
      useCanvasStore.getState().updateNodeData(node.id, {
        prompt: structuredCharacterPrompt,
      } as Partial<ImageEditNodeData>);
    }
    const cacheKey = buildCharacterCacheKey(prompt, model.id, model.providerId, baseExtraParams, selectedResolution.value, aspectRatio);
    const cached = getCharacterCacheEntry(cacheKey);
    if (cached?.imageUrl) {
      useCanvasStore.getState().updateNodeData(node.id, {
        imageUrl: cached.imageUrl,
        previewImageUrl: null,
        isGenerating: false,
        generationStartedAt: null,
        generationError: null,
        characterCacheHit: true,
        characterCacheKey: cacheKey,
      });
      return;
    }
    useCanvasStore.getState().updateNodeData(node.id, {
      characterCacheHit: false,
      characterCacheKey: cacheKey,
    });
  }
  const referenceImages = uniqueStrings([
    ...graphImageResolver.collectInputImages(
      node.id,
      useCanvasStore.getState().nodes,
      useCanvasStore.getState().edges
    ),
    ...upstreamPayload.images,
  ]);
  const request = model.resolveRequest({ referenceImageCount: referenceImages.length, resolution: selectedResolution.value });
  const extraParams = buildProviderRuntimeExtraParams({
    providerId: model.providerId,
    providerApiKey,
    requestModel: request.requestModel,
    mediaType: 'image',
    extraParams: baseExtraParams,
  });

  await submitNodeJob({
    node,
    prompt,
    providerId: model.providerId,
    providerApiKey,
    requestModel: request.requestModel,
    size: selectedResolution.value,
    aspectRatio,
    sourceType: 'imageEdit',
    extraParams,
    referenceImages,
    generationDurationMs: model.expectedDurationMs ?? 60000,
  });
}

async function runStoryboardNode(node: CanvasNode): Promise<void> {
  const data = node.data as StoryboardGenNodeData & { prompt?: string };
  const { nodes, edges, updateNodeData } = useCanvasStore.getState();
  const upstreamPayload = collectUpstreamPayload(node.id, nodes, edges);
  const scriptShotPrompts = upstreamPayload.scripts[0]?.shots
    ?.map((shot) => buildShotVisualPrompt(shot))
    .filter((prompt) => prompt.trim().length > 0)
    ?? [];
  const frameSourcePrompts = scriptShotPrompts.length > 0
    ? scriptShotPrompts
    : (data.frames ?? []).map((frame) => frame.description ?? '');
  const framePrompts = frameSourcePrompts
    .map((frame, index) => {
      const description = frame.trim();
      return description ? `${index + 1}. ${description}` : '';
    })
    .filter(Boolean)
    .join('\n');
  const characterConsistencyHint = upstreamPayload.images.length > 0
    ? `请参考上游角色设定图保持人物五官、发型、服装和气质一致。参考图数量：${upstreamPayload.images.length}`
    : '';
  const basePrompt = [data.prompt?.trim(), characterConsistencyHint, framePrompts].filter(Boolean).join('\n\n');
  const settings = useSettingsStore.getState();
  const rawPrompt = resolveWorkflowPrompt(node, basePrompt, '上游剧本/角色设定');
  const prompt = isDramaWorkflowStyleEnabled(data)
    ? appendDramaWorkflowStyle(rawPrompt, settings.globalImageStyle?.prompt)
    : rawPrompt;
  if (!prompt.trim()) {
    markNodeFailed(node.id, '分镜提示词为空，无法运行。');
    return;
  }

  const customProviders = settings.customApiProviders;
  const model = getImageModel(data.model || DEFAULT_IMAGE_MODEL_ID, customProviders, settings.providerEnabled);
  const providerApiKey = resolveProviderApiKey(model.providerId);
  const baseExtraParams = {
    ...(model.defaultExtraParams ?? {}),
    ...(data.extraParams ?? {}),
  };
  const selectedResolution = resolveImageModelResolution(model, data.size, { extraParams: baseExtraParams });
  const aspectRatio = data.requestAspectRatio && data.requestAspectRatio !== AUTO_REQUEST_ASPECT_RATIO
    ? data.requestAspectRatio
    : model.defaultAspectRatio;
  const referenceImages = uniqueStrings([
    ...graphImageResolver.collectInputImages(node.id, nodes, edges),
    ...upstreamPayload.images,
  ]);
  const request = model.resolveRequest({ referenceImageCount: referenceImages.length, resolution: selectedResolution.value });
  const extraParams = buildProviderRuntimeExtraParams({
    providerId: model.providerId,
    providerApiKey,
    requestModel: request.requestModel,
    mediaType: 'image',
    extraParams: baseExtraParams,
  });

  if (scriptShotPrompts.length > 0) {
    const grid = resolveStoryboardGrid(scriptShotPrompts.length);
    updateNodeData(node.id, {
      gridRows: grid.rows,
      gridCols: grid.cols,
      frames: scriptShotPrompts.slice(0, grid.rows * grid.cols).map((description, index) => ({
        id: `workflow-shot-${index + 1}`,
        description,
        referenceIndex: null,
      })),
    } as Partial<StoryboardGenNodeData>);
  }

  updateNodeData(node.id, {
    generationStoryboardMetadata: {
      gridRows: scriptShotPrompts.length > 0 ? resolveStoryboardGrid(scriptShotPrompts.length).rows : Math.max(1, Math.round(data.gridRows || 1)),
      gridCols: scriptShotPrompts.length > 0 ? resolveStoryboardGrid(scriptShotPrompts.length).cols : Math.max(1, Math.round(data.gridCols || 1)),
      frameNotes: frameSourcePrompts,
    },
  } as Partial<StoryboardGenNodeData>);

  await submitNodeJob({
    node,
    prompt,
    providerId: model.providerId,
    providerApiKey,
    requestModel: request.requestModel,
    size: selectedResolution.value,
    aspectRatio,
    sourceType: 'storyboardGen',
    extraParams,
    referenceImages,
    generationDurationMs: model.expectedDurationMs ?? 90000,
  });
}

function resolveStoryboardGrid(frameCount: number): { rows: number; cols: number } {
  const safeCount = Math.max(1, Math.min(9, Math.round(frameCount)));
  const cols = Math.min(3, Math.ceil(Math.sqrt(safeCount)));
  const rows = Math.min(3, Math.ceil(safeCount / cols));
  return { rows, cols };
}

async function runVideoNode(node: CanvasNode): Promise<void> {
  const data = node.data as VideoGenNodeData;
  const settings = useSettingsStore.getState();
  const graphState = useCanvasStore.getState();
  const upstreamPayload = collectDirectUpstreamPayload(
    node.id,
    graphState.nodes,
    graphState.edges
  );
  const rawPrompt = buildPromptWithUpstream(data.prompt ?? '', upstreamPayload, '上一级分镜/角色设定').trim();
  const prompt = isDramaWorkflowStyleEnabled(data)
    ? appendDramaWorkflowStyle(rawPrompt, settings.globalImageStyle?.prompt)
    : rawPrompt;
  if (!prompt.trim()) {
    markNodeFailed(node.id, '提示词为空，无法运行。');
    return;
  }

  const customProviders = settings.customApiProviders;
  const model = getVideoModel(data.model || DEFAULT_VIDEO_MODEL_ID, customProviders, settings.providerEnabled);
  const providerApiKey = resolveProviderApiKey(model.providerId);
  const baseExtraParams = {
    ...(model.defaultExtraParams ?? {}),
    ...(data.extraParams ?? {}),
  };
  const referenceImages = uniqueStrings([
    ...graphImageResolver.collectInputImages(
      node.id,
      graphState.nodes,
      graphState.edges
    ),
    ...upstreamPayload.images,
  ]);
  const referenceVideos = uniqueStrings(upstreamPayload.videos);
  const referenceAudios = uniqueStrings(upstreamPayload.audios);
  const mediaExtraParams = {
    ...(referenceVideos[0] ? {
      video: referenceVideos[0],
      video_url: referenceVideos[0],
      reference_video: referenceVideos[0],
      reference_videos: referenceVideos,
    } : {}),
    ...(referenceAudios[0] ? {
      audio: referenceAudios[0],
      audio_url: referenceAudios[0],
      reference_audio: referenceAudios[0],
      reference_audios: referenceAudios,
    } : {}),
  };
  const selectedResolution = (
    model.resolutions.find(item => item.value === data.size)?.value ?? model.defaultResolution
  );
  const request = model.resolveRequest({ referenceImageCount: referenceImages.length, resolution: selectedResolution });
  const extraParams = buildProviderRuntimeExtraParams({
    providerId: model.providerId,
    providerApiKey,
    requestModel: request.requestModel,
    mediaType: 'video',
    extraParams: {
      ...baseExtraParams,
      ...mediaExtraParams,
      ...(model.providerId === 'jik' ? {
        duration_seconds: data.durationSeconds ?? model.defaultDurationSeconds,
        video_generation_mode: data.generationMode ?? model.defaultGenerationMode,
      } : {}),
    },
  });
  const aspectRatio = data.requestAspectRatio && data.requestAspectRatio !== AUTO_REQUEST_ASPECT_RATIO
    ? data.requestAspectRatio
    : model.defaultAspectRatio;

  await submitNodeJob({
    node,
    prompt,
    providerId: model.providerId,
    providerApiKey,
    requestModel: request.requestModel,
    size: selectedResolution,
    aspectRatio,
    sourceType: 'videoGen',
    extraParams,
    referenceImages,
    referenceVideos,
    referenceAudios,
    generationDurationMs: model.expectedDurationMs ?? 120000,
  });
}

async function runAudioNode(node: CanvasNode): Promise<void> {
  const data = node.data as AudioGenNodeData;
  const upstreamPayload = collectUpstreamPayload(
    node.id,
    useCanvasStore.getState().nodes,
    useCanvasStore.getState().edges
  );
  const basePrompt = [
    data.prompt?.trim(),
    upstreamPayload.dialogues.length > 0
      ? `上游台词/旁白：\n${upstreamPayload.dialogues.join('\n\n')}`
      : '',
  ].filter(Boolean).join('\n\n');
  const prompt = upstreamPayload.dialogues.length > 0
    ? basePrompt
    : resolveWorkflowPrompt(node, data.prompt, '上游台词/剧本内容');
  if (!prompt.trim()) {
    markNodeFailed(node.id, '提示词为空，无法运行。');
    return;
  }

  const settings = useSettingsStore.getState();
  const customProviders = settings.customApiProviders;
  const model = getAudioModel(data.model || DEFAULT_AUDIO_MODEL_ID, customProviders, settings.providerEnabled);
  const providerApiKey = resolveProviderApiKey(model.providerId);
  const request = model.resolveRequest({ referenceImageCount: 0 });
  const referenceAudios = uniqueStrings(upstreamPayload.audios);
  const extraParams = buildProviderRuntimeExtraParams({
    providerId: model.providerId,
    providerApiKey,
    requestModel: request.requestModel,
    mediaType: 'audio',
    extraParams: {
      ...(model.defaultExtraParams ?? {}),
      ...(referenceAudios[0] ? {
        audio: referenceAudios[0],
        audio_url: referenceAudios[0],
        reference_audio: referenceAudios[0],
        reference_audios: referenceAudios,
      } : {}),
    },
  });

  await submitNodeJob({
    node,
    prompt,
    providerId: model.providerId,
    providerApiKey,
    requestModel: request.requestModel,
    size: '1K',
    aspectRatio: '1:1',
    sourceType: 'audioGen',
    extraParams,
    referenceAudios,
    generationDurationMs: model.expectedDurationMs ?? 60000,
  });
}

async function submitNodeJob(input: {
  node: CanvasNode;
  prompt: string;
  providerId: string;
  providerApiKey: string;
  requestModel: string;
  size: string;
  aspectRatio: string;
  sourceType: GenerationDebugContext['sourceType'];
  extraParams: Record<string, unknown>;
  referenceImages?: string[];
  referenceVideos?: string[];
  referenceAudios?: string[];
  generationDurationMs: number;
}): Promise<void> {
  if (!input.providerApiKey) {
    markNodeFailed(input.node.id, '缺少 API Key，请先在设置里填写供应商密钥。');
    return;
  }

  const updateNodeData = useCanvasStore.getState().updateNodeData;
  const runtimeDiagnostics = await getRuntimeDiagnostics();
  const generationStartedAt = Date.now();
  updateNodeData(input.node.id, {
    isGenerating: true,
    generationStartedAt,
    generationDurationMs: input.generationDurationMs,
    generationError: null,
  });

  if (
    input.providerId !== 'runninghub'
    || input.extraParams.runninghub_model_api !== true
  ) {
    await canvasAiGateway.setApiKey(input.providerId, input.providerApiKey);
  }
  const jobId = await canvasAiGateway.submitGenerateImageJob({
    prompt: input.prompt,
    model: input.requestModel,
    size: input.size,
    aspectRatio: input.aspectRatio,
    referenceImages: input.referenceImages,
    referenceVideos: input.referenceVideos,
    referenceAudios: input.referenceAudios,
    extraParams: input.extraParams,
  });

  const generationDebugContext: GenerationDebugContext = {
    sourceType: input.sourceType,
    providerId: input.providerId,
    requestModel: input.requestModel,
    requestSize: input.size,
    requestAspectRatio: input.aspectRatio,
    prompt: input.prompt,
    extraParams: input.extraParams,
    referenceImageCount: input.referenceImages?.length ?? 0,
    referenceVideoCount: input.referenceVideos?.length ?? 0,
    referenceAudioCount: input.referenceAudios?.length ?? 0,
    referenceImagePlaceholders: (input.referenceImages ?? []).map(() => '图'),
    referenceVideoPlaceholders: (input.referenceVideos ?? []).map(() => '视频'),
    referenceAudioPlaceholders: (input.referenceAudios ?? []).map(() => '音频'),
    appVersion: runtimeDiagnostics.appVersion,
    osName: runtimeDiagnostics.osName,
    osVersion: runtimeDiagnostics.osVersion,
    osBuild: runtimeDiagnostics.osBuild,
    userAgent: runtimeDiagnostics.userAgent,
  };

  updateNodeData(input.node.id, {
    generationJobId: jobId,
    generationSourceType: input.sourceType,
    generationProviderId: input.providerId,
    generationClientSessionId: CURRENT_RUNTIME_SESSION_ID,
    generationDebugContext,
  });
}

function resolveProviderApiKey(providerId: string): string {
  const state = useSettingsStore.getState();
  return getProviderApiKey(state.apiKeys, state.customApiProviders, providerId);
}

function resolveWorkflowPrompt(node: CanvasNode, basePrompt: string | undefined, label: string): string {
  const { nodes, edges } = useCanvasStore.getState();
  const upstreamPayload = collectUpstreamPayload(node.id, nodes, edges);
  return buildPromptWithUpstream(basePrompt ?? '', upstreamPayload, label).trim();
}

function uniqueStrings(values: string[]): string[] {
  return Array.from(new Set(values.filter((value) => value.trim().length > 0)));
}

function markNodeFailed(nodeId: string, message: string): void {
  useCanvasStore.getState().updateNodeData(nodeId, {
    isGenerating: false,
    generationStartedAt: null,
    generationJobId: null,
    generationError: message,
  });
}



