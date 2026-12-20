import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { withJikBilling } from '@/features/canvas/models/media/jik/spec';
import { ChevronDown, ChevronRight, RotateCcw } from 'lucide-react';

import { UiPanel } from '@/components/ui';
import { getModelProvider, listModelProviders } from '@/features/canvas/models';
import { getProviderLogoPath, ProviderLogo } from '@/features/canvas/models/providerLogos';
import { useSettingsStore } from '@/stores/settingsStore';

export type ProviderModelOption = {
  id: string;
  displayName: string;
  providerId: string;
  description?: string;
};

type ProviderModelSelectProps = {
  models: ProviderModelOption[];
  value: string;
  onChange: (modelId: string) => void;
  disabled?: boolean;
  className?: string;
  ariaLabel?: string;
  /** 空值选项文案（例如「沿用全局设置」「请选择图片模型」）；不传则不提供空选项 */
  placeholder?: string;
  placeholderDisabled?: boolean;
  /** ui：与画布一致的两栏面板（默认）；native：浏览器原生 select，用于与同排原生控件对齐 */
  variant?: 'ui' | 'native';
  /** 面板层级：弹窗内使用时需要高于弹窗本身，默认 140 */
  panelZIndex?: number;
};

interface PanelAnchor {
  left: number;
  top: number;
  placement: 'above' | 'below';
}

const PANEL_WIDTH = 420;
const PANEL_HEIGHT = 320;
const PANEL_MARGIN = 12;

function ModelIcon({ label, className = '' }: { label?: string; className?: string }) {
  const normalized = (label || 'AI').trim();
  const text = normalized
    .split(/\s+/u)
    .map((part) => part[0])
    .join('')
    .slice(0, 2)
    .toUpperCase() || 'AI';

  return (
    <span className={`inline-flex items-center justify-center rounded bg-white text-[10px] font-black text-black ${className}`}>
      {text}
    </span>
  );
}

function normalizeDisplayName(name: string): string {
  return name.replace(/\s*\([^)]*\)\s*$/u, '').trim() || name;
}

function ProviderGlyph({ providerId, label, className }: { providerId: string; label: string; className: string }) {
  if (getProviderLogoPath(providerId)) {
    return <ProviderLogo providerId={providerId} className={className} />;
  }
  return <ModelIcon label={label} className={`${className} shrink-0 rounded-[5px] text-[9px]`} />;
}

/**
 * 按「供应商 → 模型」两栏面板分组的模型选择框。
 * 版式与画布节点内的模型选择器一致：面板左侧列出供应商（含 logo），右侧列出该供应商下的模型。
 * 供应商顺序、名称、已启用范围全部取自画布同一套模型注册表。
 */
