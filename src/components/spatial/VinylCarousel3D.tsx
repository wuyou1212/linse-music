import { useEffect, useRef, useState } from 'react';
import { motion } from 'motion/react';
import { ChevronLeft, ChevronRight, Disc3, Heart, Play, Sparkles } from 'lucide-react';
import { BorderBeam } from '@/components/ui/border-beam';
import { Badge } from '@/components/ui/badge';
import { TrackArtwork } from '@/components/folia/TrackArtwork';
import { useLinseStore } from '@/store/useLinseStore';
import type { MusicTrack } from '@/types/music';
import { cn } from '@/lib/utils';

interface VinylCarousel3DProps {
  tracks: MusicTrack[];
  loading?: boolean;
  onPlayTrack: (track: MusicTrack) => void;
  onEnterElysium: (track: MusicTrack) => void;
}

/**
 * 首页核心 3D 立体滑动黑胶唱片架（将 3D 滑动书架交互蜕变为可左右拖拽、点选、抽盘旋转的立体黑胶唱片）
 * - 支持触摸左右滑动、鼠标拖拽、左右 3D 拨片按钮、滚轮横切及点击侧方唱片聚焦
 * - 居中唱片 3D 前推并自动向右半抽出微纹黑胶碟片，播放中匀速自转并环绕 Magic UI BorderBeam 流光
 */
