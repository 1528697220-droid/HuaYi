import type { ExtraParamDefinition, VideoModelDefinition } from '../../../types';
import { defaultsFromExtraParamsSchema } from '../apimartParams';

const DEFAULT_ASPECT_RATIOS = ['1:1', '16:9', '9:16', '4:3', '3:4'] as const;
const APIMART_STANDARD_VIDEO_ASPECT_RATIOS = ['16:9', '9:16', '1:1', '4:3', '3:4'] as const;
const APIMART_SEEDANCE_ASPECT_RATIOS = ['adaptive', '16:9', '9:16', '1:1', '4:3', '3:4', '21:9'] as const;
const APIMART_MINIMAX_H3_ASPECT_RATIOS = ['21:9', '16:9', '4:3', '1:1', '3:4', '9:16'] as const;
const APIMART_FLUX_3_ASPECT_RATIOS = ['auto', '21:9', '2:1', '16:9', '4:3', '1:1', '3:4', '9:16'] as const;

const COMMON_RESOLUTIONS = [
  { value: '720p', label: '720p' },
  { value: '1080p', label: '1080p' },
] as const;
const SEEDANCE_RESOLUTIONS = [
  { value: '480p', label: '480p' },
  { value: '720p', label: '720p' },
  { value: '1080p', label: '1080p' },
] as const;
const SEEDANCE_FAST_RESOLUTIONS = [
  { value: '480p', label: '480p' },
  { value: '720p', label: '720p' },
] as const;

const L = {
  auto: '\u81ea\u9002\u5e94',
  universalReference: '\u5168\u80fd\u53c2\u8003',
  firstLastFrame: '\u9996\u5c3e\u5e27',
  modelSelect: '\u6a21\u578b\u9009\u62e9',
  modeSelect: '\u6a21\u5f0f\u9009\u62e9',
  standard: '\u6807\u51c6\u7248',
  fast: 'Fast \u7248',
  lite: 'Lite \u7248',
  quality: 'Quality \u7248',
  pro: 'Pro \u7248',
  turbo: 'Turbo \u7248',
  mix: 'Mix \u7248',
  referenceImage: '\u53c2\u8003\u56fe',
  imageReference: '\u56fe\u7247\u53c2\u8003',
  textToVideo: '\u6587\u751f\u89c6\u9891',
  imageToVideo: '\u56fe\u751f\u89c6\u9891',
  videoToVideo: '\u89c6\u9891\u751f\u6210',
  videoEdit: '\u89c6\u9891\u7f16\u8f91',
  videoExtend: '\u89c6\u9891\u7eed\u5199',
  referenceToVideo: '\u53c2\u8003\u751f\u89c6\u9891',
  enableGif: '\u542f\u7528 GIF \u8f93\u51fa\u683c\u5f0f',
  officialFallback: 'Official fallback',
  videoQuality: '\u89c6\u9891\u8d28\u91cf',
  extendTaskId: '\u7eed\u5199\u4efb\u52a1 ID',
  promptOptimizer: '\u81ea\u52a8\u4f18\u5316\u63d0\u793a\u8bcd',
  fastPretreatment: '\u5feb\u901f\u9884\u5904\u7406',
  watermark: '\u6dfb\u52a0\u6c34\u5370',
  audioSetting: '\u97f3\u9891\u8bbe\u7f6e',
  autoAudio: '\u81ea\u52a8\u751f\u6210\u97f3\u9891',
  keepOriginAudio: '\u4fdd\u7559\u539f\u89c6\u9891\u97f3\u8f68',
  seed: '\u968f\u673a\u79cd\u5b50',
  promptExtend: 'prompt \u667a\u80fd\u6539\u5199',
  negativePrompt: '\u53cd\u5411\u63d0\u793a\u8bcd',
  negativePrompt2: '\u8d1f\u5411\u63d0\u793a\u8bcd',
  badNegative: '\u6a21\u7cca\u3001\u53d8\u5f62\u3001\u4f4e\u8d28\u91cf',
  badNegative2: '\u6a21\u7cca, \u4f4e\u753b\u8d28, \u53d8\u5f62',
  audio: '\u751f\u6210\u97f3\u9891',
  audioVideo: '\u751f\u6210\u6709\u58f0\u89c6\u9891',
  multiShot: '\u591a\u955c\u5934\u5206\u955c\u6a21\u5f0f',
  upTo7Images: '\u6700\u591a 7 \u5f20\u53c2\u8003\u56fe',
  multimodal: '\u56fe\u6587\u97f3\u89c6\u9891\u591a\u5143\u7d20',
  faceReference: '\u4eba\u8138\u53c2\u8003',
  videoGeneration: '\u89c6\u9891\u751f\u6210',
  outputFormat: '\u8f93\u51fa\u683c\u5f0f',
  returnLastFrame: '\u8fd4\u56de\u5c3e\u5e27',
  draft: '\u8349\u7a3f\u6a21\u5f0f',
  draftTaskId: '\u8349\u7a3f\u4efb\u52a1 ID',
  safetyTolerance: '\u5b89\u5168\u5bb9\u5fcd\u5ea6',
};

