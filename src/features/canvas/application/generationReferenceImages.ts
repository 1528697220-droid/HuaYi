import i18n from '@/i18n';
import { imageUrlToDataUrl, isLikelyLocalImagePath, loadImageElement, resolveImageDisplayUrl } from './imageData';
import type { GenerateImagePayload } from './ports';

// Local upload targets for inline references. These do not set the output resolution.
const MAX_EDGE = 2048;
const MAX_INLINE_CHARS = 1024 * 1024;
// Leave space for JSON fields and the prompt when several images travel in one request.
const GRSAI_INLINE_BUDGET = 896 * 1024;

async function encodeReference(original: string, index: number, limit: number) {
  const encodingError = () => new Error(i18n.t('node.imageEdit.referenceEncodingFailed', { index: index + 1 }));
  const image = await loadImageElement(original).catch(() => { throw encodingError(); });
  const longEdge = Math.max(image.naturalWidth, image.naturalHeight);
  if (longEdge <= MAX_EDGE && original.length <= limit) return original;

  const canvas = document.createElement('canvas');
  const context = canvas.getContext('2d');
  if (!context) throw encodingError();
  let scale = Math.min(1, MAX_EDGE / longEdge);
  while (true) {
    canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
    context.imageSmoothingQuality = 'high';
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    const encoded = canvas.toDataURL('image/webp', 0.9);
    if (encoded === 'data:,') throw encodingError();
    if (encoded.length <= limit) return encoded;
    if (canvas.width === 1 && canvas.height === 1) throw encodingError();
    scale *= 0.75;
  }
}

export async function prepareGenerationReferences(payload: GenerateImagePayload): Promise<GenerateImagePayload> {
  if (!payload.referenceImages?.length) return payload;

  const images: string[] = [];
  const grsaiImage = payload.model.startsWith('grsai/')
    && payload.extraParams?.custom_provider_media_type === 'image';
  const pending: number[] = [];
  for (const source of payload.referenceImages) {
    const url = source.trim();
    if (!url) continue;
    if (/^https?:\/\//i.test(url)) {
      const hostname = new URL(url).hostname;
      if (!/(^|\.)localhost$/.test(hostname) && !['127.0.0.1', '[::1]'].includes(hostname)) {
        images.push(url);
        continue;
      }
    } else if (!isLikelyLocalImagePath(url) && !/^(?:data:|blob:|file:\/\/|asset:\/\/localhost\/|tauri:\/\/localhost\/)/i.test(url)) {
      // Provider asset IDs are resolved by the provider's transport.
      images.push(url);
      continue;
    }
    const encodingError = () => new Error(i18n.t('node.imageEdit.referenceEncodingFailed', { index: images.length + 1 }));
    const original = await imageUrlToDataUrl(url.startsWith('file://') ? resolveImageDisplayUrl(url) : url)
      .catch(() => { throw encodingError(); });
    if (grsaiImage) {
      pending.push(images.length);
      images.push(original);
    } else {
      images.push(await encodeReference(original, images.length, MAX_INLINE_CHARS));
    }
  }
  // Process small references first so a simple mask leaves more room for detailed images.
  pending.sort((a, b) => images[a].length - images[b].length);
  let remaining = GRSAI_INLINE_BUDGET;
  for (const [position, index] of pending.entries()) {
    const limit = Math.floor(remaining / (pending.length - position));
    images[index] = await encodeReference(images[index], index, limit);
    remaining -= images[index].length;
  }
  return { ...payload, referenceImages: images };
}
