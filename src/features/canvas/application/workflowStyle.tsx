import { Palette } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { createPortal } from 'react-dom';

import { useSettingsStore, type GlobalImageStylePreset } from '@/stores/settingsStore';

export const DRAMA_WORKFLOW_STYLE_SCOPE = 'drama';
export const DRAMA_WORKFLOW_STYLE_INLINE_PROMPT_FLAG = 'workflowStyleInlinePrompt';

export const DRAMA_WORKFLOW_STYLE_PRESETS: GlobalImageStylePreset[] = [
  { id: 'portrait-realistic', label: '真人写实', prompt: '人像写实风格，真实摄影质感，自然肤色，电影级光影，细节清晰' },
  { id: 'anime-jp-kr', label: '动漫-日韩', prompt: '日韩动漫风格，清爽线条，柔和色彩，细腻光影，角色表情自然' },
  { id: '3d-cg', label: '3D CG', prompt: '3D CG风格，高质量三维渲染，精致材质，体积光，电影级构图' },
  { id: '3d-pixar', label: '3D-皮克斯卡通', prompt: '皮克斯式3D卡通风格，圆润造型，明亮色彩，温暖光影，表情夸张可爱' },
  { id: 'guofeng-3d', label: '国风3D', prompt: '国风3D风格，东方审美，服饰与场景遵循剧情年代，精致材质，电影级光影' },
  { id: 'anime-q', label: '动漫-Q版可爱', prompt: 'Q版可爱动漫风格，大头小身比例，圆润五官，明亮色彩，治愈氛围' },
  { id: 'anime-shinkai', label: '动漫-新海诚', prompt: '新海诚式动漫风格，通透天空，细腻光影，高饱和色彩，青春电影感' },
  { id: 'anime-ghibli', label: '动漫-吉卜力', prompt: '吉卜力式动画风格，手绘质感，自然田园氛围，温暖柔和色彩，生活感' },
  { id: 'pixel', label: '风格化-像素风', prompt: '像素艺术风格，复古游戏画面，清晰像素块，强烈色彩对比' },
];

const DRAMA_WORKFLOW_STYLE_PREVIEW_PATHS: Record<string, string> = Object.fromEntries(
  DRAMA_WORKFLOW_STYLE_PRESETS.map((style) => [
    style.id,
    `/workflow-style-previews/${style.id}.webp`,
  ])
);

/**
 * 早期版本把整个风格对象（{ id, label, prompt }）直接存进了 workflow.stylePrompt，
 * 导致渲染时 `prompt.trim()` 抛错并让整棵 React 树被卸载（窗口全黑）。
 * 这里统一把历史脏数据收敛成字符串。
 */
export function normalizeDramaStylePrompt(value: unknown): string {
  if (typeof value === 'string') {
    return value;
  }
  if (value && typeof value === 'object') {
    const candidate = value as { prompt?: unknown; text?: unknown };
    if (typeof candidate.prompt === 'string') {
      return candidate.prompt;
    }
    if (typeof candidate.text === 'string') {
      return candidate.text;
    }
  }
  return '';
}

export function isDramaWorkflowStyleEnabled(data: unknown): boolean {
  return (data as { workflowStyleScope?: unknown } | null | undefined)?.workflowStyleScope === DRAMA_WORKFLOW_STYLE_SCOPE;
}

export function isDramaWorkflowStyleInlinePrompt(data: unknown): boolean {
  return (data as { workflowStyleInlinePrompt?: unknown } | null | undefined)?.workflowStyleInlinePrompt === true;
}

export function shouldAppendDramaWorkflowStyle(data: unknown): boolean {
  return isDramaWorkflowStyleEnabled(data) && !isDramaWorkflowStyleInlinePrompt(data);
}

export function formatDramaWorkflowStylePrefix(style?: GlobalImageStylePreset | null): string {
  const trimmedLabel = style?.label?.trim();
  const trimmedStyle = style?.prompt?.trim();
  if (!trimmedLabel || !trimmedStyle) {
    return '';
  }
  return `【${trimmedLabel}】`;
}

