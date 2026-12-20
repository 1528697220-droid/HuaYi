export interface StructuredScriptShot {
  index?: number;
  scene?: string;
  characters?: string[];
  visual_prompt?: string;
  action?: string;
  dialogue?: string;
  narration?: string;
  emotion?: string;
  duration_seconds?: number;
}

export interface StructuredScriptCharacter {
  name?: string;
  description?: string;
  voice?: string;
}

export interface StructuredScriptPayload {
  title?: string;
  summary?: string;
  characters?: StructuredScriptCharacter[];
  scenes?: Array<{ name?: string; description?: string }>;
  shots?: StructuredScriptShot[];
}

export function parseStructuredScript(text: string): StructuredScriptPayload | null {
  const trimmed = text.trim();
  if (!trimmed) return null;
  const candidates = [trimmed, extractJsonBlock(trimmed), extractJsonObject(trimmed)].filter((value): value is string => Boolean(value));
  for (const candidate of candidates) {
    try {
      const parsed = normalizeStructuredScriptPayload(JSON.parse(candidate));
      if (parsed) return parsed;
    } catch {
      // try next candidate
    }
  }
  return null;
}

export function normalizeStructuredScriptPayload(value: unknown): StructuredScriptPayload | null {
  if (!value || typeof value !== 'object') return null;
  const record = value as Record<string, unknown>;
  const rawShots = Array.isArray(record.shots)
    ? record.shots
    : Array.isArray(record.storyboards)
      ? record.storyboards
      : Array.isArray(record.scenes)
        ? record.scenes.filter((item) => item && typeof item === 'object' && ('visual_prompt' in item || 'visualPrompt' in item || 'shots' in item))
        : [];
  const shots = rawShots
    .flatMap((item, index) => normalizeStructuredShot(item, index))
    .filter((item): item is StructuredScriptShot => Boolean(item))
    .slice(0, 120);
  if (shots.length === 0) return null;

  const characters = normalizeStructuredCharacters(record.characters ?? record.roles ?? record.roleList);
  const scenes = normalizeStructuredScenes(record.scenes ?? record.locations ?? record.sceneList);
  return {
    title: stringFrom(record.title, record.scriptTitle, record.name),
    summary: stringFrom(record.summary, record.synopsis, record.description),
    characters,
    scenes,
    shots,
  };
}

export function stringifyStructuredScript(payload: StructuredScriptPayload): string {
  return JSON.stringify({
    title: payload.title ?? '',
    summary: payload.summary ?? '',
    characters: payload.characters ?? [],
    scenes: payload.scenes ?? [],
    shots: payload.shots ?? [],
  }, null, 2);
}

export function buildStructuredScriptStatus(input: {
  text: string;
  fallback?: StructuredScriptPayload | null;
}): {
  payload: StructuredScriptPayload | null;
  content: string;
  error: string | null;
  updatedAt: string | null;
} {
  const payload = parseStructuredScript(input.text) ?? input.fallback ?? null;
  if (payload) {
    return {
      payload,
      content: stringifyStructuredScript(payload),
      error: null,
      updatedAt: new Date().toISOString(),
    };
  }
  return {
    payload: null,
    content: input.text,
    error: '未识别到标准分镜 JSON',
    updatedAt: null,
  };
}

export function buildShotVisualPrompt(shot: StructuredScriptShot): string {
  return [
    shot.scene ? `场景：${shot.scene}` : '',
    Array.isArray(shot.characters) && shot.characters.length > 0
      ? `角色：${shot.characters.join('、')}`
      : '',
    shot.visual_prompt ? `画面：${shot.visual_prompt}` : '',
    shot.action ? `动作/镜头：${shot.action}` : '',
    shot.emotion ? `情绪：${shot.emotion}` : '',
  ].filter(Boolean).join('；');
}

export function buildScriptDialogueText(payload: StructuredScriptPayload): string {
  const lines: string[] = [];
  payload.shots?.forEach((shot, index) => {
    const prefix = `#${shot.index ?? index + 1}`;
    if (shot.dialogue) lines.push(`${prefix} 台词：${shot.dialogue}`);
    if (shot.narration) lines.push(`${prefix} 旁白：${shot.narration}`);
  });
  return lines.join('\n');
}

