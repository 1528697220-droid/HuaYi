import { AlertCircle, Download, Settings2 } from 'lucide-react';
import type { ReactNode } from 'react';

import { UiInput, UiSelect, UiTextArea } from '@/components/ui';
import {
  CANVAS_NODE_TYPES,
  type CanvasNode,
  type CanvasNodeData,
  type ImageEditNodeData,
  type VideoGenNodeData,
} from '@/features/canvas/domain/canvasNodes';
import {
  getAudioModel,
  getImageModel,
  getModelProvider,
  getTextModel,
  getVideoModel,
  listAudioModels,
  listImageModels,
  listTextModels,
  listVideoModels,
} from '@/features/canvas/models';
import type { MediaModelDefinition } from '@/features/canvas/models';
import { ImageQualitySettings } from './ui/ImageQualityControl';
import { normalizeImageQuality, resetImageSelection } from './models/imageQuality';
import { renderProviderModelLabel } from '@/features/canvas/models/providerLogos';
import { useCanvasStore } from '@/stores/canvasStore';
import { useSettingsStore } from '@/stores/settingsStore';
import { resolveImageDisplayUrl } from './application/imageData';
import { collectUpstreamPayload } from './workflow/workflowData';
import { removeCharacterCacheEntry } from './workflow/characterCache';
import { getSamplePromptForNode } from './workflow/samplePrompts';
import {
  buildComposeProjectManifest,
  downloadComposeManifest,
  type ComposeProjectManifest,
  type ComposeTimelineSegment,
} from './workflow/composeManifest';
import {
  buildScriptDialogueText,
  buildShotVisualPrompt,
  parseStructuredScript,
} from './workflow/structuredScript';
import {
  getDramaProjectSettingsText,
  isDramaProjectSettingsNode,
  parseDramaProjectSettingsText,
} from './workflow/projectSettings';

