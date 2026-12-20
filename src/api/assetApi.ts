import { apiRequest, jsonBody } from './http';
import type { CanvasAssetType, PersistedCanvasAsset } from '@/features/canvas/assets/persistentAssets';
import { listCanvasAssets } from '@/commands/assetLibrary';

export interface UploadedAssetDto {
  url: string;
  type: CanvasAssetType;
  name: string;
  size: number;
  mime_type: string;
  path: string;
}

export interface AssetItemDto extends UploadedAssetDto {
  updated_at: number;
  category: string;
}

export function listAssetsApi(token: string, assetType?: CanvasAssetType): Promise<AssetItemDto[]> {
  if (!token || token === 'dev-local-token') {
    return listCanvasAssets().then((items) => items
      .filter((item) => item.mediaType === 'image' || item.mediaType === 'video' || item.mediaType === 'audio')
      .filter((item) => !assetType || item.mediaType === assetType)
      .map((item) => ({
        url: item.url,
        type: item.mediaType as CanvasAssetType,
        name: item.name,
        size: item.size,
        mime_type: item.mimeType,
        path: item.path,
        updated_at: item.updatedAt,
        category: item.category,
      })));
  }
  const query = assetType ? `?asset_type=${encodeURIComponent(assetType)}` : '';
  return apiRequest(`/api/assets${query}`, { token });
}

export function renameAssetApi(
  token: string,
  assetPath: string,
  name: string
): Promise<AssetItemDto> {
  return apiRequest(`/api/assets/${assetPath.split('/').map(encodeURIComponent).join('/')}`, {
    method: 'PATCH',
    token,
    body: jsonBody({ name }),
  });
}

export function deleteAssetApi(token: string, assetPath: string): Promise<void> {
  return apiRequest(`/api/assets/${assetPath.split('/').map(encodeURIComponent).join('/')}`, {
    method: 'DELETE',
    token,
  });
}

export function updateAssetCategoryApi(
  token: string,
  assetPath: string,
  category: string
): Promise<AssetItemDto> {
  return apiRequest(`/api/assets/${assetPath.split('/').map(encodeURIComponent).join('/')}/category`, {
    method: 'PATCH',
    token,
    body: jsonBody({ category }),
  });
}

export function uploadAssetApi(
  token: string,
  file: File,
  assetType: CanvasAssetType
): Promise<UploadedAssetDto> {
  const formData = new FormData();
  formData.append('file', file);
  return apiRequest(`/api/assets/upload?asset_type=${encodeURIComponent(assetType)}`, {
    method: 'POST',
    token,
    body: formData,
  });
}

export function uploadedAssetToPersistentAsset(asset: UploadedAssetDto): PersistedCanvasAsset {
  return {
    url: asset.url,
    type: asset.type,
    name: asset.name,
    size: asset.size,
    mimeType: asset.mime_type,
    path: asset.path,
  };
}

