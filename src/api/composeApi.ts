import { apiRequest, jsonBody } from './http';
import type { ComposeProjectManifest } from '@/features/canvas/workflow/composeManifest';

export interface ComposeExportMp4Response {
  url: string;
  path: string;
  filename: string;
  size: number;
  duration_seconds: number;
  warnings: string[];
}

export interface ComposeExportJobResponse {
  job_id: string;
  status: string;
  message: string;
}

export interface ComposeExportJobStatusResponse extends ComposeExportJobResponse {
  result: ComposeExportMp4Response | null;
  error: string | null;
  created_at: number;
  updated_at: number;
}

export function createComposeMp4JobApi(
  token: string,
  manifest: ComposeProjectManifest
): Promise<ComposeExportJobResponse> {
  return apiRequest('/api/compose/export-mp4/jobs', {
    method: 'POST',
    token,
    body: jsonBody({ manifest }),
  });
}

export function getComposeMp4JobApi(
  token: string,
  jobId: string
): Promise<ComposeExportJobStatusResponse> {
  return apiRequest(`/api/compose/export-mp4/jobs/${encodeURIComponent(jobId)}`, {
    token,
  });
}

export function listComposeMp4JobsApi(token: string): Promise<ComposeExportJobStatusResponse[]> {
  return apiRequest('/api/compose/export-mp4/jobs', { token });
}

export function exportComposeMp4Api(
  token: string,
  manifest: ComposeProjectManifest
): Promise<ComposeExportMp4Response> {
  return apiRequest('/api/compose/export-mp4', {
    method: 'POST',
    token,
    body: jsonBody({ manifest }),
  });
}
