import i18n from '@/i18n';
import { createShotSubjects } from '../drama/dramaShotSubjects';
import { validDramaTimeline, parseDramaDurationSeconds } from '../drama/dramaTimeline';
import { normalizeSubjectAsset } from '@/features/canvas/nodes/scriptNodeUtils';
import type { ScriptSegmentItem, StoryboardPromptSceneItem, SubjectAssetItem } from '@/features/canvas/domain/canvasNodes';

type Row = Record<string, unknown>;

function record(value: unknown): Row {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Row : {};
}

function firstText(...values: unknown[]): string {
  return values.find((value): value is string => typeof value === 'string' && !!value.trim())?.trim() || '';
}

export class DramaFormatError extends Error {
  constructor(reason: 'json' | 'list' | 'asset' | 'shot' | 'timeline' | 'duration' | 'single', row = 0) {
    super(i18n.t('dramaStudio.format.' + reason, { row }));
  }
}

function readResult(text: string): unknown {
  const clean = text.trim().replace(/^<think>[\s\S]*?<\/think>\s*/i, '');
  const fenced = clean.match(/^\s*\x60{3}(?:json)?[ \t]*\r?\n([\s\S]*?)^\s*\x60{3}[ \t]*$/im);
  const source = fenced ? fenced[1].trim() : clean;
  const start = source.search(/[[{]/);
  if (start >= 0) {
    const end = source.lastIndexOf(source[start] === '[' ? ']' : '}');
    try {
      return JSON.parse(source.slice(start, end + 1));
    } catch { /* Never accept a partial list from a truncated response. */ }
  }
  throw new DramaFormatError('json');
}

function resultList(value: unknown, keys: string[]): unknown[] {
  if (Array.isArray(value)) return value;
  for (const key of keys) {
    const rows = record(value)[key];
    if (Array.isArray(rows)) return rows;
  }
  throw new DramaFormatError('list');
}

const assetGroups: Array<{ type: 'role' | 'scene' | 'tool'; keys: string[] }> = [
  { type: 'role', keys: ['characters', 'roles', '角色', '人物'] },
  { type: 'scene', keys: ['scenes', 'locations', '场景'] },
  // 生物（动物、坐骑、神兽、怪物）统一归入道具
  { type: 'tool', keys: ['props', 'tools', '道具', '物品', 'creatures', 'animals', '生物', '动物'] },
];

export function parseDramaAssets(text: string): SubjectAssetItem[] {
  const result = readResult(text);
  const root = record(result);
  const value = root.assetsList ?? root.assets ?? root['素材'] ?? root['资产'] ?? result;
  let rows: unknown[];
  if (Array.isArray(value)) {
    rows = value;
  } else {
    const grouped = record(value);
    rows = [];
    let found = false;
    for (const { type, keys } of assetGroups) {
      for (const key of keys) {
        if (!(key in grouped)) continue;
        found = true;
        const group = grouped[key];
        if (!Array.isArray(group)) throw new DramaFormatError('list');
        for (const item of group) rows.push({ ...(typeof item === 'string' ? { name: item } : record(item)), type });
      }
    }
    if (!found) throw new DramaFormatError('list');
  }
  return rows.map((item, index) => {
    const row = record(item);
    const asset = normalizeSubjectAsset({
      ...row,
      name: firstText(row.name, row.assetName, row.title, row['名称'], row['名字'], row['角色名'], row['场景名']),
      type: firstText(row.type, row.category, row.kind, row['类型'], row['类别']),
      desc: firstText(row.desc, row.description, row.appearance, row['描述'], row['外貌']),
      prompt: firstText(row.prompt, row.image_prompt, row.imagePrompt, row['图片提示词'], row['提示词']),
    });
    if (!asset) throw new DramaFormatError('asset', index + 1);
    return { ...asset, id: crypto.randomUUID() };
  });
}

function details(value: unknown): string[] {
  if (typeof value === 'string') return value.split('\n').map((line) => line.trim()).filter(Boolean);
  if (Array.isArray(value)) return value.flatMap(details);
  return Object.entries(record(value)).flatMap(([key, entry]) =>
    typeof entry === 'string' && entry.trim() ? [key + ' · ' + entry.trim()] : []);
}

export function parseDramaShots(text: string, episode: ScriptSegmentItem, offset: number, assets: SubjectAssetItem[] = [],
  plan?: { max?: number; single?: number }): StoryboardPromptSceneItem[] {
  const subjects = createShotSubjects(assets);
  const rows = resultList(readResult(text), ['scenes', 'shots', 'storyboard', 'storyboards', '分镜', '镜头']);
  if (!rows.length) throw new DramaFormatError('list');
  return rows.map((item, index) => {
    const row = record(item);
    const dialogue = firstText(row.dialogue, row['台词'], row['对白'], row['旁白']);
    const shotDetails = details(row.shots ?? row.details ?? row['运镜说明'] ?? row['分镜描述']);
    const extraDetails = ['camera', 'sound', '运镜', '音效'].flatMap((key) => details({ [key]: row[key] }));
    shotDetails.push(...extraDetails);
    const prompt = firstText(row.prompt, row.imagePrompt, row.image_prompt, row.visual, row.description, row['画面'], row['画面描述'], row['画面提示词'])
      || (plan ? '' : shotDetails.join('\n'));
    if (!prompt) throw new DramaFormatError('shot', index + 1);
    const number = offset + index + 1;
    const duration = row.duration ?? row['时长'];
    if (plan) {
      const seconds = parseDramaDurationSeconds(duration, 0);
      if (plan.single && (seconds !== plan.single || shotDetails.length !== 1)) throw new DramaFormatError('single', index + 1);
      if (plan.max && (!seconds || seconds > plan.max)) throw new DramaFormatError('duration', index + 1);
      if (!validDramaTimeline(shotDetails, seconds, true)) throw new DramaFormatError('timeline', index + 1);
    }
    return subjects.bind({
      id: episode.id + '-shot-' + number, segmentId: episode.id,
      title: firstText(row.title, row.name, row['镜头标题'], row['标题']) || i18n.t('dramaStudio.shotNumber', { number }),
      duration: typeof duration === 'number' ? i18n.t('dramaStudio.seconds', { number: duration }) : firstText(duration),
      prompt, dialogue: dialogue || undefined, shots: shotDetails, videoPrompt: plan ? '' : firstText(row.videoPrompt, row.video_prompt, row['视频提示词']),
      gridRows: 1, gridCols: 1,
      assetSelection: { roleNodeIds: [], sceneNodeIds: [], propNodeIds: [], voiceNodeIds: [] },
    }, row.referenceNames);
  });
}

type Heading = { title: string; line: number };

/** 「第1集」「第一话」「Episode 3」这类行首集号 */
const EPISODE_NUMBER_PREFIX = /^(?:第\s*[零〇一二两三四五六七八九十百千万\d０-９]+\s*[集话章]|(?:episode|ep\.?)\s*\d+\b)/i;
/** 集号后面可能出现的分隔符（「第1集｜立冬初遇」的 ｜ 就属于这一类） */
const EPISODE_TITLE_SEPARATOR = /^[\s：:·.、，,|｜/\\—－–~～\-_（）()《》「」『』【】\[\]]+/;
/** 「第3集里他说……」不是标题，是正文 */
const EPISODE_SENTENCE_TAIL = /^[里中后的之时候当那这其内]/;
/** 剧本正文前常见的设定段落（角色/场景/道具特征提示词），不能混进某一集正文 */
const SCRIPT_SETUP_MARKER = /(特征提示词|AI\s*提示词|主要角色|人物小传|角色设定|场景设定|道具设定|世界观|故事梗概|人物关系表?)/;

function episodeHeadingTitle(source: string): string {
  const title = source.trim().replace(/^(?:#{1,6}\s*|\*{1,2}|【|\[)+/, '').replace(/[\]*】]+$/, '').trim();
  const prefix = EPISODE_NUMBER_PREFIX.exec(title);
  if (!prefix) return '';
  const rest = title.slice(prefix[0].length);
  if (!rest) return title;
  const separated = EPISODE_TITLE_SEPARATOR.test(rest);
  // 「第1集立冬初遇」这种紧贴写法也认，但整行必须很短，避免把正文首句当标题
  if (!separated && (title.length > 16 || EPISODE_SENTENCE_TAIL.test(rest))) return '';
  return title;
}

/**
 * 把整本剧本拆成「设定段落 + 分集」。
 * 设定段落（角色/场景/道具特征提示词）只用于素材提取，不能算进任何一集的正文，
 * 否则分镜会照着设定硬编出剧本里不存在的剧情。
 */
export function splitScriptEpisodes(script: string): { setup: string; episodes: ScriptSegmentItem[] } {
  const lines = script.split(/\r\n?|\n/);
  const headings: Heading[] = [];
  for (const [line, source] of lines.entries()) {
    const title = episodeHeadingTitle(source);
    if (title) headings.push({ line, title });
  }
  if (!headings.length) {
    return { setup: '', episodes: script.trim()
      ? [{ id: 'episode-1', title: i18n.t('dramaStudio.episodeNumber', { number: 1 }), text: script }]
      : [] };
  }
  const firstLine = headings[0].line;
  const preamble = lines.slice(0, firstLine).join('\n').trim();
  const setup = preamble && (SCRIPT_SETUP_MARKER.test(preamble.slice(0, 1200)) || preamble.length > 800) ? preamble : '';
  // 前言不是设定段落时，仍算作第一集的开头，避免丢内容
  const firstStart = setup ? firstLine : 0;
  const episodes = headings.map((item, index) => ({
    id: 'episode-' + (index + 1), title: item.title,
    text: lines.slice(index === 0 ? firstStart : item.line, headings[index + 1]?.line).join('\n').trim(),
  })).filter((episode) => episode.text.trim())
    .map((episode, index) => ({ ...episode, id: 'episode-' + (index + 1) }));
  return { setup, episodes };
}

export function findScriptEpisodes(script: string): ScriptSegmentItem[] {
  return splitScriptEpisodes(script).episodes;
}

/**
 * 老项目里整本剧本被当成一集（设定段落 + 正文挤在同一个 segment 里），
 * 做分镜前先把开头那段设定切掉，只留真正的剧情。
 */
export function stripSetupFromEpisodeText(text: string): string {
  const lines = text.split(/\r\n?|\n/);
  const headingAt = lines.findIndex((line) => episodeHeadingTitle(line));
  if (headingAt <= 0) return text;
  const preamble = lines.slice(0, headingAt).join('\n').trim();
  if (!preamble) return text;
  if (!(SCRIPT_SETUP_MARKER.test(preamble.slice(0, 1200)) || preamble.length > 800)) return text;
  return lines.slice(headingAt).join('\n').trim();
}
