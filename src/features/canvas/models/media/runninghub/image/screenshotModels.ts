import type { ExtraParamDefinition, ImageModelDefinition } from '../../../types';

import { qualityParam } from '../../../imageQuality';

const ASPECT_RATIOS = [
  '1:1',
  '3:2',
  '2:3',
  '4:3',
  '3:4',
  '5:4',
  '4:5',
  '16:9',
  '9:16',
  '2:1',
  '1:2',
  '21:9',
  '9:21',
] as const;

const GROK_4_2_LOW_ASPECT_RATIOS = [
  '1:1',
  '9:16',
  '16:9',
  '3:2',
  '2:3',
] as const;

const IMAGE_RESOLUTIONS = [
  { value: '1K', label: '1K' },
  { value: '2K', label: '2K' },
  { value: '4K', label: '4K' },
];
const FIXED_RESOLUTION = [{ value: '1K', label: '1K' }] as const;

interface RunningHubImagePreset {
  slug: string;
  displayName: string;
  requestModel: string;
  officialRequestModel?: string;
  maxReferences?: number;
  resolutions?: ReadonlyArray<{ value: string; label: string }>;
  extraParamsSchema?: ExtraParamDefinition[];
  defaultExtraParams?: Record<string, unknown>;
}

const ROUTE_PARAM: ExtraParamDefinition = {
  key: 'runninghub_model_variant',
  label: '版本',
  type: 'enum',
  defaultValue: 'low',
  options: [
    { value: 'low', label: '低价版' },
    { value: 'official', label: '官方版' },
  ],
};

const BATCH_SIZE_PARAM: ExtraParamDefinition = {
  key: 'batchSize',
  label: '批量数量',
  type: 'number',
  defaultValue: 1,
  min: 1,
  max: 4,
  step: 1,
};

const SEEDREAM_V5_PRO_PARAMS: ExtraParamDefinition[] = [
  {
    key: 'outputFormat', label: '\u8f93\u51fa\u683c\u5f0f', type: 'enum', defaultValue: 'jpeg',
    options: [{ value: 'jpeg', label: 'JPEG' }, { value: 'png', label: 'PNG' }],
  },
];

const MIDJOURNEY_V81_PARAMS: ExtraParamDefinition[] = [
  { key: 'quality', label: '质量', type: 'enum', defaultValue: '1', options: [{ value: '1', label: '1' }, { value: '4', label: '4' }] },
  { key: 'chaos', label: '混乱度', type: 'number', defaultValue: 0, min: 0, max: 100, step: 5 },
  { key: 'stylize', label: '风格化', type: 'number', defaultValue: 0, min: 0, max: 1000, step: 50 },
  { key: 'raw', label: 'Raw 模式', type: 'boolean', defaultValue: false },
  { key: 'iw', label: '主图权重', type: 'number', defaultValue: 1, min: 0, max: 3, step: 1 },
  { key: 'sw', label: '风格权重', type: 'number', defaultValue: 100, min: 0, max: 1000, step: 50 },
  { key: 'hd', label: '原生 2K', type: 'boolean', defaultValue: false },
];

const MIDJOURNEY_V7_PARAMS: ExtraParamDefinition[] = [
  { key: 'quality', label: '质量', type: 'enum', defaultValue: '1', options: [{ value: '1', label: '1' }, { value: '2', label: '2' }, { value: '4', label: '4' }] },
  { key: 'chaos', label: '混乱度', type: 'number', defaultValue: 0, min: 0, max: 100, step: 5 },
  { key: 'stylize', label: '风格化', type: 'number', defaultValue: 0, min: 0, max: 1000, step: 50 },
  { key: 'weird', label: '怪异度', type: 'number', defaultValue: 0, min: 0, max: 3000, step: 1 },
  { key: 'raw', label: 'Raw 模式', type: 'boolean', defaultValue: false },
  { key: 'iw', label: '主图权重', type: 'number', defaultValue: 1, min: 0, max: 3, step: 1 },
  { key: 'sw', label: '风格权重', type: 'number', defaultValue: 100, min: 0, max: 1000, step: 50 },
  { key: 'sv', label: '风格版本', type: 'number', defaultValue: 4, min: 1, max: 4, step: 1 },
  { key: 'ow', label: 'Omni 权重', type: 'number', defaultValue: 100, min: 0, max: 1000, step: 50 },
  { key: 'tile', label: '平铺图案', type: 'boolean', defaultValue: false },
];

