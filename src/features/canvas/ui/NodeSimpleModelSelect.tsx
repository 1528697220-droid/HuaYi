import { memo, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ChevronDown, ChevronRight } from 'lucide-react';

import { UiChipButton, UiPanel } from '@/components/ui';
import {
  getModelProvider,
  type MediaModelDefinition,
  type ModelProviderDefinition,
} from '@/features/canvas/models';
import { getProviderLogoPath, ProviderLogo } from '@/features/canvas/models/providerLogos';
import { useSettingsStore } from '@/stores/settingsStore';

interface NodeSimpleModelSelectProps {
  models: MediaModelDefinition[];
  selectedModel: MediaModelDefinition;
  onModelChange: (modelId: string) => void;
  chipClassName?: string;
  modelChipClassName?: string;
  modelPanelClassName?: string;
  providerOptionClassName?: string;
  modelOptionClassName?: string;
  showProviderName?: boolean;
  /** 触发器内部的图标 / 模型名 / 供应商名样式（默认按画布节点的小号 chip） */
  iconClassName?: string;
  modelTextClassName?: string;
  providerTextClassName?: string;
}

interface PanelAnchor {
  left: number;
  top: number;
  placement: 'above' | 'below';
}

const MODEL_PANEL_WIDTH = 420;
const MODEL_PANEL_MARGIN = 12;
const DEFAULT_MODEL_PANEL_CLASS_NAME = 'p-0';
const DEFAULT_PROVIDER_OPTION_CLASS_NAME = '';
const DEFAULT_MODEL_OPTION_CLASS_NAME = '';

function ModelIcon({ label, className = '' }: { label?: string; className?: string }) {
  const normalized = (label || 'AI').trim();
  const text = normalized
    .split(/\s+/u)
    .map((part) => part[0])
    .join('')
    .slice(0, 2)
    .toUpperCase() || 'AI';

  return (
    <span
      className={`inline-flex items-center justify-center rounded bg-white text-[10px] font-black text-black ${className}`}
    >
      {text}
    </span>
  );
}

function normalizeDisplayName(name: string): string {
  return name.replace(/\s*\([^)]*\)\s*$/u, '').trim() || name;
}

