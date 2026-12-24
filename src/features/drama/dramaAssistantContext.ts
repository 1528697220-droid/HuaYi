import type { StoryboardPromptSceneItem as Scene, SubjectAssetItem as Asset } from '@/features/canvas/domain/canvasNodes';
import type { DramaWorkflow } from './dramaEditorService';
import { cleanAssistantReply } from './dramaAssistantText';
import { dramaAssetId } from './dramaShotSubjects';
import { editableVideoPrompt, resolveDramaSceneDuration } from './dramaStoryboardService';
import { reviewEpisodeRoles } from './dramaRoleReview';

type Message = NonNullable<DramaWorkflow['assistantMessages']>[number];

const ASSET_TYPE_NAMES: Record<string, string> = { role: '角色', scene: '场景', tool: '道具', creature: '道具' };

/** 漫剧工作台的固定规则，帮助模型理解整个画布/工作流，而不是只盯着当前一句提问。 */
export const DRAMA_ASSISTANT_GUIDE = [
  '【画布与漫剧工作台逻辑】',
  '1. 华艺画布的漫剧制作工作台按“集”管理：剧本 → 角色/场景/道具素材 → 分镜提示词 → 首帧图 → 视频 → 合成导出。',
  '2. 剧本按集保存；开头的设定段（人物特征、画风等）只用于提取素材，不算剧情。角色、场景、道具有各自的素材卡，分镜里用 @素材名 引用；素材变体（场景视角、角色造型、道具状态）同样用 @变体名 引用。',
  '3. 每个分镜有固定时长、首帧提示词和视频提示词。首帧提示词是静态画面，不写时间段、运镜、对白或后续动作；视频提示词逐行以 0-3s 这样的时间段连续到总时长，每行先写环境和人物画面站位（左右、前后、远近、朝向及彼此关系），再写动作；台词用 {} 包住并与画面分开；只有已配置音色的角色才写“@角色使用@角色音色说：{台词}”。',
  '4. 分镜可关联参考素材（referenceAssetIds）。工作台的“重写分镜提示词”只改首帧提示词，“替换视频提示词”只改视频提示词。',
  '5. 工作台还提供素材提取、分镜分析、角色核对（找出缺素材或未关联分镜的角色）、任务队列和本集合成。你只能给出建议和可直接应用的修改草稿，不能直接修改项目、生成图片/视频或增删素材；草稿需要用户点击按钮应用。',
  '6. 回答前先对照本集剧本、素材、分镜状态和上文对话；涉及具体镜头或素材时使用准确名称或编号；信息不足时说明缺什么，最多追问一句；不要编造不存在的素材、分镜、状态或已完成的修改。',
].join('\n');

function compactText(value: string, max: number) {
  const text = value.replace(/\s+/g, ' ').trim();
  return text.length > max ? text.slice(0, max) + '…' : text;
}

function tailText(value: string, max: number) {
  const text = value.trim();
  return text.length > max ? '…' + text.slice(-max) : text;
}

/** 列出本集素材的可用状态与描述，不暴露本机图片地址。 */
export function buildAssetOverview(assets: Asset[]) {
  if (!assets.length) return '本集暂无角色/场景/道具素材。';
  const lines: string[] = [];
  let length = 0;
  for (const asset of assets) {
    const flags = [
      asset.imageUrl ? '已生成图片' : '无图片',
      asset.voiceUrl ? '已配音色' : '',
      asset.variants?.length ? '变体:' + asset.variants.map(variant => variant.title).filter(Boolean).join('、') : '',
    ].filter(Boolean).join('，');
    const desc = compactText(asset.desc || '', 140);
    const line = `- ${asset.name}（${ASSET_TYPE_NAMES[asset.type] ?? asset.type}；${flags}）${desc ? '：' + desc : ''}`;
    if (length + line.length > 5000) {
      lines.push('…（其余素材略）');
      break;
    }
    lines.push(line);
    length += line.length;
  }
  return lines.join('\n');
}

