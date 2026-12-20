import type { StoryboardPromptSceneItem, SubjectAssetItem } from '@/features/canvas/domain/canvasNodes';

export function dramaAssetId(asset: SubjectAssetItem, index: number) {
  return asset.id || `${asset.type}-${index}-${asset.name}`;
}

/**
 * 视角名最短长度。两字的名字（正面/侧面/白天/近景）在正文里到处都是，
 * 一旦当成引用就会把普通描述改写、还会误把视角图塞进参考，所以只认 3 字以上。
 */
export const MIN_VARIANT_NAME_LENGTH = 3;

export function createShotSubjects(assets: SubjectAssetItem[]) {
  const byName = new Map<string, string[]>();
  const normalizeName = (value: string) => value.trim().replace(/^@+/, '');
  const register = (name: string, id: string) => {
    if (!name) return;
    byName.set(name, [...(byName.get(name) || []), id]);
  };
  // 先登记主素材名，保证「定国公府」这类主名优先于视角名
  assets.forEach((asset, index) => register(normalizeName(asset.name), dramaAssetId(asset, index)));
  /**
   * 再登记场景视角（同一场景的其他角度）。
   * 以前只登记主素材名，导致分镜分析永远只能引用到主场景，分析出来的
   * 视角（如「檐下雪院」）在分镜里一次也用不上。
   * 视角名只绑视角 id；视角图还没生成时，由 selectedDramaReferenceImages
   * 退回主素材图，不会让分镜整条丢掉场景参考。
   */
  assets.forEach((asset, index) => {
    const assetId = dramaAssetId(asset, index);
    (asset.variants || []).forEach((variant) => {
      const title = normalizeName(variant.title);
      if (title.length < MIN_VARIANT_NAME_LENGTH) return;
      // 与已有名字（含主素材名）重名时不抢占，避免 @主场景名 被改写
      if (byName.has(title)) return;
      byName.set(title, [`${assetId}::variant:${variant.id}`]);
    });
  });
  const names = [...byName.keys()].sort((a, b) => b.length - a.length);
  const escaped = names.map(name => {
    const literal = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return (/^\w/.test(name) ? '(?<![a-zA-Z0-9_])' : '') + literal + (/\w$/.test(name) ? '(?![a-zA-Z0-9_])' : '');
  });
  const pattern = names.length ? new RegExp(`@*(${escaped.join('|')})`, 'gu') : null;
  function annotate(text: string, found?: Set<string>, only?: ReadonlySet<string>) {
    return pattern ? text.replace(pattern, (match, name: string) => {
      if (only && !only.has(name)) return match;
      byName.get(name)?.forEach(id => found?.add(id));
      return `@${name}`;
    }) : text;
  }
  function bind(scene: StoryboardPromptSceneItem, explicit: unknown = []) {
    const ids = new Set<string>();
    if (Array.isArray(explicit)) explicit.forEach(name => {
      if (typeof name === 'string') byName.get(name.trim().replace(/^@+/, ''))?.forEach(id => ids.add(id));
    });
    annotate(scene.title, ids);
    annotate(scene.dialogue || '', ids);
    const prompt = annotate(scene.prompt || '', ids);
    const shots = (scene.shots || []).map(line => annotate(line, ids));
    const videoPrompt = annotate(scene.videoPrompt || '', ids);
    return { ...scene, prompt, shots, videoPrompt, referenceAssetIds: scene.referenceAssetIds ?? [...ids] };
  }
  return { names, annotate, bind };
}
