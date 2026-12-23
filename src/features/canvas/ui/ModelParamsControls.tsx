import { memo, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ChevronDown, ChevronRight, SlidersHorizontal, Sparkles } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { withJikBilling } from '@/features/canvas/models/media/jik/spec';

import { AUTO_REQUEST_ASPECT_RATIO } from '@/features/canvas/domain/canvasNodes';
import {
  getModelProvider,
  type AspectRatioOption,
  type ImageModelDefinition,
  type VideoModelDefinition,
  type ResolutionOption,
} from '@/features/canvas/models';
import { getProviderLogoPath, ProviderLogo } from '@/features/canvas/models/providerLogos';
import {
  UiChipButton,
  UiPanel,
  UiInput,
  UiCheckbox,
  UiSelect,
} from '@/components/ui';
import { useSettingsStore } from '@/stores/settingsStore';
import { ImageQualityControl } from './ImageQualityControl';
import { imageQuality } from '../models/imageQuality';
import { NODE_CONTROL_QUALITY_CHIP_CLASS } from './nodeControlStyles';

type ParameterPanel = 'model' | 'params' | 'quality' | 'otherParams' | null;
const QUALITY_PANEL_WIDTH = 216;

interface ModelParamsControlsProps {
  imageModels: Array<ImageModelDefinition | VideoModelDefinition>;
  selectedModel: ImageModelDefinition | VideoModelDefinition;
  resolutionOptions: ResolutionOption[];
  selectedResolution: ResolutionOption;
  selectedAspectRatio: AspectRatioOption;
  aspectRatioOptions: AspectRatioOption[];
  expandDreaminaVersions?: boolean;
  onModelChange: (modelId: string, version?: string) => void;
  onResolutionChange: (resolution: string) => void;
  onAspectRatioChange: (aspectRatio: string) => void;
  extraParams?: Record<string, unknown>;
  onExtraParamChange?: (key: string, value: boolean | number | string) => void;
  showWebSearchToggle?: boolean;
  webSearchEnabled?: boolean;
  onWebSearchToggle?: (enabled: boolean) => void;
  webSearchLabel?: string;
  showProviderName?: boolean;
  triggerSize?: 'md' | 'sm';
  chipClassName?: string;
  modelChipClassName?: string;
  paramsChipClassName?: string;
  modelPanelAlign?: 'center' | 'start';
  paramsPanelAlign?: 'center' | 'start';
  modelPanelClassName?: string;
  paramsPanelClassName?: string;
  providerOptionClassName?: string;
  modelOptionClassName?: string;
  panelPlacement?: 'auto' | 'above' | 'below';
  showExtraParamsInParamsPanel?: boolean;
}

interface PanelAnchor {
  left: number;
  top: number;
  placement: 'above' | 'below';
}

function getCompactModelDisplayName(displayName: string): string {
  const withoutSuffix = displayName.replace(/\s*\([^)]*\)\s*$/u, '').trim() || displayName;
  return withoutSuffix
    .replace(/\s+(?:Video\s+)?(?:Generation|Edit)$/iu, '')
    .replace(/\s+Image\s+Generation$/iu, '')
    .trim() || withoutSuffix;
}

const PANEL_MARGIN = 12;
const MODEL_PANEL_WIDTH = 584;
const PARAMS_PANEL_WIDTH = 246;
const OTHER_PARAMS_PANEL_WIDTH = 210;
const OTHER_PARAMS_PANEL_CLASS_NAME = 'w-[210px] rounded-xl border-white/10 bg-[#111217]/95 p-1.5 shadow-2xl backdrop-blur-xl';
const DEFAULT_MODEL_PANEL_CLASS_NAME = 'inline-block min-w-[584px] max-w-[calc(100vw-32px)] p-1.5';
const DEFAULT_PROVIDER_OPTION_CLASS_NAME =
  'min-w-0 px-2.5 text-left';
const DEFAULT_MODEL_OPTION_CLASS_NAME =
  'min-h-11 min-w-0 max-w-full justify-start px-2.5 py-2 text-left';

