import { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  ArrowDown,
  ArrowLeft,
  ArrowLeftRight,
  ArrowRight,
  ArrowUp,
  CheckCircle2,
  ChevronDown,
  Clock,
  Download,
  Heart,
  ListMusic,
  Loader2,
  Minus,
  Pause,
  Play,
  Plus,
  Repeat,
  Repeat1,
  Shuffle,
  SkipBack,
  SkipForward,
  Sliders,
  SlidersHorizontal,
  Sparkles,
  Volume2,
  Waves,
  X,
} from 'lucide-react';
import { toast } from 'sonner';
import { Slider } from '@/components/ui/slider';
import { Badge } from '@/components/ui/badge';
import { ScrollArea } from '@/components/ui/scroll-area';
import { TrackArtwork } from '@/components/folia/TrackArtwork';
import {
  AudioEffectsDialog,
  LyricToolsDialog,
  SourceQualityDialog,
  TrackSourceSwitchDialog,
} from '@/components/folia/StageDialogs';
import { FluidMarbleShader } from '@/components/elysium/FluidMarbleShader';
import { ElysiumVectorCanvas } from '@/components/elysium/ElysiumVectorCanvas';
import { ElysiumStageRenderer } from '@/components/elysium/ElysiumStageRenderer';
import { isNativeApp, LinseNative } from '@/services/httpBridge';
import { applyAppTheme } from '@/services/themePresets';
import { EQ_PRESETS, useLinseStore } from '@/store/useLinseStore';
import type { ElysiumFilter, ElysiumMode } from '@/types/music';
import { cn } from '@/lib/utils';

type PanelTab = 'visual' | 'audio' | 'playback' | 'queue';

const ELYSIUM_MODES: Array<{ id: ElysiumMode; label: string }> = [
  { id: 'fluid_wave', label: '流体波浪' },
  { id: 'hud_kinetic', label: '海雾 HUD' },
  { id: 'mirror_chaos', label: '镜台 · 混乱' },
  { id: 'chorus_bubble', label: '群唱' },
  { id: 'pendolo', label: '时计' },
  { id: 'tilt', label: '倾角' },
];

const ELYSIUM_FILTERS: Array<{ id: ElysiumFilter; label: string }> = [
  { id: 'ai_dark', label: 'AI 随封面' },
  { id: 'sea_mist', label: '海雾流金' },
  { id: 'indigo_star', label: '靛青星屑' },
  { id: 'monet', label: '莫奈光影' },
  { id: 'amber_dusk', label: '琥珀余晖' },
];

function formatTime(sec: number): string {
  if (!Number.isFinite(sec) || sec <= 0) return '00:00';
  const s = Math.floor(sec);
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}

/**
 * 全屏沉浸式 WebGL 流体演出舞台（点选「乐土」画廊唱片或底栏封面时放大冲入）：
 * - 修复手机端底部进度条与右侧控制钮重叠问题（改为干净 flex 水平同行排布）
 * - 60fps 高饱和大理石烟雾流体着色器 + 居中冰蓝波浪发光歌词 + 右下 7q 悬浮玻璃控制卡
 */
