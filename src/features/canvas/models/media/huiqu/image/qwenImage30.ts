import type { ExtraParamDefinition, ImageModelDefinition } from '../../../types';

import { defaultsFromExtraParamsSchema, MART_MODEL_VARIANT_PARAM_KEY } from '../apimartParams';
import { createResolutionImagePricing } from '../martImagePricing';

export const HUIQU_QWEN_IMAGE_30_MODEL_ID = 'mart/qwen-image-3.0';
const APIMART_QWEN_IMAGE_30_REQUEST_MODEL = 'qwen-image-3.0';

const ASPECT_RATIOS = ['1:1', '4:3', '3:4', '16:9', '9:16', '3:2', '2:3'] as const;
const EXTRA_PARAMS_SCHEMA: ExtraParamDefinition[] = [
  {
    key: 'batchSize', label: '\u751f\u6210\u6570\u91cf', type: 'enum', defaultValue: 1, min: 1, max: 6,
    options: [1, 2, 3, 4, 5, 6].map((value) => ({ value, label: String(value) })),
  },
  {
    key: MART_MODEL_VARIANT_PARAM_KEY, label: '\u6a21\u578b\u7248\u672c', type: 'enum', defaultValue: 'standard',
    options: [{ value: 'standard', label: '\u6807\u51c6\u7248' }, { value: 'pro', label: 'Pro \u7248' }],
  },
  { key: 'negative_prompt', label: '\u53cd\u5411\u63d0\u793a\u8bcd', type: 'string', defaultValue: '' },
  { key: 'prompt_extend', label: 'Prompt \u6269\u5199', type: 'boolean', defaultValue: false },
  {
    key: 'prompt_extend_mode', label: '\u6269\u5199\u6a21\u5f0f', type: 'enum', defaultValue: 'direct',
    options: [{ value: 'direct', label: '\u76f4\u63a5' }, { value: 'agent', label: 'Agent' }],
  },
  { key: 'nsfw_check', label: 'NSFW \u68c0\u67e5', type: 'boolean', defaultValue: false },
];

export const imageModel: ImageModelDefinition = {
  id: HUIQU_QWEN_IMAGE_30_MODEL_ID,
  providerModelIds: [APIMART_QWEN_IMAGE_30_REQUEST_MODEL, 'qwen-image-3.0-pro'],
  mediaType: 'image',
  displayName: 'Qwen Image 3.0',
  providerId: 'mart',
  description: 'MART / APIMart \u00b7 Qwen Image 3.0 \u56fe\u50cf\u751f\u6210\u4e0e\u7f16\u8f91',
  eta: '60s',
  expectedDurationMs: 60000,
  defaultAspectRatio: '1:1',
  defaultResolution: '1K',
  aspectRatios: ASPECT_RATIOS.map((value) => ({ value, label: value })),
  resolutions: [{ value: '1K', label: '1K' }, { value: '2K', label: '2K' }],
  defaultExtraParams: {
    custom_provider_base_url: 'https://api.apib.ai/v1',
    custom_provider_media_type: 'image',
    custom_provider_request_model: APIMART_QWEN_IMAGE_30_REQUEST_MODEL,
    custom_provider_async_poll: true,
    ...defaultsFromExtraParamsSchema(EXTRA_PARAMS_SCHEMA),
  },
  extraParamsSchema: EXTRA_PARAMS_SCHEMA,
  inputLimits: { maxImages: 3 },
  pricing: createResolutionImagePricing({ '1K': 0.0206, '2K': 0.0206 }),
  resolveRequest: ({ referenceImageCount }) => ({
    requestModel: 'mart/' + APIMART_QWEN_IMAGE_30_REQUEST_MODEL,
    modeLabel: referenceImageCount > 0 ? '\u7f16\u8f91\u6a21\u5f0f' : '\u751f\u6210\u6a21\u5f0f',
  }),
};
