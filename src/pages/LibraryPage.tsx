import { useEffect, useRef, useState } from 'react';
import {
  Cloud,
  FileAudio,
  FolderOpen,
  FolderOutput,
  Globe,
  HardDriveDownload,
  Heart,
  History,
  Import,
  ListMusic,
  Loader2,
  Play,
  Plus,
  RefreshCw,
  Sparkles,
  Trash2,
  UserPlus,
} from 'lucide-react';
import { toast } from 'sonner';
import { BlurFade } from '@/components/ui/blur-fade';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { SpatialCard3D } from '@/components/spatial/SpatialCard3D';
import { TrackArtwork } from '@/components/folia/TrackArtwork';
import { TrackRow } from '@/components/folia/TrackRow';
import { isNativeApp, LinseNative } from '@/services/httpBridge';
import { useLinseStore } from '@/store/useLinseStore';
import type { CloudPlaylistSummary, ConnectedAccount, MusicTrack } from '@/types/music';
import { cn } from '@/lib/utils';

export function LibraryPage() {
  const favorites = useLinseStore((s) => s.favorites);
  const playlists = useLinseStore((s) => s.playlists);
  const history = useLinseStore((s) => s.history);
  const localTracks = useLinseStore((s) => s.localTracks);
  const cachedTracks = useLinseStore((s) => s.cachedTracks);
  const cachedTotalBytes = useLinseStore((s) => s.cachedTotalBytes);
  const removeCachedTrack = useLinseStore((s) => s.removeCachedTrack);
  const exportCachedTrackToMusic = useLinseStore((s) => s.exportCachedTrackToMusic);
  const clearAllCachedTracks = useLinseStore((s) => s.clearAllCachedTracks);
  const neteaseAccount = useLinseStore((s) => s.neteaseAccount);
  const qqAccount = useLinseStore((s) => s.qqAccount);
  const qishuiAccount = useLinseStore((s) => s.qishuiAccount);
  const accountBusy = useLinseStore((s) => s.accountBusy);

  const playTrack = useLinseStore((s) => s.playTrack);
  const createPlaylist = useLinseStore((s) => s.createPlaylist);
  const deletePlaylist = useLinseStore((s) => s.deletePlaylist);
  const addTrackToPlaylist = useLinseStore((s) => s.addTrackToPlaylist);
  const importPlaylistSmart = useLinseStore((s) => s.importPlaylistSmart);
  const importLocalFiles = useLinseStore((s) => s.importLocalFiles);
  const importLocalFolderNative = useLinseStore((s) => s.importLocalFolderNative);
  const importLocalFilesNative = useLinseStore((s) => s.importLocalFilesNative);
  const clearLocalTracks = useLinseStore((s) => s.clearLocalTracks);
  const loadCloudPlaylistTracks = useLinseStore((s) => s.loadCloudPlaylistTracks);
  const connectQQ = useLinseStore((s) => s.connectQQ);
  const refreshNeteaseAccount = useLinseStore((s) => s.refreshNeteaseAccount);
  const refreshQQAccount = useLinseStore((s) => s.refreshQQAccount);
  const refreshQishuiAccount = useLinseStore((s) => s.refreshQishuiAccount);
  const setActiveTab = useLinseStore((s) => s.setActiveTab);
  const openElysiumStage = useLinseStore((s) => s.openElysiumStage);

  const [newPlOpen, setNewPlOpen] = useState(false);
  const [plName, setPlName] = useState('');
  const [importOpen, setImportOpen] = useState(false);
  const [importName, setImportName] = useState('');
  const [importText, setImportText] = useState('');
  const [importing, setImporting] = useState(false);
  const [selectedPlaylistId, setSelectedPlaylistId] = useState<string | null>(null);

  // 云端歌单详情视图状态（网易云 / QQ 音乐共用）
  const [openedCloudPl, setOpenedCloudPl] = useState<CloudPlaylistSummary | null>(null);
  const [cloudTracks, setCloudTracks] = useState<MusicTrack[]>([]);
  const [cloudLoading, setCloudLoading] = useState(false);
  const [qqReauthBusy, setQqReauthBusy] = useState(false);

  const handleQuickQqAuthInLibrary = async () => {
    if (!isNativeApp()) {
      setActiveTab('settings');
      toast.info('请在设置中通过 QQ 网页登录或 Cookie 授权以补全隐藏曲目');
      return;
    }
    setQqReauthBusy(true);
    try {
      const res = await LinseNative.openWebLogin({
        provider: 'qq',
        url: 'https://y.qq.com/',
        title: 'QQ 音乐电脑版登录（补全完整歌单）',
        clearExisting: qqAccount?.authMode === 'cookie',
      });
      if (res.cancelled) return;
      if (res.cookie && res.cookie.trim()) {
        await connectQQ('cookie', res.cookie);
        if (openedCloudPl) {
          await handleOpenCloudPlaylist(openedCloudPl);
        }
      } else {
        toast.error('未检测到 QQ 登录 Cookie，请完成后再点右上角「完成授权」');
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'QQ 网页授权失败');
    } finally {
      setQqReauthBusy(false);
    }
  };

  const localInputRef = useRef<HTMLInputElement>(null);
  const localFolderInputRef = useRef<HTMLInputElement>(null);
  const selectedPlaylist = playlists.find((p) => p.id === selectedPlaylistId) || null;

  // 响应安卓返回键：若正停留在某个歌单详情页，先退回歌单列表，绝不退出软件
  useEffect(() => {
    const onLibBack = (ev: Event) => {
      if (openedCloudPl) {
        setOpenedCloudPl(null);
        ev.preventDefault();
      } else if (selectedPlaylistId) {
        setSelectedPlaylistId(null);
        ev.preventDefault();
      }
    };
    window.addEventListener('linse-library-back', onLibBack);
    return () => window.removeEventListener('linse-library-back', onLibBack);
  }, [openedCloudPl, selectedPlaylistId]);

  const handleSmartImport = async () => {
    if (!importText.trim()) return;
    setImporting(true);
    try {
      const count = await importPlaylistSmart(importName || '导入歌单', importText);
      if (count > 0) {
        setImportOpen(false);
        setImportName('');
        setImportText('');
      }
    } finally {
      setImporting(false);
    }
  };

  const handleOpenCloudPlaylist = async (pl: CloudPlaylistSummary) => {
    setOpenedCloudPl(pl);
    setCloudTracks([]);
    setCloudLoading(true);
    try {
      const tracks = await loadCloudPlaylistTracks(pl);
      setCloudTracks(tracks);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '拉取云端歌单曲目失败');
    } finally {
      setCloudLoading(false);
    }
  };

  const handleCloneCloudToLocal = async () => {
    if (!openedCloudPl || cloudTracks.length === 0) return;
    const provLabel =
      openedCloudPl.provider === 'netease'
        ? '网易云音乐'
        : openedCloudPl.provider === 'qishui'
          ? '汽水音乐'
          : 'QQ 音乐';
    const created = await createPlaylist(openedCloudPl.name, `同步自 ${provLabel}`);
    for (const track of [...cloudTracks].reverse()) {
      await addTrackToPlaylist(created.id, track);
    }
    toast.success(`已克隆「${openedCloudPl.name}」到本地歌单（${cloudTracks.length} 首）`);
  };

  const renderCloudSection = (
    provider: 'netease' | 'qq' | 'qishui',
    account: ConnectedAccount | null,
    onRefresh: () => Promise<void>,
  ) => {
    const isWy = provider === 'netease';
    const isQs = provider === 'qishui';
    const label = isWy ? '网易云音乐' : isQs ? '汽水音乐' : 'QQ 音乐';

    if (!account?.connected) {
      return (
        <SpatialCard3D maxTilt={6} className="p-8 text-center">
          <Cloud
            className={cn(
              'mx-auto h-10 w-10',
              isWy ? 'text-rose-300' : isQs ? 'text-cyan-300' : 'text-emerald-300',
            )}
          />
          <h3 className="mt-3 text-base font-bold text-white">尚未接入个人{label}账号</h3>
          <p className="mx-auto mt-1.5 max-w-md text-xs text-white/55">
            前往「设置」输入{' '}
            {isWy
              ? 'UID 或网页登录'
              : isQs
                ? '汽水歌单分享链接或电脑版网页登录'
                : 'QQ 号或电脑版网页登录'}
            ，即可一键同步你的云端歌单与曲目
          </p>
          <Button
            onClick={() => setActiveTab('settings')}
            className="btn-3d-tactile mt-4 rounded-full bg-white px-5 text-xs font-semibold text-zinc-950 hover:bg-zinc-200"
          >
            <UserPlus className="mr-1.5 h-3.5 w-3.5" />
            前往设置接入{label}
          </Button>
        </SpatialCard3D>
      );
    }

    if (openedCloudPl && openedCloudPl.provider === provider) {
      return (
        <div className="space-y-4">
          <div className="glass-3d-slab flex flex-wrap items-center justify-between gap-3 rounded-3xl p-4">
            <div className="flex items-center gap-3.5">
              <TrackArtwork
                src={openedCloudPl.coverUrl}
                alt={openedCloudPl.name}
                className="h-14 w-14 rounded-2xl ring-1 ring-white/20"
              />
              <div>
                <div className="flex items-center gap-2">
                  <h2 className="text-lg font-bold text-white">{openedCloudPl.name}</h2>
                  <Badge
                    className={
                      isWy
                        ? 'bg-rose-500/20 text-rose-200'
                        : isQs
                          ? 'bg-cyan-500/20 text-cyan-200'
                          : 'bg-emerald-500/20 text-emerald-200'
                    }
                  >
                    {label}
                  </Badge>
                </div>
                <p className="text-xs text-white/55">
                  {cloudLoading
                    ? '正在分页同步云端全量曲目...'
                    : openedCloudPl.trackCount > cloudTracks.length && cloudTracks.length > 0
                      ? `已加载全部 ${cloudTracks.length} 首云端曲目（歌单标称 ${openedCloudPl.trackCount} 首，含官方未公开/本地文件）`
                      : `共加载 ${cloudTracks.length} 首曲目`}
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {cloudTracks.length > 0 && (
                <>
                  <Button
                    size="sm"
                    onClick={() => void playTrack(cloudTracks[0], cloudTracks)}
                    className="btn-3d-tactile rounded-full bg-white text-xs font-semibold text-zinc-950"
                  >
                    <Play className="mr-1 h-3.5 w-3.5 fill-current" />
                    播放全部
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={async () => {
                      await playTrack(cloudTracks[0], cloudTracks);
                      openElysiumStage();
                    }}
                    className="rounded-full border-cyan-400/40 bg-cyan-400/12 text-xs text-cyan-200"
                  >
                    <Sparkles className="mr-1 h-3.5 w-3.5" />
                    送入乐土
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => void handleCloneCloudToLocal()}
                    className="rounded-full text-xs text-white/75 hover:bg-white/10"
                  >
                    存为本地歌单
                  </Button>
                </>
              )}
              <Button
                size="sm"
                variant="ghost"
                onClick={() => setOpenedCloudPl(null)}
                className="rounded-full text-xs text-white/70 hover:bg-white/10"
              >
                返回歌单列表
              </Button>
            </div>
          </div>

          {!cloudLoading &&
            provider === 'qq' &&
            openedCloudPl.trackCount > cloudTracks.length &&
            cloudTracks.length > 0 && (
              <div className="glass-3d-card flex flex-wrap items-center justify-between gap-2.5 rounded-2xl border border-amber-400/35 bg-amber-400/10 px-4 py-3 text-xs">
                <p className="min-w-0 flex-1 leading-relaxed text-amber-200">
                  QQ 音乐当前仅下发了 {cloudTracks.length} / {openedCloudPl.trackCount} 首公开曲目，其余{' '}
                  {openedCloudPl.trackCount - cloudTracks.length} 首属于本地导入/无版权/私密曲目。
                  {account.authMode === 'cookie'
                    ? '若登录态已过期，点击右侧重新网页授权即可完整拉回并全网自动补播。'
                    : '点击右侧完成「QQ 网页登录授权」，即可同步全部曲目并全网自动补播！'}
                </p>
                <Button
                  type="button"
                  size="sm"
                  disabled={qqReauthBusy}
                  onClick={() => void handleQuickQqAuthInLibrary()}
                  className="btn-3d-tactile h-8 shrink-0 rounded-full bg-white px-3.5 text-xs font-semibold text-zinc-950"
                >
                  {qqReauthBusy ? (
                    <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Globe className="mr-1 h-3.5 w-3.5" />
                  )}
                  {account.authMode === 'cookie' ? '重新网页授权' : '网页登录补全'}
                </Button>
              </div>
            )}

          {cloudLoading ? (
            <div className="space-y-2">
              {Array.from({ length: 6 }).map((_, i) => (
                <div key={i} className="h-16 animate-pulse rounded-2xl bg-white/[0.04]" />
              ))}
            </div>
          ) : cloudTracks.length === 0 ? (
            <div className="glass-3d-card rounded-3xl p-8 text-center text-sm text-white/55">
              该云端歌单暂无可读取曲目（若为私密歌单请使用 Cookie 授权接入）
            </div>
          ) : (
            <div className="space-y-1.5">
              {cloudTracks.map((t, i) => (
                <TrackRow key={t.id} track={t} index={i} contextList={cloudTracks} />
              ))}
            </div>
          )}
        </div>
      );
    }

    return (
      <div className="space-y-4">
        {/* 云端账号信息横幅 */}
        <div className="glass-3d-card flex flex-wrap items-center justify-between gap-3 rounded-2xl p-3.5">
          <div className="flex items-center gap-3">
            {account.avatarUrl && (
              <img
                src={account.avatarUrl}
                alt={account.nickname}
                referrerPolicy="no-referrer"
                className="h-10 w-10 rounded-full border border-white/20 object-cover"
              />
            )}
            <div>
              <p className="text-sm font-bold text-white">
                {account.nickname} 的{label}
              </p>
              <p className="text-[11px] text-white/55">
                已同步 {account.playlists.length} 个云端歌单 · {account.vipLabel}
              </p>
            </div>
          </div>
          <Button
            size="sm"
            variant="secondary"
            disabled={accountBusy}
            onClick={() => void onRefresh()}
            className="h-8 rounded-full bg-white/10 text-xs text-white hover:bg-white/15"
          >
            <RefreshCw className={cn('mr-1.5 h-3.5 w-3.5', accountBusy && 'animate-spin')} />
            刷新云端歌单
          </Button>
        </div>

        {/* 3D 黑胶云端歌单卡片墙 */}
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {account.playlists.map((pl) => (
            <SpatialCard3D
              key={`${pl.provider}_${pl.id}`}
              maxTilt={10}
              onClick={() => void handleOpenCloudPlaylist(pl)}
              className="cursor-pointer p-4"
            >
              <div className="flex items-center gap-3.5">
                <div className="relative h-15 w-15 shrink-0">
                  <div className="vinyl-grooves absolute inset-0.5 translate-x-2.5 rounded-full opacity-85" />
                  <TrackArtwork
                    src={pl.coverUrl}
                    alt={pl.name}
                    className="relative z-10 h-full w-full rounded-xl ring-1 ring-white/20"
                  />
                </div>
                <div className="min-w-0 flex-1 pl-1">
                  <div className="flex items-center gap-1.5">
                    <p className="truncate text-sm font-bold text-white">{pl.name}</p>
                    {pl.isLikedList && (
                      <Heart className="h-3.5 w-3.5 shrink-0 fill-rose-400 text-rose-400" />
                    )}
                  </div>
                  <p className="mt-1 text-xs text-white/55">
                    {pl.trackCount > 0 ? `${pl.trackCount} 首曲目` : '点击展开曲目'}
                  </p>
                </div>
              </div>
            </SpatialCard3D>
          ))}
        </div>
      </div>
    );
  };

  const defaultTab = neteaseAccount?.connected
    ? 'netease'
    : qqAccount?.connected
      ? 'qq'
      : qishuiAccount?.connected
        ? 'qishui'
        : 'favorites';

  return (
    <div className="mx-auto max-w-5xl space-y-6 pb-10">
      <BlurFade delay={0.02} duration={0.32}>
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h1 className="text-2xl font-bold tracking-tight text-white">私人唱片馆</h1>
            <p className="mt-0.5 text-xs text-white/55">
              本机收藏、自建黑胶歌单、云端同步的网易云 / QQ / 汽水音乐歌单与本地无损音频
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button
              size="sm"
              variant="outline"
              onClick={() => setImportOpen(true)}
              className="btn-3d-tactile rounded-full border-white/14 bg-white/[0.06] text-xs text-white hover:bg-white/14"
            >
              <Import className="mr-1.5 h-3.5 w-3.5 text-cyan-300" />
              导入歌单
            </Button>
            <Button
              size="sm"
              onClick={() => setNewPlOpen(true)}
              className="btn-3d-tactile rounded-full bg-white text-xs font-semibold text-zinc-950 hover:bg-zinc-200"
            >
              <Plus className="mr-1.5 h-3.5 w-3.5" />
              新建歌单
            </Button>
          </div>
        </div>
      </BlurFade>

      {/* 3D 统计悬浮卡矩阵 */}
      <BlurFade delay={0.05} duration={0.35}>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          {[
            { label: '本机收藏', value: favorites.length, accent: 'text-rose-300' },
            {
              label: '网易云云端歌单',
              value: neteaseAccount?.connected ? neteaseAccount.playlists.length : '未接入',
              accent: 'text-rose-200',
            },
            {
              label: 'QQ 音乐云端歌单',
              value: qqAccount?.connected ? qqAccount.playlists.length : '未接入',
              accent: 'text-emerald-300',
            },
            { label: '已下载到本地', value: cachedTracks.length, accent: 'text-emerald-300' },
          ].map((stat) => (
            <SpatialCard3D key={stat.label} maxTilt={10} className="p-4">
              <p className="text-[11px] text-white/55">{stat.label}</p>
              <p className={`tabular-nums mt-1.5 text-xl font-bold ${stat.accent}`}>
                {stat.value}
              </p>
            </SpatialCard3D>
          ))}
        </div>
      </BlurFade>

      <Tabs defaultValue={defaultTab} className="w-full">
        <div className="no-scrollbar overflow-x-auto pb-1">
          <TabsList className="glass-3d-dock border border-white/10">
            <TabsTrigger value="favorites" className="gap-1.5 text-xs">
              <Heart className="h-3.5 w-3.5" />
              我喜欢 ({favorites.length})
            </TabsTrigger>
            <TabsTrigger value="cached" className="gap-1.5 text-xs">
              <HardDriveDownload className="h-3.5 w-3.5 text-emerald-300" />
              已下载 ({cachedTracks.length})
            </TabsTrigger>
            <TabsTrigger value="netease" className="gap-1.5 text-xs">
              <Cloud className="h-3.5 w-3.5 text-rose-300" />
              网易云 ({neteaseAccount?.playlists.length || 0})
            </TabsTrigger>
            <TabsTrigger value="qq" className="gap-1.5 text-xs">
              <Cloud className="h-3.5 w-3.5 text-emerald-300" />
              QQ 音乐 ({qqAccount?.playlists.length || 0})
            </TabsTrigger>
            <TabsTrigger value="qishui" className="gap-1.5 text-xs">
              <Cloud className="h-3.5 w-3.5 text-cyan-300" />
              汽水 ({qishuiAccount?.playlists.length || 0})
            </TabsTrigger>
            <TabsTrigger value="playlists" className="gap-1.5 text-xs">
              <ListMusic className="h-3.5 w-3.5" />
              本机歌单 ({playlists.length})
            </TabsTrigger>
            <TabsTrigger value="history" className="gap-1.5 text-xs">
              <History className="h-3.5 w-3.5" />
              最近 ({history.length})
            </TabsTrigger>
            <TabsTrigger value="local" className="gap-1.5 text-xs">
              <FileAudio className="h-3.5 w-3.5" />
              本地 ({localTracks.length})
            </TabsTrigger>
          </TabsList>
        </div>

        <TabsContent value="favorites" className="mt-4 space-y-2">
          {favorites.length === 0 ? (
            <div className="glass-3d-card rounded-3xl p-10 text-center text-sm text-white/50">
              还没有收藏的曲目，在首页黑胶唱片架点击爱心即可收藏到这里
            </div>
          ) : (
            favorites.map((t, i) => (
              <TrackRow key={t.id} track={t} index={i} contextList={favorites} />
            ))
          )}
        </TabsContent>

        <TabsContent value="cached" className="mt-4 space-y-4">
          <SpatialCard3D maxTilt={6} className="p-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <p className="flex items-center gap-2 text-sm font-bold text-white">
                  <HardDriveDownload className="h-4 w-4 text-emerald-300" />
                  已下载到本地的音乐（免网直听）
                </p>
                <p className="mt-0.5 text-xs text-white/55">
                  已下载 {cachedTracks.length} 首 · 占用{' '}
                  {(cachedTotalBytes / (1024 * 1024)).toFixed(1)} MB · 播放 0ms 秒开，绝不自动换错源（可在设置中心导出到系统 Music 目录）
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {cachedTracks.length > 0 && (
                  <>
                    <Button
                      size="sm"
                      onClick={() => {
                        const offlinePlaylist: MusicTrack[] = cachedTracks.map((c) => ({
                          id: c.trackId,
                          rawId: c.trackId,
                          sourceId: 'offline_cache',
                          platform: 'local',
                          sourceName: '本地离线缓存',
                          title: c.title,
                          artist: c.artist,
                          album: c.album,
                          durationSec: c.durationSec,
                          artworkUrl: c.artworkUrl,
                          directUrl: c.audioUri,
                        }));
                        void playTrack(offlinePlaylist[0], offlinePlaylist);
                      }}
                      className="btn-3d-tactile rounded-full bg-white text-xs font-semibold text-zinc-950 hover:bg-zinc-200"
                    >
                      <Play className="mr-1 h-3.5 w-3.5 fill-current" />
                      播放全部离线曲
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => void clearAllCachedTracks()}
                      className="rounded-full text-xs text-white/55 hover:bg-rose-500/15 hover:text-rose-300"
                    >
                      <Trash2 className="mr-1 h-3.5 w-3.5" />
                      清空缓存
                    </Button>
                  </>
                )}
              </div>
            </div>
          </SpatialCard3D>

          {cachedTracks.length === 0 ? (
            <div className="glass-3d-card rounded-3xl p-10 text-center text-sm text-white/55">
              <p>还没有手动缓存的离线歌曲</p>
              <p className="mt-1.5 text-xs text-white/40">
                在播放舞台顶部或任意歌曲右侧点「下载箭头」图标，即可把选准的歌永久存到本地，无网飞行模式直接畅听
              </p>
            </div>
          ) : (
            <div className="space-y-1.5">
              {cachedTracks.map((item, idx) => {
                const offlinePlaylist: MusicTrack[] = cachedTracks.map((c) => ({
                  id: c.trackId,
                  rawId: c.trackId,
                  sourceId: 'offline_cache',
                  platform: 'local',
                  sourceName: '本地离线缓存',
                  title: c.title,
                  artist: c.artist,
                  album: c.album,
                  durationSec: c.durationSec,
                  artworkUrl: c.artworkUrl,
                  directUrl: c.audioUri,
                }));
                const targetTrack = offlinePlaylist[idx];
                const mbText =
                  item.sizeBytes > 0 ? `${(item.sizeBytes / (1024 * 1024)).toFixed(1)} MB` : '';
                return (
                  <div
                    key={item.trackId}
                    className="flex items-center gap-3 rounded-2xl border border-emerald-400/18 bg-white/[0.03] px-3 py-2.5 transition hover:border-emerald-400/40 hover:bg-white/[0.06]"
                  >
                    <button
                      type="button"
                      onClick={() => void playTrack(targetTrack, offlinePlaylist)}
                      className="flex min-w-0 flex-1 items-center gap-3 text-left"
                    >
                      <TrackArtwork
                        src={item.artworkUrl}
                        alt={item.title}
                        className="h-12 w-12 shrink-0 rounded-xl ring-1 ring-white/15"
                      />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2">
                          <p className="truncate text-sm font-semibold text-white">{item.title}</p>
                          <Badge className="h-4 shrink-0 border border-emerald-400/35 bg-emerald-400/15 px-1.5 text-[9px] text-emerald-200">
                            {item.quality.toUpperCase()}
                          </Badge>
                        </div>
                        <p className="mt-0.5 truncate text-xs text-white/55">
                          {item.artist}
                          {mbText ? ` · ${mbText}` : ''}
                          {item.sourceName ? ` · ${item.sourceName}` : ''}
                        </p>
                      </div>
                    </button>
                    <div className="flex shrink-0 items-center gap-0.5">
                      <button
                        type="button"
                        title="导出到手机 Music/Linse 公共目录"
                        aria-label={`导出 ${item.title} 到系统音乐目录`}
                        onClick={() => void exportCachedTrackToMusic(item.trackId)}
                        className="flex h-8 w-8 items-center justify-center rounded-full text-white/55 transition hover:bg-cyan-400/15 hover:text-cyan-200"
                      >
                        <FolderOutput className="h-4 w-4" />
                      </button>
                      <button
                        type="button"
                        aria-label={`删除 ${item.title} 本地下载`}
                        onClick={() => void removeCachedTrack(item.trackId)}
                        className="flex h-8 w-8 items-center justify-center rounded-full text-white/45 transition hover:bg-rose-500/15 hover:text-rose-300"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </TabsContent>

        <TabsContent value="netease" className="mt-4">
          {renderCloudSection('netease', neteaseAccount, refreshNeteaseAccount)}
        </TabsContent>

        <TabsContent value="qq" className="mt-4">
          {renderCloudSection('qq', qqAccount, refreshQQAccount)}
        </TabsContent>

        <TabsContent value="qishui" className="mt-4">
          {renderCloudSection('qishui', qishuiAccount, refreshQishuiAccount)}
        </TabsContent>

        <TabsContent value="playlists" className="mt-4 space-y-4">
          {selectedPlaylist ? (
            <div className="space-y-4">
              <div className="glass-3d-slab flex flex-wrap items-center justify-between gap-3 rounded-3xl p-4">
                <div className="flex items-center gap-3.5">
                  <TrackArtwork
                    src={selectedPlaylist.coverUrl}
                    alt={selectedPlaylist.name}
                    className="h-14 w-14 rounded-2xl ring-1 ring-white/20"
                  />
                  <div>
                    <h2 className="text-lg font-bold text-white">{selectedPlaylist.name}</h2>
                    <p className="text-xs text-white/55">{selectedPlaylist.tracks.length} 首曲目</p>
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  {selectedPlaylist.tracks.length > 0 && (
                    <Button
                      size="sm"
                      onClick={() =>
                        void playTrack(selectedPlaylist.tracks[0], selectedPlaylist.tracks)
                      }
                      className="btn-3d-tactile rounded-full bg-white text-xs font-semibold text-zinc-950"
                    >
                      <Play className="mr-1 h-3.5 w-3.5 fill-current" />
                      播放全部
                    </Button>
                  )}
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => setSelectedPlaylistId(null)}
                    className="rounded-full text-xs text-white/75 hover:bg-white/10"
                  >
                    返回歌单架
                  </Button>
                </div>
              </div>
              <div className="space-y-1.5">
                {selectedPlaylist.tracks.map((t, i) => (
                  <TrackRow
                    key={t.id}
                    track={t}
                    index={i}
                    contextList={selectedPlaylist.tracks}
                  />
                ))}
              </div>
            </div>
          ) : playlists.length === 0 ? (
            <div className="glass-3d-card rounded-3xl p-10 text-center text-sm text-white/50">
              尚未创建本地歌单，点击右上角「新建歌单」或从云端歌单直接一键克隆
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {playlists.map((pl) => (
                <SpatialCard3D key={pl.id} maxTilt={10} className="p-4">
                  <div className="flex items-center gap-3.5">
                    <button
                      type="button"
                      onClick={() => setSelectedPlaylistId(pl.id)}
                      className="flex min-w-0 flex-1 items-center gap-4 text-left"
                    >
                      <div className="relative h-15 w-15 shrink-0">
                        <div className="vinyl-grooves absolute inset-0.5 translate-x-2.5 rounded-full opacity-85" />
                        <TrackArtwork
                          src={pl.coverUrl || pl.tracks[0]?.artworkUrl}
                          alt={pl.name}
                          className="relative z-10 h-full w-full rounded-xl ring-1 ring-white/20"
                        />
                      </div>
                      <div className="min-w-0 pl-1">
                        <p className="truncate text-sm font-bold text-white">{pl.name}</p>
                        <p className="mt-1 text-xs text-white/55">{pl.tracks.length} 首曲目</p>
                      </div>
                    </button>
                    <button
                      type="button"
                      aria-label="删除歌单"
                      onClick={() => void deletePlaylist(pl.id)}
                      className="rounded-xl p-2 text-white/45 hover:bg-rose-500/15 hover:text-rose-300"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                </SpatialCard3D>
              ))}
            </div>
          )}
        </TabsContent>

        <TabsContent value="history" className="mt-4 space-y-2">
          {history.length === 0 ? (
            <div className="glass-3d-card rounded-3xl p-10 text-center text-sm text-white/50">
              暂无播放记录
            </div>
          ) : (
            history.map((t, i) => (
              <TrackRow key={`${t.id}_${i}`} track={t} index={i} contextList={history} />
            ))
          )}
        </TabsContent>

        <TabsContent value="local" className="mt-4 space-y-4">
          <input
            ref={localInputRef}
            type="file"
            multiple
            accept="audio/*,.mp3,.flac,.wav,.m4a,.ogg,.aac,.opus,.wma,.alac"
            className="hidden"
            onChange={(e) => {
              if (e.target.files) void importLocalFiles(e.target.files);
              e.target.value = '';
            }}
          />
          <input
            ref={localFolderInputRef}
            type="file"
            multiple
            {...({ webkitdirectory: '', directory: '' } as Record<string, string>)}
            className="hidden"
            onChange={(e) => {
              if (e.target.files) void importLocalFiles(e.target.files);
              e.target.value = '';
            }}
          />
          <SpatialCard3D maxTilt={6} className="p-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <p className="text-sm font-bold text-white">载入本机文件夹与无损音频</p>
                <p className="text-xs text-white/55">
                  支持递归导入整个音乐文件夹与 FLAC / WAV / MP3 / M4A / OGG / OPUS 原生硬解播放
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  onClick={() => {
                    if (isNativeApp()) void importLocalFolderNative();
                    else localFolderInputRef.current?.click();
                  }}
                  className="btn-3d-tactile rounded-full bg-white text-xs font-semibold text-zinc-950 hover:bg-zinc-200"
                >
                  <FolderOpen className="mr-1.5 h-3.5 w-3.5" />
                  导入音乐文件夹
                </Button>
                <Button
                  variant="outline"
                  onClick={() => {
                    if (isNativeApp()) void importLocalFilesNative();
                    else localInputRef.current?.click();
                  }}
                  className="rounded-full border-white/18 bg-white/[0.06] text-xs font-medium text-white hover:bg-white/12"
                >
                  <FileAudio className="mr-1.5 h-3.5 w-3.5" />
                  选择音频文件
                </Button>
                {localTracks.length > 0 && (
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => void clearLocalTracks()}
                    className="rounded-full text-xs text-white/55 hover:bg-rose-500/15 hover:text-rose-300"
                  >
                    <Trash2 className="mr-1 h-3.5 w-3.5" />
                    清空
                  </Button>
                )}
              </div>
            </div>
          </SpatialCard3D>

          {localTracks.length === 0 ? (
            <div className="glass-3d-card rounded-3xl p-10 text-center text-sm text-white/50">
              尚未导入本地音乐，点击上方「导入音乐文件夹」一键递归扫描手机或电脑中的全部无损曲目
            </div>
          ) : (
            <div className="space-y-1.5">
              {localTracks.map((t, i) => (
                <TrackRow key={t.id} track={t} index={i} contextList={localTracks} />
              ))}
            </div>
          )}
        </TabsContent>
      </Tabs>

      {/* 新建歌单弹窗 */}
      <Dialog open={newPlOpen} onOpenChange={setNewPlOpen}>
        <DialogContent className="glass-3d-slab max-w-sm border-white/14 text-white">
          <DialogHeader>
            <DialogTitle className="text-base">新建歌单</DialogTitle>
            <DialogDescription className="text-xs text-white/55">
              支持跨全网任意音源混排收藏
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <Input
              value={plName}
              onChange={(e) => setPlName(e.target.value)}
              placeholder="例如：深夜沉浸黑胶"
              className="border-white/15 bg-white/[0.06] text-white"
            />
            <Button
              onClick={() => {
                if (!plName.trim()) return;
                void createPlaylist(plName.trim());
                setPlName('');
                setNewPlOpen(false);
              }}
              className="btn-3d-tactile w-full rounded-xl bg-white font-semibold text-zinc-950"
            >
              创建
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      {/* 智能歌单导入弹窗 */}
      <Dialog open={importOpen} onOpenChange={setImportOpen}>
        <DialogContent className="glass-3d-slab max-w-md border-white/14 text-white">
          <DialogHeader>
            <DialogTitle className="text-base">智能导入歌单</DialogTitle>
            <DialogDescription className="text-xs text-white/55">
              支持歌单分享链接（经由 MusicFree 插件）或每行「歌名 - 歌手」自动全网跨源匹配
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <Input
              value={importName}
              onChange={(e) => setImportName(e.target.value)}
              placeholder="歌单名称"
              className="border-white/15 bg-white/[0.06] text-white"
            />
            <textarea
              value={importText}
              onChange={(e) => setImportText(e.target.value)}
              rows={5}
              placeholder={'海海海 - 阿悄\nRunning in the dark\n晴天 - 周杰伦'}
              className="w-full rounded-xl border border-white/15 bg-white/[0.06] p-3 text-xs text-white placeholder:text-white/40 focus:border-cyan-400/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400/60"
            />
            <Button
              disabled={importing || !importText.trim()}
              onClick={() => void handleSmartImport()}
              className="btn-3d-tactile w-full rounded-xl bg-white font-semibold text-zinc-950"
            >
              {importing ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : null}
              开始匹配导入
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