const standardVideoAspectRatios = APIMART_STANDARD_VIDEO_ASPECT_RATIOS.map((value) => ({ value, label: value }));
const seedanceAspectRatios = APIMART_SEEDANCE_ASPECT_RATIOS.map((value) => ({ value, label: value === 'adaptive' ? L.auto : value }));
const wideAspectRatioOptions = (['16:9', '9:16'] as const).map((value) => ({ value, label: value }));

const seedanceModes = [
  { value: 'universal_reference', label: L.universalReference },
  { value: 'first_last_frame', label: L.firstLastFrame },
];
const SEEDANCE_20_EXTRA_PARAMS: ExtraParamDefinition[] = [
  { key: 'generate_audio', label: L.audio, type: 'boolean', defaultValue: true },
];
const SEEDANCE_25_EXTRA_PARAMS: ExtraParamDefinition[] = [
  { key: 'generate_audio', label: L.audio, type: 'boolean', defaultValue: true },
  { key: 'watermark', label: L.watermark, type: 'boolean', defaultValue: false },
  { key: 'output_format', label: L.outputFormat, type: 'enum', defaultValue: 'mp4', options: [{ value: 'mp4', label: 'MP4' }, { value: 'mov', label: 'MOV' }] },
  { key: 'return_last_frame', label: L.returnLastFrame, type: 'boolean', defaultValue: false },
  { key: 'seed', label: L.seed, type: 'number', defaultValue: 0, min: 0, max: 2147483647, step: 1 },
];
const MINIMAX_H3_EXTRA_PARAMS: ExtraParamDefinition[] = [
  { key: 'watermark', label: L.watermark, type: 'boolean', defaultValue: false },
  { key: 'nsfw_check', label: 'NSFW \u68c0\u67e5', type: 'boolean', defaultValue: false },
];
const FLUX_3_VIDEO_EXTRA_PARAMS: ExtraParamDefinition[] = [
  { key: 'audio', label: L.audio, type: 'boolean', defaultValue: true },
  { key: 'draft', label: L.draft, type: 'boolean', defaultValue: false },
  { key: 'draft_from_task_id', label: L.draftTaskId, type: 'string', defaultValue: '' },
  { key: 'safety_tolerance', label: L.safetyTolerance, type: 'number', defaultValue: 2, min: 0, max: 4, step: 1 },
];
const WAN_30_EXTRA_PARAMS: ExtraParamDefinition[] = [
  { key: 'audio', label: L.audio, type: 'boolean', defaultValue: true },
  { key: 'watermark', label: L.watermark, type: 'boolean', defaultValue: false },
  { key: 'seed', label: L.seed, type: 'number', defaultValue: 0, min: 0, max: 2147483647, step: 1 },
];

