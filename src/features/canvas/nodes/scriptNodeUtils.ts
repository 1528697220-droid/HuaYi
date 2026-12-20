import type {
  RoleImageVariant,
  ScriptSegmentItem,
  SubjectAssetItem,
  SubjectAssetType,
} from '@/features/canvas/domain/canvasNodes';

export const DEFAULT_SCRIPT_SEGMENT_RULE = `只做分段与结构标注。按原文顺序保留全部事件、动作、台词和因果，不重写、不增删。
按目标变化、时空切换、动作完成、对话回合或情绪落点确定边界。不要切断一句话或一个连续动作，不拆碎同一问答。
按普通中文约4字/秒、慢语约2至3字/秒估时，按需留反应时间。智能模式优先8至12秒；4至7秒仅用于短空镜、强反应或硬转折，并写明shortReason。超长按自然停顿拆分，过短并入相邻原文。
第一段衔接填“无”；后续用动作、视线、声音或空间承接，转场写明原因。落点写下一段能承接的可见状态。`;

export const DEFAULT_ROLE_EXTRACT_RULE = `角色：逐场核对出场人物、台词说话人（含门外和画外）、动作及反应主体。人类或拟人角色有独立台词、动作、反应、特写、主观视角、互动、剧情作用或需要保持外观连续，任一项成立就必须提取，不要求有姓名。忽略无独立表演的背景人群和仅被提到而未出场的人。
name用原名，无姓名沿用原文称谓（如长随、掌柜），去掉表演注释，不编姓名。仅在证据明确时合并同一人的别称，不合并同职不同人。desc简述身份和作用；prompt用中文描述稳定外貌、体型、发型和基础服装，不写剧情、表情、环境，不臆造年龄或族属。换装、受伤等临时状态放variants。`;
export const DEFAULT_SCENE_EXTRACT_RULE = `场景：核对场次标题、转场与实际画面，包含短暂过场、回忆和梦境中可见的独立空间，排除只在台词中提到的地点。按原文地点去重，不混合不同空间；同一空间的机位及影响复用的昼夜、天气变化放variants。desc概述用途，prompt用中文描述纯背景的空间层次、出入口、固定陈设与光线，不含人物、动物和剧情动作。`;
export const DEFAULT_PROP_EXTRACT_RULE = `道具：逐场核对取用、交接、特写及前后状态，提取推动剧情、识别身份、影响连续性或需要特写的物件和生物。沿用原文名称，同一物件的状态变化放variants，不重复提取普通固定陈设。desc写归属、用途；prompt仅用中文描述本体，物件写造型、材质、颜色及磨损，生物写体态、毛色和辨识特征。纯色无缝背景，不含人手、其他主体、剧中专名或剧情文字。`;

export interface ScriptInputOutputPayload {
  title: string;
  scriptText: string;
  wordCount: number;
}

export function countScriptCharacters(scriptText: string): number {
  return Array.from(scriptText.replace(/\s/g, '')).length;
}

export function buildScriptInputOutput(title: string, scriptText: string): ScriptInputOutputPayload {
  return {
    title: title.trim(),
    scriptText,
    wordCount: countScriptCharacters(scriptText),
  };
}

export function parseScriptInputOutput(input: string): ScriptInputOutputPayload | null {
  try {
    const value = JSON.parse(input) as Partial<ScriptInputOutputPayload> | null;
    if (!value || typeof value !== 'object') {
      return null;
    }
    const scriptText = typeof value.scriptText === 'string' ? value.scriptText : '';
    return {
      title: typeof value.title === 'string' ? value.title : '',
      scriptText,
      wordCount: typeof value.wordCount === 'number' ? value.wordCount : countScriptCharacters(scriptText),
    };
  } catch {
    return null;
  }
}

