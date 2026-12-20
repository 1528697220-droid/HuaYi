import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ChevronDown, Plus, Trash2 } from 'lucide-react';

export interface DramaEpisodePickerItem {
  id: string;
  title: string;
}

/**
 * 剧本步骤左上角的剧集切换按钮：默认显示当前集数，下拉可切换 / 删除，底部「新建下一集」。
 */
export function DramaEpisodePicker({ items, activeId, disabled, onSelect, onAdd, onDelete }: {
  items: DramaEpisodePickerItem[];
  activeId: string;
  disabled?: boolean;
  onSelect: (id: string) => void;
  onAdd: () => void;
  onDelete: (id: string) => void;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const active = items.find((item) => item.id === activeId) || items[0];

  useEffect(() => {
    if (!open) {
      return;
    }
    const handlePointerDown = (event: MouseEvent) => {
      if (!wrapRef.current?.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [open]);

  return <div ref={wrapRef} className="relative shrink-0">
    <button type="button" disabled={disabled} aria-haspopup="listbox" aria-expanded={open}
      aria-label={t('dramaStudio.episodeList')}
      onClick={() => setOpen((value) => !value)}
      className="inline-flex h-9 min-w-[104px] items-center justify-between gap-2 rounded-xl border border-border-dark bg-surface-dark px-3 text-sm transition-colors hover:border-accent/60 disabled:opacity-50">
      <span className="truncate">{active?.title || t('dramaStudio.episodeN', { n: 1 })}</span>
      <ChevronDown className={`h-3.5 w-3.5 shrink-0 text-text-muted transition-transform ${open ? 'rotate-180' : ''}`} />
    </button>
    {open && <div role="listbox" aria-label={t('dramaStudio.episodeList')}
      className="absolute left-0 top-[calc(100%+6px)] z-[80] w-[268px] overflow-hidden rounded-2xl border border-white/12 bg-[#0d1322] p-0 shadow-[0_28px_70px_rgba(0,0,0,0.8)] ring-1 ring-black/40">
      <div className="max-h-[300px] overflow-y-auto p-1.5">
        {items.map((item, index) => {
          const isActive = item.id === active?.id;
          return <div key={item.id}
            className={`group flex items-center gap-2 rounded-xl px-2 py-2 text-sm transition-colors ${isActive ? 'bg-white/[0.08] text-white' : 'text-text-dark hover:bg-white/[0.05]'}`}>
            <button type="button" className="flex min-w-0 flex-1 items-center gap-3 text-left"
              onClick={() => { onSelect(item.id); setOpen(false); }}>
              <span className={`w-5 shrink-0 text-[11px] tabular-nums ${isActive ? 'text-text-muted' : 'text-text-muted/80'}`}>{String(index + 1).padStart(2, '0')}</span>
              <span className={`truncate ${isActive ? 'font-medium' : ''}`}>{item.title}</span>
            </button>
            <button type="button" disabled={disabled || items.length <= 1} aria-label={t('dramaStudio.deleteEpisode')}
              onClick={() => onDelete(item.id)}
              className="shrink-0 rounded-md p-1 text-text-muted/55 transition-colors hover:bg-white/[0.06] hover:text-red-400 disabled:opacity-25">
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          </div>;
        })}
      </div>
      <button type="button" disabled={disabled} onClick={() => { onAdd(); setOpen(false); }}
        className="flex w-full items-center gap-2 border-t border-border-dark px-3.5 py-3 text-sm text-text-dark transition-colors hover:bg-white/[0.06] disabled:opacity-50">
        <Plus className="h-4 w-4" />{t('dramaStudio.newNextEpisode')}
      </button>
    </div>}
  </div>;
}
