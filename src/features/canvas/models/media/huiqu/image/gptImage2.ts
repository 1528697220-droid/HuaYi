import type { ExtraParamDefinition, ImageModelDefinition } from '../../../types';

import {
  MART_IMAGE_OFFICIAL_VERSION_PARAM,
  MART_IMAGE_QUALITY_PARAM,
  defaultsFromExtraParamsSchema,
} from '../apimartParams';
import { createResolutionImagePricing } from '../martImagePricing';

export const HUIQU_GPT_IMAGE_2_MODEL_ID = 'mart/gpt-image-2';

/** 官方 size 枚举共 15 种比例 + auto，之前少了 auto / 3:1 / 1:3。 */
const ASPECT_RATIOS = [
  'auto', '1:1', '3:2', '2:3', '4:3', '3:4', '5:4', '4:5', '16:9', '9:16', '2:1', '1:2', '3:1', '1:3', '21:9', '9:21',
] as const;

const EXTRA_PARAMS_SCHEMA: ExtraParamDefinition[] = [
  MART_IMAGE_OFFICIAL_VERSION_PARAM,
  MART_IMAGE_QUALITY_PARAM,
  { key: 'nsfw_check', label: 'NSFW 检查', type: 'boolean', defaultValue: false },
];

export const imageModel: ImageModelDefinition = {
  id: HUIQU_GPT_IMAGE_2_MODEL_ID,
  providerModelIds: ['gpt-image-2', 'gpt-image-2-official'],
  mediaType: 'image',
  displayName: 'GPT-Image 2',
  providerId: 'mart',
  description: 'MART / APIMart · GPT-Image 2 图像生成与编辑',
  eta: '30s',
  expectedDurationMs: 30000,
  defaultAspectRatio: '1:1',
  defaultResolution: '2K',
  aspectRatios: ASPECT_RATIOS.map((value) => ({ value, label: value === 'auto' ? '自适应' : value })),
  resolutions: [
    { value: '1K', label: '1K' },
    { value: '2K', label: '2K' },
    { value: '4K', label: '4K' },
  ],
  defaultExtraParams: {
    custom_provider_base_url: 'https://api.apib.ai/v1',
    custom_provider_media_type: 'image',
    custom_provider_request_model: 'gpt-image-2',
    custom_provider_async_poll: true,
    ...defaultsFromExtraParamsSchema(EXTRA_PARAMS_SCHEMA),
  },
  extraParamsSchema: EXTRA_PARAMS_SCHEMA,
  // 官方：Ext 渠道最多 15 张参考图（官方渠道 16 张），这里按通用上限收。
  inputLimits: { maxImages: 15 },
  // 之前写死 0.068 CNY 是错的：APIMart 按美元计费，且分 1K/2K/4K 三档。
  pricing: createResolutionImagePricing({ '1K': 0.0085, '2K': 0.015, '4K': 0.022 }),
  resolveRequest: ({ referenceImageCount }) => ({
    requestModel: HUIQU_GPT_IMAGE_2_MODEL_ID,
    modeLabel: referenceImageCount > 0 ? '编辑模式' : '生成模式',
  }),
};
