import type { TextModelDefinition } from '../../../types';

const REQUEST_MODEL = 'gemini-3.8-flash';

export const textModel: TextModelDefinition = {
  id: 'mart/gemini-3.8-flash',
  providerModelIds: [REQUEST_MODEL],
  mediaType: 'text',
  displayName: 'Gemini 3.8 Flash',
  providerId: 'mart',
  description: 'MART / APIMart · Gemini 3.8 Flash 文本生成',
  eta: '15s',
  expectedDurationMs: 15000,
  defaultExtraParams: {
    custom_provider_base_url: 'https://api.apib.ai/v1',
    custom_provider_media_type: 'text',
    custom_provider_request_model: REQUEST_MODEL,
  },
  resolveRequest: () => ({
    requestModel: 'mart/' + REQUEST_MODEL,
    modeLabel: '文本生成',
  }),
};
