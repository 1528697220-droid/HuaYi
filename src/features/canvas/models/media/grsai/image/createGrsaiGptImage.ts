import type { ImageModelDefinition } from '../../../types';
import { grsaiQualityParam } from '../../../imageQuality';
import { createGrsaiImagePricing } from '../grsaiPricing';

/**
 * Grsai 的 GPT Image 2.5 / 2.6 系列（Flare 快、Sunburst 精）。
 * 走 grsai-generate 协议：POST https://grsaiapi.com/v1/api/generate，
 * 比例字段按官方像素值发送（见 grsaiParameters），quality 档位由 grsaiQualityParam 决定。
 */
const ASPECT_RATIOS = [
  'auto', '1:1', '16:9', '9:16', '4:3', '3:4', '3:2', '2:3',
  '5:4', '4:5', '21:9', '9:21',
];

const DISPLAY_NAMES: Record<string, string> = {
  'gpt-image-2.5': 'GPT Image 2.5',
  'gpt-image-2.5-flare': 'GPT Image 2.5 Flare',
  'gpt-image-2.5-sunburst': 'GPT Image 2.5 Sunburst',
  'gpt-image-2.6': 'GPT Image 2.6',
  'gpt-image-2.6-flare': 'GPT Image 2.6 Flare',
  'gpt-image-2.6-sunburst': 'GPT Image 2.6 Sunburst',
};

export function createGrsaiGptImage(model: string): ImageModelDefinition {
  const id = `grsai/${model}`;
  const displayName = DISPLAY_NAMES[model] ?? model;
  const sizes = /-(flare|sunburst)$/.test(model) ? ['1K', '2K', '4K'] : ['1K'];
  const quality = grsaiQualityParam(model);
  return {
    id,
    providerModelIds: [model],
    mediaType: 'image',
    displayName,
    providerId: 'grsai',
    description: `Grsai · ${displayName}`,
    pricing: createGrsaiImagePricing(model),
    eta: '30s',
    expectedDurationMs: 30000,
    defaultAspectRatio: 'auto',
    defaultResolution: '2K',
    aspectRatios: ASPECT_RATIOS.map((value) => ({ value, label: value === 'auto' ? '自动' : value })),
    resolutions: sizes.map((value) => ({ value, label: value })),
    defaultExtraParams: {
      custom_provider_base_url: 'https://grsaiapi.com',
      custom_provider_media_type: 'image',
      custom_provider_request_model: model,
      custom_provider_protocol: 'grsai-generate',
      ...(quality ? { quality: quality.defaultValue } : {}),
    },
    ...(quality ? { extraParamsSchema: [quality] } : {}),
    resolveRequest: ({ referenceImageCount }) => ({
      requestModel: id,
      modeLabel: referenceImageCount > 0 ? '图像编辑' : '图像生成',
    }),
  };
}
