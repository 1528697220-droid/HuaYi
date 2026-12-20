import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ArrowRight, BookOpen, FileText, Film, Loader2 } from 'lucide-react';
import { createBlankDramaProject } from './dramaProjectService';

type Source = 'script' | 'novel';

/**
 * 漫剧工作台入口：只保留「剧本来源」两个入口。
 * 点任意一个直接建一个空白漫剧项目，停在第一步「剧本」页，剧本在编辑器里粘贴或导入。
 */
export function DramaWorkbench() {
  const { t } = useTranslation();
  const [creating, setCreating] = useState<Source | ''>('');
  const [error, setError] = useState('');

  const create = (source: Source) => {
    if (creating) return;
    setCreating(source);
    setError('');
    try {
      createBlankDramaProject();
      // 建好后当前项目切换，App 会自动渲染漫剧工作流第一步（剧本）
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
      setCreating('');
    }
  };

  return (
    <section className="mb-12" aria-labelledby="drama-workbench-title">
      <div className="mb-5 flex items-center justify-center gap-3 pt-5">
        <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-accent/20 text-accent"><Film className="h-5 w-5" /></span>
        <h1 id="drama-workbench-title" className="text-2xl font-semibold tracking-tight text-white/95">{t('dramaWorkbench.title')}</h1>
      </div>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2" role="group" aria-label={t('dramaWorkbench.chooseSource')}>
        {(['script', 'novel'] as const).map((item) => {
          const Icon = item === 'script' ? FileText : BookOpen;
          const busy = creating === item;
          // 小说转剧本后续单独开发，先只占位，不建项目、不进工作流
          const comingSoon = item === 'novel';
          return (
            <button key={item} type="button" disabled={Boolean(creating) || comingSoon}
              title={comingSoon ? t('dramaWorkbench.inDevelopment') : undefined}
              onClick={() => { if (!comingSoon) create(item); }}
              className={`flex min-h-[92px] items-center gap-4 rounded-2xl border p-5 text-left shadow-[0_14px_36px_rgba(0,0,0,0.28)] transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60 ${comingSoon
                ? 'cursor-not-allowed border-dashed border-white/[0.12] bg-white/[0.02]'
                : 'group border-white/10 bg-[#17141f]/95 hover:-translate-y-0.5 hover:border-accent/60 hover:bg-accent/[0.08] disabled:translate-y-0 disabled:cursor-progress disabled:opacity-70'}`}>
              <span className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-xl transition-colors ${comingSoon ? 'bg-white/[0.05] text-white/30' : 'bg-accent/15 text-accent group-hover:bg-accent/25'}`}>
                {busy ? <Loader2 className="h-5 w-5 animate-spin" /> : <Icon className="h-5 w-5" />}
              </span>
              <span className="min-w-0 flex-1">
                <span className="flex items-center gap-2">
                  <span className={`block truncate text-[15px] font-semibold leading-6 ${comingSoon ? 'text-white/50' : 'text-white/92'}`}>{t(`dramaWorkbench.${item}Title`)}</span>
                  {comingSoon && <span className="shrink-0 rounded-full border border-amber-300/25 bg-amber-300/10 px-1.5 py-px text-[10px] font-normal leading-4 text-amber-200/85">{t('dramaWorkbench.inDevelopment')}</span>}
                </span>
                <span className={`mt-0.5 block truncate text-xs leading-5 ${comingSoon ? 'text-white/28' : 'text-white/45'}`}>{t(`dramaWorkbench.${item}Description`)}</span>
              </span>
              {!comingSoon && <ArrowRight className="h-4 w-4 shrink-0 text-white/25 transition-all group-hover:translate-x-0.5 group-hover:text-accent" />}
            </button>
          );
        })}
      </div>
      {error && <p role="alert" className="mt-3 text-xs text-red-400">{error}</p>}
    </section>
  );
}
