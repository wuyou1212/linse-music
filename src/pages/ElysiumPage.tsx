import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  Check,
  ChevronDown,
  Compass,
  Disc3,
  Move,
  Play,
  RefreshCw,
  Search,
  Sparkles,
  Waves,
  X,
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
import { searchAllSources } from '@/services/musicAggregator';
import { useLinseStore } from '@/store/useLinseStore';
import type { MusicTrack } from '@/types/music';
import { cn } from '@/lib/utils';

/** 无限画布周期拓扑配置（7×6 = 42 个无缝环绕立体唱片位，即使双指缩至 0.5x 全景也依然铺满全屏） */
const COLS = 7;
const ROWS = 6;
const CELL_W = 216;
const CELL_H = 216;
const PERIOD_X = COLS * CELL_W;
const PERIOD_Y = ROWS * CELL_H;
const TOTAL_SLOTS = COLS * ROWS;
const MIN_ZOOM = 0.48;
const MAX_ZOOM = 1.65;

interface CanvasSlot {
  slotIndex: number;
  baseX: number;
  baseY: number;
  width: number;
  height: number;
  depth: number;
  phase: number;
  trackOffset: number;
}

function positiveMod(n: number, m: number): number {
  return ((n % m) + m) % m;
}

function clampZoom(z: number): number {
  return Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, z));
}

/** 预生成错落有机尺寸与深度的 42 个周期画布坐标槽 */
const CANVAS_SLOTS: CanvasSlot[] = (() => {
  const shapes: Array<[number, number, number]> = [
    [194, 194, 1.14],
    [160, 198, 0.94],
    [200, 152, 1.06],
    [164, 164, 0.9],
    [182, 182, 1.08],
    [156, 188, 0.98],
  ];
  const slots: CanvasSlot[] = [];
  for (let r = 0; r < ROWS; r += 1) {
    for (let c = 0; c < COLS; c += 1) {
      const idx = r * COLS + c;
      const [w, h, depth] = shapes[(idx * 5 + r * 2) % shapes.length];
      const staggerX = (r % 2 === 1 ? CELL_W * 0.48 : 0) + (((idx * 37) % 24) - 12);
      const staggerY = (c % 2 === 1 ? 24 : -14) + (((idx * 29) % 22) - 11);
      slots.push({
        slotIndex: idx,
        baseX: c * CELL_W + staggerX,
        baseY: r * CELL_H + staggerY,
        width: w,
        height: h,
        depth,
        phase: idx * 0.73,
        trackOffset: idx,
      });
    }
  }
  return slots;
})();

