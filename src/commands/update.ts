import { invoke, isTauri } from '@tauri-apps/api/core';

export interface UpdateManifest {
  version: string;
  notes?: string | null;
  pubDate?: string | null;
  url: string;
  size?: number | null;
}

export async function fetchUpdateManifest(manifestUrl?: string): Promise<UpdateManifest | null> {
  if (!isTauri()) {
    return null;
  }

  return invoke<UpdateManifest>('fetch_update_manifest', { manifestUrl });
}

export async function downloadAndRunUpdate(url: string, version: string, size?: number): Promise<void> {
  if (!isTauri()) {
    throw new Error('当前不是客户端环境');
  }

  await invoke('download_and_run_update', { url, version, size: size ?? null });
}