const SEEDANCE_25_FLASH_EXTRA_PARAMS: ExtraParamDefinition[] = [
  { key: 'generate_audio', label: L.audio, type: 'boolean', defaultValue: true },
  { key: 'watermark', label: L.watermark, type: 'boolean', defaultValue: false },
  { key: 'output_format', label: L.outputFormat, type: 'enum', defaultValue: 'mp4', options: [{ value: 'mp4', label: 'MP4' }, { value: 'mov', label: 'MOV' }] },
  { key: 'return_last_frame', label: L.returnLastFrame, type: 'boolean', defaultValue: false },
  { key: 'seed', label: L.seed, type: 'number', defaultValue: 0, min: 0, max: 2147483647, step: 1 },
];
const KLING_V4_EXTRA_PARAMS: ExtraParamDefinition[] = [
  { key: 'audio_setting', label: L.audioSetting, type: 'enum', defaultValue: 'auto', options: [{ value: 'auto', label: L.autoAudio }, { value: 'origin', label: L.keepOriginAudio }] },
];
const MAGI_2_EXTRA_PARAMS: ExtraParamDefinition[] = [
  { key: 'generate_audio', label: L.audio, type: 'boolean', defaultValue: true },
  { key: 'enhance_prompt', label: L.promptExtend, type: 'boolean', defaultValue: true },
  { key: 'seed', label: L.seed, type: 'number', defaultValue: -1, min: -1, max: 2147483647, step: 1 },
];

const GROK_IMAGINE_EXTRA_PARAMS: ExtraParamDefinition[] = [
  { key: 'quality', label: L.videoQuality, type: 'enum', defaultValue: '480p', options: [{ value: '480p', label: '480p' }, { value: '720p', label: '720p' }] },
];
const OMNI_FLASH_PREVIEW_EXTRA_PARAMS: ExtraParamDefinition[] = [
  { key: 'extend_from_task_id', label: L.extendTaskId, type: 'string', defaultValue: '' },
];
const HAPPYHORSE_EXTRA_PARAMS: ExtraParamDefinition[] = [
  { key: 'happyhorse_mode', label: L.modeSelect, type: 'enum', defaultValue: 'image', options: [{ value: 'image', label: L.imageToVideo }, { value: 'reference', label: L.referenceToVideo }, { value: 'edit', label: L.videoEdit }] },
  { key: 'audio_setting', label: L.audioSetting, type: 'enum', defaultValue: 'auto', options: [{ value: 'auto', label: L.autoAudio }, { value: 'origin', label: L.keepOriginAudio }] },
  { key: 'watermark', label: L.watermark, type: 'boolean', defaultValue: false },
  { key: 'seed', label: L.seed, type: 'number', defaultValue: 0, min: 0, max: 2147483647, step: 1 },
];
const KLING_V3_EXTRA_PARAMS: ExtraParamDefinition[] = [
  { key: 'audio', label: L.audioVideo, type: 'boolean', defaultValue: true },
  { key: 'multi_shot', label: L.multiShot, type: 'boolean', defaultValue: false },
  { key: 'watermark', label: L.watermark, type: 'boolean', defaultValue: false },
  { key: 'negative_prompt', label: L.negativePrompt2, type: 'string', defaultValue: L.badNegative2 },
];
const KLING_V3_OMNI_EXTRA_PARAMS: ExtraParamDefinition[] = [
  { key: 'kling_v3_omni_mode', label: L.modeSelect, type: 'enum', defaultValue: 'image', options: [{ value: 'image', label: L.imageToVideo }, { value: 'reference', label: L.referenceToVideo }, { value: 'edit', label: L.videoEdit }] },
  ...KLING_V3_EXTRA_PARAMS,
];
const VIDU_Q3_EXTRA_PARAMS: ExtraParamDefinition[] = [
  { key: 'mart_model_variant', label: L.modelSelect, type: 'enum', defaultValue: 'viduq3-turbo', options: [{ value: 'viduq3-turbo', label: L.turbo }, { value: 'viduq3-pro', label: L.pro }, { value: 'viduq3', label: L.standard }, { value: 'viduq3-mix', label: L.mix }] },
  { key: 'vidu_q3_generation_mode', label: L.modeSelect, type: 'enum', defaultValue: 'video', options: [{ value: 'video', label: L.videoGeneration }, { value: 'reference', label: L.referenceToVideo }] },
  { key: 'audio', label: L.audio, type: 'boolean', defaultValue: true },
  { key: 'seed', label: L.seed, type: 'number', defaultValue: -1, min: -1, max: 2147483647, step: 1 },
];

