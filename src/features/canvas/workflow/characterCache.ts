const CHARACTER_CACHE_STORAGE_KEY = 'suifeng-short-drama-character-cache-v1';

export interface CharacterCacheEntry {
  key: string;
  prompt: string;
  imageUrl: string;
  updatedAt: number;
}

export function isCharacterDesignNodeName(displayName: unknown): boolean {
  return typeof displayName === 'string' && /角色(?:设定|图片|生成|卡|库)/u.test(displayName);
}

export function buildCharacterCacheKey(prompt: string, modelId: string, providerId: string,
  params: Record<string, unknown>, resolution: string, aspectRatio: string): string {
  const normalizedPrompt = prompt.replace(/\s+/g, ' ').trim().toLowerCase();
  const version = params.mart_model_variant ?? params.runninghub_model_variant;
  return JSON.stringify([providerId, modelId, normalizedPrompt, version, params.quality, resolution, aspectRatio]);
}

export function getCharacterCacheEntry(key: string): CharacterCacheEntry | null {
  return readCharacterCache().find((entry) => entry.key === key) ?? null;
}

export function upsertCharacterCacheEntry(entry: CharacterCacheEntry): void {
  const entries = readCharacterCache();
  const nextEntries = [
    entry,
    ...entries.filter((item) => item.key !== entry.key),
  ].slice(0, 200);
  localStorage.setItem(CHARACTER_CACHE_STORAGE_KEY, JSON.stringify(nextEntries));
}

export function removeCharacterCacheEntry(key: string): void {
  const nextEntries = readCharacterCache().filter((entry) => entry.key !== key);
  localStorage.setItem(CHARACTER_CACHE_STORAGE_KEY, JSON.stringify(nextEntries));
}

function readCharacterCache(): CharacterCacheEntry[] {
  try {
    const raw = localStorage.getItem(CHARACTER_CACHE_STORAGE_KEY);
    if (!raw) return [];
    const value = JSON.parse(raw);
    if (!Array.isArray(value)) return [];
    return value.filter((item): item is CharacterCacheEntry =>
      item
      && typeof item.key === 'string'
      && typeof item.prompt === 'string'
      && typeof item.imageUrl === 'string'
      && typeof item.updatedAt === 'number'
    );
  } catch {
    return [];
  }
}