const PRESETS: RunningHubImagePreset[] = [
  { slug: 'seedream-v5-pro', displayName: 'seedream-v5-pro', requestModel: 'seedream-v5-pro', maxReferences: 10, resolutions: [{ value: '2K', label: '2K' }], extraParamsSchema: SEEDREAM_V5_PRO_PARAMS },
  { slug: 'nanobanana', displayName: 'NanoBanana', requestModel: 'rhart-image-v1', officialRequestModel: 'rhart-image-v1-official', maxReferences: 10, resolutions: FIXED_RESOLUTION, extraParamsSchema: [BATCH_SIZE_PARAM] },
  { slug: 'bananapro', displayName: 'BananaPRO', requestModel: 'rhart-image-n-pro', officialRequestModel: 'rhart-image-n-pro-official', maxReferences: 10, extraParamsSchema: [BATCH_SIZE_PARAM] },
  { slug: 'banana2', displayName: 'Banana2', requestModel: 'rhart-image-n-g31-flash', officialRequestModel: 'rhart-image-n-g31-flash-official', maxReferences: 10, extraParamsSchema: [BATCH_SIZE_PARAM] },
  { slug: 'gpt-image-2', displayName: 'GPT image 2', requestModel: 'rhart-image-g-2', officialRequestModel: 'rhart-image-g-2-official', maxReferences: 10,
    extraParamsSchema: [BATCH_SIZE_PARAM, {
      ...qualityParam(['low', 'medium', 'high'], 'medium'),
      requiresVariant: { key: ROUTE_PARAM.key, value: 'official' },
    }] },
  { slug: 'grok-4-2', displayName: 'grok 4.2', requestModel: 'rhart-image-g', officialRequestModel: 'rhart-image-x-official', maxReferences: 1, resolutions: FIXED_RESOLUTION, extraParamsSchema: [BATCH_SIZE_PARAM] },
  { slug: 'midjourney-v8-1', displayName: 'Midjourney V8.1', requestModel: 'youchuan-v81', maxReferences: 2, resolutions: FIXED_RESOLUTION, extraParamsSchema: MIDJOURNEY_V81_PARAMS },
  { slug: 'midjourney-v7', displayName: 'Midjourney V7', requestModel: 'youchuan-v7', maxReferences: 2, resolutions: FIXED_RESOLUTION, extraParamsSchema: MIDJOURNEY_V7_PARAMS },
];

function buildPresetExtraDefaults(preset: RunningHubImagePreset): Record<string, unknown> {
  return Object.fromEntries(
    (preset.extraParamsSchema ?? [])
      .filter((definition) => !definition.requiresVariant && definition.defaultValue !== undefined)
      .map((definition) => [definition.key, definition.defaultValue])
  );
}

function createImageModel(preset: RunningHubImagePreset): ImageModelDefinition {
  const extraParamsSchema = [
    ...(preset.officialRequestModel ? [ROUTE_PARAM] : []),
    ...(preset.extraParamsSchema ?? []),
  ];

  return {
    id: `runninghub-model/${preset.slug}`,
    providerModelIds: [preset.requestModel, preset.slug],
    mediaType: 'image',
    displayName: preset.displayName,
    providerId: 'runninghub',
    description: `RunningHub · ${preset.displayName} 图像模型`,
    eta: '自定义',
    expectedDurationMs: 90000,
    defaultAspectRatio: '1:1',
    defaultResolution: preset.resolutions?.[0]?.value ?? '2K',
    aspectRatios: (
      preset.requestModel === 'rhart-image-g'
        ? GROK_4_2_LOW_ASPECT_RATIOS
        : preset.requestModel === 'seedream-v5-pro'
          ? ['1:1', '4:3', '3:4', '16:9', '9:16']
          : ASPECT_RATIOS
    ).map((value) => ({ value, label: value })),
    resolutions: [...(preset.resolutions ?? IMAGE_RESOLUTIONS)],
    inputLimits: { maxImages: preset.maxReferences ?? 1 },
    defaultExtraParams: {
      runninghub_model_api: true,
      runninghub_media_type: 'image',
      runninghub_request_model: preset.requestModel,
      ...(preset.officialRequestModel ? {
        runninghub_official_request_model: preset.officialRequestModel,
        runninghub_model_variant: 'low',
      } : {}),
      runninghub_max_reference_images: preset.maxReferences ?? 1,
      ...buildPresetExtraDefaults(preset),
      ...(preset.defaultExtraParams ?? {}),
    },
    extraParamsSchema: extraParamsSchema.length > 0 ? extraParamsSchema : undefined,
    resolveRequest: () => ({
      requestModel: `runninghub-model/${preset.requestModel}`,
      modeLabel: 'RunningHub 图像生成',
    }),
  };
}

export const imageModels: ImageModelDefinition[] = PRESETS.map(createImageModel);
