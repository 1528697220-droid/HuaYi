import type { ImageModelDefinition } from '../../../types';

const ASPECT_RATIOS = [
  '1:1', '4:3', '3:4', '16:9', '9:16', '3:2', '2:3',
] as const;

const RESOLUTIONS = [
  { value: '1K', label: '1K' },
  { value: '2K', label: '2K' },
  { value: '4K', label: '4K' },
] as const;

function createAgnesImageModel(input: {
  id: string;
  displayName: string;
  description: string;
  eta?: string;
}): ImageModelDefinition {
  return {
    id: `agnes/${input.id}`,
    providerModelIds: [input.id],
    mediaType: 'image',
    displayName: input.displayName,
    providerId: 'agnes',
    description: input.description,
    eta: input.eta ?? '30s',
    expectedDurationMs: 30000,
    defaultAspectRatio: 'auto',
    defaultResolution: '1K',
    aspectRatios: ASPECT_RATIOS.map((value) => ({ value, label: value })),
    resolutions: input.id === 'agnes-image-2.0-flash'
      ? [{ value: '1K', label: '1K' }]
      : [...RESOLUTIONS],
    inputLimits: {
      maxImages: 8,
    },
    resolveRequest: ({ referenceImageCount }) => ({
      requestModel: `agnes/${input.id}`,
      modeLabel: referenceImageCount > 0 ? '图像编辑' : '图像生成',
    }),
  };
}

export const imageModels: ImageModelDefinition[] = [
  createAgnesImageModel({
    id: 'agnes-image-2.0-flash',
    displayName: 'Agnes Image 2.0 Flash',
    description: 'Agnes AI · Agnes Image 2.0 Flash 图像生成 / 图生图',
  }),
  createAgnesImageModel({
    id: 'agnes-image-2.1-flash',
    displayName: 'Agnes Image 2.1 Flash',
    description: 'Agnes AI · Agnes Image 2.1 Flash 图像生成 / 图像编辑',
  }),
];
