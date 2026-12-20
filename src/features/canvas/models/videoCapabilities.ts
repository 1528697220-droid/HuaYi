import type { AspectRatioOption, ResolutionOption } from './types';

export interface VideoModelCapability {
  source: 'rule' | 'default';
  capabilities: string[];
  generationModes: Array<{ value: string; label: string }>;
  defaultGenerationMode: string;
  defaultDurationSeconds: number;
  minDurationSeconds?: number;
  maxDurationSeconds: number;
  durationStepSeconds: number;
  aspectRatios?: AspectRatioOption[];
  resolutions?: ResolutionOption[];
  inputLimits: {
    maxImages: number;
    maxVideos: number;
    maxAudios: number;
  };
}

export interface VideoInputLimits {
  maxImages: number;
  maxVideos: number;
  maxAudios: number;
}

const DEFAULT_VIDEO_ASPECT_RATIOS: AspectRatioOption[] = [
  { value: '16:9', label: '16:9' },
  { value: '9:16', label: '9:16' },
  { value: '1:1', label: '1:1' },
  { value: '4:3', label: '4:3' },
  { value: '3:4', label: '3:4' },
];

const DEFAULT_VIDEO_RESOLUTIONS: ResolutionOption[] = [
  { value: '720p', label: '720p' },
  { value: '1080p', label: '1080p' },
];

const SEEDANCE_VIDEO_RESOLUTIONS: ResolutionOption[] = [
  { value: '480p', label: '480p' },
  { value: '720p', label: '720p' },
  { value: '1080p', label: '1080p' },
];

// MiniMax H3：官方输出分辨率为 768P / 2K（短边默认 768 像素，2K 需 H3-Regenerate-2K）。
const MINIMAX_H3_RESOLUTIONS: ResolutionOption[] = [
  { value: '768p', label: '768P' },
  { value: '2k', label: '2K' },
];

// HappyWan（阿里百炼）：标准版 480P/720P/1080P。
const HAPPYWAN_RESOLUTIONS: ResolutionOption[] = [
  { value: '480p', label: '480P' },
  { value: '720p', label: '720P' },
  { value: '1080p', label: '1080P' },
];

const MODE_LABELS: Record<string, string> = {
  text_to_video: '文生视频',
  image_to_video: '图生视频',
  universal_reference: '全能参考',
  first_last_frame: '首尾帧',
  image_reference: '图片参考',
  video_extend: '视频续写',
  reference_video: '参考生视频',
  video_edit: '视频编辑',
  image: '图生视频',
  reference: '参考图生视频',
  edit: '视频编辑',
};

function modes(values: string[]): Array<{ value: string; label: string }> {
  return values.map((value) => ({ value, label: MODE_LABELS[value] ?? value }));
}

function normalizeModelKey(modelId: string, displayName = '', providerId = ''): string {
  return `${providerId} ${modelId} ${displayName}`.toLowerCase();
}

function baseCapability(input: Omit<VideoModelCapability, 'durationStepSeconds'> & { durationStepSeconds?: number }): VideoModelCapability {
  return {
    ...input,
    durationStepSeconds: input.durationStepSeconds ?? 1,
    aspectRatios: input.aspectRatios ?? DEFAULT_VIDEO_ASPECT_RATIOS,
    resolutions: input.resolutions ?? DEFAULT_VIDEO_RESOLUTIONS,
  };
}

/**
 * 模型 ID 自带分辨率后缀（如 seedance-2.5-jm-720p、xxx-4k、xxx-1080p）时，
 * 该渠道只输出这一档分辨率。返回单档选项，让 UI 无法选到上游不支持的档位。
 * 识别不到后缀时返回 undefined。
 */
export function resolveNameLockedResolutions(modelName: string): ResolutionOption[] | undefined {
  const key = modelName.trim().toLowerCase();
  if (!key) {
    return undefined;
  }
  // 先看 4k，避免被后面的三位数规则漏掉
  if (/(^|[-_/ ])4k([-_/ ]|$)/u.test(key)) {
    return [{ value: '4k', label: '4K' }];
  }
  const matched = key.match(/(^|[-_/ ])(480p|720p|1080p)([-_/ ]|$)/u);
  if (!matched) {
    return undefined;
  }
  const value = matched[2];
  return [{ value, label: value === '1080p' ? '1080P' : value.toUpperCase() }];
}

