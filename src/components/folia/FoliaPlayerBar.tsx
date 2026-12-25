import { useEffect, useMemo, useState } from 'react';
import { motion } from 'motion/react';
import {
  Heart,
  ListMusic,
  Loader2,
  Pause,
  Play,
  SkipBack,
  SkipForward,
  Sparkles,
  Volume2,
} from 'lucide-react';
import { Slider } from '@/components/ui/slider';
import { BorderBeam } from '@/components/ui/border-beam';
import { TrackArtwork } from '@/components/folia/TrackArtwork';
import { useLinseStore } from '@/store/useLinseStore';
import { cn } from '@/lib/utils';

function formatTime(sec: number): string {
  if (!Number.isFinite(sec) || sec <= 0) return '00:00';
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

/**
 * 3D 悬浮玻璃播放控制坞（在「乐土」页自动隐退避免重复进度条，点击封面直达「乐土」演出）
 */
export function FoliaPlayerBar() {
  const currentTrack = useLinseStore((s) => s.currentTrack);
  const isPlaying = useLinseStore((s) => s.isPlaying);
  const isBuffering = useLinseStore((s) => s.isBuffering);
  const isResolvingStream = useLinseStore((s) => s.isResolvingStream);
  const positionSec = useLinseStore((s) => s.positionSec);
  const durationSec = useLinseStore((s) => s.durationSec);
  const lyrics = useLinseStore((s) => s.lyrics);
  const lyricOffsetMs = useLinseStore((s) => s.lyricOffsetMs);
  const favorites = useLinseStore((s) => s.favorites);
  const volume = useLinseStore((s) => s.settings.volume);
  const palette = useLinseStore((s) => s.palette);

  const togglePlay = useLinseStore((s) => s.togglePlay);
  const nextTrack = useLinseStore((s) => s.nextTrack);
  const prevTrack = useLinseStore((s) => s.prevTrack);
  const seekTo = useLinseStore((s) => s.seekTo);
  const openElysiumStage = useLinseStore((s) => s.openElysiumStage);
  const setQueueDrawerOpen = useLinseStore((s) => s.setQueueDrawerOpen);
  const toggleFavorite = useLinseStore((s) => s.toggleFavorite);
  const setVolume = useLinseStore((s) => s.setVolume);

  const [scrubSec, setScrubSec] = useState<number | null>(null);

  useEffect(() => {
    setScrubSec(null);
  }, [currentTrack?.id]);

  const showTranslation = useLinseStore((s) => s.settings.showTranslation);

  const activeLyricText = useMemo(() => {
    if (lyrics.length === 0) return '';
    const ms = positionSec * 1000 + lyricOffsetMs;
    let activeLine = lyrics[0];
    for (const line of lyrics) {
      if (ms >= line.timeMs - 140) activeLine = line;
      else break;
    }
    if (!activeLine) return '';
    return showTranslation && activeLine.translation
      ? `${activeLine.text} · ${activeLine.translation}`
      : activeLine.text;
  }, [lyrics, positionSec, lyricOffsetMs, showTranslation]);

  if (!currentTrack) return null;

  const effectiveDuration = durationSec > 0 ? durationSec : Math.max(currentTrack.durationSec || 0, 1);
  const displayPos = scrubSec ?? positionSec;
  const progressPct = currentTrack.isLive
    ? 100
    : Math.min(100, (displayPos / effectiveDuration) * 100);
  const liked = favorites.some((f) => f.id === currentTrack.id);

  return (
    <motion.div
      initial={{ y: 24, opacity: 0 }}
      animate={{ y: 0, opacity: 1 }}
      transition={{ type: 'spring', stiffness: 300, damping: 28 }}
      className="glass-3d-dock relative overflow-hidden rounded-[22px]"
    >
      <div className="pointer-events-none absolute inset-x-0 top-0 h-[2px] bg-white/8">
        <div
          className="h-full transition-[width] duration-300"
          style={{
            width: `${progressPct}%`,
            background: `linear-gradient(90deg, ${palette.primary}, ${palette.tertiary})`,
          }}
        />
      </div>

      {isPlaying && (
        <BorderBeam
          size={95}
          duration={8}
          borderWidth={1.1}
          colorFrom={palette.primary}
          colorTo={palette.tertiary}
        />
      )}

      <div className="relative z-10 flex items-center justify-between gap-3 px-3 py-2.5 sm:px-4 sm:py-3">
        <button
          type="button"
          onClick={() => openElysiumStage()}
          className="group flex min-w-0 flex-1 items-center gap-3 text-left focus-visible:outline-none lg:max-w-[34%]"
        >
          <div className="relative h-11 w-11 shrink-0 overflow-hidden rounded-xl ring-1 ring-white/20">
            <TrackArtwork
              src={currentTrack.artworkUrl}
              alt={currentTrack.title}
              isLive={currentTrack.isLive}
              className="h-full w-full"
            />
            <div className="linse-media-overlay absolute inset-0 flex items-center justify-center bg-black/45 opacity-0 transition group-hover:opacity-100">
              <Sparkles className="h-4 w-4 text-cyan-200" />
            </div>
          </div>

          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-semibold text-white group-hover:text-cyan-200">
              {currentTrack.title}
            </p>
            <p className="truncate text-xs text-white/55">
              {activeLyricText || `${currentTrack.artist} · ${currentTrack.sourceName}`}
            </p>
          </div>
        </button>

        {/* 桌面端居中播控 */}
        <div className="hidden flex-1 flex-col items-center gap-1.5 lg:flex lg:max-w-lg">
          <div className="flex items-center gap-3">
            <button
              type="button"
              aria-label="上一首"
              onClick={() => void prevTrack()}
              className="flex h-8 w-8 items-center justify-center rounded-full text-white/75 transition hover:bg-white/10 hover:text-white"
            >
              <SkipBack className="h-4 w-4 fill-current" />
            </button>
            <button
              type="button"
              aria-label={isPlaying ? '暂停' : '播放'}
              onClick={() => void togglePlay()}
              className="btn-3d-tactile flex h-9 w-9 items-center justify-center rounded-full bg-white text-zinc-950"
            >
              {isBuffering || isResolvingStream ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : isPlaying ? (
                <Pause className="h-4 w-4 fill-current" />
              ) : (
                <Play className="ml-0.5 h-4 w-4 fill-current" />
              )}
            </button>
            <button
              type="button"
              aria-label="下一首"
              onClick={() => void nextTrack()}
              className="flex h-8 w-8 items-center justify-center rounded-full text-white/75 transition hover:bg-white/10 hover:text-white"
            >
              <SkipForward className="h-4 w-4 fill-current" />
            </button>
          </div>

          <div className="flex w-full items-center gap-2.5">
            <span className="tabular-nums w-9 text-right font-mono text-[10px] text-white/55">
              {currentTrack.isLive ? 'LIVE' : formatTime(displayPos)}
            </span>
            <Slider
              value={[currentTrack.isLive ? 100 : Math.min(displayPos, effectiveDuration)]}
              max={currentTrack.isLive ? 100 : effectiveDuration}
              step={0.5}
              disabled={Boolean(currentTrack.isLive)}
              onValueChange={(vals) => setScrubSec(vals[0] ?? 0)}
              onValueCommit={(vals) => {
                const target = vals[0] ?? 0;
                setScrubSec(null);
                void seekTo(target);
              }}
              className="flex-1"
            />
            <span className="tabular-nums w-9 font-mono text-[10px] text-white/55">
              {currentTrack.isLive ? 'LIVE' : formatTime(effectiveDuration)}
            </span>
          </div>
        </div>

        {/* 右侧控制 */}
        <div className="flex shrink-0 items-center gap-1 sm:gap-2">
          <button
            type="button"
            aria-label="收藏"
            onClick={() => void toggleFavorite(currentTrack)}
            className="hidden h-8 w-8 items-center justify-center rounded-full text-white/65 transition hover:bg-white/10 sm:flex"
          >
            <Heart className={cn('h-4 w-4', liked && 'fill-rose-400 text-rose-400')} />
          </button>

          <button
            type="button"
            aria-label={isPlaying ? '暂停' : '播放'}
            onClick={() => void togglePlay()}
            className="btn-3d-tactile flex h-9 w-9 items-center justify-center rounded-full bg-white text-zinc-950 lg:hidden"
          >
            {isBuffering || isResolvingStream ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : isPlaying ? (
              <Pause className="h-4 w-4 fill-current" />
            ) : (
              <Play className="ml-0.5 h-4 w-4 fill-current" />
            )}
          </button>
          <button
            type="button"
            aria-label="下一首"
            onClick={() => void nextTrack()}
            className="flex h-8 w-8 items-center justify-center rounded-full text-white/80 hover:bg-white/10 lg:hidden"
          >
            <SkipForward className="h-4 w-4 fill-current" />
          </button>

          <div className="hidden items-center gap-2 xl:flex">
            <Volume2 className="h-4 w-4 text-white/55" />
            <Slider
              value={[volume * 100]}
              max={100}
              step={1}
              onValueChange={(vals) => void setVolume((vals[0] ?? 85) / 100)}
              className="w-20"
            />
          </div>

          <button
            type="button"
            aria-label="待播队列"
            onClick={() => setQueueDrawerOpen(true)}
            className="flex h-8 w-8 items-center justify-center rounded-full text-white/75 transition hover:bg-white/10 hover:text-white"
          >
            <ListMusic className="h-4 w-4" />
          </button>

          <button
            type="button"
            onClick={() => openElysiumStage()}
            className="hidden h-8 items-center gap-1 rounded-full border border-white/15 bg-white/[0.07] px-2.5 text-xs font-medium text-cyan-200 transition hover:bg-cyan-400/15 lg:flex"
          >
            <Sparkles className="h-3.5 w-3.5" />
            舞台
          </button>
        </div>
      </div>
    </motion.div>
  );
}
