import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Play, RotateCcw, Trash2, X } from 'lucide-react';
import { UiIconButton } from '@/components/ui';
import { resolveImageDisplayUrl } from '@/features/canvas/application/imageData';
import type { DramaMediaVersion } from '@/features/canvas/domain/canvasNodes';

interface Props {
  kind: 'image' | 'video';
  versions?: DramaMediaVersion[];
  disabled: boolean;
  className?: string;
  onRestore: (version: DramaMediaVersion) => void;
  onDelete?: (version: DramaMediaVersion) => void;
}

function VideoThumbnail({ src }: { src: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    const observer = new IntersectionObserver(([entry]) => setVisible(entry.isIntersecting));
    observer.observe(ref.current!);
    return () => observer.disconnect();
  }, []);

  return (
    <span ref={ref} className="flex h-full w-full items-center justify-center">
      {visible && <video src={src} muted playsInline preload="metadata" className="h-full w-full object-contain"
        onLoadedMetadata={({ currentTarget }) => {
          if (currentTarget.duration > 0) currentTarget.currentTime = Math.min(0.1, currentTarget.duration / 2);
        }} />}
      <Play className="absolute h-6 w-6 rounded-full bg-black/55 p-1 text-white" />
    </span>
  );
}

function HistoryPreview({ src, video, label, onClose }: { src: string; video: boolean; label: string; onClose: () => void }) {
  const { t } = useTranslation();
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    dialog.current?.showModal();
  }, []);

  return (
    <dialog ref={dialog} aria-label={label} onClose={onClose} className="m-auto bg-transparent p-0 backdrop:bg-black/90"
      onClick={(event) => { if (event.target === event.currentTarget) dialog.current?.close(); }}>
      {video
        ? <video src={src} controls autoPlay playsInline className="max-h-[90vh] max-w-[94vw] object-contain" />
        : <img src={src} alt={label} className="h-[90vh] w-[94vw] object-contain" onClick={() => dialog.current?.close()} />}
      <UiIconButton type="button" aria-label={t('common.close')} onClick={() => dialog.current?.close()}
        className="fixed right-4 top-4 justify-center rounded-full !bg-black/70 !text-white">
        <X className="h-5 w-5" />
      </UiIconButton>
    </dialog>
  );
}

export function DramaMediaHistory({ kind, versions, disabled, className = '', onRestore, onDelete }: Props) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [preview, setPreview] = useState<{ src: string; label: string } | null>(null);
  const video = kind === 'video';
  if (!versions?.length) return null;
  const title = t(video ? 'dramaStudio.videoHistory' : 'dramaStudio.imageHistory', { count: versions.length });

  return (
    <details className={'w-full min-w-0 ' + className} onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary className="cursor-pointer text-xs text-text-muted">{title}</summary>
      {open && <div className="mt-2 flex max-h-[280px] flex-wrap gap-2 overflow-y-auto">
        {versions.map((version) => {
          const original = video ? version.videoUrl : version.imageUrl;
          const src = resolveImageDisplayUrl(original || (video ? version.remoteVideoUrl : version.previewImageUrl) || '');
          const date = new Date(version.createdAt);
          const label = title + ' ' + date.toLocaleString();
          return (
            <div key={version.id} className="w-[128px] max-w-full overflow-hidden rounded-lg bg-bg-dark ring-1 ring-inset ring-border-dark">
              <button type="button" aria-label={label} title={label} disabled={!src}
                className="relative block h-[80px] w-full overflow-hidden bg-black/60 hover:opacity-80"
                onClick={() => setPreview({ src, label })}>
                {video ? <VideoThumbnail src={src} /> : <img loading="lazy" decoding="async" alt={label}
                  src={version.previewImageUrl ? resolveImageDisplayUrl(version.previewImageUrl) : src}
                  onError={({ currentTarget }) => { if (currentTarget.getAttribute('src') !== src) currentTarget.src = src; }}
                  className="h-full w-full object-contain" />}
              </button>
              <div className="flex items-center gap-1 px-1 py-1">
                <time title={date.toLocaleString()} dateTime={version.createdAt} className="min-w-0 flex-1 truncate text-[10px] text-text-muted">
                  {date.toLocaleString(undefined, { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false })}
                </time>
                <UiIconButton type="button" className="!h-6 !w-6 shrink-0 justify-center rounded-md disabled:opacity-50"
                  title={t('dramaStudio.restore')} aria-label={t('dramaStudio.restore')} disabled={disabled || !original}
                  onClick={() => onRestore(version)}><RotateCcw className="h-3.5 w-3.5" /></UiIconButton>
                {onDelete && <UiIconButton type="button" className="!h-6 !w-6 shrink-0 justify-center rounded-md disabled:opacity-50"
                  title={t('dramaStudio.deleteVersion')} aria-label={t('dramaStudio.deleteVersion')} disabled={disabled}
                  onClick={() => onDelete(version)}><Trash2 className="h-3.5 w-3.5" /></UiIconButton>}
              </div>
            </div>
          );
        })}
      </div>}
      {preview && <HistoryPreview {...preview} video={video} onClose={() => setPreview(null)} />}
    </details>
  );
}
