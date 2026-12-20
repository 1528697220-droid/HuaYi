import { useMemo } from 'react';
import { resolveActiveImagePromptPresetOverrides, useSettingsStore } from '@/stores/settingsStore';

export function useImagePresetOverrides() {
  const rawImagePromptPresetOverrides = useSettingsStore((state) => state.imagePromptPresetOverrides);
  const aiWorkflowRules = useSettingsStore((state) => state.aiWorkflowRules);
  return useMemo(
    () => {
      const resolvedOverrides = resolveActiveImagePromptPresetOverrides(rawImagePromptPresetOverrides);
      const storyboardImagePromptRule = aiWorkflowRules.storyboardImagePrompt?.trim();
      return storyboardImagePromptRule
        ? {
          ...resolvedOverrides,
          'storyboard-grid': {
            ...(resolvedOverrides['storyboard-grid'] ?? {}),
            prompt: storyboardImagePromptRule,
          },
        }
        : resolvedOverrides;
    },
    [aiWorkflowRules.storyboardImagePrompt, rawImagePromptPresetOverrides]
  );
}
