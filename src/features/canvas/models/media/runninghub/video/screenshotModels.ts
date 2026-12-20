import type { ExtraParamDefinition, VideoModelDefinition } from '../../../types';

const AUTO_VIDEO_ASPECT_RATIO = 'auto';

const DEFAULT_ASPECT_RATIOS = [
  '16:9',
  '9:16',
  '1:1',
  '4:3',
  '3:4',
] as const;

const DEFAULT_RESOLUTIONS = [
  { value: '480p', label: '480p' },
  { value: '720p', label: '720p' },
  { value: '1080p', label: '1080p' },
];

interface RunningHubVideoPreset {
  slug: string;
  displayName: string;
  requestModel: string;
  standardRequestModel?: string;
  modes?: Array<{ value: string; label: string }>;
  defaultMode?: string;
  defaultDuration?: number;
  minDuration?: number;
  maxDuration?: number;
  maxImages?: number;
  maxVideos?: number;
  maxAudios?: number;
  useWorkflowApi?: boolean;
  endpoint?: string;
  extraParams?: Record<string, unknown>;
  extraParamsSchema?: ExtraParamDefinition[];
  resolutions?: Array<{ value: string; label: string }>;
  defaultResolution?: string;
  defaultAspectRatio?: string;
  aspectRatios?: Array<{ value: string; label: string }>;
}

const UNIVERSAL_MODES = [
  { value: 'universal_reference', label: '全能参考' },
  { value: 'first_last_frame', label: '首尾帧' },
];

const TEXT_IMAGE_MODES = [
  { value: 'text_to_video', label: '文生视频' },
  { value: 'image_to_video', label: '图生视频' },
  { value: 'first_last_frame', label: '首尾帧' },
];

const SEEDANCE_VERSION_PARAM: ExtraParamDefinition = {
  key: 'rh_seedance_2_model',
  label: '模型选择',
  type: 'enum',
  defaultValue: 'fast',
  options: [
    { value: 'fast', label: 'Fast 版' },
    { value: 'standard', label: '标准版' },
  ],
};

const SEEDANCE_EXTRA_PARAMS: ExtraParamDefinition[] = [
  {
    key: 'rh_seedance_2_mode',
    label: '接口模式',
    type: 'enum',
    defaultValue: 'multimodal2video',
    description: '自动随上方模式同步：文生 text2video、图生 image2video、首尾帧 frames2video、全能参考 multimodal2video。',
    options: [
      { value: 'text2video', label: '文生视频' },
      { value: 'image2video', label: '图生视频' },
      { value: 'frames2video', label: '首尾帧' },
      { value: 'multimodal2video', label: '全能参考' },
    ],
  },
  { key: 'generateAudio', label: '生成音频', type: 'boolean', defaultValue: true },
  { key: 'webSearch', label: '联网搜索', type: 'boolean', defaultValue: false },
  { key: 'realPersonMode', label: '真人模式', type: 'boolean', defaultValue: true },
  { key: 'seed', label: '随机种子', type: 'number', defaultValue: -1, min: -1, step: 1 },
];

const HAPPYHORSE_EXTRA_PARAMS: ExtraParamDefinition[] = [
  {
    key: 'audio_setting',
    label: '音频设置',
    type: 'enum',
    description: '仅视频编辑模式生效：自动生成音频或保留原视频音轨。',
    defaultValue: 'auto',
    options: [
      { value: 'auto', label: '自动生成音频' },
      { value: 'origin', label: '保留原视频音轨' },
    ],
  },
  { key: 'seed', label: '随机种子', type: 'number', defaultValue: 0, min: 0, max: 2147483647, step: 1 },
];

const VEO3_EXTRA_PARAMS: ExtraParamDefinition[] = [
  {
    key: 'rh_veo3_channel',
    label: '渠道版本',
    type: 'enum',
    defaultValue: 'lowCost',
    description: '官方稳定版更稳；低价渠道版成本更低。',
    options: [
      { value: 'lowCost', label: '低价版' },
      { value: 'official', label: '官方版' },
    ],
  },
  {
    key: 'mode',
    label: '模型选择',
    type: 'enum',
    defaultValue: 'fast',
    options: [
      { value: 'fast', label: 'Fast 版' },
      { value: 'pro', label: 'Pro 版' },
      { value: 'lite', label: 'Lite 版' },
    ],
  },
  {
    key: 'generation_type',
    label: '模式选择',
    type: 'enum',
    defaultValue: 'frame',
    options: [
      { value: 'frame', label: '首尾帧' },
      { value: 'reference', label: '参考图' },
      { value: 'extend', label: '视频续写' },
    ],
  },
  { key: 'generateAudio', label: '生成音频', type: 'boolean', defaultValue: false },
];

