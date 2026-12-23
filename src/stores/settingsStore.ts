import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import {
  DEFAULT_GRSAI_CREDIT_TIER_ID,
  PRICE_DISPLAY_CURRENCY_MODES,
  type GrsaiCreditTierId,
  type PriceDisplayCurrencyMode,
} from '@/features/canvas/pricing/types';
import { DEFAULT_PROMPT_PRESET_GROUPS, IMAGE_PROMPT_PRESET_VERSION } from '@/features/canvas/imagePromptPresets';
import { isPreviousPrompt } from '@/features/canvas/previousPromptDefaults';
import {
  DEFAULT_PROP_EXTRACT_RULE,
  DEFAULT_ROLE_EXTRACT_RULE,
  DEFAULT_SCENE_EXTRACT_RULE,
  DEFAULT_SCRIPT_SEGMENT_RULE,
} from '@/features/canvas/nodes/scriptNodeUtils';
import {
  DEFAULT_STORYBOARD_IMAGE_PROMPT_RULE,
  DEFAULT_STORYBOARD_PROMPT_RULE,
  DEFAULT_VIDEO_PROMPT_RULE,
} from '@/features/canvas/nodes/storyboardPromptUtils';

export type UiRadiusPreset = 'compact' | 'default' | 'large';
export type ThemeTonePreset = 'neutral' | 'warm' | 'cool';
export type CanvasEdgeRoutingMode = 'spline' | 'orthogonal' | 'smartOrthogonal';
export type ProviderApiKeys = Record<string, string>;
export type AiWorkflowRuleKey = 'scriptSegment' | 'subjectExtract' | 'storyboardPrompt' | 'storyboardImagePrompt' | 'videoPrompt' | 'roleExtract' | 'sceneExtract' | 'propExtract';
export type AiWorkflowRules = Partial<Record<AiWorkflowRuleKey, string>>;
export interface GlobalImageStylePreset {
  id: string;
  label: string;
  prompt: string;
}

export interface ImagePromptPresetOverride {
  title?: string;
  description?: string;
  prompt?: string;
}

export type ImagePromptPresetOverrides = Record<string, ImagePromptPresetOverride>;
const AI_WORKFLOW_RULES_VERSION = '2026-12-12.workflow-prompt-rules.2';
const IMAGE_PROMPT_PRESET_RECOVERY_VERSION = '2026-12-12.storyboard-layout.1';
export const PRE_PACKAGE_AI_WORKFLOW_RULES: AiWorkflowRules = {
  scriptSegment: DEFAULT_SCRIPT_SEGMENT_RULE,
  storyboardPrompt: DEFAULT_STORYBOARD_PROMPT_RULE,
  storyboardImagePrompt: DEFAULT_STORYBOARD_IMAGE_PROMPT_RULE,
  videoPrompt: DEFAULT_VIDEO_PROMPT_RULE,
  roleExtract: DEFAULT_ROLE_EXTRACT_RULE,
  sceneExtract: DEFAULT_SCENE_EXTRACT_RULE,
  propExtract: DEFAULT_PROP_EXTRACT_RULE,
};
export const PRE_PACKAGE_IMAGE_PROMPT_PRESET_OVERRIDES: ImagePromptPresetOverrides = Object.fromEntries(
  DEFAULT_PROMPT_PRESET_GROUPS.flatMap(group => group.items.map(({ id, ...preset }) => [id, preset])),
);

export function mergeRecoveredImagePromptPresetOverrides(overrides: ImagePromptPresetOverrides): ImagePromptPresetOverrides {
  const next = normalizeImagePromptPresetOverrides(overrides);
  for (const [id, item] of Object.entries(next)) {
    if (isPreviousPrompt(id, item.prompt) && PRE_PACKAGE_IMAGE_PROMPT_PRESET_OVERRIDES[id]) {
      next[id] = { ...item, prompt: PRE_PACKAGE_IMAGE_PROMPT_PRESET_OVERRIDES[id].prompt };
    }
  }
  return next;
}

export function mergeRecoveredAiWorkflowRules(rules: AiWorkflowRules | null | undefined): AiWorkflowRules {
  const next = { ...rules };
  for (const key of Object.keys(PRE_PACKAGE_AI_WORKFLOW_RULES) as AiWorkflowRuleKey[]) {
    if (isPreviousPrompt(key, next[key])) next[key] = PRE_PACKAGE_AI_WORKFLOW_RULES[key];
  }
  return next;
}

export function resolveActiveImagePromptPresetOverrides(
  overrides: ImagePromptPresetOverrides
): ImagePromptPresetOverrides {
  return normalizeImagePromptPresetOverrides(overrides);
}

export type CustomApiMediaType = 'image' | 'text' | 'video' | 'audio';
export type LastSelectedModelMediaType = CustomApiMediaType;
export type LastSelectedModelIds = Partial<Record<LastSelectedModelMediaType, string>>;
export interface GlobalMediaOutputDefaults {
  imageAspectRatio: string;
  imageResolution: string;
  videoAspectRatio: string;
  videoResolution: string;
}
export const DEFAULT_GLOBAL_MEDIA_OUTPUT_DEFAULTS: GlobalMediaOutputDefaults = {
  imageAspectRatio: '16:9',
  imageResolution: '2K',
  videoAspectRatio: '16:9',
  videoResolution: '720p',
};
export const PROVIDER_MODEL_ENABLED_KEY_PREFIX = 'model-enabled:';
export type CustomVideoGenerationModeId =
  | 'text_to_video'
  | 'image_to_video'
  | 'universal_reference'
  | 'first_last_frame'
  | 'image_reference'
  | 'video_edit';
export type CustomApiInterfaceTemplateId =
  | 'openai-chat'
  | 'openai-responses'
  | 'openai-image'
  | 'openai-audio-speech'
  | 'openai-video-videos'
  | 'openai-video-generations'
  | 'openai-tasks'
  | 'runapi-video-create'
  | 'apilio-openai-image'
  | 'apilio-seedream-image'
  | 'apilio-gemini-image'
  | 'apilio-video-generations'
  | 'apilio-suno-music'
  | 'apilio-suno-lyrics'
  | 'custom';
