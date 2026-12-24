import { appendEpisodeMessage, assetReport } from './dramaEpisodeReport';
import i18n from '@/i18n';
import { dramaAssetId } from './dramaShotSubjects';
import { linkEpisodeRoles, reviewEpisodeRoles } from './dramaRoleReview';
import { useProjectStore, type Project } from '@/stores/projectStore';
import {
  type CanvasNode, type CanvasNodeData, type ScriptInputNodeData, type ScriptSegmentItem, type SubjectAssetItem,
  isScriptInputNode, isSubjectExtractNode, isScriptSegmentNode, isStoryboardPromptNode,
} from '@/features/canvas/domain/canvasNodes';
import { analyzeDramaAssets, analyzeEpisodeStoryboard, createDramaTextGenerator } from '@/features/project/dramaAnalysis';
import { splitScriptEpisodes } from '@/features/project/dramaAnalysisResults';
import { stringifySegments } from '@/features/canvas/nodes/scriptNodeUtils';
import { normalizeDramaStylePrompt } from '@/features/canvas/application/workflowStyle';
import type { DramaScriptDraft } from '@/features/project/dramaScriptDraft';

export type DramaWorkflow = NonNullable<ScriptInputNodeData['dramaWorkflow']>;

export function getDramaWorkflowNodes(project: Pick<Project, 'nodes'>) {
  const input = project.nodes.filter(isScriptInputNode).find((node) => node.data.dramaWorkflow);
  const ids = input?.data.dramaWorkflow?.nodeIds;
  const assetsNode = project.nodes.filter(isSubjectExtractNode).find((node) => !ids || node.id === ids.assets);
  // 旧项目里可能还有生物素材：读的时候并进道具，界面就不会出现生物分栏
  const assets = assetsNode && assetsNode.data.assetsList.some((asset) => asset.type === 'creature')
    ? {
        ...assetsNode,
        data: {
          ...assetsNode.data,
          assetsList: assetsNode.data.assetsList.map((asset) => (
            asset.type === 'creature' ? { ...asset, type: 'tool' as const } : asset
          )),
        },
      }
    : assetsNode;
  return {
    input,
    episodes: project.nodes.filter(isScriptSegmentNode).find((node) => !ids || node.id === ids.episodes),
    assets,
    storyboard: project.nodes.filter(isStoryboardPromptNode).find((node) => !ids || node.id === ids.storyboard),
  };
}

/** 把旧项目里的生物素材写回成道具，只执行一次（没有生物时不动数据）。 */
export function migrateDramaCreatureAssets(projectId: string) {
  updateDramaNodes(projectId, (nodes) => {
    const hasCreature = nodes.some((node) => isSubjectExtractNode(node)
      && node.data.assetsList.some((asset) => asset.type === 'creature'));
    if (!hasCreature) return nodes;
    return nodes.map((node) => {
      if (!isSubjectExtractNode(node) || !node.data.assetsList.some((asset) => asset.type === 'creature')) return node;
      const assetsList = node.data.assetsList.map((asset) => (
        asset.type === 'creature' ? { ...asset, type: 'tool' as const } : asset
      ));
      return { ...node, data: { ...node.data, assetsList,
        content: JSON.stringify(assetsList.map(({ name, type, desc, prompt }) => ({ name, type, desc, prompt }))) } };
    });
  });
}

export function updateDramaNodes(projectId: string, transform: (nodes: CanvasNode[]) => CanvasNode[]) {
  const store = useProjectStore.getState();
  const project = store.currentProject;
  if (!project || project.id !== projectId || store.currentProjectId !== projectId) return;
  store.saveCurrentProject(transform(project.nodes), project.edges);
}

export function patchDramaWorkflow(projectId: string, patch: Partial<DramaWorkflow>) {
  updateDramaNodes(projectId, (nodes) => {
    const target = getDramaWorkflowNodes({ nodes }).input;
    return nodes.map((node) => node.id === target?.id && isScriptInputNode(node)
      ? { ...node, data: { ...node.data, dramaWorkflow: { ...target.data.dramaWorkflow!, ...patch } } }
      : node);
  });
}

