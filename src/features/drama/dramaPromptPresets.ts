import type { SubjectAssetType } from '@/features/canvas/domain/canvasNodes';
import {
  resolvePromptPresetGroups,
  type ImagePromptPresetOverrides,
  type PromptPresetItem,
} from '@/features/canvas/imagePromptPresets';
import { resolveDramaExtractRule } from './dramaExtractRules';
import { isPreviousPrompt } from '@/features/canvas/previousPromptDefaults';
import type { AiWorkflowRules } from '@/stores/settingsStore';

/**
 * 剧集素材模块的「提示词模板」直接复用画布里「提示词库」的图片预设规则
 * （也就是画布资产提取、图像节点里能选到的那些预设：角色三视图、场景4视图、资产六宫格…）。
 */
export const DRAMA_PRESET_IDS: Record<SubjectAssetType, string[]> = {
  role: ['role-three-view-face', 'role-analysis', 'expression-grid'],
  scene: ['scene-four-view', 'scene-layout', 'scene-atmosphere'],
  tool: ['asset-grid', 'grid-9-angle', 'grid-25-angle'],
  creature: ['asset-grid', 'grid-9-angle', 'grid-25-angle'],
};

/** 默认为空表示「不使用」预设，提示词模板留空，生成时只用素材自己的提示词。 */
export const DRAMA_DEFAULT_PRESET_ID: Record<SubjectAssetType, string> = {
  role: 'role-three-view-face',
  scene: '',
  tool: '',
  creature: '',
};

/** 该素材类型可选的画布预设（含设置里对提示词库的自定义修改）。 */
export function dramaPresetOptions(
  type: SubjectAssetType,
  overrides: ImagePromptPresetOverrides = {}
): PromptPresetItem[] {
  const groups = resolvePromptPresetGroups(overrides);
  const byId = new Map<string, PromptPresetItem>();
  groups.forEach((group) => group.items.forEach((item) => byId.set(item.id, item)));
  return (DRAMA_PRESET_IDS[type] ?? [])
    .map((id) => byId.get(id))
    .filter((item): item is PromptPresetItem => Boolean(item));
}

/** 该素材类型默认使用的画布预设提示词；返回空串表示默认「不使用」。 */
export function resolveDramaPresetPrompt(
  type: SubjectAssetType,
  overrides: ImagePromptPresetOverrides = {}
): string {
  const defaultId = DRAMA_DEFAULT_PRESET_ID[type];
  if (!defaultId) {
    return '';
  }
  const options = dramaPresetOptions(type, overrides);
  return options.find((item) => item.id === defaultId)?.prompt ?? '';
}

export function currentDramaTemplate(type: SubjectAssetType, text: string, overrides: ImagePromptPresetOverrides): string {
  const id = DRAMA_PRESET_IDS[type]?.find(key => isPreviousPrompt(key, text));
  return id ? dramaPresetOptions(type, overrides).find(p => p.id === id)?.prompt ?? text : text;
}

/** 找出当前模板文本命中的预设（用于下拉框回显），未命中返回 ''。 */
export function matchDramaPresetId(
  type: SubjectAssetType,
  template: string,
  overrides: ImagePromptPresetOverrides = {}
): string {
  const value = template.trim();
  if (!value) {
    return '';
  }
  return dramaPresetOptions(type, overrides).find((item) => item.prompt.trim() === value)?.id ?? '';
}

/**
 * 老项目里的提示词模板存的是「剧本提取规则」（文字分析用），不适合用作图片生成。
 * 命中这些文本时说明是历史默认值，可以自动升级成画布预设提示词。
 */
export function isLegacyDramaExtractTemplate(
  template: string,
  rules?: AiWorkflowRules | null
): boolean {
  const value = template.trim();
  if (!value) {
    return false;
  }
  const candidates = (['role', 'scene', 'tool'] as SubjectAssetType[])
    .map((type) => resolveDramaExtractRule(type, rules).trim())
    .filter(Boolean);
  return candidates.includes(value) || ['roleExtract', 'sceneExtract', 'propExtract'].some(key => isPreviousPrompt(key, value));
}
