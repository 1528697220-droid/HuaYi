import { openGlobalErrorDialog } from '@/features/app/errorDialogEvents';

export interface ResolvedErrorContent {
  message: string;
  details?: string;
}

interface ErrorWithDetails extends Error {
  details?: string;
}

function stringifyUnknown(value: unknown): string | undefined {
  if (value === null || value === undefined) {
    return undefined;
  }

  if (typeof value === 'string') {
    return value;
  }

  if (typeof value === 'number' || typeof value === 'boolean') {
    return String(value);
  }

  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return String(value);
  }
}

function distinctDetails(message: string, details?: string): string | undefined {
  const trimmed = details?.trim();
  if (!trimmed) {
    return undefined;
  }
  // 同一句话不要同时出现在正文和「错误详情」里，否则弹窗会显示两遍
  return trimmed === message.trim() ? undefined : trimmed;
}

export function resolveErrorContent(error: unknown, fallbackMessage: string): ResolvedErrorContent {
  if (error instanceof Error) {
    const errorWithDetails = error as ErrorWithDetails;
    const message = error.message?.trim() || fallbackMessage;
    return {
      message,
      details: distinctDetails(message, stringifyUnknown(errorWithDetails.details)),
    };
  }

  if (typeof error === 'string') {
    const content = error.trim();
    const message = content || fallbackMessage;
    return {
      message,
      // 字符串错误没有额外的栈信息，details 与正文相同，不需要重复展示
      details: undefined,
    };
  }

  if (error && typeof error === 'object') {
    const record = error as Record<string, unknown>;
    const candidate =
      (typeof record.message === 'string' && record.message) ||
      (typeof record.error === 'string' && record.error) ||
      (typeof record.details === 'string' && record.details) ||
      (typeof record.msg === 'string' && record.msg) ||
      '';
    const message = candidate.trim() || fallbackMessage;
    return {
      message,
      details: distinctDetails(message, stringifyUnknown(record)),
    };
  }

  return { message: fallbackMessage };
}

export async function showErrorDialog(
  text: string,
  title: string,
  details?: string,
  copyText?: string
): Promise<void> {
  const content = text.trim();
  if (!content) {
    return;
  }

  openGlobalErrorDialog({
    title,
    message: content,
    details: details?.trim() || undefined,
    copyText: copyText?.trim() || undefined,
  });
}