export function updateDramaAssets(projectId: string, transform: (assets: SubjectAssetItem[]) => SubjectAssetItem[]) {
  updateDramaNodes(projectId, (nodes) => {
    const target = getDramaWorkflowNodes({ nodes }).assets;
    return nodes.map((node) => {
      if (node.id !== target?.id || !isSubjectExtractNode(node)) return node;
      const assetsList = transform(node.data.assetsList.map((asset, index) => ({ ...asset, id: dramaAssetId(asset, index) })))
        .map((asset) => (asset.type === 'creature' ? { ...asset, type: 'tool' as const } : asset));
      const content = JSON.stringify(assetsList.map(({ name, type, desc, prompt }) => ({ name, type, desc, prompt })));
      return { ...node, data: { ...node.data, assetsList, content } };
    });
  });
}

export { dramaAssetId } from './dramaShotSubjects';
/**
 * 老项目兼容：以前集号后面带「｜」这类分隔符识别不出来，整本剧本（含开头几千字的
 * 角色/场景/道具设定）被塞进了「第1集」。这里在打开项目时按新规则重拆一次，
 * 仅处理没有工作台分集草稿、且分集内容仍是整本原文的旧数据。
 */
export function repairDramaEpisodes(projectId: string): boolean {
  let repaired = false;
  updateDramaNodes(projectId, (nodes) => {
    const targets = getDramaWorkflowNodes({ nodes });
    if (!targets.input || !targets.episodes || !isScriptSegmentNode(targets.episodes)) return nodes;
    const scriptText = (targets.input.data.scriptText || '').trim();
    const segments = targets.episodes.data.segments || [];
    if (targets.input.data.dramaWorkflow?.scriptEpisodes?.length || !scriptText
      || segments.length !== 1 || segments[0].text?.trim() !== scriptText) return nodes;
    const split = splitScriptEpisodes(scriptText);
    if (!split.episodes.length || (split.episodes.length === 1 && !split.setup)) return nodes;
    // 第一集沿用原来的 id：已有分镜都挂在这个 id 上，换了 id 会变成「0 个镜头」
    const next = split.episodes.map((episode, index) => ({
      ...episode,
      id: segments[index]?.id ?? crypto.randomUUID(),
    }));
    repaired = true;
    return nodes.map((node): CanvasNode => {
      const patch: Partial<CanvasNodeData> = {};
      if (node.id === targets.input?.id && isScriptInputNode(node) && node.data.dramaWorkflow) {
        patch.dramaWorkflow = {
          ...node.data.dramaWorkflow, analyzedAt: new Date().toISOString(),
          legacyScriptBackup: node.data.dramaWorkflow.legacyScriptBackup
            ?? { scriptText: node.data.scriptText, segment: segments[0] },
          scriptEpisodes: next.map(({ id, title, text }) => ({ id, title, text })),
          activeScriptEpisodeId: next[0].id,
          // 剥出来的设定段落留着，素材提取还要用
          setupScript: node.data.dramaWorkflow.setupScript || split.setup || undefined,
        };
      }
      if (node.id === targets.episodes?.id) {
        patch.scriptText = next.map((episode) => episode.text.trim()).filter(Boolean).join('\n\n');
        patch.segments = next;
        patch.content = stringifySegments(next);
      }
      return Object.keys(patch).length ? { ...node, data: { ...node.data, ...patch } as CanvasNodeData } : node;
    });
  });
  return repaired;
}

/**
 * 剧本步骤里粘贴/导入「整本多集剧本」时，按集号自动拆成多集。
 * 返回 null 表示不用拆（只有一集，或者用户当前就是在编辑某一集）。
 */
export function splitPastedScript(text: string): { setup: string; episodes: { title: string; text: string }[] } | null {
  const split = splitScriptEpisodes(text);
  if (split.episodes.length < 2) return null;
  return { setup: split.setup, episodes: split.episodes.map(({ title, text: body }) => ({ title, text: body })) };
}

export function patchDramaAsset(projectId: string, assetId: string, patch: Partial<SubjectAssetItem>) {
  updateDramaAssets(projectId, (assets) => assets.map((asset, index) =>
    dramaAssetId(asset, index) === assetId ? { ...asset, ...patch } : asset));
}