export function buildCharacterPortraitPrompt(payload: StructuredScriptPayload): string {
  const characters = payload.characters ?? [];
  if (characters.length === 0) {
    return '';
  }

  const characterLines = characters.map((character, index) => {
    return [
      `${index + 1}. ${character.name ?? '未命名角色'}`,
      character.description ? `外貌/性格：${character.description}` : '',
      character.voice ? `声音参考：${character.voice}` : '',
    ].filter(Boolean).join('；');
  });

  return [
    '请生成短剧角色设定肖像，用于后续分镜保持角色一致性。',
    '要求：写实短剧风格，清晰正面或半身像，服装和五官特征稳定，避免多人脸混乱。',
    `角色列表：\n${characterLines.join('\n')}`,
  ].join('\n');
}

function extractJsonObject(text: string): string | null {
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  return text.slice(start, end + 1);
}

function extractJsonBlock(text: string): string | null {
  return text.match(/```(?:json)?\s*([\s\S]*?)```/i)?.[1]?.trim() ?? null;
}

function normalizeStructuredShot(item: unknown, index: number): StructuredScriptShot[] {
  if (!item || typeof item !== 'object') return [];
  const value = item as Record<string, unknown>;
  if (Array.isArray(value.shots)) {
    return value.shots.flatMap((shot, shotIndex) => normalizeStructuredShot({
      ...(shot && typeof shot === 'object' ? shot as Record<string, unknown> : {}),
      scene: stringFrom((shot as Record<string, unknown> | null)?.scene, value.name, value.title, value.scene),
    }, shotIndex));
  }
  const visualPrompt = stringFrom(value.visual_prompt, value.visualPrompt, value.prompt, value.imagePrompt, value.picture, value.description);
  const action = stringFrom(value.action, value.camera, value.cameraMove, value.motion, value.shot, value.lens);
  const dialogue = stringFrom(value.dialogue, value.dialog, value.line, value.lines);
  const narration = stringFrom(value.narration, value.voiceover, value.voiceOver, value.aside);
  if (![visualPrompt, action, dialogue, narration].some(Boolean)) return [];
  return [{
    index: numberFrom(value.index, value.no, value.id) ?? index + 1,
    scene: stringFrom(value.scene, value.sceneName, value.location),
    characters: arrayOfStrings(value.characters ?? value.roles ?? value.people),
    visual_prompt: visualPrompt,
    action,
    dialogue,
    narration,
    emotion: stringFrom(value.emotion, value.mood),
    duration_seconds: numberFrom(value.duration_seconds, value.durationSeconds, value.duration),
  }];
}

function normalizeStructuredCharacters(value: unknown): StructuredScriptCharacter[] {
  if (!Array.isArray(value)) return [];
  return value
    .map((item): StructuredScriptCharacter | null => {
      if (!item || typeof item !== 'object') {
        const name = typeof item === 'string' ? item.trim() : '';
        return name ? { name } : null;
      }
      const record = item as Record<string, unknown>;
      const name = stringFrom(record.name, record.role, record.character, record.title);
      if (!name) return null;
      return {
        name,
        description: stringFrom(record.description, record.desc, record.profile, record.appearance),
        voice: stringFrom(record.voice, record.voiceStyle, record.tone),
      };
    })
    .filter((item): item is StructuredScriptCharacter => Boolean(item))
    .slice(0, 40);
}

function normalizeStructuredScenes(value: unknown): Array<{ name?: string; description?: string }> {
  if (!Array.isArray(value)) return [];
  return value
    .map((item): { name?: string; description?: string } | null => {
      if (!item || typeof item !== 'object') {
        const name = typeof item === 'string' ? item.trim() : '';
        return name ? { name } : null;
      }
      const record = item as Record<string, unknown>;
      const name = stringFrom(record.name, record.title, record.scene, record.location);
      const description = stringFrom(record.description, record.desc, record.visual, record.setting);
      if (!name && !description) return null;
      return { name, description };
    })
    .filter((item): item is { name?: string; description?: string } => Boolean(item))
    .slice(0, 60);
}

function arrayOfStrings(value: unknown): string[] {
  if (Array.isArray(value)) {
    return value.map((item) => String(item).trim()).filter(Boolean).slice(0, 20);
  }
  if (typeof value === 'string') {
    return value.split(/[、,，/]/u).map((item) => item.trim()).filter(Boolean).slice(0, 20);
  }
  return [];
}

function stringFrom(...values: unknown[]): string {
  for (const value of values) {
    if (typeof value === 'string' && value.trim()) return value.trim();
    if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  }
  return '';
}

function numberFrom(...values: unknown[]): number | undefined {
  for (const value of values) {
    if (typeof value === 'number' && Number.isFinite(value)) return value;
    if (typeof value === 'string') {
      const match = value.match(/\d+(?:\.\d+)?/);
      if (match) return Number(match[0]);
    }
  }
  return undefined;
}
