import i18n from '@/i18n';
import { createDramaTextGenerator } from '@/features/project/dramaAnalysis';
import { currentDrama } from './dramaAssetService';
import { patchDramaWorkflow, type DramaWorkflow } from './dramaEditorService';
import { resolveDramaSceneDuration, resolveDramaSceneVideoPrompt } from './dramaStoryboardService';

import { appendEpisodeMessage, episodeMessages } from './dramaEpisodeReport';

type Message = NonNullable<DramaWorkflow['assistantMessages']>[number];

function appendMessage(projectId: string, episodeId: string | undefined, role: Message['role'], text: string) {
  const { workflow } = currentDrama(projectId);
  const assistantMessages = appendEpisodeMessage(workflow, episodeId, role, text);
  patchDramaWorkflow(projectId, { assistantMessages });
  return episodeMessages({ assistantMessages }, episodeId);
}

export async function askDramaAssistant(options: {
  projectId: string; model: string; question: string; episode: string; episodeId?: string; sceneId?: string;
  isActive: () => boolean;
}) {
  const { projectId, model, episode, sceneId, isActive } = options;
  const question = options.question.trim();
  if (!question || !model || !isActive()) return;
  const { input, assets, storyboard, workflow } = currentDrama(projectId);
  const shot = storyboard?.data.scenes.find(scene => scene.id === sceneId);
  const history = appendMessage(projectId, options.episodeId, 'user', question);
  const prompt = [
    '你是漫剧制作工作台的剧本与素材助手。给出具体、可执行的建议，使用用户提问的语言。你只能提供文字建议，不要声称已修改项目或生成图片。',
    '剧本标题：' + (input?.data.scriptTitle ?? ''),
    '背景设定：' + (workflow.setupScript ?? '').slice(0, 1500),
    '本集剧本：\n' + episode.slice(0, 5000),
    '当前素材：\n' + (assets?.data.assetsList ?? []).map(asset => [asset.name, asset.type, asset.desc].join(' · ')).join('\n').slice(0, 4000),
    shot && '目标分镜：' + [shot.title, shot.prompt, shot.dialogue].filter(Boolean).join('\n').slice(0, 2000),
    '近期对话：\n' + history.slice(-6, -1).map(m => (m.role === 'user' ? '用户：' : '助手：') + m.text.slice(0, 1000)).join('\n'),
    '用户本次提问：\n' + question,
  ].filter(Boolean).join('\n\n');
  const generate = await createDramaTextGenerator(model);
  if (!isActive()) return;
  const reply = (await generate(prompt)).trim();
  if (!isActive()) return;
  if (!reply) throw new Error(i18n.t('dramaStudio.emptyAssistantReply'));
  // 从最新项目追加，保留等待回答时的剧本、模型和分镜编辑。
  // 切集后仍写回原对话；已删除的集不再追加。
  if (options.episodeId && !episodeMessages(currentDrama(projectId).workflow, options.episodeId).length) return;
  appendMessage(projectId, options.episodeId, 'assistant', reply);
}

