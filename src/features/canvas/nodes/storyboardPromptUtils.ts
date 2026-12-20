import type {
  ScriptSegmentItem,
  StoryboardPromptSceneItem,
  StoryboardPromptAssetSelection,
} from '@/features/canvas/domain/canvasNodes';

export function emptyStoryboardAssetSelection(): StoryboardPromptAssetSelection {
  return {
    roleNodeIds: [],
    roleAssetKeys: [],
    sceneNodeIds: [],
    propNodeIds: [],
    voiceNodeIds: [],
  };
}

export function resolveStoryboardGridForShotCount(shotCount: number): { rows: number; cols: number } {
  const safeCount = Math.max(1, Math.min(12, Math.round(shotCount) || 1));
  if (safeCount === 1) return { rows: 1, cols: 1 };
  if (safeCount === 2) return { rows: 1, cols: 2 };
  const cols = Math.min(4, Math.ceil(Math.sqrt(safeCount)));
  return { rows: Math.ceil(safeCount / cols), cols };
}

export function cleanStoryboardScenePromptText(prompt: string): string {
  return prompt
    .replace(/^\s*(?:N\s*宫格分镜图|N宫格分镜图|宫格分镜图)\s*[,，、。:：-]?\s*/iu, '')
    .replace(/^\s*(?:photorealistic|hyper\s*realistic|cinematic\s*short\s*drama|storyboard|真实摄影|短剧分镜)(?:\s*[,，、。:：-]\s*)*/iu, '')
    .replace(/^\s*(?:photorealistic|hyper\s*realistic|cinematic\s*short\s*drama|storyboard)(?:\s*[,，、。:：-]\s*)*/iu, '')
    .replace(/\s*(?:无水印[，,、。]?\s*无字幕[，,、。]?\s*避免画面文字[。.]?)\s*$/u, '')
    .trim();
}

export function cleanStoryboardVideoPromptText(prompt: string): string {
  return cleanStoryboardScenePromptText(prompt)
    .replace(/[，,、；;]?\s*画面重点(?:是|为|在于|：|:)?[^。！？\n；;]*(?:[。！？；;]|$)/gu, '')
    .replace(/[，,、；;]?\s*(?:重点表现|重点突出|主要突出)(?:是|为|：|:)?[^。！？\n；;]*(?:[。！？；;]|$)/gu, '')
    .replace(/[ \t]+$/gmu, '')
    .replace(/\n{3,}/gu, '\n\n')
    .trim();
}

export const DEFAULT_STORYBOARD_PROMPT_RULE = `每个Scene对应一条结果，保留原顺序和时长。prompt只描述起始画面的景别、站位、朝向、表情和光线，空镜只写环境。不写运镜、声音、宫格排版和风格前后缀。shots逐镜写连续时间段、可见动作、景别与反应。`;

export const DEFAULT_VIDEO_PROMPT_RULE = `videoPrompt是可独立生成视频的完整正文。按原文、参考图及已有镜头顺序，从0秒连续覆盖Scene时长，无重叠和空档。按剧情安排镜数，短过场可一镜。以@素材原名交代场景和起势，保持站位、造型、动作、道具衔接，不增删情节。
每镜写景别、动作、可见反应、固定机位或一种主要运镜；必要时接音效，再接本镜人声。普通中文约4字/秒，慢语约2至3字/秒，停顿按需安排。保留说话人和台词原文，区分对白与无口型的旁白，只引用本人已有音色。
首帧起全屏单画面，无字幕、水印或分屏。用画面传达重点，不写解释性总结。`;

export const DEFAULT_STORYBOARD_IMAGE_PROMPT_RULE = `生成一张带标注的导演制作板，按当前画幅排版。严格对应参考图与Scene的角色、场景、道具和镜头顺序，不补写剧情。
主区按实际镜头数逐行展示：时间段、无字镜头画面、景别与运镜箭头、动作和台词及音效说明。注释放在画格外，文字简洁清晰。不得把说明文字画进剧情画面。
下方概括空间布局、机位方向、视线、关键道具、主光方向和色板；空镜省略人物站位。保持项目画风。`;

