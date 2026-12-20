import { invoke, isTauri } from '@tauri-apps/api/core';

import type { CanvasAssetType } from '@/features/canvas/assets/persistentAssets';

export type CanvasAssetCategory = 'role' | 'scene' | 'tool' | 'audio' | 'other';

export interface CanvasAssetRecord {
  id: string;
  projectId?: string | null;
  url: string;
  mediaType: CanvasAssetType | 'file';
  category: CanvasAssetCategory;
  name: string;
  size: number;
  mimeType: string;
  path: string;
  sourceNodeId?: string | null;
  createdAt: number;
  updatedAt: number;
  metadata?: Record<string, unknown> | null;
}

export interface SaveCanvasAssetRequest {
  source: string;
  projectId?: string | null;
  mediaType: CanvasAssetType | 'file';
  category: CanvasAssetCategory;
  name?: string;
  sourceNodeId?: string;
  metadata?: Record<string, unknown>;
}

export interface SaveCanvasAssetResult {
  asset: CanvasAssetRecord;
  reused: boolean;
}

const WEB_ASSET_LIBRARY_KEY = 'huayi:canvas-asset-library:v1';
const WEB_ASSET_DB_NAME = 'huayi-canvas-asset-library';
const WEB_ASSET_DB_VERSION = 2;
const WEB_ASSET_STORE = 'assets';

function readLegacyWebAssets(): CanvasAssetRecord[] {
  if (typeof localStorage === 'undefined') return [];
  try {
    const raw = localStorage.getItem(WEB_ASSET_LIBRARY_KEY);
    return raw ? JSON.parse(raw) as CanvasAssetRecord[] : [];
  } catch {
    return [];
  }
}

function openWebAssetDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('当前环境不支持 IndexedDB，无法保存大素材。'));
      return;
    }
    const request = indexedDB.open(WEB_ASSET_DB_NAME, WEB_ASSET_DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(WEB_ASSET_STORE)) {
        const store = db.createObjectStore(WEB_ASSET_STORE, { keyPath: 'id' });
        store.createIndex('url', 'url', { unique: false });
        store.createIndex('category', 'category', { unique: false });
        store.createIndex('projectId', 'projectId', { unique: false });
      } else {
        const transaction = request.transaction;
        const store = transaction?.objectStore(WEB_ASSET_STORE);
        if (store && !store.indexNames.contains('projectId')) {
          store.createIndex('projectId', 'projectId', { unique: false });
        }
      }
    };
    request.onerror = () => reject(request.error ?? new Error('打开资产库失败。'));
    request.onsuccess = () => resolve(request.result);
  });
}

function requestToPromise<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onerror = () => reject(request.error ?? new Error('资产库读写失败。'));
    request.onsuccess = () => resolve(request.result);
  });
}

async function readWebAssets(): Promise<CanvasAssetRecord[]> {
  const db = await openWebAssetDb();
  try {
    const transaction = db.transaction(WEB_ASSET_STORE, 'readonly');
    const records = await requestToPromise<CanvasAssetRecord[]>(
      transaction.objectStore(WEB_ASSET_STORE).getAll()
    );
    const legacyRecords = readLegacyWebAssets();
    const seen = new Set(records.map((item) => item.id));
    legacyRecords.forEach((item) => {
      if (!seen.has(item.id)) {
        seen.add(item.id);
        records.push(item);
      }
    });
    return records.sort((a, b) => b.createdAt - a.createdAt);
  } finally {
    db.close();
  }
}

async function writeWebAsset(record: CanvasAssetRecord): Promise<void> {
  const db = await openWebAssetDb();
  try {
    const transaction = db.transaction(WEB_ASSET_STORE, 'readwrite');
    await requestToPromise(transaction.objectStore(WEB_ASSET_STORE).put(record));
  } finally {
    db.close();
  }
}

function resolveDataUrlMeta(source: string): { size: number; mimeType: string } {
  const match = /^data:([^;,]+)?;base64,(.*)$/i.exec(source);
  if (!match) {
    return { size: 0, mimeType: '' };
  }
  const payload = match[2] ?? '';
  const padding = payload.endsWith('==') ? 2 : payload.endsWith('=') ? 1 : 0;
  return {
    size: Math.max(0, Math.floor((payload.length * 3) / 4) - padding),
    mimeType: match[1] ?? '',
  };
}

