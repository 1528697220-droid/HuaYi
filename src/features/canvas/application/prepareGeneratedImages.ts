import { isTauri } from '@tauri-apps/api/core';
import { embedStoryboardImageMetadata, postProcessPanoramaImage, type StoryboardImageMetadata } from '@/commands/image';
import type { CanvasImageResultItem } from '../domain/canvasNodes';
import { fitImageToAspectRatio, prepareNativeNodeImage, prepareNodeImage, type PreparedNodeImage } from './imageData';

interface ResultOptions {
  targetAspectRatio: string;
  panorama: boolean;
  disablePreview: boolean;
  storyboard?: StoryboardImageMetadata;
  isCurrent: () => boolean;
  showFirst: (item: CanvasImageResultItem, aspectRatio: string) => void;
}

export async function prepareGeneratedImages(sources: CanvasImageResultItem[], options: ResultOptions) {
  const images: CanvasImageResultItem[] = [];
  let aspectRatio = '';
  let panoramaPostProcessError: string | null = null;
  const errors: string[] = [];
  for (const [index, source] of sources.entries()) {
    if (!options.isCurrent()) return null;
    let prepared: PreparedNodeImage;
    try {
      // Native download has a timeout. On failure, keep the provider URL for display.
      prepared = isTauri() && /^https?:\/\//i.test(source.imageUrl)
        ? await prepareNativeNodeImage(source.imageUrl)
        : await prepareNodeImage(source.imageUrl);
    } catch (error) {
      errors.push(String(error));
      const item = options.disablePreview ? { ...source, previewImageUrl: null, thumbUrl: source.imageUrl } : source;
      images.push(item);
      if (index === 0 && sources.length > 1 && options.isCurrent()) options.showFirst(item, options.targetAspectRatio);
      continue;
    }
    let transformed = prepared.imageUrl;
    try {
      transformed = await fitImageToAspectRatio(transformed, options.targetAspectRatio, prepared.aspectRatio);
    } catch (error) {
      console.warn('[GenerationJob] Could not fit the generated image', error);
    }
    if (options.panorama) {
      try {
        transformed = await postProcessPanoramaImage(transformed);
      } catch (error) {
        panoramaPostProcessError = String(error);
      }
    }
    if (transformed !== prepared.imageUrl) {
      try {
        prepared = await prepareNodeImage(transformed);
      } catch (error) {
        errors.push(String(error));
      }
    }
    if (!options.isCurrent()) return null;
    if (index === 0) aspectRatio = prepared.aspectRatio;
    const preview = options.disablePreview ? null : prepared.previewImageUrl;
    const item: CanvasImageResultItem = {
      imageUrl: prepared.imageUrl,
      previewImageUrl: preview,
      sourceUrl: prepared.imageUrl,
      thumbUrl: preview ?? prepared.imageUrl,
      localPath: prepared.imageUrl,
    };
    if (index === 0 && (sources.length > 1 || options.storyboard)) {
      options.showFirst({ ...item }, options.targetAspectRatio || aspectRatio);
    }
    if (index === 0 && options.storyboard) {
      try {
        const tagged = await embedStoryboardImageMetadata(prepared.imageUrl, options.storyboard);
        item.imageUrl = item.sourceUrl = item.localPath = tagged;
        if (preview === prepared.imageUrl) item.previewImageUrl = tagged;
        item.thumbUrl = item.previewImageUrl ?? tagged;
      } catch (error) {
        console.warn('[GenerationJob] Could not embed storyboard metadata', error);
      }
    }
    images.push(item);
  }
  return { images, aspectRatio, panoramaPostProcessError, errors };
}
