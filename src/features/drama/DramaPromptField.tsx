import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AudioLines } from 'lucide-react';
import { renderPromptWithAtHighlights } from '@/features/canvas/nodes/storyboardPromptUtils';
import { resolveImageDisplayUrl } from '@/features/canvas/application/imageData';

/** 可在提示词里被 @ 引用的条目：来自当前分镜「主体参考」栏 */
export interface DramaPromptMention {
  id: string;
  /** 插入提示词时使用的名字（不含 @） */
  label: string;
  imageUrl?: string | null;
  voice?: boolean;
}

/** 可用的引用是高亮蓝字；用不了的（音色没绑定）仍是引用，但改成淡蓝 + 虚线，和普通文字区分开 */
const MENTION_CLASS = 'text-[#3b82f6]';
const UNAVAILABLE_MENTION_CLASS = 'text-[#3b82f6]/45 underline decoration-dotted decoration-current underline-offset-2';

const MENU_MAX_HEIGHT = 236;

export function DramaPromptField({ value, names, annotate, rows, disabled, onChange, mentions = [], unavailableNames = [], emptyHint = '该分镜暂无可引用的主体参考', fill = false }: {
  value: string; names: string[]; annotate: (text: string) => string;
  rows: number; disabled: boolean; onChange: (text: string) => void;
  /** 撑满父容器高度（分镜卡左右两栏底边对齐用） */
  fill?: boolean;
  mentions?: DramaPromptMention[];
  /** 名字存在但当前用不了的引用（未绑定音色的 @X音色） */
  unavailableNames?: string[];
  emptyHint?: string;
}) {
  const mirror = useRef<HTMLSpanElement>(null);
  const area = useRef<HTMLTextAreaElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const [draft, setDraft] = useState<string | null>(null);
  const [mention, setMention] = useState<{ start: number; query: string; left: number; width: number; top: number; bottom: number; up: boolean } | null>(null);
  const [active, setActive] = useState(0);
  const text = draft ?? annotate(value);
  const parts = useMemo(
    () => (names.length || unavailableNames.length
      ? renderPromptWithAtHighlights(text, names, false, unavailableNames)
      : [{ text, highlighted: false }]),
    [names, text, unavailableNames]
  );
  const unavailableCount = parts.filter((part) => part.unavailable).length;
  const candidates = mention
    ? mentions.filter((item) => !mention.query || item.label.toLowerCase().includes(mention.query.toLowerCase()))
    : [];
  const metrics = `block w-full whitespace-pre-wrap break-words px-3 py-2.5 text-sm leading-5 [scrollbar-gutter:stable]${fill ? ' h-full' : ''}`;

  /** 光标前是否刚输入了 @关键词，是则在光标处弹出引用菜单 */
  const syncMention = (el: HTMLTextAreaElement) => {
    const caret = el.selectionStart ?? 0;
    const before = el.value.slice(0, caret);
    const at = before.lastIndexOf('@');
    if (at < 0) { setMention(null); return; }
    const query = before.slice(at + 1);
    if (/[\s]/.test(query) || query.length > 24) { setMention(null); return; }
    const prev = at > 0 ? before[at - 1] : '';
    if (/[a-zA-Z0-9_]/.test(prev)) { setMention(null); return; }
    // 方向键也可能触发 onSelect，查询未变时保留键盘选中项和滚动位置。
    if (mention?.start === at && mention.query === query) return;
    const rect = el.getBoundingClientRect();
    const up = rect.bottom + MENU_MAX_HEIGHT + 12 > window.innerHeight;
    setMention({ start: at, query, left: rect.left, width: rect.width, top: rect.top, bottom: rect.bottom, up });
    if (list.current) list.current.scrollTop = 0;
    setActive(0);
  };

  const moveActive = (step: number) => {
    const next = (active + step + candidates.length) % candidates.length;
    setActive(next);
    list.current?.children[next]?.scrollIntoView({ block: 'nearest' });
  };

  const applyMention = (label: string) => {
    const el = area.current;
    if (!el || !mention) return;
    const caret = el.selectionStart ?? 0;
    const next = `${el.value.slice(0, mention.start)}@${label} ${el.value.slice(caret)}`;
    setDraft(next);
    onChange(next);
    setMention(null);
    const pos = mention.start + label.length + 2;
    window.requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(pos, pos);
    });
  };

  useEffect(() => {
    if (!mention) return;
    // 只有页面或输入框的祖先滚动才会移动锚点，列表和输入框内部滚动应保持菜单打开。
    const close = () => setMention(null);
    const onScroll = ({ target }: Event) => {
      const el = area.current;
      if (target === document || (el && target instanceof Element && target !== el && target.contains(el))) close();
    };
    window.addEventListener('resize', close);
    window.addEventListener('scroll', onScroll, true);
    return () => {
      window.removeEventListener('resize', close);
      window.removeEventListener('scroll', onScroll, true);
    };
  }, [mention]);

  return <><span className="ui-field relative block overflow-hidden border focus-within:border-accent">
    <span aria-hidden="true" ref={mirror} className={`${metrics} pointer-events-none absolute inset-0 overflow-y-hidden text-text-dark`}>
      {parts.map((part, index) => <span key={index}
        className={part.unavailable ? UNAVAILABLE_MENTION_CLASS : part.highlighted && part.text.startsWith('@') ? MENTION_CLASS : undefined}>{part.text}</span>)}{'\u200b'}
    </span>
    <textarea ref={area} rows={rows} disabled={disabled} value={text} spellCheck={false}
      className={`${metrics} relative resize-none overflow-y-auto border-0 bg-transparent text-transparent caret-text-dark outline-none${fill ? ' min-h-0' : ''}`}
      onFocus={() => setDraft(text)}
      onSelect={(event) => { if (mention) syncMention(event.currentTarget); }}
      onChange={event => { setDraft(event.target.value); onChange(event.target.value); syncMention(event.target); }}
      onKeyDown={(event) => {
        if (!mention) return;
        if ((event.key === 'ArrowDown' || event.key === 'ArrowUp') && candidates.length) {
          event.preventDefault();
          moveActive(event.key === 'ArrowDown' ? 1 : -1);
          return;
        }
        if ((event.key === 'Enter' || event.key === 'Tab') && candidates.length) { event.preventDefault(); applyMention(candidates[Math.min(active, candidates.length - 1)].label); return; }
        if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); setMention(null); }
      }}
      onBlur={event => { setMention(null); const normalized = annotate(event.target.value); if (normalized !== value) onChange(normalized); setDraft(null); }}
      onScroll={event => { if (mirror.current) mirror.current.scrollTop = event.currentTarget.scrollTop; }} />
    {mention && createPortal(
      <div role="listbox" aria-label="引用主体参考"
        className="fixed z-[9999] overflow-hidden rounded-xl border border-border-dark bg-surface-dark shadow-[0_18px_40px_rgba(0,0,0,0.45)]"
        style={{
          left: `${Math.max(8, Math.min(mention.left, window.innerWidth - Math.max(mention.width, 220) - 8))}px`,
          width: `${Math.max(mention.width, 220)}px`,
          ...(mention.up ? { bottom: `${window.innerHeight - mention.top + 4}px` } : { top: `${mention.bottom + 4}px` }),
        }}>
        <div className="border-b border-white/10 px-2.5 py-1.5 text-[11px] font-medium text-text-muted">引用主体参考</div>
        {candidates.length ? <div ref={list} className="max-h-[200px] space-y-0.5 overflow-y-auto overscroll-y-contain p-1">
          {candidates.map((item, index) => <button key={`${item.id}-${index}`} type="button" role="option" aria-selected={index === active}
            onMouseDown={(event) => { event.preventDefault(); applyMention(item.label); }}
            onMouseMove={() => setActive(index)}
            className={`flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-xs transition-colors ${index === active ? 'bg-white/10 text-text-dark' : 'text-text-muted hover:bg-white/[0.06]'}`}>
            {item.voice
              ? <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded bg-bg-dark"><AudioLines className="h-3.5 w-3.5" /></span>
              : item.imageUrl
                ? <img src={resolveImageDisplayUrl(item.imageUrl)} alt="" className="h-7 w-7 shrink-0 rounded bg-bg-dark object-contain" />
                : <span className="h-7 w-7 shrink-0 rounded bg-bg-dark" />}
            <span className="min-w-0 flex-1 truncate">{item.label}</span>
            {item.voice && <span className="shrink-0 text-[10px] text-text-muted">音色</span>}
          </button>)}
        </div> : <p className="px-2.5 py-3 text-[11px] text-text-muted">{mentions.length ? '没有匹配的参考' : emptyHint}</p>}
      </div>,
      document.body)}
  </span>
  {unavailableCount > 0 && <p className="mt-1 text-[10px] leading-4 text-text-muted">
    虚线标出的 @ 音色还没绑定音色，不会参与配音
  </p>}
  </>;
}