export function deleteDramaAsset(projectId: string, assetId: string) {
  updateDramaNodes(projectId, (nodes) => {
    const targets = getDramaWorkflowNodes({ nodes });
    return nodes.map((node): CanvasNode => {
      if (node.id === targets.assets?.id && isSubjectExtractNode(node)) {
        const assetsList = node.data.assetsList.filter((asset, index) => dramaAssetId(asset, index) !== assetId);
        return { ...node, data: { ...node.data, assetsList,
          content: JSON.stringify(assetsList.map(({ name, type, desc, prompt }) => ({ name, type, desc, prompt }))) } };
      }
      if (node.id === targets.storyboard?.id && isStoryboardPromptNode(node)) {
        return { ...node, data: { ...node.data, scenes: node.data.scenes.map((scene) => ({
          ...scene, referenceAssetIds: scene.referenceAssetIds?.filter((id) => id !== assetId && !id.startsWith(`${assetId}::variant:`)),
          keepSceneBaseIds: scene.keepSceneBaseIds?.filter(id => id !== assetId),
        })) } };
      }
      return node;
    });
  });
}

export async function reanalyzeDramaProject(projectId: string, draft: DramaScriptDraft, onProgress: (message: string) => void, isActive: () => boolean) {
  const result = await analyzeDramaAssets(draft, onProgress);
  if (!isActive()) return;
  updateDramaNodes(projectId, (nodes) => {
    const targets = getDramaWorkflowNodes({ nodes });
    const oldEpisodes = targets.episodes?.data.segments || [];
    const matched = new Set<string>();
    const segments = targets.episodes?.data.scriptText === draft.text && oldEpisodes.length ? oldEpisodes : result.episodes.map((episode) => {
      const previous = oldEpisodes.find((old) => !matched.has(old.id) && old.text === episode.text)
        ?? oldEpisodes.find((old) => !matched.has(old.id) && old.title === episode.title);
      if (previous) matched.add(previous.id);
      return { ...episode, id: previous?.id || crypto.randomUUID() };
    });
    return nodes.map((node): CanvasNode => {
      let patch: Partial<CanvasNodeData> | undefined;
      if (node.id === targets.input?.id && isScriptInputNode(node) && node.data.dramaWorkflow) patch = {
        scriptTitle: draft.title, scriptText: draft.text, model: draft.model,
        content: JSON.stringify({ title: draft.title, scriptText: draft.text }), wordCount: draft.text.replace(/\s/g, '').length,
        dramaWorkflow: { ...node.data.dramaWorkflow, step: 'assets', analyzedAt: new Date().toISOString() },
      };
      if (node.id === targets.assets?.id) {
        const previous = targets.assets?.data.assetsList || [];
        const assetsList = result.assets.map((asset) => {
          const old = previous.find((item) => item.type === asset.type && item.name === asset.name);
          if (!old) return { ...asset, id: crypto.randomUUID(),
            promptBaseline: { prompt: asset.prompt, createdAt: new Date().toISOString() } };
          const variants = (asset.variants || []).map((variant) => old.variants?.find((item) => item.title === variant.title) || variant);
          const names = new Set(variants.map((variant) => variant.title));
          // 分析产出的提示词只作为底稿记录一次；已经手动改过的不再被重新分析覆盖
          const baseline = old.promptBaseline
            ?? (asset.prompt.trim() ? { prompt: asset.prompt, createdAt: new Date().toISOString() } : undefined);
          const edited = Boolean(old.promptBaseline && old.prompt !== old.promptBaseline.prompt);
          return { ...old, ...asset, id: old.id || dramaAssetId(old, previous.indexOf(old)),
            prompt: edited ? old.prompt : asset.prompt, promptBaseline: baseline,
            imageUrl: old.imageUrl, previewImageUrl: old.previewImageUrl,
            variants: [...variants, ...(old.variants || []).filter((variant) => !names.has(variant.title))] };
        });
        patch = { assetsList, scriptText: draft.text, model: draft.model, content: JSON.stringify(assetsList.map(({ name, type, desc, prompt }) => ({ name, type, desc, prompt }))) };
      }
      if (node.id === targets.episodes?.id) patch = { segments, scriptText: draft.text, model: draft.model, content: stringifySegments(segments) };
      return patch ? { ...node, data: { ...node.data, ...patch } as CanvasNodeData } : node;
    });
  });
  const store = useProjectStore.getState();
  if (store.currentProjectId === projectId && draft.title.trim()) store.renameProject(projectId, draft.title.trim());
}

