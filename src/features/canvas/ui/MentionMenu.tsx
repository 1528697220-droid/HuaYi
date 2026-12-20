import {
  memo,
  useState,
  useEffect,
  useRef,
} from 'react';
import { useCanvasStore } from '@/stores/canvasStore';

interface MentionMenuItem {
  value: string;
  label: string;
  preview?: string;
}

interface MentionMenuProps {
  visible: boolean;
  cursorRect: DOMRect | null;
  onSelect: (value: string) => void;
  onClose: () => void;
  filterTypes?: string[];
  items?: MentionMenuItem[];
}

export const MentionMenu = memo(function MentionMenu({
  visible,
  cursorRect,
  onSelect,
  onClose,
  filterTypes,
  items,
}: MentionMenuProps) {
  const [activeIndex, setActiveIndex] = useState(0);
  const menuRef = useRef<HTMLDivElement>(null);
  const nodes = useCanvasStore((state) => state.nodes);

  const selectableItems = items ?? nodes
    .filter((node) => {
      if (filterTypes && !filterTypes.includes(node.type)) {
        return false;
      }
      const data = node.data as Record<string, unknown>;
      return (
        (data.content as string) ||
        (data.imageUrl as string) ||
        (data.audioUrl as string)
      );
    })
    .map((node) => {
      const data = node.data as Record<string, unknown>;
      const displayName = (data.displayName as string) || node.id;
      const preview =
        (data.content as string)?.slice(0, 50) ||
        (data.imageUrl as string)?.slice(0, 30) ||
        (data.audioUrl as string) ||
        '无输出';

      return {
        value: node.id,
        label: displayName,
        preview,
      };
    });

  useEffect(() => {
    if (visible) {
      setActiveIndex(0);
    }
  }, [visible]);

  useEffect(() => {
    if (!visible) return;

    const handleKeyDown = (e: globalThis.KeyboardEvent) => {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setActiveIndex((i) => Math.min(i + 1, selectableItems.length - 1));
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        setActiveIndex((i) => Math.max(i - 1, 0));
      } else if (e.key === 'Enter') {
        e.preventDefault();
        if (selectableItems[activeIndex]) {
          onSelect(selectableItems[activeIndex].value);
        }
      } else if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };

    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [visible, activeIndex, selectableItems, onSelect, onClose]);

  if (!visible || !cursorRect || selectableItems.length === 0) {
    return null;
  }

  return (
    <div
      ref={menuRef}
      className="fixed z-[9999] overflow-hidden rounded-xl border border-white/10 bg-[#14151a]/96 shadow-[0_18px_48px_rgba(0,0,0,0.55)] backdrop-blur-2xl"
      style={{
        left: `${cursorRect.left}px`,
        top: `${cursorRect.bottom + 4}px`,
        minWidth: '180px',
        maxWidth: '280px',
      }}
    >
      <div className="border-b border-white/10 px-2 py-1.5 text-[11px] font-medium text-white/42">
        引用资产
      </div>
      <div className="ui-scrollbar max-h-48 overflow-y-auto p-1">
        {selectableItems.map((item, index) => (
          <div
            key={`${item.value}-${index}`}
            className={`cursor-pointer rounded-lg px-2 py-1.5 text-xs transition-colors ${
              index === activeIndex
                ? 'bg-white/10 text-white/90'
                : 'text-white/70 hover:bg-white/[0.06] hover:text-white'
            }`}
            onClick={() => onSelect(item.value)}
            onMouseEnter={() => setActiveIndex(index)}
          >
            <div className="flex items-center gap-2">
              <span className="font-mono text-[11px] text-accent">@{item.value}</span>
              <span className="truncate">{item.label}</span>
            </div>
            {item.preview ? (
              <div className="mt-0.5 truncate text-[11px] text-white/38">{item.preview}</div>
            ) : null}
          </div>
        ))}
      </div>
    </div>
  );
});

/**
 * Get cursor position in textarea as a DOMRect
 */
export function getCursorRect(textarea: HTMLTextAreaElement): DOMRect | null {
  if (!textarea.selectionStart && textarea.selectionStart !== 0) {
    return null;
  }

  const cursorPosition = textarea.selectionStart;
  const textBeforeCursor = textarea.value.substring(0, cursorPosition);

  const mirror = document.createElement('div');
  const computed = window.getComputedStyle(textarea);

  mirror.style.position = 'absolute';
  mirror.style.top = '-9999px';
  mirror.style.left = '-9999px';
  mirror.style.visibility = 'hidden';
  mirror.style.whiteSpace = 'pre-wrap';
  mirror.style.wordWrap = 'break-word';
  mirror.style.width = `${textarea.offsetWidth}px`;
  mirror.style.font = computed.font;
  mirror.style.fontSize = computed.fontSize;
  mirror.style.fontFamily = computed.fontFamily;
  mirror.style.lineHeight = computed.lineHeight;
  mirror.style.padding = computed.padding;
  mirror.style.border = computed.border;
  mirror.style.boxSizing = computed.boxSizing;
  mirror.style.wordBreak = 'break-all';

  mirror.textContent = textBeforeCursor + '|';

  document.body.appendChild(mirror);

  const cursorRect = new DOMRect(
    mirror.offsetWidth - 1,
    mirror.offsetHeight - parseInt(computed.lineHeight) || 20,
    1,
    parseInt(computed.lineHeight) || 20
  );

  document.body.removeChild(mirror);

  const scrollTop = textarea.scrollTop;
  const scrollLeft = textarea.scrollLeft;

  return new DOMRect(
    cursorRect.left - scrollLeft,
    cursorRect.top - scrollTop,
    cursorRect.width,
    cursorRect.height
  );
}
