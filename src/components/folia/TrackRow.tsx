import { useState } from 'react';
import { CheckCircle2, Download, Heart, ListPlus, Loader2, Play, Plus, Radio } from 'lucide-react';
import { TrackArtwork } from '@/components/folia/TrackArtwork';
import { Badge } from '@/components/ui/badge';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { useLinseStore } from '@/store/useLinseStore';
import type { MusicTrack } from '@/types/music';
import { cn } from '@/lib/utils';

function formatDuration(sec: number): string {
  if (!sec || sec <= 0) return '--:--';
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

interface TrackRowProps {
  track: MusicTrack;
  index?: number;
  contextList?: MusicTrack[];
  onPlayOverride?: () => void;
}

export function TrackRow({ track, index, contextList, onPlayOverride }: TrackRowProps) {
  const currentTrack = useLinseStore((s) => s.currentTrack);
  const isPlaying = useLinseStore((s) => s.isPlaying);
  const favorites = useLinseStore((s) => s.favorites);
  const playlists = useLinseStore((s) => s.playlists);
  const cachedTracks = useLinseStore((s) => s.cachedTracks);
  const cachingTrackIds = useLinseStore((s) => s.cachingTrackIds);
  const findCachedTrack = useLinseStore((s) => s.findCachedTrack);
  const cacheTrackToLocal = useLinseStore((s) => s.cacheTrackToLocal);
  const playTrack = useLinseStore((s) => s.playTrack);
  const toggleFavorite = useLinseStore((s) => s.toggleFavorite);
  const addToQueueNext = useLinseStore((s) => s.addToQueueNext);
  const addTrackToPlaylist = useLinseStore((s) => s.addTrackToPlaylist);
  const createPlaylist = useLinseStore((s) => s.createPlaylist);

  const [plDialogOpen, setPlDialogOpen] = useState(false);

  const isCurrent = currentTrack?.id === track.id;
  const liked = favorites.some((f) => f.id === track.id);
  const isCached = Boolean(
    track.platform !== 'local' && cachedTracks.length > 0 && findCachedTrack(track),
  );
  const cachePct = cachingTrackIds[track.id];

  const handlePlay = () => {
    if (onPlayOverride) {
      onPlayOverride();
      return;
    }
    void playTrack(track, contextList);
  };

  return (
    <>
      <div
        className={cn(
          'group flex items-center gap-3 rounded-2xl border px-3 py-2.5 transition-all duration-200',
          isCurrent
            ? 'border-cyan-400/40 bg-cyan-400/[0.11] shadow-[0_0_24px_rgba(34,211,238,0.12)]'
            : 'border-transparent bg-white/[0.025] hover:border-white/10 hover:bg-white/[0.065]',
        )}
      >
        {typeof index === 'number' && (
          <span
            className={cn(
              'tabular-nums hidden w-6 text-center font-mono text-xs sm:inline-block',
              isCurrent ? 'font-bold text-cyan-300' : 'text-white/40',
            )}
          >
            {String(index + 1).padStart(2, '0')}
          </span>
        )}

        <button
          type="button"
          onClick={handlePlay}
          className="flex min-w-0 flex-1 items-center gap-3 text-left focus-visible:outline-none"
        >
          <div className="relative h-12 w-12 shrink-0 overflow-hidden rounded-xl">
            <TrackArtwork
              src={track.artworkUrl}
              alt={track.title}
              isLive={track.isLive}
              className="h-full w-full"
            />
            <div
              className={cn(
                'linse-media-overlay absolute inset-0 flex items-center justify-center bg-black/45 transition-opacity',
                isCurrent ? 'opacity-100' : 'opacity-0 group-hover:opacity-100',
              )}
            >
              {isCurrent && isPlaying ? (
                <div className="flex items-end gap-0.5 h-4">
                  <span className="w-1 animate-pulse rounded-full bg-cyan-300 h-2.5" />
                  <span className="w-1 animate-pulse rounded-full bg-white h-4" />
                  <span className="w-1 animate-pulse rounded-full bg-cyan-300 h-3" />
                </div>
              ) : (
                <Play className="h-4 w-4 fill-white text-white" />
              )}
            </div>
          </div>

          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2">
              <p
                className={cn(
                  'truncate text-sm font-semibold',
                  isCurrent ? 'text-cyan-200' : 'text-white',
                )}
              >
                {track.title}
              </p>
              {track.isLive && (
                <Badge className="h-4 shrink-0 gap-0.5 bg-rose-500/25 px-1.5 text-[9px] text-rose-200">
                  <Radio className="h-2.5 w-2.5" />
                  LIVE
                </Badge>
              )}
              {isCached && (
                <Badge className="h-4 shrink-0 border border-emerald-400/35 bg-emerald-400/15 px-1.5 text-[9px] text-emerald-200">
                  已下载
                </Badge>
              )}
            </div>
            <div className="mt-0.5 flex items-center gap-2 text-xs text-white/55">
              <span className="truncate">{track.artist}</span>
              {track.album && (
                <>
                  <span className="hidden text-white/25 sm:inline">·</span>
                  <span className="hidden truncate sm:inline">{track.album}</span>
                </>
              )}
            </div>
          </div>
        </button>

        {/* 来源徽章 */}
        <Badge
          variant="outline"
          className="hidden shrink-0 border-white/12 bg-white/[0.04] px-2 py-0.5 text-[10px] font-medium text-white/70 md:inline-flex"
        >
          {track.sourceName}
        </Badge>

        {/* 时长 */}
        <span className="tabular-nums hidden w-11 text-right font-mono text-xs text-white/45 sm:inline-block">
          {track.isLive ? 'LIVE' : formatDuration(track.durationSec)}
        </span>

        {/* 快捷操作 */}
        <div className="flex items-center gap-0.5">
          {track.platform !== 'local' && !track.isLive && (
            <button
              type="button"
              aria-label={isCached ? '已下载到本地' : '下载到本地离线听'}
              title={isCached ? '已下载到本地（无网可听）' : '下载这首歌到本地'}
              onClick={() => void cacheTrackToLocal(track)}
              className={cn(
                'flex h-8 w-8 items-center justify-center rounded-full transition hover:bg-white/10',
                isCached ? 'text-emerald-300' : 'text-white/55 hover:text-emerald-200',
              )}
            >
              {cachePct !== undefined ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin text-cyan-300" />
              ) : isCached ? (
                <CheckCircle2 className="h-4 w-4" />
              ) : (
                <Download className="h-4 w-4" />
              )}
            </button>
          )}
          <button
            type="button"
            aria-label={liked ? '取消收藏' : '收藏'}
            onClick={() => void toggleFavorite(track)}
            className="flex h-8 w-8 items-center justify-center rounded-full text-white/55 transition hover:bg-white/10 hover:text-white"
          >
            <Heart
              className={cn('h-4 w-4', liked && 'fill-rose-400 text-rose-400')}
            />
          </button>
          <button
            type="button"
            aria-label="下一首播放"
            title="添加到下一首播放"
            onClick={() => addToQueueNext(track)}
            className="flex h-8 w-8 items-center justify-center rounded-full text-white/55 transition hover:bg-white/10 hover:text-cyan-300"
          >
            <ListPlus className="h-4 w-4" />
          </button>
          <button
            type="button"
            aria-label="加入歌单"
            title="加入歌单"
            onClick={() => setPlDialogOpen(true)}
            className="hidden h-8 w-8 items-center justify-center rounded-full text-white/55 transition hover:bg-white/10 hover:text-white sm:flex"
          >
            <Plus className="h-4 w-4" />
          </button>
        </div>
      </div>

      <Dialog open={plDialogOpen} onOpenChange={setPlDialogOpen}>
        <DialogContent className="glass-3d-slab max-w-sm border-white/14 text-white">
          <DialogHeader>
            <DialogTitle className="text-base">加入歌单</DialogTitle>
            <DialogDescription className="truncate text-xs text-white/55">
              {track.title} · {track.artist}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-1.5">
            {playlists.map((pl) => (
              <button
                key={pl.id}
                type="button"
                onClick={() => {
                  void addTrackToPlaylist(pl.id, track);
                  setPlDialogOpen(false);
                }}
                className="flex w-full items-center justify-between rounded-xl border border-white/10 bg-white/[0.04] px-3 py-2.5 text-left text-sm transition hover:border-cyan-400/40 hover:bg-white/[0.09]"
              >
                <span className="truncate font-medium">{pl.name}</span>
                <span className="text-xs text-white/50">{pl.tracks.length} 首</span>
              </button>
            ))}
            <button
              type="button"
              onClick={async () => {
                const pl = await createPlaylist(`精选歌单 ${playlists.length + 1}`);
                await addTrackToPlaylist(pl.id, track);
                setPlDialogOpen(false);
              }}
              className="flex w-full items-center justify-center gap-1.5 rounded-xl border border-dashed border-cyan-400/40 bg-cyan-400/10 py-2.5 text-sm font-medium text-cyan-200 transition hover:bg-cyan-400/20"
            >
              <Plus className="h-4 w-4" />
              新建歌单并收藏此曲
            </button>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
