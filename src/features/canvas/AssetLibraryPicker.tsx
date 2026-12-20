import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Box, Library, Music, X } from 'lucide-react';
import { listCanvasAssets, type CanvasAssetCategory, type CanvasAssetRecord } from '@/commands/assetLibrary';
import { resolveImageDisplayUrl } from '@/features/canvas/application/imageData';
import { useTranslation } from 'react-i18next';

export const ASSET_LIBRARY_CATEGORY_LABELS: Array<{ value: CanvasAssetCategory; label: string }> = [
  { value: 'role', label: '人物' },
  { value: 'scene', label: '场景' },
  { value: 'tool', label: '道具' },
  { value: 'audio', label: '声音' },
  { value: 'other', label: '其他' },
];

interface Props {
  open: boolean;
  onClose: () => void;
  categories?: CanvasAssetCategory[];
  initialCategory?: CanvasAssetCategory;
  mediaType?: 'image' | 'audio';
  actionLabel?: string;
  busy?: boolean;
  headerExtra?: ReactNode;
  onPick: (asset: CanvasAssetRecord) => void;
}

/**
 * 画布「资产库」的复用弹窗：与画布左下角「资产库」页面同一套视觉与分类。
 * 用于从资产库挑选图片/音频导入到剧集素材、角色声音等场景。
 */
export function AssetLibraryPicker({
  open,
  onClose,
  categories = ASSET_LIBRARY_CATEGORY_LABELS.map((item) => item.value),
  initialCategory,
  mediaType,
  actionLabel = '使用',
  busy = false,
  headerExtra,
  onPick,
}: Props) {
  const { t } = useTranslation();
  const options = ASSET_LIBRARY_CATEGORY_LABELS.filter((item) => categories.includes(item.value));
  const [category, setCategory] = useState<CanvasAssetCategory>(initialCategory || options[0]?.value || 'role');
  const [items, setItems] = useState<CanvasAssetRecord[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open) {
      return;
    }
    setCategory(initialCategory || options[0]?.value || 'role');
    setLoading(true);
    setError('');
    listCanvasAssets()
      .then((records) => setItems(records))
      .catch((reason) => setError(reason instanceof Error ? reason.message : String(reason)))
      .finally(() => setLoading(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, initialCategory]);

  useEffect(() => {
    if (!open) {
      return;
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [open, onClose]);

  const visible = useMemo(
    () => items.filter((item) => item.category === category),
    [items, category],
  );
  const counts = useMemo(() => {
    const map = new Map<CanvasAssetCategory, number>();
    items.forEach((item) => map.set(item.category, (map.get(item.category) || 0) + 1));
    return map;
  }, [items]);
  const canPick = (item: CanvasAssetRecord) => !busy && (!mediaType || item.mediaType === mediaType);

  if (!open || typeof document === 'undefined') {
    return null;
  }

  return createPortal(
    <div className="pointer-events-auto fixed inset-0 z-[200] flex items-center justify-center bg-black/[0.58] p-5 text-white backdrop-blur-sm"
      role="dialog" aria-modal="true" aria-label={t('dramaStudio.importFromLibrary')} onMouseDown={onClose}>
      <div className="flex h-[min(820px,calc(100vh-42px))] w-[min(1180px,calc(100vw-42px))] flex-col overflow-hidden rounded-[28px] border border-white/10 bg-[#14151a] shadow-[0_30px_110px_rgba(0,0,0,0.72)]"
        onMouseDown={(event) => event.stopPropagation()} onClick={(event) => event.stopPropagation()}>
        <div className="flex items-center justify-between border-b border-white/10 px-7 py-5">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-2xl bg-white/[0.075] text-white/82">
              <Library className="h-5 w-5" />
            </div>
            <div className="text-[22px] font-semibold tracking-wide">资产库</div>
          </div>
          <div className="flex items-center gap-2">
            {headerExtra}
            <button type="button" onClick={onClose} title={t('common.close')}
              className="flex h-9 w-9 items-center justify-center rounded-xl text-white/46 transition-colors hover:bg-white/10 hover:text-white">
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>

        <div className="flex items-center justify-between gap-4 px-7 py-3">
          <div className="flex flex-wrap gap-2">
            {options.map((item) => <button key={item.value} type="button"
              className={`rounded-xl px-4 py-2 text-[13px] font-medium transition-colors ${category === item.value ? 'bg-white/12 text-white' : 'text-white/42 hover:bg-white/[0.06] hover:text-white/72'}`}
              onClick={() => setCategory(item.value)}>
              {item.label}
              <span className="ml-1.5 text-[11px] text-white/35">{counts.get(item.value) || 0}</span>
            </button>)}
          </div>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto px-7 py-5">
          {loading ? <div className="flex h-full items-center justify-center text-[13px] text-white/36">{t('common.loading')}</div>
            : error ? <div className="flex h-full items-center justify-center text-[13px] text-red-400">{error}</div>
              : !visible.length ? <div className="flex h-full items-center justify-center text-[13px] text-white/36">{t('dramaStudio.libraryEmpty')}</div>
                : <div className="grid grid-cols-2 gap-4 lg:grid-cols-3 xl:grid-cols-4">
                  {visible.map((item) => <div key={item.id}
                    className="group break-inside-avoid overflow-hidden rounded-2xl border border-white/10 bg-white/[0.045] shadow-[0_12px_32px_rgba(0,0,0,0.28)]">
                    <div className="relative bg-black/24">
                      {item.mediaType === 'image'
                        ? <img src={resolveImageDisplayUrl(item.url)} alt={item.name} className="block w-full object-cover" loading="lazy" />
                        : item.mediaType === 'audio'
                          ? <div className="flex h-[132px] flex-col items-center justify-center gap-2 bg-gradient-to-br from-violet-500/14 to-cyan-500/10 px-3">
                            <Music className="h-7 w-7 text-white/72" />
                            <audio src={resolveImageDisplayUrl(item.url)} controls className="h-8 w-full max-w-[220px]" aria-label={item.name} />
                          </div>
                          : <div className="flex h-[132px] flex-col items-center justify-center gap-2 bg-white/[0.035] px-3 text-white/58">
                            <Box className="h-8 w-8" /><span className="max-w-full truncate text-[12px]">{item.name}</span>
                          </div>}
                      {canPick(item) && item.mediaType !== 'audio' && <button type="button" onClick={() => onPick(item)}
                        className="absolute inset-0 flex items-center justify-center bg-black/45 text-[13px] font-medium text-white opacity-0 transition-opacity group-hover:opacity-100">
                        {actionLabel}
                      </button>}
                    </div>
                    <div className="flex items-center justify-between gap-2 px-3 py-2">
                      <div className="min-w-0">
                        <div className="truncate text-[12px] font-medium text-white/82">{item.name}</div>
                      </div>
                      <button type="button" disabled={!canPick(item)} onClick={() => onPick(item)}
                        className="shrink-0 rounded-lg border border-white/10 bg-white/[0.06] px-2 py-1 text-[11px] text-white/72 transition-colors hover:bg-white/[0.12] hover:text-white disabled:opacity-30">
                        {actionLabel}
                      </button>
                    </div>
                  </div>)}
                </div>}
        </div>
      </div>
    </div>,
    document.body,
  );
}
