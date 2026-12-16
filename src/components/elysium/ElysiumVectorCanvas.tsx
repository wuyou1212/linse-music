import { useEffect, useRef } from 'react';
import { audioEngine } from '@/services/audioEngine';
import type { ElysiumFilter, ElysiumMode } from '@/types/music';

interface ElysiumVectorCanvasProps {
  mode: ElysiumMode;
  filter: ElysiumFilter;
  isPlaying: boolean;
  smartBeat: boolean;
}

const FILTER_COLORS: Record<ElysiumFilter, { a: string; b: string; c: string }> = {
  ai_dark: { a: '#7bd8ff', b: '#f472b6', c: '#e2e8f0' },
  sea_mist: { a: '#38bdf8', b: '#f472b6', c: '#cbd5e1' },
  indigo_star: { a: '#a78bfa', b: '#60a5fa', c: '#e9d5ff' },
  monet: { a: '#67e8f9', b: '#c084fc', c: '#fde68a' },
  amber_dusk: { a: '#fbbf24', b: '#fb7185', c: '#fed7aa' },
};

interface Tile3D {
  x: number;
  y: number;
  z: number;
  w: number;
  h: number;
  rx: number;
  ry: number;
  rz: number;
  vrx: number;
  vry: number;
  vrz: number;
  vy: number;
  isDotMatrix: boolean;
}

interface Particle2D {
  x: number;
  y: number;
  size: number;
  vx: number;
  vy: number;
  kind: 'sparkle' | 'hex' | 'blossom' | 'diamond';
  rot: number;
  vrot: number;
  alpha: number;
}

function projectPoint(
  x: number,
  y: number,
  z: number,
  rx: number,
  ry: number,
  rz: number,
  cx: number,
  cy: number,
  fov: number,
): [number, number] {
  // 绕 X / Y / Z 轴进行真实 3D 矩阵旋转
  const cosX = Math.cos(rx);
  const sinX = Math.sin(rx);
  const y1 = y * cosX - z * sinX;
  const z1 = y * sinX + z * cosX;

  const cosY = Math.cos(ry);
  const sinY = Math.sin(ry);
  const x2 = x * cosY + z1 * sinY;
  const z2 = -x * sinY + z1 * cosY;

  const cosZ = Math.cos(rz);
  const sinZ = Math.sin(rz);
  const x3 = x2 * cosZ - y1 * sinZ;
  const y3 = x2 * sinZ + y1 * cosZ;

  const scale = fov / Math.max(80, fov + z2);
  return [cx + x3 * scale, cy + y3 * scale];
}

/**
 * 乐土实时 60fps 3D 矢量几何、透视翻滚网格方片与律动粒子画布：
 * - hud_kinetic（参考视频 1）：旋转同心轨道圆、对角准星网格、实时 3D 线框立方体/棱锥、中心发光连线星点、四角星与五瓣樱花矢量
 * - mirror_chaos（参考视频 2）：全屏漂浮翻滚的 3D 透视点阵/线框玻璃方片与星尘光迹
 * - chorus_bubble / pendolo / tilt：柔和 3D 空间光斑与轨道星环
 */
