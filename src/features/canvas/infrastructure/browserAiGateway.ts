import type { AiGateway, GenerateImagePayload } from '../application/ports';
import { resolveImageDisplayUrl } from '../application/imageData';
import { generateGrsaiMedia } from './grsaiGenerate';
import { generateJikMedia } from './jikMedia';
import { API_BASE_URL } from '@/api/http';

type BrowserGenerationJobStatus = Awaited<ReturnType<AiGateway['getGenerateImageJob']>>;
type CustomProviderInterfaceTemplate =
  | 'openai-chat'
  | 'openai-responses'
  | 'openai-image'
  | 'openai-audio-speech'
  | 'openai-video-videos'
  | 'openai-video-generations'
  | 'tokenmix-video-generations'
  | 'openai-tasks'
  | 'runapi-video-create'
  | 'apilio-openai-image'
  | 'apilio-seedream-image'
  | 'apilio-gemini-image'
  | 'apilio-video-generations'
  | 'apilio-suno-music'
  | 'apilio-suno-lyrics'
  | 'custom';

const browserGenerationJobs = new Map<string, BrowserGenerationJobStatus>();
const PROVIDER_PROXY_PREFIX = '/__provider_proxy';

function toBrowserFetchUrl(endpoint: string): string {
  if (!/^https?:\/\//iu.test(endpoint)) {
    return endpoint;
  }
  return `${PROVIDER_PROXY_PREFIX}?url=${encodeURIComponent(endpoint)}`;
}

function isAgnesImageModel(model?: string): boolean {
  return /^agnes-image-/iu.test(String(model ?? '').trim());
}

function isAgnesVideoModel(model?: string): boolean {
  return /^agnes-video-/iu.test(String(model ?? '').trim());
}

function normalizeCustomImageSize(size: string, aspectRatio: string, model?: string): string {
  const trimmedSize = size.trim();
  if (isAgnesImageModel(model)) {
    return normalizeAgnesImageSize(trimmedSize, aspectRatio);
  }
  if (trimmedSize.includes('x')) {
    return normalizeSeedream5MinimumSize(trimmedSize, model);
  }
  if (trimmedSize === 'auto') {
    return trimmedSize;
  }

  const longSide = resolveCustomImageLongSide(trimmedSize);
  const aspectRatioParts = parseCustomAspectRatioParts(aspectRatio) ?? { width: 1, height: 1 };
  const maxPart = Math.max(aspectRatioParts.width, aspectRatioParts.height);
  const scale = Math.max(8, Math.floor(longSide / maxPart / 8) * 8);
  const width = aspectRatioParts.width * scale;
  const height = aspectRatioParts.height * scale;

  return normalizeSeedream5MinimumSize(`${Math.max(8, width)}x${Math.max(8, height)}`, model);
}

function normalizeWawazzMinimumSize(size: string): string {
  const match = /^(\d+)\s*x\s*(\d+)$/iu.exec(size.trim());
  if (!match) return size;
  const width = Number(match[1]);
  const height = Number(match[2]);
  const minPixels = 655_360;
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) return size;
  if (width * height >= minPixels) return `${width}x${height}`;
  const scale = Math.sqrt(minPixels / (width * height));
  const nextWidth = Math.ceil((width * scale) / 16) * 16;
  const nextHeight = Math.ceil((height * scale) / 16) * 16;
  return `${Math.max(16, nextWidth)}x${Math.max(16, nextHeight)}`;
}

function normalizeWawazzImageSize(size: string, aspectRatio: string, model?: string): string {
  return normalizeWawazzMinimumSize(normalizeCustomImageSize(size, aspectRatio, model));
}

function isRunApiImageModel(model?: string): boolean {
  return /^runapi\//iu.test(String(model ?? '').trim());
}

function isTokenMixGeminiImageModel(model?: string): boolean {
  return /^tokenmix\//iu.test(String(model ?? '').trim())
    && /gemini/iu.test(String(model ?? ''));
}

function shouldUseJsonReferenceImageEdit(model?: string): boolean {
  const normalized = String(model ?? '').trim();
  return isRunApiImageModel(normalized)
    || isTokenMixGeminiImageModel(normalized)
    || /^mart\//iu.test(normalized);
}

function matchesRunApiImageSize(value: string): boolean {
  return value === '0.5K' || value === '1K' || value === '2K' || value === '4K' || value === 'AUTO';
}

function normalizeKeywordImageSize(size: string): string {
  const normalized = size.trim().toUpperCase();
  return matchesRunApiImageSize(normalized) ? normalized : size.trim();
}

function normalizeAgnesImageSize(size: string, aspectRatio: string): string {
  const trimmedSize = size.trim();
  if (/^\d+\s*x\s*\d+$/iu.test(trimmedSize)) {
    return trimmedSize.replace(/\s+/gu, '').toLowerCase();
  }

  const baseDimensionsByRatio: Record<string, { width: number; height: number }> = {
    '1:1': { width: 1024, height: 1024 },
    '4:3': { width: 1024, height: 768 },
    '3:4': { width: 768, height: 1024 },
    '3:2': { width: 1024, height: 682 },
    '2:3': { width: 682, height: 1024 },
    '16:9': { width: 1024, height: 576 },
    '9:16': { width: 576, height: 1024 },
  };
  const ratio = parseCustomAspectRatioParts(aspectRatio);
  const normalizedRatio = ratio ? `${ratio.width}:${ratio.height}` : '1:1';
  const base = baseDimensionsByRatio[normalizedRatio] ?? baseDimensionsByRatio['1:1'];
  const scale = trimmedSize.toUpperCase() === '4K'
    ? 4
    : trimmedSize.toUpperCase() === '2K'
      ? 2
      : 1;

  return `${Math.round(base.width * scale)}x${Math.round(base.height * scale)}`;
}

function normalizeSeedream5MinimumSize(size: string, model?: string): string {
  if (!model || !/seedream[-_]?5/i.test(model)) {
    return size;
  }

  const match = /^(\d+)\s*x\s*(\d+)$/iu.exec(size.trim());
  if (!match) {
    return size;
  }

  const width = Number(match[1]);
  const height = Number(match[2]);
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
    return size;
  }

  const minPixels = 3_686_400;
  if (width * height >= minPixels) {
    return `${width}x${height}`;
  }

  const ratio = width / height;
  const nextHeight = Math.ceil(Math.sqrt(minPixels / ratio) / 8) * 8;
  const nextWidth = Math.ceil((nextHeight * ratio) / 8) * 8;
  return `${nextWidth}x${nextHeight}`;
}

function resolveCustomImageLongSide(size: string): number {
  switch (size.toUpperCase()) {
    case '8K':
      return 8192;
    case '4K':
      return 4096;
    case '3K':
      return 3072;
    case '2K':
      return 2048;
    case '1.5K':
      return 1536;
    case '1K':
    default:
      return 1024;
  }
}

function parseCustomAspectRatioParts(
  aspectRatio: string
): { width: number; height: number } | null {
  const trimmed = aspectRatio.trim();
  const parts = trimmed.split(':');
  if (parts.length !== 2) {
    return null;
  }

  const width = Math.round(Number(parts[0]));
  const height = Math.round(Number(parts[1]));
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
    return null;
  }

  const divisor = greatestCommonDivisor(width, height);
  return { width: width / divisor, height: height / divisor };
}

function greatestCommonDivisor(a: number, b: number): number {
  let x = Math.abs(a);
  let y = Math.abs(b);

  while (y !== 0) {
    const temp = y;
    y = x % y;
    x = temp;
  }

  return x || 1;
}

function getStringExtraParam(
  extraParams: Record<string, unknown> | undefined,
  key: string
): string {
  const value = extraParams?.[key];
  return typeof value === 'string' ? value.trim() : '';
}

function getNumberExtraParam(
  extraParams: Record<string, unknown> | undefined,
  key: string
): number | undefined {
  const value = extraParams?.[key];
  const numberValue = typeof value === 'number'
    ? value
    : typeof value === 'string'
      ? Number(value)
      : Number.NaN;
  return Number.isFinite(numberValue) ? numberValue : undefined;
}

function getBooleanExtraParam(
  extraParams: Record<string, unknown> | undefined,
  key: string
): boolean | undefined {
  const value = extraParams?.[key];
  if (typeof value === 'boolean') return value;
  if (typeof value === 'string') {
    const normalized = value.trim().toLowerCase();
    if (['true', '1', 'yes', 'on'].includes(normalized)) return true;
    if (['false', '0', 'no', 'off'].includes(normalized)) return false;
  }
  return undefined;
}

function resolveApilioRequestModel(
  requestModel: string,
  extraParams: Record<string, unknown> | undefined
): string {
  const model = requestModel.trim();
  const imageVariant = getStringExtraParam(extraParams, 'apilio_image_variant');
  const videoVariant = getStringExtraParam(extraParams, 'apilio_video_variant');
  const textVariant = getStringExtraParam(extraParams, 'apilio_text_variant');

  if (model === 'gpt-image-2' && imageVariant === 'all') {
    return 'gpt-image-2-all';
  }
  if (
    model === 'nano-banana-pro' &&
    ['nano-banana-pro', 'nano-banana-pro-2k', 'gemini-3-pro-image-preview-2k'].includes(imageVariant)
  ) {
    return imageVariant;
  }
  if (model === 'viduq3' && ['viduq3', 'viduq3-pro'].includes(videoVariant)) {
    return videoVariant;
  }
  if (
    model === 'MiniMax-Hailuo-2.3' &&
    ['MiniMax-Hailuo-2.3', 'MiniMax-Hailuo-2.3-Fast'].includes(videoVariant)
  ) {
    return videoVariant;
  }
  if (
    model === 'doubao-seedance-2-0-260128' &&
    [
      'doubao-seedance-2-0-260128',
      'doubao-seedance-2-0-fast-260128',
      'doubao-seedance-2.0-mini',
    ].includes(videoVariant)
  ) {
    return videoVariant;
  }
  if (model === 'deepseek-v4' && ['deepseek-v4-pro', 'deepseek-v4-flash'].includes(textVariant)) {
    return textVariant;
  }
  if (
    model === 'gpt-5.6' &&
    ['gpt-5.6-sol', 'gpt-5.6-terra', 'gpt-5.6-luna'].includes(textVariant)
  ) {
    return textVariant;
  }

  return model;
}

function normalizeAgnesVideoFrameRate(value: unknown): number {
  const numberValue = Number(value);
  if (!Number.isFinite(numberValue)) {
    return 24;
  }
  return Math.min(60, Math.max(1, Math.round(numberValue)));
}

function normalizeAgnesVideoFrameCount(durationSeconds: unknown, frameRate: number): number {
  const duration = Number(durationSeconds);
  const safeDuration = Number.isFinite(duration) ? duration : 5;
  const rawFrames = Math.round(safeDuration * frameRate) + 1;
  const clamped = Math.min(441, Math.max(49, rawFrames));
  return Math.min(441, Math.max(49, Math.trunc((clamped - 1) / 8) * 8 + 1));
}

function normalizeAgnesVideoSeed(
  extraParams: Record<string, unknown> | undefined
): number | undefined {
  const seedMode = getStringExtraParam(extraParams, 'seed_mode') || 'random';
  const rawSeed = getStringExtraParam(extraParams, 'seed');
  if (seedMode === 'random') {
    return Math.floor(Math.random() * 2_147_483_648);
  }
  const seedValue = Number(rawSeed);
  if (!Number.isFinite(seedValue)) {
    return undefined;
  }
  return Math.min(2_147_483_647, Math.max(0, Math.round(seedValue)));
}

function normalizeAgnesOptionalText(value: string): string | undefined {
  const trimmed = value.trim();
  if (!trimmed || trimmed.toLowerCase() === 'none') {
    return undefined;
  }
  return trimmed;
}

function normalizeAgnesOptionalInteger(value: string): number | undefined {
  const normalizedText = normalizeAgnesOptionalText(value);
  if (!normalizedText) {
    return undefined;
  }
  const numberValue = Number(normalizedText);
  return Number.isFinite(numberValue) ? Math.round(numberValue) : undefined;
}

function resolveAgnesVideoDimensions(aspectRatio: string): { width: number; height: number } {
  const ratio = parseCustomAspectRatioParts(aspectRatio) ?? { width: 3, height: 2 };
  const maxPart = Math.max(ratio.width, ratio.height);
  const scale = Math.max(8, Math.floor(1024 / maxPart / 8) * 8);
  return {
    width: Math.max(8, ratio.width * scale),
    height: Math.max(8, ratio.height * scale),
  };
}