/** 优先保留所有精确 ID，再为旧项目按标题和位置匹配尚未分配的分集。 */
export function matchDramaSegments(episodes: { id: string; title: string }[], segments: ScriptSegmentItem[]) {
  const available = new Set(segments);
  const matches = new Map<string, ScriptSegmentItem>();
  const match = (id: string, segment?: ScriptSegmentItem) => {
    if (segment && available.delete(segment)) matches.set(id, segment);
  };
  for (const episode of episodes) match(episode.id, segments.find((item) => item.id === episode.id));
  for (const episode of episodes) {
    if (!matches.has(episode.id)) match(episode.id, segments.find((item) => available.has(item) && item.title === episode.title));
  }
  episodes.forEach((episode, index) => {
    if (!matches.has(episode.id)) match(episode.id, segments[index]);
  });
  return matches;
}

export function syncDramaSegments(projectId: string, episodes: { id: string; title: string; text: string }[],
  options: { activeId: string; title: string; model: string; removedSegmentId?: string; setup?: string }) {
  if (!episodes.length) return;
  updateDramaNodes(projectId, (nodes) => {
    const targets = getDramaWorkflowNodes({ nodes });
    const removed = options.removedSegmentId;
    const previous = (targets.episodes?.data.segments || []).filter((item) => item.id !== removed);
    const matches = matchDramaSegments(episodes, previous);
    const segments = episodes.map((episode) => {
      const old = matches.get(episode.id);
      return old ? { ...old, title: episode.title, text: episode.text }
        : { id: episode.id, title: episode.title, text: episode.text };
    });
    const scriptBody = episodes.map((episode) => episode.text).filter(Boolean).join('\n\n');
    return nodes.map((node): CanvasNode => {
      if (node.id === targets.input?.id && isScriptInputNode(node) && node.data.dramaWorkflow) {
        const workflow = node.data.dramaWorkflow;
        const setupScript = options.setup ?? workflow.setupScript;
        const scriptText = [setupScript, scriptBody].filter(Boolean).join('\n\n');
        return { ...node, data: {
          ...node.data, scriptText, scriptTitle: options.title, model: options.model,
          wordCount: scriptText.replace(/\s/g, '').length,
          content: JSON.stringify({ title: options.title, scriptText }),
          dramaWorkflow: {
            ...workflow, scriptEpisodes: episodes, activeScriptEpisodeId: options.activeId,
            setupScript,
            episodeAnalysis: removed ? workflow.episodeAnalysis?.filter(r => r.episodeId !== removed) : workflow.episodeAnalysis,
            roleReviewDismissals: removed ? workflow.roleReviewDismissals?.filter(item => item.episodeId !== removed) : workflow.roleReviewDismissals,
            assistantMessages: removed ? workflow.assistantMessages?.filter(m => m.episodeId !== removed) : workflow.assistantMessages,
            assistantMemories: removed ? workflow.assistantMemories?.filter(m => m.episodeId !== removed) : workflow.assistantMemories,
            composeJobs: removed ? workflow.composeJobs?.filter((job) => job.episodeId !== removed) : workflow.composeJobs,
          },
        } };
      }
      if (node.id === targets.episodes?.id && isScriptSegmentNode(node)) {
        return { ...node, data: { ...node.data, segments, scriptText: scriptBody, content: stringifySegments(segments) } };
      }
      if (removed && node.id === targets.storyboard?.id && isStoryboardPromptNode(node)) {
        const scenes = node.data.scenes.filter((scene) => scene.segmentId !== removed);
        const analysisHistory = (node.data.analysisHistory || []).filter((record) => record.episodeId !== removed);
        if (scenes.length === node.data.scenes.length && analysisHistory.length === (node.data.analysisHistory || []).length) return node;
        return { ...node, data: { ...node.data, scenes, analysisHistory } };
      }
      return node;
    });
  });
}

