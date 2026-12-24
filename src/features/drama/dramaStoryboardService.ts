import { isTauri } from '@tauri-apps/api/core';
import i18n from '@/i18n';
import { persistImageSource } from '@/commands/image';
import type { DramaMediaVersion, ScriptSegmentItem, StoryboardPromptSceneItem, SubjectAssetItem } from '@/features/canvas/domain/canvasNodes';
import { isScriptSegmentNode, isStoryboardPromptNode } from '@/features/canvas/domain/canvasNodes';
import { canvasAiGateway } from '@/features/canvas/application/canvasServices';
import { isUncertainJob } from '@/features/canvas/application/generationOutcome';
import { normalizeDramaStylePrompt } from '@/features/canvas/application/workflowStyle';
import { parseDramaDurationSeconds, videoFrameIssue } from './dramaTimeline';
import { editVideoText, missingDialogueLines } from './dramaDialogue';
import { appendShots, fitShotTimeline, recoverDuplicateTail } from './dramaAssistantText';
export { parseDramaDurationSeconds, missingDialogueLines };
import { prepareNodeImageFromFile } from '@/features/canvas/application/imageData';
import { buildProviderRuntimeExtraParams, findAvailableMediaModel, listVideoModels } from '@/features/canvas/models';
import { jikReferencePrompt } from '@/features/canvas/models/media/jik/videoReferences';
import { stringifySegments } from '@/features/canvas/nodes/scriptNodeUtils';
import { getProviderApiKey, useSettingsStore } from '@/stores/settingsStore';
import { dramaAssetId, getDramaWorkflowNodes, updateDramaNodes } from './dramaEditorService';
import { currentDrama, requestDramaImageSource, type DramaImageReceipt } from './dramaAssetService';
import { forgetImageResult, prepareShotResult } from './dramaImageResult';
import { sceneImageSettings, type SceneImageSettings } from './dramaSceneImageSettings';
import type { DramaPickedImage } from './dramaImagePicker';
import { dramaVideoReferences, selectedDramaReferenceImages } from './dramaReferenceAssets';
import { createShotSubjects } from './dramaShotSubjects';
import { detectSpeakingRoleVoiceSources, rewritePromptWithDetectedRoleVoices, type RoleVoiceSource } from '@/features/canvas/application/roleVoiceBinding';

/** 分镜素材 → 音色源；只有角色才带音色 */
function dramaVoiceSources(assets: SubjectAssetItem[]): RoleVoiceSource[] {
  return assets.flatMap((asset, index) => asset.type !== 'role' || !asset.voiceUrl?.trim()
    ? []
    : [{ nodeId: dramaAssetId(asset, index), roleName: asset.name.trim(), imageUrl: asset.imageUrl || undefined, voiceUrl: asset.voiceUrl.trim() }]);
}

/**
 * 把「@角色说 / @角色旁白」补成「@角色使用@角色音色说 / 旁白」。
 * 模型偶尔会漏写音色，漏了模型就不知道该用谁的音色，这里兜一层。
 */
export function applyDramaVoiceMentions(prompt: string, assets: SubjectAssetItem[]): string {
  const sources = dramaVoiceSources(assets);
  if (!sources.length) return prompt;
  return rewritePromptWithDetectedRoleVoices(prompt, detectSpeakingRoleVoiceSources(prompt, sources));
}

export function patchScene(projectId: string, sceneId: string, patch: Partial<StoryboardPromptSceneItem>) {
  updateDramaNodes(projectId, (nodes) => {
    const { storyboard: target, assets } = getDramaWorkflowNodes({ nodes });
    const editing = patch.prompt !== undefined || patch.shots !== undefined || patch.videoPrompt !== undefined;
    const subjects = editing && assets ? createShotSubjects(assets.data.assetsList) : undefined;
    return nodes.map((node) => node.id === target?.id && isStoryboardPromptNode(node)
      ? { ...node, data: { ...node.data, scenes: node.data.scenes.map((scene) =>
        scene.id !== sceneId ? scene : subjects ? subjects.edit(scene, patch) : { ...scene, ...patch }) } }
      : node);
  });
}