export function splitScriptIntoSegments(scriptText: string): ScriptSegmentItem[] {
  const text = scriptText.replace(/\r\n?/g, '\n').trim();
  if (!text) {
    return [];
  }

  const headingPattern = /^[^\S\n]*((?:scene|shot)[^\S\n]*\d+.*|第[^\S\n]*[一二三四五六七八九十百千万0-9]+[^\S\n]*[场幕段集节].*|(?:场景|分镜|镜头)[^\S\n]*[一二三四五六七八九十百千万0-9]+.*)$/gim;
  const matches = Array.from(text.matchAll(headingPattern));
  const segments: ScriptSegmentItem[] = [];

  if (matches.length > 0) {
    const preamble = text.slice(0, matches[0].index).trim();
    if (preamble) {
      segments.push(createSegment(0, inferSegmentTitle(preamble, 0), preamble));
    }
    matches.forEach((match, index) => {
      const start = (match.index ?? 0) + match[0].length;
      const end = index + 1 < matches.length ? matches[index + 1].index ?? text.length : text.length;
      const title = (match[1] ?? `场景${index + 1}`).trim();
      const body = text.slice(start, end).trim() || title;
      segments.push(createSegment(segments.length, title, body));
    });
    return segments;
  }

  const chunks = text
    .split(/\n\s*\n+/)
    .map((chunk) => chunk.trim())
    .filter(Boolean);
  const resolvedChunks = chunks.length > 1 ? chunks : chunkByLength(text, 520);
  return resolvedChunks.map((chunk, index) => createSegment(index, inferSegmentTitle(chunk, index), chunk));
}

export function stringifySegments(segments: ScriptSegmentItem[]): string {
  return segments
    .map((segment, index) => [
      `#${index + 1} ${segment.title}`,
      segment.duration ? `时长：${segment.duration}` : '',
      segment.characters?.length ? `角色：${segment.characters.join('、')}` : '',
      segment.transitionLogic ? `衔接：${segment.transitionLogic}` : '',
      segment.endingBeat ? `段落落点：${segment.endingBeat}` : '',
      segment.shortReason ? `短段理由：${segment.shortReason}` : '',
      segment.text,
    ].filter(Boolean).join('\n'))
    .join('\n\n');
}

export function resolveScriptTextFromPayload(texts: string[]): string {
  return texts
    .map((item) => {
      const parsed = parseScriptInputOutput(item.trim());
      return parsed?.scriptText || item.trim();
    })
    .filter(Boolean)
    .join('\n\n');
}

export function buildScriptSegmentPrompt(input: {
  scriptText: string;
  rule?: string;
  targetDuration?: string;
  durationMode?: 'smart' | 'target';
  mode?: 'smart' | 'fixed';
  fixedSegmentCount?: number;
}): string {
  const rule = input.rule?.trim() || DEFAULT_SCRIPT_SEGMENT_RULE;
  const modeText = input.mode === 'fixed'
    ? `自定分段：用户指定共 ${input.fixedSegmentCount ?? 8} 段，每段固定 15 秒，严格按段数拆分。`
    : '智能分段：每段按剧情节奏在 4-15 秒内浮动，总时长保持目标时长。';
  const durationText = input.mode === 'fixed' ? '' : input.durationMode === 'target'
    ? `目标时长：${input.targetDuration?.trim() || '2 分钟'}，请围绕该总时长估算并分配每段 Scene 时长。`
    : '智能时长：由 AI 通读剧情后自行决定总时长和每段时长，优先保证剧情节奏、口播完整和衔接自然。';
  return [
    '你是专业短剧分镜分段助手。请严格按照规则，把用户提供的剧本拆成可用于后续视频生成的 Scene 分段。',
    '',
    '【分段规则】',
    rule,
    '',
    '【参数】',
    modeText,
    durationText,
    '',

    '【输出格式要求】',
    '只返回 JSON，不要 Markdown，不要解释。JSON 结构必须为：',
    '{',
    '  "segments": [',
    '    {',
    '      "id": "scene-1",',
    '      "title": "Scene 1 标题",',
    '      "duration": "约8秒",',
    '      "characters": ["角色名"],',
    '      "text": "该 Scene 对应原文，不重写不润色",',
    '      "transitionLogic": "与前后段的动作/视线/声音/道具/光线衔接",',
    '      "endingBeat": "可被下一段首镜头承接的可见画面状态",',
    '      "shortReason": "仅当 4-7 秒短段时填写硬理由，否则为空"',
    '    }',
    '  ]',
    '}',
    '',
    '【剧本原文】',
    input.scriptText,
  ].join('\n');
}

