import type { VideoModelDefinition } from '../../../types';

const ARK_BASE_URL = 'https://ark.cn-beijing.volces.com/api/v3';
const ASPECT_RATIOS = ['adaptive', '16:9', '9:16', '1:1', '4:3', '3:4', '21:9'] as const;
const GENERATION_MODES = [
  { value: 'text_to_video', label: '文生视频' },
  { value: 'image_to_video', label: '图生视频' },
  { value: 'first_last_frame', label: '首尾帧' },
  { value: 'universal_reference', label: '全能参考' },
] as const;

function createVideoModel(input: {
  requestModel: string;
  displayName: string;
  description: string;
  resolutions: Array<{ value: string; label: string }>;
}): VideoModelDefinition {
  return {
    id: `ark/${input.requestModel}`,
    providerModelIds: [input.requestModel],
    mediaType: 'video',
    displayName: input.displayName,
    providerId: 'ark',
    description: input.description,
    eta: '2min',
    expectedDurationMs: 120000,
    defaultAspectRatio: 'adaptive',
    defaultResolution: input.resolutions[0]?.value ?? '720p',
    aspectRatios: ASPECT_RATIOS.map((value) => ({
      value,
      label: value === 'adaptive' ? '自适应' : value,
    })),
    resolutions: input.resolutions,
    capabilities: ['文生视频', '图生视频', '首尾帧', '全能参考'],
    generationModes: [...GENERATION_MODES],
    defaultGenerationMode: 'universal_reference',
    defaultDurationSeconds: 5,
    minDurationSeconds: 4,
    maxDurationSeconds: 15,
    durationStepSeconds: 1,
    inputLimits: {
      maxImages: 9,
      maxVideos: 3,
      maxAudios: 3,
    },
    defaultExtraParams: {
      custom_provider_base_url: ARK_BASE_URL,
      custom_provider_media_type: 'video',
      custom_provider_interface_template: 'ark-video-tasks',
      custom_provider_request_model: input.requestModel,
    },
    resolveRequest: () => ({
      requestModel: `ark/${input.requestModel}`,
      modeLabel: '视频生成',
    }),
  };
}

export const videoModels: VideoModelDefinition[] = [
  createVideoModel({
    requestModel: 'doubao-seedance-2-0-fast-260128',
    displayName: 'Seedance 2.0 Fast',
    description: '火山方舟 Seedance 2.0 Fast，支持 480p / 720p',
    resolutions: [
      { value: '480p', label: '480p' },
      { value: '720p', label: '720p' },
    ],
  }),
  createVideoModel({
    requestModel: 'doubao-seedance-2-0-260128',
    displayName: 'Seedance 2.0',
    description: '火山方舟 Seedance 2.0，支持 480p / 720p / 1080p / 4K',
    resolutions: [
      { value: '480p', label: '480p' },
      { value: '720p', label: '720p' },
      { value: '1080p', label: '1080p' },
      { value: '4k', label: '4K' },
    ],
  }),
  createVideoModel({
    requestModel: 'doubao-seedance-2-0-mini-260615',
    displayName: 'Seedance 2.0 Mini',
    description: '火山方舟 Seedance 2.0 Mini，沿用 Seedance 2.0 参数',
    resolutions: [
      { value: '480p', label: '480p' },
      { value: '720p', label: '720p' },
    ],
  }),
];
