import type { ExtraParamDefinition, ImageModelDefinition } from '../../../types';

import { defaultsFromExtraParamsSchema } from '../apimartParams';
import { createResolutionImagePricing } from '../martImagePricing';

const REQUEST_MODEL = 'seedream-5-5';
const ASPECT_RATIOS = [
  'auto', '1:1', '4:3', '3:4', '16:9', '9:16', '3:2', '2:3', '2:1', '1:2', '21:9',
] as const;

const EXTRA_PARAMS_SCHEMA: ExtraParamDefinition[] = [
  {
    key: 'output_format',
    label: '输出格式',
    type: 'enum',
    defaultValue: 'png',
    options: [{ value: 'png', label: 'PNG' }, { value: 'jpeg', label: 'JPEG' }],
  },
  {
    key: 'background',
    label: '背景',
    type: 'enum',
    defaultValue: 'auto',
    options: [
      { value: 'auto', label: '自动' },
      { value: 'opaque', label: '不透明' },
      { value: 'transparent', label: '透明' },
    ],
  },
  { key: 'watermark', label: '添加水印', type: 'boolean', defaultValue: false },
  { key: 'nsfw_check', label: 'NSFW 检查', type: 'boolean', defaultValue: false },
];

export const imageModel: ImageModelDefinition = {
  id: 'mart/seedream-5-5',
  providerModelIds: [REQUEST_MODEL],
  mediaType: 'image',
  displayName: 'Seedream 5.5',
  providerId: 'mart',
  description: 'MART / APIMart · Seedream 5.5 图像生成与编辑（文生图 / 图生图）',
  eta: '40s',
  expectedDurationMs: 40000,
  defaultAspectRatio: '1:1',
  defaultResolution: '2K',
  aspectRatios: ASPECT_RATIOS.map((value) => ({
    value,
    label: value === 'auto' ? '自适应' : value,
  })),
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
  pricing: createResolutionImagePricing({ '1K': 0.016, '1.5K': 0.016, '2K': 0.028 }),
  inputLimits: { maxImages: 10 },
  resolveRequest: ({ referenceImageCount }) => ({
    requestModel: 'mart/' + REQUEST_MODEL,
    modeLabel: referenceImageCount > 0 ? '图生图' : '文生图',
  }),
};
