import i18n from '@/i18n';
import { createDramaTextGenerator, storyboardContext } from '@/features/project/dramaAnalysis';
import { normalizeDramaStylePrompt } from '@/features/canvas/application/workflowStyle';
import { currentDrama } from './dramaAssetService';
import { patchDramaWorkflow, type DramaWorkflow } from './dramaEditorService';
import { editableVideoPrompt, resolveDramaSceneDuration } from './dramaStoryboardService';
import { editVideoText } from './dramaDialogue';
import { appendEpisodeMessage, episodeMessages } from './dramaEpisodeReport';
import { assistantAnswer, cleanAssistantReply, cleanExtractedShotText, fitShotTimeline, recoverDuplicateTail } from './dramaAssistantText';
import {
  DRAMA_ASSISTANT_GUIDE, buildAssetOverview, buildConversationHistory, buildEpisodeOverview, buildRoleReviewOverview,
  patchAssistantMemory, readAssistantMemory,
} from './dramaAssistantContext';
import { createShotSubjects } from './dramaShotSubjects';

export { cleanExtractedShotText, fitShotTimeline };
type Message = NonNullable<DramaWorkflow['assistantMessages']>[number];

function appendMessage(projectId: string, episodeId: string | undefined, role: Message['role'], text: string,
  sceneId?: string, videoDraft?: string) {
  const { workflow } = currentDrama(projectId);
  const assistantMessages = appendEpisodeMessage(workflow, episodeId, role, text, false, { sceneId, videoDraft });
  patchDramaWorkflow(projectId, { assistantMessages });
}

function targetContext(projectId: string, sceneId?: string) {
  const { storyboard, assets, workflow } = currentDrama(projectId);
  const shot = storyboard?.data.scenes.find(scene => scene.id === sceneId);
  const items = assets?.data.assetsList ?? [];
  const total = shot ? resolveDramaSceneDuration(shot, workflow.videoDuration) : 0;
  if (!shot) return { context: '', total, items, shot, original: '', preset: '' };
  const { context: rules, preset } = storyboardContext(items, {
    rule: workflow.storyboardRule, seconds: total, style: normalizeDramaStylePrompt(workflow.stylePrompt),
  });
  const siblings = storyboard!.data.scenes.filter(scene => scene.segmentId === shot.segmentId);
  const index = siblings.indexOf(shot);
  const original = recoverDuplicateTail(shot.shots || [], total) || editableVideoPrompt(shot);
  const context = [
    '下列原分镜分析规则只用于当前分镜的内容、时序与声音。沿用其中的 shots 写法，本次不拆分整集，不输出 scenes 或首帧图提示词。',
    rules,
    '【目标分镜】第' + (index + 1) + '镜 ' + shot.title + '，固定总长' + total + '秒。以当前时长为准，勿沿用其他分镜的时长。',
    '【当前首帧】' + shot.prompt,
    '【当前视频提示词】\n' + original,
    index > 0 && '【上镜落点，仅供衔接】' + editableVideoPrompt(siblings[index - 1]).slice(-240),
    siblings[index + 1] && '【下镜起势，仅供衔接】' + editableVideoPrompt(siblings[index + 1]).slice(0, 240),
    '只改用户指定部分，保留其他动作、原台词及说话人。新增引入要在总时长内安排。第一行在时间范围后先写清场景环境与人物画面站位（左右、前后、远近、朝向和彼此关系），再写起势动作；单人也说明人物与环境或关键物的位置关系，空镜只写环境。每行以 0-3s 这样的时间段开头，连续到' + total + '秒，不重复写第二版。',
  ].filter(Boolean).join('\n\n');
  return { context, total, items, shot, original, preset };
}