const WAN_27_EXTRA_PARAMS: ExtraParamDefinition[] = [
  {
    key: 'wan27_mode',
    label: '模式选择',
    type: 'enum',
    defaultValue: 'image',
    options: [
      { value: 'image', label: '图生视频' },
      { value: 'video', label: '视频续写' },
      { value: 'reference', label: '参考生视频' },
      { value: 'edit', label: '视频编辑' },
    ],
  },
  { key: 'prompt_extend', label: 'prompt 智能改写', type: 'boolean', defaultValue: true },
  { key: 'negative_prompt', label: '反向提示词', type: 'string', defaultValue: '模糊、变形、低质量' },
];

const KLING_O3_EXTRA_PARAMS: ExtraParamDefinition[] = [
  {
    key: 'kling_v3_omni_mode',
    label: '模式选择',
    type: 'enum',
    defaultValue: 'image',
    options: [
      { value: 'image', label: '图生视频' },
      { value: 'reference', label: '参考生视频' },
      { value: 'edit', label: '视频编辑' },
    ],
  },
  { key: 'audio', label: '生成有声视频', type: 'boolean', defaultValue: false },
  { key: 'keep_original_sound', label: '保留原声', type: 'boolean', defaultValue: false },
  {
    key: 'shotType',
    label: '镜头类型',
    type: 'enum',
    defaultValue: 'customize',
    options: [
      { value: 'customize', label: '自定义' },
      { value: 'intelligence', label: '智能' },
    ],
  },
];

const KLING_V3_EXTRA_PARAMS: ExtraParamDefinition[] = [
  { key: 'audio', label: '生成有声视频', type: 'boolean', defaultValue: false },
  { key: 'cfgScale', label: 'CFG 引导系数', type: 'number', defaultValue: 0.5, min: 0, max: 1, step: 0.1 },
  {
    key: 'shotType',
    label: '镜头类型',
    type: 'enum',
    defaultValue: 'customize',
    options: [
      { value: 'customize', label: '自定义' },
      { value: 'intelligence', label: '智能' },
    ],
  },
  { key: 'negative_prompt', label: '负向提示词', type: 'string', defaultValue: '模糊, 低画质, 变形' },
];

const HAILUO_23_EXTRA_PARAMS: ExtraParamDefinition[] = [
  {
    key: 'rh_hailuo_23_quality',
    label: '视频质量',
    type: 'enum',
    defaultValue: 'standard',
    options: [
      { value: 'standard', label: '标准 768P' },
      { value: 'pro', label: 'Pro 1080P' },
      { value: 'fast', label: 'Fast 768P' },
      { value: 'fastPro', label: 'Fast Pro 1080P' },
    ],
  },
  { key: 'enablePromptExpansion', label: '提示词扩写', type: 'boolean', defaultValue: true },
];

const MINIMAX_H3_EXTRA_PARAMS: ExtraParamDefinition[] = [
  { key: 'aigc_watermark', label: '\u6dfb\u52a0 AIGC \u6c34\u5370', type: 'boolean', defaultValue: false },
];

