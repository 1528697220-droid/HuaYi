import type { ExtraParamDefinition, ImageModelDefinition } from '../../../types';

import {
  MART_IMAGE_OFFICIAL_VERSION_PARAM,
  defaultsFromExtraParamsSchema,
} from '../apimartParams';
import { createResolutionImagePricing } from '../martImagePricing';

export const HUIQU_GEMINI_31_FLASH_IMAGE_PREVIEW_MODEL_ID = 'mart/gemini-3.1-flash-image-preview';

const ASPECT_RATIOS = [
  'auto', '1:1', '3:2', '2:3', '4:3', '3:4', '5:4', '4:5', '16:9', '9:16', '2:1', '1:2', '21:9',
  '1:4', '4:1', '1:8', '8:1',
] as const;

const EXTRA_PARAMS_SCHEMA: ExtraParamDefinition[] = [
  MART_IMAGE_OFFICIAL_VERSION_PARAM,
  { key: 'nsfw_check', label: 'NSFW 检查', type: 'boolean', defaultValue: false },
  // 官方独有：用 Google 搜索结果增强提示词 / 用 Google 图片做视觉参考（后者需先开前者）
  { key: 'google_search', label: 'Google 搜索增强', type: 'boolean', defaultValue: false },
  { key: 'google_image_search', label: 'Google 图片增强', type: 'boolean', defaultValue: false },
];

export const imageModel: ImageModelDefinition = {
  id: HUIQU_GEMINI_31_FLASH_IMAGE_PREVIEW_MODEL_ID,
  providerModelIds: ['gemini-3.1-flash-image-preview'],
  mediaType: 'image',
  displayName: 'Nano Banana 2',
  providerId: 'mart',
  description: 'MART / APIMart · Nano Banana 2 图像生成',
  eta: '30s',
  expectedDurationMs: 30000,
  defaultAspectRatio: '1:1',
  defaultResolution: '2K',
  aspectRatios: ASPECT_RATIOS.map((value) => ({ value, label: value === 'auto' ? '自动' : value })),
  resolutions: [
    { value: '0.5K', label: '0.5K' },
    { value: '1K', label: '1K' },
    { value: '2K', label: '2K' },
    { value: '4K', label: '4K' },
  ],
  defaultExtraParams: {
    custom_provider_base_url: 'https://api.apib.ai/v1',
    custom_provider_media_type: 'image',
    custom_provider_request_model: 'gemini-3.1-flash-image-preview',
    custom_provider_async_poll: true,
    ...defaultsFromExtraParamsSchema(EXTRA_PARAMS_SCHEMA),
  },
  extraParamsSchema: EXTRA_PARAMS_SCHEMA,
  inputLimits: {
    maxImages: 14,
  },
  pricing: createResolutionImagePricing({
    '0.5K': 0.0536,
    '1K': 0.0536,
    '2K': 0.0808,
    '4K': 0.1208,
  }),
  resolveRequest: ({ referenceImageCount }) => ({
    requestModel: 'mart/gemini-3.1-flash-image-preview',
    modeLabel: referenceImageCount > 0 ? '编辑模式' : '生成模式',
  }),
};