export type CustomApiInterfaceTemplates = Partial<Record<CustomApiMediaType, CustomApiInterfaceTemplateId>>;
export type CustomApiEndpointPaths = Partial<Record<CustomApiMediaType, string>>;
export const CUSTOM_VIDEO_GENERATION_MODE_OPTIONS: Array<{ value: CustomVideoGenerationModeId; label: string }> = [
  { value: 'text_to_video', label: '文生视频' },
  { value: 'image_to_video', label: '图生视频' },
  { value: 'universal_reference', label: '全能参考' },
  { value: 'first_last_frame', label: '首尾帧' },
  { value: 'image_reference', label: '图片参考' },
  { value: 'video_edit', label: '视频编辑' },
];

export type CustomApiPriceUnit = 'second' | 'image' | 'run';

/**
 * 同一模型族里按分辨率拆开的一档。
 *
 * 上游清单（尤其华艺 API 的 pear 渠道）是把「同名的 1K / 2K / 4K」当成三个独立
 * 模型 id 挂在架上的，模型列表里会堆成 `xxx · 1K`、`xxx · 2K`、`xxx · 4K` 三条。
 * 这里把档位收进一条模型，尺寸栏选中的档位决定真正发给上游的 id，
 * 价格也逐档取（nano-banana-3 的 2K/4K/8K、nano-banana-pro 的 4K 都是不同价）。
 */
export interface CustomApiModelVariant {
  /** 尺寸栏里的取值，如 1k / 2k / 4k / 480p / 720p / 1080p */
  value: string;
  label: string;
  /** 该档位对应的上游模型 id（3088 侧必须精确命中在架 id） */
  requestModel: string;
  priceYuan?: number;
  priceUnit?: CustomApiPriceUnit;
}

export interface CustomApiModel {
  id: string;
  displayName: string;
  requestModel: string;
  mediaType: CustomApiMediaType;
  generationModes?: CustomVideoGenerationModeId[];
  huayiRatios?: string[];
  huayiRefs?: number[];
  huayiTotal?: number;
  huayiAudioNeedsVisual?: boolean;
  /** 华艺目录声明的图片模型可选参数，避免把无关参数带给不支持的型号。 */
  imageParams?: {
    quality?: string[];
    outputFormat?: string[];
  };
  defaultGenerationMode?: CustomVideoGenerationModeId;
  defaultDurationSeconds?: number;
  minDurationSeconds?: number;
  maxDurationSeconds?: number;
  durationStepSeconds?: number;
  /** 是否在画布/漫剧里开放使用；false 表示只同步过来但用户没勾选。缺省视为开放。 */
  enabled?: boolean;
  /** 本站售价（元）；仅内置「华艺 API」由服务端在架清单带来。多档模型取默认档的价。 */
  priceYuan?: number;
  /** 计价单位：按秒 / 按张 / 按条。用于节点上的价格文案。 */
  priceUnit?: CustomApiPriceUnit;
  /** 多分辨率档位；只有合并后的「华艺 API」模型带，第三方自定义供应商都是单档。 */
  variants?: CustomApiModelVariant[];
}

export interface CustomApiProvider {
  id: string;
  name: string;
  baseUrl: string;
  apiKey: string;
  model: string;
  enabled?: boolean;
  models?: CustomApiModel[];
  interfaceTemplates?: CustomApiInterfaceTemplates;
  endpointPaths?: CustomApiEndpointPaths;
  mediaType?: CustomApiMediaType;
  protocol: 'openai-image';
}
export const DEFAULT_GRSAI_NANO_BANANA_PRO_MODEL = 'nano-banana-pro';

interface SettingsState {
  isHydrated: boolean;
  apiKeys: ProviderApiKeys;
  customApiProviders: CustomApiProvider[];
  lastSelectedModelIds: LastSelectedModelIds;
  globalMediaOutputDefaults: GlobalMediaOutputDefaults;
  providerEnabled: Record<string, boolean>;
  grsaiNanoBananaProModel: string;
  hideProviderGuidePopover: boolean;
  downloadPresetPaths: string[];
  photoshopExecutablePath: string;
  useUploadFilenameAsNodeTitle: boolean;
  storyboardGenKeepStyleConsistent: boolean;
  storyboardGenDisableTextInImage: boolean;
  storyboardGenAutoInferEmptyFrame: boolean;
  ignoreAtTagWhenCopyingAndGenerating: boolean;
  enableStoryboardGenGridPreviewShortcut: boolean;
  showStoryboardGenAdvancedRatioControls: boolean;
  showNodePrice: boolean;
  priceDisplayCurrencyMode: PriceDisplayCurrencyMode;
  usdToCnyRate: number;
  preferDiscountedPrice: boolean;
  grsaiCreditTierId: GrsaiCreditTierId;
  uiRadiusPreset: UiRadiusPreset;
  themeTonePreset: ThemeTonePreset;
  accentColor: string;
  canvasEdgeRoutingMode: CanvasEdgeRoutingMode;
  globalImageStyle: GlobalImageStylePreset;
  aiWorkflowRulesVersion: string;
  aiWorkflowRules: AiWorkflowRules;
  imagePromptPresetVersion: string;
  imagePromptPresetRecoveryVersion: string;
  imagePromptPresetOverrides: ImagePromptPresetOverrides;
  autoCheckAppUpdateOnLaunch: boolean;
  enableUpdateDialog: boolean;
  setProviderApiKey: (providerId: string, key: string) => void;
  setProviderEnabled: (providerId: string, enabled: boolean) => void;
  setCustomApiProviders: (providers: CustomApiProvider[]) => void;
  setLastSelectedModelId: (mediaType: LastSelectedModelMediaType, modelId: string) => void;
  setGlobalMediaOutputDefaults: (patch: Partial<GlobalMediaOutputDefaults>) => void;
  setGrsaiNanoBananaProModel: (model: string) => void;
  setHideProviderGuidePopover: (hide: boolean) => void;
  setDownloadPresetPaths: (paths: string[]) => void;
  setPhotoshopExecutablePath: (path: string) => void;
  setUseUploadFilenameAsNodeTitle: (enabled: boolean) => void;
  setStoryboardGenKeepStyleConsistent: (enabled: boolean) => void;
  setStoryboardGenDisableTextInImage: (enabled: boolean) => void;
  setStoryboardGenAutoInferEmptyFrame: (enabled: boolean) => void;
  setIgnoreAtTagWhenCopyingAndGenerating: (enabled: boolean) => void;
  setEnableStoryboardGenGridPreviewShortcut: (enabled: boolean) => void;
  setShowStoryboardGenAdvancedRatioControls: (enabled: boolean) => void;
  setShowNodePrice: (enabled: boolean) => void;
  setPriceDisplayCurrencyMode: (mode: PriceDisplayCurrencyMode) => void;
  setUsdToCnyRate: (rate: number) => void;
  setPreferDiscountedPrice: (enabled: boolean) => void;
  setGrsaiCreditTierId: (tierId: GrsaiCreditTierId) => void;
  setUiRadiusPreset: (preset: UiRadiusPreset) => void;
  setThemeTonePreset: (preset: ThemeTonePreset) => void;
  setAccentColor: (color: string) => void;
  setCanvasEdgeRoutingMode: (mode: CanvasEdgeRoutingMode) => void;
  setGlobalImageStyle: (style: GlobalImageStylePreset) => void;
  setAiWorkflowRule: (key: AiWorkflowRuleKey, rule: string) => void;
  setImagePromptPresetOverrides: (overrides: ImagePromptPresetOverrides) => void;
  setAutoCheckAppUpdateOnLaunch: (enabled: boolean) => void;
  setEnableUpdateDialog: (enabled: boolean) => void;
}

