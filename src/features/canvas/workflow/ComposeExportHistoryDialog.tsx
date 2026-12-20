import { useEffect, useState } from 'react';
import { Download, Loader2, RefreshCw, X } from 'lucide-react';

import { listComposeMp4JobsApi, type ComposeExportJobStatusResponse } from '@/api/composeApi';
import { UiButton } from '@/components/ui';
import { useAuthStore } from '@/stores/authStore';

interface ComposeExportHistoryDialogProps {
  isOpen: boolean;
  onClose: () => void;
}

export function ComposeExportHistoryDialog({ isOpen, onClose }: ComposeExportHistoryDialogProps) {
  const token = useAuthStore((state) => state.token);
  const [jobs, setJobs] = useState<ComposeExportJobStatusResponse[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadJobs = async () => {
    if (!token || token === 'dev-local-token') {
      setJobs([]);
      setError('请使用后端登录后查看导出历史。');
      return;
    }
    setIsLoading(true);
    setError(null);
    try {
      setJobs(await listComposeMp4JobsApi(token));
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : String(loadError));
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    if (isOpen) {
      void loadJobs();
    }
  }, [isOpen]);

  if (!isOpen) return null;

  return (
    <div className="pointer-events-auto fixed inset-0 z-[100] flex items-center justify-center bg-black/70 px-4 backdrop-blur-sm">
      <div className="w-full max-w-[620px] overflow-hidden rounded-2xl border border-white/10 bg-[#14151a]/96 shadow-[0_24px_80px_rgba(0,0,0,0.62)] backdrop-blur-2xl">
        <div className="flex items-center justify-between border-b border-white/10 px-4 py-3">
          <div>
            <div className="text-sm font-semibold text-white/90">MP4 导出历史</div>
            <div className="mt-1 text-[11px] text-white/42">查看最近 50 个成片导出任务</div>
          </div>
          <button type="button" onClick={onClose} className="rounded-lg p-1.5 text-white/45 hover:bg-white/10 hover:text-white">
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="ui-scrollbar max-h-[60vh] space-y-2 overflow-y-auto px-4 py-3">
          {isLoading ? (
            <div className="flex items-center gap-2 rounded-xl border border-white/10 bg-black/20 px-3 py-3 text-xs text-white/45">
              <Loader2 className="h-4 w-4 animate-spin" /> 正在加载导出历史...
            </div>
          ) : null}
          {error ? (
            <div className="rounded-xl border border-red-500/30 bg-red-500/10 px-3 py-3 text-xs text-red-200">{error}</div>
          ) : null}
          {!isLoading && !error && jobs.length === 0 ? (
            <div className="rounded-xl border border-dashed border-white/10 px-3 py-8 text-center text-xs text-white/42">暂无导出任务</div>
          ) : null}
          {jobs.map((job) => (
            <div key={job.job_id} className="rounded-xl border border-white/10 bg-white/[0.035] px-3 py-3">
              <div className="flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="truncate text-sm font-medium text-white/85">任务 {job.job_id.slice(0, 8)}</div>
                  <div className="mt-1 text-[11px] text-white/42">{new Date(job.created_at * 1000).toLocaleString()} · {job.status}</div>
                </div>
                {job.result?.url ? (
                  <a
                    href={job.result.url}
                    target="_blank"
                    rel="noreferrer"
                    className="flex shrink-0 items-center gap-1 rounded-full border border-emerald-400/40 bg-emerald-500/10 px-3 py-1.5 text-xs text-emerald-200 hover:bg-emerald-500/20"
                  >
                    <Download className="h-3.5 w-3.5" /> 打开
                  </a>
                ) : null}
              </div>
              <div className="mt-2 text-xs leading-5 text-white/45">{job.error || job.message}</div>
              {job.result ? (
                <div className="mt-2 text-xs text-white/42">{job.result.filename} · {(job.result.size / 1024 / 1024).toFixed(2)} MB · {job.result.duration_seconds.toFixed(1)} 秒</div>
              ) : null}
            </div>
          ))}
        </div>

        <div className="flex justify-end gap-2 border-t border-white/10 px-4 py-3">
          <UiButton type="button" size="sm" onClick={() => void loadJobs()} disabled={isLoading} className="gap-1.5">
            {isLoading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />}
            刷新
          </UiButton>
          <UiButton type="button" size="sm" variant="primary" onClick={onClose} className="bg-white text-black hover:bg-white/88">关闭</UiButton>
        </div>
      </div>
    </div>
  );
}
