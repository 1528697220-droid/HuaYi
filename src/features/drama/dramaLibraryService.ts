import { isTauri } from '@tauri-apps/api/core';
import i18n from '@/i18n';
import { listCanvasAssets, saveCanvasAsset, type CanvasAssetRecord } from '@/commands/assetLibrary';
import { saveImageSourceWithDialog } from '@/commands/image';
import { blobToDataUrl, prepareNodeImage, resolveImageDisplayUrl } from '@/features/canvas/application/imageData';
import { readFileAsPersistentAsset } from '@/features/canvas/assets/persistentAssets';
import { patchDramaAsset } from './dramaEditorService';
import { applyDramaAssetImage, getDramaAsset } from './dramaAssetService';

export async function listDramaLibrary(mediaType: 'image' | 'audio'): Promise<CanvasAssetRecord[]> {
  return (await listCanvasAssets()).filter((item) => item.mediaType === mediaType);
}

export async function importDramaLibraryImage(projectId: string, assetId: string, variantId: string | undefined, source: string, isActive: () => boolean) {
  const image = await prepareNodeImage(source);
  if (isActive()) applyDramaAssetImage(projectId, assetId, variantId, image);
}

export async function pushDramaAssetToLibrary(projectId: string, assetId: string, variantId?: string) {
  const { asset, variant } = getDramaAsset(projectId, assetId, variantId);
  const target = variant || asset;
  if (!target.imageUrl) throw new Error(i18n.t('dramaStudio.imageRequired'));
  await saveCanvasAsset({ source: target.imageUrl, projectId, mediaType: 'image',
    category: asset.type === 'creature' ? 'tool' : asset.type,
    name: variant ? `${asset.name}-${variant.title}` : asset.name,
    metadata: { dramaType: asset.type, prompt: target.prompt, description: asset.desc } });
}

export async function bindDramaVoice(projectId: string, assetId: string, source: string, name: string, isActive: () => boolean) {
  getDramaAsset(projectId, assetId);
  if (!source) throw new Error(i18n.t('dramaStudio.audioRequired'));
  if (isActive()) patchDramaAsset(projectId, assetId, { voiceUrl: source, voiceFileName: name });
}

export async function uploadDramaVoice(projectId: string, assetId: string, file: File, isActive: () => boolean) {
  if (!/^audio\//i.test(file.type) && !/\.(mp3|wav|ogg|m4a|aac|flac)$/i.test(file.name)) throw new Error(i18n.t('dramaStudio.invalidAudio'));
  const asset = await readFileAsPersistentAsset(file, 'audio');
  getDramaAsset(projectId, assetId);
  const saved = await saveCanvasAsset({ source: asset.url, projectId, mediaType: 'audio', category: 'audio', name: file.name });
  if (isActive()) patchDramaAsset(projectId, assetId, { voiceUrl: saved.asset.url, voiceFileName: file.name });
}

function inferMediaExtension(source: string): string | undefined {
  const mime = /^data:([^;,]+)/i.exec(source)?.[1]?.toLowerCase();
  if (mime) return ({ 'image/jpeg': 'jpg', 'image/jpg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif', 'image/bmp': 'bmp', 'video/mp4': 'mp4', 'video/webm': 'webm', 'audio/mpeg': 'mp3', 'audio/wav': 'wav', 'audio/mp4': 'm4a' } as Record<string, string>)[mime];
  try { return /\.(png|jpe?g|webp|gif|bmp|mp4|webm|mov|m4v|mp3|wav|m4a)$/i.exec(new URL(source).pathname)?.[1]?.toLowerCase().replace('jpeg', 'jpg'); }
  catch { return /\.(png|jpe?g|webp|gif|bmp|mp4|webm|mov|m4v|mp3|wav|m4a)$/i.exec(source)?.[1]?.toLowerCase().replace('jpeg', 'jpg'); }
}

export async function downloadDramaMedia(source: string, name: string, extension?: string): Promise<boolean> {
  const resolvedExtension = extension || inferMediaExtension(source) || 'png';
  const safeName = name.replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').slice(0, 100) || 'drama';
  if (isTauri()) return Boolean(await saveImageSourceWithDialog(source, `${safeName}.${resolvedExtension}`, resolvedExtension));
  const response = await fetch(resolveImageDisplayUrl(source));
  if (!response.ok) throw new Error(i18n.t('dramaStudio.downloadFailed'));
  const url = URL.createObjectURL(await response.blob());
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = `${safeName}.${resolvedExtension}`;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return true;
}

export async function downloadDramaJson(value: unknown, name: string) {
  const blob = new Blob([JSON.stringify(value, null, 2)], { type: 'application/json' });
  return downloadDramaMedia(await blobToDataUrl(blob), name, 'json');
}

