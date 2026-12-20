import type { ExtraParamDefinition } from '../../types';

import { qualityParam } from '../../imageQuality';

export const MART_MODEL_VARIANT_PARAM_KEY = 'mart_model_variant';

export const MART_IMAGE_OFFICIAL_VERSION_PARAM: ExtraParamDefinition = {
  key: MART_MODEL_VARIANT_PARAM_KEY,
  label: '模型版本',
  type: 'enum',
  defaultValue: 'standard',
  options: [
    { value: 'standard', label: '标准版' },
    { value: 'official', label: '官方版' },
  ],
};

export const MART_IMAGE_PRO_VERSION_PARAM: ExtraParamDefinition = {
  key: MART_MODEL_VARIANT_PARAM_KEY,
  label: '模型版本',
  type: 'enum',
  defaultValue: 'standard',
  options: [
    { value: 'standard', label: '标准版' },
    { value: 'pro', label: 'Pro 版' },
  ],
};

export const MART_IMAGE_QUALITY_PARAM: ExtraParamDefinition = {
  ...qualityParam(['auto', 'low', 'medium', 'high'], 'medium'),
  requiresVariant: { key: MART_MODEL_VARIANT_PARAM_KEY, value: 'official' },
};

/** GPT Image 2.5 / 2.6 的质量档：官方比 2.0 多了 xhigh、max，并且支持 auto。 */
export const MART_IMAGE_FULL_QUALITY_PARAM = qualityParam(['auto', 'low', 'medium', 'high', 'xhigh', 'max'], 'medium');

export function defaultsFromExtraParamsSchema(
  schema: ExtraParamDefinition[]
): Record<string, boolean | number | string> {
  return Object.fromEntries(
    schema
      .filter((definition) => !definition.requiresVariant && definition.defaultValue !== undefined)
      .map((definition) => [definition.key, definition.defaultValue as boolean | number | string])
  );
}

