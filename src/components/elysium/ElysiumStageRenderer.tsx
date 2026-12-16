import { useEffect, useMemo, useRef } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { Headphones, Music2, Sparkles } from 'lucide-react';
import { SpatialAlbumJewel } from '@/components/folia/SpatialAlbumJewel';
import { TrackArtwork } from '@/components/folia/TrackArtwork';
import type { ElysiumFilter, ElysiumMode, LyricLine, MusicTrack } from '@/types/music';
import { cn } from '@/lib/utils';

interface ElysiumStageRendererProps {
  mode: ElysiumMode;
  filter: ElysiumFilter;
  track: MusicTrack;
  isPlaying: boolean;
  lines: LyricLine[];
  currentTimeMs: number;
  showTranslation: boolean;
  sourceLabel: string;
  onSeekMs: (ms: number) => void;
}

const FILTER_LABELS: Record<ElysiumFilter, { tag: string; quote: string }> = {
  ai_dark: { tag: 'AI 流体暗调', quote: '流体与旋律一同漫过屏幕，只剩声音本身。' },
  sea_mist: { tag: '海雾暗涌', quote: '午夜的车窗外一片深蓝，声波在空间里折射。' },
  indigo_star: { tag: '靛青星屑', quote: '星尘落在音轨之间，把每一秒都拉得很长。' },
  monet: { tag: '莫奈光影', quote: '湖面的薄雾与霓虹交叠，旋律在空气里显影。' },
  amber_dusk: { tag: '琥珀余晖', quote: '暮色漫过黑胶纹路，余温停在副歌中央。' },
};