const PRESETS: RunningHubVideoPreset[] = [
  {
    slug: 'minimax-h3',
    displayName: 'MiniMax-H3',
    requestModel: 'minimax/hailuo-h3',
    modes: [
      { value: 'text_to_video', label: '\u6587\u751f\u89c6\u9891' },
      { value: 'first_last_frame', label: '\u9996\u5c3e\u5e27' },
      { value: 'universal_reference', label: '\u591a\u6a21\u6001\u53c2\u8003' },
    ],
    defaultMode: 'text_to_video',
    defaultDuration: 5,
    minDuration: 5,
    maxDuration: 15,
    maxImages: 9,
    maxVideos: 3,
    maxAudios: 3,
    defaultResolution: '2K',
    resolutions: [{ value: '2K', label: '2K' }],
    aspectRatios: ['21:9', '16:9', '4:3', '1:1', '3:4', '9:16'].map((value) => ({ value, label: value })),
    extraParamsSchema: MINIMAX_H3_EXTRA_PARAMS,
  },
  {
    slug: 'seedance-2-0',
    displayName: 'Seedance 2.0',
    requestModel: 'rhart-video/sparkvideo-2.0-fast',
    standardRequestModel: 'rhart-video/sparkvideo-2.0',
    modes: [
      { value: 'text_to_video', label: '文生视频' },
      { value: 'image_to_video', label: '图生视频' },
      { value: 'first_last_frame', label: '首尾帧' },
      ...UNIVERSAL_MODES.slice(0, 1),
    ],
    defaultMode: 'universal_reference',
    defaultDuration: 5,
    maxDuration: 15,
    maxImages: 9,
    maxVideos: 3,
    maxAudios: 3,
    resolutions: [
      { value: '480p', label: '480p' },
      { value: '720p', label: '720p' },
      { value: 'native1080p', label: 'native1080p' },
      { value: '1080p', label: '1080p' },
      { value: '2k', label: '2k' },
      { value: '4k', label: '4k' },
    ],
    extraParamsSchema: SEEDANCE_EXTRA_PARAMS,
  },
  {
    slug: 'happyhorse-1',
    displayName: 'HappyHorse 1.0',
    requestModel: 'alibaba/happyhorse-1.0',
    modes: [
      { value: 'image', label: '图生视频' },
      { value: 'reference', label: '参考图生视频' },
      { value: 'edit', label: '视频编辑' },
    ],
    defaultMode: 'image',
    defaultDuration: 5,
    minDuration: 3,
    maxDuration: 15,
    maxImages: 9,
    maxVideos: 1,
    maxAudios: 0,
    defaultAspectRatio: AUTO_VIDEO_ASPECT_RATIO,
    defaultResolution: '1080P',
    resolutions: [{ value: '720P', label: '720P' }, { value: '1080P', label: '1080P' }],
    aspectRatios: [
      { value: AUTO_VIDEO_ASPECT_RATIO, label: '自适应' },
      { value: '16:9', label: '16:9' },
      { value: '9:16', label: '9:16' },
      { value: '1:1', label: '1:1' },
      { value: '4:3', label: '4:3' },
      { value: '3:4', label: '3:4' },
    ],
    extraParams: { happyhorse_mode: 'image' },
    extraParamsSchema: HAPPYHORSE_EXTRA_PARAMS,
  },
  {
    slug: 'veo3',
    displayName: 'Veo3',
    requestModel: 'rhart-video-v3.1-fast',
    modes: [
      { value: 'first_last_frame', label: '首尾帧' },
      { value: 'image_reference', label: '参考图' },
      { value: 'video_extend', label: '视频续写' },
    ],
    defaultMode: 'first_last_frame',
    defaultDuration: 8,
    maxDuration: 8,
    maxImages: 3,
    maxVideos: 1,
    resolutions: [{ value: '720p', label: '720p' }, { value: '1080p', label: '1080p' }, { value: '4k', label: '4K' }],
    aspectRatios: [{ value: '16:9', label: '16:9' }, { value: '9:16', label: '9:16' }],
    extraParamsSchema: VEO3_EXTRA_PARAMS,
  },
  {
    slug: 'wan-2-7',
    displayName: 'Wan 2.7',
    requestModel: 'alibaba/wan-2.7',
    modes: [
      { value: 'image', label: '图生视频' },
      { value: 'video', label: '视频续写' },
      { value: 'reference', label: '参考生视频' },
      { value: 'edit', label: '视频编辑' },
    ],
    defaultMode: 'image',
    defaultDuration: 5,
    maxDuration: 10,
    maxImages: 5,
    maxVideos: 1,
    maxAudios: 1,
    defaultResolution: '720P',
    resolutions: [{ value: '720P', label: '720P' }, { value: '1080P', label: '1080P' }],
    extraParamsSchema: WAN_27_EXTRA_PARAMS,
  },
  {
    slug: 'kling-o3',
    displayName: 'Kling O3',
    requestModel: 'kling-video-o3-std',
    modes: [
      { value: 'image', label: '图生视频' },
      { value: 'reference', label: '参考生视频' },
      { value: 'edit', label: '视频编辑' },
    ],
    defaultMode: 'image',
    defaultDuration: 5,
    maxDuration: 10,
    maxImages: 7,
    maxVideos: 1,
    defaultResolution: 'std',
    resolutions: [{ value: 'std', label: '720P' }, { value: 'pro', label: '1080P' }, { value: '4k', label: '4K' }],
    extraParamsSchema: KLING_O3_EXTRA_PARAMS,
  },
  {
    slug: 'kling-v3-0',
    displayName: 'Kling V3.0',
    requestModel: 'kling-v3.0-std',
    modes: [
      { value: 'image_to_video', label: '图生视频' },
      { value: 'reference_video', label: '参考生视频' },
    ],
    defaultMode: 'image_to_video',
    defaultDuration: 5,
    maxDuration: 10,
    maxImages: 2,
    maxVideos: 1,
    defaultResolution: 'std',
    resolutions: [{ value: 'std', label: '720P' }, { value: 'pro', label: '1080P' }, { value: '4k', label: '4K' }],
    extraParamsSchema: KLING_V3_EXTRA_PARAMS,
  },
  {
    slug: 'hailuo-2-3',
    displayName: 'Hailuo 2.3',
    requestModel: 'minimax/hailuo-2.3',
    modes: TEXT_IMAGE_MODES,
    defaultMode: 'text_to_video',
    defaultDuration: 6,
    maxDuration: 10,
    maxImages: 2,
    extraParamsSchema: HAILUO_23_EXTRA_PARAMS,
  },
];