function uniqueMediaVersions(
  versions: DramaMediaVersion[],
  mediaUrl: (version: DramaMediaVersion) => string | null | undefined,
  limit: number,
): DramaMediaVersion[] {
  const seen = new Set<string>();
  return versions.filter((version) => {
    const url = mediaUrl(version);
    if (!url || seen.has(url)) return false;
    seen.add(url);
    return true;
  }).slice(0, limit);
}

function prependMediaVersion(
  version: DramaMediaVersion,
  history: DramaMediaVersion[] | undefined,
  current: DramaMediaVersion | undefined,
  mediaUrl: (item: DramaMediaVersion) => string | null | undefined,
  limit: number,
): DramaMediaVersion[] {
  const existing = history || [];
  const currentUrl = current ? mediaUrl(current) : undefined;
  const currentIsRecorded = Boolean(currentUrl && existing.some((item) => mediaUrl(item) === currentUrl));
  return uniqueMediaVersions([
    version,
    ...(current && !currentIsRecorded ? [current] : []),
    ...existing,
  ], mediaUrl, limit);
}

export function addDramaStoryboardScene(projectId: string, segmentId: string, beforeSceneId?: string) {
  const { storyboard } = currentDrama(projectId);
  if (!storyboard) throw new Error(i18n.t('dramaStudio.missingStoryboardNodes'));
  const scene: StoryboardPromptSceneItem = {
    id: crypto.randomUUID(), segmentId, title: i18n.t('dramaStudio.newShot'), duration: '5', prompt: '', videoPrompt: '',
    shots: [], gridRows: 1, gridCols: 1, assetSelection: { roleNodeIds: [], roleAssetKeys: [], sceneNodeIds: [], propNodeIds: [], voiceNodeIds: [] },
  };
  updateDramaNodes(projectId, (nodes) => nodes.map((node) => {
    if (node.id !== storyboard.id || !isStoryboardPromptNode(node)) return node;
    const scenes = [...node.data.scenes];
    const position = beforeSceneId === undefined ? scenes.length
      : scenes.findIndex(item => item.segmentId === segmentId && item.id === beforeSceneId);
    if (position < 0) return node;
    scenes.splice(position, 0, scene);
    return { ...node, data: { ...node.data, scenes, hasManualScene: true } };
  }));
}

export function patchDramaEpisode(projectId: string, episodeId: string, patch: Partial<ScriptSegmentItem>) {
  updateDramaNodes(projectId, (nodes) => {
    const target = getDramaWorkflowNodes({ nodes }).episodes;
    return nodes.map((node) => node.id === target?.id && isScriptSegmentNode(node)
      ? (() => {
        const segments = node.data.segments.map((episode) => episode.id === episodeId ? { ...episode, ...patch } : episode);
        return { ...node, data: { ...node.data, segments, content: stringifySegments(segments) } };
      })()
      : node);
  });
}

export function addDramaEpisode(projectId: string) {
  const { episodes } = currentDrama(projectId);
  if (!episodes) throw new Error(i18n.t('dramaStudio.missingStoryboardNodes'));
  const nextNumber = episodes.data.segments.length + 1;
  const segment: ScriptSegmentItem = { id: crypto.randomUUID(), title: i18n.t('dramaStudio.episodeNumber', { number: nextNumber }), text: '' };
  updateDramaNodes(projectId, (nodes) => nodes.map((node) => node.id === episodes.id && isScriptSegmentNode(node)
    ? { ...node, data: { ...node.data, segments: [...node.data.segments, segment], content: stringifySegments([...node.data.segments, segment]) } } : node));
  return segment.id;
}

export function restoreDramaAnalysis(projectId: string, historyId: string) {
  updateDramaNodes(projectId, (nodes) => {
    const target = getDramaWorkflowNodes({ nodes }).storyboard;
    if (!target) return nodes;
    const record = target.data.analysisHistory?.find((item) => item.id === historyId);
    if (!record) return nodes;
    return nodes.map((node) => {
      if (node.id !== target.id || !isStoryboardPromptNode(node)) return node;
      const currentScenes = node.data.scenes.filter((scene) => scene.segmentId === record.episodeId);
      return { ...node, data: { ...node.data,
        scenes: [...node.data.scenes.filter((scene) => scene.segmentId !== record.episodeId), ...record.scenes],
        analysisHistory: [...(currentScenes.length ? [{ id: crypto.randomUUID(), episodeId: record.episodeId,
          createdAt: new Date().toISOString(), scenes: currentScenes }] : []),
        ...(node.data.analysisHistory || []).filter((item) => item.id !== historyId)].slice(0, 20),
      } };
    });
  });
}