function buildAgnesVideoBody(
  model: string,
  payload: GenerateImagePayload,
  referenceImages: string[],
  durationSeconds?: number
): Record<string, unknown> {
  const extraParams = payload.extraParams;
  const agnesMode = getStringExtraParam(extraParams, 'agnes_video_mode')
    || getStringExtraParam(extraParams, 'video_generation_mode')
    || 'reference';
  const frameRate = normalizeAgnesVideoFrameRate(
    extraParams?.frame_rate ?? extraParams?.frameRate ?? 24
  );
  const { width, height } = resolveAgnesVideoDimensions(payload.aspectRatio || '3:2');
  const selectedImages = agnesMode === 'keyframes' ? referenceImages.slice(0, 2) : referenceImages;
  const negativePrompt = normalizeAgnesOptionalText(
    getStringExtraParam(extraParams, 'negative_prompt')
      || getStringExtraParam(extraParams, 'negativePrompt')
      || 'low quality, blurry, distorted, deformed, bad anatomy, extra limbs, extra fingers, watermark, text, logo'
  );
  const numInferenceSteps = normalizeAgnesOptionalInteger(
    getStringExtraParam(extraParams, 'num_inference_steps')
      || getStringExtraParam(extraParams, 'numInferenceSteps')
      || 'none'
  );
  const seed = normalizeAgnesVideoSeed(extraParams);

  return {
    model,
    prompt: payload.prompt,
    width,
    height,
    frame_rate: frameRate,
    num_frames: normalizeAgnesVideoFrameCount(durationSeconds ?? 5, frameRate),
    ...(typeof seed === 'number' ? { seed } : {}),
    ...(negativePrompt ? { negative_prompt: negativePrompt } : {}),
    ...(typeof numInferenceSteps === 'number' ? { num_inference_steps: numInferenceSteps } : {}),
    ...(selectedImages.length === 1 ? { image: selectedImages[0] } : {}),
    ...(selectedImages.length > 1 ? {
      extra_body: {
        image: selectedImages,
        ...(agnesMode === 'keyframes' ? { mode: 'keyframes' } : {}),
      },
    } : {}),
  };
}

function isToonFlowProvider(baseUrl: string): boolean {
  return /(^|\.)toonflow\.net\b/iu.test(baseUrl);
}

function buildToonFlowImageBody(model: string, payload: GenerateImagePayload): Record<string, unknown> {
  const referenceImages = payload.referenceImages?.filter((image) => image.trim()) ?? [];
  return {
    model,
    prompt: payload.prompt,
    ...(referenceImages.length > 0 ? { images: referenceImages } : {}),
    size: /wawazz/iu.test(getStringExtraParam(payload.extraParams, 'custom_provider_base_url'))
      ? normalizeWawazzImageSize(payload.size, payload.aspectRatio, model)
      : normalizeCustomImageSize(payload.size, payload.aspectRatio, model),
    metadata: {
      response_format: 'url',
      watermark: false,
    },
  };
}

function buildToonFlowVideoBody(model: string, payload: GenerateImagePayload): Record<string, unknown> {
  const durationSeconds = getNumberExtraParam(payload.extraParams, 'duration_seconds')
    ?? getNumberExtraParam(payload.extraParams, 'duration')
    ?? 5;
  const referenceImages = payload.referenceImages?.filter((image) => image.trim()) ?? [];
  const referenceVideos = payload.referenceVideos?.filter((video) => video.trim()) ?? [];
  const referenceAudios = payload.referenceAudios?.filter((audio) => audio.trim()) ?? [];
  const references = [
    ...referenceImages.map((url) => ({ type: 'image_url', image_url: url, url })),
    ...referenceVideos.map((url) => ({ type: 'video_url', video_url: url, url })),
    ...referenceAudios.map((url) => ({ type: 'audio_url', audio_url: url, url })),
  ];
  return {
    model,
    prompt: payload.prompt,
    resolution: payload.size,
    duration: durationSeconds,
    metadata: {
      ratio: payload.aspectRatio,
      generate_audio: referenceAudios.length > 0,
      references,
      watermark: false,
    },
  };
}

function isApimartProviderBaseUrl(baseUrl: string): boolean {
  return /^(?:https?:\/\/)?(?:api\.)?(?:apib\.ai|aishuch\.com|apimart\.ai)(?::\d+)?(?:\/|$)/iu.test(baseUrl);
}

function normalizeApimartRuntimeBaseUrl(baseUrl: string): string {
  return baseUrl.replace(/api\.apimart\.ai/iu, 'api.apib.ai');
}

