import type { ExtraParamDefinition, ImageModelDefinition } from '../../../types';

import {
  MART_IMAGE_FULL_QUALITY_PARAM,
  MART_MODEL_VARIANT_PARAM_KEY,
  defaultsFromExtraParamsSchema,
} from '../apimartParams';
import { createQualityImagePricing } from '../martImagePricing';

/**
 * APIMart 没有 `gpt-image-2.5` 这个模型 ID。官方只有：
 *   gpt-image-2.5-flare / gpt-image-2.5-sunburst（按 token 计费）
 *   gpt-image-2.5-ext（Ext 渠道，用 version 选 flare/sunburst）
 * 之前直接传 `gpt-image-2.5`，上游必然报模型不存在。
 * 这里默认 flare（官方推荐的通用档），用「模型版本」参数切 sunburst。
 */
const REQUEST_MODEL = 'gpt-image-2.5-flare';
const ASPECT_RATIOS = [
  'auto', '1:1', '3:2', '2:3', '4:3', '3:4', '5:4', '4:5', '16:9', '9:16', '2:1', '1:2', '21:9', '9:21',
  '3:1', '1:3',
] as const;

const EXTRA_PARAMS_SCHEMA: ExtraParamDefinition[] = [
  {
    key: MART_MODEL_VARIANT_PARAM_KEY,
    label: '模型版本',
    type: 'enum',
    defaultValue: 'flare',
    options: [{ value: 'flare', label: 'Flare（快）' }, { value: 'sunburst', label: 'Sunburst（精）' }],
  },
  MART_IMAGE_FULL_QUALITY_PARAM,
  {
    key: 'output_format',
    label: '输出格式',
    type: 'enum',
    defaultValue: 'png',
    options: [{ value: 'png', label: 'PNG' }, { value: 'jpeg', label: 'JPEG' }, { value: 'webp', label: 'WebP' }],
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
  {
    key: 'moderation',
    label: '审核强度',
    type: 'enum',
    defaultValue: 'low',
    options: [{ value: 'low', label: '低' }, { value: 'auto', label: '自动' }],
  },
  {
    key: 'batchSize',
    label: '生成数量',
    type: 'enum',
    defaultValue: 1,
    options: [1, 2, 3, 4].map((value) => ({ value, label: String(value) })),
  },
];

export const imageModel: ImageModelDefinition = {
  id: 'mart/gpt-image-2.5',
  providerModelIds: [REQUEST_MODEL, 'gpt-image-2.5-sunburst', 'gpt-image-2.5', 'gpt-image-2.5-ext'],
  mediaType: 'image',
  displayName: 'GPT-Image 2.5',
  providerId: 'mart',
  description: 'MART / APIMart · GPT-Image 2.5（Flare / Sunburst）图像生成与编辑',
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
    custom_provider_request_model: REQUEST_MODEL,
    custom_provider_async_poll: true,
    ...defaultsFromExtraParamsSchema(EXTRA_PARAMS_SCHEMA),
  },
  extraParamsSchema: EXTRA_PARAMS_SCHEMA,
  inputLimits: { maxImages: 16 },
  // token 计费：1K 官方参考价 low $0.0047 / medium $0.0106 / high 以上 $0.042，
  // 2K、4K 为按面积折算的预估值。
  pricing: createQualityImagePricing({
    baseByQuality: { low: 0.0047, medium: 0.0106, high: 0.042, xhigh: 0.042, max: 0.042 },
    defaultQuality: 'medium',
  }),
  resolveRequest: ({ referenceImageCount }) => ({
    requestModel: 'mart/' + REQUEST_MODEL,
    modeLabel: referenceImageCount > 0 ? '编辑模式' : '生成模式',
  }),
};
