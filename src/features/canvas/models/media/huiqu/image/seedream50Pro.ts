import type { ExtraParamDefinition, ImageModelDefinition } from '../../../types';

import { defaultsFromExtraParamsSchema } from '../apimartParams';
import { createResolutionImagePricing } from '../martImagePricing';

export const HUIQU_SEEDREAM_50_PRO_MODEL_ID = 'mart/seedream-5.0-pro';
const APIMART_SEEDREAM_50_PRO_REQUEST_MODEL = 'seedream-5-0-pro';

const ASPECT_RATIOS = [
  'auto', '1:1', '4:3', '3:4', '16:9', '9:16', '3:2', '2:3', '2:1', '1:2', '21:9',
] as const;

const EXTRA_PARAMS_SCHEMA: ExtraParamDefinition[] = [
  {
    key: 'output_format', label: '\u8f93\u51fa\u683c\u5f0f', type: 'enum', defaultValue: 'jpeg',
    options: [{ value: 'jpeg', label: 'JPEG' }, { value: 'png', label: 'PNG' }],
  },
  {
    key: 'background', label: '\u80cc\u666f', type: 'enum', defaultValue: 'opaque',
    options: [{ value: 'opaque', label: '\u4e0d\u900f\u660e' }, { value: 'transparent', label: '\u900f\u660e' }],
  },
  { key: 'layer_decomposition', label: '\u56fe\u5c42\u62c6\u5206', type: 'boolean', defaultValue: false },
  { key: 'watermark', label: '\u6dfb\u52a0\u6c34\u5370', type: 'boolean', defaultValue: false },
  { key: 'nsfw_check', label: 'NSFW \u68c0\u67e5', type: 'boolean', defaultValue: false },
];

export const imageModel: ImageModelDefinition = {
  id: HUIQU_SEEDREAM_50_PRO_MODEL_ID,
  providerModelIds: ['seedream-5.0-pro', APIMART_SEEDREAM_50_PRO_REQUEST_MODEL],
  mediaType: 'image',
  displayName: 'Seedream 5.0 Pro',
  providerId: 'mart',
  description: 'MART / APIMart \u00b7 Seedream 5.0 Pro \u56fe\u50cf\u751f\u6210\u4e0e\u7f16\u8f91',
  eta: '60s',
  expectedDurationMs: 60000,
  defaultAspectRatio: 'auto',
  defaultResolution: '1K',
  aspectRatios: ASPECT_RATIOS.map((value) => ({ value, label: value === 'auto' ? '\u81ea\u9002\u5e94' : value })),
  resolutions: [
    { value: '1K', label: '1K' },
    { value: '1.5K', label: '1.5K' },
    { value: '2K', label: '2K' },
  ],
  defaultExtraParams: {
    custom_provider_base_url: 'https://api.apib.ai/v1',
    custom_provider_media_type: 'image',
    custom_provider_request_model: APIMART_SEEDREAM_50_PRO_REQUEST_MODEL,
    custom_provider_async_poll: true,
    ...defaultsFromExtraParamsSchema(EXTRA_PARAMS_SCHEMA),
  },
  extraParamsSchema: EXTRA_PARAMS_SCHEMA,
  pricing: createResolutionImagePricing({ '1K': 0.036, '1.5K': 0.036, '2K': 0.072 }),
  inputLimits: { maxImages: 10 },
  resolveRequest: ({ referenceImageCount }) => ({
    requestModel: 'mart/' + APIMART_SEEDREAM_50_PRO_REQUEST_MODEL,
    modeLabel: referenceImageCount > 0 ? '\u7f16\u8f91\u6a21\u5f0f' : '\u751f\u6210\u6a21\u5f0f',
  }),
};