export function VinylCarousel3D({
  tracks,
  loading,
  onPlayTrack,
  onEnterElysium,
}: VinylCarousel3DProps) {
  const currentTrack = useLinseStore((s) => s.currentTrack);
  const isPlaying = useLinseStore((s) => s.isPlaying);
  const palette = useLinseStore((s) => s.palette);
  const favorites = useLinseStore((s) => s.favorites);
  const toggleFavorite = useLinseStore((s) => s.toggleFavorite);

  const [activeIndex, setActiveIndex] = useState(0);
  const dragStartX = useRef<number | null>(null);
  const dragDeltaX = useRef(0);
  const wheelCooldown = useRef(0);

  // 当列表变化时规整索引
  useEffect(() => {
    if (tracks.length === 0) {
      setActiveIndex(0);
      return;
    }
    if (activeIndex >= tracks.length) {
      setActiveIndex(0);
    }
  }, [tracks.length, activeIndex]);

  const step = (delta: number) => {
    if (tracks.length === 0) return;
    setActiveIndex((prev) => (prev + delta + tracks.length) % tracks.length);
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    dragStartX.current = e.clientX;
    dragDeltaX.current = 0;
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (dragStartX.current === null) return;
    dragDeltaX.current = e.clientX - dragStartX.current;
  };

  const handlePointerUp = () => {
    if (dragStartX.current === null) return;
    const dx = dragDeltaX.current;
    dragStartX.current = null;
    dragDeltaX.current = 0;
    if (dx > 42) step(-1);
    else if (dx < -42) step(1);
  };

  const handleWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    const now = Date.now();
    if (now - wheelCooldown.current < 220) return;
    const dominant = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : 0;
    if (Math.abs(dominant) > 22) {
      wheelCooldown.current = now;
      step(dominant > 0 ? 1 : -1);
    }
  };

  if (loading && tracks.length === 0) {
    return (
      <div className="glass-3d-slab flex h-[390px] w-full flex-col items-center justify-center gap-4 rounded-[32px]">
        <Disc3 className="h-12 w-12 animate-spin text-cyan-300/70" />
        <p className="text-sm text-white/60">正在陈列 3D 立体黑胶唱片架...</p>
      </div>
    );
  }

  if (tracks.length === 0) {
    return (
      <div className="glass-3d-slab flex h-[340px] w-full flex-col items-center justify-center gap-3 rounded-[32px] p-6 text-center">
        <Disc3 className="h-10 w-10 text-white/40" />
        <p className="text-sm font-medium text-white/75">当前唱片架暂无曲目</p>
        <p className="text-xs text-white/50">可切换至「实时热榜」或在顶部搜索任意全网歌曲</p>
      </div>
    );
  }

  const activeTrack = tracks[activeIndex] || tracks[0];
  const isCurrentPlaying = currentTrack?.id === activeTrack.id && isPlaying;
  const isLiked = favorites.some((f) => f.id === activeTrack.id);

  // 计算可见槽位（-3 .. +3），环形循环支持无限流畅滑动
  const visibleSlots: Array<{ track: MusicTrack; index: number; offset: number }> = [];
  const maxSpan = Math.min(3, Math.floor((tracks.length - 1) / 2));
  const used = new Set<number>();
  for (let offset = -maxSpan; offset <= maxSpan; offset += 1) {
    const idx = (activeIndex + offset + tracks.length) % tracks.length;
    if (!used.has(idx)) {
      used.add(idx);
      visibleSlots.push({ track: tracks[idx], index: idx, offset });
    }
  }

  return (
    <div className="glass-3d-slab relative overflow-hidden rounded-[32px] px-3 pb-6 pt-5 sm:px-6 sm:pb-7 sm:pt-6">
      {/* 舞台顶部光束氛围 */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 -top-24 h-56 opacity-45 blur-3xl transition-colors duration-700"
        style={{
          background: `radial-gradient(ellipse at center, ${palette.primary}66 0%, ${palette.secondary}28 48%, transparent 75%)`,
        }}
      />

      {/* 3D 透视滑动黑胶唱片舞台 */}
      <div
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        onWheel={handleWheel}
        className="spatial-stage relative mx-auto flex h-[245px] w-full max-w-4xl cursor-grab select-none items-center justify-center touch-pan-y active:cursor-grabbing sm:h-[295px]"
      >
        {/* 左右 3D 拨片切碟按钮（置于最前 Z 层，避免被前推抽出的黑胶碟片遮挡） */}
        {tracks.length > 1 && (
          <>
            <button
              type="button"
              aria-label="上一张唱片"
              onClick={() => step(-1)}
              style={{ transform: 'translateZ(160px)' }}
              className="btn-3d-tactile glass-3d-dock absolute left-1 z-40 flex h-10 w-10 items-center justify-center rounded-full text-white/90 hover:text-cyan-200 sm:left-3 sm:h-11 sm:w-11"
            >
              <ChevronLeft className="h-5 w-5" />
            </button>
            <button
              type="button"
              aria-label="下一张唱片"
              onClick={() => step(1)}
              style={{ transform: 'translateZ(160px)' }}
              className="btn-3d-tactile glass-3d-dock absolute right-1 z-40 flex h-10 w-10 items-center justify-center rounded-full text-white/90 hover:text-cyan-200 sm:right-3 sm:h-11 sm:w-11"
            >
              <ChevronRight className="h-5 w-5" />
            </button>
          </>
        )}

        {/* 3D 唱片架排布 */}
        {visibleSlots.map(({ track, index, offset }) => {
          const abs = Math.abs(offset);
          const isCenter = offset === 0;
          const trackIsPlaying = currentTrack?.id === track.id && isPlaying;

          // 3D Coverflow 书架式立体景深坐标
          const translateX =
            offset === 0
              ? -18 // 稍微左移留出右侧黑胶抽盘的视觉平衡
              : Math.sign(offset) * (126 + (abs - 1) * 76);
          const translateZ = isCenter ? 85 : -75 * abs;
          const rotateY = isCenter ? 0 : offset > 0 ? -42 : 42;
          const scale = isCenter ? 1 : Math.max(0.68, 0.86 - (abs - 1) * 0.1);
          const opacity = isCenter ? 1 : Math.max(0.28, 0.78 - (abs - 1) * 0.24);
          const zIndex = 20 - abs;

          return (
            <motion.div
              key={`${track.id}_${index}`}
              animate={{
                x: translateX,
                z: translateZ,
                rotateY,
                scale,
                opacity,
              }}
              transition={{
                type: 'spring',
                stiffness: 240,
                damping: 26,
                mass: 0.85,
              }}
              style={{
                zIndex,
                transformStyle: 'preserve-3d',
              }}
              onClick={() => {
                if (isCenter) {
                  if (trackIsPlaying) onEnterElysium(track);
                  else onPlayTrack(track);
                } else {
                  setActiveIndex(index);
                }
              }}
              className="absolute flex cursor-pointer items-center justify-center"
            >
              <div className="relative h-44 w-44 sm:h-56 sm:w-56" style={{ transformStyle: 'preserve-3d' }}>
                {/* 居中唱片右侧半抽出的 3D 微纹黑胶圆碟 */}
                <motion.div
                  aria-hidden="true"
                  animate={{
                    x: isCenter ? '42%' : '6%',
                    scale: isCenter ? 0.94 : 0.82,
                    opacity: isCenter ? 1 : 0.35,
                  }}
                  transition={{ type: 'spring', stiffness: 220, damping: 24 }}
                  className="pointer-events-none absolute inset-1 z-0 flex items-center justify-center"
                >
                  <div
                    className={cn(
                      'vinyl-grooves relative flex h-full w-full items-center justify-center rounded-full border border-white/15',
                      trackIsPlaying && 'animate-vinyl-spin',
                    )}
                  >
                    {/* 黑胶光学折光扇面 */}
                    <div className="pointer-events-none absolute inset-0 rounded-full bg-[conic-gradient(from_35deg,transparent_0deg,rgba(255,255,255,0.16)_38deg,transparent_78deg,transparent_180deg,rgba(255,255,255,0.12)_220deg,transparent_260deg)]" />
                    {/* 黑胶中心专辑标贴 */}
                    <div className="relative h-[38%] w-[38%] overflow-hidden rounded-full border-2 border-zinc-900 shadow-inner">
                      <TrackArtwork
                        src={track.artworkUrl}
                        alt={track.title}
                        isLive={track.isLive}
                        className="h-full w-full"
                      />
                      <div className="absolute inset-0 m-auto h-3 w-3 rounded-full border border-white/30 bg-[#09090b]" />
                    </div>
                  </div>
                </motion.div>

                {/* 3D 唱片封套主盒体（带真实左侧书脊/封套厚度感） */}
                <div
                  className={cn(
                    'relative z-10 h-full w-full overflow-hidden rounded-[20px] border bg-zinc-950 transition-shadow duration-300',
                    isCenter
                      ? 'border-white/25 shadow-[0_28px_60px_-8px_rgba(0,0,0,0.85),0_0_32px_color-mix(in_srgb,var(--linse-accent-1)_24%,transparent)]'
                      : 'border-white/12 shadow-[0_18px_36px_rgba(0,0,0,0.72)]',
                  )}
                >
                  <TrackArtwork
                    src={track.artworkUrl}
                    alt={track.title}
                    isLive={track.isLive}
                    className="h-full w-full"
                  />

                  {/* 唱片纸套封脊压痕 + 透明塑封镜面高光 */}
                  <div
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-y-0 left-0 w-3 bg-gradient-to-r from-black/55 via-white/12 to-transparent"
                  />
                  <div
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-0 bg-[linear-gradient(135deg,rgba(255,255,255,0.24)_0%,transparent_38%,rgba(0,0,0,0.32)_100%)]"
                  />

                  {/* 正在播放的居中唱片环绕 Magic UI BorderBeam */}
                  {isCenter && trackIsPlaying && (
                    <BorderBeam
                      size={130}
                      duration={6.5}
                      borderWidth={1.6}
                      colorFrom={palette.primary}
                      colorTo={palette.tertiary}
                    />
                  )}
                </div>

                {/* 3D 底座台面倒影光晕 */}
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute -bottom-7 inset-x-3 h-7 rounded-full blur-xl"
                  style={{
                    background: isCenter
                      ? `radial-gradient(ellipse at center, ${palette.primary}55, transparent 72%)`
                      : 'radial-gradient(ellipse at center, rgba(0,0,0,0.65), transparent 72%)',
                  }}
                />
              </div>
            </motion.div>
          );
        })}

        {/* 3D 玻璃唱片展台地平光线 */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute bottom-1 inset-x-10 h-px bg-gradient-to-r from-transparent via-white/25 to-transparent"
        />
      </div>

      {/* 居中唱片铭牌与 3D 交互按钮区 */}
      <div className="relative z-20 mx-auto mt-3 flex max-w-xl flex-col items-center text-center">
        <div className="flex items-center gap-2">
          <Badge
            variant="outline"
            className="border-white/15 bg-white/[0.06] text-[10px] text-cyan-200"
          >
            {activeTrack.sourceName}
          </Badge>
          <span className="tabular-nums font-mono text-[11px] text-white/45">
            {String(activeIndex + 1).padStart(2, '0')} / {String(tracks.length).padStart(2, '0')}
          </span>
        </div>

        <h2 className="mt-2 max-w-full truncate px-4 text-xl font-bold tracking-tight text-white sm:text-2xl">
          {activeTrack.title}
        </h2>
        <p className="mt-0.5 max-w-full truncate px-4 text-xs text-white/60 sm:text-sm">
          {activeTrack.artist}
          {activeTrack.album ? ` · ${activeTrack.album}` : ''}
        </p>

        {/* 3D 触感操作按钮组 */}
        <div className="mt-4 flex flex-wrap items-center justify-center gap-2.5">
          <button
            type="button"
            onClick={() => onPlayTrack(activeTrack)}
            className="btn-3d-tactile flex h-10 items-center gap-2 rounded-full bg-white px-5 text-sm font-semibold text-zinc-950 hover:bg-zinc-100"
          >
            <Play className="h-4 w-4 fill-current" />
            {isCurrentPlaying ? '重新起播' : '播放这张唱片'}
          </button>

          <button
            type="button"
            onClick={() => onEnterElysium(activeTrack)}
            className="btn-3d-tactile glass-3d-dock flex h-10 items-center gap-1.5 rounded-full px-4 text-sm font-medium text-cyan-100 hover:border-cyan-400/45"
          >
            <Sparkles className="h-4 w-4 text-cyan-300" />
            送入乐土演出
          </button>

          <button
            type="button"
            aria-label={isLiked ? '取消收藏' : '收藏唱片'}
            onClick={() => void toggleFavorite(activeTrack)}
            className="btn-3d-tactile glass-3d-dock flex h-10 w-10 items-center justify-center rounded-full text-white/80 hover:text-rose-300"
          >
            <Heart className={cn('h-4 w-4', isLiked && 'fill-rose-400 text-rose-400')} />
          </button>
        </div>

        {/* 唱片位指示点 */}
        <div className="mt-4 flex items-center gap-1.5">
          {tracks.slice(0, Math.min(tracks.length, 10)).map((t, i) => {
            const active = i === activeIndex % Math.min(tracks.length, 10);
            return (
              <button
                key={t.id}
                type="button"
                aria-label={`切换到第 ${i + 1} 张唱片`}
                onClick={() => setActiveIndex(i)}
                style={
                  active
                    ? {
                        backgroundColor: 'var(--linse-theme-accent, #22d3ee)',
                        boxShadow: '0 0 10px var(--linse-theme-accent, #22d3ee)',
                      }
                    : undefined
                }
                className={cn(
                  'h-1.5 rounded-full transition-all duration-300',
                  active ? 'w-6' : 'w-1.5 bg-white/25 hover:bg-white/45',
                )}
              />
            );
          })}
        </div>
      </div>
    </div>
  );
}
