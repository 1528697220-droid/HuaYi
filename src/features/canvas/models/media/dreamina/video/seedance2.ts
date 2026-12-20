import type {
  ExtraParamDefinition,
  ResolutionOption,
  VideoDurationRange,
  VideoModelDefinition,
  VideoModelRuntimeContext,
} from '../../../types';

const ASPECT_RATIOS = ['1:1', '3:4', '16:9', '4:3', '9:16', '21:9'] as const;

const RES_720P: ResolutionOption[] = [{ value: '720p', label: '720p' }];
const RES_720P_1080P_4K: ResolutionOption[] = [
  { value: '720p', label: '720p' },
  { value: '1080p', label: '1080p（VIP）' },
  { value: '4k', label: '4K（VIP）' },
];
const RES_480P_720P_1080P: ResolutionOption[] = [
  { value: '480p', label: '480p' },
  { value: '720p', label: '720p' },
  { value: '1080p', label: '1080p' },
];

function modelVersionFromContext(context: VideoModelRuntimeContext): string {
  const value = context.extraParams?.model_version
    ?? context.extraParams?.dreamina_video_model_version;
  return typeof value === 'string' ? value.trim() : '';
}

/**
 * 即梦 CLI 1.4.x 的 video_resolution 支持矩阵：
 * seedance2.5 → 480p/720p/1080p；seedance2.0_vip → 720p/1080p/4k；其余（含 mini）→ 720p。
 */
export function dreaminaVideoResolutionsForVersion(version: string | undefined): ResolutionOption[] {
  switch ((version ?? '').trim()) {
    case 'seedance2.5':
      return RES_480P_720P_1080P;
    case 'seedance2.0_vip':
      return RES_720P_1080P_4K;
    default:
      return RES_720P;
  }
}

/** 时长范围：seedance2.5 → 4–30s；其余 seedance2.0 系列 → 4–15s。 */
export function dreaminaVideoDurationRangeForVersion(
  version: string | undefined
): VideoDurationRange | undefined {
  return (version ?? '').trim() === 'seedance2.5'
    ? { minDurationSeconds: 4, maxDurationSeconds: 30 }
    : undefined;
}

const VIDEO_EXTRA_PARAMS: ExtraParamDefinition[] = [
  {
    key: 'model_version',
    label: '模型版本',
    type: 'enum',
    defaultValue: 'seedance2.0fast',
    options: [
      { value: 'seedance2.5', label: 'Seedance 2.5（VIP）' },
      { value: 'seedance2.0fast', label: 'Seedance 2.0 Fast' },
      { value: 'seedance2.0', label: 'Seedance 2.0' },
      { value: 'seedance2.0_vip', label: 'Seedance 2.0 VIP' },
      { value: 'seedance2.0fast_vip', label: 'Seedance 2.0 Fast VIP' },
      { value: 'seedance2.0mini', label: 'Seedance 2.0 Mini' },
    ],
  },
];

export const videoModel: VideoModelDefinition = {
  id: 'dreamina/seedance-2-video',
  providerModelIds: ['seedance-2-video', 'text2video', 'image2video', 'frames2video', 'multimodal2video'],
  mediaType: 'video',
  displayName: 'Seedance 2.0 / 即梦视频',
  providerId: 'dreamina',
  description: '本机即梦 CLI · 文生视频 / 图生视频 / 首尾帧 / 全能参考（2.0 与 2.5）',
  eta: '2-6min',
  expectedDurationMs: 240000,
  defaultAspectRatio: '16:9',
  defaultResolution: '720p',
  aspectRatios: ASPECT_RATIOS.map((value) => ({ value, label: value })),
  // 静态列表按默认版本（seedance2.0fast）的真实能力给出：只有 720p。
  // 画布视频节点会用 resolveResolutions 按 model_version 动态放宽（2.0_vip → 4K，2.5 → 480p/1080p），
  // 其它直接读 resolutions 的界面（如短剧分镜，无版本选择）不会骗人。
  resolutions: RES_720P,
  resolveResolutions: (context) => dreaminaVideoResolutionsForVersion(modelVersionFromContext(context)),
  resolveDurationRange: (context) => dreaminaVideoDurationRangeForVersion(modelVersionFromContext(context)),
  capabilities: ['文生视频', '图生视频', '首尾帧', '全能参考', '图文音视频多元素'],
  generationModes: [
    { value: 'text_to_video', label: '文生视频' },
    { value: 'image_to_video', label: '图生视频' },
    { value: 'first_last_frame', label: '首尾帧' },
    { value: 'universal_reference', label: '全能参考' },
  ],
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
  // 不放 video_resolution：清晰度由节点的分辨率芯片决定（写进 request.size），
  // 默认值会覆盖芯片选择（历史 bug）。
  defaultExtraParams: {
    model_version: 'seedance2.0fast',
  },
  extraParamsSchema: VIDEO_EXTRA_PARAMS,
  resolveRequest: () => ({
    requestModel: 'dreamina/seedance-2-video',
    modeLabel: '即梦视频生成',
  }),
};