export function NodeInspectorPanel() {
  const selectedNodeId = useCanvasStore((state) => state.selectedNodeId);
  const nodes = useCanvasStore((state) => state.nodes);
  const updateNodeData = useCanvasStore((state) => state.updateNodeData);
  const apiKeys = useSettingsStore((state) => state.apiKeys);
  const customApiProviders = useSettingsStore((state) => state.customApiProviders);
  const providerEnabled = useSettingsStore((state) => state.providerEnabled);
  const selectedNode = nodes.find((node) => node.id === selectedNodeId) ?? null;
  const edges = useCanvasStore((state) => state.edges);

  if (!selectedNode) {
    return (
      <aside className="pointer-events-auto absolute bottom-4 right-4 top-[194px] z-30 w-[320px] rounded-2xl border border-border-dark bg-surface-dark/95 p-4 shadow-2xl backdrop-blur">
        <div className="flex h-full flex-col items-center justify-center text-center text-text-muted">
          <Settings2 className="mb-3 h-8 w-8 opacity-50" />
          <div className="text-sm font-medium">未选择节点</div>
          <div className="mt-1 text-xs">点击画布中的短剧节点后，在这里编辑参数。</div>
        </div>
      </aside>
    );
  }

  const nodeData = selectedNode.data as Record<string, unknown>;
  const isProjectSettingsNode = isDramaProjectSettingsNode(selectedNode);
  const displayName = typeof nodeData.displayName === 'string' ? nodeData.displayName : selectedNode.id;
  const prompt = typeof nodeData.prompt === 'string' ? nodeData.prompt : '';
  const model = typeof nodeData.model === 'string' ? nodeData.model : '';
  const generationError = typeof nodeData.generationError === 'string' ? nodeData.generationError : '';
  const workflowValidationMessage = typeof nodeData.workflowValidationMessage === 'string'
    ? nodeData.workflowValidationMessage
    : '';
  const workflowValidationIssue = typeof nodeData.workflowValidationIssue === 'string'
    ? nodeData.workflowValidationIssue
    : '';
  const workflowRunStatus = typeof nodeData.workflowRunStatus === 'string'
    ? nodeData.workflowRunStatus
    : '';
  const workflowRunMessage = typeof nodeData.workflowRunMessage === 'string'
    ? nodeData.workflowRunMessage
    : '';
  const workflowRunStartedAt = typeof nodeData.workflowRunStartedAt === 'number'
    ? nodeData.workflowRunStartedAt
    : null;
  const workflowRunEndedAt = typeof nodeData.workflowRunEndedAt === 'number'
    ? nodeData.workflowRunEndedAt
    : null;
  const workflowRunOrder = typeof nodeData.workflowRunOrder === 'number'
    ? nodeData.workflowRunOrder
    : null;
  const workflowRunTotal = typeof nodeData.workflowRunTotal === 'number'
    ? nodeData.workflowRunTotal
    : null;
  const isGenerating = nodeData.isGenerating === true;
  const modelOptions = resolveModelOptions(selectedNode, customApiProviders, providerEnabled);
  const imageModel = selectedNode.type === CANVAS_NODE_TYPES.imageEdit || selectedNode.type === CANVAS_NODE_TYPES.storyboardGen
    ? getImageModel(model, customApiProviders, providerEnabled) : undefined;
  const imageParams = nodeData.extraParams as Record<string, unknown> | undefined;
  const selectedModelInfo = isProjectSettingsNode
    ? null
    : resolveSelectedModelInfo(selectedNode, customApiProviders, providerEnabled, apiKeys);
  const upstreamPayload = collectUpstreamPayload(selectedNode.id, nodes, edges);
  const incomingEdgeCount = edges.filter((edge) => edge.target === selectedNode.id).length;
  const outgoingEdgeCount = edges.filter((edge) => edge.source === selectedNode.id).length;
  const outputSummary = resolveNodeOutputSummary(nodeData);
  const composeSummary = nodeData.composeSummary && typeof nodeData.composeSummary === 'object'
    ? nodeData.composeSummary as { generatedAt?: string; projectSettings?: unknown[] }
    : null;
  const composeManifest = nodeData.composeManifest && typeof nodeData.composeManifest === 'object'
    ? nodeData.composeManifest as ComposeProjectManifest
    : null;
  const effectiveComposeManifest = selectedNode.type === CANVAS_NODE_TYPES.exportImage
    ? composeManifest ?? buildComposeProjectManifest(upstreamPayload, {
      aspectRatio: typeof nodeData.aspectRatio === 'string' ? nodeData.aspectRatio : '9:16',
    })
    : null;
  const debugContext = nodeData.generationDebugContext && typeof nodeData.generationDebugContext === 'object'
    ? nodeData.generationDebugContext as Record<string, unknown>
    : null;
  const characterCacheHit = nodeData.characterCacheHit === true;
  const characterCacheKey = typeof nodeData.characterCacheKey === 'string' ? nodeData.characterCacheKey : '';
  const textContent = typeof nodeData.content === 'string' ? nodeData.content : '';
  const imageOutputUrl = typeof nodeData.imageUrl === 'string' && nodeData.imageUrl.trim()
    ? nodeData.imageUrl
    : '';
  const previewImageOutputUrl = typeof nodeData.previewImageUrl === 'string' && nodeData.previewImageUrl.trim()
    ? nodeData.previewImageUrl
    : imageOutputUrl;
  const audioOutputUrl = typeof nodeData.audioUrl === 'string' && nodeData.audioUrl.trim()
    ? nodeData.audioUrl
    : '';
  const isVideoOutput = selectedNode.type === CANVAS_NODE_TYPES.videoGen
    || nodeData.resultKind === 'video'
    || (typeof nodeData.exportedVideoUrl === 'string' && nodeData.exportedVideoUrl.trim().length > 0);
  const videoOutputUrl = typeof nodeData.exportedVideoUrl === 'string' && nodeData.exportedVideoUrl.trim()
    ? nodeData.exportedVideoUrl
    : isVideoOutput
      ? imageOutputUrl
      : '';
  const structuredScript = selectedNode.type === CANVAS_NODE_TYPES.textGen
    ? parseStructuredScript(textContent)
    : null;

  const handleDownloadManifest = () => {
    const manifest = effectiveComposeManifest ?? buildComposeProjectManifest(upstreamPayload, {
      aspectRatio: typeof nodeData.aspectRatio === 'string' ? nodeData.aspectRatio : '9:16',
    });
    const fileName = `${displayName}-${selectedNode.id}-compose-manifest.json`.replace(/[\\/:*?"<>|]+/g, '-');
    downloadComposeManifest(manifest, fileName);
  };

  return (
    <aside className="pointer-events-auto absolute bottom-4 right-4 top-[194px] z-30 w-[320px] overflow-hidden rounded-2xl border border-border-dark bg-surface-dark/95 shadow-2xl backdrop-blur">
      <div className="border-b border-border-dark px-4 py-3">
        <div className="flex items-center justify-between gap-2">
          <div>
            <div className="text-sm font-semibold text-text-dark">节点参数</div>
            <div className="mt-1 text-xs text-text-muted">{resolveNodeTypeLabel(selectedNode)}</div>
          </div>
          <span className={`rounded-full px-2 py-1 text-[11px] ${
            isGenerating
              ? 'bg-accent/15 text-accent'
              : generationError
                ? 'bg-red-500/15 text-red-300'
                : 'bg-emerald-500/10 text-emerald-300'
          }`}>
            {isGenerating ? '运行中' : generationError ? '失败' : '就绪'}
          </span>
        </div>
      </div>

      <div className="ui-scrollbar h-[calc(100%-58px)] space-y-4 overflow-y-auto p-4">
        <label className="block text-xs text-text-muted">
          节点名称
          <UiInput
            value={displayName}
            onChange={(event) => updateNodeData(selectedNode.id, { displayName: event.target.value })}
            className="mt-1 h-9 text-sm"
          />
        </label>

        <div className="rounded-xl border border-border-dark bg-bg-dark/70 p-3">
          <div className="text-xs font-semibold text-text-dark">节点概览</div>
          <div className="mt-2 space-y-1 text-xs">
            <DebugRow label="节点 ID" value={selectedNode.id} />
            <DebugRow label="节点类型" value={resolveNodeTypeLabel(selectedNode)} />
            <DebugRow label="输入连线" value={incomingEdgeCount} />
            <DebugRow label="输出连线" value={outgoingEdgeCount} />
            <DebugRow
              label="上游素材"
              value={`${upstreamPayload.images.length} 图 / ${upstreamPayload.videos.length} 视频 / ${upstreamPayload.audios.length} 音频`}
            />
            <DebugRow label="输出状态" value={outputSummary} />
            {workflowRunStatus ? (
              <>
                <DebugRow label="工作流状态" value={resolveWorkflowRunStatusLabel(workflowRunStatus)} />
                <DebugRow
                  label="流水线顺序"
                  value={workflowRunOrder && workflowRunTotal ? `${workflowRunOrder} / ${workflowRunTotal}` : '-'}
                />
                <DebugRow
                  label="运行耗时"
                  value={resolveWorkflowRunDuration(workflowRunStartedAt, workflowRunEndedAt)}
                />
              </>
            ) : null}
          </div>
        </div>

        {workflowRunStatus ? (
          <WorkflowRunStatusCard
            status={workflowRunStatus}
            message={workflowRunMessage}
            startedAt={workflowRunStartedAt}
            endedAt={workflowRunEndedAt}
          />
        ) : null}

        {workflowValidationMessage ? (
          <WorkflowIssueCard
            issue={workflowValidationIssue}
            message={workflowValidationMessage}
            nodeTypeLabel={resolveNodeTypeLabel(selectedNode)}
          />
        ) : null}

        {isProjectSettingsNode ? (
          <ProjectSettingsInspector
            text={getDramaProjectSettingsText(nodeData)}
            onChange={(nextText) => updateNodeData(selectedNode.id, { prompt: nextText, content: '' })}
          />
        ) : null}

        {selectedModelInfo ? (
          <div className="rounded-xl border border-border-dark bg-bg-dark/70 p-3">
            <div className="flex items-center justify-between gap-2">
              <div className="text-xs font-semibold text-text-dark">AI 调用配置</div>
              <span className={`rounded-full px-2 py-0.5 text-[10px] ${
                selectedModelInfo.hasApiKey
                  ? 'bg-emerald-500/10 text-emerald-300'
                  : 'bg-amber-500/10 text-amber-300'
              }`}>
                {selectedModelInfo.hasApiKey ? 'Key 已配置' : '缺少 Key'}
              </span>
            </div>
            <div className="mt-2 space-y-1 text-xs">
              <DebugRow label="供应商" value={selectedModelInfo.providerLabel} />
              <DebugRow label="模型" value={selectedModelInfo.modelDisplayName} />
              <DebugRow label="模型类型" value={selectedModelInfo.mediaTypeLabel} />
              <DebugRow label="预估耗时" value={selectedModelInfo.eta} />
              <DebugRow label="当前模型 ID" value={selectedModelInfo.modelId} />
            </div>
            <div className="mt-3 rounded-lg border border-border-dark bg-surface-dark px-3 py-2 text-[11px] leading-5 text-text-muted">
              {selectedModelInfo.hasApiKey
                ? `此节点会调用「${selectedModelInfo.providerLabel}」下的${selectedModelInfo.mediaTypeLabel}模型，运行工作流时会按连线顺序传递上游素材。`
                : `请先在“密钥/供应商”里给「${selectedModelInfo.providerLabel}」配置 API Key，否则运行此节点会失败。`}
            </div>
          </div>
        ) : null}

        {'prompt' in nodeData && !isProjectSettingsNode ? (
          <label className="block text-xs text-text-muted">
            <div className="flex items-center justify-between gap-2">
              <span>提示词 / 输入内容</span>
              <button
                type="button"
                className="rounded border border-border-dark px-2 py-1 text-[11px] text-text-dark transition-colors hover:bg-bg-dark"
                onClick={() => updateNodeData(selectedNode.id, { prompt: getSamplePromptForNode(selectedNode) })}
              >
                填入示例
              </button>
            </div>
            <UiTextArea
              value={prompt}
              onChange={(event) => updateNodeData(selectedNode.id, { prompt: event.target.value })}
              className="mt-1 h-32 text-sm"
              placeholder="输入短剧节点提示词"
            />
          </label>
        ) : null}

        {'model' in nodeData && modelOptions.length > 0 ? (
          <label className="block text-xs text-text-muted">
            模型
            <UiSelect
              value={model || modelOptions[0]?.value}
              onChange={(event) => updateNodeData(selectedNode.id, {
                model: event.target.value,
                ...(imageModel && event.target.value !== model && { extraParams: resetImageSelection(imageParams) }),
                generationError: null,
                generationErrorDetails: null,
                analysisError: null,
                extractError: null,
                structuredScriptError: null,
              } as Partial<CanvasNodeData>)}
              className="mt-1 h-9 text-sm"
            >
              {modelOptions.map((item) => (
                <option key={item.value} value={item.value}>{item.label}</option>
              ))}
            </UiSelect>
          </label>
        ) : null}

        {imageModel && <ImageQualitySettings model={imageModel} params={imageParams}
          onSelect={(key, value) => updateNodeData(selectedNode.id, {
            extraParams: normalizeImageQuality(imageModel, { ...imageParams, [key]: value }),
          })} />}
        {isImageLikeNode(selectedNode) ? (
          <>
            <label className="block text-xs text-text-muted">
              比例
              <UiInput
                value={String(nodeData.requestAspectRatio ?? 'auto')}
                onChange={(event) =>
                  updateNodeData(selectedNode.id, {
                    requestAspectRatio: event.target.value,
                  } as Partial<ImageEditNodeData | VideoGenNodeData>)
                }
                className="mt-1 h-9 text-sm"
                placeholder="例如 16:9 / 9:16 / 1:1 / auto"
              />
            </label>
            <label className="block text-xs text-text-muted">
              画质 / 尺寸
              <UiSelect
                value={String(nodeData.size ?? '1K')}
                onChange={(event) =>
                  updateNodeData(selectedNode.id, {
                    size: event.target.value,
                  } as Partial<ImageEditNodeData | VideoGenNodeData>)
                }
                className="mt-1 h-9 text-sm"
              >
                <option value="1K">1K</option>
                <option value="2K">2K</option>
                <option value="4K">4K</option>
                <option value="720p">720p</option>
                <option value="1080p">1080p</option>
              </UiSelect>
            </label>
          </>
        ) : null}

        {generationError ? (
          <div className="rounded-xl border border-red-500/30 bg-red-500/10 p-3 text-xs leading-5 text-red-200">
            <div className="mb-1 flex items-center gap-2 font-medium">
              <AlertCircle className="h-3.5 w-3.5" />
              运行错误
            </div>
            {generationError}
          </div>
        ) : null}

        {structuredScript ? (
          <div className="rounded-xl border border-border-dark bg-bg-dark/70 p-3">
            <div className="text-xs font-semibold text-text-dark">剧本结构预览</div>
            <div className="mt-2 space-y-2 text-xs">
              <DebugRow label="标题" value={structuredScript.title ?? '-'} />
              <DebugRow label="角色数" value={structuredScript.characters?.length ?? 0} />
              <DebugRow label="场景数" value={structuredScript.scenes?.length ?? 0} />
              <DebugRow label="分镜数" value={structuredScript.shots?.length ?? 0} />
            </div>
            {structuredScript.summary ? (
              <div className="mt-3 rounded-lg border border-border-dark bg-surface-dark px-3 py-2">
                <div className="text-[11px] text-text-muted">剧情摘要</div>
                <div className="mt-1 max-h-20 overflow-y-auto text-xs leading-5 text-text-dark">
                  {structuredScript.summary}
                </div>
              </div>
            ) : null}
            {structuredScript.characters && structuredScript.characters.length > 0 ? (
              <div className="mt-3 space-y-2">
                <div className="text-[11px] font-medium text-text-muted">角色</div>
                {structuredScript.characters.slice(0, 4).map((character, index) => (
                  <div key={`${character.name ?? 'character'}-${index}`} className="rounded-lg border border-border-dark bg-surface-dark px-3 py-2">
                    <div className="text-xs font-medium text-text-dark">{character.name ?? `角色 ${index + 1}`}</div>
                    <div className="mt-1 max-h-10 overflow-hidden text-[11px] leading-5 text-text-muted">
                      {character.description ?? '暂无描述'}
                    </div>
                  </div>
                ))}
              </div>
            ) : null}
            {structuredScript.shots && structuredScript.shots.length > 0 ? (
              <div className="mt-3 space-y-2">
                <div className="text-[11px] font-medium text-text-muted">分镜提示词</div>
                {structuredScript.shots.slice(0, 5).map((shot, index) => (
                  <div key={`${shot.index ?? index}-${shot.visual_prompt ?? ''}`} className="rounded-lg border border-border-dark bg-surface-dark px-3 py-2">
                    <div className="text-[11px] text-text-muted">#{shot.index ?? index + 1}</div>
                    <div className="mt-1 max-h-16 overflow-hidden text-xs leading-5 text-text-dark">
                      {buildShotVisualPrompt(shot) || '暂无画面提示词'}
                    </div>
                  </div>
                ))}
              </div>
            ) : null}
            {buildScriptDialogueText(structuredScript).trim() ? (
              <div className="mt-3 rounded-lg border border-border-dark bg-surface-dark px-3 py-2">
                <div className="text-[11px] text-text-muted">配音台词摘要</div>
                <div className="mt-1 max-h-24 overflow-y-auto whitespace-pre-wrap text-xs leading-5 text-text-dark">
                  {buildScriptDialogueText(structuredScript)}
                </div>
              </div>
            ) : null}
          </div>
        ) : selectedNode.type === CANVAS_NODE_TYPES.textGen && textContent.trim() ? (
          <div className="rounded-xl border border-border-dark bg-bg-dark/70 p-3">
            <div className="text-xs font-semibold text-text-dark">文本输出</div>
            <div className="mt-2 max-h-40 overflow-y-auto whitespace-pre-wrap text-xs leading-5 text-text-muted">
              {textContent}
            </div>
          </div>
        ) : null}

        {videoOutputUrl ? (
          <MediaOutputPreview title="视频输出" value={videoOutputUrl} kind="video" />
        ) : imageOutputUrl ? (
          <MediaOutputPreview title="图片输出" value={previewImageOutputUrl || imageOutputUrl} kind="image" />
        ) : audioOutputUrl ? (
          <MediaOutputPreview title="音频输出" value={audioOutputUrl} kind="audio" />
        ) : null}

        {debugContext ? (
          <div className="rounded-xl border border-border-dark bg-bg-dark/70 p-3">
            <div className="text-xs font-semibold text-text-dark">运行调试信息</div>
            <div className="mt-2 space-y-1 text-xs">
              <DebugRow label="供应商" value={debugContext.providerId} />
              <DebugRow label="模型" value={debugContext.requestModel} />
              <DebugRow label="尺寸" value={debugContext.requestSize} />
              <DebugRow label="比例" value={debugContext.requestAspectRatio} />
              <DebugRow label="参考图" value={debugContext.referenceImageCount} />
            </div>
          </div>
        ) : null}

        {selectedNode.type === CANVAS_NODE_TYPES.imageEdit && displayName.includes('角色设定') ? (
          <div className={`rounded-xl border px-3 py-2 text-xs ${
            characterCacheHit
              ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-200'
              : 'border-border-dark bg-bg-dark/70 text-text-muted'
          }`}>
            <div>{characterCacheHit ? '已命中角色缓存，复用已有角色肖像。' : '角色缓存：运行成功后会自动缓存，同提示词可复用。'}</div>
            {characterCacheKey ? (
              <button
                type="button"
                className="mt-2 rounded border border-border-dark px-2 py-1 text-[11px] text-text-dark transition-colors hover:bg-bg-dark"
                onClick={() => {
                  removeCharacterCacheEntry(characterCacheKey);
                  updateNodeData(selectedNode.id, {
                    characterCacheHit: false,
                    characterCacheKey: null,
                  });
                }}
              >
                清除当前角色缓存
              </button>
            ) : null}
          </div>
        ) : null}

        {selectedNode.type === CANVAS_NODE_TYPES.exportImage ? (
          <div className="rounded-xl border border-border-dark bg-bg-dark/70 p-3">
            <div className="text-xs font-semibold text-text-dark">上游素材汇总</div>
            {composeSummary?.generatedAt ? (
              <div className="mt-1 text-[11px] text-text-muted">
                最近汇总：{new Date(composeSummary.generatedAt).toLocaleString()}
              </div>
            ) : null}
            <div className="mt-2 grid grid-cols-3 gap-2 text-center">
              <SummaryBox label="视频" count={upstreamPayload.videos.length} />
              <SummaryBox label="音频" count={upstreamPayload.audios.length} />
              <SummaryBox label="图片" count={upstreamPayload.images.length} />
            </div>
            {upstreamPayload.projectSettings.length > 0 || (composeSummary?.projectSettings?.length ?? 0) > 0 ? (
              <div className="mt-2 rounded-lg border border-accent/20 bg-accent/10 px-3 py-2 text-xs leading-5 text-accent">
                已读取短剧项目设定：{Math.max(upstreamPayload.projectSettings.length, composeSummary?.projectSettings?.length ?? 0)} 条
              </div>
            ) : null}
            <button
              type="button"
              onClick={handleDownloadManifest}
              className="mt-3 flex w-full items-center justify-center gap-1.5 rounded-lg border border-accent/40 bg-accent/10 px-3 py-2 text-xs font-medium text-accent transition-colors hover:bg-accent/20"
            >
              <Download className="h-3.5 w-3.5" />
              下载成片清单 JSON
            </button>
            {effectiveComposeManifest ? (
              <div className="mt-3 rounded-xl border border-border-dark bg-surface-dark/70 p-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="text-xs font-semibold text-text-dark">成片时间线</div>
                  <span className="rounded-full bg-accent/10 px-2 py-0.5 text-[10px] text-accent">
                    {effectiveComposeManifest.timeline.length} 段
                  </span>
                </div>
                <div className="mt-2 grid grid-cols-3 gap-2 text-center">
                  <TimelineMetaBox
                    label="比例"
                    value={effectiveComposeManifest.recommendedOutput.aspectRatio}
                  />
                  <TimelineMetaBox
                    label="分辨率"
                    value={effectiveComposeManifest.recommendedOutput.resolution}
                  />
                  <TimelineMetaBox
                    label="帧率"
                    value={`${effectiveComposeManifest.recommendedOutput.fps} FPS`}
                  />
                </div>
                <div className="mt-3 max-h-56 space-y-2 overflow-y-auto pr-1">
                  {effectiveComposeManifest.timeline.map((segment) => (
                    <ComposeTimelineSegmentPreview
                      key={`compose-segment-${segment.index}-${segment.startSeconds}`}
                      segment={segment}
                    />
                  ))}
                </div>
              </div>
            ) : null}
            <div className="mt-3 space-y-2">
              {upstreamPayload.videos.slice(0, 4).map((item, index) => (
                <AssetPathPreview key={`video-${item}-${index}`} label={`视频 ${index + 1}`} value={item} />
              ))}
              {upstreamPayload.audios.slice(0, 4).map((item, index) => (
                <AssetPathPreview key={`audio-${item}-${index}`} label={`音频 ${index + 1}`} value={item} />
              ))}
              {upstreamPayload.images.slice(0, 4).map((item, index) => (
                <AssetPathPreview key={`image-${item}-${index}`} label={`图片 ${index + 1}`} value={item} />
              ))}
              {upstreamPayload.videos.length + upstreamPayload.audios.length + upstreamPayload.images.length === 0 ? (
                <div className="rounded-lg border border-dashed border-border-dark px-3 py-2 text-xs text-text-muted">
                  暂无上游素材。请把图生视频节点、AI配音节点连到合成导出节点。
                </div>
              ) : null}
            </div>
          </div>
        ) : null}
      </div>
    </aside>
  );
}

function TimelineMetaBox({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg border border-border-dark bg-bg-dark px-2 py-2">
      <div className="truncate text-xs font-semibold text-text-dark" title={value}>{value}</div>
      <div className="mt-0.5 text-[10px] text-text-muted">{label}</div>
    </div>
  );
}

function ComposeTimelineSegmentPreview({ segment }: { segment: ComposeTimelineSegment }) {
  const mediaType = segment.videoUrl ? '视频' : segment.imageUrl ? '图片' : '占位';
  const mediaUrl = segment.videoUrl || segment.imageUrl || '';
  return (
    <div className="rounded-lg border border-border-dark bg-bg-dark px-3 py-2">
      <div className="flex items-center justify-between gap-2">
        <div className="text-xs font-medium text-text-dark">片段 {segment.index}</div>
        <div className="text-[10px] text-text-muted">
          {segment.startSeconds.toFixed(1)}s · {segment.durationSeconds.toFixed(1)}s
        </div>
      </div>
      <div className="mt-2 space-y-1 text-[11px] leading-5">
        <DebugRow label={mediaType} value={mediaUrl || '无视频/图片，导出时生成黑底'} />
        <DebugRow label="音频" value={segment.audioUrl || '无音频，导出时补静音'} />
        {segment.text ? (
          <div className="mt-1 rounded-md border border-border-dark bg-surface-dark px-2 py-1.5 text-text-muted">
            <div className="mb-0.5 text-[10px] text-text-muted">字幕/台词</div>
            <div className="max-h-12 overflow-y-auto whitespace-pre-wrap text-[11px] text-text-dark">
              {segment.text}
            </div>
          </div>
        ) : null}
      </div>
    </div>
  );
}

function SummaryBox({ label, count }: { label: string; count: number }) {
  return (
    <div className="rounded-lg bg-surface-dark px-2 py-2">
      <div className="text-base font-semibold text-text-dark">{count}</div>
      <div className="text-[11px] text-text-muted">{label}</div>
    </div>
  );
}

function ProjectSettingsInspector({
  text,
  onChange,
}: {
  text: string;
  onChange: (value: string) => void;
}) {
  const parsed = parseDramaProjectSettingsText(text);
  const rows = [
    ['剧名', parsed['短剧项目'] ?? '-'],
    ['目标集数', parsed['目标集数'] ?? '-'],
    ['单集时长', parsed['单集时长'] ?? '-'],
    ['默认比例', parsed['默认画面比例'] ?? '-'],
  ];

  return (
    <div className="rounded-xl border border-accent/30 bg-accent/10 p-3">
      <div className="flex items-center justify-between gap-2">
        <div>
          <div className="text-xs font-semibold text-accent">短剧项目配置</div>
          <div className="mt-0.5 text-[11px] text-text-muted">此节点作为全局设定，不会消耗 API 调用。</div>
        </div>
        <span className="rounded-full bg-emerald-500/10 px-2 py-0.5 text-[10px] text-emerald-300">
          全局
        </span>
      </div>
      <div className="mt-3 grid grid-cols-2 gap-2">
        {rows.map(([label, value]) => (
          <div key={label} className="rounded-lg border border-border-dark bg-surface-dark px-2 py-2">
            <div className="text-[10px] text-text-muted">{label}</div>
            <div className="mt-1 truncate text-xs font-medium text-text-dark" title={value}>{value}</div>
          </div>
        ))}
      </div>
      {parsed['默认视觉风格'] ? (
        <div className="mt-2 rounded-lg border border-border-dark bg-surface-dark px-3 py-2">
          <div className="text-[10px] text-text-muted">默认视觉风格</div>
          <div className="mt-1 max-h-14 overflow-y-auto text-xs leading-5 text-text-dark">
            {parsed['默认视觉风格']}
          </div>
        </div>
      ) : null}
      <label className="mt-3 block text-xs text-text-muted">
        项目设定原文
        <UiTextArea
          value={text}
          onChange={(event) => onChange(event.target.value)}
          className="mt-1 h-40 text-sm"
          placeholder="填写短剧项目、目标集数、单集时长、默认画面比例、默认视觉风格..."
        />
      </label>
      <div className="mt-2 rounded-lg border border-border-dark bg-surface-dark px-3 py-2 text-[11px] leading-5 text-text-muted">
        把该节点连接到小说、角色、分镜、视频、配音或合成节点后，运行工作流时会自动把这段设定置顶加入提示词。
      </div>
    </div>
  );
}

function WorkflowIssueCard({
  issue,
  message,
  nodeTypeLabel,
}: {
  issue: string;
  message: string;
  nodeTypeLabel: string;
}) {
  const suggestion = resolveWorkflowIssueSuggestion(issue, message, nodeTypeLabel);
  return (
    <div className="rounded-xl border border-yellow-500/30 bg-yellow-500/10 p-3 text-xs leading-5 text-yellow-100">
      <div className="mb-1 flex items-center gap-2 font-semibold text-yellow-200">
        <AlertCircle className="h-3.5 w-3.5" />
        运行前待配置
      </div>
      <div>{message}</div>
      <div className="mt-2 rounded-lg border border-yellow-400/20 bg-black/15 px-3 py-2 text-[11px] text-yellow-50/90">
        {suggestion}
      </div>
    </div>
  );
}

function WorkflowRunStatusCard({
  status,
  message,
  startedAt,
  endedAt,
}: {
  status: string;
  message: string;
  startedAt: number | null;
  endedAt: number | null;
}) {
  return (
    <div className={`rounded-xl border p-3 text-xs leading-5 ${resolveWorkflowRunStatusClass(status)}`}>
      <div className="flex items-center justify-between gap-2">
        <div className="font-semibold">本次工作流</div>
        <span className="rounded-full bg-black/15 px-2 py-0.5 text-[10px]">
          {resolveWorkflowRunStatusLabel(status)}
        </span>
      </div>
      <div className="mt-2 space-y-1">
        <DebugRow label="状态说明" value={message || resolveWorkflowRunStatusLabel(status)} />
        <DebugRow
          label="开始时间"
          value={startedAt ? new Date(startedAt).toLocaleTimeString() : '-'}
        />
        <DebugRow
          label="结束时间"
          value={endedAt ? new Date(endedAt).toLocaleTimeString() : '-'}
        />
        <DebugRow label="耗时" value={resolveWorkflowRunDuration(startedAt, endedAt)} />
      </div>
    </div>
  );
}

function resolveWorkflowRunStatusLabel(status: string): string {
  switch (status) {
    case 'pending':
      return '等待运行';
    case 'running':
      return '运行中';
    case 'completed':
      return '已完成';
    case 'failed':
      return '失败';
    case 'timeout':
      return '超时';
    case 'skipped':
      return '已跳过';
    default:
      return status || '-';
  }
}

function resolveWorkflowRunStatusClass(status: string): string {
  switch (status) {
    case 'running':
      return 'border-accent/30 bg-accent/10 text-accent';
    case 'completed':
      return 'border-emerald-500/30 bg-emerald-500/10 text-emerald-200';
    case 'failed':
    case 'timeout':
      return 'border-red-500/30 bg-red-500/10 text-red-200';
    case 'skipped':
    case 'pending':
      return 'border-yellow-500/30 bg-yellow-500/10 text-yellow-100';
    default:
      return 'border-border-dark bg-bg-dark/70 text-text-muted';
  }
}

function resolveWorkflowRunDuration(startedAt: number | null, endedAt: number | null): string {
  if (!startedAt) {
    return '-';
  }
  const end = endedAt ?? Date.now();
  const seconds = Math.max(0, Math.round((end - startedAt) / 1000));
  if (seconds < 60) {
    return `${seconds} 秒`;
  }
  return `${Math.floor(seconds / 60)}分${seconds % 60}秒`;
}

function resolveWorkflowIssueSuggestion(issue: string, message: string, nodeTypeLabel: string): string {
  if (issue.startsWith('apiKey:')) {
    return '处理建议：打开密钥/供应商设置，给该节点当前模型对应的供应商填写 API Key。';
  }
  if (issue.startsWith('model:')) {
    return '处理建议：在本面板的“模型”下拉框中选择可用模型，或先添加自定义 API 供应商。';
  }
  if (message.includes('缺少上游图片')) {
    return '处理建议：把角色图、分镜图或图片素材节点连到此节点左侧输入口，也可以在节点下方编辑区添加参考图。';
  }
  if (message.includes('缺少台词')) {
    return '处理建议：连接小说剧本节点，或在 AI 配音节点里直接填写台词/旁白。';
  }
  if (message.includes('缺少上游素材')) {
    return '处理建议：把图生视频、AI 配音、图片或视频素材节点连接到合成导出节点。';
  }
  return `处理建议：检查「${nodeTypeLabel}」节点的模型、提示词、上游连线和素材输入。`;
}

function DebugRow({ label, value }: { label: string; value: unknown }) {
  return (
    <div className="flex items-center justify-between gap-3">
      <span className="shrink-0 text-text-muted">{label}</span>
      <span className="min-w-0 truncate text-right text-text-dark" title={String(value ?? '-')}>
        {String(value ?? '-')}
      </span>
    </div>
  );
}

function AssetPathPreview({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg border border-border-dark bg-surface-dark px-3 py-2">
      <div className="text-[11px] text-text-muted">{label}</div>
      <div className="mt-1 truncate text-xs text-text-dark" title={value}>{value}</div>
    </div>
  );
}

function MediaOutputPreview({
  title,
  value,
  kind,
}: {
  title: string;
  value: string;
  kind: 'image' | 'video' | 'audio';
}) {
  const displayUrl = kind === 'image' || kind === 'video' ? resolveImageDisplayUrl(value) : value;
  return (
    <div className="rounded-xl border border-border-dark bg-bg-dark/70 p-3">
      <div className="flex items-center justify-between gap-2">
        <div className="text-xs font-semibold text-text-dark">{title}</div>
        <span className="rounded-full border border-white/10 bg-white/[0.04] px-2 py-0.5 text-[10px] text-text-muted">
          {kind === 'image' ? '图片' : kind === 'video' ? '视频' : '音频'}
        </span>
      </div>
      <div className="mt-2 overflow-hidden rounded-lg border border-border-dark bg-surface-dark">
        {kind === 'image' ? (
          <img
            src={displayUrl}
            alt={title}
            className="max-h-44 w-full object-contain"
            draggable={false}
          />
        ) : kind === 'video' ? (
          <video
            src={displayUrl}
            controls
            className="max-h-44 w-full bg-black object-contain"
          />
        ) : (
          <div className="px-3 py-4">
            <audio src={displayUrl} controls className="w-full" />
          </div>
        )}
      </div>
      <div className="mt-2 truncate text-[11px] text-text-muted" title={value}>
        {value}
      </div>
    </div>
  );
}

function resolveNodeOutputSummary(nodeData: Record<string, unknown>): string {
  if (typeof nodeData.content === 'string' && nodeData.content.trim()) {
    return `文本 ${nodeData.content.trim().length} 字`;
  }
  if (typeof nodeData.imageUrl === 'string' && nodeData.imageUrl.trim()) {
    const resultKind = typeof nodeData.resultKind === 'string' ? nodeData.resultKind : '';
    return resultKind === 'video' ? '视频已生成/导入' : '图片已生成/导入';
  }
  if (typeof nodeData.audioUrl === 'string' && nodeData.audioUrl.trim()) {
    return '音频已生成/导入';
  }
  if (nodeData.composeManifest && typeof nodeData.composeManifest === 'object') {
    return '成片清单已生成';
  }
  if (nodeData.isGenerating === true) {
    return '生成中';
  }
  if (typeof nodeData.generationError === 'string' && nodeData.generationError.trim()) {
    return '生成失败';
  }
  return '暂无输出';
}

function resolveNodeTypeLabel(node: CanvasNode): string {
  if (isDramaProjectSettingsNode(node)) {
    return '短剧项目设定';
  }
  switch (node.type) {
    case CANVAS_NODE_TYPES.textGen:
      return '小说剧本 / 文本生成';
    case CANVAS_NODE_TYPES.imageEdit:
      return '角色设定 / 图片生成';
    case CANVAS_NODE_TYPES.storyboardGen:
      return '文生分镜';
    case CANVAS_NODE_TYPES.videoGen:
      return '图生视频';
    case CANVAS_NODE_TYPES.audioGen:
      return 'AI 配音';
    case CANVAS_NODE_TYPES.exportImage:
      return '素材合成导出';
    default:
      return node.type;
  }
}

function resolveModelOptions(
  node: CanvasNode,
  customApiProviders: ReturnType<typeof useSettingsStore.getState>['customApiProviders'],
  providerEnabled: ReturnType<typeof useSettingsStore.getState>['providerEnabled']
): Array<{ value: string; label: ReactNode }> {
  const toOption = (model: MediaModelDefinition) => {
    const provider = getModelProvider(model.providerId, customApiProviders);
    return {
      value: model.id,
      label: renderProviderModelLabel(model.providerId, provider.label, model.displayName),
    };
  };

  if (node.type === CANVAS_NODE_TYPES.textGen) {
    return listTextModels(customApiProviders, providerEnabled).map(toOption);
  }
  if (node.type === CANVAS_NODE_TYPES.imageEdit || node.type === CANVAS_NODE_TYPES.storyboardGen) {
    return listImageModels(customApiProviders, providerEnabled).map(toOption);
  }
  if (node.type === CANVAS_NODE_TYPES.videoGen) {
    return listVideoModels(customApiProviders, providerEnabled).map(toOption);
  }
  if (node.type === CANVAS_NODE_TYPES.audioGen) {
    return listAudioModels(customApiProviders, providerEnabled).map(toOption);
  }
  return [];
}

function resolveSelectedModelInfo(
  node: CanvasNode,
  customApiProviders: ReturnType<typeof useSettingsStore.getState>['customApiProviders'],
  providerEnabled: ReturnType<typeof useSettingsStore.getState>['providerEnabled'],
  apiKeys: ReturnType<typeof useSettingsStore.getState>['apiKeys']
): {
  providerLabel: string;
  modelDisplayName: string;
  modelId: string;
  mediaTypeLabel: string;
  eta: string;
  hasApiKey: boolean;
} | null {
  const nodeData = node.data as Record<string, unknown>;
  const modelId = typeof nodeData.model === 'string' ? nodeData.model : '';
  if (!modelId) {
    return null;
  }

  const model = resolveSelectedModel(node, modelId, customApiProviders, providerEnabled);
  if (!model?.id) {
    return null;
  }

  const provider = getModelProvider(model.providerId, customApiProviders);
  return {
    providerLabel: provider.label,
    modelDisplayName: model.displayName,
    modelId: model.id,
    mediaTypeLabel: resolveMediaTypeLabel(model.mediaType),
    eta: model.eta || (model.expectedDurationMs ? `${Math.ceil(model.expectedDurationMs / 1000)} 秒` : '未知'),
    hasApiKey: Boolean((apiKeys[model.providerId] ?? '').trim()),
  };
}

function resolveSelectedModel(
  node: CanvasNode,
  modelId: string,
  customApiProviders: ReturnType<typeof useSettingsStore.getState>['customApiProviders'],
  providerEnabled: ReturnType<typeof useSettingsStore.getState>['providerEnabled']
): MediaModelDefinition | null {
  if (node.type === CANVAS_NODE_TYPES.textGen) {
    return getTextModel(modelId, customApiProviders, providerEnabled);
  }
  if (node.type === CANVAS_NODE_TYPES.imageEdit || node.type === CANVAS_NODE_TYPES.storyboardGen) {
    return getImageModel(modelId, customApiProviders, providerEnabled);
  }
  if (node.type === CANVAS_NODE_TYPES.videoGen) {
    return getVideoModel(modelId, customApiProviders, providerEnabled);
  }
  if (node.type === CANVAS_NODE_TYPES.audioGen) {
    return getAudioModel(modelId, customApiProviders, providerEnabled);
  }
  return null;
}

function resolveMediaTypeLabel(mediaType: MediaModelDefinition['mediaType']): string {
  switch (mediaType) {
    case 'text':
      return '语言模型';
    case 'image':
      return '图片模型';
    case 'video':
      return '视频模型';
    case 'audio':
      return '音频模型';
    default:
      return '未知模型';
  }
}

function isImageLikeNode(node: CanvasNode): node is CanvasNode & {
  data: ImageEditNodeData | VideoGenNodeData;
} {
  return node.type === CANVAS_NODE_TYPES.imageEdit
    || node.type === CANVAS_NODE_TYPES.storyboardGen
    || node.type === CANVAS_NODE_TYPES.videoGen;
}

