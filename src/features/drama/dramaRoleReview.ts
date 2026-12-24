import type { StoryboardPromptSceneItem as Scene, SubjectAssetItem as Asset } from '@/features/canvas/domain/canvasNodes';
import { createShotSubjects, dramaAssetId } from './dramaShotSubjects';

const directions = /^(?:旁白|画外音|内心独白|独白|心声|字幕|音效|声音|环境音|背景音|音乐|配乐|台词|对白|对话|时间|地点|人物|角色|出场人物|场景\d*|道具|画面|镜头\d*|特写|近景|中景|全景|转场|闪回|回忆|梦境|切入|切至|注|备注|众人|人群|他|她|他们|她们|我|OS|VO|BGM|SFX|CUT)$/iu;
const speaker = /(?:^|[。！？；]\s*)[△▲•\s]*@?([\p{Script=Han}A-Za-z][\p{Script=Han}A-Za-z0-9·]{0,11}?)(?:\s*[（(]([^()（）\n]{1,35})[)）])?\s*[:：]\s*(?=\S)/gu;
const performance = /(?:^|[，。！？；、\s△▲]|一名|一个|一位|身旁的|后方的|面前的)@?((?:长随|小厮|书童|侍从|随从|丫鬟|侍女|侍卫|护卫|车夫|掌柜|店小二|太医|大夫|管家|仆人|宫女|太监|嬷嬷|保安|司机|护士|医生|店员|服务员|警察|快递员|路人)[甲乙丙丁一二三四\d]?)(?=(?:[^。！？；，：:\n]{0,7})(?:抬|低头|转身|回头|瞄|偷看|打量|望向|看向|收回|摇头|点头|推开|打开|关上|递|接过|拿起|放下|伸手|整理|走|跑|跪|退|迎|冲|拦|扶|笑|哭|愣|惊|吓|喊|问|答|说))/gu;
const quoted = /(\{[^{}\n]*\}|｛[^｛｝\n]*｝|“[^”\n]*”|「[^」\n]*」|"[^"\n]*")/gu;
const nameOf = (asset: Asset) => asset.name.trim().replace(/^@+/, '');
const sceneText = (scene: Scene) => [scene.prompt, scene.dialogue, scene.videoPrompt, ...(scene.shots || [])];

export interface DramaRoleReviewGap {
  name: string;
  evidence: string;
  existing: boolean;
  count: number;
}

/** 用当前角色、证据和未关联分镜数标识一批提示；内容变化后不会沿用旧的忽略状态。 */
export function getRoleReviewSignature(gaps: readonly DramaRoleReviewGap[]) {
  return JSON.stringify(gaps.map(({ name, evidence, existing, count }) => ({
    name,
    evidence: evidence.trim().replace(/\s+/g, ' '),
    existing,
    count,
  })).sort((a, b) => {
    if (a.name !== b.name) return a.name < b.name ? -1 : 1;
    if (a.existing !== b.existing) return a.existing ? 1 : -1;
    if (a.count !== b.count) return a.count - b.count;
    return a.evidence < b.evidence ? -1 : a.evidence > b.evidence ? 1 : 0;
  }));
}