export function buildStoryboardPromptGenerationPrompt(input: {
  segments: ScriptSegmentItem[];
  assetSummary: string;
  rule?: string;
  videoRule?: string;
}): string {
  const segmentText = input.segments.map((segment, index) => [
    `Scene ${index + 1}：${segment.title}`,
    segment.duration ? `时长：${segment.duration}` : '',
    segment.characters?.length ? `角色：${segment.characters.join('、')}` : '',
    segment.text,
    segment.transitionLogic ? `衔接：${segment.transitionLogic}` : '',
    segment.endingBeat ? `落点：${segment.endingBeat}` : '',
  ].filter(Boolean).join('\n')).join('\n\n');
  const rule = input.rule?.trim() || DEFAULT_STORYBOARD_PROMPT_RULE;
  const videoRule = input.videoRule?.trim() || DEFAULT_VIDEO_PROMPT_RULE;

  return [
    '你是短剧分镜导演。请把每个 Scene 拆成可生成画面的分镜提示词。',
    '必须返回 JSON，不要 Markdown，不要解释。',
    'JSON 格式：{"scenes":[{"title":"Scene 标题","duration":"8秒","shots":["0-5s 中景：@角色 在 @场景 ...","5-8s 近景：@角色 ..."],"prompt":"完整图片分镜提示词","videoPrompt":"完整视频提示词"}]}',
    '【分镜提示词规则】',
    rule,
    ...(rule === videoRule ? [] : ['【视频提示词规则】', videoRule]),
    input.assetSummary ? `【可用资产】\n${input.assetSummary}` : '',
    `【剧本分段】\n${segmentText}`,
  ].filter(Boolean).join('\n\n');
}

function extractJsonObject(text: string): unknown | null {
  const trimmed = text.trim();
  const direct = tryParseJson(trimmed);
  if (direct) return direct;
  const start = trimmed.indexOf('{');
  const end = trimmed.lastIndexOf('}');
  if (start >= 0 && end > start) {
    return tryParseJson(trimmed.slice(start, end + 1));
  }
  return null;
}

function tryParseJson(text: string): unknown | null {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return null;
  }
}

function normalizeStringArray(value: unknown): string[] {
  return Array.isArray(value)
    ? value.map((item) => (typeof item === 'string' ? item.trim() : '')).filter(Boolean)
    : [];
}

export function parseStoryboardPromptScenes(
  text: string,
  fallbackSegments: ScriptSegmentItem[]
): StoryboardPromptSceneItem[] {
  const parsed = extractJsonObject(text);
  const record = parsed && typeof parsed === 'object' ? parsed as Record<string, unknown> : {};
  const rawScenes = Array.isArray(record.scenes) ? record.scenes : [];

  return fallbackSegments.map((segment, index) => {
    const raw = rawScenes[index] && typeof rawScenes[index] === 'object'
      ? rawScenes[index] as Record<string, unknown>
      : {};
    const shots = normalizeStringArray(raw.shots).map(cleanStoryboardScenePromptText).filter(Boolean);
    const shotList = shots.length > 0 ? shots : [
      `${segment.duration || '0-5s'} 中景：${segment.text}`,
    ];
    const prompt = cleanStoryboardScenePromptText(
      typeof raw.prompt === 'string' && raw.prompt.trim()
        ? raw.prompt.trim()
        : shotList.join('\n')
    );
    const videoPrompt = typeof raw.videoPrompt === 'string' && raw.videoPrompt.trim()
      ? cleanStoryboardVideoPromptText(raw.videoPrompt.trim())
      : shotList.join('\n');
    const grid = resolveStoryboardGridForShotCount(shotList.length);
    return {
      id: `storyboard-prompt-scene-${Date.now()}-${index + 1}`,
      segmentId: segment.id,
      title: typeof raw.title === 'string' && raw.title.trim() ? raw.title.trim() : segment.title,
      duration: typeof raw.duration === 'string' && raw.duration.trim() ? raw.duration.trim() : segment.duration,
      prompt,
      videoPrompt,
      shots: shotList,
      gridRows: grid.rows,
      gridCols: grid.cols,
      storyboardImageGridCount: 9,
      assetSelection: emptyStoryboardAssetSelection(),
    };
  });
}

