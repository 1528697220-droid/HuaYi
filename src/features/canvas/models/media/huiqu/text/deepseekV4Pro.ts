import type { TextModelDefinition } from '../../../types';

export const HUIQU_DEEPSEEK_V4_PRO_MODEL_ID = 'mart/deepseek-v4-pro';

export const textModel: TextModelDefinition = {
  id: HUIQU_DEEPSEEK_V4_PRO_MODEL_ID,
  providerModelIds: ['deepseek-v4-pro'],
  mediaType: 'text',
  displayName: 'deepseek-v4-pro',
  providerId: 'mart',
  description: 'MART / APIMart · DeepSeek V4 Pro 文本生成',
  eta: '15s',
  expectedDurationMs: 15000,
  resolveRequest: () => ({
    requestModel: 'deepseek-v4-pro',
    modeLabel: '文本生成',
  }),
};
