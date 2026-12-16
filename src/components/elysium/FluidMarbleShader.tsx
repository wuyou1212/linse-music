import { useEffect, useRef } from 'react';
import { audioEngine } from '@/services/audioEngine';
import type { ElysiumBlurStyle, ElysiumFilter, PaletteColors } from '@/types/music';

interface FluidMarbleShaderProps {
  palette: PaletteColors;
  filter: ElysiumFilter;
  blurStyle: ElysiumBlurStyle;
  intensity: number; // 15..100
  isPlaying: boolean;
  smartBeat: boolean;
}

const VERT_SRC = `
attribute vec2 aPos;
varying vec2 vUv;
void main() {
  vUv = aPos * 0.5 + 0.5;
  gl_Position = vec4(aPos, 0.0, 1.0);
}
`;

/**
 * 实时域扭曲（Domain-Warped FBM）大理石丝绸流体波浪着色器
 * 关键修复：
 * 1. 显式启用 highp float（在支持的移动端 GPU 上避免 16 位半精度精度塌陷）
 * 2. 使用纯低值域多项式 hash（取代 sin * 43758.5453），即使在强制 mediump/fp16 的安卓 Mali/Adreno GPU 上也能 100% 稳定渲染丝绸流体波浪，不再塌成纯灰底！
 */
const FRAG_SRC = `
#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif

varying vec2 vUv;

uniform float uTime;
uniform vec2 uRes;
uniform vec3 uColA;
uniform vec3 uColB;
uniform vec3 uColC;
uniform float uSoftness;
uniform float uIntensity;
uniform float uBeat;

// fp16 安全无溢出二维哈希（数值全程保持在 [0, 100] 内，彻底根治安卓手机流体变死灰问题）
float hash(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

float noise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(hash(i + vec2(0.0, 0.0)), hash(i + vec2(1.0, 0.0)), u.x),
    mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x),
    u.y
  );
}

float fbm(vec2 p) {
  float v = 0.0;
  float a = 0.5;
  mat2 rot = mat2(0.8, 0.6, -0.6, 0.8);
  for (int i = 0; i < 3; i++) {
    v += a * noise(p);
    p = rot * p * 2.02 + vec2(1.7, 9.2);
    a *= 0.5;
  }
  return v;
}

void main() {
  vec2 uv = vUv;
  float aspect = uRes.x / max(1.0, uRes.y);
  vec2 p = (uv - 0.5) * vec2(aspect, 1.0) * mix(2.25, 1.32, uSoftness);

  float t = uTime * 0.15;
  vec2 q = vec2(
    fbm(p + vec2(t * 0.72, -t * 0.52)),
    fbm(p + vec2(5.2 - t * 0.44, 1.3 + t * 0.62))
  );
  vec2 r = vec2(
    fbm(p + 2.35 * q + vec2(1.7, 9.2) + 0.18 * t),
    fbm(p + 2.35 * q + vec2(8.3, 2.8) - 0.15 * t)
  );
  float f = fbm(p + 2.15 * r);

  // 丝绸折痕流体波浪高光（流体模式立现起伏波纹，轻柔模式平滑雾化）
  float wave = abs(sin((f * 4.4 + length(q) * 2.5) * 1.42));
  float ribbon = smoothstep(0.28, 0.88, wave);
  ribbon = mix(ribbon, f, uSoftness * 0.85);

  vec3 baseDark = vec3(0.055, 0.075, 0.115);
  vec3 col = mix(baseDark, uColA * 0.96, smoothstep(0.06, 0.82, f));
  col = mix(col, uColB * 1.0, smoothstep(0.20, 0.86, length(q) * 0.92) * 0.76);
  col = mix(col, uColC * 1.02, smoothstep(0.34, 0.90, r.x) * 0.68);

  // 叠加通透流体波浪丝绸高光（与桌面演示同款流光质感）
  vec3 silkGlow = mix(vec3(0.84, 0.92, 0.98), uColA + vec3(0.35), 0.45);
  col += silkGlow * (1.0 - ribbon) * mix(0.26, 0.07, uSoftness) * (1.0 + uBeat * 0.55);

  float vig = 1.0 - smoothstep(0.26, 1.34, length((uv - 0.5) * vec2(1.08, 1.02)));
  col *= mix(0.74, 1.26, vig) * (0.62 + uIntensity * 0.72);

  gl_FragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
}
`;

