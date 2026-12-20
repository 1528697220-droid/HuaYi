import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Download, Film, Pause, Play } from 'lucide-react';
import { isTauri } from '@tauri-apps/api/core';
import { open } from '@tauri-apps/plugin-dialog';
import { UiButton, UiPanel, UiSelect } from '@/components/ui';
import { saveImageSourceToDirectory } from '@/commands/image';
import type { DramaComposeJobRecord, ScriptSegmentItem, StoryboardPromptSceneItem } from '@/features/canvas/domain/canvasNodes';
import { resolveImageDisplayUrl } from '@/features/canvas/application/imageData';
import { downloadDramaMedia } from './dramaLibraryService';
import { MAX_COMPOSE_SHOTS, resolveComposeOutput, submitDramaEpisodeComposition } from './dramaComposeService';
import { parseDramaDurationSeconds } from './dramaStoryboardService';

/** 时间线每秒对应多少像素（按时长决定片段宽度） */
const PX_PER_SECOND = 10;
const MIN_CLIP_PX = 56;
const MAX_CLIP_PX = 320;

function sceneSeconds(scene: StoryboardPromptSceneItem): number {
  return parseDramaDurationSeconds(scene.duration, 4);
}

function sceneSource(scene: StoryboardPromptSceneItem): string {
  return scene.videoUrl || scene.remoteVideoUrl || '';
}

/** 00:14.16 形式的片长，超过 1 小时补小时位 */
function formatClock(seconds: number): string {
  const total = Math.max(0, seconds);
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const rest = total % 60;
  const body = `${String(minutes).padStart(2, '0')}:${rest.toFixed(2).padStart(5, '0')}`;
  return hours ? `${String(hours).padStart(2, '0')}:${body}` : body;
}

/**
 * 合成步骤：把当前集已生成的分镜视频按顺序连成一条时间线，
 * 预览播放器从头连续播放整条片子（片段播完自动接下一段），
 * 时间线按时长比例排列，可点击定位、拖动进度条跳转。
 */
