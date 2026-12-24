import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link2, UserRoundPlus } from 'lucide-react';
import { UiButton, UiCheckbox } from '@/components/ui';
import type { ScriptSegmentItem, StoryboardPromptSceneItem, SubjectAssetItem } from '@/features/canvas/domain/canvasNodes';
import { getRoleReviewSignature, reviewEpisodeRoles } from './dramaRoleReview';

export function DramaRoleReviewBar({ episode, scenes, assets, busy, dismissedSignature, onRepair, onDismiss }: {
  episode: ScriptSegmentItem;
  scenes: StoryboardPromptSceneItem[];
  assets: SubjectAssetItem[];
  busy: boolean;
  dismissedSignature?: string;
  onRepair: (names: string[]) => void;
  onDismiss: (signature: string) => void;
}) {
  const { t } = useTranslation();
  const [choices, setChoices] = useState<Record<string, boolean>>({});
  const gaps = useMemo(() => reviewEpisodeRoles(episode.text, scenes, assets), [episode.text, scenes, assets]);
  const signature = useMemo(() => getRoleReviewSignature(gaps), [gaps]);
  if (!gaps.length || dismissedSignature === signature) return null;
  const selected = gaps.filter(item => choices[`${item.existing}:${item.name}`] ?? !item.existing);
  const creating = selected.some(item => !item.existing);
  return <section className="mb-3 shrink-0 border-b border-border-dark pb-3" aria-label={t('dramaStudio.roleReview.title')}>
    <div className="flex flex-wrap items-center gap-3">
      <h3 className="text-sm font-semibold">{t('dramaStudio.roleReview.title')}</h3>
      <div className="flex max-h-24 min-w-0 flex-1 basis-56 flex-wrap gap-x-4 gap-y-2 overflow-y-auto">
        {gaps.map(item => {
          const key = `${item.existing}:${item.name}`;
          return <label key={key} title={item.evidence} className="flex cursor-pointer items-center gap-1.5 text-xs">
            <UiCheckbox disabled={busy} aria-label={item.name} checked={choices[key] ?? !item.existing}
              onCheckedChange={checked => setChoices(previous => ({ ...previous, [key]: checked }))} />
            <span className="font-semibold">{item.name}</span>
            <span className="text-text-muted">{t(item.existing ? 'dramaStudio.roleReview.unlinked' : 'dramaStudio.roleReview.missing',
              { n: item.count })}</span>
          </label>;
        })}
      </div>
      <UiButton size="sm" className="gap-1.5" disabled={busy || !selected.length} onClick={() => onRepair(selected.map(item => item.name))}>
        {creating ? <UserRoundPlus className="h-4 w-4" /> : <Link2 className="h-4 w-4" />}
        {t(creating || !selected.length ? 'dramaStudio.roleReview.add' : 'dramaStudio.roleReview.link')}
      </UiButton>
      <UiButton size="sm" variant="ghost" disabled={busy} onClick={() => onDismiss(signature)}>
        {t('common.cancel')}
      </UiButton>
    </div>
  </section>;
}