export function restoreDramaSceneImage(projectId: string, sceneId: string, version: DramaMediaVersion) {
  if (!version.imageUrl) return;
  patchScene(projectId, sceneId, {
    imageUrl: version.imageUrl,
    previewImageUrl: version.previewImageUrl,
  });
}

export function dramaShotImageInput(shot: StoryboardPromptSceneItem, assets: SubjectAssetItem[]) {
  const subjects = createShotSubjects(assets);
  const scene = subjects.resolve(shot);
  const references = selectedDramaReferenceImages(scene, assets).map(item => item.imageUrl!);
  // 首帧只使用画面描述，旧分镜没有首帧描述时才取镜头正文。
  const title = subjects.sceneText(scene.title, new Set(scene.referenceAssetIds));
  const prompt = [title, ...(scene.prompt.trim() ? [scene.prompt] : scene.shots)].filter(Boolean).join('\n');
  return { references, prompt };
}

async function requestShotImage(projectId: string, sceneId: string, isActive: () => boolean, queued?: SceneImageSettings,
  remember?: (receipt: DramaImageReceipt) => void) {
  const { workflow, storyboard, assets } = currentDrama(projectId);
  const scene = storyboard?.data.scenes.find((item) => item.id === sceneId);
  if (!scene) throw new Error(i18n.t('dramaStudio.sceneMissing'));
  if (!queued?.prompt?.trim() && !scene.prompt.trim() && !(scene.shots || []).some((line) => line.trim())) throw new Error(i18n.t('dramaStudio.promptRequired'));
  const defaults = dramaShotImageInput(scene, assets?.data.assetsList || []);
  const settings = queued ?? sceneImageSettings(scene, workflow);
  if (!settings.model) throw new Error(i18n.t('dramaStudio.chooseImageModel'));
  const references = settings.referenceImages ?? defaults.references;
  const prompt = settings.prompt ?? defaults.prompt;
  if (!prompt.trim()) throw new Error(i18n.t('dramaStudio.promptRequired'));
  return requestDramaImageSource(projectId, prompt, references, undefined, {}, settings, isActive, remember);
}

export async function generateDramaStoryboardImage(projectId: string, sceneId: string, isActive: () => boolean,
  queued?: SceneImageSettings, taskId?: string, retrieveOnly = false, remember?: (receipt: DramaImageReceipt) => void,
  recovered?: { source: string; prompt: string; model: string }) {
  const target = { projectId, sceneId, id: taskId ?? crypto.randomUUID() };
  const source = recovered ?? (retrieveOnly ? undefined : await requestShotImage(projectId, sceneId, isActive, queued, remember));
  const result = await prepareShotResult(target, source).finally(() => {
    if (!taskId) forgetImageResult(target.id);
  });
  if (!isActive()) return;
  const latest = currentDrama(projectId).storyboard?.data.scenes.find(item => item.id === sceneId);
  if (!latest) throw new Error(i18n.t('dramaStudio.sceneMissing'));
  patchScene(projectId, sceneId, {
    ...result.image,
    imageHistory: prependMediaVersion(
      { id: crypto.randomUUID(), ...result.image, prompt: result.prompt, model: result.model, createdAt: new Date().toISOString() },
      latest.imageHistory,
      latest.imageUrl ? { id: crypto.randomUUID(), imageUrl: latest.imageUrl, previewImageUrl: latest.previewImageUrl,
        prompt: latest.prompt, createdAt: new Date().toISOString() } : undefined,
      (item) => item.imageUrl,
      30,
    ),
  });
}

/**
 * 把助手整理好的视频提示词写进某条分镜的视频提示词（replace 覆盖 / append 追加）。
 * 视频提示词的存储形态是 shots（一镜一行），这里统一走 editVideoText 回写 shots / dialogue。
 */
export function applyDramaScenePrompt(projectId: string, sceneId: string, prompt: string, expected: string) {
  const scene = currentDrama(projectId).storyboard?.data.scenes.find(item => item.id === sceneId);
  if (!scene) throw new Error(i18n.t('dramaStudio.sceneMissing'));
  if (scene.prompt !== expected) throw new Error(i18n.t('dramaStudio.assistantSceneChanged'));
  if (!prompt.trim()) throw new Error(i18n.t('dramaStudio.noFramePrompt'));
  patchScene(projectId, sceneId, { prompt, promptBaseline: scene.promptBaseline ?? (expected.trim()
    ? { prompt: expected, createdAt: new Date().toISOString() } : undefined) });
}

