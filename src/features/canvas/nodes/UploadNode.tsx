import {
  memo,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type DragEvent,
  type MouseEvent as ReactMouseEvent,
  type SyntheticEvent,
} from 'react';
import {
  Handle,
  Position,
  useViewport,
  useUpdateNodeInternals,
  type NodeProps,
} from '@xyflow/react';
import { FileText, ImageIcon, Music, Upload, Video } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import {
  CANVAS_NODE_TYPES,
  EXPORT_RESULT_NODE_MIN_HEIGHT,
  EXPORT_RESULT_NODE_MIN_WIDTH,
  type UploadImageNodeData,
} from '@/features/canvas/domain/canvasNodes';
import {
  MEDIA_CARD_DEFAULT_WIDTH,
  resolveMediaCardDisplaySize,
  resolveResizeMinConstraintsByAspect,
} from '@/features/canvas/application/imageNodeSizing';
import {
  isNodeUsingDefaultDisplayName,
  resolveNodeDisplayName,
} from '@/features/canvas/domain/nodeDisplay';
import { canvasEventBus } from '@/features/canvas/application/canvasServices';
import { NodeHeader, NODE_HEADER_FLOATING_POSITION_CLASS } from '@/features/canvas/ui/NodeHeader';
import { NodeResizeHandle } from '@/features/canvas/ui/NodeResizeHandle';
import {
  prepareNodeImageFromFile,
  readFileAsDataUrl,
  resolveCanvasLodImageDisplayUrl,
  resolveImageDisplayUrl,
} from '@/features/canvas/application/imageData';
import { CanvasNodeImage } from '@/features/canvas/ui/CanvasNodeImage';
import { ImageActionToolbar } from '@/features/canvas/ui/imageActions/ImageActionToolbar';
import { AudioMiniPlayer } from '@/features/canvas/ui/AudioMiniPlayer';
import { useCanvasStore } from '@/stores/canvasStore';
import { useSettingsStore } from '@/stores/settingsStore';

type UploadNodeProps = NodeProps & {
  id: string;
  data: UploadImageNodeData;
  selected?: boolean;
};

function resolveNodeDimension(value: number | undefined, fallback: number): number {
  if (typeof value === 'number' && Number.isFinite(value) && value > 1) {
    return Math.round(value);
  }
  return fallback;
}

const UPLOAD_MATERIAL_ACCEPT = 'image/*,video/*,audio/*,.txt,.md,.json,.pdf,.doc,.docx,.ppt,.pptx,.xls,.xlsx,.csv,.zip';
const MAX_INLINE_FILE_BYTES = 80 * 1024 * 1024;

type UploadMaterialType = NonNullable<UploadImageNodeData['mediaType']>;

function resolveUploadMaterialType(file: File): UploadMaterialType {
  if (file.type.startsWith('image/')) return 'image';
  if (file.type.startsWith('video/')) return 'video';
  if (file.type.startsWith('audio/')) return 'audio';
  return 'file';
}

function formatFileSize(size: number | null | undefined): string {
  if (!Number.isFinite(size ?? Number.NaN) || (size ?? 0) <= 0) {
    return '';
  }
  const value = size ?? 0;
  if (value < 1024) return `${value} B`;
  if (value < 1024 * 1024) return `${(value / 1024).toFixed(1)} KB`;
  return `${(value / 1024 / 1024).toFixed(1)} MB`;
}

async function prepareGenericMaterialFile(file: File): Promise<string> {
  const tauriFilePath = (file as File & { path?: string }).path;
  const normalizedPath = typeof tauriFilePath === 'string' ? tauriFilePath.trim() : '';
  if (normalizedPath) {
    return normalizedPath;
  }
  if (file.size > MAX_INLINE_FILE_BYTES) {
    throw new Error(`素材文件过大：${formatFileSize(file.size)}，请换较小文件或使用素材库上传。`);
  }
  return await readFileAsDataUrl(file);
}

function resolveDroppedFile(event: DragEvent<HTMLElement>): File | null {
  const directFile = event.dataTransfer.files?.[0];
  if (directFile) {
    return directFile;
  }

  const item = Array.from(event.dataTransfer.items || []).find(
    (candidate) => candidate.kind === 'file'
  );
  return item?.getAsFile() ?? null;
}