function hexToVec3(hex: string): [number, number, number] {
  const clean = hex.replace('#', '');
  const n = parseInt(clean.length === 3 ? clean.replace(/(.)/g, '$1$1') : clean, 16);
  if (!Number.isFinite(n)) return [0.16, 0.76, 0.88];
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

function ensureVividHex(hex: string, fallback: string): string {
  const [r, g, b] = hexToVec3(hex);
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  // 若封面提色偏灰暗或低饱和，自动回退到饱满的青绿/鎏金/海蓝流体波浪配色
  if (max < 0.28 || max - min < 0.15) {
    return fallback;
  }
  return hex;
}

function resolveFilterPalette(filter: ElysiumFilter, albumPalette: PaletteColors): [string, string, string] {
  switch (filter) {
    case 'sea_mist':
      return ['#1890c8', '#14b8a6', '#e0a938'];
    case 'indigo_star':
      return ['#4f46e5', '#9333ea', '#38bdf8'];
    case 'monet':
      return ['#06b6d4', '#a855f7', '#eab308'];
    case 'amber_dusk':
      return ['#d97706', '#e11d48', '#2563eb'];
    case 'ai_dark':
    default:
      return [
        ensureVividHex(albumPalette.primary, '#22d3ee'),
        ensureVividHex(albumPalette.tertiary, '#d9a441'),
        ensureVividHex(albumPalette.secondary, '#2dd4bf'),
      ];
  }
}

/** 2D 降级流体波浪渲染器（仅当极端机型无 WebGL 或着色器编译失败时启用） */
function startFallback2DFluid(
  canvas: HTMLCanvasElement,
  stateRef: React.MutableRefObject<{
    palette: PaletteColors;
    filter: ElysiumFilter;
    blurStyle: ElysiumBlurStyle;
    intensity: number;
    isPlaying: boolean;
    smartBeat: boolean;
  }>,
  prefersReduced: boolean,
): () => void {
  const ctx2d = canvas.getContext('2d');
  if (!ctx2d) return () => {};
  canvas.width = 160;
  canvas.height = 160;
  let rafId = 0;
  let t = 0;
  let lastDraw = 0;

  const draw2d = (now: number) => {
    if (!document.hidden && now - lastDraw >= 45) {
      lastDraw = now;
      const st = stateRef.current;
      t += prefersReduced ? 0 : st.isPlaying ? 0.025 : 0.009;
      const [c1, c2, c3] = resolveFilterPalette(st.filter, st.palette);
      ctx2d.fillStyle = '#0b1019';
      ctx2d.fillRect(0, 0, 160, 160);

      const blobs = [
        { x: 80 + Math.sin(t * 0.9) * 44, y: 58 + Math.cos(t * 0.7) * 36, r: 95, c: c1 },
        { x: 96 + Math.cos(t * 0.8 + 1.4) * 40, y: 108 + Math.sin(t * 0.65) * 32, r: 92, c: c2 },
        { x: 54 + Math.sin(t * 0.6 + 2.5) * 38, y: 92 + Math.cos(t * 0.85) * 36, r: 88, c: c3 },
      ];
      ctx2d.globalCompositeOperation = 'screen';
      for (const b of blobs) {
        const g = ctx2d.createRadialGradient(b.x, b.y, 4, b.x, b.y, b.r);
        g.addColorStop(0, `${b.c}cc`);
        g.addColorStop(0.55, `${b.c}55`);
        g.addColorStop(1, `${b.c}00`);
        ctx2d.fillStyle = g;
        ctx2d.fillRect(0, 0, 160, 160);
      }
      ctx2d.globalCompositeOperation = 'source-over';
    }
    if (!prefersReduced) rafId = window.requestAnimationFrame(draw2d);
  };
  rafId = window.requestAnimationFrame(draw2d);
  return () => window.cancelAnimationFrame(rafId);
}

export function FluidMarbleShader({
  palette,
  filter,
  blurStyle,
  intensity,
  isPlaying,
  smartBeat,
}: FluidMarbleShaderProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const stateRef = useRef({ palette, filter, blurStyle, intensity, isPlaying, smartBeat });
  stateRef.current = { palette, filter, blurStyle, intensity, isPlaying, smartBeat };

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const gl =
      canvas.getContext('webgl', { alpha: false, antialias: false, powerPreference: 'low-power' }) ||
      (canvas.getContext('experimental-webgl') as WebGLRenderingContext | null);

    const prefersReduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

    if (!gl) {
      return startFallback2DFluid(canvas, stateRef, prefersReduced);
    }

    const compile = (type: number, src: string) => {
      const sh = gl.createShader(type);
      if (!sh) return null;
      gl.shaderSource(sh, src);
      gl.compileShader(sh);
      if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
        gl.deleteShader(sh);
        return null;
      }
      return sh;
    };

    const vs = compile(gl.VERTEX_SHADER, VERT_SRC);
    const fs = compile(gl.FRAGMENT_SHADER, FRAG_SRC);
    const prog = gl.createProgram();
    if (!vs || !fs || !prog) {
      return startFallback2DFluid(canvas, stateRef, prefersReduced);
    }
    gl.attachShader(prog, vs);
    gl.attachShader(prog, fs);
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
      gl.deleteProgram(prog);
      return startFallback2DFluid(canvas, stateRef, prefersReduced);
    }
    gl.useProgram(prog);

    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(
      gl.ARRAY_BUFFER,
      new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]),
      gl.STATIC_DRAW,
    );
    const locPos = gl.getAttribLocation(prog, 'aPos');
    gl.enableVertexAttribArray(locPos);
    gl.vertexAttribPointer(locPos, 2, gl.FLOAT, false, 0, 0);

    const uTime = gl.getUniformLocation(prog, 'uTime');
    const uRes = gl.getUniformLocation(prog, 'uRes');
    const uColA = gl.getUniformLocation(prog, 'uColA');
    const uColB = gl.getUniformLocation(prog, 'uColB');
    const uColC = gl.getUniformLocation(prog, 'uColC');
    const uSoftness = gl.getUniformLocation(prog, 'uSoftness');
    const uIntensity = gl.getUniformLocation(prog, 'uIntensity');
    const uBeat = gl.getUniformLocation(prog, 'uBeat');

    const resize = () => {
      // 离屏短边 <= 240px，GPU 硬件双线性平滑放大，丝滑波浪同时彻底杜绝手机发热
      const rect = canvas.getBoundingClientRect();
      const maxShort = 240;
      const shortSide = Math.max(1, Math.min(rect.width, rect.height));
      const scale = Math.min(0.45, maxShort / shortSide);
      canvas.width = Math.max(96, Math.round(rect.width * scale));
      canvas.height = Math.max(96, Math.round(rect.height * scale));
      gl.viewport(0, 0, canvas.width, canvas.height);
    };
    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(canvas);

    const initHex = resolveFilterPalette(stateRef.current.filter, stateRef.current.palette);
    const liveA = hexToVec3(initHex[0]);
    const liveB = hexToVec3(initHex[1]);
    const liveC = hexToVec3(initHex[2]);
    let liveSoft = stateRef.current.blurStyle === 'soft' ? 1.0 : 0.0;
    let liveBeat = 0;
    let time = 3.2; // 初始即进入饱满波浪形态，不从黑屏缓入
    let lastDrawAt = 0;
    let rafId = 0;

    const render = (now: number) => {
      if (!document.hidden) {
        const st = stateRef.current;
        const minFrameGap = st.isPlaying ? 38 : 110;
        if (lastDrawAt === 0 || now - lastDrawAt >= minFrameGap) {
          lastDrawAt = now;
          const [hexA, hexB, hexC] = resolveFilterPalette(st.filter, st.palette);
          const tarA = hexToVec3(hexA);
          const tarB = hexToVec3(hexB);
          const tarC = hexToVec3(hexC);
          for (let i = 0; i < 3; i += 1) {
            liveA[i] += (tarA[i] - liveA[i]) * 0.08;
            liveB[i] += (tarB[i] - liveB[i]) * 0.08;
            liveC[i] += (tarC[i] - liveC[i]) * 0.08;
          }

          const targetSoft = st.blurStyle === 'soft' ? 1.0 : 0.0;
          liveSoft += (targetSoft - liveSoft) * 0.12;

          const energy = st.smartBeat ? audioEngine.sampleBeatEnergy(st.isPlaying) : 0;
          liveBeat += (energy - liveBeat) * 0.16;
          time += prefersReduced ? 0 : st.isPlaying ? 0.034 + liveBeat * 0.028 : 0.012;

          gl.uniform1f(uTime, time);
          gl.uniform2f(uRes, canvas.width, canvas.height);
          gl.uniform3f(uColA, liveA[0], liveA[1], liveA[2]);
          gl.uniform3f(uColB, liveB[0], liveB[1], liveB[2]);
          gl.uniform3f(uColC, liveC[0], liveC[1], liveC[2]);
          gl.uniform1f(uSoftness, liveSoft);
          gl.uniform1f(uIntensity, st.intensity / 100);
          gl.uniform1f(uBeat, liveBeat);

          gl.drawArrays(gl.TRIANGLES, 0, 6);
        }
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
  }, []);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 z-0 h-full w-full"
    />
  );
}
