import type { ImageModelDefinition } from '../../../types';
import { createGrsaiImagePricing } from '../grsaiPricing';

const model = 'nano-banana-3';
const id = `grsai/${model}`;
const aspectRatios = [
  'auto', '1:1', '16:9', '9:16', '4:3', '3:4', '3:2', '2:3',
  '5:4', '4:5', '21:9', '1:4', '4:1', '1:8', '8:1',
];

export const imageModel: ImageModelDefinition = {
  id,
  providerModelIds: [model],
  mediaType: 'image',
  displayName: 'Nano Banana 3',
  providerId: 'grsai',
  description: 'Grsai · Nano Banana 3',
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
