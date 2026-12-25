export type PlatformCode =
  | 'bilibili'
  | 'radiobrowser'
  | 'itunes'
  | 'subsonic'
  | 'local'
  | 'wy'
  | 'tx'
  | 'kw'
  | 'kg'
  | 'mg'
  | 'qs'
  | string;

export type QualityLevel = '128k' | '320k' | 'flac' | 'flac24bit';

export type PluginFormat = 'lx' | 'musicfree' | 'qingmusic';

/** 乐土六大视觉演出模式（默认 fluid_wave 精准复刻 7q lovefate 视觉系，兼顾前两条抖音特效） */
export type ElysiumMode =
  | 'fluid_wave'    // 流体 · 极简波浪发光（7q lovefate 同款：WebGL 流体烟雾 + 居中逐字冰蓝波浪发光）
  | 'hud_kinetic'   // 海雾 HUD · 横竖交错 RGB 色散文字 PV + 3D 几何线框与粒子
  | 'mirror_chaos'  // 镜台 · 混乱：多景深巨字层叠 + 3D 翻滚悬浮网格方片
  | 'chorus_bubble' // 群唱 · 气泡：左右交错立体对话气泡歌词 + 头像与时间戳
  | 'pendolo'       // 时计 · 星轨：3D 旋转黑胶与弧形轨道词幕
  | 'tilt';         // 倾角 · 词墙：3D 空间斜切透视巨幕

/** 乐土流体背景模糊样式（流体烟纹 vs 轻柔高斯雾化） */
export type ElysiumBlurStyle = 'fluid' | 'soft';

/** 乐土氛围主题模式 */
export type ElysiumThemePreset = 'default' | 'ai' | 'custom';

/** 乐土全屏氛围滤镜 */
export type ElysiumFilter =
  | 'ai_dark'     // AI 封面流体暗调
  | 'sea_mist'    // 海雾暗涌
  | 'indigo_star' // 靛青星屑
  | 'monet'       // 莫奈光影
  | 'amber_dusk'; // 琥珀余晖

export type RepeatMode = 'off' | 'all' | 'one';

/** 精简 4 大核心入口：发现（按源切换 3D 唱片阁）/ 乐土 / 曲库 / 设置（含账号直连与全网音源） */
export type NavTab = 'discover' | 'elysium' | 'library' | 'settings';

/** 八大高定应用外观主题（4 套高雅浅色 + 4 套氛围深色） */
export type AppThemeId =
  | 'porcelain_mist'
  | 'warm_parchment'
  | 'sakura_silk'
  | 'celadon_jade'
  | 'midnight_sapphire'
  | 'emerald_velvet'
  | 'amber_vinyl'
  | 'obsidian_prism';

export interface MusicTrack {
  id: string;
  rawId: string;
  sourceId: string;
  platform: PlatformCode;
  sourceName: string;
  title: string;
  artist: string;
  album: string;
  durationSec: number;
  artworkUrl?: string;
  isLive?: boolean;
  directUrl?: string;
  headers?: Record<string, string>;
  extra?: Record<string, unknown>;
}

export interface StreamResolution {
  url: string;
  headers?: Record<string, string>;
  quality: QualityLevel;
  resolvedBy: string;
  mimeType?: string;
  isLive?: boolean;
}

export interface LyricWord {
  startMs: number;
  durationMs: number;
  text: string;
}

export interface LyricLine {
  timeMs: number;
  endMs: number;
  text: string;
  translation?: string;
  romaji?: string;
  words?: LyricWord[];
}

export interface LyricCandidate {
  id: string;
  title: string;
  artist: string;
  album?: string;
  durationSec?: number;
  source: string;
  rawLrc: string;
  translatedLrc?: string;
  isSynced: boolean;
}

export interface QingMusicLine {
  id: string;
  name: string;
  enabled: boolean;
  searchApi?: string;
  detailApi?: string;
  levels?: string[];
}

export interface InstalledPlugin {
  id: string;
  name: string;
  version: string;
  author: string;
  description: string;
  format: PluginFormat;
  sourceUrl?: string;
  updateUrl?: string;
  enabled: boolean;
  priority: number;
  installedAt: number;
  rawCode: string;
  platforms: string[];
  platformQualities?: Record<string, string[]>;
  qingLines?: QingMusicLine[];
  status: 'ready' | 'error' | 'initializing';
  lastError?: string;
  userVariables?: Record<string, string>;
  userVariableSpecs?: Array<{ key: string; name?: string; hint?: string }>;
}

export interface CloudPlaylistSummary {
  id: string;
  provider: 'netease' | 'qq' | 'qishui';
  name: string;
  coverUrl?: string;
  trackCount: number;
  creator?: string;
  description?: string;
  isLikedList?: boolean;
  shareUrl?: string;
  cachedTracks?: MusicTrack[];
}

export interface ConnectedAccount {
  provider: 'netease' | 'qq' | 'qishui';
  connected: boolean;
  authMode: 'cookie' | 'uid';
  uid: string;
  nickname: string;
  avatarUrl?: string;
  vipLabel?: string;
  cookie?: string;
  playlists: CloudPlaylistSummary[];
  syncedAt?: number;
}

export interface DiscoverSourceOption {
  id: string;
  label: string;
  badge: string;
  platform: PlatformCode;
  accent: string;
}

export interface CachedTrackEntry {
  trackId: string;
  title: string;
  artist: string;
  album: string;
  durationSec: number;
  sourceName: string;
  quality: string;
  audioPath: string;
  audioUri: string;
  artworkPath?: string;
  artworkUrl?: string;
  sizeBytes: number;
  cachedAt: number;
  lyrics?: LyricLine[];
}

export interface UserPlaylist {
  id: string;
  name: string;
  description?: string;
  coverUrl?: string;
  createdAt: number;
  tracks: MusicTrack[];
}

export interface SubsonicConfig {
  enabled: boolean;
  serverUrl: string;
  username: string;
  password: string;
}

export interface PaletteColors {
  primary: string;
  secondary: string;
  tertiary: string;
}

export interface AppSettings {
  appTheme?: AppThemeId;
  elysiumMode: ElysiumMode;
  elysiumFilter: ElysiumFilter;
  elysiumBlurStyle: ElysiumBlurStyle;
  elysiumThemePreset: ElysiumThemePreset;
  elysiumIntensity: number; // 0..100
  fullTint: boolean;
  discoverSourceId: string;
  preferredQuality: QualityLevel;
  autoFallback: boolean;
  smartBeat: boolean;
  showTranslation: boolean;
  spatial3DEnabled: boolean;
  dynamicIslandEnabled: boolean;
  playbackRate: number;
  volume: number;
  eqPreset: string;
  eqBands: number[];
  subsonic: SubsonicConfig;
}