export const UploadNode = memo(({ id, data, selected, width, height }: UploadNodeProps) => {
  const { t } = useTranslation();
  const updateNodeInternals = useUpdateNodeInternals();
  const { zoom } = useViewport();
  const setSelectedNode = useCanvasStore((state) => state.setSelectedNode);
  const updateNodeData = useCanvasStore((state) => state.updateNodeData);
  const useUploadFilenameAsNodeTitle = useSettingsStore((state) => state.useUploadFilenameAsNodeTitle);
  const inputRef = useRef<HTMLInputElement>(null);
  const uploadSequenceRef = useRef(0);
  const uploadPerfRef = useRef<{
    sequence: number;
    name: string;
    size: number;
    startedAt: number;
    transientLoaded: boolean;
    stableLoaded: boolean;
  } | null>(null);
  const [transientPreviewUrl, setTransientPreviewUrl] = useState<string | null>(null);
  const [isTitleEditing, setIsTitleEditing] = useState(false);
  const resolvedAspectRatio = data.aspectRatio || '1:1';
  const mediaType = data.mediaType || (data.videoUrl ? 'video' : data.audioUrl ? 'audio' : data.fileUrl ? 'file' : 'image');
  const compactSize = resolveMediaCardDisplaySize(resolvedAspectRatio, {
    width: mediaType === 'audio' ? 320 : MEDIA_CARD_DEFAULT_WIDTH,
    minWidth: EXPORT_RESULT_NODE_MIN_WIDTH,
    minHeight: mediaType === 'audio' ? 140 : EXPORT_RESULT_NODE_MIN_HEIGHT,
  });
  const isSizeManuallyAdjusted = data.isSizeManuallyAdjusted === true;
  const resolvedWidth = isSizeManuallyAdjusted ? resolveNodeDimension(width, compactSize.width) : compactSize.width;
  const resolvedHeight = isSizeManuallyAdjusted ? resolveNodeDimension(height, compactSize.height) : compactSize.height;
  const resizeConstraints = resolveResizeMinConstraintsByAspect(resolvedAspectRatio, {
    minWidth: EXPORT_RESULT_NODE_MIN_WIDTH,
    minHeight: EXPORT_RESULT_NODE_MIN_HEIGHT,
  });
  const resizeMinWidth = resizeConstraints.minWidth;
  const resizeMinHeight = resizeConstraints.minHeight;
  const resolvedTitle = useMemo(() => {
    const sourceFileName = typeof data.sourceFileName === 'string' ? data.sourceFileName.trim() : '';
    if (
      useUploadFilenameAsNodeTitle
      && sourceFileName
      && isNodeUsingDefaultDisplayName(CANVAS_NODE_TYPES.upload, data)
    ) {
      return sourceFileName;
    }

    return resolveNodeDisplayName(CANVAS_NODE_TYPES.upload, data);
  }, [data, useUploadFilenameAsNodeTitle]);

  const clearTransientPreview = useCallback(() => {
    setTransientPreviewUrl((current) => {
      if (current) {
        URL.revokeObjectURL(current);
      }
      return null;
    });
  }, []);

  const processFile = useCallback(
    async (file: File) => {
      const sequence = uploadSequenceRef.current + 1;
      uploadSequenceRef.current = sequence;
      const started = performance.now();
      clearTransientPreview();
      const optimisticPreviewUrl = URL.createObjectURL(file);
      setTransientPreviewUrl(optimisticPreviewUrl);
      uploadPerfRef.current = {
        sequence,
        name: file.name,
        size: file.size,
        startedAt: started,
        transientLoaded: false,
        stableLoaded: false,
      };
      requestAnimationFrame(() => {
        const perf = uploadPerfRef.current;
        if (!perf || perf.sequence !== sequence) {
          return;
        }
        console.info(
          `[upload-perf][e2e] preview-state-committed nodeId=${id} name="${file.name}" elapsed=${Math.round(performance.now() - started)}ms`
        );
      });

      try {
        const materialType = resolveUploadMaterialType(file);
        if (materialType !== 'image') {
          const materialUrl = await prepareGenericMaterialFile(file);
          const nextData: Partial<UploadImageNodeData> = {
            mediaType: materialType,
            imageUrl: null,
            previewImageUrl: null,
            videoUrl: materialType === 'video' ? materialUrl : null,
            audioUrl: materialType === 'audio' ? materialUrl : null,
            fileUrl: materialType === 'file' ? materialUrl : null,
            aspectRatio: materialType === 'video' ? '16:9' : '1:1',
            sourceFileName: file.name,
            sourceMimeType: file.type || null,
            sourceFileSize: file.size,
          };
          if (useUploadFilenameAsNodeTitle) {
            nextData.displayName = file.name;
          }
          if (uploadSequenceRef.current !== sequence) return;
          updateNodeData(id, nextData);
          clearTransientPreview();
          console.info(
            `[upload-perf][node] processFile success nodeId=${id} type=${materialType} name="${file.name}" size=${file.size}B elapsed=${Math.round(performance.now() - started)}ms`
          );
          return;
        }

        const prepared = await prepareNodeImageFromFile(file);
        const nextData: Partial<UploadImageNodeData> = {
          mediaType: 'image',
          imageUrl: prepared.imageUrl,
          previewImageUrl: prepared.previewImageUrl,
          videoUrl: null,
          audioUrl: null,
          fileUrl: null,
          aspectRatio: prepared.aspectRatio || '1:1',
          sourceFileName: file.name,
          sourceMimeType: file.type || null,
          sourceFileSize: file.size,
        };
        if (useUploadFilenameAsNodeTitle) {
          nextData.displayName = file.name;
        }
        if (uploadSequenceRef.current !== sequence) return;
        updateNodeData(id, nextData);
        clearTransientPreview();

        console.info(
          `[upload-perf][node] processFile success nodeId=${id} name="${file.name}" size=${file.size}B elapsed=${Math.round(performance.now() - started)}ms`
        );
      } catch (error) {
        if (uploadSequenceRef.current === sequence) {
          clearTransientPreview();
        }
        console.error(
          `[upload-perf][node] processFile failed nodeId=${id} name="${file.name}" size=${file.size}B elapsed=${Math.round(performance.now() - started)}ms`,
          error
        );
        throw error;
      }
    },
    [clearTransientPreview, id, updateNodeData, useUploadFilenameAsNodeTitle]
  );

  const handleImageLoad = useCallback((event: SyntheticEvent<HTMLImageElement>) => {
    const perf = uploadPerfRef.current;
    if (!perf) {
      return;
    }

    const displayedSrc = event.currentTarget.currentSrc || event.currentTarget.src || '';
    const isTransient = displayedSrc.startsWith('blob:');
    const now = performance.now();

    if (isTransient && !perf.transientLoaded) {
      perf.transientLoaded = true;
      console.info(
        `[upload-perf][e2e] first-visible transient nodeId=${id} name="${perf.name}" size=${perf.size}B elapsed=${Math.round(now - perf.startedAt)}ms`
      );
      requestAnimationFrame(() => {
        const nextPerf = uploadPerfRef.current;
        if (!nextPerf || nextPerf.sequence !== perf.sequence) {
          return;
        }
        console.info(
          `[upload-perf][e2e] first-painted transient nodeId=${id} name="${nextPerf.name}" elapsed=${Math.round(performance.now() - nextPerf.startedAt)}ms`
        );
      });
      return;
    }

    if (!isTransient && !perf.stableLoaded) {
      perf.stableLoaded = true;
      console.info(
        `[upload-perf][e2e] stable-visible nodeId=${id} name="${perf.name}" size=${perf.size}B elapsed=${Math.round(now - perf.startedAt)}ms`
      );
      if (uploadSequenceRef.current === perf.sequence) {
        clearTransientPreview();
      }
      requestAnimationFrame(() => {
        const nextPerf = uploadPerfRef.current;
        if (!nextPerf || nextPerf.sequence !== perf.sequence) {
          return;
        }
        console.info(
          `[upload-perf][e2e] stable-painted nodeId=${id} name="${nextPerf.name}" elapsed=${Math.round(performance.now() - nextPerf.startedAt)}ms`
        );
      });
    }
  }, [clearTransientPreview, id]);

  const handleDrop = useCallback(
    async (event: DragEvent<HTMLElement>) => {
      event.preventDefault();
      event.stopPropagation();
      const file = resolveDroppedFile(event);
      if (!file) {
        return;
      }

      await processFile(file);
    },
    [processFile]
  );

  const handleDragOver = useCallback((event: DragEvent<HTMLElement>) => {
    event.preventDefault();
    event.stopPropagation();
  }, []);

  const handleFileChange = useCallback(
    async (event: ChangeEvent<HTMLInputElement>) => {
      const file = event.target.files?.[0];
      event.currentTarget.value = '';
      if (!file) {
        return;
      }

      await processFile(file);
    },
    [processFile]
  );

  useEffect(() => {
    return canvasEventBus.subscribe('upload-node/reupload', ({ nodeId }) => {
      if (nodeId !== id) {
        return;
      }
      inputRef.current?.click();
    });
  }, [id]);

  useEffect(() => {
    return canvasEventBus.subscribe('upload-node/paste-image', ({ nodeId, file }) => {
      if (nodeId !== id || !file.type.startsWith('image/')) {
        return;
      }
      void processFile(file);
    });
  }, [id, processFile]);

  const handleNodeClick = useCallback((event: ReactMouseEvent<HTMLDivElement>) => {
    if (!event.ctrlKey && !event.metaKey && !event.shiftKey) {
      setSelectedNode(id);
    }
    if (!data.imageUrl && !data.videoUrl && !data.audioUrl && !data.fileUrl && !transientPreviewUrl) {
      inputRef.current?.click();
    }
  }, [data.audioUrl, data.fileUrl, data.imageUrl, data.videoUrl, id, setSelectedNode, transientPreviewUrl]);

  const handleRemoveAudio = useCallback(() => {
    clearTransientPreview();
    updateNodeData(id, {
      mediaType: 'image',
      audioUrl: null,
      sourceFileName: null,
      sourceMimeType: null,
      sourceFileSize: null,
    });
  }, [clearTransientPreview, id, updateNodeData]);

  useEffect(() => () => {
    uploadPerfRef.current = null;
    clearTransientPreview();
  }, [clearTransientPreview]);

  const imageSource = useMemo(() => {
    if (transientPreviewUrl) {
      return transientPreviewUrl;
    }
    return resolveCanvasLodImageDisplayUrl({
      imageUrl: data.imageUrl,
      previewImageUrl: data.previewImageUrl,
      zoom,
      forceOriginal: selected,
    });
  }, [data.imageUrl, data.previewImageUrl, selected, transientPreviewUrl, zoom]);

  const videoSource = mediaType === 'video'
    ? resolveImageDisplayUrl(transientPreviewUrl || data.videoUrl || '')
    : '';
  const audioSource = mediaType === 'audio'
    ? resolveImageDisplayUrl(transientPreviewUrl || data.audioUrl || '')
    : '';
  const fileSource = mediaType === 'file'
    ? resolveImageDisplayUrl(transientPreviewUrl || data.fileUrl || '')
    : '';
  const hasMaterial = Boolean(data.imageUrl || data.videoUrl || data.audioUrl || data.fileUrl || transientPreviewUrl);
  const sourceFileName = typeof data.sourceFileName === 'string' && data.sourceFileName.trim()
    ? data.sourceFileName.trim()
    : '未命名素材';
  const sourceFileSize = formatFileSize(data.sourceFileSize);

  useEffect(() => {
    updateNodeInternals(id);
  }, [id, resolvedHeight, resolvedWidth, updateNodeInternals]);

  return (
    <div
      className={`
        group relative overflow-visible rounded-xl border bg-transparent p-0 transition-colors duration-150
        ${selected
          ? 'border-accent shadow-[0_0_0_1px_rgba(59,130,246,0.32)]'
          : 'border-[rgba(255,255,255,0.22)] hover:border-[rgba(255,255,255,0.34)]'}
      `}
      style={{ width: resolvedWidth, height: resolvedHeight }}
      onClick={handleNodeClick}
      onDrop={handleDrop}
      onDragOver={handleDragOver}
    >
      <NodeHeader
        className={NODE_HEADER_FLOATING_POSITION_CLASS}
        icon={<Upload className="h-4 w-4" />}
        titleText={resolvedTitle}
        editable
        onTitleChange={(nextTitle) => updateNodeData(id, { displayName: nextTitle })}
        onTitleEditingChange={setIsTitleEditing}
      />
      {selected && !isTitleEditing && mediaType === 'image' && data.imageUrl && !transientPreviewUrl && (
        <ImageActionToolbar id={id} data={data} title={resolvedTitle}
          downloadName={data.sourceFileName || resolvedTitle} source={data.imageUrl} />
      )}

      {hasMaterial ? (
        <div
          className="block h-full w-full overflow-hidden rounded-xl border border-white/10 bg-[#16161a]/88 transition-colors hover:border-accent/70"
        >
          {mediaType === 'video' ? (
            <div className="flex h-full w-full flex-col bg-black/45">
              <video
                src={videoSource}
                controls
                preload="metadata"
                className="nodrag nowheel min-h-0 flex-1 object-contain"
              />
              <div className="flex h-8 shrink-0 items-center gap-1.5 border-t border-white/10 px-2 text-[10px] text-white/60">
                <Video className="h-3.5 w-3.5 text-amber-300" />
                <span className="truncate">{sourceFileName}</span>
              </div>
            </div>
          ) : mediaType === 'audio' ? (
            <AudioMiniPlayer
              src={audioSource}
              onRemove={handleRemoveAudio}
              removeTitle="移除音频文件"
            />
          ) : mediaType === 'file' ? (
            <a
              href={fileSource || undefined}
              target="_blank"
              rel="noreferrer"
              className="flex h-full w-full flex-col items-center justify-center gap-3 p-4 text-center text-white/70 hover:bg-white/[0.035]"
              onClick={(event) => {
                if (event.ctrlKey || event.metaKey || event.shiftKey) {
                  return;
                }
                event.stopPropagation();
              }}
            >
              <span className="flex h-12 w-12 items-center justify-center rounded-2xl border border-sky-300/20 bg-sky-500/12 text-sky-200">
                <FileText className="h-5 w-5" />
              </span>
              <div className="max-w-full">
                <div className="truncate text-xs font-medium text-white/82">{sourceFileName}</div>
                <div className="mt-0.5 truncate text-[10px] text-white/38">
                  {data.sourceMimeType || '文件'}{sourceFileSize ? ` · ${sourceFileSize}` : ''}
                </div>
              </div>
            </a>
          ) : (
            <CanvasNodeImage
              src={imageSource ?? ''}
              viewerSourceUrl={data.imageUrl ? resolveImageDisplayUrl(data.imageUrl) : null}
              alt={t('node.upload.uploadedAlt')}
              className="h-full w-full object-contain"
              onLoad={handleImageLoad}
            />
          )}
        </div>
      ) : (
        <label
          className="block h-full w-full overflow-hidden rounded-xl border border-white/10 bg-[#16161a]/88 transition-colors hover:border-accent/70"
        >
          <div className="flex h-full w-full cursor-pointer flex-col items-center justify-center gap-2 text-white/42 transition-colors hover:bg-white/[0.035] hover:text-white/68">
            <span className="flex h-9 w-9 items-center justify-center rounded-xl border border-white/10 bg-white/[0.055]">
              <Upload className="h-4 w-4" />
            </span>
            <span className="flex items-center gap-1 text-white/38">
              <ImageIcon className="h-3 w-3" />
              <Video className="h-3 w-3" />
              <Music className="h-3 w-3" />
              <FileText className="h-3 w-3" />
            </span>
            <span className="px-3 text-center text-[11px] leading-5">{t('node.upload.hint')}</span>
          </div>
        </label>
      )}
      <input
        ref={inputRef}
        type="file"
        accept={UPLOAD_MATERIAL_ACCEPT}
        className="hidden"
        onChange={handleFileChange}
      />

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
        maxWidth={1400}
        maxHeight={1400}
      />
    </div>
  );
});

UploadNode.displayName = 'UploadNode';


