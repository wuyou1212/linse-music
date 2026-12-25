import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  Check,
  Compass,
  Disc3,
  Move,
  RefreshCw,
  Sparkles,
  Waves,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { TrackArtwork } from '@/components/folia/TrackArtwork';
import { buildDiscoverSourceOptions } from '@/services/sources/sourceDiscoverFeed';
import { getAppThemeById } from '@/services/themePresets';
import { useLinseStore } from '@/store/useLinseStore';
import type { MusicTrack } from '@/types/music';
import { cn } from '@/lib/utils';

/** 无限画布周期拓扑配置（8×8 = 64 个无缝环绕唱片槽位，0.5x~1.65x 均铺满视口零留白） */
const COLS = 8;
const ROWS = 8;
const CELL_W = 232;
const CELL_H = 232;
const PERIOD_X = COLS * CELL_W;
const PERIOD_Y = ROWS * CELL_H;
const TOTAL_SLOTS = COLS * ROWS;
const MIN_ZOOM = 0.5;
const MAX_ZOOM = 1.65;

interface CanvasSlot {
  slotIndex: number;
  baseX: number;
  baseY: number;
  width: number;
  height: number;
  depth: number;
  trackOffset: number;
}

function positiveMod(n: number, m: number): number {
  return ((n % m) + m) % m;
}

function clampZoom(z: number): number {
  return Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, z));
}

const CANVAS_SLOTS: CanvasSlot[] = (() => {
  const shapes: Array<[number, number, number]> = [
    [176, 176, 1.04],
    [156, 184, 0.97],
    [184, 152, 1.02],
    [164, 164, 0.96],
    [172, 172, 1.03],
    [154, 178, 0.99],
  ];
  const slots: CanvasSlot[] = [];
  for (let r = 0; r < ROWS; r += 1) {
    for (let c = 0; c < COLS; c += 1) {
      const idx = r * COLS + c;
      const [w, h, depth] = shapes[(idx * 5 + r * 2) % shapes.length];
      const staggerX = (r % 2 === 1 ? CELL_W * 0.46 : 0) + (((idx * 37) % 16) - 8);
      const staggerY = (c % 2 === 1 ? 16 : -10) + (((idx * 29) % 16) - 8);
      slots.push({
        slotIndex: idx,
        baseX: c * CELL_W + staggerX,
        baseY: r * CELL_H + staggerY,
        width: w,
        height: h,
        depth,
        trackOffset: idx,
      });
    }
  }
  return slots;
})();

/**
 * 「乐土」纯 GPU 零重渲染无限立体唱片画布（v2.9 重构版）：
 * - 非被动原生 Touch 监听（{ passive: false } + preventDefault），彻底根治放大/缩小后断触、卡顿与飘移
 * - 双指缩放以两指中点为世界坐标锚点，单指拖拽 1:1 死锁指尖、惯性滑行丝滑跟手
 * - 拖动全程零 React 重渲染 + 视口外自动剔除，移除底部变动悬浮播放弹窗，纯净通透零遮挡
 */
