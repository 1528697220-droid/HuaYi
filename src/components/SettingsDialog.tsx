import { useState, useCallback, useEffect, useRef } from 'react';
import { X, Eye, EyeOff, FolderOpen, Plus, Trash2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { isTauri } from '@tauri-apps/api/core';
import {
  buildProviderModelEnabledKey,
  hasProviderModelSelection,
  isCliAuthProvider,
  recommendCustomApiInterfaceTemplates,
  resolveActiveImagePromptPresetOverrides,
  useSettingsStore,
  type CustomApiMediaType,
  type CustomApiInterfaceTemplateId,
  type ImagePromptPresetOverrides,
  type CustomApiModel,
  type CustomApiProvider,
  type CanvasEdgeRoutingMode,
} from '@/stores/settingsStore';
import { DEFAULT_PROMPT_PRESET_GROUPS } from '@/features/canvas/imagePromptPresets';
import { DEFAULT_STORYBOARD_PROMPT_RULE, DEFAULT_VIDEO_PROMPT_RULE } from '@/features/canvas/nodes/storyboardPromptUtils';
import { UiCheckbox, UiSelect } from '@/components/ui';
import { UI_CONTENT_OVERLAY_INSET_CLASS, UI_DIALOG_TRANSITION_MS } from '@/components/ui/motion';
import { useDialogTransition } from '@/components/ui/useDialogTransition';
import type { SettingsCategory } from '@/features/settings/settingsEvents';
import { CliEngineSettings } from '@/features/settings/CliEngineSettings';
import { ProviderLogo } from '@/features/canvas/models/providerLogos';
import { type DiscoveredCustomModel, discoverCustomModelsWithTypes, testBuiltinProviderConnection, testRunningHubConnection } from '@/commands/ai';
import type { RunningHubAccountStatusSummary } from '@/commands/ai';
import {
  ensureDreaminaCliInstalled,
  getDreaminaCliStatus,
  logoutDreaminaCli,
  pollDreaminaCliLogin,
  startDreaminaCliLogin,
  type DreaminaCliStatus,
} from '@/commands/dreaminaCli';
import {
  getLibtvCliStatus,
  openLibtvCliLogin,
  type LibtvCliStatus,
} from '@/commands/libtvCli';
import {
  changePasswordApi,
  checkModelKey,
  logoutApi,
  updateProfileApi,
} from '@/api/authApi';
import { syncHuayiProvider } from '@/features/huayi/huayiProvider';
import { useAuthStore } from '@/stores/authStore';
import { setLocalNickname } from '@/features/auth/localNickname';

interface SettingsDialogProps {
  isOpen: boolean;
  onClose: () => void;
  initialCategory?: SettingsCategory;
  onCheckUpdate?: () => Promise<'has-update' | 'up-to-date' | 'failed'>;
}

interface SettingsCheckboxCardProps {
  title: string;
  description: string;
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
}

const HUAYI_GET_KEY_URL = 'https://huayi-canvas.top/';
const APIMART_GET_KEY_URL = 'https://apib.ai/zh';
const APIMART_BASE_URL = 'https://api.apib.ai/v1';
const RUNNINGHUB_GET_KEY_URL = 'https://www.runninghub.cn/enterprise-api/sharedApi';
const ARK_GET_KEY_URL = 'https://console.volcengine.com/ark/region:ark+cn-beijing/apiKey';
const ARK_BASE_URL = 'https://ark.cn-beijing.volces.com/api/v3';
const DEEPSEEK_GET_KEY_URL = 'https://platform.deepseek.com/api_keys';
const DEEPSEEK_BASE_URL = 'https://api.deepseek.com/v1';
const AGNES_GET_KEY_URL = 'https://agnes-ai.com/';
const AGNES_BASE_URL = 'https://apihub.agnes-ai.com/v1';
const DARK_FIELD_CLASS =
  'mt-1 h-8 w-full rounded-lg border border-white/10 bg-[#111217] px-2.5 text-xs text-white outline-none placeholder:text-white/25 focus:border-accent/70 [color-scheme:dark]';
const DARK_FIELD_SMALL_CLASS =
  'mt-1 h-7 w-full rounded-lg border border-white/10 bg-[#111217] px-2 text-xs text-white outline-none placeholder:text-white/25 focus:border-accent/70 [color-scheme:dark]';
const FORMAL_RELEASE_LOCK_ADVANCED_SETTINGS = false;
const EDGE_ROUTING_OPTIONS: Array<{
  value: CanvasEdgeRoutingMode;
  labelKey: string;
  path: string;
}> = [
  {
    value: 'spline',
    labelKey: 'settings.edgeRoutingSpline',
    path: 'M 8 31 C 42 31 36 9 70 9 C 104 9 98 31 132 31',
  },
  {
    value: 'orthogonal',
    labelKey: 'settings.edgeRoutingOrthogonal',
    path: 'M 8 31 L 42 31 L 42 9 L 98 9 L 98 31 L 132 31',
  },
  {
    value: 'smartOrthogonal',
    labelKey: 'settings.edgeRoutingSmartOrthogonal',
    path: 'M 8 31 L 35 31 L 35 44 L 105 44 L 105 31 L 132 31',
  },
];

const DEFAULT_CUSTOM_PROVIDER_MODELS: CustomApiModel[] = [
  {
    id: 'text-model',
    displayName: '',
    requestModel: '',
    mediaType: 'text',
  },
  {
    id: 'image-model',
    displayName: '',
    requestModel: '',
    mediaType: 'image',
  },
  {
    id: 'video-model',
    displayName: '',
    requestModel: '',
    mediaType: 'video',
    generationModes: ['text_to_video', 'image_to_video'],
    defaultGenerationMode: 'text_to_video',
    // 时长上限不写死：由 resolveVideoModelCapability 按模型名推断
    // （如 seedance 2.5 系列是 4–30s），否则会把滑块压到 10s。
    defaultDurationSeconds: 5,
    durationStepSeconds: 1,
  },
  {
    id: 'audio-model',
    displayName: '',
    requestModel: '',
    mediaType: 'audio',
  },
];

function resolveInitialSettingsCategory(initialCategory?: SettingsCategory): SettingsCategory {
  if (
    initialCategory === 'account'
    || initialCategory === 'providers'
    || initialCategory === 'cli'
    || (!FORMAL_RELEASE_LOCK_ADVANCED_SETTINGS && initialCategory === 'general')
    || initialCategory === 'system'
    || initialCategory === 'appearance'
    || initialCategory === 'about'
  ) {
    return initialCategory;
  }

  return 'providers';
}

const CUSTOM_INTERFACE_TEMPLATE_LABELS: Record<CustomApiMediaType, string> = {
  text: '文本',
  image: '图片',
  video: '视频',
  audio: '音频',
};
const CUSTOM_TEXT_INTERFACE_TEMPLATE_OPTIONS: Array<{ value: CustomApiInterfaceTemplateId; label: string }> = [
  { value: 'openai-chat', label: 'OpenAI Chat' },
  { value: 'openai-responses', label: 'OpenAI Responses' },
];
const CUSTOM_VIDEO_INTERFACE_TEMPLATE_OPTIONS: Array<{ value: CustomApiInterfaceTemplateId; label: string }> = [
  { value: 'openai-video-videos', label: 'OpenAI Videos' },
  { value: 'openai-video-generations', label: 'OpenAI Video Generations' },
  { value: 'runapi-video-create', label: 'RunAPI Video Create' },
  { value: 'openai-tasks', label: 'OpenAI Tasks' },
  { value: 'custom', label: 'Custom' },
];
const BUILTIN_PROVIDER_IDS = ['mart', 'runninghub', 'ark', 'deepseek', 'agnes'] as const;
const BUILTIN_PROVIDER_MODEL_CATALOGS: Record<string, Array<{ id: string; mediaType: CustomApiMediaType; displayName?: string }>> = {
  mart: [
    { id: 'gpt-image-2', mediaType: 'image' },
    { id: 'jimeng-5.0', mediaType: 'image' },
    { id: 'gemini-3.1-flash-image-preview', mediaType: 'image', displayName: 'Nano Banana 2' },
    { id: 'gemini-3-pro-image-preview', mediaType: 'image', displayName: 'Nano Banana Pro' },
    { id: 'seedream-5-0-flash', mediaType: 'image', displayName: 'Seedream 5.0 Flash' },
    { id: 'gpt-image-2.5', mediaType: 'image', displayName: 'GPT Image 2.5' },
    { id: 'gemini-2.5-flash-image', mediaType: 'image', displayName: 'Nano Banana' },
    { id: 'seedream-5.0-pro', mediaType: 'image', displayName: 'Seedream 5.0 Pro' },
    { id: 'seedream-5-5', mediaType: 'image', displayName: 'Seedream 5.5' },
    { id: 'gpt-image-2.6-flare', mediaType: 'image', displayName: 'GPT Image 2.6 Flare' },
    { id: 'gpt-image-2.6-sunburst', mediaType: 'image', displayName: 'GPT Image 2.6 Sunburst' },
    { id: 'qwen-image-3.0', mediaType: 'image', displayName: 'Qwen Image 3.0' },
    { id: 'seedance-2.5', mediaType: 'video', displayName: 'Seedance 2.5' },
    { id: 'seedance-2-5-flash', mediaType: 'video', displayName: 'Seedance 2.5 Flash' },
    { id: 'MiniMax-H3', mediaType: 'video', displayName: 'MiniMax-H3' },
    { id: 'flux-3-video', mediaType: 'video', displayName: 'FLUX 3 Video' },
    { id: 'wan3.0-video', mediaType: 'video', displayName: 'Wan3.0' },
    { id: 'happyhorse-1.0', mediaType: 'video', displayName: 'HappyHorse 1.0' },
    { id: 'grok-imagine-1.0', mediaType: 'video', displayName: 'Grok Imagine 1.0' },
    { id: 'gemini-omni-flash', mediaType: 'video', displayName: 'Gemini Omni Flash' },
    { id: 'kling-v3-omni', mediaType: 'video', displayName: 'Kling V3 Omni' },
    { id: 'kling-v3', mediaType: 'video', displayName: 'Kling V3' },
    { id: 'kling-v4', mediaType: 'video', displayName: 'Kling V4' },
    { id: 'magi-2', mediaType: 'video', displayName: 'Magi 2' },
    { id: 'vidu-q3', mediaType: 'video', displayName: 'Vidu Q3' },
    { id: 'doubao-seedance-2-0-fast-260128', mediaType: 'video', displayName: 'Seedance 2.0 Fast' },
    { id: 'seedance-2.0', mediaType: 'video', displayName: 'Seedance 2.0' },
    { id: 'seedance-2.0-face', mediaType: 'video', displayName: 'Seedance 2.0 Face' },
    { id: 'grok-video-3-pro-10s', mediaType: 'video' },
    { id: 'tts-1', mediaType: 'audio' },
    { id: 'flowmusic', mediaType: 'audio', displayName: 'Flow Music' },
    { id: 'suno', mediaType: 'audio', displayName: 'Suno V6' },
    { id: 'gemini-3.8-flash', mediaType: 'text', displayName: 'Gemini 3.8 Flash' },
    { id: 'deepseek-v4-flash', mediaType: 'text' },
    { id: 'deepseek-v4-pro', mediaType: 'text' },
    { id: 'gpt-6-luna', mediaType: 'text', displayName: 'GPT-6 Luna' },
    { id: 'gpt-6-sol', mediaType: 'text', displayName: 'GPT-6 Sol' },
    { id: 'gpt-6.2-astra', mediaType: 'text', displayName: 'GPT-6.2 Astra' },
    { id: 'gpt-6.2-sol', mediaType: 'text', displayName: 'GPT-6.2 Sol' },
    { id: 'claude-opus-4-7', mediaType: 'text' },
  ],
  runninghub: [
    { id: 'rhart-text-g-3-flash-preview-cv/image-to-text', mediaType: 'text', displayName: 'gemini3-flash' },
    { id: 'rhart-text-g-3-pro-preview-cv/image-to-text', mediaType: 'text', displayName: 'gemini3-pro' },
    { id: 'qwen/qwen3.6-plus', mediaType: 'text', displayName: 'qwen3.6-plus' },
    { id: 'qwen/qwen3-vl-235b-a22b-instruct', mediaType: 'text', displayName: 'Qwen3-VL 235B' },
    { id: 'deepseek/deepseek-v4-flash', mediaType: 'text', displayName: 'deepseek-v4-flash' },
    { id: 'deepseek/deepseek-v4-pro', mediaType: 'text', displayName: 'deepseek-v4-pro' },
    { id: 'bytedance/doubao-seed-2.0-pro', mediaType: 'text', displayName: 'doubao-seed-2.0-pro' },
    { id: 'bytedance/doubao-seed-2.0-lite', mediaType: 'text', displayName: 'doubao-seed-2.0-lite' },
    { id: 'rhart-image-v1', mediaType: 'image', displayName: 'NanoBanana' },
    { id: 'rhart-image-n-pro', mediaType: 'image', displayName: 'BananaPRO' },
    { id: 'rhart-image-n-g31-flash', mediaType: 'image', displayName: 'Banana2' },
    { id: 'rhart-image-g-2', mediaType: 'image', displayName: 'GPT image 2' },
    { id: 'rhart-image-g', mediaType: 'image', displayName: 'grok 4.2' },
    { id: 'seedream-v5-pro', mediaType: 'image', displayName: 'seedream-v5-pro' },
    { id: 'youchuan-v81', mediaType: 'image', displayName: 'Midjourney V8.1' },
    { id: 'youchuan-v7', mediaType: 'image', displayName: 'Midjourney V7' },
    { id: 'doubao-seedance-2.0-fast', mediaType: 'video', displayName: 'Seedance 2.0' },
    { id: 'alibaba/happyhorse-1.0', mediaType: 'video', displayName: 'HappyHorse 1.0' },
    { id: 'rhart-video-v3.1', mediaType: 'video', displayName: 'Veo3' },
    { id: 'alibaba-wan-2.7', mediaType: 'video', displayName: 'Wan 2.7' },
    { id: 'kling-o3-video', mediaType: 'video', displayName: 'Kling O3' },
    { id: 'kling-v3-0', mediaType: 'video', displayName: 'Kling V3.0' },
    { id: 'minimax-hailuo-2.3', mediaType: 'video', displayName: 'Hailuo 2.3' },
    { id: 'minimax/hailuo-h3', mediaType: 'video', displayName: 'MiniMax-H3' },
  ],
  agnes: [
    { id: 'agnes-2.0-flash', mediaType: 'text', displayName: 'Agnes 2.0 Flash' },
    { id: 'agnes-image-2.0-flash', mediaType: 'image', displayName: 'Agnes Image 2.0 Flash' },
    { id: 'agnes-image-2.1-flash', mediaType: 'image', displayName: 'Agnes Image 2.1 Flash' },
    { id: 'agnes-video-v2.0', mediaType: 'video', displayName: 'Agnes Video V2.0' },
  ],
  ark: [
    { id: 'doubao-seed-1-6-251015', mediaType: 'text', displayName: 'Doubao Seed 1.6' },
    { id: 'deepseek-v3-250324', mediaType: 'text', displayName: 'DeepSeek V3' },
    { id: 'deepseek-r1-250120', mediaType: 'text', displayName: 'DeepSeek R1' },
    { id: 'doubao-seedance-2-0-fast-260128', mediaType: 'video', displayName: 'Doubao Seedance 2.0' },
  ],
  deepseek: [
    { id: 'deepseek-v4-flash', mediaType: 'text' },
    { id: 'deepseek-v4-pro', mediaType: 'text' },
  ],
};
const BUILTIN_PROVIDERS_WITHOUT_MODEL_DISCOVERY = new Set<string>(['runninghub']);

type CustomProviderDiscoveryStatus = 'idle' | 'testing' | 'pulling' | 'success' | 'error';

interface CustomProviderDiscoveryState {
  status: CustomProviderDiscoveryStatus;
  message: string;
  models: string[];
  selected: Record<string, boolean>;
  mediaTypes: Record<string, CustomApiMediaType>;
  collapsed: boolean;
  keyFingerprint?: string;
  runningHubStatus?: RunningHubAccountStatusSummary | null;
}

const EMPTY_CUSTOM_PROVIDER_DISCOVERY_STATE: CustomProviderDiscoveryState = {
  status: 'idle',
  message: '',
  models: [],
  selected: {},
  mediaTypes: {},
  collapsed: false,
  runningHubStatus: null,
};
const CUSTOM_PROVIDER_DISCOVERY_STORAGE_KEY = 'suifeng.customProviderDiscovery.v1';
const MAX_DISCOVERY_MESSAGE_LENGTH = 260;

function getCustomProviderDiscoveryKey(provider: CustomApiProvider, index: number): string {
  return `${provider.id || 'custom-provider'}::${index}`;
}

function getBuiltinProviderDiscoveryKey(providerId: string): string {
  return `builtin-${providerId}`;
}

function createApiKeyFingerprint(apiKey: string): string {
  const trimmed = apiKey.trim();
  if (!trimmed) {
    return '';
  }
  let hash = 0;
  for (let index = 0; index < trimmed.length; index += 1) {
    hash = Math.imul(31, hash) + trimmed.charCodeAt(index);
    hash |= 0;
  }
  return `${trimmed.length}:${(hash >>> 0).toString(36)}`;
}

function getRunningHubKeyFingerprint(workflowApiKey: string, modelApiKey: string): string {
  return [
    createApiKeyFingerprint(workflowApiKey),
    createApiKeyFingerprint(modelApiKey),
  ].join('|');
}

function getCustomApiMediaTypeLabel(mediaType: CustomApiMediaType): string {
  return CUSTOM_INTERFACE_TEMPLATE_LABELS[mediaType];
}

/**
 * 刷新前后对比，告诉用户这次同步到底变了什么（新增 / 下架 / 改价）。
 * 一条模型可能对应多个分辨率档位，所以按「档位」比对，但数量按「模型」聚合，
 * 免得出现「新增 30 个」这种跟列表条数对不上的提示。
 */
function describeHuayiModelDiff(
  before: CustomApiModel[],
  after: CustomApiModel[]
): string {
  const variantKeys = (model: CustomApiModel) => (
    model.variants?.length
      ? model.variants.map((variant) => ({
        key: `${model.mediaType}:${variant.requestModel || model.requestModel}`,
        price: `${variant.priceYuan ?? ''}/${variant.priceUnit ?? ''}`,
      }))
      : [{
        key: `${model.mediaType}:${model.requestModel}`,
        price: `${model.priceYuan ?? ''}/${model.priceUnit ?? ''}`,
      }]
  );
  const indexOf = (models: CustomApiModel[]) => {
    const map = new Map<string, string>();
    models.forEach((model) => variantKeys(model).forEach(({ key, price }) => map.set(key, price)));
    return map;
  };
  const beforeMap = indexOf(before);
  const afterMap = indexOf(after);
  let added = 0;
  let repriced = 0;
  after.forEach((model) => {
    const keys = variantKeys(model);
    const known = keys.filter(({ key }) => beforeMap.has(key));
    if (!known.length) {
      added += 1;
      return;
    }
    if (keys.some(({ key, price }) => beforeMap.get(key) !== price)) repriced += 1;
  });
  const removed = before.filter((model) => variantKeys(model).every(({ key }) => !afterMap.has(key))).length;
  if (!added && !removed && !repriced) {
    return `已与 API 站对齐，共 ${after.length} 个模型，没有变化。`;
  }
  const parts = [
    added ? `新增 ${added} 个` : '',
    removed ? `下架 ${removed} 个` : '',
    repriced ? `改价 ${repriced} 个` : '',
  ].filter(Boolean);
  return `刷新完成：${parts.join('，')}，现在共 ${after.length} 个模型。`;
}

/** 内置「华艺 API」模型的本站售价文案：¥0.45/秒、¥1.00/张、¥2.30/条。 */
function formatHuayiPriceAmount(amount: number, unit?: CustomApiModel['priceUnit']): string {
  const text = amount.toLocaleString('zh-CN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: amount < 1 ? 4 : 2,
  });
  const unitLabel = unit === 'second' ? '/秒' : unit === 'image' ? '/张' : '/条';
  return `¥${text}${unitLabel}`;
}

/**
 * 一条模型（可能是合并后的多档族）的价格文案。
 * 多档同价时只显示一个价；不同价时按档位列，例如「¥0.12/张 · 4K ¥0.14 · 8K ¥0.24」。
 */
function formatHuayiModelPrice(model: CustomApiModel): string {
  const variants = model.variants ?? [];
  const priceOf = (priceYuan?: number, priceUnit?: CustomApiModel['priceUnit']) => (
    typeof priceYuan === 'number' && Number.isFinite(priceYuan) ? formatHuayiPriceAmount(priceYuan, priceUnit ?? model.priceUnit) : null
  );
  if (variants.length <= 1) {
    return priceOf(variants[0]?.priceYuan ?? model.priceYuan, variants[0]?.priceUnit) ?? '售价待同步';
  }
  const distinct = new Set(variants.map((variant) => `${variant.priceYuan ?? ''}/${variant.priceUnit ?? ''}`));
  const base = priceOf(variants[0].priceYuan ?? model.priceYuan, variants[0].priceUnit);
  if (distinct.size <= 1) {
    return base ? `${base}（共 ${variants.length} 档）` : '售价待同步';
  }
  const perTier = variants
    .map((variant) => {
      const price = priceOf(variant.priceYuan, variant.priceUnit);
      return price ? `${variant.label} ${price}` : '';
    })
    .filter(Boolean)
    .join(' · ');
  return perTier || '售价待同步';
}

