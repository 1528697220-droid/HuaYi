import type { ExtraParamDefinition, ImageModelDefinition } from '../../../types';

import {
  MART_IMAGE_OFFICIAL_VERSION_PARAM,
  defaultsFromExtraParamsSchema,
} from '../apimartParams';
import { createFlatImagePricing } from '../martImagePricing';

/**
 * 官方模型 ID 是 `gemini-2.5-flash-image-preview`（Ext）/
 * `gemini-2.5-flash-image-preview-official`（官方渠道，别名 nano-banana）。
 * 之前写成 `gemini-2.5-flash-image`（少了 -preview），APIMart 没有这个 ID，
 * 且 resolveMartVariantRequestModel 的渠道映射也命不中 → 请求必然失败。
 */
const REQUEST_MODEL = 'gemini-2.5-flash-image-preview';
const ASPECT_RATIOS = [
  'auto', '1:1', '3:2', '2:3', '4:3', '3:4', '5:4', '4:5', '16:9', '9:16', '21:9',
] as const;

const EXTRA_PARAMS_SCHEMA: ExtraParamDefinition[] = [
  MART_IMAGE_OFFICIAL_VERSION_PARAM,
  { key: 'nsfw_check', label: 'NSFW 检查', type: 'boolean', defaultValue: false },
];

export const imageModel: ImageModelDefinition = {
  id: 'mart/nano-banana',
  providerModelIds: [REQUEST_MODEL, 'nano-banana', 'nano-banana-ext'],
  mediaType: 'image',
  displayName: 'Nano Banana',
  providerId: 'mart',
  description: 'MART / APIMart · Nano Banana 图像生成与编辑（仅 1K）',
  eta: '30s',
  expectedDurationMs: 30000,
  defaultAspectRatio: '1:1',
  // 官方文档：Nano Banana 只支持 1K 输出。之前给到 4K，选 2K/4K 会被上游拒绝。
  defaultResolution: '1K',
  aspectRatios: ASPECT_RATIOS.map((value) => ({ value, label: value === 'auto' ? '自适应' : value })),
  resolutions: [{ value: '1K', label: '1K' }],
  defaultExtraParams: {
    custom_provider_base_url: 'https://api.apib.ai/v1',
    custom_provider_media_type: 'image',
    custom_provider_request_model: REQUEST_MODEL,
    custom_provider_async_poll: true,
    ...defaultsFromExtraParamsSchema(EXTRA_PARAMS_SCHEMA),
  },
  extraParamsSchema: EXTRA_PARAMS_SCHEMA,
  inputLimits: { maxImages: 14 },
  pricing: createFlatImagePricing(0.0312),
  resolveRequest: ({ referenceImageCount }) => ({
    requestModel: 'mart/' + REQUEST_MODEL,
    modeLabel: referenceImageCount > 0 ? '编辑模式' : '生成模式',
  }),
};