/** 视频提示词编辑前的分析稿底稿；已有底稿时不覆盖 */
export function stampSceneVideoPromptBaseline(scene: StoryboardPromptSceneItem) {
  if (scene.videoPromptBaseline) return scene.videoPromptBaseline;
  const prompt = editableVideoPrompt(scene).trim();
  return prompt ? { prompt, createdAt: new Date().toISOString() } : undefined;
}

export function applyDramaSceneVideoPrompt(projectId: string, sceneId: string, text: string, mode: 'replace' | 'append', expected?: string) {
  const { storyboard, workflow } = currentDrama(projectId);
  const scene = storyboard?.data.scenes.find((item) => item.id === sceneId);
  if (!scene) throw new Error(i18n.t('dramaStudio.sceneMissing'));
  const value = text.trim();
  if (!value) return;
  if (expected !== undefined && editableVideoPrompt(scene) !== expected) throw new Error(i18n.t('dramaStudio.assistantSceneChanged'));
  const total = resolveDramaSceneDuration(scene, workflow.videoDuration);
  const original = recoverDuplicateTail(scene.shots || [], total) || editableVideoPrompt(scene);
  const timed = expected !== undefined || /^\s*\d+(?:\.\d+)?\s*(?:s|秒)?\s*[-~～—–至到]/iu.test(value);
  const body = timed
    ? mode === 'append' && original ? appendShots(original, value, total) : fitShotTimeline(value, total)
    : mode === 'append' ? [original, value].filter(Boolean).join('\n') : value;
  patchScene(projectId, sceneId, { ...editVideoText(body), videoPromptBaseline: stampSceneVideoPromptBaseline(scene) });
}

export async function uploadDramaStoryboardImage(projectId: string, sceneId: string, file: DramaPickedImage, isActive: () => boolean) {
  if (!/^image\/(png|jpeg|webp|gif|bmp)$/i.test(file.type) && !/\.(png|jpe?g|webp|gif|bmp)$/i.test(file.name)) {
    throw new Error(i18n.t('dramaStudio.invalidImage'));
  }
  const { storyboard } = currentDrama(projectId);
  const scene = storyboard?.data.scenes.find((item) => item.id === sceneId);
  if (!scene) throw new Error(i18n.t('dramaStudio.sceneMissing'));
  const image = await prepareNodeImageFromFile(file);
  if (!isActive()) return;
  const imageHistory = prependMediaVersion(
    { id: crypto.randomUUID(), ...image, prompt: scene.prompt, createdAt: new Date().toISOString() },
    scene.imageHistory,
    scene.imageUrl ? { id: crypto.randomUUID(), imageUrl: scene.imageUrl, previewImageUrl: scene.previewImageUrl,
      prompt: scene.prompt, createdAt: new Date().toISOString() } : undefined,
    (item) => item.imageUrl,
    30,
  );
  patchScene(projectId, sceneId, { ...image, imageHistory, useShotImageForVideo: true });
}

function videoModeParams(providerId: string, model: { id: string; defaultExtraParams?: Record<string, unknown> }, mode: string) {
  if (providerId === 'agnes') return { agnes_video_mode: mode };
  if (providerId === 'mart') {
    if (model.id === 'mart/veo3') return { generation_type: mode === 'image_reference' ? 'reference' : 'frame' };
    if (model.id === 'mart/wan2.7') return { wan27_mode: mode === 'video_extend' ? 'video' : mode === 'reference_video' ? 'reference' : mode === 'video_edit' ? 'edit' : 'image' };
    if (model.id === 'mart/kling-v3-omni') return { kling_v3_omni_mode: mode === 'reference_video' ? 'reference' : mode === 'video_edit' ? 'edit' : 'image' };
    if (model.id === 'mart/vidu-q3') return { vidu_q3_generation_mode: mode === 'reference_video' ? 'reference' : 'video' };
  }
  if (providerId === 'runninghub') {
    const requestModel = String(model.defaultExtraParams?.runninghub_request_model || '');
    if (requestModel === 'alibaba/happyhorse-1.0') return { happyhorse_mode: mode };
    if (requestModel === 'kling-video-o3-std') return { kling_v3_omni_mode: mode };
    if (requestModel === 'alibaba/wan-2.7') return { wan27_mode: mode };
    if (requestModel === 'rhart-video-v3.1-fast') return { generation_type: mode === 'image_reference' ? 'reference' : mode === 'video_extend' ? 'extend' : 'frame' };
    if (requestModel === 'rhart-video/sparkvideo-2.0-fast') return { rh_seedance_2_mode: mode === 'universal_reference' ? 'multimodal2video' : mode === 'first_last_frame' ? 'frames2video' : mode === 'image_to_video' ? 'image2video' : 'text2video' };
  }
  return {};
}

