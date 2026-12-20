import type { ExtraParamDefinition, ImageModelDefinition } from './types';

type Params = Record<string, unknown>;

export function qualityParam(values: string[], defaultValue: string): ExtraParamDefinition {
  return {
    key: 'quality', type: 'enum', defaultValue, label: 'Quality', labelKey: 'modelParams.quality',
    options: values.map(value => ({ value, label: value, labelKey: `modelParams.levels.${value}` })),
  };
}

export function grsaiQualityParam(name: string) {
  if (!/^gpt-image-2\.[56]-(flare|sunburst)$/.test(name)) return undefined;
  const levels = ['auto', 'low', 'medium', 'high'];
  if (name === 'gpt-image-2.5-sunburst') levels.push('xhigh', 'max');
  return qualityParam(levels, 'auto');
}

export function qualityValue(definition: ExtraParamDefinition | undefined, value: unknown) {
  return definition?.options?.find(option => option.value === value)?.value ?? definition?.defaultValue;
}

export function imageQuality(model: ImageModelDefinition, params?: Params) {
  const field = model.extraParamsSchema?.find(item => item.key === 'quality' && item.type === 'enum');
  if (!field?.options || field.options.length < 2) return undefined;
  if (field.requiresVariant && params?.[field.requiresVariant.key] !== field.requiresVariant.value) return undefined;
  return { options: field.options, value: qualityValue(field, params?.quality) };
}

export function imageQualityVariant(model: ImageModelDefinition) {
  if (!model.extraParamsSchema?.some(field => field.key === 'quality')) return undefined;
  return model.extraParamsSchema.find(field => ['mart_model_variant', 'runninghub_model_variant'].includes(field.key));
}

export function normalizeImageQuality(model: ImageModelDefinition, params: Params) {
  if (model.providerId === 'custom-huayi') {
    const result = { ...params };
    for (const key of ['quality', 'output_format']) {
      const field = model.extraParamsSchema?.find(item => item.key === key);
      if (field) result[key] = qualityValue(field, params[key]);
      else delete result[key];
    }
    return result;
  }
  if (model.providerId.startsWith('custom-')) return params;
  const result = { ...params };
  const quality = imageQuality(model, params);
  if (quality) result.quality = quality.value;
  else delete result.quality;
  return result;
}

export function resetImageSelection(params?: Params) {
  const result = { ...params };
  delete result.quality;
  delete result.runninghub_model_variant;
  delete result.mart_model_variant;
  return result;
}
