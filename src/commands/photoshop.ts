import { isTauri } from '@tauri-apps/api/core';
import { open } from '@tauri-apps/plugin-dialog';

import {
  openImageInPhotoshop,
  prepareImageSourceForPhotoshop,
} from '@/commands/image';
import { useSettingsStore } from '@/stores/settingsStore';

export interface SendImageToPhotoshopResult {
  imagePath: string;
  photoshopPath: string;
}

function getErrorMessage(error: unknown): string {
  if (error instanceof Error) {
    return error.message;
  }
  return String(error ?? '');
}

async function pickPhotoshopExecutable(): Promise<string | null> {
  const selected = await open({
    title: '选择 Photoshop.exe',
    directory: false,
    multiple: false,
    filters: [
      {
        name: 'Photoshop 程序',
        extensions: ['exe'],
      },
    ],
  });

  if (!selected || Array.isArray(selected)) {
    return null;
  }

  return selected.trim() || null;
}

export async function sendImageSourceToPhotoshop(
  source: string,
  suggestedFileName?: string
): Promise<SendImageToPhotoshopResult | null> {
  if (!isTauri()) {
    throw new Error('发送到 Photoshop 仅支持桌面版应用');
  }

  const imagePath = await prepareImageSourceForPhotoshop(source, suggestedFileName);
  const settings = useSettingsStore.getState();
  const configuredPath = settings.photoshopExecutablePath.trim();

  let photoshopPath: string;
  try {
    photoshopPath = await openImageInPhotoshop(imagePath, configuredPath || null);
  } catch (error) {
    const message = getErrorMessage(error);
    if (message !== 'PHOTOSHOP_NOT_FOUND' && message !== 'SAVED_PATH_INVALID') {
      throw error;
    }

    const selectedPath = await pickPhotoshopExecutable();
    if (!selectedPath) {
      return null;
    }

    photoshopPath = await openImageInPhotoshop(imagePath, selectedPath);
  }

  useSettingsStore.getState().setPhotoshopExecutablePath(photoshopPath);
  return {
    imagePath,
    photoshopPath,
  };
}
