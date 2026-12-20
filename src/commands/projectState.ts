import { invoke, isTauri } from '@tauri-apps/api/core';

export interface ProjectSummaryRecord {
  id: string;
  name: string;
  createdAt: number;
  updatedAt: number;
  nodeCount: number;
  isDrama?: boolean;
}

export interface ProjectRecord {
  id: string;
  name: string;
  createdAt: number;
  updatedAt: number;
  nodeCount: number;
  isDrama?: boolean;
  nodesJson: string;
  edgesJson: string;
  viewportJson: string;
  historyJson: string;
}

const WEB_STORAGE_KEY = 'suifeng-canvas:web-project-records:v1';
const WEB_DB_NAME = 'suifeng-canvas-web-projects';
const WEB_DB_VERSION = 2;
const WEB_PROJECT_STORE_NAME = 'project-records';
const WEB_IMAGE_ASSET_STORE_NAME = 'image-assets';
const WEB_IMAGE_ASSET_REF_PREFIX = '__web_image_asset__:';
const WEB_LAST_BACKUP_ID_PREFIX = '__last_canvas_backup__:';
const WEB_DELETED_PROJECT_IDS_KEY = 'suifeng-canvas:deleted-project-ids:v1';

type ProjectRecordMap = Record<string, ProjectRecord>;

interface WebImageAssetRecord {
  id: string;
  dataUrl: string;
  updatedAt: number;
}

let webDbPromise: Promise<IDBDatabase | null> | null = null;
let webStorageMigrationPromise: Promise<void> | null = null;

function readWebRecords(): ProjectRecordMap {
  if (typeof localStorage === 'undefined') {
    return {};
  }
  try {
    const raw = localStorage.getItem(WEB_STORAGE_KEY);
    if (!raw) {
      return {};
    }
    const parsed = JSON.parse(raw) as ProjectRecordMap;
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch (error) {
    console.warn('[web-preview] failed to read project records', error);
    return {};
  }
}

function writeWebRecords(records: ProjectRecordMap): void {
  if (typeof localStorage === 'undefined') {
    return;
  }
  localStorage.setItem(WEB_STORAGE_KEY, JSON.stringify(records));
}

function readDeletedWebProjectIds(): Set<string> {
  if (typeof localStorage === 'undefined') {
    return new Set();
  }
  try {
    const raw = localStorage.getItem(WEB_DELETED_PROJECT_IDS_KEY);
    if (!raw) {
      return new Set();
    }
    const parsed = JSON.parse(raw) as unknown;
    return new Set(Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === 'string') : []);
  } catch (error) {
    console.warn('[web-preview] failed to read deleted project ids', error);
    return new Set();
  }
}

function writeDeletedWebProjectIds(projectIds: Set<string>): void {
  if (typeof localStorage === 'undefined') {
    return;
  }
  localStorage.setItem(WEB_DELETED_PROJECT_IDS_KEY, JSON.stringify(Array.from(projectIds)));
}

function markWebProjectDeleted(projectId: string): void {
  const deletedIds = readDeletedWebProjectIds();
  deletedIds.add(projectId);
  writeDeletedWebProjectIds(deletedIds);
}

function unmarkWebProjectDeleted(projectId: string): void {
  const deletedIds = readDeletedWebProjectIds();
  if (!deletedIds.delete(projectId)) {
    return;
  }
  writeDeletedWebProjectIds(deletedIds);
}

function openWebProjectDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') {
    return Promise.resolve(null);
  }

  if (webDbPromise) {
    return webDbPromise;
  }

  webDbPromise = new Promise((resolve) => {
    const request = indexedDB.open(WEB_DB_NAME, WEB_DB_VERSION);

    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(WEB_PROJECT_STORE_NAME)) {
        db.createObjectStore(WEB_PROJECT_STORE_NAME, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(WEB_IMAGE_ASSET_STORE_NAME)) {
        db.createObjectStore(WEB_IMAGE_ASSET_STORE_NAME, { keyPath: 'id' });
      }
    };

    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => {
        db.close();
        webDbPromise = null;
      };
      resolve(db);
    };

    request.onerror = () => {
      console.warn('[web-preview] failed to open IndexedDB project store', request.error);
      webDbPromise = null;
      resolve(null);
    };

    request.onblocked = () => {
      console.warn('[web-preview] IndexedDB project store upgrade is blocked');
    };
  });

  return webDbPromise;
}