const HEX_COLOR_PATTERN = /^#?[0-9a-fA-F]{6}$/;

function normalizeHexColor(input: string): string {
  const trimmed = input.trim();
  if (!HEX_COLOR_PATTERN.test(trimmed)) {
    return '#3B82F6';
  }
  return trimmed.startsWith('#') ? trimmed.toUpperCase() : `#${trimmed.toUpperCase()}`;
}

function normalizeApiKey(input: string): string {
  return input.trim();
}

function normalizeProviderModelSelectionId(input: string): string {
  return input.trim();
}

export function buildProviderModelEnabledKey(providerId: string, modelId: string): string {
  return `${PROVIDER_MODEL_ENABLED_KEY_PREFIX}${providerId}:${normalizeProviderModelSelectionId(modelId)}`;
}

export function hasProviderModelSelection(
  providerId: string,
  providerEnabled: Record<string, boolean> | null | undefined
): boolean {
  const prefix = `${PROVIDER_MODEL_ENABLED_KEY_PREFIX}${providerId}:`;
  return Object.keys(providerEnabled ?? {}).some((key) => key.startsWith(prefix));
}

export function isProviderModelEnabled(
  providerId: string,
  modelIds: string[],
  providerEnabled: Record<string, boolean> | null | undefined
): boolean {
  if (!hasProviderModelSelection(providerId, providerEnabled)) {
    return true;
  }

  return modelIds.some((modelId) => {
    const normalizedModelId = normalizeProviderModelSelectionId(modelId);
    return Boolean(normalizedModelId)
      && providerEnabled?.[buildProviderModelEnabledKey(providerId, normalizedModelId)] === true;
  });
}

function normalizeImagePromptPresetOverrides(
  input: unknown
): ImagePromptPresetOverrides {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return {};
  }
  const result: ImagePromptPresetOverrides = {};
  Object.entries(input as Record<string, unknown>).forEach(([presetId, rawOverride]) => {
    if (!rawOverride || typeof rawOverride !== 'object' || Array.isArray(rawOverride)) {
      return;
    }
    const override = rawOverride as Record<string, unknown>;
    const nextOverride: ImagePromptPresetOverride = {};
    if (typeof override.title === 'string') {
      nextOverride.title = override.title;
    }
    if (typeof override.description === 'string') {
      nextOverride.description = override.description;
    }
    if (typeof override.prompt === 'string') {
      nextOverride.prompt = override.prompt;
    }
    if (Object.keys(nextOverride).length > 0) {
      result[presetId] = nextOverride;
    }
  });
  return result;
}

function normalizePriceDisplayCurrencyMode(
  input: PriceDisplayCurrencyMode | string | null | undefined
): PriceDisplayCurrencyMode {
  return PRICE_DISPLAY_CURRENCY_MODES.includes(input as PriceDisplayCurrencyMode)
    ? (input as PriceDisplayCurrencyMode)
    : 'auto';
}

function normalizeUsdToCnyRate(input: number | string | null | undefined): number {
  const numeric = typeof input === 'number' ? input : Number(input);
  if (!Number.isFinite(numeric) || numeric <= 0) {
    return 7.2;
  }

  return Math.min(100, Math.max(0.01, Math.round(numeric * 100) / 100));
}

function normalizeGrsaiCreditTierId(
  input: GrsaiCreditTierId | string | null | undefined
): GrsaiCreditTierId {
  switch (input) {
    case 'tier-10':
    case 'tier-20':
    case 'tier-49':
    case 'tier-99':
    case 'tier-499':
    case 'tier-999':
      return input;
    default:
      return DEFAULT_GRSAI_CREDIT_TIER_ID;
  }
}

function normalizeGrsaiNanoBananaProModel(input: string | null | undefined): string {
  const trimmed = (input ?? '').trim().toLowerCase();
  if (trimmed === DEFAULT_GRSAI_NANO_BANANA_PRO_MODEL || trimmed.startsWith('nano-banana-pro-')) {
    return trimmed;
  }
  return DEFAULT_GRSAI_NANO_BANANA_PRO_MODEL;
}

function normalizeUiRadiusPreset(input: UiRadiusPreset | string | null | undefined): UiRadiusPreset {
  if (input === 'compact' || input === 'large' || input === 'default') {
    return input;
  }
  return 'default';
}

function normalizeThemeTonePreset(input: ThemeTonePreset | string | null | undefined): ThemeTonePreset {
  if (input === 'warm' || input === 'cool' || input === 'neutral') {
    return input;
  }
  return 'neutral';
}

function normalizeCanvasEdgeRoutingMode(
  input: CanvasEdgeRoutingMode | string | null | undefined
): CanvasEdgeRoutingMode {
  if (input === 'orthogonal' || input === 'smartOrthogonal' || input === 'spline') {
    return input;
  }
  return 'spline';
}

function normalizeCustomApiProviderId(input: string): string {
  const normalized = input
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return normalized ? `custom-${normalized.replace(/^custom-/, '')}` : '';
}

const CUSTOM_API_INTERFACE_TEMPLATE_IDS: CustomApiInterfaceTemplateId[] = [
  'openai-chat',
  'openai-responses',
  'openai-image',
  'openai-audio-speech',
  'openai-video-videos',
  'openai-video-generations',
  'openai-tasks',
  'runapi-video-create',
  'apilio-openai-image',
  'apilio-seedream-image',
  'apilio-gemini-image',
  'apilio-video-generations',
  'apilio-suno-music',
  'apilio-suno-lyrics',
  'custom',
];

