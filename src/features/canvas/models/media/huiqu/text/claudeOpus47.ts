import type { TextModelDefinition } from '../../../types';

export const HUIQU_CLAUDE_OPUS_47_MODEL_ID = 'mart/claude-opus-4-7';

export const textModel: TextModelDefinition = {
  id: HUIQU_CLAUDE_OPUS_47_MODEL_ID,
  providerModelIds: ['claude-opus-4-7'],
  mediaType: 'text',
  displayName: 'Claude Opus 4.7',
  providerId: 'mart',
  description: 'MART / APIMart · Claude Opus 4.7 文本生成',
  eta: '15s',
  expectedDurationMs: 15000,
  resolveRequest: () => ({
    requestModel: 'claude-opus-4-7',
    modeLabel: '文本生成',
  }),
};