/** 本集所有分镜的紧凑索引：让助手知道上下镜和素材关联，但只给当前分镜完整提示词。 */
export function buildEpisodeOverview(
  scenes: Scene[],
  assets: Asset[],
  options: { targetSceneId?: string; defaultDuration?: number } = {},
) {
  if (!scenes.length) return '本集还没有分镜。';
  const labels = new Map<string, string>();
  assets.forEach((asset, index) => {
    const id = dramaAssetId(asset, index);
    labels.set(id, asset.name);
    asset.variants?.forEach(variant => {
      if (variant.id) labels.set(`${id}::variant:${variant.id}`, variant.title || asset.name);
    });
  });
  const lines = [`本集共 ${scenes.length} 个分镜：`];
  let length = 0;
  for (const [index, scene] of scenes.entries()) {
    const duration = resolveDramaSceneDuration(scene, options.defaultDuration ?? 5);
    const video = editableVideoPrompt(scene).trim();
    const refs = Array.from(new Set((scene.referenceAssetIds || [])
      .map(id => labels.get(id))
      .filter((name): name is string => Boolean(name))));
    const flags = [
      `${duration}秒`,
      scene.prompt?.trim() ? '有首帧提示词' : '无首帧提示词',
      scene.imageUrl ? '已生成首帧图' : '无首帧图',
      video ? `视频提示词 ${video.split('\n').filter(Boolean).length} 段` : '无视频提示词',
      scene.videoUrl ? '已有视频' : '',
      refs.length ? `关联素材:${refs.slice(0, 8).join('、')}` : '未关联素材',
      scene.id === options.targetSceneId ? '当前目标分镜' : '',
    ].filter(Boolean);
    const title = compactText(scene.title || '未命名分镜', 30);
    const line = `#${index + 1} ${title}｜${flags.join(' · ')}`;
    if (length + line.length > 7000) {
      lines.push(`…（其余 ${scenes.length - index} 个分镜略）`);
      break;
    }
    lines.push(line);
    length += line.length;
  }
  return lines.join('\n');
}

/** 角色核对结果（缺素材 / 已补建但未关联到分镜）。 */
export function buildRoleReviewOverview(text: string, scenes: Scene[], assets: Asset[]) {
  const gaps = reviewEpisodeRoles(text, scenes, assets);
  if (!gaps.length) return '没有发现缺素材或未关联分镜的角色。';
  return '发现：' + gaps.slice(0, 20).map(gap => `${gap.name}（${gap.existing ? `已有素材，未关联 ${gap.count} 条分镜` : '缺素材'}）`).join('；');
}

/**
 * 近期对话记忆：同一集的对话全部带入（包括针对其他分镜的讨论），
 * 并带上历史视频提示词草稿，方便模型接住“刚才那个方案”。
 */
export function buildConversationHistory(
  messages: readonly Message[],
  scenes: Scene[],
  options: { targetSceneId?: string } = {},
) {
  const sceneLabels = new Map(scenes.map((scene, index) => [scene.id, `#${index + 1} ${scene.title || '未命名分镜'}`]));
  const all = messages.filter(message => !message.report);
  const picked: string[] = [];
  let budget = 9000;
  for (let index = all.length - 1; index >= 0; index -= 1) {
    if (picked.length >= 20 || budget <= 0) break;
    const message = all[index];
    const answer = message.role === 'assistant';
    const text = (answer ? cleanAssistantReply(message.text) : message.text).trim();
    const draft = answer && message.videoDraft ? message.videoDraft.trim() : '';
    if (!text && !draft) continue;
    const sceneLabel = message.sceneId ? sceneLabels.get(message.sceneId) : '';
    const scope = message.sceneId
      ? `（${message.sceneId === options.targetSceneId ? '当前分镜 ' : ''}${sceneLabel || message.sceneId}）`
      : '';
    const latest = picked.length === 0;
    const body = answer
      ? tailText(text, latest ? 2400 : 900)
      : message.text.trim().slice(0, 1500);
    const draftText = draft ? `\n[视频提示词草稿]\n${tailText(draft, 900)}` : '';
    const line = `${answer ? '助手' : '用户'}${scope}：${body}${draftText}`;
    if (picked.length && line.length > budget) break;
    picked.unshift(line);
    budget -= line.length;
  }
  const omitted = all.length - picked.length;
  const body = picked.join('\n');
  return (omitted > 0 ? `〔较早的 ${omitted} 条对话已省略，必要时可让用户重述〕\n` : '') + body;
}

export function readAssistantMemory(workflow: Pick<DramaWorkflow, 'assistantMemories'>, episodeId?: string) {
  return workflow.assistantMemories?.find(item => item.episodeId === episodeId)?.summary?.trim() || '';
}

/** 把模型返回的新记忆覆盖保存到当前集，其他集的记忆保持不变。 */
export function patchAssistantMemory(
  workflow: Pick<DramaWorkflow, 'assistantMemories'>,
  episodeId: string | undefined,
  summary: string,
) {
  const cleaned = cleanAssistantReply(summary).replace(/\n{3,}/g, '\n\n').trim().slice(0, 800);
  if (!cleaned) return workflow.assistantMemories;
  return [
    ...(workflow.assistantMemories ?? []).filter(item => item.episodeId !== episodeId),
    { episodeId, summary: cleaned, updatedAt: new Date().toISOString() },
  ];
}
