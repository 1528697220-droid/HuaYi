import { useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle2, Loader2, RefreshCw, Server, X } from 'lucide-react';

import { getSystemStatusApi, type SystemStatusDto } from '@/api/systemApi';
import { UiButton } from '@/components/ui';
import { useAuthStore } from '@/stores/authStore';

interface SystemStatusDialogProps {
  isOpen: boolean;
  onClose: () => void;
}

export function SystemStatusDialog({ isOpen, onClose }: SystemStatusDialogProps) {
  const token = useAuthStore((state) => state.token);
  const user = useAuthStore((state) => state.user);
  const [status, setStatus] = useState<SystemStatusDto | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(false);

  const loadStatus = async () => {
    setIsLoading(true);
    setError(null);
    try {
      const nextStatus = await getSystemStatusApi();
      setStatus(nextStatus);
    } catch (loadError) {
      setStatus(null);
      setError(loadError instanceof Error ? loadError.message : String(loadError));
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    if (isOpen) {
      void loadStatus();
    }
  }, [isOpen]);

  if (!isOpen) return null;

  const isLoggedIn = Boolean(token && token !== 'dev-local-token');

  return (
    <div className="pointer-events-auto fixed inset-0 z-[100] flex items-center justify-center bg-black/70 px-4 backdrop-blur-sm">
      <div className="w-full max-w-[540px] overflow-hidden rounded-2xl border border-white/10 bg-[#14151a]/96 shadow-[0_24px_80px_rgba(0,0,0,0.62)] backdrop-blur-2xl">
        <div className="flex items-center justify-between border-b border-white/10 px-4 py-3">
          <div className="flex items-center gap-2">
            <Server className="h-4 w-4 text-accent" />
            <div>
              <div className="text-sm font-semibold text-white/90">系统运行状态</div>
              <div className="text-[11px] text-white/42">检查后端、素材目录、FFmpeg 与登录状态</div>
            </div>
          </div>
          <button type="button" onClick={onClose} className="rounded-lg p-1.5 text-white/45 hover:bg-white/10 hover:text-white">
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="ui-scrollbar max-h-[62vh] space-y-2 overflow-y-auto px-4 py-3">
          <StatusRow label="前端页面" ok description="当前画布页面已加载" />
          <StatusRow
            label="用户登录"
            ok={isLoggedIn}
            description={isLoggedIn ? `已登录：${user?.username ?? '用户'}` : '当前是本地开发跳过登录，后端素材/MP4导出不可用'}
          />
          {isLoading ? (
            <div className="flex items-center gap-2 rounded-xl border border-white/10 bg-black/20 px-3 py-3 text-xs text-white/45">
              <Loader2 className="h-4 w-4 animate-spin" />
              正在检查后端状态...
            </div>
          ) : error ? (
            <>
              <StatusRow label="后端 API" ok={false} description={error} />
              <BackendStartupGuide />
            </>
          ) : status ? (
            <>
              <StatusRow label="后端 API" ok={status.ok} description={status.app_name} />
              <StatusRow
                label="素材目录"
                ok={status.media_dir_exists}
                description={status.media_dir}
              />
              <StatusRow
                label="数据目录"
                ok={status.data_dir_exists}
                description={status.data_dir}
              />
              <StatusRow
                label="FFmpeg"
                ok={status.ffmpeg_available}
                description={status.ffmpeg_available ? status.ffmpeg_path ?? '已安装' : '未安装：MP4 导出会不可用'}
              />
              <StatusRow
                label="Celery"
                ok={status.celery_available}
                description={status.celery_available ? 'Celery 依赖已安装，可启动任务队列 worker' : 'Celery 依赖未安装，异步任务队列不可用'}
              />
              <StatusRow
                label="Redis"
                ok={status.redis_package_available && status.redis_reachable}
                description={status.redis_package_available
                  ? status.redis_reachable
                    ? `Redis 可连接：${status.redis_url}`
                    : `Redis 包已安装但服务不可连接：${status.redis_url}`
                  : 'Redis Python 依赖未安装'}
              />
              <StatusRow
                label="Celery Broker"
                ok={status.redis_reachable}
                description={`broker=${status.celery_broker_url}；backend=${status.celery_result_backend}`}
              />
              <StatusRow
                label="上传限制"
                ok
                description={`后端单文件最大 ${status.max_upload_mb} MB`}
              />
            </>
          ) : null}
        </div>

        <div className="flex justify-end gap-2 border-t border-white/10 px-4 py-3">
          <UiButton type="button" size="sm" onClick={() => void loadStatus()} className="gap-1.5" disabled={isLoading}>
            {isLoading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />}
            重新检查
          </UiButton>
          <UiButton type="button" size="sm" variant="primary" onClick={onClose} className="bg-white text-black hover:bg-white/88">关闭</UiButton>
        </div>
      </div>
    </div>
  );
}

function BackendStartupGuide() {
  return (
    <div className="rounded-xl border border-yellow-500/30 bg-yellow-500/10 px-3 py-3 text-xs leading-5 text-yellow-50">
      <div className="mb-2 font-semibold text-yellow-200">后端未启动或依赖未安装</div>
      <div className="space-y-2">
        <CommandLine label="1. 安装依赖" command="npm run backend:setup" />
        <CommandLine label="国内镜像" command="powershell -ExecutionPolicy Bypass -File scripts/setup-backend.ps1 -UseMirror" />
        <CommandLine label="2. 启动后端" command="npm run backend" />
        <CommandLine label="3. 接口自检" command="python scripts/backend-smoke-test.py http://127.0.0.1:8000" />
      </div>
      <div className="mt-2 text-[11px] text-yellow-50/80">
        MP4 合成还需要额外安装 FFmpeg；异步队列需要 Redis 服务。
      </div>
    </div>
  );
}

function CommandLine({ label, command }: { label: string; command: string }) {
  return (
    <div>
      <div className="text-[11px] text-yellow-100/80">{label}</div>
      <code className="mt-0.5 block select-all rounded-lg border border-yellow-400/20 bg-black/25 px-2 py-1.5 text-[11px] text-yellow-50">
        {command}
      </code>
    </div>
  );
}

function StatusRow({ label, ok, description }: { label: string; ok: boolean; description: string }) {
  return (
    <div className="flex items-start gap-3 rounded-xl border border-white/10 bg-black/20 px-3 py-2.5">
      {ok ? <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" /> : <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-yellow-300" />}
      <div className="min-w-0 flex-1">
        <div className="text-xs font-medium text-white/85">{label}</div>
        <div className="mt-1 break-all text-[11px] leading-5 text-white/42">{description}</div>
      </div>
    </div>
  );
}
