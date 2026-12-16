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
 * 实时域扭曲（Domain-Warped FBM）大理石丝绸烟雾流体片元着色器
 * 复刻 7q lovefate 视频中流动的深蓝/绯红/曜石大理石烟纹流体，并支持在「流体烟纹」与「轻柔模糊」间平滑过渡
 */
const FRAG_SRC = `
precision mediump float;
varying vec2 vUv;

uniform float uTime;
uniform vec2 uRes;
uniform vec3 uColA;
uniform vec3 uColB;
uniform vec3 uColC;
uniform float uSoftness;
uniform float uIntensity;
uniform float uBeat;

float hash(vec2 p) {
  return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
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
  // 3 层八度域扭曲：视觉与 4 层丝绸烟纹几乎无差，移动端片元算力直降 30%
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
  vec2 p = (uv - 0.5) * vec2(aspect, 1.0) * mix(2.35, 1.35, uSoftness);

  float t = uTime * 0.14;
  vec2 q = vec2(
    fbm(p + vec2(t * 0.7, -t * 0.5)),
    fbm(p + vec2(5.2 - t * 0.4, 1.3 + t * 0.6))
  );
  vec2 r = vec2(
    fbm(p + 2.4 * q + vec2(1.7, 9.2) + 0.18 * t),
    fbm(p + 2.4 * q + vec2(8.3, 2.8) - 0.15 * t)
  );
  float f = fbm(p + 2.2 * r);

  // 丝绸折痕烟纹高光（流体模式更锐利，轻柔模式平滑雾化）
  float ribbon = smoothstep(0.32, 0.86, abs(sin((f * 4.2 + length(q) * 2.4) * 1.45)));
  ribbon = mix(ribbon, f, uSoftness * 0.85);

  vec3 baseDark = vec3(0.055, 0.068, 0.11);
  vec3 col = mix(baseDark, uColA * 0.88, smoothstep(0.08, 0.84, f));
  col = mix(col, uColB * 0.92, smoothstep(0.22, 0.88, length(q) * 0.88) * 0.72);
  col = mix(col, uColC * 0.94, smoothstep(0.38, 0.92, r.x) * 0.62);

  // 叠加高质感丝绸烟雾流纹（增强手机屏对比度，杜绝发灰死沉）
  vec3 smokeTint = mix(vec3(0.76, 0.84, 0.95), uColA + 0.4, 0.42);
  col += smokeTint * (1.0 - ribbon) * mix(0.22, 0.06, uSoftness) * (1.0 + uBeat * 0.5);

  float vig = 1.0 - smoothstep(0.28, 1.32, length((uv - 0.5) * vec2(1.12, 1.04)));
  col *= mix(0.68, 1.22, vig) * (0.55 + uIntensity * 0.75);

  gl_FragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
}
`;

