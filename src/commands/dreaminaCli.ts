import { invoke, isTauri } from '@tauri-apps/api/core';

const TAURI_ONLY_ERROR = '当前不是 Tauri 容器环境，请使用桌面版。';

export interface DreaminaCliStatus {
  installed: boolean;
  commandPath?: string | null;
  loggedIn: boolean;
  userId?: string | null;
  totalCredit?: string | null;
  version?: string | null;
  message: string;
  raw?: string | null;
}

export interface DreaminaCliLoginStartResult {
  status: 'pending' | 'success' | 'failed' | string;
  message: string;
  verificationUri?: string | null;
  userCode?: string | null;
  deviceCode?: string | null;
  commandPath?: string | null;
  raw?: string | null;
}

export interface DreaminaCliCommandResult {
  ok: boolean;
  message: string;
  commandPath?: string | null;
  raw?: string | null;
}

function assertTauri(): void {
  if (!isTauri()) {
    throw new Error(TAURI_ONLY_ERROR);
  }
}

export async function getDreaminaCliStatus(): Promise<DreaminaCliStatus> {
  assertTauri();
  return await invoke<DreaminaCliStatus>('dreamina_cli_status');
}

export async function ensureDreaminaCliInstalled(): Promise<DreaminaCliCommandResult> {
  assertTauri();
  return await invoke<DreaminaCliCommandResult>('dreamina_cli_ensure_installed');
}

export async function startDreaminaCliLogin(force = false): Promise<DreaminaCliLoginStartResult> {
  assertTauri();
  return await invoke<DreaminaCliLoginStartResult>('dreamina_cli_login_start', { force });
}

export async function pollDreaminaCliLogin(deviceCode: string, pollSeconds = 120): Promise<DreaminaCliCommandResult> {
  assertTauri();
  return await invoke<DreaminaCliCommandResult>('dreamina_cli_login_poll', {
    request: {
      deviceCode,
      pollSeconds,
    },
  });
}

export async function logoutDreaminaCli(): Promise<DreaminaCliCommandResult> {
  assertTauri();
  return await invoke<DreaminaCliCommandResult>('dreamina_cli_logout');
}
