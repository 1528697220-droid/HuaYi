import { apiRequest, jsonBody } from './http';

export interface UserDto {
  id: number | string;
  username: string;
  nickname: string | null;
  remaining_seconds: number;
  is_admin: boolean;
  vip_expire_at?: string | null;
}

export interface AuthTokenDto {
  access_token: string;
  token_type: string;
  user: UserDto;
}

export function sendEmailCodeApi(email: string): Promise<{ status: string; message?: string }> {
  return apiRequest('/api/auth/send-code', {
    method: 'POST',
    body: jsonBody({ email }),
  });
}

export function registerApi(payload: {
  username: string;
  password: string;
  email: string;
  code: string;
  nickname?: string;
}): Promise<AuthTokenDto> {
  return apiRequest('/api/auth/register', {
    method: 'POST',
    body: jsonBody(payload),
  });
}

export function loginApi(payload: {
  username: string;
  password: string;
}): Promise<AuthTokenDto> {
  return apiRequest('/api/auth/login', {
    method: 'POST',
    body: jsonBody(payload),
  });
}

export function getMeApi(token: string): Promise<UserDto> {
  return apiRequest('/api/auth/me', { token, cache: 'no-store', signal: AbortSignal.timeout(15000) });
}

// 账号接口只确认令牌归属，模型列表还会通过实际生成网关校验。
export async function checkModelKey(token: string): Promise<void> {
  const result = await apiRequest<{ data: unknown[] }>('/v1/models', {
    token, cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(10000),
  });
  if (!Array.isArray(result?.data)) throw new Error('无法验证模型权限');
}

export function resetPasswordApi(payload: {
  username: string;
  recovery_code: string;
  new_password: string;
}): Promise<{ status: string }> {
  return apiRequest('/api/auth/reset-password', {
    method: 'POST',
    body: jsonBody(payload),
  });
}

export function updateProfileApi(token: string, payload: {
  nickname?: string | null;
}): Promise<UserDto> {
  return apiRequest('/api/auth/me/profile', {
    method: 'PATCH',
    token,
    body: jsonBody(payload),
  });
}

export function changePasswordApi(token: string, payload: {
  current_password: string;
  new_password: string;
}): Promise<{ status: string }> {
  return apiRequest('/api/auth/me/password', {
    method: 'POST',
    token,
    body: jsonBody(payload),
  });
}

export function logoutApi(_token: string): Promise<{ status: string }> {
  return Promise.resolve({ status: 'ok' });
}