export function prependDramaWorkflowStyle(prompt: string, style?: GlobalImageStylePreset | null): string {
  const trimmedPrompt = prompt.trim();
  const trimmedStyle = style?.prompt?.trim();
  const prefix = formatDramaWorkflowStylePrefix(style);
  if (!trimmedStyle || !prefix || trimmedPrompt.includes(prefix) || trimmedPrompt.includes(trimmedStyle)) {
    return trimmedPrompt;
  }
  return trimmedPrompt ? `${prefix} ${trimmedPrompt}` : prefix;
}

export function expandDramaWorkflowStyleTags(prompt: string, style?: GlobalImageStylePreset | null): string {
  const trimmedStyle = style?.prompt?.trim();
  const prefix = formatDramaWorkflowStylePrefix(style);
  if (!trimmedStyle || !prefix || !prompt.includes(prefix)) {
    return prompt;
  }
  return prompt.split(prefix).join(trimmedStyle);
}

export function appendDramaWorkflowStyle(prompt: string, stylePrompt?: string | null): string {
  const trimmedStyle = stylePrompt?.trim();
  if (!trimmedStyle || prompt.includes(trimmedStyle)) {
    return prompt;
  }
  return `${prompt}${prompt ? '，' : ''}${trimmedStyle}`;
}

interface DramaWorkflowStyleSelectorProps {
  className?: string;
  menuPlacement?: 'top' | 'bottom';
  value?: GlobalImageStylePreset;
  onChange?: (style: GlobalImageStylePreset) => void;
  buttonClassName?: string;
}

