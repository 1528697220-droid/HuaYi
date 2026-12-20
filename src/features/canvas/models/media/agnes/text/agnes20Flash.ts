import type { TextModelDefinition } from '../../../types';

export const textModel: TextModelDefinition = {
  id: 'agnes/agnes-2.0-flash',
  providerModelIds: ['agnes-2.0-flash'],
  mediaType: 'text',
  displayName: 'Agnes 2.0 Flash',
  providerId: 'agnes',
  description: 'Agnes AI · Agnes 2.0 Flash 文本 / 视觉理解模型',
  eta: '15s',
  expectedDurationMs: 15000,
  resolveRequest: () => ({
    requestModel: 'agnes/agnes-2.0-flash',
    modeLabel: '文本生成',
  }),
};