interface CreateVideoModelInput {
  id: string; displayName: string; requestModel?: string; providerModelIds?: string[]; description?: string;
  defaultAspectRatio?: string; aspectRatios?: Array<{ value: string; label: string }>;
  defaultResolution?: string; resolutions?: Array<{ value: string; label: string }>;
  defaultDurationSeconds?: number; minDurationSeconds?: number; maxDurationSeconds?: number; durationStepSeconds?: number;
  generationModes?: Array<{ value: string; label: string }>; defaultGenerationMode?: string; capabilities?: string[];
  extraParamsSchema?: ExtraParamDefinition[]; defaultExtraParams?: Record<string, unknown>; inputLimits?: VideoModelDefinition['inputLimits'];
}

function createVideoModel(input: CreateVideoModelInput): VideoModelDefinition {
  const resolutions = input.resolutions ?? [...COMMON_RESOLUTIONS];
  const defaultExtraParams = { ...defaultsFromExtraParamsSchema(input.extraParamsSchema ?? []), ...(input.defaultExtraParams ?? {}) };
  const requestModel = input.requestModel ?? input.id;
  return {
    id: 'mart/' + input.id,
    providerModelIds: Array.from(new Set([input.id, requestModel, ...(input.providerModelIds ?? [])])),
    mediaType: 'video',
    displayName: input.displayName,
    providerId: 'mart',
    description: input.description ?? 'MART / APIMart - ' + input.displayName + ' ' + L.videoGeneration,
    eta: '2min',
    expectedDurationMs: 120000,
    defaultAspectRatio: input.defaultAspectRatio ?? '16:9',
    defaultResolution: input.defaultResolution ?? resolutions[0]?.value ?? '720p',
    aspectRatios: input.aspectRatios ?? DEFAULT_ASPECT_RATIOS.map((value) => ({ value, label: value })),
    resolutions,
    defaultExtraParams: { custom_provider_base_url: 'https://api.apib.ai/v1', custom_provider_media_type: 'video', custom_provider_request_model: requestModel, ...defaultExtraParams },
    extraParamsSchema: input.extraParamsSchema,
    capabilities: input.capabilities,
    generationModes: input.generationModes,
    defaultGenerationMode: input.defaultGenerationMode,
    defaultDurationSeconds: input.defaultDurationSeconds ?? 5,
    minDurationSeconds: input.minDurationSeconds,
    maxDurationSeconds: input.maxDurationSeconds ?? 10,
    durationStepSeconds: input.durationStepSeconds ?? 1,
    inputLimits: input.inputLimits,
    resolveRequest: () => ({ requestModel: 'mart/' + requestModel, modeLabel: L.videoGeneration }),
  };
}