/** 音频节点名：@角色音色 要靠「角色名音色」这个节点名才能挂上 */
function audioNamesForReferences(
  assetItems: SubjectAssetItem[],
  referenceAudios: string[],
): string[] {
  const nameByUrl = new Map<string, string>();
  for (const asset of assetItems) {
    if (asset.type !== 'role') continue;
    const url = asset.voiceUrl?.trim();
    if (url && !nameByUrl.has(url)) nameByUrl.set(url, `${asset.name.trim()}音色`);
  }
  return referenceAudios.map((url) => nameByUrl.get(url.trim()) ?? '');
}

/**
 * 镜头台词：新数据走 scene.dialogue，老数据（台词混在 shots 里）从引号/花括号里兜底抽出来。
 */
export function resolveDramaSceneDialogue(scene: StoryboardPromptSceneItem): string {
  const explicit = scene.dialogue?.trim();
  if (explicit) return explicit;
  return scene.shots
    .map((line) => line.match(/[{｛]([^}｝]+)[}｝]|「([^」]+)」|“([^”]+)”/))
    .map((match) => (match?.[1] || match?.[2] || match?.[3] || '').trim())
    .filter(Boolean)
    .join(' / ');
}

/**
 * 视频提示词 = 分镜镜头文本（shots）；老数据没有 shots 时回落到 videoPrompt。
 * 镜头的每一条本身就是可直接喂视频模型的小段落（景别/运镜/音效/对白/口型）。
 */
export function resolveDramaSceneVideoPrompt(scene: StoryboardPromptSceneItem): string {
  const shots = (scene.shots || []).map((line) => line.trim()).filter(Boolean).join('\n');
  const legacy = (scene.videoPrompt || '').trim();
  if (legacy && shots && shots.split('\n').every(s => /^(?:音效|构图|光影|衔接|与下一镜|环境音)/.test(s))) {
    return `${legacy}\n${shots}`;
  }
  return shots || legacy;
}

export function editableVideoPrompt(scene: StoryboardPromptSceneItem) {
  const body = resolveDramaSceneVideoPrompt(scene);
  return [body, missingDialogueLines(scene.dialogue || '', body)].filter(Boolean).join('\n');
}

export function dramaVideoInput(scene: StoryboardPromptSceneItem, assets: SubjectAssetItem[], mode: string, supportsAudio: boolean, style: unknown, providerId?: string) {
  const resolved = createShotSubjects(assets).resolve(scene);
  const inputs = dramaVideoReferences(resolved, assets, mode, supportsAudio, providerId);
  const { speakers, allowAudio } = inputs;
  const body = editableVideoPrompt(resolved);
  const videoPrompt = allowAudio ? applyDramaVoiceMentions(body, speakers) : body.replace(/使用\s*@[^\s@，。；：:{}]+?音色(?=\s*(?:说|旁白))/gu, '');
  const payloadPrompt = [normalizeDramaStylePrompt(style), videoPrompt].filter(Boolean).join('\n');
  return { ...inputs, payloadPrompt, mutedReferences: !allowAudio && speakers.length > 0 };
}

/** 一条分镜的时长（秒）：读 scene.duration，读不出时用 fallback */
export function resolveDramaSceneDuration(scene: StoryboardPromptSceneItem, fallback = 5): number {
  return parseDramaDurationSeconds(scene.duration, fallback);
}