/** 只看独立表演证据，不把正文里所有名词都当作角色。 */
function collectCandidates(text: string, scenes: Scene[], roles: Set<string>) {
  const candidates = new Map<string, string>();
  const aliases = new Set<string>();
  function record(name: string, line: string) {
    if (directions.test(name) || /(?:镜头|切入|画面|音效|转场|独白|旁白|画外音|场景|提示词)$/.test(name)) return;
    if (!candidates.has(name)) candidates.set(name, line.trim().slice(0, 85));
  }
  function scan(line: string, storyboard: boolean) {
    const outside = line.replace(quoted, ' ');
    for (const m of outside.matchAll(performance)) record(m[1], line);
    if (storyboard) {
      for (const m of outside.matchAll(/(?:^|[。！？；，\s：:]|@)([\p{Script=Han}A-Za-z0-9·]{1,10}?)(?:使用@[^@，。；\s]+音色)?(?:说|旁白|内心独白|画外音)\s*[:：]/gu)) {
        record(m[1], line);
      }
      return;
    }
    for (const m of line.matchAll(speaker)) {
      const raw = m[1];
      const voice = /^(?:画外音|旁白|内心独白)$/.test(raw);
      const name = voice && m[2] && /^[\p{Script=Han}·]{2,8}$/u.test(m[2]) && !/^(?:门外|远处|低声|男声|女声|屋外)$/.test(m[2])
        ? m[2].replace(/(?:内心独白|内心|心声)$/, '') : raw.replace(/(?:说道|问道|答道|说|问|答|OS|VO)$/iu, '') || raw;
      if (!name) continue;
      const body = line.slice(m.index + m[0].length);
      const identity = body.match(/^[“「{｛]?(?:民女|小女子|在下|我叫|我是|小人|本人)@?([\p{Script=Han}·]{2,8})(?=[，。！、,.\s]|$)/u)?.[1];
      if (identity && roles.has(identity) && identity !== name) aliases.add(name);
      record(name, line);
    }
  }
  text.split(/\r?\n/).forEach(line => scan(line, false));
  for (const scene of scenes) {
    for (const part of sceneText(scene)) {
      part?.split(/\r?\n/).forEach(line => scan(line, true));
    }
  }
  for (const name of aliases) candidates.delete(name);
  return candidates;
}

/** 仅给选中的名字加 @。最长素材名优先，台词内容、手选参考、旧底稿及生成记录原样保留。 */
export function linkEpisodeRoles(scenes: Scene[], segmentId: string, assets: Asset[], names: ReadonlySet<string>) {
  if (!names.size) return scenes;
  const subjects = createShotSubjects(assets);
  return scenes.map(scene => {
    if (scene.segmentId !== segmentId) return scene;
    const found = new Set<string>();
    const annotate = (text: string) => text.split(quoted).map((part, i) =>
      i % 2 ? part : subjects.annotate(part, found, names)).join('');
    const prompt = annotate(scene.prompt || '');
    const shots = (scene.shots || []).map(annotate);
    const dialogue = scene.dialogue && annotate(scene.dialogue);
    const videoPrompt = scene.videoPrompt && annotate(scene.videoPrompt);
    if (!found.size) return scene;
    const current = scene.referenceAssetIds ?? subjects.bind(scene).referenceAssetIds;
    const referenceAssetIds = [...new Set([...current, ...found])];
    if (scene.referenceAssetIds && current.length === referenceAssetIds.length && prompt === scene.prompt
      && dialogue === scene.dialogue && videoPrompt === scene.videoPrompt && shots.every((s, i) => s === scene.shots[i])) return scene;
    return { ...scene, prompt, shots, dialogue, videoPrompt, referenceAssetIds };
  });
}

export function reviewEpisodeRoles(text: string, scenes: Scene[], assets: Asset[]): DramaRoleReviewGap[] {
  const roles = new Map<string, string>();
  assets.forEach((asset, index) => {
    if (asset.type === 'role') roles.set(nameOf(asset), dramaAssetId(asset, index));
  });
  const candidates = collectCandidates(text, scenes, new Set(roles.keys()));
  const possible = [...candidates.keys()].filter(name => !roles.has(name))
    .map(name => ({ name, type: 'role' as const, prompt: '', desc: '', id: `candidate:${name}` }));
  const subjects = createShotSubjects([...assets, ...possible]);
  const counts = new Map<string, number>();
  for (const scene of scenes) {
    const found = new Set<string>();
    for (const part of sceneText(scene)) {
      if (part) subjects.annotate(part.replace(quoted, ''), found);
    }
    for (const id of found) {
      if (scene.referenceAssetIds?.some(ref => ref === id || ref.startsWith(`${id}::variant:`))) continue;
      counts.set(id, (counts.get(id) || 0) + 1);
    }
  }
  const gaps = [];
  for (const [name, evidence] of candidates) {
    const id = roles.get(name);
    const count = counts.get(id ?? `candidate:${name}`) || 0;
    // 分镜只出现完整姓名（例如李嬷嬷），不据其中的称谓再补一个人。
    if (!count && [...roles.keys()].some(role => role !== name && role.endsWith(name) && text.includes(role))) continue;
    if (!id || count) gaps.push({ name, evidence, existing: !!id, count });
  }
  return gaps;
}
