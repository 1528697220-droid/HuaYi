import type { StoryboardPromptSceneItem } from '@/features/canvas/domain/canvasNodes';
import type { VideoModelDefinition } from '@/features/canvas/models/types';
import { findAvailableMediaModel } from '@/features/canvas/models';
import { defaultDramaVideoMode } from './dramaReferenceAssets';
import type { DramaTaskVideoSettings } from './dramaTaskQueue';
import { parseDramaDurationSeconds } from './dramaTimeline';

const requiresVideo = new Set(['video_edit', 'video_extend', 'video_to_video', 'reference_video']);

export type SceneVideoRequest = { sceneId: string; video: DramaTaskVideoSettings };

export function sceneModelPatch(modelId: string) {
  return {
    videoModelOverride: modelId || undefined,
    videoModeOverride: undefined,
    videoSizeOverride: undefined,
    videoAspectRatioOverride: undefined,
  };
}

/** 单镜单独改分辨率 / 比例：仅在场景有模型覆盖时才写，避免污染工作台默认 */
export function sceneVideoSizePatch(size: string) {
  return { videoSizeOverride: size || undefined };
}

export function sceneVideoRatioPatch(ratio: string) {
  return { videoAspectRatioOverride: ratio || undefined };
}

export function resolveVideoOptions(videoModel: VideoModelDefinition | undefined,
  mode: string | undefined, size: string | undefined, ratio: string | undefined,
  fallbackModes: { value: string; label: string }[]) {
  const modeOptions = videoModel?.generationModes?.length
    ? videoModel.generationModes.filter(item => !requiresVideo.has(item.value))
    : videoModel ? fallbackModes : [];
  const defaultMode = defaultDramaVideoMode(videoModel);
  const selectedMode = modeOptions.find(item => item.value === mode)?.value
    ?? modeOptions.find(item => item.value === defaultMode)?.value ?? modeOptions[0]?.value ?? '';
  const selectedSize = videoModel?.resolutions.find(item => item.value === size)?.value || videoModel?.defaultResolution || '';
  const selectedRatio = videoModel?.aspectRatios.find(item => item.value === ratio)?.value || videoModel?.defaultAspectRatio || '';
  return { videoModel, modeOptions, selectedMode, selectedSize, selectedRatio };
}

export function resolveSceneVideo(scene: StoryboardPromptSceneItem, models: VideoModelDefinition[],
  defaults: ReturnType<typeof resolveVideoOptions>, fallbackModes: { value: string; label: string }[]) {
  const model = scene.videoModelOverride
    ? findAvailableMediaModel(models, scene.videoModelOverride)
    : defaults.videoModel;
  const size = scene.videoSizeOverride || defaults.selectedSize;
  const ratio = scene.videoAspectRatioOverride || defaults.selectedRatio;
  const options = scene.videoModelOverride
    ? resolveVideoOptions(model, scene.videoModeOverride, size, ratio, fallbackModes)
    : {
        ...defaults,
        videoModel: model,
        selectedSize: model?.resolutions.find(item => item.value === size)?.value || model?.defaultResolution || defaults.selectedSize,
        selectedRatio: model?.aspectRatios.find(item => item.value === ratio)?.value || model?.defaultAspectRatio || defaults.selectedRatio,
      };
  const duration = Math.max(3, parseDramaDurationSeconds(scene.duration, model?.defaultDurationSeconds || 5));
  const request: SceneVideoRequest | undefined = model && options.selectedMode ? {
    sceneId: scene.id,
    video: { modelId: model.id, mode: options.selectedMode, size: options.selectedSize, ratio: options.selectedRatio, duration },
  } : undefined;
  return { ...options, duration, request };
}
