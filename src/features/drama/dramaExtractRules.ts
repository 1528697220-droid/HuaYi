import type { SubjectAssetType } from '@/features/canvas/domain/canvasNodes';
import {
  DEFAULT_PROP_EXTRACT_RULE,
  DEFAULT_ROLE_EXTRACT_RULE,
  DEFAULT_SCENE_EXTRACT_RULE,
} from '@/features/canvas/nodes/scriptNodeUtils';
import type { AiWorkflowRules } from '@/stores/settingsStore';

/**
 * 取「画布里设置的角色 / 场景 / 道具提取规则」提示词。
 * 优先用设置里自定义的规则，未配置时回落到内置默认规则。
 * 生物已并入道具，历史数据里的 creature 也走道具提取规则。
 */
export function resolveDramaExtractRule(
  type: SubjectAssetType,
  rules?: AiWorkflowRules | null
): string {
  switch (type) {
    case 'scene':
      return rules?.sceneExtract?.trim() || DEFAULT_SCENE_EXTRACT_RULE;
    case 'tool':
    case 'creature':
      return rules?.propExtract?.trim() || DEFAULT_PROP_EXTRACT_RULE;
    case 'role':
    default:
      return rules?.roleExtract?.trim() || DEFAULT_ROLE_EXTRACT_RULE;
  }
}