export function NowPlayingStageOverlay() {
  const stageOpen = useLinseStore((s) => s.stageOpen);
  const setStageOpen = useLinseStore((s) => s.setStageOpen);
  const currentTrack = useLinseStore((s) => s.currentTrack);
  const queue = useLinseStore((s) => s.queue);
  const queueIndex = useLinseStore((s) => s.queueIndex);
  const isPlaying = useLinseStore((s) => s.isPlaying);
  const isBuffering = useLinseStore((s) => s.isBuffering);
  const isResolvingStream = useLinseStore((s) => s.isResolvingStream);
  const positionSec = useLinseStore((s) => s.positionSec);
  const durationSec = useLinseStore((s) => s.durationSec);
  const streamInfo = useLinseStore((s) => s.streamInfo);
  const shuffle = useLinseStore((s) => s.shuffle);
  const repeatMode = useLinseStore((s) => s.repeatMode);
  const sleepTimerEndAt = useLinseStore((s) => s.sleepTimerEndAt);
  const favorites = useLinseStore((s) => s.favorites);
  const cachedTracks = useLinseStore((s) => s.cachedTracks);
  const cachingTrackIds = useLinseStore((s) => s.cachingTrackIds);
  const findCachedTrack = useLinseStore((s) => s.findCachedTrack);
  const cacheTrackToLocal = useLinseStore((s) => s.cacheTrackToLocal);
  const palette = useLinseStore((s) => s.palette);

  const elysiumMode = useLinseStore((s) => s.elysiumMode);
  const elysiumFilter = useLinseStore((s) => s.elysiumFilter);
  const elysiumBlurStyle = useLinseStore((s) => s.elysiumBlurStyle);
  const elysiumIntensity = useLinseStore((s) => s.elysiumIntensity);
  const settings = useLinseStore((s) => s.settings);
  const lyrics = useLinseStore((s) => s.lyrics);
  const lyricSourceLabel = useLinseStore((s) => s.lyricSourceLabel);
  const lyricOffsetMs = useLinseStore((s) => s.lyricOffsetMs);

  const playTrack = useLinseStore((s) => s.playTrack);
  const togglePlay = useLinseStore((s) => s.togglePlay);
  const nextTrack = useLinseStore((s) => s.nextTrack);
  const prevTrack = useLinseStore((s) => s.prevTrack);
  const seekTo = useLinseStore((s) => s.seekTo);
  const toggleShuffle = useLinseStore((s) => s.toggleShuffle);
  const cycleRepeatMode = useLinseStore((s) => s.cycleRepeatMode);
  const setQueueDrawerOpen = useLinseStore((s) => s.setQueueDrawerOpen);
  const toggleFavorite = useLinseStore((s) => s.toggleFavorite);
  const setElysiumMode = useLinseStore((s) => s.setElysiumMode);
  const setElysiumFilter = useLinseStore((s) => s.setElysiumFilter);
  const setElysiumBlurStyle = useLinseStore((s) => s.setElysiumBlurStyle);
  const setElysiumIntensity = useLinseStore((s) => s.setElysiumIntensity);
  const adjustLyricOffset = useLinseStore((s) => s.adjustLyricOffset);
  const applyEqPreset = useLinseStore((s) => s.applyEqPreset);
  const updateSettings = useLinseStore((s) => s.updateSettings);
  const setVolume = useLinseStore((s) => s.setVolume);
  const setSleepTimerMinutes = useLinseStore((s) => s.setSleepTimerMinutes);

  const [panelOpen, setPanelOpen] = useState(false);
  const [panelTab, setPanelTab] = useState<PanelTab>('visual');
  const [lyricDialogOpen, setLyricDialogOpen] = useState(false);
  const [sourceDialogOpen, setSourceDialogOpen] = useState(false);
  const [trackSwitchOpen, setTrackSwitchOpen] = useState(false);
  const [fxDialogOpen, setFxDialogOpen] = useState(false);
  const [scrubSec, setScrubSec] = useState<number | null>(null);

  // 播放界面全方位手势状态：
  // - 上滑下一首 / 下滑上一首
  // - 左滑/右滑「时空视觉切镜」（无缝轮换 6 大视觉演出模式！）
  // - 双击舞台中央绽放「脉冲心动收藏」红心波纹
  const [swipeOffsetY, setSwipeOffsetY] = useState(0);
  const [swipeOffsetX, setSwipeOffsetX] = useState(0);
  const [modeBanner, setModeBanner] = useState<string | null>(null);
  const [heartBurst, setHeartBurst] = useState<{ id: number; x: number; y: number } | null>(null);
  const lastTapRef = useRef<{ time: number; x: number; y: number }>({ time: 0, x: 0, y: 0 });
  const modeBannerTimerRef = useRef<number | null>(null);
  const swipeRef = useRef<{
    active: boolean;
    axis: 'none' | 'x' | 'y';
    startX: number;
    startY: number;
    pointerId: number;
  }>({
    active: false,
    axis: 'none',
    startX: 0,
    startY: 0,
    pointerId: -1,
  });

  useEffect(() => {
    setScrubSec(null);
  }, [currentTrack?.id]);

  // 全屏流体暗夜舞台展开时将原生状态栏切为暗色图标白字，收起后立即恢复当前所选主题的状态栏样式
  useEffect(() => {
    if (!isNativeApp()) return;
    if (stageOpen) {
      void LinseNative.setSystemBarStyle({
        backgroundColor: '#0A0D14',
        lightIcons: false,
      }).catch(() => {});
    } else {
      applyAppTheme(settings.appTheme);
    }
  }, [stageOpen, settings.appTheme]);

  useEffect(() => {
    return () => {
      if (modeBannerTimerRef.current !== null) {
        window.clearTimeout(modeBannerTimerRef.current);
      }
    };
  }, []);

  const modeIndex = Math.max(0, ELYSIUM_MODES.findIndex((m) => m.id === elysiumMode));
  const filterIndex = Math.max(0, ELYSIUM_FILTERS.findIndex((f) => f.id === elysiumFilter));

  const switchVisualModeByDelta = (delta: number) => {
    const next = ELYSIUM_MODES[(modeIndex + delta + ELYSIUM_MODES.length) % ELYSIUM_MODES.length];
    setElysiumMode(next.id);
    if (next.id === 'fluid_wave') setElysiumBlurStyle('fluid');
    setModeBanner(next.label);
    if (modeBannerTimerRef.current !== null) {
      window.clearTimeout(modeBannerTimerRef.current);
    }
    modeBannerTimerRef.current = window.setTimeout(() => setModeBanner(null), 1350);
  };

  /** 循环切换播放顺序：列表循环 → 单曲循环 → 随机播放 */
  const handleCyclePlayOrder = () => {
    if (shuffle) {
      toggleShuffle();
      if (repeatMode !== 'all') cycleRepeatMode();
      return;
    }
    if (repeatMode === 'all') {
      cycleRepeatMode(); // -> one
    } else if (repeatMode === 'one') {
      cycleRepeatMode(); // -> off
      toggleShuffle();   // -> shuffle on
    } else {
      cycleRepeatMode(); // -> all
    }
  };

  // 以真实音频流时长为准，避免歌单旧元数据偏长导致后半段未播完即触发下一首
  const effectiveDuration = durationSec > 0 ? durationSec : Math.max(currentTrack?.durationSec || 0, 1);
  const displayPos = scrubSec ?? positionSec;
  const currentTimeMs = Math.max(0, displayPos * 1000 + lyricOffsetMs);
  const liked = currentTrack ? favorites.some((f) => f.id === currentTrack.id) : false;
  const cachedEntry = currentTrack && cachedTracks.length > 0 ? findCachedTrack(currentTrack) : null;
  const isCachedOffline = Boolean(cachedEntry || currentTrack?.platform === 'local');
  const cachePct = currentTrack ? cachingTrackIds[currentTrack.id] : undefined;
  const remainingSleepMin = sleepTimerEndAt
    ? Math.max(1, Math.ceil((sleepTimerEndAt - Date.now()) / 60000))
    : null;

  /** 全屏舞台主区全向创意手势（上下切歌 + 左右视觉切镜 + 双击红心收藏） */
  const handleStagePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (panelOpen) return;
    if ((e.target as HTMLElement | null)?.closest('button, input, [role="slider"]')) return;
    swipeRef.current = {
      active: true,
      axis: 'none',
      startX: e.clientX,
      startY: e.clientY,
      pointerId: e.pointerId,
    };
  };

  const handleStagePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!swipeRef.current.active || swipeRef.current.pointerId !== e.pointerId) return;
    const dx = e.clientX - swipeRef.current.startX;
    const dy = e.clientY - swipeRef.current.startY;

    if (swipeRef.current.axis === 'none') {
      if (Math.abs(dx) > 14 && Math.abs(dx) > Math.abs(dy) * 1.2) {
        swipeRef.current.axis = 'x';
      } else if (
        Math.abs(dy) > 14 &&
        Math.abs(dy) > Math.abs(dx) * 1.2 &&
        elysiumMode !== 'pendolo' &&
        elysiumMode !== 'tilt'
      ) {
        swipeRef.current.axis = 'y';
      }
    }

    if (swipeRef.current.axis === 'x') {
      setSwipeOffsetX(Math.max(-110, Math.min(110, dx * 0.62)));
      setSwipeOffsetY(0);
    } else if (swipeRef.current.axis === 'y') {
      setSwipeOffsetY(Math.max(-110, Math.min(110, dy * 0.65)));
      setSwipeOffsetX(0);
    }
  };

  const handleStagePointerEnd = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!swipeRef.current.active || swipeRef.current.pointerId !== e.pointerId) return;
    const dy = e.clientY - swipeRef.current.startY;
    const dx = e.clientX - swipeRef.current.startX;
    const lockedAxis = swipeRef.current.axis;
    swipeRef.current.active = false;
    swipeRef.current.axis = 'none';
    setSwipeOffsetY(0);
    setSwipeOffsetX(0);

    // 1. 左右滑动：切换舞台视觉演出模式
    if (lockedAxis === 'x' && Math.abs(dx) >= 62) {
      switchVisualModeByDelta(dx < 0 ? 1 : -1);
      return;
    }

    // 2. 上下滑动：切歌
    if (lockedAxis === 'y' && Math.abs(dy) >= 68) {
      if (dy < 0) {
        void nextTrack();
      } else {
        void prevTrack();
      }
      return;
    }

    // 3. 双击空白舞台：触发浪漫「脉冲心动红心」收藏
    if (Math.hypot(dx, dy) < 12 && currentTrack) {
      const now = performance.now();
      const prevTap = lastTapRef.current;
      if (now - prevTap.time < 320 && Math.hypot(e.clientX - prevTap.x, e.clientY - prevTap.y) < 48) {
        lastTapRef.current = { time: 0, x: 0, y: 0 };
        setHeartBurst({ id: Date.now(), x: e.clientX, y: e.clientY });
        window.setTimeout(() => setHeartBurst(null), 780);
        if (!liked) {
          void toggleFavorite(currentTrack);
        } else {
          toast.info(`已收藏「${currentTrack.title}」`);
        }
      } else {
        lastTapRef.current = { time: now, x: e.clientX, y: e.clientY };
      }
    }
  };

  return (
    <AnimatePresence>
      {stageOpen && currentTrack && (
        <motion.section
          key="now-playing-stage"
          initial={{ opacity: 0, scale: 0.92 }}
          animate={{ opacity: 1, scale: 1 }}
          exit={{ opacity: 0, scale: 0.95 }}
          transition={{ type: 'spring', stiffness: 260, damping: 28 }}
          className="linse-stage-immersive fixed inset-0 z-50 flex flex-col overflow-hidden bg-[#0a0d14] text-white safe-top safe-bottom"
        >
          {/* WebGL 实时大理石烟雾流体着色器 */}
          <FluidMarbleShader
            palette={palette}
            filter={elysiumFilter}
            blurStyle={elysiumBlurStyle}
            intensity={elysiumIntensity}
            isPlaying={isPlaying}
            smartBeat={settings.smartBeat}
          />

          {/* 3D 矢量几何层（流体波浪模式下保持零干扰纯净画面） */}
          <ElysiumVectorCanvas
            mode={elysiumMode}
            filter={elysiumFilter}
            isPlaying={isPlaying}
            smartBeat={settings.smartBeat}
          />

          {/* 顶栏：收起返回画廊 + 当前解析通道/音质徽章 + 视觉模式直达胶囊 */}
          <header
            className="relative z-30 flex items-center justify-between gap-2 px-4 sm:px-6"
            style={{
              paddingTop:
                'calc(max(env(safe-area-inset-top, 0px), var(--linse-safe-top, 0px)) + 10px)',
            }}
          >
            <div className="flex min-w-0 items-center gap-2">
              <button
                type="button"
                aria-label="收起全屏舞台"
                onClick={() => {
                  setPanelOpen(false);
                  setStageOpen(false);
                }}
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-white/14 bg-black/32 text-white/85 backdrop-blur-xl transition hover:bg-black/55"
              >
                <ChevronDown className="h-4.5 w-4.5" />
              </button>

              <button
                type="button"
                onClick={() => setSourceDialogOpen(true)}
                className="flex min-w-0 items-center gap-1.5 rounded-full border border-white/12 bg-black/30 px-3 py-1.5 text-[11px] text-white/80 backdrop-blur-xl transition hover:border-sky-300/45 hover:text-white"
              >
                <Waves className="h-3.5 w-3.5 shrink-0 text-sky-300" />
                <span className="max-w-[130px] truncate sm:max-w-[260px]">
                  {isResolvingStream
                    ? '正在解析音轨...'
                    : streamInfo
                      ? `${streamInfo.resolvedBy} · ${streamInfo.quality.toUpperCase()}`
                      : currentTrack.sourceName}
                </span>
              </button>
            </div>

            <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
              <button
                type="button"
                onClick={() => {
                  setPanelTab('visual');
                  setPanelOpen(true);
                }}
                aria-label="切换舞台视觉模式"
                className="flex h-9 shrink-0 items-center gap-1 rounded-full border border-sky-300/35 bg-black/38 px-2.5 text-[11px] font-medium text-sky-100 backdrop-blur-xl transition hover:border-sky-300/65 hover:bg-black/60"
              >
                <Sparkles className="h-3.5 w-3.5 text-sky-300" />
                <span>{ELYSIUM_MODES[modeIndex]?.label || '流体波浪'}</span>
              </button>

              <button
                type="button"
                onClick={() => setTrackSwitchOpen(true)}
                aria-label="切换本首歌源"
                title="切换这首歌的歌源"
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-white/14 bg-black/38 text-sky-200 transition hover:border-sky-300/55 hover:bg-black/60 hover:text-white"
              >
                <ArrowLeftRight className="h-4 w-4" />
              </button>

              <button
                type="button"
                onClick={() => void cacheTrackToLocal(currentTrack, streamInfo || undefined)}
                aria-label={isCachedOffline ? '已下载到本地' : '下载到本地离线听'}
                title={isCachedOffline ? '已下载到本地（免网直听）' : '下载这首歌到本地（免网直听）'}
                className={cn(
                  'flex h-9 shrink-0 items-center justify-center gap-1 rounded-full border bg-black/38 transition hover:bg-black/60',
                  cachePct !== undefined
                    ? 'border-cyan-400/50 px-2.5 text-[10px] font-semibold text-cyan-200'
                    : isCachedOffline
                      ? 'w-9 border-emerald-400/55 text-emerald-300'
                      : 'w-9 border-white/14 text-white/80 hover:border-emerald-400/45 hover:text-emerald-200',
                )}
              >
                {cachePct !== undefined ? (
                  <>
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    <span className="tabular-nums">{cachePct}%</span>
                  </>
                ) : isCachedOffline ? (
                  <CheckCircle2 className="h-4 w-4" />
                ) : (
                  <Download className="h-4 w-4" />
                )}
              </button>

              <button
                type="button"
                onClick={() => void toggleFavorite(currentTrack)}
                aria-label={liked ? '取消收藏' : '收藏'}
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-white/14 bg-black/38 text-white/80 transition hover:bg-black/60"
              >
                <Heart className={cn('h-4 w-4', liked && 'fill-rose-400 text-rose-400')} />
              </button>
            </div>
          </header>

          {/* 主舞台歌词区：支持上滑下一首、下滑上一首的跟手手势反馈 */}
          <div
            onPointerDown={handleStagePointerDown}
            onPointerMove={handleStagePointerMove}
            onPointerUp={handleStagePointerEnd}
            onPointerCancel={handleStagePointerEnd}
            className={cn(
              'relative z-20 min-h-0 flex-1 select-none transition-[padding] duration-300',
              elysiumMode !== 'pendolo' && elysiumMode !== 'tilt' && 'touch-none',
              panelOpen && 'md:pr-68',
            )}
          >
            {/* 上下滑切歌实时提示浮标 */}
            <AnimatePresence>
              {Math.abs(swipeOffsetY) > 22 && (
                <motion.div
                  initial={{ opacity: 0, scale: 0.9 }}
                  animate={{ opacity: 1, scale: 1 }}
                  exit={{ opacity: 0, scale: 0.9 }}
                  className={cn(
                    'pointer-events-none absolute left-1/2 z-40 flex -translate-x-1/2 items-center gap-1.5 rounded-full border border-white/20 bg-black/75 px-3.5 py-1.5 text-xs font-semibold text-white shadow-xl',
                    swipeOffsetY < 0 ? 'bottom-8' : 'top-6',
                  )}
                >
                  {swipeOffsetY < 0 ? (
                    <>
                      <ArrowUp className="h-3.5 w-3.5 text-sky-300" />
                      <span>{swipeOffsetY <= -44 ? '松手切换下一首' : '继续上滑切换下一首'}</span>
                    </>
                  ) : (
                    <>
                      <ArrowDown className="h-3.5 w-3.5 text-sky-300" />
                      <span>{swipeOffsetY >= 44 ? '松手切换上一首' : '继续下滑切换上一首'}</span>
                    </>
                  )}
                </motion.div>
              )}
            </AnimatePresence>

            {/* 左右滑动「时空视觉切镜」实时提示浮标 */}
            <AnimatePresence>
              {Math.abs(swipeOffsetX) > 20 && (
                <motion.div
                  initial={{ opacity: 0, scale: 0.9 }}
                  animate={{ opacity: 1, scale: 1 }}
                  exit={{ opacity: 0, scale: 0.9 }}
                  className="pointer-events-none absolute left-1/2 top-1/2 z-40 flex -translate-x-1/2 -translate-y-1/2 items-center gap-2 rounded-full border border-sky-300/35 bg-black/75 px-4 py-2 text-xs font-semibold text-white shadow-2xl backdrop-blur-xl"
                >
                  {swipeOffsetX < 0 ? (
                    <>
                      <ArrowLeft className="h-3.5 w-3.5 text-sky-300" />
                      <span>
                        切换视觉：{ELYSIUM_MODES[(modeIndex + 1) % ELYSIUM_MODES.length]?.label}
                      </span>
                    </>
                  ) : (
                    <>
                      <ArrowRight className="h-3.5 w-3.5 text-sky-300" />
                      <span>
                        切换视觉：
                        {ELYSIUM_MODES[(modeIndex - 1 + ELYSIUM_MODES.length) % ELYSIUM_MODES.length]?.label}
                      </span>
                    </>
                  )}
                </motion.div>
              )}
            </AnimatePresence>

            {/* 切换完成后的柔和居中视觉标识浮标 */}
            <AnimatePresence>
              {modeBanner && (
                <motion.div
                  key={modeBanner}
                  initial={{ opacity: 0, y: 10, scale: 0.92 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  exit={{ opacity: 0, y: -8, scale: 0.96 }}
                  className="pointer-events-none absolute left-1/2 top-8 z-40 flex -translate-x-1/2 items-center gap-1.5 rounded-full border border-sky-300/40 bg-black/72 px-4 py-1.5 text-xs font-semibold text-sky-100 shadow-xl backdrop-blur-xl"
                >
                  <Sparkles className="h-3.5 w-3.5 text-sky-300" />
                  <span>视觉模式 · {modeBanner}</span>
                </motion.div>
              )}
            </AnimatePresence>

            {/* 双击屏幕绽放「脉冲心动收藏」红心光晕动画 */}
            <AnimatePresence>
              {heartBurst && (
                <motion.div
                  key={heartBurst.id}
                  initial={{ opacity: 0.95, scale: 0.35 }}
                  animate={{ opacity: 0, scale: 2.1, y: -34 }}
                  exit={{ opacity: 0 }}
                  transition={{ duration: 0.72, ease: 'easeOut' }}
                  style={{ left: heartBurst.x - 32, top: heartBurst.y - 32 }}
                  className="pointer-events-none fixed z-50 flex h-16 w-16 items-center justify-center"
                >
                  <Heart className="h-14 w-14 fill-rose-400 text-rose-300 drop-shadow-[0_0_24px_rgba(251,113,133,0.95)]" />
                </motion.div>
              )}
            </AnimatePresence>

            <div
              className="h-full w-full will-change-transform transition-transform duration-150"
              style={{
                transform:
                  swipeOffsetY !== 0 || swipeOffsetX !== 0
                    ? `translate3d(${swipeOffsetX.toFixed(1)}px, ${swipeOffsetY.toFixed(1)}px, 0)`
                    : undefined,
              }}
            >
              <ElysiumStageRenderer
                mode={elysiumMode}
                filter={elysiumFilter}
                track={currentTrack}
                isPlaying={isPlaying}
                lines={lyrics}
                currentTimeMs={currentTimeMs}
                showTranslation={settings.showTranslation}
                sourceLabel={lyricSourceLabel}
                onSeekMs={(ms) => void seekTo(ms / 1000)}
              />
            </div>
          </div>

          {/* 底部旗舰双层播控浮坞（曲名 + 精准进度条 + 循环/上首/播停/下首/队列/控制台 6 键齐全） */}
          <footer
            className="relative z-40 flex flex-col items-center px-4"
            style={{
              paddingBottom:
                'calc(max(env(safe-area-inset-bottom, 0px), var(--linse-safe-bottom, 0px)) + 16px)',
              transform: 'translateZ(0)',
              backfaceVisibility: 'hidden',
            }}
          >
            <div className="w-full max-w-[396px] space-y-2.5 rounded-[28px] border border-white/14 bg-[#0b0e16]/86 px-4 py-3 shadow-[0_18px_48px_rgba(0,0,0,0.62)] backdrop-blur-2xl">
              {/* 第一行：歌曲信息微标 + 拖拽实时时间气泡 */}
              <div className="flex items-center justify-between gap-2 px-0.5">
                <div className="min-w-0 flex-1">
                  <p className="truncate text-xs font-bold text-white/95">{currentTrack.title}</p>
                  <p className="truncate text-[10px] text-white/55">{currentTrack.artist}</p>
                </div>
                {scrubSec !== null ? (
                  <span className="tabular-nums shrink-0 rounded-full bg-sky-400/20 px-2 py-0.5 font-mono text-[10px] font-semibold text-sky-200">
                    跳转至 {formatTime(scrubSec)}
                  </span>
                ) : (
                  <span className="shrink-0 text-[10px] text-white/40">左右滑切镜 · 双击收藏</span>
                )}
              </div>

              {/* 第二行：全宽发光进度条 */}
              <div className="flex items-center gap-2.5">
                <span className="tabular-nums w-9 shrink-0 text-right font-mono text-[10px] text-white/75">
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
                <span className="tabular-nums w-9 shrink-0 font-mono text-[10px] text-white/60">
                  {currentTrack.isLive ? 'LIVE' : formatTime(effectiveDuration)}
                </span>
              </div>

              {/* 第三行：6 键旗舰播控栏（循环模式 / 上一首 / 播放暂停大圆钮 / 下一首 / 队列 / 控制台） */}
              <div className="flex items-center justify-between pt-0.5">
                <button
                  type="button"
                  aria-label="切换循环或随机模式"
                  title={shuffle ? '随机播放' : repeatMode === 'one' ? '单曲循环' : '列表循环'}
                  onClick={handleCyclePlayOrder}
                  className={cn(
                    'flex h-9 w-9 items-center justify-center rounded-full transition',
                    shuffle || repeatMode === 'one'
                      ? 'bg-sky-400/20 text-sky-200'
                      : 'text-white/65 hover:bg-white/10 hover:text-white',
                  )}
                >
                  {shuffle ? (
                    <Shuffle className="h-4 w-4" />
                  ) : repeatMode === 'one' ? (
                    <Repeat1 className="h-4 w-4" />
                  ) : (
                    <Repeat className="h-4 w-4" />
                  )}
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
                  className="btn-3d-tactile flex h-12 w-12 items-center justify-center rounded-full bg-white text-zinc-950 shadow-[0_0_24px_rgba(255,255,255,0.35)] transition hover:scale-105 active:scale-95"
                >
                  {isBuffering || isResolvingStream ? (
                    <Loader2 className="h-5 w-5 animate-spin" />
                  ) : isPlaying ? (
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
                  aria-label="打开待播队列"
                  onClick={() => setQueueDrawerOpen(true)}
                  className="flex h-9 w-9 items-center justify-center rounded-full text-white/70 transition hover:bg-white/10 hover:text-white"
                >
                  <ListMusic className="h-4 w-4" />
                </button>

                <button
                  type="button"
                  aria-label={panelOpen ? '收起控制卡' : '打开视觉与音频控制卡'}
                  onClick={() => setPanelOpen((v) => !v)}
                  className={cn(
                    'flex h-9 w-9 items-center justify-center rounded-full border transition',
                    panelOpen
                      ? 'border-white/70 bg-white text-zinc-950'
                      : 'border-white/16 bg-white/[0.06] text-white/85 hover:border-sky-300/50',
                  )}
                >
                  {panelOpen ? <X className="h-4 w-4 stroke-[2.5]" /> : <SlidersHorizontal className="h-4 w-4" />}
                </button>
              </div>
            </div>
          </footer>

          {/* 点击卡片外任意空白区域立即关闭控制弹窗 */}
          <AnimatePresence>
            {panelOpen && (
              <motion.div
                key="stage-panel-backdrop"
                aria-label="点击空白处关闭控制弹窗"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.16 }}
                onClick={() => setPanelOpen(false)}
                className="fixed inset-0 z-40 bg-black/18"
              />
            )}
          </AnimatePresence>

          {/* 右下角防闪烁高密曜石控制卡（定高内容区：切页签按钮位置绝对不动，点击空白即关） */}
          <AnimatePresence>
            {panelOpen && (
              <motion.aside
                key="stage-panel-card"
                initial={{ opacity: 0, y: 16 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: 14 }}
                transition={{ duration: 0.18, ease: 'easeOut' }}
                onClick={(e) => e.stopPropagation()}
                style={{ transform: 'translateZ(0)', backfaceVisibility: 'hidden' }}
                className="absolute bottom-36 right-4 z-50 w-[264px] sm:bottom-36 sm:right-6 sm:w-[276px]"
              >
                <div className="relative overflow-hidden rounded-[26px] border border-white/16 bg-[#0d1019]/[0.96] p-3.5 text-white shadow-[0_24px_60px_rgba(0,0,0,0.78)]">
                  <div className="relative aspect-[16/11] w-full overflow-hidden rounded-[18px] border border-white/12 bg-zinc-950 shadow-lg">
                    <TrackArtwork
                      src={currentTrack.artworkUrl}
                      alt={currentTrack.title}
                      isLive={currentTrack.isLive}
                      className="h-full w-full"
                    />
                    <div className="pointer-events-none absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/82 via-black/35 to-transparent px-3 pb-2.5 pt-8">
                      <p className="truncate text-xs font-bold text-white">{currentTrack.title}</p>
                      <p className="truncate text-[10px] text-white/65">{currentTrack.artist}</p>
                    </div>
                  </div>

                  <div className="mt-3 grid grid-cols-4 gap-1 rounded-xl bg-white/[0.05] p-1">
                    {(
                      [
                        { id: 'visual', icon: Sparkles, label: '视觉' },
                        { id: 'audio', icon: Sliders, label: '音频歌词' },
                        { id: 'playback', icon: Waves, label: '播控音源' },
                        { id: 'queue', icon: ListMusic, label: '队列' },
                      ] as const
                    ).map((t) => {
                      const Icon = t.icon;
                      const active = panelTab === t.id;
                      return (
                        <button
                          key={t.id}
                          type="button"
                          title={t.label}
                          onClick={() => setPanelTab(t.id)}
                          className={cn(
                            'flex h-8 items-center justify-center rounded-lg transition',
                            active
                              ? 'bg-white/16 text-white shadow-sm'
                              : 'text-white/50 hover:text-white/85',
                          )}
                        >
                          <Icon className="h-3.5 w-3.5" />
                        </button>
                      );
                    })}
                  </div>

                  {/* 固定高度内容槽：四个页签高度严格一致，切换绝不跳动位移 */}
                  <div className="no-scrollbar mt-3 h-[268px] overflow-y-auto">
                  {panelTab === 'visual' && (
                    <div className="space-y-2.5">
                      <div className="grid grid-cols-3 gap-1.5">
                        <button
                          type="button"
                          onClick={toggleShuffle}
                          className={cn(
                            'flex h-8 items-center justify-center rounded-xl border transition',
                            shuffle
                              ? 'border-sky-400/50 bg-sky-400/20 text-sky-200'
                              : 'border-white/10 bg-white/[0.05] text-white/70',
                          )}
                        >
                          <Shuffle className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => void toggleFavorite(currentTrack)}
                          className="flex h-8 items-center justify-center rounded-xl border border-white/10 bg-white/[0.05] text-white/75"
                        >
                          <Heart className={cn('h-3.5 w-3.5', liked && 'fill-rose-400 text-rose-400')} />
                        </button>
                        <button
                          type="button"
                          onClick={() => void updateSettings({ smartBeat: !settings.smartBeat })}
                          className={cn(
                            'flex h-8 items-center justify-center rounded-xl border transition',
                            settings.smartBeat
                              ? 'border-sky-400/50 bg-sky-400/20 text-sky-200'
                              : 'border-white/10 bg-white/[0.05] text-white/70',
                          )}
                        >
                          <Sparkles className="h-3.5 w-3.5" />
                        </button>
                      </div>

                      <div className="flex items-center gap-2 rounded-xl bg-white/[0.04] px-2.5 py-2">
                        <Slider
                          value={[elysiumIntensity]}
                          min={25}
                          max={100}
                          step={1}
                          onValueChange={(vals) => setElysiumIntensity(vals[0] ?? 74)}
                          className="flex-1"
                        />
                        <span className="tabular-nums w-8 text-right font-mono text-[10px] text-white/65">
                          {elysiumIntensity}%
                        </span>
                      </div>

                      <div className="space-y-1.5 rounded-xl bg-white/[0.04] p-2">
                        <div className="flex items-center justify-between text-[10px] text-white/60">
                          <span>演出视觉模式</span>
                          <span className="text-sky-200">{ELYSIUM_MODES[modeIndex]?.label}</span>
                        </div>
                        <div className="grid grid-cols-3 gap-1">
                          {ELYSIUM_MODES.map((m) => (
                            <button
                              key={m.id}
                              type="button"
                              onClick={() => {
                                setElysiumMode(m.id);
                                if (m.id === 'fluid_wave') {
                                  setElysiumBlurStyle('fluid');
                                }
                              }}
                              className={cn(
                                'rounded-lg px-1 py-1.5 text-[10px] font-medium transition',
                                elysiumMode === m.id
                                  ? 'bg-sky-400 font-semibold text-zinc-950 shadow-sm'
                                  : 'bg-white/[0.06] text-white/75 hover:bg-white/12 hover:text-white',
                              )}
                            >
                              {m.label}
                            </button>
                          ))}
                        </div>
                      </div>

                      <div className="flex items-center justify-between rounded-xl bg-white/[0.04] px-2.5 py-1.5 text-[11px]">
                        <span className="text-white/75">背景流体</span>
                        <div className="flex items-center gap-1 rounded-lg bg-white/[0.06] p-0.5">
                          <button
                            type="button"
                            onClick={() => setElysiumBlurStyle('fluid')}
                            className={cn(
                              'rounded-md px-2 py-0.5 text-[10px] font-medium transition',
                              elysiumBlurStyle === 'fluid'
                                ? 'bg-white text-zinc-950'
                                : 'text-white/65 hover:text-white',
                            )}
                          >
                            流体波浪
                          </button>
                          <button
                            type="button"
                            onClick={() => setElysiumBlurStyle('soft')}
                            className={cn(
                              'rounded-md px-2 py-0.5 text-[10px] font-medium transition',
                              elysiumBlurStyle === 'soft'
                                ? 'bg-white text-zinc-950'
                                : 'text-white/65 hover:text-white',
                            )}
                          >
                            轻柔雾化
                          </button>
                        </div>
                      </div>

                      <div className="flex flex-wrap gap-1 rounded-xl bg-white/[0.04] p-1.5">
                        {ELYSIUM_FILTERS.map((f) => (
                          <button
                            key={f.id}
                            type="button"
                            onClick={() => setElysiumFilter(f.id)}
                            className={cn(
                              'rounded-lg px-2 py-1 text-[10px] font-medium transition',
                              elysiumFilter === f.id
                                ? 'bg-white text-zinc-950 shadow-sm'
                                : 'text-white/65 hover:bg-white/10 hover:text-white',
                            )}
                          >
                            {f.label}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  {panelTab === 'audio' && (
                    <div className="space-y-2.5 text-[11px]">
                      <div className="rounded-xl bg-white/[0.04] p-2.5 space-y-2">
                        <div className="flex items-center justify-between">
                          <span className="text-white/75">声场增益</span>
                          <button
                            type="button"
                            onClick={() => setFxDialogOpen(true)}
                            className="text-[10px] text-sky-300 hover:underline"
                          >
                            5 段均衡器
                          </button>
                        </div>
                        <div className="grid grid-cols-3 gap-1">
                          {(
                            [
                              { id: 'flat', label: '关闭' },
                              { id: 'spatial_hall', label: '空间' },
                              { id: 'bass_boost', label: '低频' },
                            ] as const
                          ).map((eq) => (
                            <button
                              key={eq.id}
                              type="button"
                              onClick={() => void applyEqPreset(eq.id)}
                              className={cn(
                                'rounded-lg py-1 text-[10px] font-medium transition',
                                settings.eqPreset === eq.id
                                  ? 'bg-sky-400 text-zinc-950'
                                  : 'bg-white/8 text-white/70',
                              )}
                            >
                              {eq.label}
                            </button>
                          ))}
                        </div>
                        <p className="text-[10px] text-white/45">
                          当前：{EQ_PRESETS[settings.eqPreset]?.label || '自定义'}
                        </p>
                      </div>

                      <button
                        type="button"
                        onClick={() => setLyricDialogOpen(true)}
                        className="flex w-full items-center justify-between rounded-xl bg-white/[0.04] px-2.5 py-2 hover:bg-white/10"
                      >
                        <span className="text-white/75">歌词</span>
                        <Badge className="h-5 max-w-[130px] truncate bg-white/12 px-2 text-[10px] text-sky-200">
                          {lyricSourceLabel}
                        </Badge>
                      </button>

                      <div className="flex items-center justify-between rounded-xl bg-white/[0.04] px-2.5 py-1.5">
                        <span className="text-white/75">时间轴偏移</span>
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => adjustLyricOffset(-500)}
                            className="rounded p-1 text-white/70 hover:bg-white/12"
                          >
                            <Minus className="h-3 w-3" />
                          </button>
                          <span className="tabular-nums min-w-[38px] text-center font-mono text-[11px] text-sky-200">
                            {(lyricOffsetMs / 1000).toFixed(1)}s
                          </span>
                          <button
                            type="button"
                            onClick={() => adjustLyricOffset(500)}
                            className="rounded p-1 text-white/70 hover:bg-white/12"
                          >
                            <Plus className="h-3 w-3" />
                          </button>
                        </div>
                      </div>
                    </div>
                  )}

                  {panelTab === 'playback' && (
                    <div className="space-y-2.5 text-[11px]">
                      <div className="flex items-center justify-center gap-4 rounded-xl bg-white/[0.04] py-2">
                        <button
                          type="button"
                          onClick={() => void prevTrack()}
                          className="rounded-full p-1.5 text-white/80 hover:bg-white/10"
                        >
                          <SkipBack className="h-4 w-4 fill-current" />
                        </button>
                        <button
                          type="button"
                          onClick={() => void togglePlay()}
                          className="flex h-9 w-9 items-center justify-center rounded-full bg-white text-zinc-950"
                        >
                          {isPlaying ? (
                            <Pause className="h-4 w-4 fill-current" />
                          ) : (
                            <Play className="ml-0.5 h-4 w-4 fill-current" />
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={() => void nextTrack()}
                          className="rounded-full p-1.5 text-white/80 hover:bg-white/10"
                        >
                          <SkipForward className="h-4 w-4 fill-current" />
                        </button>
                      </div>

                      <div className="space-y-1.5 rounded-xl bg-white/[0.04] px-2.5 py-2">
                        <div className="flex items-center justify-between text-white/70">
                          <span className="flex items-center gap-1">
                            <Volume2 className="h-3 w-3 text-sky-300" />
                            音量
                          </span>
                          <span className="tabular-nums font-mono">
                            {Math.round(settings.volume * 100)}%
                          </span>
                        </div>
                        <Slider
                          value={[settings.volume * 100]}
                          max={100}
                          step={1}
                          onValueChange={(vals) => void setVolume((vals[0] ?? 85) / 100)}
                        />
                      </div>

                      <button
                        type="button"
                        onClick={() => setSleepTimerMinutes(remainingSleepMin ? null : 30)}
                        className="flex w-full items-center justify-between rounded-xl bg-white/[0.04] px-2.5 py-2 text-white/80 hover:bg-white/10"
                      >
                        <span className="flex items-center gap-1">
                          <Clock className="h-3 w-3 text-sky-300" />
                          定时关闭
                        </span>
                        <span className="font-mono text-[10px] text-sky-200">
                          {remainingSleepMin ? `${remainingSleepMin} 分钟后` : '设为 30 分'}
                        </span>
                      </button>

                      <button
                        type="button"
                        onClick={() => setSourceDialogOpen(true)}
                        className="flex w-full items-center justify-between rounded-xl bg-white/[0.04] px-2.5 py-2 text-white/80 hover:bg-white/10"
                      >
                        <span>播放音质与解析源</span>
                        <span className="text-[10px] text-sky-300">
                          {settings.preferredQuality.toUpperCase()}
                        </span>
                      </button>
                    </div>
                  )}

                  {panelTab === 'queue' && (
                    <ScrollArea className="h-[260px] pr-1">
                      <div className="space-y-1">
                        {queue.length === 0 ? (
                          <p className="py-10 text-center text-[11px] text-white/45">队列为空</p>
                        ) : (
                          queue.slice(0, 30).map((t, idx) => (
                            <button
                              key={`${t.id}_${idx}`}
                              type="button"
                              onClick={() => void playTrack(t, queue)}
                              className={cn(
                                'flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-[11px] transition',
                                idx === queueIndex
                                  ? 'bg-sky-400/20 text-sky-100'
                                  : 'text-white/70 hover:bg-white/8 hover:text-white',
                              )}
                            >
                              <span className="flex-1 truncate font-medium">{t.title}</span>
                              <span className="max-w-[60px] truncate text-[10px] text-white/45">
                                {t.artist}
                              </span>
                            </button>
                          ))
                        )}
                      </div>
                    </ScrollArea>
                  )}
                  </div>

                  <div className="mt-2.5 flex items-center justify-between border-t border-white/10 pt-2 text-[10px] text-white/50">
                    <span>{ELYSIUM_FILTERS[filterIndex]?.label || 'AI 随封面'}</span>
                    <span>点击空白处收起</span>
                  </div>
                </div>
              </motion.aside>
            )}
          </AnimatePresence>

          <LyricToolsDialog open={lyricDialogOpen} onOpenChange={setLyricDialogOpen} />
          <SourceQualityDialog open={sourceDialogOpen} onOpenChange={setSourceDialogOpen} />
          <TrackSourceSwitchDialog open={trackSwitchOpen} onOpenChange={setTrackSwitchOpen} />
          <AudioEffectsDialog open={fxDialogOpen} onOpenChange={setFxDialogOpen} />
        </motion.section>
      )}
    </AnimatePresence>
  );
}
