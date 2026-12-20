import type { DramaImageOptions } from '@/features/canvas/domain/canvasNodes';
import type { ImageModelDefinition } from '@/features/canvas/models/types';
import { imageQualityVariant, normalizeImageQuality } from '@/features/canvas/models/imageQuality';

export function dramaImageParams(model: ImageModelDefinition, options?: DramaImageOptions) {
  const params = { ...model.defaultExtraParams };
  const variant = imageQualityVariant(model);
  if (variant?.options?.some(item => item.value === options?.variant)) params[variant.key] = options?.variant;
  if (options?.quality && !model.providerId.startsWith('custom-')) params.quality = options.quality;
  return normalizeImageQuality(model, params);
}