function isApimartKeywordResolutionImageModel(model: string): boolean {
  const normalized = model.replace(/^mart\//iu, '').toLowerCase().replace(/-official$/iu, '');
  return [
    'gemini-3-pro-image-preview',
    'gemini-3.1-flash-image-preview',
    'gpt-image-2',
    'gpt-image-2.5',
    'gpt-image-2.5-flare',
    'gpt-image-2.5-sunburst',
    'gpt-image-2.6-flare',
    'gpt-image-2.6-sunburst',
    'gemini-2.5-flash-image',
    'jimeng-5.0',
    'seedream-5.0',
    'doubao-seedream-5.0-lite',
    'seedream-5-0-flash',
    'seedream-5.0-flash',
    'qwen-image-3.0',
    'qwen-image-3.0-pro',
  ].includes(normalized);
}

function normalizeApimartImageResolution(size: string): string {
  return size.trim() ? size.trim().toUpperCase() : '2K';
}

function normalizeApimartRuntimeTextModel(model: string): string {
  const normalized = model.replace(/^mart\//iu, '').toLowerCase();
  if (normalized === 'gemini-3-1-pro') {
    return 'gemini-3.1-pro-preview';
  }
  return model;
}

function resolveApimartRuntimeImageModel(
  model: string,
  extraParams?: Record<string, unknown>
): string {
  const normalized = model.replace(/^mart\//iu, '').trim().toLowerCase();
  const variant = getStringExtraParam(extraParams, 'mart_model_variant').toLowerCase();
  if (normalized === 'jimeng-5.0') return 'doubao-seedream-5.0-lite';
  if (normalized === 'gpt-image-2.5') {
    return variant === 'sunburst' ? 'gpt-image-2.5-sunburst' : 'gpt-image-2.5-flare';
  }
  if (normalized === 'gpt-image-2' && variant === 'official') return 'gpt-image-2-official';
  if (normalized === 'gemini-3-pro-image-preview' && variant === 'official') {
    return 'gemini-3-pro-image-preview-official';
  }
  if (normalized === 'gemini-3.1-flash-image-preview' && variant === 'official') {
    return 'gemini-3.1-flash-image-preview-official';
  }
  if (normalized === 'gemini-2.5-flash-image' && variant === 'official') {
    return 'gemini-2.5-flash-image-preview-official';
  }
  if (normalized === 'qwen-image-3.0' && variant === 'pro') return 'qwen-image-3.0-pro';
  return model.replace(/^mart\//iu, '').trim();
}

function buildCustomOpenAiBody(
  mediaType: string,
  model: string,
  payload: GenerateImagePayload,
  template: CustomProviderInterfaceTemplate
): Record<string, unknown> {
  if (mediaType === 'text') {
    const body: Record<string, unknown> = template === 'openai-responses'
      ? { model, input: payload.prompt }
      : { model, messages: [{ role: 'user', content: payload.prompt }] };
    for (const [key, value] of Object.entries(payload.extraParams ?? {})) {
      if (
        key.startsWith('custom_provider_')
        || key.startsWith('runninghub_')
        || key.startsWith('apilio_')
        || key === 'tokenmix_text_variant'
        || key === 'custom_extra_params_json'
        || key === 'video_generation_mode_label'
        || value == null
        || (typeof value === 'string' && value.trim() === '')
      ) {
        continue;
      }
      body[key] = value;
    }
    return body;
  }
  if (mediaType === 'audio') {
    const body: Record<string, unknown> = {
      model,
      input: payload.prompt,
      voice: getStringExtraParam(payload.extraParams, 'voice') || 'alloy',
    };
    for (const [key, value] of Object.entries(payload.extraParams ?? {})) {
      if (
        key.startsWith('custom_provider_')
        || key.startsWith('runninghub_')
        || key === 'custom_extra_params_json'
        || value == null
        || (typeof value === 'string' && value.trim() === '')
      ) {
        continue;
      }
      body[key] = value;
    }
    if (!body.voice) {
      body.voice = 'alloy';
    }
    return body;
  }
  if (mediaType === 'video') {
    const durationSeconds = getNumberExtraParam(payload.extraParams, 'duration_seconds')
      ?? getNumberExtraParam(payload.extraParams, 'duration');
    const generationMode = getStringExtraParam(payload.extraParams, 'video_generation_mode');
    const referenceImages = payload.referenceImages?.filter((image) => image.trim()) ?? [];
    const referenceVideos = payload.referenceVideos?.filter((video) => video.trim()) ?? [];
    const referenceAudios = payload.referenceAudios?.filter((audio) => audio.trim()) ?? [];
    const firstReferenceImage = referenceImages[0];
    const firstReferenceVideo = referenceVideos[0];
    const firstReferenceAudio = referenceAudios[0];
    if (isImageToVideoModel(model) && !firstReferenceImage) {
      throw new Error(`模型 ${model} 是图生视频模型，需要先上传图片或连接上游图片。`);
    }
    if (isApimartProviderBaseUrl(getStringExtraParam(payload.extraParams, 'custom_provider_base_url'))) {
      validateApimartVideoReferenceUrls(model, referenceImages, referenceVideos, referenceAudios);
      return buildApimartVideoBody(model, payload, referenceImages, referenceVideos, referenceAudios, durationSeconds);
    }
    if (isAgnesVideoModel(model)) {
      return buildAgnesVideoBody(model, payload, referenceImages, durationSeconds);
    }
    const inputMedia = buildGenericVideoMediaInput(referenceImages, referenceVideos, referenceAudios);
    const baseBody = {
      model,
      prompt: payload.prompt,
      aspect_ratio: payload.aspectRatio,
      ...(typeof durationSeconds === 'number' ? {
        duration: durationSeconds,
        duration_seconds: durationSeconds,
      } : {}),
      ...(generationMode ? { mode: generationMode, generation_mode: generationMode } : {}),
    };
    // 有些自定义供应商把 audio 当音频 URL，另一些（Magi 2 / Kling V3 / Vidu Q3 等）当布尔开关。
    // 调用方在 extraParams 里显式给了布尔 audio 时，绝不能用 URL 覆盖它，否则报「参数 audio 必须是布尔值」。
    const audioSwitch = getBooleanExtraParam(payload.extraParams, 'audio');
    const audioUrlAlias = audioSwitch === undefined && firstReferenceAudio
      ? { audio: firstReferenceAudio }
      : {};
    if (template === 'runapi-video-create') {
      return {
        ...baseBody,
        ratio: payload.aspectRatio,
        resolution: payload.size,
        reference_images: referenceImages,
        reference_videos: referenceVideos,
        reference_audios: referenceAudios,
        ...(firstReferenceImage ? { image: firstReferenceImage } : {}),
        ...(firstReferenceVideo ? { video: firstReferenceVideo, video_url: firstReferenceVideo } : {}),
        ...(firstReferenceAudio ? { ...audioUrlAlias, audio_url: firstReferenceAudio } : {}),
        ...(inputMedia ? {
          input: {
            prompt: payload.prompt,
            media: inputMedia,
          },
        } : {}),
      };
    }
    return {
      ...baseBody,
      size: payload.size,
      ...(firstReferenceImage ? {
        image: firstReferenceImage,
        image_url: firstReferenceImage,
        images: referenceImages,
        reference_images: referenceImages,
      } : {}),
      ...(firstReferenceVideo ? {
        video: firstReferenceVideo,
        video_url: firstReferenceVideo,
        videos: referenceVideos,
        reference_videos: referenceVideos,
      } : {}),
      ...(firstReferenceAudio ? {
        ...audioUrlAlias,
        audio_url: firstReferenceAudio,
        audios: referenceAudios,
        reference_audios: referenceAudios,
      } : {}),
      ...(inputMedia ? {
        input: {
          prompt: payload.prompt,
          media: inputMedia,
          ...(firstReferenceImage ? {
            image: firstReferenceImage,
            images: referenceImages,
          } : {}),
          ...(firstReferenceVideo ? {
            video: firstReferenceVideo,
            videos: referenceVideos,
          } : {}),
          ...(firstReferenceAudio ? {
            ...audioUrlAlias,
            audios: referenceAudios,
          } : {}),
        },
      } : {}),
    };
  }
  if (
    mediaType === 'image'
    && isApimartProviderBaseUrl(getStringExtraParam(payload.extraParams, 'custom_provider_base_url'))
    && isApimartKeywordResolutionImageModel(model)
  ) {
    const resolution = normalizeApimartImageResolution(payload.size);
    const referenceImages = payload.referenceImages?.filter((image) => image.trim()) ?? [];
    const ratio = payload.aspectRatio.trim().toLowerCase();
    const isAdaptiveRatio = !ratio || ratio === 'auto' || ratio === '自适应';
    const normalizedResolution = /^gpt-image-2(?:\.[56])?(?:-|$)/iu.test(model)
      ? resolution.toLowerCase()
      : resolution;
    const quality = getStringExtraParam(payload.extraParams, 'quality');
    return {
      model,
      prompt: payload.prompt,
      n: 1,
      resolution: normalizedResolution,
      ...(!isAdaptiveRatio ? { size: payload.aspectRatio } : {}),
      ...(quality ? { quality } : {}),
      ...(referenceImages.length > 0
        ? {
            image_urls: referenceImages,
          }
        : {}),
    };
  }
  if (mediaType === 'image' && isRunApiImageModel(payload.model)) {
    const referenceImages = payload.referenceImages?.filter((image) => image.trim()) ?? [];
    return {
      model,
      prompt: payload.prompt,
      n: 1,
      size: normalizeKeywordImageSize(payload.size),
      aspect_ratio: payload.aspectRatio,
      ratio: payload.aspectRatio,
      response_format: 'url',
      ...(referenceImages.length > 0
        ? {
            image: referenceImages[0],
            images: referenceImages,
            reference_images: referenceImages,
          }
        : {}),
    };
  }
  if (mediaType === 'image' && isTokenMixGeminiImageModel(payload.model)) {
    const referenceImages = payload.referenceImages?.filter((image) => image.trim()) ?? [];
    return {
      model,
      prompt: payload.prompt,
      n: 1,
      size: normalizeKeywordImageSize(payload.size),
      aspect_ratio: payload.aspectRatio,
      ratio: payload.aspectRatio,
      response_format: 'url',
      ...(referenceImages.length > 0
        ? {
            image: referenceImages[0],
            images: referenceImages,
            reference_images: referenceImages,
          }
        : {}),
    };
  }
  return {
    model,
    prompt: payload.prompt,
    n: 1,
    size: /wawazz/iu.test(getStringExtraParam(payload.extraParams, 'custom_provider_base_url'))
      ? normalizeWawazzImageSize(payload.size, payload.aspectRatio, model)
      : normalizeCustomImageSize(payload.size, payload.aspectRatio, model),
    response_format: 'b64_json',
    ...(isAgnesImageModel(model) && payload.referenceImages?.length ? {
      extra_body: {
        image: payload.referenceImages.filter((image) => image.trim()),
        response_format: 'url',
      },
      ...(model === 'agnes-image-2.0-flash' ? { tags: ['img2img'] } : {}),
    } : {}),
  };
}

function buildApimartVideoBody(
  model: string,
  payload: GenerateImagePayload,
  referenceImages: string[],
  referenceVideos: string[],
  referenceAudios: string[],
  durationSeconds?: number
): Record<string, unknown> {
  const firstImage = referenceImages[0];
  const firstVideo = referenceVideos[0];
  const firstAudio = referenceAudios[0];
  const generationMode = getStringExtraParam(payload.extraParams, 'video_generation_mode');
  const inputMedia = buildGenericVideoMediaInput(referenceImages, referenceVideos, referenceAudios);
  const output = {
    model,
    prompt: payload.prompt,
    aspect_ratio: payload.aspectRatio,
    resolution: payload.size,
    size: payload.aspectRatio === 'auto' ? 'adaptive' : payload.aspectRatio,
    ...(typeof durationSeconds === 'number' ? { duration: durationSeconds } : {}),
    ...(generationMode ? { mode: generationMode, generation_mode: generationMode } : {}),
    ...(firstImage ? {
      image: firstImage,
      image_url: firstImage,
      images: referenceImages,
      reference_images: referenceImages,
    } : {}),
    ...(firstVideo ? {
      video: firstVideo,
      video_url: firstVideo,
      videos: referenceVideos,
      reference_videos: referenceVideos,
    } : {}),
    ...(firstAudio ? {
      // 注意：这里不能写 audio: firstAudio。视频模型的 audio 是布尔开关（是否生成音轨），
      // 传 URL 会被服务端拒绝：参数 audio 必须是布尔值。
      audio_url: firstAudio,
      audios: referenceAudios,
      reference_audios: referenceAudios,
    } : {}),
    ...(inputMedia ? {
      input: {
        prompt: payload.prompt,
        media: inputMedia,
        ...(firstImage ? { image: firstImage, images: referenceImages } : {}),
        ...(firstVideo ? { video: firstVideo, videos: referenceVideos } : {}),
        ...(firstAudio ? { audio_url: firstAudio, audios: referenceAudios } : {}),
      },
    } : {}),
  } as Record<string, unknown>;

  for (const [key, value] of Object.entries(payload.extraParams ?? {})) {
    if (
      key.startsWith('custom_provider_')
      || key.startsWith('runninghub_')
      || key === 'custom_extra_params_json'
      || value == null
      || (typeof value === 'string' && value.trim() === '')
    ) {
      continue;
    }
    if (key === 'duration_seconds') {
      output.duration = value;
      output.duration_seconds = value;
      continue;
    }
    if (key === 'video_generation_mode') {
      output.mode = value;
      output.generation_mode = value;
      continue;
    }
    // audio 在视频模型里是布尔开关（是否生成音轨）。历史上调用方会把音频 URL 塞进 audio，
    // 覆盖默认的 true，触发「参数 audio 必须是布尔值」。这里兜底：字符串型 audio 一律当作音频参考。
    if (key === 'audio' && typeof value === 'string') {
      const url = value.trim();
      if (!url) continue;
      if (!output.audio_url) output.audio_url = url;
      if (!Array.isArray(output.audios)) output.audios = referenceAudios.length ? referenceAudios : [url];
      continue;
    }
    output[key] = value;
  }

  const normalizedModel = model.toLowerCase();
  const isApimartSeedance = normalizedModel.startsWith('doubao-seedance-2.0')
    || normalizedModel.startsWith('doubao-seedance-2-0')
    || normalizedModel.startsWith('seedance-2.0')
    || normalizedModel.startsWith('seedance-2-0');
  const secondImage = referenceImages[1];
  if (normalizedModel.startsWith('minimax-hailuo')) {
    if (firstImage) output.first_frame_image = firstImage;
    if (secondImage) output.last_frame_image = secondImage;
  }
  if (normalizedModel.startsWith('happyhorse-1.0') && output.happyhorse_mode === 'image' && firstImage) {
    output.first_frame_image = firstImage;
  }
  if (
    normalizedModel.startsWith('wan2.7')
    || isApimartSeedance
    || normalizedModel.startsWith('viduq3')
  ) {
    if (referenceImages.length) output.image_urls = referenceImages;
    if (referenceVideos.length) output.video_urls = referenceVideos;
  }
  if (normalizedModel.startsWith('wan2.7') && firstAudio) {
    output.audio_url = firstAudio;
  }
  if (isApimartSeedance) {
    delete output.image;
    delete output.image_url;
    delete output.imageUrl;
    delete output.images;
    delete output.imageUrls;
    delete output.reference_images;
    delete output.referenceImages;
    delete output.media;
    delete output.input;
    delete output.content;
    delete output.video;
    delete output.video_url;
    delete output.videoUrl;
    delete output.videos;
    delete output.videoUrls;
    delete output.reference_videos;
    delete output.referenceVideos;
    delete output.audio_url;
    delete output.audioUrl;
    delete output.reference_audio;
    delete output.referenceAudio;
    delete output.reference_voice;
    delete output.referenceVoice;
    delete output.voice_url;
    delete output.voiceUrl;
    delete output.audio;
    delete output.audios;
    delete output.audioUrls;
    delete output.reference_audios;
    delete output.referenceAudios;
    if (referenceImages.length) output.image_urls = referenceImages.slice(0, 9);
    else delete output.image_urls;
    if (referenceVideos.length) output.video_urls = referenceVideos.slice(0, 3);
    else delete output.video_urls;
    if (referenceAudios.length) output.audio_urls = referenceAudios.slice(0, 3);
    else delete output.audio_urls;
    if (output.size === 'auto') output.size = 'adaptive';
    output.generate_audio = getBooleanExtraParam(payload.extraParams, 'generate_audio')
      ?? getBooleanExtraParam(payload.extraParams, 'audio')
      ?? true;
  }
  if (normalizedModel === 'grok-imagine-1.5-video-apimart') {
    delete output.resolution;
    delete output.aspect_ratio;
  }
  // Magi 2 走严格白名单重建（官方文档 Unsupported features）：
  // mode、generation_mode、negative_prompt、watermark:true、camera_control、multi_shot、
  // audio_setting、单数 video_url、非 1080p 的 resolution 一律 400。
  // 音频参考字段是 audio_urls（复数）；audio 只是 generate_audio 的别名，两者必须一致，
  // 所以只发 generate_audio，不发 audio。
  if (normalizedModel.startsWith('magi-2') || normalizedModel.startsWith('magi2')) {
    const duration = Number(output.duration ?? payload.extraParams?.duration_seconds ?? 5);
    const generateAudio = getBooleanExtraParam(payload.extraParams, 'generate_audio')
      ?? getBooleanExtraParam(payload.extraParams, 'audio')
      ?? true;
    const enhancePrompt = getBooleanExtraParam(payload.extraParams, 'enhance_prompt');
    const mode = String((payload.extraParams?.video_generation_mode as string) ?? '').toLowerCase();
    const referenceOnly = mode === 'universal_reference' || mode === 'reference' || mode === 'image_reference';
    const rebuilt: Record<string, unknown> = {
      model: 'magi-2',
      prompt: payload.prompt,
      duration: Number.isFinite(duration) ? Math.min(30, Math.max(4, Math.round(duration))) : 5,
      aspect_ratio: payload.aspectRatio?.trim() || '16:9',
      resolution: '1080p',
      generate_audio: generateAudio,
    };
    if (referenceOnly) {
      if (referenceImages.length) rebuilt.image_urls = referenceImages;
      rebuilt.omni_reference_task_type = 'reference';
    } else if (referenceImages.length) {
      rebuilt.image_urls = referenceImages;
    }
    if (referenceVideos.length) rebuilt.video_urls = referenceVideos;
    if (referenceAudios.length) rebuilt.audio_urls = referenceAudios;
    if (enhancePrompt !== undefined) rebuilt.enhance_prompt = enhancePrompt;
    if (typeof payload.extraParams?.seed === 'number') {
      const seed = Number(payload.extraParams.seed);
      if (seed >= 0) rebuilt.seed = Math.round(seed);
    }
    for (const key of Object.keys(output)) delete output[key];
    Object.assign(output, rebuilt);
  }
  if (normalizedModel.startsWith('kling-')) {
    output.mode = output.resolution;
    delete output.resolution;
  }
  if (normalizedModel.startsWith('kling-v3') || normalizedModel.startsWith('viduq3')) {
    const audioEnabled = getBooleanExtraParam(payload.extraParams, 'audio')
      ?? (typeof output.audio === 'boolean' ? output.audio : normalizedModel.startsWith('viduq3'));
    output.audio = audioEnabled;
    delete output.audio_url;
    delete output.reference_audio;
    delete output.reference_voice;
    delete output.voice_url;
    delete output.audios;
    delete output.reference_audios;
    if (output.input && typeof output.input === 'object') {
      const input = output.input as Record<string, unknown>;
      input.audio = audioEnabled;
      delete input.audio_url;
      delete input.reference_audio;
      delete input.reference_voice;
      delete input.voice_url;
      delete input.audios;
      delete input.reference_audios;
    }
  }
  delete output.duration_seconds;
  delete output.happyhorse_mode;
  delete output.wan27_mode;
  delete output.vidu_q3_generation_mode;
  return output;
}

function validateApimartVideoReferenceUrls(
  model: string,
  referenceImages: string[],
  referenceVideos: string[],
  referenceAudios: string[]
): void {
  const normalizedModel = model.toLowerCase();
  const needsRemoteAssetUrls = normalizedModel.startsWith('doubao-seedance-2.0')
    || normalizedModel.startsWith('doubao-seedance-2-0')
    || normalizedModel.startsWith('seedance-2.0')
    || normalizedModel.startsWith('seedance-2-0')
    || normalizedModel.startsWith('wan2.7')
    || normalizedModel.startsWith('viduq3');
  if (!needsRemoteAssetUrls) return;

  const isSupported = (value: string) => {
    const trimmed = value.trim();
    return trimmed.startsWith('http://')
      || (
        trimmed.startsWith('https://')
        && !trimmed.startsWith('https://asset.localhost')
        && !trimmed.includes('localhost')
        && !trimmed.includes('127.0.0.1')
      )
      || trimmed.startsWith('asset://');
  };

  const badImageIndex = referenceImages.findIndex((value) => value.trim() && !isSupported(value));
  if (badImageIndex >= 0) {
    throw new Error(`APIMart ${model} 不接受本地图片或 base64 作为参考图。第 ${badImageIndex + 1} 张参考图需要是公网 http/https 图片地址，或 APIMart 后台上传得到的 asset:// 私有素材地址。`);
  }

  const badVideoIndex = referenceVideos.findIndex((value) => value.trim() && !isSupported(value));
  if (badVideoIndex >= 0) {
    throw new Error(`APIMart ${model} 不接受本地视频或 base64 作为参考视频。第 ${badVideoIndex + 1} 个参考视频需要是公网 http/https 视频地址，或 APIMart 后台上传得到的 asset:// 私有素材地址。`);
  }

  const badAudioIndex = referenceAudios.findIndex((value) => value.trim() && !isSupported(value));
  if (badAudioIndex >= 0) {
    throw new Error(`APIMart ${model} 不接受本地音频或 base64 作为参考音频。第 ${badAudioIndex + 1} 个参考音频需要是公网 http/https 音频地址，或 APIMart 后台上传得到的 asset:// 私有素材地址。桌面版会自动上传本地音频，请用 EXE 测试生成。`);
  }
}

async function imageSourceToBlob(source: string): Promise<Blob> {
  const response = await fetch(resolveImageDisplayUrl(source));
  if (!response.ok) {
    throw new Error(`读取参考图失败：${response.status} ${response.statusText}`);
  }
  return await response.blob();
}

async function blobToBase64(blob: Blob): Promise<string> {
  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
  return dataUrl.split(',', 2)[1] ?? '';
}

async function buildApilioGeminiImageBody(payload: GenerateImagePayload): Promise<Record<string, unknown>> {
  const references = payload.referenceImages?.filter((image) => image.trim()).slice(0, 9) ?? [];
  const imageParts = await Promise.all(references.map(async (source) => {
    const blob = await imageSourceToBlob(source);
    return {
      inlineData: {
        data: await blobToBase64(blob),
        mimeType: blob.type || 'image/png',
      },
    };
  }));
  return {
    contents: [{
      role: 'user',
      parts: [...imageParts, { text: payload.prompt }],
    }],
    generationConfig: {
      imageConfig: {
        aspectRatio: payload.aspectRatio || '1:1',
        imageSize: payload.size || '2K',
      },
      responseModalities: ['IMAGE'],
    },
  };
}

function isApilioSeedanceVideoModel(model: string): boolean {
  return /^doubao-seedance-2(?:-0|\.)/iu.test(model.trim());
}

function getApilioVideoReferenceLimits(model: string): {
  maxImages: number;
  maxVideos: number;
  maxAudios: number;
} {
  const normalized = model.trim().toLowerCase();
  if (isApilioSeedanceVideoModel(model)) {
    return { maxImages: 9, maxVideos: 3, maxAudios: 3 };
  }
  if (normalized.startsWith('viduq3')) {
    return { maxImages: 7, maxVideos: 0, maxAudios: 0 };
  }
  if (normalized.startsWith('kling-video-v3')) {
    return { maxImages: 2, maxVideos: 0, maxAudios: 0 };
  }
  if (normalized.startsWith('minimax-hailuo-2.3')) {
    return { maxImages: 1, maxVideos: 0, maxAudios: 0 };
  }
  if (normalized.startsWith('grok-video-3')) {
    return { maxImages: 1, maxVideos: 0, maxAudios: 0 };
  }
  return { maxImages: 1, maxVideos: 0, maxAudios: 0 };
}

function buildApilioVideoBody(model: string, payload: GenerateImagePayload): Record<string, unknown> {
  const requestedDuration = getNumberExtraParam(payload.extraParams, 'duration_seconds')
    ?? getNumberExtraParam(payload.extraParams, 'duration')
    ?? 6;
  const isSeedance = isApilioSeedanceVideoModel(model);
  const duration = isSeedance
    ? Math.min(15, Math.max(5, Math.round(requestedDuration)))
    : requestedDuration === 10 ? 10 : 6;
  const limits = getApilioVideoReferenceLimits(model);
  const images = payload.referenceImages?.filter((image) => image.trim()).slice(0, limits.maxImages) ?? [];
  const videos = payload.referenceVideos?.filter((video) => video.trim()).slice(0, limits.maxVideos) ?? [];
  const audios = payload.referenceAudios?.filter((audio) => audio.trim()).slice(0, limits.maxAudios) ?? [];
  const ratio = isSeedance
    ? ['21:9', '16:9', '4:3', '1:1', '3:4', '9:16', '9:21', 'adaptive'].includes(payload.aspectRatio)
      ? payload.aspectRatio
      : 'adaptive'
    : ['2:3', '3:2', '1:1', '16:9', '9:16'].includes(payload.aspectRatio)
      ? payload.aspectRatio
      : '16:9';
  const resolution = isSeedance
    ? ['480p', '720p', '1080p'].includes(payload.size.toLowerCase())
      ? payload.size.toLowerCase()
      : '720p'
    : ['720P', '1080P'].includes(payload.size.toUpperCase())
      ? payload.size.toUpperCase()
      : '720P';
  const body: Record<string, unknown> = {
    model,
    prompt: payload.prompt,
    ratio,
    resolution,
    duration,
    ...(images.length > 0 ? { images } : {}),
  };
  if (isSeedance) {
    if (videos.length > 0) body.videos = videos;
    if (audios.length > 0) body.audios = audios;
    body.generate_audio = getBooleanExtraParam(payload.extraParams, 'generate_audio')
      ?? getBooleanExtraParam(payload.extraParams, 'audio')
      ?? true;
    body.watermark = getBooleanExtraParam(payload.extraParams, 'watermark') ?? false;
    const seed = getNumberExtraParam(payload.extraParams, 'seed');
    if (seed !== undefined && seed >= 0) {
      body.seed = Math.round(seed);
    }
    if (getBooleanExtraParam(payload.extraParams, 'enable_web_search')) {
      body.tools = ['web_search'];
    }
  }
  return body;
}

function buildApilioOpenAiImageBody(model: string, payload: GenerateImagePayload): Record<string, unknown> {
  return {
    model,
    prompt: payload.prompt,
    size: payload.size || '2K',
    aspect_ratio: payload.aspectRatio || '1:1',
    ratio: payload.aspectRatio || '1:1',
    response_format: 'url',
  };
}

function buildApilioSeedreamImageBody(model: string, payload: GenerateImagePayload): Record<string, unknown> {
  const images = payload.referenceImages?.filter((image) => image.trim()).slice(0, 9) ?? [];
  return {
    model,
    prompt: payload.prompt,
    size: payload.size || '2K',
    aspect_ratio: payload.aspectRatio || '1:1',
    ratio: payload.aspectRatio || '1:1',
    response_format: 'url',
    output_format: getStringExtraParam(payload.extraParams, 'output_format') || 'png',
    ...(images.length > 0 ? { image: images } : {}),
  };
}

async function buildApilioOpenAiImageEditFormData(
  model: string,
  payload: GenerateImagePayload
): Promise<FormData> {
  const referenceImage = payload.referenceImages?.find((image) => image.trim());
  if (!referenceImage) {
    throw new Error('GPT Image 2 编辑需要连接上游图片或上传参考图片。');
  }

  const formData = new FormData();
  formData.append('model', model);
  formData.append('prompt', payload.prompt);
  formData.append('size', payload.size || '2K');
  formData.append('aspect_ratio', payload.aspectRatio || '1:1');
  formData.append('ratio', payload.aspectRatio || '1:1');
  formData.append('response_format', 'url');
  formData.append('image', await imageSourceToBlob(referenceImage), 'reference.png');
  return formData;
}

async function buildCustomOpenAiImageEditFormData(
  model: string,
  payload: GenerateImagePayload
): Promise<FormData> {
  const referenceImages = payload.referenceImages?.filter((image) => image.trim()) ?? [];
  const firstReferenceImage = referenceImages[0];
  if (!firstReferenceImage) {
    throw new Error('图生图需要连接上游图片或上传参考图片。');
  }

  const formData = new FormData();
  formData.append('model', model);
  formData.append('prompt', payload.prompt);
  formData.append('n', '1');
  const isWawazz = /wawazz/iu.test(getStringExtraParam(payload.extraParams, 'custom_provider_base_url'));
  const formSize = isRunApiImageModel(payload.model) || isTokenMixGeminiImageModel(payload.model)
    ? normalizeKeywordImageSize(payload.size)
    : isWawazz
      ? normalizeWawazzImageSize(payload.size, payload.aspectRatio, model)
      : normalizeCustomImageSize(payload.size, payload.aspectRatio, model);
  formData.append('size', formSize);
  if (isRunApiImageModel(payload.model) || isTokenMixGeminiImageModel(payload.model)) {
    formData.append('aspect_ratio', payload.aspectRatio || '1:1');
    formData.append('ratio', payload.aspectRatio || '1:1');
  }
  formData.append('response_format', 'b64_json');
  formData.append('image', await imageSourceToBlob(firstReferenceImage), 'reference.png');
  return formData;
}

function isImageToVideoModel(model: string): boolean {
  const normalized = model.toLowerCase();
  return /(^|[-_/])i2v($|[-_/])|image[-_/]?to[-_/]?video|img2video/u.test(normalized);
}

function isTokenMixVideoProvider(baseUrl: string, mediaType: string): boolean {
  return mediaType === 'video' && /(^|\/\/)api\.tokenmix\.ai\b/iu.test(baseUrl);
}

function buildTokenMixVideoBody(
  model: string,
  payload: GenerateImagePayload
): Record<string, unknown> {
  const extraParams = payload.extraParams;
  const referenceImages = payload.referenceImages?.filter((image) => image.trim()) ?? [];
  const referenceVideos = payload.referenceVideos?.filter((video) => video.trim()) ?? [];
  const referenceAudios = payload.referenceAudios?.filter((audio) => audio.trim()) ?? [];
  const duration = getNumberExtraParam(extraParams, 'duration_seconds')
    ?? getNumberExtraParam(extraParams, 'duration');
  const generationMode = getStringExtraParam(extraParams, 'video_generation_mode');
  const aspectRatio = payload.aspectRatio.trim();
  const body: Record<string, unknown> = {
    model,
    prompt: payload.prompt,
    resolution: payload.size,
    ...(aspectRatio && aspectRatio !== 'auto' ? { aspect_ratio: aspectRatio } : {}),
    ...(typeof duration === 'number' ? { duration } : {}),
  };

  if (referenceImages.length > 0) {
    body.image_url = referenceImages[0];
    if (referenceImages.length > 1) {
      body.images = referenceImages;
    }
    if (generationMode === 'first_last_frame' && referenceImages[1]) {
      body.last_image_url = referenceImages[1];
    }
  }
  if (referenceVideos.length > 0) {
    body.videos = referenceVideos;
  }
  if (referenceAudios.length > 0) {
    body.audios = referenceAudios;
  }

  const seed = getNumberExtraParam(extraParams, 'seed');
  if (typeof seed === 'number') {
    body.seed = Math.round(seed);
  }
  const negativePrompt = getStringExtraParam(extraParams, 'negative_prompt');
  if (negativePrompt) {
    body.negative_prompt = negativePrompt;
  }
  return body;
}

function buildGenericVideoMedia(imageUrl: string): Record<string, unknown> {
  const trimmed = imageUrl.trim();
  const dataUrlMatch = /^data:([^;,]+)?(?:;base64)?,(.*)$/iu.exec(trimmed);
  if (dataUrlMatch) {
    return {
      bytes: dataUrlMatch[2] || '',
    };
  }
  return {
    bytes: trimmed,
  };
}

function buildGenericVideoMediaItems(
  referenceImages: string[],
  referenceVideos: string[],
  referenceAudios: string[]
): Array<Record<string, unknown>> {
  return [
    ...referenceImages.map((url) => ({ type: 'image', url, ...buildGenericVideoMedia(url) })),
    ...referenceVideos.map((url) => ({ type: 'video', url })),
    ...referenceAudios.map((url) => ({ type: 'audio', url })),
  ];
}

function buildGenericVideoMediaInput(
  referenceImages: string[],
  referenceVideos: string[],
  referenceAudios: string[]
): Record<string, unknown> | Array<Record<string, unknown>> | null {
  const items = buildGenericVideoMediaItems(referenceImages, referenceVideos, referenceAudios);
  if (items.length === 0) {
    return null;
  }
  if (items.length === 1 && referenceVideos.length === 0 && referenceAudios.length === 0 && referenceImages[0]) {
    return buildGenericVideoMedia(referenceImages[0]);
  }
  return items;
}

function normalizeCustomProviderInterfaceTemplate(
  mediaType: string,
  value: string
): CustomProviderInterfaceTemplate {
  switch (value) {
    case 'openai-chat':
    case 'openai-responses':
    case 'openai-image':
    case 'openai-audio-speech':
    case 'openai-video-videos':
    case 'openai-video-generations':
    case 'tokenmix-video-generations':
    case 'openai-tasks':
    case 'runapi-video-create':
    case 'apilio-openai-image':
    case 'apilio-seedream-image':
    case 'apilio-gemini-image':
    case 'apilio-video-generations':
    case 'apilio-suno-music':
    case 'apilio-suno-lyrics':
    case 'custom':
      return value;
    default:
      if (mediaType === 'text') return 'openai-chat';
      if (mediaType === 'audio') return 'openai-audio-speech';
      if (mediaType === 'video') return 'openai-video-videos';
      return 'openai-image';
  }
}

function getDefaultEndpointPath(mediaType: string, template: CustomProviderInterfaceTemplate): string {
  switch (template) {
    case 'openai-chat':
      return '/chat/completions';
    case 'openai-responses':
      return '/responses';
    case 'openai-image':
      return '/images/generations';
    case 'openai-audio-speech':
      return '/audio/speech';
    case 'runapi-video-create':
      return '/video/create';
    case 'openai-video-videos':
      return '/videos';
    case 'openai-video-generations':
      return '/video/generations';
    case 'tokenmix-video-generations':
      return '/videos/generations';
    case 'openai-tasks':
      return '/tasks';
    case 'apilio-gemini-image':
      return '/v1beta/models/gemini-3-pro-image-preview:generateContent';
    case 'apilio-seedream-image':
      return '/v1/images/generations';
    case 'apilio-video-generations':
      return '/v2/videos/generations';
    case 'apilio-suno-music':
      return '/suno/submit/music';
    case 'apilio-suno-lyrics':
      return '/suno/submit/lyrics';
    case 'custom':
    default:
      if (mediaType === 'text') return '/chat/completions';
      if (mediaType === 'audio') return '/audio/speech';
      if (mediaType === 'video') return '/videos';
      return '/images/generations';
  }
}

function buildGrsaiDrawBody(model: string, payload: GenerateImagePayload): Record<string, unknown> {
  return {
    model,
    prompt: payload.prompt,
    aspectRatio: payload.aspectRatio || 'auto',
    imageSize: payload.size || '1K',
    urls: payload.referenceImages ?? [],
    webHook: '-1',
    shutProgress: true,
  };
}

function findFirstStringUrl(value: unknown): string | null {
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (/^(https?:|data:|blob:)/u.test(trimmed)) {
      return trimmed;
    }
    const markdownImage = /!\[[^\]]*\]\((https?:\/\/[^)\s]+)\)/u.exec(trimmed);
    if (markdownImage?.[1]) {
      return markdownImage[1].trim();
    }
    const plainUrl = /(https?:\/\/[^\s"'<>\\)]+|data:image\/[a-z0-9.+-]+;base64,[a-z0-9+/=]+)/iu.exec(trimmed);
    if (plainUrl?.[1]) {
      return plainUrl[1].trim();
    }
    if ((trimmed.startsWith('{') && trimmed.endsWith('}')) || (trimmed.startsWith('[') && trimmed.endsWith(']'))) {
      try {
        return findFirstStringUrl(JSON.parse(trimmed) as unknown);
      } catch {
        return null;
      }
    }
    return null;
  }
  if (!value || typeof value !== 'object') {
    return null;
  }
  if (Array.isArray(value)) {
    for (const item of value) {
      const found = findFirstStringUrl(item);
      if (found) return found;
    }
    return null;
  }

  const record = value as Record<string, unknown>;
  for (const key of [
    'url',
    'urls',
    'image',
    'images',
    'image_url',
    'imageUrl',
    'image_urls',
    'imageUrls',
    'img_url',
    'imgUrl',
    'img_urls',
    'imgUrls',
    'media_url',
    'mediaUrl',
    'download_url',
    'downloadUrl',
    'origin_url',
    'originUrl',
    'video_url',
    'audio_url',
    'output_url',
    'file_url',
  ]) {
    const found = findFirstStringUrl(record[key]);
    if (found) return found;
  }
  for (const key of ['data', 'output', 'result', 'results', 'response', 'payload']) {
    const found = findFirstStringUrl(record[key]);
    if (found) return found;
  }
  for (const item of Object.values(record)) {
    const found = findFirstStringUrl(item);
    if (found) return found;
  }
  return null;
}

function findFirstText(value: unknown): string {
  if (!value || typeof value !== 'object') {
    return '';
  }
  if (Array.isArray(value)) {
    for (const item of value) {
      const found = findFirstText(item);
      if (found) return found;
    }
    return '';
  }

  const record = value as Record<string, unknown>;
  for (const key of ['text', 'lyrics', 'content', 'message']) {
    const direct = record[key];
    if (typeof direct === 'string' && direct.trim()) {
      return direct.trim();
    }
  }
  for (const key of ['output', 'result', 'data']) {
    const nested = findFirstText(record[key]);
    if (nested) return nested;
  }
  return '';
}

function findTaskId(value: unknown): string | null {
  if (!value || typeof value !== 'object') {
    return null;
  }
  if (Array.isArray(value)) {
    for (const item of value) {
      const found = findTaskId(item);
      if (found) return found;
    }
    return null;
  }

  const record = value as Record<string, unknown>;
  for (const key of ['id', 'task_id', 'taskId', 'job_id', 'jobId']) {
    const id = record[key];
    if (typeof id === 'string' && id.trim()) {
      return id.trim();
    }
  }
  for (const key of ['data', 'output', 'result', 'task', 'job']) {
    const found = findTaskId(record[key]);
    if (found) return found;
  }
  return null;
}

function findTaskStatus(value: unknown): string {
  if (!value || typeof value !== 'object') {
    return '';
  }
  const record = Array.isArray(value) ? value[0] as unknown : value;
  if (!record || typeof record !== 'object') {
    return '';
  }
  const object = record as Record<string, unknown>;
  for (const key of ['status', 'state']) {
    const status = object[key];
    if (typeof status === 'string' && status.trim()) {
      return status.trim().toLowerCase();
    }
  }
  for (const key of ['data', 'output', 'result', 'task', 'job']) {
    const nested = findTaskStatus(object[key]);
    if (nested) return nested;
  }
  return '';
}

function findGeminiImageData(value: unknown): string | null {
  if (!value || typeof value !== 'object') {
    return null;
  }
  if (Array.isArray(value)) {
    for (const item of value) {
      const found = findGeminiImageData(item);
      if (found) return found;
    }
    return null;
  }
  const record = value as Record<string, unknown>;
  const inlineData = record.inlineData;
  if (inlineData && typeof inlineData === 'object') {
    const data = (inlineData as Record<string, unknown>).data;
    const mimeType = (inlineData as Record<string, unknown>).mimeType;
    if (typeof data === 'string' && data.trim()) {
      return `data:${typeof mimeType === 'string' && mimeType.trim() ? mimeType : 'image/png'};base64,${data.trim()}`;
    }
  }
  for (const key of ['candidates', 'content', 'parts', 'data', 'result', 'output']) {
    const found = findGeminiImageData(record[key]);
    if (found) return found;
  }
  return null;
}

function tryParseJsonObject(value: string): Record<string, unknown> | null {
  try {
    const parsed = JSON.parse(value) as unknown;
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? parsed as Record<string, unknown>
      : null;
  } catch {
    return null;
  }
}

function extractProviderErrorMessage(rawErrorText: string): string {
  const trimmed = rawErrorText.trim();
  if (!trimmed) {
    return '';
  }

  if (/^<!doctype\s+html\b|^<html[\s>]/iu.test(trimmed)) {
    return '供应商返回了网页 HTML，不是 JSON。请检查 Base URL 是否填写为接口地址（例如以 /v1 结尾），不要填写官网页面地址。';
  }

  const parsed = tryParseJsonObject(trimmed);
  if (!parsed) {
    return trimmed;
  }

  const message = parsed.message;
  if (typeof message === 'string' && message.trim()) {
    const nested = tryParseJsonObject(message.trim());
    const nestedError = nested?.error;
    if (nestedError && typeof nestedError === 'object') {
      const nestedMessage = (nestedError as Record<string, unknown>).message;
      if (typeof nestedMessage === 'string' && nestedMessage.trim()) {
        return nestedMessage.trim();
      }
    }
    return message.trim();
  }

  const error = parsed.error;
  if (typeof error === 'string' && error.trim()) {
    return error.trim();
  }
  if (error && typeof error === 'object') {
    const errorMessage = (error as Record<string, unknown>).message;
    if (typeof errorMessage === 'string' && errorMessage.trim()) {
      return errorMessage.trim();
    }
  }

  return JSON.stringify(parsed);
}

async function readResponseAsJson<T>(
  response: Response,
  input: { model: string; mediaType: string; endpoint: string }
): Promise<T> {
  const contentType = (response.headers.get('content-type') ?? '').toLowerCase();
  const rawText = await response.text().catch(() => '');
  const trimmed = rawText.trim();
  if (/^<!doctype\s+html\b|^<html[\s>]/iu.test(trimmed)) {
    throw new Error(
      [
        `供应商返回了网页 HTML，不是 JSON（模型：${input.model}）。`,
        '请检查自定义供应商 Base URL 是否填写为 API 接口地址，而不是官网/文档页面。',
        `当前请求地址：${input.endpoint}`,
      ].join('\n')
    );
  }
  if (!contentType.includes('application/json') && trimmed.startsWith('<')) {
    throw new Error(
      [
        `供应商返回的内容不是 JSON（模型：${input.model}）。`,
        '请检查 Base URL 和模型接口路径是否正确。',
        `当前请求地址：${input.endpoint}`,
      ].join('\n')
    );
  }
  try {
    return JSON.parse(rawText) as T;
  } catch (error) {
    throw new Error(
      [
        `供应商返回内容无法解析为 JSON（模型：${input.model}）。`,
        error instanceof Error ? error.message : String(error),
        `当前请求地址：${input.endpoint}`,
      ].join('\n')
    );
  }
}

function buildProviderRequestFailureMessage(input: {
  model: string;
  status: number;
  statusText: string;
  rawErrorText: string;
}): string {
  const providerMessage = extractProviderErrorMessage(input.rawErrorText) || input.statusText;
  const isRunApiNoChannel =
    input.status === 503
    && /无可用渠道|distributor|fail_to_fetch_task/u.test(providerMessage);

  if (isRunApiNoChannel) {
    return [
      `RUN 当前没有可用渠道生成 ${input.model}。`,
      '这通常是供应商该模型临时不可用或账户所在分组没有开通此模型，不是画布前端错误。',
      '建议先切换 RUN 的 Seedance 2.0 或 Veo3.1 再生成；也可以稍后重试或联系 RUN 开通/恢复 Grok-Video-3 渠道。',
    ].join('\n');
  }

  return `供应商请求失败：${input.model} -> ${input.status} ${providerMessage}`;
}

const GRS_AI_CREDIT_ERROR_MESSAGE = 'Grsai 积分不足，请先充值或切换其他供应商/模型。';

function isInsufficientCreditsText(text: string): boolean {
  return /insufficient\s+credits|insufficient\s+balance|not\s+enough\s+(credits|balance)|余额不足|积分不足|点数不足|额度不足|可用余额不足|账户余额不足/iu.test(text);
}

function findGrsaiErrorMessage(value: unknown, depth = 0): string | null {
  if (depth > 8 || value == null) {
    return null;
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) {
      return null;
    }
    if (isInsufficientCreditsText(trimmed)) {
      return GRS_AI_CREDIT_ERROR_MESSAGE;
    }
    if ((trimmed.startsWith('{') && trimmed.endsWith('}')) || (trimmed.startsWith('[') && trimmed.endsWith(']'))) {
      try {
        return findGrsaiErrorMessage(JSON.parse(trimmed) as unknown, depth + 1);
      } catch {
        return null;
      }
    }
    return null;
  }
  if (Array.isArray(value)) {
    for (const item of value) {
      const found = findGrsaiErrorMessage(item, depth + 1);
      if (found) return found;
    }
    return null;
  }
  if (typeof value !== 'object') {
    return null;
  }

  const record = value as Record<string, unknown>;
  const messageKeys = ['msg', 'message', 'error', 'detail', 'reason', 'failure_reason', 'error_message'];
  const directMessages: string[] = [];
  for (const key of messageKeys) {
    const item = record[key];
    if (typeof item === 'string' && item.trim()) {
      directMessages.push(item.trim());
      if (isInsufficientCreditsText(item)) {
        return GRS_AI_CREDIT_ERROR_MESSAGE;
      }
      const nested = findGrsaiErrorMessage(item, depth + 1);
      if (nested) return nested;
    } else if (item && typeof item === 'object') {
      const nested = findGrsaiErrorMessage(item, depth + 1);
      if (nested) return nested;
    }
  }

  for (const item of Object.values(record)) {
    const found = findGrsaiErrorMessage(item, depth + 1);
    if (found) return found;
  }

  const code = typeof record.code === 'number' ? record.code : Number.NaN;
  const status = typeof record.status === 'string' ? record.status.toLowerCase() : '';
  if ((Number.isFinite(code) && code !== 0) || ['failed', 'error'].includes(status)) {
    const message = directMessages.find(Boolean);
    if (message) {
      return `Grsai 返回错误：${message}`;
    }
  }
  return null;
}

async function generateGrsaiDrawImage(
  baseUrl: string,
  apiKey: string,
  model: string,
  payload: GenerateImagePayload
): Promise<string> {
  const requestHeaders = {
    Authorization: `Bearer ${apiKey}`,
    'Content-Type': 'application/json',
  };
  const endpoint = `${baseUrl.replace(/\/+$/u, '')}/v1/draw/nano-banana`;
  const response = await fetch(toBrowserFetchUrl(endpoint), {
    method: 'POST',
    headers: requestHeaders,
    body: JSON.stringify(buildGrsaiDrawBody(model, payload)),
  }).catch((error) => {
    throw new Error(
      `网页预览请求 Grsai 失败：${error instanceof Error ? error.message : String(error)}。如果浏览器提示跨域限制，请用桌面版/EXE 测试生成。`
    );
  });

  if (!response.ok) {
    const errorText = await response.text().catch(() => '');
    const providerError = findGrsaiErrorMessage(errorText);
    if (providerError) {
      throw new Error(providerError);
    }
    throw new Error(`Grsai 请求失败：${model} -> ${response.status} ${errorText || response.statusText}`);
  }

  const value = await readResponseAsJson<unknown>(response, {
    model,
    mediaType: 'image',
    endpoint,
  }).catch(async (error) => {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(`Grsai 返回内容异常：${message}`);
  });
  const imageUrl = findFirstStringUrl(value);
  if (imageUrl) {
    return imageUrl;
  }
  const providerError = findGrsaiErrorMessage(value);
  if (providerError) {
    throw new Error(providerError);
  }
  const taskId = findGrsaiTaskId(value);
  if (taskId) {
    return pollGrsaiDrawResult(baseUrl, requestHeaders, model, taskId);
  }
  throw new Error(`Grsai 没有返回可用图片地址（模型：${model}）：${JSON.stringify(value).slice(0, 1000)}`);
}

function findGrsaiTaskId(value: unknown): string | null {
  if (!value || typeof value !== 'object') {
    return null;
  }
  const record = value as Record<string, unknown>;
  const directId = record.id;
  if (typeof directId === 'string' && directId.trim()) {
    return directId.trim();
  }
  const data = record.data;
  if (data && typeof data === 'object') {
    const dataId = (data as Record<string, unknown>).id;
    if (typeof dataId === 'string' && dataId.trim()) {
      return dataId.trim();
    }
  }
  return null;
}

function isGrsaiFailedResult(value: unknown): string | null {
  if (!value || typeof value !== 'object') {
    return null;
  }
  const record = value as Record<string, unknown>;
  const data = record.data && typeof record.data === 'object'
    ? record.data as Record<string, unknown>
    : record;
  const status = typeof data.status === 'string' ? data.status : '';
  if (status !== 'failed') {
    return null;
  }
  return [
    typeof data.error === 'string' ? data.error : '',
    typeof data.failure_reason === 'string' ? data.failure_reason : '',
    typeof record.msg === 'string' ? record.msg : '',
  ].filter(Boolean).join('；') || '任务失败';
}

async function pollGrsaiDrawResult(
  baseUrl: string,
  headers: Record<string, string>,
  model: string,
  taskId: string
): Promise<string> {
  const endpoint = `${baseUrl.replace(/\/+$/u, '')}/v1/draw/result`;
  const maxAttempts = 300;
  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    if (attempt > 0) {
      await new Promise((resolve) => window.setTimeout(resolve, 2000));
    }
    const response = await fetch(toBrowserFetchUrl(endpoint), {
      method: 'POST',
      headers,
      body: JSON.stringify({ id: taskId }),
    }).catch((error) => {
      throw new Error(
        `网页预览轮询 Grsai 结果失败：${error instanceof Error ? error.message : String(error)}。如果浏览器提示跨域限制，请用桌面版/EXE 测试生成。`
      );
    });
    if (!response.ok) {
      const errorText = await response.text().catch(() => '');
      const providerError = findGrsaiErrorMessage(errorText);
      if (providerError) {
        throw new Error(providerError);
      }
      throw new Error(`Grsai 结果查询失败：${model} -> ${response.status} ${errorText || response.statusText}`);
    }

    const value = await readResponseAsJson<unknown>(response, {
      model,
      mediaType: 'image',
      endpoint,
    });
    const imageUrl = findFirstStringUrl(value);
    if (imageUrl) {
      return imageUrl;
    }
    const providerError = findGrsaiErrorMessage(value);
    if (providerError) {
      throw new Error(providerError);
    }
    const failure = isGrsaiFailedResult(value);
    if (failure) {
      throw new Error(`Grsai 任务失败（模型：${model}）：${failure}`);
    }
  }
  throw new Error(`Grsai 任务仍在处理中（模型：${model}，任务ID：${taskId}）。2K 多参考图可能需要更久，请稍后重试或降低尺寸/参考图数量。`);
}

function buildTaskPollEndpoints(baseUrl: string, createEndpoint: string, taskId: string): string[] {
  const root = baseUrl.replace(/\/+$/u, '');
  const createPath = createEndpoint.startsWith(root)
    ? createEndpoint.slice(root.length)
    : createEndpoint;
  const normalizedCreatePath = createPath.startsWith('/') ? createPath : `/${createPath}`;
  const candidates = [
    `${root}/video/generations/${encodeURIComponent(taskId)}`,
    `${root}${normalizedCreatePath}/${encodeURIComponent(taskId)}`,
    `${root}/videos/generations/${encodeURIComponent(taskId)}`,
    `${root}/tasks/${encodeURIComponent(taskId)}`,
    `${root}/tasks/${encodeURIComponent(taskId)}?language=zh`,
    `${root}/videos/${encodeURIComponent(taskId)}`,
  ];
  return Array.from(new Set(candidates));
}

function isPendingTaskStatus(status: string): boolean {
  return ['pending', 'queued', 'running', 'processing', 'in_progress', 'created', 'submitted'].includes(status);
}

function isFailedTaskStatus(status: string): boolean {
  return ['failed', 'error', 'cancelled', 'canceled', 'rejected'].includes(status);
}

const huayiBase = API_BASE_URL + '/v1';
const unconfirmedVideo = '视频提交结果待核实，请先查看原任务，勿重复提交。';
const receiptKey = (jobId: string) => 'huayi:video:' + jobId;
const validVideoId = (id: unknown): id is string => typeof id === 'string' && /^vid_[A-Za-z0-9_-]{1,124}$/u.test(id);
const transientVideoError = (code: number) => [408, 425, 429].includes(code) || code >= 500;

async function pollHuayiVideo(base: string, task: string, headers: Record<string, string>, jobId?: string) {
  const endpoint = base + '/videos/' + task;
  const get = (content = false) => fetch(toBrowserFetchUrl(endpoint + (content ? '/content' : '')), {
    method: 'GET', headers, signal: AbortSignal.timeout(content ? 900000 : 30000),
  }).catch(() => null);
  let failures = 0;
  for (let attempt = 0; attempt < 1200; attempt++) {
    let response = await get();
    let pending = false;
    if (response?.ok) {
      const body = await response.json().catch(() => null);
      const state = body?.id === task ? findTaskStatus(body) : '';
      if (isFailedTaskStatus(state) || state === 'expired' || state === 'refunded') {
        throw new Error('视频任务失败（' + task + '，' + state + '）');
      }
      if (state === 'completed') {
        response = await get(true);
        if (response?.ok) {
          const blob = await response.blob().catch(() => null);
          if (blob?.size && /^(video\/|application\/octet-stream)/i.test(blob.type)) {
            return 'data:video/mp4;base64,' + await blobToBase64(blob);
          }
        }
      } else {
        pending = !!state && state !== 'unknown';
      }
    }
    if (response && !response.ok && !transientVideoError(response.status) && response.status !== 409) {
      throw new Error('视频查询待核实（HTTP ' + response.status + '），请核对原账号及任务记录，勿重复提交。');
    }
    failures = pending ? 0 : failures + 1;
    const retryAfter = Math.min(300, Number(response?.headers.get('retry-after')) || 0);
    const seconds = Math.max(retryAfter, Math.min(30, 3 * 2 ** Math.max(0, failures - 1)));
    const job = jobId && browserGenerationJobs.get(jobId);
    if (job) job.error = pending ? null : '暂未取回视频，' + seconds + ' 秒后继续查询原任务，无需重新生成。';
    await new Promise(resolve => window.setTimeout(resolve, seconds * 1000));
  }
  throw new Error('视频查询待核实，原任务 ' + task + ' 长时间未返回结果，请勿重复提交。');
}

async function pollCustomVideoTaskResult(input: {
  baseUrl: string;
  endpoint: string;
  headers: Record<string, string>;
  model: string;
  taskId: string;
}): Promise<string> {
  const endpoints = buildTaskPollEndpoints(input.baseUrl, input.endpoint, input.taskId);
  // Browser timers may be throttled in background tabs and video generation
  // can exceed the advertised ETA. Allow roughly one hour before giving up.
  const maxAttempts = 1440;
  let lastValue: unknown = null;
  let lastError = '';

  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    if (attempt > 0) {
      await new Promise((resolve) => window.setTimeout(resolve, 2500));
    }

    for (const endpoint of endpoints) {
      const response = await fetch(toBrowserFetchUrl(endpoint), {
        method: 'GET',
        headers: input.headers,
      }).catch((error) => {
        lastError = error instanceof Error ? error.message : String(error);
        return null;
      });
      if (!response) {
        continue;
      }
      if (!response.ok) {
        lastError = `${response.status} ${await response.text().catch(() => response.statusText)}`;
        continue;
      }

      const value = await readResponseAsJson<unknown>(response, {
        model: input.model,
        mediaType: 'video',
        endpoint,
      });
      lastValue = value;
      const videoUrl = findFirstStringUrl(value);
      if (videoUrl) {
        return videoUrl;
      }
      const status = findTaskStatus(value);
      if (isFailedTaskStatus(status)) {
        throw new Error(`自定义视频任务失败（模型：${input.model}）：${JSON.stringify(value).slice(0, 1000)}`);
      }
      if (!status || isPendingTaskStatus(status)) {
        break;
      }
    }
  }

  throw new Error(
    [
      `自定义视频任务长时间未返回可用视频地址（模型：${input.model}，任务ID：${input.taskId}）。任务可能仍在供应商后台处理中，请不要重复提交。`,
      lastError ? `最后错误：${lastError}` : '',
      lastValue ? `最后返回：${JSON.stringify(lastValue).slice(0, 1000)}` : '',
    ].filter(Boolean).join('\n')
  );
}

