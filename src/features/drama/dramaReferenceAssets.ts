import type { StoryboardPromptSceneItem, SubjectAssetItem } from '@/features/canvas/domain/canvasNodes';
import type { VideoModelDefinition } from '@/features/canvas/models/types';
import { createShotSubjects, dramaAssetId, preferSceneViews } from './dramaShotSubjects';

export interface DramaReferenceImage {
  id: string;
  assetId: string;
  title: string;
  type: SubjectAssetItem['type'];
  imageUrl?: string | null;
  variantId?: string;
  variantTitle?: string;
  fallbackUrl?: string | null;
  voiceUrl?: string | null;
}

export function buildDramaReferenceImages(assets: SubjectAssetItem[]): DramaReferenceImage[] {
  return assets.flatMap((asset, index) => {
    const assetId = dramaAssetId(asset, index);
    return [
      { id: assetId, assetId, title: asset.name, type: asset.type, imageUrl: asset.imageUrl, voiceUrl: asset.voiceUrl },
      ...(asset.variants || []).map((variant) => ({
        id: `${assetId}::variant:${variant.id}`, assetId, variantId: variant.id,
        title: `${asset.name} · ${variant.title}`, variantTitle: variant.title, type: asset.type, imageUrl: variant.imageUrl,
        fallbackUrl: asset.type === 'scene' && !variant.imageUrl?.trim() ? asset.imageUrl?.trim() : undefined,
      })),
    ];
  });
}

/**
 * 引用条目可 @ 的名字。
 * 主素材的 title 就是素材名；视角的 title 是「素材名 · 视角名」，要取视角名，
 * 否则视角在 @ 菜单里会显示成主场景名、被去重掉。
 */
export function dramaReferenceMentionLabel(item: DramaReferenceImage): string {
  return (item.variantTitle ?? item.title).trim().replace(/^@+/, '');
}

function resolveSelectedImages(scene: StoryboardPromptSceneItem, assets: SubjectAssetItem[]) {
  const selected = new Set(scene.referenceAssetIds
    ? preferSceneViews(assets, scene.referenceAssetIds, scene.keepSceneBaseIds)
    : createShotSubjects(assets).bind(scene).referenceAssetIds);
  const all = buildDramaReferenceImages(assets);
  const baseByAsset = new Map(all.filter((item) => !item.variantId).map((item) => [item.assetId, item]));
  const picked = all.filter(item => selected.has(item.id));
  return picked.map(item => ({
    item,
    // 未生成视角图时沿用主图，同时保留提示词中选定的视角名。
    source: item.imageUrl?.trim() || !item.variantId ? item : baseByAsset.get(item.assetId) ?? item,
  }));
}

export function selectedDramaReferenceImages(scene: StoryboardPromptSceneItem, assets: SubjectAssetItem[]) {
  const seen = new Set<string>();
  return resolveSelectedImages(scene, assets).map(({ source }) => source).filter((item) => {
    const url = item.imageUrl?.trim();
    if (!url || seen.has(url)) return false;
    seen.add(url);
    return true;
  });
}

export function defaultDramaVideoMode(model?: VideoModelDefinition) {
  if (model?.providerId === 'jik' && model.generationModes?.some(item => item.value === 'universal_reference')) {
    return 'universal_reference';
  }
  return model?.defaultGenerationMode;
}

export function dramaVideoReferences(scene: StoryboardPromptSceneItem, assets: SubjectAssetItem[],
  mode: string, supportsAudio: boolean, providerId?: string) {
  const picked = resolveSelectedImages(scene, assets);
  const owners = new Set(picked.map(({ item }) => item.assetId));
  const speakers = assets.filter((asset, index) =>
    owners.has(dramaAssetId(asset, index)) && asset.type === 'role' && asset.voiceUrl?.trim());
  const multimodal = mode === 'universal_reference';
  const allowAudio = supportsAudio && (providerId !== 'jik' || multimodal);
  const shotImage = scene.useShotImageForVideo === false ? undefined : scene.imageUrl?.trim();
  const references = mode === 'text_to_video' ? [] : [...new Set(
    [shotImage, ...picked.map(({ source }) => source.imageUrl)]
      .map(value => value?.trim()).filter((value): value is string => Boolean(value))
  )];
  const referenceAudios = allowAudio ? [...new Set(speakers.map(asset => asset.voiceUrl!.trim()))] : [];
  const missingImages = providerId === 'jik' && multimodal
    ? picked.filter(({ item, source }) => !source.imageUrl?.trim() && (item.type === 'role' || item.type === 'scene'))
      .map(({ item }) => item.title)
    : [];
  const imageNames = new Map<string, string>();
  for (const { item, source } of picked) {
    const url = source.imageUrl?.trim();
    if (url && !imageNames.has(url)) imageNames.set(url, dramaReferenceMentionLabel(providerId === 'jik' || item.type === 'scene' ? item : source));
  }
  return { references, referenceAudios, speakers, allowAudio, missingImages,
    imageNames: references.map(url => imageNames.get(url) ?? ''),
    hasSelection: !!shotImage || picked.length > 0 };
}

export function selectedDramaReferenceAssetIds(scene: StoryboardPromptSceneItem, assets: SubjectAssetItem[]) {
  const selected = new Set(scene.referenceAssetIds ?? createShotSubjects(assets).bind(scene).referenceAssetIds);
  return assets.flatMap((asset, index) => {
    const id = dramaAssetId(asset, index);
    const hasBase = selected.has(id);
    const hasVariant = (asset.variants || []).some((variant) => selected.has(`${id}::variant:${variant.id}`));
    return hasBase || hasVariant ? [id] : [];
  });
}