function uniqNonEmpty(values: string[]): string[] {
  return Array.from(new Set(values.map((item) => item.trim()).filter(Boolean)));
}

function normalizeMentionName(value: string): string {
  return value.replace(/^@/u, '').trim();
}

export interface PromptHighlightPart {
  text: string;
  highlighted: boolean;
  /** 只有 highlighted 时才有意义：该引用在画布里存在但用不了（例如角色还没绑定音色） */
  unavailable?: boolean;
}

/**
 * 把提示词切成「普通文本 / @引用 / 【标签】」，供高亮层渲染。
 *
 * unavailableNames 里的是「名字存在、但当前用不了」的引用（典型就是没绑定音色的角色音色）。
 * 它们仍然算引用（会高亮），只是带 unavailable 标记，让界面用弱化样式区分，
 * 而不是像以前那样直接掉成普通文本、看不出是引用还是手打的字。
 */
export function renderPromptWithAtHighlights(
  text: string,
  assetNames: string[] = [],
  includeBracketLabels = true,
  unavailableNames: string[] = []
): PromptHighlightPart[] {
  const mentionNames = uniqNonEmpty(assetNames.map(normalizeMentionName))
    .sort((left, right) => right.length - left.length);
  const availableSet = new Set(mentionNames);
  const blockedNames = uniqNonEmpty(unavailableNames.map(normalizeMentionName))
    .filter((name) => !availableSet.has(name))
    .sort((left, right) => right.length - left.length);

  if (mentionNames.length > 0 || blockedNames.length > 0) {
    const parts: PromptHighlightPart[] = [];
    let plainStart = 0;
    let index = 0;

    const pushPlainUntil = (endIndex: number) => {
      if (endIndex > plainStart) {
        parts.push({ text: text.slice(plainStart, endIndex), highlighted: false });
      }
    };

    const pushHighlight = (startIndex: number, endIndex: number, unavailable = false) => {
      pushPlainUntil(startIndex);
      parts.push({
        text: text.slice(startIndex, endIndex),
        highlighted: true,
        ...(unavailable ? { unavailable: true } : {}),
      });
      plainStart = endIndex;
      index = endIndex;
    };

    while (index < text.length) {
      if (includeBracketLabels && text[index] === '【') {
        const endIndex = text.indexOf('】', index + 1);
        if (endIndex > index) {
          pushHighlight(index, endIndex + 1);
          continue;
        }
      }

      if (text[index] === '@') {
        const matchedName = mentionNames.find((name) => text.startsWith(name, index + 1));
        if (matchedName) {
          pushHighlight(index, index + 1 + matchedName.length);
          continue;
        }
        const blockedName = blockedNames.find((name) => text.startsWith(name, index + 1));
        if (blockedName) {
          pushHighlight(index, index + 1 + blockedName.length, true);
          continue;
        }
      }

      index += 1;
    }

    pushPlainUntil(text.length);
    return parts.length ? parts : [{ text, highlighted: false }];
  }

  const parts: PromptHighlightPart[] = [];
  const regex = /@[\u4e00-\u9fa5a-zA-Z0-9_-]+|【[^】]+】/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(text)) !== null) {
    if (match.index > lastIndex) {
      parts.push({ text: text.slice(lastIndex, match.index), highlighted: false });
    }
    parts.push({ text: match[0], highlighted: true });
    lastIndex = match.index + match[0].length;
  }
  if (lastIndex < text.length) {
    parts.push({ text: text.slice(lastIndex), highlighted: false });
  }
  return parts.length ? parts : [{ text, highlighted: false }];
}