async function pollApilioTask(input: {
  baseUrl: string;
  apiKey: string;
  taskId: string;
  kind: 'video' | 'music' | 'lyrics';
  model: string;
}): Promise<string> {
  const endpoint = input.kind === 'video'
    ? `${input.baseUrl}/v1/videos/${encodeURIComponent(input.taskId)}`
    : input.kind === 'lyrics'
      ? `${input.baseUrl}/suno/lyrics/${encodeURIComponent(input.taskId)}`
      : `${input.baseUrl}/suno/fetch/${encodeURIComponent(input.taskId)}`;
  let lastValue: unknown = null;
  for (let attempt = 0; attempt < 180; attempt += 1) {
    if (attempt > 0) {
      await new Promise((resolve) => window.setTimeout(resolve, 2500));
    }
    const response = await fetch(toBrowserFetchUrl(endpoint), {
      method: 'GET',
      headers: { Authorization: `Bearer ${input.apiKey}` },
    });
    if (!response.ok) {
      throw new Error(`Apilio AI 任务查询失败：${response.status} ${await response.text().catch(() => response.statusText)}`);
    }
    const value = await readResponseAsJson<unknown>(response, {
      model: input.model,
      mediaType: input.kind === 'video' ? 'video' : 'audio',
      endpoint,
    });
    lastValue = value;
    const url = input.kind === 'lyrics' ? null : findFirstStringUrl(value);
    if (url) return url;
    if (input.kind === 'lyrics') {
      const lyrics = findFirstText(value);
      if (lyrics) return lyrics;
    }
    const status = findTaskStatus(value);
    if (isFailedTaskStatus(status)) {
      throw new Error(`Apilio AI 任务失败：${JSON.stringify(value).slice(0, 1000)}`);
    }
    if (status && !isPendingTaskStatus(status)) {
      break;
    }
  }
  throw new Error(`Apilio AI 任务未返回可用结果：${JSON.stringify(lastValue).slice(0, 1000)}`);
}