function ModelMenuIcon({ label, className = '' }: { label?: string; className?: string }) {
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

function getRatioPreviewStyle(ratio: string): { width: number; height: number } {
  const [rawW, rawH] = ratio.split(':').map((value) => Number(value));
  const width = Number.isFinite(rawW) && rawW > 0 ? rawW : 1;
  const height = Number.isFinite(rawH) && rawH > 0 ? rawH : 1;

  const box = 16;
  if (width >= height) {
    return {
      width: box,
      height: Math.max(6, Math.round((box * height) / width)),
    };
  }

  return {
    width: Math.max(6, Math.round((box * width) / height)),
    height: box,
  };
}

const MENU_PRICE_SETTINGS = {
  displayCurrencyMode: 'cny',
  usdToCnyRate: 7.2,
  preferDiscountedPrice: false,
  grsaiCreditTierId: 'tier-10',
} as const;

function formatMenuUnitPrice(amount: number): string {
  return `¥${amount.toFixed(3).replace(/(\.\d{2})0$/, '$1')}`;
}

function menuPriceUnitSuffix(unit: unknown): string {
  return unit === 'second' ? '/秒' : unit === 'image' ? '/张' : unit === 'run' ? '/条' : '';
}

/**
 * 模型菜单悬停说明：华艺 API 模型用「支持的清晰度档位 + 单价」替代泛化的
 * 「自定义模型」描述；各档价格不同时逐档标出（如 720P ¥0.30/秒），同价时合并显示。
 * 其他供应商保持原有名称 + 描述。
 */
export function buildModelMenuTitle(model: ImageModelDefinition | VideoModelDefinition): string {
  const fallback = [model.displayName, model.description].filter(Boolean).join(' · ');
  if (model.providerId !== 'custom-huayi') return fallback;
  const resolutions = model.resolutions ?? [];
  if (!resolutions.length) return fallback;
  const priced: Array<{ label: string; text: string }> = [];
  for (const option of resolutions) {
    const quote = model.pricing?.quote({ resolution: option.value, settings: MENU_PRICE_SETTINGS });
    if (!quote || !Number.isFinite(quote.amount)) continue;
    priced.push({
      label: option.label,
      text: `${formatMenuUnitPrice(quote.amount)}${menuPriceUnitSuffix(quote.metadata?.unit)}`,
    });
  }
  if (!priced.length) {
    return `${model.displayName} · ${resolutions.map((option) => option.label).join(' / ')}`;
  }
  const uniquePrices = new Set(priced.map((item) => item.text));
  if (uniquePrices.size === 1) {
    return `${model.displayName} · ${priced.map((item) => item.label).join(' / ')} · ${priced[0].text}`;
  }
  return `${model.displayName} · ${priced.map((item) => `${item.label} ${item.text}`).join(' · ')}`;
}

function resolveTranslatedText(
  t: (key: string) => string,
  key: string | undefined,
  fallback: string | undefined
): string {
  if (!key) {
    return fallback ?? '';
  }

  const translated = t(key);
  return translated === key ? (fallback ?? key) : translated;
}

function resolveExtraParamValue(
  key: string,
  extraParams: Record<string, unknown> | undefined,
  defaultExtraParams: Record<string, unknown> | undefined,
  schemaDefault: boolean | number | string | undefined
): boolean | number | string | undefined {
  const currentValue = extraParams?.[key];
  if (typeof currentValue === 'boolean' || typeof currentValue === 'number' || typeof currentValue === 'string') {
    return currentValue;
  }

  const modelDefaultValue = defaultExtraParams?.[key];
  if (
    typeof modelDefaultValue === 'boolean' ||
    typeof modelDefaultValue === 'number' ||
    typeof modelDefaultValue === 'string'
  ) {
    return modelDefaultValue;
  }

  return schemaDefault;
}

export const ModelParamsControls = memo(({
  imageModels,
  selectedModel,
  resolutionOptions,
  selectedResolution,
  selectedAspectRatio,
  aspectRatioOptions,
  expandDreaminaVersions = false,
  onModelChange,
  onResolutionChange,
  onAspectRatioChange,
  extraParams,
  onExtraParamChange,
  showWebSearchToggle = false,
  webSearchEnabled = false,
  onWebSearchToggle,
  webSearchLabel,
  showProviderName = true,
  triggerSize = 'md',
  chipClassName = '',
  modelChipClassName = 'w-auto justify-start',
  paramsChipClassName = 'w-auto justify-start',
  modelPanelAlign = 'center',
  paramsPanelAlign = 'center',
  modelPanelClassName = DEFAULT_MODEL_PANEL_CLASS_NAME,
  paramsPanelClassName = 'w-[246px] rounded-xl border border-white/10 bg-[#111217]/95 p-2.5 shadow-2xl backdrop-blur-xl',
  providerOptionClassName = DEFAULT_PROVIDER_OPTION_CLASS_NAME,
  modelOptionClassName = DEFAULT_MODEL_OPTION_CLASS_NAME,
  panelPlacement = 'auto',
  showExtraParamsInParamsPanel = true,
}: ModelParamsControlsProps) => {
  const { t } = useTranslation();
  const containerRef = useRef<HTMLDivElement>(null);
  const modelTriggerRef = useRef<HTMLDivElement>(null);
  const paramsTriggerRef = useRef<HTMLDivElement>(null);
  const otherParamsTriggerRef = useRef<HTMLDivElement>(null);
  const modelPanelRef = useRef<HTMLDivElement>(null);
  const paramsPanelRef = useRef<HTMLDivElement>(null);
  const otherParamsPanelRef = useRef<HTMLDivElement>(null);
  const [openPanel, setOpenPanel] = useState<ParameterPanel>(null);
  const [renderPanel, setRenderPanel] = useState<ParameterPanel>(null);
  const qualityTriggerRef = useRef<HTMLButtonElement>(null);
  const qualityPanelRef = useRef<HTMLDivElement>(null);
  const [qualityAnchor, setQualityAnchor] = useState<PanelAnchor | null>(null);
  const [isPanelVisible, setIsPanelVisible] = useState(false);
  const [modelPanelAnchor, setModelPanelAnchor] = useState<PanelAnchor | null>(null);
  const [paramsPanelAnchor, setParamsPanelAnchor] = useState<PanelAnchor | null>(null);
  const [otherParamsPanelAnchor, setOtherParamsPanelAnchor] = useState<PanelAnchor | null>(null);
  const [paramsAnchorBaseWidth, setParamsAnchorBaseWidth] = useState<number | null>(null);
  const [otherParamsAnchorBaseWidth, setOtherParamsAnchorBaseWidth] = useState<number | null>(null);
  const [panelProviderId, setPanelProviderId] = useState(selectedModel.providerId);
  const customApiProviders = useSettingsStore((state) => state.customApiProviders);

  const selectedProvider = useMemo(
    () => getModelProvider(selectedModel.providerId, customApiProviders),
    [customApiProviders, selectedModel.providerId]
  );
  const currentVersion = expandDreaminaVersions && selectedModel.providerId === 'dreamina'
    ? extraParams?.model_version ?? selectedModel.defaultExtraParams?.model_version
    : undefined;
  const versionLabel = typeof currentVersion === 'string' && imageModels.find(model => model.id === selectedModel.id)
    ?.extraParamsSchema?.find(param => param.key === 'model_version')
    ?.options?.find(option => option.value === currentVersion)?.label;
  const selectedModelName = versionLabel || withJikBilling(selectedModel.id, getCompactModelDisplayName(selectedModel.displayName), t);
  const selectedProviderName = selectedProvider.label || selectedProvider.name;
  const providerOptions = useMemo(() => {
    const providerOrder = ['kie', 'ppio', 'fal', 'grsai'];
    const providerIndex = new Map(providerOrder.map((id, index) => [id, index]));
    const uniqueProviderIds = Array.from(new Set(imageModels.map((model) => model.providerId)));
    return uniqueProviderIds
      .map((providerId) => getModelProvider(providerId, customApiProviders))
      .sort((left, right) => {
        const leftIndex = providerIndex.get(left.id) ?? Number.MAX_SAFE_INTEGER;
        const rightIndex = providerIndex.get(right.id) ?? Number.MAX_SAFE_INTEGER;
        return leftIndex - rightIndex;
      });
  }, [customApiProviders, imageModels]);
  const providerModels = useMemo(
    () => imageModels.filter((model) => model.providerId === panelProviderId),
    [imageModels, panelProviderId]
  );
  const modelGroups = useMemo(() => {
    const grouped = new Map<string, Array<ImageModelDefinition | VideoModelDefinition>>();
    providerModels.forEach((model) => {
      // 华艺已经按系列聚合尺寸，保留完整名称中的计费方式。
      const key = model.providerId === 'custom-huayi' ? model.displayName : getCompactModelDisplayName(model.displayName);
      const current = grouped.get(key) ?? [];
      current.push(model);
      grouped.set(key, current);
    });
    return Array.from(grouped.entries())
      .map(([name, models]) => ({ name, models }))
      .sort((a, b) => a.name.localeCompare(b.name))
      .flatMap<{ name: string; models: typeof providerModels; version?: string }>(({ name, models }) => {
        if (expandDreaminaVersions && models[0]?.providerId === 'dreamina') {
          return models.flatMap<{ name: string; models: typeof providerModels; version?: string }>(model => {
            const versions = model.extraParamsSchema?.find(param => param.key === 'model_version')?.options;
            return versions?.length
              ? versions.map(option => ({ name: option.label, models: [model], version: String(option.value) }))
              : [{ name, models: [model], version: undefined }];
          });
        }
        return [{ name, models }];
      });
  }, [providerModels, expandDreaminaVersions]);
  const isCompactTrigger = triggerSize === 'sm';
  const modelIconClassName = isCompactTrigger ? 'h-3 w-3 shrink-0' : 'h-4 w-4 shrink-0';
  const paramsIconClassName = isCompactTrigger ? 'h-2.5 w-2.5 shrink-0' : 'h-4 w-4 shrink-0';
  const modelTextClassName = isCompactTrigger
    ? 'min-w-0 truncate text-[10px] font-medium leading-tight'
    : 'min-w-0 truncate font-medium';
  const providerTextClassName = isCompactTrigger
    ? 'shrink-0 text-[10px] leading-tight text-text-muted/80'
    : 'shrink-0 text-text-muted/80';
  const paramsPrimaryTextClassName = isCompactTrigger
    ? 'truncate text-[10px] leading-tight'
    : 'truncate';
  const paramsSecondaryTextClassName = isCompactTrigger
    ? 'text-[10px] leading-tight text-text-muted/80'
    : 'text-text-muted/80';
  const extraParamSchema = selectedModel.extraParamsSchema ?? [];
  const quality = selectedModel.mediaType === 'image' && onExtraParamChange
    ? imageQuality(selectedModel, extraParams) : undefined;
  const level = quality?.options.find(option => option.value === quality.value);
  const levelLabel = level?.labelKey ? t(level.labelKey) : level?.label;
  const qualityTitle = `${t('modelParams.quality')} · ${levelLabel ?? ''}`;
  const inlineExtraParamSchema = useMemo(
    () =>
      extraParamSchema.filter(
        (definition) => definition.key === 'thinking_level' && definition.type === 'enum'
      ),
    [extraParamSchema]
  );
  const panelExtraParamSchema = useMemo(
    () => showExtraParamsInParamsPanel
      ? extraParamSchema.filter(
        (definition) => !(definition.key === 'thinking_level' && definition.type === 'enum')
          && !(selectedModel.mediaType === 'image' && definition.key === 'quality' && definition.type === 'enum')
      )
      : [],
    [extraParamSchema, showExtraParamsInParamsPanel, selectedModel.mediaType]
  );
  const hasOtherParamsPanel = showWebSearchToggle || inlineExtraParamSchema.length > 0;

  useEffect(() => {
    const animationDurationMs = 200;
    let enterRaf1: number | null = null;
    let enterRaf2: number | null = null;
    let switchTimer: ReturnType<typeof setTimeout> | null = null;

    const startEnterAnimation = () => {
      enterRaf1 = requestAnimationFrame(() => {
        enterRaf2 = requestAnimationFrame(() => {
          setIsPanelVisible(true);
        });
      });
    };

    if (!openPanel) {
      setIsPanelVisible(false);
      switchTimer = setTimeout(() => setRenderPanel(null), animationDurationMs);
      return () => {
        if (switchTimer) {
          clearTimeout(switchTimer);
        }
        if (enterRaf1) {
          cancelAnimationFrame(enterRaf1);
        }
        if (enterRaf2) {
          cancelAnimationFrame(enterRaf2);
        }
      };
    }

    if (renderPanel && renderPanel !== openPanel) {
      setIsPanelVisible(false);
      switchTimer = setTimeout(() => {
        setRenderPanel(openPanel);
        startEnterAnimation();
      }, animationDurationMs);
      return () => {
        if (switchTimer) {
          clearTimeout(switchTimer);
        }
        if (enterRaf1) {
          cancelAnimationFrame(enterRaf1);
        }
        if (enterRaf2) {
          cancelAnimationFrame(enterRaf2);
        }
      };
    }

    if (!renderPanel) {
      setRenderPanel(openPanel);
    }
    startEnterAnimation();

    return () => {
      if (switchTimer) {
        clearTimeout(switchTimer);
      }
      if (enterRaf1) {
        cancelAnimationFrame(enterRaf1);
      }
      if (enterRaf2) {
        cancelAnimationFrame(enterRaf2);
      }
    };
  }, [openPanel, renderPanel]);

  useEffect(() => {
    const handleOutside = (event: MouseEvent) => {
      const target = event.target as globalThis.Node;
      if (containerRef.current?.contains(target)) {
        return;
      }
      if (modelPanelRef.current?.contains(target)) {
        return;
      }
      if (paramsPanelRef.current?.contains(target) || qualityPanelRef.current?.contains(target)) {
        return;
      }
      if (otherParamsPanelRef.current?.contains(target)) {
        return;
      }
      setOpenPanel(null);
    };

    document.addEventListener('mousedown', handleOutside, true);
    return () => {
      document.removeEventListener('mousedown', handleOutside, true);
    };
  }, []);

  useEffect(() => {
    if (openPanel !== 'quality') return;
    if (!levelLabel) {
      setOpenPanel(null);
      return;
    }
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      setOpenPanel(null);
      qualityTriggerRef.current?.focus();
    };
    document.addEventListener('keydown', escape);
    return () => document.removeEventListener('keydown', escape);
  }, [openPanel, levelLabel]);

  useEffect(() => {
    if (openPanel !== 'model') {
      return;
    }
    let rafId: number | null = null;
    const updateAnchor = () => {
      setModelPanelAnchor(getPanelAnchor(modelTriggerRef.current, modelPanelAlign));
      rafId = requestAnimationFrame(updateAnchor);
    };
    updateAnchor();
    return () => {
      if (rafId !== null) {
        cancelAnimationFrame(rafId);
      }
    };
  }, [modelPanelAlign, openPanel, panelPlacement]);

  const getPanelAnchor = (
    triggerElement: HTMLElement | null,
    align: 'center' | 'start',
    baseWidth?: number | null
  ): PanelAnchor | null => {
    if (!triggerElement) {
      return null;
    }
    const rect = triggerElement.getBoundingClientRect();
    const anchorWidth = typeof baseWidth === 'number' && baseWidth > 0 ? baseWidth : rect.width;
    const placement = panelPlacement === 'auto' ? (rect.top < 290 ? 'below' : 'above') : panelPlacement;
    return {
      left: align === 'center' ? rect.left + anchorWidth / 2 : rect.left,
      top: placement === 'below' ? rect.bottom + 8 : rect.top - 8,
      placement,
    };
  };

  const buildPanelStyle = (
    anchor: PanelAnchor | null,
    align: 'center' | 'start',
    panelWidth = MODEL_PANEL_WIDTH
  ): React.CSSProperties | undefined => {
    if (!anchor) {
      return undefined;
    }

    const desiredLeft = align === 'center' ? anchor.left - panelWidth / 2 : anchor.left;
    const maxLeft = Math.max(PANEL_MARGIN, window.innerWidth - panelWidth - PANEL_MARGIN);
    const left = Math.max(PANEL_MARGIN, Math.min(maxLeft, desiredLeft));
    return {
      left,
      top: anchor.placement === 'below' ? anchor.top : Math.max(PANEL_MARGIN, anchor.top),
      transform: anchor.placement === 'below' ? undefined : 'translateY(-100%)',
    };
  };

  return (
    <div ref={containerRef} className={`relative flex items-center gap-1 ${level ? 'min-w-0' : ''}`}>
      <div ref={modelTriggerRef} className={`relative flex ${level ? 'min-w-0' : ''}`}>
        <UiChipButton
          active={openPanel === 'model'}
          className={`${chipClassName} ${modelChipClassName} ${level ? '!min-w-0 !max-w-full' : ''}`}
            title={versionLabel ? [versionLabel, selectedModel.description].filter(Boolean).join(' · ') : buildModelMenuTitle(selectedModel)}
          onClick={(event) => {
            event.stopPropagation();
            if (openPanel === 'model') {
              setOpenPanel(null);
              return;
            }
            setPanelProviderId(selectedModel.providerId);
            setModelPanelAnchor(getPanelAnchor(modelTriggerRef.current, modelPanelAlign));
            setOpenPanel('model');
          }}
        >
          {getProviderLogoPath(selectedModel.providerId) ? (
            <ProviderLogo providerId={selectedModel.providerId} className={modelIconClassName} />
          ) : (
            <ModelMenuIcon label={selectedProviderName} className={modelIconClassName} />
          )}
          <span className={modelTextClassName}>{selectedModelName}</span>
          {showProviderName && (
            <span className={providerTextClassName}>{selectedProviderName}</span>
          )}
        </UiChipButton>
      </div>

      <div ref={paramsTriggerRef} className="relative flex">
        <UiChipButton
          active={openPanel === 'params'}
          className={`${chipClassName} ${paramsChipClassName}`}
          onClick={(event) => {
            event.stopPropagation();
            if (openPanel === 'params') {
              setOpenPanel(null);
              return;
            }
            const triggerWidth = paramsTriggerRef.current?.getBoundingClientRect().width ?? null;
            const nextBaseWidth = paramsAnchorBaseWidth ?? triggerWidth;
            if (paramsAnchorBaseWidth == null && triggerWidth) {
              setParamsAnchorBaseWidth(triggerWidth);
            }
            setParamsPanelAnchor(getPanelAnchor(paramsTriggerRef.current, paramsPanelAlign, nextBaseWidth));
            setOpenPanel('params');
          }}
        >
          <SlidersHorizontal className={paramsIconClassName} />
          <span className={paramsPrimaryTextClassName}>{selectedAspectRatio.label}</span>
          <span className={paramsSecondaryTextClassName}>· {selectedResolution.label}</span>
        </UiChipButton>
      </div>

      {level && (
        <UiChipButton
          ref={qualityTriggerRef}
          type="button"
          className={`${chipClassName} ${NODE_CONTROL_QUALITY_CHIP_CLASS}`}
          active={openPanel === 'quality'}
          title={qualityTitle}
          aria-label={qualityTitle}
          aria-expanded={openPanel === 'quality'}
          onClick={event => {
            event.stopPropagation();
            setQualityAnchor(getPanelAnchor(event.currentTarget, 'center'));
            setOpenPanel(current => current === 'quality' ? null : 'quality');
          }}
        >
          <Sparkles className={paramsIconClassName} />
          <span className={`inline-grid text-center ${paramsPrimaryTextClassName}`}>
            {quality?.options.map(option => (
              <span key={option.value} aria-hidden={option !== level}
                className={`col-start-1 row-start-1 ${option === level ? '' : 'invisible'}`}>
                {option.labelKey ? t(option.labelKey) : option.label}
              </span>
            ))}
          </span>
          <ChevronDown className={paramsIconClassName} />
        </UiChipButton>
      )}

      {hasOtherParamsPanel && (
        <div ref={otherParamsTriggerRef} className="relative flex">
          <UiChipButton
            active={openPanel === 'otherParams'}
            className={`${chipClassName} w-auto shrink-0 justify-center`}
            onClick={(event) => {
              event.stopPropagation();
              if (openPanel === 'otherParams') {
                setOpenPanel(null);
                return;
              }
              const triggerWidth = otherParamsTriggerRef.current?.getBoundingClientRect().width ?? null;
              const nextBaseWidth = otherParamsAnchorBaseWidth ?? triggerWidth;
              if (otherParamsAnchorBaseWidth == null && triggerWidth) {
                setOtherParamsAnchorBaseWidth(triggerWidth);
              }
              setOtherParamsPanelAnchor(
                getPanelAnchor(otherParamsTriggerRef.current, 'center', nextBaseWidth)
              );
              setOpenPanel('otherParams');
            }}
          >
            <SlidersHorizontal className={paramsIconClassName} />
            <span className={paramsPrimaryTextClassName}>{t('modelParams.otherParams')}</span>
          </UiChipButton>
        </div>
      )}

      {typeof document !== 'undefined' && renderPanel === 'model' && createPortal(
        <div
          ref={modelPanelRef}
          data-canvas-editor-popover="true"
          className={`fixed z-[100000] transition-opacity duration-200 ease-out ${isPanelVisible ? 'opacity-100' : 'pointer-events-none opacity-0'
            }`}
          style={buildPanelStyle(modelPanelAnchor, modelPanelAlign, MODEL_PANEL_WIDTH)}
        >
          <div
            className={`${modelPanelClassName} flex h-[420px] items-stretch gap-3`}
            style={modelPanelAnchor ? { maxHeight: Math.max(0,
              (modelPanelAnchor.placement === 'above' ? modelPanelAnchor.top : window.innerHeight - modelPanelAnchor.top) - PANEL_MARGIN
            ) } : undefined}
          >
            <UiPanel className="h-full w-[210px] rounded-2xl border-white/10 bg-[#111217]/95 p-2 shadow-2xl backdrop-blur-xl">
              <div className="ui-scrollbar h-full overflow-y-auto pr-1">
                <div className="space-y-1.5">
                  {providerOptions.map((provider) => {
                    const active = provider.id === panelProviderId;
                    const providerLabel = provider.label || provider.name;
                    return (
                      <button
                        key={provider.id}
                        className={`flex h-11 w-full items-center gap-2.5 rounded-lg text-sm transition-colors ${providerOptionClassName} ${active
                          ? 'bg-white/10 text-text-dark'
                          : 'text-text-muted hover:bg-white/[0.06] hover:text-text-dark'
                          }`}
                        onClick={(event) => {
                          event.stopPropagation();
                          setPanelProviderId(provider.id);
                        }}
                      >
                        {getProviderLogoPath(provider.id) ? (
                          <ProviderLogo providerId={provider.id} className="h-6 w-6" />
                        ) : (
                          <ModelMenuIcon label={providerLabel} className="h-6 w-6 shrink-0 text-[10px]" />
                        )}
                        <span className="min-w-0 flex-1 truncate font-semibold">{providerLabel}</span>
                        {provider.id === 'jik' && <span className="text-xs tabular-nums">{imageModels.filter(model => model.providerId === provider.id).length}</span>}
                        <ChevronRight className="h-4 w-4 shrink-0 text-white/30" />
                      </button>
                    );
                  })}
                </div>
              </div>
            </UiPanel>

            <UiPanel className="h-full w-[350px] rounded-2xl border-white/10 bg-[#111217]/95 p-2 shadow-2xl backdrop-blur-xl">
              <div className="ui-scrollbar nowheel h-full overflow-y-auto overscroll-contain pr-1">
                <div className="space-y-1.5">
                  {modelGroups.map((group) => {
                    const active = group.models.some((model) => model.id === selectedModel.id)
                      && (!group.version || group.version === currentVersion);
                    const targetModel = group.models.find((model) => model.id === selectedModel.id)
                      ?? group.models[0];
                    return (
                      <button
                        key={group.name}
                        title={group.version ? [group.name, targetModel.description].filter(Boolean).join(' · ') : buildModelMenuTitle(targetModel)}
                        className={`flex min-h-11 w-full items-center gap-2.5 rounded-lg text-sm transition-colors ${modelOptionClassName} ${active
                          ? 'bg-white/10 text-text-dark'
                          : 'text-text-muted hover:bg-white/[0.06] hover:text-text-dark'
                          }`}
                        onClick={(event) => {
                          event.stopPropagation();
                          onModelChange(targetModel.id, group.version);
                          setOpenPanel(null);
                        }}
                      >
                        {getProviderLogoPath(targetModel.providerId) ? (
                          <ProviderLogo providerId={targetModel.providerId} className="h-6 w-6" />
                        ) : (
                          <ModelMenuIcon label={group.name} className="h-6 w-6 shrink-0 text-[10px]" />
                        )}
                        <span className="min-w-0 flex-1 truncate font-semibold">{withJikBilling(targetModel.id, group.name, t)}</span>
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

      {typeof document !== 'undefined' && renderPanel === 'quality' && level
        && selectedModel.mediaType === 'image' && onExtraParamChange && createPortal(
        <div ref={qualityPanelRef} data-canvas-editor-popover="true"
          className={`nodrag nopan fixed z-[100000] transition-opacity duration-200 ${isPanelVisible ? 'opacity-100' : 'pointer-events-none opacity-0'}`}
          style={{ ...buildPanelStyle(qualityAnchor, 'center', QUALITY_PANEL_WIDTH), width: QUALITY_PANEL_WIDTH }}>
          <UiPanel className="rounded-xl p-2.5 shadow-2xl">
            <ImageQualityControl model={selectedModel} params={extraParams} onChange={value => {
              onExtraParamChange('quality', value);
              setOpenPanel(null);
              qualityTriggerRef.current?.focus({ preventScroll: true });
            }} />
          </UiPanel>
        </div>, document.body
      )}

      {typeof document !== 'undefined' && renderPanel === 'params' && createPortal(
        <div
          ref={paramsPanelRef}
          data-canvas-editor-popover="true"
          className={`fixed z-[100000] transition-opacity duration-200 ease-out ${isPanelVisible ? 'opacity-100' : 'pointer-events-none opacity-0'
            }`}
          style={buildPanelStyle(paramsPanelAnchor, paramsPanelAlign, PARAMS_PANEL_WIDTH)}
        >
          <UiPanel className={`${paramsPanelClassName} ui-scrollbar nowheel overflow-y-auto overscroll-contain`}
            style={{ maxHeight: paramsPanelAnchor
              ? Math.max(100, (paramsPanelAnchor.placement === 'above' ? paramsPanelAnchor.top : window.innerHeight - paramsPanelAnchor.top) - PANEL_MARGIN)
              : '70vh' }}>
            <div>
              <div className="mb-1 text-[10px] font-semibold text-text-muted">{t('modelParams.resolution')}</div>
              <div className="grid grid-cols-3 gap-1">
                {resolutionOptions.map((item) => {
                  const active = item.value === selectedResolution.value;
                  return (
                    <button
                      key={item.value}
                      className={`h-7 flex items-center justify-center rounded-lg text-[10px] font-semibold transition-colors ${active
                        ? 'bg-[rgba(255,255,255,0.10)] text-text-dark shadow-[inset_0_0_0_1px_rgba(255,255,255,0.04)]'
                        : 'text-text-muted hover:bg-[rgba(255,255,255,0.05)] hover:text-text-dark'
                        }`}
                      onClick={(event) => {
                        event.stopPropagation();
                        onResolutionChange(item.value);
                      }}
                    >
                      {item.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="mt-2">
              <div className="mb-1 text-[9px] font-semibold uppercase tracking-[0.12em] text-white/35">{t('modelParams.aspectRatio')}</div>
              <div className="flex items-stretch gap-1.5">
                {(() => {
                  const autoOption =
                    aspectRatioOptions.find((item) => item.value === AUTO_REQUEST_ASPECT_RATIO) ??
                    {
                      value: AUTO_REQUEST_ASPECT_RATIO,
                      label: t('modelParams.autoAspectRatio'),
                    };
                  const active = autoOption.value === selectedAspectRatio.value;
                  return (
                    <button
                      key={autoOption.value}
                      className={`flex h-[64px] w-[48px] shrink-0 flex-col items-center justify-center rounded-lg border text-[10px] font-semibold transition-colors ${active
                        ? 'border-[rgba(255,255,255,0.24)] bg-[rgba(255,255,255,0.10)] text-text-dark shadow-[inset_0_0_0_1px_rgba(255,255,255,0.04)]'
                        : 'border-[rgba(255,255,255,0.08)] bg-transparent text-text-muted hover:border-[rgba(255,255,255,0.18)] hover:bg-[rgba(255,255,255,0.05)] hover:text-text-dark'
                        }`}
                      onClick={(event) => {
                        event.stopPropagation();
                        onAspectRatioChange(autoOption.value);
                      }}
                    >
                      <span className="mb-1 inline-flex h-5 w-5 items-center justify-center rounded border-2 border-current">
                        <span className="grid h-3 w-3 grid-cols-2 grid-rows-2 gap-[2px]">
                          <span className="rounded-[1px] bg-current" />
                          <span className="rounded-[1px] bg-current" />
                          <span className="rounded-[1px] bg-current" />
                          <span className="rounded-[1px] bg-current" />
                        </span>
                      </span>
                      <span>{autoOption.label}</span>
                    </button>
                  );
                })()}

                <div className="grid flex-1 grid-cols-4 gap-x-1 gap-y-1">
                  {aspectRatioOptions
                    .filter((item) => item.value !== AUTO_REQUEST_ASPECT_RATIO)
                    .map((item) => {
                  const active = item.value === selectedAspectRatio.value;
                  const previewStyle = getRatioPreviewStyle(
                    item.value
                  );

                  return (
                    <button
                      key={item.value}
                      className={`flex min-h-[50px] flex-col items-center justify-center rounded-lg border px-1 py-1 transition-colors ${active
                        ? 'border-[rgba(255,255,255,0.24)] bg-[rgba(255,255,255,0.10)] text-text-dark shadow-[inset_0_0_0_1px_rgba(255,255,255,0.04)]'
                        : 'border-transparent text-text-muted hover:border-[rgba(255,255,255,0.16)] hover:bg-[rgba(255,255,255,0.05)] hover:text-text-dark'
                        }`}
                      onClick={(event) => {
                        event.stopPropagation();
                        onAspectRatioChange(item.value);
                      }}
                    >
                      <div className="mb-1.5 flex h-6 items-center justify-center">
                        <span
                          className={`inline-block rounded-[3px] border-2 ${active ? 'border-text-dark' : 'border-current/70'}`}
                          style={previewStyle}
                        />
                      </div>
                      <div className={`text-[10px] font-semibold ${active ? 'text-text-dark' : 'text-text-muted'}`}>
                        {item.label}
                      </div>
                    </button>
                  );
                    })}
                </div>
              </div>
            </div>

            {panelExtraParamSchema.length > 0 && (
              <div className="mt-3 border-t border-white/10 pt-3">
                <div className="mb-2 text-xs font-semibold text-text-dark">{t('modelParams.extraOptions')}</div>
                <div className="space-y-3">
                  {panelExtraParamSchema.map((definition) => {
                    const translatedLabel = resolveTranslatedText(
                      t,
                      definition.labelKey,
                      definition.label
                    );
                    const translatedDescription = definition.description || definition.descriptionKey
                      ? resolveTranslatedText(
                        t,
                        definition.descriptionKey,
                        definition.description
                      )
                      : '';
                    const resolvedValue = resolveExtraParamValue(
                      definition.key,
                      extraParams,
                      selectedModel.defaultExtraParams,
                      definition.defaultValue
                    );

                    return (
                      <div key={definition.key} className="space-y-2">
                        <div>
                          <div className="text-xs font-medium text-text-dark">{translatedLabel}</div>
                          {translatedDescription && (
                            <div className="mt-0.5 text-[11px] leading-4 text-text-muted">
                              {translatedDescription}
                            </div>
                          )}
                        </div>

                        {definition.type === 'enum' && definition.options && (
                          <UiSelect
                            value={String(resolvedValue ?? '')}
                            onChange={(event) =>
                              onExtraParamChange?.(definition.key, event.target.value)
                            }
                            className="h-9 cursor-default rounded-lg border-white/10 bg-white/[0.06] text-sm"
                          >
                            {definition.options.map((option) => (
                              <option key={option.value} value={option.value}>
                                {resolveTranslatedText(t, option.labelKey, option.label)}
                              </option>
                            ))}
                          </UiSelect>
                        )}

                        {definition.type === 'boolean' && (
                          <label className="flex cursor-pointer items-center gap-2 text-sm text-text-dark">
                            <UiCheckbox
                              checked={Boolean(resolvedValue)}
                              onCheckedChange={(checked) =>
                                onExtraParamChange?.(definition.key, checked)
                              }
                            />
                            <span>{translatedLabel}</span>
                          </label>
                        )}

                        {definition.type === 'number' && (
                          <UiInput
                            type="number"
                            min={definition.min}
                            max={definition.max}
                            step={definition.step}
                            value={typeof resolvedValue === 'number' ? String(resolvedValue) : ''}
                            onChange={(event) =>
                              onExtraParamChange?.(definition.key, Number(event.target.value))
                            }
                            className="h-9 cursor-default rounded-lg border-white/10 bg-white/[0.06] text-sm"
                          />
                        )}

                        {definition.type === 'string' && (
                          <UiInput
                            value={typeof resolvedValue === 'string' ? resolvedValue : ''}
                            onChange={(event) =>
                              onExtraParamChange?.(definition.key, event.target.value)
                            }
                            className="h-9 cursor-default rounded-lg border-white/10 bg-white/[0.06] text-sm"
                          />
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </UiPanel>
        </div>,
        document.body
      )}

      {typeof document !== 'undefined' && renderPanel === 'otherParams' && createPortal(
        <div
          ref={otherParamsPanelRef}
          data-canvas-editor-popover="true"
          className={`fixed z-[100000] transition-opacity duration-200 ease-out ${isPanelVisible ? 'opacity-100' : 'pointer-events-none opacity-0'
            }`}
          style={buildPanelStyle(otherParamsPanelAnchor, 'center', OTHER_PARAMS_PANEL_WIDTH)}
        >
          <UiPanel className={OTHER_PARAMS_PANEL_CLASS_NAME}>
            <div className="space-y-3">
              {showWebSearchToggle && (
                <label className="flex cursor-pointer items-start gap-3 rounded-lg border border-[rgba(255,255,255,0.08)] bg-bg-dark/65 px-3 py-2">
                  <UiCheckbox
                    checked={webSearchEnabled}
                    onCheckedChange={(checked) => onWebSearchToggle?.(checked)}
                    className="mt-0.5"
                  />
                  <div className="min-w-0">
                    <div className="text-xs font-medium text-text-dark">
                      {webSearchLabel ?? t('modelParams.enableWebSearch')}
                    </div>
                  </div>
                </label>
              )}

              {inlineExtraParamSchema.map((definition) => {
                const translatedLabel = resolveTranslatedText(t, definition.labelKey, definition.label);
                const translatedDescription = definition.description || definition.descriptionKey
                  ? resolveTranslatedText(
                    t,
                    definition.descriptionKey,
                    definition.description
                  )
                  : '';
                const resolvedValue = resolveExtraParamValue(
                  definition.key,
                  extraParams,
                  selectedModel.defaultExtraParams,
                  definition.defaultValue
                );

                return (
                  <div
                    key={definition.key}
                    className="space-y-2 rounded-lg border border-[rgba(255,255,255,0.08)] bg-bg-dark/65 p-3"
                  >
                    <div>
                      <div className="text-xs font-medium text-text-dark">{translatedLabel}</div>
                      {translatedDescription && (
                        <div className="mt-0.5 text-[11px] leading-4 text-text-muted">
                          {translatedDescription}
                        </div>
                      )}
                    </div>
                    <UiSelect
                      value={String(resolvedValue ?? '')}
                      onChange={(event) => onExtraParamChange?.(definition.key, event.target.value)}
                      className="h-9 cursor-default text-sm"
                    >
                      {(definition.options ?? []).map((option) => (
                        <option key={option.value} value={option.value}>
                          {resolveTranslatedText(t, option.labelKey, option.label)}
                        </option>
                      ))}
                    </UiSelect>
                  </div>
                );
              })}
            </div>
          </UiPanel>
        </div>,
        document.body
      )}

    </div>
  );
});

ModelParamsControls.displayName = 'ModelParamsControls';