function normalizeCustomApiInterfaceTemplateId(
  input: string | null | undefined,
  fallback: CustomApiInterfaceTemplateId
): CustomApiInterfaceTemplateId {
  return CUSTOM_API_INTERFACE_TEMPLATE_IDS.includes(input as CustomApiInterfaceTemplateId)
    ? input as CustomApiInterfaceTemplateId
    : fallback;
}

export function recommendCustomApiInterfaceTemplates(baseUrl: string): Required<CustomApiInterfaceTemplates> {
  void baseUrl;

  return {
    text: 'openai-chat',
    image: 'openai-image',
    video: 'openai-video-videos',
    audio: 'openai-audio-speech',
  };
}

function normalizeCustomApiInterfaceTemplates(
  input: CustomApiInterfaceTemplates | null | undefined,
  baseUrl: string
): Required<CustomApiInterfaceTemplates> {
  const recommended = recommendCustomApiInterfaceTemplates(baseUrl);
  return {
    text: normalizeCustomApiInterfaceTemplateId(input?.text, recommended.text),
    image: normalizeCustomApiInterfaceTemplateId(input?.image, recommended.image),
    video: normalizeCustomApiInterfaceTemplateId(input?.video, recommended.video),
    audio: normalizeCustomApiInterfaceTemplateId(input?.audio, recommended.audio),
  };
}

function normalizeCustomApiEndpointPaths(
  input: CustomApiEndpointPaths | null | undefined
): Required<CustomApiEndpointPaths> {
  const read = (mediaType: CustomApiMediaType) => (
    typeof input?.[mediaType] === 'string' ? (input[mediaType] ?? '').trim() : ''
  );
  return {
    text: read('text'),
    image: read('image'),
    video: read('video'),
    audio: read('audio'),
  };
}

function normalizeCustomApiModels(input: CustomApiModel[] | null | undefined): CustomApiModel[] {
  if (!Array.isArray(input)) {
    return [];
  }

  const seen = new Set<string>();
  return input
    .flatMap((model) => {
      const mediaType: CustomApiModel['mediaType'] =
        model.mediaType === 'image' || model.mediaType === 'video' || model.mediaType === 'audio'
          ? model.mediaType
          : 'text';
      const rawRequestModel = (model.requestModel || model.displayName || '').trim();
      const requestModel = rawRequestModel;
      const displayName = (typeof model.displayName === 'string' && model.displayName.trim()) || requestModel;
      const normalizedId = requestModel
        .toLowerCase()
        .replace(/[^a-z0-9._/-]+/g, '-')
        .replace(/^-+|-+$/g, '');
      const id = normalizedId || (model.id || `${mediaType}-model`).trim();
      const generationModes = normalizeCustomVideoGenerationModes(model.generationModes);
      const priceYuan = typeof model.priceYuan === 'number' && Number.isFinite(model.priceYuan) && model.priceYuan >= 0
        ? model.priceYuan
        : undefined;
      const priceUnit: CustomApiModel['priceUnit'] = model.priceUnit === 'second' || model.priceUnit === 'image' || model.priceUnit === 'run'
        ? model.priceUnit
        : undefined;
      const variants = normalizeCustomApiModelVariants(model.variants);
      const imageParams = model.imageParams && typeof model.imageParams === 'object'
        ? {
            ...(Array.isArray(model.imageParams.quality)
              ? { quality: [...new Set(model.imageParams.quality.filter((value): value is string => typeof value === 'string' && Boolean(value.trim())))] }
              : {}),
            ...(Array.isArray(model.imageParams.outputFormat)
              ? { outputFormat: [...new Set(model.imageParams.outputFormat.filter((value): value is string => typeof value === 'string' && Boolean(value.trim())))] }
              : {}),
          }
        : undefined;
      return [{
        id,
        displayName,
        requestModel,
        mediaType,
        generationModes,
        ...(Array.isArray(model.huayiRatios) ? { huayiRatios: model.huayiRatios.filter(x => typeof x === 'string') } : {}),
        ...(Array.isArray(model.huayiRefs) && model.huayiRefs.length === 3 && model.huayiRefs.every(n => Number.isInteger(n) && n >= 0) ? { huayiRefs: model.huayiRefs } : {}),
        ...(model.huayiTotal ? { huayiTotal: model.huayiTotal } : {}),
        ...(model.huayiAudioNeedsVisual ? { huayiAudioNeedsVisual: true } : {}),
        ...(imageParams && (imageParams.quality?.length || imageParams.outputFormat?.length) ? { imageParams } : {}),
        defaultGenerationMode: normalizeCustomVideoGenerationModeId(
          model.defaultGenerationMode,
          generationModes[0]
        ),
        defaultDurationSeconds: normalizeCustomVideoDuration(model.defaultDurationSeconds, 5),
        minDurationSeconds: normalizeCustomVideoDuration(model.minDurationSeconds, 1),
        maxDurationSeconds: normalizeCustomVideoDuration(model.maxDurationSeconds, 10),
        durationStepSeconds: normalizeCustomVideoDuration(model.durationStepSeconds, 1),
        // 缺省 true：老配置没有这个字段，历史上同步过来的模型都是可用的。
        enabled: model.enabled !== false,
        ...(priceYuan != null ? { priceYuan } : {}),
        ...(priceUnit ? { priceUnit } : {}),
        ...(variants.length ? { variants } : {}),
      }];
    })
    .filter((model) => {
      const key = `${model.mediaType}:${model.id}`;
      if (!model.requestModel) {
        return true;
      }
      if (!model.id || !model.displayName || seen.has(key)) {
        return false;
      }
      seen.add(key);
      return true;
    });
}

function normalizeCustomApiModelVariants(
  input: CustomApiModelVariant[] | null | undefined
): CustomApiModelVariant[] {
  if (!Array.isArray(input)) {
    return [];
  }
  const seen = new Set<string>();
  return input
    .flatMap((variant) => {
      const value = (variant?.value ?? '').trim();
      const requestModel = (variant?.requestModel ?? '').trim();
      if (!value || !requestModel || seen.has(value)) {
        return [];
      }
      seen.add(value);
      const priceYuan = typeof variant.priceYuan === 'number' && Number.isFinite(variant.priceYuan) && variant.priceYuan >= 0
        ? variant.priceYuan
        : undefined;
      const priceUnit: CustomApiModelVariant['priceUnit'] =
        variant.priceUnit === 'second' || variant.priceUnit === 'image' || variant.priceUnit === 'run'
          ? variant.priceUnit
          : undefined;
      return [{
        value,
        label: (variant.label ?? '').trim() || value.toUpperCase(),
        requestModel,
        ...(priceYuan != null ? { priceYuan } : {}),
        ...(priceUnit ? { priceUnit } : {}),
      }];
    });
}