export function buildScriptAssetsPrompt(input: {
  scriptText: string;
  template?: string;
  roleRule?: string;
  sceneRule?: string;
  propRule?: string;
}): string {
  const roleRule = input.roleRule?.trim() || DEFAULT_ROLE_EXTRACT_RULE;
  const sceneRule = input.sceneRule?.trim() || DEFAULT_SCENE_EXTRACT_RULE;
  const propRule = input.propRule?.trim() || DEFAULT_PROP_EXTRACT_RULE;
  return [
    '你是专业短剧资产提取助手。请从用户提供的剧本或分段内容中提取后续 AI 画面生成需要复用的资产表。',
    '',
    ...(input.template?.trim() ? ['【资产提取规则】', input.template.trim()] : ['【角色提取规则】',
    roleRule,
    '',
    '【场景提取规则】',
    sceneRule,
    '',
    '【道具提取规则】',
    propRule]),
    '',
    '【输出格式要求】',
    '只返回 JSON，不要 Markdown，不要解释。JSON 结构必须为：',
    '{',
    '  "assetsList": [',
    '    {',
    '      "name": "资产名称",',
    '      "type": "role | scene | tool",',
    '      "desc": "一句话简单介绍，用中文，说明身份/空间/作用和关键视觉特征",',
    '      "prompt": "后续生成预览图或资产图使用的中文视觉提示词，强调可见细节和一致性",',
    '      "variants": [',
    '        {',
    '          "title": "额外角色造型或场景视角名称；不要输出 默认造型 / 原始造型 / 主图",',
    '          "description": "适用段落及造型或机位变化",',
    '          "prompt": "中文视觉提示词，造型保留角色身份，视角保留空间关系"',
    '        }',
    '      ],',
    '      "previewImageUrl": null',
    '    }',
    '  ]',
    '}',
    '',
    '【字段说明】',
    '- type 必须三选一：role=人类或拟人角色，scene=场景，tool=道具（物品、装备、载具，以及动物、坐骑、神兽、怪物等生物统一归入道具，不要另设生物类型）。',
    '- 角色不同造型、场景不同视角放入 variants，每项包含 title、description、prompt。其他类型可省略 variants。',
    '- 没有变体时省略 variants。不同素材的变体名须能区分，勿输出图片URL或画幅参数。',
    '- desc 要短，适合显示在资产表卡片里。',
    '- prompt 要能直接给图片生成节点使用。',
    '- 不要提取无关杂物，不要新增剧本没有暗示的核心角色、场景、道具。',
    '',
    '【剧本或分段内容】',
    input.scriptText,
  ].join('\n');
}

export function parseSegmentsFromAiText(text: string): ScriptSegmentItem[] {
  const raw = text.trim();
  if (!raw) return [];
  const jsonText = extractJsonBlock(raw);
  if (jsonText) {
    try {
      const value = JSON.parse(jsonText) as unknown;
      const list = Array.isArray(value)
        ? value
        : Array.isArray((value as { segments?: unknown } | null)?.segments)
          ? (value as { segments: unknown[] }).segments
          : [];
      const parsed = list
        .map((item, index) => normalizeAiSegment(item, index))
        .filter((item): item is ScriptSegmentItem => Boolean(item));
      if (parsed.length > 0) return parsed;
    } catch {
      // Fall back to markdown/plain text splitting below.
    }
  }
  return splitScriptIntoSegments(raw);
}

export function parseSubjectAssetsFromAiText(text: string): SubjectAssetItem[] {
  const raw = text.trim();
  if (!raw) return [];
  const jsonText = extractJsonBlock(raw);
  if (!jsonText) return [];
  try {
    const value = JSON.parse(jsonText) as unknown;
    const list = Array.isArray(value)
      ? value
      : Array.isArray((value as { assetsList?: unknown } | null)?.assetsList)
        ? (value as { assetsList: unknown[] }).assetsList
        : Array.isArray((value as { assets?: unknown } | null)?.assets)
          ? (value as { assets: unknown[] }).assets
          : [];
    return list
      .map(normalizeSubjectAsset)
      .filter((item): item is SubjectAssetItem => Boolean(item))
      .slice(0, 80);
  } catch {
    return [];
  }
}

