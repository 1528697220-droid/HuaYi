import type { ImageModelDefinition } from '../../../types';
import { createGrsaiImagePricing } from '../grsaiPricing';

/**
 * Nano Banana 2.1（Grsai）
 *
 * 官方公告 2026-10-07 上线，接口与 Nano Banana 2 一致，只替换 model 名：
 * POST https://grsaiapi.com/v1/api/generate，字段 prompt / images / aspectRatio / imageSize / replyType。
 * 分辨率 1K / 2K / 4K（默认 2K），比例含 1:4、4:1、1:8、8:1 四种极端画幅。
 * 计费：1200 积分/次，官网 20,000 积分 ≈ ¥1 → ¥0.06/次。
 */
const model = 'nano-banana-2.1';
const id = `grsai/${model}`;
const aspectRatios = [
  'auto', '1:1', '2:3', '3:2', '3:4', '4:3', '4:5', '5:4',
  '9:16', '16:9', '21:9', '1:4', '4:1', '1:8', '8:1',
];

export const imageModel: ImageModelDefinition = {
  id,
  providerModelIds: [model],
  mediaType: 'image',
  displayName: 'Nano Banana 2.1',
  providerId: 'grsai',
  description: 'Grsai · Nano Banana 2.1',
  pricing: createGrsaiImagePricing(model),
  eta: '30s',
  expectedDurationMs: 30000,
  defaultAspectRatio: 'auto',
  defaultResolution: '2K',
  aspectRatios: aspectRatios.map((value) => ({ value, label: value === 'auto' ? '自动' : value })),
  resolutions: ['1K', '2K', '4K'].map((value) => ({ value, label: value })),
  defaultExtraParams: {
    custom_provider_base_url: 'https://grsaiapi.com',
    custom_provider_media_type: 'image',
    custom_provider_request_model: model,
    custom_provider_protocol: 'grsai-generate',
  },
  resolveRequest: ({ referenceImageCount }) => ({
    requestModel: id,
    modeLabel: referenceImageCount > 0 ? '图像编辑' : '图像生成',
  }),
};
