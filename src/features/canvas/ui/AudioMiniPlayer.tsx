import { memo, useCallback, useEffect, useRef, useState } from 'react';
import { Pause, Play, X } from 'lucide-react';

import { resolveImageDisplayUrl } from '@/features/canvas/application/imageData';

const WAVE_BARS = [10, 18, 28, 14, 34, 20, 12, 26, 32, 18, 24, 16, 28, 36, 22, 14, 30, 26, 18, 38, 24, 14, 30, 20, 34, 16, 26, 32, 18, 12, 28, 36, 20, 14, 30, 24, 18, 22];

function formatAudioTime(value: number): string {
  if (!Number.isFinite(value) || value <= 0) {
    return '0:00';
  }
  const totalSeconds = Math.floor(value);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}:${seconds.toString().padStart(2, '0')}`;
}

export interface AudioMiniPlayerProps {
  src?: string | null;
  artworkSrc?: string | null;
  className?: string;
  onRemove?: () => void;
  removeTitle?: string;
}

export const AudioMiniPlayer = memo(({ src, artworkSrc, className = '', onRemove, removeTitle = '移除音频文件' }: AudioMiniPlayerProps) => {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const resolvedSrc = src?.trim() ? resolveImageDisplayUrl(src.trim()) : '';
  const resolvedArtwork = artworkSrc?.trim() ? resolveImageDisplayUrl(artworkSrc.trim()) : '';

  const togglePlayback = useCallback(() => {
    const audio = audioRef.current;
    if (!audio || !resolvedSrc) {
      return;
    }
    if (!audio.paused) {
      audio.pause();
      return;
    }
    void audio.play().catch(() => setIsPlaying(false));
  }, [resolvedSrc]);

  const handleRemove = useCallback(() => {
    audioRef.current?.pause();
    setIsPlaying(false);
    onRemove?.();
  }, [onRemove]);

  useEffect(() => {
    setIsPlaying(false);
    setCurrentTime(0);
    setDuration(0);
  }, [resolvedSrc]);

  useEffect(() => () => {
    audioRef.current?.pause();
  }, []);

  return (
    <div
      className={`group/audio-player relative flex h-full w-full cursor-grab flex-col justify-center overflow-hidden rounded-[26px] border border-white/10 bg-[#171a22] px-6 py-5 shadow-[inset_0_0_0_1px_rgba(255,255,255,0.025)] active:cursor-grabbing ${className}`}
    >
      {resolvedArtwork ? (
        <>
          <img src={resolvedArtwork} alt="" aria-hidden="true" className="pointer-events-none absolute inset-0 h-full w-full object-cover opacity-25" />
          <div className="pointer-events-none absolute inset-0 bg-[#111217]/55" />
        </>
      ) : null}
      {onRemove ? (
        <button
          type="button"
          className="nodrag absolute right-2.5 top-2.5 z-20 flex h-6 w-6 cursor-pointer items-center justify-center rounded-full bg-black/62 text-white/86 shadow transition-colors hover:bg-red-500 hover:text-white"
          title={removeTitle}
          aria-label={removeTitle}
          onMouseDown={(event) => {
            event.stopPropagation();
            event.preventDefault();
          }}
          onClick={(event) => {
            event.stopPropagation();
            event.preventDefault();
            handleRemove();
          }}
        >
          <X className="h-3.5 w-3.5" />
        </button>
      ) : null}
      <div className="relative z-10 flex h-14 items-center justify-center gap-[7px] border-b border-blue-400/20 pb-2">
        {WAVE_BARS.map((height, index) => (
          <span
            key={index}
            className="w-[4px] shrink-0 rounded-full bg-blue-500"
            style={{ height }}
          />
        ))}
      </div>
      <div className="relative z-10 mt-2 flex items-center gap-3 pl-5 text-white/90">
        <button
          type="button"
          className="nodrag flex h-7 w-7 cursor-pointer items-center justify-center rounded-full text-white transition-colors hover:bg-white/10"
          onMouseDown={(event) => {
            event.stopPropagation();
            event.preventDefault();
          }}
          onClick={(event) => {
            event.stopPropagation();
            event.preventDefault();
            togglePlayback();
          }}
          disabled={!resolvedSrc}
          title={isPlaying ? '暂停' : '播放'}
        >
          {isPlaying ? <Pause className="h-4 w-4 fill-white" /> : <Play className="h-5 w-5 fill-white" />}
        </button>
        <span className="text-[18px] font-semibold tabular-nums text-white/88">
          {formatAudioTime(currentTime)} / {formatAudioTime(duration)}
        </span>
      </div>
      <audio
        ref={audioRef}
        src={resolvedSrc || undefined}
        preload="metadata"
        className="hidden"
        onLoadedMetadata={(event) => setDuration(event.currentTarget.duration)}
        onTimeUpdate={(event) => setCurrentTime(event.currentTarget.currentTime)}
        onPlay={() => setIsPlaying(true)}
        onPause={() => setIsPlaying(false)}
        onEnded={() => {
          setIsPlaying(false);
          setCurrentTime(0);
        }}
      />
    </div>
  );
});

AudioMiniPlayer.displayName = 'AudioMiniPlayer';