async function generateApilioSuno(
  baseUrl: string,
  apiKey: string,
  template: CustomProviderInterfaceTemplate,
  payload: GenerateImagePayload
): Promise<string> {
  const isLyrics = template === 'apilio-suno-lyrics';
  const endpoint = `${baseUrl}${isLyrics ? '/suno/submit/lyrics' : '/suno/submit/music'}`;
  const body: Record<string, unknown> = isLyrics
    ? { prompt: payload.prompt }
    : {
      prompt: payload.prompt,
      mv: getStringExtraParam(payload.extraParams, 'mv'),
      title: getStringExtraParam(payload.extraParams, 'title'),
      tags: getStringExtraParam(payload.extraParams, 'tags'),
      continue_at: getNumberExtraParam(payload.extraParams, 'continue_at') ?? 0,
      continue_clip_id: getStringExtraParam(payload.extraParams, 'continue_clip_id'),
      task: getStringExtraParam(payload.extraParams, 'task') || 'generate',
      make_instrumental: getBooleanExtraParam(payload.extraParams, 'make_instrumental') ?? false,
    };
  const response = await fetch(toBrowserFetchUrl(endpoint), {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
  });
  if (!response.ok) {
    throw new Error(buildProviderRequestFailureMessage({
      model: isLyrics ? 'suno_lyrics' : 'suno_music',
      status: response.status,
      statusText: response.statusText,
      rawErrorText: await response.text().catch(() => ''),
    }));
  }
  const value = await readResponseAsJson<unknown>(response, {
    model: isLyrics ? 'suno_lyrics' : 'suno_music',
    mediaType: 'audio',
    endpoint,
  });
  const immediate = isLyrics ? findFirstText(value) : findFirstStringUrl(value);
  if (immediate) return immediate;
  const taskId = findTaskId(value);
  if (!taskId) {
    throw new Error(`Apilio AI Suno 未返回任务 ID：${JSON.stringify(value).slice(0, 1000)}`);
  }
  return pollApilioTask({
    baseUrl,
    apiKey,
    taskId,
    kind: isLyrics ? 'lyrics' : 'music',
    model: isLyrics ? 'suno_lyrics' : 'suno_music',
  });
}

