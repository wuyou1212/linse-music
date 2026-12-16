import { useEffect, useRef, useState } from 'react';
import {
  ArrowLeftRight,
  Check,
  Clock,
  FileUp,
  ListMusic,
  Loader2,
  Minus,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  Sliders,
  Sparkles,
  Trash2,
  Waves,
} from 'lucide-react';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Slider } from '@/components/ui/slider';
import { ScrollArea } from '@/components/ui/scroll-area';
import { Badge } from '@/components/ui/badge';
import { TrackArtwork } from '@/components/folia/TrackArtwork';
import { searchManualLyricCandidates } from '@/services/lyricsEngine';
import {
  searchAlternativeSourcesForTrack,
  type TrackSourceCandidate,
} from '@/services/musicAggregator';
import { EQ_PRESETS, useLinseStore } from '@/store/useLinseStore';
import type { LyricCandidate, QualityLevel } from '@/types/music';
import { cn } from '@/lib/utils';

function formatBriefDur(sec?: number): string {
  if (!sec || sec <= 0) return '';
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

const EQ_LABELS = ['60Hz', '230Hz', '910Hz', '3.6kHz', '14kHz'];
const QUALITIES: Array<{ id: QualityLevel; label: string; desc: string }> = [
  { id: '128k', label: '标准 128k', desc: '省流极速起播' },
  { id: '320k', label: '高品 320k', desc: '均衡清晰（推荐）' },
  { id: 'flac', label: '无损 FLAC', desc: 'CD 级母带还原' },
  { id: 'flac24bit', label: 'Hi-Res 24bit', desc: '录音室解析（需源支持）' },
];
const SLEEP_OPTIONS = [15, 30, 45, 60, 90];

/** 歌词源切换（酷狗/网易云/QQ/酷我/LRCLIB 五源手动搜词）、时间轴微调与本地 .lrc 导入弹窗 */
export function LyricToolsDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const fileRef = useRef<HTMLInputElement>(null);
  const currentTrack = useLinseStore((s) => s.currentTrack);
  const durationSec = useLinseStore((s) => s.durationSec);
  const lyricSourceLabel = useLinseStore((s) => s.lyricSourceLabel);
  const lyricCandidates = useLinseStore((s) => s.lyricCandidates);
  const lyricOffsetMs = useLinseStore((s) => s.lyricOffsetMs);
  const applyLyricCandidate = useLinseStore((s) => s.applyLyricCandidate);
  const importCustomLrcForCurrent = useLinseStore((s) => s.importCustomLrcForCurrent);
  const adjustLyricOffset = useLinseStore((s) => s.adjustLyricOffset);
  const resetLyricOffset = useLinseStore((s) => s.resetLyricOffset);

  const [manualQuery, setManualQuery] = useState('');
  const [manualSearching, setManualSearching] = useState(false);
  const [manualResults, setManualResults] = useState<LyricCandidate[] | null>(null);

  useEffect(() => {
    if (open) {
      setManualResults(null);
      setManualQuery(
        currentTrack
          ? `${currentTrack.title} ${currentTrack.artist !== '未知艺人' ? currentTrack.artist : ''}`.trim()
          : '',
      );
    }
  }, [open, currentTrack?.id]);

  const handleManualSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!manualQuery.trim()) return;
    setManualSearching(true);
    try {
      const list = await searchManualLyricCandidates(
        manualQuery.trim(),
        durationSec || currentTrack?.durationSec || 0,
      );
      setManualResults(list);
    } finally {
      setManualSearching(false);
    }
  };

  const handleLrcFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    importCustomLrcForCurrent(text);
    e.target.value = '';
  };

  const displayCandidates = manualResults ?? lyricCandidates;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="glass-3d-slab max-w-md border-white/14 text-white">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-base">
            <Sparkles className="h-4 w-4 text-cyan-300" />
            多源歌词搜索与对轨调校
          </DialogTitle>
          <DialogDescription className="text-xs text-white/60">
            当前词源：{lyricSourceLabel}
          </DialogDescription>
        </DialogHeader>

        {/* 手动跨 5 大词库（酷狗/网易云/QQ/酷我/LRCLIB）搜歌词 */}
        <form onSubmit={handleManualSearch} className="flex items-center gap-2">
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-white/45" />
            <Input
              value={manualQuery}
              onChange={(e) => setManualQuery(e.target.value)}
              placeholder="搜歌名 / 歌手匹配更精准歌词..."
              className="h-9 rounded-xl border-white/15 bg-white/[0.06] pl-8 text-xs text-white"
            />
          </div>
          <Button
            type="submit"
            size="sm"
            disabled={manualSearching || !manualQuery.trim()}
            className="h-9 rounded-xl bg-white px-3.5 text-xs font-semibold text-zinc-950 hover:bg-zinc-200"
          >
            {manualSearching ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : '搜歌词'}
          </Button>
        </form>

        {/* 时间轴微调 */}
        <div className="rounded-2xl border border-white/10 bg-white/[0.04] p-3">
          <div className="mb-2 flex items-center justify-between text-xs text-white/75">
            <span>歌词时间轴偏移</span>
            <span className="tabular-nums font-mono text-cyan-300">
              {lyricOffsetMs >= 0 ? `+${(lyricOffsetMs / 1000).toFixed(1)}s` : `${(lyricOffsetMs / 1000).toFixed(1)}s`}
            </span>
          </div>
          <div className="flex items-center gap-2">
            <Button
              size="sm"
              variant="secondary"
              className="flex-1 bg-white/10 text-xs text-white hover:bg-white/15"
              onClick={() => adjustLyricOffset(-500)}
            >
              <Minus className="mr-1 h-3.5 w-3.5" />
              延后 0.5s
            </Button>
            <Button
              size="sm"
              variant="ghost"
              className="text-white/75 hover:bg-white/10 hover:text-white"
              onClick={resetLyricOffset}
            >
              <RotateCcw className="h-3.5 w-3.5" />
            </Button>
            <Button
              size="sm"
              variant="secondary"
              className="flex-1 bg-white/10 text-xs text-white hover:bg-white/15"
              onClick={() => adjustLyricOffset(500)}
            >
              <Plus className="mr-1 h-3.5 w-3.5" />
              提前 0.5s
            </Button>
          </div>
        </div>

        {/* 本地 .lrc 导入 */}
        <div>
          <input
            ref={fileRef}
            type="file"
            accept=".lrc,.txt,text/plain"
            className="hidden"
            onChange={handleLrcFile}
          />
          <Button
            variant="outline"
            size="sm"
            className="w-full border-white/15 bg-white/[0.03] text-xs text-white hover:bg-white/10"
            onClick={() => fileRef.current?.click()}
          >
            <FileUp className="mr-2 h-3.5 w-3.5 text-cyan-300" />
            从本地载入 .lrc 歌词文件
          </Button>
        </div>

        {/* 候选词源列表 */}
        <div className="space-y-2">
          <div className="flex items-center justify-between text-xs font-medium text-white/60">
            <span>匹配候选词源（{displayCandidates.length}）</span>
            <span className="text-[10px] text-white/40">酷狗 · 网易云 · QQ · 酷我 · LRCLIB</span>
          </div>
          <ScrollArea className="h-44 pr-2">
            <div className="space-y-1.5">
              {displayCandidates.length === 0 ? (
                <p className="py-8 text-center text-xs text-white/45">暂无更多在线候选歌词，可尝试修改上方关键词重搜</p>
              ) : (
                displayCandidates.map((cand) => (
                  <button
                    key={cand.id}
                    type="button"
                    onClick={() => {
                      applyLyricCandidate(cand);
                      onOpenChange(false);
                    }}
                    className="flex w-full items-center justify-between gap-2 rounded-xl border border-white/8 bg-white/[0.03] px-3 py-2 text-left transition hover:border-cyan-400/35 hover:bg-white/[0.08]"
                  >
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-xs font-semibold text-white">{cand.title}</p>
                      <p className="truncate text-[11px] text-white/55">
                        {cand.artist || '未知艺人'} · {cand.source}
                        {cand.durationSec ? ` · ${formatBriefDur(cand.durationSec)}` : ''}
                      </p>
                    </div>
                    <Badge
                      variant="secondary"
                      className="shrink-0 bg-cyan-400/15 text-[10px] text-cyan-200"
                    >
                      {cand.translatedLrc ? '双语' : cand.isSynced ? '时间轴' : '文本'}
                    </Badge>
                  </button>
                ))
              )}
            </div>
          </ScrollArea>
        </div>
      </DialogContent>
    </Dialog>
  );
}