function prepareDraft(text: string, target: ReturnType<typeof targetContext>, question = '') {
  const { items, total, original, preset } = target;
  const timed = fitShotTimeline(text, total);
  const subjects = createShotSubjects(items);
  const voices = new Set(items.filter(asset => asset.type === 'role' && asset.voiceUrl?.trim()).map(asset => asset.name.trim()));
  const annotated = timed.split(/(\{[^}]*\})/gu).map((part, index) => {
    if (index % 2) return part;
    const visual = subjects.annotate(part);
    for (const match of visual.matchAll(/@/gu)) {
      const rest = visual.slice(match.index + 1);
      if (!subjects.names.some(name => rest.startsWith(name))) throw new Error(i18n.t('dramaStudio.assistantUnknownAsset'));
    }
    return visual.replace(/@([^\s@，。；：:{}（）]+?)(?:\s*使用\s*@[^\s@，。；：:{}（）]+?音色)?\s*(说|旁白)(?=\s*[:：])/gu,
      (_, name, verb) => '@' + name + (voices.has(name) ? '使用@' + name + '音色' : '') + verb);
  }).join('');
  const dialogue = (body: string) => (editVideoText(body).dialogue || '').replace(/使用@[^@\s]+?音色/gu, '').replace(/\s/gu, '');
  const before = dialogue(original);
  if (before && before !== dialogue(annotated) && !/(?:台词|对白|旁白|改口|说话人|配音|独白|dialogue|voiceover)/iu.test(question)) {
    throw new Error(i18n.t('dramaStudio.assistantDialogueChanged'));
  }
  if (preset === 'custom') return annotated;
  const first = annotated.split('\n')[0];
  const missing = ['全屏单画面', '无字幕', '无水印'].filter(term => !first.includes(term));
  return missing.length ? annotated.replace(/^(\S+ )/u, '$1' + missing.join('、') + '。') : annotated;
}

export async function askDramaAssistant(options: {
  projectId: string; model: string; question: string; episode: string; episodeId?: string; sceneId?: string;
  isActive: () => boolean;
}) {
  const { projectId, model, episode, sceneId, isActive } = options;
  const question = options.question.trim();
  if (!question || !model || !isActive()) return;
  const { input, assets, workflow, storyboard } = currentDrama(projectId);
  const allAssets = assets?.data.assetsList ?? [];
  const allScenes = storyboard?.data.scenes ?? [];
  const target = targetContext(projectId, sceneId);
  const targetSegmentId = target.shot?.segmentId;
  const episodeScenes = targetSegmentId
    ? allScenes.filter(scene => scene.segmentId === targetSegmentId)
    : target.shot
      ? allScenes
      : options.episodeId ? allScenes.filter(scene => scene.segmentId === options.episodeId) : allScenes;
  const messages = episodeMessages(workflow, options.episodeId);
  const history = buildConversationHistory(messages, episodeScenes, { targetSceneId: target.shot?.id });
  const memory = readAssistantMemory(workflow, options.episodeId);
  const relevant = messages.filter(message => !message.report && (!message.sceneId || message.sceneId === sceneId));
  const last = relevant[relevant.length - 1];
  const choice = /^\d{1,2}$/u.test(question) && last?.role === 'assistant'
    ? cleanAssistantReply(last.text).split('\n').find(line => new RegExp('^\\s*(?:\\*\\*)?' + question + '[.、）)]').test(line)) : '';
  appendMessage(projectId, options.episodeId, 'user', question, sceneId);
  const prompt = [
    '你是华艺画布的“漫剧 AI 助手”，熟悉漫剧制作工作台的工作流。只给最终答复，不输出思考、推测或复述，不声称已直接修改项目。默认用简体中文。',
    DRAMA_ASSISTANT_GUIDE,
    '【项目】剧本标题：' + (input?.data.scriptTitle ?? ''),
    '【设定段，仅用于素材提取】' + (workflow.setupScript ?? '').slice(0, 1500),
    '【本集剧本】\n' + episode.slice(0, 8000),
    '【本集素材】\n' + buildAssetOverview(allAssets),
    '【本集分镜总览】\n' + buildEpisodeOverview(episodeScenes, allAssets, {
      targetSceneId: target.shot?.id, defaultDuration: workflow.videoDuration,
    }),
    '【本集角色核对】' + buildRoleReviewOverview(episode, episodeScenes, allAssets),
    target.context,
    memory && '【已记住的本集约定与偏好】\n' + memory,
    '【近期对话（同一集，可能涉及其他分镜）】\n' + (history || '（暂无）'),
    '【用户本次提问】\n' + question,
    choice && '用户选定的原方案，按这一项执行：' + choice,
    '数字选择对应上条明确列出的选项，找不到对应项时只问一句澄清，不猜、不生成草稿。上文确认的时长、人物设定和画风偏好继续有效，除非用户明确更改；用户提到“刚才/上一条/之前”时以近期对话为准，不重复追问已经确认的信息。',
    '回答前先对照本集剧本、素材、目标分镜和上文对话。修改分镜时只改用户指定的部分，保留其他动作、原台词及说话人。',
    '本次只返回一个 JSON 对象 {"reply":"给用户的简短答复","shots":[],"memory":""}。reply 默认一至三句，除非用户要求详细说明。禁止表格、重复方案或把镜头正文写入 reply。',
    'memory 只在出现值得跨轮保留的稳定信息时填写（用户偏好、画风/时长约定、剧情设定、已确认的修改决定），把旧记忆和新增内容合并成一份简短记忆，不超过 500 字；没有新信息时留空字符串。',
    target.shot ? '修改分镜时 shots 为可直接替换的完整镜头字符串数组，只给一版。普通咨询、待确认或列选项时 shots 为空。' : '当前未选分镜，shots 为空。',
  ].filter(Boolean).join('\n\n');
  const generate = await createDramaTextGenerator(model, undefined, true);
  if (!isActive()) return;
  const raw = await generate(prompt);
  if (!isActive()) return;
  const { reply, draft, memory: nextMemory } = assistantAnswer(raw);
  const candidate = draft || (target.shot ? cleanExtractedShotText(reply) : '');
  const videoDraft = candidate && target.shot ? prepareDraft(candidate, target, choice || question) : undefined;
  if (!reply && !videoDraft) throw new Error(i18n.t('dramaStudio.emptyAssistantReply'));
  if (options.episodeId && !episodeMessages(currentDrama(projectId).workflow, options.episodeId).length) return;
  const summary = videoDraft && !draft ? '' : reply;
  appendMessage(projectId, options.episodeId, 'assistant', summary || i18n.t('dramaStudio.draftReady'), sceneId, videoDraft);
  if (nextMemory && isActive()) {
    const latest = currentDrama(projectId);
    const assistantMemories = patchAssistantMemory(latest.workflow, options.episodeId, nextMemory);
    if (assistantMemories) patchDramaWorkflow(projectId, { assistantMemories });
  }
}