/** 族模型在列表里补一行分辨率档位提示，让用户知道尺寸在哪选。 */
function formatHuayiModelTiers(model: CustomApiModel): string {
  const variants = model.variants ?? [];
  if (variants.length <= 1) return '';
  return `尺寸可选 ${variants.map((variant) => variant.label).join(' / ')}`;
}

/// 按模型名兜底推断媒体类型（网关没给 `supported_endpoint_types` 时才走到这里）。
/// 汉字没有词边界，正则里连接符/结束符那一套对中文名无效，所以中文关键字单独判。
///
/// 判定顺序为什么是「音频/图片 → 视频」而不是「视频优先」：
/// YouTube 世代的名字里大量出现同一族名跨媒体的写法——`wan2.7-image`、
/// `wan2.6-t2i`、`minimax-h3-image` 都是**图片**模型，`indextts2-v1`、
/// `qwen-audio-3.1-tts-flash` 是**音频**，但它们分别带 `wan`、`h3`、`tts`、
/// `audio` 这些会命中视频/音频线索的词。视频优先会让图片模型被抢走，
/// 实测子子动画 97 个模型里就有 4 个图片模型被误判成视频。
/// 因此：先认「明确的图片/音频族名与后缀」，再认视频线索。
function inferCustomApiModelMediaType(modelId: string): CustomApiMediaType {
  const normalized = modelId.toLowerCase();

  // ── 第一优先：明确的图片族名 / 图片后缀 ──────────────────────────────
  // 1) `-image`、`-t2i`、`-i2i` 这类后缀是最硬的图片标识（`minimax-h3-image` 的
  //    族名是 h3，但后缀写明了是图片；`wan2.7-image` 同理要压过 `wan`）。
  //    `-image2` 这种带序号后缀后允许跟数字。
  // 2) 图片专有族名（seedream / flux / qwen-image / z-image / nano-banana …）。
  //    注意 `seedream` 与视频的 `seedance` 是两个族，不要混。
  if (
    /(^|[-_/ ])(image|images|img|t2i|i2i|image-to-image|text-to-image)([-_/ .]|[0-9]|$)/u.test(normalized)
    || /(^|[-_/ ])(flux|sdxl|jimeng|imagen|krea|dall-e|nano-banana|kolors|recraft|midjourney|mj|omni-image|omni-nano|z-image|qwen-image)([-_/ .]|$)/u.test(normalized)
    || /gpt-image|seedream|-image-/u.test(normalized)
    || /文生图|图生图|文生图像|参考图生图|图像生成/u.test(normalized)
  ) {
    return 'image';
  }

  // ── 第二优先：明确的视频族名，直接锁死 ───────────────────────────────
  // `zzdh-minimax-h3-限时优惠-多参考图生-768p` 这类名字里带「图生」，
  // 但「图生」只是它的能力描述，模型本身仍是视频。图片判定已经在上面处理完，
  // 走到这里说明没有图片后缀，族名即可锁死。
  if (
    /(^|[-_/ ])(seedance|hailuo|veo|sora|runway|luma|pika|vidu|cogvideox)([-_/ .]|$)/u.test(normalized)
    || /(^|[-_/ ])(happywan|happyhorse)([-_/ ]|$)/u.test(normalized)
    || /(^|[-_/ ])(minimax|hailuo)[-_/ ]?h3/u.test(normalized)
    || /(^|[-_/ ])wan([0-9]|[-_/ ]|$)/u.test(normalized)
  ) {
    return 'video';
  }

  // ── 第二优先：明确的音频 / 音乐 / 语音族名 ────────────────────────────
  // `indextts2-v1` 是配音、`eleven_music_v1` 是音乐，都不含 video 线索，
  // 但都可能被更长名字里的其他词干扰，所以放在视频之前。
  if (
    /(^|[-_/ ])(tts|speech|voice|voices|audio|whisper|music|sound|suno|eleven|indextts|asr)([-_/ .]|$)|audio|tts/u.test(normalized)
    || /语音|音效|音乐生成|配音|对口型|语音识别/u.test(normalized)
  ) {
    return 'audio';
  }

  // ── 第三优先：视频族名（含 r2v / kf2v 等能力缩写）────────────────────
  // 1) `wan3.0`、`wan2.7` 是纯族名 + 版本号，后面直接结束，没有连接符可抓，
  //    所以 `wan` 后面允许跟版本号或直接结束。
  // 2) h3 只认视频版本位（`h3-720p`、`minimax-h3`）；`minimax-h3-image` 已被
  //    上一步的 `-image` 拦下。
  // 3) `MiniMax/MiniMax-M4` 是旗舰语言模型，名字里没有 h3，不会误中；
  //    但它被上游平台标成 Video，属于平台侧标注错误，这里按文本处理。
  if (
    /(^|[-_/ ])(video|videos|veo|sora|kling|wanx|seedance|hailuo|runway|luma|pika|vidu|i2v|t2v|r2v|kf2v|fl2v|ref2v|img2video|txt2video|image2video|cogvideox|videoedit|video-generat|depth-video)([-_/ .]|$)|video/u.test(normalized)
    || /(^|[-_/ ])wan([0-9]|[-_/ ]|$)/u.test(normalized)
    || /(^|[-_/ ])(minimax|hailuo)[-_/ ]?h3/u.test(normalized)
    || /(^|[-_/ .])h3([-_/ .]|$)/u.test(normalized)
    || /(^|[-_/ ])(happywan|happyhorse)([-_/ ]|$)/u.test(normalized)
    || /视频|动画去字幕|超分|字字3d|字字世界模型|深度视频|首尾帧|参考生视频/u.test(normalized)
  ) {
    return 'video';
  }

  return 'text';
}

/// 合并「网关声明」与「模型名推断」，得到最终媒体类型。
///
/// 为什么不能直接写 `gateway ?? inferName()`：
/// New API 系网关（子子动画、首领 AI 等）的 `/v1/models` 会给每个模型都带上
/// `supported_endpoint_types`，而绝大多数视频模型只有 `["openai"]`——它只表示
/// 「可走 OpenAI 兼容协议」，并不区分文/图/视频。`mediaTypeFromSupportedEndpoints`
/// 对这种情况会落到末尾的 `Some("text")`，于是网关判定永远不为空，
/// `??` 右侧的名称推断永远不会执行，视频模型就被归进了「文本」。
/// 实测子子动画文档里的 32 个视频系列全部踩这个坑。
///
/// 所以规则是：网关给出 video/image/audio 这类**强判定**时直接采信；
/// 网关只给出 text（弱默认）时，再让模型名推断说话；推断也没有线索才留 text。
///
/// 参数类型放宽成 `string`：Rust 侧把 `mediaType` 当字符串透传，取值未必严格
/// 落在四个枚举里，这里统一收口，非法/未知值一律当作「没有判定」交给按名推断。
function resolveCustomApiModelMediaType(
  modelId: string,
  gatewayMediaType: string | undefined
): CustomApiMediaType {
  if (gatewayMediaType === 'video' || gatewayMediaType === 'image' || gatewayMediaType === 'audio') {
    return gatewayMediaType;
  }
  return inferCustomApiModelMediaType(modelId);
}

function createCustomApiModelFromDiscovery(modelId: string, mediaType: CustomApiMediaType): CustomApiModel {
  const normalizedId = modelId
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._/-]+/g, '-')
    .replace(/^-+|-+$/g, '') || `${mediaType}-model`;
  return {
    id: normalizedId,
    displayName: modelId,
    requestModel: modelId,
    mediaType,
    ...(mediaType === 'video'
      ? {
        // 不要把生成模式写死成 [`text_to_video`,`image_to_video`]：拉取时会存进配置，
        // 之后 buildCustomVideoModels 会优先读它，导致只做参考生视频的模型（grok
        // video、kling omni）多出一个「文生视频」，MiniMax H3 之类则丢掉首尾帧/
        // 全能参考。留空即由内置模板与名称规则决定；用户手动改过后才以用户为准。
        defaultDurationSeconds: 5,
        durationStepSeconds: 1,
      }
      : {}),
  };
}

function normalizeCustomProviderDiscoveryState(input: unknown): CustomProviderDiscoveryState | null {
  if (!input || typeof input !== 'object') {
    return null;
  }
  const record = input as Partial<CustomProviderDiscoveryState>;
  const status = record.status;
  const normalizedStatus: CustomProviderDiscoveryStatus =
    status === 'testing' || status === 'pulling'
      ? 'idle'
      : status === 'success' || status === 'error' || status === 'idle'
        ? status
        : 'idle';
  const models = Array.isArray(record.models)
    ? record.models.filter((model): model is string => typeof model === 'string' && model.trim().length > 0)
    : [];
  const selected = record.selected && typeof record.selected === 'object'
    ? Object.fromEntries(
      Object.entries(record.selected).filter((entry): entry is [string, boolean] =>
        typeof entry[0] === 'string' && typeof entry[1] === 'boolean'
      )
    )
    : {};
  const mediaTypes = record.mediaTypes && typeof record.mediaTypes === 'object'
    ? Object.fromEntries(
      Object.entries(record.mediaTypes).filter((entry): entry is [string, CustomApiMediaType] =>
        typeof entry[0] === 'string' && ['text', 'image', 'video', 'audio'].includes(String(entry[1]))
      )
    ) as Record<string, CustomApiMediaType>
    : {};
  const rawRunningHubStatus = (record as { runningHubStatus?: unknown }).runningHubStatus;
  const runningHubStatus = rawRunningHubStatus && typeof rawRunningHubStatus === 'object'
    ? rawRunningHubStatus as RunningHubAccountStatusSummary
    : null;
  return {
    status: normalizedStatus,
    message: typeof record.message === 'string' && !record.message.endsWith('勾选后可加入。') ? record.message.slice(0, MAX_DISCOVERY_MESSAGE_LENGTH) : '',
    models,
    selected,
    mediaTypes,
    collapsed: typeof record.collapsed === 'boolean' ? record.collapsed : false,
    keyFingerprint: typeof record.keyFingerprint === 'string' ? record.keyFingerprint : undefined,
    runningHubStatus,
  };
}

function truncateDiscoveryMessage(message: string): string {
  const compact = message.replace(/\s+/gu, ' ').trim();
  return compact.length > MAX_DISCOVERY_MESSAGE_LENGTH
    ? `${compact.slice(0, MAX_DISCOVERY_MESSAGE_LENGTH)}...`
    : compact;
}

function loadStoredCustomProviderDiscovery(): Record<string, CustomProviderDiscoveryState> {
  if (typeof window === 'undefined') {
    return {};
  }
  try {
    const raw = window.localStorage.getItem(CUSTOM_PROVIDER_DISCOVERY_STORAGE_KEY);
    if (!raw) {
      return {};
    }
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object') {
      return {};
    }
    return Object.fromEntries(
      Object.entries(parsed as Record<string, unknown>)
        .map(([key, value]) => [key, normalizeCustomProviderDiscoveryState(value)] as const)
        .filter((entry): entry is [string, CustomProviderDiscoveryState] => Boolean(entry[1]))
    );
  } catch {
    return {};
  }
}

function buildModelDiscoveryEndpoints(baseUrl: string): string[] {
  const normalized = baseUrl.trim().replace(/\/+$/u, '');
  if (!normalized) {
    return [];
  }
  return normalized.endsWith('/v1')
    ? [`${normalized}/models`]
    : [`${normalized}/v1/models`, `${normalized}/models`];
}


function findErrorMessageFromUnknown(input: unknown): string | null {
  if (!input || typeof input !== 'object') {
    return null;
  }
  const record = input as Record<string, unknown>;
  if (typeof record.message === 'string' && record.message.trim()) {
    return record.message.trim();
  }
  if (typeof record.error === 'string' && record.error.trim()) {
    return record.error.trim();
  }
  if (record.error && typeof record.error === 'object') {
    const nested = findErrorMessageFromUnknown(record.error);
    if (nested) {
      return nested;
    }
  }
  return null;
}

function formatModelDiscoveryError(endpoint: string, status: number | string, body: string): string {
  const trimmedBody = body.trim();
  if (/^<!doctype html|^<html[\s>]/iu.test(trimmedBody)) {
    return `${endpoint} -> ${status} 返回的是网页，不是模型接口 JSON`;
  }
  try {
    const json = JSON.parse(trimmedBody) as unknown;
    const message = findErrorMessageFromUnknown(json);
    if (message) {
      return `${endpoint} -> ${status} ${message}`;
    }
  } catch {
    // fall through to compact text preview
  }
  const compactBody = trimmedBody.replace(/\s+/gu, ' ');
  return `${endpoint} -> ${status}${compactBody ? ` ${compactBody.slice(0, 240)}` : ''}`;
}

async function discoverCustomModelsInBrowser(baseUrl: string, apiKey: string): Promise<string[]> {
  const infos = await discoverCustomModelsInBrowserWithTypes(baseUrl, apiKey);
  return infos.map((info) => info.id);
}

