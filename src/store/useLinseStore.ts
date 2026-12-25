import { create } from 'zustand';
import { get, set } from 'idb-keyval';
import { toast } from 'sonner';
import { audioEngine } from '@/services/audioEngine';
import { applyPaletteCssVars, DEFAULT_PALETTE, extractPaletteFromArtwork } from '@/services/colorExtractor';
import { fetchLyricsForTrack, parseLyrics } from '@/services/lyricsEngine';
import {
  invalidateStreamCache,
  resolveOpenFallbackStream,
  resolvePlayableStream,
  searchAllSources,
} from '@/services/musicAggregator';
import {
  connectNeteaseAccount,
  fetchNeteasePlaylistTracks,
  fetchNeteaseUserPlaylists,
} from '@/services/accounts/neteaseAccount';
import {
  connectQQMusicAccount,
  fetchQQPlaylistTracks,
} from '@/services/accounts/qqMusicAccount';
import {
  connectQishuiAccount,
  fetchQishuiPlaylistByLink,
  fetchQishuiPlaylistTracks,
} from '@/services/accounts/qishuiAccount';
import {
  hydratePluginsFromStorage,
  installPluginFromText,
  installPluginFromUrl,
  mergePluginList,
  persistPlugins,
  readCachedPluginsSync,
  removePluginRuntime,
  syncPluginUserVariables,
} from '@/services/plugins/pluginManager';
import { importSheetViaMusicFree } from '@/services/plugins/musicFreeRuntime';
import { fetchDiscoverTracksBySource } from '@/services/sources/sourceDiscoverFeed';
import { convertNativeFileSrc, isNativeApp, LinseNative } from '@/services/httpBridge';
import { prefetchBiliRuntime } from '@/services/sources/bilibiliSource';
import {
  applyAppTheme,
  DEFAULT_APP_THEME,
  getAppThemeById,
} from '@/services/themePresets';
import type {
  AppSettings,
  AppThemeId,
  CachedTrackEntry,
  CloudPlaylistSummary,
  ConnectedAccount,
  ElysiumBlurStyle,
  ElysiumFilter,
  ElysiumMode,
  ElysiumThemePreset,
  InstalledPlugin,
  LyricCandidate,
  LyricLine,
  MusicTrack,
  NavTab,
  PaletteColors,
  QualityLevel,
  RepeatMode,
  StreamResolution,
  SubsonicConfig,
  UserPlaylist,
} from '@/types/music';

const STORAGE_KEYS = {
  favorites: 'linse_favorites_v2',
  playlists: 'linse_playlists_v2',
  history: 'linse_history_v2',
  localTracks: 'linse_local_tracks_v1',
  settings: 'linse_settings_v4',
  lyricOffsets: 'linse_lyric_offsets_v2',
  neteaseAccount: 'linse_account_netease_v1',
  qqAccount: 'linse_account_qq_v1',
  qishuiAccount: 'linse_account_qishui_v1',
};

export const EQ_PRESETS: Record<string, { label: string; bands: number[] }> = {
  flat: { label: '原音纯净', bands: [0, 0, 0, 0, 0] },
  spatial_hall: { label: '3D 空间声场', bands: [2.5, 1.0, 0, 2.2, 3.8] },
  bass_boost: { label: '深潜低频', bands: [6.0, 3.5, 0, 0.5, 1.0] },
  vocal_clear: { label: '清澈人声', bands: [-1.5, 0.5, 4.0, 3.0, 1.0] },
  acg_bright: { label: '二次元通透', bands: [2.0, 0.5, 1.5, 3.5, 5.0] },
  night_soft: { label: '深夜柔和', bands: [3.0, 1.5, -1.0, -2.0, -3.0] },
};

const THEME_STORAGE_KEY = 'linse_app_theme_v1';

function readThemeSync(): AppThemeId {
  try {
    const raw = localStorage.getItem(THEME_STORAGE_KEY);
    if (raw) return getAppThemeById(raw).id;
  } catch {
    // ignore
  }
  return DEFAULT_APP_THEME;
}

const INITIAL_BOOT_THEME = readThemeSync();
// 启动即同步挂载已保存的主题色（零闪烁告别纯黑冷启动）
applyAppTheme(INITIAL_BOOT_THEME);

const DEFAULT_SETTINGS: AppSettings = {
  appTheme: INITIAL_BOOT_THEME,
  elysiumMode: 'fluid_wave',
  elysiumFilter: 'ai_dark',
  elysiumBlurStyle: 'fluid',
  elysiumThemePreset: 'ai',
  elysiumIntensity: 82,
  fullTint: true,
  discoverSourceId: 'wy_chart',
  preferredQuality: '320k',
  autoFallback: true,
  smartBeat: true,
  showTranslation: true,
  spatial3DEnabled: true,
  dynamicIslandEnabled: true,
  playbackRate: 1,
  volume: 0.88,
  eqPreset: 'spatial_hall',
  eqBands: [2.5, 1.0, 0, 2.2, 3.8],
  subsonic: {
    enabled: false,
    serverUrl: '',
    username: '',
    password: '',
  },
};

function readAccountSync(key: string): ConnectedAccount | null {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as ConnectedAccount;
    return parsed?.connected ? parsed : null;
  } catch {
    return null;
  }
}

async function persistAccount(key: string, account: ConnectedAccount | null): Promise<void> {
  try {
    if (account) localStorage.setItem(key, JSON.stringify(account));
    else localStorage.removeItem(key);
  } catch {
    // ignore
  }
  try {
    await set(key, account);
  } catch {
    // ignore
  }
}

interface LinseStore {
  initialized: boolean;
  activeTab: NavTab;
  setActiveTab: (tab: NavTab) => void;

  // 个人账号（网易云音乐 & QQ 音乐 & 汽水音乐）
  neteaseAccount: ConnectedAccount | null;
  qqAccount: ConnectedAccount | null;
  qishuiAccount: ConnectedAccount | null;
  accountBusy: boolean;
  connectNetease: (authMode: 'cookie' | 'uid', credential: string) => Promise<void>;
  disconnectNetease: () => Promise<void>;
  refreshNeteaseAccount: () => Promise<void>;
  connectQQ: (authMode: 'cookie' | 'uid', credential: string) => Promise<void>;
  disconnectQQ: () => Promise<void>;
  refreshQQAccount: () => Promise<void>;
  connectQishui: (authMode: 'cookie' | 'uid', credential: string) => Promise<void>;
  disconnectQishui: () => Promise<void>;
  refreshQishuiAccount: () => Promise<void>;
  addQishuiPlaylistLink: (shareInput: string) => Promise<void>;
  loadCloudPlaylistTracks: (playlist: CloudPlaylistSummary) => Promise<MusicTrack[]>;

  // 播放状态
  currentTrack: MusicTrack | null;
  queue: MusicTrack[];
  queueIndex: number;
  isPlaying: boolean;
  isBuffering: boolean;
  isResolvingStream: boolean;
  positionSec: number;
  durationSec: number;
  streamInfo: StreamResolution | null;
  repeatMode: RepeatMode;
  shuffle: boolean;
  sleepTimerEndAt: number | null;
  queueDrawerOpen: boolean;
  setQueueDrawerOpen: (open: boolean) => void;

  // 全屏视觉演出舞台开关（点选乐土画廊唱片或底栏封面时放大冲入全屏 WebGL 流体演出）
  stageOpen: boolean;
  setStageOpen: (open: boolean) => void;
  // 乐土视觉参数（WebGL 流体烟雾 + 7q 同款逐字发光波浪 + 多视觉模式）
  elysiumMode: ElysiumMode;
  elysiumFilter: ElysiumFilter;
  elysiumBlurStyle: ElysiumBlurStyle;
  elysiumThemePreset: ElysiumThemePreset;
  elysiumIntensity: number;
  elysiumFullscreen: boolean;
  palette: PaletteColors;
  setElysiumMode: (mode: ElysiumMode) => void;
  setElysiumFilter: (filter: ElysiumFilter) => void;
  setElysiumBlurStyle: (style: ElysiumBlurStyle) => void;
  setElysiumThemePreset: (preset: ElysiumThemePreset) => void;
  setElysiumIntensity: (val: number) => void;
  setElysiumFullscreen: (full: boolean) => void;
  openElysiumStage: (mode?: ElysiumMode) => void;

  // 歌词状态
  lyrics: LyricLine[];
  lyricSourceLabel: string;
  lyricCandidates: LyricCandidate[];
  lyricOffsetMs: number;
  lyricOffsetsMap: Record<string, number>;
  applyLyricCandidate: (candidate: LyricCandidate) => void;
  importCustomLrcForCurrent: (rawLrc: string) => void;
  adjustLyricOffset: (deltaMs: number) => void;
  resetLyricOffset: () => void;

  // 发现页数据（按所选源动态展示 3D 黑胶唱片与榜单）
  discoverSourceId: string;
  discoverLoading: boolean;
  discoverTracks: MusicTrack[];
  selectDiscoverSource: (sourceId: string) => Promise<void>;
  refreshDiscover: (overrideSourceId?: string) => Promise<void>;

  // 内嵌全网搜索
  searchQuery: string;
  searchFilter: string;
  searchLoading: boolean;
  searchResults: MusicTrack[];
  searchCounts: Record<string, number>;
  searchOpen: boolean;
  setSearchOpen: (open: boolean) => void;
  setSearchQuery: (q: string) => void;
  setSearchFilter: (filter: string) => void;
  runSearch: (query?: string, filter?: string) => Promise<void>;
  clearSearch: () => void;

  // 音源与插件
  plugins: InstalledPlugin[];
  pluginBusy: boolean;
  installFromUrl: (url: string) => Promise<void>;
  installFromText: (text: string, fallbackName?: string) => Promise<void>;
  togglePluginEnabled: (id: string) => Promise<void>;
  removePlugin: (id: string) => Promise<void>;
  movePluginPriority: (id: string, dir: 'up' | 'down') => Promise<void>;
  updatePluginVars: (id: string, vars: Record<string, string>) => Promise<void>;

