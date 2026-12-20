import type { ImageModelDefinition } from '../../types';
import { jikCatalog, jikImageRatios, jikFamilyOptions } from './spec';

export function createJikImage(family: string, displayName = family): ImageModelDefinition {
  const model = jikFamilyOptions(family);
  const first = model.providerModelIds[0];
  return {
    ...model, displayName, mediaType: 'image', defaultAspectRatio: '1:1',
    aspectRatios: jikImageRatios(first).map(value => ({ value, label: value })),
    inputLimits: { maxImages: jikCatalog[first].maxImages ?? undefined },
  };
}