/**
 * 「乐土」3D 动感无限画布：
 * - 单指任意方向无缝拖拽 + 惯性滑行 + 速度驱动 3D 空间透视倾角
 * - 双指向内捏合缩小（全景唱片星海，最低 0.48x）、双指向外张开放大（大画幅特写，最高 1.65x）
 * - 桌面端同步支持 Ctrl+滚轮 / 触控板捏合缩放与顶栏快捷缩放复位
 * - 按需唤醒 / 静止自动休眠零耗电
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
  const subsonic = useLinseStore((s) => s.settings.subsonic);
  const palette = useLinseStore((s) => s.palette);

  const selectDiscoverSource = useLinseStore((s) => s.selectDiscoverSource);
  const refreshDiscover = useLinseStore((s) => s.refreshDiscover);
  const playTrack = useLinseStore((s) => s.playTrack);
  const openElysiumStage = useLinseStore((s) => s.openElysiumStage);

  const [sourceModalOpen, setSourceModalOpen] = useState(false);
  const [wallQuery, setWallQuery] = useState('');
  const [wallSearching, setWallSearching] = useState(false);
  const [wallSearchTracks, setWallSearchTracks] = useState<MusicTrack[] | null>(null);
  const [centeredSlot, setCenteredSlot] = useState<number>(0);
  const [hoveredSlot, setHoveredSlot] = useState<number | null>(null);
  const [isDraggingUI, setIsDraggingUI] = useState(false);
  const [hasInteracted, setHasInteracted] = useState(false);
  const [zoomPct, setZoomPct] = useState(100);

  const viewportRef = useRef<HTMLDivElement>(null);
  const planeRef = useRef<HTMLDivElement>(null);
  const tileElsRef = useRef<Array<HTMLDivElement | null>>([]);

  // 物理相机 + 双指缩放状态（全部保存在 ref 中实现 60fps 零重渲染）
  const camRef = useRef({ x: -120, y: -80 });
  const velRef = useRef({ x: 0, y: 0 });
  const tiltRef = useRef({ rx: 0, ry: 0, zoom: 1 });
  const userZoomTargetRef = useRef(1);
  const userZoomLiveRef = useRef(1);
  const zoomPctRef = useRef(100);

  // 多指指针追踪（同时支持单指拖拽与双指捏合缩放）
  const activePointersRef = useRef<Map<number, { x: number; y: number }>>(new Map());
  const pinchRef = useRef({
    active: false,
    startDist: 1,
    startZoom: 1,
    lastMidX: 0,
    lastMidY: 0,
    hadPinch: false,
  });
  const dragRef = useRef({
    active: false,
    captured: false,
    pointerId: -1,
    lastX: 0,
    lastY: 0,
    movedDist: 0,
    lastTime: 0,
  });

  const hoveredSlotRef = useRef<number | null>(null);
  const centeredSlotRef = useRef<number>(0);
  const wakeCanvasRef = useRef<() => void>(() => {});

  useEffect(() => {
    hoveredSlotRef.current = hoveredSlot;
    wakeCanvasRef.current();
  }, [hoveredSlot]);

  const sourceOptions = useMemo(
    () =>
      buildDiscoverSourceOptions({
        neteaseAccount,
        qqAccount,
        plugins,
        favoritesCount: favorites.length,
        localCount: localTracks.length,
      }),
    [neteaseAccount, qqAccount, plugins, favorites.length, localTracks.length],
  );

  const activeSourceMeta =
    sourceOptions.find((o) => o.id === discoverSourceId) || sourceOptions[0];

  const displayTracks = wallSearchTracks ?? discoverTracks;

  const slotTracks = useMemo(() => {
    if (displayTracks.length === 0) return [] as MusicTrack[];
    return CANVAS_SLOTS.map((slot) => displayTracks[slot.trackOffset % displayTracks.length]);
  }, [displayTracks]);

  const activeSpotSlot = hoveredSlot !== null ? hoveredSlot : centeredSlot;
  const spotlightTrack = slotTracks[activeSpotSlot] || displayTracks[0] || null;

  const applyZoomTarget = useCallback((nextZoom: number) => {
    const clamped = clampZoom(nextZoom);
    userZoomTargetRef.current = clamped;
    const pct = Math.round(clamped * 100);
    if (pct !== zoomPctRef.current) {
      zoomPctRef.current = pct;
      setZoomPct(pct);
    }
    wakeCanvasRef.current();
  }, []);

  const recenterCanvas = useCallback(() => {
    camRef.current = { x: -120, y: -80 };
    velRef.current = { x: 4, y: 2 };
    applyZoomTarget(1);
    wakeCanvasRef.current();
  }, [applyZoomTarget]);

  /** 按需唤醒的 60fps 无限画布物理 + 双指缩放引擎（静止或展开全屏舞台时自动休眠零耗电） */
  useEffect(() => {
    if (slotTracks.length === 0 || stageOpen) return;
    const prefersReduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    let rafId = 0;
    let running = false;
    let frameTime = 0;

    const layoutOnce = () => {
      const vp = viewportRef.current;
      const plane = planeRef.current;
      if (!vp || !plane) return false;

      const rect = vp.getBoundingClientRect();
      const halfW = rect.width * 0.5;
      const halfH = rect.height * 0.5;
      const maxRadius = Math.max(260, Math.hypot(halfW, halfH) * 0.94);

      if (!dragRef.current.active && !pinchRef.current.active) {
        camRef.current.x += velRef.current.x;
        camRef.current.y += velRef.current.y;
        velRef.current.x *= 0.93;
        velRef.current.y *= 0.93;

        if (Math.hypot(velRef.current.x, velRef.current.y) < 0.08) {
          velRef.current.x = 0;
          velRef.current.y = 0;
        }
      }

      // 弹簧插值平滑双指缩放倍率
      userZoomLiveRef.current += (userZoomTargetRef.current - userZoomLiveRef.current) * 0.22;
      if (Math.abs(userZoomTargetRef.current - userZoomLiveRef.current) < 0.0015) {
        userZoomLiveRef.current = userZoomTargetRef.current;
      }
      const userZ = userZoomLiveRef.current;

      const speedMag = Math.hypot(velRef.current.x, velRef.current.y);
      const isActiveMotion = dragRef.current.active || pinchRef.current.active || speedMag > 0.08;
      if (isActiveMotion && !prefersReduced) {
        frameTime += 0.016;
      }

      const targetRy = pinchRef.current.active ? 0 : Math.max(-13, Math.min(13, velRef.current.x * 0.42));
      const targetRx = pinchRef.current.active ? 0 : Math.max(-11, Math.min(11, -velRef.current.y * 0.42));
      const targetDynZoom = pinchRef.current.active
        ? 1
        : dragRef.current.active
          ? 0.97
          : Math.max(0.94, 1 - Math.min(0.055, speedMag * 0.0022));

      tiltRef.current.rx += (targetRx - tiltRef.current.rx) * 0.16;
      tiltRef.current.ry += (targetRy - tiltRef.current.ry) * 0.16;
      tiltRef.current.zoom += (targetDynZoom - tiltRef.current.zoom) * 0.16;

      if (
        !isActiveMotion &&
        Math.abs(tiltRef.current.rx) < 0.04 &&
        Math.abs(tiltRef.current.ry) < 0.04 &&
        Math.abs(1 - tiltRef.current.zoom) < 0.001
      ) {
        tiltRef.current.rx = 0;
        tiltRef.current.ry = 0;
        tiltRef.current.zoom = 1;
      }

      plane.style.transform = `perspective(1200px) rotateX(${tiltRef.current.rx.toFixed(2)}deg) rotateY(${tiltRef.current.ry.toFixed(2)}deg) scale(${tiltRef.current.zoom.toFixed(4)})`;

      const halfPX = PERIOD_X * 0.5;
      const halfPY = PERIOD_Y * 0.5;
      let nearestIdx = centeredSlotRef.current;
      let nearestDist = Infinity;

      for (let i = 0; i < TOTAL_SLOTS; i += 1) {
        const el = tileElsRef.current[i];
        if (!el) continue;
        const slot = CANVAS_SLOTS[i];

        const wx = positiveMod(slot.baseX + camRef.current.x + halfPX, PERIOD_X) - halfPX;
        const wy = positiveMod(slot.baseY + camRef.current.y + halfPY, PERIOD_Y) - halfPY;

        const bobY = prefersReduced ? 0 : Math.sin(frameTime * 1.15 + slot.phase) * 3.2;
        const px = (wx + wx * (slot.depth - 1) * 0.14) * userZ;
        const py = (wy + wy * (slot.depth - 1) * 0.14 + bobY) * userZ;

        const dist = Math.hypot(px, py);
        if (dist < nearestDist) {
          nearestDist = dist;
          nearestIdx = i;
        }

        const isHover = hoveredSlotRef.current === i;
        const normDist = Math.min(1, dist / maxRadius);
        const focusFactor = Math.pow(1 - normDist, 1.5);

        const baseScale = isHover
          ? 1.13
          : 0.84 + focusFactor * 0.25 * Math.min(1.06, slot.depth);
        const finalScale = baseScale * userZ;
        const opacity = isHover ? 1 : 0.36 + focusFactor * 0.64;
        const zIdx = isHover ? 40 : Math.round(5 + focusFactor * 24);

        const screenX = halfW + px - slot.width * 0.5;
        const screenY = halfH + py - slot.height * 0.5;

        el.style.transform = `translate3d(${screenX.toFixed(1)}px, ${screenY.toFixed(1)}px, 0) scale(${finalScale.toFixed(3)})`;
        el.style.opacity = opacity.toFixed(3);
        el.style.zIndex = String(zIdx);
      }

      if (nearestIdx !== centeredSlotRef.current) {
        centeredSlotRef.current = nearestIdx;
        setCenteredSlot(nearestIdx);
      }

      const zoomStillMoving = Math.abs(userZoomTargetRef.current - userZoomLiveRef.current) > 0.0015;
      const tiltStillMoving =
        Math.abs(tiltRef.current.rx) > 0.04 ||
        Math.abs(tiltRef.current.ry) > 0.04 ||
        Math.abs(1 - tiltRef.current.zoom) > 0.001;
      return isActiveMotion || zoomStillMoving || tiltStillMoving;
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

    velRef.current = { x: -3.0, y: -1.3 };
    wake();

    const ro = new ResizeObserver(() => wake());
    if (viewportRef.current) ro.observe(viewportRef.current);

    return () => {
      running = false;
      window.cancelAnimationFrame(rafId);
      ro.disconnect();
    };
  }, [slotTracks.length, stageOpen]);

  /** 多指指针按下：1 指启动拖拽（延迟捕获零误杀点击），2 指无缝进入双指捏合缩放 */
  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    if ((e.target as HTMLElement | null)?.closest('button, input, a')) return;
    setHasInteracted(true);

    activePointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (activePointersRef.current.size === 2) {
      // 双指落下 -> 立即进入捏合缩放模式（双指向内缩小、向外放大）
      const pts = Array.from(activePointersRef.current.values());
      const dist = Math.max(12, Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y));
      const midX = (pts[0].x + pts[1].x) * 0.5;
      const midY = (pts[0].y + pts[1].y) * 0.5;
      dragRef.current.active = false;
      dragRef.current.captured = false;
      setIsDraggingUI(false);
      velRef.current = { x: 0, y: 0 };
      pinchRef.current = {
        active: true,
        startDist: dist,
        startZoom: userZoomTargetRef.current,
        lastMidX: midX,
        lastMidY: midY,
        hadPinch: true,
      };
      wakeCanvasRef.current();
      return;
    }

    if (activePointersRef.current.size === 1) {
      pinchRef.current.hadPinch = false;
      dragRef.current = {
        active: true,
        captured: false,
        pointerId: e.pointerId,
        lastX: e.clientX,
        lastY: e.clientY,
        movedDist: 0,
        lastTime: performance.now(),
      };
      velRef.current = { x: 0, y: 0 };
    }
  };

  /** 多指移动：双指计算捏合倍率与中心平移，单指执行全向惯性拖拽 */
  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (activePointersRef.current.has(e.pointerId)) {
      activePointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    }

    if (pinchRef.current.active && activePointersRef.current.size >= 2) {
      const pts = Array.from(activePointersRef.current.values());
      const dist = Math.max(12, Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y));
      const midX = (pts[0].x + pts[1].x) * 0.5;
      const midY = (pts[0].y + pts[1].y) * 0.5;

      const ratio = dist / Math.max(12, pinchRef.current.startDist);
      const nextZoom = clampZoom(pinchRef.current.startZoom * ratio);
      applyZoomTarget(nextZoom);

      // 双指同时微微平移画布，手感自然跟手
      const mdx = midX - pinchRef.current.lastMidX;
      const mdy = midY - pinchRef.current.lastMidY;
      camRef.current.x += mdx / Math.max(0.45, nextZoom);
      camRef.current.y += mdy / Math.max(0.45, nextZoom);
      pinchRef.current.lastMidX = midX;
      pinchRef.current.lastMidY = midY;
      wakeCanvasRef.current();
      return;
    }

    if (!dragRef.current.active || dragRef.current.pointerId !== e.pointerId) return;
    const dx = e.clientX - dragRef.current.lastX;
    const dy = e.clientY - dragRef.current.lastY;
    dragRef.current.lastX = e.clientX;
    dragRef.current.lastY = e.clientY;
    dragRef.current.movedDist += Math.hypot(dx, dy);

    if (!dragRef.current.captured && dragRef.current.movedDist > 6) {
      dragRef.current.captured = true;
      setIsDraggingUI(true);
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        // ignore
      }
    }

    if (dragRef.current.captured) {
      const invZ = 1 / Math.max(0.48, userZoomLiveRef.current);
      const stepX = dx * invZ;
      const stepY = dy * invZ;
      camRef.current.x += stepX;
      camRef.current.y += stepY;

      velRef.current.x = velRef.current.x * 0.45 + stepX * 0.65;
      velRef.current.y = velRef.current.y * 0.45 + stepY * 0.65;
      dragRef.current.lastTime = performance.now();
      wakeCanvasRef.current();
    }
  };

  /** 多指松手：从双指平滑退回单指或进入惯性滑行 */
  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    activePointersRef.current.delete(e.pointerId);

    if (pinchRef.current.active && activePointersRef.current.size < 2) {
      pinchRef.current.active = false;
      // 若还剩 1 根手指停留在屏幕上，平滑衔接单指拖拽避免跳动
      const remaining = Array.from(activePointersRef.current.entries())[0];
      if (remaining) {
        dragRef.current = {
          active: true,
          captured: false,
          pointerId: remaining[0],
          lastX: remaining[1].x,
          lastY: remaining[1].y,
          movedDist: 20, // 刚结束缩放时不误触发点击
          lastTime: performance.now(),
        };
      }
      wakeCanvasRef.current();
      return;
    }

    if (dragRef.current.pointerId !== e.pointerId) return;
    const wasCaptured = dragRef.current.captured;
    dragRef.current.active = false;
    dragRef.current.captured = false;
    setIsDraggingUI(false);
    if (performance.now() - dragRef.current.lastTime > 90) {
      velRef.current = { x: 0, y: 0 };
    }
    if (wasCaptured) {
      wakeCanvasRef.current();
      try {
        e.currentTarget.releasePointerCapture(e.pointerId);
      } catch {
        // ignore
      }
    }
  };

  /** 桌面端：Ctrl+滚轮 / 触控板双指捏合缩放；普通双指滑动平移画布 */
  const handleWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    setHasInteracted(true);
    if (e.ctrlKey || e.metaKey) {
      e.preventDefault();
      const factor = 1 - e.deltaY * 0.0045;
      applyZoomTarget(userZoomTargetRef.current * factor);
      return;
    }
    const invZ = 1 / Math.max(0.5, userZoomLiveRef.current);
    velRef.current.x = Math.max(-36, Math.min(36, velRef.current.x - e.deltaX * 0.22 * invZ));
    velRef.current.y = Math.max(-36, Math.min(36, velRef.current.y - e.deltaY * 0.22 * invZ));
    wakeCanvasRef.current();
  };

  const handleTileClick = (track: MusicTrack) => {
    if (dragRef.current.movedDist > 9 || pinchRef.current.hadPinch) return;
    void playTrack(track, displayTracks);
    openElysiumStage();
  };

  const handleWallSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    const q = wallQuery.trim();
    if (!q) {
      setWallSearchTracks(null);
      return;
    }
    setWallSearching(true);
    try {
      const res = await searchAllSources({
        keyword: q,
        filterPlatform: 'all',
        plugins,
        subsonic,
        localTracks,
        neteaseAccount,
        qqAccount,
      });
      setWallSearchTracks(res.tracks);
      recenterCanvas();
    } finally {
      setWallSearching(false);
    }
  };

  return (
    <div className="relative flex h-full w-full flex-col overflow-hidden rounded-[26px] border border-white/10 bg-[#07080d]">
      {/* 顶部唯一悬浮玻璃控制条（移动端融合安全顶栏，零重复搜索与舞台按钮） */}
      <header className="safe-top relative z-40 flex flex-col gap-2 border-b border-white/8 bg-[#0b0d15]/84 px-3 py-2.5 backdrop-blur-xl sm:px-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setSourceModalOpen(true)}
              className="btn-3d-tactile glass-3d-dock flex h-9 items-center gap-2 rounded-full px-3.5 text-xs font-semibold text-white transition hover:border-cyan-400/50"
            >
              <span
                className="h-2 w-2 rounded-full shadow-[0_0_8px_currentColor]"
                style={{
                  backgroundColor: activeSourceMeta?.accent || '#22d3ee',
                  color: activeSourceMeta?.accent || '#22d3ee',
                }}
              />
              <span className="max-w-[120px] truncate sm:max-w-[190px]">
                {wallSearchTracks ? `画廊检索：${wallQuery}` : activeSourceMeta?.label || '切换音乐源'}
              </span>
              <ChevronDown className="h-3.5 w-3.5 text-white/60" />
            </button>

            <Button
              size="icon"
              variant="ghost"
              title="刷新当前源画布"
              disabled={discoverLoading}
              onClick={() => {
                setWallSearchTracks(null);
                setWallQuery('');
                void refreshDiscover(discoverSourceId);
              }}
              className="h-9 w-9 rounded-full border border-white/10 bg-white/[0.05] text-white/75 hover:bg-white/12 hover:text-cyan-200"
            >
              <RefreshCw className={cn('h-3.5 w-3.5', discoverLoading && 'animate-spin')} />
            </Button>

            {/* 快捷缩放微调与复位胶囊（同步反映双指捏合倍率） */}
            <div className="hidden items-center gap-0.5 rounded-full border border-white/10 bg-white/[0.05] px-1 py-0.5 sm:flex">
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

            {zoomPct !== 100 && (
              <button
                type="button"
                onClick={recenterCanvas}
                aria-label="复位画布缩放"
                className="tabular-nums flex h-9 items-center gap-1 rounded-full border border-cyan-400/35 bg-cyan-400/12 px-2.5 font-mono text-[10px] text-cyan-200 sm:hidden"
              >
                <Compass className="h-3 w-3" />
                {zoomPct}%
              </button>
            )}
          </div>

          <div className="flex flex-1 items-center justify-end gap-2">
            <form onSubmit={handleWallSearch} className="relative flex-1 max-w-[180px] sm:max-w-[240px]">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-white/45" />
              <input
                value={wallQuery}
                onChange={(e) => setWallQuery(e.target.value)}
                placeholder="搜已导音源..."
                className="h-9 w-full rounded-full border border-white/12 bg-white/[0.06] pl-8 pr-7 text-xs text-white placeholder:text-white/40 focus:border-cyan-400/55 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400/55"
              />
              {(wallQuery || wallSearchTracks) && (
                <button
                  type="button"
                  aria-label="恢复源画布"
                  onClick={() => {
                    setWallQuery('');
                    setWallSearchTracks(null);
                  }}
                  className="absolute right-2 top-1/2 -translate-y-1/2 rounded-full p-0.5 text-white/50 hover:bg-white/10 hover:text-white"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </form>

            {currentTrack && (
              <button
                type="button"
                onClick={() => openElysiumStage()}
                className="btn-3d-tactile flex h-9 shrink-0 items-center gap-1.5 rounded-full bg-white px-3.5 text-xs font-semibold text-zinc-950 shadow-md hover:bg-zinc-100"
              >
                <Sparkles className="h-3.5 w-3.5 text-sky-600" />
                <span className="hidden sm:inline">展开全屏舞台</span>
                <span className="sm:hidden">舞台</span>
              </button>
            )}
          </div>
        </div>

        {/* 快捷音乐源横滑条 */}
        <div className="no-scrollbar flex items-center gap-1.5 overflow-x-auto pb-0.5">
          {sourceOptions.map((opt) => {
            const active = !wallSearchTracks && opt.id === discoverSourceId;
            return (
              <button
                key={opt.id}
                type="button"
                onClick={() => {
                  setWallSearchTracks(null);
                  setWallQuery('');
                  void selectDiscoverSource(opt.id);
                }}
                className={cn(
                  'flex shrink-0 items-center gap-1.5 rounded-full border px-3 py-1 text-[11px] font-medium transition',
                  active
                    ? 'border-white/40 bg-white text-zinc-950 shadow-sm'
                    : 'border-white/10 bg-white/[0.04] text-white/65 hover:border-white/25 hover:text-white',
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
      </header>

      {/* ==================== 全向可拖动 + 双指缩放的 3D 动感无限画布视口 ==================== */}
      <div
        ref={viewportRef}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        onWheel={handleWheel}
        className={cn(
          'relative min-h-0 flex-1 select-none overflow-hidden touch-none',
          isDraggingUI ? 'cursor-grabbing' : 'cursor-grab',
        )}
      >
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 opacity-30"
          style={{
            backgroundImage:
              'radial-gradient(circle at 1px 1px, rgba(255,255,255,0.14) 1px, transparent 0)',
            backgroundSize: '36px 36px',
          }}
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0"
          style={{
            background: `radial-gradient(circle at 50% 48%, ${palette.primary}22 0%, rgba(7,8,13,0.12) 44%, rgba(7,8,13,0.88) 96%)`,
          }}
        />

        {wallSearching || (discoverLoading && slotTracks.length === 0) ? (
          <div className="flex h-full flex-col items-center justify-center gap-3 text-white/65">
            <Disc3 className="h-10 w-10 animate-spin text-cyan-300" />
            <p className="text-xs tracking-widest">正在编织无限立体唱片画布...</p>
          </div>
        ) : slotTracks.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center gap-3 px-6 text-center">
            <Disc3 className="h-10 w-10 text-white/35" />
            <p className="text-sm font-medium text-white/75">
              {wallSearchTracks ? '已导入的音源中未搜索到匹配唱片' : '当前音乐源暂无可展示唱片'}
            </p>
            <Button
              size="sm"
              onClick={() => {
                if (wallSearchTracks) {
                  setWallSearchTracks(null);
                  setWallQuery('');
                } else {
                  setSourceModalOpen(true);
                }
              }}
              className="rounded-full bg-white text-xs font-semibold text-zinc-950"
            >
              {wallSearchTracks ? '返回源画布' : '切换其他音乐源'}
            </Button>
          </div>
        ) : (
          <div
            ref={planeRef}
            className="absolute inset-0 will-change-transform"
            style={{ transformOrigin: '50% 50%' }}
          >
            {CANVAS_SLOTS.map((slot, i) => {
              const track = slotTracks[i];
              if (!track) return null;
              const isPlayingThis = currentTrack?.id === track.id;
              const isSpot = activeSpotSlot === i;

              return (
                <div
                  key={`${slot.slotIndex}_${track.id}`}
                  ref={(el) => {
                    tileElsRef.current[i] = el;
                  }}
                  onMouseEnter={() => setHoveredSlot(i)}
                  onMouseLeave={() => setHoveredSlot((prev) => (prev === i ? null : prev))}
                  onClick={() => handleTileClick(track)}
                  style={{
                    width: slot.width,
                    height: slot.height,
                    boxShadow: isSpot
                      ? `0 24px 56px -10px rgba(0,0,0,0.9), 0 0 38px ${palette.primary}66`
                      : '0 12px 28px rgba(0,0,0,0.58)',
                  }}
                  className={cn(
                    'group absolute left-0 top-0 overflow-hidden rounded-[22px] border bg-zinc-950 will-change-transform transition-[border-color,box-shadow] duration-300',
                    isSpot
                      ? 'border-white/60 ring-1 ring-sky-300/65'
                      : 'border-white/12 hover:border-white/35',
                  )}
                >
                  <TrackArtwork
                    src={track.artworkUrl}
                    alt={track.title}
                    className="pointer-events-none h-full w-full"
                    imgClassName={cn(
                      'transition-transform duration-500',
                      isSpot ? 'scale-105 brightness-110' : 'brightness-[0.82]',
                    )}
                  />

                  <span className="tabular-nums pointer-events-none absolute left-2.5 top-2.5 rounded-md bg-black/55 px-1.5 py-0.5 font-mono text-[9px] text-white/80 backdrop-blur-md">
                    {String((slot.trackOffset % displayTracks.length) + 1).padStart(2, '0')}
                  </span>

                  {isPlayingThis && isPlaying && (
                    <span className="pointer-events-none absolute right-2.5 top-2.5 flex h-6 w-6 items-center justify-center rounded-full bg-sky-400 text-zinc-950 shadow-lg">
                      <Waves className="h-3.5 w-3.5 animate-pulse" />
                    </span>
                  )}

                  <div className="pointer-events-none absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/92 via-black/48 to-transparent p-3 pt-9">
                    <p className="truncate text-xs font-bold text-white sm:text-sm">{track.title}</p>
                    <p className="truncate text-[10px] text-white/65">{track.artist}</p>
                  </div>

                  {isSpot && (
                    <button
                      type="button"
                      aria-label={`播放 ${track.title} 并进入全屏舞台`}
                      onPointerDown={(e) => e.stopPropagation()}
                      onClick={(e) => {
                        e.stopPropagation();
                        void playTrack(track, displayTracks);
                        openElysiumStage();
                      }}
                      className="btn-3d-tactile absolute right-2.5 bottom-2.5 flex h-8 w-8 items-center justify-center rounded-full bg-white text-zinc-950 shadow-xl transition hover:scale-110"
                    >
                      <Play className="ml-0.5 h-3.5 w-3.5 fill-current" />
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        )}

        {/* 首次进入动态手势指引浮标 */}
        <AnimatePresence>
          {!hasInteracted && slotTracks.length > 0 && (
            <motion.div
              initial={{ opacity: 0, y: -8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -10 }}
              className="pointer-events-none absolute left-1/2 top-3.5 z-30 -translate-x-1/2"
            >
              <div className="glass-3d-dock flex items-center gap-1.5 whitespace-nowrap rounded-full px-3.5 py-1.5 text-[11px] text-white/85">
                <Move className="h-3.5 w-3.5 text-cyan-300" />
                <span>单指拖拽浏览 · 双指捏合缩放 · 轻点进舞台</span>
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        {/* 底部悬浮中心聚光唱片快捷选歌胶囊 */}
        {spotlightTrack && (
          <div
            onPointerDown={(e) => e.stopPropagation()}
            className="pointer-events-none absolute inset-x-3 bottom-3.5 z-30 flex justify-center"
          >
            <motion.div
              key={spotlightTrack.id}
              initial={{ opacity: 0, y: 8, scale: 0.96 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              transition={{ duration: 0.2, ease: 'easeOut' }}
              className="glass-3d-dock pointer-events-auto flex max-w-md items-center gap-3 rounded-full py-1.5 pl-2 pr-2 shadow-2xl"
            >
              <TrackArtwork
                src={spotlightTrack.artworkUrl}
                alt={spotlightTrack.title}
                className="h-10 w-10 shrink-0 rounded-full ring-1 ring-white/25"
              />
              <div className="min-w-0 flex-1 pr-1">
                <p className="truncate text-xs font-bold text-white">{spotlightTrack.title}</p>
                <p className="truncate text-[10px] text-white/60">
                  {spotlightTrack.artist} · {spotlightTrack.sourceName}
                </p>
              </div>
              <button
                type="button"
                onPointerDown={(e) => e.stopPropagation()}
                onClick={() => {
                  void playTrack(spotlightTrack, displayTracks);
                  openElysiumStage();
                }}
                className="btn-3d-tactile flex h-8 shrink-0 items-center gap-1 rounded-full bg-white px-3.5 text-[11px] font-bold text-zinc-950 hover:bg-zinc-200"
              >
                <Play className="h-3 w-3 fill-current" />
                播放
              </button>
            </motion.div>
          </div>
        )}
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
              选择任意平台热榜、已导入插件或已同步的个人 QQ / 网易云歌单，立即重绘整片无限画布
            </DialogDescription>
          </DialogHeader>

          <div className="grid max-h-[60vh] grid-cols-1 gap-2 overflow-y-auto pr-1 sm:grid-cols-2">
            {sourceOptions.map((opt) => {
              const active = !wallSearchTracks && opt.id === discoverSourceId;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => {
                    setWallSearchTracks(null);
                    setWallQuery('');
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