  // 曲库
  favorites: MusicTrack[];
  playlists: UserPlaylist[];
  history: MusicTrack[];
  localTracks: MusicTrack[];
  cachedTracks: CachedTrackEntry[];
  cachedTotalBytes: number;
  cachedStorageDir: string;
  cachingTrackIds: Record<string, number>;
  findCachedTrack: (track: MusicTrack) => CachedTrackEntry | null;
  refreshCachedTracks: () => Promise<void>;
  cacheTrackToLocal: (track: MusicTrack, explicitStream?: StreamResolution) => Promise<void>;
  exportCachedTrackToMusic: (trackId: string) => Promise<void>;
  removeCachedTrack: (trackId: string) => Promise<void>;
  clearAllCachedTracks: () => Promise<void>;
  isFavorite: (trackId: string) => boolean;
  toggleFavorite: (track: MusicTrack) => Promise<void>;
  createPlaylist: (name: string, description?: string) => Promise<UserPlaylist>;
  deletePlaylist: (id: string) => Promise<void>;
  addTrackToPlaylist: (playlistId: string, track: MusicTrack) => Promise<void>;
  removeTrackFromPlaylist: (playlistId: string, trackId: string) => Promise<void>;
  importPlaylistSmart: (name: string, input: string) => Promise<number>;
  importLocalFiles: (files: FileList | File[]) => Promise<void>;
  importLocalFolderNative: () => Promise<void>;
  importLocalFilesNative: () => Promise<void>;
  clearLocalTracks: () => Promise<void>;
  clearHistory: () => Promise<void>;

  // 播放控制
  initApp: () => Promise<void>;
  playTrack: (track: MusicTrack, contextList?: MusicTrack[]) => Promise<void>;
  switchCurrentTrackSource: (altTrack: MusicTrack, forcePluginId?: string) => Promise<void>;
  resolveWithCustomPlugin: (pluginId: string) => Promise<void>;
  togglePlay: () => Promise<void>;
  nextTrack: () => Promise<void>;
  prevTrack: () => Promise<void>;
  seekTo: (sec: number) => Promise<void>;
  cycleRepeatMode: () => void;
  toggleShuffle: () => void;
  addToQueueNext: (track: MusicTrack) => void;
  removeFromQueue: (index: number) => void;
  clearQueue: () => void;
  setSleepTimerMinutes: (minutes: number | null) => void;

  // 设置与备份
  settings: AppSettings;
  setAppTheme: (themeId: AppThemeId) => Promise<void>;
  updateSettings: (patch: Partial<AppSettings>) => Promise<void>;
  updateSubsonic: (patch: Partial<SubsonicConfig>) => Promise<void>;
  applyEqPreset: (presetKey: string) => Promise<void>;
  setEqBand: (index: number, gain: number) => Promise<void>;
  setVolume: (v: number) => Promise<void>;
  setPlaybackRate: (r: number) => Promise<void>;
  setPreferredQuality: (q: QualityLevel) => Promise<void>;
  exportBackupJson: () => string;
  importBackupJson: (raw: string) => Promise<void>;
}

let sleepTimerHandle: number | null = null;
let preloadTimerHandle: number | null = null;
let playRequestSerial = 0;
let rescuedPlaySerial = -1;
let discoverRequestSerial = 0;
let initStarted = false;

interface PreloadedEntry {
  stream: StreamResolution;
  expiresAt: number;
}
const preloadedStreamCache = new Map<string, PreloadedEntry>();