export async function listCanvasAssets(projectId?: string | null): Promise<CanvasAssetRecord[]> {
  if (!isTauri()) {
    const records = await readWebAssets();
    const normalizedProjectId = projectId?.trim() || null;
    return normalizedProjectId
      ? records.filter((item) => item.projectId === normalizedProjectId)
      : records;
  }
  return await invoke<CanvasAssetRecord[]>('list_canvas_assets', { projectId: projectId ?? null });
}

export async function saveCanvasAsset(request: SaveCanvasAssetRequest): Promise<SaveCanvasAssetResult> {
  if (!isTauri()) {
    const records = await readWebAssets();
    const normalizedProjectId = request.projectId?.trim() || null;
    const existing = records.find((item) => (
      item.url === request.source && (item.projectId ?? null) === normalizedProjectId
    ));
    if (existing) {
      if (request.metadata) {
        const updated: CanvasAssetRecord = {
          ...existing,
          projectId: normalizedProjectId,
          category: request.category,
          name: request.name || existing.name,
          sourceNodeId: request.sourceNodeId ?? existing.sourceNodeId,
          updatedAt: Date.now(),
          metadata: request.metadata,
        };
        await writeWebAsset(updated);
        return { asset: updated, reused: true };
      }
      return { asset: existing, reused: true };
    }
    const now = Date.now();
    const dataUrlMeta = resolveDataUrlMeta(request.source);
    const asset: CanvasAssetRecord = {
      id: `web-${now}-${Math.random().toString(36).slice(2, 8)}`,
      projectId: normalizedProjectId,
      url: request.source,
      mediaType: request.mediaType,
      category: request.category,
      name: request.name || `${request.mediaType}-${now}`,
      size: dataUrlMeta.size,
      mimeType: dataUrlMeta.mimeType,
      path: request.source,
      sourceNodeId: request.sourceNodeId,
      createdAt: now,
      updatedAt: now,
      metadata: request.metadata ?? null,
    };
    await writeWebAsset(asset);
    return { asset, reused: false };
  }

  return await invoke<SaveCanvasAssetResult>('save_canvas_asset', { request });
}

export async function revealManagedMediaInFolder(source: string): Promise<void> {
  if (!isTauri()) {
    throw new Error('网页版不能打开本地资源管理器。');
  }
  await invoke('reveal_canvas_media_in_folder', { source });
}

export async function removeCanvasAssetRecord(projectId: string, assetId: string): Promise<void> {
  if (isTauri()) {
    await invoke('remove_canvas_asset_record', { projectId, assetId });
    return;
  }
  const db = await openWebAssetDb();
  try {
    await new Promise<void>((resolve, reject) => {
      const transaction = db.transaction(WEB_ASSET_STORE, 'readwrite');
      const store = transaction.objectStore(WEB_ASSET_STORE);
      const request = store.get(assetId);
      request.onsuccess = () => {
        if (request.result?.projectId === projectId) store.delete(assetId);
      };
      transaction.oncomplete = () => resolve();
      transaction.onabort = () => reject(transaction.error);
    });
    const legacy = readLegacyWebAssets();
    const next = legacy.filter((item) => item.id !== assetId || item.projectId !== projectId);
    if (next.length !== legacy.length) localStorage.setItem(WEB_ASSET_LIBRARY_KEY, JSON.stringify(next));
  } finally {
    db.close();
  }
}

export async function updateCanvasAssetCategory(
  source: string,
  category: CanvasAssetCategory
): Promise<CanvasAssetRecord> {
  if (!isTauri()) {
    const records = await readWebAssets();
    const now = Date.now();
    const matched = records.find((item) => (
      item.id === source || item.url === source || item.path === source
    ));
    if (!matched) {
      throw new Error('Asset not found');
    }
    const updated: CanvasAssetRecord = {
      ...matched,
      category,
      updatedAt: now,
    };
    await writeWebAsset(updated);
    return updated;
  }

  return await invoke<CanvasAssetRecord>('update_canvas_asset_category', { source, category });
}
