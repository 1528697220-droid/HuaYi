import type { ImageModelDefinition } from '../../../types';
import { createGrsaiImagePricing } from '../grsaiPricing';

export const GRSAI_NANO_BANANA_MODEL_ID = 'grsai/nano-banana';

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
  id: GRSAI_NANO_BANANA_MODEL_ID,
  providerModelIds: ['nano-banana'],
  mediaType: 'image',
  displayName: 'Nano Banana',
  providerId: 'grsai',
  pricing: createGrsaiImagePricing('nano-banana'),
  description: 'Grsai · Nano Banana 绘图',
  eta: '30s',
  expectedDurationMs: 30000,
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
    custom_provider_request_model: 'nano-banana',
    custom_provider_protocol: 'grsai-draw',
  },
  resolveRequest: ({ referenceImageCount }) => ({
    requestModel: 'grsai/nano-banana',
    modeLabel: referenceImageCount > 0 ? '图像编辑' : '图像生成',
  }),
};



