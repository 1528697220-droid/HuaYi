import { apiRequest, jsonBody } from './http';
import type { SubjectAssetItem } from '@/features/canvas/domain/canvasNodes';

export interface ScriptAssetsResponse {
  assetsList: SubjectAssetItem[];
}

export function extractScriptAssetsApi(scriptText: string): Promise<ScriptAssetsResponse> {
  return apiRequest('/api/script-assets/extract', {
    method: 'POST',
    body: jsonBody({ scriptText }),
  });
}
