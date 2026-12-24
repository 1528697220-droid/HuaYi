import i18n from '@/i18n';
import { canvasAiGateway } from '@/features/canvas/application/canvasServices';
import type { ScriptSegmentItem, StoryboardPromptSceneItem, SubjectAssetItem } from '@/features/canvas/domain/canvasNodes';
import { buildProviderRuntimeExtraParams, listTextModels } from '@/features/canvas/models';
import { buildScriptAssetsPrompt } from '@/features/canvas/nodes/scriptNodeUtils';
import { matchDramaStoryboardRulePreset, MAX_STORYBOARD_SECONDS, resolveDramaStoryboardRule } from '@/features/drama/dramaStoryboardRule';
import { MIN_VARIANT_NAME_LENGTH } from '@/features/drama/dramaShotSubjects';
import { getProviderApiKey, useSettingsStore } from '@/stores/settingsStore';
import type { DramaScriptDraft } from './dramaScriptDraft';

import {
  DramaFormatError, parseDramaAssets, parseDramaShots, splitScriptEpisodes, stripSetupFromEpisodeText,
} from './dramaAnalysisResults';

function abortError(): Error {
  const error = new Error('Analysis cancelled');
  error.name = 'AbortError';
  return error;
}

function awaitWithAbort<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return promise;
  if (signal.aborted) return Promise.reject(abortError());
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(abortError());
    const cleanup = () => signal.removeEventListener('abort', onAbort);
    signal.addEventListener('abort', onAbort, { once: true });
    promise.then(
      (value) => { cleanup(); resolve(value); },
      (error) => { cleanup(); reject(error); },
    );
  });
}

function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) throw abortError();
}

export async function createDramaTextGenerator(modelId?: string, signal?: AbortSignal, assistant = false) {
  throwIfAborted(signal);
  const settings = useSettingsStore.getState();
  const model = listTextModels(settings.customApiProviders, settings.providerEnabled).find((item) => item.id === modelId);
  if (!model) throw new Error(i18n.t('dramaWorkbench.preview.noModel'));
  const key = getProviderApiKey(settings.apiKeys, settings.customApiProviders, model.providerId);
  if (!key) throw new Error(i18n.t('dramaWorkbench.preview.missingKey', { provider: model.providerId }));
  const request = model.resolveRequest({ referenceImageCount: 0 });
  const baseExtraParams = buildProviderRuntimeExtraParams({
    providerId: model.providerId, providerApiKey: key, requestModel: request.requestModel,
    mediaType: 'text', extraParams: model.defaultExtraParams,
  });
  // RunningHub 的 deepseek 系模型默认会产出上万推理 token，单集分析轻易顶到 180 秒超时；
  // 分镜/素材提取是规则驱动的结构化输出，关掉思考后同一集从 ~180s 降到 ~10s。
  // max_tokens 给足，避免长分镜 JSON 被截断成半截对象。
  const extraParams = assistant && /deepseek-v4/i.test(request.requestModel) && model.providerId === 'custom-huayi'
    ? { ...baseExtraParams, thinking: { type: 'disabled' }, max_tokens: 3200 }
    : model.providerId === 'runninghub'
    ? { ...baseExtraParams, thinking: { type: 'disabled' }, max_tokens: 8000 }
    : baseExtraParams;
  await awaitWithAbort(canvasAiGateway.setApiKey(model.providerId, key), signal);
  return (prompt: string) => awaitWithAbort(canvasAiGateway.generateText({
    prompt, model: request.requestModel, size: '1K', aspectRatio: '1:1', extraParams,
  }), signal);
}

// Split at a line or sentence ending when possible so long scripts fit the model's output budget.
function scriptParts(text: string, limit: number): string[] {
  const parts: string[] = [];
  let start = 0;
  while (text.length - start > limit) {
    const block = text.slice(start, start + limit);
    const endAt = Math.max(block.lastIndexOf('\n'), block.lastIndexOf('。'), block.lastIndexOf('！'), block.lastIndexOf('？'));
    let length = endAt >= limit / 2 ? endAt + 1 : limit;
    if (/[\uD800-\uDBFF]/.test(block[length - 1])) length--;
    parts.push(text.slice(start, start + length));
    start += length;
  }
  parts.push(text.slice(start));
  return parts.filter((part) => part.trim());
}

/** 模型偶尔会漏掉结尾括号，重试一次通常就能拿到完整 JSON。 */
async function parseStepWithRetry<T>(
  generate: (prompt: string) => Promise<string>, prompt: string, parse: (text: string) => T, stage: string,
): Promise<T> {
  const retryNote = '\n\n【重试提醒】请按原规则纠正下列错误，重新返回完整JSON，不要解释：';
  let lastReason = '';
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const reply = await generate(attempt === 0 ? prompt : prompt + retryNote + lastReason);
    try {
      return parse(reply);
    } catch (error) {
      if (!(error instanceof DramaFormatError)) throw error;
      lastReason = error.message;
    }
  }
  throw new Error(i18n.t('dramaStudio.formatError', { stage, reason: lastReason }));
}