function normalizeCustomVideoGenerationModeId(
  input: string | null | undefined,
  fallback?: CustomVideoGenerationModeId
): CustomVideoGenerationModeId | undefined {
  return CUSTOM_VIDEO_GENERATION_MODE_OPTIONS.some((option) => option.value === input)
    ? input as CustomVideoGenerationModeId
    : fallback;
}

function normalizeCustomVideoGenerationModes(
  input: CustomVideoGenerationModeId[] | string[] | null | undefined
): CustomVideoGenerationModeId[] {
  if (!Array.isArray(input)) {
    return [];
  }
  const seen = new Set<CustomVideoGenerationModeId>();
  input.forEach((item) => {
    const normalized = normalizeCustomVideoGenerationModeId(item);
    if (normalized) {
      seen.add(normalized);
    }
  });
  return Array.from(seen);
}

function normalizeCustomVideoDuration(input: number | string | null | undefined, fallback: number): number {
  const value = typeof input === 'number' ? input : Number(input);
  if (!Number.isFinite(value) || value <= 0) {
    return fallback;
  }
  return Math.max(1, Math.round(value));
}

function normalizeCustomApiProviders(input: CustomApiProvider[] | null | undefined): CustomApiProvider[] {
  if (!Array.isArray(input)) {
    return [];
  }

  const seen = new Set<string>();
  return input
    .map((provider) => {
      const id = normalizeCustomApiProviderId(provider.id || provider.name || provider.model);
      const mediaType: CustomApiProvider['mediaType'] =
        provider.mediaType === 'text' || provider.mediaType === 'video' || provider.mediaType === 'audio'
          ? provider.mediaType
          : 'image';
      return {
        id,
        name: (provider.name || id || 'Custom Provider').trim(),
        baseUrl: (provider.baseUrl || '').trim().replace(/\/+$/, ''),
        apiKey: normalizeApiKey(provider.apiKey || ''),
        model: (provider.model || '').trim(),
        enabled: provider.enabled !== false,
        models: normalizeCustomApiModels(provider.models),
        interfaceTemplates: normalizeCustomApiInterfaceTemplates(
          provider.interfaceTemplates,
          provider.baseUrl || ''
        ),
        endpointPaths: normalizeCustomApiEndpointPaths(provider.endpointPaths),
        mediaType,
        protocol: 'openai-image' as const,
      };
    })
    .filter((provider) => {
      if (!provider.id || !provider.name || seen.has(provider.id)) {
        return false;
      }
      seen.add(provider.id);
      return true;
    });
}

function normalizeApiKeys(input: ProviderApiKeys | null | undefined): ProviderApiKeys {
  if (!input) {
    return {};
  }

  return Object.entries(input).reduce<ProviderApiKeys>((acc, [providerId, key]) => {
    const normalizedProviderId = providerId.trim();
    if (!normalizedProviderId) {
      return acc;
    }

    acc[normalizedProviderId] = normalizeApiKey(key);
    return acc;
  }, {});
}

export function hasConfiguredApiKey(apiKeys: ProviderApiKeys): boolean {
  return getConfiguredApiKeyCount(apiKeys) > 0;
}


export function getConfiguredCustomApiProviderCount(
  customApiProviders: CustomApiProvider[] | null | undefined
): number {
  return normalizeCustomApiProviders(customApiProviders).filter((provider) =>
    provider.name.trim()
    && provider.baseUrl.trim()
    && provider.apiKey.trim()
  ).length;
}

export function isProviderEnabled(
  providerId: string,
  providerEnabled: Record<string, boolean> | null | undefined,
  customApiProviders?: CustomApiProvider[] | null
): boolean {
  const customProvider = (customApiProviders ?? []).find((provider) => provider.id === providerId);
  if (customProvider) {
    return customProvider.enabled !== false;
  }
  return providerEnabled?.[providerId] === true;
}

export function getEnabledCustomApiProviders(
  customApiProviders: CustomApiProvider[] | null | undefined
): CustomApiProvider[] {
  return normalizeCustomApiProviders(customApiProviders).filter((provider) => provider.enabled !== false);
}

export function getConfiguredApiKeyCount(
  apiKeys: ProviderApiKeys,
  providerIds?: readonly string[]
): number {
  const keysToCount = providerIds
    ? providerIds.map((providerId) => apiKeys[providerId] ?? '')
    : Object.values(apiKeys);

  return keysToCount.reduce((count, key) => {
    return normalizeApiKey(key).length > 0 ? count + 1 : count;
  }, 0);
}

/** CLI 引擎供应商不需要用户填密钥：走本机 CLI 的登录态，这里给一个占位值让前端校验放行。 */
export const CLI_PROVIDER_PLACEHOLDER_KEY = 'cli-auth';

/** 内置但同样走本机 CLI 登录态的供应商（无 API Key 概念）。 */
const BUILTIN_CLI_AUTH_PROVIDERS = new Set<string>(['libtv']);

export function isCliAuthProvider(
  providerId: string,
  customApiProviders: CustomApiProvider[] | null | undefined
): boolean {
  if (providerId.startsWith('custom-cli-')) {
    return true;
  }
  if (BUILTIN_CLI_AUTH_PROVIDERS.has(providerId)) {
    return true;
  }
  const provider = (customApiProviders ?? []).find((item) => item.id === providerId);
  return Boolean(provider?.baseUrl?.trim().toLowerCase().startsWith('cli://'));
}

export function getProviderApiKey(
  apiKeys: ProviderApiKeys,
  customApiProviders: CustomApiProvider[] | null | undefined,
  providerId: string
): string {
  if (isCliAuthProvider(providerId, customApiProviders)) {
    return CLI_PROVIDER_PLACEHOLDER_KEY;
  }
  if (providerId === 'runninghub') {
    const modelApiKey = normalizeApiKey(apiKeys['runninghub-model'] ?? '');
    if (modelApiKey) {
      return modelApiKey;
    }
  }

  const directKey = normalizeApiKey(apiKeys[providerId] ?? '');
  if (directKey) {
    return directKey;
  }

  if (providerId === 'mart') {
    const legacyHuiquKey = normalizeApiKey(apiKeys.huiqu ?? '');
    if (legacyHuiquKey) {
      return legacyHuiquKey;
    }
  }

  const customProvider = (customApiProviders ?? []).find((provider) => provider.id === providerId);
  return normalizeApiKey(customProvider?.apiKey ?? '');
}