function formatShortTime(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${m}:${String(r).padStart(2, '0')}`;
}

/** 按单行字符视觉长度自适应字号，杜绝长英文/中文歌词在手机窄屏上溢出截断 */
function getAdaptiveLyricFontSize(text: string, variant: 'wave' | 'hud' | 'chaos' = 'wave'): string {
  const len = text.trim().length;
  if (variant === 'hud') {
    if (len <= 10) return 'clamp(1.65rem, 6.8vw, 3.4rem)';
    if (len <= 22) return 'clamp(1.3rem, 5.2vw, 2.65rem)';
    if (len <= 38) return 'clamp(1.08rem, 4.2vw, 2.05rem)';
    return 'clamp(0.95rem, 3.6vw, 1.65rem)';
  }
  if (len <= 10) return 'clamp(1.7rem, 7vw, 3.45rem)';
  if (len <= 22) return 'clamp(1.35rem, 5.4vw, 2.75rem)';
  if (len <= 38) return 'clamp(1.12rem, 4.3vw, 2.15rem)';
  return 'clamp(0.98rem, 3.8vw, 1.7rem)';
}

/** 将单行歌词按中/英文自然切分成主段 + 纵排冲击词（对长英文自动保护防溢出） */
function splitKineticPhrase(text: string): { main: string; vertical: string; tail: string } {
  const clean = text.trim();
  if (!clean) return { main: '', vertical: '', tail: '' };

  if (/\s+/.test(clean)) {
    const words = clean.split(/\s+/);
    // 超长英文句保留完整换行主句 + 极短纵排修饰词，绝不挤出屏幕右侧
    if (clean.length > 34) {
      return {
        main: words.slice(0, -1).join(' '),
        vertical: '',
        tail: words[words.length - 1],
      };
    }
    if (words.length >= 3) {
      const candidateVert = words[words.length - 2];
      return {
        main: words.slice(0, -2).join(' '),
        vertical: candidateVert.length <= 7 ? candidateVert : '',
        tail: candidateVert.length <= 7 ? words[words.length - 1] : words.slice(-2).join(' '),
      };
    }
    return { main: words[0], vertical: words[1]?.length <= 6 ? words[1] : '', tail: words[1]?.length > 6 ? words[1] : '' };
  }

  const chars = Array.from(clean);
  if (chars.length <= 4) {
    return { main: clean, vertical: '', tail: '' };
  }
  const pivot = Math.max(2, Math.floor(chars.length * 0.62));
  return {
    main: chars.slice(0, pivot).join(''),
    vertical: chars.slice(pivot, pivot + 2).join(''),
    tail: chars.slice(pivot + 2).join(''),
  };
}

/** 逐字扫光高亮 */
function SweepChars({ line, currentTimeMs, glowClass }: { line: LyricLine; currentTimeMs: number; glowClass: string }) {
  if (!line.words || line.words.length === 0) {
    return <span className={glowClass}>{line.text}</span>;
  }
  return (
    <span className="inline-flex flex-wrap justify-center">
      {line.words.map((w, i) => {
        const p = Math.max(0, Math.min(1, (currentTimeMs - w.startMs) / Math.max(120, w.durationMs)));
        const lit = p > 0.05;
        return (
          <span
            key={`${w.startMs}_${i}`}
            className={cn(
              'inline-block transition-[color,transform,opacity] duration-150',
              lit ? cn('text-white', glowClass) : 'text-white/40',
            )}
            style={{
              transform: lit ? `translateY(${(-3 * p).toFixed(1)}px) scale(${(1 + 0.06 * p).toFixed(3)})` : 'none',
            }}
          >
            {w.text === ' ' ? '\u00A0' : w.text}
          </span>
        );
      })}
    </span>
  );
}

/**
 * 乐土五大演出视觉引擎：
 * 1. hud_kinetic：抖音视频 1《Running in the dark》同款暗调取景框 HUD + 横竖交错 RGB 色散巨幕文字 PV
 * 2. mirror_chaos：抖音视频 2《短发女孩》同款「镜台 · 混乱」多景深巨字层叠 + 霓虹逐字扫光
 * 3. chorus_bubble：抖音视频 2 后半同款「群唱」左右交错立体气泡对话歌词 + 头像与时间戳
 * 4. pendolo：3D 旋转黑胶星轨 + 弧形词幕
 * 5. tilt：3D 空间斜切透视词墙
 */
export function ElysiumStageRenderer({
  mode,
  filter,
  track,
  isPlaying,
  lines,
  currentTimeMs,
  showTranslation,
  sourceLabel,
  onSeekMs,
}: ElysiumStageRendererProps) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const lineRefs = useRef<Array<HTMLButtonElement | null>>([]);

  const activeIndex = useMemo(() => {
    if (lines.length === 0) return -1;
    let idx = 0;
    for (let i = 0; i < lines.length; i += 1) {
      if (currentTimeMs >= lines[i].timeMs - 140) idx = i;
      else break;
    }
    return idx;
  }, [lines, currentTimeMs]);

  useEffect(() => {
    if (activeIndex < 0) return;
    const box = scrollRef.current;
    const el = lineRefs.current[activeIndex];
    if (!box || !el) return;
    box.scrollTo({
      top: Math.max(0, el.offsetTop - box.clientHeight * 0.42 + el.clientHeight * 0.5),
      behavior: 'smooth',
    });
  }, [activeIndex, mode]);

  const activeLine = activeIndex >= 0 ? lines[activeIndex] : null;
  const prevLine = activeIndex > 0 ? lines[activeIndex - 1] : null;
  const nextLine = activeIndex >= 0 && activeIndex + 1 < lines.length ? lines[activeIndex + 1] : null;
  const next2Line = activeIndex >= 0 && activeIndex + 2 < lines.length ? lines[activeIndex + 2] : null;
  const filterMeta = FILTER_LABELS[filter] || FILTER_LABELS.ai_dark;

  // ============== 模式 0（默认）：流体 · 冰蓝逐字波浪发光（自适应字号防超框 + 零滤镜闪烁） ==============
  if (mode === 'fluid_wave') {
    const words = activeLine?.words || [];
    const activeText = activeLine?.text || track.title;
    const fallbackChars = Array.from(activeText);
    const adaptiveFont = getAdaptiveLyricFontSize(activeText, 'wave');

    return (
      <div className="relative flex h-full w-full flex-col items-center justify-center overflow-hidden px-5 sm:px-8">
        <AnimatePresence mode="wait">
          <motion.div
            key={activeLine ? `${activeLine.timeMs}_${activeIndex}` : track.id}
            initial={{ opacity: 0, y: 14, scale: 0.97 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -12, scale: 1.02 }}
            transition={{ duration: 0.28, ease: 'easeOut' }}
            className="relative z-20 mx-auto w-full max-w-[min(92vw,54rem)] text-center"
          >
            <div
              style={{ fontSize: adaptiveFont, lineHeight: 1.32 }}
              className="inline-flex max-w-full flex-wrap items-baseline justify-center gap-x-[0.08em] gap-y-1.5 break-words font-extrabold tracking-[0.04em]"
            >
              {words.length > 0
                ? words.map((w, idx) => {
                    const progress = Math.max(
                      0,
                      Math.min(1, (currentTimeMs - w.startMs) / Math.max(130, w.durationMs)),
                    );
                    const isLit = progress > 0.04;
                    const waveY = isLit
                      ? -Math.sin(progress * Math.PI) * 7 - Math.sin((idx + 0.6) * 0.9) * 2.5
                      : Math.sin(idx * 0.7) * 1.2;
                    const waveRot = isLit ? Math.sin((idx - 1) * 0.85) * 2.4 * progress : 0;
                    const scale = isLit ? 1 + 0.09 * Math.sin(Math.min(1, progress) * Math.PI * 0.75) : 0.97;

                    if (/^\s+$/.test(w.text)) {
                      return (
                        <span key={`${w.startMs}_${idx}`} className="inline-block w-[0.28em]">
                          {' '}
                        </span>
                      );
                    }

                    return (
                      <span
                        key={`${w.startMs}_${idx}`}
                        className="inline-block max-w-full break-words transition-[transform,color] duration-150 will-change-transform"
                        style={{
                          transform: `translateY(${waveY.toFixed(1)}px) rotate(${waveRot.toFixed(1)}deg) scale(${scale.toFixed(3)})`,
                          color: isLit ? '#d4f3ff' : 'rgba(232, 238, 245, 0.82)',
                          textShadow: isLit
                            ? '0 0 18px rgba(123, 216, 255, 0.92), 0 0 36px rgba(77, 182, 255, 0.55)'
                            : '0 2px 12px rgba(0, 0, 0, 0.35)',
                        }}
                      >
                        {w.text}
                      </span>
                    );
                  })
                : fallbackChars.map((ch, idx) => (
                    <span
                      key={`${ch}_${idx}`}
                      className="inline-block text-[#d4f3ff]"
                      style={{
                        transform: `translateY(${(Math.sin(idx * 0.85) * 4).toFixed(1)}px)`,
                        textShadow:
                          '0 0 18px rgba(123, 216, 255, 0.85), 0 0 38px rgba(77, 182, 255, 0.45)',
                      }}
                    >
                      {ch === ' ' ? '\u00A0' : ch}
                    </span>
                  ))}
            </div>

            {showTranslation && activeLine?.translation && (
              <p className="mx-auto mt-3.5 max-w-[88vw] break-words text-sm font-semibold tracking-wider text-sky-100/92 drop-shadow-[0_2px_10px_rgba(0,0,0,0.65)] sm:text-lg">
                {activeLine.translation}
              </p>
            )}

            {!activeLine && (
              <p className="mt-3 text-xs tracking-[0.2em] text-white/50">
                {track.artist} · {sourceLabel}
              </p>
            )}
          </motion.div>
        </AnimatePresence>

        {/* 底部居中双行微距预告词 */}
        <div className="pointer-events-none absolute bottom-12 inset-x-5 z-20 flex flex-col items-center">
          <div className="max-w-[90vw] rounded-2xl bg-[radial-gradient(ellipse_at_center,rgba(0,0,0,0.42)_0%,transparent_75%)] px-5 py-2 text-center">
            <p className="truncate text-xs font-medium tracking-wide text-white/60">
              {nextLine?.text || prevLine?.text || `${track.title} · ${track.artist}`}
            </p>
            {next2Line && (
              <p className="mt-0.5 truncate text-[11px] tracking-wide text-white/38">
                {next2Line.text}
              </p>
            )}
          </div>
        </div>
      </div>
    );
  }

  // ============== 模式 1：海雾 HUD · 横竖交错 RGB 色散文字 PV（视频 1 同款） ==============
  if (mode === 'hud_kinetic') {
    const split = splitKineticPhrase(activeLine?.text || track.title);
    return (
      <div className="spatial-stage relative flex h-full w-full flex-col items-center justify-center overflow-hidden px-6 py-12">
        {/* 四角极细取景框标尺 L 括号与 + 准星 */}
        <div aria-hidden="true" className="pointer-events-none absolute inset-4 z-20 sm:inset-7">
          <span className="absolute left-0 top-0 h-5 w-5 border-l border-t border-white/55" />
          <span className="absolute right-0 top-0 h-5 w-5 border-r border-t border-white/55" />
          <span className="absolute bottom-0 left-0 h-5 w-5 border-b border-l border-white/55" />
          <span className="absolute bottom-0 right-0 h-5 w-5 border-b border-r border-white/55" />
          <span className="absolute left-1/2 top-0 -translate-x-1/2 font-mono text-[10px] text-white/35">+</span>
          <span className="absolute bottom-0 left-1/2 -translate-x-1/2 font-mono text-[10px] text-white/35">+</span>
        </div>

        {/* 左侧竖排 HUD 标签：[ THEME ] 海雾暗涌 BUILT-IN */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute left-3 top-1/2 z-20 hidden -translate-y-1/2 select-none font-mono text-[10px] tracking-[0.26em] text-white/50 sm:block"
          style={{ writingMode: 'vertical-rl' }}
        >
          [ THEME ] {filterMeta.tag} · BUILT-IN
        </div>

        {/* 右上氛围短句 */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute right-6 top-16 z-20 hidden max-w-[230px] text-right text-[11px] leading-relaxed text-white/55 md:block"
        >
          {filterMeta.quote}
        </div>

        {/* 空间斜纹装饰方框 */}
        <div
          aria-hidden="true"
          className="hud-hatch-panel pointer-events-none absolute left-[12%] top-[22%] h-24 w-24 rotate-12 opacity-60 sm:h-32 sm:w-32"
        />
        <div
          aria-hidden="true"
          className="hud-hatch-panel pointer-events-none absolute bottom-[24%] right-[12%] h-20 w-28 -rotate-6 opacity-50 sm:h-28 sm:w-36"
        />

        {/* 核心横竖 90° 交错 RGB 色散巨幕歌词（严格限制在视口内，长英文绝不截断溢出） */}
        <AnimatePresence mode="wait">
          <motion.div
            key={activeLine ? `${activeLine.timeMs}_${activeIndex}` : track.id}
            initial={{ opacity: 0, scale: 0.93, y: 18 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 1.04, y: -14 }}
            transition={{ type: 'spring', stiffness: 260, damping: 26 }}
            className="relative z-20 mx-auto flex w-full max-w-[min(90vw,54rem)] flex-col items-center justify-center px-2 text-center"
          >
            {/* 前一行淡影回声 */}
            {prevLine && (
              <p className="mb-3 max-w-[84vw] truncate text-xs tracking-[0.14em] text-white/30 uppercase sm:text-sm">
                {prevLine.text}
              </p>
            )}

            <div className="relative flex w-full max-w-full items-center justify-center gap-2.5 sm:gap-5">
              <div
                style={{ fontSize: getAdaptiveLyricFontSize(activeLine?.text || track.title, 'hud'), lineHeight: 1.24 }}
                className="elysium-rgb-glow min-w-0 max-w-full break-words font-black tracking-tight text-white [text-wrap:balance]"
              >
                {split.main}
              </div>

              {split.vertical && (
                <motion.div
                  initial={{ opacity: 0, y: -12 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ delay: 0.06, type: 'spring', stiffness: 280, damping: 24 }}
                  className="elysium-rgb-glow shrink-0 border-l border-white/35 pl-2 text-xl font-extrabold tracking-widest text-cyan-100 sm:text-3xl lg:text-4xl"
                  style={{ writingMode: 'vertical-rl' }}
                >
                  {split.vertical}
                </motion.div>
              )}
            </div>

            {split.tail && (
              <motion.div
                initial={{ opacity: 0, x: 16 }}
                animate={{ opacity: 1, x: 0 }}
                transition={{ delay: 0.1, duration: 0.25 }}
                style={{ fontSize: getAdaptiveLyricFontSize(activeLine?.text || track.title, 'hud') }}
                className="elysium-rgb-glow mt-1.5 max-w-[86vw] break-words font-bold tracking-wide text-white/95"
              >
                {split.tail}
              </motion.div>
            )}

            {showTranslation && activeLine?.translation && (
              <p className="mx-auto mt-3.5 max-w-[88vw] break-words text-sm font-semibold tracking-wider text-cyan-100/92 drop-shadow-[0_2px_10px_rgba(0,0,0,0.65)] sm:text-base">
                {activeLine.translation}
              </p>
            )}

            {!activeLine && (
              <p className="mt-3 text-xs tracking-widest text-white/50">
                {track.artist} · {sourceLabel}
              </p>
            )}
          </motion.div>
        </AnimatePresence>

        {/* 底部居中下一句预告字幕 */}
        <div className="pointer-events-none absolute bottom-12 inset-x-5 z-20 flex flex-col items-center gap-1 text-center">
          {nextLine && (
            <p className="max-w-[86vw] truncate text-xs text-white/45">{nextLine.text}</p>
          )}
        </div>
      </div>
    );
  }

  // ============== 模式 2：镜台 · 混乱（视频 2 前半同款：多景深巨字层叠 + 霓虹扫光） ==============
  if (mode === 'mirror_chaos') {
    const bgEchoA = prevLine?.text || track.title;
    const bgEchoB = nextLine?.text || track.artist;

    return (
      <div className="spatial-stage relative flex h-full w-full flex-col items-center justify-center overflow-hidden px-6">
        {/* 远景层：巨型半透明斜置歌词倒影 */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 z-10 flex flex-col justify-between overflow-hidden px-4 py-16 select-none"
        >
          <motion.p
            key={`echoA_${activeIndex}`}
            initial={{ opacity: 0, x: -30 }}
            animate={{ opacity: 0.14, x: 0 }}
            transition={{ duration: 0.6 }}
            className="max-w-[90%] truncate text-5xl font-black tracking-tighter text-violet-200 blur-[2px] sm:text-7xl lg:text-8xl"
            style={{ transform: 'translateZ(-140px) rotate(-4deg)' }}
          >
            {bgEchoA}
          </motion.p>
          <motion.p
            key={`echoB_${activeIndex}`}
            initial={{ opacity: 0, x: 30 }}
            animate={{ opacity: 0.12, x: 0 }}
            transition={{ duration: 0.6 }}
            className="self-end max-w-[90%] truncate text-right text-5xl font-black tracking-tighter text-cyan-200 blur-[2.5px] sm:text-7xl lg:text-8xl"
            style={{ transform: 'translateZ(-160px) rotate(3deg)' }}
          >
            {bgEchoB}
          </motion.p>
        </div>

        {/* 前景层：自适应字号 + 薰衣草紫/青光逐词扫过（无 filter blur 闪烁） */}
        <AnimatePresence mode="wait">
          <motion.div
            key={activeLine ? `${activeLine.timeMs}_${activeIndex}` : track.id}
            initial={{ opacity: 0, scale: 0.92, y: 20 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 1.05, y: -16 }}
            transition={{ type: 'spring', stiffness: 260, damping: 25 }}
            className="relative z-20 mx-auto w-full max-w-[min(92vw,54rem)] px-2 text-center"
          >
            <div
              style={{ fontSize: getAdaptiveLyricFontSize(activeLine?.text || track.title, 'chaos'), lineHeight: 1.3 }}
              className="break-words font-black tracking-tight [text-wrap:balance]"
            >
              {activeLine ? (
                <SweepChars
                  line={activeLine}
                  currentTimeMs={currentTimeMs}
                  glowClass="elysium-violet-glow"
                />
              ) : (
                <span className="elysium-violet-glow text-white">{track.title}</span>
              )}
            </div>
            {showTranslation && activeLine?.translation && (
              <p className="mx-auto mt-3.5 max-w-[88vw] break-words text-sm font-medium text-violet-100/80 sm:text-lg">
                {activeLine.translation}
              </p>
            )}
          </motion.div>
        </AnimatePresence>

        {/* 底部双行微距副词（复刻视频 2 底部进度条上方字幕） */}
        <div className="pointer-events-none absolute bottom-24 inset-x-6 z-20 flex flex-col items-center gap-1 text-center">
          {prevLine && <p className="max-w-md truncate text-xs text-white/45">{prevLine.text}</p>}
          {nextLine && <p className="max-w-md truncate text-xs text-white/65">{nextLine.text}</p>}
        </div>
      </div>
    );
  }

  // ============== 模式 3：群唱 · 对话气泡（视频 2 后半同款：左右交错 3D 气泡 + 头像与时间戳） ==============
  if (mode === 'chorus_bubble') {
    const startIdx = Math.max(0, activeIndex - 2);
    const windowLines = lines.length > 0 ? lines.slice(startIdx, startIdx + 5) : [];

    return (
      <div className="spatial-stage relative flex h-full w-full flex-col items-center justify-center overflow-hidden px-4 pb-24 pt-14 sm:px-10">
        {windowLines.length === 0 ? (
          <div className="glass-3d-card flex flex-col items-center gap-3 rounded-3xl px-8 py-6 text-center">
            <Sparkles className="h-6 w-6 text-violet-300" />
            <p className="text-base font-bold text-white">{track.title}</p>
            <p className="text-xs text-white/55">{sourceLabel}</p>
          </div>
        ) : (
          <div className="mx-auto flex w-full max-w-3xl flex-col gap-3.5 sm:gap-4">
            {windowLines.map((line, offset) => {
              const globalIdx = startIdx + offset;
              const isActive = globalIdx === activeIndex;
              const alignRight = globalIdx % 2 === 1;

              return (
                <motion.button
                  key={`${line.timeMs}_${globalIdx}`}
                  type="button"
                  onClick={() => onSeekMs(line.timeMs)}
                  initial={{ opacity: 0, y: 18, scale: 0.92 }}
                  animate={{
                    opacity: isActive ? 1 : Math.max(0.42, 0.8 - Math.abs(globalIdx - activeIndex) * 0.18),
                    y: 0,
                    scale: isActive ? 1.04 : 0.95,
                  }}
                  transition={{ type: 'spring', stiffness: 260, damping: 24 }}
                  className={cn(
                    'flex max-w-[88%] items-end gap-2.5 text-left focus-visible:outline-none sm:max-w-[76%]',
                    alignRight ? 'self-end flex-row-reverse text-right' : 'self-start',
                  )}
                >
                  {/* 圆形气泡头像（使用当前歌曲专辑封面 + 耳机微章） */}
                  <div className="relative h-9 w-9 shrink-0 overflow-hidden rounded-full border border-white/25 shadow-lg sm:h-10 sm:w-10">
                    <TrackArtwork
                      src={track.artworkUrl}
                      alt={track.artist}
                      isLive={track.isLive}
                      className="h-full w-full"
                    />
                  </div>

                  {/* 立体悬浮薰衣草/青色对话气泡 */}
                  <div
                    className={cn(
                      'relative rounded-[22px] border px-4 py-2.5 backdrop-blur-2xl transition-all sm:px-5 sm:py-3',
                      isActive
                        ? 'border-violet-300/55 bg-gradient-to-br from-violet-500/45 via-indigo-500/35 to-fuchsia-500/30 shadow-[0_14px_36px_rgba(139,92,246,0.38),inset_0_1px_0_rgba(255,255,255,0.35)]'
                        : 'border-white/14 bg-white/[0.08] shadow-[0_10px_24px_rgba(0,0,0,0.45)]',
                      alignRight ? 'rounded-br-md' : 'rounded-bl-md',
                    )}
                  >
                    <p
                      className={cn(
                        'break-words font-bold tracking-tight',
                        isActive ? 'text-base text-white sm:text-2xl' : 'text-sm text-white/80 sm:text-base',
                      )}
                    >
                      {line.text}
                    </p>
                    {showTranslation && line.translation && (
                      <p className="mt-1 text-xs text-violet-100/75">{line.translation}</p>
                    )}

                    {/* 活跃气泡角落悬浮音乐耳机小挂饰（复刻视频 2 趣味氛围） */}
                    {isActive && (
                      <motion.span
                        animate={{ y: [0, -4, 0], rotate: [-6, 6, -6] }}
                        transition={{ duration: 2.2, repeat: Infinity, ease: 'easeInOut' }}
                        className={cn(
                          'absolute -top-3.5 flex h-7 w-7 items-center justify-center rounded-full border border-white/30 bg-violet-500/80 text-white shadow-lg backdrop-blur-md',
                          alignRight ? '-left-3' : '-right-3',
                        )}
                      >
                        {alignRight ? (
                          <Headphones className="h-3.5 w-3.5" />
                        ) : (
                          <Music2 className="h-3.5 w-3.5" />
                        )}
                      </motion.span>
                    )}
                  </div>

                  {/* 时间戳 */}
                  <span className="tabular-nums shrink-0 pb-1 font-mono text-[10px] text-white/45">
                    {formatShortTime(line.timeMs)}
                  </span>
                </motion.button>
              );
            })}
          </div>
        )}

        {/* 底部双行极简主词条 */}
        <div className="pointer-events-none absolute bottom-24 inset-x-6 z-20 flex flex-col items-center gap-0.5 text-center">
          {activeLine && <p className="max-w-md truncate text-xs font-medium text-white/75">{activeLine.text}</p>}
          {nextLine && <p className="max-w-md truncate text-[11px] text-white/45">{nextLine.text}</p>}
        </div>
      </div>
    );
  }

  // ============== 模式 4 & 5：时计（3D 旋转黑胶星轨）与 倾角（3D 透视词墙） ==============
  return (
    <div className="spatial-stage mx-auto grid h-full w-full max-w-6xl grid-cols-1 items-center gap-4 px-4 pb-24 pt-14 lg:grid-cols-[minmax(260px,390px)_1fr] lg:gap-12 lg:px-10">
      <div className="flex flex-col items-center justify-center lg:items-start">
        <SpatialAlbumJewel
          artworkUrl={track.artworkUrl}
          title={track.title}
          isLive={track.isLive}
          isPlaying={isPlaying}
          variant={mode === 'pendolo' ? 'pendolo' : 'tilt'}
          sizeClass="h-44 w-44 sm:h-56 sm:w-56 lg:h-76 lg:w-76"
        />
        <div className="mt-5 text-center lg:text-left">
          <h2 className="max-w-[320px] truncate text-xl font-bold text-white sm:text-2xl">
            {track.title}
          </h2>
          <p className="mt-1 max-w-[320px] truncate text-sm text-white/60">
            {track.artist}
            {track.album ? ` · ${track.album}` : ''}
          </p>
        </div>
      </div>

      <div
        className="relative h-full max-h-[38vh] w-full overflow-hidden lg:max-h-[62vh]"
        style={{
          maskImage:
            'linear-gradient(to bottom, transparent 0%, black 16%, black 84%, transparent 100%)',
          WebkitMaskImage:
            'linear-gradient(to bottom, transparent 0%, black 16%, black 84%, transparent 100%)',
        }}
      >
        <div
          ref={scrollRef}
          className="no-scrollbar h-full w-full overflow-y-auto px-3 py-[28vh]"
          style={
            mode === 'tilt'
              ? {
                  transform: 'perspective(1100px) rotateY(-12deg) rotateX(5deg)',
                  transformOrigin: 'left center',
                }
              : undefined
          }
        >
          {lines.length === 0 ? (
            <p className="text-center text-sm text-white/55">{sourceLabel}</p>
          ) : (
            <div className="flex flex-col items-start gap-6">
              {lines.map((line, idx) => {
                const isActive = idx === activeIndex;
                const dist = Math.abs(idx - activeIndex);
                const signed = idx - activeIndex;
                return (
                  <motion.button
                    key={`${line.timeMs}_${idx}`}
                    ref={(node) => {
                      lineRefs.current[idx] = node;
                    }}
                    type="button"
                    onClick={() => onSeekMs(line.timeMs)}
                    animate={{
                      opacity: isActive ? 1 : Math.max(0.22, 0.62 - dist * 0.14),
                      scale: isActive ? 1.05 : 0.96,
                      x: mode === 'pendolo' ? Math.min(34, dist * dist * 4) : 0,
                      rotateZ: mode === 'pendolo' ? Math.max(-10, Math.min(10, signed * 3)) : 0,
                    }}
                    transition={{ type: 'spring', stiffness: 240, damping: 26 }}
                    style={{
                      filter: isActive ? 'none' : `blur(${Math.min(4, dist * 1.2).toFixed(1)}px)`,
                      transformOrigin: 'left center',
                    }}
                    className="text-left focus-visible:outline-none"
                  >
                    <p
                      className={cn(
                        'font-bold tracking-tight',
                        isActive
                          ? 'elysium-violet-glow text-2xl text-white sm:text-4xl'
                          : 'text-lg text-white/60 sm:text-2xl',
                      )}
                    >
                      {line.text}
                    </p>
                    {showTranslation && line.translation && (
                      <p className="mt-1 text-sm text-white/60">{line.translation}</p>
                    )}
                  </motion.button>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