export const NodeSimpleModelSelect = memo(({
  models,
  selectedModel,
  onModelChange,
  chipClassName = '',
  modelChipClassName = 'w-auto justify-start',
  modelPanelClassName = DEFAULT_MODEL_PANEL_CLASS_NAME,
  providerOptionClassName = DEFAULT_PROVIDER_OPTION_CLASS_NAME,
  modelOptionClassName = DEFAULT_MODEL_OPTION_CLASS_NAME,
  showProviderName = false,
  iconClassName = 'h-3.5 w-3.5',
  modelTextClassName = 'text-[10px] font-semibold leading-none',
  providerTextClassName = 'text-[10px] leading-none text-text-muted/75',
}: NodeSimpleModelSelectProps) => {
  const customApiProviders = useSettingsStore((state) => state.customApiProviders);
  const containerRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [renderPanel, setRenderPanel] = useState(false);
  const [isPanelVisible, setIsPanelVisible] = useState(false);
  const [panelAnchor, setPanelAnchor] = useState<PanelAnchor | null>(null);
  const [panelProviderId, setPanelProviderId] = useState(selectedModel.providerId);

  const selectedProvider = useMemo(
    () => getModelProvider(selectedModel.providerId, customApiProviders),
    [customApiProviders, selectedModel.providerId]
  );

  const providerOptions = useMemo<ModelProviderDefinition[]>(() => {
    const uniqueProviderIds = Array.from(new Set(models.map((model) => model.providerId)));
    return uniqueProviderIds.map((providerId) => getModelProvider(providerId, customApiProviders));
  }, [customApiProviders, models]);

  const providerModels = useMemo(
    () => models.filter((model) => model.providerId === panelProviderId),
    [models, panelProviderId]
  );

  useEffect(() => {
    const handleOutside = (event: MouseEvent) => {
      const target = event.target as globalThis.Node;
      if (containerRef.current?.contains(target) || panelRef.current?.contains(target)) {
        return;
      }
      setOpen(false);
    };
    document.addEventListener('mousedown', handleOutside, true);
    return () => document.removeEventListener('mousedown', handleOutside, true);
  }, []);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    let raf1: number | null = null;
    let raf2: number | null = null;
    if (!open) {
      setIsPanelVisible(false);
      timer = setTimeout(() => setRenderPanel(false), 180);
      return () => {
        if (timer) clearTimeout(timer);
      };
    }
    setRenderPanel(true);
    raf1 = requestAnimationFrame(() => {
      raf2 = requestAnimationFrame(() => setIsPanelVisible(true));
    });
    return () => {
      if (raf1) cancelAnimationFrame(raf1);
      if (raf2) cancelAnimationFrame(raf2);
    };
  }, [open]);

  useEffect(() => {
    if (!open) {
      return;
    }
    let rafId: number | null = null;
    const updateAnchor = () => {
      setPanelAnchor(getPanelAnchor());
      rafId = requestAnimationFrame(updateAnchor);
    };
    updateAnchor();
    return () => {
      if (rafId !== null) {
        cancelAnimationFrame(rafId);
      }
    };
  }, [open]);

  const getPanelAnchor = (): PanelAnchor | null => {
    const rect = triggerRef.current?.getBoundingClientRect();
    if (!rect) return null;
    const maxLeft = Math.max(MODEL_PANEL_MARGIN, window.innerWidth - MODEL_PANEL_WIDTH - MODEL_PANEL_MARGIN);
    const placement = rect.top < 250 ? 'below' : 'above';
    return {
      left: Math.max(MODEL_PANEL_MARGIN, Math.min(maxLeft, rect.left)),
      top: placement === 'below' ? rect.bottom + 8 : rect.top - 8,
      placement,
    };
  };

  const selectedModelName = normalizeDisplayName(selectedModel.displayName);
  const selectedProviderName = selectedProvider.label || selectedProvider.name;

  return (
    <div ref={containerRef} className="flex min-w-0 items-center gap-1">
      <div ref={triggerRef} className="relative flex min-w-0">
        <UiChipButton
          active={open}
          className={`${chipClassName} ${modelChipClassName}`}
          onClick={(event) => {
            event.stopPropagation();
            if (open) {
              setOpen(false);
              return;
            }
            setPanelProviderId(selectedModel.providerId || models[0]?.providerId || '');
            setPanelAnchor(getPanelAnchor());
            setOpen(true);
          }}
        >
          {getProviderLogoPath(selectedProvider.id) ? (
            <ProviderLogo providerId={selectedProvider.id} className={iconClassName} />
          ) : (
            <ModelIcon label={selectedProviderName} className={`${iconClassName} shrink-0 rounded-[4px]`} />
          )}
          <span className={`min-w-0 truncate ${modelTextClassName}`}>
            {selectedModelName}
          </span>
          {showProviderName && (
            <span className={`shrink-0 ${providerTextClassName}`}>
              {selectedProviderName}
            </span>
          )}
          <ChevronDown className={`ml-0.5 h-3 w-3 shrink-0 text-text-muted transition-transform ${open ? 'rotate-180' : ''}`} />
        </UiChipButton>
      </div>

      {typeof document !== 'undefined' && renderPanel && createPortal(
        <div
          ref={panelRef}
          data-canvas-editor-popover="true"
          className={`fixed z-[90] transition-opacity duration-200 ease-out ${
            isPanelVisible ? 'opacity-100' : 'pointer-events-none opacity-0'
          }`}
          style={panelAnchor
            ? {
                left: panelAnchor.left,
                top: panelAnchor.placement === 'below'
                  ? panelAnchor.top
                  : Math.max(MODEL_PANEL_MARGIN, panelAnchor.top),
                transform: panelAnchor.placement === 'below' ? undefined : 'translateY(-100%)',
              }
            : undefined}
        >
          <div className={`flex h-[320px] items-stretch gap-2 ${modelPanelClassName}`}>
            <UiPanel className="h-full w-[156px] rounded-xl border-0 bg-[#111217]/95 p-1.5 shadow-2xl backdrop-blur-xl">
              <div className="ui-scrollbar h-full overflow-y-auto pr-0.5">
                <div className="space-y-1">
                  {providerOptions.map((provider) => {
                    const active = provider.id === panelProviderId;
                    const providerLabel = provider.label || provider.name;
                    return (
                      <button
                        key={provider.id}
                        className={`flex h-9 w-full items-center gap-2 rounded-lg px-2 text-left text-xs transition-colors ${providerOptionClassName} ${
                          active
                            ? 'bg-white/10 text-white/90'
                            : 'text-white/48 hover:bg-white/[0.06] hover:text-white/90'
                        }`}
                        onClick={(event) => {
                          event.stopPropagation();
                          setPanelProviderId(provider.id);
                        }}
                      >
                        {getProviderLogoPath(provider.id) ? (
                          <ProviderLogo providerId={provider.id} className="h-5 w-5" />
                        ) : (
                          <ModelIcon label={providerLabel} className="h-5 w-5 shrink-0 rounded-[5px] text-[9px]" />
                        )}
                        <span className="min-w-0 flex-1 truncate font-semibold">{providerLabel}</span>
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
                  {providerModels.map((model) => {
                    const active = model.id === selectedModel.id;
                    return (
                      <button
                        key={model.id}
                        title={model.description}
                        className={`flex min-h-9 w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-xs transition-colors ${modelOptionClassName} ${
                          active
                            ? 'bg-white/10 text-white/90'
                            : 'text-white/48 hover:bg-white/[0.06] hover:text-white/90'
                        }`}
                        onClick={(event) => {
                          event.stopPropagation();
                          onModelChange(model.id);
                          setOpen(false);
                        }}
                      >
                        {getProviderLogoPath(model.providerId) ? (
                          <ProviderLogo providerId={model.providerId} className="h-5 w-5" />
                        ) : (
                          <ModelIcon label={model.displayName} className="h-5 w-5 shrink-0 rounded-[5px] text-[9px]" />
                        )}
                        <span className="min-w-0 flex-1 truncate font-semibold">
                          {normalizeDisplayName(model.displayName)}
                        </span>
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
});

NodeSimpleModelSelect.displayName = 'NodeSimpleModelSelect';
