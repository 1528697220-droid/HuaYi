import type { ExtraParamDefinition, ImageModelDefinition } from '../../../types';

import { defaultsFromExtraParamsSchema } from '../apimartParams';
import { createFlatImagePricing } from '../martImagePricing';

export const HUIQU_JIMENG_50_MODEL_ID = 'mart/jimeng-5.0';

/**
 * 「即梦 5.0」在 APIMart 上对应的是 Seedream 5.0 Lite。
 *
 * 之前写的请求模型是 `doubao-seedream-5.0-lite`：APIMart 没有 `doubao-` 前缀，
 * 官方 ID 是 `seedream-5-0-lite`（也接受 seedream-5.0-lite），所以请求必然失败。
 * 同时官方 Lite 只支持 2K / 3K / 4K（不支持 1K、9:21），档位也一并纠正。
 */
const REQUEST_MODEL = 'seedream-5-0-lite';

const ASPECT_RATIOS = [
  'auto', '1:1', '3:2', '2:3', '4:3', '3:4', '5:4', '4:5', '16:9', '9:16', '2:1', '1:2', '21:9',
] as const;

const EXTRA_PARAMS_SCHEMA: ExtraParamDefinition[] = [
  {
    key: 'output_format',
    label: '输出格式',
    type: 'enum',
    defaultValue: 'jpeg',
    options: [{ value: 'jpeg', label: 'JPEG' }, { value: 'png', label: 'PNG' }],
  },
  { key: 'watermark', label: '添加水印', type: 'boolean', defaultValue: false },
  { key: 'nsfw_check', label: 'NSFW 检查', type: 'boolean', defaultValue: false },
];

export const imageModel: ImageModelDefinition = {
  id: HUIQU_JIMENG_50_MODEL_ID,
  providerModelIds: ['jimeng-5.0', 'seedream-5.0', REQUEST_MODEL, 'seedream-5.0-lite'],
  mediaType: 'image',
  displayName: '即梦 5.0',
  providerId: 'mart',
  description: 'MART / APIMart · 即梦 5.0（Seedream 5.0 Lite）· 2K–4K',
  eta: '30s',
  expectedDurationMs: 30000,
  defaultAspectRatio: '1:1',
  defaultResolution: '2K',
  aspectRatios: ASPECT_RATIOS.map((value) => ({ value, label: value === 'auto' ? '自适应' : value })),
  resolutions: [
    { value: '2K', label: '2K' },
    { value: '3K', label: '3K' },
    { value: '4K', label: '4K' },
  ],
  defaultExtraParams: {
    custom_provider_base_url: 'https://api.apib.ai/v1',
    custom_provider_media_type: 'image',
    custom_provider_request_model: REQUEST_MODEL,
    custom_provider_async_poll: true,
    ...defaultsFromExtraParamsSchema(EXTRA_PARAMS_SCHEMA),
  },
  extraParamsSchema: EXTRA_PARAMS_SCHEMA,
  inputLimits: { maxImages: 14 },
  // Lite 的 2K / 3K / 4K 同价
  pricing: createFlatImagePricing(0.028),
  resolveRequest: ({ referenceImageCount }) => ({
    requestModel: 'mart/' + REQUEST_MODEL,
    modeLabel: referenceImageCount > 0 ? '编辑模式' : '生成模式',
  }),
};
