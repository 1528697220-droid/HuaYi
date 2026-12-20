import type { ImageModelDefinition } from '../../../types';
import { createGrsaiImagePricing } from '../grsaiPricing';

export const GRSAI_NANO_BANANA_PRO_MODEL_ID = 'grsai/nano-banana-pro';

const ASPECT_RATIOS = [
  'auto',
  '1:1',
  '16:9',
  '9:16',
  '4:3',
  '3:4',
  '3:2',
  '2:3',
  '5:4',
  '4:5',
  '21:9',
] as const;

export const imageModel: ImageModelDefinition = {
  id: GRSAI_NANO_BANANA_PRO_MODEL_ID,
  providerModelIds: ['nano-banana-pro'],
  mediaType: 'image',
  displayName: 'Nano Banana Pro',
  providerId: 'grsai',
  pricing: createGrsaiImagePricing('nano-banana-pro'),
  description: 'Grsai · Nano Banana Pro 绘图',
  eta: '60s',
  expectedDurationMs: 60000,
  defaultAspectRatio: 'auto',
  defaultResolution: '2K',
  aspectRatios: ASPECT_RATIOS.map((value) => ({ value, label: value === 'auto' ? '自动' : value })),
  resolutions: [
    { value: '1K', label: '1K' },
    { value: '2K', label: '2K' },
    { value: '4K', label: '4K' },
  ],
  defaultExtraParams: {
    custom_provider_base_url: 'https://grsaiapi.com',
    custom_provider_media_type: 'image',
    custom_provider_request_model: 'nano-banana-pro',
    custom_provider_protocol: 'grsai-draw',
  },
  resolveRequest: ({ referenceImageCount }) => ({
    requestModel: 'grsai/nano-banana-pro',
    modeLabel: referenceImageCount > 0 ? '图像编辑' : '图像生成',
  }),
};



