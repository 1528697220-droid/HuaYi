import type { ModelProviderDefinition } from '../types';

export const JIK_BASE_URL = 'https://gzydjh.top/v1';
export const JIK_IMAGE_TIMEOUT_MS = 15 * 60_000;
export const provider: ModelProviderDefinition = {
  id: 'jik',
  name: '即客 JIK',
  label: '即客 JIK',
};
