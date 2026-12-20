export type CanvasAssetType = 'image' | 'video' | 'audio';
export type CanvasAssetLibraryCategory = 'role' | 'scene' | 'tool' | 'audio' | 'other';

export interface PersistedCanvasAsset {
  url: string;
  type: CanvasAssetType;
  name: string;
  size: number;
  mimeType: string;
  path?: string;
  category?: CanvasAssetLibraryCategory | string;
  metadata?: Record<string, unknown>;
}

const MAX_BROWSER_PERSISTENT_ASSET_BYTES = 24 * 1024 * 1024;

export function readFileAsPersistentAsset(
  file: File,
  type: CanvasAssetType
): Promise<PersistedCanvasAsset> {
  if (file.size > MAX_BROWSER_PERSISTENT_ASSET_BYTES) {
    return Promise.reject(new Error(
      `素材文件过大：${formatAssetSize(file.size)}。网页版当前建议单个素材不超过 ${formatAssetSize(MAX_BROWSER_PERSISTENT_ASSET_BYTES)}，大视频请等后续接入本地文件夹/后端素材库。`
    ));
  }

  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      if (!result) {
        reject(new Error('文件读取失败，未得到可保存的素材数据。'));
        return;
      }
      resolve({
        url: result,
        type,
        name: file.name || resolveFallbackAssetName(type, file.type),
        size: file.size,
        mimeType: file.type,
      });
    };
    reader.onerror = () => reject(new Error('文件读取失败，请重新选择素材。'));
    reader.readAsDataURL(file);
  });
}

export function formatAssetSize(size: number): string {
  if (!Number.isFinite(size) || size <= 0) {
    return '未知大小';
  }
  if (size < 1024) {
    return `${size} B`;
  }
  if (size < 1024 * 1024) {
    return `${(size / 1024).toFixed(1)} KB`;
  }
  return `${(size / 1024 / 1024).toFixed(1)} MB`;
}

function resolveFallbackAssetName(type: CanvasAssetType, mimeType: string): string {
  const extension = mimeType.split('/')[1]?.split('+')[0] || resolveDefaultExtension(type);
  return `local-${type}-${Date.now()}.${extension}`;
}

function resolveDefaultExtension(type: CanvasAssetType): string {
  if (type === 'image') return 'png';
  if (type === 'video') return 'mp4';
  return 'mp3';
}