function runWebProjectTransaction<T>(
  mode: IDBTransactionMode,
  task: (store: IDBObjectStore) => IDBRequest<T> | void
): Promise<T | undefined> {
  return openWebProjectDb().then(
    (db) =>
      new Promise<T | undefined>((resolve, reject) => {
        if (!db) {
          resolve(undefined);
          return;
        }

        let request: IDBRequest<T> | void;
        const transaction = db.transaction(WEB_PROJECT_STORE_NAME, mode);
        const store = transaction.objectStore(WEB_PROJECT_STORE_NAME);

        transaction.oncomplete = () => {
          resolve(request ? request.result : undefined);
        };
        transaction.onerror = () => {
          reject(transaction.error ?? request?.error ?? new Error('IndexedDB transaction failed'));
        };
        transaction.onabort = () => {
          reject(transaction.error ?? request?.error ?? new Error('IndexedDB transaction aborted'));
        };

        try {
          request = task(store);
        } catch (error) {
          transaction.abort();
          reject(error);
        }
      })
  );
}

function runWebStoreTransaction<T>(
  storeName: string,
  mode: IDBTransactionMode,
  task: (store: IDBObjectStore) => IDBRequest<T> | void
): Promise<T | undefined> {
  return openWebProjectDb().then(
    (db) =>
      new Promise<T | undefined>((resolve, reject) => {
        if (!db || !db.objectStoreNames.contains(storeName)) {
          resolve(undefined);
          return;
        }

        let request: IDBRequest<T> | void;
        const transaction = db.transaction(storeName, mode);
        const store = transaction.objectStore(storeName);

        transaction.oncomplete = () => {
          resolve(request ? request.result : undefined);
        };
        transaction.onerror = () => {
          reject(transaction.error ?? request?.error ?? new Error('IndexedDB transaction failed'));
        };
        transaction.onabort = () => {
          reject(transaction.error ?? request?.error ?? new Error('IndexedDB transaction aborted'));
        };

        try {
          request = task(store);
        } catch (error) {
          transaction.abort();
          reject(error);
        }
      })
  );
}

function isWebImageAssetRef(value: string): boolean {
  return value.startsWith(WEB_IMAGE_ASSET_REF_PREFIX);
}

