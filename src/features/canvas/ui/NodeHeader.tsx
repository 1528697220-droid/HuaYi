import {
  type CSSProperties,
  type ReactNode,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';

type HeaderAdjust = {
  x?: number;
  y?: number;
  scale?: number;
};

type NodeHeaderProps = {
  icon?: ReactNode;
  titleText?: string;
  metaText?: string;
  title?: ReactNode;
  meta?: ReactNode;
  subtitle?: ReactNode;
  rightSlot?: ReactNode;
  className?: string;
  iconClassName?: string;
  toneClassName?: string;
  titleClassName?: string;
  metaClassName?: string;
  titleRowClassName?: string;
  subtitleClassName?: string;
  headerAdjust?: HeaderAdjust;
  iconAdjust?: HeaderAdjust;
  titleAdjust?: HeaderAdjust;
  editable?: boolean;
  onTitleChange?: (value: string) => void;
  onTitleEditingChange?: (editing: boolean) => void;
};

export const NODE_HEADER_TONE_CLASS = 'text-white/58';
export const NODE_HEADER_TITLE_CLASS = 'text-[12px] font-medium leading-none drop-shadow-[0_1px_8px_rgba(0,0,0,0.55)]';
export const NODE_HEADER_META_CLASS = 'text-[10px] leading-none text-white/38';
export const NODE_HEADER_FLOATING_POSITION_CLASS = 'absolute -top-6 left-1 right-1 z-50';
const NODE_HEADER_TITLE_MAX_WIDTH_CLASS = 'max-w-full';

function composeTransformStyle(adjust?: HeaderAdjust): CSSProperties | undefined {
  if (!adjust) {
    return undefined;
  }

  const x = adjust.x ?? 0;
  const y = adjust.y ?? 0;
  const scale = adjust.scale ?? 1;

  if (x === 0 && y === 0 && scale === 1) {
    return undefined;
  }

  return {
    transform: `translate(${x}px, ${y}px) scale(${scale})`,
    transformOrigin: 'center',
  };
}

function joinClasses(...classes: Array<string | undefined>): string {
  return classes.filter(Boolean).join(' ');
}

function sanitizeTitle(value: string | undefined): string {
  return typeof value === 'string' ? value.trim() : '';
}

export function NodeHeader({
  icon,
  titleText,
  metaText,
  title,
  meta,
  subtitle,
  rightSlot,
  className,
  iconClassName,
  toneClassName,
  titleClassName,
  metaClassName,
  titleRowClassName,
  subtitleClassName,
  headerAdjust,
  iconAdjust,
  titleAdjust,
  editable = false,
  onTitleChange,
  onTitleEditingChange,
}: NodeHeaderProps) {
  const tone = toneClassName ?? NODE_HEADER_TONE_CLASS;
  const canEditTitle = editable && typeof titleText === 'string' && typeof onTitleChange === 'function';
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [titleMeasureElement, setTitleMeasureElement] = useState<HTMLElement | null>(null);
  const [isEditingTitle, setIsEditingTitle] = useState(false);
  const [isTitleOverflowing, setIsTitleOverflowing] = useState(false);
  const [draftTitle, setDraftTitle] = useState(() => sanitizeTitle(titleText));

  useEffect(() => {
    onTitleEditingChange?.(isEditingTitle);
  }, [isEditingTitle, onTitleEditingChange]);

  useEffect(() => {
    if (isEditingTitle) {
      return;
    }
    setDraftTitle(sanitizeTitle(titleText));
  }, [isEditingTitle, titleText]);

  useEffect(() => {
    if (!isEditingTitle) {
      return;
    }
    inputRef.current?.focus();
    inputRef.current?.select();
  }, [isEditingTitle]);

  useEffect(() => {
    if (!titleMeasureElement || isEditingTitle) {
      setIsTitleOverflowing(false);
      return;
    }

    const measureOverflow = () => {
      const nextOverflowing =
        titleMeasureElement.scrollWidth - titleMeasureElement.clientWidth > 1;
      setIsTitleOverflowing((previous) =>
        previous === nextOverflowing ? previous : nextOverflowing
      );
    };

    measureOverflow();
    const frameId = requestAnimationFrame(measureOverflow);
    const observer = new ResizeObserver(measureOverflow);
    observer.observe(titleMeasureElement);

    return () => {
      cancelAnimationFrame(frameId);
      observer.disconnect();
    };
  }, [isEditingTitle, titleMeasureElement, titleText]);

  const commitTitle = useCallback(() => {
    if (!canEditTitle || !onTitleChange) {
      setIsEditingTitle(false);
      return;
    }

    const fallbackTitle = sanitizeTitle(titleText);
    const nextTitle = sanitizeTitle(draftTitle) || fallbackTitle;

    if (nextTitle && nextTitle !== fallbackTitle) {
      onTitleChange(nextTitle);
    }

    setDraftTitle(nextTitle || fallbackTitle);
    setIsEditingTitle(false);
  }, [canEditTitle, draftTitle, onTitleChange, titleText]);

  const cancelTitleEdit = useCallback(() => {
    setDraftTitle(sanitizeTitle(titleText));
    setIsEditingTitle(false);
  }, [titleText]);

  const titleFadeStyle = undefined;

  const resolvedTitle = useMemo(() => {
    if (!canEditTitle) {
      if (titleText) {
        return (
          <span
            ref={setTitleMeasureElement}
            title={titleText}
            className={joinClasses(
            'block min-w-0 overflow-visible whitespace-nowrap cursor-grab select-none tracking-[0.01em] active:cursor-grabbing',
              NODE_HEADER_TITLE_MAX_WIDTH_CLASS,
              NODE_HEADER_TITLE_CLASS,
              tone,
              titleClassName
            )}
            style={titleFadeStyle}
          >
            {titleText}
          </span>
        );
      }
      return title;
    }

    if (isEditingTitle) {
      return (
        <input
          ref={inputRef}
          value={draftTitle}
          onChange={(event) => setDraftTitle(event.target.value)}
          onBlur={commitTitle}
          onPointerDown={(event) => event.stopPropagation()}
          onClick={(event) => event.stopPropagation()}
          onDoubleClick={(event) => event.stopPropagation()}
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              event.preventDefault();
              commitTitle();
              return;
            }
            if (event.key === 'Escape') {
              event.preventDefault();
              cancelTitleEdit();
            }
          }}
          className={joinClasses(
            'nodrag nowheel h-6 min-w-[70px] w-full max-w-full rounded-md border border-white/14 bg-[#16181c]/95 px-2 text-[12px] font-medium text-white/90 outline-none focus:border-accent/70',
            titleClassName
          )}
        />
      );
    }

    return (
      <button
        type="button"
        ref={setTitleMeasureElement}
        className={joinClasses(
          'block min-w-0 overflow-visible whitespace-nowrap cursor-text select-none rounded px-0 text-left tracking-[0.01em] hover:text-white/90',
          NODE_HEADER_TITLE_MAX_WIDTH_CLASS,
          NODE_HEADER_TITLE_CLASS,
          tone,
          titleClassName
        )}
        style={titleFadeStyle}
        title={titleText}
        onClick={(event) => {
          event.stopPropagation();
          setIsEditingTitle(true);
        }}
        onDoubleClick={(event) => {
          event.stopPropagation();
          setIsEditingTitle(true);
        }}
      >
        {titleText}
      </button>
    );
  }, [
    canEditTitle,
    cancelTitleEdit,
    commitTitle,
    draftTitle,
    isEditingTitle,
    isTitleOverflowing,
    title,
    titleFadeStyle,
    titleClassName,
    titleText,
    tone,
  ]);

  const resolvedMeta = metaText
    ? <span className={joinClasses(NODE_HEADER_META_CLASS, metaClassName)}>{metaText}</span>
    : meta;

  return (
    <div className={joinClasses('w-full max-w-full overflow-visible', className)}>
      <div className="min-w-0 flex-1 overflow-visible" style={composeTransformStyle(headerAdjust)}>
        <div className={joinClasses('flex w-full items-baseline justify-between gap-2 overflow-visible', titleRowClassName)}>
          <div className="flex min-w-0 flex-1 items-baseline gap-1 overflow-visible">
            {icon ? (
              <span
                className={joinClasses('inline-flex items-center justify-center self-center', tone, iconClassName)}
                style={composeTransformStyle(iconAdjust)}
              >
                {icon}
              </span>
            ) : null}
            <div
              className="flex min-w-0 flex-1 items-baseline gap-2 overflow-visible"
              style={composeTransformStyle(titleAdjust)}
            >
              {resolvedTitle}
              {resolvedMeta}
            </div>
          </div>
          {rightSlot ? <div className="ml-2 flex shrink-0 items-baseline">{rightSlot}</div> : null}
        </div>
        {subtitle ? (
          <div className={joinClasses('text-[11px] text-text-muted/80', subtitleClassName)}>
            {subtitle}
          </div>
        ) : null}
      </div>
    </div>
  );
}