/** 播放页收藏左侧「切换本首歌源」弹窗：并发检索这首歌在各已导插件 / 账号 / B站的候选完整音轨，一点热切！ */
export function TrackSourceSwitchDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const currentTrack = useLinseStore((s) => s.currentTrack);
  const streamInfo = useLinseStore((s) => s.streamInfo);
  const plugins = useLinseStore((s) => s.plugins);
  const neteaseAccount = useLinseStore((s) => s.neteaseAccount);
  const qqAccount = useLinseStore((s) => s.qqAccount);
  const switchCurrentTrackSource = useLinseStore((s) => s.switchCurrentTrackSource);

  const [loading, setLoading] = useState(false);
  const [candidates, setCandidates] = useState<TrackSourceCandidate[]>([]);
  const [switchingId, setSwitchingId] = useState<string | null>(null);

  const loadAlternatives = async () => {
    if (!currentTrack) return;
    setLoading(true);
    try {
      const list = await searchAlternativeSourcesForTrack({
        track: currentTrack,
        plugins,
        neteaseAccount,
        qqAccount,
      });
      setCandidates(list);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (open && currentTrack) {
      void loadAlternatives();
    }
  }, [open, currentTrack?.id]);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="glass-3d-slab max-w-md border-white/14 text-white">
        <DialogHeader>
          <DialogTitle className="flex items-center justify-between pr-6 text-base">
            <span className="flex items-center gap-2">
              <ArrowLeftRight className="h-4 w-4 text-cyan-300" />
              切换本首歌源
            </span>
            <Button
              size="icon"
              variant="ghost"
              disabled={loading}
              onClick={() => void loadAlternatives()}
              className="h-7 w-7 rounded-full text-white/65 hover:bg-white/10 hover:text-white"
            >
              <RefreshCw className={cn('h-3.5 w-3.5', loading && 'animate-spin')} />
            </Button>
          </DialogTitle>
          <DialogDescription className="truncate text-xs text-white/60">
            {currentTrack ? `《${currentTrack.title}》· 当前：${streamInfo?.resolvedBy || currentTrack.sourceName}` : '选择其他音源重播此歌'}
          </DialogDescription>
        </DialogHeader>

        {loading && candidates.length === 0 ? (
          <div className="flex flex-col items-center justify-center gap-2.5 py-10 text-white/60">
            <Loader2 className="h-6 w-6 animate-spin text-cyan-300" />
            <p className="text-xs">正在跨全部已导入音源与 B 站检索同曲候选...</p>
          </div>
        ) : candidates.length === 0 ? (
          <p className="py-10 text-center text-xs text-white/50">
            未检索到更多可切换的备选歌源，请确认已在「设置」导入可用音源
          </p>
        ) : (
          <ScrollArea className="max-h-[55vh] pr-2">
            <div className="space-y-1.5">
              {candidates.map((item) => {
                const busy = switchingId === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    disabled={Boolean(switchingId)}
                    onClick={async () => {
                      setSwitchingId(item.id);
                      try {
                        await switchCurrentTrackSource(item.track, item.pluginId);
                        onOpenChange(false);
                      } finally {
                        setSwitchingId(null);
                      }
                    }}
                    className="flex w-full items-center justify-between gap-2.5 rounded-2xl border border-white/10 bg-white/[0.04] px-3 py-2.5 text-left transition hover:border-cyan-400/45 hover:bg-white/[0.09]"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5">
                        <Badge
                          variant="secondary"
                          className="shrink-0 bg-cyan-400/18 px-1.5 py-0 text-[9px] text-cyan-200"
                        >
                          {item.badge}
                        </Badge>
                        <p className="truncate text-xs font-semibold text-white">
                          {item.track.title}
                        </p>
                      </div>
                      <p className="mt-0.5 truncate text-[11px] text-white/55">
                        {item.track.artist} · {item.label}
                        {item.track.durationSec > 0 ? ` · ${formatBriefDur(item.track.durationSec)}` : ''}
                      </p>
                    </div>
                    <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-white/10 text-white">
                      {busy ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin text-cyan-300" />
                      ) : (
                        <Play className="ml-0.5 h-3 w-3 fill-current" />
                      )}
                    </span>
                  </button>
                );
              })}
            </div>
          </ScrollArea>
        )}
      </DialogContent>
    </Dialog>
  );
}

