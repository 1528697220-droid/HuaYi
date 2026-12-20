import type {
  ExtraParamDefinition,
  ImageModelDefinition,
  ImageModelRuntimeContext,
  ResolutionOption,
} from '../../../types';

const ASPECT_RATIOS = ['21:9', '16:9', '3:2', '4:3', '1:1', '3:4', '2:3', '9:16'] as const;

const RES_1K_2K: ResolutionOption[] = [
  { value: '1k', label: '1K' },
  { value: '2k', label: '2K' },
];
const RES_2K_4K: ResolutionOption[] = [
  { value: '2k', label: '2K' },
  { value: '4k', label: '4K' },
];
const RES_15K_2K_4K: ResolutionOption[] = [
  { value: '1.5k', label: '1.5K' },
  { value: '2k', label: '2K' },
  { value: '4k', label: '4K' },
];

/**
 * 即梦 CLI 1.4.x 的 text2image / image2image 的 model_version × resolution_type 支持矩阵：
 * 3.0/3.1 → 1k/2k；4.0/4.1/4.5/4.6/4.7/5.0 → 2k/4k；5.0Pro → 1.5k/2k/4k。
 */
export function dreaminaImageResolutionsForVersion(version: string | undefined): ResolutionOption[] {
  switch ((version ?? '').trim()) {
    case '3.0':
    case '3.1':
      return RES_1K_2K;
    case '5.0Pro':
      return RES_15K_2K_4K;
    default:
      return RES_2K_4K;
  }
}

function modelVersionFromContext(context: ImageModelRuntimeContext): string | undefined {
  const value = context.extraParams?.model_version ?? context.extraParams?.dreamina_image_model_version;
  return typeof value === 'string' ? value : undefined;
}

const IMAGE_EXTRA_PARAMS: ExtraParamDefinition[] = [
  {
    key: 'model_version',
    label: '模型版本',
    type: 'enum',
    defaultValue: '5.0',
    options: [
      { value: '5.0Pro', label: 'Seedream 5.0 Pro' },
      { value: '5.0', label: 'Seedream 5.0' },
      { value: '4.7', label: 'Seedream 4.7' },
      { value: '4.6', label: 'Seedream 4.6' },
      { value: '4.5', label: 'Seedream 4.5' },
      { value: '4.1', label: 'Seedream 4.1' },
      { value: '4.0', label: 'Seedream 4.0' },
      { value: '3.1', label: 'Seedream 3.1' },
      { value: '3.0', label: 'Seedream 3.0' },
    ],
  },
  {
    key: 'generate_num',
    label: '出图数量',
    type: 'number',
    defaultValue: 1,
    min: 1,
    max: 10,
    step: 1,
  },
];

export const imageModel: ImageModelDefinition = {
  id: 'dreamina/seedream-5-image',
  providerModelIds: ['seedream-5-image', 'text2image', 'image2image'],
  mediaType: 'image',
  displayName: 'Seedream 5.0 / 即梦图片',
  providerId: 'dreamina',
  description: '本机即梦 CLI · 文生图 / 图生图（3.0–5.0 Pro）',
  eta: '1-3min',
  expectedDurationMs: 120000,
  defaultAspectRatio: '1:1',
  defaultResolution: '2k',
  aspectRatios: ASPECT_RATIOS.map((value) => ({ value, label: value })),
  // 静态列表按默认版本（5.0）的真实能力给出：2K / 4K。1K（3.0/3.1）与 1.5K（5.0Pro）
  // 只在对应用版本下才有效，由 resolveResolutions 按 model_version 动态放开，
  // 其它直接读 resolutions 的界面（短剧、分组、检查器）不会展示实际提交会被夹回的档位。
  resolutions: RES_2K_4K,
  resolveResolutions: (context) => dreaminaImageResolutionsForVersion(modelVersionFromContext(context)),
  inputLimits: {
    maxImages: 10,
  },
  // 这里不放 resolution_type：清晰度由节点的分辨率芯片决定（写进 request.size），
  // 默认值会覆盖芯片选择（历史 bug）。
  defaultExtraParams: {
    model_version: '5.0',
    generate_num: 1,
  },
  extraParamsSchema: IMAGE_EXTRA_PARAMS,
  resolveRequest: ({ referenceImageCount }) => ({
    requestModel: referenceImageCount > 0 ? 'dreamina/image2image' : 'dreamina/text2image',
    modeLabel: referenceImageCount > 0 ? '即梦图生图' : '即梦文生图',
  }),
};