export function resolveVideoModelCapability(input: {
  modelId: string;
  requestModel?: string;
  displayName?: string;
  providerId?: string;
}): VideoModelCapability {
  const normalized = normalizeModelKey(
    `${input.modelId} ${input.requestModel ?? ''}`,
    input.displayName,
    input.providerId
  );

  // HappyWan 系列（阿里百炼，含 -720p / jw- 等渠道变体）。
  // 官方：全能参考（All-in-One）模型，支持文生视频、图生视频（首帧/尾帧/首尾帧）、
  // 参考生视频、视频延长，输出 480P/720P/1080P，最长 45 秒。
  // https://help.aliyun.com/zh/model-studio/happywan
  // 参考素材上限为全模态 70 个（50 图 / 10 视频 / 10 音频）。
  if (/happywan|happy[-_ ]?wan/u.test(normalized)) {
    return baseCapability({
      source: 'rule',
      capabilities: ['文生视频', '图生视频', '首尾帧', '全能参考', '参考生视频', '视频续写'],
      generationModes: modes(['text_to_video', 'image_to_video', 'first_last_frame', 'universal_reference', 'reference_video', 'video_extend']),
      defaultGenerationMode: 'universal_reference',
      defaultDurationSeconds: 5,
      minDurationSeconds: 4,
      maxDurationSeconds: 45,
      resolutions: HAPPYWAN_RESOLUTIONS,
      inputLimits: { maxImages: 50, maxVideos: 10, maxAudios: 10 },
    });
  }

  // MiniMax H3（H3 系列，含 h3-原生版 等渠道命名）。
  // 官方：全能多模态模型，支持文生视频、图生视频（首/尾/首尾帧）、全能参考生成（Ref2VA）。
  // 输出 768P/2K，时长 4–15 秒；参考图片 ≤9 张、视频 ≤3 段、音频 ≤3 段，合计 ≤12 个文件。
  // 官方没有独立的「视频延长」入口，延长由参考视频实现，故不单列 video_extend。
  // https://www.minimax.cn/news/minimax-h3-open-source
  if (/(^|[-_/ ])h3(-|$|_|\s)|minimax[.\-_ ]?h3|hailuo[.\-_ ]?h3|h3[.\-_ ]?(原生|base|ref2va|fl2va)/u.test(normalized)) {
    return baseCapability({
      source: 'rule',
      capabilities: ['文生视频', '图生视频', '首尾帧', '全能参考', '参考生视频'],
      generationModes: modes(['text_to_video', 'image_to_video', 'first_last_frame', 'universal_reference', 'reference_video']),
      defaultGenerationMode: 'universal_reference',
      defaultDurationSeconds: 5,
      minDurationSeconds: 4,
      maxDurationSeconds: 15,
      resolutions: MINIMAX_H3_RESOLUTIONS,
      inputLimits: { maxImages: 9, maxVideos: 3, maxAudios: 3 },
    });
  }

  // Seedance 2.5 Flash 渠道：同样是 4–30 秒，但参考素材上限更低（10 图 / 5 视频 / 5 音频）。
  if (/seedance[.\-_ ]?2[.\-_ ]?5.*flash|seedance2[.\-_ ]?5.*flash/u.test(normalized)) {
    return baseCapability({
      source: 'rule',
      capabilities: ['文生视频', '图生视频', '首尾帧', '全能参考', '视频编辑', '视频续写'],
      generationModes: modes(['text_to_video', 'image_to_video', 'first_last_frame', 'universal_reference', 'video_edit', 'video_extend']),
      defaultGenerationMode: 'universal_reference',
      defaultDurationSeconds: 5,
      minDurationSeconds: 4,
      maxDurationSeconds: 30,
      resolutions: [...SEEDANCE_VIDEO_RESOLUTIONS, { value: '4k', label: '4K' }],
      inputLimits: { maxImages: 10, maxVideos: 5, maxAudios: 5 },
    });
  }

  // Seedance 2.5 系列（含中转站的 -jm- / -q1- / -ru- 等渠道变体）：
  // 官方（火山方舟）：任务类型含文生视频、首帧/首尾帧生视频，以及全模态参考生视频
  // （其下再分参考生视频、视频编辑、视频延长）。
  // 时长 4–30 秒（duration=-1 智能选择），参考上限 30 图 / 10 视频 / 10 音频。
  // https://www.volcengine.com/docs/82379/seedance-2-5
  if (/seedance[.\-_ ]?2[.\-_ ]?5|seedance2[.\-_ ]?5/u.test(normalized)) {
    return baseCapability({
      source: 'rule',
      capabilities: ['文生视频', '图生视频', '首尾帧', '全能参考', '视频编辑', '视频续写'],
      generationModes: modes(['text_to_video', 'image_to_video', 'first_last_frame', 'universal_reference', 'video_edit', 'video_extend']),
      defaultGenerationMode: 'universal_reference',
      defaultDurationSeconds: 5,
      minDurationSeconds: 4,
      maxDurationSeconds: 30,
      resolutions: [...SEEDANCE_VIDEO_RESOLUTIONS, { value: '4k', label: '4K' }],
      inputLimits: { maxImages: 30, maxVideos: 10, maxAudios: 10 },
    });
  }

  // Seedance 2.0 系列及其他通用 seedance 变体。
  // 官方：时长 4–15 秒，参考上限 9 图 / 3 视频 / 3 音频；同样具备首尾帧与全模态参考能力
  // （2.0 不可单独输入音频，须至少搭配 1 个参考图或视频）。
  if (/seedance|doubao-seedance|sparkvideo-2\.0|volcengine.*seedance/u.test(normalized)) {
    return baseCapability({
      source: 'rule',
      capabilities: ['文生视频', '图生视频', '首尾帧', '全能参考'],
      generationModes: modes(['text_to_video', 'image_to_video', 'first_last_frame', 'universal_reference']),
      defaultGenerationMode: 'universal_reference',
      defaultDurationSeconds: 5,
      minDurationSeconds: 4,
      maxDurationSeconds: 15,
      resolutions: SEEDANCE_VIDEO_RESOLUTIONS,
      inputLimits: { maxImages: 9, maxVideos: 3, maxAudios: 3 },
    });
  }

  if (/wan[.\-_ ]?2[.\-_ ]?7|wan2\.7|wan-?2\.7|alibaba.*wan/u.test(normalized)) {
    return baseCapability({
      source: 'rule',
      capabilities: ['图生视频', '视频续写', '参考生视频', '视频编辑'],
      generationModes: modes(['image_to_video', 'video_extend', 'reference_video', 'video_edit']),
      defaultGenerationMode: 'image_to_video',
      defaultDurationSeconds: 5,
      maxDurationSeconds: 10,
      inputLimits: { maxImages: 2, maxVideos: 1, maxAudios: 1 },
    });
  }

  if (/kling.*(v3|3).*omni|kling-v3-omni/u.test(normalized)) {
    return baseCapability({
      source: 'rule',
      capabilities: ['图生视频', '参考生视频'],
      generationModes: modes(['image_to_video', 'reference_video']),
      defaultGenerationMode: 'image_to_video',
      defaultDurationSeconds: 5,
      maxDurationSeconds: 10,
      inputLimits: { maxImages: 2, maxVideos: 1, maxAudios: 0 },
    });
  }

  if (/veo3|veo3\.1|veo-?3|veo-?3\.1/u.test(normalized)) {
    return baseCapability({
      source: 'rule',
      capabilities: ['图生视频', '首尾帧'],
      generationModes: modes(['image_to_video', 'first_last_frame']),
      defaultGenerationMode: 'image_to_video',
      defaultDurationSeconds: 8,
      maxDurationSeconds: 8,
      inputLimits: { maxImages: 2, maxVideos: 0, maxAudios: 0 },
    });
  }

  if (/vidu.*q3|viduq3/u.test(normalized)) {
    return baseCapability({
      source: 'rule',
      capabilities: ['图生视频', '参考生视频'],
      generationModes: modes(['image_to_video', 'reference_video']),
      defaultGenerationMode: 'image_to_video',
      defaultDurationSeconds: 5,
      maxDurationSeconds: 10,
      inputLimits: { maxImages: 7, maxVideos: 0, maxAudios: 0 },
    });
  }

  if (/grok.*video|grok-video/u.test(normalized)) {
    return baseCapability({
      source: 'rule',
      capabilities: ['全能参考'],
      generationModes: modes(['universal_reference']),
      defaultGenerationMode: 'universal_reference',
      defaultDurationSeconds: 10,
      maxDurationSeconds: 10,
      inputLimits: { maxImages: 9, maxVideos: 1, maxAudios: 0 },
    });
  }

  if (/(^|[-_/ ])i2v($|[-_/ ])|image[-_/ ]?to[-_/ ]?video|img2video/u.test(normalized)) {
    return baseCapability({
      source: 'rule',
      capabilities: ['图生视频'],
      generationModes: modes(['image_to_video']),
      defaultGenerationMode: 'image_to_video',
      defaultDurationSeconds: 5,
      maxDurationSeconds: 10,
      inputLimits: { maxImages: 1, maxVideos: 0, maxAudios: 0 },
    });
  }

  return baseCapability({
    source: 'default',
    capabilities: ['文生视频', '图生视频'],
    generationModes: modes(['text_to_video', 'image_to_video']),
    defaultGenerationMode: 'text_to_video',
    defaultDurationSeconds: 5,
    maxDurationSeconds: 10,
    inputLimits: { maxImages: 1, maxVideos: 0, maxAudios: 0 },
  });
}