/** 根据播放毫秒与偏移查找当前句歌词（供灵动岛与通知栏实时显示） */
function findCurrentLyricLine(
  lyrics: LyricLine[],
  positionSec: number,
  offsetMs: number,
): LyricLine | null {
  if (!lyrics || lyrics.length === 0) return null;
  const tMs = positionSec * 1000 + offsetMs;
  let lo = 0;
  let hi = lyrics.length - 1;
  let idx = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (lyrics[mid].timeMs <= tMs) {
      idx = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return idx >= 0 ? lyrics[idx] : null;
}

/** 标准化歌名与歌手指纹，确保同一首歌在不同歌单入口也能自动命中已离线缓存的精准本地文件 */
function buildTrackCacheFingerprint(title: string, artist: string): string {
  const norm = (s: string) =>
    (s || '')
      .toLowerCase()
      .replace(/【[^】]*】|\[[^\]]*\]|\([^)]*\)|（[^）]*）/g, '')
      .replace(/['’`\-_·•.,!?！？，。：:；;~～""“”\s]+/g, '')
      .trim();
  const t = norm(title);
  const a = norm(artist.replace(/未知艺人|本地音乐|本地音频/g, ''));
  return t ? `${t}::${a}` : '';
}

function matchCachedEntry(list: CachedTrackEntry[], track: MusicTrack): CachedTrackEntry | null {
  if (!list || list.length === 0) return null;
  const byId = list.find((c) => c.trackId === track.id);
  if (byId) return byId;
  const fp = buildTrackCacheFingerprint(track.title, track.artist);
  if (!fp || fp.endsWith('::')) return null;
  return list.find((c) => buildTrackCacheFingerprint(c.title, c.artist) === fp) || null;
}

/** 计算队列中接下来的连续 N 首曲目（支持列表循环、顺序播放、随机播放） */
function collectUpcomingTracks(
  queue: MusicTrack[],
  queueIndex: number,
  shuffle: boolean,
  repeatMode: RepeatMode,
  maxCount: number,
): MusicTrack[] {
  if (queue.length === 0 || repeatMode === 'one') return [];
  const out: MusicTrack[] = [];
  const seen = new Set<string>();
  const currentId = queue[queueIndex]?.id;
  if (currentId) seen.add(currentId);

  if (shuffle && queue.length > 1) {
    const pool = queue.filter((t) => t.id !== currentId);
    // 洗牌抽取接下来的曲目
    for (let i = pool.length - 1; i > 0; i -= 1) {
      const j = Math.floor(Math.random() * (i + 1));
      [pool[i], pool[j]] = [pool[j], pool[i]];
    }
    return pool.slice(0, maxCount);
  }

  let cursor = queueIndex;
  const steps = Math.min(maxCount, queue.length - (queue.length > 1 ? 1 : 0));
  for (let i = 0; i < steps; i += 1) {
    let nextIdx = cursor + 1;
    if (nextIdx >= queue.length) {
      if (repeatMode === 'off') break;
      nextIdx = 0;
    }
    const cand = queue[nextIdx];
    if (!cand || (seen.has(cand.id) && queue.length > 1)) break;
    seen.add(cand.id);
    out.push(cand);
    cursor = nextIdx;
  }
  return out;
}

export const useLinseStore = create<LinseStore>((setState, getState) => {
  /**
   * 后台批量预热连续多首待播曲目并同步至 Android 原生队列：
   * - 本地/离线已缓存曲目 0ms 直接批量塞满（最多 30 首），断网息屏连播永不中断
   * - 在线曲目起播 450ms 后即刻并发预解析接下来的 5 首，每解析好 1 首立即增量推送原生队列，
   *   彻底根治切到后台 / 锁屏后 WebView 休眠导致不自动播下一首的顽疾！
   */
  const schedulePreloadNextTrack = (expectedSerial: number, delayMs = 450) => {
    if (preloadTimerHandle !== null) {
      window.clearTimeout(preloadTimerHandle);
      preloadTimerHandle = null;
    }
    const snap = getState();
    if (snap.repeatMode === 'one' || snap.queue.length === 0) {
      void audioEngine.clearPreloadedNext();
      return;
    }

    preloadTimerHandle = window.setTimeout(() => {
      preloadTimerHandle = null;
      if (playRequestSerial !== expectedSerial) return;
      const st = getState();
      if (st.repeatMode === 'one' || st.queue.length === 0) {
        void audioEngine.clearPreloadedNext();
        return;
      }

      const upcoming = collectUpcomingTracks(st.queue, st.queueIndex, st.shuffle, st.repeatMode, 24);
      if (upcoming.length === 0) {
        void audioEngine.clearPreloadedNext();
        return;
      }

      void (async () => {
        const resolvedMap = new Map<string, { track: MusicTrack; stream: StreamResolution }>();
        const pushSyncedQueue = () => {
          if (playRequestSerial !== expectedSerial) return;
          const ordered: Array<{ track: MusicTrack; stream: StreamResolution }> = [];
          for (const t of upcoming) {
            const hit = resolvedMap.get(t.id);
            if (hit) ordered.push(hit);
          }
          if (ordered.length > 0) {
            void audioEngine.syncUpcoming(ordered);
          }
        };

        // 1. 先 0ms 瞬间把所有本地文件 / 已离线缓存 / 内存热缓存曲目直接写入原生队列
        const needNetwork: MusicTrack[] = [];
        for (const t of upcoming) {
          const offlineHit = matchCachedEntry(getState().cachedTracks, t);
          if (offlineHit) {
            const s: StreamResolution = {
              url: offlineHit.audioUri,
              quality: (offlineHit.quality as QualityLevel) || 'flac',
              resolvedBy: '本地离线缓存',
            };
            resolvedMap.set(t.id, { track: t, stream: s });
            continue;
          }
          if (t.directUrl && !t.directUrl.startsWith('blob:')) {
            resolvedMap.set(t.id, {
              track: t,
              stream: { url: t.directUrl, headers: t.headers, quality: 'flac', resolvedBy: t.sourceName },
            });
            continue;
          }
          const cached = preloadedStreamCache.get(t.id);
          if (cached && cached.expiresAt > Date.now()) {
            resolvedMap.set(t.id, { track: t, stream: cached.stream });
            continue;
          }
          if (needNetwork.length < 5) {
            needNetwork.push(t);
          }
        }
        pushSyncedQueue();

        // 2. 对接下来最多 5 首在线曲目依次/分组快速预解析，每成功一首立刻推送更新原生后台队列
        for (const netTrack of needNetwork) {
          if (playRequestSerial !== expectedSerial) return;
          const cur = getState();
          try {
            const stream = await resolvePlayableStream({
              track: netTrack,
              plugins: cur.plugins,
              preferredQuality: cur.settings.preferredQuality,
              autoFallback: cur.settings.autoFallback,
              neteaseAccount: cur.neteaseAccount,
              qqAccount: cur.qqAccount,
            });
            if (playRequestSerial !== expectedSerial) return;
            preloadedStreamCache.set(netTrack.id, {
              stream,
              expiresAt: Date.now() + 18 * 60 * 1000,
            });
            resolvedMap.set(netTrack.id, { track: netTrack, stream });
            pushSyncedQueue();
          } catch {
            // 单首预解析失败不影响后续曲目预热
          }
        }
      })();
    }, delayMs);
  };

  return {
  initialized: false,
  activeTab: 'discover',
  setActiveTab: (tab) =>
    setState({
      activeTab: tab,
      elysiumFullscreen: tab === 'elysium' ? getState().elysiumFullscreen : false,
    }),

  neteaseAccount: null,
  qqAccount: null,
  qishuiAccount: null,
  accountBusy: false,

  connectNetease: async (authMode, credential) => {
    setState({ accountBusy: true });
    try {
      const acct = await connectNeteaseAccount({ authMode, credential });
      await persistAccount(STORAGE_KEYS.neteaseAccount, acct);
      setState({ neteaseAccount: acct, accountBusy: false });
      toast.success(`已接入网易云「${acct.nickname}」，同步 ${acct.playlists.length} 个云端歌单`);
      // 若发现页尚未手动选源，顺滑切换到网易云专属唱片架
      void getState().selectDiscoverSource('netease_personal');
    } catch (err) {
      setState({ accountBusy: false });
      toast.error(err instanceof Error ? err.message : '网易云音乐接入失败');
      throw err;
    }
  },

  disconnectNetease: async () => {
    await persistAccount(STORAGE_KEYS.neteaseAccount, null);
    setState({ neteaseAccount: null });
    toast.info('已断开网易云音乐账号');
    if (getState().discoverSourceId === 'netease_personal') {
      void getState().selectDiscoverSource('wy_chart');
    }
  },

  refreshNeteaseAccount: async () => {
    const acct = getState().neteaseAccount;
    if (!acct) return;
    setState({ accountBusy: true });
    try {
      const playlists = await fetchNeteaseUserPlaylists(acct.uid, acct.cookie);
      const next: ConnectedAccount = { ...acct, playlists, syncedAt: Date.now() };
      await persistAccount(STORAGE_KEYS.neteaseAccount, next);
      setState({ neteaseAccount: next, accountBusy: false });
      toast.success(`已刷新网易云歌单（${playlists.length} 个）`);
    } catch {
      setState({ accountBusy: false });
      toast.error('刷新网易云歌单失败');
    }
  },

  connectQQ: async (authMode, credential) => {
    setState({ accountBusy: true });
    try {
      const acct = await connectQQMusicAccount({ authMode, credential });
      await persistAccount(STORAGE_KEYS.qqAccount, acct);
      setState({ qqAccount: acct, accountBusy: false });
      toast.success(`已接入 QQ 音乐「${acct.nickname}」，同步 ${acct.playlists.length} 个歌单`);
      void getState().selectDiscoverSource('qq_personal');
    } catch (err) {
      setState({ accountBusy: false });
      toast.error(err instanceof Error ? err.message : 'QQ 音乐接入失败');
      throw err;
    }
  },

  disconnectQQ: async () => {
    await persistAccount(STORAGE_KEYS.qqAccount, null);
    setState({ qqAccount: null });
    toast.info('已断开 QQ 音乐账号');
    if (getState().discoverSourceId === 'qq_personal') {
      void getState().selectDiscoverSource('tx_chart');
    }
  },

  refreshQQAccount: async () => {
    const acct = getState().qqAccount;
    if (!acct) return;
    setState({ accountBusy: true });
    try {
      const refreshed = await connectQQMusicAccount({
        authMode: acct.authMode,
        credential: acct.cookie || acct.uid,
      });
      await persistAccount(STORAGE_KEYS.qqAccount, refreshed);
      setState({ qqAccount: refreshed, accountBusy: false });
      toast.success(`已刷新 QQ 音乐歌单（${refreshed.playlists.length} 个）`);
    } catch {
      setState({ accountBusy: false });
      toast.error('刷新 QQ 音乐歌单失败');
    }
  },

  connectQishui: async (authMode, credential) => {
    setState({ accountBusy: true });
    try {
      const acct = await connectQishuiAccount({ authMode, credential });
      await persistAccount(STORAGE_KEYS.qishuiAccount, acct);
      setState({ qishuiAccount: acct, accountBusy: false });
      toast.success(`已接入汽水音乐「${acct.nickname}」，同步 ${acct.playlists.length} 个歌单`);
      void getState().selectDiscoverSource('qishui_personal');
    } catch (err) {
      setState({ accountBusy: false });
      toast.error(err instanceof Error ? err.message : '汽水音乐接入失败');
      throw err;
    }
  },

  disconnectQishui: async () => {
    await persistAccount(STORAGE_KEYS.qishuiAccount, null);
    setState({ qishuiAccount: null });
    toast.info('已断开汽水音乐账号');
    if (
      getState().discoverSourceId === 'qishui_personal' ||
      getState().discoverSourceId.startsWith('qs_pl:')
    ) {
      void getState().selectDiscoverSource('qs_chart');
    }
  },

  refreshQishuiAccount: async () => {
    const acct = getState().qishuiAccount;
    if (!acct) return;
    setState({ accountBusy: true });
    try {
      const updatedPlaylists: CloudPlaylistSummary[] = [];
      for (const pl of acct.playlists) {
        const tracks = await fetchQishuiPlaylistTracks(pl, acct.cookie).catch(
          () => pl.cachedTracks || [],
        );
        updatedPlaylists.push({
          ...pl,
          trackCount: tracks.length || pl.trackCount,
          coverUrl: pl.coverUrl || tracks[0]?.artworkUrl,
          cachedTracks: tracks.length > 0 ? tracks : pl.cachedTracks,
        });
      }
      const next: ConnectedAccount = { ...acct, playlists: updatedPlaylists, syncedAt: Date.now() };
      await persistAccount(STORAGE_KEYS.qishuiAccount, next);
      setState({ qishuiAccount: next, accountBusy: false });
      toast.success(`已刷新汽水音乐歌单（${updatedPlaylists.length} 个）`);
    } catch {
      setState({ accountBusy: false });
      toast.error('刷新汽水音乐歌单失败');
    }
  },

  addQishuiPlaylistLink: async (shareInput) => {
    const acct = getState().qishuiAccount;
    setState({ accountBusy: true });
    try {
      const res = await fetchQishuiPlaylistByLink(shareInput, acct?.cookie);
      const base: ConnectedAccount = acct?.connected
        ? acct
        : {
            provider: 'qishui',
            connected: true,
            authMode: 'uid',
            uid: res.playlist.id,
            nickname: res.ownerName || '汽水音乐空间',
            avatarUrl: res.playlist.coverUrl,
            vipLabel: '歌单链接直连',
            playlists: [],
          };
      const mergedPl = [
        res.playlist,
        ...base.playlists.filter((p) => p.id !== res.playlist.id),
      ];
      const next: ConnectedAccount = {
        ...base,
        nickname: base.nickname === '汽水音乐账号' && res.ownerName ? res.ownerName : base.nickname,
        avatarUrl: base.avatarUrl || res.playlist.coverUrl,
        playlists: mergedPl,
        syncedAt: Date.now(),
      };
      await persistAccount(STORAGE_KEYS.qishuiAccount, next);
      setState({ qishuiAccount: next, accountBusy: false });
      toast.success(`已导入汽水歌单「${res.playlist.name}」（${res.tracks.length} 首）`);
    } catch (err) {
      setState({ accountBusy: false });
      toast.error(err instanceof Error ? err.message : '导入汽水歌单失败');
      throw err;
    }
  },

  loadCloudPlaylistTracks: async (playlist) => {
    if (playlist.provider === 'netease') {
      const cookie = getState().neteaseAccount?.cookie;
      return fetchNeteasePlaylistTracks(playlist.id, cookie, `网易云 · ${playlist.name}`);
    }
    if (playlist.provider === 'qishui') {
      const cookie = getState().qishuiAccount?.cookie;
      return fetchQishuiPlaylistTracks(playlist, cookie);
    }
    const cookie = getState().qqAccount?.cookie;
    return fetchQQPlaylistTracks(playlist.id, cookie, `QQ 音乐 · ${playlist.name}`);
  },

  currentTrack: null,
  queue: [],
  queueIndex: -1,
  isPlaying: false,
  isBuffering: false,
  isResolvingStream: false,
  positionSec: 0,
  durationSec: 0,
  streamInfo: null,
  repeatMode: 'all',
  shuffle: false,
  sleepTimerEndAt: null,
  queueDrawerOpen: false,
  setQueueDrawerOpen: (open) => setState({ queueDrawerOpen: open }),

  stageOpen: false,
  setStageOpen: (open) => setState({ stageOpen: open }),

  elysiumMode: 'fluid_wave',
  elysiumFilter: 'ai_dark',
  elysiumBlurStyle: 'fluid',
  elysiumThemePreset: 'ai',
  elysiumIntensity: 82,
  elysiumFullscreen: false,
  palette: DEFAULT_PALETTE,

  setElysiumMode: (mode) => {
    setState({ elysiumMode: mode });
    void getState().updateSettings({ elysiumMode: mode });
  },
  setElysiumFilter: (filter) => {
    setState({ elysiumFilter: filter });
    void getState().updateSettings({ elysiumFilter: filter });
  },
  setElysiumBlurStyle: (style) => {
    setState({ elysiumBlurStyle: style });
    void getState().updateSettings({ elysiumBlurStyle: style });
  },
  setElysiumThemePreset: (preset) => {
    setState({ elysiumThemePreset: preset });
    void getState().updateSettings({ elysiumThemePreset: preset });
  },
  setElysiumIntensity: (val) => {
    const clamped = Math.max(15, Math.min(100, Math.round(val)));
    setState({ elysiumIntensity: clamped });
    void getState().updateSettings({ elysiumIntensity: clamped });
  },
  setElysiumFullscreen: (full) => setState({ elysiumFullscreen: full }),
  openElysiumStage: (mode) => {
    if (mode) {
      setState({ elysiumMode: mode, stageOpen: true });
      void getState().updateSettings({ elysiumMode: mode });
    } else {
      setState({ stageOpen: true });
    }
  },

  lyrics: [],
  lyricSourceLabel: '等待播放',
  lyricCandidates: [],
  lyricOffsetMs: 0,
  lyricOffsetsMap: {},

  applyLyricCandidate: (candidate) => {
    const lines = parseLyrics(candidate.rawLrc, candidate.translatedLrc);
    setState({
      lyrics: lines,
      lyricSourceLabel: candidate.source,
    });
    toast.success(`已切换歌词：${candidate.source}`);
  },

  importCustomLrcForCurrent: (rawLrc) => {
    const lines = parseLyrics(rawLrc);
    if (lines.length === 0) {
      toast.error('未解析到有效歌词内容');
      return;
    }
    setState({
      lyrics: lines,
      lyricSourceLabel: '本地导入 LRC',
    });
    toast.success(`已载入本地歌词（${lines.length} 行）`);
  },

  adjustLyricOffset: (deltaMs) => {
    const { currentTrack, lyricOffsetMs, lyricOffsetsMap } = getState();
    const next = lyricOffsetMs + deltaMs;
    const nextMap = currentTrack
      ? { ...lyricOffsetsMap, [currentTrack.id]: next }
      : lyricOffsetsMap;
    setState({ lyricOffsetMs: next, lyricOffsetsMap: nextMap });
    void set(STORAGE_KEYS.lyricOffsets, nextMap);
  },

  resetLyricOffset: () => {
    const { currentTrack, lyricOffsetsMap } = getState();
    const nextMap = { ...lyricOffsetsMap };
    if (currentTrack) delete nextMap[currentTrack.id];
    setState({ lyricOffsetMs: 0, lyricOffsetsMap: nextMap });
    void set(STORAGE_KEYS.lyricOffsets, nextMap);
  },

  discoverSourceId: 'wy_chart',
  discoverLoading: false,
  discoverTracks: [],

  selectDiscoverSource: async (sourceId) => {
    setState({ discoverSourceId: sourceId });
    void getState().updateSettings({ discoverSourceId: sourceId });
    await getState().refreshDiscover(sourceId);
  },

  refreshDiscover: async (overrideSourceId) => {
    const reqId = ++discoverRequestSerial;
    const sourceId = overrideSourceId || getState().discoverSourceId || 'wy_chart';
    setState({ discoverLoading: true });
    try {
      const { neteaseAccount, qqAccount, qishuiAccount, plugins, favorites, localTracks } = getState();
      const tracks = await fetchDiscoverTracksBySource({
        sourceId,
        neteaseAccount,
        qqAccount,
        qishuiAccount,
        plugins,
        favorites,
        localTracks,
      }).catch(() => []);
      if (discoverRequestSerial !== reqId) return;
      setState({
        discoverTracks: tracks,
        discoverLoading: false,
      });
    } catch {
      if (discoverRequestSerial !== reqId) return;
      setState({ discoverLoading: false });
    }
  },

  searchQuery: '',
  searchFilter: 'all',
  searchLoading: false,
  searchResults: [],
  searchCounts: {},
  searchOpen: false,
  setSearchOpen: (open) => setState({ searchOpen: open }),
  setSearchQuery: (q) => setState({ searchQuery: q }),
  setSearchFilter: (filter) => {
    setState({ searchFilter: filter });
    const q = getState().searchQuery.trim();
    if (q) {
      void getState().runSearch(q, filter);
    }
  },
  clearSearch: () => setState({ searchQuery: '', searchResults: [], searchCounts: {}, searchOpen: false }),

  runSearch: async (query, filter) => {
    const q = (query ?? getState().searchQuery).trim();
    const f = filter ?? getState().searchFilter;
    if (!q) {
      setState({ searchResults: [], searchCounts: {}, searchOpen: false });
      return;
    }
    setState({
      activeTab: 'discover',
      searchOpen: true,
      searchQuery: q,
      searchFilter: f,
      searchLoading: true,
    });
    try {
      const { plugins, settings, localTracks, neteaseAccount, qqAccount } = getState();
      const res = await searchAllSources({
        keyword: q,
        filterPlatform: f,
        plugins,
        subsonic: settings.subsonic,
        localTracks,
        neteaseAccount,
        qqAccount,
      });
      setState({
        searchResults: res.tracks,
        searchCounts: res.sourceCounts,
        searchLoading: false,
      });
    } catch (err) {
      setState({ searchLoading: false });
      toast.error(err instanceof Error ? err.message : '搜索失败，请稍后重试');
    }
  },

  plugins: [],
  pluginBusy: false,

  installFromUrl: async (url) => {
    setState({ pluginBusy: true });
    try {
      const res = await installPluginFromUrl(url, getState().plugins);
      let nextList = [...getState().plugins];
      for (const p of res.installed) {
        nextList = mergePluginList(nextList, p);
      }
      await persistPlugins(nextList);
      setState({ plugins: nextList, pluginBusy: false });
      toast.success(res.summary);
    } catch (err) {
      setState({ pluginBusy: false });
      toast.error(err instanceof Error ? err.message : '音源导入失败');
      throw err;
    }
  },

  installFromText: async (text, fallbackName) => {
    setState({ pluginBusy: true });
    try {
      const res = await installPluginFromText(text, getState().plugins, { fallbackName });
      let nextList = [...getState().plugins];
      for (const p of res.installed) {
        nextList = mergePluginList(nextList, p);
      }
      await persistPlugins(nextList);
      setState({ plugins: nextList, pluginBusy: false });
      toast.success(res.summary);
    } catch (err) {
      setState({ pluginBusy: false });
      toast.error(err instanceof Error ? err.message : '本地音源解析失败');
      throw err;
    }
  },

  togglePluginEnabled: async (id) => {
    const list = getState().plugins;
    const target = list.find((p) => p.id === id);
    if (!target) return;
    const nextEnabled = !target.enabled;
    const nextList = list.map((p) => (p.id === id ? { ...p, enabled: nextEnabled } : p));
    if (!nextEnabled) {
      removePluginRuntime(target);
      await persistPlugins(nextList);
      setState({ plugins: nextList });
      toast.info(`已停用「${target.name}」`);
    } else {
      await persistPlugins(nextList);
      const reloaded = await hydratePluginsFromStorage();
      setState({ plugins: reloaded });
      toast.success(`已启用「${target.name}」`);
    }
  },

  removePlugin: async (id) => {
    const list = getState().plugins;
    const target = list.find((p) => p.id === id);
    if (!target) return;
    removePluginRuntime(target);
    const nextList = list
      .filter((p) => p.id !== id)
      .map((p, idx) => ({ ...p, priority: idx }));
    await persistPlugins(nextList);
    setState({ plugins: nextList });
    toast.success(`已移除音源「${target.name}」`);
  },

  movePluginPriority: async (id, dir) => {
    const sorted = [...getState().plugins].sort((a, b) => a.priority - b.priority);
    const idx = sorted.findIndex((p) => p.id === id);
    if (idx < 0) return;
    const swapIdx = dir === 'up' ? idx - 1 : idx + 1;
    if (swapIdx < 0 || swapIdx >= sorted.length) return;
    [sorted[idx], sorted[swapIdx]] = [sorted[swapIdx], sorted[idx]];
    const nextList = sorted.map((p, i) => ({ ...p, priority: i }));
    await persistPlugins(nextList);
    setState({ plugins: nextList });
  },

  updatePluginVars: async (id, vars) => {
    const nextList = getState().plugins.map((p) => {
      if (p.id !== id) return p;
      syncPluginUserVariables(p, vars);
      return { ...p, userVariables: vars };
    });
    await persistPlugins(nextList);
    setState({ plugins: nextList });
    toast.success('插件自定义变量已保存');
  },

  favorites: [],
  playlists: [],
  history: [],
  localTracks: [],
  cachedTracks: [],
  cachedTotalBytes: 0,
  cachedStorageDir: 'Music/LinseOffline',
  cachingTrackIds: {},

  findCachedTrack: (track) => matchCachedEntry(getState().cachedTracks, track),

  refreshCachedTracks: async () => {
    if (isNativeApp()) {
      try {
        const res = await LinseNative.listCachedTracks();
        const entries: CachedTrackEntry[] = (res.tracks || []).map((t) => {
          let parsedLyrics: LyricLine[] | undefined;
          if (t.lyricsJson) {
            try {
              parsedLyrics = JSON.parse(t.lyricsJson) as LyricLine[];
            } catch {
              // ignore
            }
          }
          return {
            trackId: t.trackId,
            title: t.title,
            artist: t.artist,
            album: t.album,
            durationSec: t.durationSec || 0,
            sourceName: t.sourceName || '离线缓存',
            quality: t.quality || '320k',
            audioPath: t.audioPath,
            audioUri: t.audioUri,
            artworkPath: t.artworkPath,
            artworkUrl: t.artworkPath ? convertNativeFileSrc(t.artworkPath) : t.artworkUrl,
            sizeBytes: t.sizeBytes || 0,
            cachedAt: t.cachedAt || Date.now(),
            lyrics: parsedLyrics,
          };
        });
        setState({
          cachedTracks: entries,
          cachedTotalBytes: res.totalBytes || 0,
          cachedStorageDir: res.storageDir || 'Android/data/com.linse.music/files/Music/LinseOffline',
        });
      } catch {
        // ignore
      }
      return;
    }
    try {
      const saved = await get<CachedTrackEntry[]>('linse_web_cached_tracks_v1');
      if (Array.isArray(saved)) {
        const total = saved.reduce((acc, item) => acc + (item.sizeBytes || 0), 0);
        setState({ cachedTracks: saved, cachedTotalBytes: total });
      }
    } catch {
      // ignore
    }
  },

  cacheTrackToLocal: async (track, explicitStream) => {
    const st = getState();
    if (st.cachingTrackIds[track.id] !== undefined) {
      toast.info(`正在下载《${track.title}》到本地...`);
      return;
    }
    const already = matchCachedEntry(st.cachedTracks, track);
    if (already) {
      toast.success(`《${track.title}》已下载到本地，无网也能直接听`);
      return;
    }

    setState((prev) => ({
      cachingTrackIds: { ...prev.cachingTrackIds, [track.id]: 5 },
    }));

    let progressTimer: number | null = null;
    try {
      // 若正在播放的就是这首歌，优先锁死用户已经听准的当前音频流与当前歌词！
      let stream =
        explicitStream ||
        (st.currentTrack?.id === track.id && st.streamInfo ? st.streamInfo : null);

      if (!stream) {
        stream = await resolvePlayableStream({
          track,
          plugins: st.plugins,
          preferredQuality: st.settings.preferredQuality,
          autoFallback: st.settings.autoFallback,
          neteaseAccount: st.neteaseAccount,
          qqAccount: st.qqAccount,
        });
      }

      if (!stream?.url) {
        throw new Error('未能获取可缓存的音频流地址');
      }

      const lyricsForSave =
        st.currentTrack?.id === track.id && st.lyrics.length > 0 ? st.lyrics : undefined;

      if (isNativeApp() && !stream.url.startsWith('blob:')) {
        progressTimer = window.setInterval(() => {
          void LinseNative.getTrackCacheProgress()
            .then((p) => {
              if (p.trackId === track.id && p.percent > 0) {
                setState((prev) => ({
                  cachingTrackIds: { ...prev.cachingTrackIds, [track.id]: p.percent },
                }));
              }
            })
            .catch(() => {});
        }, 280);

        await LinseNative.cacheTrackToLocal({
          trackId: track.id,
          url: stream.url,
          title: track.title,
          artist: track.artist,
          album: track.album || '',
          durationSec: Math.round(
            (st.currentTrack?.id === track.id && st.durationSec > 0
              ? st.durationSec
              : track.durationSec) || 0,
          ),
          sourceName: stream.resolvedBy || track.sourceName,
          quality: stream.quality || st.settings.preferredQuality,
          artworkUrl: track.artworkUrl,
          headers: stream.headers,
          lyricsJson: lyricsForSave ? JSON.stringify(lyricsForSave) : undefined,
        });

        await getState().refreshCachedTracks();
        schedulePreloadNextTrack(playRequestSerial, 300);
        toast.success(`已下载《${track.title}》到本地，无网也能秒开直听`);
      } else {
        // 浏览器端预览：保存离线下载索引记录便于界面联调体验
        const webEntry: CachedTrackEntry = {
          trackId: track.id,
          title: track.title,
          artist: track.artist,
          album: track.album || '',
          durationSec: track.durationSec || 0,
          sourceName: stream.resolvedBy || track.sourceName,
          quality: stream.quality || '320k',
          audioPath: stream.url,
          audioUri: stream.url,
          artworkUrl: track.artworkUrl,
          sizeBytes: 4 * 1024 * 1024,
          cachedAt: Date.now(),
          lyrics: lyricsForSave,
        };
        const nextList = [webEntry, ...getState().cachedTracks.filter((c) => c.trackId !== track.id)];
        const total = nextList.reduce((acc, item) => acc + (item.sizeBytes || 0), 0);
        setState({ cachedTracks: nextList, cachedTotalBytes: total });
        await set('linse_web_cached_tracks_v1', nextList);
        toast.success(`已加入本地下载清单《${track.title}》（手机真机将真实保存音频到本地）`);
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '下载到本地失败');
    } finally {
      if (progressTimer !== null) window.clearInterval(progressTimer);
      setState((prev) => {
        const next = { ...prev.cachingTrackIds };
        delete next[track.id];
        return { cachingTrackIds: next };
      });
    }
  },

  exportCachedTrackToMusic: async (trackId) => {
    if (!isNativeApp()) {
      toast.info('请在手机端使用，将直接导出到系统 Music/Linse 文件夹');
      return;
    }
    try {
      const res = await LinseNative.exportCachedTrackToPublicMusic({ trackId });
      toast.success(`已导出到手机系统目录：${res.exportedPath}`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '导出到系统音乐目录失败');
    }
  },

  removeCachedTrack: async (trackId) => {
    if (isNativeApp()) {
      await LinseNative.removeCachedTrack({ trackId });
      await getState().refreshCachedTracks();
    } else {
      const nextList = getState().cachedTracks.filter((c) => c.trackId !== trackId);
      const total = nextList.reduce((acc, item) => acc + (item.sizeBytes || 0), 0);
      setState({ cachedTracks: nextList, cachedTotalBytes: total });
      await set('linse_web_cached_tracks_v1', nextList);
    }
    toast.info('已删除该首本地已下载歌曲');
  },

  clearAllCachedTracks: async () => {
    if (isNativeApp()) {
      await LinseNative.clearAllCachedTracks();
    } else {
      await set('linse_web_cached_tracks_v1', []);
    }
    setState({ cachedTracks: [], cachedTotalBytes: 0 });
    toast.success('已清空全部本地已下载歌曲');
  },

  isFavorite: (trackId) => getState().favorites.some((t) => t.id === trackId),

  toggleFavorite: async (track) => {
    const { favorites } = getState();
    const exists = favorites.some((t) => t.id === track.id);
    const next = exists ? favorites.filter((t) => t.id !== track.id) : [track, ...favorites];
    setState({ favorites: next });
    await set(STORAGE_KEYS.favorites, next);
    toast.success(exists ? '已取消收藏' : `已收藏「${track.title}」`);
  },

  createPlaylist: async (name, description) => {
    const pl: UserPlaylist = {
      id: `pl_${Date.now().toString(36)}`,
      name: name.trim() || '新建歌单',
      description: description?.trim(),
      createdAt: Date.now(),
      tracks: [],
    };
    const next = [pl, ...getState().playlists];
    setState({ playlists: next });
    await set(STORAGE_KEYS.playlists, next);
    toast.success(`已创建歌单「${pl.name}」`);
    return pl;
  },

  deletePlaylist: async (id) => {
    const next = getState().playlists.filter((p) => p.id !== id);
    setState({ playlists: next });
    await set(STORAGE_KEYS.playlists, next);
    toast.success('已删除歌单');
  },

  addTrackToPlaylist: async (playlistId, track) => {
    const next = getState().playlists.map((pl) => {
      if (pl.id !== playlistId) return pl;
      if (pl.tracks.some((t) => t.id === track.id)) return pl;
      return {
        ...pl,
        coverUrl: pl.coverUrl || track.artworkUrl,
        tracks: [track, ...pl.tracks],
      };
    });
    setState({ playlists: next });
    await set(STORAGE_KEYS.playlists, next);
    toast.success('已加入歌单');
  },

  removeTrackFromPlaylist: async (playlistId, trackId) => {
    const next = getState().playlists.map((pl) =>
      pl.id === playlistId
        ? { ...pl, tracks: pl.tracks.filter((t) => t.id !== trackId) }
        : pl,
    );
    setState({ playlists: next });
    await set(STORAGE_KEYS.playlists, next);
  },

  importPlaylistSmart: async (name, input) => {
    const trimmed = input.trim();
    if (!trimmed) return 0;

    if (/^https?:\/\//i.test(trimmed)) {
      const imported = await importSheetViaMusicFree(trimmed);
      if (imported && imported.tracks.length > 0) {
        const pl: UserPlaylist = {
          id: `pl_${Date.now().toString(36)}`,
          name: name.trim() || `导入歌单 (${imported.provider})`,
          coverUrl: imported.tracks[0]?.artworkUrl,
          createdAt: Date.now(),
          tracks: imported.tracks,
        };
        const next = [pl, ...getState().playlists];
        setState({ playlists: next });
        await set(STORAGE_KEYS.playlists, next);
        toast.success(`成功从链接导入 ${imported.tracks.length} 首歌曲`);
        return imported.tracks.length;
      }
    }

    const lines = trimmed
      .split('\n')
      .map((l) => l.trim())
      .filter((l) => l.length > 1)
      .slice(0, 25);

    const matched: MusicTrack[] = [];
    const { plugins, settings, localTracks, neteaseAccount, qqAccount } = getState();
    for (const line of lines) {
      const res = await searchAllSources({
        keyword: line.replace(/^\d+[.、\s]+/, ''),
        filterPlatform: 'all',
        plugins,
        subsonic: settings.subsonic,
        localTracks,
        neteaseAccount,
        qqAccount,
      });
      if (res.tracks[0]) matched.push(res.tracks[0]);
    }

    if (matched.length === 0) {
      toast.error('未匹配到歌曲，请检查链接或文本格式（每行「歌名 - 歌手」）');
      return 0;
    }

    const pl: UserPlaylist = {
      id: `pl_${Date.now().toString(36)}`,
      name: name.trim() || '批量导入歌单',
      coverUrl: matched[0]?.artworkUrl,
      createdAt: Date.now(),
      tracks: matched,
    };
    const next = [pl, ...getState().playlists];
    setState({ playlists: next });
    await set(STORAGE_KEYS.playlists, next);
    toast.success(`已匹配并创建歌单「${pl.name}」（${matched.length} 首）`);
    return matched.length;
  },

  importLocalFiles: async (files) => {
    const arr = Array.from(files);
    const added: MusicTrack[] = [];
    for (const file of arr) {
      const lower = file.name.toLowerCase();
      if (!/\.(mp3|flac|wav|m4a|ogg|aac|opus|wma|alac|aiff|ape|webm)$/i.test(lower)) continue;
      const base = file.name.replace(/\.[^.]+$/, '');
      const parts = base.split(/\s*-\s*/);
      const artist = parts.length >= 2 ? parts[0].trim() : '本地音频';
      const title = parts.length >= 2 ? parts.slice(1).join(' - ').trim() : base;
      const relPath = (file as File & { webkitRelativePath?: string }).webkitRelativePath || '';
      const folderName = relPath.includes('/') ? relPath.split('/')[0] : '本地设备文件';
      const blobUrl = URL.createObjectURL(file);
      added.push({
        id: `local:${relPath || file.name}_${file.size}`,
        rawId: `${relPath || file.name}_${file.size}`,
        sourceId: 'local',
        platform: 'local',
        sourceName: '本地音乐',
        title,
        artist,
        album: folderName || '本地设备文件',
        durationSec: 0,
        directUrl: blobUrl,
      });
    }
    if (added.length === 0) {
      toast.error('未找到有效音频文件（支持 MP3 / FLAC / WAV / M4A / OGG / AAC / OPUS）');
      return;
    }
    const existing = getState().localTracks;
    const deduped = [...added, ...existing.filter((e) => !added.some((a) => a.id === e.id))];
    setState({ localTracks: deduped });
    toast.success(`已载入 ${added.length} 首本地音频`);
  },

  importLocalFolderNative: async () => {
    if (!isNativeApp()) return;
    try {
      const res = await LinseNative.pickLocalFolder();
      if (res.cancelled) return;
      const items = Array.isArray(res.tracks) ? res.tracks : [];
      if (items.length === 0) {
        toast.info('所选文件夹内未扫描到音频文件');
        return;
      }
      const added: MusicTrack[] = items.map((item) => ({
        id: `local_uri:${item.uri}`,
        rawId: item.uri,
        sourceId: 'local',
        platform: 'local',
        sourceName: '本地音乐',
        title: item.title || item.name,
        artist: item.artist || '本地音乐',
        album: item.album || res.folderName || '本地文件夹',
        durationSec: item.durationSec || 0,
        directUrl: item.uri,
      }));
      const existing = getState().localTracks;
      const deduped = [...added, ...existing.filter((e) => !added.some((a) => a.id === e.id))];
      setState({ localTracks: deduped });
      const persistable = deduped.filter((t) => t.directUrl && !t.directUrl.startsWith('blob:'));
      await set(STORAGE_KEYS.localTracks, persistable);
      toast.success(`已从「${res.folderName || '本地文件夹'}」导入 ${added.length} 首可播音频`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '导入本地文件夹失败');
    }
  },

  importLocalFilesNative: async () => {
    if (!isNativeApp()) return;
    try {
      const res = await LinseNative.pickLocalAudioFiles();
      if (res.cancelled) return;
      const items = Array.isArray(res.tracks) ? res.tracks : [];
      if (items.length === 0) {
        toast.info('未选择有效音频文件');
        return;
      }
      const added: MusicTrack[] = items.map((item) => ({
        id: `local_uri:${item.uri}`,
        rawId: item.uri,
        sourceId: 'local',
        platform: 'local',
        sourceName: '本地音乐',
        title: item.title || item.name,
        artist: item.artist || '本地音乐',
        album: item.album || '本地设备文件',
        durationSec: item.durationSec || 0,
        directUrl: item.uri,
      }));
      const existing = getState().localTracks;
      const deduped = [...added, ...existing.filter((e) => !added.some((a) => a.id === e.id))];
      setState({ localTracks: deduped });
      const persistable = deduped.filter((t) => t.directUrl && !t.directUrl.startsWith('blob:'));
      await set(STORAGE_KEYS.localTracks, persistable);
      toast.success(`已导入 ${added.length} 首本地无损/音频文件`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '导入本地音频失败');
    }
  },

  clearLocalTracks: async () => {
    setState({ localTracks: [] });
    await set(STORAGE_KEYS.localTracks, []);
    toast.success('已清空本地曲库列表');
  },

  clearHistory: async () => {
    setState({ history: [] });
    await set(STORAGE_KEYS.history, []);
    toast.success('已清空最近播放记录');
  },

  initApp: async () => {
    if (initStarted || getState().initialized) return;
    initStarted = true;

    const cachedPlugins = readCachedPluginsSync();
    const cachedWy = readAccountSync(STORAGE_KEYS.neteaseAccount);
    const cachedQq = readAccountSync(STORAGE_KEYS.qqAccount);
    const cachedQs = readAccountSync(STORAGE_KEYS.qishuiAccount);
    setState({
      ...(cachedPlugins.length > 0 ? { plugins: cachedPlugins } : {}),
      ...(cachedWy ? { neteaseAccount: cachedWy } : {}),
      ...(cachedQq ? { qqAccount: cachedQq } : {}),
      ...(cachedQs ? { qishuiAccount: cachedQs } : {}),
    });

    audioEngine.bindCallbacks({
      onTimeUpdate: (pos, dur) => {
        const st = getState();
        const nextDur = dur > 0 ? dur : st.durationSec || st.currentTrack?.durationSec || 0;
        // 仅在进度或总时长发生实质变化时触发 React 状态更新，大幅降低移动 WebView 耗电
        if (Math.abs(pos - st.positionSec) >= 0.14 || Math.abs(nextDur - st.durationSec) >= 0.5) {
          setState({
            positionSec: pos,
            durationSec: nextDur,
          });
        }
        // 同步实时歌词至系统通知栏与澎湃超级岛（仅文本变化时底层才会刷新）
        if (st.currentTrack && st.lyrics.length > 0 && st.settings.dynamicIslandEnabled !== false) {
          const line = findCurrentLyricLine(st.lyrics, pos, st.lyricOffsetMs);
          if (line?.text) {
            const text =
              st.settings.showTranslation && line.translation
                ? `${line.text} · ${line.translation}`
                : line.text;
            audioEngine.updateLiveLyric(text);
          }
        }
      },
      onPlayStateChange: (isPlaying, isBuffering) => {
        const st = getState();
        if (st.isPlaying !== isPlaying || st.isBuffering !== isBuffering) {
          setState({ isPlaying, isBuffering });
        }
      },
      onEnded: () => {
        const { repeatMode } = getState();
        if (repeatMode === 'one') {
          void getState().seekTo(0).then(() => audioEngine.resume());
        } else {
          void getState().nextTrack();
        }
      },
      onAutoAdvanced: (trackId) => {
        const st = getState();
        if (!trackId || st.currentTrack?.id === trackId) return;
        const idx = st.queue.findIndex((t) => t.id === trackId);
        if (idx < 0) return;
        const nextTrack = st.queue[idx];
        const reqId = ++playRequestSerial;
        const offsetMs = st.lyricOffsetsMap[nextTrack.id] || 0;
        const cached = preloadedStreamCache.get(nextTrack.id);
        const nextHistory = [nextTrack, ...st.history.filter((h) => h.id !== nextTrack.id)].slice(0, 80);
        void set(STORAGE_KEYS.history, nextHistory);

        setState({
          currentTrack: nextTrack,
          queueIndex: idx,
          history: nextHistory,
          isPlaying: true,
          isBuffering: false,
          isResolvingStream: false,
          positionSec: 0,
          durationSec: nextTrack.durationSec || 0,
          streamInfo: cached?.stream || st.streamInfo,
          lyrics: [],
          lyricSourceLabel: '正在匹配时间轴歌词...',
          lyricCandidates: [],
          lyricOffsetMs: offsetMs,
        });

        void extractPaletteFromArtwork(nextTrack.artworkUrl, nextTrack.id).then((pal) => {
          if (playRequestSerial !== reqId) return;
          applyPaletteCssVars(pal);
          setState({ palette: pal });
        });

        void fetchLyricsForTrack(nextTrack, getState().plugins).then((lrcRes) => {
          if (playRequestSerial !== reqId) return;
          setState({
            lyrics: lrcRes.lines,
            lyricSourceLabel: lrcRes.sourceLabel,
            lyricCandidates: lrcRes.candidates,
          });
        });

        // 立刻继续向原生后台队列补货后续 5 首，实现后台/锁屏通宵无限自动连播
        schedulePreloadNextTrack(reqId, 450);
      },
      onError: (msg) => {
        const st = getState();
        const track = st.currentTrack;
        // 若原生 ExoPlayer 遇到坏链/403/522（如 ERROR_CODE_IO_BAD_HTTP_STATUS），且非本地文件、开启了自动换源，则静默抢救切至按时长匹配的备选完整音轨！
        if (
          track &&
          track.platform !== 'local' &&
          st.settings.autoFallback &&
          rescuedPlaySerial !== playRequestSerial
        ) {
          const reqId = playRequestSerial;
          rescuedPlaySerial = reqId;
          setState({ isResolvingStream: true, isBuffering: true });
          void resolveOpenFallbackStream(track, st.settings.preferredQuality, '流失效自动抢救')
            .then(async (fallback) => {
              if (playRequestSerial !== reqId) return;
              if (fallback) {
                setState({ streamInfo: fallback, isResolvingStream: false });
                await audioEngine.play(track, fallback, st.settings.volume, st.settings.playbackRate);
                toast.info('主音频流异常，已自动无缝切至完整备选音源');
                return;
              }
              setState({ isPlaying: false, isBuffering: false, isResolvingStream: false });
              toast.error(msg);
            })
            .catch(() => {
              if (playRequestSerial !== reqId) return;
              setState({ isPlaying: false, isBuffering: false, isResolvingStream: false });
              toast.error(msg);
            });
          return;
        }
        setState({ isPlaying: false, isBuffering: false, isResolvingStream: false });
        toast.error(msg);
      },
      onNext: () => void getState().nextTrack(),
      onPrev: () => void getState().prevTrack(),
    });

    const [
      savedFavs,
      savedPlaylists,
      savedHistory,
      savedLocalTracks,
      savedSettings,
      savedOffsets,
      idbWy,
      idbQq,
      idbQs,
    ] = await Promise.all([
      get<MusicTrack[]>(STORAGE_KEYS.favorites),
      get<UserPlaylist[]>(STORAGE_KEYS.playlists),
      get<MusicTrack[]>(STORAGE_KEYS.history),
      get<MusicTrack[]>(STORAGE_KEYS.localTracks),
      get<Partial<AppSettings>>(STORAGE_KEYS.settings),
      get<Record<string, number>>(STORAGE_KEYS.lyricOffsets),
      get<ConnectedAccount | null>(STORAGE_KEYS.neteaseAccount),
      get<ConnectedAccount | null>(STORAGE_KEYS.qqAccount),
      get<ConnectedAccount | null>(STORAGE_KEYS.qishuiAccount),
    ]);

    const mergedSettings: AppSettings = {
      ...DEFAULT_SETTINGS,
      ...(savedSettings || {}),
      appTheme: getAppThemeById(savedSettings?.appTheme || INITIAL_BOOT_THEME).id,
      subsonic: {
        ...DEFAULT_SETTINGS.subsonic,
        ...(savedSettings?.subsonic || {}),
      },
    };
    applyAppTheme(mergedSettings.appTheme);
    try {
      localStorage.setItem(THEME_STORAGE_KEY, mergedSettings.appTheme || DEFAULT_APP_THEME);
    } catch {
      // ignore
    }

    const wyAcct = cachedWy || (idbWy?.connected ? idbWy : null);
    const qqAcct = cachedQq || (idbQq?.connected ? idbQq : null);
    const qsAcct = cachedQs || (idbQs?.connected ? idbQs : null);

    // 清理旧版本可能残留的 itunes / radiobrowser 默认源
    const rawSavedSource = savedSettings?.discoverSourceId;
    const cleanedSavedSource =
      rawSavedSource && rawSavedSource !== 'itunes' && rawSavedSource !== 'radiobrowser'
        ? rawSavedSource
        : undefined;

    const effectiveSourceId =
      cleanedSavedSource ||
      (wyAcct ? 'netease_personal' : qqAcct ? 'qq_personal' : 'wy_chart');

    applyPaletteCssVars(DEFAULT_PALETTE);
    void audioEngine.setEqualizer(mergedSettings.eqBands);

    const restoredLocal = (savedLocalTracks || []).filter(
      (t) => t.directUrl && !t.directUrl.startsWith('blob:'),
    );

    setState({
      initialized: true,
      favorites: savedFavs || [],
      playlists: savedPlaylists || [],
      history: savedHistory || [],
      localTracks: restoredLocal,
      settings: mergedSettings,
      elysiumMode: mergedSettings.elysiumMode,
      elysiumFilter: mergedSettings.elysiumFilter,
      elysiumBlurStyle: mergedSettings.elysiumBlurStyle,
      elysiumThemePreset: mergedSettings.elysiumThemePreset,
      elysiumIntensity: mergedSettings.elysiumIntensity,
      discoverSourceId: effectiveSourceId,
      lyricOffsetsMap: savedOffsets || {},
      neteaseAccount: wyAcct,
      qqAccount: qqAcct,
      qishuiAccount: qsAcct,
    });

    void hydratePluginsFromStorage().then((hydrated) => {
      if (hydrated.length === 0) return;
      setState((prev) => {
        let merged = [...prev.plugins];
        for (const p of hydrated) {
          merged = mergePluginList(merged, p);
        }
        return { plugins: merged };
      });
    });

    prefetchBiliRuntime();
    void getState().refreshCachedTracks();
    void getState().refreshDiscover(effectiveSourceId);
  },

  playTrack: async (track, contextList) => {
    const reqId = ++playRequestSerial;
    const prevQueue = getState().queue;
    let nextQueue = prevQueue;
    let nextIndex = prevQueue.findIndex((t) => t.id === track.id);

    if (contextList && contextList.length > 0) {
      nextQueue = contextList;
      nextIndex = contextList.findIndex((t) => t.id === track.id);
      if (nextIndex < 0) {
        nextQueue = [track, ...contextList];
        nextIndex = 0;
      }
    } else if (nextIndex < 0) {
      nextQueue = [track, ...prevQueue];
      nextIndex = 0;
    }

    const offsetMs = getState().lyricOffsetsMap[track.id] || 0;
    const offlineHit = matchCachedEntry(getState().cachedTracks, track);
    const effectiveTrack: MusicTrack =
      offlineHit && offlineHit.artworkUrl && !track.artworkUrl
        ? { ...track, artworkUrl: offlineHit.artworkUrl }
        : track;
    const nextHistory = [
      effectiveTrack,
      ...getState().history.filter((h) => h.id !== effectiveTrack.id),
    ].slice(0, 80);
    void set(STORAGE_KEYS.history, nextHistory);

    setState({
      currentTrack: effectiveTrack,
      queue: nextQueue,
      queueIndex: nextIndex,
      history: nextHistory,
      isResolvingStream: !offlineHit,
      isBuffering: !offlineHit,
      positionSec: 0,
      durationSec: offlineHit?.durationSec || effectiveTrack.durationSec || 0,
      streamInfo: null,
      lyrics: offlineHit?.lyrics || [],
      lyricSourceLabel: offlineHit?.lyrics?.length ? '离线已缓存歌词' : '正在匹配时间轴歌词...',
      lyricCandidates: [],
      lyricOffsetMs: offsetMs,
    });

    // 1. 优先命中已手动缓存的本机离线音频：0ms 秒开、断网可用、绝不换错源！
    if (offlineHit) {
      const offlineStream: StreamResolution = {
        url: offlineHit.audioUri,
        quality: (offlineHit.quality as QualityLevel) || 'flac',
        resolvedBy: '本地离线缓存 · 免网直播',
      };
      setState({ streamInfo: offlineStream, isResolvingStream: false });
      try {
        await audioEngine.play(
          effectiveTrack,
          offlineStream,
          getState().settings.volume,
          getState().settings.playbackRate,
        );
        schedulePreloadNextTrack(reqId, 450);
      } catch (err) {
        if (playRequestSerial !== reqId) return;
        setState({ isPlaying: false, isBuffering: false });
        toast.error(err instanceof Error ? err.message : '离线音频播放失败');
      }

      // 异步补全氛围配色（如有网且尚无缓存歌词也可顺带补拉歌词）
      window.setTimeout(() => {
        if (playRequestSerial !== reqId) return;
        void extractPaletteFromArtwork(
          offlineHit.artworkUrl || effectiveTrack.artworkUrl,
          effectiveTrack.id,
        ).then((pal) => {
          if (playRequestSerial !== reqId) return;
          applyPaletteCssVars(pal);
          setState({ palette: pal });
        });
        if (!offlineHit.lyrics || offlineHit.lyrics.length === 0) {
          void fetchLyricsForTrack(effectiveTrack, getState().plugins).then((lrcRes) => {
            if (playRequestSerial !== reqId) return;
            setState({
              lyrics: lrcRes.lines,
              lyricSourceLabel: lrcRes.sourceLabel,
              lyricCandidates: lrcRes.candidates,
            });
          });
        }
      }, 150);
      return;
    }

    // 2. 在线起播：把 TCP/TLS 带宽优先级第一时间让给音频直链解析，180ms 后再并行拉封面取色与歌词
    window.setTimeout(() => {
      if (playRequestSerial !== reqId) return;
      void extractPaletteFromArtwork(effectiveTrack.artworkUrl, effectiveTrack.id).then((pal) => {
        if (playRequestSerial !== reqId) return;
        applyPaletteCssVars(pal);
        setState({ palette: pal });
      });

      void fetchLyricsForTrack(effectiveTrack, getState().plugins).then((lrcRes) => {
        if (playRequestSerial !== reqId) return;
        setState({
          lyrics: lrcRes.lines,
          lyricSourceLabel: lrcRes.sourceLabel,
          lyricCandidates: lrcRes.candidates,
        });
      });
    }, 180);

    try {
      const { plugins, settings, neteaseAccount, qqAccount } = getState();
      const cachedEntry = preloadedStreamCache.get(effectiveTrack.id);
      const stream =
        cachedEntry && cachedEntry.expiresAt > Date.now()
          ? cachedEntry.stream
          : await resolvePlayableStream({
              track: effectiveTrack,
              plugins,
              preferredQuality: settings.preferredQuality,
              autoFallback: settings.autoFallback,
              neteaseAccount,
              qqAccount,
            });
      if (playRequestSerial !== reqId) return;

      setState({ streamInfo: stream, isResolvingStream: false });
      try {
        await audioEngine.play(effectiveTrack, stream, settings.volume, settings.playbackRate);
        if (stream.resolvedBy.includes('换源')) {
          toast.info(stream.resolvedBy);
        }
        // 起播成功后 450ms 立即批量预解析后续多首歌写入原生队列，彻底解决后台不自动切歌！
        schedulePreloadNextTrack(reqId, 450);
      } catch (playErr) {
        if (playRequestSerial !== reqId) return;
        preloadedStreamCache.delete(effectiveTrack.id);
        invalidateStreamCache(effectiveTrack.id);
        if (settings.autoFallback && !stream.resolvedBy.includes('Bilibili')) {
          const fallback = await resolveOpenFallbackStream(
            effectiveTrack,
            settings.preferredQuality,
            '主源起播失败·精准换源',
          );
          if (fallback && playRequestSerial === reqId) {
            setState({ streamInfo: fallback });
            await audioEngine.play(effectiveTrack, fallback, settings.volume, settings.playbackRate);
            toast.info(`已自动切换至「${fallback.resolvedBy}」`);
            schedulePreloadNextTrack(reqId, 450);
            return;
          }
        }
        throw playErr;
      }
    } catch (err) {
      if (playRequestSerial !== reqId) return;
      setState({ isResolvingStream: false, isBuffering: false, isPlaying: false });
      toast.error(err instanceof Error ? err.message : '播放解析失败');
    }
  },

  switchCurrentTrackSource: async (altTrack, forcePluginId) => {
    const reqId = ++playRequestSerial;
    const { currentTrack, plugins, settings, neteaseAccount, qqAccount, queue, queueIndex } = getState();
    const mergedTrack: MusicTrack = currentTrack
      ? {
          ...altTrack,
          title: currentTrack.title || altTrack.title,
          artist: currentTrack.artist || altTrack.artist,
          artworkUrl: currentTrack.artworkUrl || altTrack.artworkUrl,
        }
      : altTrack;

    const nextQueue = [...queue];
    if (queueIndex >= 0 && queueIndex < nextQueue.length) {
      nextQueue[queueIndex] = mergedTrack;
    }

    setState({
      currentTrack: mergedTrack,
      queue: nextQueue,
      isResolvingStream: true,
      isBuffering: true,
      positionSec: 0,
      durationSec: altTrack.durationSec || mergedTrack.durationSec || 0,
    });

    try {
      const stream = await resolvePlayableStream({
        track: altTrack,
        plugins,
        preferredQuality: settings.preferredQuality,
        autoFallback: false,
        forcePluginId,
        neteaseAccount,
        qqAccount,
      });
      if (playRequestSerial !== reqId) return;
      setState({ streamInfo: stream, isResolvingStream: false });
      await audioEngine.play(mergedTrack, stream, settings.volume, settings.playbackRate);
      toast.success(`已切换歌源：${stream.resolvedBy}`);

      // 若切换后音频时长明显变化，顺带重新匹配最贴合当前音轨的歌词
      if (altTrack.durationSec > 20) {
        void fetchLyricsForTrack(mergedTrack, plugins, altTrack.durationSec).then((lrcRes) => {
          if (playRequestSerial !== reqId || lrcRes.lines.length === 0) return;
          setState({
            lyrics: lrcRes.lines,
            lyricSourceLabel: lrcRes.sourceLabel,
            lyricCandidates: lrcRes.candidates,
          });
        });
      }
    } catch (err) {
      if (playRequestSerial !== reqId) return;
      setState({ isResolvingStream: false, isBuffering: false });
      toast.error(err instanceof Error ? err.message : '切换该歌源失败，请换另一条候选源');
    }
  },

  resolveWithCustomPlugin: async (pluginId) => {
    const { currentTrack, plugins, settings, neteaseAccount, qqAccount } = getState();
    if (!currentTrack) return;
    setState({ isResolvingStream: true, isBuffering: true });
    try {
      const stream = await resolvePlayableStream({
        track: currentTrack,
        plugins,
        preferredQuality: settings.preferredQuality,
        autoFallback: false,
        forcePluginId: pluginId,
        neteaseAccount,
        qqAccount,
      });
      setState({ streamInfo: stream, isResolvingStream: false });
      await audioEngine.play(currentTrack, stream, settings.volume, settings.playbackRate);
      toast.success(`已切换音源：${stream.resolvedBy}`);
    } catch (err) {
      setState({ isResolvingStream: false, isBuffering: false });
      toast.error(err instanceof Error ? err.message : '切换该音源失败');
    }
  },

  togglePlay: async () => {
    const { isPlaying, currentTrack, streamInfo } = getState();
    if (!currentTrack) {
      const first = getState().discoverTracks[0];
      if (first) await getState().playTrack(first, getState().discoverTracks);
      return;
    }
    if (isPlaying) {
      await audioEngine.pause();
    } else if (streamInfo) {
      try {
        await audioEngine.resume();
      } catch {
        await getState().playTrack(currentTrack);
      }
    } else {
      await getState().playTrack(currentTrack);
    }
  },

  nextTrack: async () => {
    const { queue, queueIndex, shuffle, repeatMode } = getState();
    if (queue.length === 0) return;
    let nextIdx = queueIndex + 1;
    if (shuffle && queue.length > 1) {
      do {
        nextIdx = Math.floor(Math.random() * queue.length);
      } while (nextIdx === queueIndex);
    } else if (nextIdx >= queue.length) {
      if (repeatMode === 'off') {
        await audioEngine.pause();
        return;
      }
      nextIdx = 0;
    }
    await getState().playTrack(queue[nextIdx], queue);
  },

  prevTrack: async () => {
    const { queue, queueIndex, positionSec } = getState();
    if (queue.length === 0) return;
    if (positionSec > 4) {
      await getState().seekTo(0);
      return;
    }
    const prevIdx = queueIndex <= 0 ? queue.length - 1 : queueIndex - 1;
    await getState().playTrack(queue[prevIdx], queue);
  },

  seekTo: async (sec) => {
    setState({ positionSec: sec });
    await audioEngine.seek(sec);
  },

  cycleRepeatMode: () => {
    const order: RepeatMode[] = ['all', 'one', 'off'];
    const curr = getState().repeatMode;
    const next = order[(order.indexOf(curr) + 1) % order.length];
    setState({ repeatMode: next });
    audioEngine.setRepeatOneMode(next === 'one');
    schedulePreloadNextTrack(playRequestSerial, 600);
    const labels: Record<RepeatMode, string> = {
      all: '列表循环',
      one: '单曲循环',
      off: '顺序播放',
    };
    toast.info(`播放模式：${labels[next]}`);
  },

  toggleShuffle: () => {
    const next = !getState().shuffle;
    setState({ shuffle: next });
    schedulePreloadNextTrack(playRequestSerial, 600);
    toast.info(next ? '已开启随机播放' : '已关闭随机播放');
  },

  addToQueueNext: (track) => {
    const { queue, queueIndex } = getState();
    const filtered = queue.filter((t) => t.id !== track.id);
    const insertAt = Math.min(filtered.length, Math.max(0, queueIndex + 1));
    filtered.splice(insertAt, 0, track);
    setState({ queue: filtered });
    schedulePreloadNextTrack(playRequestSerial, 600);
    toast.success(`已添加到下一首播放：${track.title}`);
  },

  removeFromQueue: (index) => {
    const { queue, queueIndex } = getState();
    const next = queue.filter((_, i) => i !== index);
    let nextIndex = queueIndex;
    if (index < queueIndex) nextIndex -= 1;
    setState({ queue: next, queueIndex: Math.min(nextIndex, next.length - 1) });
    schedulePreloadNextTrack(playRequestSerial, 600);
  },

  clearQueue: () => {
    void audioEngine.pause();
    setState({ queue: [], queueIndex: -1, currentTrack: null, isPlaying: false, streamInfo: null });
  },

  setSleepTimerMinutes: (minutes) => {
    if (sleepTimerHandle !== null) {
      window.clearTimeout(sleepTimerHandle);
      sleepTimerHandle = null;
    }
    if (!minutes) {
      setState({ sleepTimerEndAt: null });
      toast.info('已取消睡眠定时');
      return;
    }
    const endAt = Date.now() + minutes * 60 * 1000;
    setState({ sleepTimerEndAt: endAt });
    sleepTimerHandle = window.setTimeout(() => {
      void audioEngine.pause();
      setState({ sleepTimerEndAt: null });
      toast.info('睡眠定时时间到，已自动暂停播放');
    }, minutes * 60 * 1000);
    toast.success(`已设定 ${minutes} 分钟后自动暂停`);
  },

  settings: DEFAULT_SETTINGS,

  setAppTheme: async (themeId) => {
    const theme = applyAppTheme(themeId);
    try {
      localStorage.setItem(THEME_STORAGE_KEY, theme.id);
    } catch {
      // ignore
    }
    await getState().updateSettings({ appTheme: theme.id });
    toast.success(`已切换主题：${theme.name}（${theme.mode === 'light' ? '浅色高定' : '暗夜画廊'}）`);
  },

  updateSettings: async (patch) => {
    const next = { ...getState().settings, ...patch };
    setState({ settings: next });
    await set(STORAGE_KEYS.settings, next);
  },

  updateSubsonic: async (patch) => {
    const nextSub = { ...getState().settings.subsonic, ...patch };
    await getState().updateSettings({ subsonic: nextSub });
  },

  applyEqPreset: async (presetKey) => {
    const preset = EQ_PRESETS[presetKey];
    if (!preset) return;
    await audioEngine.setEqualizer(preset.bands);
    await getState().updateSettings({ eqPreset: presetKey, eqBands: [...preset.bands] });
    toast.success(`均衡器已切换为「${preset.label}」`);
  },

  setEqBand: async (index, gain) => {
    const bands = [...getState().settings.eqBands];
    bands[index] = gain;
    await audioEngine.setEqualizer(bands);
    await getState().updateSettings({ eqPreset: 'custom', eqBands: bands });
  },

  setVolume: async (v) => {
    await audioEngine.setVolume(v);
    await getState().updateSettings({ volume: v });
  },

  setPlaybackRate: async (r) => {
    await audioEngine.setPlaybackRate(r);
    await getState().updateSettings({ playbackRate: r });
  },

  setPreferredQuality: async (q) => {
    await getState().updateSettings({ preferredQuality: q });
    toast.success(`偏好音质已设为 ${q.toUpperCase()}`);
  },

  exportBackupJson: () => {
    const { favorites, playlists, plugins, settings, neteaseAccount, qqAccount } = getState();
    return JSON.stringify(
      {
        app: 'Linse',
        author: '阿良木',
        version: 4,
        exportedAt: new Date().toISOString(),
        favorites,
        playlists,
        plugins,
        settings,
        neteaseAccount,
        qqAccount,
      },
      null,
      2,
    );
  },

  importBackupJson: async (raw) => {
    const parsed = JSON.parse(raw) as {
      favorites?: MusicTrack[];
      playlists?: UserPlaylist[];
      plugins?: InstalledPlugin[];
      settings?: Partial<AppSettings>;
      neteaseAccount?: ConnectedAccount | null;
      qqAccount?: ConnectedAccount | null;
    };
    if (Array.isArray(parsed.favorites)) {
      await set(STORAGE_KEYS.favorites, parsed.favorites);
      setState({ favorites: parsed.favorites });
    }
    if (Array.isArray(parsed.playlists)) {
      await set(STORAGE_KEYS.playlists, parsed.playlists);
      setState({ playlists: parsed.playlists });
    }
    if (Array.isArray(parsed.plugins)) {
      await persistPlugins(parsed.plugins);
      const hydrated = await hydratePluginsFromStorage();
      setState({ plugins: hydrated });
    }
    if (parsed.neteaseAccount?.connected) {
      await persistAccount(STORAGE_KEYS.neteaseAccount, parsed.neteaseAccount);
      setState({ neteaseAccount: parsed.neteaseAccount });
    }
    if (parsed.qqAccount?.connected) {
      await persistAccount(STORAGE_KEYS.qqAccount, parsed.qqAccount);
      setState({ qqAccount: parsed.qqAccount });
    }
    if (parsed.settings) {
      await getState().updateSettings(parsed.settings);
    }
    toast.success('备份恢复完成（含个人账号、收藏、歌单与音源）');
  },
  };
});