export async function submitDramaSceneVideo(projectId: string, sceneId: string, modelId: string, mode: string,
  resolution: string, aspectRatio: string, durationInput: number | undefined, isActive: () => boolean) {
  const { workflow, storyboard, assets } = currentDrama(projectId);
  const scene = storyboard?.data.scenes.find((item) => item.id === sceneId);
  if (!scene) throw new Error(i18n.t('dramaStudio.sceneMissing'));
  if (scene.videoJobId) throw new Error(i18n.t('dramaStudio.videoAlreadyRunning'));
  const settings = useSettingsStore.getState();
  const models = listVideoModels(settings.customApiProviders, settings.providerEnabled);
  const model = findAvailableMediaModel(models, modelId);
  if (!model) throw new Error(i18n.t('dramaStudio.chooseVideoModel'));
  if (!resolveDramaSceneVideoPrompt(scene)) throw new Error(i18n.t('dramaStudio.promptRequired'));
  const modeOption = model.generationModes?.find((option) => option.value === mode);
  if (model.generationModes?.length && !modeOption) throw new Error(i18n.t('dramaStudio.invalidVideoMode'));
  const assetItems = assets?.data.assetsList || [];
  const duration = durationInput ?? resolveDramaSceneDuration(scene, model.defaultDurationSeconds || 5);
  const { payloadPrompt, references, referenceAudios, imageNames, speakers, missingImages } = dramaVideoInput(
    scene, assetItems, mode, (model.inputLimits?.maxAudios ?? 0) > 0, workflow.stylePrompt, model.providerId);
  if (missingImages.length) throw new Error(i18n.t('dramaStudio.missingVideoImages', { names: missingImages.join('、') }));
  if (model.inputLimits?.maxImages !== undefined && references.length > model.inputLimits.maxImages) {
    throw new Error(i18n.t('dramaStudio.tooManyReferences', { count: model.inputLimits.maxImages }));
  }
  if (model.inputLimits?.maxAudios !== undefined && referenceAudios.length > model.inputLimits.maxAudios) {
    throw new Error(i18n.t('dramaStudio.tooManyAudioReferences', { count: model.inputLimits.maxAudios }));
  }
  if (['image_to_video', 'image_reference', 'reference'].includes(mode) && !references.length) throw new Error(i18n.t('dramaStudio.videoNeedsImage'));
  const frameIssue = videoFrameIssue(model.providerId, mode, references.length);
  if (frameIssue) throw new Error(i18n.t(frameIssue));
  const providerApiKey = getProviderApiKey(settings.apiKeys, settings.customApiProviders, model.providerId);
  if (!providerApiKey) throw new Error(i18n.t('dramaWorkbench.preview.missingKey', { provider: model.providerId }));
  const request = model.resolveRequest({ referenceImageCount: references.length, resolution });
  const isLibtv = model.providerId === 'libtv';
  const numbered = model.providerId === 'jik' && mode === 'universal_reference';
  const audioNames = isLibtv || numbered ? audioNamesForReferences(speakers, referenceAudios) : [];
  const params = {
    ...(model.defaultExtraParams || {}),
    resolution,
    video_generation_mode: mode,
    video_generation_mode_label: modeOption?.label || mode,
    duration,
    duration_seconds: duration,
    // LibTV 素材节点必须用画布原名，@素材名 才能解析；顺序与 references / referenceAudios 严格一致
    ...(isLibtv ? {
      libtv_asset_names: imageNames,
      libtv_audio_names: audioNames,
    } : {}),
    // audio 在多数视频模型里是布尔开关（是否生成音轨），不能拿来传音频 URL，
    // 否则会覆盖 defaultExtraParams 里的 audio: true，并触发「参数 audio 必须是布尔值」。
    ...(referenceAudios[0] ? { audio_url: referenceAudios[0], reference_audio: referenceAudios[0], reference_audios: referenceAudios } : {}),
    ...videoModeParams(model.providerId, model, mode),
  };
  const extraParams = buildProviderRuntimeExtraParams({ providerId: model.providerId, providerApiKey,
    requestModel: request.requestModel, mediaType: 'video', extraParams: params });
  await canvasAiGateway.setApiKey(model.providerId, providerApiKey);
  const submit = (audios: string[]) => canvasAiGateway.submitGenerateImageJob({
    prompt: numbered ? jikReferencePrompt(payloadPrompt, imageNames, [], audioNames) : payloadPrompt,
    model: request.requestModel,
    size: resolution, aspectRatio, referenceImages: references, referenceAudios: audios, extraParams,
  });
  if (!isActive()) throw new Error(i18n.t('dramaStudio.taskProjectClosed'));
  const jobId = await submit(referenceAudios);
  if (!jobId?.trim()) throw new Error(i18n.t('ai.unknownSubmission'));
  const receipt = { videoJobId: jobId, videoProviderId: model.providerId, videoModel: model.id };
  if (isActive()) {
    patchScene(projectId, sceneId, { ...receipt, videoError: null });
  }
  return receipt;
}

