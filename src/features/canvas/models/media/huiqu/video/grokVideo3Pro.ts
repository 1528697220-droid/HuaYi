import type { VideoModelDefinition } from '../../../types';

export const HUIQU_GROK_VIDEO_3_PRO_MODEL_ID = 'mart/grok-video-3-pro-10s';

const ASPECT_RATIOS = [
  '1:1', '16:9', '9:16', '4:3', '3:4',
] as const;

export const videoModel: VideoModelDefinition = {
  id: HUIQU_GROK_VIDEO_3_PRO_MODEL_ID,
  providerModelIds: ['grok-video-3-pro-10s'],
  mediaType: 'video',
  displayName: 'Grok Video 3 Pro',
  providerId: 'mart',
  description: 'MART / APIMart · Grok Video 3 Pro 视频生成（10秒）',
  eta: '2min',
  expectedDurationMs: 120000,
  defaultAspectRatio: '16:9',
  defaultResolution: '720p',
  aspectRatios: ASPECT_RATIOS.map((value) => ({ value, label: value })),
  resolutions: [
    { value: '720p', label: '720p' },
    { value: '1080p', label: '1080p' },
  ],
  capabilities: ['文生视频', '图生视频', '动作参考'],
  generationModes: [
    { value: 'universal_reference', label: '全能参考' },
  ],
  defaultGenerationMode: 'universal_reference',
  defaultDurationSeconds: 10,
  maxDurationSeconds: 10,
  durationStepSeconds: 1,
  resolveRequest: () => ({
    requestModel: 'grok-video-3-pro-10s',
    modeLabel: '视频生成',
  }),
};