let markSettingsStoreHydrated: (() => void) | null = null;
let recoverAiWorkflowRulesAfterHydration: (() => void) | null = null;
let recoverImagePromptPresetOverridesAfterHydration: (() => void) | null = null;

export const useSettingsStore = create<SettingsState>()(
  persist(
    (set) => {
      markSettingsStoreHydrated = () => set({ isHydrated: true });
      recoverAiWorkflowRulesAfterHydration = () => set((state) => {
        if (state.aiWorkflowRulesVersion === AI_WORKFLOW_RULES_VERSION) {
          return {};
        }

        return {
          aiWorkflowRulesVersion: AI_WORKFLOW_RULES_VERSION,
          aiWorkflowRules: mergeRecoveredAiWorkflowRules(state.aiWorkflowRules),
        };
      });
      recoverImagePromptPresetOverridesAfterHydration = () => set((state) => {
        const normalizedOverrides = normalizeImagePromptPresetOverrides(
          state.imagePromptPresetOverrides
        );
        if (state.imagePromptPresetRecoveryVersion === IMAGE_PROMPT_PRESET_RECOVERY_VERSION) {
          return {};
        }

        return {
          imagePromptPresetVersion: IMAGE_PROMPT_PRESET_VERSION,
          imagePromptPresetRecoveryVersion: IMAGE_PROMPT_PRESET_RECOVERY_VERSION,
          imagePromptPresetOverrides: mergeRecoveredImagePromptPresetOverrides(
            normalizedOverrides
          ),
        };
      });

      return ({
      isHydrated: false,
      apiKeys: {},
      customApiProviders: [],
      lastSelectedModelIds: {},
      globalMediaOutputDefaults: DEFAULT_GLOBAL_MEDIA_OUTPUT_DEFAULTS,
      providerEnabled: {},
      grsaiNanoBananaProModel: DEFAULT_GRSAI_NANO_BANANA_PRO_MODEL,
      hideProviderGuidePopover: false,
      downloadPresetPaths: [],
      photoshopExecutablePath: '',
      useUploadFilenameAsNodeTitle: true,
      storyboardGenKeepStyleConsistent: true,
      storyboardGenDisableTextInImage: true,
      storyboardGenAutoInferEmptyFrame: true,
      ignoreAtTagWhenCopyingAndGenerating: true,
      enableStoryboardGenGridPreviewShortcut: false,
      showStoryboardGenAdvancedRatioControls: false,
      showNodePrice: true,
      priceDisplayCurrencyMode: 'auto',
      usdToCnyRate: 7.2,
      preferDiscountedPrice: false,
      grsaiCreditTierId: DEFAULT_GRSAI_CREDIT_TIER_ID,
      uiRadiusPreset: 'default',
      themeTonePreset: 'neutral',
      accentColor: '#3B82F6',
      canvasEdgeRoutingMode: 'spline',
      globalImageStyle: {
        id: '',
        label: '',
        prompt: '',
      },
      aiWorkflowRules: {},
      aiWorkflowRulesVersion: AI_WORKFLOW_RULES_VERSION,
      imagePromptPresetVersion: IMAGE_PROMPT_PRESET_VERSION,
      imagePromptPresetRecoveryVersion: IMAGE_PROMPT_PRESET_RECOVERY_VERSION,
      imagePromptPresetOverrides: {},
      autoCheckAppUpdateOnLaunch: true,
      enableUpdateDialog: true,
      setProviderApiKey: (providerId, key) =>
        set((state) => ({
          apiKeys: {
            ...state.apiKeys,
            [providerId]: normalizeApiKey(key),
          },
        })),
      setProviderEnabled: (providerId, enabled) =>
        set((state) => ({
          providerEnabled: {
            ...state.providerEnabled,
            [providerId]: enabled,
          },
        })),
      setCustomApiProviders: (providers) =>
        set((state) => {
          const normalizedProviders = normalizeCustomApiProviders(providers);
          const nextCustomProviderIds = new Set(normalizedProviders.map((provider) => provider.id));
          const previousCustomProviderIds = new Set(
            state.customApiProviders.map((provider) => provider.id)
          );
          const preservedApiKeys = Object.fromEntries(
            Object.entries(state.apiKeys).filter(([providerId]) => {
              return !previousCustomProviderIds.has(providerId) || nextCustomProviderIds.has(providerId);
            })
          );

          return {
            customApiProviders: normalizedProviders,
            providerEnabled: {
              ...state.providerEnabled,
              ...Object.fromEntries(normalizedProviders.map((provider) => [provider.id, provider.enabled !== false])),
            },
            apiKeys: {
              ...preservedApiKeys,
              ...Object.fromEntries(
                normalizedProviders.map((provider) => [provider.id, normalizeApiKey(provider.apiKey)])
              ),
            },
          };
        }),
      setLastSelectedModelId: (mediaType, modelId) =>
        set((state) => ({
          lastSelectedModelIds: {
            ...(state.lastSelectedModelIds ?? {}),
            [mediaType]: modelId,
          },
        })),
      setGlobalMediaOutputDefaults: (patch) =>
        set((state) => ({
          globalMediaOutputDefaults: {
            ...DEFAULT_GLOBAL_MEDIA_OUTPUT_DEFAULTS,
            ...state.globalMediaOutputDefaults,
            ...patch,
          },
        })),
      setGrsaiNanoBananaProModel: (model) =>
        set({
          grsaiNanoBananaProModel: normalizeGrsaiNanoBananaProModel(model),
        }),
      setHideProviderGuidePopover: (hide) => set({ hideProviderGuidePopover: hide }),
      setDownloadPresetPaths: (paths) => {
        const uniquePaths = Array.from(
          new Set(paths.map((path) => path.trim()).filter((path) => path.length > 0))
        ).slice(0, 8);
        set({ downloadPresetPaths: uniquePaths });
      },
      setPhotoshopExecutablePath: (path) =>
        set({ photoshopExecutablePath: path.trim() }),
      setUseUploadFilenameAsNodeTitle: (enabled) => set({ useUploadFilenameAsNodeTitle: enabled }),
      setStoryboardGenKeepStyleConsistent: (enabled) =>
        set({ storyboardGenKeepStyleConsistent: enabled }),
      setStoryboardGenDisableTextInImage: (enabled) =>
        set({ storyboardGenDisableTextInImage: enabled }),
      setStoryboardGenAutoInferEmptyFrame: (enabled) =>
        set({ storyboardGenAutoInferEmptyFrame: enabled }),
      setIgnoreAtTagWhenCopyingAndGenerating: (enabled) =>
        set({ ignoreAtTagWhenCopyingAndGenerating: enabled }),
      setEnableStoryboardGenGridPreviewShortcut: (enabled) =>
        set({ enableStoryboardGenGridPreviewShortcut: enabled }),
      setShowStoryboardGenAdvancedRatioControls: (enabled) =>
        set({ showStoryboardGenAdvancedRatioControls: enabled }),
      setShowNodePrice: (enabled) => set({ showNodePrice: enabled }),
      setPriceDisplayCurrencyMode: (priceDisplayCurrencyMode) =>
        set({
          priceDisplayCurrencyMode:
            normalizePriceDisplayCurrencyMode(priceDisplayCurrencyMode),
        }),
      setUsdToCnyRate: (usdToCnyRate) =>
        set({ usdToCnyRate: normalizeUsdToCnyRate(usdToCnyRate) }),
      setPreferDiscountedPrice: (enabled) => set({ preferDiscountedPrice: enabled }),
      setGrsaiCreditTierId: (grsaiCreditTierId) =>
        set({ grsaiCreditTierId: normalizeGrsaiCreditTierId(grsaiCreditTierId) }),
      setUiRadiusPreset: (uiRadiusPreset) =>
        set({ uiRadiusPreset: normalizeUiRadiusPreset(uiRadiusPreset) }),
      setThemeTonePreset: (themeTonePreset) =>
        set({ themeTonePreset: normalizeThemeTonePreset(themeTonePreset) }),
      setAccentColor: (color) => set({ accentColor: normalizeHexColor(color) }),
      setCanvasEdgeRoutingMode: (canvasEdgeRoutingMode) =>
        set({ canvasEdgeRoutingMode: normalizeCanvasEdgeRoutingMode(canvasEdgeRoutingMode) }),
      setGlobalImageStyle: (globalImageStyle) => set({ globalImageStyle }),
      setAiWorkflowRule: (key, rule) =>
        set((state) => ({
          aiWorkflowRules: {
            ...state.aiWorkflowRules,
            [key]: rule,
          },
          aiWorkflowRulesVersion: AI_WORKFLOW_RULES_VERSION,
        })),
      setImagePromptPresetOverrides: (imagePromptPresetOverrides) =>
        set({
          imagePromptPresetVersion: IMAGE_PROMPT_PRESET_VERSION,
          imagePromptPresetRecoveryVersion: IMAGE_PROMPT_PRESET_RECOVERY_VERSION,
          imagePromptPresetOverrides: normalizeImagePromptPresetOverrides(
            imagePromptPresetOverrides
          ),
        }),
      setAutoCheckAppUpdateOnLaunch: (enabled) => set({ autoCheckAppUpdateOnLaunch: enabled }),
      setEnableUpdateDialog: (enabled) => set({ enableUpdateDialog: enabled }),
    });
    },
    {
      name: 'settings-storage',
      version: 16,
      onRehydrateStorage: () => {
        return (_state, error) => {
          if (error) {
            console.error('failed to hydrate settings storage', error);
          }
          queueMicrotask(() => {
            recoverAiWorkflowRulesAfterHydration?.();
            recoverImagePromptPresetOverridesAfterHydration?.();
            markSettingsStoreHydrated?.();
          });
        };
      },
      migrate: (persistedState: unknown) => {
        const state = (persistedState ?? {}) as {
          apiKey?: string;
          apiKeys?: ProviderApiKeys;
          ignoreAtTagWhenCopyingAndGenerating?: boolean;
          grsaiNanoBananaProModel?: string;
          hideProviderGuidePopover?: boolean;
          photoshopExecutablePath?: string;
          canvasEdgeRoutingMode?: CanvasEdgeRoutingMode | string;
          autoCheckAppUpdateOnLaunch?: boolean;
          enableUpdateDialog?: boolean;
          customApiProviders?: (CustomApiProvider & { huayiKeyOwner?: string })[];
          lastSelectedModelIds?: LastSelectedModelIds;
          globalMediaOutputDefaults?: Partial<GlobalMediaOutputDefaults>;
          providerEnabled?: Record<string, boolean>;
          enableStoryboardGenGridPreviewShortcut?: boolean;
          showStoryboardGenAdvancedRatioControls?: boolean;
          storyboardGenAutoInferEmptyFrame?: boolean;
          showNodePrice?: boolean;
          priceDisplayCurrencyMode?: PriceDisplayCurrencyMode | string;
          usdToCnyRate?: number | string;
          preferDiscountedPrice?: boolean;
          grsaiCreditTierId?: GrsaiCreditTierId | string;
          aiWorkflowRulesVersion?: string;
          aiWorkflowRules?: AiWorkflowRules;
          imagePromptPresetVersion?: string;
          imagePromptPresetRecoveryVersion?: string;
          imagePromptPresetOverrides?: unknown;
          uiRadiusPreset?: UiRadiusPreset | string;
          themeTonePreset?: ThemeTonePreset | string;
          accentColor?: string;
        };

        const normalizedApiKeys = normalizeApiKeys(state.apiKeys);
        // API Key 属于用户在本机配置的供应商设置，应用升级时保留原值。
        // 兼容早期将华艺 Key 单独写入 apiKeys 的版本，并迁移到供应商配置。
        const customApiProviders = normalizeCustomApiProviders(state.customApiProviders?.map(provider =>
          provider.id === 'custom-huayi' && !normalizeApiKey(provider.apiKey || '')
            && normalizedApiKeys['custom-huayi']
            ? { ...provider, apiKey: normalizedApiKeys['custom-huayi'] }
            : provider
        ));
        const martProvider = customApiProviders.find((provider) =>
          /(?:^|[-_ ])(?:mart|apimart|api-mart)(?:$|[-_ ])/i.test(`${provider.id} ${provider.name}`)
        );
        const customProviderKeys = Object.fromEntries(customApiProviders.map((provider) => [provider.id, provider.apiKey]));
        const migratedApiKeys = {
          ...normalizedApiKeys,
          ...(normalizedApiKeys.huiqu && !normalizedApiKeys.mart ? { mart: normalizedApiKeys.huiqu } : {}),
          ...(martProvider?.apiKey && !normalizedApiKeys.mart ? { mart: martProvider.apiKey } : {}),
          ...customProviderKeys,
        };
        const ignoreAtTagWhenCopyingAndGenerating =
          state.ignoreAtTagWhenCopyingAndGenerating ?? true;
        const shouldRecoverAiWorkflowRules =
          state.aiWorkflowRulesVersion !== AI_WORKFLOW_RULES_VERSION;
        const nextAiWorkflowRules = shouldRecoverAiWorkflowRules
          ? mergeRecoveredAiWorkflowRules(state.aiWorkflowRules)
          : (state.aiWorkflowRules ?? {});
        const imagePromptPresetOverrides = normalizeImagePromptPresetOverrides(
          state.imagePromptPresetOverrides
        );
        const shouldRecoverImagePromptPresetOverrides =
          state.imagePromptPresetRecoveryVersion !== IMAGE_PROMPT_PRESET_RECOVERY_VERSION;
        const nextImagePromptPresetOverrides = shouldRecoverImagePromptPresetOverrides
          ? mergeRecoveredImagePromptPresetOverrides(imagePromptPresetOverrides)
          : imagePromptPresetOverrides;
        if (Object.keys(migratedApiKeys).length > 0) {
          return {
            ...(persistedState as object),
            isHydrated: true,
            apiKeys: migratedApiKeys,
            customApiProviders,
            lastSelectedModelIds: state.lastSelectedModelIds ?? {},
            globalMediaOutputDefaults: { ...DEFAULT_GLOBAL_MEDIA_OUTPUT_DEFAULTS, ...state.globalMediaOutputDefaults },
            providerEnabled: state.providerEnabled ?? {},
            ignoreAtTagWhenCopyingAndGenerating,
            grsaiNanoBananaProModel: normalizeGrsaiNanoBananaProModel(
              state.grsaiNanoBananaProModel
            ),
            hideProviderGuidePopover: state.hideProviderGuidePopover ?? false,
            photoshopExecutablePath: typeof state.photoshopExecutablePath === 'string'
              ? state.photoshopExecutablePath.trim()
              : '',
            uiRadiusPreset: normalizeUiRadiusPreset(state.uiRadiusPreset),
            themeTonePreset: normalizeThemeTonePreset(state.themeTonePreset),
            accentColor: normalizeHexColor(state.accentColor ?? '#3B82F6'),
            canvasEdgeRoutingMode: normalizeCanvasEdgeRoutingMode(state.canvasEdgeRoutingMode),
            autoCheckAppUpdateOnLaunch: state.autoCheckAppUpdateOnLaunch ?? true,
            enableUpdateDialog: state.enableUpdateDialog ?? true,
            enableStoryboardGenGridPreviewShortcut:
              state.enableStoryboardGenGridPreviewShortcut ?? false,
            showStoryboardGenAdvancedRatioControls:
              state.showStoryboardGenAdvancedRatioControls ?? false,
            storyboardGenAutoInferEmptyFrame: state.storyboardGenAutoInferEmptyFrame ?? true,
            showNodePrice: state.showNodePrice ?? true,
            priceDisplayCurrencyMode: normalizePriceDisplayCurrencyMode(
              state.priceDisplayCurrencyMode
            ),
            usdToCnyRate: normalizeUsdToCnyRate(state.usdToCnyRate),
            preferDiscountedPrice: state.preferDiscountedPrice ?? false,
            grsaiCreditTierId: normalizeGrsaiCreditTierId(state.grsaiCreditTierId),
            aiWorkflowRulesVersion: AI_WORKFLOW_RULES_VERSION,
            aiWorkflowRules: nextAiWorkflowRules,
            imagePromptPresetVersion: IMAGE_PROMPT_PRESET_VERSION,
            imagePromptPresetRecoveryVersion: IMAGE_PROMPT_PRESET_RECOVERY_VERSION,
            imagePromptPresetOverrides: nextImagePromptPresetOverrides,
          };
        }

        return {
          ...(persistedState as object),
          isHydrated: true,
          apiKeys: { ...(state.apiKey ? { ppio: normalizeApiKey(state.apiKey) } : {}), ...customProviderKeys },
          customApiProviders,
          lastSelectedModelIds: state.lastSelectedModelIds ?? {},
          globalMediaOutputDefaults: { ...DEFAULT_GLOBAL_MEDIA_OUTPUT_DEFAULTS, ...state.globalMediaOutputDefaults },
          providerEnabled: state.providerEnabled ?? {},
          ignoreAtTagWhenCopyingAndGenerating,
          grsaiNanoBananaProModel: normalizeGrsaiNanoBananaProModel(
            state.grsaiNanoBananaProModel
          ),
          hideProviderGuidePopover: state.hideProviderGuidePopover ?? false,
          photoshopExecutablePath: typeof state.photoshopExecutablePath === 'string'
            ? state.photoshopExecutablePath.trim()
            : '',
          uiRadiusPreset: normalizeUiRadiusPreset(state.uiRadiusPreset),
          themeTonePreset: normalizeThemeTonePreset(state.themeTonePreset),
          accentColor: normalizeHexColor(state.accentColor ?? '#3B82F6'),
          canvasEdgeRoutingMode: normalizeCanvasEdgeRoutingMode(state.canvasEdgeRoutingMode),
          autoCheckAppUpdateOnLaunch: state.autoCheckAppUpdateOnLaunch ?? true,
          enableUpdateDialog: state.enableUpdateDialog ?? true,
          enableStoryboardGenGridPreviewShortcut:
            state.enableStoryboardGenGridPreviewShortcut ?? false,
          showStoryboardGenAdvancedRatioControls:
            state.showStoryboardGenAdvancedRatioControls ?? false,
          storyboardGenAutoInferEmptyFrame: state.storyboardGenAutoInferEmptyFrame ?? true,
          showNodePrice: state.showNodePrice ?? true,
          priceDisplayCurrencyMode: normalizePriceDisplayCurrencyMode(
            state.priceDisplayCurrencyMode
          ),
          usdToCnyRate: normalizeUsdToCnyRate(state.usdToCnyRate),
          preferDiscountedPrice: state.preferDiscountedPrice ?? false,
          grsaiCreditTierId: normalizeGrsaiCreditTierId(state.grsaiCreditTierId),
          aiWorkflowRulesVersion: AI_WORKFLOW_RULES_VERSION,
          aiWorkflowRules: nextAiWorkflowRules,
          imagePromptPresetVersion: IMAGE_PROMPT_PRESET_VERSION,
          imagePromptPresetRecoveryVersion: IMAGE_PROMPT_PRESET_RECOVERY_VERSION,
          imagePromptPresetOverrides: nextImagePromptPresetOverrides,
        };
      },
    }
  )
);