export function ElysiumPage() {
  const discoverSourceId = useLinseStore((s) => s.discoverSourceId);
  const discoverTracks = useLinseStore((s) => s.discoverTracks);
  const discoverLoading = useLinseStore((s) => s.discoverLoading);
  const currentTrack = useLinseStore((s) => s.currentTrack);
  const isPlaying = useLinseStore((s) => s.isPlaying);
  const stageOpen = useLinseStore((s) => s.stageOpen);
  const favorites = useLinseStore((s) => s.favorites);
  const localTracks = useLinseStore((s) => s.localTracks);
  const plugins = useLinseStore((s) => s.plugins);
  const neteaseAccount = useLinseStore((s) => s.neteaseAccount);
  const qqAccount = useLinseStore((s) => s.qqAccount);
  const qishuiAccount = useLinseStore((s) => s.qishuiAccount);
  const palette = useLinseStore((s) => s.palette);
  const appThemeId = useLinseStore((s) => s.settings.appTheme);
  const activeTheme = getAppThemeById(appThemeId);
  const isLightTheme = activeTheme.mode === 'light';

  const selectDiscoverSource = useLinseStore((s) => s.selectDiscoverSource);
  const refreshDiscover = useLinseStore((s) => s.refreshDiscover);
  const playTrack = useLinseStore((s) => s.playTrack);
  const openElysiumStage = useLinseStore((s) => s.openElysiumStage);

  const [sourceModalOpen, setSourceModalOpen] = useState(false);
  const [hasInteracted, setHasInteracted] = useState(false);
  const [zoomPct, setZoomPct] = useState(100);

  const viewportRef = useRef<HTMLDivElement>(null);
  const tileElsRef = useRef<Array<HTMLDivElement | null>>([]);
  const hasInteractedRef = useRef(false);

  // 物理相机状态（全部保存在 Ref，拖动与缩放过程零 React 状态变更）
  const camRef = useRef({ x: -120, y: -80 });
  const velRef = useRef({ x: 0, y: 0 });
  const userZoomTargetRef = useRef(1);
  const userZoomLiveRef = useRef(1);
  const zoomPctRef = useRef(100);

  // 触控与鼠标状态
  const pinchRef = useRef({
    active: false,
    startDist: 1,
    startZoom: 1,
    lastMidX: 0,
    lastMidY: 0,
    cooldownUntil: 0,
  });
  const dragRef = useRef({
    active: false,
    mode: 'none' as 'none' | 'touch' | 'mouse',
    startX: 0,
    startY: 0,
    lastX: 0,
    lastY: 0,
    movedDist: 0,
    lastTime: 0,
  });

  const wakeCanvasRef = useRef<() => void>(() => {});
  const renderNowRef = useRef<() => void>(() => {});

  const markInteracted = useCallback(() => {
    if (!hasInteractedRef.current) {
      hasInteractedRef.current = true;
      setHasInteracted(true);
    }
  }, []);

  useEffect(() => {
    if (hasInteracted) return;
    const t = window.setTimeout(() => markInteracted(), 2800);
    return () => window.clearTimeout(t);
  }, [hasInteracted, markInteracted]);

  const sourceOptions = useMemo(
    () =>
      buildDiscoverSourceOptions({
        neteaseAccount,
        qqAccount,
        qishuiAccount,
        plugins,
        favoritesCount: favorites.length,
        localCount: localTracks.length,
      }),
    [neteaseAccount, qqAccount, qishuiAccount, plugins, favorites.length, localTracks.length],
  );

  const displayTracks = discoverTracks;

  const slotTracks = useMemo(() => {
    if (displayTracks.length === 0) return [] as MusicTrack[];
    return CANVAS_SLOTS.map((slot) => displayTracks[slot.trackOffset % displayTracks.length]);
  }, [displayTracks]);

  const syncZoomBadge = useCallback((z: number) => {
    const pct = Math.round(z * 100);
    if (pct !== zoomPctRef.current) {
      zoomPctRef.current = pct;
      setZoomPct(pct);
    }
  }, []);

  const applyZoomTarget = useCallback(
    (nextZoom: number, immediate = false) => {
      const clamped = clampZoom(nextZoom);
      userZoomTargetRef.current = clamped;
      if (immediate) {
        userZoomLiveRef.current = clamped;
      }
      syncZoomBadge(clamped);
      wakeCanvasRef.current();
    },
    [syncZoomBadge],
  );

  const recenterCanvas = useCallback(() => {
    camRef.current = { x: -120, y: -80 };
    velRef.current = { x: 0, y: 0 };
    applyZoomTarget(1, false);
  }, [applyZoomTarget]);

  useEffect(() => {
    wakeCanvasRef.current();
  }, [discoverSourceId, displayTracks]);

  /** 纯 GPU 合成物理引擎：只更新可见卡片的 translate3d/scale/opacity，零 zIndex 抖动、零 React 重渲染 */
  useEffect(() => {
    if (slotTracks.length === 0 || stageOpen) return;
    let rafId = 0;
    let running = false;

    const layoutOnce = () => {
      const vp = viewportRef.current;
      if (!vp) return false;

      const width = vp.clientWidth;
      const height = vp.clientHeight;
      if (width <= 0 || height <= 0) return false;

      const halfW = width * 0.5;
      const halfH = height * 0.5;
      const maxRadius = Math.max(240, Math.hypot(halfW, halfH) * 0.96);

      if (!dragRef.current.active && !pinchRef.current.active) {
        camRef.current.x += velRef.current.x;
        camRef.current.y += velRef.current.y;
        velRef.current.x *= 0.92;
        velRef.current.y *= 0.92;
        if (Math.hypot(velRef.current.x, velRef.current.y) < 0.08) {
          velRef.current.x = 0;
          velRef.current.y = 0;
        }
      }

      if (!pinchRef.current.active) {
        userZoomLiveRef.current += (userZoomTargetRef.current - userZoomLiveRef.current) * 0.24;
        if (Math.abs(userZoomTargetRef.current - userZoomLiveRef.current) < 0.0015) {
          userZoomLiveRef.current = userZoomTargetRef.current;
        }
      }
      const userZ = userZoomLiveRef.current;

      const halfPX = PERIOD_X * 0.5;
      const halfPY = PERIOD_Y * 0.5;
      const cullX = halfW + 240 * Math.max(1, userZ);
      const cullY = halfH + 240 * Math.max(1, userZ);
      const minEdgeOpacity = userZ < 0.78 ? 0.68 : 0.48;

      for (let i = 0; i < TOTAL_SLOTS; i += 1) {
        const el = tileElsRef.current[i];
        if (!el) continue;
        const slot = CANVAS_SLOTS[i];

        const wx = positiveMod(slot.baseX + camRef.current.x + halfPX, PERIOD_X) - halfPX;
        const wy = positiveMod(slot.baseY + camRef.current.y + halfPY, PERIOD_Y) - halfPY;

        const px = wx * userZ;
        const py = wy * userZ;

        // 视口外卡片直接剔除渲染，极大释放放大后的 GPU 纹理与填充带宽
        if (Math.abs(px) > cullX || Math.abs(py) > cullY) {
          if (el.style.visibility !== 'hidden') {
            el.style.visibility = 'hidden';
          }
          continue;
        }

        if (el.style.visibility !== 'visible') {
          el.style.visibility = 'visible';
        }

        const dist = Math.hypot(px, py);
        const normDist = Math.min(1, dist / maxRadius);
        const focusFactor = Math.pow(1 - normDist, 1.35);

        const finalScale = (0.86 + focusFactor * 0.14 * slot.depth) * userZ;
        const opacity = minEdgeOpacity + focusFactor * (1 - minEdgeOpacity);

        const screenX = halfW + px - slot.width * 0.5;
        const screenY = halfH + py - slot.height * 0.5;

        el.style.transform = `translate3d(${screenX.toFixed(1)}px, ${screenY.toFixed(1)}px, 0) scale(${finalScale.toFixed(3)})`;
        el.style.opacity = opacity.toFixed(3);
      }

      const speedMag = Math.hypot(velRef.current.x, velRef.current.y) * userZ;
      const zoomStillMoving = Math.abs(userZoomTargetRef.current - userZoomLiveRef.current) > 0.0015;
      return dragRef.current.active || pinchRef.current.active || speedMag > 0.1 || zoomStillMoving;
    };

    const tick = () => {
      if (document.hidden) {
        running = false;
        return;
      }
      const needMore = layoutOnce();
      if (needMore) {
        rafId = window.requestAnimationFrame(tick);
      } else {
        running = false;
      }
    };

    const wake = () => {
      if (running) return;
      running = true;
      rafId = window.requestAnimationFrame(tick);
    };

    wakeCanvasRef.current = wake;
    renderNowRef.current = () => {
      layoutOnce();
      wake();
    };

    velRef.current = { x: -2.2, y: -1.0 };
    wake();

    const ro = new ResizeObserver(() => wake());
    if (viewportRef.current) ro.observe(viewportRef.current);

    return () => {
      running = false;
      window.cancelAnimationFrame(rafId);
      ro.disconnect();
    };
  }, [slotTracks.length, stageOpen]);

  /**
   * 关键修复：直接注册非被动原生 Touch 事件监听器（{ passive: false }）
   * - 主动 preventDefault() 彻底阻止 Android WebView 在捏合缩放后拦截单指拖拽或触发默认回弹
   * - 双指缩放使用世界坐标锚点算法，放大/缩小任意倍率后指尖绝对 1:1 粘合不飘移
   */
  useEffect(() => {
    const vp = viewportRef.current;
    if (!vp) return;

    const isUiElement = (target: EventTarget | null) =>
      Boolean((target as HTMLElement | null)?.closest('[data-canvas-ui="true"]'));

    const onTouchStart = (e: TouchEvent) => {
      if (isUiElement(e.target)) return;
      markInteracted();
      const touches = e.touches;

      if (touches.length >= 2) {
        e.preventDefault();
        const t0 = touches[0];
        const t1 = touches[1];
        const dist = Math.max(16, Math.hypot(t1.clientX - t0.clientX, t1.clientY - t0.clientY));
        const midX = (t0.clientX + t1.clientX) * 0.5;
        const midY = (t0.clientY + t1.clientY) * 0.5;
        dragRef.current.active = false;
        dragRef.current.mode = 'none';
        velRef.current = { x: 0, y: 0 };
        pinchRef.current = {
          active: true,
          startDist: dist,
          startZoom: userZoomLiveRef.current,
          lastMidX: midX,
          lastMidY: midY,
          cooldownUntil: performance.now() + 260,
        };
        renderNowRef.current();
        return;
      }

      if (touches.length === 1) {
        const t0 = touches[0];
        pinchRef.current.active = false;
        dragRef.current = {
          active: true,
          mode: 'touch',
          startX: t0.clientX,
          startY: t0.clientY,
          lastX: t0.clientX,
          lastY: t0.clientY,
          movedDist: 0,
          lastTime: performance.now(),
        };
        velRef.current = { x: 0, y: 0 };
        wakeCanvasRef.current();
      }
    };

    const onTouchMove = (e: TouchEvent) => {
      if (isUiElement(e.target) && !dragRef.current.active && !pinchRef.current.active) return;
      const touches = e.touches;

      if (touches.length >= 2) {
        e.preventDefault();
        const t0 = touches[0];
        const t1 = touches[1];
        const dist = Math.max(16, Math.hypot(t1.clientX - t0.clientX, t1.clientY - t0.clientY));
        const midX = (t0.clientX + t1.clientX) * 0.5;
        const midY = (t0.clientY + t1.clientY) * 0.5;

        if (!pinchRef.current.active) {
          pinchRef.current = {
            active: true,
            startDist: dist,
            startZoom: userZoomLiveRef.current,
            lastMidX: midX,
            lastMidY: midY,
            cooldownUntil: performance.now() + 260,
          };
          dragRef.current.active = false;
          velRef.current = { x: 0, y: 0 };
          return;
        }

        const prevZ = userZoomLiveRef.current;
        const ratio = dist / Math.max(16, pinchRef.current.startDist);
        const nextZ = clampZoom(pinchRef.current.startZoom * ratio);

        // 以两指中点作为缩放锚点，放大或缩小时焦点纹丝不动不乱飞
        const rect = vp.getBoundingClientRect();
        const relMidX = midX - (rect.left + rect.width * 0.5);
        const relMidY = midY - (rect.top + rect.height * 0.5);
        camRef.current.x += relMidX * (1 / nextZ - 1 / prevZ) + (midX - pinchRef.current.lastMidX) / nextZ;
        camRef.current.y += relMidY * (1 / nextZ - 1 / prevZ) + (midY - pinchRef.current.lastMidY) / nextZ;

        userZoomLiveRef.current = nextZ;
        userZoomTargetRef.current = nextZ;
        syncZoomBadge(nextZ);
        pinchRef.current.lastMidX = midX;
        pinchRef.current.lastMidY = midY;
        pinchRef.current.cooldownUntil = performance.now() + 260;
        renderNowRef.current();
        return;
      }

      if (touches.length === 1) {
        e.preventDefault();
        const t0 = touches[0];

        if (pinchRef.current.active || !dragRef.current.active || dragRef.current.mode !== 'touch') {
          pinchRef.current.active = false;
          dragRef.current = {
            active: true,
            mode: 'touch',
            startX: t0.clientX,
            startY: t0.clientY,
            lastX: t0.clientX,
            lastY: t0.clientY,
            movedDist: 28,
            lastTime: performance.now(),
          };
          velRef.current = { x: 0, y: 0 };
          return;
        }

        const dx = t0.clientX - dragRef.current.lastX;
        const dy = t0.clientY - dragRef.current.lastY;
        dragRef.current.lastX = t0.clientX;
        dragRef.current.lastY = t0.clientY;
        dragRef.current.movedDist += Math.hypot(dx, dy);

        if (dragRef.current.movedDist > 4) {
          const z = Math.max(MIN_ZOOM, userZoomLiveRef.current);
          const stepX = dx / z;
          const stepY = dy / z;
          camRef.current.x += stepX;
          camRef.current.y += stepY;

          const maxWorldVel = 36 / z;
          velRef.current.x = Math.max(-maxWorldVel, Math.min(maxWorldVel, velRef.current.x * 0.4 + stepX * 0.62));
          velRef.current.y = Math.max(-maxWorldVel, Math.min(maxWorldVel, velRef.current.y * 0.4 + stepY * 0.62));
          dragRef.current.lastTime = performance.now();
          // 直接在触控回调内即时提交位置，消除 1 帧滞后感
          renderNowRef.current();
        }
      }
    };

    const onTouchEnd = (e: TouchEvent) => {
      const touches = e.touches;
      if (touches.length >= 2) return;

      if (touches.length === 1) {
        const t0 = touches[0];
        pinchRef.current.active = false;
        pinchRef.current.cooldownUntil = performance.now() + 260;
        dragRef.current = {
          active: true,
          mode: 'touch',
          startX: t0.clientX,
          startY: t0.clientY,
          lastX: t0.clientX,
          lastY: t0.clientY,
          movedDist: 28,
          lastTime: performance.now(),
        };
        velRef.current = { x: 0, y: 0 };
        wakeCanvasRef.current();
        return;
      }

      pinchRef.current.active = false;
      dragRef.current.active = false;
      dragRef.current.mode = 'none';
      if (performance.now() - dragRef.current.lastTime > 90) {
        velRef.current = { x: 0, y: 0 };
      }
      wakeCanvasRef.current();
    };

    const onWheelNative = (e: WheelEvent) => {
      markInteracted();
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault();
        const factor = 1 - e.deltaY * 0.0045;
        applyZoomTarget(userZoomTargetRef.current * factor);
        return;
      }
      const z = Math.max(MIN_ZOOM, userZoomLiveRef.current);
      velRef.current.x = Math.max(-36 / z, Math.min(36 / z, velRef.current.x - (e.deltaX * 0.22) / z));
      velRef.current.y = Math.max(-36 / z, Math.min(36 / z, velRef.current.y - (e.deltaY * 0.22) / z));
      wakeCanvasRef.current();
    };

    vp.addEventListener('touchstart', onTouchStart, { passive: false });
    vp.addEventListener('touchmove', onTouchMove, { passive: false });
    vp.addEventListener('touchend', onTouchEnd, { passive: true });
    vp.addEventListener('touchcancel', onTouchEnd, { passive: true });
    vp.addEventListener('wheel', onWheelNative, { passive: false });

    return () => {
      vp.removeEventListener('touchstart', onTouchStart);
      vp.removeEventListener('touchmove', onTouchMove);
      vp.removeEventListener('touchend', onTouchEnd);
      vp.removeEventListener('touchcancel', onTouchEnd);
      vp.removeEventListener('wheel', onWheelNative);
    };
  }, [applyZoomTarget, markInteracted, syncZoomBadge]);

  /** 桌面端鼠标拖拽 */
  const handleMouseDown = (e: React.MouseEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    if ((e.target as HTMLElement | null)?.closest('[data-canvas-ui="true"]')) return;
    markInteracted();
    dragRef.current = {
      active: true,
      mode: 'mouse',
      startX: e.clientX,
      startY: e.clientY,
      lastX: e.clientX,
      lastY: e.clientY,
      movedDist: 0,
      lastTime: performance.now(),
    };
    velRef.current = { x: 0, y: 0 };
  };

  const handleMouseMove = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!dragRef.current.active || dragRef.current.mode !== 'mouse') return;
    const dx = e.clientX - dragRef.current.lastX;
    const dy = e.clientY - dragRef.current.lastY;
    dragRef.current.lastX = e.clientX;
    dragRef.current.lastY = e.clientY;
    dragRef.current.movedDist += Math.hypot(dx, dy);

    if (dragRef.current.movedDist > 4) {
      const z = Math.max(MIN_ZOOM, userZoomLiveRef.current);
      const stepX = dx / z;
      const stepY = dy / z;
      camRef.current.x += stepX;
      camRef.current.y += stepY;
      velRef.current.x = velRef.current.x * 0.42 + stepX * 0.6;
      velRef.current.y = velRef.current.y * 0.42 + stepY * 0.6;
      dragRef.current.lastTime = performance.now();
      renderNowRef.current();
    }
  };

  const handleMouseUp = () => {
    if (dragRef.current.mode !== 'mouse') return;
    dragRef.current.active = false;
    dragRef.current.mode = 'none';
    if (performance.now() - dragRef.current.lastTime > 90) {
      velRef.current = { x: 0, y: 0 };
    }
    wakeCanvasRef.current();
  };

  const handleTileClick = (track: MusicTrack) => {
    if (dragRef.current.movedDist > 12 || performance.now() < pinchRef.current.cooldownUntil) return;
    void playTrack(track, displayTracks);
    openElysiumStage();
  };

  return (
    <div
      className="relative flex h-full w-full flex-col overflow-hidden transition-colors duration-300 lg:rounded-[26px] lg:border lg:border-white/10"
      style={{ backgroundColor: activeTheme.bgHex }}
    >
      <div
        ref={viewportRef}
        onMouseDown={handleMouseDown}
        onMouseMove={handleMouseMove}
        onMouseUp={handleMouseUp}
        onMouseLeave={handleMouseUp}
        className="relative min-h-0 flex-1 cursor-grab select-none overflow-hidden touch-none overscroll-none active:cursor-grabbing"
      >
        {/* 顶部无背景浮空切换源微胶囊 */}
        <div
          data-canvas-ui="true"
          style={{
            paddingTop:
              'calc(max(env(safe-area-inset-top, 0px), var(--linse-safe-top, 0px)) + 8px)',
          }}
          className="pointer-events-none absolute inset-x-0 top-0 z-30 flex items-center gap-1.5 px-3 sm:px-4"
        >
          <div className="no-scrollbar pointer-events-auto flex min-w-0 flex-1 items-center gap-1.5 overflow-x-auto py-0.5">
            {sourceOptions.map((opt) => {
              const active = opt.id === discoverSourceId;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => void selectDiscoverSource(opt.id)}
                  className={cn(
                    'flex shrink-0 items-center gap-1.5 rounded-full border px-3 py-1 text-[11px] font-semibold backdrop-blur-xl transition',
                    active
                      ? 'border-white/45 bg-white/92 text-zinc-950 shadow-[0_6px_18px_rgba(0,0,0,0.28)]'
                      : isLightTheme
                        ? 'border-black/12 bg-white/88 text-[var(--linse-ink)] shadow-sm hover:bg-white'
                        : 'border-white/14 bg-black/50 text-white/80 hover:border-white/30 hover:text-white',
                  )}
                >
                  <span
                    className="h-1.5 w-1.5 rounded-full"
                    style={{ backgroundColor: opt.accent }}
                  />
                  <span>{opt.label}</span>
                </button>
              );
            })}
          </div>

          <div className="pointer-events-auto flex shrink-0 items-center gap-1.5">
            {zoomPct !== 100 && (
              <button
                type="button"
                onClick={recenterCanvas}
                aria-label="复位画布缩放"
                className="tabular-nums flex h-7 items-center gap-1 rounded-full border border-cyan-400/40 bg-black/55 px-2.5 font-mono text-[10px] text-cyan-200 backdrop-blur-xl"
              >
                <Compass className="h-3 w-3" />
                {zoomPct}%
              </button>
            )}
            <button
              type="button"
              title="刷新当前源画布"
              disabled={discoverLoading}
              onClick={() => void refreshDiscover(discoverSourceId)}
              className="flex h-7 w-7 items-center justify-center rounded-full border border-white/14 bg-black/48 text-white/80 backdrop-blur-xl transition hover:border-cyan-400/50 hover:text-cyan-200"
            >
              <RefreshCw className={cn('h-3.5 w-3.5', discoverLoading && 'animate-spin')} />
            </button>
          </div>
        </div>

        {/* 桌面端右下角轻量缩放微调胶囊 */}
        <div
          data-canvas-ui="true"
          className="hidden items-center gap-0.5 rounded-full border border-white/12 bg-black/50 px-1 py-0.5 backdrop-blur-xl sm:absolute sm:bottom-4 sm:right-4 sm:z-30 sm:flex"
        >
          <button
            type="button"
            aria-label="缩小画布"
            onClick={() => applyZoomTarget(userZoomTargetRef.current - 0.16)}
            className="flex h-7 w-7 items-center justify-center rounded-full text-white/70 hover:bg-white/10 hover:text-white"
          >
            <ZoomOut className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            title="点击复位 100%"
            onClick={recenterCanvas}
            className="tabular-nums px-1.5 font-mono text-[10px] text-white/75 hover:text-cyan-200"
          >
            {zoomPct}%
          </button>
          <button
            type="button"
            aria-label="放大画布"
            onClick={() => applyZoomTarget(userZoomTargetRef.current + 0.16)}
            className="flex h-7 w-7 items-center justify-center rounded-full text-white/70 hover:bg-white/10 hover:text-white"
          >
            <ZoomIn className="h-3.5 w-3.5" />
          </button>
        </div>

        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 opacity-35"
          style={{
            backgroundImage: isLightTheme
              ? 'radial-gradient(circle at 1px 1px, rgba(15,23,42,0.14) 1px, transparent 0)'
              : 'radial-gradient(circle at 1px 1px, rgba(255,255,255,0.14) 1px, transparent 0)',
            backgroundSize: '36px 36px',
          }}
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0"
          style={{
            background: isLightTheme
              ? `radial-gradient(circle at 50% 48%, ${activeTheme.auraColors[0]}2c 0%, transparent 58%, ${activeTheme.bgHex}88 98%)`
              : `radial-gradient(circle at 50% 48%, ${palette.primary}22 0%, transparent 46%, ${activeTheme.bgHex}e6 96%)`,
          }}
        />

        {discoverLoading && slotTracks.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center gap-3 text-white/65">
            <Disc3 className="h-10 w-10 animate-spin text-cyan-300" />
            <p className="text-xs tracking-widest">正在编织无限立体唱片画布...</p>
          </div>
        ) : slotTracks.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center gap-3 px-6 text-center">
            <Disc3 className="h-10 w-10 text-white/35" />
            <p className="text-sm font-medium text-white/75">当前音乐源暂无可展示唱片</p>
            <Button
              size="sm"
              onClick={() => setSourceModalOpen(true)}
              className="rounded-full bg-white text-xs font-semibold text-zinc-950"
            >
              切换其他音乐源
            </Button>
          </div>
        ) : (
          <div className="absolute inset-0">
            {CANVAS_SLOTS.map((slot, i) => {
              const track = slotTracks[i];
              if (!track) return null;
              const isPlayingThis = currentTrack?.id === track.id;

              return (
                <div
                  key={slot.slotIndex}
                  ref={(el) => {
                    tileElsRef.current[i] = el;
                  }}
                  onClick={() => handleTileClick(track)}
                  style={{
                    width: slot.width,
                    height: slot.height,
                  }}
                  className={cn(
                    'group absolute left-0 top-0 overflow-hidden rounded-[22px] border bg-zinc-950 will-change-transform',
                    isLightTheme
                      ? 'shadow-[0_14px_30px_rgba(15,23,42,0.18)]'
                      : 'shadow-[0_14px_30px_rgba(0,0,0,0.6)]',
                    isPlayingThis
                      ? 'border-sky-300/75 ring-1 ring-sky-300/50'
                      : 'border-white/14 hover:border-white/40',
                  )}
                >
                  <TrackArtwork
                    src={track.artworkUrl}
                    alt={track.title}
                    className="pointer-events-none h-full w-full"
                    imgClassName="brightness-[0.9]"
                  />

                  <span className="linse-media-overlay tabular-nums pointer-events-none absolute left-2.5 top-2.5 rounded-md bg-black/55 px-1.5 py-0.5 font-mono text-[9px] text-white/90 backdrop-blur-md">
                    {String((slot.trackOffset % displayTracks.length) + 1).padStart(2, '0')}
                  </span>

                  {isPlayingThis && isPlaying && (
                    <span className="linse-media-overlay pointer-events-none absolute right-2.5 top-2.5 flex h-6 w-6 items-center justify-center rounded-full bg-sky-400 text-zinc-950 shadow-lg">
                      <Waves className="h-3.5 w-3.5 animate-pulse" />
                    </span>
                  )}

                  <div className="linse-media-overlay pointer-events-none absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/92 via-black/48 to-transparent p-3 pt-9">
                    <p className="truncate text-xs font-bold text-white sm:text-sm">{track.title}</p>
                    <p className="truncate text-[10px] text-white/75">{track.artist}</p>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {/* 首次进入轻量指引浮标（2.8 秒自动淡出） */}
        <AnimatePresence>
          {!hasInteracted && slotTracks.length > 0 && (
            <motion.div
              initial={{ opacity: 0, y: -8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -10 }}
              style={{
                top: 'calc(max(env(safe-area-inset-top, 0px), var(--linse-safe-top, 0px)) + 52px)',
              }}
              className="pointer-events-none absolute left-1/2 z-30 -translate-x-1/2"
            >
              <div className="glass-3d-dock flex items-center gap-1.5 whitespace-nowrap rounded-full px-3.5 py-1.5 text-[11px] text-white/85">
                <Move className="h-3.5 w-3.5 text-cyan-300" />
                <span>单指任意拖拽 · 双指缩放 · 轻点唱片进舞台</span>
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      {/* 切换展示音乐源弹窗 */}
      <Dialog open={sourceModalOpen} onOpenChange={setSourceModalOpen}>
        <DialogContent className="glass-3d-slab max-w-md border-white/15 text-white">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-base">
              <Sparkles className="h-4 w-4 text-cyan-300" />
              切换乐土无限画布的音乐源
            </DialogTitle>
            <DialogDescription className="text-xs text-white/55">
              选择任意平台热榜、已导入插件或已同步的个人歌单，立即重绘整片无限画布
            </DialogDescription>
          </DialogHeader>

          <div className="grid max-h-[60vh] grid-cols-1 gap-2 overflow-y-auto pr-1 sm:grid-cols-2">
            {sourceOptions.map((opt) => {
              const active = opt.id === discoverSourceId;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => {
                    void selectDiscoverSource(opt.id);
                    setSourceModalOpen(false);
                  }}
                  className={cn(
                    'flex items-center justify-between rounded-2xl border px-3.5 py-3 text-left transition',
                    active
                      ? 'border-cyan-400/60 bg-cyan-400/15'
                      : 'border-white/10 bg-white/[0.04] hover:border-white/25 hover:bg-white/[0.08]',
                  )}
                >
                  <div className="flex min-w-0 items-center gap-2.5">
                    <span
                      className="h-2.5 w-2.5 shrink-0 rounded-full"
                      style={{ backgroundColor: opt.accent }}
                    />
                    <div className="min-w-0">
                      <p className="truncate text-xs font-bold text-white">{opt.label}</p>
                      <p className="text-[10px] text-white/50">{opt.badge}</p>
                    </div>
                  </div>
                  {active && <Check className="h-4 w-4 shrink-0 text-cyan-300" />}
                </button>
              );
            })}
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