function createWebImageAssetId(dataUrl: string): string {
  let hash = 2166136261;
  for (let index = 0; index < dataUrl.length; index += 1) {
    hash ^= dataUrl.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return `img-${(hash >>> 0).toString(16)}-${dataUrl.length}`;
}

async function putWebImageAsset(dataUrl: string): Promise<string> {
  const id = createWebImageAssetId(dataUrl);
  const record: WebImageAssetRecord = {
    id,
    dataUrl,
    updatedAt: Date.now(),
  };
  await runWebStoreTransaction<IDBValidKey>(WEB_IMAGE_ASSET_STORE_NAME, 'readwrite', (store) =>
    store.put(record)
  );
  return `${WEB_IMAGE_ASSET_REF_PREFIX}${id}`;
}

async function getWebImageAsset(ref: string): Promise<string | null> {
  const id = ref.slice(WEB_IMAGE_ASSET_REF_PREFIX.length);
  if (!id) {
    return null;
  }
  const record = await runWebStoreTransaction<WebImageAssetRecord | undefined>(
    WEB_IMAGE_ASSET_STORE_NAME,
    'readonly',
    (store) => store.get(id) as IDBRequest<WebImageAssetRecord | undefined>
  );
  return record?.dataUrl ?? null;
}

function mapImageFieldsInNodeJson(
  value: unknown,
  mapImageUrl: (imageUrl: string) => Promise<string>
): Promise<unknown> {
  if (Array.isArray(value)) {
    return Promise.all(value.map((item) => mapImageFieldsInNodeJson(item, mapImageUrl)));
  }
  if (!value || typeof value !== 'object') {
    return Promise.resolve(value);
  }
  const record = value as Record<string, unknown>;
  const entries = Object.entries(record);
  return (async () => {
    const next: Record<string, unknown> = {};
    for (const [key, item] of entries) {
      if (
        (
          key === 'imageUrl'
          || key === 'previewImageUrl'
          || key === 'sourceUrl'
          || key === 'thumbUrl'
          || key === 'localPath'
          || key === 'sourceImageUrl'
          || key === 'videoUrl'
          || key === 'remoteVideoUrl'
          || key === 'voiceUrl'
        )
        && typeof item === 'string'
        && item.trim()
      ) {
        next[key] = await mapImageUrl(item);
      } else {
        next[key] = await mapImageFieldsInNodeJson(item, mapImageUrl);
      }
    }
    return next;
  })();
}

async function mapImagePoolInHistoryJson(
  value: unknown,
  mapImageUrl: (imageUrl: string) => Promise<string>
): Promise<unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return value;
  }
  const record = value as Record<string, unknown>;
  if (!Array.isArray(record.imagePool)) {
    return value;
  }
  return {
    ...record,
    imagePool: await Promise.all(
      record.imagePool.map(async (item) =>
        typeof item === 'string' && item.trim() ? await mapImageUrl(item) : item
      )
    ),
  };
}

async function encodeWebProjectImageAssets(record: ProjectRecord): Promise<ProjectRecord> {
  const encode = async (imageUrl: string): Promise<string> => {
    if (!imageUrl.startsWith('data:') || isWebImageAssetRef(imageUrl)) {
      return imageUrl;
    }
    return await putWebImageAsset(imageUrl);
  };
  try {
    const nodes = JSON.parse(record.nodesJson) as unknown;
    const history = JSON.parse(record.historyJson) as unknown;
    const [nextNodes, nextHistory] = await Promise.all([
      mapImageFieldsInNodeJson(nodes, encode),
      mapImagePoolInHistoryJson(await mapImageFieldsInNodeJson(history, encode), encode),
    ]);
    return {
      ...record,
      nodesJson: JSON.stringify(nextNodes),
      historyJson: JSON.stringify(nextHistory),
    };
  } catch (error) {
    console.warn('[web-preview] failed to encode image assets', error);
    return record;
  }
}

async function decodeWebProjectImageAssets(record: ProjectRecord): Promise<ProjectRecord> {
  const decode = async (imageUrl: string): Promise<string> => {
    if (!isWebImageAssetRef(imageUrl)) {
      return imageUrl;
    }
    return (await getWebImageAsset(imageUrl)) ?? imageUrl;
  };
  try {
    const nodes = JSON.parse(record.nodesJson) as unknown;
    const history = JSON.parse(record.historyJson) as unknown;
    const [nextNodes, nextHistory] = await Promise.all([
      mapImageFieldsInNodeJson(nodes, decode),
      mapImagePoolInHistoryJson(await mapImageFieldsInNodeJson(history, decode), decode),
    ]);
    return {
      ...record,
      nodesJson: JSON.stringify(nextNodes),
      historyJson: JSON.stringify(nextHistory),
    };
  } catch (error) {
    console.warn('[web-preview] failed to decode image assets', error);
    return record;
  }
}