/// 浏览器版模型发现：保留 `supported_endpoint_types`，供媒体类型判定。
async function discoverCustomModelsInBrowserWithTypes(
  baseUrl: string,
  apiKey: string
): Promise<DiscoveredCustomModel[]> {
  const endpoints = buildModelDiscoveryEndpoints(baseUrl);
  if (endpoints.length === 0) {
    throw new Error('请先填写请求地址');
  }

  const errors: string[] = [];
  for (const endpoint of endpoints) {
    try {
      const proxyEndpoint = `/__provider_proxy?url=${encodeURIComponent(endpoint)}`;
      const response = await fetch(proxyEndpoint, {
        method: 'GET',
        headers: {
          Accept: 'application/json',
          ...(apiKey.trim() ? { Authorization: `Bearer ${apiKey.trim()}` } : {}),
        },
      });
      const text = await response.text();
      if (!response.ok) {
        errors.push(formatModelDiscoveryError(endpoint, response.status, text));
        continue;
      }
      let json: unknown;
      try {
        json = JSON.parse(text) as unknown;
      } catch {
        errors.push(formatModelDiscoveryError(endpoint, '返回异常', text));
        continue;
      }
      const infos: DiscoveredCustomModel[] = [];
      collectModelInfosFromUnknown(json, infos);
      const unique = Array.from(new Map(infos.map((info) => [info.id, info])).values())
        .sort((left, right) => left.id.toLowerCase().localeCompare(right.id.toLowerCase()));
      if (unique.length > 0) {
        return unique;
      }
      errors.push(`${endpoint} -> 未找到模型 id`);
    } catch (error) {
      errors.push(`${endpoint} -> ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  throw new Error(`拉取模型失败：${errors.join('；')}`);
}

/// 从 `/v1/models` 的 `supported_endpoint_types` 推断媒体类型。
/// 与 Rust 端 `media_type_from_supported_endpoints` 保持同一套规则：
/// 视频 > 图片 > 音频 > 文本，因为同一个模型可能同时声明 openai + openai-video。
function mediaTypeFromSupportedEndpoints(endpointTypes: string[] | undefined): string | undefined {
  if (!endpointTypes || endpointTypes.length === 0) {
    return undefined;
  }
  const normalized = endpointTypes
    .map((item) => item.trim().toLowerCase())
    .filter(Boolean);
  const has = (needle: string) => normalized.includes(needle);
  const hasContaining = (needle: string) => normalized.some((item) => item.includes(needle));

  if (has('openai-video') || has('openai-videos') || hasContaining('video')) {
    return 'video';
  }
  if (
    has('openai-image')
    || has('image-generation')
    || has('image-edit')
    || has('image-upscale')
    || hasContaining('image')
  ) {
    return 'image';
  }
  if (has('audio') || has('tts') || has('speech') || hasContaining('audio')) {
    return 'audio';
  }
  return 'text';
}

function collectModelInfosFromUnknown(input: unknown, output: DiscoveredCustomModel[]): void {
  if (typeof input === 'string') {
    if (input.trim()) output.push({ id: input.trim() });
    return;
  }
  if (Array.isArray(input)) {
    input.forEach((item) => collectModelInfosFromUnknown(item, output));
    return;
  }
  if (!input || typeof input !== 'object') {
    return;
  }
  const record = input as Record<string, unknown>;
  const id = typeof record.id === 'string' ? record.id.trim() : '';
  if (id) {
    output.push({
      id,
      mediaType: mediaTypeFromSupportedEndpoints(
        Array.isArray(record.supported_endpoint_types)
          ? record.supported_endpoint_types.filter((item): item is string => typeof item === 'string')
          : undefined,
      ),
    });
    return;
  }
  if (typeof record.name === 'string' && record.name.trim()) {
    output.push({
      id: record.name.trim(),
      mediaType: mediaTypeFromSupportedEndpoints(
        Array.isArray(record.supported_endpoint_types)
          ? record.supported_endpoint_types.filter((item): item is string => typeof item === 'string')
          : undefined,
      ),
    });
    return;
  }
  ['data', 'models', 'result', 'items'].forEach((key) => collectModelInfosFromUnknown(record[key], output));
}

async function testBuiltinProviderConnectionInBrowser(
  providerId: string,
  baseUrl: string,
  apiKey: string
): Promise<string> {
  const trimmedApiKey = apiKey.trim();
  if (!trimmedApiKey) {
    throw new Error('请先填写 API Key');
  }
  if (providerId === 'mart' || providerId === 'huiqu') {
    const normalizedBaseUrl = baseUrl.trim().replace(/\/+$/u, '');
    if (!normalizedBaseUrl) {
      throw new Error('请先填写请求地址');
    }
    const endpoints = [
      `${normalizedBaseUrl.endsWith('/v1') ? normalizedBaseUrl : `${normalizedBaseUrl}/v1`}/balance`,
      `${normalizedBaseUrl.endsWith('/v1') ? normalizedBaseUrl.replace(/\/v1$/u, '') : normalizedBaseUrl}/balance`,
      `${normalizedBaseUrl.endsWith('/v1') ? normalizedBaseUrl : `${normalizedBaseUrl}/v1`}/models`,
    ];
    const errors: string[] = [];
    for (const endpoint of endpoints) {
      const proxyEndpoint = `/__provider_proxy?url=${encodeURIComponent(endpoint)}`;
      try {
        const response = await fetch(proxyEndpoint, {
          method: 'GET',
          headers: {
            Accept: 'application/json',
            Authorization: `Bearer ${trimmedApiKey}`,
          },
        });
        const text = await response.text();
        if (!response.ok) {
          errors.push(formatModelDiscoveryError(endpoint, response.status, text));
          continue;
        }
        let json: unknown;
        try {
          json = JSON.parse(text) as unknown;
        } catch {
          errors.push(`${endpoint} -> 返回不是 JSON`);
          continue;
        }
        if (json && typeof json === 'object' && 'success' in json && (json as { success?: unknown }).success === false) {
          const message = findErrorMessageFromUnknown(json) || 'APIMart 返回失败';
          errors.push(`${endpoint} -> ${message}`);
          continue;
        }
        return '连接测试通过：APIMart Key 可用';
      } catch (error) {
        errors.push(`${endpoint} -> ${error instanceof Error ? error.message : String(error)}`);
      }
    }
    throw new Error(errors.join('；') || 'APIMart 连接测试失败');
  }

  await discoverCustomModelsInBrowser(baseUrl, trimmedApiKey);
  return `连接测试通过：${providerId} Key 可用`;
}

function ensureDefaultCustomProviderModels(provider: CustomApiProvider): CustomApiProvider {
  const interfaceTemplates = {
    ...recommendCustomApiInterfaceTemplates(provider.baseUrl),
    ...(provider.interfaceTemplates ?? {}),
  };
  if ((provider.models ?? []).length > 0) {
    const defaultPlaceholderIds = new Set(['text-model', 'image-model', 'video-model', 'audio-model']);
    return {
      ...provider,
      interfaceTemplates,
      models: (provider.models ?? []).map((model) => (
        defaultPlaceholderIds.has(model.requestModel)
          ? { ...model, requestModel: '', displayName: '' }
          : model
      )),
    };
  }
  return {
    ...provider,
    interfaceTemplates,
    models: DEFAULT_CUSTOM_PROVIDER_MODELS.map((model) => ({ ...model })),
  };
}

function SettingsCheckboxCard({
  title,
  description,
  checked,
  onCheckedChange,
}: SettingsCheckboxCardProps) {
  return (
    <div
      role="button"
      tabIndex={0}
      onClick={() => onCheckedChange(!checked)}
      onKeyDown={(event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          onCheckedChange(!checked);
        }
      }}
      className="w-full rounded-xl border border-white/10 bg-[#101116] p-3 text-left transition-colors hover:border-white/20"
    >
      <div className="flex items-start gap-3">
        <UiCheckbox
          checked={checked}
          onCheckedChange={(nextChecked) => onCheckedChange(nextChecked)}
          onClick={(event) => event.stopPropagation()}
          className="mt-0.5 shrink-0"
        />
        <div>
          <h3 className="text-xs font-medium text-white/85">{title}</h3>
          {description ? <p className="mt-1 text-[11px] text-white/42">{description}</p> : null}
        </div>
      </div>
    </div>
  );
}

function ProviderEnableToggle({
  enabled,
  onChange,
}: {
  enabled: boolean;
  onChange: (enabled: boolean) => void;
}) {
  return (
    <button
      type="button"
      onClick={() => onChange(!enabled)}
      className={`shrink-0 rounded-md border px-2 py-0.5 text-[11px] font-semibold transition-colors ${
        enabled
          ? 'border-accent/45 bg-accent/10 text-accent hover:bg-accent/16'
          : 'border-white/10 bg-white/[0.04] text-white/38 hover:bg-white/[0.08] hover:text-white/70'
      }`}
      title={enabled ? '已启用' : '已停用'}
    >
      {enabled ? '启用' : '停用'}
    </button>
  );
}

function ProviderConnectionTestButton({
  testing,
  onClick,
}: {
  testing: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      disabled={testing}
      onClick={onClick}
      className="shrink-0 rounded-md border border-white/12 bg-white/[0.055] px-2 py-0.5 text-[11px] font-semibold text-white/72 transition-colors hover:bg-white/[0.09] disabled:cursor-not-allowed disabled:opacity-45"
    >
      {testing ? '测试中...' : '测试连接'}
    </button>
  );
}

export function SettingsDialog({
  isOpen,
  onClose,
  initialCategory = 'providers',
  onCheckUpdate,
}: SettingsDialogProps) {
  const { t } = useTranslation();
  const authToken = useAuthStore((state) => state.token);
  const authUser = useAuthStore((state) => state.user);
  const setAuthUser = useAuthStore((state) => state.setUser);
  const logoutAuthUser = useAuthStore((state) => state.logout);
  const {
    isHydrated,
    apiKeys,
    providerEnabled,
    customApiProviders,
    downloadPresetPaths,
    aiWorkflowRules,
    imagePromptPresetOverrides,
    useUploadFilenameAsNodeTitle,
    ignoreAtTagWhenCopyingAndGenerating,
    uiRadiusPreset,
    themeTonePreset,
    accentColor,
    canvasEdgeRoutingMode,
    autoCheckAppUpdateOnLaunch,
    enableUpdateDialog,
    setProviderApiKey,
    setProviderEnabled,
    setCustomApiProviders,
    setDownloadPresetPaths,
    setAiWorkflowRule,
    setImagePromptPresetOverrides,
    setUseUploadFilenameAsNodeTitle,
    setIgnoreAtTagWhenCopyingAndGenerating,
    setUiRadiusPreset,
    setThemeTonePreset,
    setAccentColor,
    setCanvasEdgeRoutingMode,
    setAutoCheckAppUpdateOnLaunch,
    setEnableUpdateDialog,
  } = useSettingsStore();

  const [activeCategory, setActiveCategory] = useState<SettingsCategory>(
    resolveInitialSettingsCategory(initialCategory)
  );
  const [appVersion, setAppVersion] = useState<string>('');
  const [localApiKeys, setLocalApiKeys] = useState<Record<string, string>>(apiKeys);
  const [apiKeyTab, setApiKeyTab] = useState<'huayi' | 'official' | 'custom'>('huayi');
  const [localProviderEnabled, setLocalProviderEnabled] = useState<Record<string, boolean>>(providerEnabled);
  const [localCustomProviders, setLocalCustomProviders] = useState<CustomApiProvider[]>(customApiProviders);
  const [localDownloadPathInput, setLocalDownloadPathInput] = useState('');
  const [localDownloadPresetPaths, setLocalDownloadPresetPaths] = useState(downloadPresetPaths);
  const [localStoryboardPromptRule, setLocalStoryboardPromptRule] = useState(
    aiWorkflowRules.storyboardPrompt?.trim()
      ? aiWorkflowRules.storyboardPrompt
      : DEFAULT_STORYBOARD_PROMPT_RULE
  );
  const [localVideoPromptRule, setLocalVideoPromptRule] = useState(
    aiWorkflowRules.videoPrompt?.trim()
      ? aiWorkflowRules.videoPrompt
      : DEFAULT_VIDEO_PROMPT_RULE
  );
  const [localImagePromptPresetOverrides, setLocalImagePromptPresetOverrides] =
    useState<ImagePromptPresetOverrides>(imagePromptPresetOverrides);
  const [localUseUploadFilenameAsNodeTitle, setLocalUseUploadFilenameAsNodeTitle] = useState(
    useUploadFilenameAsNodeTitle
  );
  const [localIgnoreAtTagWhenCopyingAndGenerating, setLocalIgnoreAtTagWhenCopyingAndGenerating] =
    useState(ignoreAtTagWhenCopyingAndGenerating);
  const [localUiRadiusPreset, setLocalUiRadiusPreset] = useState(uiRadiusPreset);
  const [localThemeTonePreset, setLocalThemeTonePreset] = useState(themeTonePreset);
  const [localAccentColor, setLocalAccentColor] = useState(accentColor);
  const [localCanvasEdgeRoutingMode, setLocalCanvasEdgeRoutingMode] = useState(canvasEdgeRoutingMode);
  const [localAutoCheckAppUpdateOnLaunch, setLocalAutoCheckAppUpdateOnLaunch] = useState(
    autoCheckAppUpdateOnLaunch
  );
  const [localEnableUpdateDialog, setLocalEnableUpdateDialog] = useState(enableUpdateDialog);
  const [checkUpdateStatus, setCheckUpdateStatus] = useState<'' | 'checking' | 'has-update' | 'up-to-date' | 'failed'>('');
  const [revealedApiKeys, setRevealedApiKeys] = useState<Record<string, boolean>>({});
  const [customProviderDiscovery, setCustomProviderDiscovery] =
    useState<Record<string, CustomProviderDiscoveryState>>(() => loadStoredCustomProviderDiscovery());
  const [saveFeedback, setSaveFeedback] = useState('');
  // 内置华艺 API 的模型面板默认收起，跟第三方供应商的「展开 / 收起」保持同一套交互。
  const [huayiModelsExpanded, setHuayiModelsExpanded] = useState(false);
  // 刷新结果单独存：saveFeedback 会在 2.2 秒后自动清空，看不清这次同步改了什么。
  const [huayiRefreshFeedback, setHuayiRefreshFeedback] = useState('');
  const [keyDraft, setKeyDraft] = useState<string | null>(null);
  const [keyError, setKeyError] = useState('');
  const [checkingKey, setCheckingKey] = useState(false);
  const keyRevision = useRef(0);
  useEffect(() => {
    setKeyDraft(null);
    setKeyError('');
    setCheckingKey(false);
    return () => { keyRevision.current++; };
  }, [isOpen, authToken, authUser?.id]);
  const [huayiRefreshing, setHuayiRefreshing] = useState(false);
  const [accountNickname, setAccountNickname] = useState(authUser?.nickname ?? '');
  const [accountCurrentPassword, setAccountCurrentPassword] = useState('');
  const [accountNewPassword, setAccountNewPassword] = useState('');
  const [accountConfirmPassword, setAccountConfirmPassword] = useState('');
  const [accountFeedback, setAccountFeedback] = useState('');
  const [accountError, setAccountError] = useState('');
  const [accountSaving, setAccountSaving] = useState<'profile' | 'password' | 'recovery' | 'logout' | ''>('');
  const [collapsedPresetGroups, setCollapsedPresetGroups] = useState<Record<string, boolean>>({});
  const [collapsedPresetItems, setCollapsedPresetItems] = useState<Record<string, boolean>>({});
  const [collapsedWorkflowRules, setCollapsedWorkflowRules] = useState<Record<string, boolean>>({
    storyboardPrompt: false,
    videoPrompt: false,
  });
  const inlineProviderSave = useRef<CustomApiProvider[] | null>(null);
  const [dreaminaStatus, setDreaminaStatus] = useState<DreaminaCliStatus | null>(null);
  const [dreaminaBusy, setDreaminaBusy] = useState<'' | 'status' | 'install' | 'login' | 'logout'>('');
  const [dreaminaMessage, setDreaminaMessage] = useState('');
  const [dreaminaLoginMaterial, setDreaminaLoginMaterial] = useState<{
    verificationUri?: string | null;
    userCode?: string | null;
    deviceCode?: string | null;
  } | null>(null);
  const [libtvStatus, setLibtvStatus] = useState<LibtvCliStatus | null>(null);
  const [libtvBusy, setLibtvBusy] = useState<'' | 'status' | 'login'>('');
  const [libtvMessage, setLibtvMessage] = useState('');
  const { shouldRender, isVisible } = useDialogTransition(isOpen, UI_DIALOG_TRANSITION_MS);

  useEffect(() => {
    let mounted = true;
    const loadAppVersion = async () => {
      try {
        const version = isTauri() ? await (await import('@tauri-apps/api/app')).getVersion() : 'Web Preview';
        if (mounted) {
          setAppVersion(version);
        }
      } catch {
        if (mounted) {
          setAppVersion('');
        }
      }
    };
    void loadAppVersion();
    return () => {
      mounted = false;
    };
  }, []);

  useEffect(() => {
    // An inline model toggle must not reset other unsaved settings.
    const inlineSave = inlineProviderSave.current;
    inlineProviderSave.current = null;
    if (inlineSave === customApiProviders) return;
    if (!isOpen || !isHydrated) {
      return;
    }
    setLocalApiKeys(apiKeys);
    setLocalProviderEnabled(providerEnabled);
    setLocalCustomProviders(customApiProviders.map(ensureDefaultCustomProviderModels));
    setLocalDownloadPresetPaths(downloadPresetPaths);
    setLocalStoryboardPromptRule(
      aiWorkflowRules.storyboardPrompt?.trim()
        ? aiWorkflowRules.storyboardPrompt
        : DEFAULT_STORYBOARD_PROMPT_RULE
    );
    setLocalVideoPromptRule(
      aiWorkflowRules.videoPrompt?.trim()
        ? aiWorkflowRules.videoPrompt
        : DEFAULT_VIDEO_PROMPT_RULE
    );
    setLocalImagePromptPresetOverrides(
      resolveActiveImagePromptPresetOverrides(imagePromptPresetOverrides)
    );
    setLocalUseUploadFilenameAsNodeTitle(useUploadFilenameAsNodeTitle);
    setLocalIgnoreAtTagWhenCopyingAndGenerating(ignoreAtTagWhenCopyingAndGenerating);
    setLocalUiRadiusPreset(uiRadiusPreset);
    setLocalThemeTonePreset(themeTonePreset);
    setLocalAccentColor(accentColor);
    setLocalCanvasEdgeRoutingMode(canvasEdgeRoutingMode);
    setLocalAutoCheckAppUpdateOnLaunch(autoCheckAppUpdateOnLaunch);
    setLocalEnableUpdateDialog(enableUpdateDialog);
    setCheckUpdateStatus('');
    setRevealedApiKeys({});
    setSaveFeedback('');
    setAccountNickname(authUser?.nickname ?? '');
    setAccountCurrentPassword('');
    setAccountNewPassword('');
    setAccountConfirmPassword('');
    setAccountFeedback('');
    setAccountError('');
    setAccountSaving('');
    setCollapsedWorkflowRules({
      storyboardPrompt: false,
      videoPrompt: false,
    });
    setCollapsedPresetGroups({});
    setCollapsedPresetItems({});
    setLocalDownloadPathInput('');
    setDreaminaMessage('');
    setDreaminaLoginMaterial(null);
  }, [
    isOpen,
    isHydrated,
    apiKeys,
    providerEnabled,
    customApiProviders,
    downloadPresetPaths,
    aiWorkflowRules,
    imagePromptPresetOverrides,
    useUploadFilenameAsNodeTitle,
    ignoreAtTagWhenCopyingAndGenerating,
    uiRadiusPreset,
    themeTonePreset,
    accentColor,
    canvasEdgeRoutingMode,
    autoCheckAppUpdateOnLaunch,
    enableUpdateDialog,
    authUser?.nickname,
  ]);

  useEffect(() => {
    if (!isOpen) {
      return;
    }
    setActiveCategory(resolveInitialSettingsCategory(initialCategory));
  }, [initialCategory, isOpen]);

  useEffect(() => {
    if (!saveFeedback) {
      return;
    }
    const timer = window.setTimeout(() => setSaveFeedback(''), 2200);
    return () => window.clearTimeout(timer);
  }, [saveFeedback]);

  const refreshDreaminaStatus = useCallback(async () => {
    if (!isTauri()) {
      setDreaminaStatus({
        installed: false,
        commandPath: null,
        loggedIn: false,
        userId: null,
        totalCredit: null,
        version: null,
        message: 'Web 预览不支持即梦 CLI，请使用桌面版。',
        raw: null,
      });
      return;
    }
    setDreaminaBusy('status');
    try {
      const status = await getDreaminaCliStatus();
      setDreaminaStatus(status);
      setDreaminaMessage(status.message);
    } catch (error) {
      setDreaminaMessage(error instanceof Error ? error.message : String(error));
    } finally {
      setDreaminaBusy('');
    }
  }, []);

  const refreshLibtvStatus = useCallback(async () => {
    if (!isTauri()) {
      setLibtvStatus({
        installed: false,
        commandPath: null,
        version: null,
        loggedIn: false,
        nickname: null,
        accountName: null,
        projectUuid: null,
        message: 'Web 预览不支持 LibTV CLI，请使用桌面版。',
      });
      return;
    }
    setLibtvBusy('status');
    try {
      const status = await getLibtvCliStatus();
      setLibtvStatus(status);
      setLibtvMessage(status.message);
      // 仅首次检测到登录时自动启用，保留用户手动关闭的选择。
      if (status.loggedIn && useSettingsStore.getState().providerEnabled.libtv === undefined) {
        setLocalProviderEnabled((previous) => ({ ...previous, libtv: true }));
        setProviderEnabled('libtv', true);
      }
    } catch (error) {
      setLibtvMessage(error instanceof Error ? error.message : String(error));
    } finally {
      setLibtvBusy('');
    }
  }, [setProviderEnabled]);

  useEffect(() => {
    if (!isOpen || activeCategory !== 'cli') {
      return;
    }
    void refreshDreaminaStatus();
    void refreshLibtvStatus();
  }, [activeCategory, isOpen, refreshDreaminaStatus, refreshLibtvStatus]);

  const handleLibtvLogin = useCallback(async () => {
    setLibtvBusy('login');
    try {
      const result = await openLibtvCliLogin();
      setLibtvMessage(result.message);
      // 授权在浏览器里完成，这里延迟刷新一次状态，用户不必手动点刷新。
      window.setTimeout(() => {
        void refreshLibtvStatus();
      }, 2000);
    } catch (error) {
      setLibtvMessage(error instanceof Error ? error.message : String(error));
    } finally {
      setLibtvBusy('');
    }
  }, [refreshLibtvStatus]);

  useEffect(() => {
    if (!isOpen) {
      return;
    }

    setCustomProviderDiscovery((previous) => {
      let changed = false;
      const next = { ...previous };
      const expectedFingerprints: Record<string, string> = {
        [getBuiltinProviderDiscoveryKey('mart')]: createApiKeyFingerprint(localApiKeys.mart ?? ''),
        [getBuiltinProviderDiscoveryKey('ark')]: createApiKeyFingerprint(localApiKeys.ark ?? ''),
        [getBuiltinProviderDiscoveryKey('deepseek')]: createApiKeyFingerprint(localApiKeys.deepseek ?? ''),
        [getBuiltinProviderDiscoveryKey('runninghub')]: getRunningHubKeyFingerprint(
          localApiKeys.runninghub ?? '',
          localApiKeys['runninghub-model'] ?? ''
        ),
      };

      Object.entries(expectedFingerprints).forEach(([providerKey, fingerprint]) => {
        const current = next[providerKey];
        if (!current || current.status !== 'success') {
          return;
        }
        if (!fingerprint || current.keyFingerprint !== fingerprint) {
          next[providerKey] = {
            ...current,
            status: 'idle',
            message: '',
            keyFingerprint: undefined,
          };
          changed = true;
        }
      });

      return changed ? next : previous;
    });
  }, [isOpen, localApiKeys]);

  useEffect(() => {
    try {
      window.localStorage.setItem(
        CUSTOM_PROVIDER_DISCOVERY_STORAGE_KEY,
        JSON.stringify(customProviderDiscovery)
      );
    } catch {
      // ignore storage write failures
    }
  }, [customProviderDiscovery]);

  useEffect(() => {
    if (!isOpen) {
      return;
    }

    const restoredEntries: Record<string, boolean> = {};
    BUILTIN_PROVIDER_IDS.forEach((providerId) => {
      if (hasProviderModelSelection(providerId, localProviderEnabled)) {
        return;
      }

      const discovery = customProviderDiscovery[getBuiltinProviderDiscoveryKey(providerId)];
      if (!discovery || discovery.models.length === 0) {
        return;
      }

      discovery.models.forEach((modelId) => {
        restoredEntries[buildProviderModelEnabledKey(providerId, modelId)] =
          discovery.selected[modelId] === true;
      });
    });

    const entries = Object.entries(restoredEntries);
    if (entries.length === 0) {
      return;
    }

    setLocalProviderEnabled((previous) => ({
      ...previous,
      ...restoredEntries,
    }));
    entries.forEach(([key, enabled]) => {
      setProviderEnabled(key, enabled);
    });
  }, [customProviderDiscovery, isOpen, localProviderEnabled, setProviderEnabled]);

  useEffect(() => {
    if (!isOpen) {
      return;
    }

    setCustomProviderDiscovery((previous) => {
      let changed = false;
      const next = { ...previous };

      localCustomProviders.forEach((provider, index) => {
        const providerKey = getCustomProviderDiscoveryKey(provider, index);
        const current = next[providerKey] ?? EMPTY_CUSTOM_PROVIDER_DISCOVERY_STATE;
        if (current.models.length > 0) {
          return;
        }

        const savedModels = (provider.models ?? [])
          .map((model) => ({
            modelId: model.requestModel.trim(),
            mediaType: model.mediaType,
          }))
          .filter((model) => model.modelId);

        if (savedModels.length === 0) {
          return;
        }

        const models = savedModels.map((model) => model.modelId);
        next[providerKey] = {
          ...current,
          status: current.status === 'testing' || current.status === 'pulling' ? 'idle' : current.status,
          message: current.message || `已加载 ${models.length} 个已保存模型。`,
          models,
          selected: Object.fromEntries(models.map((modelId) => [modelId, true])),
          mediaTypes: Object.fromEntries(
            savedModels.map((model) => [model.modelId, model.mediaType])
          ) as Record<string, CustomApiMediaType>,
        };
        changed = true;
      });

      return changed ? next : previous;
    });
  }, [isOpen, localCustomProviders]);

  const applyBuiltinProviderModelSelections = useCallback((providerEnabledState: Record<string, boolean>) => {
    const nextProviderEnabled = { ...providerEnabledState };

    BUILTIN_PROVIDER_IDS.forEach((providerId) => {
      const providerKey = getBuiltinProviderDiscoveryKey(providerId);
      const discovery = customProviderDiscovery[providerKey];
      if (!discovery || discovery.models.length === 0) {
        return;
      }

      discovery.models.forEach((modelId) => {
        const trimmedModelId = modelId.trim();
        if (!trimmedModelId) {
          return;
        }
        nextProviderEnabled[buildProviderModelEnabledKey(providerId, trimmedModelId)] =
          discovery.selected[modelId] === true;
      });
    });

    return nextProviderEnabled;
  }, [customProviderDiscovery]);

  const handleSave = useCallback(async (closeAfterSave = true) => {
    if (checkingKey) return;
    if (keyDraft !== null && activeCategory === 'providers' && apiKeyTab === 'huayi') {
      if (!authToken || !authUser) return setKeyError(t('settings.huayiLoginRequired'));
      const key = keyDraft.trim();
      const revision = ++keyRevision.current;
      setCheckingKey(true);
      setKeyError('');
      try {
        if (key) {
          if (!/^sk-[\w-]+$/.test(key)) return setKeyError(t('settings.huayiKeyInvalid'));
          await checkModelKey(key);
        }
        if (revision !== keyRevision.current || useAuthStore.getState().token !== authToken) return;
        const current = useSettingsStore.getState().customApiProviders;
        setCustomApiProviders(current.map(item => item.id === 'custom-huayi'
          ? { ...item, apiKey: key }
          : item));
        setKeyDraft(null);
        setHuayiRefreshFeedback('');
        setSaveFeedback(t(key ? 'settings.huayiKeySaved' : 'settings.huayiKeyCleared'));
      } catch {
        if (revision === keyRevision.current) setKeyError(t('settings.huayiKeyInvalid'));
      } finally {
        if (revision === keyRevision.current) setCheckingKey(false);
      }
      return;
    }
    const syncedProviderEnabled = applyBuiltinProviderModelSelections(localProviderEnabled);
    setProviderApiKey('mart', localApiKeys['mart'] ?? localApiKeys['huiqu'] ?? '');
    setProviderApiKey('runninghub', localApiKeys['runninghub'] ?? '');
    setProviderApiKey('runninghub-model', localApiKeys['runninghub-model'] ?? '');
    setProviderApiKey('ark', localApiKeys['ark'] ?? '');
    setProviderApiKey('deepseek', localApiKeys['deepseek'] ?? '');
    setProviderApiKey('agnes', localApiKeys['agnes'] ?? '');
    setProviderApiKey('dreamina', '');
    Object.entries(syncedProviderEnabled).forEach(([providerId, enabled]) => {
      setProviderEnabled(providerId, enabled);
    });
    setCustomApiProviders(localCustomProviders.map(ensureDefaultCustomProviderModels));
    setDownloadPresetPaths(localDownloadPresetPaths);
    setAiWorkflowRule('storyboardPrompt', localStoryboardPromptRule);
    setAiWorkflowRule('videoPrompt', localVideoPromptRule);
    setImagePromptPresetOverrides(localImagePromptPresetOverrides);
    setUseUploadFilenameAsNodeTitle(localUseUploadFilenameAsNodeTitle);
    setIgnoreAtTagWhenCopyingAndGenerating(localIgnoreAtTagWhenCopyingAndGenerating);
    setUiRadiusPreset(localUiRadiusPreset);
    setThemeTonePreset(localThemeTonePreset);
    setAccentColor(localAccentColor);
    setCanvasEdgeRoutingMode(localCanvasEdgeRoutingMode);
    setAutoCheckAppUpdateOnLaunch(localAutoCheckAppUpdateOnLaunch);
    setEnableUpdateDialog(localEnableUpdateDialog);
    if (closeAfterSave) {
      onClose();
    } else {
      setSaveFeedback('已保存，模型选择已更新');
    }
  }, [
    authToken, authUser, checkingKey, keyDraft, activeCategory, apiKeyTab, t,
    localApiKeys,
    localProviderEnabled,
    localCustomProviders,
    applyBuiltinProviderModelSelections,
    localDownloadPresetPaths,
    localStoryboardPromptRule,
    localVideoPromptRule,
    localImagePromptPresetOverrides,
    localUseUploadFilenameAsNodeTitle,
    localIgnoreAtTagWhenCopyingAndGenerating,
    localUiRadiusPreset,
    localThemeTonePreset,
    localAccentColor,
    localCanvasEdgeRoutingMode,
    localAutoCheckAppUpdateOnLaunch,
    localEnableUpdateDialog,
    setProviderApiKey,
    setProviderEnabled,
    setCustomApiProviders,
    setDownloadPresetPaths,
    setAiWorkflowRule,
    setImagePromptPresetOverrides,
    setUseUploadFilenameAsNodeTitle,
    setIgnoreAtTagWhenCopyingAndGenerating,
    setUiRadiusPreset,
    setThemeTonePreset,
    setAccentColor,
    setCanvasEdgeRoutingMode,
    setAutoCheckAppUpdateOnLaunch,
    setEnableUpdateDialog,
    onClose,
  ]);

  const handleCheckUpdate = useCallback(async () => {
    if (!onCheckUpdate) {
      return;
    }
    setCheckUpdateStatus('checking');
    const status = await onCheckUpdate();
    setCheckUpdateStatus(status);
  }, [onCheckUpdate]);

  const handlePickDownloadPath = useCallback(async () => {
    try {
      if (!isTauri()) {
        setLocalDownloadPathInput((value) => value || '浏览器预览版请手动输入路径');
        return;
      }
      const { open } = await import('@tauri-apps/plugin-dialog');
      const selected = await open({
        directory: true,
        multiple: false,
      });
      if (!selected || Array.isArray(selected)) {
        return;
      }
      setLocalDownloadPresetPaths((previous) => {
        if (previous.includes(selected)) {
          return previous;
        }
        return [...previous, selected].slice(0, 8);
      });
    } catch (error) {
      console.error('Failed to pick download path', error);
    }
  }, []);

  const handleAddDownloadPathFromInput = useCallback(() => {
    const next = localDownloadPathInput.trim();
    if (!next) {
      return;
    }
    setLocalDownloadPresetPaths((previous) => {
      if (previous.includes(next)) {
        return previous;
      }
      return [...previous, next].slice(0, 8);
    });
    setLocalDownloadPathInput('');
  }, [localDownloadPathInput]);

  const updateCustomProvider = useCallback((
    index: number,
    patch: Partial<CustomApiProvider>
  ) => {
    setLocalCustomProviders((previous) =>
      previous.map((item, itemIndex) => itemIndex === index ? { ...item, ...patch } : item)
    );
  }, []);

  /**
   * 内置华艺 API：勾选 / 取消某个模型。
   * 只改「是否在画布、漫剧工作台里可选」，不会从清单里删掉 —— 刷新模型后仍按
   * requestModel 匹配回用户的选择（见 huayiProvider.syncHuayiProvider）。
   */
  const toggleHuayiModel = useCallback((
    mediaType: CustomApiMediaType,
    requestModel: string,
    enabled: boolean
  ) => {
    setLocalCustomProviders((previous) => {
      const nextProviders = previous.map((provider) => {
        if (provider.id !== 'custom-huayi') return provider;
        return {
          ...provider,
          models: (provider.models ?? []).map((model) => (
            model.mediaType === mediaType && model.requestModel === requestModel
              ? { ...model, enabled }
              : model
          )),
        };
      });
      setCustomApiProviders(nextProviders.map(ensureDefaultCustomProviderModels));
      return nextProviders;
    });
  }, [setCustomApiProviders]);

  /** 同一媒体类型下批量勾选 / 取消勾选。 */
  const toggleHuayiModels = useCallback((mediaType: CustomApiMediaType, enabled: boolean) => {
    setLocalCustomProviders((previous) => {
      const nextProviders = previous.map((provider) => {
        if (provider.id !== 'custom-huayi') return provider;
        return {
          ...provider,
          models: (provider.models ?? []).map((model) => (
            model.mediaType === mediaType ? { ...model, enabled } : model
          )),
        };
      });
      setCustomApiProviders(nextProviders.map(ensureDefaultCustomProviderModels));
      return nextProviders;
    });
  }, [setCustomApiProviders]);

  const updateCustomProviderInterfaceTemplate = useCallback((
    index: number,
    mediaType: 'text' | 'video',
    template: CustomApiInterfaceTemplateId
  ) => {
    setLocalCustomProviders((previous) => {
      const nextProviders = previous.map((provider, itemIndex) => itemIndex === index
        ? {
          ...provider,
          interfaceTemplates: {
            ...recommendCustomApiInterfaceTemplates(provider.baseUrl),
            ...(provider.interfaceTemplates ?? {}),
            [mediaType]: template,
          },
        }
        : provider);
      setCustomApiProviders(nextProviders.map(ensureDefaultCustomProviderModels));
      return nextProviders;
    });
  }, [setCustomApiProviders]);

  const updateCustomProviderEndpointPath = useCallback((
    index: number,
    mediaType: 'text' | 'video',
    endpointPath: string
  ) => {
    setLocalCustomProviders((previous) => {
      const nextProviders = previous.map((provider, itemIndex) => itemIndex === index
        ? {
          ...provider,
          endpointPaths: {
            ...(provider.endpointPaths ?? {}),
            [mediaType]: endpointPath,
          },
        }
        : provider);
      setCustomApiProviders(nextProviders.map(ensureDefaultCustomProviderModels));
      return nextProviders;
    });
  }, [setCustomApiProviders]);

  const applyRecommendedCustomProviderTemplates = useCallback((index: number) => {
    setLocalCustomProviders((previous) =>
      previous.map((provider, itemIndex) => itemIndex === index
        ? {
          ...provider,
          interfaceTemplates: {
            ...recommendCustomApiInterfaceTemplates(provider.baseUrl),
            ...(provider.interfaceTemplates ?? {}),
          },
        }
        : provider)
    );
  }, []);

  const updateCustomProviderDiscovery = useCallback((
    key: string,
    patch: Partial<CustomProviderDiscoveryState>
  ) => {
    setCustomProviderDiscovery((previous) => ({
      ...previous,
      [key]: {
        ...(previous[key] ?? EMPTY_CUSTOM_PROVIDER_DISCOVERY_STATE),
        ...patch,
        ...(typeof patch.message === 'string' ? { message: truncateDiscoveryMessage(patch.message) } : {}),
      },
    }));
  }, []);

  const requestCustomProviderModels = useCallback(async (
    provider: CustomApiProvider,
    providerIndex: number,
    mode: 'test' | 'pull'
  ) => {
    const key = getCustomProviderDiscoveryKey(provider, providerIndex);
    const baseUrl = provider.baseUrl.trim();
    const apiKey = provider.apiKey.trim();
    if (!baseUrl) {
      updateCustomProviderDiscovery(key, {
        status: 'error',
        message: '请先填写请求地址',
      });
      return;
    }

    updateCustomProvider(providerIndex, {
      baseUrl: baseUrl.replace(/\/+$/u, ''),
      interfaceTemplates: {
        ...recommendCustomApiInterfaceTemplates(baseUrl),
        ...(provider.interfaceTemplates ?? {}),
      },
    });
    updateCustomProviderDiscovery(key, {
      status: mode === 'test' ? 'testing' : 'pulling',
      message: mode === 'test' ? '正在测试连接...' : '正在拉取模型列表...',
    });

    try {
      const discovered = isTauri()
        ? await discoverCustomModelsWithTypes(baseUrl, apiKey)
        : await discoverCustomModelsInBrowserWithTypes(baseUrl, apiKey);
      const models = discovered.map((model) => model.id);
      // 网关的 `supported_endpoint_types` 只有在明确给出 video/image/audio 时才采信；
      // 它只回 `["openai"]` 时会被判成 text，这时要靠模型名推断纠正。
      const mediaTypes = Object.fromEntries(
        discovered.map((model) => [
          model.id,
          resolveCustomApiModelMediaType(model.id, model.mediaType),
        ])
      ) as Record<string, CustomApiMediaType>;
      updateCustomProviderDiscovery(key, {
        status: 'success',
        message: mode === 'test'
          ? `连接成功，发现 ${models.length} 个模型。`
          : t('settings.modelsPulled', { count: models.length }),
        models,
        selected: {},
        mediaTypes,
        collapsed: mode === 'test' || models.length === 0,
      });
    } catch (error) {
      updateCustomProviderDiscovery(key, {
        status: 'error',
        message: error instanceof Error ? error.message : String(error),
      });
    }
  }, [t, updateCustomProvider, updateCustomProviderDiscovery]);

  const requestBuiltinProviderModels = useCallback(async (
    providerId: string,
    baseUrl: string,
    apiKey: string,
    mode: 'test' | 'pull'
  ) => {
    const key = getBuiltinProviderDiscoveryKey(providerId);
    const trimmedBaseUrl = baseUrl.trim().replace(/\/+$/u, '');
    const trimmedApiKey = apiKey.trim();
    const keyFingerprint = createApiKeyFingerprint(trimmedApiKey);
    const catalogModels = BUILTIN_PROVIDER_MODEL_CATALOGS[providerId];
    if (!catalogModels && BUILTIN_PROVIDERS_WITHOUT_MODEL_DISCOVERY.has(providerId)) {
      updateCustomProviderDiscovery(key, {
        status: 'error',
        message: '这个供应商不支持自动拉取，需要加内置模型目录。',
        models: [],
        selected: {},
        mediaTypes: {},
        collapsed: false,
      });
      return;
    }
    updateCustomProviderDiscovery(key, {
      status: mode === 'test' ? 'testing' : 'pulling',
      message: mode === 'test' ? '正在测试连接...' : '正在拉取模型列表...',
      keyFingerprint: mode === 'test' ? keyFingerprint : undefined,
    });

    try {
      if (mode === 'test') {
        if (!trimmedApiKey) {
          throw new Error('请先填写 API Key');
        }
        const message = isTauri()
          ? await testBuiltinProviderConnection(providerId, trimmedBaseUrl, trimmedApiKey)
          : await testBuiltinProviderConnectionInBrowser(providerId, trimmedBaseUrl, trimmedApiKey);
        updateCustomProviderDiscovery(key, {
          status: 'success',
          message,
          models: [],
          selected: {},
          mediaTypes: {},
          collapsed: true,
          keyFingerprint,
        });
        return;
      }

      const discovered = catalogModels ?? (isTauri()
        ? await discoverCustomModelsWithTypes(trimmedBaseUrl, trimmedApiKey)
        : await discoverCustomModelsInBrowserWithTypes(trimmedBaseUrl, trimmedApiKey));
      const models = discovered.map((model) => model.id);
      const previousSelected =
        (customProviderDiscovery[key] ?? EMPTY_CUSTOM_PROVIDER_DISCOVERY_STATE).selected;
      const hasSavedSelection = hasProviderModelSelection(providerId, localProviderEnabled);
      const selected = Object.fromEntries(models.map((modelId) => [
        modelId,
        previousSelected[modelId] === true
          || (!Object.prototype.hasOwnProperty.call(previousSelected, modelId)
            && (!hasSavedSelection || localProviderEnabled[buildProviderModelEnabledKey(providerId, modelId)] === true)),
      ]));
      const mediaTypes = Object.fromEntries(discovered.map((model) => [
        model.id, resolveCustomApiModelMediaType(model.id, model.mediaType),
      ])) as Record<string, CustomApiMediaType>;
      updateCustomProviderDiscovery(key, {
        status: 'success',
        message: `已拉取 ${models.length} 个模型。`,
        models,
        selected,
        mediaTypes,
        collapsed: true,
        keyFingerprint: undefined,
      });
    } catch (error) {
      updateCustomProviderDiscovery(key, {
        status: 'error',
        message: error instanceof Error ? error.message : String(error),
      });
    }
  }, [customProviderDiscovery, localProviderEnabled, updateCustomProviderDiscovery]);

  const toggleDiscoveredCustomModel = (index: number, modelId: string, checked: boolean) => {
    const provider = localCustomProviders[index];
    const id = modelId.trim();
    if (!provider || !id) return;
    const key = getCustomProviderDiscoveryKey(provider, index);
    const discovery = customProviderDiscovery[key];
    const models = (provider.models ?? []).filter((model) => model.requestModel.trim());
    const matches = (model: CustomApiModel) => model.requestModel.trim() === id;
    // Keep saved parameters when disabling a model or refreshing a partial catalog.
    if (!models.some(matches) && checked) {
      models.push(createCustomApiModelFromDiscovery(id, resolveCustomApiModelMediaType(id, discovery?.mediaTypes[modelId])));
    }
    const updated = {
      ...provider,
      models: models.map((model) => matches(model) ? { ...model, enabled: checked } : model),
    };
    setLocalCustomProviders(localCustomProviders.map((item, i) => i === index ? updated : item));
    const saved = useSettingsStore.getState().customApiProviders;
    const next = saved.some((item) => item.id === provider.id)
      ? saved.map((item) => item.id === provider.id ? updated : item)
      : [...saved, updated];
    setCustomApiProviders(next.map(ensureDefaultCustomProviderModels));
    inlineProviderSave.current = useSettingsStore.getState().customApiProviders;
    if (discovery?.status !== 'testing' && discovery?.status !== 'pulling') {
      updateCustomProviderDiscovery(key, { status: 'success', message: t('settings.modelSelectionSaved') });
    }
  };

  const toggleCustomProviderDiscoveryCollapsed = useCallback((providerKey: string) => {
    setCustomProviderDiscovery((previous) => {
      const current = previous[providerKey] ?? EMPTY_CUSTOM_PROVIDER_DISCOVERY_STATE;
      return {
        ...previous,
        [providerKey]: {
          ...current,
          collapsed: !current.collapsed,
        },
      };
    });
  }, []);

  const renderProviderDiscoveryPanel = ({
    providerKey,
    providerIndex,
    discovery,
    onPull,
  }: {
    providerKey: string;
    providerIndex: number;
    discovery: CustomProviderDiscoveryState;
    onPull: () => void;
  }) => {
    const isDiscovering = discovery.status === 'pulling';
    const customProvider = localCustomProviders[providerIndex];
    const expanded = discovery.models.length > 0 && !discovery.collapsed;
    const enabledModels = new Set((customProvider.models ?? [])
      .filter((model) => model.enabled !== false)
      .map((model) => model.requestModel.trim()));
    const providerTemplates = {
      ...recommendCustomApiInterfaceTemplates(customProvider?.baseUrl ?? ''),
      ...(customProvider?.interfaceTemplates ?? {}),
    };
    const messageClassName = discovery.status === 'error'
      ? 'text-red-300/85'
      : discovery.status === 'success'
        ? 'text-emerald-300/85'
        : 'text-white/50';
    return (
      <div className="mt-3">
        <div className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-2 max-[760px]:grid-cols-1">
          <div className={`min-h-7 min-w-0 px-1 py-1 text-[11px] font-medium ${discovery.message ? messageClassName : 'text-white/35'}`}>
            {discovery.message || ''}
          </div>
          <div className="flex max-w-full flex-wrap items-center justify-end gap-2 max-[760px]:justify-start">
            <button
              type="button"
              disabled={discovery.models.length === 0}
              aria-expanded={expanded}
              onClick={() => toggleCustomProviderDiscoveryCollapsed(providerKey)}
              className="inline-flex items-center gap-1 rounded-md border border-white/12 bg-white/[0.055] px-2 py-1 text-[11px] font-semibold text-white/72 hover:bg-white/[0.09] disabled:cursor-not-allowed disabled:opacity-35"
            >
              {expanded ? t('settings.collapseModels') : t('settings.expandModels')}
            </button>
            <button
              type="button"
              disabled={isDiscovering || discovery.status === 'testing'}
              onClick={onPull}
              className="inline-flex items-center gap-1 rounded-md border border-accent/45 bg-accent/12 px-2 py-1 text-[11px] font-semibold text-accent hover:bg-accent/18 disabled:cursor-not-allowed disabled:opacity-45"
            >
              {isDiscovering ? t('settings.pullingModels') : t('settings.pullModels')}
            </button>
          </div>
        </div>

        {expanded ? (
          <div className="mt-3 rounded-xl border border-white/10 bg-[#0f1015] p-2">
            {customProvider && typeof providerIndex === 'number' ? (
              <>
                <div className="mb-2 grid grid-cols-1 gap-2 pr-1 md:grid-cols-4">
                  <label className="text-[10px] font-semibold text-white/45">
                    文本接口类型
                    <select
                      value={providerTemplates.text}
                      onChange={(event) => updateCustomProviderInterfaceTemplate(
                        providerIndex,
                        'text',
                        event.target.value as CustomApiInterfaceTemplateId
                      )}
                      className={`${DARK_FIELD_SMALL_CLASS} mt-1`}
                    >
                      {CUSTOM_TEXT_INTERFACE_TEMPLATE_OPTIONS.map((option) => (
                        <option key={option.value} value={option.value}>{option.label}</option>
                      ))}
                    </select>
                  </label>
                  <div />
                  <label className="text-[10px] font-semibold text-white/45">
                    视频接口类型
                    <select
                      value={providerTemplates.video}
                      onChange={(event) => updateCustomProviderInterfaceTemplate(
                        providerIndex,
                        'video',
                        event.target.value as CustomApiInterfaceTemplateId
                      )}
                      className={`${DARK_FIELD_SMALL_CLASS} mt-1`}
                    >
                      {CUSTOM_VIDEO_INTERFACE_TEMPLATE_OPTIONS.map((option) => (
                        <option key={option.value} value={option.value}>{option.label}</option>
                      ))}
                    </select>
                  </label>
                  <div />
                </div>
                {providerTemplates.video === 'custom' ? (
                  <label className="mb-2 block text-[10px] font-semibold text-white/45">
                    视频自定义接口路径
                    <input
                      value={customProvider.endpointPaths?.video ?? ''}
                      onChange={(event) => updateCustomProviderEndpointPath(providerIndex, 'video', event.target.value)}
                      placeholder="/video/create"
                      className={`${DARK_FIELD_SMALL_CLASS} mt-1`}
                    />
                  </label>
                ) : null}
              </>
            ) : null}
            <div className="grid max-h-[28rem] grid-cols-1 gap-2 overflow-y-auto pr-1 md:grid-cols-4">
              {(['text', 'image', 'video', 'audio'] as CustomApiMediaType[]).map((mediaType) => {
                const groupedModels = discovery.models.filter(
                  (modelId) => resolveCustomApiModelMediaType(modelId, discovery.mediaTypes[modelId]) === mediaType
                );
                return (
                  <div key={`${providerKey}-${mediaType}`} className="min-h-32 rounded-xl border border-white/10 bg-white/[0.025] p-2">
                    <div className="mb-2">
                      <span className="rounded-md border border-accent/25 bg-accent/10 px-2 py-0.5 text-[11px] font-semibold text-accent">
                        {getCustomApiMediaTypeLabel(mediaType)}
                      </span>
                    </div>
                    {groupedModels.length === 0 ? (
                      <div className="rounded-lg border border-dashed border-white/10 px-2 py-6" />
                    ) : (
                      <div className="space-y-1">
                        {groupedModels.map((modelId) => (
                          <label key={modelId} className="flex cursor-pointer items-center gap-2 rounded-lg border border-white/8 bg-[#101116] px-2 py-1.5 hover:bg-white/[0.045]">
                            <UiCheckbox
                              checked={enabledModels.has(modelId.trim())}
                              onCheckedChange={(checked) => toggleDiscoveredCustomModel(providerIndex, modelId, checked)}
                              className="shrink-0"
                            />
                            <span className="min-w-0 flex-1 truncate text-xs text-white/76" title={modelId}>
                              {modelId}
                            </span>
                          </label>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        ) : null}
      </div>
    );
  };

  const formatProviderConnectionDisplayMessage = (discovery: CustomProviderDiscoveryState): string => {
    const message = discovery.message.trim();
    if (discovery.status === 'error') {
      return message ? `失败：${message}` : '\u5931\u8d25';
    }
    if (discovery.status === 'success') {
      if (!message) {
        return '\u901a\u8fc7';
      }
      return message.replace(/^\u8fde\u63a5\u6d4b\u8bd5\u901a\u8fc7[\uff1a:]\s*/u, '\u901a\u8fc7 ');
    }
    return message;
  };

  const renderBuiltinProviderDiscoveryPanel = (
    providerId: string
  ) => {
    const providerKey = getBuiltinProviderDiscoveryKey(providerId);
    const discovery = customProviderDiscovery[providerKey] ?? EMPTY_CUSTOM_PROVIDER_DISCOVERY_STATE;
    const visibleMessage = formatProviderConnectionDisplayMessage(discovery);
    if (!visibleMessage) {
      return null;
    }
    const messageClassName = discovery.status === 'error'
      ? 'text-red-300/85'
      : discovery.status === 'success'
        ? 'text-emerald-300/85'
        : 'text-white/50';
    return (
      <div className={`mt-2 px-1 text-[11px] font-medium ${messageClassName}`}>
        {visibleMessage}
      </div>
    );
  };

  const renderBuiltinProviderTestButton = (
    providerId: string,
    baseUrl: string,
    apiKey: string
  ) => {
    const providerKey = getBuiltinProviderDiscoveryKey(providerId);
    const discovery = customProviderDiscovery[providerKey] ?? EMPTY_CUSTOM_PROVIDER_DISCOVERY_STATE;
    return (
      <ProviderConnectionTestButton
        testing={discovery.status === 'testing'}
        onClick={() => requestBuiltinProviderModels(providerId, baseUrl, apiKey, 'test')}
      />
    );
  };

  const renderCustomProviderTestButton = (provider: CustomApiProvider, providerIndex: number) => {
    const providerKey = getCustomProviderDiscoveryKey(provider, providerIndex);
    const discovery = customProviderDiscovery[providerKey] ?? EMPTY_CUSTOM_PROVIDER_DISCOVERY_STATE;
    return (
      <ProviderConnectionTestButton
        testing={discovery.status === 'testing'}
        onClick={() => requestCustomProviderModels(provider, providerIndex, 'test')}
      />
    );
  };

  const handleRunningHubConnectionTest = async () => {
    const providerKey = getBuiltinProviderDiscoveryKey('runninghub');
    const workflowApiKey = localApiKeys['runninghub'] ?? '';
    const modelApiKey = localApiKeys['runninghub-model'] ?? '';
    const keyFingerprint = getRunningHubKeyFingerprint(workflowApiKey, modelApiKey);
    updateCustomProviderDiscovery(providerKey, {
      status: 'testing',
      message: '正在测试连接...',
      models: [],
      selected: {},
      mediaTypes: {},
      collapsed: true,
      keyFingerprint,
      runningHubStatus: null,
    });
    try {
      if (!workflowApiKey.trim() && !modelApiKey.trim()) {
        throw new Error('请至少填写一个 RunningHub API Key');
      }
      const result = isTauri()
        ? await testRunningHubConnection(
          workflowApiKey,
          modelApiKey
        )
        : {
          message: 'Web 预览暂不支持 RunningHub 连接测试，请在桌面版测试。',
          display: null,
        };
      updateCustomProviderDiscovery(providerKey, {
        status: 'success',
        message: result.message,
        models: [],
        selected: {},
        mediaTypes: {},
        collapsed: true,
        keyFingerprint,
        runningHubStatus: result.display ?? null,
      });
    } catch (error) {
      updateCustomProviderDiscovery(providerKey, {
        status: 'error',
        message: error instanceof Error ? error.message : String(error),
        models: [],
        selected: {},
        mediaTypes: {},
        collapsed: true,
        keyFingerprint: undefined,
        runningHubStatus: null,
      });
    }
  };

  const formatRunningHubStatusMessage = (status?: RunningHubAccountStatusSummary | null): string => {
    if (!status) {
      return '';
    }
    const parts = [
      status.concurrentLimit ? `\u5e76\u53d1\u4e0a\u9650 ${status.concurrentLimit}` : '',
      status.credits ? `\u79ef\u5206 ${status.credits}` : '',
      status.wallet ? `\u94b1\u5305 ${status.wallet}` : '',
    ].filter(Boolean);
    return parts.length > 0 ? `\u901a\u8fc7 ${parts.join(' / ')}` : '\u901a\u8fc7 RunningHub Key \u53ef\u7528';
  };

  const renderRunningHubConnectionPanel = () => {
    const providerKey = getBuiltinProviderDiscoveryKey('runninghub');
    const discovery = customProviderDiscovery[providerKey] ?? EMPTY_CUSTOM_PROVIDER_DISCOVERY_STATE;
    const statusFallback = discovery.status === 'success'
      ? formatRunningHubStatusMessage(discovery.runningHubStatus)
      : '';
    const visibleMessage = formatProviderConnectionDisplayMessage({
      ...discovery,
      message: discovery.message || statusFallback,
    });
    if (!visibleMessage) {
      return null;
    }
    const messageClassName = discovery.status === 'error'
      ? 'text-red-300/85'
      : discovery.status === 'success'
        ? 'text-emerald-300/85'
        : 'text-white/50';

    return (
      <div className={`mt-2 px-1 text-[11px] font-medium ${messageClassName}`}>
        {visibleMessage}
      </div>
    );
  };

  const handleDreaminaInstall = async () => {
    setDreaminaBusy('install');
    setDreaminaMessage('正在安装/修复即梦 CLI...');
    try {
      const result = await ensureDreaminaCliInstalled();
      setDreaminaMessage(result.message);
      await refreshDreaminaStatus();
    } catch (error) {
      setDreaminaMessage(error instanceof Error ? error.message : String(error));
    } finally {
      setDreaminaBusy('');
    }
  };

  const handleDreaminaLogin = async (force = false) => {
    setDreaminaBusy('login');
    setDreaminaMessage('正在启动即梦登录...');
    setDreaminaLoginMaterial(null);
    try {
      const result = await startDreaminaCliLogin(force);
      setDreaminaMessage(result.message);
      if (result.status === 'pending' && result.deviceCode) {
        setDreaminaLoginMaterial({
          verificationUri: result.verificationUri,
          userCode: result.userCode,
          deviceCode: result.deviceCode,
        });
        if (result.verificationUri) {
          window.open(result.verificationUri, '_blank', 'noopener,noreferrer');
        }
        const pollResult = await pollDreaminaCliLogin(result.deviceCode, 120);
        setDreaminaMessage(pollResult.message);
        await refreshDreaminaStatus();
      } else {
        await refreshDreaminaStatus();
      }
    } catch (error) {
      setDreaminaMessage(error instanceof Error ? error.message : String(error));
    } finally {
      setDreaminaBusy('');
    }
  };

  const handleDreaminaLogout = async () => {
    setDreaminaBusy('logout');
    try {
      const result = await logoutDreaminaCli();
      setDreaminaMessage(result.message);
      setDreaminaLoginMaterial(null);
      await refreshDreaminaStatus();
    } catch (error) {
      setDreaminaMessage(error instanceof Error ? error.message : String(error));
    } finally {
      setDreaminaBusy('');
    }
  };

  const renderDreaminaCliPanel = () => {
    const status = dreaminaStatus;
    const statusText = dreaminaBusy === 'status'
      ? '检测中...'
      : status?.loggedIn
        ? '已登录'
        : status?.installed
          ? '未登录'
          : '未安装';
    const statusClassName = status?.loggedIn
      ? 'border-emerald-400/30 bg-emerald-500/10 text-emerald-200'
      : status?.installed
        ? 'border-amber-400/30 bg-amber-500/10 text-amber-200'
        : 'border-white/12 bg-white/[0.055] text-white/60';
    return (
      <div className="rounded-xl border border-white/10 bg-[#101116] p-3">
        <div className="mb-3 flex items-start justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <h3 className="flex items-center gap-1.5 text-sm font-semibold text-white/90">
                <img src="/jimeng.png" alt="" className="h-5 w-5 shrink-0 rounded-[4px] object-contain" />
                <span>即梦</span>
              </h3>
              <span className={`rounded-md border px-2 py-0.5 text-[11px] font-semibold ${statusClassName}`}>
                {statusText}
              </span>
            </div>
            <p className="mt-1 text-[11px] text-white/42">本机官方 CLI，无需 API Key。每个用户用自己的即梦账号登录。</p>
          </div>
          <ProviderEnableToggle
            enabled={localProviderEnabled.dreamina === true}
            onChange={(enabled) => setProviderEnabled('dreamina', enabled)}
          />
        </div>

        <div className="grid gap-2 rounded-lg border border-white/8 bg-white/[0.025] p-2 text-[11px] text-white/55 md:grid-cols-2">
          <div className="truncate">CLI：{status?.commandPath || '未检测到'}</div>
          <div>版本：{status?.version || '-'}</div>
          <div>用户：{status?.userId || '-'}</div>
          <div>积分：{status?.totalCredit || '-'}</div>
        </div>

        {dreaminaLoginMaterial ? (
          <div className="mt-2 rounded-lg border border-accent/25 bg-accent/8 p-2 text-[11px] text-white/72">
            <div>授权链接：{dreaminaLoginMaterial.verificationUri ? (
              <a className="text-accent hover:underline" href={dreaminaLoginMaterial.verificationUri} target="_blank" rel="noreferrer">
                {dreaminaLoginMaterial.verificationUri}
              </a>
            ) : '-'}</div>
            <div className="mt-1">验证码：<span className="font-mono text-sm font-semibold text-white">{dreaminaLoginMaterial.userCode || '-'}</span></div>
          </div>
        ) : null}

        <div className={`mt-2 min-h-5 px-1 text-[11px] font-medium ${
          /失败|错误|权限|未登录|未安装|不支持/u.test(dreaminaMessage)
            ? 'text-amber-200/90'
            : status?.loggedIn
              ? 'text-emerald-300/85'
              : 'text-white/50'
        }`}>
          {dreaminaMessage || status?.message || ''}
        </div>

        <div className="mt-3 flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={Boolean(dreaminaBusy)}
            onClick={() => void refreshDreaminaStatus()}
            className="rounded-md border border-white/12 bg-white/[0.055] px-2 py-1 text-[11px] font-semibold text-white/72 hover:bg-white/[0.09] disabled:cursor-not-allowed disabled:opacity-45"
          >
            {dreaminaBusy === 'status' ? '检测中...' : '刷新状态'}
          </button>
          <button
            type="button"
            disabled={Boolean(dreaminaBusy)}
            onClick={() => void handleDreaminaInstall()}
            className="rounded-md border border-white/12 bg-white/[0.055] px-2 py-1 text-[11px] font-semibold text-white/72 hover:bg-white/[0.09] disabled:cursor-not-allowed disabled:opacity-45"
          >
            {dreaminaBusy === 'install' ? '安装中...' : '安装/修复 CLI'}
          </button>
          <button
            type="button"
            disabled={Boolean(dreaminaBusy) || status?.installed === false}
            onClick={() => void handleDreaminaLogin(false)}
            className="rounded-md border border-accent/45 bg-accent/12 px-2 py-1 text-[11px] font-semibold text-accent hover:bg-accent/18 disabled:cursor-not-allowed disabled:opacity-45"
          >
            {dreaminaBusy === 'login' ? '登录中...' : '登录'}
          </button>
          <button
            type="button"
            disabled={Boolean(dreaminaBusy) || status?.installed === false}
            onClick={() => void handleDreaminaLogin(true)}
            className="rounded-md border border-white/12 bg-white/[0.055] px-2 py-1 text-[11px] font-semibold text-white/72 hover:bg-white/[0.09] disabled:cursor-not-allowed disabled:opacity-45"
          >
            重新登录
          </button>
          <button
            type="button"
            disabled={Boolean(dreaminaBusy) || status?.installed === false}
            onClick={() => void handleDreaminaLogout()}
            className="rounded-md border border-white/12 bg-white/[0.055] px-2 py-1 text-[11px] font-semibold text-white/72 hover:bg-white/[0.09] disabled:cursor-not-allowed disabled:opacity-45"
          >
            {dreaminaBusy === 'logout' ? '退出中...' : '退出登录'}
          </button>
        </div>
      </div>
    );
  };

  const renderLibtvCliPanel = () => {
    const status = libtvStatus;
    const statusText = libtvBusy === 'status'
      ? '检测中...'
      : status?.loggedIn
        ? '已登录'
        : status?.installed
          ? '未登录'
          : '未安装';
    const statusClassName = status?.loggedIn
      ? 'border-emerald-400/30 bg-emerald-500/10 text-emerald-200'
      : status?.installed
        ? 'border-amber-400/30 bg-amber-500/10 text-amber-200'
        : 'border-white/12 bg-white/[0.055] text-white/60';
    return (
      <div className="mt-3 rounded-xl border border-white/10 bg-[#101116] p-3">
        <div className="mb-3 flex items-start justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <h3 className="flex items-center gap-1.5 text-sm font-semibold text-white/90">
                <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-[4px] border border-white/15 bg-white/[0.06] text-[10px] font-bold text-white/70">LT</span>
                <span>LibTV</span>
              </h3>
              <span className={`rounded-md border px-2 py-0.5 text-[11px] font-semibold ${statusClassName}`}>
                {statusText}
              </span>
            </div>
            <p className="mt-1 text-[11px] text-white/42">本机官方 CLI，无需 API Key。生视频在 LibTV 云端完成，消耗该账号积分。</p>
          </div>
          <ProviderEnableToggle
            enabled={localProviderEnabled.libtv === true}
            onChange={(enabled) => setProviderEnabled('libtv', enabled)}
          />
        </div>

        <div className="grid gap-2 rounded-lg border border-white/8 bg-white/[0.025] p-2 text-[11px] text-white/55 md:grid-cols-2">
          <div className="truncate">CLI：{status?.commandPath || '未检测到'}</div>
          <div>版本：{status?.version || '-'}</div>
          <div className="truncate">账号：{status?.nickname || '-'}</div>
          <div className="truncate">会员：{status?.accountName || '-'}</div>
          <div className="truncate md:col-span-2">画布项目：{status?.projectUuid || '-'}</div>
        </div>

        <div className={`mt-2 min-h-5 px-1 text-[11px] font-medium ${
          /失败|错误|未登录|未安装|不支持/u.test(libtvMessage)
            ? 'text-amber-200/90'
            : status?.loggedIn
              ? 'text-emerald-300/85'
              : 'text-white/50'
        }`}>
          {libtvMessage || status?.message || ''}
        </div>

        <div className="mt-3 flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={Boolean(libtvBusy)}
            onClick={() => void refreshLibtvStatus()}
            className="rounded-md border border-white/12 bg-white/[0.055] px-2 py-1 text-[11px] font-semibold text-white/72 hover:bg-white/[0.09] disabled:cursor-not-allowed disabled:opacity-45"
          >
            {libtvBusy === 'status' ? '检测中...' : '刷新状态'}
          </button>
          <button
            type="button"
            disabled={Boolean(libtvBusy) || status?.installed === false}
            onClick={() => void handleLibtvLogin()}
            className="rounded-md border border-accent/45 bg-accent/12 px-2 py-1 text-[11px] font-semibold text-accent hover:bg-accent/18 disabled:cursor-not-allowed disabled:opacity-45"
          >
            {libtvBusy === 'login' ? '打开中...' : status?.loggedIn ? '重新登录' : '打开浏览器登录'}
          </button>
        </div>
      </div>
    );
  };


  const handleRemoveDownloadPath = useCallback((path: string) => {
    setLocalDownloadPresetPaths((previous) => previous.filter((value) => value !== path));
  }, []);

  const updateImagePromptPresetOverride = useCallback((
    presetId: string,
    patch: { title?: string; description?: string; prompt?: string }
  ) => {
    setLocalImagePromptPresetOverrides((previous) => ({
      ...previous,
      [presetId]: {
        ...(previous[presetId] ?? {}),
        ...patch,
      },
    }));
  }, []);

  const resetImagePromptPresetOverride = useCallback((presetId: string) => {
    setLocalImagePromptPresetOverrides((previous) => {
      const next = { ...previous };
      delete next[presetId];
      return next;
    });
  }, []);

  const setAccountSuccess = useCallback((message: string) => {
    setAccountError('');
    setAccountFeedback(message);
  }, []);

  const setAccountFailure = useCallback((error: unknown) => {
    setAccountFeedback('');
    setAccountError(error instanceof Error ? error.message : String(error));
  }, []);

  const handleSaveProfile = useCallback(async () => {
    if (!authUser || !authToken) return;
    setAccountSaving('profile');
    try {
      const saved = await updateProfileApi(authToken, { nickname: accountNickname.trim() });
      setLocalNickname(authUser.username, accountNickname.trim());
      setAuthUser(saved);
      setAccountNickname(saved.nickname ?? '');
      setAccountSuccess('昵称已保存');
    } catch (error) {
      setAccountFailure(error);
    } finally {
      setAccountSaving('');
    }
  }, [accountNickname, authToken, authUser, setAccountFailure, setAccountSuccess, setAuthUser]);

  const handleChangePassword = useCallback(async () => {
    if (!authToken) return;
    if (accountNewPassword.length < 8 || accountNewPassword.length > 20) {
      setAccountError('新密码须为 8-20 个字符');
      return;
    }
    if (accountNewPassword !== accountConfirmPassword) {
      setAccountError('两次输入的新密码不一致');
      return;
    }
    setAccountSaving('password');
    try {
      await changePasswordApi(authToken, {
        current_password: accountCurrentPassword,
        new_password: accountNewPassword,
      });
      setAccountCurrentPassword('');
      setAccountNewPassword('');
      setAccountConfirmPassword('');
      setAccountSuccess('登录密码已修改');
    } catch (error) {
      setAccountFailure(error);
    } finally {
      setAccountSaving('');
    }
  }, [
    accountConfirmPassword,
    accountCurrentPassword,
    accountNewPassword,
    authToken,
    setAccountFailure,
    setAccountSuccess,
  ]);

  const handleLogoutAccount = useCallback(async () => {
    if (!authToken) return;
    const confirmed = window.confirm('确定要注销当前账号登录状态吗？');
    if (!confirmed) return;
    setAccountSaving('logout');
    try {
      await logoutApi(authToken);
      setAccountSuccess('账号已注销');
      onClose();
      logoutAuthUser();
    } catch (error) {
      setAccountFailure(error);
    } finally {
      setAccountSaving('');
    }
  }, [
    authToken,
    logoutAuthUser,
    onClose,
    setAccountFailure,
    setAccountSuccess,
  ]);


  if (!shouldRender) return null;

  // CLI 引擎（WorkBuddy / Codex）在「CLI 引擎」页里管理登录态，但它内部也会落一条
  // baseUrl=`cli://…` 的 provider 供生成链路复用。这条不该在「自定义 API」列表里
  // 再出现一次：在那儿它既没有可填的 API Key，点「拉取模型」也拉不出东西，
  // 只是个让人困惑的空壳。所以展示时滤掉它。
  // 注意保留 `index`（原始下标）：updateCustomProvider、删除、发现状态缓存
  // 全都按下标寻址，用过滤后的下标会改错供应商。
  const visibleCustomProviders = localCustomProviders
    .map((provider, index) => ({ provider, index }))
    .filter(({ provider }) => !isCliAuthProvider(provider.id, localCustomProviders))
    .filter(({ provider }) => provider.id !== 'custom-huayi');

  return (
    <div className={`fixed ${UI_CONTENT_OVERLAY_INSET_CLASS} z-[10000] flex items-center justify-center`}>
      <div
        className={`absolute inset-0 bg-black/28 transition-opacity duration-200 ${isVisible ? 'opacity-100' : 'opacity-0'}`}
        aria-hidden="true"
      />
      <div className="settings-dialog-surface relative w-[min(96vw,1300px)]">
        <div
          className={`relative mx-auto flex h-[min(940px,calc(100vh-64px))] w-[min(1280px,calc(100vw-64px))] overflow-hidden rounded-2xl border border-white/10 bg-[#0b0c10] shadow-[0_24px_80px_rgba(0,0,0,0.62)] transition-opacity duration-200 ${isVisible ? 'opacity-100' : 'opacity-0'}`}
        >
          {/* Close button */}
          <button
            onClick={onClose}
            className="absolute right-3 top-3 z-10 flex h-8 w-8 items-center justify-center rounded-xl text-white/45 transition-colors hover:bg-white/10 hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>

          {/* Sidebar */}
          <div className="flex w-32 flex-col border-r border-white/10 bg-[#0f1015]">
            <div className="border-b border-white/10 px-3 py-3">
              <span className="text-sm font-semibold text-white/72">
                设置
              </span>
            </div>

            <nav className="flex-1 space-y-1 p-2">
              <button
                onClick={() => setActiveCategory('account')}
                className={`
                flex w-full items-center gap-2 rounded-xl border px-2.5 py-1.5 text-left text-xs font-medium transition-colors
                ${activeCategory === 'account'
                    ? 'border-white/10 bg-white/10 text-white'
                    : 'border-transparent text-white/50 hover:bg-white/[0.06] hover:text-white'
                  }
              `}
              >
                <span>个人中心</span>
              </button>

              <button
                onClick={() => setActiveCategory('providers')}
                className={`
                flex w-full items-center gap-2 rounded-xl border px-2.5 py-1.5 text-left text-xs font-medium transition-colors
                ${activeCategory === 'providers'
                    ? 'border-white/10 bg-white/10 text-white'
                    : 'border-transparent text-white/50 hover:bg-white/[0.06] hover:text-white'
                  }
              `}
              >
                <span>API Key</span>
              </button>

              <button
                onClick={() => setActiveCategory('cli')}
                className={`
                flex w-full items-center gap-2 rounded-xl border px-2.5 py-1.5 text-left text-xs font-medium transition-colors
                ${activeCategory === 'cli'
                    ? 'border-white/10 bg-white/10 text-white'
                    : 'border-transparent text-white/50 hover:bg-white/[0.06] hover:text-white'
                  }
              `}
              >
                <span>CLI 引擎</span>
              </button>

              <button
                disabled={FORMAL_RELEASE_LOCK_ADVANCED_SETTINGS}
                title={FORMAL_RELEASE_LOCK_ADVANCED_SETTINGS ? '正式版暂未开放' : undefined}
                onClick={() => {
                  if (!FORMAL_RELEASE_LOCK_ADVANCED_SETTINGS) {
                    setActiveCategory('general');
                  }
                }}
                className={`
                flex w-full items-center gap-2 rounded-xl border px-2.5 py-1.5 text-left text-xs font-medium transition-colors
                ${activeCategory === 'general'
                    ? 'border-white/10 bg-white/10 text-white'
                    : FORMAL_RELEASE_LOCK_ADVANCED_SETTINGS
                      ? 'cursor-not-allowed border-transparent text-white/25 opacity-60'
                      : 'border-transparent text-white/50 hover:bg-white/[0.06] hover:text-white'
                  }
              `}
              >
                <span>高级设置</span>
              </button>

              <button
                onClick={() => setActiveCategory('system')}
                className={`
                flex w-full items-center gap-2 rounded-xl border px-2.5 py-1.5 text-left text-xs font-medium transition-colors
                ${activeCategory === 'system'
                    ? 'border-white/10 bg-white/10 text-white'
                    : 'border-transparent text-white/50 hover:bg-white/[0.06] hover:text-white'
                  }
              `}
              >
                <span>系统设置</span>
              </button>

              <button
                onClick={() => setActiveCategory('appearance')}
                className={`
                flex w-full items-center gap-2 rounded-xl border px-2.5 py-1.5 text-left text-xs font-medium transition-colors
                ${activeCategory === 'appearance'
                    ? 'border-white/10 bg-white/10 text-white'
                    : 'border-transparent text-white/50 hover:bg-white/[0.06] hover:text-white'
                  }
              `}
              >
                <span>外观</span>
              </button>

              <button
                onClick={() => setActiveCategory('about')}
                className={`
                flex w-full items-center gap-2 rounded-xl border px-2.5 py-1.5 text-left text-xs font-medium transition-colors
                ${activeCategory === 'about'
                    ? 'border-white/10 bg-white/10 text-white'
                    : 'border-transparent text-white/50 hover:bg-white/[0.06] hover:text-white'
                  }
              `}
              >
                <span>{t('settings.about')}</span>
              </button>
            </nav>
          </div>

          {/* Content */}
          <div className="flex-1 flex flex-col">
            {activeCategory === 'account' && (
              <>
                <div className="border-b border-white/10 px-6 py-5">
                  <h2 className="text-lg font-semibold text-white/92">个人中心</h2>
                </div>

                <div className="ui-scrollbar flex-1 space-y-4 overflow-y-auto bg-[#0b0c10] p-6">
                  {accountError ? (
                    <div className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-200">
                      {accountError}
                    </div>
                  ) : null}
                  {accountFeedback ? (
                    <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-200">
                      {accountFeedback}
                    </div>
                  ) : null}

                  <div className="rounded-lg border border-white/10 bg-[#101116] p-4">
                    <h3 className="text-sm font-medium text-white/88">账号信息</h3>
                    <div className="mt-3 grid grid-cols-2 gap-3">
                      <label className="text-[11px] text-white/50">
                        用户名
                        <input
                          value={authUser?.username ?? ''}
                          disabled
                          className={`${DARK_FIELD_CLASS} opacity-60`}
                        />
                      </label>
                      <label className="text-[11px] text-white/50">
                        昵称
                        <input
                          value={accountNickname}
                          onChange={(event) => setAccountNickname(event.target.value)}
                          placeholder="显示名称"
                          className={DARK_FIELD_CLASS}
                        />
                      </label>
                    </div>
                    <div className="mt-3 flex justify-end gap-2">
                      <button
                        type="button"
                        disabled={!authToken || accountSaving === 'profile'}
                        onClick={() => void handleSaveProfile()}
                        className="rounded bg-accent px-4 py-2 text-xs font-medium text-white transition-colors hover:bg-accent/80 disabled:cursor-not-allowed disabled:opacity-50"
                      >
                        {accountSaving === 'profile' ? '保存中...' : '保存昵称'}
                      </button>
                    </div>
                  </div>

                  <div className="rounded-lg border border-white/10 bg-[#101116] p-4">
                    <h3 className="text-sm font-medium text-white/88">修改登录密码</h3>
                    <div className="mt-3 grid grid-cols-3 gap-3">
                      <label className="text-[11px] text-white/50">
                        当前密码
                        <input
                          value={accountCurrentPassword}
                          onChange={(event) => setAccountCurrentPassword(event.target.value)}
                          type="password"
                          placeholder="输入当前密码"
                          className={DARK_FIELD_CLASS}
                        />
                      </label>
                      <label className="text-[11px] text-white/50">
                        新密码
                        <input
                          value={accountNewPassword}
                          onChange={(event) => setAccountNewPassword(event.target.value.replace(/[^A-Za-z0-9]/g, '').slice(0, 10))}
                          type="password"
                          placeholder="6-10位英文字母或数字"
                          className={DARK_FIELD_CLASS}
                        />
                      </label>
                      <label className="text-[11px] text-white/50">
                        确认新密码
                        <input
                          value={accountConfirmPassword}
                          onChange={(event) => setAccountConfirmPassword(event.target.value.replace(/[^A-Za-z0-9]/g, '').slice(0, 10))}
                          type="password"
                          placeholder="再次输入新密码"
                          className={DARK_FIELD_CLASS}
                        />
                      </label>
                    </div>
                    <div className="mt-3 flex justify-end gap-2">
                      <button
                        type="button"
                        disabled={!authToken || accountSaving === 'password' || !accountCurrentPassword || !accountNewPassword || !accountConfirmPassword}
                        onClick={() => void handleChangePassword()}
                        className="rounded bg-accent px-4 py-2 text-xs font-medium text-white transition-colors hover:bg-accent/80 disabled:cursor-not-allowed disabled:opacity-50"
                      >
                        {accountSaving === 'password' ? '修改中...' : '修改密码'}
                      </button>
                      <button
                        type="button"
                        disabled={!authToken || accountSaving === 'logout'}
                        onClick={() => void handleLogoutAccount()}
                        className="rounded border border-red-400/35 bg-red-500/10 px-4 py-2 text-xs font-medium text-red-200 transition-colors hover:bg-red-500/18 disabled:cursor-not-allowed disabled:opacity-50"
                      >
                        {accountSaving === 'logout' ? '注销中...' : '注销账号'}
                      </button>
                    </div>
                  </div>

                </div>
              </>
            )}

            {activeCategory === 'providers' && (
              <>
                <div className="border-b border-white/10 px-4 py-3">
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => setApiKeyTab('huayi')}
                      className={`rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors ${
                        apiKeyTab === 'huayi'
                          ? 'border-accent/55 bg-accent/16 text-accent shadow-[0_0_18px_rgba(59,130,246,0.18)]'
                          : 'border-white/10 bg-white/[0.045] text-white/62 hover:bg-white/[0.08] hover:text-white/86'
                      }`}
                    >
                      {'\u534e\u827a API'}
                    </button>
                    <button
                      type="button"
                      onClick={() => setApiKeyTab('official')}
                      className={`rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors ${
                        apiKeyTab === 'official'
                          ? 'border-accent/55 bg-accent/16 text-accent shadow-[0_0_18px_rgba(59,130,246,0.18)]'
                          : 'border-white/10 bg-white/[0.045] text-white/62 hover:bg-white/[0.08] hover:text-white/86'
                      }`}
                    >
                      {'\u5b98\u65b9 API'}
                    </button>
                    <button
                      type="button"
                      onClick={() => setApiKeyTab('custom')}
                      className={`rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors ${
                        apiKeyTab === 'custom'
                          ? 'border-accent/55 bg-accent/16 text-accent shadow-[0_0_18px_rgba(59,130,246,0.18)]'
                          : 'border-white/10 bg-white/[0.045] text-white/62 hover:bg-white/[0.08] hover:text-white/86'
                      }`}
                    >
                      {'\u81ea\u5b9a\u4e49 API'}
                    </button>
                  </div>
                </div>

                <div className={`ui-scrollbar min-h-0 flex-1 overflow-y-auto p-4 ${apiKeyTab === 'huayi' ? 'flex flex-col pb-2' : 'space-y-3'}`}>

                  {apiKeyTab === 'huayi' ? (
                    <div className={`flex shrink-0 flex-col rounded-xl border border-white/10 bg-[#101116] p-3 ${huayiModelsExpanded ? 'grow' : ''}`}>
                      <div className="mb-3 flex items-start justify-between gap-3">
                        <div className="flex flex-wrap items-center gap-2">
                          <h3 className="flex items-center gap-2 text-sm font-semibold text-white/90">
                            <ProviderLogo providerId="custom-huayi" className="h-4 w-4" />
                            <span>华艺 API</span>
                            <span className="rounded bg-accent/15 px-1.5 py-0.5 text-[10px] font-medium text-accent">内置</span>
                          </h3>
                        </div>
                        <div className="flex shrink-0 items-center gap-3">
                          {localCustomProviders.some((item) => item.id === 'custom-huayi') ? (
                            <ProviderEnableToggle
                              enabled={localCustomProviders.find((item) => item.id === 'custom-huayi')?.enabled !== false}
                              onChange={(enabled) => {
                                setLocalCustomProviders((previous) => previous.map((item) => (item.id === 'custom-huayi' ? { ...item, enabled } : item)));
                                setProviderEnabled('custom-huayi', enabled);
                              }}
                            />
                          ) : null}
                          <a
                            href={HUAYI_GET_KEY_URL}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="shrink-0 text-[11px] font-medium text-accent hover:underline"
                          >
                            {t('settings.getApiKeyLink')}
                          </a>
                        </div>
                      </div>
                      {(() => {
                        const huayi = localCustomProviders.find((item) => item.id === 'custom-huayi');
                        if (!huayi) {
                          return (
                            <p className="rounded-lg border border-white/10 bg-white/[0.035] px-3 py-2 text-xs text-white/42">
                              {t('settings.huayiKeyRequired')}
                            </p>
                          );
                        }

                        const models = huayi.models ?? [];
                        const enabledModels = models.filter((item) => item.enabled !== false);
                        return (
                          <div className="flex grow flex-col gap-3">
                            <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                              <label className="text-[11px] text-white/45">Base URL
                                <input value={huayi.baseUrl} readOnly className={DARK_FIELD_CLASS} />
                              </label>
                              <div className="text-[11px] text-white/45">
                                <div className="flex items-center justify-between gap-2">
                                  <label htmlFor="huayi-api-key">API Key</label>
                                  {keyDraft !== null && <span>{t('settings.huayiKeyPending')}</span>}
                                </div>
                                <div className="relative">
                                  <input
                                    id="huayi-api-key"
                                    autoComplete="off"
                                    spellCheck={false}
                                    type={revealedApiKeys['custom-huayi'] ? 'text' : 'password'}
                                    value={keyDraft ?? huayi.apiKey}
                                    placeholder={t('settings.huayiKeyHint')}
                                    disabled={checkingKey}
                                    onFocus={(event) => event.currentTarget.select()}
                                    onChange={(event) => { setKeyDraft(event.target.value); setKeyError(''); setSaveFeedback(''); }}
                                    className={`${DARK_FIELD_CLASS} pr-9`}
                                  />
                                  <button
                                    type="button"
                                    onClick={() => setRevealedApiKeys((previous) => ({ ...previous, 'custom-huayi': !previous['custom-huayi'] }))}
                                    className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-1 hover:bg-white/10"
                                  >
                                    {revealedApiKeys['custom-huayi'] ? <EyeOff className="h-4 w-4 text-text-muted" /> : <Eye className="h-4 w-4 text-text-muted" />}
                                  </button>
                                </div>
                                {keyError && <p role="alert" className="mt-1 text-red-300">{keyError}</p>}
                              </div>
                            </div>
                            <div className="flex flex-wrap items-center justify-end gap-2">
                              <button
                                type="button"
                                onClick={() => setHuayiModelsExpanded((previous) => !previous)}
                                className="inline-flex items-center gap-1 rounded-md border border-white/12 bg-white/[0.055] px-2 py-1 text-[11px] font-semibold text-white/72 hover:bg-white/[0.09]"
                              >
                                {huayiModelsExpanded
                                  ? '收起模型'
                                  : `展开模型 · ${enabledModels.length}/${models.length}`}
                              </button>
                              <button
                                type="button"
                                disabled={huayiRefreshing}
                                onClick={() => {
                                  if (!authToken) return;
                                  setHuayiRefreshing(true);
                                  void syncHuayiProvider(true)
                                    .then(() => {
                                      const latest = useSettingsStore.getState().customApiProviders
                                        .find((item) => item.id === 'custom-huayi')?.models ?? [];
                                      setLocalCustomProviders(useSettingsStore.getState().customApiProviders);
                                      setHuayiRefreshFeedback(describeHuayiModelDiff(models, latest));
                                    })
                                    .catch(() => setHuayiRefreshFeedback('刷新失败：没拿到最新在架清单，已保留原列表'))
                                    .finally(() => setHuayiRefreshing(false));
                                }}
                                className="inline-flex items-center gap-1 rounded-md border border-accent/45 bg-accent/10 px-2 py-1 text-[11px] font-semibold text-accent hover:bg-accent/16 disabled:cursor-not-allowed disabled:opacity-50"
                              >
                                {huayiRefreshing ? '刷新中…' : '刷新模型'}
                              </button>
                            </div>
                            {saveFeedback ? (
                              <p className="text-[11px] leading-relaxed text-emerald-300/85">{saveFeedback}</p>
                            ) : null}
                            {huayiRefreshFeedback ? (
                              <p className="text-[11px] leading-relaxed text-emerald-300/85">{huayiRefreshFeedback}</p>
                            ) : null}

                            {huayiModelsExpanded ? (
                              <div className="relative min-h-40 grow rounded-xl border border-white/10 bg-[#0f1015]">
                                <div className="absolute inset-2 grid grid-cols-1 gap-2 overflow-y-auto pr-1 md:grid-cols-4">
                                  {(['text', 'image', 'video', 'audio'] as CustomApiMediaType[]).map((mediaType) => {
                                    const list = models.filter((item) => item.mediaType === mediaType);
                                    return (
                                      <div key={`huayi-${mediaType}`} className="min-h-32 rounded-xl border border-white/10 bg-white/[0.025] p-2">
                                        <div className="mb-2 flex items-center justify-between gap-2">
                                          <span className="rounded-md border border-accent/25 bg-accent/10 px-2 py-0.5 text-[11px] font-semibold text-accent">
                                            {CUSTOM_INTERFACE_TEMPLATE_LABELS[mediaType]} · {list.reduce((total, item) => total + (item.variants?.length || 1), 0)}
                                          </span>
                                          {list.length > 0 ? (
                                            <button
                                              type="button"
                                              onClick={() => toggleHuayiModels(mediaType, list.some((item) => item.enabled === false))}
                                              className="text-[10px] font-medium text-white/45 hover:text-white/80"
                                            >
                                              {list.some((item) => item.enabled === false) ? '全选' : '全不选'}
                                            </button>
                                          ) : null}
                                        </div>
                                        {list.length === 0 ? (
                                          <div className="rounded-lg border border-dashed border-white/10 px-2 py-6" />
                                        ) : (
                                          <div className="space-y-1">
                                            {list.map((model) => (
                                              <label
                                                key={`${mediaType}-${model.requestModel}`}
                                                className="flex cursor-pointer items-start gap-2 rounded-lg border border-white/8 bg-[#101116] px-2 py-1.5 hover:bg-white/[0.045]"
                                              >
                                                <UiCheckbox
                                                  checked={model.enabled !== false}
                                                  onCheckedChange={(checked) => toggleHuayiModel(model.mediaType, model.requestModel, checked)}
                                                  className="mt-0.5 shrink-0"
                                                />
                                                <span className="min-w-0 flex-1">
                                                  <span className="block truncate text-xs text-white/76" title={model.requestModel}>
                                                    {model.displayName || model.requestModel}
                                                  </span>
                                                  <span className="mt-0.5 flex items-center gap-1.5 text-[10px] text-white/40">
                                                    <span className={model.enabled !== false ? 'text-emerald-300/80' : ''}>
                                                    {mediaType === 'text' ? t('pricing.byToken') : formatHuayiModelPrice(model)}
                                                    </span>
                                                  </span>
                                                  {formatHuayiModelTiers(model) ? (
                                                    <span className="mt-0.5 block truncate text-[10px] text-white/30">
                                                      {formatHuayiModelTiers(model)}
                                                    </span>
                                                  ) : null}
                                                </span>
                                              </label>
                                            ))}
                                          </div>
                                        )}
                                      </div>
                                    );
                                  })}
                                </div>
                              </div>
                            ) : null}
                          </div>
                        );
                      })()}
                    </div>
                  ) : null}

                  {apiKeyTab === 'custom' ? (
                    <>
                  {/* APIMart Provider */}
                  <div className="rounded-xl border border-white/10 bg-[#101116] p-3">
                    <div className="mb-3 flex items-start justify-between gap-3">
                      <div>
                        <h3 className="flex items-center gap-2 text-sm font-semibold text-white/90">
                          <ProviderLogo providerId="mart" className="h-4 w-4" />
                          <span>APIMart</span>
                        </h3>
                      </div>
                      <div className="flex items-center gap-2">
                        <a
                          href={APIMART_GET_KEY_URL}
                          target="_blank"
                          rel="noreferrer"
                          className="shrink-0 text-[11px] font-medium text-accent hover:underline"
                        >
                          {t('settings.getApiKeyLink')}
                        </a>
                        {renderBuiltinProviderTestButton('mart', APIMART_BASE_URL, localApiKeys['mart'] ?? localApiKeys['huiqu'] ?? '')}
                        <ProviderEnableToggle
                          enabled={localProviderEnabled.mart === true}
                          onChange={(enabled) => setLocalProviderEnabled((previous) => ({ ...previous, mart: enabled }))}
                        />
                      </div>
                    </div>

                    <div className="relative">
                      <input
                        type={revealedApiKeys['mart'] ? 'text' : 'password'}
                        value={localApiKeys['mart'] ?? localApiKeys['huiqu'] ?? ''}
                        onChange={(event) => {
                          const nextValue = event.target.value;
                          setLocalApiKeys((previous) => ({
                            ...previous,
                            mart: nextValue,
                          }));
                          setProviderApiKey('mart', nextValue);
                        }}
                        placeholder={t('settings.enterApiKey')}
                        className="h-8 w-full rounded-lg border border-white/10 bg-white/[0.055] px-2.5 pr-9 text-xs text-white outline-none placeholder:text-white/25 focus:border-accent/70"
                      />
                      <button
                        type="button"
                        onClick={() =>
                          setRevealedApiKeys((previous) => ({
                            ...previous,
                            mart: !previous.mart,
                          }))
                        }
                        className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-1 hover:bg-white/10"
                      >
                        {revealedApiKeys['mart'] ? (
                          <EyeOff className="h-4 w-4 text-text-muted" />
                        ) : (
                          <Eye className="h-4 w-4 text-text-muted" />
                        )}
                      </button>
                    </div>
                    {renderBuiltinProviderDiscoveryPanel('mart')}
                  </div>

                  {/* RunningHub Provider */}
                  <div className="rounded-xl border border-white/10 bg-[#101116] p-3">
                    <div className="mb-3 flex items-start justify-between gap-3">
                      <div>
                        <h3 className="flex items-center gap-2 text-sm font-semibold text-white/90">
                          <ProviderLogo providerId="runninghub" className="h-4 w-4" />
                          <span>RunningHub</span>
                        </h3>
                      </div>
                      <div className="flex items-center gap-2">
                        <a
                          href={RUNNINGHUB_GET_KEY_URL}
                          target="_blank"
                          rel="noreferrer"
                          className="shrink-0 text-[11px] font-medium text-accent hover:underline"
                        >
                          {t('settings.getApiKeyLink')}
                        </a>
                        <ProviderConnectionTestButton
                          testing={(customProviderDiscovery[getBuiltinProviderDiscoveryKey('runninghub')] ?? EMPTY_CUSTOM_PROVIDER_DISCOVERY_STATE).status === 'testing'}
                          onClick={handleRunningHubConnectionTest}
                        />
                        <ProviderEnableToggle
                          enabled={localProviderEnabled.runninghub === true}
                          onChange={(enabled) => setLocalProviderEnabled((previous) => ({ ...previous, runninghub: enabled }))}
                        />
                      </div>
                    </div>

                    <div>
                      <div className="mb-1 text-[11px] text-white/45">工作流 API 密钥（消费级-会员）</div>
                      <div className="relative">
                        <input
                          type={revealedApiKeys['runninghub'] ? 'text' : 'password'}
                          value={localApiKeys['runninghub'] ?? ''}
                          onChange={(event) => {
                            const nextValue = event.target.value;
                            setLocalApiKeys((previous) => ({
                              ...previous,
                              runninghub: nextValue,
                            }));
                            setProviderApiKey('runninghub', nextValue);
                          }}
                          placeholder={t('settings.enterApiKey')}
                          className="h-8 w-full rounded-lg border border-white/10 bg-white/[0.055] px-2.5 pr-9 text-xs text-white outline-none placeholder:text-white/25 focus:border-accent/70"
                        />
                        <button
                          type="button"
                          onClick={() =>
                            setRevealedApiKeys((previous) => ({
                              ...previous,
                              runninghub: !previous.runninghub,
                            }))
                          }
                          className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-1 hover:bg-white/10"
                        >
                          {revealedApiKeys['runninghub'] ? (
                            <EyeOff className="h-4 w-4 text-text-muted" />
                          ) : (
                            <Eye className="h-4 w-4 text-text-muted" />
                          )}
                        </button>
                      </div>
                    </div>
                    <div className="mt-2">
                      <div className="mb-1 text-[11px] text-white/45">模型 API 密钥（企业级-共享）</div>
                      <div className="relative">
                        <input
                          type={revealedApiKeys['runninghub-model'] ? 'text' : 'password'}
                          value={localApiKeys['runninghub-model'] ?? ''}
                          onChange={(event) => {
                            const nextValue = event.target.value;
                            setLocalApiKeys((previous) => ({
                              ...previous,
                              'runninghub-model': nextValue,
                            }));
                            setProviderApiKey('runninghub-model', nextValue);
                          }}
                          placeholder={t('settings.enterApiKey')}
                          className="h-8 w-full rounded-lg border border-white/10 bg-white/[0.055] px-2.5 pr-9 text-xs text-white outline-none placeholder:text-white/25 focus:border-accent/70"
                        />
                        <button
                          type="button"
                          onClick={() =>
                            setRevealedApiKeys((previous) => ({
                              ...previous,
                              'runninghub-model': !previous['runninghub-model'],
                            }))
                          }
                          className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-1 hover:bg-white/10"
                        >
                          {revealedApiKeys['runninghub-model'] ? (
                            <EyeOff className="h-4 w-4 text-text-muted" />
                          ) : (
                            <Eye className="h-4 w-4 text-text-muted" />
                          )}
                        </button>
                      </div>
                    </div>
                    {renderRunningHubConnectionPanel()}
                  </div>

                    </>
                  ) : null}

                  {apiKeyTab === 'official' ? (
                    <>
                  {/* Volcengine Ark Provider */}
                  <div className="rounded-xl border border-white/10 bg-[#101116] p-3">
                    <div className="mb-3 flex items-start justify-between gap-3">
                      <div>
                        <h3 className="flex items-center gap-2 text-sm font-semibold text-white/90">
                          <ProviderLogo providerId="ark" className="h-4 w-4" />
                          <span>{'\u706b\u5c71\u65b9\u821f'}</span>
                        </h3>
                      </div>
                      <div className="flex items-center gap-2">
                        <a
                          href={ARK_GET_KEY_URL}
                          target="_blank"
                          rel="noreferrer"
                          className="shrink-0 text-[11px] font-medium text-accent hover:underline"
                        >
                          {t('settings.getApiKeyLink')}
                        </a>
                        {renderBuiltinProviderTestButton('ark', ARK_BASE_URL, localApiKeys['ark'] ?? '')}
                        <ProviderEnableToggle
                          enabled={localProviderEnabled.ark === true}
                          onChange={(enabled) => setLocalProviderEnabled((previous) => ({ ...previous, ark: enabled }))}
                        />
                      </div>
                    </div>

                    <div className="relative">
                      <input
                        type={revealedApiKeys['ark'] ? 'text' : 'password'}
                        value={localApiKeys['ark'] ?? ''}
                        onChange={(event) => {
                          const nextValue = event.target.value;
                          setLocalApiKeys((previous) => ({
                            ...previous,
                            ark: nextValue,
                          }));
                          setProviderApiKey('ark', nextValue);
                        }}
                        placeholder="ARK API Key..."
                        className="h-8 w-full rounded-lg border border-white/10 bg-white/[0.055] px-2.5 pr-9 text-xs text-white outline-none placeholder:text-white/25 focus:border-accent/70"
                      />
                      <button
                        type="button"
                        onClick={() =>
                          setRevealedApiKeys((previous) => ({
                            ...previous,
                            ark: !previous.ark,
                          }))
                        }
                        className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-1 hover:bg-white/10"
                      >
                        {revealedApiKeys['ark'] ? (
                          <EyeOff className="h-4 w-4 text-text-muted" />
                        ) : (
                          <Eye className="h-4 w-4 text-text-muted" />
                        )}
                      </button>
                    </div>
                    {renderBuiltinProviderDiscoveryPanel('ark')}
                  </div>

                  {/* DeepSeek Provider */}
                  <div className="rounded-xl border border-white/10 bg-[#101116] p-3">
                    <div className="mb-3 flex items-start justify-between gap-3">
                      <div>
                        <h3 className="flex items-center gap-2 text-sm font-semibold text-white/90">
                          <ProviderLogo providerId="deepseek" className="h-4 w-4" />
                          <span>DeepSeek</span>
                        </h3>
                      </div>
                      <div className="flex items-center gap-2">
                        <a
                          href={DEEPSEEK_GET_KEY_URL}
                          target="_blank"
                          rel="noreferrer"
                          className="shrink-0 text-[11px] font-medium text-accent hover:underline"
                        >
                          {t('settings.getApiKeyLink')}
                        </a>
                        {renderBuiltinProviderTestButton('deepseek', DEEPSEEK_BASE_URL, localApiKeys['deepseek'] ?? '')}
                        <ProviderEnableToggle
                          enabled={localProviderEnabled.deepseek === true}
                          onChange={(enabled) => setLocalProviderEnabled((previous) => ({ ...previous, deepseek: enabled }))}
                        />
                      </div>
                    </div>

                    <div className="relative">
                      <input
                        type={revealedApiKeys['deepseek'] ? 'text' : 'password'}
                        value={localApiKeys['deepseek'] ?? ''}
                        onChange={(event) => {
                          const nextValue = event.target.value;
                          setLocalApiKeys((previous) => ({
                            ...previous,
                            deepseek: nextValue,
                          }));
                          setProviderApiKey('deepseek', nextValue);
                        }}
                        placeholder={t('settings.enterApiKey')}
                        className="h-8 w-full rounded-lg border border-white/10 bg-white/[0.055] px-2.5 pr-9 text-xs text-white outline-none placeholder:text-white/25 focus:border-accent/70"
                      />
                      <button
                        type="button"
                        onClick={() =>
                          setRevealedApiKeys((previous) => ({
                            ...previous,
                            deepseek: !previous.deepseek,
                          }))
                        }
                        className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-1 hover:bg-white/10"
                      >
                        {revealedApiKeys['deepseek'] ? (
                          <EyeOff className="h-4 w-4 text-text-muted" />
                        ) : (
                          <Eye className="h-4 w-4 text-text-muted" />
                        )}
                      </button>
                    </div>
                    {renderBuiltinProviderDiscoveryPanel('deepseek')}
                  </div>

                    </>
                  ) : null}

                  {apiKeyTab === 'official' ? (
                    <>
                  {/* Agnes AI Provider */}
                  <div className="rounded-xl border border-white/10 bg-[#101116] p-3">
                    <div className="mb-3 flex items-start justify-between gap-3">
                      <div>
                        <h3 className="flex items-center gap-2 text-sm font-semibold text-white/90">
                          <ProviderLogo providerId="agnes" className="h-4 w-4" />
                          <span>Agnes AI</span>
                        </h3>
                      </div>
                      <div className="flex items-center gap-2">
                        <a
                          href={AGNES_GET_KEY_URL}
                          target="_blank"
                          rel="noreferrer"
                          className="shrink-0 text-[11px] font-medium text-accent hover:underline"
                        >
                          {t('settings.getApiKeyLink')}
                        </a>
                        {renderBuiltinProviderTestButton('agnes', AGNES_BASE_URL, localApiKeys['agnes'] ?? '')}
                        <ProviderEnableToggle
                          enabled={localProviderEnabled.agnes === true}
                          onChange={(enabled) => setLocalProviderEnabled((previous) => ({ ...previous, agnes: enabled }))}
                        />
                      </div>
                    </div>

                    <div className="relative">
                      <input
                        type={revealedApiKeys['agnes'] ? 'text' : 'password'}
                        value={localApiKeys['agnes'] ?? ''}
                        onChange={(event) => {
                          const nextValue = event.target.value;
                          setLocalApiKeys((previous) => ({
                            ...previous,
                            agnes: nextValue,
                          }));
                          setProviderApiKey('agnes', nextValue);
                        }}
                        placeholder={t('settings.enterApiKey')}
                        className="h-8 w-full rounded-lg border border-white/10 bg-white/[0.055] px-2.5 pr-9 text-xs text-white outline-none placeholder:text-white/25 focus:border-accent/70"
                      />
                      <button
                        type="button"
                        onClick={() =>
                          setRevealedApiKeys((previous) => ({
                            ...previous,
                            agnes: !previous.agnes,
                          }))
                        }
                        className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-1 hover:bg-white/10"
                      >
                        {revealedApiKeys['agnes'] ? (
                          <EyeOff className="h-4 w-4 text-text-muted" />
                        ) : (
                          <Eye className="h-4 w-4 text-text-muted" />
                        )}
                      </button>
                    </div>
                    {renderBuiltinProviderDiscoveryPanel('agnes')}
                  </div>

                    </>
                  ) : null}

                  {apiKeyTab === 'custom' ? (
                    <div className="rounded-xl border border-dashed border-accent/35 bg-[#101116] p-3">
                    <div className="mb-3 flex items-center justify-between gap-3">
                      <div>
                        <h3 className="text-xs font-medium text-white/88">自定义 API</h3>
                      </div>
                      <button
                        type="button"
	                        onClick={() => {
	                          const nextIndex = visibleCustomProviders.length + 1;
	                          const uniqueProviderId = `custom-provider-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
	                          setLocalCustomProviders((previous) => [
	                            ...previous,
	                            {
	                              id: uniqueProviderId,
                              name: `自定义供应商 ${nextIndex}`,
                              baseUrl: 'https://api.example.com/v1',
                              apiKey: '',
                              model: '',
                              enabled: true,
                              models: DEFAULT_CUSTOM_PROVIDER_MODELS.map((model) => ({ ...model })),
                              interfaceTemplates: recommendCustomApiInterfaceTemplates(''),
                              protocol: 'openai-image',
                              mediaType: 'text',
                            },
                          ]);
                        }}
                        className="inline-flex items-center gap-1 rounded-md border border-accent/45 bg-accent/10 px-2 py-0.5 text-[11px] font-semibold text-accent hover:bg-accent/16"
                      >
                        <Plus className="h-3 w-3" />
                        新增
                      </button>
                    </div>

                    {visibleCustomProviders.length === 0 ? (
                      <p className="rounded-lg border border-white/10 bg-white/[0.035] px-3 py-2 text-xs text-white/42">
                        还没有自定义供应商。点击“新增”开始配置。
                      </p>
                    ) : (
                      <div className="space-y-3">
                        {visibleCustomProviders.map(({ provider, index }, visibleIndex) => {
                          const providerDiscoveryKey = getCustomProviderDiscoveryKey(provider, index);
                          const discovery =
                            customProviderDiscovery[providerDiscoveryKey] ?? EMPTY_CUSTOM_PROVIDER_DISCOVERY_STATE;
                          return (
                          <div key={`${provider.id}-${index}`} className="rounded-xl border border-white/10 bg-white/[0.035] p-3">
                            <div className="mb-3 flex items-center justify-between gap-2">
                              <span className="text-xs font-medium text-white/82">供应商 #{visibleIndex + 1}</span>
                              <div className="flex items-center gap-2">
                                {renderCustomProviderTestButton(provider, index)}
                                <ProviderEnableToggle
                                  enabled={provider.enabled !== false}
                                  onChange={(enabled) => {
                                    updateCustomProvider(index, { enabled });
                                    if (provider.id) {
                                      setLocalProviderEnabled((previous) => ({ ...previous, [provider.id]: enabled }));
                                    }
                                  }}
                                />
                                <button
                                  type="button"
                                  onClick={() => setLocalCustomProviders((previous) => previous.filter((_, itemIndex) => itemIndex !== index))}
                                  className="rounded p-1 text-white/45 hover:bg-white/10 hover:text-red-300"
                                  title="删除供应商"
                                  >
                                    <Trash2 className="h-4 w-4" />
                                </button>
                              </div>
                            </div>
                            <div className="grid grid-cols-1 gap-3 md:grid-cols-[220px_minmax(0,1fr)]">
                              <label className="text-[11px] text-white/45">
                                <input
                                  value={provider.name}
                                  onChange={(event) => {
                                    updateCustomProvider(index, { name: event.target.value });
                                  }}
                                  placeholder="显示名称"
                                  className={DARK_FIELD_CLASS}
                                />
                              </label>
                              <label className="text-[11px] text-white/45">
                                <input
                                  value={provider.baseUrl}
                                  onChange={(event) => {
                                    updateCustomProvider(index, {
                                      baseUrl: event.target.value,
                                      interfaceTemplates: {
                                        ...recommendCustomApiInterfaceTemplates(event.target.value),
                                        ...(provider.interfaceTemplates ?? {}),
                                      },
                                    });
                                  }}
                                  onBlur={() => applyRecommendedCustomProviderTemplates(index)}
                                  placeholder="Base URL"
                                  className={DARK_FIELD_CLASS}
                                />
                              </label>
                              <label className="text-[11px] text-white/45 md:col-span-2">
                                <div className="relative">
                                  <input
                                    type={revealedApiKeys[provider.id] ? 'text' : 'password'}
                                    value={provider.apiKey}
                                    onChange={(event) => {
                                      updateCustomProvider(index, { apiKey: event.target.value });
                                    }}
                                    placeholder="API Key"
                                    className={`${DARK_FIELD_CLASS} pr-9`}
                                  />
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setRevealedApiKeys((previous) => ({
                                        ...previous,
                                        [provider.id]: !previous[provider.id],
                                      }))
                                    }
                                    className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-1 hover:bg-white/10"
                                  >
                                    {revealedApiKeys[provider.id] ? (
                                      <EyeOff className="h-4 w-4 text-text-muted" />
                                    ) : (
                                      <Eye className="h-4 w-4 text-text-muted" />
                                    )}
                                  </button>
                                </div>
                              </label>
                            </div>

                            {renderProviderDiscoveryPanel({
                              providerKey: providerDiscoveryKey,
                              providerIndex: index,
                              discovery,
                              onPull: () => requestCustomProviderModels(provider, index, 'pull'),
                            })}

                          </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                  ) : null}
                </div>

                <div className="flex items-center justify-end gap-3 border-t border-white/10 px-4 py-3">
                  {saveFeedback && (
                    <span className="rounded-lg border border-emerald-400/25 bg-emerald-500/8 px-3 py-1.5 text-xs font-medium text-emerald-200/85">
                      {saveFeedback}
                    </span>
                  )}
                  <button
                    disabled={checkingKey}
                    onClick={() => void handleSave(false)}
                    className={`rounded-lg border px-4 py-2 text-xs font-semibold transition-colors ${
                      saveFeedback
                        ? 'border-emerald-400/35 bg-emerald-500/10 text-emerald-200 hover:bg-emerald-500/14'
                        : 'border-accent/45 bg-accent/12 text-accent hover:bg-accent/18'
                    }`}
                  >
                    {checkingKey ? t('settings.huayiKeyChecking') : saveFeedback ? '已保存' : t('common.save')}
                  </button>
                </div>
              </>
            )}

            {activeCategory === 'cli' && (
              <CliEngineSettings
                onProviderReady={(provider) => {
                  const next = [
                    ...localCustomProviders.filter((item) => item.id !== provider.id),
                    provider,
                  ];
                  setLocalCustomProviders(next);
                  setCustomApiProviders(next.map(ensureDefaultCustomProviderModels));
                }}
                onProviderEnabled={(providerId, enabled) => {
                  setLocalProviderEnabled((previous) => ({ ...previous, [providerId]: enabled }));
                  setProviderEnabled(providerId, enabled);
                }}
              >
                {renderDreaminaCliPanel()}
                {renderLibtvCliPanel()}
              </CliEngineSettings>
            )}

            {activeCategory === 'appearance' && (
              <>
                <div className="px-6 py-5 border-b border-border-dark">
                  <h2 className="text-lg font-semibold text-text-dark">
                    {t('settings.appearance')}
                  </h2>
                </div>

                <div className="ui-scrollbar flex-1 space-y-4 overflow-y-auto p-6">
                  <div className="rounded-lg border border-border-dark bg-bg-dark p-4">
                    <h3 className="text-sm font-medium text-text-dark">
                      {t('settings.radiusPreset')}
                    </h3>
                    <p className="mt-1 text-xs text-text-muted">
                      {t('settings.radiusPresetDesc')}
                    </p>
                    <div className="mt-3">
                      <UiSelect
                        value={localUiRadiusPreset}
                        onChange={(event) =>
                          setLocalUiRadiusPreset(event.target.value as typeof localUiRadiusPreset)
                        }
                        className="h-9 text-sm"
                      >
                        <option value="compact">{t('settings.radiusCompact')}</option>
                        <option value="default">{t('settings.radiusDefault')}</option>
                        <option value="large">{t('settings.radiusLarge')}</option>
                      </UiSelect>
                    </div>
                  </div>

                  <div className="rounded-lg border border-border-dark bg-bg-dark p-4">
                    <h3 className="text-sm font-medium text-text-dark">
                      {t('settings.themeTone')}
                    </h3>
                    <p className="mt-1 text-xs text-text-muted">
                      {t('settings.themeToneDesc')}
                    </p>
                    <div className="mt-3">
                      <UiSelect
                        value={localThemeTonePreset}
                        onChange={(event) =>
                          setLocalThemeTonePreset(event.target.value as typeof localThemeTonePreset)
                        }
                        className="h-9 text-sm"
                      >
                        <option value="neutral">{t('settings.toneNeutral')}</option>
                        <option value="warm">{t('settings.toneWarm')}</option>
                        <option value="cool">{t('settings.toneCool')}</option>
                      </UiSelect>
                    </div>
                  </div>

                  <div className="rounded-lg border border-border-dark bg-bg-dark p-4">
                    <h3 className="text-sm font-medium text-text-dark">
                      {t('settings.edgeRoutingMode')}
                    </h3>
                    <p className="mt-1 text-xs text-text-muted">
                      {t('settings.edgeRoutingModeDesc')}
                    </p>
                    <div className="mt-3 grid gap-2 md:grid-cols-3">
                      {EDGE_ROUTING_OPTIONS.map((option) => {
                        const active = localCanvasEdgeRoutingMode === option.value;
                        return (
                          <button
                            key={option.value}
                            type="button"
                            onClick={() => setLocalCanvasEdgeRoutingMode(option.value)}
                            className={`group rounded-xl border p-3 text-left transition-colors ${
                              active
                                ? 'border-accent/55 bg-accent/12 text-white'
                                : 'border-white/10 bg-white/[0.025] text-white/62 hover:border-accent/35 hover:bg-white/[0.045]'
                            }`}
                          >
                            <div className="mb-2 flex items-center justify-between">
                              <span className="text-xs font-semibold">{t(option.labelKey)}</span>
                              <span className={`h-2 w-2 rounded-full ${active ? 'bg-accent' : 'bg-white/18'}`} />
                            </div>
                            <svg viewBox="0 0 140 52" className="h-12 w-full overflow-visible">
                              <circle cx="8" cy="31" r="4" className={active ? 'fill-accent' : 'fill-white/35'} />
                              <circle cx="132" cy="31" r="4" className={active ? 'fill-accent' : 'fill-white/35'} />
                              <path
                                d={option.path}
                                fill="none"
                                stroke="currentColor"
                                strokeLinecap="round"
                                strokeLinejoin="round"
                                strokeWidth="3"
                                className={active ? 'text-accent' : 'text-white/32 group-hover:text-white/48'}
                              />
                              {option.value === 'smartOrthogonal' ? (
                                <rect
                                  x="58"
                                  y="14"
                                  width="24"
                                  height="18"
                                  rx="5"
                                  className="fill-white/8 stroke-white/14"
                                />
                              ) : null}
                            </svg>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div className="rounded-lg border border-border-dark bg-bg-dark p-4">
                    <h3 className="text-sm font-medium text-text-dark">
                      {t('settings.accentColor')}
                    </h3>
                    <p className="mt-1 text-xs text-text-muted">
                      {t('settings.accentColorDesc')}
                    </p>
                    <div className="mt-3 flex items-center gap-2">
                      <input
                        type="color"
                        value={localAccentColor}
                        onChange={(event) => setLocalAccentColor(event.target.value)}
                        className="h-9 w-12 rounded border border-border-dark bg-surface-dark p-1"
                      />
                      <input
                        value={localAccentColor}
                        onChange={(event) => setLocalAccentColor(event.target.value)}
                        placeholder="#3B82F6"
                        className="h-9 flex-1 rounded border border-border-dark bg-surface-dark px-3 text-sm text-text-dark outline-none placeholder:text-text-muted"
                      />
                      <button
                        type="button"
                        className="inline-flex h-9 items-center justify-center rounded border border-border-dark bg-surface-dark px-3 text-xs text-text-dark transition-colors hover:bg-bg-dark"
                        onClick={() => setLocalAccentColor('#3B82F6')}
                      >
                        {t('settings.resetAccentColor')}
                      </button>
                    </div>
                  </div>
                </div>

                <div className="flex justify-end border-t border-border-dark px-6 py-4">
                  <button
                    onClick={() => handleSave()}
                    className="rounded bg-accent px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-accent/80"
                  >
                    {t('common.save')}
                  </button>
                </div>
              </>
            )}

            {activeCategory === 'general' && (
              <>
                <div className="border-b border-border-dark px-6 py-5">
                  <h2 className="text-lg font-semibold text-text-dark">{t('settings.general')}</h2>
                </div>

                <div className="ui-scrollbar flex-1 space-y-4 overflow-y-auto bg-[#0b0c10] p-6">
                  <div className="space-y-3">
                    <div className="rounded-lg border border-border-dark bg-[#101116] p-4">
                      <div className="flex items-center justify-between gap-3">
                        <button
                          type="button"
                          className="flex min-w-0 items-center gap-2 text-left text-sm font-medium text-text-dark"
                          onClick={() => setCollapsedWorkflowRules((previous) => ({
                            ...previous,
                            storyboardPrompt: !(previous.storyboardPrompt ?? false),
                          }))}
                        >
                          <span className="flex h-5 w-5 items-center justify-center rounded border border-white/12 bg-white/[0.06] text-xs text-white/70">
                            {collapsedWorkflowRules.storyboardPrompt ? '+' : '-'}
                          </span>
                          分镜提示词规则
                        </button>
                        <button
                          type="button"
                          className="shrink-0 rounded border border-border-dark bg-surface-dark px-3 py-1.5 text-xs text-text-dark transition-colors hover:bg-bg-dark"
                          onClick={() => setLocalStoryboardPromptRule(DEFAULT_STORYBOARD_PROMPT_RULE)}
                        >
                          恢复默认
                        </button>
                      </div>
                      {!collapsedWorkflowRules.storyboardPrompt ? (
                        <textarea
                          value={localStoryboardPromptRule}
                          onChange={(event) => setLocalStoryboardPromptRule(event.target.value)}
                          rows={9}
                          className="mt-3 w-full resize-y rounded-lg border border-white/10 bg-[#0d0e12] px-2.5 py-2 text-xs leading-relaxed text-white outline-none placeholder:text-white/25 focus:border-accent/70 [color-scheme:dark]"
                        />
                      ) : null}
                    </div>

                    <div className="rounded-lg border border-border-dark bg-[#101116] p-4">
                      <div className="flex items-center justify-between gap-3">
                        <button
                          type="button"
                          className="flex min-w-0 items-center gap-2 text-left text-sm font-medium text-text-dark"
                          onClick={() => setCollapsedWorkflowRules((previous) => ({
                            ...previous,
                            videoPrompt: !(previous.videoPrompt ?? false),
                          }))}
                        >
                          <span className="flex h-5 w-5 items-center justify-center rounded border border-white/12 bg-white/[0.06] text-xs text-white/70">
                            {collapsedWorkflowRules.videoPrompt ? '+' : '-'}
                          </span>
                          视频提示词规则
                        </button>
                        <button
                          type="button"
                          className="shrink-0 rounded border border-border-dark bg-surface-dark px-3 py-1.5 text-xs text-text-dark transition-colors hover:bg-bg-dark"
                          onClick={() => setLocalVideoPromptRule(DEFAULT_VIDEO_PROMPT_RULE)}
                        >
                          恢复默认
                        </button>
                      </div>
                      {!collapsedWorkflowRules.videoPrompt ? (
                        <textarea
                          value={localVideoPromptRule}
                          onChange={(event) => setLocalVideoPromptRule(event.target.value)}
                          rows={7}
                          className="mt-3 w-full resize-y rounded-lg border border-white/10 bg-[#0d0e12] px-2.5 py-2 text-xs leading-relaxed text-white outline-none placeholder:text-white/25 focus:border-accent/70 [color-scheme:dark]"
                        />
                      ) : null}
                    </div>
                  </div>

                  <div className="rounded-lg border border-border-dark bg-[#101116] p-4">
                    <div className="mb-4 flex items-start justify-between gap-3">
                      <div>
                        <h3 className="text-sm font-medium text-text-dark">图片预设提示词</h3>
                        <p className="mt-1 text-xs text-text-muted">
                          修改图片卡片右键/快捷菜单里的预设提示词；保存后立即生效，数据只保存在本机设置里。
                        </p>
                      </div>
                      <div className="flex shrink-0 items-center gap-2">
                        <button
                          type="button"
                          className="rounded border border-border-dark bg-surface-dark px-3 py-1.5 text-xs text-text-dark transition-colors hover:bg-bg-dark"
                          onClick={() => {
                            setLocalImagePromptPresetOverrides({});
                            setImagePromptPresetOverrides({});
                            setSaveFeedback('已恢复默认图片预设');
                          }}
                        >
                          全部恢复默认
                        </button>
                      </div>
                    </div>

                    <div className="space-y-4">
                      {DEFAULT_PROMPT_PRESET_GROUPS.map((group) => {
                        const GroupIcon = group.icon;
                        const isGroupCollapsed = collapsedPresetGroups[group.id] ?? true;
                        return (
                          <div key={group.id} className="rounded-xl border border-white/10 bg-[#101116] p-3">
                            <button
                              type="button"
                              className="mb-3 flex w-full items-center gap-2 rounded-lg px-1 py-1 text-left transition-colors hover:bg-white/[0.04]"
                              onClick={() => setCollapsedPresetGroups((previous) => ({
                                ...previous,
                                [group.id]: !(previous[group.id] ?? true),
                              }))}
                            >
                              <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded border border-white/10 bg-white/[0.05] text-xs font-bold text-white/70">
                                {isGroupCollapsed ? '+' : '-'}
                              </span>
                              <GroupIcon className="h-4 w-4 text-accent" />
                              <div>
                                <div className="text-xs font-semibold text-white/85">{group.title}</div>
                                <div className="text-[11px] text-white/42">{group.description}</div>
                              </div>
                            </button>

                            {!isGroupCollapsed ? <div className="space-y-3">
                              {group.items.map((item) => {
                                const override = localImagePromptPresetOverrides[item.id] ?? {};
                                const title = override.title ?? item.title;
                                const description = override.description ?? item.description ?? '';
                                const prompt = override.prompt ?? item.prompt;
                                const isItemCollapsed = collapsedPresetItems[item.id] ?? true;

                                return (
                                  <div key={item.id} className="rounded-lg border border-white/10 bg-[#111217] p-3">
                                    <div className="mb-2 flex items-center justify-between gap-2">
                                      <button
                                        type="button"
                                        className="flex min-w-0 flex-1 items-center gap-2 rounded px-1 py-1 text-left transition-colors hover:bg-white/[0.04]"
                                        onClick={() => setCollapsedPresetItems((previous) => ({
                                          ...previous,
                                          [item.id]: !(previous[item.id] ?? true),
                                        }))}
                                      >
                                        <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded border border-white/10 bg-white/[0.05] text-xs font-bold text-white/70">
                                          {isItemCollapsed ? '+' : '-'}
                                        </span>
                                        <span className="min-w-0 truncate text-[11px] font-semibold text-white/70">
                                          {title}
                                          <span className="ml-2 text-white/36">{item.id}</span>
                                        </span>
                                      </button>
                                      <button
                                        type="button"
                                        className="shrink-0 rounded border border-white/10 px-2 py-1 text-[11px] text-white/55 transition-colors hover:bg-white/[0.06] hover:text-white"
                                        onClick={() => resetImagePromptPresetOverride(item.id)}
                                      >
                                        恢复默认
                                      </button>
                                    </div>

                                    {!isItemCollapsed ? <>
                                    <div className="grid grid-cols-2 gap-2">
                                      <label className="text-[11px] text-white/50">
                                        标题
                                        <input
                                          value={title}
                                          onChange={(event) => updateImagePromptPresetOverride(item.id, { title: event.target.value })}
                                          className={DARK_FIELD_SMALL_CLASS}
                                        />
                                      </label>
                                      <label className="text-[11px] text-white/50">
                                        说明
                                        <input
                                          value={description}
                                          onChange={(event) => updateImagePromptPresetOverride(item.id, { description: event.target.value })}
                                          className={DARK_FIELD_SMALL_CLASS}
                                        />
                                      </label>
                                    </div>

                                    <label className="mt-2 block text-[11px] text-white/50">
                                      提示词
                                      <textarea
                                        value={prompt}
                                        onChange={(event) => updateImagePromptPresetOverride(item.id, { prompt: event.target.value })}
                                        rows={4}
                                        className="mt-1 w-full resize-y rounded-lg border border-white/10 bg-[#0d0e12] px-2.5 py-2 text-xs leading-relaxed text-white outline-none placeholder:text-white/25 focus:border-accent/70 [color-scheme:dark]"
                                      />
                                    </label>
                                    </> : null}
                                  </div>
                                );
                              })}
                            </div> : null}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                </div>

                <div className="flex justify-end border-t border-border-dark px-6 py-4">
                  <button
                    onClick={() => handleSave()}
                    className="rounded bg-accent px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-accent/80"
                  >
                    {t('common.save')}
                  </button>
                </div>
              </>
            )}

            {activeCategory === 'system' && (
              <>
                <div className="border-b border-border-dark px-6 py-5">
                  <h2 className="text-lg font-semibold text-text-dark">系统设置</h2>
                </div>

                <div className="ui-scrollbar flex-1 space-y-4 overflow-y-auto bg-[#0b0c10] p-6">
                  <SettingsCheckboxCard
                    checked={localIgnoreAtTagWhenCopyingAndGenerating}
                    onCheckedChange={setLocalIgnoreAtTagWhenCopyingAndGenerating}
                    title={t('settings.ignoreAtTagWhenCopyingAndGenerating')}
                    description={t('settings.ignoreAtTagWhenCopyingAndGeneratingDesc')}
                  />

                  <SettingsCheckboxCard
                    checked={localUseUploadFilenameAsNodeTitle}
                    onCheckedChange={setLocalUseUploadFilenameAsNodeTitle}
                    title={t('settings.useUploadFilenameAsNodeTitle')}
                    description={t('settings.useUploadFilenameAsNodeTitleDesc')}
                  />

                  <div className="rounded-lg border border-border-dark bg-[#101116] p-4">
                    <div className="mb-3">
                      <h3 className="text-sm font-medium text-text-dark">{t('settings.downloadPresetPaths')}</h3>
                      <p className="mt-1 text-xs text-text-muted">{t('settings.downloadPresetPathsDesc')}</p>
                    </div>

                    <div className="mb-2 flex items-center gap-2">
                      <input
                        value={localDownloadPathInput}
                        onChange={(event) => setLocalDownloadPathInput(event.target.value)}
                        placeholder={t('settings.downloadPathPlaceholder')}
                        className="h-9 flex-1 rounded border border-border-dark bg-surface-dark px-3 text-sm text-text-dark outline-none placeholder:text-text-muted"
                      />
                      <button
                        type="button"
                        className="inline-flex h-9 items-center justify-center rounded border border-border-dark bg-surface-dark px-3 text-xs text-text-dark transition-colors hover:bg-bg-dark"
                        onClick={handleAddDownloadPathFromInput}
                      >
                        <Plus className="mr-1 h-3.5 w-3.5" />
                        {t('settings.addPath')}
                      </button>
                      <button
                        type="button"
                        className="inline-flex h-9 items-center justify-center rounded border border-border-dark bg-surface-dark px-3 text-xs text-text-dark transition-colors hover:bg-bg-dark"
                        onClick={() => { void handlePickDownloadPath(); }}
                      >
                        <FolderOpen className="mr-1 h-3.5 w-3.5" />
                        {t('settings.chooseFolder')}
                      </button>
                    </div>

                    <div className="space-y-1">
                      {localDownloadPresetPaths.length > 0 ? (
                        localDownloadPresetPaths.map((path) => (
                          <div key={path} className="flex items-center gap-2 rounded border border-border-dark bg-surface-dark px-2 py-1.5">
                            <span className="truncate text-xs text-text-dark">{path}</span>
                            <button
                              type="button"
                              className="ml-auto inline-flex h-6 w-6 items-center justify-center rounded text-text-muted transition-colors hover:bg-bg-dark hover:text-text-dark"
                              onClick={() => handleRemoveDownloadPath(path)}
                              title={t('common.delete')}
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        ))
                      ) : (
                        <div className="text-xs text-text-muted">{t('settings.noDownloadPresetPaths')}</div>
                      )}
                    </div>
                  </div>
                </div>

                <div className="flex justify-end border-t border-border-dark px-6 py-4">
                  <button
                    onClick={() => handleSave()}
                    className="rounded bg-accent px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-accent/80"
                  >
                    {t('common.save')}
                  </button>
                </div>
              </>
            )}

            {activeCategory === 'about' && (
              <>
                <div className="px-6 py-5 border-b border-border-dark">
                  <h2 className="text-lg font-semibold text-text-dark">
                    {t('settings.about')}
                  </h2>
                </div>

                <div className="ui-scrollbar flex-1 space-y-4 overflow-y-auto p-6">
                  <div className="rounded-lg bg-white/[0.025] p-4">
                    <div className="flex items-start gap-4">
                      <img
                        src="/app-icon.png"
                        alt={t('settings.aboutAppName')}
                        className="h-14 w-14 rounded-lg object-cover"
                      />
                      <div className="min-w-0 flex-1">
                        <a
                          href="https://github.com"
                          target="_blank"
                          rel="noreferrer"
                          className="text-base font-semibold text-accent hover:underline"
                        >
                          {t('settings.aboutAppName')}
                        </a>
                        <p className="mt-1 text-sm text-text-muted">
                          {t('settings.aboutIntro')}
                        </p>
                      </div>
                    </div>
                  </div>

                  <div className="rounded-lg bg-white/[0.025] p-4 text-sm">
                    <p className="text-text-dark">
                      {t('settings.aboutVersionLabel')}: <span className="text-text-muted">{appVersion || '-'}</span>
                    </p>
                  </div>

                  <div className="space-y-3">
                    <SettingsCheckboxCard
                      checked={localAutoCheckAppUpdateOnLaunch}
                      onCheckedChange={setLocalAutoCheckAppUpdateOnLaunch}
                      title={t('settings.autoCheckUpdateOnLaunch')}
                      description=""
                    />
                    <SettingsCheckboxCard
                      checked={localEnableUpdateDialog}
                      onCheckedChange={setLocalEnableUpdateDialog}
                      title={t('settings.enableUpdateDialog')}
                      description=""
                    />
                    <div className="pt-1">
                      <button
                        type="button"
                        onClick={() => {
                          void handleCheckUpdate();
                        }}
                        className="rounded border border-border-dark bg-surface-dark px-3 py-2 text-sm text-text-dark transition-colors hover:bg-bg-dark disabled:cursor-not-allowed disabled:opacity-50"
                        disabled={checkUpdateStatus === 'checking'}
                      >
                        {checkUpdateStatus === 'checking'
                          ? t('settings.checkingUpdate')
                          : t('settings.checkUpdateNow')}
                      </button>
                      {checkUpdateStatus !== '' && (
                        <p className="mt-2 text-xs text-text-muted">
                          {checkUpdateStatus === 'has-update' && t('settings.checkUpdateHasUpdate')}
                          {checkUpdateStatus === 'up-to-date' && t('settings.checkUpdateUpToDate')}
                          {checkUpdateStatus === 'failed' && t('settings.checkUpdateFailed')}
                          {checkUpdateStatus === 'checking' && t('settings.checkingUpdate')}
                        </p>
                      )}
                    </div>
                  </div>

                  <div className="space-y-4 border-t border-white/10 pt-4">
                    <section className="overflow-hidden rounded-2xl border border-white/10 bg-[#0f1722]/72 p-4 shadow-[0_18px_54px_rgba(0,0,0,0.22)]">
                      <div className="mb-3 flex items-center gap-2">
                        <span className="h-2 w-2 rounded-full bg-accent shadow-[0_0_16px_rgba(59,130,246,0.75)]" />
                        <h3 className="text-sm font-semibold text-white/92">使用说明</h3>
                      </div>
                      <div className="space-y-3 text-[12px] leading-6 text-white/62">
                        <p>请确保已正确填写 AI API 密钥，生成失败时可先在设置页测试连接。</p>
                        <p>如遇 500、502、503、504 多为服务繁忙；429、401、403 请检查额度、密钥或权限。</p>
                        <p>更新安装包可通过版本弹窗下载安装，也可前往官方发布页面下载。</p>
                        <p>建议更新前保存当前画布，避免未保存内容丢失。</p>
                      </div>
                    </section>

                    <section className="overflow-hidden rounded-2xl border border-white/10 bg-[#0f1722]/72 p-4 shadow-[0_18px_54px_rgba(0,0,0,0.22)]">
                      <div className="mb-3 flex items-center gap-2">
                        <span className="h-2 w-2 rounded-full bg-accent shadow-[0_0_16px_rgba(59,130,246,0.75)]" />
                        <h3 className="text-sm font-semibold text-white/92">联系我们</h3>
                      </div>
                      <p className="text-[12px] leading-6 text-white/62">
                        加入用户交流群，获取使用帮助、版本更新和问题反馈支持。
                      </p>
                      <div className="mt-3 flex flex-wrap items-center gap-2 px-0 py-1">
                        <span className="text-[12px] font-medium text-white/72">QQ群</span>
                        <span className="select-all font-mono text-sm font-semibold text-white">
                          1051302466
                        </span>
                      </div>
                    </section>
                  </div>
                </div>

                <div className="flex justify-end border-t border-border-dark px-6 py-4">
                  <div className="flex gap-2">
                    <button
                      onClick={onClose}
                      className="rounded border border-border-dark px-4 py-2 text-sm font-medium text-text-dark transition-colors hover:bg-bg-dark"
                    >
                      {t('common.close')}
                    </button>
                    <button
                      onClick={() => handleSave()}
                      className="rounded bg-accent px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-accent/80"
                    >
                      {t('common.save')}
                    </button>
                  </div>
                </div>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
