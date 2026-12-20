import { useMemo, useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { UI_POPOVER_TRANSITION_MS } from '@/components/ui/motion';

import { CANVAS_NODE_TYPES } from '@/features/canvas/domain/canvasNodes';
import type { CanvasNodeType } from '@/features/canvas/domain/canvasNodes';
import type { CanvasNodeData } from '@/features/canvas/domain/canvasNodes';
import { basicNodeMenuItems, dramaNodeMenuItems } from './dramaNodes';

interface NodeSelectionMenuAction {
  id: string;
  label: string;
  description?: string;
  icon: ReactNode;
  onClick: () => void;
}

interface NodeSelectionMenuProps {
  position: { x: number; y: number };
  placement?: 'below' | 'above';
  align?: 'start' | 'center';
  allowedTypes?: CanvasNodeType[];
  actions?: NodeSelectionMenuAction[];
  onSelect: (type: CanvasNodeType, data?: Partial<CanvasNodeData>) => void;
  onClose: () => void;
}

export function NodeSelectionMenu({
  position,
  placement = 'below',
  align = 'start',
  allowedTypes,
  actions = [],
  onSelect,
  onClose,
}: NodeSelectionMenuProps) {
  const menuRef = useRef<HTMLDivElement>(null);
  const [isVisible, setIsVisible] = useState(false);

  const allowedTypeSet = useMemo(
    () => (allowedTypes ? new Set(allowedTypes) : null),
    [allowedTypes]
  );

  const visibleBasicMenuItems = useMemo(() => {
    if (!allowedTypeSet) {
      return basicNodeMenuItems;
    }
    return basicNodeMenuItems.filter((item) => allowedTypeSet.has(item.type));
  }, [allowedTypeSet]);

  const visibleDramaMenuItems = useMemo(() => {
    const menuItems = dramaNodeMenuItems.filter((item) => item.type !== CANVAS_NODE_TYPES.subjectExtract);
    if (!allowedTypeSet) {
      return menuItems;
    }
    return menuItems.filter((item) => allowedTypeSet.has(item.type));
  }, [allowedTypeSet]);

  const menuStyle = useMemo(() => {
    const width = allowedTypeSet ? 260 : 300;
    const parentRect = menuRef.current?.offsetParent instanceof HTMLElement
      ? menuRef.current.offsetParent.getBoundingClientRect()
      : null;
    const viewportWidth = parentRect?.width ?? window.innerWidth;
    const viewportHeight = parentRect?.height ?? window.innerHeight;
    const estimatedHeight =
      visibleBasicMenuItems.length * 44
      + visibleDramaMenuItems.length * 42
      + actions.length * 44
      + (actions.length > 0 ? 8 : 0)
      + (visibleDramaMenuItems.length > 0 ? 28 : 0)
      + 16;
    const height = Math.min(estimatedHeight, viewportHeight - 16);
    const rawLeft = align === 'center' ? position.x - width / 2 : position.x;
    const rawTop = placement === 'above' ? position.y - height : position.y;
    return {
      left: Math.max(8, Math.min(rawLeft, viewportWidth - width - 8)),
      top: Math.max(8, Math.min(rawTop, viewportHeight - height - 8)),
      width,
    };
  }, [actions.length, align, allowedTypeSet, placement, position.x, position.y, visibleBasicMenuItems.length, visibleDramaMenuItems.length]);

  useEffect(() => {
    requestAnimationFrame(() => {
      setIsVisible(true);
    });
  }, []);

  const handleClose = useCallback(() => {
    setIsVisible(false);
    setTimeout(onClose, UI_POPOVER_TRANSITION_MS);
  }, [onClose]);

  useEffect(() => {
    const onPointerDown = (event: MouseEvent) => {
      if (menuRef.current?.contains(event.target as Node)) {
        return;
      }

      handleClose();
    };

    document.addEventListener('mousedown', onPointerDown, true);
    return () => {
      document.removeEventListener('mousedown', onPointerDown, true);
    };
  }, [handleClose]);

  return (
    <div
      ref={menuRef}
      className={`
        absolute z-50 overflow-visible rounded-xl border border-white/10 bg-[#14151a]/96 p-2 shadow-[0_12px_28px_rgba(0,0,0,0.48)] backdrop-blur-2xl
        transition-opacity duration-150
        ${isVisible ? 'opacity-100' : 'opacity-0'}
      `}
      style={menuStyle}
    >
      {actions.length > 0 && (
        <div className="mb-1 space-y-1 border-b border-white/10 pb-1">
          {actions.map((action, index) => (
            <button
              key={action.id}
              className="group flex h-10 w-full items-center gap-2 rounded-lg px-2 text-left transition-colors hover:bg-white/[0.07]"
              style={{ transitionDelay: isVisible ? `${index * 24}ms` : '0ms' }}
              title={action.description}
              onClick={() => {
                handleClose();
                setTimeout(action.onClick, UI_POPOVER_TRANSITION_MS + 10);
              }}
            >
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-white/18 bg-white/[0.055] text-sky-300 transition-colors group-hover:bg-white/10 group-hover:text-sky-200">
                {action.icon}
              </span>
              <span className="block min-w-0 flex-1 truncate text-[14px] font-semibold leading-5 text-white/92">
                {action.label}
              </span>
            </button>
          ))}
        </div>
      )}

      {visibleBasicMenuItems.length > 0 && (
        <div className="space-y-1">
          {visibleBasicMenuItems.map((item, index) => (
            (() => {
              const Icon = item.icon;
              return (
                <button
                  key={item.id}
                  className="group flex h-10 w-full items-center gap-2 rounded-lg px-2 text-left transition-colors hover:bg-white/[0.07]"
                  style={{ transitionDelay: isVisible ? `${index * 24}ms` : '0ms' }}
                  title={item.description}
                  onClick={() => {
                    handleClose();
                    setTimeout(() => onSelect(item.type, item.defaultData), UI_POPOVER_TRANSITION_MS + 10);
                  }}
                >
                  <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-white/18 bg-white/[0.055] text-white/78 transition-colors group-hover:bg-white/10 group-hover:text-white">
                    <Icon className="h-4.5 w-4.5" />
                  </span>
                  <span className="block min-w-0 flex-1 truncate text-[14px] font-semibold leading-5 text-white/92">
                    {item.label}
                  </span>
                </button>
              );
            })()
          ))}
        </div>
      )}

      {visibleDramaMenuItems.length > 0 && (
        <div className="mt-1 border-t border-white/10 pt-1">
          {visibleDramaMenuItems.map((item, index) => {
            const Icon = item.icon;
            return (
              <button
                key={item.id}
                className="flex h-10 w-full items-center gap-2 rounded-lg px-2 text-left transition-colors hover:bg-white/[0.07]"
                style={{ transitionDelay: isVisible ? `${index * 20}ms` : '0ms' }}
                onClick={() => {
                  handleClose();
                  setTimeout(() => onSelect(item.type, item.defaultData), UI_POPOVER_TRANSITION_MS + 10);
                }}
              >
                <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-white/12 bg-white/[0.06]">
                  <Icon className="h-3.5 w-3.5 text-white/78" />
                </div>
                <div className="min-w-0 truncate text-[13px] font-semibold leading-5 text-white/88">{item.label}</div>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