async function migrateWebRecordsToIndexedDb(): Promise<void> {
  if (webStorageMigrationPromise) {
    return webStorageMigrationPromise;
  }

  webStorageMigrationPromise = (async () => {
    const db = await openWebProjectDb();
    if (!db) {
      return;
    }

    const deletedProjectIds = readDeletedWebProjectIds();
    const records = readWebRecords();
    const entries = Object.values(records).filter((record) => {
      const projectId = record.id.startsWith(WEB_LAST_BACKUP_ID_PREFIX)
        ? record.id.slice(WEB_LAST_BACKUP_ID_PREFIX.length)
        : record.id;
      return !deletedProjectIds.has(projectId);
    });
    if (entries.length === 0) {
      if (typeof localStorage !== 'undefined') {
        localStorage.removeItem(WEB_STORAGE_KEY);
      }
      return;
    }

    await new Promise<void>((resolve, reject) => {
      const transaction = db.transaction(WEB_PROJECT_STORE_NAME, 'readwrite');
      const store = transaction.objectStore(WEB_PROJECT_STORE_NAME);
      for (const record of entries) {
        store.put(record);
      }
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error);
      transaction.onabort = () => reject(transaction.error);
    }).catch((error) => {
      console.warn('[web-preview] failed to migrate localStorage projects to IndexedDB', error);
      throw error;
    });

    if (typeof localStorage !== 'undefined') {
      localStorage.removeItem(WEB_STORAGE_KEY);
    }
  })();

  return webStorageMigrationPromise;
}

async function listWebProjectRecords(): Promise<ProjectRecord[]> {
  await migrateWebRecordsToIndexedDb();
  const deletedProjectIds = readDeletedWebProjectIds();

  try {
    const records = await runWebProjectTransaction<ProjectRecord[]>('readonly', (store) =>
      store.getAll() as IDBRequest<ProjectRecord[]>
    );
    if (records) {
      return records.filter(
        (record) => !record.id.startsWith(WEB_LAST_BACKUP_ID_PREFIX) && !deletedProjectIds.has(record.id)
      );
    }
  } catch (error) {
    console.warn('[web-preview] failed to list IndexedDB project records', error);
  }

  return Object.values(readWebRecords()).filter(
    (record) => !record.id.startsWith(WEB_LAST_BACKUP_ID_PREFIX) && !deletedProjectIds.has(record.id)
  );
}

async function getWebProjectRecord(projectId: string): Promise<ProjectRecord | null> {
  await migrateWebRecordsToIndexedDb();
  const deletedProjectId = projectId.startsWith(WEB_LAST_BACKUP_ID_PREFIX)
    ? projectId.slice(WEB_LAST_BACKUP_ID_PREFIX.length)
    : projectId;
  if (readDeletedWebProjectIds().has(deletedProjectId)) {
    return null;
  }

  try {
    const record = await runWebProjectTransaction<ProjectRecord | undefined>('readonly', (store) =>
      store.get(projectId) as IDBRequest<ProjectRecord | undefined>
    );
    if (record) {
      return await decodeWebProjectImageAssets(record);
    }
  } catch (error) {
    console.warn('[web-preview] failed to get IndexedDB project record', error);
  }

  const fallback = readWebRecords()[projectId] ?? null;
  return fallback ? await decodeWebProjectImageAssets(fallback) : null;
}

async function putWebProjectRecord(record: ProjectRecord): Promise<void> {
  unmarkWebProjectDeleted(
    record.id.startsWith(WEB_LAST_BACKUP_ID_PREFIX)
      ? record.id.slice(WEB_LAST_BACKUP_ID_PREFIX.length)
      : record.id
  );
  const encodedRecord = await encodeWebProjectImageAssets(record);
  try {
    const result = await runWebProjectTransaction<IDBValidKey>('readwrite', (store) =>
      store.put(encodedRecord)
    );
    if (result !== undefined) {
      return;
    }
  } catch (error) {
    console.warn('[web-preview] failed to persist IndexedDB project record', error);
  }

  const records = readWebRecords();
  records[encodedRecord.id] = encodedRecord;
  writeWebRecords(records);
}