/** 模型整理结果里去掉 Markdown、说明文字，只留「时间段 开头」的镜头行。 */
export function cleanExtractedShotText(raw: string): string {
  const text = raw.replace(/^```[^\n]*$/gm, '').replace(/^```\s*$/gm, '');
  const lines = text.split('\n').map(line => line
    .replace(/^\s*[-*•]\s+/, '')
    .replace(/\*\*|__|`/g, '')
    .replace(/^#+\s*/, '')
    .trim()).filter(Boolean);
  // 只接受带时间段的镜头行，其余一律丢弃；一条都没有说明回复里没有可执行镜头
  return lines.filter(line => /^\d+(?:\.\d+)?\s*(?:s|秒)?\s*[-–—~至到]\s*\d+(?:\.\d+)?\s*(?:s|秒)/i.test(line)).join('\n');
}

/**
 * 把助手的自由文本回复整理成目标分镜的「视频提示词」：
 * 只保留可执行的镜头行（0-3s 景别/动作/运镜/音效/对白），去掉分析、解释和 Markdown。
 * 回复里没有针对该分镜的画面内容时抛错，不把对话原文照搬进提示词。
 */
export async function extractDramaSceneVideoPrompt(options: {
  projectId: string; model: string; sceneId: string; reply: string; isActive: () => boolean;
}): Promise<string> {
  const { projectId, model, sceneId, reply, isActive } = options;
  const { assets, storyboard } = currentDrama(projectId);
  const scene = storyboard?.data.scenes.find(item => item.id === sceneId);
  if (!scene) throw new Error(i18n.t('dramaStudio.sceneMissing'));
  const assetNames = JSON.stringify((assets?.data.assetsList ?? []).map(({ type, name }) => ({ type, name })));
  const total = resolveDramaSceneDuration(scene);
  const prompt = [
    '你是短剧视频提示词编辑。把助手回复里针对目标分镜的内容，整理成可直接提交视频模型的视频提示词，不要回答问题、不要解释。',
    '只输出整理后的提示词正文：一镜一行，每行以时间段开头（如 0-3s、3-7s），从 0s 起连续、不重叠，最后一行终点必须等于分镜总时长。',
    '保留景别、主体动作、表情、运镜、音效和对白。对白写成 @角色说：{原文}；角色心声写成 @角色旁白：{原文}（不动口）。',
    '不要输出分析、解释、标题、编号、建议拆分、配音说明，不要 Markdown 符号（#、**、- 等）。',
    '只使用【素材名称】里的原名做 @引用，不要编造名称。',
    '如果助手回复里没有针对这条分镜的可执行画面内容，只输出 NONE。',
    '【素材名称】' + assetNames,
    '【总时长】' + total + '秒',
    '【目标分镜】' + [scene.title, scene.duration, resolveDramaSceneVideoPrompt(scene)].filter(Boolean).join('\n').slice(0, 1500),
    '【助手回复】\n' + reply.slice(0, 6000),
  ].filter(Boolean).join('\n\n');
  const generate = await createDramaTextGenerator(model);
  if (!isActive()) return '';
  const raw = (await generate(prompt)).trim();
  if (!isActive()) return '';
  if (!raw) throw new Error(i18n.t('dramaStudio.emptyAssistantReply'));
  const cleaned = cleanExtractedShotText(raw);
  if (!cleaned || /^NONE$/i.test(cleaned)) throw new Error(i18n.t('dramaStudio.assistantNoPrompt'));
  return fitShotTimeline(cleaned, total);
}

/** 整理出来的镜头行必须首尾相接、覆盖整条分镜时长，否则视频生成会报时间轴不匹配。 */
export function fitShotTimeline(text: string, total: number): string {
  if (!(total > 0)) return text;
  const timed = text.split('\n').map(line => {
    const match = /^\s*(?:(?:镜头\s*\d+\s*[:：]?\s*)?[(（【\[]?\s*)(\d+(?:\.\d+)?)\s*(?:s|秒)?\s*(?:->|[-~～—–至到])\s*(\d+(?:\.\d+)?)\s*(?:s|秒)/i.exec(line);
    return match ? { line, start: Number(match[1]), end: Number(match[2]) } : null;
  });
  // 允许个别行没写时间段：只对有时间的行做首尾矫正，保证整体连续
  const rows = timed.filter(Boolean) as { line: string; start: number; end: number }[];
  if (!rows.length) return text;
  let cursor = 0;
  const fixed = new Map<number, string>();
  rows.forEach((row, i) => {
    const start = cursor;
    const end = i === rows.length - 1 ? total : Math.max(start + 0.1, row.end);
    cursor = end;
    fixed.set(timed.indexOf(row), row.line.replace(/^(\s*(?:(?:镜头\s*\d+\s*[:：]?\s*)?[(（【\[]?\s*))\d+(?:\.\d+)?(\s*(?:s|秒)?\s*(?:->|[-~～—–至到])\s*)(\d+(?:\.\d+)?)/i,
      (_m, head, arrow) => `${head}${start}${arrow}${end}`));
  });
  return text.split('\n').map((line, i) => fixed.get(i) ?? line).join('\n');
}