export async function analyzeDramaAssets(draft: DramaScriptDraft, onProgress?: (message: string) => void, signal?: AbortSignal) {
  const generate = await createDramaTextGenerator(draft.model, signal);
  const { setup: detectedSetup, episodes } = splitScriptEpisodes(draft.text);
  // 设定段落（角色/场景/道具特征提示词）只在提取素材时喂给模型；
  // 拆集后只把真正有正文的集拿去做分镜，设定不会再被当成某一集的剧情。
  const setup = [draft.setup?.trim(), detectedSetup].filter(Boolean).join('\n\n');
  const partSource = setup ? [setup, ...episodes.map((episode) => episode.text)].join('\n\n') : draft.text;
  const parts = scriptParts(partSource, 6500);
  const duplicates: Pick<SubjectAssetItem, 'name' | 'type'>[] = [];
  const unique = new Map<string, SubjectAssetItem>();
  for (const [index, part] of parts.entries()) {
    throwIfAborted(signal);
    const stage = i18n.t('dramaStudio.extracting', { current: index + 1, total: parts.length });
    onProgress?.(stage);
    const prompt = buildScriptAssetsPrompt({ scriptText: part, template: draft.template?.trim() || draft.instructions });
    const parsed = await parseStepWithRetry(generate, prompt, parseDramaAssets, stage);
    throwIfAborted(signal);
    for (const asset of parsed) {
      const key = asset.type + ':' + asset.name;
      const existing = unique.get(key);
      if (existing) duplicates.push({ type: asset.type, name: asset.name });
      if (!existing) unique.set(key, asset);
      else if (asset.variants?.length) {
        const known = new Set(existing.variants?.map((variant) => variant.title));
        existing.variants = [...(existing.variants || []), ...asset.variants.filter((variant) => !known.has(variant.title))];
      }
    }
  }
  return { assets: Array.from(unique.values()), episodes, setup, duplicates };
}

export function storyboardContext(assets: SubjectAssetItem[], options: { rule?: string; seconds?: number; style?: string }) {
  /**
   * 素材清单里要把「场景视角」也列出来（variantOf 指向主素材）。
   * 以前只给主素材名，模型根本不知道有「檐下雪院」这种视角，分镜里自然只会写主场景。
   * 门槛与 createShotSubjects 保持一致：名字够长、且不与已有素材名重复。
   */
  const assetNames = new Set(assets.map((asset) => asset.name.trim().replace(/^@+/, '')));
  const variantEntries = assets.flatMap((asset) => (asset.variants || [])
    .map((variant) => variant.title.trim().replace(/^@+/, ''))
    .filter((title) => title.length >= MIN_VARIANT_NAME_LENGTH && !assetNames.has(title))
    .map((title) => ({ type: asset.type, name: title, variantOf: asset.name.trim() })));
  const names = JSON.stringify([
    ...assets.map(({ type, name }) => ({ type, name })),
    ...variantEntries,
  ]);
  const variantNote = variantEntries.length
    ? '【素材变体】variantOf指向主素材。scene按机位选场景视角，role按剧情状态选角色造型，tool按物品状态选变体。选定场景视角后，画面、镜头和referenceNames只引用具体视角名，不重复引用所属主场景。说话人及音色仍用角色本名。'
    : '';
  const shotSeconds = Math.round((options.seconds && options.seconds > 0 ? options.seconds : 5) * 10) / 10;
  const rule = resolveDramaStoryboardRule(options.rule);
  const preset = matchDramaStoryboardRulePreset(rule);
  // 只有配了音色的角色才能写「@角色使用@角色音色说」，没音色的角色写了也绑不上，先告诉模型
  const voicedRoles = assets.filter((asset) => asset.type === 'role' && asset.voiceUrl?.trim()).map((asset) => asset.name);
  const voiceNote = voicedRoles.length
    ? `【可用音色】以下角色已配好音色，台词与旁白只能用这些角色的音色：${voicedRoles.join('、')}。`
    : '【可用音色】无。不要写音色引用。';
  const context = [
      rule,
      '【视频提示词开头】shots第一行必须先交代环境与人物站位：写明具体场景和空间层次，再明确每个人物在画面中的位置（左/右、前/后、远近、朝向及彼此关系），然后再写起势动作；不能只写景别或人物动作。单人镜头也要写人物与环境或关键物的位置关系；无人物空镜只写环境。优先使用【素材名称】中的原名作@引用，不虚构人物或剧情。',
      rule.includes('【单镜时长】') ? `【单镜时长】${shotSeconds}秒` : '',
      preset === 'custom' && rule.includes('【视频参数】') ? `【视频参数】单镜头时长参考：${shotSeconds}秒` : '',
      options.style?.trim() ? `【画风】${options.style.trim()}` : '',
      '【素材名称】' + names,
      voiceNote,
      variantNote,
      !rule.includes('referenceNames') ? 'referenceNames为本条角色、场景和道具的素材原名数组。' : '',
  ].filter(Boolean).join('\n\n');
  return { context, preset };
}

export async function analyzeEpisodeStoryboard(
  generate: (prompt: string) => Promise<string>, episode: ScriptSegmentItem, assets: SubjectAssetItem[], isActive: () => boolean,
  options: { rule?: string; seconds?: number; style?: string } = {},
) {
  const scenes: StoryboardPromptSceneItem[] = [];
  const { context, preset } = storyboardContext(assets, options);
  const plan = preset === 'custom' ? undefined : { max: MAX_STORYBOARD_SECONDS };
  const episodeText = stripSetupFromEpisodeText(episode.text);
  for (const part of scriptParts(episodeText, 2200)) {
    if (!isActive()) break;
    const previous = scenes[scenes.length - 1];
    const previousShots = previous?.shots ?? [];
    const prompt = [
      context,
      `【本集】${episode.title}`,
      previous ? `【上一段落点，仅供衔接，不重复生成】${(previousShots[previousShots.length - 1] || previous.prompt).slice(-300)}` : '',
      `【原文片段】\n${part}`,
    ].filter(Boolean).join('\n\n');
    const stage = i18n.t('dramaStudio.episodeStoryboard', { title: episode.title });
    const shots = await parseStepWithRetry(generate, prompt, (reply) => parseDramaShots(reply, episode, scenes.length, assets, plan), stage);
    scenes.push(...shots);
  }
  return scenes;
}
