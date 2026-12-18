import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  Check,
  Compass,
  Disc3,
  Move,
  Play,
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
import { useLinseStore } from '@/store/useLinseStore';
import type { MusicTrack } from '@/types/music';
import { cn } from '@/lib/utils';

/** 无限画布周期拓扑配置（8×8 = 64 个无缝环绕立体唱片位，缩至 50% 全景也铺满全屏零留白，且间距充裕互不重叠） */
const COLS = 8;
const ROWS = 8;
const CELL_W = 232;
const CELL_H = 232;
const PERIOD_X = COLS * CELL_W;
const PERIOD_Y = ROWS * CELL_H;
const TOTAL_SLOTS = COLS * ROWS;
const MIN_ZOOM = 0.5;
const MAX_ZOOM = 1.55;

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

/** 预生成错落有机尺寸与深度的 64 个周期画布坐标槽（留足呼吸间隙，绝不挤压互挡） */
const CANVAS_SLOTS: CanvasSlot[] = (() => {
  const shapes: Array<[number, number, number]> = [
    [176, 176, 1.08],
    [156, 184, 0.96],
    [184, 152, 1.04],
    [164, 164, 0.94],
    [172, 172, 1.05],
    [154, 178, 0.98],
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
  const qishuiAccount = useLinseStore((s) => s.qishuiAccount);
  const palette = useLinseStore((s) => s.palette);

  const selectDiscoverSource = useLinseStore((s) => s.selectDiscoverSource);
  const refreshDiscover = useLinseStore((s) => s.refreshDiscover);
  const playTrack = useLinseStore((s) => s.playTrack);
  const openElysiumStage = useLinseStore((s) => s.openElysiumStage);

  const [sourceModalOpen, setSourceModalOpen] = useState(false);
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

  // 原生 Touch 引擎（彻底杜绝安卓 WebView PointerEvent 残留幽灵手指导致缩放后滑不动/卡顿！）
  const pinchRef = useRef({
    active: false,
    startDist: 1,
    startZoom: 1,
    lastMidX: 0,
    lastMidY: 0,
    hadPinch: false,
    cooldownUntil: 0,
  });
  const dragRef = useRef({
    active: false,
    mode: 'none' as 'none' | 'touch' | 'mouse',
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

  // 首次手势引导浮标 3.2 秒后自动淡出，不长期遮挡唱片
  useEffect(() => {
    if (hasInteracted) return;
    const t = window.setTimeout(() => setHasInteracted(true), 3200);
    return () => window.clearTimeout(t);
  }, [hasInteracted]);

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

  const activeSpotSlot = hoveredSlot !== null ? hoveredSlot : centeredSlot;
  const spotlightTrack = slotTracks[activeSpotSlot] || displayTracks[0] || null;

  // 切换音乐源后立即唤醒画布重排，杜绝新节点堆叠在左上角 (0,0) 的空白异常
  useEffect(() => {
    wakeCanvasRef.current();
  }, [discoverSourceId, displayTracks]);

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

      // 速度转换为屏幕视觉像素，确保 50% 缩小时不乱飞、155% 放大时跟手不飘移
      const screenSpeedX = velRef.current.x * userZ;
      const screenSpeedY = velRef.current.y * userZ;
      const speedMag = Math.hypot(screenSpeedX, screenSpeedY);
      const isActiveMotion = dragRef.current.active || pinchRef.current.active || speedMag > 0.12;
      if (isActiveMotion && !prefersReduced) {
        frameTime += 0.016;
      }

      const targetRy = pinchRef.current.active ? 0 : Math.max(-7, Math.min(7, screenSpeedX * 0.24));
      const targetRx = pinchRef.current.active ? 0 : Math.max(-6, Math.min(6, -screenSpeedY * 0.24));
      const targetDynZoom = pinchRef.current.active
        ? 1
        : dragRef.current.active
          ? 0.985
          : Math.max(0.96, 1 - Math.min(0.035, speedMag * 0.0014));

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
        const focusFactor = Math.pow(1 - normDist, 1.45);

        const baseScale = isHover
          ? 1.08
          : 0.84 + focusFactor * 0.16 * Math.min(1.04, slot.depth);
        const finalScale = baseScale * userZ;
        const minEdgeOpacity = userZ < 0.78 ? 0.64 : 0.44;
        const opacity = isHover ? 1 : minEdgeOpacity + focusFactor * (1 - minEdgeOpacity);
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

  /** 原生 Touch 手势：始终以系统真实 e.touches 为准，彻底根治缩放后幽灵触点卡死拖动！ */
  const handleTouchStart = (e: React.TouchEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement | null)?.closest('[data-canvas-ui="true"]')) return;
    setHasInteracted(true);
    const touches = e.touches;

    if (touches.length >= 2) {
      const t0 = touches[0];
      const t1 = touches[1];
      const dist = Math.max(12, Math.hypot(t1.clientX - t0.clientX, t1.clientY - t0.clientY));
      dragRef.current.active = false;
      dragRef.current.mode = 'none';
      setIsDraggingUI(false);
      velRef.current = { x: 0, y: 0 };
      pinchRef.current = {
        active: true,
        startDist: dist,
        startZoom: userZoomTargetRef.current,
        lastMidX: (t0.clientX + t1.clientX) * 0.5,
        lastMidY: (t0.clientY + t1.clientY) * 0.5,
        hadPinch: true,
        cooldownUntil: performance.now() + 260,
      };
      wakeCanvasRef.current();
      return;
    }

    if (touches.length === 1) {
      const t0 = touches[0];
      pinchRef.current.active = false;
      pinchRef.current.hadPinch = false;
      dragRef.current = {
        active: true,
        mode: 'touch',
        lastX: t0.clientX,
        lastY: t0.clientY,
        movedDist: 0,
        lastTime: performance.now(),
      };
      velRef.current = { x: 0, y: 0 };
    }
  };

  const handleTouchMove = (e: React.TouchEvent<HTMLDivElement>) => {
    const touches = e.touches;

    if (touches.length >= 2) {
      const t0 = touches[0];
      const t1 = touches[1];
      const dist = Math.max(12, Math.hypot(t1.clientX - t0.clientX, t1.clientY - t0.clientY));
      const midX = (t0.clientX + t1.clientX) * 0.5;
      const midY = (t0.clientY + t1.clientY) * 0.5;

      if (!pinchRef.current.active) {
        pinchRef.current = {
          active: true,
          startDist: dist,
          startZoom: userZoomTargetRef.current,
          lastMidX: midX,
          lastMidY: midY,
          hadPinch: true,
          cooldownUntil: performance.now() + 260,
        };
        dragRef.current.active = false;
        velRef.current = { x: 0, y: 0 };
        return;
      }

      const ratio = dist / Math.max(12, pinchRef.current.startDist);
      const nextZoom = clampZoom(pinchRef.current.startZoom * ratio);
      applyZoomTarget(nextZoom);

      // 双指同时平移画布，与指尖保持 1:1 比例跟手
      const invZ = 1 / Math.max(0.48, nextZoom);
      camRef.current.x += (midX - pinchRef.current.lastMidX) * invZ;
      camRef.current.y += (midY - pinchRef.current.lastMidY) * invZ;
      pinchRef.current.lastMidX = midX;
      pinchRef.current.lastMidY = midY;
      pinchRef.current.cooldownUntil = performance.now() + 260;
      wakeCanvasRef.current();
      return;
    }

    if (touches.length === 1) {
      const t0 = touches[0];
      // 从双指切回单指瞬间重新锚定坐标，无缝接续拖动零跳变
      if (pinchRef.current.active || !dragRef.current.active || dragRef.current.mode !== 'touch') {
        pinchRef.current.active = false;
        dragRef.current = {
          active: true,
          mode: 'touch',
          lastX: t0.clientX,
          lastY: t0.clientY,
          movedDist: 24, // 刚结束缩放时不误触发点击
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

      if (dragRef.current.movedDist > 5) {
        setIsDraggingUI(true);
        const invZ = 1 / Math.max(0.48, userZoomLiveRef.current);
        const stepX = dx * invZ;
        const stepY = dy * invZ;
        camRef.current.x += stepX;
        camRef.current.y += stepY;

        const maxWorldVel = 34 * invZ;
        velRef.current.x = Math.max(-maxWorldVel, Math.min(maxWorldVel, velRef.current.x * 0.45 + stepX * 0.58));
        velRef.current.y = Math.max(-maxWorldVel, Math.min(maxWorldVel, velRef.current.y * 0.45 + stepY * 0.58));
        dragRef.current.lastTime = performance.now();
        wakeCanvasRef.current();
      }
    }
  };

  const handleTouchEnd = (e: React.TouchEvent<HTMLDivElement>) => {
    const touches = e.touches;
    if (touches.length >= 2) return;

    if (touches.length === 1) {
      // 双指抬起一根 -> 平滑无缝转单指拖动，零卡顿
      const t0 = touches[0];
      pinchRef.current.active = false;
      pinchRef.current.cooldownUntil = performance.now() + 260;
      dragRef.current = {
        active: true,
        mode: 'touch',
        lastX: t0.clientX,
        lastY: t0.clientY,
        movedDist: 24,
        lastTime: performance.now(),
      };
      velRef.current = { x: 0, y: 0 };
      wakeCanvasRef.current();
      return;
    }

    // 所有手指全部离开：彻底清空全部状态，绝无幽灵触点残留！
    pinchRef.current.active = false;
    dragRef.current.active = false;
    dragRef.current.mode = 'none';
    setIsDraggingUI(false);
    if (performance.now() - dragRef.current.lastTime > 95) {
      velRef.current = { x: 0, y: 0 };
    }
    wakeCanvasRef.current();
  };

  /** 桌面端鼠标拖拽（与移动端原生 Touch 完全解耦，互不冲突） */
  const handleMouseDown = (e: React.MouseEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    if ((e.target as HTMLElement | null)?.closest('[data-canvas-ui="true"]')) return;
    setHasInteracted(true);
    dragRef.current = {
      active: true,
      mode: 'mouse',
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
      setIsDraggingUI(true);
      const invZ = 1 / Math.max(0.48, userZoomLiveRef.current);
      const stepX = dx * invZ;
      const stepY = dy * invZ;
      camRef.current.x += stepX;
      camRef.current.y += stepY;
      velRef.current.x = velRef.current.x * 0.45 + stepX * 0.58;
      velRef.current.y = velRef.current.y * 0.45 + stepY * 0.58;
      dragRef.current.lastTime = performance.now();
      wakeCanvasRef.current();
    }
  };

  const handleMouseUp = () => {
    if (dragRef.current.mode !== 'mouse') return;
    dragRef.current.active = false;
    dragRef.current.mode = 'none';
    setIsDraggingUI(false);
    if (performance.now() - dragRef.current.lastTime > 95) {
      velRef.current = { x: 0, y: 0 };
    }
    wakeCanvasRef.current();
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
    velRef.current.x = Math.max(-36 * invZ, Math.min(36 * invZ, velRef.current.x - e.deltaX * 0.22 * invZ));
    velRef.current.y = Math.max(-36 * invZ, Math.min(36 * invZ, velRef.current.y - e.deltaY * 0.22 * invZ));
    wakeCanvasRef.current();
  };

  const handleTileClick = (track: MusicTrack) => {
    if (dragRef.current.movedDist > 9 || performance.now() < pinchRef.current.cooldownUntil) return;
    void playTrack(track, displayTracks);
    openElysiumStage();
  };

  return (
    <div className="relative flex h-full w-full flex-col overflow-hidden bg-[#07080d] lg:rounded-[26px] lg:border lg:border-white/10">
      {/* ==================== 全屏无刘海 · 全向可拖动 + 双指缩放 3D 动感无限画布 ==================== */}
      <div
        ref={viewportRef}
        onTouchStart={handleTouchStart}
        onTouchMove={handleTouchMove}
        onTouchEnd={handleTouchEnd}
        onTouchCancel={handleTouchEnd}
        onMouseDown={handleMouseDown}
        onMouseMove={handleMouseMove}
        onMouseUp={handleMouseUp}
        onMouseLeave={handleMouseUp}
        onWheel={handleWheel}
        className={cn(
          'relative min-h-0 flex-1 select-none overflow-hidden touch-none',
          isDraggingUI ? 'cursor-grabbing' : 'cursor-grab',
        )}
      >
        {/* 顶部无背景浮空切换源微胶囊（自动避开手机状态栏安全区，唱片无缝铺满全屏） */}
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
                    'flex shrink-0 items-center gap-1.5 rounded-full border px-3 py-1 text-[11px] font-medium backdrop-blur-xl transition',
                    active
                      ? 'border-white/45 bg-white/92 text-zinc-950 shadow-[0_6px_18px_rgba(0,0,0,0.45)]'
                      : 'border-white/12 bg-black/45 text-white/75 hover:border-white/30 hover:text-white',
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
                  key={slot.slotIndex}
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
                      onClick={(e) => {
                        e.stopPropagation();
                        if (dragRef.current.movedDist > 9 || performance.now() < pinchRef.current.cooldownUntil) {
                          return;
                        }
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

        {/* 首次进入动态手势指引浮标（3.2 秒自动淡出，精准避开顶部状态栏与换源胶囊） */}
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
                <span>单指拖拽浏览 · 双指捏合缩放 · 轻点进舞台</span>
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        {/* 底部悬浮中心聚光唱片快捷选歌胶囊 */}
        {spotlightTrack && (
          <div
            data-canvas-ui="true"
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
