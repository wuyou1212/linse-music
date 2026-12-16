import { buildProxiedArtworkUrl } from '@/services/httpBridge';
import type { PaletteColors } from '@/types/music';

/** 默认 Linse 光学棱镜流光配色（青光 + 冰蓝 + 香槟金） */
export const DEFAULT_PALETTE: PaletteColors = {
  primary: '#22d3ee',
  secondary: '#38bdf8',
  tertiary: '#f59e0b',
};

const CURATED_FALLBACK_PALETTES: PaletteColors[] = [
  { primary: '#22d3ee', secondary: '#38bdf8', tertiary: '#f59e0b' },
  { primary: '#34d399', secondary: '#0ea5e9', tertiary: '#fbbf24' },
  { primary: '#fb7185', secondary: '#f97316', tertiary: '#38bdf8' },
  { primary: '#38bdf8', secondary: '#2dd4bf', tertiary: '#e879f9' },
  { primary: '#f59e0b', secondary: '#fb7185', tertiary: '#22d3ee' },
];

function rgbToHex(r: number, g: number, b: number): string {
  const clamp = (v: number) => Math.max(0, Math.min(255, Math.round(v)));
  return `#${[clamp(r), clamp(g), clamp(b)]
    .map((v) => v.toString(16).padStart(2, '0'))
    .join('')}`;
}

/** 提亮过暗色值，保证黑胶/暗色封面也能呈现通透的 Folia 流体光晕 */
function boostForAura(r: number, g: number, b: number): [number, number, number] {
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  let rr = r;
  let gg = g;
  let bb = b;
  if (max < 110) {
    const scale = 155 / Math.max(30, max);
    rr = Math.min(240, rr * scale);
    gg = Math.min(240, gg * scale);
    bb = Math.min(240, bb * scale);
  }
  if (max - min < 22) {
    // 低饱和灰白封面轻微注入青蓝色冷光
    bb = Math.min(245, bb + 42);
    gg = Math.min(235, gg + 24);
  }
  return [rr, gg, bb];
}

export function applyPaletteCssVars(palette: PaletteColors): void {
  const root = document.documentElement;
  root.style.setProperty('--linse-accent-1', palette.primary);
  root.style.setProperty('--linse-accent-2', palette.secondary);
  root.style.setProperty('--linse-accent-3', palette.tertiary);
}

/**
 * 从专辑封面实时采样 3 组和谐流光色，驱动全屏 Folia 流体光晕背景
 */
export async function extractPaletteFromArtwork(
  artworkUrl?: string,
  seedKey?: string,
): Promise<PaletteColors> {
  const pickCuratedFallback = (): PaletteColors => {
    const idx = seedKey
      ? Math.abs(Array.from(seedKey).reduce((acc, ch) => acc * 31 + ch.charCodeAt(0), 7)) %
        CURATED_FALLBACK_PALETTES.length
      : 0;
    return CURATED_FALLBACK_PALETTES[idx];
  };

  if (!artworkUrl) {
    return pickCuratedFallback();
  }

  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    const timer = window.setTimeout(() => resolve(pickCuratedFallback()), 3500);

    img.onload = () => {
      window.clearTimeout(timer);
      try {
        const canvas = document.createElement('canvas');
        canvas.width = 24;
        canvas.height = 24;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(pickCuratedFallback());
          return;
        }
        ctx.drawImage(img, 0, 0, 24, 24);
        const data = ctx.getImageData(0, 0, 24, 24).data;

        const buckets: Array<{ r: number; g: number; b: number; weight: number }> = [];
        for (let i = 0; i < data.length; i += 16) {
          const r = data[i];
          const g = data[i + 1];
          const b = data[i + 2];
          const sat = Math.max(r, g, b) - Math.min(r, g, b);
          const lum = 0.299 * r + 0.587 * g + 0.114 * b;
          if (lum < 22 || lum > 242) continue;
          buckets.push({ r, g, b, weight: sat + 25 });
        }

        if (buckets.length < 3) {
          resolve(pickCuratedFallback());
          return;
        }

        buckets.sort((a, b) => b.weight - a.weight);
        const c1 = boostForAura(buckets[0].r, buckets[0].g, buckets[0].b);
        const c2Src = buckets[Math.floor(buckets.length * 0.35)] || buckets[1];
        const c2 = boostForAura(c2Src.r, c2Src.g, c2Src.b);
        const c3Src = buckets[Math.floor(buckets.length * 0.72)] || buckets[2];
        const c3 = boostForAura(c3Src.r, c3Src.g, c3Src.b);

        resolve({
          primary: rgbToHex(c1[0], c1[1], c1[2]),
          secondary: rgbToHex(c2[0], c2[1], c2[2]),
          tertiary: rgbToHex(c3[0], c3[1], c3[2]),
        });
      } catch {
        resolve(pickCuratedFallback());
      }
    };

    img.onerror = () => {
      window.clearTimeout(timer);
      resolve(pickCuratedFallback());
    };

    img.src = buildProxiedArtworkUrl(artworkUrl, true);
  });
}