export function DramaComposePanel({ episodes, episodeId, onSelectEpisode, scenes, jobs, projectId, segmentId, aspectRatio, loggedIn, retrying }: {
  projectId: string;
  segmentId?: string;
  aspectRatio?: string;
  loggedIn: boolean;
  retrying: boolean;
  episodes: ScriptSegmentItem[];
  episodeId: string;
  onSelectEpisode: (id: string) => void;
  scenes: StoryboardPromptSceneItem[];
  jobs: DramaComposeJobRecord[];
}) {
  const { t } = useTranslation();
  const [index, setIndex] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [clipTime, setClipTime] = useState(0);
  const [scrubbing, setScrubbing] = useState<number | null>(null);
  /** 实际时长，键为视频地址；用于把时间线宽度和总时长换成真实值 */
  const [clipSeconds, setClipSeconds] = useState<Record<string, number>>({});
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const scrollerRef = useRef<HTMLDivElement | null>(null);
  /** 换片段后要恢复的位置与播放状态，metadata 就绪时应用 */
  const pending = useRef<{ offset: number; autoplay: boolean } | null>(null);

  const currentEpisode = episodes.find((episode) => episode.id === episodeId);
  // 可播放镜头（有视频）及其在整集里的序号
  const playable = useMemo(() => scenes
    .map((scene, order) => ({ scene, order }))
    .filter((item) => Boolean(sceneSource(item.scene))), [scenes]);

  // 连成一条时间线：每段累加起点，用于全片定位
  const clips = useMemo(() => {
    let start = 0;
    return playable.map((item, position) => {
      const source = sceneSource(item.scene);
      const seconds = clipSeconds[source] ?? sceneSeconds(item.scene) ?? 1;
      const clip = { position, scene: item.scene, order: item.order, source, seconds, start };
      start += seconds;
      return clip;
    });
  }, [clipSeconds, playable]);

  const total = clips.length ? clips[clips.length - 1].start + clips[clips.length - 1].seconds : 0;

  // 视觉布局：宽度按时长比例，过短/过长的片段做上下限保护
  const layout = useMemo(() => {
    let cursor = 0;
    return clips.map((clip) => {
      const width = Math.min(MAX_CLIP_PX, Math.max(MIN_CLIP_PX, clip.seconds * PX_PER_SECOND));
      const item = { ...clip, x: cursor, width };
      cursor += width;
      return item;
    });
  }, [clips]);
  const trackWidth = layout.length ? layout[layout.length - 1].x + layout[layout.length - 1].width : 0;

  const current = clips[index];
  const elapsed = current ? current.start + Math.min(clipTime, current.seconds) : 0;
  const playheadX = layout[index]
    ? layout[index].x + Math.min(1, clipTime / Math.max(0.01, layout[index].seconds)) * layout[index].width
    : 0;
  const missingShots = scenes
    .map((scene, order) => ({ scene, order }))
    .filter((item) => !sceneSource(item.scene));
  const output = resolveComposeOutput(aspectRatio);
  const running = submitting || jobs.some((job) => job.status === 'running');
  const reason = !segmentId || !scenes.length ? t('dramaStudio.noEpisodeShots')
    : scenes.length > MAX_COMPOSE_SHOTS ? t('dramaStudio.composeLimit', { count: MAX_COMPOSE_SHOTS })
    : missingShots.length ? t('dramaStudio.episodeVideosMissing', { count: missingShots.length })
    : !loggedIn ? t('dramaStudio.composeLoginRequired') : '';

  const applyPending = (video: HTMLVideoElement) => {
    const task = pending.current;
    if (!task) return;
    pending.current = null;
    const run = () => {
      if (task.offset > 0) {
        try { video.currentTime = task.offset; } catch { /* 元数据尚未允许定位，忽略 */ }
      }
      setClipTime(task.offset);
      if (task.autoplay) void video.play().catch(() => setPlaying(false));
    };
    if (video.readyState >= 1) run();
    else video.addEventListener('loadedmetadata', run, { once: true });
  };

  const seekToTime = (target: number) => {
    if (!clips.length) return;
    const clamped = Math.max(0, Math.min(Math.max(0, total - 0.02), target));
    const hit = clips.find((clip) => clamped < clip.start + clip.seconds) ?? clips[clips.length - 1];
    const offset = Math.max(0, Math.min(hit.seconds - 0.05, clamped - hit.start));
    if (hit.position === index && videoRef.current) {
      videoRef.current.currentTime = offset;
      setClipTime(offset);
      return;
    }
    pending.current = { offset, autoplay: playing };
    setIndex(hit.position);
    setClipTime(offset);
  };

  const next = () => {
    if (index + 1 < clips.length) {
      pending.current = { offset: 0, autoplay: true };
      setIndex(index + 1);
      setClipTime(0);
      return;
    }
    setPlaying(false);
    setClipTime(current?.seconds ?? 0);
  };

  const togglePlay = () => {
    const video = videoRef.current;
    if (!video) return;
    if (!video.paused) {
      video.pause();
      return;
    }
    // 播到结尾再点播放：整条从头连播
    if (index === clips.length - 1 && video.currentTime >= (Number.isFinite(video.duration) ? video.duration : current.seconds) - 0.08) {
      if (clips.length > 1) {
        pending.current = { offset: 0, autoplay: true };
        setIndex(0);
        setClipTime(0);
      } else {
        video.currentTime = 0;
        void video.play().catch(() => setPlaying(false));
      }
      return;
    }
    void video.play().catch(() => setPlaying(false));
  };

  const compose = async () => {
    if (reason || running || !segmentId) return;
    setSubmitting(true);
    setError('');
    setMessage('');
    try {
      await submitDramaEpisodeComposition(projectId, segmentId, output.aspectRatio);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : String(failure));
    } finally { setSubmitting(false); }
  };

  useEffect(() => {
    if (index > clips.length - 1) setIndex(Math.max(0, clips.length - 1));
  }, [clips.length, index]);

  // 换片段后按 pending 恢复位置/继续播放（key 重建的 video 在渲染后才挂上 ref）
  useEffect(() => {
    const video = videoRef.current;
    if (video) applyPending(video);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [index]);

  // 播放头保持可见：超出可视范围时滚动时间线
  useEffect(() => {
    const scroller = scrollerRef.current;
    if (!scroller) return;
    const padding = 72;
    if (playheadX < scroller.scrollLeft + padding) scroller.scrollLeft = Math.max(0, playheadX - padding);
    else if (playheadX > scroller.scrollLeft + scroller.clientWidth - padding) scroller.scrollLeft = playheadX - scroller.clientWidth + padding;
  }, [playheadX]);

  const downloadAll = async () => {
    if (!playable.length || downloading) return;
    setDownloading(true);
    setError('');
    setMessage('');
    try {
      if (isTauri()) {
        const dir = await open({ directory: true, multiple: false, title: t('dramaStudio.downloadAllPickFolder') });
        if (!dir || Array.isArray(dir)) return;
        for (const [position, item] of playable.entries()) {
          const stem = `${String(item.order + 1).padStart(2, '0')}-${item.scene.title || `镜头${position + 1}`}`;
          await saveImageSourceToDirectory(resolveImageDisplayUrl(sceneSource(item.scene)), dir, stem);
        }
        setMessage(t('dramaStudio.downloadAllDone', { count: playable.length, dir }));
      } else {
        for (const item of playable) {
          const stem = `${String(item.order + 1).padStart(2, '0')}-${item.scene.title || '镜头'}`;
          await downloadDramaMedia(sceneSource(item.scene), stem, 'mp4');
        }
        setMessage(t('dramaStudio.downloadAllDoneWeb', { count: playable.length }));
      }
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setDownloading(false);
    }
  };

  return <div className="space-y-5">
    <UiPanel className="drama-major-panel space-y-3 rounded-2xl p-4">
      <div className="flex flex-wrap items-center gap-3">
        <div className="flex items-center gap-2"><Film className="h-4 w-4 text-accent" /><h2 className="text-sm font-semibold">{t('dramaStudio.composeTitle')}</h2></div>
        <UiSelect className="!h-8 w-[168px]" value={episodeId} disabled={!episodes.length} aria-label={t('dramaStudio.episodes')}
          onChange={(event) => onSelectEpisode(event.target.value)}>
          {!episodes.length && <option value="">{t('dramaStudio.noEpisodeShots')}</option>}
          {episodes.map((episode) => <option key={episode.id} value={episode.id}>{episode.title}</option>)}
        </UiSelect>
        <span className="text-[11px] text-text-muted">
          {t('dramaStudio.timelineShotProgress', { done: playable.length, total: scenes.length })}
          {total > 0 ? ` · ${t('dramaStudio.timelineTotalDuration', { seconds: Number(total.toFixed(2)) })}` : ''}
        </span>
        <UiButton className="ml-auto gap-1" disabled={!playable.length || downloading} onClick={() => void downloadAll()}>
          <Download className="h-3.5 w-3.5" />{downloading ? t('dramaStudio.downloadingClips') : t('dramaStudio.downloadAllClips')}
        </UiButton>
        <UiButton className="gap-1" disabled={running || !!reason} onClick={() => void compose()}>
          <Film className="h-3.5 w-3.5" />{running ? t('dramaStudio.composing') : t('dramaStudio.composeCloud')}
        </UiButton>
      </div>
      <p className="text-right text-[11px] text-text-muted" role="status">
        {reason || (running && retrying ? t('dramaStudio.composeRetry') : `${output.aspectRatio} · ${output.resolution}`)}
      </p>

      {/* 预览播放器：一条片子从头连播，播完一段接下一段 */}
      <div className="mx-auto w-full max-w-[960px]">
        <div className="aspect-video w-full overflow-hidden rounded-xl bg-black">
          {current
            ? <video key={current.source} ref={videoRef} src={resolveImageDisplayUrl(current.source)}
                poster={current.scene.imageUrl || current.scene.previewImageUrl
                  ? resolveImageDisplayUrl(current.scene.imageUrl || current.scene.previewImageUrl!)
                  : undefined}
                controls playsInline preload="metadata"
                className="h-full w-full bg-black object-contain"
                onLoadedMetadata={(event) => {
                  const video = event.currentTarget;
                  if (Number.isFinite(video.duration) && video.duration > 0.05) {
                    const seconds = Number(video.duration.toFixed(2));
                    setClipSeconds((prev) => prev[current.source] === seconds ? prev : { ...prev, [current.source]: seconds });
                  }
                  applyPending(video);
                }}
                onTimeUpdate={(event) => setClipTime(event.currentTarget.currentTime)}
                onPlay={() => setPlaying(true)}
                onPause={() => setPlaying(false)}
                onEnded={next} />
            : <div className="flex h-full flex-col items-center justify-center gap-2 px-4 text-center">
                <Film className="h-7 w-7 text-text-muted/60" />
                <p className="text-xs text-text-muted">{t('dramaStudio.timelineEmpty')}</p>
              </div>}
        </div>
      </div>

      {playable.length > 0 && <>
        {/* 全片播放控制：时间码 + 进度条 */}
        <div className="flex flex-wrap items-center gap-2">
          <UiButton size="sm" className="gap-1" onClick={togglePlay} aria-label={playing ? t('dramaStudio.previewPause') : t('dramaStudio.previewPlay')}>
            {playing ? <Pause className="h-3 w-3" /> : <Play className="h-3 w-3" />}
            {playing ? t('dramaStudio.previewPause') : t('dramaStudio.previewPlay')}
          </UiButton>
          <span className="shrink-0 tabular-nums text-[11px] text-text-muted">{`${formatClock(scrubbing ?? elapsed)} / ${formatClock(total)}`}</span>
          <input type="range" min={0} max={Math.max(total, 0.1)} step={0.02} value={Math.min(scrubbing ?? elapsed, Math.max(total, 0.1))}
            disabled={!clips.length} aria-label={t('dramaStudio.timelinePreview')}
            className="h-1 min-w-[120px] flex-1 cursor-pointer accent-[rgb(50,101,188)] disabled:cursor-not-allowed disabled:opacity-50"
            onChange={(event) => setScrubbing(Number(event.target.value))}
            onPointerUp={(event) => {
              const value = Number((event.currentTarget as HTMLInputElement).value);
              setScrubbing(null);
              seekToTime(value);
            }}
            onKeyUp={(event) => {
              if (!['ArrowLeft', 'ArrowRight', 'Home', 'End', 'PageUp', 'PageDown'].includes(event.key)) return;
              const value = Number((event.currentTarget as HTMLInputElement).value);
              setScrubbing(null);
              seekToTime(value);
            }}
            onBlur={() => setScrubbing(null)} />
          <span className="shrink-0 tabular-nums text-[11px] text-text-muted">{`${index + 1} / ${clips.length}`}</span>
        </div>

        {/* 时间线：分镜视频按真实时长首尾相连，播放头随播放移动 */}
        <div ref={scrollerRef} className="ui-scrollbar overflow-x-auto overflow-y-hidden rounded-lg border border-border-dark bg-[#0b0d12]">
          <div className="relative h-[76px] cursor-pointer select-none" style={{ width: Math.max(trackWidth, 1) }}
            role="slider" tabIndex={0} aria-label={t('dramaStudio.timelinePreview')}
            aria-valuemin={0} aria-valuemax={Math.round(total)} aria-valuenow={Math.round(elapsed)}
            onClick={(event) => {
              const rect = event.currentTarget.getBoundingClientRect();
              const x = event.clientX - rect.left;
              const hit = layout.find((item) => x >= item.x && x < item.x + item.width);
              if (!hit) return;
              seekToTime(hit.start + Math.min(1, (x - hit.x) / hit.width) * hit.seconds);
            }}>
            {layout.map((item) => {
              const active = item.position === index;
              const poster = item.scene.imageUrl || item.scene.previewImageUrl;
              const progress = active ? Math.min(1, clipTime / Math.max(0.01, item.seconds)) : 0;
              return <div key={item.scene.id}
                className={`absolute top-0 bottom-0 overflow-hidden border-r border-black/60 ${active ? 'ring-2 ring-inset ring-accent/85' : ''}`}
                style={{ left: item.x, width: item.width }}
                title={`${item.order + 1}. ${item.scene.title} · ${item.seconds}s`}>
                {poster && <img src={resolveImageDisplayUrl(poster)} alt="" loading="lazy"
                  className="absolute inset-0 h-full w-full object-cover opacity-70" />}
                <div className="absolute inset-0 bg-gradient-to-t from-black/88 via-black/18 to-black/34" />
                <span className="absolute left-1 top-1 rounded bg-black/70 px-1 text-[10px] font-medium leading-4 text-white/88">{item.order + 1}</span>
                <span className="absolute right-1 top-1 rounded bg-black/60 px-1 text-[10px] leading-4 text-white/70 tabular-nums">{`${Number(item.seconds.toFixed(2))}s`}</span>
                <span className="absolute inset-x-1 bottom-1 truncate text-[10px] leading-4 text-white/88">{item.scene.title || `${t('dramaStudio.episodes')} ${item.order + 1}`}</span>
                {active && <div className="absolute inset-x-0 bottom-0 h-[3px] bg-white/15">
                  <div className="h-full bg-accent" style={{ width: `${progress * 100}%` }} />
                </div>}
              </div>;
            })}
            <div className="pointer-events-none absolute top-0 bottom-0 z-20 w-0.5 bg-accent shadow-[0_0_10px_rgba(50,101,188,0.9)]" style={{ left: playheadX }}>
              <span className="absolute -top-0 -left-[5px] h-2.5 w-3 rounded-b-sm bg-accent" />
            </div>
          </div>
        </div>

        {missingShots.length > 0 && <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-text-muted">
          <span>{t('dramaStudio.pendingShots')}</span>
          {missingShots.map((item) => <button key={item.scene.id} type="button" disabled
            title={`${item.order + 1}. ${item.scene.title}`}
            className="rounded border border-dashed border-border-dark px-1.5 py-0.5 text-[10px] text-text-muted/80">
            {`${item.order + 1}. ${t('dramaStudio.timelineShotPending')}`}
          </button>)}
        </div>}

        <div className="flex flex-wrap items-center gap-2 text-[11px] text-text-muted">
          <span className="min-w-0 truncate">{`${(current?.order ?? 0) + 1}. ${current?.scene.title || ''}`}</span>
          {current && clipSeconds[current.source] != null && <span>{t('dramaStudio.clipDuration', { seconds: clipSeconds[current.source] })}</span>}
          <span className="ml-auto shrink-0">{t('dramaStudio.timelineAutoNext')}</span>
        </div>
      </>}

      {message && <p role="status" className="break-all text-[11px] text-emerald-400">{message}</p>}
      {error && <p role="alert" className="break-all text-[11px] text-red-400">{error}</p>}
    </UiPanel>

    {jobs.length > 0 && <UiPanel className="drama-major-panel space-y-2 rounded-xl p-4"><h3 className="text-sm font-semibold">{t('dramaStudio.composeHistory')}</h3>
      {jobs.map((job) => <div key={job.id} className="flex flex-wrap items-center gap-2 rounded-lg border border-border-dark p-2 text-xs">
        <span className="min-w-0 flex-1">{new Date(job.createdAt).toLocaleString()} · {job.status === 'running' ? t('dramaStudio.composing') : job.status === 'succeeded' ? t('dramaStudio.composeSucceeded') : t('dramaStudio.composeFailed')}</span>
        {job.error && <span role="alert" className="w-full text-red-400">{job.error}</span>}
        {job.warnings?.map((warning, position) => <span key={`${job.id}-${position}`} className="w-full text-amber-400">{warning}</span>)}
        {job.status === 'succeeded' && job.resultUrl && <UiButton size="sm" className="gap-1" onClick={() => void downloadDramaMedia(job.resultUrl!, job.filename || `${currentEpisode?.title || 'episode'}-merged`, 'mp4')}><Download className="h-3 w-3" />{t('dramaStudio.download')}</UiButton>}
      </div>)}
    </UiPanel>}
  </div>;
}