export async function rewriteSceneFrame(projectId: string, sceneId: string, model: string, reply: string, isActive: () => boolean) {
  const { shot, items } = targetContext(projectId, sceneId);
  if (!shot) throw new Error(i18n.t('dramaStudio.sceneMissing'));
  const memory = readAssistantMemory(currentDrama(projectId).workflow, shot.segmentId);
  const generate = await createDramaTextGenerator(model, undefined, true);
  if (!isActive()) return '';
  const raw = await generate([
    '根据助手回复和修改稿重写本镜的静态首帧提示词。仅落实明确的视觉修改，保留其余构图、人物和 @素材名。不要写时间段、运镜、对白、音色、解释或后续动作。无明确画面修改或有多个待选方案则返回空字符串。只返回 JSON 对象 {"prompt":"完整首帧提示词"}。',
    memory && '用户已确认的本集偏好与约定（须遵守）：\n' + memory,
    '素材名：' + createShotSubjects(items).names.join('、'),
    '分镜：' + shot.title, '原首帧：' + shot.prompt, '助手回复和修改稿：' + reply,
  ].filter(Boolean).join('\n'));
  if (!isActive()) return '';
  let value: unknown;
  try { value = JSON.parse(raw.trim().replace(/^```(?:json)?\s*|\s*```$/gi, '')).prompt; } catch { value = null; }
  if (typeof value !== 'string' || !value.trim() || value.trim() === 'NONE') throw new Error(i18n.t('dramaStudio.noFramePrompt'));
  return value.trim();
}

export async function extractDramaSceneVideoPrompt(options: {
  projectId: string; model: string; sceneId: string; reply: string; isActive: () => boolean;
}) {
  const { projectId, model, sceneId, isActive } = options;
  const target = targetContext(projectId, sceneId);
  if (!target.shot) throw new Error(i18n.t('dramaStudio.sceneMissing'));
  const reply = cleanAssistantReply(options.reply);
  if (!reply) throw new Error(i18n.t('dramaStudio.assistantNoPrompt'));
  const direct = cleanExtractedShotText(reply);
  if (direct) return prepareDraft(direct, target, reply);
  const memory = readAssistantMemory(currentDrama(projectId).workflow, target.shot.segmentId);
  const prompt = [
    target.context,
    memory && '用户已确认的本集偏好与约定（须遵守）：\n' + memory,
    '【旧回复，作为编辑要求】\n' + reply,
    '按照原规则只输出本镜一版完整 shots，每行以秒数范围开头。不要表格、标题、编号或解释。禁止把备选方案、配音表再写一遍。若没有明确可执行的修改或仍有多个方案待选，只输出 NONE。',
  ].filter(Boolean).join('\n\n');
  const generate = await createDramaTextGenerator(model, undefined, true);
  if (!isActive()) return '';
  const raw = await generate(prompt);
  if (!isActive()) return '';
  const cleaned = cleanExtractedShotText(raw);
  if (!cleaned) throw new Error(i18n.t('dramaStudio.assistantNoPrompt'));
  return prepareDraft(cleaned, target, reply);
}