export type DramaPollResult = 'running' | 'done' | 'failed' | 'unknown' | 'stale';

export async function pollDramaSceneVideo(projectId: string, sceneId: string, jobId: string): Promise<DramaPollResult> {
  const { storyboard } = currentDrama(projectId);
  const scene = storyboard?.data.scenes.find((item) => item.id === sceneId);
  if (!scene || scene.videoJobId !== jobId) return 'stale';
  const providerId = scene.videoProviderId || '';
  const settings = useSettingsStore.getState();
  const key = getProviderApiKey(settings.apiKeys, settings.customApiProviders, providerId);
  if (providerId && !key) {
    const message = i18n.t('dramaWorkbench.preview.missingKey', { provider: providerId });
    if (scene.videoError !== message) patchScene(projectId, sceneId, { videoError: message });
    return 'unknown';
  }
  if (providerId && key) await canvasAiGateway.setApiKey(providerId, key);
  const status = await canvasAiGateway.getGenerateImageJob(jobId);
  const latestScene = currentDrama(projectId).storyboard?.data.scenes.find(item => item.id === sceneId);
  if (latestScene?.videoJobId !== jobId) return 'stale';
  if (status.status === 'queued' || status.status === 'running') {
    if (latestScene.videoError) patchScene(projectId, sceneId, { videoError: null });
    return 'running';
  }
  if (isUncertainJob(status)) {
    const message = i18n.t('ai.unknownSubmission');
    if (latestScene.videoError !== message) patchScene(projectId, sceneId, { videoError: message });
    return 'unknown';
  }
  if (status.status !== 'succeeded' || !status.result?.trim()) {
    patchScene(projectId, sceneId, { videoJobId: undefined, videoProviderId: undefined,
      videoError: status.error || i18n.t('dramaStudio.videoGenerationFailed') });
    return 'failed';
  }
  let videoUrl = status.result.trim();
  if (isTauri()) {
    try { videoUrl = await persistImageSource(videoUrl); } catch { /* Keep the provider URL usable when local persistence fails. */ }
  }
  const { storyboard: latest } = currentDrama(projectId);
  const current = latest?.data.scenes.find((item) => item.id === sceneId);
  if (current?.videoJobId !== jobId) return 'stale';
  const history = prependMediaVersion(
    { id: crypto.randomUUID(), videoUrl, remoteVideoUrl: status.result.trim(), prompt: resolveDramaSceneVideoPrompt(current) || current.prompt,
      model: current.videoModel, createdAt: new Date().toISOString() },
    current.videoHistory,
    current.videoUrl ? { id: crypto.randomUUID(), videoUrl: current.videoUrl,
      remoteVideoUrl: current.remoteVideoUrl || (/^https?:\/\//i.test(current.videoUrl) ? current.videoUrl : undefined),
      prompt: resolveDramaSceneVideoPrompt(current) || current.prompt, model: current.videoModel, createdAt: new Date().toISOString() } : undefined,
    (item) => item.videoUrl,
    20,
  );
  patchScene(projectId, sceneId, { videoUrl, remoteVideoUrl: status.result.trim(), videoHistory: history, videoJobId: undefined,
    videoProviderId: undefined, videoError: null });
  return 'done';
}

export function restoreDramaSceneVideo(projectId: string, sceneId: string, version: DramaMediaVersion) {
  if (!version.videoUrl) return;
  const prompt = (version.prompt || '').trim();
  patchScene(projectId, sceneId, {
    videoUrl: version.videoUrl,
    remoteVideoUrl: version.remoteVideoUrl || (/^https?:\/\//i.test(version.videoUrl) ? version.videoUrl : undefined),
    videoError: null,
    // 恢复历史视频时一并还原生成该视频时的提示词；历史记录顺序保持不变
    ...(prompt ? editVideoText(prompt) : {}),
  });
}