export const videoModels: VideoModelDefinition[] = [
  createVideoModel({ id: 'seedance-2.5', displayName: 'Seedance 2.5', defaultAspectRatio: 'adaptive', aspectRatios: seedanceAspectRatios, defaultResolution: '720p', resolutions: [...SEEDANCE_RESOLUTIONS], minDurationSeconds: 4, defaultDurationSeconds: 5, maxDurationSeconds: 30, generationModes: [{ value: 'universal_reference', label: L.universalReference }, { value: 'first_last_frame', label: L.firstLastFrame }, { value: 'video_edit', label: L.videoEdit }, { value: 'video_extend', label: L.videoExtend }], defaultGenerationMode: 'universal_reference', capabilities: [L.universalReference, L.firstLastFrame, L.videoEdit, L.videoExtend, L.multimodal], extraParamsSchema: SEEDANCE_25_EXTRA_PARAMS, inputLimits: { maxImages: 30, maxVideos: 10, maxAudios: 10 } }),
  createVideoModel({ id: 'seedance-2-5-flash', displayName: 'Seedance 2.5 Flash', defaultAspectRatio: 'adaptive', aspectRatios: seedanceAspectRatios, defaultResolution: '720p', resolutions: [...SEEDANCE_FAST_RESOLUTIONS], minDurationSeconds: 4, defaultDurationSeconds: 5, maxDurationSeconds: 30, generationModes: [{ value: 'universal_reference', label: L.universalReference }, { value: 'first_last_frame', label: L.firstLastFrame }, { value: 'video_edit', label: L.videoEdit }, { value: 'video_extend', label: L.videoExtend }], defaultGenerationMode: 'universal_reference', capabilities: [L.universalReference, L.firstLastFrame, L.videoEdit, L.videoExtend, L.multimodal], extraParamsSchema: SEEDANCE_25_FLASH_EXTRA_PARAMS, inputLimits: { maxImages: 10, maxVideos: 5, maxAudios: 5 } }),
  createVideoModel({ id: 'MiniMax-H3', displayName: 'MiniMax-H3', defaultAspectRatio: '16:9', aspectRatios: APIMART_MINIMAX_H3_ASPECT_RATIOS.map((value) => ({ value, label: value })), defaultResolution: '2K', resolutions: [{ value: '2K', label: '2K' }, { value: '768P', label: '768P' }], minDurationSeconds: 4, defaultDurationSeconds: 5, maxDurationSeconds: 15, generationModes: [{ value: 'text_to_video', label: L.textToVideo }, { value: 'first_last_frame', label: L.firstLastFrame }, { value: 'universal_reference', label: L.universalReference }], defaultGenerationMode: 'text_to_video', capabilities: [L.textToVideo, L.firstLastFrame, L.universalReference, L.multimodal], extraParamsSchema: MINIMAX_H3_EXTRA_PARAMS, inputLimits: { maxImages: 9, maxVideos: 3, maxAudios: 3 } }),
  createVideoModel({ id: 'flux-3-video', displayName: 'FLUX 3 Video', defaultAspectRatio: 'auto', aspectRatios: APIMART_FLUX_3_ASPECT_RATIOS.map((value) => ({ value, label: value === 'auto' ? L.auto : value })), defaultResolution: 'hd', resolutions: [{ value: 'hd', label: 'HD' }, { value: 'fhd', label: 'FHD' }], minDurationSeconds: 5, defaultDurationSeconds: 5, maxDurationSeconds: 20, generationModes: [{ value: 'text_to_video', label: L.textToVideo }, { value: 'image_to_video', label: L.imageToVideo }, { value: 'video_to_video', label: L.videoToVideo }], defaultGenerationMode: 'text_to_video', capabilities: [L.textToVideo, L.imageToVideo, L.videoToVideo], extraParamsSchema: FLUX_3_VIDEO_EXTRA_PARAMS, inputLimits: { maxImages: 10, maxVideos: 1 } }),
  createVideoModel({ id: 'wan3.0-video', displayName: 'Wan3.0', defaultAspectRatio: 'adaptive', aspectRatios: seedanceAspectRatios.filter((option) => option.value !== '21:9'), defaultResolution: '1080P', resolutions: [{ value: '480P', label: '480P' }, { value: '720P', label: '720P' }, { value: '1080P', label: '1080P' }], minDurationSeconds: 2, defaultDurationSeconds: 5, maxDurationSeconds: 30, generationModes: [{ value: 'text_to_video', label: L.textToVideo }, { value: 'first_last_frame', label: L.firstLastFrame }, { value: 'universal_reference', label: L.universalReference }], defaultGenerationMode: 'text_to_video', capabilities: [L.textToVideo, L.firstLastFrame, L.universalReference, L.multimodal], extraParamsSchema: WAN_30_EXTRA_PARAMS, inputLimits: { maxImages: 10, maxVideos: 5, maxAudios: 5 } }),
  createVideoModel({ id: 'happyhorse-1.0', displayName: 'HappyHorse 1.0', defaultAspectRatio: '16:9', aspectRatios: standardVideoAspectRatios, defaultResolution: '1080P', resolutions: [{ value: '720P', label: '720P' }, { value: '1080P', label: '1080P' }], minDurationSeconds: 3, defaultDurationSeconds: 5, maxDurationSeconds: 15, generationModes: [{ value: 'image_reference', label: L.imageReference }, { value: 'video_edit', label: L.videoEdit }], defaultGenerationMode: 'image_reference', capabilities: [L.imageToVideo, L.referenceToVideo, L.videoEdit], extraParamsSchema: HAPPYHORSE_EXTRA_PARAMS, inputLimits: { maxImages: 9, maxVideos: 1 } }),
  createVideoModel({ id: 'grok-imagine-1.0', displayName: 'Grok Imagine 1.5', requestModel: 'grok-imagine-1.5-video-apimart', defaultAspectRatio: '16:9', aspectRatios: ['16:9', '9:16', '1:1', '3:2', '2:3'].map((value) => ({ value, label: value })), defaultResolution: '480p', resolutions: [{ value: '480p', label: '480p' }, { value: '720p', label: '720p' }], minDurationSeconds: 6, defaultDurationSeconds: 6, maxDurationSeconds: 30, generationModes: [{ value: 'universal_reference', label: L.universalReference }], defaultGenerationMode: 'universal_reference', capabilities: [L.textToVideo, L.imageToVideo, L.upTo7Images], extraParamsSchema: GROK_IMAGINE_EXTRA_PARAMS, inputLimits: { maxImages: 7 } }),
  createVideoModel({ id: 'gemini-omni-flash', displayName: 'Gemini Omni Flash Preview', requestModel: 'gemini-omni-flash-preview', defaultAspectRatio: '16:9', aspectRatios: wideAspectRatioOptions, defaultResolution: '720p', resolutions: [{ value: '720p', label: '720p' }], minDurationSeconds: 3, defaultDurationSeconds: 5, maxDurationSeconds: 10, capabilities: [L.textToVideo, L.imageReference, L.referenceToVideo, L.videoExtend], extraParamsSchema: OMNI_FLASH_PREVIEW_EXTRA_PARAMS, inputLimits: { maxImages: 16, maxVideos: 1 } }),
  createVideoModel({ id: 'kling-v3-omni', displayName: 'Kling V3 Omni', defaultAspectRatio: '16:9', aspectRatios: ['16:9', '9:16', '1:1'].map((value) => ({ value, label: value })), defaultResolution: 'std', resolutions: [{ value: 'std', label: '720P' }, { value: 'pro', label: '1080P' }, { value: '4k', label: '4K' }], minDurationSeconds: 3, defaultDurationSeconds: 5, maxDurationSeconds: 15, generationModes: [{ value: 'image_to_video', label: L.imageToVideo }, { value: 'reference_video', label: L.referenceToVideo }, { value: 'video_edit', label: L.videoEdit }], defaultGenerationMode: 'image_to_video', capabilities: [L.imageToVideo, L.referenceToVideo, L.videoEdit], extraParamsSchema: KLING_V3_OMNI_EXTRA_PARAMS, inputLimits: { maxImages: 2, maxVideos: 1 } }),
  createVideoModel({ id: 'kling-v3', displayName: 'Kling V3', defaultAspectRatio: '16:9', aspectRatios: ['16:9', '9:16', '1:1'].map((value) => ({ value, label: value })), defaultResolution: 'std', resolutions: [{ value: 'std', label: '720P' }, { value: 'pro', label: '1080P' }, { value: '4k', label: '4K' }], minDurationSeconds: 3, defaultDurationSeconds: 5, maxDurationSeconds: 15, generationModes: [{ value: 'image_to_video', label: L.imageToVideo }], defaultGenerationMode: 'image_to_video', capabilities: [L.imageToVideo, L.audioVideo, L.multiShot], extraParamsSchema: KLING_V3_EXTRA_PARAMS, inputLimits: { maxImages: 2 } }),
  createVideoModel({ id: 'kling-v4', displayName: 'Kling V4', defaultAspectRatio: '16:9', aspectRatios: ['16:9', '9:16', '1:1', '21:9'].map((value) => ({ value, label: value })), defaultResolution: '720p', resolutions: [...COMMON_RESOLUTIONS], minDurationSeconds: 3, defaultDurationSeconds: 5, maxDurationSeconds: 30, generationModes: [{ value: 'text_to_video', label: L.textToVideo }, { value: 'image_to_video', label: L.imageToVideo }, { value: 'first_last_frame', label: L.firstLastFrame }, { value: 'universal_reference', label: L.universalReference }, { value: 'video_edit', label: L.videoEdit }, { value: 'video_extend', label: L.videoExtend }], defaultGenerationMode: 'universal_reference', capabilities: [L.textToVideo, L.imageToVideo, L.firstLastFrame, L.universalReference, L.videoEdit, L.videoExtend, L.audioVideo], extraParamsSchema: KLING_V4_EXTRA_PARAMS, inputLimits: { maxImages: 10, maxVideos: 5, maxAudios: 3 } }),
  createVideoModel({ id: 'magi-2', displayName: 'Magi 2', defaultAspectRatio: '16:9', aspectRatios: ['16:9', '9:16', '1:1', '4:3', '3:4', '21:9'].map((value) => ({ value, label: value })), defaultResolution: '1080p', resolutions: [{ value: '1080p', label: '1080p' }], minDurationSeconds: 4, defaultDurationSeconds: 5, maxDurationSeconds: 30, generationModes: [{ value: 'text_to_video', label: L.textToVideo }, { value: 'first_last_frame', label: L.firstLastFrame }, { value: 'universal_reference', label: L.universalReference }], defaultGenerationMode: 'universal_reference', capabilities: [L.textToVideo, L.firstLastFrame, L.universalReference, L.audioVideo, L.multimodal], extraParamsSchema: MAGI_2_EXTRA_PARAMS, inputLimits: { maxImages: 10, maxVideos: 5, maxAudios: 5 } }),
  createVideoModel({ id: 'vidu-q3', displayName: 'Vidu Q3', requestModel: 'viduq3-turbo', providerModelIds: ['viduq3-pro', 'viduq3', 'viduq3-mix'], defaultAspectRatio: '16:9', aspectRatios: standardVideoAspectRatios, defaultResolution: '720p', resolutions: [{ value: '540p', label: '540p' }, { value: '720p', label: '720p' }, { value: '1080p', label: '1080p' }], minDurationSeconds: 1, defaultDurationSeconds: 5, maxDurationSeconds: 16, generationModes: [{ value: 'image_to_video', label: L.videoGeneration }, { value: 'reference_video', label: L.referenceToVideo }], defaultGenerationMode: 'image_to_video', capabilities: [L.videoGeneration, L.referenceToVideo, 'Turbo / Pro / ' + L.standard + ' / Mix'], extraParamsSchema: VIDU_Q3_EXTRA_PARAMS, inputLimits: { maxImages: 7 } }),
  createVideoModel({ id: 'doubao-seedance-2-0-fast-260128', displayName: 'Seedance 2.0 Fast', requestModel: 'doubao-seedance-2.0-fast', providerModelIds: ['seedance-2.0-fast'], defaultAspectRatio: 'adaptive', aspectRatios: seedanceAspectRatios, defaultResolution: '720p', resolutions: [...SEEDANCE_FAST_RESOLUTIONS], minDurationSeconds: 4, defaultDurationSeconds: 5, maxDurationSeconds: 15, generationModes: seedanceModes, defaultGenerationMode: 'universal_reference', capabilities: [L.universalReference, L.firstLastFrame, L.multimodal], extraParamsSchema: SEEDANCE_20_EXTRA_PARAMS, inputLimits: { maxImages: 9, maxVideos: 3, maxAudios: 3 } }),
  createVideoModel({ id: 'seedance-2.0', displayName: 'Seedance 2.0', requestModel: 'doubao-seedance-2.0', providerModelIds: ['seedance-2.0'], defaultAspectRatio: 'adaptive', aspectRatios: seedanceAspectRatios, defaultResolution: '720p', resolutions: [...SEEDANCE_RESOLUTIONS, { value: '4k', label: '4K' }], minDurationSeconds: 4, defaultDurationSeconds: 5, maxDurationSeconds: 15, generationModes: seedanceModes, defaultGenerationMode: 'universal_reference', capabilities: [L.universalReference, L.firstLastFrame, L.multimodal], extraParamsSchema: SEEDANCE_20_EXTRA_PARAMS, inputLimits: { maxImages: 9, maxVideos: 3, maxAudios: 3 } }),
  createVideoModel({ id: 'seedance-2.0-face', displayName: 'Seedance 2.0 Face', requestModel: 'doubao-seedance-2.0-face', defaultAspectRatio: 'adaptive', aspectRatios: seedanceAspectRatios, defaultResolution: '720p', resolutions: [...SEEDANCE_RESOLUTIONS], minDurationSeconds: 4, defaultDurationSeconds: 5, maxDurationSeconds: 15, generationModes: seedanceModes, defaultGenerationMode: 'universal_reference', capabilities: [L.universalReference, L.firstLastFrame, L.faceReference], extraParamsSchema: SEEDANCE_20_EXTRA_PARAMS, inputLimits: { maxImages: 9, maxVideos: 3, maxAudios: 3 } }),
];
