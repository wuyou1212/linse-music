import { useEffect, useMemo, useState } from 'react';
import {
  Check,
  ChevronDown,
  Disc3,
  Globe,
  Loader2,
  PlugZap,
  RefreshCw,
  Search,
  Sparkles,
  X,
} from 'lucide-react';
import { toast } from 'sonner';
import { BlurFade } from '@/components/ui/blur-fade';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { VinylCarousel3D } from '@/components/spatial/VinylCarousel3D';
import { TrackRow } from '@/components/folia/TrackRow';
import { isNativeApp, LinseNative } from '@/services/httpBridge';
import { PLATFORM_LABELS } from '@/services/sources/lxCatalogSearch';
import { buildDiscoverSourceOptions } from '@/services/sources/sourceDiscoverFeed';
import { useLinseStore } from '@/store/useLinseStore';
import type { MusicTrack } from '@/types/music';
import { cn } from '@/lib/utils';

const HOT_KEYWORDS = ['黄金甲', 'Heartbeat', 'ENEMY', '短发女孩', '周杰伦', 'YOASOBI'];

/**
 * 极简克制的首页「发现 · 黑胶唱片阁」：
 * - 打开即聚焦 3D 黑胶滑动唱片架，顶部仅保留一行极简「标题 + 切源胶囊 + 刷新」
 * - 手机端点击顶栏放大镜再展开清爽搜歌抽屉（默认收起零杂乱）；桌面端右上内联极简搜歌
 * - 搜索严格只从用户已导入的音源与本地曲库检索
 */
