import type { ModelPricingDefinition } from '@/features/canvas/pricing/types';

export type MediaModelType = 'text' | 'image' | 'video' | 'audio';

export interface ModelProviderDefinition {
  id: string;
  name: string;
  label: string;
}

export interface AspectRatioOption {
  value: string;
  label: string;
}

export interface ResolutionOption {
  value: string;
  label: string;
}

export interface ImageModelRuntimeContext {
  extraParams?: Record<string, unknown>;
}

/** 视频模型的「随版本变化」参数（如即梦 seedance2.0 / 2.5 的档位与时长范围）解析上下文。 */
export interface VideoModelRuntimeContext {
  extraParams?: Record<string, unknown>;
}

export interface VideoDurationRange {
  minDurationSeconds?: number;
  maxDurationSeconds?: number;
}

export type ExtraParamType = 'boolean' | 'enum' | 'number' | 'string';

export interface ExtraParamDefinition {
  requiresVariant?: { key: string; value: string };
  key: string;
  label: string;
  labelKey?: string;
  type: ExtraParamType;
  description?: string;
  descriptionKey?: string;
  multiline?: boolean;
  defaultValue?: boolean | number | string;
  options?: Array<{ value: string | number; label: string; labelKey?: string }>;
  min?: number;
  max?: number;
  step?: number;
}

export interface BaseModelDefinition {
  id: string;
  providerModelIds?: string[];
  mediaType: MediaModelType;
  displayName: string;
  providerId: string;
  description: string;
  eta: string;
  expectedDurationMs?: number;
  extraParamsSchema?: ExtraParamDefinition[];
  defaultExtraParams?: Record<string, unknown>;
  pricing?: ModelPricingDefinition;
  resolveRequest: (context: { referenceImageCount: number; resolution?: string }) => {
    requestModel: string;
    modeLabel: string;
  };
}

export interface TextModelDefinition extends BaseModelDefinition {
  mediaType: 'text';
}

export interface ImageModelDefinition extends BaseModelDefinition {
  mediaType: 'image';
  defaultAspectRatio: string;
  defaultResolution: string;
  aspectRatios: AspectRatioOption[];
  resolutions: ResolutionOption[];
  inputLimits?: {
    maxImages?: number;
    maxVideos?: number;
    maxAudios?: number;
  };
  resolveResolutions?: (context: ImageModelRuntimeContext) => ResolutionOption[];
}

export interface VideoModelDefinition extends BaseModelDefinition {
  mediaType: 'video';
  defaultAspectRatio: string;
  defaultResolution: string;
  aspectRatios: AspectRatioOption[];
  resolutions: ResolutionOption[];
  capabilities?: string[];
  generationModes?: Array<{ value: string; label: string }>;
  defaultGenerationMode?: string;
  defaultDurationSeconds?: number;
  minDurationSeconds?: number;
  maxDurationSeconds?: number;
  durationStepSeconds?: number;
  /**
   * 同一模型 id 下不同版本（如 seedance2.0 / seedance2.5）支持的清晰度不同，
   * 用 extraParams 动态求值；缺省或不返回时退回 resolutions。
   */
  resolveResolutions?: (context: VideoModelRuntimeContext) => ResolutionOption[] | undefined;
  /** 同上，版本不同最长/最短时长不同时使用（如 seedance2.5 可到 30 秒）。 */
  resolveDurationRange?: (context: VideoModelRuntimeContext) => VideoDurationRange | undefined;
  inputLimits?: {
    maxImages?: number;
    maxVideos?: number;
    maxAudios?: number;
  };
}

export interface AudioModelDefinition extends BaseModelDefinition {
  mediaType: 'audio';
}

export type MediaModelDefinition =
  | TextModelDefinition
  | ImageModelDefinition
  | VideoModelDefinition
  | AudioModelDefinition;
