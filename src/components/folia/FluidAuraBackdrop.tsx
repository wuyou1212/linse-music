import { useEffect, useRef } from 'react';
import { Particles } from '@/components/ui/particles';
import { audioEngine } from '@/services/audioEngine';
import { getAppThemeById } from '@/services/themePresets';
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

function mixRgb(
  a: [number, number, number],
  b: [number, number, number],
  weightB: number,
): [number, number, number] {
  return [
    Math.round(lerp(a[0], b[0], weightB)),
    Math.round(lerp(a[1], b[1], weightB)),
    Math.round(lerp(a[2], b[2], weightB)),
  ];
}

/**
 * Linse 动态流光氛围背景（全面适配 4 套高定浅色水彩画廊 + 4 套深邃暗夜流光主题）：
 * - 浅色模式：采用柔和莫奈水彩晕染 + 温润瓷白雾纱，绝无生硬黑角
 * - 深色模式：保留每套暗夜主题专属宝石底色（蔚蓝/绿绒/琥珀/曜石）并与播放专辑色调自然融合
 * - 全屏舞台打开或页面不可见时自动停绘释放 GPU，杜绝发热耗电
 */
export function FluidAuraBackdrop() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const palette = useLinseStore((s) => s.palette);
  const currentTrack = useLinseStore((s) => s.currentTrack);
  const isPlaying = useLinseStore((s) => s.isPlaying);
  const smartBeat = useLinseStore((s) => s.settings.smartBeat);
  const appThemeId = useLinseStore((s) => s.settings.appTheme);
  const stageOpen = useLinseStore((s) => s.stageOpen);
  const inElysium = useLinseStore((s) => s.activeTab === 'elysium');

  const activeTheme = getAppThemeById(appThemeId);
  const isLight = activeTheme.mode === 'light';

  const computeTargetColors = (): [number[], number[], number[]] => {
    const t0 = hexToRgb(activeTheme.auraColors[0]);
    const t1 = hexToRgb(activeTheme.auraColors[1]);
    const t2 = hexToRgb(activeTheme.auraColors[2]);
    if (!currentTrack) return [t0, t1, t2];

    const p0 = hexToRgb(palette.primary);
    const p1 = hexToRgb(palette.secondary);
    const p2 = hexToRgb(palette.tertiary);
    // 浅色主题以主题专属淡雅水彩为主（26% 融合专辑色）；深色主题 55% 融合专辑色，既随歌变色又坚守主题调性
    const blend = isLight ? 0.26 : 0.55;
    return [mixRgb(t0, p0, blend), mixRgb(t1, p1, blend), mixRgb(t2, p2, blend)];
  };

  const targetColorsRef = useRef<[number[], number[], number[]]>(computeTargetColors());
  const liveColorsRef = useRef<[number[], number[], number[]]>(computeTargetColors());
  const themeRef = useRef(activeTheme);
  const playingRef = useRef(isPlaying);
  const beatRef = useRef(smartBeat);
  const stageOpenRef = useRef(stageOpen);

  useEffect(() => {
    themeRef.current = activeTheme;
    targetColorsRef.current = computeTargetColors();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [palette, activeTheme.id, currentTrack?.id]);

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
        if (now - lastDrawAt >= 62) {
          lastDrawAt = now;
          const theme = themeRef.current;
          const lightMode = theme.mode === 'light';
          const target = targetColorsRef.current;
          const live = liveColorsRef.current;
          for (let i = 0; i < 3; i += 1) {
            live[i][0] = lerp(live[i][0], target[i][0], 0.1);
            live[i][1] = lerp(live[i][1], target[i][1], 0.1);
            live[i][2] = lerp(live[i][2], target[i][2], 0.1);
          }

          const rawEnergy = beatRef.current ? audioEngine.sampleBeatEnergy(playingRef.current) : 0;
          smoothEnergy = lerp(smoothEnergy, rawEnergy, 0.18);
          const speed = playingRef.current ? 0.02 + smoothEnergy * 0.026 : 0.007;
          phase += prefersReduced ? 0 : speed;

          const w = canvas.width;
          const h = canvas.height;

          ctx.globalCompositeOperation = 'source-over';
          ctx.fillStyle = theme.bgHex;
          ctx.fillRect(0, 0, w, h);

          const blobs = [
            {
              x: w * (0.26 + 0.24 * Math.sin(phase * 0.9)),
              y: h * (0.22 + 0.2 * Math.cos(phase * 0.72)),
              r: w * (0.68 + smoothEnergy * 0.14),
              rgb: live[0],
              alpha: lightMode ? 0.44 + smoothEnergy * 0.08 : 0.44 + smoothEnergy * 0.14,
            },
            {
              x: w * (0.76 + 0.18 * Math.cos(phase * 0.82 + 1.2)),
              y: h * (0.34 + 0.22 * Math.sin(phase * 0.65 + 0.8)),
              r: w * (0.64 + smoothEnergy * 0.12),
              rgb: live[1],
              alpha: lightMode ? 0.36 + smoothEnergy * 0.07 : 0.36 + smoothEnergy * 0.12,
            },
            {
              x: w * (0.48 + 0.24 * Math.sin(phase * 0.58 + 2.4)),
              y: h * (0.8 + 0.15 * Math.cos(phase * 0.92 + 1.8)),
              r: w * (0.62 + smoothEnergy * 0.12),
              rgb: live[2],
              alpha: lightMode ? 0.34 + smoothEnergy * 0.07 : 0.3 + smoothEnergy * 0.1,
            },
          ];

          ctx.globalCompositeOperation = lightMode ? 'source-over' : 'screen';
          for (const blob of blobs) {
            const grad = ctx.createRadialGradient(blob.x, blob.y, 0, blob.x, blob.y, blob.r);
            const [r, g, b] = blob.rgb.map((v) => Math.round(v));
            grad.addColorStop(0, `rgba(${r}, ${g}, ${b}, ${blob.alpha.toFixed(3)})`);
            grad.addColorStop(0.56, `rgba(${r}, ${g}, ${b}, ${(blob.alpha * 0.4).toFixed(3)})`);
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

  const bgRgb = hexToRgb(activeTheme.bgHex);
  const vignetteCss = isLight
    ? `radial-gradient(ellipse at top, rgba(255,255,255,0.22) 0%, rgba(${bgRgb[0]},${bgRgb[1]},${bgRgb[2]},0.42) 68%, rgba(${bgRgb[0]},${bgRgb[1]},${bgRgb[2]},0.72) 100%)`
    : `radial-gradient(ellipse at top, rgba(${bgRgb[0]},${bgRgb[1]},${bgRgb[2]},0.1) 0%, rgba(${bgRgb[0]},${bgRgb[1]},${bgRgb[2]},0.62) 72%, rgba(${bgRgb[0]},${bgRgb[1]},${bgRgb[2]},0.88) 100%)`;

  return (
    <div
      className="pointer-events-none fixed inset-0 z-0 overflow-hidden transition-colors duration-500"
      style={{ backgroundColor: activeTheme.bgHex }}
      aria-hidden="true"
    >
      <canvas
        ref={canvasRef}
        className="absolute inset-0 h-full w-full scale-110 transition-opacity duration-700"
        style={{ opacity: inElysium ? 0.92 : isLight ? 0.88 : 0.8 }}
      />

      {/* 轻量星尘/微光浮尘层（随当前主题主色同步切换） */}
      <Particles
        className={isLight ? 'absolute inset-0 opacity-30' : 'absolute inset-0 opacity-40'}
        quantity={16}
        ease={75}
        staticity={50}
        size={0.55}
        color={isLight ? activeTheme.accentHex : palette.primary}
        vy={-0.06}
      />

      {/* 主题协调光影柔边：浅色为温润晨雾柔纱，深色为宝石暗角压边 */}
      <div className="absolute inset-0" style={{ background: vignetteCss }} />
    </div>
  );
}
