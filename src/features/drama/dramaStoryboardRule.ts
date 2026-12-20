import { isPreviousPrompt } from '@/features/canvas/previousPromptDefaults';

export const MAX_STORYBOARD_SECONDS = 30;

const intro = '你是短剧分镜导演。按原顺序把【原文片段】拆成可独立生成的视频。完整保留事件、因果、台词原文和说话人，不补写前后剧情。画风服从项目设置。';
const timing = `先估时，再切镜。普通中文约4字/秒，低声、情绪重或停顿多时约2至3字/秒。反应可与说话同时发生，必要时才额外留时间。超长先按说话回合、再按自然停顿顺延到下一条，不删词、不加速。`;
const flexible = `每条视频的时长由剧情和台词量决定，单条不超过${MAX_STORYBOARD_SECONDS}秒。按动作完成、问答结束、场景或时间转折自然分段，短过场可只用一镜，不为凑时长拼接无关剧情。`;
const fields = `【每条视频】
title：简短画面名，不含台词。duration：总时长，只写秒数，如“6秒”。
prompt：只写首镜开始时的静态画面，交代场景、景别、主体位置和朝向、姿态、表情、光线与空间关系。空镜只写环境。不写后续结果、运镜、秒数或声音。
shots：完整视频正文，一镜一行。从0s起连续、不重叠，最后终点等于duration。首行写明场景和起势，注明全片首帧起全屏单画面、无字幕、无水印。各行依次写时间段、景别、动作与可见反应、固定机位或一种主要运镜；按需接音效，再接该时段的人声。用视线、动作或声音衔接，保持服装、站位、道具状态连续，除非原文明确变化。画面重点用可见细节表达，不写解说式总结。

【引用与声音】
仅用【素材名称】原名作@引用。场景视角按机位选，角色造型按状态选。缺素材时用原文称谓或普通描述，不虚构@名称。referenceNames去重列出本条实际涉及的角色、场景或视角、道具等素材原名，不单列音色。
对白写“@角色说：{原文}”；角色心声写“@角色旁白：{原文}（不动口）”；无署名旁白写“旁白：{原文}（画外）”。仅【可用音色】列出的本人可在角色名后加“使用@角色音色”，未列出则不加，不借音色。画外人声不让画中人对口型。
dialogue：按出现顺序逐行原样汇总shots中的人声，保留归属和重复句，无则留空。videoPrompt留空，不另写第二版。`;

const first = '全片全屏单画面，无字幕、无水印。中景，@走廊，@甲面对右侧的门，抬手停在门前，固定机位。';
const last = '近景，@甲目光停在门上，指节轻敲两下，镜头缓推。音效：两声轻响。@甲说：{在吗？}';

function buildRule(plan: string, shots: string[]) {
  const example = { title: '门前停步', duration: '6秒', prompt: '@走廊，中景，@甲面向右侧的门，右手垂在身侧，侧窗透入冷光。',
    shots, dialogue: '@甲说：{在吗？}', videoPrompt: '', referenceNames: ['走廊', '甲'] };
  return [intro, `【拆分】\n${plan}\n${timing}`, fields,
    `仅返回合法JSON。示例仅演示结构和时序，名称、内容和秒数不套用：\n${JSON.stringify({ scenes: [example] })}`].join('\n\n');
}

export const DEFAULT_DRAMA_STORYBOARD_RULE = buildRule(flexible, [`0-3s ${first}`, `3-6s ${last}`]);
const acting = '用眼神、呼吸或微动作传递情绪，语气服从剧情。首行注明无配乐。';
export const CINEMATIC_SINGLE_RULE = buildRule(
  `一条视频一个连续镜头。duration取【单镜时长】，shots只写一条完整镜头，包含主动作、微表情、起势和落点。不可切机位、跳时空。${acting}`,
  ['0-6s 全屏单画面，无字幕、无水印、无配乐。@走廊，中景，@甲面向右侧的门，抬手迟疑，轻敲两下，固定机位。音效：两声轻响。@甲说：{在吗？}'],
);
export const CINEMATIC_MULTICUT_RULE = buildRule(
  `${flexible}\n每段围绕一个连续事件，按空间、动作细节、反应和情绪落点切镜，优先4至6镜，短段可减。每镜一个主动作。${acting}`,
  [`0-2s 无配乐。${first}`, '2-4s 特写，@甲指节微蜷，固定机位。', `4-6s ${last}`],
);

export const DRAMA_STORYBOARD_RULE_PRESETS = [
  { id: 'default', labelKey: 'dramaStudio.sbPresetDefault', rule: DEFAULT_DRAMA_STORYBOARD_RULE },
] as const;
export type DramaStoryboardRulePreset = typeof DRAMA_STORYBOARD_RULE_PRESETS[number];

// 已下线的两条「电影级微表情」预设：项目里存过旧文本时回退到默认规则
const RETIRED_STORYBOARD_RULES = [CINEMATIC_SINGLE_RULE, CINEMATIC_MULTICUT_RULE];

export function resolveDramaStoryboardRule(rule?: string | null): string {
  const text = rule?.trim();
  if (!text) return DEFAULT_DRAMA_STORYBOARD_RULE;
  if (RETIRED_STORYBOARD_RULES.includes(text)) return DEFAULT_DRAMA_STORYBOARD_RULE;
  return DRAMA_STORYBOARD_RULE_PRESETS.find(p => isPreviousPrompt(p.id, text))?.rule ?? text;
}

export function matchDramaStoryboardRulePreset(rule?: string | null): string {
  const text = resolveDramaStoryboardRule(rule);
  return DRAMA_STORYBOARD_RULE_PRESETS.find((preset) => preset.rule === text)?.id || 'custom';
}