function findApimartMusicItem(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== 'object') return null;
  if (Array.isArray(value)) {
    for (const item of value) {
      const found = findApimartMusicItem(item);
      if (found) return found;
    }
    return null;
  }
  const record = value as Record<string, unknown>;
  if (
    (typeof record.audio_url === 'string' && record.audio_url.trim())
    || (typeof record.wav_url === 'string' && record.wav_url.trim())
  ) {
    return record;
  }
  for (const key of ['music', 'result', 'data', 'output']) {
    const found = findApimartMusicItem(record[key]);
    if (found) return found;
  }
  return null;
}

function normalizeApimartMusicItem(item: Record<string, unknown>): string {
  const audioUrl = typeof item.audio_url === 'string' && item.audio_url.trim()
    ? item.audio_url.trim()
    : typeof item.wav_url === 'string'
      ? item.wav_url.trim()
      : '';
  if (!/^https?:\/\//iu.test(audioUrl)) {
    throw new Error('APIMart 音乐任务完成，但没有返回可播放音频地址。');
  }
  return JSON.stringify({
    audio_url: audioUrl,
    ...(typeof item.wav_url === 'string' ? { wav_url: item.wav_url } : {}),
    ...(typeof item.title === 'string' ? { title: item.title } : {}),
    ...(typeof item.lyrics === 'string' ? { lyrics: item.lyrics } : {}),
    ...(typeof item.duration_seconds === 'string' || typeof item.duration_seconds === 'number'
      ? { duration_seconds: item.duration_seconds }
      : {}),
    ...(typeof item.image_url === 'string' ? { image_url: item.image_url } : {}),
  });
}