/** 只在本集追加新角色的引用。手动补建和单集分析共享去重及写入逻辑。 */
function appendEpisodeAssets(projectId: string, segmentId: string, incoming: SubjectAssetItem[], repair?: string[],
  duplicates: Pick<SubjectAssetItem, 'type' | 'name'>[] = []) {
  let added = 0;
  let skipped = 0;
  let linked = 0;
  updateDramaNodes(projectId, (nodes) => {
    const targets = getDramaWorkflowNodes({ nodes });
    const episode = targets.episodes?.data.segments.find(s => s.id === segmentId);
    if (!episode || !targets.assets) return nodes;
    const assetsList = targets.assets.data.assetsList.map((asset, index) => ({ ...asset, id: dramaAssetId(asset, index) }));
    const keys = new Set(assetsList.map(asset => `${asset.type}:${asset.name.trim().replace(/^@+/, '')}`));
    const scenes = targets.storyboard?.data.scenes || [];
    const names = new Set<string>();
    if (repair) {
      const gaps = reviewEpisodeRoles(episode.text, scenes.filter(s => s.segmentId === segmentId), assetsList);
      incoming = [];
      for (const { name, existing } of gaps) {
        if (!repair.includes(name)) continue;
        names.add(name);
        if (!existing) incoming.push({ name, type: 'role', desc: name, prompt: i18n.t('dramaStudio.roleReview.prompt', { name }) });
      }
    }
    const inserted: SubjectAssetItem[] = [];
    const existing: SubjectAssetItem[] = [];
    const unnamed: SubjectAssetItem[] = [];
    const seen = new Set<string>();
    for (const asset of incoming) {
      const name = asset.name.trim().replace(/^@+/, '');
      const key = `${asset.type}:${name}`;
      if (!name) { unnamed.push(asset); continue; }
      if (seen.has(key)) { duplicates.push({ name, type: asset.type }); continue; }
      seen.add(key);
      if (keys.has(key)) { existing.push({ ...asset, name }); continue; }
      inserted.push({ ...asset, name });
      keys.add(key);
      assetsList.push({ ...asset, name, id: crypto.randomUUID(),
        promptBaseline: !repair && asset.prompt.trim() ? { prompt: asset.prompt, createdAt: new Date().toISOString() } : undefined });
      if (asset.type === 'role' && name.length >= 2) names.add(name);
      added += 1;
    }
    const nextScenes = linkEpisodeRoles(scenes, segmentId, assetsList, names);
    linked = nextScenes.filter((scene, i) => scene !== scenes[i]).length;
    skipped = existing.length + duplicates.length + unnamed.length;
    if (repair && !added && !linked) return nodes;
    return nodes.map((node): CanvasNode => {
      if (!repair && node.id === targets.input?.id && isScriptInputNode(node) && node.data.dramaWorkflow) {
        const workflow = node.data.dramaWorkflow;
        const report = assetReport(workflow, segmentId, episode.title, inserted, existing, duplicates, unnamed, linked);
        return { ...node, data: { ...node.data, dramaWorkflow: { ...workflow, ...report, analyzedAt: new Date().toISOString() } } };
      }
      if (linked && node.id === targets.storyboard?.id && isStoryboardPromptNode(node)) {
        return { ...node, data: { ...node.data, scenes: nextScenes } };
      }
      if (!added || node.id !== targets.assets?.id || !isSubjectExtractNode(node)) return node;
      return { ...node, data: { ...node.data, assetsList,
        content: JSON.stringify(assetsList.map(({ name, type, desc, prompt }) => ({ name, type, desc, prompt }))) } };
    });
  });
  return { added, skipped, linked };
}

export function repairEpisodeRoles(projectId: string, segmentId: string, names: string[]) {
  return appendEpisodeAssets(projectId, segmentId, [], names);
}

