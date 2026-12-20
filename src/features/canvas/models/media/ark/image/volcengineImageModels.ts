import type { ImageModelDefinition } from '../../../types';

const ARK_BASE_URL = 'https://ark.cn-beijing.volces.com/api/v3';
const ASPECT_RATIOS = ['1:1', '4:3', '3:4', '16:9', '9:16', '3:2', '2:3', '21:9'] as const;

function createImageModel(input: {
  requestModel: string;
  displayName: string;
  description: string;
  resolutions: Array<{ value: string; label: string }>;
  maxImages?: number;
}): ImageModelDefinition {
  return {
    id: `ark/${input.requestModel}`,
    providerModelIds: [input.requestModel],
    mediaType: 'image',
    displayName: input.displayName,
    providerId: 'ark',
    description: input.description,
    eta: '30s',
    expectedDurationMs: 30000,
    defaultAspectRatio: '1:1',
    defaultResolution: input.resolutions[0]?.value ?? '2K',
    aspectRatios: ASPECT_RATIOS.map((value) => ({ value, label: value })),
    resolutions: input.resolutions,
    inputLimits: {
      maxImages: input.maxImages ?? 14,
      maxVideos: 0,
      maxAudios: 0,
    },
    defaultExtraParams: {
      custom_provider_base_url: ARK_BASE_URL,
      custom_provider_media_type: 'image',
      custom_provider_interface_template: 'openai-image',
      custom_provider_request_model: input.requestModel,
    },
    resolveRequest: ({ referenceImageCount }) => ({
      requestModel: `ark/${input.requestModel}`,
      modeLabel: referenceImageCount > 0 ? '图片编辑' : '图片生成',
    }),
  };
}

export const imageModels: ImageModelDefinition[] = [
  createImageModel({
    requestModel: 'doubao-seedream-5-0-pro-260628',
    displayName: 'Seedream 5.0 Pro',
    description: '火山方舟专业生图，支持 1K / 2K 单图输出',
    resolutions: [
      { value: '1K', label: '1K' },
      { value: '2K', label: '2K' },
    ],
    maxImages: 10,
  }),
  createImageModel({
    requestModel: 'doubao-seedream-5-0-260128',
    displayName: 'Seedream 5.0',
    description: '火山方舟原生生图，支持 2K / 3K 输出',
    resolutions: [
      { value: '2K', label: '2K' },
      { value: '3K', label: '3K' },
    ],
  }),
  createImageModel({
    requestModel: 'doubao-seedream-4-5-251128',
    displayName: 'Seedream 4.5',
    description: '火山方舟 Seedream 4.5 图像生成，支持多图参考',
    resolutions: [
      { value: '2K', label: '2K' },
      { value: '4K', label: '4K' },
    ],
  }),
  createImageModel({
    requestModel: 'doubao-seedream-4-0-250828',
    displayName: 'Seedream 4.0',
    description: '火山方舟 Seedream 4.0 图像生成，支持 1K / 2K / 4K',
    resolutions: [
      { value: '1K', label: '1K' },
      { value: '2K', label: '2K' },
      { value: '4K', label: '4K' },
    ],
  }),
];
