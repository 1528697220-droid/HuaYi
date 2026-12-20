import type { TextModelDefinition } from '../../../types';

export const GRSAI_GPT_55_MODEL_ID = 'grsai/gpt-5.5';

export const textModel: TextModelDefinition = {
  id: GRSAI_GPT_55_MODEL_ID,
  providerModelIds: ['gpt-5.5'],
  mediaType: 'text',
  displayName: 'gpt-5.5',
  providerId: 'grsai',
  description: 'Grsai · Chat API 文本生成',
  eta: '15s',
  expectedDurationMs: 15000,
  defaultExtraParams: {
    custom_provider_base_url: 'https://grsaiapi.com/v1',
    custom_provider_media_type: 'text',
    custom_provider_request_model: 'gpt-5.5',
  },
  resolveRequest: () => ({
    requestModel: 'grsai/gpt-5.5',
    modeLabel: '文本生成',
  }),
};