async function generateApimartMusic(input: {
  baseUrl: string;
  apiKey: string;
  model: 'flowmusic' | 'suno';
  payload: GenerateImagePayload;
}): Promise<string> {
  const endpoint = `${input.baseUrl.replace(/\/+$/u, '')}/music/generations`;
  const extra = input.payload.extraParams;
  const body: Record<string, unknown> = { model: input.model };
  const prompt = input.payload.prompt.trim();

  if (input.model === 'flowmusic') {
    const lyrics = getStringExtraParam(extra, 'lyrics');
    if (!prompt && !lyrics) {
      throw new Error('Flow Music 至少需要填写音乐描述或歌词。');
    }
    if (prompt) body.sound_prompt = prompt;
    if (lyrics) body.lyrics = lyrics;
    for (const key of ['title', 'bpm', 'seed']) {
      const value = getStringExtraParam(extra, key);
      if (value) body[key] = value;
    }
    const length = getNumberExtraParam(extra, 'length');
    if (length !== undefined) {
      if (!Number.isInteger(length) || length < 1 || length > 240) {
        throw new Error('Flow Music 时长必须在 1 到 240 秒之间。');
      }
      body.length = length;
    }
  } else {
    const custom = getBooleanExtraParam(extra, 'custom') ?? false;
    const lyrics = getStringExtraParam(extra, 'lyrics');
    const sunoPrompt = custom && lyrics ? lyrics : prompt;
    if (!sunoPrompt) throw new Error('Suno 需要填写音乐描述或自定义歌词。');
    Object.assign(body, { custom, version: 'v6', prompt: sunoPrompt });
    if (custom) {
      const title = getStringExtraParam(extra, 'title');
      const style = getStringExtraParam(extra, 'style');
      if (title) body.title = title;
      if (style) body.style = style;
      for (const key of ['negative_tags', 'vocal_gender']) {
        const value = getStringExtraParam(extra, key);
        if (value) body[key] = value;
      }
      for (const key of ['auto_lyrics', 'instrumental']) {
        const value = getBooleanExtraParam(extra, key);
        if (value !== undefined) body[key] = value;
      }
      for (const key of ['style_weight', 'weirdness_constraint', 'audio_weight']) {
        const value = getNumberExtraParam(extra, key);
        if (value !== undefined) body[key] = value;
      }
    }
  }

  const headers = {
    Authorization: `Bearer ${input.apiKey}`,
    'Content-Type': 'application/json',
  };
  const response = await fetch(toBrowserFetchUrl(endpoint), {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
  }).catch((error) => {
    throw new Error(`APIMart 音乐提交失败：${error instanceof Error ? error.message : String(error)}`);
  });
  if (!response.ok) {
    throw new Error(buildProviderRequestFailureMessage({
      model: input.model,
      status: response.status,
      statusText: response.statusText,
      rawErrorText: await response.text().catch(() => ''),
    }));
  }
  const submitted = await readResponseAsJson<unknown>(response, {
    model: input.model,
    mediaType: 'audio',
    endpoint,
  });
  const taskId = findTaskId(submitted);
  if (!taskId) {
    throw new Error(`APIMart ${input.model} 提交成功响应中没有任务 ID：${JSON.stringify(submitted).slice(0, 1000)}`);
  }

  const taskEndpoint = `${input.baseUrl.replace(/\/+$/u, '')}/music/tasks/${encodeURIComponent(taskId)}`;
  let lastValue: unknown = submitted;
  let lastError = '';
  const maxAttempts = 600;
  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    if (attempt > 0) await new Promise((resolve) => window.setTimeout(resolve, 2000));
    const pollResponse = await fetch(toBrowserFetchUrl(taskEndpoint), {
      method: 'GET',
      headers: { Authorization: `Bearer ${input.apiKey}` },
    }).catch((error) => {
      lastError = error instanceof Error ? error.message : String(error);
      return null;
    });
    if (!pollResponse) continue;
    if (!pollResponse.ok) {
      lastError = `${pollResponse.status} ${await pollResponse.text().catch(() => pollResponse.statusText)}`;
      continue;
    }
    const value = await readResponseAsJson<unknown>(pollResponse, {
      model: input.model,
      mediaType: 'audio',
      endpoint: taskEndpoint,
    });
    lastValue = value;
    const music = findApimartMusicItem(value);
    const status = findTaskStatus(value);
    if (music && ['completed', 'succeeded', 'success', 'done'].includes(status)) {
      return normalizeApimartMusicItem(music);
    }
    if (isFailedTaskStatus(status)) {
      throw new Error(`APIMart ${input.model} 音乐任务失败：${JSON.stringify(value).slice(0, 1000)}`);
    }
    if (['completed', 'succeeded', 'success', 'done'].includes(status)) {
      throw new Error(`APIMart ${input.model} 音乐任务完成但没有音乐文件：${JSON.stringify(value).slice(0, 1000)}`);
    }
  }
  throw new Error(
    `APIMart ${input.model} 音乐任务仍未返回结果（任务 ID：${taskId}）。`
    + (lastError ? ` 最后查询错误：${lastError}` : '')
    + (lastValue ? ` 最后状态：${JSON.stringify(lastValue).slice(0, 600)}` : '')
  );
}

