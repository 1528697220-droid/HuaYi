import { isTauri } from '@tauri-apps/api/core';
import { saveImageSourceWithDialog } from '@/commands/image';
import { imageUrlToDataUrl } from './imageData';

function resolveImageExtensionFromMimeType(mimeTypeInput: string): string {
  const mimeType = mimeTypeInput.toLowerCase();
  if (mimeType.includes('jpeg') || mimeType.includes('jpg')) return 'jpg';
  if (mimeType.includes('webp')) return 'webp';
  if (mimeType.includes('gif')) return 'gif';
  if (mimeType.includes('bmp')) return 'bmp';
  if (mimeType.includes('svg')) return 'svg';
  if (mimeType.includes('avif')) return 'avif';
  return 'png';
}

function replaceFileExtension(fileName: string, extension: string): string {
  const safeExtension = extension.replace(/^\.+/u, '') || 'png';
  return fileName.replace(/\.[a-z0-9]+$/iu, '') + `.${safeExtension}`;
}

function sanitizeDownloadBaseName(name: string): string {
  return name.trim().replace(/[\\/:*?"<>|]+/g, '-').replace(/\s+/g, ' ').replace(/^\.+|\.+$/g, '');
}

async function resolveImageDownloadDataUrl(source: string): Promise<string> {
  const dataUrl = source.startsWith('data:')
    ? source
    : await imageUrlToDataUrl(source);
  if (!/^data:image\/[^;,]+;base64,/iu.test(dataUrl) || dataUrl.length < 64) {
    throw new Error('Downloaded image data is empty or invalid');
  }
  return dataUrl;
}

function resolveImageExtensionFromDataUrl(dataUrl: string): string {
  const match = /^data:([^;,]+)/iu.exec(dataUrl);
  return resolveImageExtensionFromMimeType(match?.[1] ?? '');
}

function dataUrlToBlob(dataUrl: string): Blob {
  const match = /^data:([^;,]+)?(;base64)?,(.*)$/iu.exec(dataUrl);
  if (!match) {
    throw new Error('Invalid image data URL');
  }

  const mimeType = match[1] || 'image/png';
  const isBase64 = Boolean(match[2]);
  const payload = match[3] || '';
  const binary = isBase64 ? window.atob(payload) : decodeURIComponent(payload);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  const blob = new Blob([bytes], { type: mimeType });
  if (blob.size <= 0) {
    throw new Error('Image download blob is empty');
  }
  return blob;
}

async function downloadImageInBrowser(source: string, fileName: string): Promise<void> {
  const dataUrl = await resolveImageDownloadDataUrl(source);
  const resolvedFileName = replaceFileExtension(fileName, resolveImageExtensionFromDataUrl(dataUrl));
  const objectUrl = URL.createObjectURL(dataUrlToBlob(dataUrl));
  try {
    const link = document.createElement('a');
    link.href = objectUrl;
    link.download = resolvedFileName;
    link.rel = 'noopener';
    link.style.display = 'none';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  } finally {
    window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
  }
}

export async function downloadNodeImage(source: string, name: string) {
  const fileName = sanitizeDownloadBaseName(name) || '图像';
  if (isTauri()) {
    const extension = source.startsWith('data:')
      ? resolveImageExtensionFromDataUrl(source)
      : /\.(png|jpe?g|webp|gif|bmp|svg|avif)$/i.exec(source.split(/[?#]/, 1)[0])?.[1]?.toLowerCase() || 'png';
    await saveImageSourceWithDialog(source, replaceFileExtension(fileName, extension), extension);
  } else {
    await downloadImageInBrowser(source, fileName);
  }
}
