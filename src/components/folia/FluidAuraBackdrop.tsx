import { useEffect, useRef } from 'react';
import { Particles } from '@/components/ui/particles';
import { audioEngine } from '@/services/audioEngine';
import { useLinseStore } from '@/store/useLinseStore';

function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.replace('#', '');
  const num = parseInt(clean.length === 3 ? clean.replace(/(.)/g, '$1$1') : clean, 16);
  if (!Number.isFinite(num)) return [34, 211, 238];
  return [(num >> 16) & 255, (num >> 8) & 255, num & 255];
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

/**
 * Folia Web 灵魂背景：全视口实时流动的专辑动态流光网格 + Magic UI 悬浮微粒层
 * 严格遵循 fixing-motion-performance：页面隐藏或系统开启减少动效时自动暂停循环
 */
export function FluidAuraBackdrop() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const palette = useLinseStore((s) => s.palette);
  const isPlaying = useLinseStore((s) => s.isPlaying);
  const smartBeat = useLinseStore((s) => s.settings.smartBeat);
  const stageOpen = useLinseStore((s) => s.stageOpen);
  const inElysium = useLinseStore((s) => s.activeTab === 'elysium');

  const targetColorsRef = useRef<[number[], number[], number[]]>([
    hexToRgb(palette.primary),
    hexToRgb(palette.secondary),
    hexToRgb(palette.tertiary),
  ]);
  const liveColorsRef = useRef<[number[], number[], number[]]>([
    hexToRgb(palette.primary),
    hexToRgb(palette.secondary),
    hexToRgb(palette.tertiary),
  ]);
  const playingRef = useRef(isPlaying);
  const beatRef = useRef(smartBeat);
  const stageOpenRef = useRef(stageOpen);

  useEffect(() => {
    targetColorsRef.current = [
      hexToRgb(palette.primary),
      hexToRgb(palette.secondary),
      hexToRgb(palette.tertiary),
    ];
  }, [palette]);

  useEffect(() => {
    playingRef.current = isPlaying;
    beatRef.current = smartBeat;
    stageOpenRef.current = stageOpen;
  }, [isPlaying, smartBeat, stageOpen]);

  useEffect(() => {
    // 全屏演出舞台覆盖视口时彻底停掉底层背景循环，避免双份全屏 GPU 耗电与手机发热
    if (stageOpen) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const prefersReduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    let rafId = 0;
    let phase = 0;
    let smoothEnergy = 0;
    let lastDrawAt = 0;

    canvas.width = 96;
    canvas.height = 96;

    const drawFrame = (now: number) => {
      if (!document.hidden && !stageOpenRef.current) {
        // 缓动流光背景稳定限制在 ~16fps，极其丝滑且几乎零 GPU 负载
        if (now - lastDrawAt >= 62) {
          lastDrawAt = now;
          const target = targetColorsRef.current;
          const live = liveColorsRef.current;
          for (let i = 0; i < 3; i += 1) {
            live[i][0] = lerp(live[i][0], target[i][0], 0.08);
            live[i][1] = lerp(live[i][1], target[i][1], 0.08);
            live[i][2] = lerp(live[i][2], target[i][2], 0.08);
          }

          const rawEnergy = beatRef.current ? audioEngine.sampleBeatEnergy(playingRef.current) : 0;
          smoothEnergy = lerp(smoothEnergy, rawEnergy, 0.18);
          const speed = playingRef.current ? 0.022 + smoothEnergy * 0.03 : 0.008;
          phase += prefersReduced ? 0 : speed;

          const w = canvas.width;
          const h = canvas.height;

          ctx.fillStyle = '#09090b';
          ctx.fillRect(0, 0, w, h);

          const blobs = [
            {
              x: w * (0.28 + 0.24 * Math.sin(phase * 0.9)),
              y: h * (0.26 + 0.22 * Math.cos(phase * 0.72)),
              r: w * (0.66 + smoothEnergy * 0.14),
              rgb: live[0],
              alpha: 0.44 + smoothEnergy * 0.14,
            },
            {
              x: w * (0.74 + 0.2 * Math.cos(phase * 0.82 + 1.2)),
              y: h * (0.36 + 0.24 * Math.sin(phase * 0.65 + 0.8)),
              r: w * (0.62 + smoothEnergy * 0.12),
              rgb: live[1],
              alpha: 0.36 + smoothEnergy * 0.12,
            },
            {
              x: w * (0.48 + 0.26 * Math.sin(phase * 0.58 + 2.4)),
              y: h * (0.78 + 0.16 * Math.cos(phase * 0.92 + 1.8)),
              r: w * (0.6 + smoothEnergy * 0.12),
              rgb: live[2],
              alpha: 0.3 + smoothEnergy * 0.1,
            },
          ];

          ctx.globalCompositeOperation = 'screen';
          for (const blob of blobs) {
            const grad = ctx.createRadialGradient(blob.x, blob.y, 0, blob.x, blob.y, blob.r);
            const [r, g, b] = blob.rgb.map((v) => Math.round(v));
            grad.addColorStop(0, `rgba(${r}, ${g}, ${b}, ${blob.alpha.toFixed(3)})`);
            grad.addColorStop(0.55, `rgba(${r}, ${g}, ${b}, ${(blob.alpha * 0.38).toFixed(3)})`);
            grad.addColorStop(1, `rgba(${r}, ${g}, ${b}, 0)`);
            ctx.fillStyle = grad;
            ctx.fillRect(0, 0, w, h);
          }
          ctx.globalCompositeOperation = 'source-over';
        }
      }

      if (!prefersReduced) {
        rafId = window.requestAnimationFrame(drawFrame);
      }
    };

    rafId = window.requestAnimationFrame(drawFrame);
    return () => {
      window.cancelAnimationFrame(rafId);
    };
  }, [stageOpen]);

  // 全屏舞台展开时完全卸载底层流光与微粒画布，彻底释放 GPU
  if (stageOpen) return null;

  return (
    <div
      className="pointer-events-none fixed inset-0 z-0 overflow-hidden bg-[#09090b]"
      aria-hidden="true"
    >
      {/* 极低分辨率硬件双线性插值流体光晕（移除高耗电 blur-[90px] 与 blur-[36px] 滤镜层） */}
      <canvas
        ref={canvasRef}
        className="absolute inset-0 h-full w-full scale-110 transition-opacity duration-700"
        style={{ opacity: inElysium ? 0.9 : 0.78 }}
      />

      {/* 轻量星尘微粒光场（仅保留适度数量，避免移动 GPU 过热） */}
      <Particles
        className="absolute inset-0 opacity-40"
        quantity={16}
        ease={75}
        staticity={50}
        size={0.55}
        color={palette.primary}
        vy={-0.06}
      />

      {/* 暗角电影压边，保障高对比可读 */}
      <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_top,rgba(9,9,11,0.12)_0%,rgba(9,9,11,0.68)_72%,rgba(9,9,11,0.92)_100%)]" />
    </div>
  );
}