async function generateCustomOpenAiImage(payload: GenerateImagePayload, jobId?: string): Promise<string> {
  const isMart = payload.model.startsWith('mart/');
  const isTokenMix = payload.model.startsWith('tokenmix/');
  const isGrsai = payload.model.startsWith('grsai/');
  const isRunApi = payload.model.startsWith('runapi/');
  const isAgnes = payload.model.startsWith('agnes/');
  const isApilio = payload.model.startsWith('apilio/');
  const isDeepSeek = payload.model.startsWith('deepseek/');
  const isRunningHub = payload.model.startsWith('runninghub/') || payload.model.startsWith('runninghub-model/');
  const isCustomProvider = payload.model.startsWith('custom-');
  const isJik = payload.model.startsWith('jik/');
  if (!isCustomProvider && !isMart && !isTokenMix && !isGrsai && !isRunApi && !isAgnes && !isApilio && !isDeepSeek && !isRunningHub && !isJik) {
    throw new Error('网页预览只能直接测试 OpenAI 兼容 API 供应商，其他内置供应商请在桌面版/EXE 中生成。');
  }

  const rawBaseUrl = (
    isMart
      ? 'https://api.apib.ai/v1'
      : isTokenMix
        ? 'https://api.tokenmix.ai/v1'
        : isGrsai
          ? getStringExtraParam(payload.extraParams, 'custom_provider_base_url') || 'https://grsaiapi.com'
          : isRunApi
            ? '/__runapi_proxy/v1'
              : isAgnes
                ? 'https://apihub.agnes-ai.com/v1'
              : isApilio
                ? 'https://api.apilio.ai'
              : isDeepSeek
                ? 'https://api.deepseek.com'
                : isRunningHub
                  ? 'https://llm.runninghub.cn/v1'
                  : getStringExtraParam(payload.extraParams, 'custom_provider_base_url')
  ).replace(/\/+$/u, '');
  const baseUrl = normalizeApimartRuntimeBaseUrl(rawBaseUrl);
  const apiKey = getStringExtraParam(payload.extraParams, 'custom_provider_api_key');
  if (!baseUrl) {
    throw new Error('自定义供应商缺少 Base URL，请先在设置里填写并保存。');
  }
  if (!apiKey) {
    throw new Error('自定义供应商缺少 API Key，请先在设置里填写并保存。');
  }

  const rawModel = getStringExtraParam(payload.extraParams, 'custom_provider_request_model')
    || payload.model.split('/').slice(1).join('/')
    || payload.model;
  const mediaType = getStringExtraParam(payload.extraParams, 'custom_provider_media_type') || 'image';
  const resolvedApilioModel = isApilio
    ? resolveApilioRequestModel(rawModel, payload.extraParams)
    : rawModel;
  const model = isApimartProviderBaseUrl(baseUrl) && mediaType === 'image'
    ? resolveApimartRuntimeImageModel(resolvedApilioModel, payload.extraParams)
    : mediaType === 'text' && isApimartProviderBaseUrl(baseUrl)
      ? normalizeApimartRuntimeTextModel(resolvedApilioModel)
      : resolvedApilioModel;
  if (isRunningHub && mediaType !== 'text') {
    throw new Error('网页预览只支持直接测试 RunningHub LLM 文本模型；图片/视频请在桌面版/EXE 中生成。');
  }
  const protocol = getStringExtraParam(payload.extraParams, 'custom_provider_protocol');
  const interfaceTemplate = normalizeCustomProviderInterfaceTemplate(
    mediaType,
    getStringExtraParam(payload.extraParams, 'custom_provider_interface_template')
  );
  const isTokenMixVideo = isTokenMixVideoProvider(baseUrl, mediaType);
  const customEndpointPath = getStringExtraParam(payload.extraParams, 'custom_provider_endpoint_path');
  if (protocol === 'grsai-draw') {
    return generateGrsaiDrawImage(baseUrl, apiKey, model, payload);
  }
  if (protocol === 'grsai-generate') return generateGrsaiMedia(payload, model, baseUrl, apiKey, toBrowserFetchUrl);
  if (isJik) return generateJikMedia(payload, model, apiKey, toBrowserFetchUrl);
  if (interfaceTemplate === 'apilio-suno-music' || interfaceTemplate === 'apilio-suno-lyrics') {
    return generateApilioSuno(baseUrl, apiKey, interfaceTemplate, payload);
  }
  if (
    isMart
    && mediaType === 'audio'
    && isApimartProviderBaseUrl(baseUrl)
    && (model === 'flowmusic' || model === 'suno')
  ) {
    return generateApimartMusic({
      baseUrl,
      apiKey,
      model,
      payload,
    });
  }
  if (interfaceTemplate === 'custom' && !customEndpointPath) {
    throw new Error('自定义接口模板需要填写接口路径。请先选择 OpenAI 兼容模板，或在高级配置中填写 endpoint path。');
  }
  const referenceImages = payload.referenceImages?.filter((image) => image.trim()) ?? [];
  const shouldUseApilioOpenAiImageEdit =
    mediaType === 'image' &&
    interfaceTemplate === 'apilio-openai-image' &&
    referenceImages.length > 0;
  const huayi = payload.model.startsWith('custom-huayi/');
  const shouldUseImageEditEndpoint =
    !huayi && mediaType === 'image'
    && interfaceTemplate === 'openai-image'
    && referenceImages.length > 0
    && !isAgnesImageModel(model)
    && !shouldUseJsonReferenceImageEdit(payload.model);
  const isToonFlow = isToonFlowProvider(baseUrl);
  const endpoint =
    customEndpointPath
      ? `${baseUrl}${customEndpointPath.startsWith('/') ? customEndpointPath : `/${customEndpointPath}`}`
      : isToonFlow && mediaType === 'image'
        ? `${baseUrl}/image/generateImage`
      : isToonFlow && mediaType === 'video'
        ? `${baseUrl}/video/generateVideo`
          : isTokenMixVideo
            ? `${baseUrl}/videos/generations`
          : isApilio && mediaType === 'text' && interfaceTemplate === 'openai-responses'
              ? `${baseUrl}/v1/responses`
              : isApilio && mediaType === 'text'
                ? `${baseUrl}/v1/chat/completions`
            : interfaceTemplate === 'apilio-gemini-image'
              ? `${baseUrl}/v1beta/models/${encodeURIComponent(model)}:generateContent`
            : shouldUseApilioOpenAiImageEdit
              ? `${baseUrl}/v1/images/edits`
              : interfaceTemplate === 'apilio-seedream-image'
                ? `${baseUrl}/v1/images/generations`
            : interfaceTemplate === 'apilio-openai-image'
                ? `${baseUrl}/v1/images/generations`
            : interfaceTemplate === 'apilio-video-generations'
              ? `${baseUrl}/v2/videos/generations`
          : shouldUseImageEditEndpoint
            ? `${baseUrl}/images/edits`
            : `${baseUrl}${getDefaultEndpointPath(mediaType, interfaceTemplate)}`;
  const body = huayi && mediaType === 'image'
    ? {
        model,
        prompt: payload.prompt,
        size: payload.aspectRatio,
        images: referenceImages,
        n: 1,
        ...(getStringExtraParam(payload.extraParams, 'quality') ? { quality: getStringExtraParam(payload.extraParams, 'quality') } : {}),
        ...(getStringExtraParam(payload.extraParams, 'output_format') ? { output_format: getStringExtraParam(payload.extraParams, 'output_format') } : {}),
      }
    : huayi && mediaType === 'video'
      ? { model, prompt: payload.prompt, resolution: payload.size, ratio: payload.aspectRatio,
          seconds: payload.extraParams?.duration_seconds ?? payload.extraParams?.duration,
          generation_mode: payload.extraParams?.video_generation_mode,
          images: referenceImages, videos: payload.referenceVideos, audios: payload.referenceAudios }
    : isToonFlow && mediaType === 'image'
    ? buildToonFlowImageBody(model, payload)
    : isToonFlow && mediaType === 'video'
      ? buildToonFlowVideoBody(model, payload)
      : isTokenMixVideo
        ? buildTokenMixVideoBody(model, payload)
      : interfaceTemplate === 'apilio-gemini-image'
        ? await buildApilioGeminiImageBody(payload)
        : shouldUseApilioOpenAiImageEdit
          ? await buildApilioOpenAiImageEditFormData(model, payload)
          : interfaceTemplate === 'apilio-seedream-image'
            ? buildApilioSeedreamImageBody(model, payload)
        : interfaceTemplate === 'apilio-openai-image'
          ? buildApilioOpenAiImageBody(model, payload)
      : interfaceTemplate === 'apilio-video-generations'
        ? buildApilioVideoBody(model, payload)
      : shouldUseImageEditEndpoint
        ? await buildCustomOpenAiImageEditFormData(model, payload)
        : buildCustomOpenAiBody(mediaType, model, payload, interfaceTemplate);
  const requestHeaders: Record<string, string> = {
    Authorization: `Bearer ${apiKey}`,
    ...(body instanceof FormData ? {} : { 'Content-Type': 'application/json' }),
  };
  const huayiVideo = huayi && mediaType === 'video';
  const response = await fetch(toBrowserFetchUrl(endpoint), {
    method: 'POST',
    headers: huayiVideo ? { ...requestHeaders, 'Idempotency-Key': jobId || crypto.randomUUID() } : requestHeaders,
    body: body instanceof FormData ? body : JSON.stringify(body),
  }).catch((error) => {
    if (huayiVideo) throw new Error(unconfirmedVideo);
    throw new Error(
      `网页预览请求供应商失败：${error instanceof Error ? error.message : String(error)}。如果浏览器提示跨域限制，请用桌面版/EXE 测试生成。`
    );
  });

  if (!response.ok) {
    const errorText = await response.text().catch(() => '');
    if (huayiVideo && transientVideoError(response.status)) {
      const result = await Promise.resolve().then(() => JSON.parse(errorText)).catch(() => null);
      if (!validVideoId(result?.id)) throw new Error(unconfirmedVideo);
      return trackHuayiVideo(baseUrl, result.id, requestHeaders, jobId);
    }
    throw new Error(buildProviderRequestFailureMessage({
      model,
      status: response.status,
      statusText: response.statusText,
      rawErrorText: errorText,
    }));
  }

  if (mediaType === 'audio') {
    const contentType = response.headers.get('content-type') ?? '';
    if (contentType.toLowerCase().includes('application/json')) {
      const value = await readResponseAsJson<unknown>(response, { model, mediaType, endpoint });
      const audioUrl = findFirstStringUrl(value);
      if (audioUrl) {
        return audioUrl;
      }
      throw new Error(`自定义音频供应商没有返回可用音频地址（模型：${model}）：${JSON.stringify(value).slice(0, 1000)}`);
    }
    const blob = await response.blob();
    const dataUrl = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = () => reject(reader.error);
      reader.readAsDataURL(blob);
    });
    return dataUrl;
  }

  const value = await readResponseAsJson<{
    choices?: Array<{ message?: { content?: string }; text?: string }>;
    data?: Array<{
      url?: string;
      b64_json?: string;
    }>;
  }>(response, { model, mediaType, endpoint }).catch(error => {
    if (huayiVideo) throw new Error(unconfirmedVideo);
    throw error;
  });
  if (mediaType === 'text') {
    const responseText =
      typeof (value as Record<string, unknown>).output_text === 'string'
        ? ((value as Record<string, unknown>).output_text as string).trim()
        : '';
    const text = responseText
      || value.choices?.[0]?.message?.content?.trim()
      || value.choices?.[0]?.text?.trim()
      || findFirstText(value);
    if (text) {
      return text;
    }
    throw new Error(`自定义文本供应商没有返回可用内容（模型：${model}）：${JSON.stringify(value).slice(0, 1000)}`);
  }
  if (mediaType === 'video') {
    const videoUrl = findFirstStringUrl(value);
    if (videoUrl) {
      return videoUrl;
    }
    const taskId = findTaskId(value);
    if (huayiVideo) {
      if (!taskId || !validVideoId(taskId)) throw new Error(unconfirmedVideo);
      return trackHuayiVideo(baseUrl, taskId, requestHeaders, jobId);
    }
    if (taskId) {
      return interfaceTemplate === 'apilio-video-generations'
        ? pollApilioTask({ baseUrl, apiKey, taskId, kind: 'video', model })
        : pollCustomVideoTaskResult({
          baseUrl,
          endpoint,
          headers: requestHeaders,
          model,
          taskId,
        });
    }
    throw new Error(`自定义视频供应商没有返回可用视频地址（模型：${model}）：${JSON.stringify(value).slice(0, 1000)}`);
  }
  const firstImage = value.data?.[0];
  const b64Json = firstImage?.b64_json?.trim();
  if (b64Json) {
    if (b64Json.startsWith('data:image/')) return b64Json;
    const type = b64Json.startsWith('/9j/') ? 'jpeg' : b64Json.startsWith('UklGR') ? 'webp'
      : b64Json.startsWith('R0lGOD') ? 'gif' : 'png';
    return 'data:image/' + type + ';base64,' + b64Json;
  }

  const imageUrl = firstImage?.url?.trim();
  if (imageUrl) {
    return imageUrl;
  }

  if (interfaceTemplate === 'apilio-gemini-image') {
    const geminiImage = findGeminiImageData(value);
    if (geminiImage) {
      return geminiImage;
    }
  }

  const compatibleImageUrl = findFirstStringUrl(value);
  if (compatibleImageUrl) {
    return compatibleImageUrl;
  }

  throw new Error(`自定义图片供应商没有返回可用图片：${JSON.stringify(value).slice(0, 1000)}`);
}
function createJobId(): string {
  return `browser-job-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function trackHuayiVideo(base: string, task: string, headers: Record<string, string>, jobId?: string) {
  if (jobId && base === huayiBase) {
    try { localStorage.setItem(receiptKey(jobId), task); }
    catch { console.warn('Video receipt storage unavailable'); }
  }
  return pollHuayiVideo(base, task, headers, jobId);
}

function runBrowserJob(jobId: string, start: () => Promise<string>) {
  browserGenerationJobs.set(jobId, { job_id: jobId, status: 'running', result: null, error: null });
  void start().then(result => {
    browserGenerationJobs.set(jobId, { job_id: jobId, status: 'succeeded', result, error: null });
  }).catch(error => {
    browserGenerationJobs.set(jobId, { job_id: jobId, status: 'failed', result: null,
      error: error instanceof Error ? error.message : String(error) });
  });
}

export const browserAiGateway: AiGateway = {
  setApiKey: async () => {
    // 网页预览不需要写入桌面端后端密钥；自定义供应商密钥会随请求一起发送。
  },
  generateImage: generateCustomOpenAiImage,
  generateText: generateCustomOpenAiImage,
  submitGenerateImageJob: async (payload) => {
    const jobId = createJobId();
    runBrowserJob(jobId, () => generateCustomOpenAiImage(payload, jobId));

    return jobId;
  },
  getGenerateImageJob: async (jobId, resumeVideo) => {
    const previous = browserGenerationJobs.get(jobId);
    if (resumeVideo && previous?.status === 'failed' && previous.error?.startsWith('视频查询待核实')) {
      browserGenerationJobs.delete(jobId);
    }
    if (!browserGenerationJobs.has(jobId)) {
      let task = '';
      try { task = localStorage.getItem(receiptKey(jobId)) || ''; } catch { /* storage disabled */ }
      if (validVideoId(task)) {
        const { getProviderApiKey, useSettingsStore } = await import('@/stores/settingsStore');
        const { apiKeys, customApiProviders } = useSettingsStore.getState();
        const key = getProviderApiKey(apiKeys, customApiProviders, 'custom-huayi');
        if (!key) return { job_id: jobId, status: 'running', result: null, error: '请登录原账号，画布会继续查询原视频任务。' };
        if (!browserGenerationJobs.has(jobId)) {
          runBrowserJob(jobId, () => pollHuayiVideo(huayiBase, task, { Authorization: 'Bearer ' + key }, jobId));
        }
      }
    }
    return browserGenerationJobs.get(jobId) ?? {
      job_id: jobId,
      status: 'not_found',
      result: null,
      error: 'generation job not found',
    };
  },
};
