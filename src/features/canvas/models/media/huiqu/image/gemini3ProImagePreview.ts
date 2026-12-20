import type { ExtraParamDefinition, ImageModelDefinition } from '../../../types';

import {
  MART_IMAGE_OFFICIAL_VERSION_PARAM,
  defaultsFromExtraParamsSchema,
} from '../apimartParams';
import { createResolutionImagePricing } from '../martImagePricing';

export const HUIQU_GEMINI_3_PRO_IMAGE_PREVIEW_MODEL_ID = 'mart/gemini-3-pro-image-preview';

const ASPECT_RATIOS = [
  'auto', '1:1', '3:2', '2:3', '4:3', '3:4', '5:4', '4:5', '16:9', '9:16', '21:9',
] as const;

const EXTRA_PARAMS_SCHEMA: ExtraParamDefinition[] = [
  MART_IMAGE_OFFICIAL_VERSION_PARAM,
  { key: 'nsfw_check', label: 'NSFW 检查', type: 'boolean', defaultValue: false },
];

export const imageModel: ImageModelDefinition = {
  id: HUIQU_GEMINI_3_PRO_IMAGE_PREVIEW_MODEL_ID,
  providerModelIds: ['gemini-3-pro-image-preview'],
  mediaType: 'image',
  displayName: 'Nano Banana Pro',
  providerId: 'mart',
  description: 'MART / APIMart · Nano Banana Pro 图像生成',
  eta: '60s',
  expectedDurationMs: 60000,
  defaultAspectRatio: '1:1',
  defaultResolution: '2K',
  aspectRatios: ASPECT_RATIOS.map((value) => ({ value, label: value === 'auto' ? '自动' : value })),
  resolutions: [
    { value: '1K', label: '1K' },
    { value: '2K', label: '2K' },
    { value: '4K', label: '4K' },
  ],
  defaultExtraParams: {
    custom_provider_base_url: 'https://api.apib.ai/v1',
    custom_provider_media_type: 'image',
    custom_provider_request_model: 'gemini-3-pro-image-preview',
    custom_provider_async_poll: true,
    ...defaultsFromExtraParamsSchema(EXTRA_PARAMS_SCHEMA),
  },
  extraParamsSchema: EXTRA_PARAMS_SCHEMA,
  inputLimits: {
    maxImages: 14,
  },
  pricing: createResolutionImagePricing({ '1K': 0.1072, '2K': 0.1072, '4K': 0.192 }),
  resolveRequest: ({ referenceImageCount }) => ({
    requestModel: 'mart/gemini-3-pro-image-preview',
    modeLabel: referenceImageCount > 0 ? '编辑模式' : '生成模式',
  }),
};