function createSegment(index: number, title: string, text: string): ScriptSegmentItem {
  return {
    id: `scene-${Date.now()}-${index + 1}`,
    title,
    text,
    duration: inferDuration(text),
    characters: inferCharacters(text),
    endingBeat: inferEndingBeat(text),
    transitionLogic: index === 0 ? '开场建立空间与人物状态。' : '承接上一段角色动作、视线或情绪压力继续推进。',
  };
}

function chunkByLength(text: string, maxLen: number): string[] {
  const lines = text.split('\n').map((line) => line.trim()).filter(Boolean);
  const chunks: string[] = [];
  let current: string[] = [];
  let currentLength = 0;
  lines.forEach((line) => {
    if (current.length > 0 && currentLength + line.length > maxLen) {
      chunks.push(current.join('\n'));
      current = [];
      currentLength = 0;
    }
    current.push(line);
    currentLength += line.length;
  });
  if (current.length > 0) {
    chunks.push(current.join('\n'));
  }
  return chunks.length > 0 ? chunks : [text];
}

function inferSegmentTitle(chunk: string, index: number): string {
  const firstLine = chunk.split('\n').find((line) => line.trim())?.trim() ?? '';
  const shortTitle = firstLine.length > 24 ? `${firstLine.slice(0, 24)}...` : firstLine;
  return `场景${index + 1}${shortTitle ? `：${shortTitle}` : ''}`;
}

function inferDuration(text: string): string {
  const match = text.match(/(\d+\s*(?:秒|s|S|分钟|min))/);
  if (match) {
    return match[1].replace(/\s+/g, '');
  }
  const charCount = countScriptCharacters(text);
  const dialogueSeconds = Math.ceil(charCount / 4);
  const lineCount = text.split('\n').filter((line) => line.trim()).length;
  const seconds = Math.max(8, Math.min(15, Math.max(dialogueSeconds + 2, lineCount * 3)));
  return `约${seconds}秒`;
}

function inferCharacters(text: string): string[] {
  const names = Array.from(text.matchAll(/^\s*([^\s：:，。！？?（）()【】《》]{1,8})\s*[：:]/gm))
    .map((match) => match[1]?.trim() ?? '')
    .filter((name) => name && !/(旁白|画面|场景|镜头|音效|字幕|时间|地点)/.test(name));
  return Array.from(new Set(names)).slice(0, 8);
}

function inferEndingBeat(text: string): string {
  const lines = text.split('\n').map((line) => line.trim()).filter(Boolean);
  const lastLine = lines.length > 0 ? lines[lines.length - 1] : text.trim();
  return lastLine.length > 80 ? `${lastLine.slice(0, 80)}...` : lastLine;
}

function extractJsonBlock(text: string): string | null {
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i)?.[1]?.trim();
  if (fenced) return fenced;
  const objectStart = text.indexOf('{');
  const objectEnd = text.lastIndexOf('}');
  if (objectStart >= 0 && objectEnd > objectStart) return text.slice(objectStart, objectEnd + 1);
  const arrayStart = text.indexOf('[');
  const arrayEnd = text.lastIndexOf(']');
  if (arrayStart >= 0 && arrayEnd > arrayStart) return text.slice(arrayStart, arrayEnd + 1);
  return null;
}

function normalizeAiSegment(item: unknown, index: number): ScriptSegmentItem | null {
  if (!item || typeof item !== 'object') return null;
  const value = item as Record<string, unknown>;
  const text = stringFrom(value.text, value.originalText, value.content, value.scriptText, value.sceneText);
  if (!text.trim()) return null;
  const title = stringFrom(value.title, value.name, value.sceneTitle) || `Scene ${index + 1}`;
  const duration = stringFrom(value.duration, value.time, value.estimatedDuration);
  const charactersRaw = value.characters ?? value.roles;
  const characters = Array.isArray(charactersRaw)
    ? charactersRaw.map((role) => String(role).trim()).filter(Boolean).slice(0, 12)
    : inferCharacters(text);
  return {
    id: stringFrom(value.id) || `scene-${index + 1}`,
    title,
    text,
    duration: duration || inferDuration(text),
    characters,
    endingBeat: stringFrom(value.endingBeat, value.endBeat, value.visualEnding, value.landingPoint) || inferEndingBeat(text),
    transitionLogic: stringFrom(value.transitionLogic, value.transition, value.connection) || (index === 0 ? '开场建立空间与人物状态。' : '承接上一段连续元素。'),
    shortReason: stringFrom(value.shortReason, value.shortSceneReason),
  };
}

