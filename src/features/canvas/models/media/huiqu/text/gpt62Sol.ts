import type { TextModelDefinition } from '../../../types';

const REQUEST_MODEL = 'gpt-6.2-sol';

export const textModel: TextModelDefinition = {
  id: 'mart/gpt-6.2-sol',
  providerModelIds: [REQUEST_MODEL],
  mediaType: 'text',
  displayName: 'GPT-6.2 Sol',
  providerId: 'mart',
  description: 'MART / APIMart · GPT-6.2 Sol 文本生成',
  eta: '15s',
  expectedDurationMs: 15000,
  defaultExtraParams: {
    custom_provider_base_url: 'https://api.apib.ai/v1',
    custom_provider_media_type: 'text',
    custom_provider_interface_template: 'openai-responses',
    custom_provider_request_model: REQUEST_MODEL,
  },
  resolveRequest: () => ({ requestModel: 'mart/' + REQUEST_MODEL, modeLabel: '文本生成' }),
};
