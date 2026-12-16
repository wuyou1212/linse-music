import { useCallback, useEffect, useState } from 'react';
import { motion, useMotionValue, useSpring, useTransform } from 'motion/react';
import { BorderBeam } from '@/components/ui/border-beam';
import { TrackArtwork } from '@/components/folia/TrackArtwork';
import { useLinseStore } from '@/store/useLinseStore';
import { cn } from '@/lib/utils';

interface SpatialAlbumJewelProps {
  artworkUrl?: string;
  title: string;
  isLive?: boolean;
  isPlaying: boolean;
  variant?: 'diorama' | 'pendolo' | 'tilt';
  sizeClass?: string;
  onClick?: () => void;
}

/**
 * 3D 光学玻璃专辑宝石盒（Spatial UI + Magic UI BorderBeam + Motion Spring 物理倾角）
 * 桌面端响应鼠标 3D 空间偏转与光学高光扫过；移动端与播放态呈现悬浮呼吸感
 */
export function SpatialAlbumJewel({
  artworkUrl,
  title,
  isLive,
  isPlaying,
  variant = 'diorama',
  sizeClass = 'w-64 h-64 sm:w-72 sm:h-72 lg:w-80 lg:h-80',
  onClick,
}: SpatialAlbumJewelProps) {
  const palette = useLinseStore((s) => s.palette);
  const smartBeat = useLinseStore((s) => s.settings.smartBeat);
  const [hovered, setHovered] = useState(false);

  const normX = useMotionValue(0);
  const normY = useMotionValue(0);

  const rotateY = useSpring(useTransform(normX, [-0.5, 0.5], [-16, 16]), {
    stiffness: 220,
    damping: 22,
    mass: 0.7,
  });
  const rotateX = useSpring(useTransform(normY, [-0.5, 0.5], [16, -16]), {
    stiffness: 220,
    damping: 22,
    mass: 0.7,
  });
  const sheenX = useSpring(useTransform(normX, [-0.5, 0.5], ['10%', '90%']), {
    stiffness: 180,
    damping: 26,
  });
  const sheenY = useSpring(useTransform(normY, [-0.5, 0.5], ['10%', '90%']), {
    stiffness: 180,
    damping: 26,
  });

  // 静止或移动端播放时，赋予微妙的 3D 空间悬停漂浮视角
  useEffect(() => {
    if (hovered || !isPlaying) return;
    let raf = 0;
    const tick = () => {
      const t = performance.now() / 1000;
      const amp = variant === 'tilt' ? 0.24 : 0.14;
      normX.set(Math.sin(t * 0.65) * amp);
      normY.set(Math.cos(t * 0.48) * amp * 0.75);
      raf = window.requestAnimationFrame(tick);
    };
    raf = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(raf);
  }, [hovered, isPlaying, normX, normY, variant]);

  const handlePointerMove = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      const rect = e.currentTarget.getBoundingClientRect();
      normX.set((e.clientX - rect.left) / rect.width - 0.5);
      normY.set((e.clientY - rect.top) / rect.height - 0.5);
    },
    [normX, normY],
  );

  const handlePointerLeave = useCallback(() => {
    setHovered(false);
    normX.set(0);
    normY.set(0);
  }, [normX, normY]);

  const isVinyl = variant === 'pendolo';

  return (
    <div
      className={cn('spatial-stage relative select-none', sizeClass)}
      onPointerEnter={() => setHovered(true)}
      onPointerMove={handlePointerMove}
      onPointerLeave={handlePointerLeave}
      onClick={onClick}
    >
      {/* 底层 3D 专辑光晕投影 */}
      <div
        className="pointer-events-none absolute -inset-6 rounded-full opacity-55 blur-3xl transition-all duration-700"
        style={{
          background: `radial-gradient(circle, ${palette.primary}66 0%, ${palette.secondary}33 45%, transparent 72%)`,
          transform: isPlaying ? 'scale(1.06)' : 'scale(0.92)',
        }}
      />

      {/* Pendolo 时计模式外圈 3D 轨道刻度环 */}
      {isVinyl && (
        <motion.div
          aria-hidden="true"
          animate={{ rotate: isPlaying ? 360 : 0 }}
          transition={{ repeat: Infinity, duration: 28, ease: 'linear' }}
          className="pointer-events-none absolute -inset-7 rounded-full border border-dashed border-white/18"
          style={{
            boxShadow: `inset 0 0 32px ${palette.primary}26`,
          }}
        >
          <span
            className="absolute -top-1 left-1/2 h-2.5 w-2.5 -translate-x-1/2 rounded-full"
            style={{ backgroundColor: palette.primary, boxShadow: `0 0 12px ${palette.primary}` }}
          />
        </motion.div>
      )}

      {/* 3D 立体专辑折射主体 */}
      <motion.div
        style={{
          rotateX,
          rotateY,
          transformStyle: 'preserve-3d',
        }}
        animate={{
          scale: isPlaying ? (smartBeat ? [1, 1.018, 1] : 1) : 0.94,
        }}
        transition={
          isPlaying && smartBeat
            ? { duration: 1.8, repeat: Infinity, ease: 'easeInOut' }
            : { type: 'spring', stiffness: 260, damping: 24 }
        }
        className={cn(
          'relative h-full w-full overflow-hidden border border-white/18 bg-zinc-950/90 shadow-[0_32px_72px_rgba(0,0,0,0.68)] transition-all duration-500',
          isVinyl ? 'rounded-full' : 'rounded-[28px]',
        )}
      >
        <motion.div
          animate={isVinyl && isPlaying ? { rotate: 360 } : { rotate: 0 }}
          transition={
            isVinyl && isPlaying
              ? { repeat: Infinity, duration: 18, ease: 'linear' }
              : { duration: 0.6 }
          }
          className="h-full w-full"
        >
          <TrackArtwork
            src={artworkUrl}
            alt={title}
            isLive={isLive}
            className="h-full w-full"
          />
        </motion.div>

        {/* Pendolo 黑胶中心光学轴孔 */}
        {isVinyl && (
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
            <div className="h-14 w-14 rounded-full border border-white/25 bg-[#09090b]/85 shadow-inner backdrop-blur-md flex items-center justify-center">
              <div
                className="h-3.5 w-3.5 rounded-full"
                style={{ backgroundColor: palette.primary }}
              />
            </div>
          </div>
        )}

        {/* 动态玻璃折射高光（随 3D 视角移动） */}
        <motion.div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 opacity-45 mix-blend-overlay"
          style={{
            background: useTransform(
              [sheenX, sheenY],
              ([x, y]) =>
                `radial-gradient(circle at ${x} ${y}, rgba(255,255,255,0.68), transparent 58%)`,
            ),
          }}
        />

        {/* 光学玻璃内折射高光边缘 */}
        <div
          aria-hidden="true"
          className={cn(
            'pointer-events-none absolute inset-0 ring-1 ring-inset ring-white/20',
            isVinyl ? 'rounded-full' : 'rounded-[28px]',
          )}
        />

        {/* Magic UI BorderBeam 播放流光边（仅在播放中柔和亮起） */}
        {isPlaying && (
          <BorderBeam
            size={isVinyl ? 180 : 140}
            duration={7}
            borderWidth={1.5}
            colorFrom={palette.primary}
            colorTo={palette.tertiary}
          />
        )}
      </motion.div>
    </div>
  );
}
