import { invoke } from '@tauri-apps/api/core';

export type CliEngine = 'workbuddy' | 'codex';

export interface CliAuthMethod {
  id: string;
  name: string;
}

export interface CliStatus {
  engine: string;
  installed: boolean;
  cliPath?: string | null;
  runtimePath?: string | null;
  version?: string | null;
  loggedIn: boolean;
  accountLabel?: string | null;
  authMethods: CliAuthMethod[];
  message: string;
}

export interface CliModel {
  id: string;
  label: string;
  contextWindow?: number | null;
  maxOutputTokens?: number | null;
}

export interface CliLoginResult {
  loggedIn: boolean;
  accountLabel?: string | null;
  authUrl?: string | null;
  message: string;
}

export function getCliStatus(engine: CliEngine): Promise<CliStatus> {
  return invoke<CliStatus>('cli_agent_status', { engine });
}

export function loginCli(engine: CliEngine, methodId?: string): Promise<CliLoginResult> {
  return invoke<CliLoginResult>('cli_agent_login', { engine, methodId });
}

export function listCliModels(engine: CliEngine): Promise<CliModel[]> {
  return invoke<CliModel[]>('cli_agent_models', { engine });
}

export function chatWithCli(engine: CliEngine, model: string, prompt: string): Promise<string> {
  return invoke<string>('cli_agent_chat', { engine, model, prompt });
}