/** 音源与音质实时切换弹窗 */
export function SourceQualityDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const preferredQuality = useLinseStore((s) => s.settings.preferredQuality);
  const setPreferredQuality = useLinseStore((s) => s.setPreferredQuality);
  const plugins = useLinseStore((s) => s.plugins);
  const streamInfo = useLinseStore((s) => s.streamInfo);
  const currentTrack = useLinseStore((s) => s.currentTrack);
  const resolveWithCustomPlugin = useLinseStore((s) => s.resolveWithCustomPlugin);

  const playablePlugins = plugins.filter(
    (p) => p.enabled && p.status === 'ready' && (p.format === 'lx' || p.format === 'musicfree'),
  );

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="glass-3d-slab max-w-md border-white/14 text-white">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-base">
            <Waves className="h-4 w-4 text-cyan-300" />
            音质档位与解析音源
          </DialogTitle>
          <DialogDescription className="text-xs text-white/60">
            {streamInfo
              ? `当前解析通道：${streamInfo.resolvedBy} · ${streamInfo.quality.toUpperCase()}`
              : '选择偏好音质或手动指定已导入的音源插件重播当前歌曲'}
          </DialogDescription>
        </DialogHeader>

        <div className="grid grid-cols-2 gap-2">
          {QUALITIES.map((q) => {
            const active = preferredQuality === q.id;
            return (
              <button
                key={q.id}
                type="button"
                onClick={() => void setPreferredQuality(q.id)}
                className={cn(
                  'rounded-2xl border p-3 text-left transition',
                  active
                    ? 'border-cyan-400/60 bg-cyan-400/15'
                    : 'border-white/10 bg-white/[0.04] hover:bg-white/[0.08]',
                )}
              >
                <div className="flex items-center justify-between">
                  <span className="text-sm font-semibold text-white">{q.label}</span>
                  {active && <Check className="h-4 w-4 text-cyan-300" />}
                </div>
                <p className="mt-0.5 text-[11px] text-white/55">{q.desc}</p>
              </button>
            );
          })}
        </div>

        {currentTrack && playablePlugins.length > 0 && (
          <div className="space-y-2 pt-2">
            <p className="text-xs font-medium text-white/60">指定已导入音源重播此曲</p>
            <div className="space-y-1.5">
              {playablePlugins.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => {
                    void resolveWithCustomPlugin(p.id);
                    onOpenChange(false);
                  }}
                  className="flex w-full items-center justify-between rounded-xl border border-white/10 bg-white/[0.04] px-3 py-2.5 text-left transition hover:border-cyan-400/40 hover:bg-white/[0.09]"
                >
                  <div>
                    <p className="text-sm font-medium text-white">{p.name}</p>
                    <p className="text-[11px] text-white/50">
                      {p.format === 'lx' ? 'LX 音源' : 'MusicFree'} · {p.platforms.join(', ').toUpperCase()}
                    </p>
                  </div>
                  <Badge variant="outline" className="border-white/20 text-[10px] text-cyan-200">
                    切换解析
                  </Badge>
                </button>
              ))}
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