function buildPresetExtraDefaults(preset: RunningHubVideoPreset): Record<string, unknown> {
  const schema = [
    ...(preset.standardRequestModel ? [SEEDANCE_VERSION_PARAM] : []),
    ...(preset.extraParamsSchema ?? []),
  ];
  return Object.fromEntries(
    schema
      .filter((definition) => definition.defaultValue !== undefined)
      .map((definition) => [definition.key, definition.defaultValue])
  );
}

function createVideoModel(preset: RunningHubVideoPreset): VideoModelDefinition {
  const generationModes = preset.modes ?? TEXT_IMAGE_MODES;
  const extraParamsSchema = [
    ...(preset.standardRequestModel ? [SEEDANCE_VERSION_PARAM] : []),
    ...(preset.extraParamsSchema ?? []),
  ];

  return {
    id: `runninghub-model/${preset.slug}`,
    providerModelIds: [preset.requestModel, ...(preset.standardRequestModel ? [preset.standardRequestModel] : []), preset.slug],
    mediaType: 'video',
    displayName: preset.displayName,
    providerId: 'runninghub',
    description: `RunningHub · ${preset.displayName} 视频模型`,
    eta: '自定义',
    expectedDurationMs: 180000,
    extraParamsSchema: extraParamsSchema.length > 0 ? extraParamsSchema : undefined,
    defaultAspectRatio: preset.defaultAspectRatio ?? '16:9',
    defaultResolution: preset.defaultResolution ?? '720p',
    aspectRatios: preset.aspectRatios ?? DEFAULT_ASPECT_RATIOS.map((value) => ({ value, label: value })),
    resolutions: preset.resolutions ?? DEFAULT_RESOLUTIONS,
    capabilities: generationModes.map((mode) => mode.label),
    generationModes,
    defaultGenerationMode: preset.defaultMode ?? generationModes[0]?.value ?? 'text_to_video',
    defaultDurationSeconds: preset.defaultDuration ?? 5,
    minDurationSeconds: preset.minDuration,
    maxDurationSeconds: preset.maxDuration ?? 10,
    durationStepSeconds: 1,
    inputLimits: {
      maxImages: preset.maxImages ?? 1,
      maxVideos: preset.maxVideos ?? 0,
      maxAudios: preset.maxAudios ?? 0,
    },
    defaultExtraParams: {
      runninghub_model_api: preset.useWorkflowApi ? false : true,
      runninghub_media_type: 'video',
      runninghub_request_model: preset.requestModel,
      ...(preset.standardRequestModel ? {
        runninghub_standard_request_model: preset.standardRequestModel,
        rh_seedance_2_model: 'fast',
      } : {}),
      ...(preset.endpoint ? { runninghub_endpoint: preset.endpoint } : {}),
      ...buildPresetExtraDefaults(preset),
      ...(preset.extraParams ?? {}),
    },
    resolveRequest: () => ({
      requestModel: `runninghub-model/${preset.requestModel}`,
      modeLabel: 'RunningHub 视频生成',
    }),
  };
}

export const videoModels: VideoModelDefinition[] = PRESETS.map(createVideoModel);
