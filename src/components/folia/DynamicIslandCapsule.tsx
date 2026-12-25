import { useEffect, useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  Heart,
  Pause,
  Play,
  SkipBack,
  SkipForward,
  Sparkles,
} from 'lucide-react';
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
 * Linse 应用内交互式灵动岛（Dynamic Island / Super Island）：
 * - 收起态：顶部居中黑曜石光学药丸，展示微型旋转专辑封面 + 实时滚动当前句歌词 + 3 轨声波律动条
 * - 展开态：弹簧展开为完整播控灵动岛卡片（高清封面、双语实时歌词、流光进度条、上一首/播停/下一首/收藏/进舞台）
 * - 点击外部任意空白区域丝滑折叠回药丸
 */
export function DynamicIslandCapsule() {
  const currentTrack = useLinseStore((s) => s.currentTrack);
  const isPlaying = useLinseStore((s) => s.isPlaying);
  const positionSec = useLinseStore((s) => s.positionSec);
  const durationSec = useLinseStore((s) => s.durationSec);
  const lyrics = useLinseStore((s) => s.lyrics);
  const lyricOffsetMs = useLinseStore((s) => s.lyricOffsetMs);
  const palette = useLinseStore((s) => s.palette);
  const stageOpen = useLinseStore((s) => s.stageOpen);
  const activeTab = useLinseStore((s) => s.activeTab);
  const settings = useLinseStore((s) => s.settings);
  const favorites = useLinseStore((s) => s.favorites);

  const togglePlay = useLinseStore((s) => s.togglePlay);
  const nextTrack = useLinseStore((s) => s.nextTrack);
  const prevTrack = useLinseStore((s) => s.prevTrack);
  const seekTo = useLinseStore((s) => s.seekTo);
  const toggleFavorite = useLinseStore((s) => s.toggleFavorite);
  const openElysiumStage = useLinseStore((s) => s.openElysiumStage);

  const [expanded, setExpanded] = useState(false);

  // 舞台打开或切换标签时自动收起展开态
  useEffect(() => {
    if (stageOpen) setExpanded(false);
  }, [stageOpen]);

  // 支持安卓返回键先折叠展开中的灵动岛
  useEffect(() => {
    if (!expanded) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setExpanded(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [expanded]);

  const activeLyric = useMemo(() => {
    if (!lyrics || lyrics.length === 0) return null;
    const tMs = positionSec * 1000 + lyricOffsetMs;
    let lo = 0;
    let hi = lyrics.length - 1;
    let idx = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (lyrics[mid].timeMs <= tMs) {
        idx = mid;
        lo = mid + 1;
      } else {
        hi = mid - 1;
      }
    }
    return idx >= 0 ? lyrics[idx] : null;
  }, [lyrics, positionSec, lyricOffsetMs]);

  if (!currentTrack || stageOpen || settings.dynamicIslandEnabled === false || activeTab === 'elysium') {
    return null;
  }

  const favored = favorites.some((f) => f.id === currentTrack.id);
  const effectiveDuration = durationSec || currentTrack.durationSec || 0;
  const progressPct =
    effectiveDuration > 0 ? Math.min(100, Math.max(0, (positionSec / effectiveDuration) * 100)) : 0;
  const pillText = activeLyric?.text || `${currentTrack.title} · ${currentTrack.artist}`;

  return (
    <>
      {/* 展开态半透明空白点击收起遮罩 */}
      <AnimatePresence>
        {expanded && (
          <motion.div
            key="island-backdrop"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.18 }}
            onClick={() => setExpanded(false)}
            className="fixed inset-0 z-[58] bg-black/40 backdrop-blur-[2px]"
          />
        )}
      </AnimatePresence>

      {/* 顶部居中灵动岛容器 */}
      <div
        style={{
          top: 'calc(max(env(safe-area-inset-top, 0px), var(--linse-safe-top, 0px)) + 8px)',
        }}
        className="pointer-events-none fixed inset-x-0 z-[60] flex justify-center px-3"
      >
        <motion.div
          layout
          transition={{ type: 'spring', stiffness: 420, damping: 32 }}
          className={cn(
            'linse-media-overlay pointer-events-auto relative overflow-hidden border border-white/15 bg-[#06070B]/92 text-white shadow-[0_14px_42px_rgba(0,0,0,0.72)] backdrop-blur-2xl',
            expanded
              ? 'w-full max-w-[366px] rounded-[30px] p-4'
              : cn(
                  'h-9 rounded-full px-2',
                  activeTab === 'discover' ? 'max-w-[172px] sm:max-w-[260px]' : 'max-w-[260px]',
                ),
          )}
          style={{
            boxShadow: expanded
              ? `0 20px 54px rgba(0,0,0,0.78), 0 0 0 1px rgba(255,255,255,0.14), inset 0 1px 0 rgba(255,255,255,0.22)`
              : `0 10px 28px rgba(0,0,0,0.65), 0 0 18px ${palette.primary}28`,
          }}
        >
          {/* 展开态顶部氛围极光反光 */}
          {expanded && (
            <div
              aria-hidden
              className="pointer-events-none absolute -top-16 left-1/2 h-32 w-64 -translate-x-1/2 rounded-full opacity-35 blur-3xl"
              style={{
                background: `radial-gradient(circle, ${palette.primary}, transparent 70%)`,
              }}
            />
          )}

          {!expanded ? (
            /* ==================== 收起态：药丸实时歌词灵动岛 ==================== */
            <button
              type="button"
              onClick={() => setExpanded(true)}
              aria-label="展开灵动岛音乐播控"
              className="flex h-full w-full items-center gap-2 text-left"
            >
              <div className="relative h-6 w-6 shrink-0 overflow-hidden rounded-full ring-1 ring-white/20">
                <TrackArtwork
                  src={currentTrack.artworkUrl}
                  alt={currentTrack.title}
                  className={cn('h-full w-full rounded-full', isPlaying && 'animate-vinyl-spin')}
                />
              </div>

              <span className="min-w-0 flex-1 truncate text-[11px] font-medium text-white/92">
                {pillText}
              </span>

              {/* 3 轨实时跃动声波柱 */}
              <span className="flex shrink-0 items-end gap-[2px] pr-1" aria-hidden>
                {[0, 1, 2].map((bar) => (
                  <motion.span
                    key={bar}
                    className="w-[2.5px] rounded-full bg-cyan-300"
                    animate={
                      isPlaying
                        ? {
                            height:
                              bar === 1
                                ? ['5px', '13px', '6px', '11px', '5px']
                                : bar === 0
                                  ? ['4px', '10px', '5px', '12px', '4px']
                                  : ['6px', '11px', '4px', '9px', '6px'],
                          }
                        : { height: '4px' }
                    }
                    transition={{
                      repeat: Infinity,
                      duration: 0.9 + bar * 0.16,
                      ease: 'easeInOut',
                    }}
                  />
                ))}
              </span>
            </button>
          ) : (
            /* ==================== 展开态：完整交互式灵动岛播控卡片 ==================== */
            <div className="relative z-10 space-y-3">
              {/* 顶部：专辑封面 + 歌名歌手 + 进入演出舞台按钮 */}
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={() => {
                    setExpanded(false);
                    openElysiumStage();
                  }}
                  className="relative h-12 w-12 shrink-0 overflow-hidden rounded-2xl ring-1 ring-white/20 transition active:scale-95"
                >
                  <TrackArtwork
                    src={currentTrack.artworkUrl}
                    alt={currentTrack.title}
                    className="h-full w-full"
                  />
                </button>

                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-bold text-white">{currentTrack.title}</p>
                  <p className="mt-0.5 truncate text-[11px] text-white/60">
                    {currentTrack.artist}
                    {currentTrack.sourceName ? ` · ${currentTrack.sourceName}` : ''}
                  </p>
                </div>

                <button
                  type="button"
                  onClick={() => {
                    setExpanded(false);
                    openElysiumStage();
                  }}
                  className="flex h-8 items-center gap-1 rounded-full border border-cyan-400/35 bg-cyan-400/15 px-2.5 text-[11px] font-medium text-cyan-100 transition hover:bg-cyan-400/25"
                >
                  <Sparkles className="h-3 w-3" />
                  舞台
                </button>
              </div>

              {/* 实时双语歌词微剧场 */}
              {activeLyric?.text && (
                <div className="rounded-2xl border border-white/8 bg-white/[0.04] px-3 py-2 text-center">
                  <p className="truncate text-xs font-medium text-cyan-100">{activeLyric.text}</p>
                  {settings.showTranslation && activeLyric.translation && (
                    <p className="mt-0.5 truncate text-[10px] text-white/55">
                      {activeLyric.translation}
                    </p>
                  )}
                </div>
              )}

              {/* 流光进度条 */}
              <div className="space-y-1">
                <div className="relative flex h-4 items-center">
                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/14">
                    <div
                      className="h-full rounded-full bg-gradient-to-r from-cyan-300 to-white transition-[width] duration-150"
                      style={{ width: `${progressPct}%` }}
                    />
                  </div>
                  <input
                    type="range"
                    aria-label="灵动岛进度条"
                    min={0}
                    max={Math.max(1, effectiveDuration)}
                    step={0.5}
                    value={Math.min(effectiveDuration || 1, positionSec)}
                    onChange={(e) => void seekTo(Number(e.target.value))}
                    className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
                  />
                </div>
                <div className="flex items-center justify-between text-[10px] tabular-nums text-white/50">
                  <span>{formatTime(positionSec)}</span>
                  <span>{formatTime(effectiveDuration)}</span>
                </div>
              </div>

              {/* 5 键播控坞 */}
              <div className="flex items-center justify-between px-2 pt-0.5">
                <button
                  type="button"
                  aria-label="收藏当前歌曲"
                  onClick={() => void toggleFavorite(currentTrack)}
                  className={cn(
                    'flex h-9 w-9 items-center justify-center rounded-full transition hover:bg-white/10',
                    favored ? 'text-rose-400' : 'text-white/65',
                  )}
                >
                  <Heart className={cn('h-4 w-4', favored && 'fill-current')} />
                </button>

                <button
                  type="button"
                  aria-label="上一首"
                  onClick={() => void prevTrack()}
                  className="flex h-10 w-10 items-center justify-center rounded-full text-white/85 transition hover:bg-white/10 active:scale-90"
                >
                  <SkipBack className="h-5 w-5 fill-current" />
                </button>

                <button
                  type="button"
                  aria-label={isPlaying ? '暂停' : '播放'}
                  onClick={() => void togglePlay()}
                  className="flex h-11 w-11 items-center justify-center rounded-full bg-white text-zinc-950 shadow-lg transition hover:bg-zinc-200 active:scale-92"
                >
                  {isPlaying ? (
                    <Pause className="h-5 w-5 fill-current" />
                  ) : (
                    <Play className="ml-0.5 h-5 w-5 fill-current" />
                  )}
                </button>

                <button
                  type="button"
                  aria-label="下一首"
                  onClick={() => void nextTrack()}
                  className="flex h-10 w-10 items-center justify-center rounded-full text-white/85 transition hover:bg-white/10 active:scale-90"
                >
                  <SkipForward className="h-5 w-5 fill-current" />
                </button>

                <button
                  type="button"
                  aria-label="收起灵动岛"
                  onClick={() => setExpanded(false)}
                  className="rounded-full border border-white/12 bg-white/[0.06] px-2.5 py-1 text-[10px] font-medium text-white/70 hover:bg-white/12"
                >
                  收起
                </button>
              </div>
            </div>
          )}
        </motion.div>
      </div>
    </>
  );
}
