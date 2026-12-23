import { assetReport } from '../drama/dramaEpisodeReport';
import i18n from '@/i18n';
import { canvasNodeFactory } from '@/features/canvas/application/canvasServices';
import { CANVAS_NODE_TYPES } from '@/features/canvas/domain/canvasNodes';
import { normalizeDramaStylePrompt } from '@/features/canvas/application/workflowStyle';
import { findAvailableMediaModel, listImageModels, resolveImageModelResolution } from '@/features/canvas/models';
import {
  DEFAULT_PROP_EXTRACT_RULE,
  DEFAULT_ROLE_EXTRACT_RULE,
  DEFAULT_SCENE_EXTRACT_RULE,
  stringifySegments,
} from '@/features/canvas/nodes/scriptNodeUtils';
import { useSettingsStore } from '@/stores/settingsStore';
import { useProjectStore } from '@/stores/projectStore';
import type { DramaScriptDraft } from './dramaScriptDraft';
import { analyzeDramaAssets } from './dramaAnalysis';
import { resolveDramaPresetPrompt } from '@/features/drama/dramaPromptPresets';
import { resolveActiveImagePromptPresetOverrides } from '@/stores/settingsStore';

export function getDramaAssetTemplate(useConfiguredRules: boolean): string {
  const rules = useConfiguredRules ? useSettingsStore.getState().aiWorkflowRules : {};
  return [
    rules.roleExtract?.trim() || DEFAULT_ROLE_EXTRACT_RULE,
    rules.sceneExtract?.trim() || DEFAULT_SCENE_EXTRACT_RULE,
    rules.propExtract?.trim() || DEFAULT_PROP_EXTRACT_RULE,
  ].join('\n\n');
}

export function createBlankDramaProject(options: { title?: string; model?: string } = {}): string {
  const settings = useSettingsStore.getState();
  const presetOverrides = resolveActiveImagePromptPresetOverrides(settings.imagePromptPresetOverrides);
  const imageModels = listImageModels(settings.customApiProviders, settings.providerEnabled);
  const imageModel = findAvailableMediaModel(imageModels, settings.lastSelectedModelIds.image) || imageModels[0];
  const imageRatio = imageModel?.aspectRatios.some((item) => item.value === settings.globalMediaOutputDefaults.imageAspectRatio)
    ? settings.globalMediaOutputDefaults.imageAspectRatio
    : imageModel?.aspectRatios.find((item) => item.value === '16:9')?.value || imageModel?.defaultAspectRatio || '16:9';
  const imageResolution = imageModel
    ? resolveImageModelResolution(imageModel, settings.globalMediaOutputDefaults.imageResolution, imageModel.defaultExtraParams).value
    : settings.globalMediaOutputDefaults.imageResolution;
  const title = options.title?.trim() || i18n.t('dramaWorkbench.preview.untitled');
  const model = options.model || settings.lastSelectedModelIds.text || '';
  const episodes = canvasNodeFactory.createNode(CANVAS_NODE_TYPES.scriptSegment, { x: 600, y: 0 }, {
    displayName: i18n.t('dramaWorkbench.preview.episodes'), scriptText: '', model, segments: [], content: stringifySegments([]),
  });
  const subjects = canvasNodeFactory.createNode(CANVAS_NODE_TYPES.subjectExtract, { x: 1700, y: 0 }, {
    scriptText: '', model, assetsList: [], content: JSON.stringify([]),
    assetGroupSettings: {
      role: { promptTemplate: resolveDramaPresetPrompt('role', presetOverrides) },
      scene: { promptTemplate: resolveDramaPresetPrompt('scene', presetOverrides) },
      tool: { promptTemplate: resolveDramaPresetPrompt('tool', presetOverrides) },
    },
  });
  const storyboard = canvasNodeFactory.createNode(CANVAS_NODE_TYPES.storyboardPrompt, { x: 2600, y: 0 }, {
    sourceSegmentNodeId: episodes.id, model, scenes: [],
  });
  const input = canvasNodeFactory.createNode(CANVAS_NODE_TYPES.scriptInput, { x: 0, y: 0 }, {
    scriptTitle: title, scriptText: '', model, wordCount: 0,
    content: JSON.stringify({ title, scriptText: '' }),
    dramaWorkflow: {
      // 空白项目直接停在第一步「剧本」，剧本可以粘贴或从「导入剧本」进来
      version: 1, step: 'script', stylePrompt: normalizeDramaStylePrompt(settings.globalImageStyle),
      imageModel: imageModel?.id || '', size: imageResolution, aspectRatio: imageRatio,
      instructions: getDramaAssetTemplate(true),
      nodeIds: { episodes: episodes.id, assets: subjects.id, storyboard: storyboard.id },
    },
  });
  const edges = [episodes, subjects].map((target) => ({
    id: input.id + '-' + target.id, source: input.id, target: target.id,
    sourceHandle: 'source', targetHandle: 'target',
  }));
  edges.push({ id: episodes.id + '-' + storyboard.id, source: episodes.id, target: storyboard.id,
    sourceHandle: 'source', targetHandle: 'target' });
  return useProjectStore.getState().importLocalProject({
    name: title, nodes: [input, episodes, subjects, storyboard], edges,
    viewport: { x: 50, y: 80, zoom: 0.5 }, history: { past: [], future: [] },
  });
}