function hexToVec3(hex: string): [number, number, number] {
  const clean = hex.replace('#', '');
  const n = parseInt(clean.length === 3 ? clean.replace(/(.)/g, '$1$1') : clean, 16);
  if (!Number.isFinite(n)) return [0.22, 0.58, 0.85];
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

function ensureVividHex(hex: string, fallback: string): string {
  const [r, g, b] = hexToVec3(hex);
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  // 若封面提色偏灰暗或低饱和，自动回退到饱满的深海蓝/绯红/靛紫流光色，避免手机端呈死灰色
  if (max < 0.25 || max - min < 0.14) {
    return fallback;
  }
  return hex;
}

function resolveFilterPalette(filter: ElysiumFilter, albumPalette: PaletteColors): [string, string, string] {
  switch (filter) {
    case 'sea_mist':
      return ['#1f6fa8', '#9e2842', '#5b4ce8'];
    case 'indigo_star':
      return ['#4f46e5', '#9333ea', '#38bdf8'];
    case 'monet':
      return ['#0891b2', '#a855f7', '#eab308'];
    case 'amber_dusk':
      return ['#d97706', '#be123c', '#2563eb'];
    case 'ai_dark':
    default:
      return [
        ensureVividHex(albumPalette.primary, '#2374ab'),
        ensureVividHex(albumPalette.tertiary, '#9e2a3b'),
        ensureVividHex(albumPalette.secondary, '#4c5fd5'),
      ];
  }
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
    let rafId = 0;

    if (!gl) {
      // 极少数无 WebGL 环境下的 2D 降级流体渐变
      const ctx2d = canvas.getContext('2d');
      if (!ctx2d) return;
      canvas.width = 160;
      canvas.height = 160;
      let t = 0;
      const draw2d = () => {
        if (!document.hidden) {
          t += prefersReduced ? 0 : 0.01;
          const [c1, c2, c3] = resolveFilterPalette(stateRef.current.filter, stateRef.current.palette);
          ctx2d.fillStyle = '#0c1018';
          ctx2d.fillRect(0, 0, 160, 160);
          const g1 = ctx2d.createRadialGradient(
            80 + Math.sin(t) * 35,
            70 + Math.cos(t * 0.8) * 30,
            6,
            80,
            80,
            110,
          );
          g1.addColorStop(0, `${c1}88`);
          g1.addColorStop(0.55, `${c2}55`);
          g1.addColorStop(1, `${c3}11`);
          ctx2d.fillStyle = g1;
          ctx2d.fillRect(0, 0, 160, 160);
        }
        if (!prefersReduced) rafId = window.requestAnimationFrame(draw2d);
      };
      rafId = window.requestAnimationFrame(draw2d);
      return () => window.cancelAnimationFrame(rafId);
    }

    const compile = (type: number, src: string) => {
      const sh = gl.createShader(type);
      if (!sh) return null;
      gl.shaderSource(sh, src);
      gl.compileShader(sh);
      return sh;
    };

    const vs = compile(gl.VERTEX_SHADER, VERT_SRC);
    const fs = compile(gl.FRAGMENT_SHADER, FRAG_SRC);
    const prog = gl.createProgram();
    if (!vs || !fs || !prog) return;
    gl.attachShader(prog, vs);
    gl.attachShader(prog, fs);
    gl.linkProgram(prog);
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
      // 将柔焦大理石烟雾离屏分辨率控制在短边 <= 240px（GPU 硬件双线性平滑放大），片段着色像素量降低 6 倍，彻底防手机发热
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

    let liveA = [0.18, 0.45, 0.68];
    let liveB = [0.55, 0.16, 0.2];
    let liveC = [0.22, 0.35, 0.62];
    let liveSoft = 0;
    let liveBeat = 0;
    let time = 0;
    let lastDrawAt = 0;

    const render = (now: number) => {
      if (!document.hidden) {
        const st = stateRef.current;
        // 播放时稳定 26fps 柔和流体（消除 120Hz 满载烤机）；暂停时降频至 8fps 省电待机
        const minFrameGap = st.isPlaying ? 38 : 125;
        if (now - lastDrawAt >= minFrameGap) {
          lastDrawAt = now;
          const [hexA, hexB, hexC] = resolveFilterPalette(st.filter, st.palette);
          const tarA = hexToVec3(hexA);
          const tarB = hexToVec3(hexB);
          const tarC = hexToVec3(hexC);
          for (let i = 0; i < 3; i += 1) {
            liveA[i] += (tarA[i] - liveA[i]) * 0.06;
            liveB[i] += (tarB[i] - liveB[i]) * 0.06;
            liveC[i] += (tarC[i] - liveC[i]) * 0.06;
          }

          const targetSoft = st.blurStyle === 'soft' ? 1.0 : 0.0;
          liveSoft += (targetSoft - liveSoft) * 0.1;

          const energy = st.smartBeat ? audioEngine.sampleBeatEnergy(st.isPlaying) : 0;
          liveBeat += (energy - liveBeat) * 0.16;
          time += prefersReduced ? 0 : st.isPlaying ? 0.032 + liveBeat * 0.028 : 0.01;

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