export function normalizeSubjectAsset(item: unknown): SubjectAssetItem | null {
  if (!item || typeof item !== 'object') return null;
  const value = item as Record<string, unknown>;
  const name = stringFrom(value.name, value.title, value.assetName);
  if (!name) return null;
  const type = normalizeSubjectAssetType(stringFrom(value.type, value.category, value.kind));
  const desc = stringFrom(value.desc, value.description, value.summary, value.intro)
    || `${name}，从剧本中提取的${type === 'role' ? '角色' : type === 'scene' ? '场景' : '道具'}资产。`;
  const prompt = stringFrom(value.prompt, value.imagePrompt, value.visualPrompt)
    || `${name}，${desc}，短剧视觉资产，真实摄影质感，细节清晰`;
  const previewImageUrl = stringFrom(value.previewImageUrl, value.thumbnailUrl, value.imageUrl);
  const variants = type === 'role' || type === 'scene'
    ? normalizeRoleImageVariants(value.variants, name, prompt, desc, type === 'role')
    : [];
  return {
    name,
    desc,
    prompt,
    type,
    variants,
    previewImageUrl: previewImageUrl || null,
    imageUrl: stringFrom(value.imageUrl) || null,
  };
}

function normalizeRoleImageVariants(
  variantsRaw: unknown,
  roleName: string,
  basePrompt: string,
  baseDescription: string,
  isRole = true
): RoleImageVariant[] {
  if (!Array.isArray(variantsRaw)) {
    return [];
  }
  const defaultVariantTitlePattern = /^(默认造型|原始造型|基础造型|主图|主造型|默认|原始)$/i;
  const ensureRoleThreeViewTag = (prompt: string): string => {
    const trimmed = prompt.trim();
    if (!trimmed) {
      return '【角色三视图】';
    }
    return trimmed.includes('【角色三视图】') ? trimmed : `【角色三视图】，${trimmed}`;
  };
  const seen = new Set<string>();
  return variantsRaw
    .map((item, index): RoleImageVariant | null => {
      if (!item || typeof item !== 'object') {
        return null;
      }
      const value = item as Record<string, unknown>;
      const title = stringFrom(value.title, value.name, value.variantName, value.outfit, value.state)
        || `造型${index + 1}`;
      if (defaultVariantTitlePattern.test(title.trim())) {
        return null;
      }
      const description = stringFrom(value.description, value.desc, value.summary, value.scene, value.status)
        || title;
      const prompt = stringFrom(value.prompt, value.imagePrompt, value.visualPrompt)
        || `${basePrompt}，${description}`;
      const key = title.trim().toLowerCase();
      if (!key || seen.has(key)) {
        return null;
      }
      seen.add(key);
      return {
        id: `role-variant-${sanitizeVariantId(roleName)}-${sanitizeVariantId(title)}-${index + 1}`,
        title,
        description,
        prompt: isRole ? ensureRoleThreeViewTag(`${roleName}，${baseDescription}，${prompt}`) : `${roleName}，${baseDescription}，${prompt}`,
        imageUrl: stringFrom(value.imageUrl) || null,
        previewImageUrl: stringFrom(value.previewImageUrl, value.thumbnailUrl) || null,
        source: 'assetExtract',
        createdAt: new Date().toISOString(),
        sourceImageUrl: null,
      };
    })
    .filter((item): item is RoleImageVariant => Boolean(item))
    .slice(0, 12);
}

function sanitizeVariantId(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 36) || Math.random().toString(36).slice(2, 8);
}

function normalizeSubjectAssetType(type: string): SubjectAssetType {
  const normalized = type.trim().toLowerCase();
  if (normalized === 'role' || /角色|人物|character/.test(normalized)) return 'role';
  if (normalized === 'scene' || /场景|空间|地点|location|setting/.test(normalized)) return 'scene';
  return 'tool';
}

function stringFrom(...values: unknown[]): string {
  for (const value of values) {
    if (typeof value === 'string' && value.trim()) return value.trim();
    if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  }
  return '';
}