export async function upsertLastCanvasBackup(record: ProjectRecord): Promise<void> {
  if (isTauri()) {
    return;
  }
  await putWebProjectRecord({
    ...record,
    id: `${WEB_LAST_BACKUP_ID_PREFIX}${record.id}`,
  });
}

export async function getLastCanvasBackup(projectId: string): Promise<ProjectRecord | null> {
  if (isTauri()) {
    return null;
  }
  const backup = await getWebProjectRecord(`${WEB_LAST_BACKUP_ID_PREFIX}${projectId}`);
  return backup
    ? {
      ...backup,
      id: projectId,
    }
    : null;
}

async function deleteWebProjectRecord(projectId: string): Promise<void> {
  markWebProjectDeleted(projectId);
  const records = readWebRecords();
  delete records[projectId];
  delete records[`${WEB_LAST_BACKUP_ID_PREFIX}${projectId}`];
  writeWebRecords(records);

  try {
    await runWebProjectTransaction<undefined>('readwrite', (store) => {
      store.delete(projectId);
      store.delete(`${WEB_LAST_BACKUP_ID_PREFIX}${projectId}`);
    });
    return;
  } catch (error) {
    console.warn('[web-preview] failed to delete IndexedDB project record', error);
  }
}

function legacyDramaProject(record: ProjectRecord): boolean {
  const hasWorkflow = (nodes: unknown) => Array.isArray(nodes) && nodes.some(node =>
    node?.type === 'scriptInputNode' && !!node.data?.dramaWorkflow);
  try {
    if (record.nodesJson.includes('"dramaWorkflow"') && hasWorkflow(JSON.parse(record.nodesJson))) return true;
    if (!record.historyJson.includes('"dramaWorkflow"')) return false;
    const canvases = JSON.parse(record.historyJson)?.canvases;
    return Array.isArray(canvases) && canvases.some(canvas => hasWorkflow(canvas?.nodes));
  } catch { return false; }
}

function toSummary(record: ProjectRecord): ProjectSummaryRecord {
  return {
    id: record.id,
    name: record.name,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
    nodeCount: record.nodeCount,
    isDrama: record.isDrama ?? legacyDramaProject(record),
  };
}

export async function listProjectSummaries(): Promise<ProjectSummaryRecord[]> {
  if (!isTauri()) {
    return (await listWebProjectRecords())
      .map(toSummary)
      .sort((a, b) => b.updatedAt - a.updatedAt);
  }
  return await invoke<ProjectSummaryRecord[]>('list_project_summaries');
}

export async function getProjectRecord(projectId: string): Promise<ProjectRecord | null> {
  if (!isTauri()) {
    return await getWebProjectRecord(projectId);
  }
  return await invoke<ProjectRecord | null>('get_project_record', { projectId });
}

export async function upsertProjectRecord(record: ProjectRecord): Promise<void> {
  if (!isTauri()) {
    await putWebProjectRecord(record);
    return;
  }
  await invoke('upsert_project_record', { record });
}

export async function updateProjectViewportRecord(
  projectId: string,
  viewportJson: string
): Promise<void> {
  if (!isTauri()) {
    const record = await getWebProjectRecord(projectId);
    if (record) {
      await putWebProjectRecord({ ...record, viewportJson });
    }
    return;
  }
  await invoke('update_project_viewport_record', { projectId, viewportJson });
}

export async function renameProjectRecord(
  projectId: string,
  name: string,
  updatedAt: number
): Promise<void> {
  if (!isTauri()) {
    const record = await getWebProjectRecord(projectId);
    if (record) {
      await putWebProjectRecord({ ...record, name, updatedAt });
    }
    return;
  }
  await invoke('rename_project_record', { projectId, name, updatedAt });
}

export async function deleteProjectRecord(projectId: string): Promise<void> {
  if (!isTauri()) {
    await deleteWebProjectRecord(projectId);
    return;
  }
  await invoke('delete_project_record', { projectId });
}
