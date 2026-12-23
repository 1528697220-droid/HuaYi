import { memo, useCallback, useEffect, useMemo, useState } from 'react';
import {
  Handle,
  Position,
  useViewport,
  useUpdateNodeInternals,
  type NodeProps,
} from '@xyflow/react';
import { AlertTriangle, Download, FileVideo, History, Image as ImageIcon, Mic2, Sparkles } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { RetrieveImageButton } from './RetrieveImageButton';

import {
  CANVAS_NODE_TYPES,
  DEFAULT_ASPECT_RATIO,
  isImportedAssetImage,
  EXPORT_RESULT_NODE_MIN_WIDTH,
  EXPORT_RESULT_NODE_MIN_HEIGHT,
  type CanvasNodeType,
  type ExportImageNodeData,
  type ImageEditNodeData,
} from '@/features/canvas/domain/canvasNodes';
import {
  MEDIA_CARD_DEFAULT_WIDTH,
  resolveMediaCardDisplaySize,
  resolveResizeMinConstraintsByAspect,
} from '@/features/canvas/application/imageNodeSizing';
import {
  resolveCanvasLodImageDisplayUrl,
  resolveImageDisplayUrl,
} from '@/features/canvas/application/imageData';
import { resolveNodeDisplayName } from '@/features/canvas/domain/nodeDisplay';
import { NodeHeader, NODE_HEADER_FLOATING_POSITION_CLASS } from '@/features/canvas/ui/NodeHeader';
import { NodeResizeHandle } from '@/features/canvas/ui/NodeResizeHandle';
import { NodeStatusBadge } from '@/features/canvas/ui/NodeStatusBadge';
import { CanvasNodeImage } from '@/features/canvas/ui/CanvasNodeImage';
import { ImageActionToolbar } from '@/features/canvas/ui/imageActions/ImageActionToolbar';
import { useCanvasStore } from '@/stores/canvasStore';
import {
  downloadComposeManifest,
  downloadComposePreviewHtml,
  type ComposeProjectManifest,
} from '@/features/canvas/workflow/composeManifest';
import { createComposeMp4JobApi, getComposeMp4JobApi } from '@/api/composeApi';
import { useAuthStore } from '@/stores/authStore';
import { ComposeExportHistoryDialog } from '@/features/canvas/workflow/ComposeExportHistoryDialog';

type ImageNodeProps = NodeProps & {
  id: string;
  data: ImageEditNodeData | ExportImageNodeData;
  selected?: boolean;
};

function resolveNodeDimension(value: number | undefined, fallback: number): number {
  if (typeof value === 'number' && Number.isFinite(value) && value > 1) {
    return Math.round(value);
  }
  return fallback;
}

function getComposeSummary(data: ExportImageNodeData | ImageEditNodeData): {
  videos: unknown[];
  audios: unknown[];
  images: unknown[];
  texts: unknown[];
  generatedAt?: string;
} | null {
  const summary = (data as { composeSummary?: unknown }).composeSummary;
  if (!summary || typeof summary !== 'object') {
    return null;
  }
  const value = summary as {
    videos?: unknown[];
    audios?: unknown[];
    images?: unknown[];
    texts?: unknown[];
    generatedAt?: string;
  };
  return {
    videos: Array.isArray(value.videos) ? value.videos : [],
    audios: Array.isArray(value.audios) ? value.audios : [],
    images: Array.isArray(value.images) ? value.images : [],
    texts: Array.isArray(value.texts) ? value.texts : [],
    generatedAt: typeof value.generatedAt === 'string' ? value.generatedAt : undefined,
  };
}

function getComposeManifest(data: ExportImageNodeData | ImageEditNodeData): ComposeProjectManifest | null {
  const manifest = (data as { composeManifest?: unknown }).composeManifest;
  if (!manifest || typeof manifest !== 'object') {
    return null;
  }
  return manifest as ComposeProjectManifest;
}

