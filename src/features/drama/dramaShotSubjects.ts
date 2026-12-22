import type { StoryboardPromptSceneItem, SubjectAssetItem } from '@/features/canvas/domain/canvasNodes';

export function dramaAssetId(asset: SubjectAssetItem, index: number) {
  return asset.id || `${asset.type}-${index}-${asset.name}`;
}

/**
 * 视角名最短长度。两字的名字（正面/侧面/白天/近景）在正文里到处都是，
 * 一旦当成引用就会把普通描述改写、还会误把视角图塞进参考，所以只认 3 字以上。
 */
export const MIN_VARIANT_NAME_LENGTH = 3;

type Shot = StoryboardPromptSceneItem;

const speech = /([{｛][^}｝]*[}｝]|「[^」]*」|“[^”]*”)/gu;
function outsideSpeech(text: string, transform: (part: string) => string) {
  return text.split(speech).map((part, i) => i % 2 ? part : transform(part)).join('');
}

/** 同一场景优先用视角，保留其他场景、并列视角和手动补选的主图。 */
export function preferSceneViews(assets: SubjectAssetItem[], ids: Iterable<string>, keep: string[] = []) {
  const selected = new Set(ids);
  assets.forEach((asset, index) => {
    if (asset.type !== 'scene') return;
    const id = dramaAssetId(asset, index);
    if (selected.has(id) && !keep.includes(id) && asset.variants?.some(v => selected.has(`${id}::variant:${v.id}`))) {
      selected.delete(id);
    }
  });
  return [...selected];
}

export function createShotSubjects(assets: SubjectAssetItem[]) {
  const byName = new Map<string, string[]>();
  const sceneIds = new Set<string>();
  const viewParents = new Map<string, string>();
  const normalizeName = (value: string) => value.trim().replace(/^@+/, '');
  const register = (name: string, id: string) => {
    if (!name) return;
    byName.set(name, [...(byName.get(name) || []), id]);
  };
  // 先登记主素材名，保证「定国公府」这类主名优先于视角名
  assets.forEach((asset, index) => {
    const id = dramaAssetId(asset, index);
    register(normalizeName(asset.name), id);
    if (asset.type === 'scene') sceneIds.add(id);
  });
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
      const id = `${assetId}::variant:${variant.id}`;
      if (asset.type === 'scene') {
        sceneIds.add(id);
        viewParents.set(id, assetId);
      }
      const title = normalizeName(variant.title);
      if (title.length < MIN_VARIANT_NAME_LENGTH) return;
      // 与已有名字（含主素材名）重名时不抢占，避免 @主场景名 被改写
      if (byName.has(title)) return;
      byName.set(title, [id]);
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
  // 取消的是引用标记，保留原文中的地名。按完整素材名匹配，避免把较长的视角名截断。
  function sceneText(text: string, selected: ReadonlySet<string>, annotateOthers = false) {
    if (!pattern) return text;
    return outsideSpeech(text, part => part.replace(pattern, (match, name: string) => {
      const ids = byName.get(name)!;
      if (!ids.every(id => sceneIds.has(id))) return annotateOthers ? '@' + name : match;
      return ids.some(id => selected.has(id)) ? '@' + name : name;
    }));
  }

  function normalize(scene: Shot, ids: Iterable<string>) {
    const referenceAssetIds = preferSceneViews(assets, ids, scene.keepSceneBaseIds);
    const selected = new Set(referenceAssetIds);
    const clean = (text: string) => sceneText(text, selected);
    return { ...scene, referenceAssetIds, prompt: clean(scene.prompt || ''), shots: (scene.shots || []).map(clean),
      ...(scene.videoPrompt && { videoPrompt: clean(scene.videoPrompt) }),
      ...(scene.dialogue && { dialogue: clean(scene.dialogue) }) };
  }

  function bind(scene: Shot, explicit: unknown = []) {
    const ids = new Set<string>();
    if (Array.isArray(explicit)) explicit.forEach(name => {
      if (typeof name === 'string') byName.get(name.trim().replace(/^@+/, ''))?.forEach(id => ids.add(id));
    });
    const collect = (text: string) => outsideSpeech(text, part => annotate(part, ids));
    collect(scene.title);
    collect(scene.dialogue || '');
    const prompt = collect(scene.prompt || '');
    const shots = (scene.shots || []).map(collect);
    const videoPrompt = collect(scene.videoPrompt || '');
    return normalize({ ...scene, prompt, shots, videoPrompt }, scene.referenceAssetIds ?? ids);
  }

  function resolve(scene: Shot) {
    return scene.referenceAssetIds ? normalize(scene, scene.referenceAssetIds) : bind(scene);
  }

  function selectionPatch(selected: Set<string>, keep: Set<string>) {
    const parents = new Set([...selected].map(id => viewParents.get(id)));
    const keepSceneBaseIds = [...keep].filter(id => selected.has(id) && parents.has(id));
    return { referenceAssetIds: preferSceneViews(assets, selected, keepSceneBaseIds),
      keepSceneBaseIds: keepSceneBaseIds.length ? keepSceneBaseIds : undefined };
  }

  function toggle(scene: Shot, id: string, checked: boolean) {
    const next = resolve(scene);
    const selected = new Set(next.referenceAssetIds);
    const keep = new Set(next.keepSceneBaseIds);
    if (checked) {
      if ([...selected].some(key => viewParents.get(key) === id)) keep.add(id);
      selected.add(id);
    } else {
      selected.delete(id);
      keep.delete(id);
    }
    return selectionPatch(selected, keep);
  }

  // 仅同步本次编辑增删的显式场景引用。另一栏仍使用的视角和未写在正文里的手选素材须保留。
  function mentionedScenes(scene: Shot) {
    const found = new Set<string>();
    const text = [scene.prompt, ...(scene.shots || []), scene.videoPrompt].join('\n')
      .replace(speech, ' ');
    if (pattern) for (const [match, name] of text.matchAll(pattern)) {
      if (!match.startsWith('@')) continue;
      for (const id of byName.get(name)!) if (sceneIds.has(id)) found.add(id);
    }
    return found;
  }

  function edit(scene: Shot, patch: Partial<Shot>) {
    const next = { ...scene, ...patch };
    if (!scene.referenceAssetIds || !sceneIds.size || patch.referenceAssetIds) return next;
    // 旧分镜可能仍保存着已隐藏的 @主场景，按用户实际看到的内容计算差异。
    const current = resolve(scene);
    const before = mentionedScenes(current);
    const after = mentionedScenes({ ...current, ...patch });
    const selected = new Set(current.referenceAssetIds);
    for (const id of before) if (!after.has(id)) selected.delete(id);
    for (const id of after) if (!before.has(id)) selected.add(id);
    return { ...next, ...selectionPatch(selected, new Set(scene.keepSceneBaseIds)) };
  }

  return { names, annotate, bind, resolve, toggle, edit, sceneText };
}
