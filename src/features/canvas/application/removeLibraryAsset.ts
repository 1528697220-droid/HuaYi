import { removeCanvasAssetRecord } from '@/commands/assetLibrary';
import { isTauri } from '@tauri-apps/api/core';

export async function confirmMediaRemoval(message: string, title: string) {
  if (!isTauri()) return window.confirm(message);
  const { confirm } = await import('@tauri-apps/plugin-dialog');
  return confirm(message, { title });
}

export async function removeLibraryAsset(projectId: string, assetId: string) {
  if (!projectId || !assetId) throw new Error('Missing project or asset ID');
  await removeCanvasAssetRecord(projectId, assetId);
}