export function ElysiumVectorCanvas({
  mode,
  filter,
  isPlaying,
  smartBeat,
}: ElysiumVectorCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const propsRef = useRef({ mode, filter, isPlaying, smartBeat });
  propsRef.current = { mode, filter, isPlaying, smartBeat };

  useEffect(() => {
    // 默认流体波浪模式完全不需要 2D 矢量画布循环，直接休眠零耗电！
    if (mode === 'fluid_wave') return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const prefersReduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    let width = 0;
    let height = 0;
    let rafId = 0;
    let time = 0;
    let lastDrawAt = 0;

    const tiles: Tile3D[] = Array.from({ length: 18 }, (_, i) => ({
      x: (Math.random() - 0.5) * 1.1,
      y: (Math.random() - 0.5) * 1.1,
      z: (Math.random() - 0.5) * 280,
      w: 36 + (i % 4) * 18,
      h: 24 + (i % 3) * 14,
      rx: Math.random() * Math.PI * 2,
      ry: Math.random() * Math.PI * 2,
      rz: Math.random() * Math.PI * 2,
      vrx: (Math.random() - 0.5) * 0.014,
      vry: (Math.random() - 0.5) * 0.018,
      vrz: (Math.random() - 0.5) * 0.01,
      vy: -0.0005 - Math.random() * 0.0007,
      isDotMatrix: i % 2 === 0,
    }));

    const particles: Particle2D[] = Array.from({ length: 28 }, (_, i) => {
      const kinds: Particle2D['kind'][] = ['sparkle', 'hex', 'diamond', 'blossom'];
      return {
        x: Math.random(),
        y: Math.random(),
        size: 6 + Math.random() * 14,
        vx: (Math.random() - 0.5) * 0.00045,
        vy: -0.00025 - Math.random() * 0.0005,
        kind: kinds[i % kinds.length],
        rot: Math.random() * Math.PI * 2,
        vrot: (Math.random() - 0.5) * 0.012,
        alpha: 0.22 + Math.random() * 0.45,
      };
    });

    const resize = () => {
      // 限制矢量特效画布最高 1.25x DPR，极大降低手机 GPU 发热
      const dpr = Math.min(window.devicePixelRatio || 1, 1.25);
      const rect = canvas.getBoundingClientRect();
      width = Math.max(1, rect.width);
      height = Math.max(1, rect.height);
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(canvas);

    const drawWireCube = (
      cx: number,
      cy: number,
      radius: number,
      rx: number,
      ry: number,
      rz: number,
      stroke: string,
    ) => {
      const verts: Array<[number, number, number]> = [
        [-1, -1, -1],
        [1, -1, -1],
        [1, 1, -1],
        [-1, 1, -1],
        [-1, -1, 1],
        [1, -1, 1],
        [1, 1, 1],
        [-1, 1, 1],
      ];
      const edges: Array<[number, number]> = [
        [0, 1], [1, 2], [2, 3], [3, 0],
        [4, 5], [5, 6], [6, 7], [7, 4],
        [0, 4], [1, 5], [2, 6], [3, 7],
      ];
      const pts = verts.map(([x, y, z]) =>
        projectPoint(x * radius, y * radius, z * radius, rx, ry, rz, cx, cy, 480),
      );
      ctx.strokeStyle = stroke;
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (const [a, b] of edges) {
        ctx.moveTo(pts[a][0], pts[a][1]);
        ctx.lineTo(pts[b][0], pts[b][1]);
      }
      ctx.stroke();
    };

    const drawParticle = (p: Particle2D, colorA: string, colorB: string) => {
      const px = p.x * width;
      const py = p.y * height;
      ctx.save();
      ctx.translate(px, py);
      ctx.rotate(p.rot);
      ctx.globalAlpha = p.alpha;

      if (p.kind === 'sparkle') {
        ctx.fillStyle = '#ffffff';
        ctx.beginPath();
        const s = p.size * 0.7;
        ctx.moveTo(0, -s);
        ctx.quadraticCurveTo(0, 0, s, 0);
        ctx.quadraticCurveTo(0, 0, 0, s);
        ctx.quadraticCurveTo(0, 0, -s, 0);
        ctx.quadraticCurveTo(0, 0, 0, -s);
        ctx.fill();
      } else if (p.kind === 'hex') {
        ctx.strokeStyle = colorA;
        ctx.lineWidth = 1;
        ctx.beginPath();
        for (let i = 0; i < 6; i += 1) {
          const ang = (Math.PI / 3) * i;
          const x = Math.cos(ang) * p.size * 0.65;
          const y = Math.sin(ang) * p.size * 0.65;
          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.closePath();
        ctx.stroke();
      } else if (p.kind === 'diamond') {
        ctx.strokeStyle = 'rgba(255,255,255,0.55)';
        ctx.lineWidth = 1;
        const s = p.size * 0.55;
        ctx.strokeRect(-s / 2, -s / 2, s, s);
      } else {
        // 霓虹描边五瓣矢量花（去掉高耗电 shadowBlur，保持轻盈流畅）
        ctx.strokeStyle = colorB;
        ctx.lineWidth = 1.25;
        for (let i = 0; i < 5; i += 1) {
          ctx.rotate((Math.PI * 2) / 5);
          ctx.beginPath();
          ctx.ellipse(0, -p.size * 0.45, p.size * 0.22, p.size * 0.42, 0, 0, Math.PI * 2);
          ctx.stroke();
        }
      }
      ctx.restore();
    };

    const render = (now: number) => {
      if (document.hidden) {
        rafId = window.requestAnimationFrame(render);
        return;
      }
      const { mode: curMode, filter: curFilter, isPlaying: playing, smartBeat: beat } = propsRef.current;
      const minGap = playing ? 36 : 120;
      if (now - lastDrawAt < minGap) {
        if (!prefersReduced) rafId = window.requestAnimationFrame(render);
        return;
      }
      lastDrawAt = now;
      const colors = FILTER_COLORS[curFilter];
      const energy = beat ? audioEngine.sampleBeatEnergy(playing) : 0;
      time += prefersReduced ? 0 : playing ? 0.022 + energy * 0.024 : 0.008;

      ctx.clearRect(0, 0, width, height);
      const cx = width * 0.5;
      const cy = height * 0.5;
      const minDim = Math.min(width, height);

      if (curMode === 'fluid_wave') {
        // 7q lovefate 同款流体极简模式：保持画面绝对纯净，把全部视觉焦点还给 WebGL 流体烟纹与冰蓝波浪歌词
        ctx.clearRect(0, 0, width, height);
        if (!prefersReduced) rafId = window.requestAnimationFrame(render);
        return;
      }

      if (curMode === 'hud_kinetic') {
        // 1. 全屏细线几何网格与对角视线
        ctx.save();
        ctx.strokeStyle = 'rgba(255,255,255,0.08)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(0, cy);
        ctx.lineTo(width, cy);
        ctx.moveTo(cx, 0);
        ctx.lineTo(cx, height);
        ctx.moveTo(cx - minDim * 0.65, cy - minDim * 0.65);
        ctx.lineTo(cx + minDim * 0.65, cy + minDim * 0.65);
        ctx.stroke();

        // 2. 旋转同心几何轨道圆
        const r1 = minDim * (0.24 + energy * 0.045);
        const r2 = minDim * (0.37 + energy * 0.03);
        ctx.strokeStyle = 'rgba(255,255,255,0.18)';
        ctx.beginPath();
        ctx.arc(cx, cy, r1, 0, Math.PI * 2);
        ctx.stroke();

        ctx.setLineDash([4, 8]);
        ctx.strokeStyle = `${colors.a}55`;
        ctx.beginPath();
        ctx.arc(cx, cy, r2, time * 0.4, time * 0.4 + Math.PI * 1.65);
        ctx.stroke();
        ctx.setLineDash([]);

        // 3. 中心半透明圆盘 + 霓虹粉/青拴系星点（视频 1 00:55 同款）
        const grad = ctx.createRadialGradient(cx, cy, 4, cx, cy, r1 * 0.9);
        grad.addColorStop(0, `${colors.b}26`);
        grad.addColorStop(0.6, `${colors.a}12`);
        grad.addColorStop(1, 'transparent');
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.arc(cx, cy, r1 * 0.9, 0, Math.PI * 2);
        ctx.fill();

        const nodeCount = 6;
        const nodes: Array<[number, number]> = [];
        for (let i = 0; i < nodeCount; i += 1) {
          const ang = time * 0.55 + (i * Math.PI * 2) / nodeCount;
          const dist = r1 * (0.72 + 0.35 * Math.sin(time * 1.4 + i));
          nodes.push([cx + Math.cos(ang) * dist, cy + Math.sin(ang) * dist]);
        }
        ctx.strokeStyle = `${colors.b}66`;
        ctx.lineWidth = 1;
        ctx.beginPath();
        for (let i = 0; i < nodes.length; i += 1) {
          const [nx, ny] = nodes[i];
          const [mx, my] = nodes[(i + 1) % nodes.length];
          ctx.moveTo(cx, cy);
          ctx.lineTo(nx, ny);
          ctx.lineTo(mx, my);
        }
        ctx.stroke();
        for (const [nx, ny] of nodes) {
          // 轻量双层光晕替代高耗电 shadowBlur
          ctx.fillStyle = `${colors.b}38`;
          ctx.beginPath();
          ctx.arc(nx, ny, 7.5 + energy * 3, 0, Math.PI * 2);
          ctx.fill();
          ctx.fillStyle = colors.b;
          ctx.beginPath();
          ctx.arc(nx, ny, 3.2 + energy * 2, 0, Math.PI * 2);
          ctx.fill();
        }

        // 4. 双悬浮旋转 3D 线框立方体（视频 1 01:18 同款）
        drawWireCube(
          cx - minDim * 0.28,
          cy - minDim * 0.16,
          minDim * 0.085,
          time * 0.65,
          time * 0.9,
          time * 0.35,
          'rgba(255,255,255,0.28)',
        );
        drawWireCube(
          cx + minDim * 0.3,
          cy + minDim * 0.14,
          minDim * 0.072,
          -time * 0.55,
          time * 0.75,
          time * 0.45,
          `${colors.a}70`,
        );
        ctx.restore();

        // 5. 飘浮星芒、六边形、五瓣霓虹花粒子
        for (const p of particles) {
          if (!prefersReduced) {
            p.x = (p.x + p.vx + 1) % 1;
            p.y = (p.y + p.vy + 1) % 1;
            p.rot += p.vrot;
          }
          drawParticle(p, colors.a, colors.b);
        }
      } else if (curMode === 'mirror_chaos') {
        // 视频 2《短发女孩》镜台·混乱同款：3D 透视翻滚点阵与线框方片
        ctx.save();
        for (const t of tiles) {
          if (!prefersReduced) {
            t.rx += t.vrx * (1 + energy);
            t.ry += t.vry * (1 + energy);
            t.rz += t.vrz;
            t.y += t.vy;
            if (t.y < -0.65) t.y = 0.65;
          }
          const tcx = cx + t.x * width * 0.85;
          const tcy = cy + t.y * height * 0.85;
          const hw = t.w * 0.5;
          const hh = t.h * 0.5;
          const corners = [
            projectPoint(-hw, -hh, 0, t.rx, t.ry, t.rz, tcx, tcy, 520),
            projectPoint(hw, -hh, 0, t.rx, t.ry, t.rz, tcx, tcy, 520),
            projectPoint(hw, hh, 0, t.rx, t.ry, t.rz, tcx, tcy, 520),
            projectPoint(-hw, hh, 0, t.rx, t.ry, t.rz, tcx, tcy, 520),
          ];

          ctx.strokeStyle = t.isDotMatrix ? `${colors.a}66` : 'rgba(255,255,255,0.24)';
          ctx.fillStyle = t.isDotMatrix ? `${colors.a}12` : 'rgba(255,255,255,0.04)';
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.moveTo(corners[0][0], corners[0][1]);
          ctx.lineTo(corners[1][0], corners[1][1]);
          ctx.lineTo(corners[2][0], corners[2][1]);
          ctx.lineTo(corners[3][0], corners[3][1]);
          ctx.closePath();
          ctx.fill();
          ctx.stroke();

          // 点阵网格方片内部 3x2 透视微点
          if (t.isDotMatrix) {
            ctx.fillStyle = `${colors.c}88`;
            for (let gx = -1; gx <= 1; gx += 1) {
              for (let gy = -0.5; gy <= 0.5; gy += 1) {
                const [dx, dy] = projectPoint(
                  gx * hw * 0.52,
                  gy * hh * 0.58,
                  0,
                  t.rx,
                  t.ry,
                  t.rz,
                  tcx,
                  tcy,
                  520,
                );
                ctx.fillRect(dx - 1, dy - 1, 2, 2);
              }
            }
          }
        }
        ctx.restore();
      } else {
        // 群唱 / 时计 / 倾角模式下的柔和 3D 空间浮尘与细光环
        ctx.save();
        for (const p of particles.slice(0, 14)) {
          if (!prefersReduced) {
            p.x = (p.x + p.vx * 0.6 + 1) % 1;
            p.y = (p.y + p.vy * 0.7 + 1) % 1;
          }
          ctx.fillStyle = colors.a;
          ctx.globalAlpha = p.alpha * 0.4;
          ctx.beginPath();
          ctx.arc(p.x * width, p.y * height, p.size * 0.25, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.restore();
      }

      if (!prefersReduced) {
        rafId = window.requestAnimationFrame(render);
      }
    };

    rafId = window.requestAnimationFrame(render);
    return () => {
      window.cancelAnimationFrame(rafId);
      ro.disconnect();
    };
  }, [mode]);

  if (mode === 'fluid_wave') return null;

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 z-10 h-full w-full"
    />
  );
}