export function DramaWorkflowStyleSelector({
  className = '',
  menuPlacement = 'bottom',
  value,
  onChange,
  buttonClassName = '',
}: DramaWorkflowStyleSelectorProps) {
  const buttonRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const storedWorkflowStyle = useSettingsStore((state) => state.globalImageStyle);
  const storeWorkflowStyle = useSettingsStore((state) => state.setGlobalImageStyle);
  const workflowStyle = value ?? storedWorkflowStyle;
  const setWorkflowStyle = onChange ?? storeWorkflowStyle;
  const stylePromptText = normalizeDramaStylePrompt(workflowStyle.prompt);
  const styleLabelText = normalizeDramaStylePrompt(workflowStyle.label);
  const [isOpen, setIsOpen] = useState(false);
  const [customInput, setCustomInput] = useState('');
  const [hoveredStyleId, setHoveredStyleId] = useState<string | null>(null);
  const isLegacyDefaultUnselected = !value && workflowStyle.id === 'portrait-realistic'
    && styleLabelText === '人像写实'
    && stylePromptText === '人像写实风格，真实摄影质感，自然肤色，电影级光影，细节清晰';
  const selectedLabel = stylePromptText.trim() && !isLegacyDefaultUnselected ? styleLabelText.trim() : '';
  // 触发器只显示风格种类本身（如「真人写实」），不加“短剧风格：”前缀。
  const buttonLabel = selectedLabel || '短剧风格';
  const menuStyle = useMemo(() => {
    if (!isOpen || typeof window === 'undefined') {
      return undefined;
    }

    const rect = buttonRef.current?.getBoundingClientRect();
    if (!rect) {
      return {
        left: 10,
        top: 10,
        width: 270,
        maxHeight: 'calc(100vh - 20px)',
      };
    }

    const viewportPadding = 10;
    const menuWidth = 270;
    const left = Math.max(
      viewportPadding,
      Math.min(rect.left + rect.width / 2 - menuWidth / 2, window.innerWidth - menuWidth - viewportPadding)
    );

    if (menuPlacement === 'top') {
      return {
        left,
        top: Math.max(viewportPadding, rect.top - 8),
        width: menuWidth,
        maxHeight: Math.max(240, rect.top - viewportPadding * 2),
        transform: 'translateY(-100%)',
      };
    }

    const top = rect.bottom + 8;
    return {
      left,
      top,
      width: menuWidth,
      maxHeight: `calc(100vh - ${Math.ceil(top + viewportPadding)}px)`,
    };
  }, [isOpen, menuPlacement]);
  const hoveredStyle = useMemo(
    () => DRAMA_WORKFLOW_STYLE_PRESETS.find((style) => style.id === hoveredStyleId) ?? null,
    [hoveredStyleId]
  );
  const previewPanelStyle = useMemo<CSSProperties | undefined>(() => {
    if (!isOpen || !hoveredStyle || typeof window === 'undefined') {
      return undefined;
    }
    const rect = menuRef.current?.getBoundingClientRect();
    const panelWidth = 220;
    const viewportPadding = 10;
    if (!rect) {
      return { left: viewportPadding, top: viewportPadding, width: panelWidth };
    }
    const left = rect.right + panelWidth + viewportPadding * 2 <= window.innerWidth
      ? rect.right + viewportPadding
      : Math.max(viewportPadding, rect.left - panelWidth - viewportPadding);
    const top = Math.max(
      viewportPadding,
      Math.min(rect.top, window.innerHeight - panelWidth - 48 - viewportPadding)
    );
    return { left, top, width: panelWidth };
  }, [hoveredStyle, isOpen]);

  useEffect(() => {
    if (!isOpen) {
      return;
    }

    const handlePointerDown = (event: MouseEvent) => {
      const target = event.target as Node;
      if (buttonRef.current?.contains(target) || menuRef.current?.contains(target)) {
        return;
      }
      setIsOpen(false);
      setHoveredStyleId(null);
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setIsOpen(false);
      }
    };

    document.addEventListener('mousedown', handlePointerDown, true);
    document.addEventListener('keydown', handleKeyDown, true);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown, true);
      document.removeEventListener('keydown', handleKeyDown, true);
    };
  }, [isOpen]);

  return (
    <div className={`relative shrink-0 ${className}`}>
      <button
        ref={buttonRef}
        type="button"
        className={`nodrag inline-flex h-7 max-w-[190px] items-center gap-1 rounded-md border border-white/10 bg-white/[0.045] px-2.5 text-[10px] font-semibold text-white/76 shadow-[0_8px_24px_rgba(0,0,0,0.28)] backdrop-blur transition-colors hover:bg-white/[0.08] hover:text-white/88 ${buttonClassName}`}
        title="短剧工作流风格"
        onMouseDown={(event) => event.stopPropagation()}
        onClick={(event) => {
          event.stopPropagation();
          setCustomInput(workflowStyle.id === 'custom' ? stylePromptText : '');
          setIsOpen((value) => !value);
        }}
      >
        <Palette className="h-3 w-3" />
        <span className="truncate">{buttonLabel}</span>
      </button>
      {isOpen && typeof document !== 'undefined' ? createPortal(
        <div
          ref={menuRef}
          className="nodrag fixed z-[10000] overflow-y-auto rounded-2xl border border-white/10 bg-[#15161b]/98 p-2 shadow-[0_18px_60px_rgba(0,0,0,0.55)] backdrop-blur-2xl"
          style={menuStyle}
          data-canvas-editor-popover="true"
          onMouseDown={(event) => event.stopPropagation()}
          onClick={(event) => event.stopPropagation()}
        >
          <button
            type="button"
            className={`mb-1.5 inline-flex max-w-full items-center rounded-xl border px-3 py-2 text-left text-[12px] transition-colors ${
              !stylePromptText.trim()
                ? 'border-[rgba(128,103,238,0.7)] bg-[rgba(128,103,238,0.22)] text-white'
                : 'border-white/10 bg-white/[0.045] text-white/66 hover:bg-white/[0.08] hover:text-white/86'
            }`}
            onClick={() => {
              setWorkflowStyle({ id: '', label: '', prompt: '' });
              setIsOpen(false);
              setHoveredStyleId(null);
            }}
            onMouseEnter={() => setHoveredStyleId(null)}
          >
            不使用短剧风格
          </button>
          <div className="grid grid-cols-2 gap-1.5">
            {DRAMA_WORKFLOW_STYLE_PRESETS.map((style) => (
              <button
                key={style.id}
                type="button"
                className={`rounded-xl border px-2 py-2 text-left text-[12px] transition-colors ${
                  workflowStyle.id === style.id
                    ? 'border-[rgba(128,103,238,0.7)] bg-[rgba(128,103,238,0.22)] text-white'
                    : 'border-white/10 bg-white/[0.045] text-white/66 hover:bg-white/[0.08] hover:text-white/86'
                }`}
                onClick={() => {
                  setWorkflowStyle(style);
                  setIsOpen(false);
                  setHoveredStyleId(null);
                }}
                onMouseEnter={() => setHoveredStyleId(style.id)}
                onFocus={() => setHoveredStyleId(style.id)}
                onBlur={() => setHoveredStyleId(null)}
              >
                {style.label}
              </button>
            ))}
          </div>
          <div className="mt-2 rounded-xl border border-white/10 bg-white/[0.035] p-2" onMouseEnter={() => setHoveredStyleId(null)}>
            <div className="mb-1.5 flex items-center justify-between px-0.5">
              <span className="text-[11px] text-white/50">自定义短剧风格</span>
              {workflowStyle.id === 'custom' ? (
                <span className="rounded-full bg-[rgba(128,103,238,0.2)] px-1.5 py-0.5 text-[10px] text-[rgb(190,177,255)]">
                  已启用
                </span>
              ) : null}
            </div>
            <textarea
              value={customInput}
              onChange={(event) => setCustomInput(event.target.value)}
              placeholder="输入自定义短剧画面风格，例如：港风胶片、冷色电影感、低饱和写实..."
              rows={3}
              className="nodrag nowheel h-[70px] w-full resize-none rounded-lg border border-white/10 bg-white/[0.035] px-2 py-1.5 text-[11px] leading-relaxed text-white/82 outline-none placeholder:text-white/28 focus:border-[rgba(128,103,238,0.64)] focus:bg-white/[0.055]"
            />
            <button
              type="button"
              className="mt-1.5 flex h-7 w-full items-center justify-center rounded-lg bg-[rgba(128,103,238,0.24)] text-[11px] font-medium text-white transition-colors hover:bg-[rgba(128,103,238,0.36)] disabled:cursor-not-allowed disabled:bg-white/[0.04] disabled:text-white/30"
              disabled={!customInput.trim()}
              onClick={() => {
                const customPrompt = customInput.trim();
                if (!customPrompt) {
                  return;
                }
                setWorkflowStyle({
                  id: 'custom',
                  label: '自定义风格',
                  prompt: customPrompt,
                });
                setIsOpen(false);
              }}
            >
              使用自定义短剧风格
            </button>
          </div>
        </div>,
        document.body
      ) : null}
      {isOpen && hoveredStyle && previewPanelStyle && typeof document !== 'undefined' ? createPortal(
        <div
          className="pointer-events-none fixed z-[10001] overflow-hidden rounded-2xl border border-white/12 bg-[#101116]/95 p-2 shadow-[0_18px_60px_rgba(0,0,0,0.62)] backdrop-blur-2xl"
          style={previewPanelStyle}
        >
          <img
            src={DRAMA_WORKFLOW_STYLE_PREVIEW_PATHS[hoveredStyle.id]}
            alt={`${hoveredStyle.label} ????`}
            className="aspect-square w-full rounded-xl object-cover"
            draggable={false}
          />
          <div className="mt-2 truncate px-1 text-center text-[12px] font-semibold text-white/86">
            {hoveredStyle.label}
          </div>
        </div>,
        document.body
      ) : null}
    </div>
  );
}