export function DiscoverPage() {
  const discoverSourceId = useLinseStore((s) => s.discoverSourceId);
  const discoverTracks = useLinseStore((s) => s.discoverTracks);
  const discoverLoading = useLinseStore((s) => s.discoverLoading);
  const favorites = useLinseStore((s) => s.favorites);
  const localTracks = useLinseStore((s) => s.localTracks);
  const plugins = useLinseStore((s) => s.plugins);
  const neteaseAccount = useLinseStore((s) => s.neteaseAccount);
  const qqAccount = useLinseStore((s) => s.qqAccount);
  const qishuiAccount = useLinseStore((s) => s.qishuiAccount);
  const subsonicEnabled = useLinseStore((s) => s.settings.subsonic.enabled);

  const searchQuery = useLinseStore((s) => s.searchQuery);
  const searchFilter = useLinseStore((s) => s.searchFilter);
  const searchLoading = useLinseStore((s) => s.searchLoading);
  const searchResults = useLinseStore((s) => s.searchResults);
  const searchCounts = useLinseStore((s) => s.searchCounts);
  const searchOpen = useLinseStore((s) => s.searchOpen);

  const setSearchQuery = useLinseStore((s) => s.setSearchQuery);
  const setSearchFilter = useLinseStore((s) => s.setSearchFilter);
  const runSearch = useLinseStore((s) => s.runSearch);
  const clearSearch = useLinseStore((s) => s.clearSearch);
  const playTrack = useLinseStore((s) => s.playTrack);
  const selectDiscoverSource = useLinseStore((s) => s.selectDiscoverSource);
  const refreshDiscover = useLinseStore((s) => s.refreshDiscover);
  const connectQQ = useLinseStore((s) => s.connectQQ);
  const setActiveTab = useLinseStore((s) => s.setActiveTab);
  const openElysiumStage = useLinseStore((s) => s.openElysiumStage);

  const [sourceModalOpen, setSourceModalOpen] = useState(false);
  const [visibleLimit, setVisibleLimit] = useState(120);
  const [qqUpgrading, setQqUpgrading] = useState(false);

  useEffect(() => {
    setVisibleLimit(120);
  }, [discoverSourceId]);

  const currentQqPlaylistMeta = useMemo(() => {
    if (!qqAccount?.connected) return null;
    if (discoverSourceId.startsWith('qq_pl:')) {
      const pid = discoverSourceId.slice(6);
      return qqAccount.playlists.find((p) => p.id === pid) || null;
    }
    if (discoverSourceId === 'qq_personal') {
      return (
        qqAccount.playlists.find((p) => p.isLikedList && p.trackCount > 0) ||
        [...qqAccount.playlists].sort((a, b) => (b.trackCount || 0) - (a.trackCount || 0))[0] ||
        null
      );
    }
    return null;
  }, [qqAccount, discoverSourceId]);

  const showQqPartialNotice = Boolean(
    !discoverLoading &&
      currentQqPlaylistMeta &&
      currentQqPlaylistMeta.trackCount > discoverTracks.length &&
      discoverTracks.length > 0,
  );

  const handleQuickQqWebAuth = async () => {
    if (!isNativeApp()) {
      setActiveTab('settings');
      toast.info('请在设置中通过 QQ 网页登录或 Cookie 授权以解锁隐藏的本地/无版权曲目');
      return;
    }
    setQqUpgrading(true);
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
        await refreshDiscover(discoverSourceId);
      } else {
        toast.error('未检测到 QQ 登录 Cookie，请完成后再点右上角「完成授权」');
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'QQ 网页授权失败');
    } finally {
      setQqUpgrading(false);
    }
  };

  const activePlugins = plugins.filter((p) => p.enabled && p.status === 'ready');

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

  const activeSourceMeta =
    sourceOptions.find((o) => o.id === discoverSourceId) || sourceOptions[0];

  // 搜索严格仅从用户已导入的音源（MusicFree / LX / 青听）+ 本地曲库检索
  const filterTabs = useMemo(() => {
    const tabs: Array<{ id: string; label: string; custom?: boolean }> = [
      { id: 'all', label: '全部已导音源' },
    ];
    const seen = new Set<string>(['all']);
    const sortedActive = [...activePlugins].sort((a, b) => a.priority - b.priority);

    for (const p of sortedActive) {
      if (p.format === 'musicfree' && !seen.has(p.id)) {
        seen.add(p.id);
        tabs.push({ id: p.id, label: p.name, custom: true });
      }
    }

    for (const p of sortedActive) {
      if (p.format === 'lx' || p.format === 'qingmusic') {
        for (const code of p.platforms) {
          const lower = code.toLowerCase();
          if (['wy', 'tx', 'kw', 'kg', 'mg', 'bilibili', 'bili'].includes(lower)) {
            const norm = lower === 'bili' ? 'bilibili' : lower;
            if (!seen.has(norm)) {
              seen.add(norm);
              const qingName = p.qingLines?.find((l) => l.id.toLowerCase() === lower)?.name;
              tabs.push({
                id: norm,
                label: qingName ? `${qingName} (${norm.toUpperCase()})` : PLATFORM_LABELS[norm] || norm.toUpperCase(),
                custom: true,
              });
            }
          }
        }
      }
    }

    if (subsonicEnabled) tabs.push({ id: 'subsonic', label: 'Navidrome' });
    if (localTracks.length > 0) tabs.push({ id: 'local', label: '本地曲库' });
    return tabs;
  }, [activePlugins, subsonicEnabled, localTracks.length]);

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!searchQuery.trim()) return;
    void runSearch(searchQuery.trim(), searchFilter);
  };

  const handlePlayAndElysium = async (track: MusicTrack, list: MusicTrack[]) => {
    void playTrack(track, list);
    openElysiumStage();
  };

  return (
    <div className="mx-auto max-w-6xl space-y-5 pb-10">
      {/* 极简单行顶栏：标题 + 单颗切源胶囊 + 刷新（桌面端内联极简搜歌；手机端由顶栏放大镜呼出） */}
      <BlurFade delay={0.02} duration={0.28}>
        <div className="flex items-center justify-between gap-2.5">
          <h1 className="shrink-0 text-xl font-bold tracking-tight text-white sm:text-2xl">
            黑胶唱片阁
          </h1>

          <div className="flex min-w-0 items-center justify-end gap-2">
            {/* 桌面端轻量搜歌框 */}
            <form onSubmit={handleSearchSubmit} className="hidden items-center gap-1.5 lg:flex">
              <div className="glass-3d-dock relative w-64 rounded-full">
                <Search className="pointer-events-none absolute left-3.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-white/45" />
                <input
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="搜已导音源歌曲..."
                  className="h-9 w-full rounded-full bg-transparent pl-9 pr-8 text-xs text-white placeholder:text-white/45 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400/55"
                />
                {searchQuery && (
                  <button
                    type="button"
                    aria-label="清空搜索"
                    onClick={clearSearch}
                    className="absolute right-2 top-1/2 -translate-y-1/2 rounded-full p-0.5 text-white/50 hover:bg-white/10 hover:text-white"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
              <Button
                type="submit"
                size="sm"
                disabled={searchLoading || !searchQuery.trim()}
                className="btn-3d-tactile h-9 rounded-full bg-white px-4 text-xs font-semibold text-zinc-950 hover:bg-zinc-200"
              >
                {searchLoading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : '搜索'}
              </Button>
            </form>

            {/* 紧凑切源主胶囊 */}
            <button
              type="button"
              onClick={() => setSourceModalOpen(true)}
              className="glass-3d-dock flex h-9 min-w-0 items-center gap-1.5 rounded-full px-3 text-xs font-medium text-white transition hover:border-cyan-400/50"
            >
              <span
                className="h-2 w-2 shrink-0 rounded-full shadow-[0_0_8px_currentColor]"
                style={{
                  backgroundColor: activeSourceMeta?.accent || '#22d3ee',
                  color: activeSourceMeta?.accent || '#22d3ee',
                }}
              />
              <span className="max-w-[132px] truncate sm:max-w-[180px]">
                {activeSourceMeta?.label || '切换源'}
              </span>
              <ChevronDown className="h-3.5 w-3.5 shrink-0 text-white/55" />
            </button>

            <Button
              size="icon"
              variant="ghost"
              title="刷新当前源唱片"
              disabled={discoverLoading}
              onClick={() => void refreshDiscover(discoverSourceId)}
              className="glass-3d-dock h-9 w-9 shrink-0 rounded-full text-white/75 hover:text-cyan-200"
            >
              <RefreshCw className={cn('h-3.5 w-3.5', discoverLoading && 'animate-spin')} />
            </Button>
          </div>
        </div>
      </BlurFade>

      {/* 可收起的纯净搜索抽屉（点击顶栏放大镜或提交搜索后展开） */}
      {searchOpen && (
        <BlurFade delay={0.02} duration={0.24}>
          <section className="glass-3d-slab space-y-3.5 rounded-[26px] p-4 sm:p-5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Search className="h-4 w-4 text-cyan-300" />
                <h2 className="text-sm font-bold text-white">
                  {searchQuery ? `搜索：「${searchQuery}」` : '搜索已导入音源'}
                </h2>
                {!searchLoading && searchResults.length > 0 && (
                  <Badge className="bg-cyan-400/20 text-[10px] text-cyan-200">
                    {searchResults.length} 首
                  </Badge>
                )}
              </div>
              <Button
                size="sm"
                variant="ghost"
                onClick={clearSearch}
                className="h-7 rounded-full px-2.5 text-xs text-white/70 hover:bg-white/10 hover:text-white"
              >
                <X className="mr-1 h-3.5 w-3.5" />
                收起
              </Button>
            </div>

            {/* 抽屉内搜索输入框（移动端点击顶栏 🔍 即可直接打字搜索） */}
            <form onSubmit={handleSearchSubmit} className="flex items-center gap-2">
              <div className="relative flex-1">
                <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-white/45" />
                <input
                  autoFocus
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="输入歌名、歌手或专辑（仅查已导入音源）..."
                  className="h-10 w-full rounded-full border border-white/14 bg-white/[0.06] pl-10 pr-8 text-sm text-white placeholder:text-white/40 focus:border-cyan-400/55 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400/55"
                />
                {searchQuery && (
                  <button
                    type="button"
                    aria-label="清空输入"
                    onClick={() => setSearchQuery('')}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-full p-1 text-white/50 hover:text-white"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
              <Button
                type="submit"
                disabled={searchLoading || !searchQuery.trim()}
                className="btn-3d-tactile h-10 rounded-full bg-white px-4 text-xs font-semibold text-zinc-950 hover:bg-zinc-200"
              >
                {searchLoading ? <Loader2 className="h-4 w-4 animate-spin" /> : '搜索'}
              </Button>
            </form>

            {/* 快捷热词（仅在搜索抽屉内出现，不干扰首页） */}
            {!searchQuery && (
              <div className="no-scrollbar flex items-center gap-1.5 overflow-x-auto pb-0.5">
                {HOT_KEYWORDS.map((kw) => (
                  <button
                    key={kw}
                    type="button"
                    onClick={() => {
                      setSearchQuery(kw);
                      void runSearch(kw, 'all');
                    }}
                    className="shrink-0 rounded-full border border-white/10 bg-white/[0.05] px-3 py-1 text-[11px] text-white/75 transition hover:border-cyan-400/45 hover:text-white"
                  >
                    {kw}
                  </button>
                ))}
              </div>
            )}

            {/* 已导入音源筛选标签 */}
            <div className="no-scrollbar flex items-center gap-1.5 overflow-x-auto pb-0.5">
              {filterTabs.map((tab) => {
                const active = searchFilter === tab.id;
                const count = tab.id === 'all' ? searchResults.length : searchCounts[tab.id];
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setSearchFilter(tab.id)}
                    className={cn(
                      'flex shrink-0 items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium transition',
                      active
                        ? 'border-cyan-400/60 bg-cyan-400/20 text-cyan-100'
                        : 'border-white/10 bg-white/[0.04] text-white/65 hover:bg-white/[0.09] hover:text-white',
                    )}
                  >
                    {tab.custom && <Sparkles className="h-3 w-3 text-cyan-300" />}
                    <span>{tab.label}</span>
                    {typeof count === 'number' && count > 0 && (
                      <Badge className="h-4 bg-white/15 px-1.5 text-[10px] text-white">
                        {count}
                      </Badge>
                    )}
                  </button>
                );
              })}
            </div>

            {searchLoading ? (
              <div className="space-y-2">
                {Array.from({ length: 4 }).map((_, i) => (
                  <div
                    key={i}
                    className="h-15 animate-pulse rounded-2xl border border-white/5 bg-white/[0.04]"
                  />
                ))}
              </div>
            ) : searchQuery && searchResults.length === 0 ? (
              <div className="flex flex-col items-center gap-3 py-7 text-center">
                <p className="text-xs text-white/60">
                  {activePlugins.length === 0
                    ? '当前尚未导入任何音源，搜索仅从已导入的音源与本地曲库检索'
                    : '当前选中的已导入音源未找到匹配曲目，请切换上方音源标签或更换关键词'}
                </p>
                {activePlugins.length === 0 && (
                  <Button
                    size="sm"
                    onClick={() => setActiveTab('settings')}
                    className="btn-3d-tactile rounded-full bg-white px-5 text-xs font-semibold text-zinc-950 hover:bg-zinc-200"
                  >
                    <PlugZap className="mr-1.5 h-3.5 w-3.5" />
                    前往设置导入音源
                  </Button>
                )}
              </div>
            ) : searchResults.length > 0 ? (
              <div className="grid grid-cols-1 gap-2 lg:grid-cols-2">
                {searchResults.slice(0, 100).map((track, idx) => (
                  <TrackRow
                    key={track.id}
                    track={track}
                    index={idx}
                    contextList={searchResults}
                  />
                ))}
              </div>
            ) : null}
          </section>
        </BlurFade>
      )}

      {/* ==================== 主视觉焦点：3D 滑动黑胶唱片架 ==================== */}
      <BlurFade delay={0.05} duration={0.34}>
        <VinylCarousel3D
          tracks={discoverTracks}
          loading={discoverLoading}
          onPlayTrack={(t) => void playTrack(t, discoverTracks)}
          onEnterElysium={(t) => void handlePlayAndElysium(t, discoverTracks)}
        />
      </BlurFade>

      {/* 当前所选源曲目列表 */}
      <BlurFade delay={0.1} duration={0.36}>
        <section className="space-y-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Disc3 className="h-4 w-4 text-cyan-300" />
              <h2 className="text-base font-bold tracking-tight text-white">
                {activeSourceMeta?.label || '所选源'} · 曲目（{discoverTracks.length}）
              </h2>
            </div>
            <button
              type="button"
              onClick={() => setSourceModalOpen(true)}
              className="text-xs text-cyan-300/80 hover:text-cyan-200"
            >
              切换源
            </button>
          </div>

          {showQqPartialNotice && currentQqPlaylistMeta && (
            <div className="glass-3d-card flex flex-wrap items-center justify-between gap-2.5 rounded-2xl border border-amber-400/35 bg-amber-400/10 px-3.5 py-2.5 text-xs">
              <p className="min-w-0 flex-1 leading-relaxed text-amber-200">
                当前仅返回 {discoverTracks.length} / {currentQqPlaylistMeta.trackCount} 首：
                {qqAccount?.authMode === 'cookie'
                  ? 'QQ 登录态可能已过期，或歌单含受限本地/无版权曲目，点右侧重新网页授权即可拉齐全量并自动全网补播。'
                  : 'QQ 号免密直连会被官方隐藏本地/无版权/私密曲目，点击右侧「网页登录授权」即可完整同步全部曲目并全网补播！'}
              </p>
              <Button
                type="button"
                size="sm"
                disabled={qqUpgrading}
                onClick={() => void handleQuickQqWebAuth()}
                className="btn-3d-tactile h-8 shrink-0 rounded-full bg-white px-3.5 text-xs font-semibold text-zinc-950"
              >
                {qqUpgrading ? (
                  <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Globe className="mr-1 h-3.5 w-3.5" />
                )}
                {qqAccount?.authMode === 'cookie' ? '重新网页授权' : '网页登录补全'}
              </Button>
            </div>
          )}

          {discoverLoading && discoverTracks.length === 0 ? (
            <div className="space-y-2">
              {Array.from({ length: 6 }).map((_, idx) => (
                <div
                  key={idx}
                  className="h-16 animate-pulse rounded-2xl border border-white/5 bg-white/[0.04]"
                />
              ))}
            </div>
          ) : (
            <>
              <div className="grid grid-cols-1 gap-2.5 lg:grid-cols-2">
                {discoverTracks.slice(0, visibleLimit).map((track, idx) => (
                  <TrackRow
                    key={track.id}
                    track={track}
                    index={idx}
                    contextList={discoverTracks}
                  />
                ))}
              </div>
              {discoverTracks.length > visibleLimit && (
                <div className="flex justify-center pt-2">
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => setVisibleLimit(discoverTracks.length)}
                    className="glass-3d-dock h-9 rounded-full border-white/15 px-5 text-xs font-medium text-white hover:border-cyan-400/50 hover:text-cyan-200"
                  >
                    展开剩余 {discoverTracks.length - visibleLimit} 首（共 {discoverTracks.length} 首）
                  </Button>
                </div>
              )}
            </>
          )}
        </section>
      </BlurFade>

      {/* 首页切换展示数据源弹窗（取代杂乱的多行横滑条） */}
      <Dialog open={sourceModalOpen} onOpenChange={setSourceModalOpen}>
        <DialogContent className="glass-3d-slab max-w-md border-white/15 text-white">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-base">
              <Disc3 className="h-4 w-4 text-cyan-300" />
              切换唱片阁展示的数据源
            </DialogTitle>
            <DialogDescription className="text-xs text-white/55">
              选择个人网易云 / QQ 音乐歌单、已导入音源或本地无损曲库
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