/** 5 段参数均衡器与睡眠定时弹窗 */
export function AudioEffectsDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const eqPreset = useLinseStore((s) => s.settings.eqPreset);
  const eqBands = useLinseStore((s) => s.settings.eqBands);
  const playbackRate = useLinseStore((s) => s.settings.playbackRate);
  const sleepTimerEndAt = useLinseStore((s) => s.sleepTimerEndAt);
  const applyEqPreset = useLinseStore((s) => s.applyEqPreset);
  const setEqBand = useLinseStore((s) => s.setEqBand);
  const setPlaybackRate = useLinseStore((s) => s.setPlaybackRate);
  const setSleepTimerMinutes = useLinseStore((s) => s.setSleepTimerMinutes);

  const remainingMin = sleepTimerEndAt
    ? Math.max(1, Math.ceil((sleepTimerEndAt - Date.now()) / 60000))
    : null;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="glass-3d-slab max-w-md border-white/14 text-white">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-base">
            <Sliders className="h-4 w-4 text-cyan-300" />
            声学均衡器、倍速与睡眠定时
          </DialogTitle>
          <DialogDescription className="text-xs text-white/60">
            5 段参数均衡实时作用于音频链路（Web Audio / Android 硬件 EQ）
          </DialogDescription>
        </DialogHeader>

        {/* EQ 预设 */}
        <div className="flex flex-wrap gap-1.5">
          {Object.entries(EQ_PRESETS).map(([key, item]) => (
            <button
              key={key}
              type="button"
              onClick={() => void applyEqPreset(key)}
              className={cn(
                'rounded-full px-3 py-1 text-xs font-medium transition',
                eqPreset === key
                  ? 'bg-cyan-400 text-zinc-950'
                  : 'bg-white/8 text-white/75 hover:bg-white/15 hover:text-white',
              )}
            >
              {item.label}
            </button>
          ))}
        </div>

        {/* 5 段滑块 */}
        <div className="space-y-3 rounded-2xl border border-white/10 bg-white/[0.03] p-4">
          {EQ_LABELS.map((label, idx) => (
            <div key={label} className="grid grid-cols-[52px_1fr_44px] items-center gap-3">
              <span className="text-xs text-white/65">{label}</span>
              <Slider
                value={[eqBands[idx] ?? 0]}
                min={-10}
                max={10}
                step={0.5}
                onValueChange={(vals) => void setEqBand(idx, vals[0] ?? 0)}
              />
              <span className="tabular-nums text-right font-mono text-xs text-cyan-200">
                {(eqBands[idx] ?? 0) > 0 ? `+${eqBands[idx]}` : eqBands[idx] ?? 0}dB
              </span>
            </div>
          ))}
        </div>

        {/* 播放倍速 */}
        <div className="flex items-center justify-between rounded-2xl border border-white/10 bg-white/[0.03] px-3.5 py-2.5">
          <span className="text-xs text-white/75">播放倍速</span>
          <div className="flex gap-1">
            {[0.75, 1, 1.25, 1.5, 2].map((rate) => (
              <button
                key={rate}
                type="button"
                onClick={() => void setPlaybackRate(rate)}
                className={cn(
                  'rounded-lg px-2 py-1 text-xs font-medium tabular-nums transition',
                  playbackRate === rate
                    ? 'bg-cyan-400 text-zinc-950'
                    : 'bg-white/8 text-white/70 hover:bg-white/15',
                )}
              >
                {rate}x
              </button>
            ))}
          </div>
        </div>

        {/* 睡眠定时 */}
        <div className="space-y-2">
          <div className="flex items-center justify-between text-xs text-white/75">
            <span className="flex items-center gap-1.5">
              <Clock className="h-3.5 w-3.5 text-cyan-300" />
              睡眠定时
            </span>
            {remainingMin && (
              <button
                type="button"
                onClick={() => setSleepTimerMinutes(null)}
                className="text-cyan-300 hover:underline"
              >
                剩余约 {remainingMin} 分钟（点击取消）
              </button>
            )}
          </div>
          <div className="flex flex-wrap gap-1.5">
            {SLEEP_OPTIONS.map((m) => (
              <Button
                key={m}
                size="sm"
                variant="secondary"
                className="h-8 rounded-full bg-white/8 text-xs text-white hover:bg-white/15"
                onClick={() => setSleepTimerMinutes(m)}
              >
                {m} 分钟
              </Button>
            ))}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

