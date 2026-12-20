import type { TextModelDefinition } from '../../../types';

export const GRSAI_GEMINI_35_FLASH_MODEL_ID = 'grsai/gemini-3.5-flash';

export const textModel: TextModelDefinition = {
  id: GRSAI_GEMINI_35_FLASH_MODEL_ID,
  providerModelIds: ['gemini-3.5-flash'],
  mediaType: 'text',
  displayName: 'gemini-3.5-flash',
  providerId: 'grsai',
  description: 'Grsai · Gemini 3.5 Flash 文本生成',
  eta: '15s',
  expectedDurationMs: 15000,
  defaultExtraParams: {
    custom_provider_base_url: 'https://grsaiapi.com/v1',
    custom_provider_media_type: 'text',
    custom_provider_request_model: 'gemini-3.5-flash',
  },
  resolveRequest: () => ({
    requestModel: 'grsai/gemini-3.5-flash',
    modeLabel: '文本生成',
  }),
};
