import { isTauri } from '@tauri-apps/api/core';
import { loadImageSourceAsDataUrl } from '@/commands/image';
import { blobToDataUrl, loadImageElement, prepareNativeNodeImage, prepareNodeImage } from '@/features/canvas/application/imageData';
import i18n from '@/i18n';

export type ImageResultIssue = 'download' | 'timeout' | 'access' | 'format' | 'save' | 'expired' | 'invalid';
export class ImageResultError extends Error {
  constructor(readonly issue: ImageResultIssue) {
    super(i18n.t(`dramaStudio.imageResult.${issue}`));
  }
}

type Result = { source: string; prompt: string; model: string };
type Target = { id: string; projectId: string; sceneId: string };
const lifetime = 6 * 60 * 60 * 1000;
// Keep signed URLs out of persisted queue items, project snapshots and error messages.
const results = new Map<string, Target & Result & { expires: number; timer: ReturnType<typeof setTimeout> }>();

export function forgetImageResult(id: string) {
  clearTimeout(results.get(id)?.timer);
  results.delete(id);
}

export function imageResultAvailable(task: { id: string; projectId: string; sceneId?: string }) {
  const entry = results.get(task.id);
  return !!entry && entry.expires > Date.now() && entry.projectId === task.projectId && entry.sceneId === task.sceneId;
}

function resultUrl(raw: string) {
  try {
    const url = new URL(raw);
    if (/^https?:$/.test(url.protocol) && !url.username && !url.password
      && !/^(asset\.localhost|localhost$|127\.|0\.|\[::1\]$)/i.test(url.hostname)) return url.href;
  } catch { /* Provider returned a non-URL. */ }
  throw new ImageResultError('invalid');
}

function classify(reason: unknown): ImageResultError {
  if (reason instanceof ImageResultError) return reason;
  const text = String(reason);
  if (/timeout|timed out|超时/i.test(text)) return new ImageResultError('timeout');
  if (/status (401|403|404|410)\b/.test(text)) return new ImageResultError('access');
  if (/persist|images dir|write|disk|directory|permission/i.test(text)) return new ImageResultError('save');
  if (/dimensions|decode|format|preview|图片加载失败/i.test(text)) return new ImageResultError('format');
  return new ImageResultError('download');
}

async function readWebResult(url: string) {
  const response = await fetch(url, {
    method: 'GET', credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'no-store',
    signal: AbortSignal.timeout(60_000), headers: { Accept: 'image/png,image/jpeg,image/webp,image/*' },
  });
  if (!response.ok) throw new Error(`status ${response.status}`);
  return blobToDataUrl(await response.blob());
}

// Decode before persistence: a CDN can return an error page even with HTTP 200.
async function decodeResult(data: string) {
  try {
    const image = await loadImageElement(data);
    if (!image.naturalWidth || !image.naturalHeight) throw new ImageResultError('format');
    if (!isTauri()) return await prepareNodeImage(data);
    // Re-encode files the native decoder cannot read, including mislabeled formats.
    const canvas = document.createElement('canvas');
    canvas.width = image.naturalWidth;
    canvas.height = image.naturalHeight;
    const context = canvas.getContext('2d');
    if (!context) throw new ImageResultError('format');
    context.drawImage(image, 0, 0);
    const png = canvas.toDataURL('image/png');
    if (!png.startsWith('data:image/png;')) throw new ImageResultError('format');
    return await prepareNativeNodeImage(png);
  } catch (reason) {
    throw new ImageResultError(classify(reason).issue === 'save' ? 'save' : 'format');
  }
}

async function retrieve(url: string) {
  const desktop = isTauri();
  try {
    return desktop ? await prepareNativeNodeImage(url) : await decodeResult(await readWebResult(url));
  } catch (reason) {
    const first = classify(reason);
    if (first.issue === 'save' || first.issue === 'access') throw first;
    // Retry the result GET once, never the paid generation request.
    await new Promise(resolve => setTimeout(resolve, 1200));
    try {
      const data = desktop ? await loadImageSourceAsDataUrl(url) : await readWebResult(url);
      return await decodeResult(data);
    } catch (retry) {
      throw classify(retry);
    }
  }
}

// Some adapters return a JSON array even for a single output slot.
function primarySource(raw: string) {
  const value = raw.trim();
  if (!value.startsWith('[')) return value;
  try {
    const items: unknown = JSON.parse(value);
    if (Array.isArray(items)) {
      for (const item of items) {
        const source = typeof item === 'string' ? item : item?.url ?? item?.imageUrl;
        if (typeof source === 'string' && /^(https?:\/\/|data:image\/)/i.test(source.trim())) return source.trim();
      }
    }
  } catch { /* Never treat a malformed response as a file path. */ }
  throw new ImageResultError('invalid');
}

async function prepareSingle(source: string, model: string) {
  if (!source || (model.startsWith('jik/') && !/^data:image\/(png|jpeg|webp|gif|bmp|avif);base64,/i.test(source))) {
    throw new ImageResultError('invalid');
  }
  try { return await prepareNodeImage(source); }
  catch { throw new ImageResultError('format'); }
}

export async function prepareAssetResult(raw: string, model: string) {
  const source = primarySource(raw);
  if (/^https?:\/\//i.test(source) && !/^https?:\/\/asset\.localhost\//i.test(source)) {
    return retrieve(resultUrl(source));
  }
  return prepareSingle(source, model);
}

export async function prepareShotResult(target: Target, result?: Result) {
  if (result) {
    const source = primarySource(result.source);
    if (!/^https?:\/\//i.test(source) || /^https?:\/\/asset\.localhost\//i.test(source)) {
      return { ...result, image: await prepareSingle(source, result.model) };
    }
    const url = resultUrl(source);
    forgetImageResult(target.id);
    results.set(target.id, { ...target, ...result, source: url, expires: Date.now() + lifetime,
      timer: setTimeout(() => forgetImageResult(target.id), lifetime) });
  }
  const entry = results.get(target.id);
  if (!entry || !imageResultAvailable(target)) throw new ImageResultError('expired');
  return { model: entry.model, prompt: entry.prompt, image: await retrieve(entry.source) };
}