/** 播放队列弹窗 */
export function QueueDialog() {
  const open = useLinseStore((s) => s.queueDrawerOpen);
  const setOpen = useLinseStore((s) => s.setQueueDrawerOpen);
  const queue = useLinseStore((s) => s.queue);
  const queueIndex = useLinseStore((s) => s.queueIndex);
  const playTrack = useLinseStore((s) => s.playTrack);
  const removeFromQueue = useLinseStore((s) => s.removeFromQueue);
  const clearQueue = useLinseStore((s) => s.clearQueue);

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent className="glass-3d-slab max-w-md border-white/14 text-white">
        <DialogHeader>
          <div className="flex items-center justify-between pr-6">
            <DialogTitle className="flex items-center gap-2 text-base">
              <ListMusic className="h-4 w-4 text-cyan-300" />
              待播队列（{queue.length}）
            </DialogTitle>
            {queue.length > 0 && (
              <Button
                size="sm"
                variant="ghost"
                className="h-7 px-2 text-xs text-white/60 hover:bg-white/10 hover:text-rose-300"
                onClick={clearQueue}
              >
                <Trash2 className="mr-1 h-3.5 w-3.5" />
                清空
              </Button>
            )}
          </div>
          <DialogDescription className="text-xs text-white/55">
            点击任意曲目立即切播
          </DialogDescription>
        </DialogHeader>

        <ScrollArea className="h-80 pr-2">
          {queue.length === 0 ? (
            <p className="py-12 text-center text-sm text-white/45">队列为空，去发现或搜索喜欢的音乐吧</p>
          ) : (
            <div className="space-y-1.5">
              {queue.map((track, idx) => {
                const active = idx === queueIndex;
                return (
                  <div
                    key={`${track.id}_${idx}`}
                    className={cn(
                      'group flex items-center gap-3 rounded-xl border px-2.5 py-2 transition',
                      active
                        ? 'border-cyan-400/45 bg-cyan-400/12'
                        : 'border-transparent bg-white/[0.02] hover:bg-white/[0.07]',
                    )}
                  >
                    <button
                      type="button"
                      className="flex min-w-0 flex-1 items-center gap-3 text-left"
                      onClick={() => void playTrack(track, queue)}
                    >
                      <TrackArtwork
                        src={track.artworkUrl}
                        alt={track.title}
                        isLive={track.isLive}
                        className="h-10 w-10 rounded-lg"
                      />
                      <div className="min-w-0 flex-1">
                        <p
                          className={cn(
                            'truncate text-sm font-medium',
                            active ? 'text-cyan-200' : 'text-white',
                          )}
                        >
                          {track.title}
                        </p>
                        <p className="truncate text-xs text-white/55">
                          {track.artist} · {track.sourceName}
                        </p>
                      </div>
                    </button>
                    <button
                      type="button"
                      aria-label="移出队列"
                      onClick={() => removeFromQueue(idx)}
                      className="rounded-lg p-1.5 text-white/40 opacity-70 transition hover:bg-white/10 hover:text-rose-300 group-hover:opacity-100"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </ScrollArea>
      </DialogContent>
    </Dialog>
  );
}