export async function analyzeDramaEpisodeAssets(projectId: string,
  draft: { episodeId: string; title: string; text: string; model: string; template?: string; instructions?: string; setup?: string },
  onProgress: (message: string) => void, isActive: () => boolean,
) {
  const result = await analyzeDramaAssets(draft, onProgress);
  if (!isActive()) return { added: 0, skipped: 0 };
  return appendEpisodeAssets(projectId, draft.episodeId, result.assets, undefined, result.duplicates);
}

export async function analyzeProjectStoryboard(projectId: string, episodeIds: string[], model: string,
  onProgress: (message: string) => void, isActive: () => boolean) {
  const project = useProjectStore.getState().currentProject;
  if (!isActive() || project?.id !== projectId) return;
  const { episodes, assets, storyboard, input } = getDramaWorkflowNodes(project);
  if (!storyboard || !episodes) throw new Error(i18n.t('dramaStudio.missingStoryboardNodes'));
  const workflow = input?.data.dramaWorkflow;
  const selected = episodes.data.segments.filter((episode) => episodeIds.includes(episode.id));
  const generate = await createDramaTextGenerator(model);
  const order = new Map(episodes.data.segments.map((episode, index) => [episode.id, index]));
  for (const episode of selected) {
    if (!isActive()) return;
    onProgress(i18n.t('dramaStudio.episodeStoryboard', { title: episode.title }));
    const scenes = await analyzeEpisodeStoryboard(generate, episode, assets?.data.assetsList || [], isActive, {
      rule: workflow?.storyboardRule,
      // 让分镜时长跟视频生成设置里的时长对齐，避免拆出 8 秒镜头却按 5 秒生成
      seconds: workflow?.videoDuration,
      style: normalizeDramaStylePrompt(workflow?.stylePrompt),
    });
    if (!isActive()) return;
    if (!scenes.length) throw new Error(i18n.t('dramaStudio.emptyEpisode', { title: episode.title }));
    updateDramaNodes(projectId, (nodes) => nodes.map((node) => {
      if (node.id === input?.id && isScriptInputNode(node) && node.data.dramaWorkflow) {
        const current = node.data.dramaWorkflow;
        const archived = storyboard.data.scenes.filter(s => s.segmentId === episode.id).length;
        const text = [
          i18n.t('dramaStudio.reportShots', { title: episode.title, count: scenes.length }),
          ...scenes.map((s, index) => '#' + (index + 1) + ' ' + [s.title, s.duration].filter(Boolean).join(' · ')),
          archived ? i18n.t('dramaStudio.reportArchived', { count: archived }) : '',
        ].filter(Boolean).join('\n');
        return { ...node, data: { ...node.data, dramaWorkflow: { ...current,
          assistantMessages: appendEpisodeMessage(current, episode.id, 'assistant', text, true) } } };
      }
      if (node.id !== storyboard.id || !isStoryboardPromptNode(node)) return node;
      // 分析出的提示词留一份底稿，后续手动改动不会被当成「分析结果」
      const stamped = scenes.map((scene) => {
        const videoPrompt = (scene.shots || []).map((line) => line.trim()).filter(Boolean).join('\n')
          || scene.videoPrompt?.trim() || '';
        return { ...scene,
          promptBaseline: scene.promptBaseline
            ?? (scene.prompt.trim() ? { prompt: scene.prompt, createdAt: new Date().toISOString() } : undefined),
          videoPromptBaseline: scene.videoPromptBaseline
            ?? (videoPrompt ? { prompt: videoPrompt, createdAt: new Date().toISOString() } : undefined) };
      });
      const merged = [...node.data.scenes.filter((scene) => scene.segmentId !== episode.id), ...stamped];
      merged.sort((a, b) => (order.get(a.segmentId || '') ?? Infinity) - (order.get(b.segmentId || '') ?? Infinity));
      const previous = node.data.scenes.filter((scene) => scene.segmentId === episode.id);
      const analysisHistory = previous.length ? [{ id: crypto.randomUUID(), episodeId: episode.id,
        createdAt: new Date().toISOString(), scenes: previous }, ...(node.data.analysisHistory || [])].slice(0, 20) : node.data.analysisHistory;
      return { ...node, data: { ...node.data, model, scenes: merged, analysisHistory } };
    }));
  }
}
