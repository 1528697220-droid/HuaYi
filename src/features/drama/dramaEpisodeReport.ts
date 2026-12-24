import i18n from '@/i18n';
import type { SubjectAssetItem } from '@/features/canvas/domain/canvasNodes';
import type { DramaWorkflow } from './dramaEditorService';

type History = Pick<DramaWorkflow, 'assistantMessages' | 'episodeAnalysis'>;
type Message = NonNullable<History['assistantMessages']>[number];
type Asset = Pick<SubjectAssetItem, 'name' | 'type'>;

export function episodeMessages(history: History, episodeId?: string) {
  return (history.assistantMessages ?? []).filter(item => item.episodeId === episodeId);
}

export function appendEpisodeMessage(history: History, episodeId: string | undefined, role: Message['role'], text: string, report = false,
  details?: Pick<Message, 'sceneId' | 'videoDraft'>) {
  const message = { id: crypto.randomUUID(), episodeId, role, text, report, ...details, createdAt: new Date().toISOString() };
  const others = (history.assistantMessages ?? []).filter(item => item.episodeId !== episodeId);
  return [...others, ...episodeMessages(history, episodeId).slice(-119), message];
}

export function assetReport(history: History, episodeId: string, title: string,
  added: Asset[], existing: Asset[], repeated: Asset[], unnamed: Asset[], linked: number, wholeScript = false) {
  const skipped = existing.length + repeated.length + unnamed.length;
  const stats = { episodeId, added: added.length, skipped, role: 0, scene: 0, tool: 0, wholeScript };
  // 类别统计只计算本次识别的不同素材，复用已有素材也算一次。
  for (const item of [...added, ...existing]) stats[item.type === 'creature' ? 'tool' : item.type]++;
  const lines = [i18n.t('dramaStudio.reportTotal', { title, added: added.length, skipped })];
  function section(label: string, items: Asset[]) {
    if (!items.length) return;
    lines.push('', label + ' (' + items.length + ')');
    for (const type of ['role', 'scene', 'tool'] as const) {
      const names = items.filter(a => a.type === type || (type === 'tool' && a.type === 'creature'));
      if (names.length) lines.push(i18n.t('dramaStudio.types.' + type) + ' · ' + names.length +
        (items === unnamed ? '' : '  ' + names.map(a => a.name).join('、')));
    }
  }
  section(i18n.t('dramaStudio.reportAdded'), added);
  section(i18n.t('dramaStudio.reportExisting'), existing);
  section(i18n.t('dramaStudio.reportRepeated'), repeated);
  section(i18n.t('dramaStudio.reportInvalid'), unnamed);
  if (linked) lines.push('', i18n.t('dramaStudio.reportLinked', { count: linked }));
  return {
    episodeAnalysis: [...(history.episodeAnalysis ?? []).filter(r => r.episodeId !== episodeId), stats],
    assistantMessages: appendEpisodeMessage(history, episodeId, 'assistant', lines.join('\n'), true),
  };
}
