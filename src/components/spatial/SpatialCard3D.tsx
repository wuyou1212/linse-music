import { useCallback, useState } from 'react';
import { motion, useMotionTemplate, useMotionValue, useSpring, useTransform } from 'motion/react';
import { useLinseStore } from '@/store/useLinseStore';
import { cn } from '@/lib/utils';

interface SpatialCard3DProps {
  children: React.ReactNode;
  className?: string;
  maxTilt?: number;
  depthGlow?: boolean;
  onClick?: () => void;
}

/**
 * 全局通用 3D 空间悬浮玻璃卡片：
 * 响应指针/触摸产生真实的 3D 俯仰透视倾角、动态镜面扫光与实体玻璃厚度投影
 */
export function SpatialCard3D({
  children,
  className,
  maxTilt = 9,
  depthGlow = true,
  onClick,
}: SpatialCard3DProps) {
  const spatialEnabled = useLinseStore((s) => s.settings.spatial3DEnabled);
  const [hovered, setHovered] = useState(false);

  const mouseX = useMotionValue(0.5);
  const mouseY = useMotionValue(0.5);

  const rotateY = useSpring(useTransform(mouseX, [0, 1], [-maxTilt, maxTilt]), {
    stiffness: 260,
    damping: 24,
    mass: 0.65,
  });
  const rotateX = useSpring(useTransform(mouseY, [0, 1], [maxTilt, -maxTilt]), {
    stiffness: 260,
    damping: 24,
    mass: 0.65,
  });

  const glareX = useTransform(mouseX, [0, 1], ['0%', '100%']);
  const glareY = useTransform(mouseY, [0, 1], ['0%', '100%']);
  const glareBg = useMotionTemplate`radial-gradient(280px circle at ${glareX} ${glareY}, rgba(255,255,255,0.16), transparent 65%)`;

  const handleMove = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (!spatialEnabled || e.pointerType === 'touch') return;
      const rect = e.currentTarget.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      mouseX.set((e.clientX - rect.left) / rect.width);
      mouseY.set((e.clientY - rect.top) / rect.height);
    },
    [mouseX, mouseY, spatialEnabled],
  );

  const handleLeave = useCallback(() => {
    setHovered(false);
    mouseX.set(0.5);
    mouseY.set(0.5);
  }, [mouseX, mouseY]);

  return (
    <div onClick={onClick}>
      <motion.div
        onPointerEnter={(e) => {
          if (e.pointerType !== 'touch') setHovered(true);
        }}
        onPointerMove={handleMove}
        onPointerLeave={handleLeave}
        style={
          spatialEnabled
            ? {
                transformPerspective: 1200,
                rotateX,
                rotateY,
              }
            : undefined
        }
        whileTap={onClick ? { scale: 0.985 } : undefined}
        className={cn(
          'glass-3d-card relative overflow-hidden rounded-[24px] transition-shadow duration-300',
          hovered && 'shadow-[0_26px_54px_-12px_rgba(0,0,0,0.78)]',
          className,
        )}
      >
        {depthGlow && spatialEnabled && (
          <motion.div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 z-10 transition-opacity duration-300"
            style={{
              background: glareBg,
              opacity: hovered ? 1 : 0,
            }}
          />
        )}
        <div className="relative z-20">{children}</div>
      </motion.div>
    </div>
  );
}
