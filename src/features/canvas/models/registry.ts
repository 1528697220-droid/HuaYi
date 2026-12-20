import type {
  ImageModelDefinition,
  MediaModelDefinition,
  ModelProviderDefinition,
  TextModelDefinition,
  VideoModelDefinition,
  AudioModelDefinition,
  ResolutionOption,
  ImageModelRuntimeContext,
  VideoModelRuntimeContext,
  VideoDurationRange,
  ExtraParamDefinition,
} from './types';
import i18n from '@/i18n';
import { normalizeImageQuality } from './imageQuality';
import {
  isProviderEnabled,
  isProviderModelEnabled,
  recommendCustomApiInterfaceTemplates,
  type CustomApiInterfaceTemplateId,
  type CustomApiMediaType,
  type CustomApiModelVariant,
  type CustomApiProvider,
} from '@/stores/settingsStore';
import { resolveNameLockedResolutions, resolveVideoModelCapability } from './videoCapabilities';
import type { ModelPricingDefinition } from '@/features/canvas/pricing/types';
import { JIK_BASE_URL } from './providers/jik';
import { getJikVariant } from './media/jik/spec';

const providerModules = import.meta.glob<{ provider: ModelProviderDefinition }>(
  './providers/*.ts',
  { eager: true }
);
const modelModules = import.meta.glob<{
  textModel?: TextModelDefinition;
  textModels?: TextModelDefinition[];
  imageModel?: ImageModelDefinition;
  imageModels?: ImageModelDefinition[];
  videoModel?: VideoModelDefinition;
  videoModels?: VideoModelDefinition[];
  audioModel?: AudioModelDefinition;
  audioModels?: AudioModelDefinition[];
}>(
  './media/**/*.ts',
  { eager: true }
);

const REMOVED_BUILTIN_PROVIDER_IDS = new Set<string>([
  'wawazz',
  'tokenmix',
  'runapi',
  'grsai',
  'jik',
]);

const providers: ModelProviderDefinition[] = Object.values(providerModules)
  .map((module) => module.provider)
  .filter((provider): provider is ModelProviderDefinition => Boolean(provider))
  .filter((provider) => !REMOVED_BUILTIN_PROVIDER_IDS.has(provider.id))
  .sort((a, b) => a.id.localeCompare(b.id));

const allModels: MediaModelDefinition[] = Object.values(modelModules)
  .flatMap((module) => [
    ...(module.textModels ?? []),
    ...(module.imageModels ?? []),
    ...(module.videoModels ?? []),
    ...(module.audioModels ?? []),
    ...(module.textModel ? [module.textModel] : []),
    ...(module.imageModel ? [module.imageModel] : []),
    ...(module.videoModel ? [module.videoModel] : []),
    ...(module.audioModel ? [module.audioModel] : []),
  ])
  .filter((model): model is MediaModelDefinition => Boolean(model))
  .filter((model) => !REMOVED_BUILTIN_PROVIDER_IDS.has(model.providerId))
  .sort((a, b) => a.id.localeCompare(b.id));

const textModels = allModels.filter(
  (model): model is TextModelDefinition => model.mediaType === 'text'
);
const imageModels = allModels.filter(
  (model): model is ImageModelDefinition => model.mediaType === 'image'
);
const videoModels = allModels.filter(
  (model): model is VideoModelDefinition => model.mediaType === 'video'
);
const audioModels = allModels.filter(
  (model): model is AudioModelDefinition => model.mediaType === 'audio'
);

function withResolvedVideoCapability(model: VideoModelDefinition): VideoModelDefinition {
  const requestModel = model.resolveRequest({ referenceImageCount: 0 }).requestModel;
  const capability = resolveVideoModelCapability({
    modelId: model.id,
    requestModel,
    displayName: model.displayName,
    providerId: model.providerId,
  });
  if (capability.source !== 'rule') {
    return {
      ...model,
      inputLimits: model.inputLimits ?? capability.inputLimits,
    };
  }
  return {
    ...model,
    capabilities: model.capabilities ?? capability.capabilities,
    generationModes: model.generationModes ?? capability.generationModes,
    defaultGenerationMode: model.defaultGenerationMode ?? capability.defaultGenerationMode,
    defaultDurationSeconds: model.defaultDurationSeconds ?? capability.defaultDurationSeconds,
    minDurationSeconds: model.minDurationSeconds ?? capability.minDurationSeconds,
    maxDurationSeconds: model.maxDurationSeconds ?? capability.maxDurationSeconds,
    durationStepSeconds: model.durationStepSeconds ?? capability.durationStepSeconds,
    resolutions: model.resolutions ?? capability.resolutions,
    inputLimits: model.inputLimits ?? capability.inputLimits,
  };
}


const DEFAULT_CUSTOM_ASPECT_RATIOS = [
  { value: '1:1', label: '1:1' },
  { value: '3:2', label: '3:2' },
  { value: '2:3', label: '2:3' },
  { value: '4:3', label: '4:3' },
  { value: '3:4', label: '3:4' },
  { value: '5:4', label: '5:4' },
  { value: '4:5', label: '4:5' },
  { value: '16:9', label: '16:9' },
  { value: '9:16', label: '9:16' },
  { value: '2:1', label: '2:1' },
  { value: '1:2', label: '1:2' },
  { value: '21:9', label: '21:9' },
  { value: '9:21', label: '9:21' },
];

const DEFAULT_CUSTOM_RESOLUTIONS = [
  { value: '1K', label: '1K' },
  { value: '2K', label: '2K' },
  { value: '4K', label: '4K' },
];

interface CustomModelPreset {
  huayiRatios?: string[];
  huayiRefs?: number[];
  imageParams?: { quality?: string[]; outputFormat?: string[] };
  model: string;
  displayName: string;
  requestModel?: string;
  capabilities?: string[];
  generationModes?: Array<{ value: string; label: string }>;
  defaultGenerationMode?: string;
  defaultDurationSeconds?: number;
  minDurationSeconds?: number;
  maxDurationSeconds?: number;
  durationStepSeconds?: number;
  /** 本站售价（元）与计价单位；只有内置「华艺 API」带。 */
  priceYuan?: number;
  priceUnit?: 'second' | 'image' | 'run';
  /** 多分辨率档位；合并后的华艺模型才有，每档自带上游 id 与价格。 */
  variants?: CustomApiModelVariant[];
}

type TemplateMediaType = 'image' | 'text' | 'video' | 'audio';

const MODEL_TEMPLATE_VENDOR_PREFIXES = new Set([
  'agnes',
  'ai',
  'api',
  'apimart',
  'ark',
  'byte',
  'bytedance',
  'custom',
  'doubao',
  'dreamina',
  'grsai',
  'huiqu',
  'jimeng',
  'jianying',
  'mart',
  'run',
  'runapi',
  'runninghub',
  'tokenmix',
  'token',
  'mix',
  'volc',
  'volces',
  'volcengine',
]);

const TEMPLATE_CONNECTION_PARAM_PREFIX = 'custom_provider_';

function normalizeModelTemplateToken(value: string | null | undefined): string {
  return (value ?? '').toLowerCase().replace(/[^a-z0-9]+/gu, '');
}