export function resolveVideoModeInputLimits(
  capability: {
    inputLimits?: {
      maxImages?: number;
      maxVideos?: number;
      maxAudios?: number;
    };
  } | undefined,
  generationMode: string
): VideoInputLimits {
  const baseLimits = {
    maxImages: Math.max(0, Math.round(capability?.inputLimits?.maxImages ?? 1)),
    maxVideos: Math.max(0, Math.round(capability?.inputLimits?.maxVideos ?? 0)),
    maxAudios: Math.max(0, Math.round(capability?.inputLimits?.maxAudios ?? 0)),
  };
  switch (generationMode) {
    case 'text_to_video':
      return { maxImages: 0, maxVideos: 0, maxAudios: 0 };
    case 'image':
    case 'image_to_video':
      return { maxImages: Math.min(baseLimits.maxImages, 2), maxVideos: 0, maxAudios: Math.min(baseLimits.maxAudios, 1) };
    case 'image_reference':
      return { maxImages: Math.min(baseLimits.maxImages, 1), maxVideos: 0, maxAudios: 0 };
    case 'reference':
      return { maxImages: baseLimits.maxImages, maxVideos: Math.min(baseLimits.maxVideos, 1), maxAudios: 0 };
    case 'first_last_frame':
      return { maxImages: Math.min(baseLimits.maxImages, 2), maxVideos: 0, maxAudios: 0 };
    case 'video_extend':
      return { maxImages: 0, maxVideos: Math.min(baseLimits.maxVideos, 1), maxAudios: 0 };
    case 'edit':
      return {
        maxImages: Math.min(baseLimits.maxImages, 7),
        maxVideos: Math.min(baseLimits.maxVideos, 1),
        maxAudios: 0,
      };
    case 'video_edit':
      return {
        maxImages: Math.min(baseLimits.maxImages, 1),
        maxVideos: Math.min(baseLimits.maxVideos, 1),
        maxAudios: Math.min(baseLimits.maxAudios, 1),
      };
    case 'reference_video':
      return {
        maxImages: baseLimits.maxImages,
        maxVideos: Math.min(baseLimits.maxVideos, 1),
        maxAudios: baseLimits.maxAudios,
      };
    case 'universal_reference':
    default:
      return baseLimits;
  }
}