export const ImageNode = memo(({ id, data, selected, type, width, height }: ImageNodeProps) => {
  const { t } = useTranslation();
  const updateNodeInternals = useUpdateNodeInternals();
  const { zoom } = useViewport();
  const setSelectedNode = useCanvasStore((state) => state.setSelectedNode);
  const updateNodeData = useCanvasStore((state) => state.updateNodeData);
  const token = useAuthStore((state) => state.token);
  const [now, setNow] = useState(() => Date.now());
  const [isExportingMp4, setIsExportingMp4] = useState(false);
  const [exportMp4Message, setExportMp4Message] = useState<string | null>(null);
  const [showExportHistory, setShowExportHistory] = useState(false);
  const [isTitleEditing, setIsTitleEditing] = useState(false);
  const isExportResultNode = type === CANVAS_NODE_TYPES.exportImage;
  const composeSummary = isExportResultNode ? getComposeSummary(data) : null;
  const composeManifest = isExportResultNode ? getComposeManifest(data) : null;
  const exportedVideoUrl =
    typeof (data as { exportedVideoUrl?: unknown }).exportedVideoUrl === 'string'
      ? (data as { exportedVideoUrl?: string }).exportedVideoUrl
      : null;
  const isGenerating = typeof data.isGenerating === 'boolean' ? data.isGenerating : false;
  const generationError =
    typeof (data as { generationError?: unknown }).generationError === 'string'
      ? ((data as { generationError?: string }).generationError ?? '').trim()
      : '';
  const hasGenerationError =
    isExportResultNode && !isGenerating && !data.imageUrl && generationError.length > 0;
  const generationStartedAt =
    typeof data.generationStartedAt === 'number' ? data.generationStartedAt : null;
  const generationDurationMs =
    typeof data.generationDurationMs === 'number' ? data.generationDurationMs : 60000;
  const resolvedAspectRatio = data.aspectRatio || DEFAULT_ASPECT_RATIO;
  const compactSize = resolveMediaCardDisplaySize(resolvedAspectRatio, {
    width: MEDIA_CARD_DEFAULT_WIDTH,
    minWidth: EXPORT_RESULT_NODE_MIN_WIDTH,
    minHeight: EXPORT_RESULT_NODE_MIN_HEIGHT,
  });
  const isSizeManuallyAdjusted = data.isSizeManuallyAdjusted === true;
  const resizeConstraints = resolveResizeMinConstraintsByAspect(resolvedAspectRatio, {
    minWidth: EXPORT_RESULT_NODE_MIN_WIDTH,
    minHeight: EXPORT_RESULT_NODE_MIN_HEIGHT,
  });
  const resizeMinWidth = resizeConstraints.minWidth;
  const resizeMinHeight = resizeConstraints.minHeight;
  const resolvedWidth = isSizeManuallyAdjusted ? resolveNodeDimension(width, compactSize.width) : compactSize.width;
  const resolvedHeight = isSizeManuallyAdjusted ? resolveNodeDimension(height, compactSize.height) : compactSize.height;
  const resolvedTitle = useMemo(
    () => resolveNodeDisplayName(type as CanvasNodeType, data),
    [data, type]
  );

  useEffect(() => {
    updateNodeInternals(id);
  }, [id, resolvedHeight, resolvedWidth, updateNodeInternals]);

  useEffect(() => {
    if (!isGenerating) {
      return;
    }

    const timer = window.setInterval(() => {
      setNow(Date.now());
    }, 120);

    return () => {
      window.clearInterval(timer);
    };
  }, [isGenerating]);

  const simulatedProgress = useMemo(() => {
    if (!isGenerating) {
      return 0;
    }

    const startedAt = generationStartedAt ?? Date.now();
    const duration = Math.max(1000, generationDurationMs);
    const elapsed = Math.max(0, now - startedAt);

    return Math.min(elapsed / duration, 0.96);
  }, [generationDurationMs, generationStartedAt, isGenerating, now]);

  const waitedMinutes = useMemo(() => {
    if (!isGenerating || generationStartedAt === null) {
      return 0;
    }

    const elapsed = Math.max(0, now - generationStartedAt);
    return Math.floor(elapsed / 60000);
  }, [generationStartedAt, isGenerating, now]);

  const waitingResultText = useMemo(() => {
    if (!isExportResultNode) {
      return t('node.imageNode.selectToEdit');
    }

    if (!isGenerating || waitedMinutes < 2) {
      return t('node.imageNode.waitingResult');
    }

    return t('node.imageNode.waitingResultDelayed', { minutes: waitedMinutes });
  }, [isExportResultNode, isGenerating, t, waitedMinutes]);

  const imageSource = useMemo(() => {
    return resolveCanvasLodImageDisplayUrl({
      imageUrl: data.imageUrl,
      previewImageUrl: data.previewImageUrl,
      zoom,
      forceOriginal: selected,
      disablePreviewImage: data.disablePreviewImage,
    });
  }, [data.disablePreviewImage, data.imageUrl, data.previewImageUrl, selected, zoom]);

  // 获取原图 URL 用于查看器
  const originalImageUrl = useMemo(() => {
    if (!data.imageUrl) return null;
    return resolveImageDisplayUrl(data.imageUrl);
  }, [data.imageUrl]);

  // 当前展示图片（含导入图片）的真实像素尺寸，在节点头部显示「2560×1440」这类标注。
  const [imagePixelSize, setImagePixelSize] = useState<{ width: number; height: number } | null>(null);
  useEffect(() => {
    const source = (data.imageUrl || data.previewImageUrl || '').trim();
    if (!source) {
      setImagePixelSize(null);
      return;
    }
    let cancelled = false;
    const probe = new Image();
    probe.onload = () => {
      if (cancelled) return;
      if (probe.naturalWidth > 0 && probe.naturalHeight > 0) {
        setImagePixelSize({ width: probe.naturalWidth, height: probe.naturalHeight });
      } else {
        setImagePixelSize(null);
      }
    };
    probe.onerror = () => {
      if (!cancelled) setImagePixelSize(null);
    };
    probe.src = resolveImageDisplayUrl(source);
    return () => {
      cancelled = true;
    };
  }, [data.imageUrl, data.previewImageUrl]);

  const handleDownloadComposeManifest = useCallback((event: React.MouseEvent<HTMLButtonElement>) => {
    event.stopPropagation();
    if (!composeManifest) {
      return;
    }
    const safeTitle = `${resolvedTitle || 'short-drama'}-${id}`.replace(/[\\/:*?"<>|]+/g, '-');
    downloadComposeManifest(composeManifest, `${safeTitle}-compose-manifest.json`);
  }, [composeManifest, id, resolvedTitle]);

  const handleDownloadComposePreviewHtml = useCallback((event: React.MouseEvent<HTMLButtonElement>) => {
    event.stopPropagation();
    if (!composeManifest) {
      return;
    }
    const safeTitle = `${resolvedTitle || 'short-drama'}-${id}`.replace(/[\\/:*?"<>|]+/g, '-');
    downloadComposePreviewHtml(composeManifest, `${safeTitle}-preview.html`);
  }, [composeManifest, id, resolvedTitle]);

  const handleExportComposeMp4 = useCallback(async (event: React.MouseEvent<HTMLButtonElement>) => {
    event.stopPropagation();
    if (!composeManifest) {
      return;
    }
    if (!token || token === 'dev-local-token') {
      setExportMp4Message('请使用后端登录后再导出 MP4。');
      return;
    }
    setIsExportingMp4(true);
    setExportMp4Message(null);
    try {
      const job = await createComposeMp4JobApi(token, composeManifest);
      setExportMp4Message(`MP4 导出任务已创建：${job.job_id.slice(0, 8)}，正在等待结果...`);
      let result = null;
      for (let attempt = 0; attempt < 240; attempt += 1) {
        await new Promise((resolve) => window.setTimeout(resolve, 1500));
        const status = await getComposeMp4JobApi(token, job.job_id);
        setExportMp4Message(status.message || `MP4 导出中：${status.status}`);
        if (status.status === 'succeeded' && status.result) {
          result = status.result;
          break;
        }
        if (status.status === 'failed') {
          throw new Error(status.error || status.message || 'MP4 导出失败。');
        }
      }
      if (!result) {
        throw new Error('MP4 导出超时，请稍后在后端导出目录查看。');
      }
      updateNodeData(id, {
        exportedVideoUrl: result.url,
        exportedVideoPath: result.path,
        exportedVideoFilename: result.filename,
        exportedVideoWarnings: result.warnings,
      });
      setExportMp4Message(`MP4 已导出：${result.filename}`);
    } catch (error) {
      setExportMp4Message(error instanceof Error ? error.message : String(error));
    } finally {
      setIsExportingMp4(false);
    }
  }, [composeManifest, id, token, updateNodeData]);

  return (
    <div
      data-canvas-media-node="true"
      className={`
        group relative overflow-visible rounded-xl border bg-transparent p-0 transition-colors duration-150
        ${hasGenerationError
          ? (selected
            ? 'border-red-400 shadow-[0_0_0_1px_rgba(248,113,113,0.42)]'
            : 'border-red-500/70 bg-[rgba(127,29,29,0.12)] hover:border-red-400/80 dark:border-red-500/70 dark:hover:border-red-400/80')
          : selected
          ? 'border-accent shadow-[0_0_0_1px_rgba(59,130,246,0.32)]'
          : 'border-[rgba(15,23,42,0.22)] hover:border-[rgba(15,23,42,0.34)] dark:border-[rgba(255,255,255,0.22)] dark:hover:border-[rgba(255,255,255,0.34)]'}
      `}
      style={{ width: resolvedWidth, height: resolvedHeight }}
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
        icon={isExportResultNode
          ? <ImageIcon className="h-4 w-4" />
          : <Sparkles className="h-4 w-4" />}
        titleText={resolvedTitle}
        titleClassName="inline-block max-w-none overflow-visible whitespace-nowrap align-bottom"
        rightSlot={
          data.imageUrl || data.previewImageUrl ? (
            <div className="flex items-center gap-1.5">
              {imagePixelSize && (
                <span
                  className="text-[10px] font-medium leading-none tabular-nums text-white/45"
                  title="图片像素尺寸"
                >
                  {imagePixelSize.width}×{imagePixelSize.height}
                </span>
              )}
              <span
                className="inline-flex h-5 items-center gap-1 rounded-full border border-emerald-400/30 bg-emerald-400/10 px-1.5 text-[10px] font-medium leading-none text-emerald-300 shadow-sm backdrop-blur"
                title="节点状态：图片"
              >
                <ImageIcon className="h-3 w-3" />
                图片
              </span>
            </div>
          ) : (
            <NodeStatusBadge data={data as unknown as Record<string, unknown>} preferredKind="image" />
          )
        }
        editable
        onTitleChange={(nextTitle) => updateNodeData(id, { displayName: nextTitle })}
        onTitleEditingChange={setIsTitleEditing}
      />
      {selected && !isTitleEditing && isExportResultNode && isImportedAssetImage(data) && (
        <ImageActionToolbar id={id} data={data} title={resolvedTitle} source={data.imageUrl}
          downloadName={typeof data.sourceFileName === 'string' ? data.sourceFileName : resolvedTitle} />
      )}

      <div
        className={`relative h-full w-full overflow-hidden rounded-xl border border-[rgba(255,255,255,0.24)] ${hasGenerationError ? 'bg-[rgba(127,29,29,0.2)]' : 'bg-bg-dark/60'}`}
      >
        {isExportResultNode && data.generationUnconfirmed === true && <div className="absolute bottom-1 right-1 z-10">
          <RetrieveImageButton id={id} data={data} />
        </div>}
        {data.imageUrl ? (
          <CanvasNodeImage
            src={imageSource ?? ''}
            alt={isExportResultNode ? t('node.imageNode.resultAlt') : t('node.imageNode.generatedAlt')}
            viewerSourceUrl={originalImageUrl}
            className="h-full w-full object-contain"
          />
        ) : hasGenerationError ? (
          <div className="flex h-full w-full flex-col items-center justify-center gap-2 px-4 text-red-300">
            <AlertTriangle className="h-7 w-7 opacity-90" />
            <span className="text-center text-[12px] font-medium leading-5 text-red-200">
              {t('node.imageNode.generationFailed')}
            </span>
            <span className="max-h-[88px] overflow-y-auto break-words text-center text-[11px] leading-5 text-red-200/90">
              {generationError}
            </span>
          </div>
        ) : composeSummary ? (
          <div className="flex h-full w-full flex-col justify-center gap-3 p-4 text-text-dark">
            <div className="flex items-center justify-center gap-2 text-sm font-semibold">
              <FileVideo className="h-4 w-4 text-accent" />
              成片素材清单
            </div>
            <div className="grid grid-cols-3 gap-2 text-center">
              <div className="rounded-xl border border-border-dark bg-surface-dark/80 px-2 py-3">
                <FileVideo className="mx-auto mb-1 h-4 w-4 text-accent" />
                <div className="text-lg font-semibold">{composeSummary.videos.length}</div>
                <div className="text-[11px] text-text-muted">视频</div>
              </div>
              <div className="rounded-xl border border-border-dark bg-surface-dark/80 px-2 py-3">
                <Mic2 className="mx-auto mb-1 h-4 w-4 text-accent" />
                <div className="text-lg font-semibold">{composeSummary.audios.length}</div>
                <div className="text-[11px] text-text-muted">音频</div>
              </div>
              <div className="rounded-xl border border-border-dark bg-surface-dark/80 px-2 py-3">
                <ImageIcon className="mx-auto mb-1 h-4 w-4 text-accent" />
                <div className="text-lg font-semibold">{composeSummary.images.length}</div>
                <div className="text-[11px] text-text-muted">图片</div>
              </div>
            </div>
            <div className="rounded-lg border border-dashed border-border-dark px-3 py-2 text-center text-[11px] leading-5 text-text-muted">
              已汇总上游素材，并生成成片工程清单。
              {composeSummary.generatedAt ? (
                <div className="mt-1">汇总时间：{new Date(composeSummary.generatedAt).toLocaleString()}</div>
              ) : null}
            </div>
            {composeManifest ? (
              <div className="flex flex-wrap justify-center gap-2">
                <button
                  type="button"
                  onClick={handleDownloadComposeManifest}
                  className="nodrag flex items-center gap-1.5 rounded-full border border-accent/40 bg-accent/10 px-3 py-1.5 text-xs font-medium text-accent transition-colors hover:bg-accent/20"
                >
                  <Download className="h-3.5 w-3.5" />
                  下载清单 JSON
                </button>
                <button
                  type="button"
                  onClick={handleDownloadComposePreviewHtml}
                  className="nodrag flex items-center gap-1.5 rounded-full border border-accent/40 bg-accent/10 px-3 py-1.5 text-xs font-medium text-accent transition-colors hover:bg-accent/20"
                >
                  <Download className="h-3.5 w-3.5" />
                  下载预览 HTML
                </button>
                <button
                  type="button"
                  onClick={(event) => void handleExportComposeMp4(event)}
                  disabled={isExportingMp4}
                  className="nodrag flex items-center gap-1.5 rounded-full border border-emerald-400/40 bg-emerald-500/10 px-3 py-1.5 text-xs font-medium text-emerald-200 transition-colors hover:bg-emerald-500/20 disabled:cursor-not-allowed disabled:opacity-60"
                >
                  {isExportingMp4 ? <Sparkles className="h-3.5 w-3.5 animate-spin" /> : <FileVideo className="h-3.5 w-3.5" />}
                  导出 MP4
                </button>
                <button
                  type="button"
                  onClick={(event) => {
                    event.stopPropagation();
                    setShowExportHistory(true);
                  }}
                  className="nodrag flex items-center gap-1.5 rounded-full border border-accent/40 bg-accent/10 px-3 py-1.5 text-xs font-medium text-accent transition-colors hover:bg-accent/20"
                >
                  <History className="h-3.5 w-3.5" />
                  导出历史
                </button>
                {exportMp4Message ? (
                  <div className="w-full rounded-lg border border-border-dark bg-bg-dark/70 px-2 py-1.5 text-center text-[11px] leading-5 text-text-muted">
                    {exportMp4Message}
                  </div>
                ) : null}
                {exportedVideoUrl ? (
                  <a
                    href={exportedVideoUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="nodrag rounded-full border border-emerald-400/40 bg-emerald-500/10 px-3 py-1.5 text-xs font-medium text-emerald-200 transition-colors hover:bg-emerald-500/20"
                    onClick={(event) => event.stopPropagation()}
                  >
                    打开已导出 MP4
                  </a>
                ) : null}
              </div>
            ) : null}
          </div>
        ) : (
          <div className="flex h-full w-full flex-col items-center justify-center gap-2 text-text-muted/85">
            {isExportResultNode ? (
              <ImageIcon className="h-7 w-7 opacity-60" />
            ) : (
              <Sparkles className="h-7 w-7 opacity-60" />
            )}
            <span className="px-4 text-center text-[12px] leading-6">
              {waitingResultText}
            </span>
          </div>
        )}

        {isGenerating && (
          <div className="pointer-events-none absolute inset-0 overflow-hidden">
            <div className="absolute inset-0 bg-bg-dark/55" />
            <div
              className="absolute left-0 top-0 h-full bg-gradient-to-r from-[rgba(255,255,255,0.4)] to-[rgba(255,255,255,0.06)] transition-[width] duration-100 ease-linear"
              style={{ width: `${simulatedProgress * 100}%` }}
            />
          </div>
        )}
      </div>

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
        minWidth={resizeMinWidth}
        minHeight={resizeMinHeight}
        maxWidth={1600}
        maxHeight={1600}
      />
      <ComposeExportHistoryDialog
        isOpen={showExportHistory}
        onClose={() => setShowExportHistory(false)}
      />
    </div>
  );
});

ImageNode.displayName = 'ImageNode';





