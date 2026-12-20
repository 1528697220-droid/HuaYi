import type { ImageModelDefinition } from '../../../types';

import type { ExtraParamDefinition } from '../../../types';

import { defaultsFromExtraParamsSchema } from '../apimartParams';
import { createFlatImagePricing } from '../martImagePricing';

const REQUEST_MODEL = 'seedream-5-0-flash';
const ASPECT_RATIOS = [
  'auto', '1:1', '4:3', '3:4', '16:9', '9:16', '3:2', '2:3', '2:1', '1:2', '21:9',
] as const;

const EXTRA_PARAMS_SCHEMA: ExtraParamDefinition[] = [
  {
    key: 'output_format',
    label: '输出格式',
    type: 'enum',
    defaultValue: 'jpeg',
    options: [{ value: 'jpeg', label: 'JPEG' }, { value: 'png', label: 'PNG' }],
  },
  {
    key: 'background',
    label: '背景',
    type: 'enum',
    defaultValue: 'opaque',
    options: [
      { value: 'opaque', label: '不透明' },
      { value: 'transparent', label: '透明' },
    ],
  },
  { key: 'watermark', label: '添加水印', type: 'boolean', defaultValue: false },
  { key: 'nsfw_check', label: 'NSFW 检查', type: 'boolean', defaultValue: false },
];

export const imageModel: ImageModelDefinition = {
  id: 'mart/seedream-5.0-flash',
  providerModelIds: [REQUEST_MODEL, 'seedream-5.0-flash'],
  mediaType: 'image',
  displayName: 'Seedream 5.0 Flash',
  providerId: 'mart',
  description: 'MART / APIMart · Seedream 5.0 Flash 图像生成与编辑',
  eta: '30s',
  expectedDurationMs: 30000,
  defaultAspectRatio: '1:1',
  defaultResolution: '2K',
  aspectRatios: ASPECT_RATIOS.map((value) => ({ value, label: value === 'auto' ? '自适应' : value })),
  // 官方：1K / 1.5K / 2K 三档同价，之前漏了 1.5K。
  resolutions: [
    { value: '1K', label: '1K' },
    { value: '1.5K', label: '1.5K' },
    { value: '2K', label: '2K' },
  ],
  defaultExtraParams: {
    custom_provider_base_url: 'https://api.apib.ai/v1',
    custom_provider_media_type: 'image',
    custom_provider_request_model: REQUEST_MODEL,
    custom_provider_async_poll: true,
    ...defaultsFromExtraParamsSchema(EXTRA_PARAMS_SCHEMA),
  },
  extraParamsSchema: EXTRA_PARAMS_SCHEMA,
  pricing: createFlatImagePricing(0.0144),
  inputLimits: { maxImages: 10 },
  resolveRequest: ({ referenceImageCount }) => ({
    requestModel: 'mart/' + REQUEST_MODEL,
    modeLabel: referenceImageCount > 0 ? '编辑模式' : '生成模式',
  }),
};