function buildModelTemplateTokens(value: string | null | undefined): string[] {
  const raw = (value ?? '').trim().toLowerCase();
  if (!raw) {
    return [];
  }

  const withoutProvider = raw.replace(/^[^/]+\//u, '');
  const wordParts = withoutProvider.split(/[^a-z0-9]+/u).filter(Boolean);
  const withoutVendorPrefix = [...wordParts];
  while (withoutVendorPrefix.length > 1 && MODEL_TEMPLATE_VENDOR_PREFIXES.has(withoutVendorPrefix[0])) {
    withoutVendorPrefix.shift();
  }

  const normalized = [
    normalizeModelTemplateToken(raw),
    normalizeModelTemplateToken(withoutProvider),
    normalizeModelTemplateToken(withoutVendorPrefix.join('')),
  ];

  const anchorMatch = withoutProvider.match(
    /(seedance|seedream|gemini|gpt[-_\s]*image|midjourney|nanobanana|nano[-_\s]*banana|banana|veo|wan|kling|hailuo|grok|suno|tts|deepseek|qwen|doubao)[a-z0-9._\-\s/]*/u
  );
  if (anchorMatch?.[0]) {
    normalized.push(normalizeModelTemplateToken(anchorMatch[0].replace(/^doubao[^a-z0-9]*seedance/u, 'seedance')));
  }

  return Array.from(new Set(normalized.filter((token) => token.length >= 3)));
}

function getBuiltInTemplateModels(mediaType: TemplateMediaType): MediaModelDefinition[] {
  switch (mediaType) {
    case 'image':
      return imageModels;
    case 'video':
      return videoModels;
    case 'audio':
      return audioModels;
    case 'text':
    default:
      return textModels;
  }
}

function getModelTemplateIdentifiers(model: MediaModelDefinition): string[] {
  const requestModel = model.resolveRequest({ referenceImageCount: 0 }).requestModel;
  return [
    model.id,
    model.displayName,
    requestModel,
    requestModel.replace(/^[^/]+\//u, ''),
    ...(model.providerModelIds ?? []),
  ];
}

function scoreTemplateTokenMatch(customToken: string, templateToken: string): number {
  if (!customToken || !templateToken) {
    return 0;
  }
  if (customToken === templateToken) {
    return 100;
  }
  if (customToken.length >= 6 && templateToken.length >= 6) {
    if (customToken.includes(templateToken)) {
      return 70 + Math.min(templateToken.length, 20);
    }
    if (templateToken.includes(customToken)) {
      return 65 + Math.min(customToken.length, 20);
    }
  }
  return 0;
}

function findBuiltInModelTemplate(
  mediaType: TemplateMediaType,
  preset: CustomModelPreset
): MediaModelDefinition | undefined {
  const customTokens = [
    ...buildModelTemplateTokens(preset.model),
    ...buildModelTemplateTokens(preset.displayName),
    ...buildModelTemplateTokens(resolveCustomRequestModel(preset)),
  ];
  if (customTokens.length === 0) {
    return undefined;
  }

  let bestMatch: { model: MediaModelDefinition; score: number } | undefined;
  for (const model of getBuiltInTemplateModels(mediaType)) {
    const templateTokens = getModelTemplateIdentifiers(model).flatMap(buildModelTemplateTokens);
    let score = 0;
    for (const customToken of customTokens) {
      for (const templateToken of templateTokens) {
        score = Math.max(score, scoreTemplateTokenMatch(customToken, templateToken));
      }
    }
    if (score <= 0) {
      continue;
    }

    const extraParamBonus = (model.extraParamsSchema?.length ?? 0) > 0 ? 24 : 0;
    const richVideoBonus =
      model.mediaType === 'video' && ((model as VideoModelDefinition).generationModes?.length ?? 0) > 0 ? 8 : 0;
    const finalScore = score + extraParamBonus + richVideoBonus;
    if (!bestMatch || finalScore > bestMatch.score) {
      bestMatch = { model, score: finalScore };
    }
  }

  return bestMatch?.model;
}

function cloneExtraParamsSchema(schema: ExtraParamDefinition[] | undefined): ExtraParamDefinition[] | undefined {
  if (!schema?.length) {
    return undefined;
  }
  return schema.map((definition) => ({
    ...definition,
    options: definition.options?.map((option) => ({ ...option })),
  }));
}

function resolveTemplateExtraParamDefaults(
  template: MediaModelDefinition | undefined
): Record<string, unknown> {
  if (!template?.extraParamsSchema?.length) {
    return {};
  }

  const defaults: Record<string, unknown> = {};
  for (const definition of template.extraParamsSchema) {
    if (definition.key.startsWith(TEMPLATE_CONNECTION_PARAM_PREFIX)) {
      continue;
    }
    if (template.defaultExtraParams && Object.prototype.hasOwnProperty.call(template.defaultExtraParams, definition.key)) {
      defaults[definition.key] = template.defaultExtraParams[definition.key];
    } else if (definition.defaultValue !== undefined) {
      defaults[definition.key] = definition.defaultValue;
    }
  }
  return defaults;
}

function resolveTemplateExtraParamsSchema(
  template: MediaModelDefinition | undefined
): ExtraParamDefinition[] | undefined {
  return cloneExtraParamsSchema(template?.extraParamsSchema);
}

function shouldInheritTemplateExtraParams(
  provider: CustomApiProvider,
  preset: CustomModelPreset
): boolean {
  // 华艺 API 走本站 3088 网关，网关只吃固定字段（model/prompt/size/seconds/ratio…），
  // 继承来的 mart / 各渠道专属参数（mart_model_variant、output_format、background…）
  // 既不会被上游识别，还会串到别的模型上，所以华艺一律不继承模板参数。
  if (provider.id === 'custom-huayi') {
    return false;
  }
  const requestModel = resolveCustomRequestModel(preset).toLowerCase();
  const providerText = `${provider.name} ${provider.baseUrl}`.toLowerCase();
  if (/tokenmix/u.test(providerText)) {
    return false;
  }
  return !/seedance[-_./ ]?2(?:\.0)?$/u.test(requestModel);
}

function resolveCustomExtraParamsSchema(
  provider: CustomApiProvider,
  preset: CustomModelPreset,
  template: MediaModelDefinition | undefined
): ExtraParamDefinition[] | undefined {
  return shouldInheritTemplateExtraParams(provider, preset)
    ? resolveTemplateExtraParamsSchema(template)
    : undefined;
}

function resolveCustomTemplateDefaults(
  provider: CustomApiProvider,
  preset: CustomModelPreset,
  template: MediaModelDefinition | undefined
): Record<string, unknown> {
  return shouldInheritTemplateExtraParams(provider, preset)
    ? resolveTemplateExtraParamDefaults(template)
    : {};
}

const BUILT_IN_PROVIDER_ALIASES = [
  'mart',
  'apimart',
  'api-mart',
  'api mart',
];

function normalizeProviderAlias(value: string | null | undefined): string {
  return (value ?? '')
    .trim()
    .toLowerCase()
    .replace(/^custom[-_\s]*/u, '')
    .replace(/[^a-z0-9]+/g, '');
}

function isBuiltInProviderDuplicate(provider: CustomApiProvider): boolean {
  const providerTokens = [
    provider.id,
    provider.name,
  ].map(normalizeProviderAlias);
  return BUILT_IN_PROVIDER_ALIASES
    .map(normalizeProviderAlias)
    .some((alias) => alias && providerTokens.some((token) => token === alias));
}

function getConfiguredCustomProviders(
  customProviders: CustomApiProvider[],
  providerEnabled: Record<string, boolean> = {}
): CustomApiProvider[] {
  void providerEnabled;
  const seen = new Set<string>();
  return customProviders.filter((provider) => {
    if (!provider.id || !provider.name || provider.enabled === false || isBuiltInProviderDuplicate(provider)) {
      return false;
    }
    if (seen.has(provider.id)) {
      return false;
    }
    seen.add(provider.id);
    return true;
  });
}

function filterEnabledBuiltInModels<T extends MediaModelDefinition>(
  models: T[],
  providerEnabled: Record<string, boolean> = {}
): T[] {
  return models.filter((model) => {
    if (!isProviderEnabled(model.providerId, providerEnabled)) {
      return false;
    }
    if (model.providerId === 'runninghub' || model.providerId === 'jik') {
      return true;
    }
    return isProviderModelEnabled(
      model.providerId,
      model.providerModelIds ?? [model.id, model.id.replace(/^[^/]+\//u, '')],
      providerEnabled
    );
  });
}

function resolveCustomRequestModel(preset: CustomModelPreset): string {
  return preset.requestModel?.trim() || preset.model.trim();
}

/**
 * 内置「华艺 API」的价目：服务端在架清单直接给人民币售价，单位是「秒 / 张 / 条」。
 * 只用于 custom-huayi，第三方自定义供应商没有价格数据，返回 undefined 就不显示价格。
 *
 * 合并后的族模型每档价格可能不同（nano-banana-3 的 2K/4K/8K、nano-banana-pro 的 4K），
 * 所以按当前选中的分辨率档位取价；档位价缺失时退回模型自身的价。
 */
function resolveCustomPresetPricing(preset: CustomModelPreset): ModelPricingDefinition | undefined {
  const variants = preset.variants ?? [];
  const quoteFor = (resolution?: string) => {
    const key = resolution?.trim().toLowerCase();
    const variant = key ? variants.find((item) => item.value.toLowerCase() === key) : undefined;
    const amount = variant?.priceYuan ?? preset.priceYuan;
    if (typeof amount !== 'number' || !Number.isFinite(amount) || amount <= 0) {
      return null;
    }
    const unit = variant?.priceUnit ?? preset.priceUnit ?? 'run';
    return {
      amount,
      currency: 'CNY' as const,
      metadata: { unit, priceSource: 'huayi' },
    };
  };
  if (quoteFor() == null) {
    return undefined;
  }
  return { quote: ({ resolution }) => quoteFor(resolution) };
}

function isImageToVideoModelName(model: string): boolean {
  const normalized = model.toLowerCase();
  return /(^|[-_/])i2v($|[-_/])|image[-_/]?to[-_/]?video|img2video/u.test(normalized);
}

const CUSTOM_VIDEO_MODE_LABELS: Record<string, string> = {
  text_to_video: '文生视频',
  image_to_video: '图生视频',
  universal_reference: '全能参考',
  first_last_frame: '首尾帧',
  image_reference: '图片参考',
  video_edit: '视频编辑',
};

function resolveCustomInterfaceTemplate(
  provider: CustomApiProvider,
  mediaType: CustomApiMediaType
): CustomApiInterfaceTemplateId {
  return provider.interfaceTemplates?.[mediaType]
    ?? recommendCustomApiInterfaceTemplates(provider.baseUrl)[mediaType];
}

function resolveCustomEndpointPath(
  provider: CustomApiProvider,
  mediaType: CustomApiMediaType
): string {
  return provider.endpointPaths?.[mediaType]?.trim() ?? '';
}

function mergeCustomPresets(
  provider: CustomApiProvider,
  mediaType: 'image' | 'text' | 'video' | 'audio'
): CustomModelPreset[] {
  const providerModelPresets = (provider.models ?? [])
    // 设置页没勾选（enabled === false）的模型不进入画布模型列表。
    .filter((model) => model.enabled !== false)
    .filter((model) => model.mediaType === mediaType)
    .map((model) => {
      const requestModel = model.requestModel.trim();
      return {
        model: requestModel,
        displayName: (model.displayName || requestModel).trim(),
        requestModel,
        generationModes: model.generationModes
          ?.filter((mode) => Boolean(CUSTOM_VIDEO_MODE_LABELS[mode]))
          .map((mode) => ({ value: mode, label: CUSTOM_VIDEO_MODE_LABELS[mode] })),
        defaultGenerationMode: model.defaultGenerationMode,
        defaultDurationSeconds: model.defaultDurationSeconds,
        minDurationSeconds: model.minDurationSeconds,
        maxDurationSeconds: model.maxDurationSeconds,
        durationStepSeconds: model.durationStepSeconds,
        priceYuan: model.priceYuan,
        priceUnit: model.priceUnit,
        variants: model.variants,
        huayiRatios: provider.id === 'custom-huayi' ? model.huayiRatios : undefined,
        huayiRefs: provider.id === 'custom-huayi' ? model.huayiRefs : undefined,
        imageParams: provider.id === 'custom-huayi' ? model.imageParams : undefined,
      };
    });
  const userModelPresets = providerModelPresets.filter((preset) => Boolean(preset.requestModel));
  const modelPresets = userModelPresets;
  const seen = new Set<string>();
  return modelPresets.filter((preset) => {
    const requestModel = resolveCustomRequestModel(preset);
    const model = (preset.model || requestModel || preset.displayName).trim();
    const key = requestModel || model;
    if (!model || !key || seen.has(key)) {
      return false;
    }
    seen.add(key);
    return true;
  });
}

/**
 * 华艺族模型（一条模型带多个分辨率档位）的档位解析：
 * 选出实际要发给 3088 的在线模型 id。
 */
function resolveFamilyVariant(
  variants: CustomApiModelVariant[] | undefined,
  resolution?: string
): CustomApiModelVariant | undefined {
  if (!variants?.length) return undefined;
  const key = resolution?.trim().toLowerCase();
  const matched = key ? variants.find((variant) => variant.value.toLowerCase() === key) : undefined;
  return matched ?? variants[0];
}

function familyResolutions(variants: CustomApiModelVariant[]): ResolutionOption[] {
  return variants.map((variant) => ({ value: variant.value, label: variant.label || variant.value.toUpperCase() }));
}

/**
 * 族模型的默认档位：图片优先 2K，视频优先 720p（再退 1080p），
 * 都没有时退回列表最后一档（列表是从低分辨率排到高分辨率的）。
 */
function preferredFamilyVariant(
  variants: CustomApiModelVariant[] | undefined,
  mediaType: 'image' | 'video' | 'text' | 'audio'
): CustomApiModelVariant | undefined {
  if (!variants?.length) return undefined;
  const find = (value: string) => variants.find((variant) => variant.value.toLowerCase() === value.toLowerCase());
  if (mediaType === 'image') {
    return find('2K') ?? find('1K') ?? variants[variants.length - 1];
  }
  return find('720p') ?? find('1080p') ?? variants[variants.length - 1];
}

function buildCustomImageModelForProvider(
  provider: CustomApiProvider,
  preset: CustomModelPreset
): ImageModelDefinition {
  const requestModel = resolveCustomRequestModel(preset);
  const variants = preset.variants ?? [];
  // 带档位的模型（目前只有内置「华艺 API」）即使只有一档，也得走档位映射：
  // 族 id 只是画布里的模型名，真正发给网关的是档位里记录的在架 id。
  const family = variants.length ? variants : undefined;
  const template = findBuiltInModelTemplate('image', preset);
  const imageTemplate = template?.mediaType === 'image' ? template : undefined;
  // A matching model name does not establish the custom endpoint's quality contract.
  const inheritedDefaults = resolveCustomTemplateDefaults(provider, preset, imageTemplate);
  delete inheritedDefaults.quality;
  const huayiExtraParamsSchema: ExtraParamDefinition[] = [
    ...(preset.imageParams?.quality?.length ? [{
      key: 'quality',
      label: 'Quality',
      labelKey: 'modelParams.quality',
      type: 'enum' as const,
      defaultValue: preset.imageParams.quality.includes('auto') ? 'auto' : preset.imageParams.quality[0],
      options: preset.imageParams.quality.map(value => ({ value, label: value, labelKey: `modelParams.levels.${value}` })),
    }] : []),
    ...(preset.imageParams?.outputFormat?.length ? [{
      key: 'output_format',
      label: 'Output format',
      labelKey: 'modelParams.outputFormat',
      type: 'enum' as const,
      defaultValue: preset.imageParams.outputFormat.includes('png') ? 'png' : preset.imageParams.outputFormat[0],
      options: preset.imageParams.outputFormat.map(value => ({ value, label: value.toUpperCase() })),
    }] : []),
  ];
  const extraParamsSchema = provider.id === 'custom-huayi'
    ? huayiExtraParamsSchema
    : resolveCustomExtraParamsSchema(provider, preset, imageTemplate)?.filter(item => item.key !== 'quality') ?? [];
  const familyDefault = preferredFamilyVariant(family, 'image');
  const callRequest = (resolution?: string) => {
    // 没传分辨率（部分调用点只问「这模型叫什么」）时用默认档，避免退到最低档改变默认出图规格。
    const variant = resolveFamilyVariant(family, resolution ?? familyDefault?.value);
    if (variant) return `${provider.id}/${variant.requestModel}`;
    return `${provider.id}/${requestModel}`;
  };
  return {
    id: `${provider.id}/${preset.model}`,
    mediaType: 'image' as const,
    displayName: preset.displayName,
    providerId: provider.id,
    description: `${provider.name} 自定义 OpenAI 兼容图像模型`,
    eta: '自定义',
    defaultAspectRatio: imageTemplate?.defaultAspectRatio ?? '1:1',
    defaultResolution: familyDefault?.value ?? imageTemplate?.defaultResolution ?? '2K',
    aspectRatios: preset.huayiRatios?.length ? preset.huayiRatios.map(value => ({value, label: value})) : imageTemplate?.aspectRatios ?? DEFAULT_CUSTOM_ASPECT_RATIOS,
    // 合并后的华艺族模型：尺寸栏就是上游的像素档位（1K / 2K / 4K），不能再用内置模板那套。
    resolutions: family ? familyResolutions(family) : imageTemplate?.resolutions ?? DEFAULT_CUSTOM_RESOLUTIONS,
    inputLimits: preset.huayiRefs ? { maxImages: preset.huayiRefs[0] } : imageTemplate?.inputLimits,
    resolveResolutions: family ? undefined : imageTemplate?.resolveResolutions,
    defaultExtraParams: {
      ...inheritedDefaults,
      ...Object.fromEntries(huayiExtraParamsSchema
        .filter(item => item.defaultValue !== undefined)
        .map(item => [item.key, item.defaultValue])),
      custom_provider_base_url: provider.baseUrl,
      custom_provider_api_key: provider.apiKey,
      custom_provider_protocol: provider.protocol,
      custom_provider_media_type: 'image',
      custom_provider_interface_template: resolveCustomInterfaceTemplate(provider, 'image'),
      // 族模型不能把 requestModel 固化成某一档，否则尺寸栏选了也不生效；
      // 由 resolveRequest({ resolution }) 决定，运行时以它为准（见 buildProviderRuntimeExtraParams）。
      ...(family ? {} : { custom_provider_request_model: requestModel }),
    },
    extraParamsSchema: extraParamsSchema.length ? extraParamsSchema : undefined,
    // 内置「华艺 API」带本站售价，第三方自定义供应商没有价格（undefined 即不显示）。
    pricing: resolveCustomPresetPricing(preset),
    resolveRequest: ({ resolution }) => ({
      requestModel: callRequest(resolution),
      modeLabel: family ? '华艺图像生成' : '自定义图像生成',
    }),
  };
}

export function buildCustomImageModels(
  customProviders: CustomApiProvider[],
  providerEnabled: Record<string, boolean> = {}
): ImageModelDefinition[] {
  return getConfiguredCustomProviders(customProviders, providerEnabled).flatMap((provider) =>
    mergeCustomPresets(provider, 'image').map((preset) =>
      buildCustomImageModelForProvider(provider, preset)
    )
  );
}

function buildCustomBaseModel(
  provider: CustomApiProvider,
  mediaType: 'text' | 'video' | 'audio',
  preset: CustomModelPreset,
  template: MediaModelDefinition | undefined = findBuiltInModelTemplate(mediaType, preset)
) {
  const requestModel = resolveCustomRequestModel(preset);
  const variants = mediaType === 'video' && preset.variants?.length ? preset.variants : undefined;
  const familyDefault = preferredFamilyVariant(variants, mediaType);
  const callRequest = (resolution?: string) => {
    const variant = resolveFamilyVariant(variants, resolution ?? familyDefault?.value);
    return variant ? `${provider.id}/${variant.requestModel}` : `${provider.id}/${requestModel}`;
  };
  return {
    id: `${provider.id}/${preset.model}`,
    mediaType,
    displayName: preset.displayName,
    providerId: provider.id,
    description: `${provider.name} 自定义 ${mediaType} 模型`,
    eta: '自定义',
    expectedDurationMs: mediaType === 'video' ? 120000 : 15000,
    defaultExtraParams: {
      ...resolveCustomTemplateDefaults(provider, preset, template),
      custom_provider_base_url: provider.baseUrl,
      custom_provider_api_key: provider.apiKey,
      custom_provider_protocol: provider.protocol,
      custom_provider_media_type: mediaType,
      custom_provider_interface_template: resolveCustomInterfaceTemplate(provider, mediaType),
      custom_provider_endpoint_path: resolveCustomEndpointPath(provider, mediaType),
      // 带分辨率档位的族模型由 resolveRequest 决定实际模型 id，不能在这里固化。
      ...(variants ? {} : { custom_provider_request_model: requestModel }),
    },
    extraParamsSchema: resolveCustomExtraParamsSchema(provider, preset, template),
    pricing: resolveCustomPresetPricing(preset),
    resolveRequest: ({ resolution }: { referenceImageCount: number; resolution?: string }) => ({
      requestModel: callRequest(resolution),
      modeLabel: `自定义${mediaType === 'text' ? '文本' : mediaType === 'video' ? '视频' : '音频'}生成`,
    }),
  };
}

function buildCustomTypedModelForProvider(
  provider: CustomApiProvider,
  preset: CustomModelPreset,
  mediaType: 'text' | 'video' | 'audio',
  template?: MediaModelDefinition
) {
  return buildCustomBaseModel(provider, mediaType, preset, template);
}

export function buildCustomTextModels(
  customProviders: CustomApiProvider[],
  providerEnabled: Record<string, boolean> = {}
): TextModelDefinition[] {
  return getConfiguredCustomProviders(customProviders, providerEnabled).flatMap((provider) =>
    mergeCustomPresets(provider, 'text').map((preset) =>
      buildCustomTypedModelForProvider(provider, preset, 'text') as TextModelDefinition
    )
  );
}

export function buildCustomVideoModels(
  customProviders: CustomApiProvider[],
  providerEnabled: Record<string, boolean> = {}
): VideoModelDefinition[] {
  return getConfiguredCustomProviders(customProviders, providerEnabled).flatMap((provider) =>
    mergeCustomPresets(provider, 'video').map((preset) => {
      const requestModel = resolveCustomRequestModel(preset);
      const template = findBuiltInModelTemplate('video', preset);
      const videoTemplate = template?.mediaType === 'video' ? template : undefined;
      const autoCapability = resolveVideoModelCapability({
        modelId: `${provider.id}/${preset.model}`,
        requestModel,
        displayName: preset.displayName,
        providerId: provider.id,
      });
      // 华艺 API 内置供应商：能力按 3088 在线清单显式给出，
      // 不被模型名规则覆盖，避免 UI 开放服务端会拒绝的参考素材入口。
      const presetLocked = provider.id === 'custom-huayi' && Boolean(preset.generationModes?.length);
      const presetTextOnly = presetLocked
        && preset.generationModes?.every((mode) => mode.value === 'text_to_video');
      const isI2v = isImageToVideoModelName(requestModel);
      // 生成模式优先级：名称规则 → 内置模板 → 保存值 → 兜底两种。
      // 1) 规则在前：videoCapabilities.ts 的规则是按模型族手工维护的，标签也是中文；
      //    内置模板靠 token 评分匹配，容易命中别的渠道模板，吐出 image / video /
      //    reference 这类原始值（wan2.7、kling-v3-omni 实测如此），不能让它优先。
      // 2) 保存值放后：设置页并没有生成模式编辑入口，这里的 generationModes 全部由
      //    拉取模型时自动写入，属于噪音，不该压过规则与模板。
      const ruleModes = !presetLocked && autoCapability.source === 'rule' ? autoCapability.generationModes : undefined;
      const resolvedModes = ruleModes?.length
        ? ruleModes
        : videoTemplate?.generationModes?.length
          ? videoTemplate.generationModes
          : undefined;
      const shouldUsePresetModes = !resolvedModes?.length && Boolean(preset.generationModes?.length);
      const generationModes = (presetLocked ? preset.generationModes : undefined) ?? resolvedModes ?? preset.generationModes ?? (isI2v
        ? [{ value: 'image_to_video', label: '图生视频' }]
        : [
          { value: 'text_to_video', label: '文生视频' },
          { value: 'image_to_video', label: '图生视频' },
        ]);
      // 时长以规则为准：自定义模型在添加时会写入旧的默认上限（10s），
      // 若规则能识别出该模型的真实范围（如 seedance 2.5 是 4–30s），就用规则值，
      // 否则滑块会被旧默认值压到 10s。
      const preferRuleDuration = autoCapability.source === 'rule';
      // 模型名自带分辨率后缀（如 -jm-720p、-4k）时，该渠道只输出这一档，
      // 不能让用户选到别的分辨率再被上游 400。
      // 但合并后的族模型族名已经把后缀去掉了，档位由 variants 显式给出，不能再按名字锁。
      const family = preset.variants?.length ? preset.variants : undefined;
      const nameLockedResolutions = family ? undefined : resolveNameLockedResolutions(requestModel || preset.model);
      const familyDefault = preferredFamilyVariant(family, 'video');
      return {
        ...buildCustomTypedModelForProvider(provider, preset, 'video', videoTemplate),
        defaultAspectRatio: preset.huayiRatios?.length ? (preset.huayiRatios.includes('16:9') ? '16:9' : preset.huayiRatios[0]) : videoTemplate?.defaultAspectRatio ?? '16:9',
        defaultResolution: familyDefault?.value
          ?? videoTemplate?.defaultResolution
          ?? nameLockedResolutions?.[0]?.value
          ?? '720p',
        aspectRatios: preset.huayiRatios?.length ? preset.huayiRatios.map(value => ({ value, label: value })) : videoTemplate?.aspectRatios ?? autoCapability.aspectRatios ?? [
          { value: '16:9', label: '16:9' },
          { value: '9:16', label: '9:16' },
          { value: '1:1', label: '1:1' },
          { value: '4:3', label: '4:3' },
          { value: '3:4', label: '3:4' },
        ],
        resolutions: family
          ? familyResolutions(family)
          : nameLockedResolutions ?? videoTemplate?.resolutions ?? autoCapability.resolutions ?? [
            { value: '720p', label: '720p' },
            { value: '1080p', label: '1080p' },
          ],
        // 与上面的 generationModes 保持同一优先级，避免「下拉框是 6 种、
        // 能力标签却只有 2 种」这种自相矛盾的展示。
        capabilities: (presetLocked
          ? (presetTextOnly ? ['文生视频'] : generationModes.map((mode) => mode.label))
          : (autoCapability.source === 'rule' ? autoCapability.capabilities : undefined))
          ?? videoTemplate?.capabilities ?? preset.capabilities ?? (isI2v ? ['图生视频'] : ['文生视频', '图生视频']),
        generationModes,
        defaultGenerationMode: (presetLocked || shouldUsePresetModes ? preset.defaultGenerationMode : undefined)
          ?? videoTemplate?.defaultGenerationMode
          ?? autoCapability.defaultGenerationMode
          ?? generationModes[0]?.value
          ?? (isI2v ? 'image_to_video' : 'text_to_video'),
        defaultDurationSeconds: presetLocked
          ? preset.defaultDurationSeconds ?? autoCapability.defaultDurationSeconds
          : preferRuleDuration
            ? autoCapability.defaultDurationSeconds
            : preset.defaultDurationSeconds ?? videoTemplate?.defaultDurationSeconds ?? autoCapability.defaultDurationSeconds ?? 5,
        minDurationSeconds: presetLocked
          // 华艺 API 的时长范围来自 3088 在线清单（各档取最严格值），必须压过名称规则。
          ? preset.minDurationSeconds ?? autoCapability.minDurationSeconds
          : preferRuleDuration
            ? autoCapability.minDurationSeconds
            : preset.minDurationSeconds ?? videoTemplate?.minDurationSeconds ?? autoCapability.minDurationSeconds,
        maxDurationSeconds: presetLocked
          ? preset.maxDurationSeconds ?? autoCapability.maxDurationSeconds
          : preferRuleDuration
            ? autoCapability.maxDurationSeconds
            : preset.maxDurationSeconds ?? videoTemplate?.maxDurationSeconds ?? autoCapability.maxDurationSeconds ?? 10,
        durationStepSeconds: presetLocked
          ? preset.durationStepSeconds ?? autoCapability.durationStepSeconds
          : preferRuleDuration
            ? autoCapability.durationStepSeconds
            : preset.durationStepSeconds ?? videoTemplate?.durationStepSeconds ?? autoCapability.durationStepSeconds ?? 1,
        inputLimits: preset.huayiRefs ? { maxImages: preset.huayiRefs[0], maxVideos: preset.huayiRefs[1], maxAudios: preset.huayiRefs[2] } : presetLocked
          ? (presetTextOnly ? { maxImages: 0, maxVideos: 0, maxAudios: 0 } : autoCapability.inputLimits)
          : preferRuleDuration ? autoCapability.inputLimits : videoTemplate?.inputLimits ?? autoCapability.inputLimits,
      } as VideoModelDefinition;
    })
  );
}

export function buildCustomAudioModels(
  customProviders: CustomApiProvider[],
  providerEnabled: Record<string, boolean> = {}
): AudioModelDefinition[] {
  return getConfiguredCustomProviders(customProviders, providerEnabled).flatMap((provider) =>
    mergeCustomPresets(provider, 'audio').map((preset) =>
      buildCustomTypedModelForProvider(provider, preset, 'audio') as AudioModelDefinition
    )
  );
}

export function buildCustomModelProviders(
  customProviders: CustomApiProvider[],
  providerEnabled: Record<string, boolean> = {}
): ModelProviderDefinition[] {
  return getConfiguredCustomProviders(customProviders, providerEnabled).map((provider) => ({
    id: provider.id,
    name: provider.name,
    label: provider.name,
  }));
}
const providerMap = new Map<string, ModelProviderDefinition>(
  providers.map((provider) => [provider.id, provider])
);
const modelMap = new Map<string, MediaModelDefinition>(
  allModels.map((model) => [model.id, model])
);

// Older canvases and saved defaults stored the provider's resolution-specific ID.
function legacyJikVariant(modelId?: string) {
  return modelId?.startsWith('jik/') ? getJikVariant(modelId.slice(4)) : undefined;
}

/**
 * 华艺 API 早期是「一个分辨率一条模型」，画布节点/漫剧工程里存下的都是
 * `custom-huayi/pear/default/gpt-image-2.5-flare/2k/call`、`custom-huayi/C5-happywan-720p`
 * 这类带档位的 id。合并成族之后这些 id 不再对应任何模型，这里反推回「族 + 档位」，
 * 让老工程打开后直接落到正确族并默认选中原来的分辨率。
 */
function legacyHuayiVariant(modelId?: string): { familyIds: string[]; resolution: string } | undefined {
  const prefix = 'custom-huayi/';
  if (!modelId?.startsWith(prefix)) return undefined;
  const rest = modelId.slice(prefix.length);
  const segments = rest.split('/');
  // pear：`pear/<tier>/<raw>/<1k|2k|4k|720p>/<call|sec>`，倒数第二段是档位。
  if (segments.length >= 4 && segments[0] === 'pear') {
    const tier = segments[segments.length - 2].trim();
    if (!tier) return undefined;
    return {
      familyIds: [`${prefix}${segments.slice(0, -2).join('/')}`],
      resolution: /^\d+k$/iu.test(tier) ? tier.toUpperCase() : tier,
    };
  }
  // 888：`<family>-<480p|720p|1080p|4k>`，可能再带 `-sec` / `-call`。
  // 按条计价的档位合并后是独立一族（族名带 `-call`），优先落到那一族。
  const matched = rest.match(/^(.*)-(\d{3,4}p|4k)(?:-(sec|call))?$/iu);
  if (!matched) return undefined;
  const [, family, resolution, billing] = matched;
  return {
    familyIds: billing === 'call'
      ? [`${prefix}${family}-call`, `${prefix}${family}`]
      : [`${prefix}${family}`],
    resolution,
  };
}

function withLegacyResolution<T extends ImageModelDefinition | VideoModelDefinition>(family: T, resolution: string): T {
  return {
    ...family,
    // 旧 id 里带着用户当初选定的档位，打开工程时要还原成它，而不是落回默认档。
    ...('defaultResolution' in family ? { defaultResolution: resolution } : {}),
    resolveRequest: context => family.resolveRequest({ ...context, resolution: context.resolution ?? resolution }),
  };
}

export function findAvailableMediaModel<T extends ImageModelDefinition | VideoModelDefinition>(
  models: T[], modelId?: string
): T | undefined {
  const legacy = legacyJikVariant(modelId);
  if (legacy) {
    const family = models.find(model => model.id === `jik/${legacy.family}`);
    if (family) return withLegacyResolution(family, legacy.value);
  } else {
    const direct = models.find(model => model.id === modelId);
    if (direct) return direct;
  }
  const huayi = legacyHuayiVariant(modelId);
  if (!huayi) return undefined;
  for (const familyId of huayi.familyIds) {
    const family = models.find(model => model.id === familyId);
    if (family) return withLegacyResolution(family, huayi.resolution);
  }
  return undefined;
}

const LEGACY_TOKENMIX_TEXT_VARIANTS: Record<string, string> = {
  'tokenmix/deepseek-v4-pro': 'deepseek-v4-pro',
  'tokenmix/deepseek-v4-flash': 'deepseek-v4-flash',
  'tokenmix/gpt-5.6-sol': 'gpt-5.6-sol',
  'tokenmix/gpt-5.6-terra': 'gpt-5.6-terra',
  'tokenmix/gpt-5.6-luna': 'gpt-5.6-luna',
};

export const DEFAULT_TEXT_MODEL_ID = 'mart/gemini-3.8-flash';
export const DEFAULT_IMAGE_MODEL_ID = 'mart/gpt-image-2';
export const DEFAULT_VIDEO_MODEL_ID = 'mart/doubao-seedance-2-0-fast-260128';
export const DEFAULT_AUDIO_MODEL_ID = 'mart/tts-1';

export function listTextModels(
  customProviders: CustomApiProvider[] = [],
  providerEnabled: Record<string, boolean> = {}
): TextModelDefinition[] {
  return [...buildCustomTextModels(customProviders, providerEnabled), ...filterEnabledBuiltInModels(textModels, providerEnabled)];
}

export function listImageModels(
  customProviders: CustomApiProvider[] = [],
  providerEnabled: Record<string, boolean> = {}
): ImageModelDefinition[] {
  return [...buildCustomImageModels(customProviders, providerEnabled), ...filterEnabledBuiltInModels(imageModels, providerEnabled)];
}

export function listVideoModels(
  customProviders: CustomApiProvider[] = [],
  providerEnabled: Record<string, boolean> = {}
): VideoModelDefinition[] {
  return [
    ...buildCustomVideoModels(customProviders, providerEnabled),
    ...filterEnabledBuiltInModels(videoModels, providerEnabled).map(withResolvedVideoCapability),
  ];
}

export function listAudioModels(
  customProviders: CustomApiProvider[] = [],
  providerEnabled: Record<string, boolean> = {}
): AudioModelDefinition[] {
  return [...buildCustomAudioModels(customProviders, providerEnabled), ...filterEnabledBuiltInModels(audioModels, providerEnabled)];
}

export function listAllModels(): MediaModelDefinition[] {
  return allModels;
}

export function listModelProviders(
  customProviders: CustomApiProvider[] = [],
  providerEnabled: Record<string, boolean> = {}
): ModelProviderDefinition[] {
  return [
    ...providers.filter((provider) => isProviderEnabled(provider.id, providerEnabled)),
    ...buildCustomModelProviders(customProviders, providerEnabled),
  ];
}

export function getModel(modelId: string): MediaModelDefinition | undefined {
  const jikVariant = legacyJikVariant(modelId);
  if (jikVariant) {
    const family = modelMap.get(`jik/${jikVariant.family}`);
    if (family?.mediaType === 'image' || family?.mediaType === 'video') {
      return withLegacyResolution(family, jikVariant.value);
    }
  }
  const huayiVariant = legacyHuayiVariant(modelId);
  if (huayiVariant) {
    for (const familyId of huayiVariant.familyIds) {
      const family = modelMap.get(familyId);
      if (family?.mediaType === 'image' || family?.mediaType === 'video') {
        return withLegacyResolution(family, huayiVariant.resolution);
      }
    }
  }
  const legacyVariant = LEGACY_TOKENMIX_TEXT_VARIANTS[modelId];
  const model = modelMap.get(modelId) ?? (
    legacyVariant
      ? modelMap.get(legacyVariant.startsWith('deepseek-') ? 'tokenmix/deepseek-v4' : 'tokenmix/gpt-5.6')
      : undefined
  );
  if (legacyVariant && model?.mediaType === 'text' && model.providerId === 'tokenmix') {
    return {
      ...model,
      id: modelId,
      defaultExtraParams: {
        ...(model.defaultExtraParams ?? {}),
        tokenmix_text_variant: legacyVariant,
        custom_provider_request_model: legacyVariant,
      },
    };
  }
  return model;
}

// Controls still need a layout when a stored model is missing. Never supply a runnable fallback.
function unavailableModel<T extends MediaModelDefinition>(modelId: string, layout: T): T {
  return {
    ...layout, id: modelId, providerId: '', displayName: i18n.t('ai.unavailableModel', { model: modelId }),
    pricing: undefined, extraParamsSchema: [], defaultExtraParams: {},
    resolveRequest: () => ({ requestModel: '', modeLabel: '' }),
  };
}

export function getImageModel(
  modelId: string,
  customProviders: CustomApiProvider[] = [],
  providerEnabled: Record<string, boolean> = {}
): ImageModelDefinition {
  const available = listImageModels(customProviders, providerEnabled);
  const original = getModel(modelId);
  return (modelId ? findAvailableMediaModel(available, modelId) : available[0])
    ?? unavailableModel(modelId, original?.mediaType === 'image' ? original : imageModels[0]);
}

export function getTextModel(
  modelId: string,
  customProviders: CustomApiProvider[] = [],
  providerEnabled: Record<string, boolean> = {}
): TextModelDefinition {
  const available = listTextModels(customProviders, providerEnabled);
  const direct = modelId ? available.find(item => item.id === modelId) : available[0];
  if (direct) return direct;
  const legacyVariant = LEGACY_TOKENMIX_TEXT_VARIANTS[modelId];
  const model = modelMap.get(modelId) ?? (
    legacyVariant
      ? modelMap.get(legacyVariant.startsWith('deepseek-') ? 'tokenmix/deepseek-v4' : 'tokenmix/gpt-5.6')
      : undefined
  );
  if (model && model.mediaType === 'text' && available.some(item => item.id === model.id)) {
    if (legacyVariant && model.providerId === 'tokenmix') {
      return {
        ...model,
        id: modelId,
        defaultExtraParams: {
          ...(model.defaultExtraParams ?? {}),
          tokenmix_text_variant: legacyVariant,
          custom_provider_request_model: legacyVariant,
        },
      };
    }
    return model;
  }
  return unavailableModel(modelId, textModels[0]);
}

export function getVideoModel(
  modelId: string,
  customProviders: CustomApiProvider[] = [],
  providerEnabled: Record<string, boolean> = {}
): VideoModelDefinition {
  const available = listVideoModels(customProviders, providerEnabled);
  const original = getModel(modelId);
  return (modelId ? findAvailableMediaModel(available, modelId) : available[0])
    ?? unavailableModel(modelId, original?.mediaType === 'video' ? original : videoModels[0]);
}

export function getAudioModel(
  modelId: string,
  customProviders: CustomApiProvider[] = [],
  providerEnabled: Record<string, boolean> = {}
): AudioModelDefinition {
  const available = listAudioModels(customProviders, providerEnabled);
  return (modelId ? available.find(item => item.id === modelId) : available[0])
    ?? unavailableModel(modelId, audioModels[0]);
}

export function resolveImageModelResolutions(
  model: ImageModelDefinition,
  context: ImageModelRuntimeContext = {}
): ResolutionOption[] {
  const resolvedOptions = model.resolveResolutions?.(context);
  return resolvedOptions && resolvedOptions.length > 0 ? resolvedOptions : model.resolutions;
}

export function resolveImageModelResolution(
  model: ImageModelDefinition,
  requestedResolution: string | undefined,
  context: ImageModelRuntimeContext = {}
): ResolutionOption {
  const resolutionOptions = resolveImageModelResolutions(model, context);

  return (
    (requestedResolution
      ? resolutionOptions.find((item) => item.value === requestedResolution)
      : undefined) ??
    resolutionOptions.find((item) => item.value === model.defaultResolution) ??
    resolutionOptions[0] ??
    model.resolutions[0]
  );
}

/**
 * 视频模型的可选清晰度：同一模型 id 下不同版本（即梦 seedance2.0 / 2.5）支持的档位不同，
 * 由模型自己的 resolveResolutions 按 extraParams 收窄；缺省回退 resolutions。
 */
export function resolveVideoModelResolutions(
  model: VideoModelDefinition,
  context: VideoModelRuntimeContext = {}
): ResolutionOption[] {
  const resolvedOptions = model.resolveResolutions?.(context);
  return resolvedOptions && resolvedOptions.length > 0 ? resolvedOptions : model.resolutions;
}

export function resolveVideoModelDurationRange(
  model: VideoModelDefinition,
  context: VideoModelRuntimeContext = {}
): VideoDurationRange {
  const resolved = model.resolveDurationRange?.(context) ?? {};
  return {
    minDurationSeconds: resolved.minDurationSeconds ?? model.minDurationSeconds,
    maxDurationSeconds: resolved.maxDurationSeconds ?? model.maxDurationSeconds,
  };
}

export function getModelProvider(providerId: string, customProviders: CustomApiProvider[] = []): ModelProviderDefinition {
  const customProvider = buildCustomModelProviders(customProviders).find((provider) => provider.id === providerId);
  return (
    customProvider ?? providerMap.get(providerId) ?? {
      id: 'unknown',
      name: 'Unknown Provider',
      label: 'Unknown',
    }
  );
}

function resolveMartVariantRequestModel(requestModel: string, extraParams?: Record<string, unknown>): string {
  const base = requestModel.replace(/^mart\//u, '');
  const variant = typeof extraParams?.mart_model_variant === 'string'
    ? extraParams.mart_model_variant.trim()
    : '';
  const modeVariant = typeof extraParams?.mode === 'string' ? extraParams.mode.trim() : '';
  const selectedVariant = variant || modeVariant;
  const map: Record<string, Record<string, string>> = {
    'gemini-3.1-flash-image-preview': { standard: 'gemini-3.1-flash-image-preview', official: 'gemini-3.1-flash-image-preview-official' },
    'gemini-3-pro-image-preview': { standard: 'gemini-3-pro-image-preview', official: 'gemini-3-pro-image-preview-official' },
    'gemini-2.5-flash-image-preview': { standard: 'gemini-2.5-flash-image-preview', official: 'gemini-2.5-flash-image-preview-official' },
    'gpt-image-2': { standard: 'gpt-image-2', official: 'gpt-image-2-official' },
    // 2.5 官方只有 flare / sunburst 两个 ID，没有单纯的 gpt-image-2.5
    'gpt-image-2.5-flare': { flare: 'gpt-image-2.5-flare', sunburst: 'gpt-image-2.5-sunburst' },
    'gpt-image-2.5': { flare: 'gpt-image-2.5-flare', sunburst: 'gpt-image-2.5-sunburst' },
    'qwen-image-2.0': { standard: 'qwen-image-2.0', pro: 'qwen-image-2.0-pro' },
    'qwen-image-3.0': { standard: 'qwen-image-3.0', pro: 'qwen-image-3.0-pro' },
    'wan2.7-image': { standard: 'wan2.7-image', pro: 'wan2.7-image-pro' },
    veo3: { fast: 'veo3.1-fast', quality: 'veo3.1-quality', lite: 'veo3.1-lite' },
    'veo3.1-fast': { fast: 'veo3.1-fast', quality: 'veo3.1-quality', lite: 'veo3.1-lite' },
    'veo3.1-quality': { fast: 'veo3.1-fast', quality: 'veo3.1-quality', lite: 'veo3.1-lite' },
    'veo3.1-lite': { fast: 'veo3.1-fast', quality: 'veo3.1-quality', lite: 'veo3.1-lite' },
    'MiniMax-Hailuo-2.3': { standard: 'MiniMax-Hailuo-2.3', fast: 'MiniMax-Hailuo-2.3-Fast' },
    'MiniMax-Hailuo-2.3-Fast': { standard: 'MiniMax-Hailuo-2.3', fast: 'MiniMax-Hailuo-2.3-Fast' },
    'vidu-q3': { 'viduq3-turbo': 'viduq3-turbo', 'viduq3-pro': 'viduq3-pro', viduq3: 'viduq3', 'viduq3-mix': 'viduq3-mix' },
    'viduq3-turbo': { 'viduq3-turbo': 'viduq3-turbo', 'viduq3-pro': 'viduq3-pro', viduq3: 'viduq3', 'viduq3-mix': 'viduq3-mix' },
  };
  return map[base]?.[selectedVariant] ?? base;
}

function resolveApilioVariantRequestModel(requestModel: string, extraParams?: Record<string, unknown>): string {
  const base = requestModel.replace(/^apilio\//u, '');
  const imageVariant = typeof extraParams?.apilio_image_variant === 'string'
    ? extraParams.apilio_image_variant.trim()
    : '';
  const videoVariant = typeof extraParams?.apilio_video_variant === 'string'
    ? extraParams.apilio_video_variant.trim()
    : '';
  const textVariant = typeof extraParams?.apilio_text_variant === 'string'
    ? extraParams.apilio_text_variant.trim()
    : '';
  const selectedVariant = imageVariant || videoVariant || textVariant;
  const variants: Record<string, Record<string, string>> = {
    'gpt-image-2': {
      standard: 'gpt-image-2',
      all: 'gpt-image-2-all',
    },
    'nano-banana-pro': {
      'nano-banana-pro': 'nano-banana-pro',
      'nano-banana-pro-2k': 'nano-banana-pro-2k',
      'gemini-3-pro-image-preview-2k': 'gemini-3-pro-image-preview-2k',
    },
    viduq3: {
      viduq3: 'viduq3',
      'viduq3-pro': 'viduq3-pro',
    },
    'MiniMax-Hailuo-2.3': {
      'MiniMax-Hailuo-2.3': 'MiniMax-Hailuo-2.3',
      'MiniMax-Hailuo-2.3-Fast': 'MiniMax-Hailuo-2.3-Fast',
    },
    'doubao-seedance-2-0-260128': {
      'doubao-seedance-2-0-260128': 'doubao-seedance-2-0-260128',
      'doubao-seedance-2-0-fast-260128': 'doubao-seedance-2-0-fast-260128',
    },
    'deepseek-v4': {
      'deepseek-v4-pro': 'deepseek-v4-pro',
      'deepseek-v4-flash': 'deepseek-v4-flash',
    },
    'gpt-5.6': {
      'gpt-5.6-sol': 'gpt-5.6-sol',
      'gpt-5.6-terra': 'gpt-5.6-terra',
      'gpt-5.6-luna': 'gpt-5.6-luna',
    },
  };
  return variants[base]?.[selectedVariant] ?? base;
}

function resolveTokenMixVariantRequestModel(
  requestModel: string,
  extraParams?: Record<string, unknown>
): string {
  const base = requestModel.replace(/^tokenmix\//u, '');
  const selectedVariant = typeof extraParams?.tokenmix_text_variant === 'string'
    ? extraParams.tokenmix_text_variant.trim()
    : '';
  const variants: Record<string, Record<string, string>> = {
    'deepseek-v4': {
      'deepseek-v4': 'deepseek-v4-pro',
      'deepseek-v4-pro': 'deepseek-v4-pro',
      'deepseek-v4-flash': 'deepseek-v4-flash',
    },
    'deepseek-v4-pro': {
      'deepseek-v4': 'deepseek-v4-pro',
      'deepseek-v4-pro': 'deepseek-v4-pro',
      'deepseek-v4-flash': 'deepseek-v4-flash',
    },
    'deepseek-v4-flash': {
      'deepseek-v4': 'deepseek-v4-flash',
      'deepseek-v4-pro': 'deepseek-v4-pro',
      'deepseek-v4-flash': 'deepseek-v4-flash',
    },
    'gpt-5.6': {
      'gpt-5.6': 'gpt-5.6-sol',
      'gpt-5.6-sol': 'gpt-5.6-sol',
      'gpt-5.6-terra': 'gpt-5.6-terra',
      'gpt-5.6-luna': 'gpt-5.6-luna',
    },
    'gpt-5.6-sol': {
      'gpt-5.6': 'gpt-5.6-sol',
      'gpt-5.6-sol': 'gpt-5.6-sol',
      'gpt-5.6-terra': 'gpt-5.6-terra',
      'gpt-5.6-luna': 'gpt-5.6-luna',
    },
    'gpt-5.6-terra': {
      'gpt-5.6': 'gpt-5.6-terra',
      'gpt-5.6-sol': 'gpt-5.6-sol',
      'gpt-5.6-terra': 'gpt-5.6-terra',
      'gpt-5.6-luna': 'gpt-5.6-luna',
    },
    'gpt-5.6-luna': {
      'gpt-5.6': 'gpt-5.6-luna',
      'gpt-5.6-sol': 'gpt-5.6-sol',
      'gpt-5.6-terra': 'gpt-5.6-terra',
      'gpt-5.6-luna': 'gpt-5.6-luna',
    },
  };
  return variants[base]?.[selectedVariant] ?? variants[base]?.[base] ?? base;
}

export function buildProviderRuntimeExtraParams(input: {
  providerId: string;
  providerApiKey: string;
  requestModel: string;
  mediaType: 'image' | 'text' | 'video' | 'audio';
  extraParams?: Record<string, unknown>;
}): Record<string, unknown> {
  if (!input.providerId || !input.requestModel) throw new Error(i18n.t('ai.unavailableModel', { model: input.requestModel }));
  const requestModelName = input.requestModel.replace(/^[^/]+\//u, '');
  const image = input.mediaType === 'image' && imageModels.find(model =>
    model.providerId === input.providerId &&
    (model.id === input.requestModel || model.providerModelIds?.includes(requestModelName)));
  const base = image ? normalizeImageQuality(image, input.extraParams ?? {}) : { ...input.extraParams };
  const baseUrl = typeof base.custom_provider_base_url === 'string' ? base.custom_provider_base_url : '';
  const tokenMixRequestModel = input.providerId === 'tokenmix' && input.mediaType === 'text'
    ? resolveTokenMixVariantRequestModel(input.requestModel, base)
    : requestModelName;
  if (
    input.mediaType === 'video'
    && /tokenmix/iu.test(baseUrl)
    && /seedance/iu.test(requestModelName)
  ) {
    delete base.model_version;
    delete base.video_resolution;
  }
  const textInterfaceTemplate =
    input.mediaType === 'text' && input.providerId !== 'tokenmix' && /^gpt-5(?:[.\-_]|$)/iu.test(requestModelName)
      ? 'openai-responses'
      : 'openai-chat';
  if (input.providerId === 'mart') {
    const requestModel = resolveMartVariantRequestModel(input.requestModel, base);
    if (input.mediaType === 'image') {
      if (requestModel !== 'gemini-3.1-flash-image-preview-official' || base.google_search !== true) {
        delete base.google_search;
        delete base.google_image_search;
      } else if (base.google_image_search !== true) delete base.google_image_search;
    }
    return {
      ...base,
      custom_provider_base_url: 'https://api.apib.ai/v1',
      custom_provider_api_key: input.providerApiKey,
      custom_provider_media_type: input.mediaType,
      custom_provider_interface_template:
        input.mediaType === 'text'
          ? textInterfaceTemplate
          : input.mediaType === 'image'
            ? 'openai-image'
            : input.mediaType === 'video'
              ? 'openai-video-videos'
              : 'openai-audio-speech',
      ...(input.mediaType === 'video' ? { custom_provider_endpoint_path: '/videos/generations' } : {}),
      custom_provider_request_model: requestModel,
    };
  }
  if (input.providerId === 'tokenmix') {
    return {
      ...base,
      custom_provider_base_url: 'https://api.tokenmix.ai/v1',
      custom_provider_api_key: input.providerApiKey,
      custom_provider_media_type: input.mediaType,
      custom_provider_interface_template:
        input.mediaType === 'text'
          ? 'openai-chat'
          : input.mediaType === 'image'
            ? 'openai-image'
            : input.mediaType === 'video'
              ? 'tokenmix-video-generations'
              : 'openai-audio-speech',
      ...(input.mediaType === 'video' ? { custom_provider_endpoint_path: '/videos/generations' } : {}),
      custom_provider_request_model: input.mediaType === 'text'
        ? tokenMixRequestModel
        : input.requestModel.replace(/^tokenmix\//u, ''),
    };
  }
  if (input.providerId === 'apilio') {
    const requestModel = resolveApilioVariantRequestModel(input.requestModel, base);
    return {
      ...base,
      custom_provider_base_url: 'https://api.apilio.ai',
      custom_provider_api_key: input.providerApiKey,
      custom_provider_media_type: input.mediaType,
      custom_provider_interface_template:
        input.mediaType === 'image'
          ? requestModel === 'seedream-v5-pro'
            ? 'apilio-seedream-image'
            : /^nano-banana-pro|^gemini-3-pro-image-preview/iu.test(requestModel)
            ? 'apilio-gemini-image'
            : 'apilio-openai-image'
          : input.mediaType === 'video'
            ? 'apilio-video-generations'
            : input.mediaType === 'audio'
              ? requestModel === 'suno_lyrics'
                ? 'apilio-suno-lyrics'
                : 'apilio-suno-music'
              : textInterfaceTemplate,
      custom_provider_request_model: requestModel,
    };
  }
  if (input.providerId === 'jik' && (input.mediaType === 'video' || input.mediaType === 'image')) {
    return {
      ...base, custom_provider_base_url: JIK_BASE_URL, custom_provider_protocol: `jik-${input.mediaType}`,
      custom_provider_media_type: input.mediaType, custom_provider_request_model: requestModelName,
      custom_provider_api_key: input.providerApiKey,
    };
  }
  if (input.providerId === 'grsai') {
    const requestModel = input.requestModel.replace(/^grsai\//u, '');
    const usesGenerateApi = requestModel === 'nano-banana-3' || /^gpt-image-2\.[56](?:-|$)/u.test(requestModel);
    if (input.mediaType === 'video' || (input.mediaType === 'image' && usesGenerateApi)) {
      return { ...base, custom_provider_base_url: 'https://grsaiapi.com', custom_provider_api_key: input.providerApiKey,
        custom_provider_media_type: input.mediaType, custom_provider_request_model: requestModel, custom_provider_protocol: 'grsai-generate' };
    }
    const isGrsaiOpenAiImageModel =
      input.mediaType === 'image' && /^gpt-image-/u.test(requestModel);
    return {
      ...base,
      custom_provider_base_url:
        input.mediaType === 'image'
          ? isGrsaiOpenAiImageModel
            ? 'https://grsaiapi.com/v1'
            : 'https://grsaiapi.com'
          : 'https://grsaiapi.com/v1',
      custom_provider_api_key: input.providerApiKey,
      custom_provider_media_type: input.mediaType,
      custom_provider_protocol:
        input.mediaType === 'image'
          ? isGrsaiOpenAiImageModel ? 'openai-image' : 'grsai-draw'
          : 'openai-image',
      custom_provider_interface_template:
        input.mediaType === 'text'
          ? textInterfaceTemplate
          : input.mediaType === 'image'
            ? 'openai-image'
            : 'openai-audio-speech',
      custom_provider_request_model: requestModel,
    };
  }
  if (input.providerId === 'runapi') {
    return {
      ...base,
      custom_provider_base_url: 'https://runapi.co/v1',
      custom_provider_api_key: input.providerApiKey,
      custom_provider_media_type: input.mediaType,
      custom_provider_interface_template:
        input.mediaType === 'video'
          ? 'openai-video-videos'
          : input.mediaType === 'text'
            ? textInterfaceTemplate
            : input.mediaType === 'image'
              ? 'openai-image'
              : 'openai-audio-speech',
      custom_provider_request_model: input.requestModel.replace(/^runapi\//u, ''),
    };
  }
  if (input.providerId === 'ark') {
    return {
      ...base,
      custom_provider_base_url: 'https://ark.cn-beijing.volces.com/api/v3',
      custom_provider_api_key: input.providerApiKey,
      custom_provider_media_type: input.mediaType,
      custom_provider_interface_template:
        input.mediaType === 'text'
          ? 'openai-chat'
          : input.mediaType === 'video'
            ? 'ark-video-tasks'
          : input.mediaType === 'image'
            ? 'openai-image'
            : 'openai-audio-speech',
      custom_provider_request_model: input.requestModel.replace(/^ark\//u, ''),
    };
  }
  if (input.providerId === 'agnes') {
    return {
      ...base,
      custom_provider_base_url: 'https://apihub.agnes-ai.com/v1',
      custom_provider_api_key: input.providerApiKey,
      custom_provider_media_type: input.mediaType,
      custom_provider_interface_template:
        input.mediaType === 'text'
          ? 'openai-chat'
          : input.mediaType === 'image'
            ? 'openai-image'
            : input.mediaType === 'video'
              ? 'openai-video-videos'
              : 'openai-audio-speech',
      custom_provider_request_model: input.requestModel.replace(/^agnes\//u, ''),
    };
  }
  if (input.providerId === 'wawazz') {
    const requestModel = input.requestModel.replace(/^wawazz\//u, '');
    return {
      ...base,
      custom_provider_base_url:
        input.mediaType === 'image'
          ? 'https://direct.wawazz.xyz/v1'
          : 'https://wawazz.xyz/v1',
      custom_provider_api_key: input.providerApiKey,
      custom_provider_media_type: input.mediaType,
      custom_provider_interface_template:
        input.mediaType === 'image' ? 'openai-image' : 'openai-chat',
      custom_provider_request_model: requestModel,
    };
  }
  if (input.providerId === 'runninghub') {
    const requestModel = input.requestModel.replace(/^runninghub-model\//u, '').replace(/^runninghub\//u, '');
    if (input.mediaType === 'text') {
      return {
        ...base,
        custom_provider_base_url: 'https://llm.runninghub.cn/v1',
        custom_provider_api_key: input.providerApiKey,
        custom_provider_media_type: 'text',
        custom_provider_interface_template: 'openai-chat',
        custom_provider_request_model:
          typeof base.runninghub_request_model === 'string' && base.runninghub_request_model.trim()
            ? base.runninghub_request_model.trim()
            : requestModel,
        runninghub_model_api:
          typeof base.runninghub_model_api === 'boolean'
            ? base.runninghub_model_api
            : true,
        runninghub_media_type: 'text',
        runninghub_request_model:
          typeof base.runninghub_request_model === 'string' && base.runninghub_request_model.trim()
            ? base.runninghub_request_model.trim()
            : requestModel,
      };
    }
    const selectedVeo3Channel =
      typeof base.rh_veo3_channel === 'string' && base.rh_veo3_channel.trim()
        ? base.rh_veo3_channel.trim()
        : '';
    const selectedVeo3Mode =
      typeof base.mode === 'string' && base.mode.trim()
        ? base.mode.trim()
        : '';
    const isVeo3 =
      input.mediaType === 'video' &&
      requestModel === 'rhart-video-v3.1-fast';
    const isHailuo23 =
      input.mediaType === 'video' &&
      requestModel === 'minimax/hailuo-2.3';
    const isKlingO3 =
      input.mediaType === 'video' &&
      requestModel === 'kling-video-o3-std';
    const isKlingV3 =
      input.mediaType === 'video' &&
      requestModel === 'kling-v3.0-std';
    const isVeo3Official =
      isVeo3 &&
      selectedVeo3Channel === 'official';
    const resolvedBaseRequestModel =
      isVeo3Official && selectedVeo3Mode === 'pro'
        ? 'rhart-video-v3.1-pro-official'
      : isVeo3Official && selectedVeo3Mode === 'lite'
          ? 'rhart-video-v3.1-lite-official'
          : isVeo3Official
            ? 'rhart-video-v3.1-fast-official'
            : isVeo3 && selectedVeo3Mode === 'pro'
              ? 'rhart-video-v3.1-pro'
              : requestModel;
    const selectedHailuo23Quality =
      typeof base.rh_hailuo_23_quality === 'string' && base.rh_hailuo_23_quality.trim()
        ? base.rh_hailuo_23_quality.trim()
        : '';
    const selectedResolution =
      typeof base.resolution === 'string' && base.resolution.trim()
        ? base.resolution.trim()
        : '';
    const resolvedVariantRequestModel =
      isHailuo23 && selectedHailuo23Quality === 'fast'
        ? 'minimax/hailuo-2.3-fast'
        : isHailuo23 && selectedHailuo23Quality === 'fastPro'
          ? 'minimax/hailuo-2.3-fast-pro'
          : isKlingO3 && selectedResolution === 'pro'
            ? 'kling-video-o3-pro'
            : isKlingO3 && selectedResolution === '4k'
              ? 'kling-video-o3-4k'
              : isKlingV3 && selectedResolution === 'pro'
                ? 'kling-v3.0-pro'
                : isKlingV3 && selectedResolution === '4k'
                  ? 'kling-v3-4k'
                  : resolvedBaseRequestModel;
    const baseRunninghubRequestModel =
      isVeo3Official || isHailuo23 || isKlingO3 || isKlingV3
        ? resolvedVariantRequestModel
        : typeof base.runninghub_request_model === 'string' && base.runninghub_request_model.trim()
          ? base.runninghub_request_model
          : resolvedVariantRequestModel;
    const officialRequestModel =
      typeof base.runninghub_official_request_model === 'string' && base.runninghub_official_request_model.trim()
        ? base.runninghub_official_request_model.trim()
        : '';
    const standardRequestModel =
      typeof base.runninghub_standard_request_model === 'string' && base.runninghub_standard_request_model.trim()
        ? base.runninghub_standard_request_model.trim()
        : '';
    const runninghubModelVariant =
      typeof base.rh_seedance_2_model === 'string' && base.rh_seedance_2_model.trim()
        ? base.rh_seedance_2_model.trim()
        : typeof base.runninghub_model_variant === 'string' && base.runninghub_model_variant.trim()
          ? base.runninghub_model_variant.trim()
          : '';
    const runninghubRequestModel =
      runninghubModelVariant === 'standard' && standardRequestModel
        ? standardRequestModel
        : runninghubModelVariant === 'official' && officialRequestModel
        ? officialRequestModel
        : baseRunninghubRequestModel;
    return {
      ...base,
      runninghub_model_api:
        typeof base.runninghub_model_api === 'boolean'
          ? base.runninghub_model_api
          : true,
      runninghub_media_type: input.mediaType,
      runninghub_request_model: runninghubRequestModel,
    };
  }
  if (input.providerId === 'deepseek') {
    return {
      ...base,
      custom_provider_base_url: 'https://api.deepseek.com',
      custom_provider_api_key: input.providerApiKey,
      custom_provider_media_type: input.mediaType,
      custom_provider_interface_template: 'openai-chat',
      custom_provider_request_model: input.requestModel.replace(/^deepseek\//u, ''),
    };
  }
  if (input.providerId.startsWith('custom-')) {
    // 请求模型必须以本次调用传进来的 requestModel 为准：华艺族模型的实际上游 id
    // 由尺寸栏选中档位决定，节点里存的 custom_provider_request_model 可能还是旧档位。
    const requestModelName = input.requestModel.replace(/^custom-[^/]+\//u, '');
    return {
      ...base,
      custom_provider_api_key:
        typeof base.custom_provider_api_key === 'string' && base.custom_provider_api_key.trim()
          ? base.custom_provider_api_key
          : input.providerApiKey,
      custom_provider_media_type:
        typeof base.custom_provider_media_type === 'string' && base.custom_provider_media_type.trim()
          ? base.custom_provider_media_type
          : input.mediaType,
      custom_provider_request_model:
        input.providerId === 'custom-huayi'
          ? requestModelName
          : typeof base.custom_provider_request_model === 'string' && base.custom_provider_request_model.trim()
            ? base.custom_provider_request_model
            : requestModelName,
    };
  }
  return base;
}
