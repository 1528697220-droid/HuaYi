import { textModel as base } from './gpt55';
const model = 'gpt-6.2-astra';
export const textModel: typeof base = {
  ...base, id: 'grsai/' + model, providerModelIds: [model], displayName: model,
  defaultExtraParams: { ...base.defaultExtraParams, custom_provider_request_model: model },
  resolveRequest: ctx => ({ ...base.resolveRequest(ctx), requestModel: 'grsai/' + model }),
};