export async function createDramaProject(draft: DramaScriptDraft, onProgress?: (message: string) => void, signal?: AbortSignal): Promise<string> {
  const { episodes: segments, assets, setup, duplicates } = await analyzeDramaAssets(draft, onProgress, signal);
  if (signal?.aborted) throw new DOMException('Analysis cancelled', 'AbortError');
  const settings = useSettingsStore.getState();
  const presetOverrides = resolveActiveImagePromptPresetOverrides(settings.imagePromptPresetOverrides);
  const imageModels = listImageModels(settings.customApiProviders, settings.providerEnabled);
  const imageModel = findAvailableMediaModel(imageModels, settings.lastSelectedModelIds.image) || imageModels[0];
  const imageRatio = imageModel?.aspectRatios.some((item) => item.value === settings.globalMediaOutputDefaults.imageAspectRatio)
    ? settings.globalMediaOutputDefaults.imageAspectRatio
    : imageModel?.aspectRatios.find((item) => item.value === '16:9')?.value || imageModel?.defaultAspectRatio || '16:9';
  const imageResolution = imageModel
    ? resolveImageModelResolution(imageModel, settings.globalMediaOutputDefaults.imageResolution, imageModel.defaultExtraParams).value
    : settings.globalMediaOutputDefaults.imageResolution;
  const title = draft.title.trim() || i18n.t('dramaWorkbench.preview.untitled');
  // 分集节点的 scriptText 只放正片（各集正文），设定段落单独留一份给素材提取用
  const scriptBody = segments.map((episode) => episode.text.trim()).filter(Boolean).join('\n\n');
  const episodes = canvasNodeFactory.createNode(CANVAS_NODE_TYPES.scriptSegment, { x: 600, y: 0 }, {
    displayName: i18n.t('dramaWorkbench.preview.episodes'),
    scriptText: scriptBody || draft.text, model: draft.model || '', segments, content: stringifySegments(segments),
  });
  const subjects = canvasNodeFactory.createNode(CANVAS_NODE_TYPES.subjectExtract, { x: 1700, y: 0 }, {
    scriptText: draft.text, model: draft.model || '', assetsList: assets,
    content: JSON.stringify(assets, null, 2),
    // 提示词模板默认带入画布「提示词库」里对应类型的预设规则（角色三视图 / 场景4视图 / 资产六宫格…）
    assetGroupSettings: {
      role: { promptTemplate: resolveDramaPresetPrompt('role', presetOverrides) },
      scene: { promptTemplate: resolveDramaPresetPrompt('scene', presetOverrides) },
      tool: { promptTemplate: resolveDramaPresetPrompt('tool', presetOverrides) },
    },
  });
  const storyboard = canvasNodeFactory.createNode(CANVAS_NODE_TYPES.storyboardPrompt, { x: 2600, y: 0 }, {
    sourceSegmentNodeId: episodes.id, model: draft.model || '', scenes: [],
  });
  const input = canvasNodeFactory.createNode(CANVAS_NODE_TYPES.scriptInput, { x: 0, y: 0 }, {
    scriptTitle: title, scriptText: draft.text, model: draft.model || '',
    wordCount: draft.text.replace(/\s/g, '').length,
    content: JSON.stringify({ title, scriptText: draft.text }),
    dramaWorkflow: {
      version: 1, step: 'assets', stylePrompt: normalizeDramaStylePrompt(settings.globalImageStyle),
      imageModel: imageModel?.id || '', size: imageResolution, aspectRatio: imageRatio,
      analyzedAt: new Date().toISOString(), instructions: draft.instructions,
      setupScript: setup || undefined,
      scriptEpisodes: segments.map(({ id, title, text }) => ({ id, title, text })),
      activeScriptEpisodeId: segments[0]?.id,
      ...(segments.length ? assetReport({}, segments[0].id,
        segments.length > 1 ? i18n.t('dramaStudio.reportWhole') : segments[0].title,
        assets, [], duplicates, [], 0, segments.length > 1) : {}),
      nodeIds: { episodes: episodes.id, assets: subjects.id, storyboard: storyboard.id },
    },
  });
  const edges = [episodes, subjects].map((target) => ({
    id: input.id + '-' + target.id, source: input.id, target: target.id,
    sourceHandle: 'source', targetHandle: 'target',
  }));
  edges.push({ id: episodes.id + '-' + storyboard.id, source: episodes.id, target: storyboard.id,
    sourceHandle: 'source', targetHandle: 'target' });
  settings.setLastSelectedModelId('text', draft.model || '');
  return useProjectStore.getState().importLocalProject({
    name: title, nodes: [input, episodes, subjects, storyboard], edges,
    viewport: { x: 50, y: 80, zoom: 0.5 }, history: { past: [], future: [] },
  });
}
