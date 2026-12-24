import type { DramaImageOptions, StoryboardPromptSceneItem } from '@/features/canvas/domain/canvasNodes';
import type { ImageModelDefinition } from '@/features/canvas/models/types';
import type { DramaWorkflow } from './dramaEditorService';

export type SceneImageSettings = {
  model: string;
  size: string;
  aspectRatio: string;
  options: DramaImageOptions;
  /** 修改重生弹窗覆盖的提示词和参考图；普通生成时为空 */
  prompt?: string;
  referenceImages?: string[];
};

export function sceneImageSettings(scene: StoryboardPromptSceneItem, workflow: DramaWorkflow): SceneImageSettings {
  const defaultModel = workflow.storyboardImageModel || workflow.imageModel;
  const model = scene.imageModelOverride || defaultModel;
  const options = scene.imageOptionsOverride
    ?? (workflow.storyboardImageModel ? workflow.storyboardImageOptions : workflow.imageOptions);
  return {
    model,
    size: scene.imageSizeOverride || workflow.storyboardImageSize || workflow.size,
    aspectRatio: scene.imageAspectRatioOverride || workflow.storyboardImageAspectRatio || workflow.aspectRatio,
    options: { ...options },
  };
}

/** 单镜单独改分辨率 / 比例 / 质量：只影响这一条分镜图 */
export function sceneImageSizePatch(size: string) {
  return { imageSizeOverride: size || undefined };
}

export function sceneImageRatioPatch(aspectRatio: string) {
  return { imageAspectRatioOverride: aspectRatio || undefined };
}

export function sceneImageOptionsPatch(options: DramaImageOptions | undefined) {
  return { imageOptionsOverride: options };
}

export function sceneImageModelPatch(modelId: string) {
  return {
    imageModelOverride: modelId || undefined,
    imageSizeOverride: undefined,
    imageAspectRatioOverride: undefined,
    imageOptionsOverride: undefined,
  };
}

export function sceneImageRatio(model: ImageModelDefinition | undefined, requested?: string) {
  return model?.aspectRatios.find(item => item.value === requested)?.value || model?.defaultAspectRatio || '';
}
