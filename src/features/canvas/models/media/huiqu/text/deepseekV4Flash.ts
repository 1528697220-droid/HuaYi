import type { TextModelDefinition } from '../../../types';

export const HUIQU_DEEPSEEK_V4_FLASH_MODEL_ID = 'mart/deepseek-v4-flash';

export const textModel: TextModelDefinition = {
  id: HUIQU_DEEPSEEK_V4_FLASH_MODEL_ID,
  providerModelIds: ['deepseek-v4-flash'],
  mediaType: 'text',
  displayName: 'deepseek-v4-flash',
  providerId: 'mart',
  description: 'MART / APIMart · DeepSeek V4 Flash 文本生成',
  eta: '15s',
  expectedDurationMs: 15000,
  resolveRequest: () => ({
    requestModel: 'deepseek-v4-flash',
    modeLabel: '文本生成',
  }),
};