export function ProviderModelSelect({
  models,
  value,
  onChange,
  disabled,
  className = '',
  ariaLabel,
  placeholder,
  placeholderDisabled = false,
  variant = 'ui',
  panelZIndex = 140,
}: ProviderModelSelectProps) {
  const { t } = useTranslation();
  const modelName = (model: ProviderModelOption) => withJikBilling(model.id, normalizeDisplayName(model.displayName), t);
  const customApiProviders = useSettingsStore((state) => state.customApiProviders);
  const providerEnabled = useSettingsStore((state) => state.providerEnabled);

  const containerRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [anchor, setAnchor] = useState<PanelAnchor | null>(null);
  const [panelProviderId, setPanelProviderId] = useState('');

  const groups = useMemo(() => {
    const providerOrder = listModelProviders(customApiProviders, providerEnabled).map((provider) => provider.id);
    const buckets = new Map<string, ProviderModelOption[]>();
    models.forEach((model) => {
      const list = buckets.get(model.providerId) ?? [];
      list.push(model);
      buckets.set(model.providerId, list);
    });

    return Array.from(buckets.entries())
      .map(([providerId, items]) => {
        const provider = getModelProvider(providerId, customApiProviders);
        return {
          providerId,
          label: provider.label || provider.name || providerId,
          models: items,
          order: providerOrder.indexOf(providerId),
        };
      })
      .sort((left, right) => {
        const leftOrder = left.order < 0 ? Number.MAX_SAFE_INTEGER : left.order;
        const rightOrder = right.order < 0 ? Number.MAX_SAFE_INTEGER : right.order;
        return leftOrder === rightOrder ? left.label.localeCompare(right.label) : leftOrder - rightOrder;
      });
  }, [models, customApiProviders, providerEnabled]);

  const selected = useMemo(() => models.find((model) => model.id === value), [models, value]);
  const selectedProvider = useMemo(
    () => (selected ? getModelProvider(selected.providerId, customApiProviders) : null),
    [customApiProviders, selected]
  );

  const currentProviderId = selected?.providerId || groups[0]?.providerId || '';
  const displayProviderId = panelProviderId || currentProviderId;
  const displayProvider = groups.find((group) => group.providerId === displayProviderId);
  const displayModels = displayProvider?.models ?? [];

  const selectedName = selected ? modelName(selected) : (value || placeholder || '');
  const canResetToPlaceholder = placeholder !== undefined && !placeholderDisabled;

  const optionNodes = (
    <>
      {placeholder !== undefined
        ? <option value="" disabled={placeholderDisabled}>{placeholder}</option>
        : null}
      {value && !selected ? <option value={value}>{value}</option> : null}
      {groups.map((group) => (
        <optgroup key={group.providerId} label={group.label}>
          {group.models.map((model) => <option key={model.id} value={model.id}>{withJikBilling(model.id, model.displayName, t)}</option>)}
        </optgroup>
      ))}
    </>
  );

  const getPanelAnchor = useCallback((): PanelAnchor | null => {
    const rect = triggerRef.current?.getBoundingClientRect();
    if (!rect) {
      return null;
    }
    const maxLeft = Math.max(PANEL_MARGIN, window.innerWidth - PANEL_WIDTH - PANEL_MARGIN);
    const spaceBelow = window.innerHeight - rect.bottom;
    const placement = spaceBelow < PANEL_HEIGHT + PANEL_MARGIN && rect.top > PANEL_HEIGHT + PANEL_MARGIN
      ? 'above'
      : 'below';
    return {
      left: Math.max(PANEL_MARGIN, Math.min(maxLeft, rect.left)),
      top: placement === 'below' ? rect.bottom + 8 : rect.top - 8,
      placement,
    };
  }, []);

  useEffect(() => {
    if (!open) {
      return;
    }

    let raf: number | null = null;
    const follow = () => {
      const next = getPanelAnchor();
      setAnchor((previous) => (
        next
        && previous
        && previous.left === next.left
        && previous.top === next.top
        && previous.placement === next.placement
          ? previous
          : next
      ));
      raf = requestAnimationFrame(follow);
    };
    follow();

    return () => {
      if (raf !== null) {
        cancelAnimationFrame(raf);
      }
    };
  }, [getPanelAnchor, open]);

  useEffect(() => {
    if (!open) {
      return;
    }

    const handlePointerDown = (event: MouseEvent) => {
      const target = event.target as Node | null;
      if (containerRef.current?.contains(target ?? null) || panelRef.current?.contains(target ?? null)) {
        return;
      }
      setOpen(false);
    };
    const handleEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setOpen(false);
        triggerRef.current?.focus();
      }
    };

    document.addEventListener('mousedown', handlePointerDown, true);
    document.addEventListener('keydown', handleEscape);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown, true);
      document.removeEventListener('keydown', handleEscape);
    };
  }, [open]);

  if (variant === 'native') {
    return (
      <select className={className} value={value} disabled={disabled} aria-label={ariaLabel}
        onChange={(event) => onChange(event.target.value)}>
        {optionNodes}
      </select>
    );
  }

  const toggle = () => {
    if (disabled) {
      return;
    }
    if (open) {
      setOpen(false);
      return;
    }
    setPanelProviderId(currentProviderId);
    setAnchor(getPanelAnchor());
    setOpen(true);
  };

  return (
    <div ref={containerRef} className={`min-w-0 ${className || 'w-full'}`}>
      <button
        ref={triggerRef}
        type="button"
        aria-label={ariaLabel}
        aria-haspopup="listbox"
        aria-expanded={open}
        disabled={disabled}
        onClick={toggle}
        className={`group inline-flex h-9 w-full min-w-0 items-center gap-1.5 rounded-[6px] border bg-[var(--ui-surface-field)] px-2 text-left text-xs font-medium text-text-dark outline-none transition-colors hover:border-[color:var(--ui-border-strong)] focus-visible:border-accent disabled:cursor-not-allowed disabled:opacity-55 ${
          open ? 'border-accent/60' : 'border-[color:var(--ui-border-soft)]'
        }`}
      >
        {selected && selectedProvider
          ? <ProviderGlyph providerId={selectedProvider.id} label={selectedProvider.label || selectedProvider.name} className="h-4 w-4" />
          : null}
        <span className={`min-w-0 flex-1 truncate ${selected ? '' : 'text-text-muted'}`}>{selectedName}</span>
        <ChevronDown className={`h-3.5 w-3.5 shrink-0 text-text-muted transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>

      {open && typeof document !== 'undefined' && anchor && createPortal(
        <div
          ref={panelRef}
          data-canvas-editor-popover="true"
          className="fixed"
          style={{
            zIndex: panelZIndex,
            left: anchor.left,
            top: anchor.top,
            transform: anchor.placement === 'above' ? 'translateY(-100%)' : undefined,
          }}
        >
          <div className="flex h-[320px] items-stretch gap-2">
            <UiPanel className="h-full w-[156px] rounded-xl border-0 bg-[#111217]/95 p-1.5 shadow-2xl backdrop-blur-xl">
              <div className="ui-scrollbar h-full overflow-y-auto pr-0.5">
                <div className="space-y-1">
                  {groups.map((group) => {
                    const active = group.providerId === displayProviderId;
                    return (
                      <button
                        key={group.providerId}
                        type="button"
                        className={`flex h-9 w-full items-center gap-2 rounded-lg px-2 text-left text-xs transition-colors ${
                          active
                            ? 'bg-white/10 text-white/90'
                            : 'text-white/48 hover:bg-white/[0.06] hover:text-white/90'
                        }`}
                        onClick={() => setPanelProviderId(group.providerId)}
                      >
                        <ProviderGlyph providerId={group.providerId} label={group.label} className="h-5 w-5" />
                        <span className="min-w-0 flex-1 truncate font-semibold">{group.label}</span>
                        <ChevronRight className="h-3 w-3 shrink-0 text-white/30" />
                      </button>
                    );
                  })}
                </div>
              </div>
            </UiPanel>

            <UiPanel className="h-full w-[246px] rounded-xl border-0 bg-[#111217]/95 p-1.5 shadow-2xl backdrop-blur-xl">
              <div className="ui-scrollbar h-full overflow-y-auto pr-0.5">
                <div className="space-y-1">
                  {canResetToPlaceholder && (
                    <button
                      type="button"
                      className={`flex min-h-9 w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-xs transition-colors ${
                        value ? 'text-white/48 hover:bg-white/[0.06] hover:text-white/90' : 'bg-white/10 text-white/90'
                      }`}
                      onClick={() => {
                        onChange('');
                        setOpen(false);
                      }}
                    >
                      <RotateCcw className="h-4 w-4 shrink-0" />
                      <span className="min-w-0 flex-1 truncate font-semibold">{placeholder}</span>
                    </button>
                  )}
                  {displayModels.map((model) => {
                    const active = model.id === value;
                    return (
                      <button
                        key={model.id}
                        type="button"
                        title={model.description}
                        className={`flex min-h-9 w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-xs transition-colors ${
                          active
                            ? 'bg-white/10 text-white/90'
                            : 'text-white/48 hover:bg-white/[0.06] hover:text-white/90'
                        }`}
                        onClick={() => {
                          onChange(model.id);
                          setOpen(false);
                        }}
                      >
                        <ProviderGlyph providerId={model.providerId} label={model.displayName} className="h-5 w-5" />
                        <span className="min-w-0 flex-1 truncate font-semibold" title={modelName(model)}>{modelName(model)}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            </UiPanel>
          </div>
        </div>,
        document.body
      )}
    </div>
  );
}
