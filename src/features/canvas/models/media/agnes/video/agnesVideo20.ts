import type { VideoModelDefinition } from '../../../types';

const ASPECT_RATIOS = ['16:9', '3:2', '9:16', '1:1', '4:3', '3:4'] as const;

export const videoModel: VideoModelDefinition = {
  id: 'agnes/agnes-video-v2.0',
  providerModelIds: ['agnes-video-v2.0'],
  mediaType: 'video',
  displayName: 'Agnes Video V2.0',
  providerId: 'agnes',
  description: 'Agnes AI · Agnes Video V2.0 文生视频 / 图生视频 / 首尾帧',
  eta: '2min',
  expectedDurationMs: 120000,
  defaultAspectRatio: '16:9',
  defaultResolution: '720P',
  aspectRatios: ASPECT_RATIOS.map((value) => ({ value, label: value })),
  resolutions: [
    { value: '480P', label: '480P' },
    { value: '720P', label: '720P' },
    { value: '1080P', label: '1080P' },
  ],
  capabilities: ['文生视频', '图生视频', '首尾帧', '关键帧'],
  generationModes: [
    { value: 'reference', label: '全能参考' },
    { value: 'keyframes', label: '首尾帧' },
  ],
  defaultGenerationMode: 'reference',
  defaultDurationSeconds: 5,
  minDurationSeconds: 2,
  maxDurationSeconds: 18.3,
  durationStepSeconds: 1,
  inputLimits: {
    maxImages: 9,
    maxVideos: 0,
    maxAudios: 0,
  },
  defaultExtraParams: {
    frame_rate: 24,
    seed: '8888',
    seed_mode: 'random',
    negative_prompt: 'low quality, blurry, distorted, deformed, bad anatomy, extra limbs, extra fingers, watermark, text, logo',
    num_inference_steps: 'none',
  },
  extraParamsSchema: [
    {
      key: 'seed',
      label: '随机种子',
      type: 'string',
      defaultValue: '8888',
      description: '随机：每次生成都会换一个值，画面更有变化。固定：一直使用当前数字，方便复现相近效果。',
    },
    {
      key: 'seed_mode',
      label: '种子模式',
      type: 'enum',
      defaultValue: 'random',
      options: [
        { value: 'random', label: '随机' },
        { value: 'fixed', label: '固定' },
      ],
    },
    {
      key: 'frame_rate',
      label: '帧率',
      type: 'number',
      defaultValue: 24,
      min: 1,
      max: 60,
      step: 1,
      description: '官方范围 1-60 fps；24 fps 较稳妥，30 fps 更顺滑。提高帧率会在相同时长下生成更多帧，成本和耗时会增加。',
    },
    {
      key: 'negative_prompt',
      label: '负向提示词',
      type: 'string',
      defaultValue: 'low quality, blurry, distorted, deformed, bad anatomy, extra limbs, extra fingers, watermark, text, logo',
      description: '默认已填常规排除项，会尽量避开低画质、模糊、变形、水印和多余文字。留空或 none 表示不额外限制。',
    },
    {
      key: 'num_inference_steps',
      label: '推理步数',
      type: 'string',
      defaultValue: 'none',
      description: '普通用户保持默认就好。想让画面多打磨几轮，可以填整数；留空或 none 使用模型默认。',
    },
  ],
  resolveRequest: () => ({
    requestModel: 'agnes/agnes-video-v2.0',
    modeLabel: '视频生成',
  }),
};
