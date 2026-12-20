import { invoke, isTauri } from '@tauri-apps/api/core';

const TAURI_ONLY_ERROR = '当前不是 Tauri 容器环境，请使用桌面版。';

export interface LibtvCliStatus {
  installed: boolean;
  commandPath?: string | null;
  version?: string | null;
  loggedIn: boolean;
  nickname?: string | null;
  accountName?: string | null;
  projectUuid?: string | null;
  message: string;
}

export interface LibtvCliCommandResult {
  ok: boolean;
  message: string;
  commandPath?: string | null;
}

function assertTauri(): void {
  if (!isTauri()) {
    throw new Error(TAURI_ONLY_ERROR);
  }
}

export async function getLibtvCliStatus(): Promise<LibtvCliStatus> {
  assertTauri();
  return await invoke<LibtvCliStatus>('libtv_cli_status');
}

export async function openLibtvCliLogin(): Promise<LibtvCliCommandResult> {
  assertTauri();
  return await invoke<LibtvCliCommandResult>('libtv_cli_login_open');
}
