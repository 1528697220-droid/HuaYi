import { apiRequest, jsonBody } from './http';

export interface DurationCodeDto {
  id: number;
  code: string;
  seconds: number;
  is_used: boolean;
  used_by_user_id: number | null;
  used_at: string | null;
  expires_at: string | null;
  disabled: boolean;
  created_at: string;
}

export function listDurationCodesApi(token: string): Promise<DurationCodeDto[]> {
  return apiRequest('/api/admin/duration-codes', { token });
}

export function createDurationCodeApi(
  token: string,
  payload: { code?: string; minutes: number }
): Promise<DurationCodeDto> {
  return apiRequest('/api/admin/duration-codes', {
    method: 'POST',
    token,
    body: jsonBody(payload),
  });
}

export function disableDurationCodeApi(token: string, codeId: number): Promise<DurationCodeDto> {
  return apiRequest(`/api/admin/duration-codes/${codeId}/disable`, {
    method: 'POST',
    token,
  });
}

