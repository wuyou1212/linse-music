import { Capacitor, registerPlugin } from '@capacitor/core';

export interface HttpBridgeRequest {
  url: string;
  method?: 'GET' | 'POST' | 'PUT' | 'DELETE' | 'HEAD' | 'PATCH';
  headers?: Record<string, string>;
  body?: string;
  responseType?: 'text' | 'base64';
  timeout?: number;
}

export interface HttpBridgeResponse {
  status: number;
  statusText?: string;
  url: string;
  headers: Record<string, string | string[]>;
  body: string;
}

export interface NativePickedAudioTrack {
  uri: string;
  name: string;
  title: string;
  artist: string;
  album: string;
  durationSec: number;
}

export interface NativeCachedTrack {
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
  lyricsJson?: string;
}

export interface LinseNativePluginInterface {
  httpRequest(options: HttpBridgeRequest): Promise<HttpBridgeResponse>;
  playAudio(options: {
    trackId?: string;
    url: string;
    title: string;
    artist: string;
    album: string;
    artworkUrl?: string;
    headers?: Record<string, string>;
    isLive?: boolean;
  }): Promise<void>;
  preloadNextTrack(options: {
    trackId: string;
    url: string;
    title: string;
    artist: string;
    album: string;
    artworkUrl?: string;
    headers?: Record<string, string>;
  }): Promise<void>;
  syncUpcomingTracks(options: {
    tracks: Array<{
      trackId: string;
      url: string;
      title: string;
      artist: string;
      album: string;
      artworkUrl?: string;
      headers?: Record<string, string>;
    }>;
  }): Promise<void>;
  clearPreloadedNextTrack(): Promise<void>;
  cacheTrackToLocal(options: {
    trackId: string;
    url: string;
    title: string;
    artist: string;
    album: string;
    durationSec: number;
    sourceName: string;
    quality: string;
    artworkUrl?: string;
    headers?: Record<string, string>;
    lyricsJson?: string;
  }): Promise<NativeCachedTrack>;
  getTrackCacheProgress(): Promise<{
    trackId: string;
    percent: number;
    status: 'idle' | 'downloading' | 'done' | 'error';
  }>;
  listCachedTracks(): Promise<{
    tracks: NativeCachedTrack[];
    totalBytes: number;
    storageDir?: string;
  }>;
  exportCachedTrackToPublicMusic(options: {
    trackId: string;
  }): Promise<{ exportedPath: string }>;
  removeCachedTrack(options: { trackId: string }): Promise<void>;
  clearAllCachedTracks(): Promise<void>;
  updateLiveLyric(options: { lyric: string }): Promise<void>;
  setRepeatOneMode(options: { enabled: boolean }): Promise<void>;
  openNotificationSettings(): Promise<void>;
  setSystemBarStyle(options: {
    backgroundColor: string;
    lightIcons: boolean;
  }): Promise<void>;
  pauseAudio(): Promise<void>;
  resumeAudio(): Promise<void>;
  seekTo(options: { positionMs: number }): Promise<void>;
  setPlaybackRate(options: { rate: number }): Promise<void>;
  setVolume(options: { volume: number }): Promise<void>;
  getPlaybackState(): Promise<{
    isPlaying: boolean;
    positionMs: number;
    durationMs: number;
    buffering: boolean;
    ended: boolean;
    currentTrackId?: string;
    error?: string;
  }>;
  setEqualizer(options: { bands: number[] }): Promise<void>;
  openWebLogin(options: {
    provider: 'qq' | 'netease' | 'qishui';
    url: string;
    title: string;
    clearExisting?: boolean;
  }): Promise<{ cookie: string; cancelled?: boolean }>;
  pickLocalFolder(): Promise<{
    cancelled?: boolean;
    folderName?: string;
    tracks: NativePickedAudioTrack[];
  }>;
  pickLocalAudioFiles(): Promise<{
    cancelled?: boolean;
    tracks: NativePickedAudioTrack[];
  }>;
  moveAppToBackground(): Promise<void>;
  downloadAndInstallApk(options: {
    url?: string;
    urls?: string[];
    fileName?: string;
  }): Promise<{
    path: string;
    size: number;
    fileName?: string;
    needsInstallPermission?: boolean;
    message?: string;
  }>;
  installDownloadedApk(options: {
    fileName: string;
  }): Promise<{
    path: string;
    size: number;
    fileName?: string;
    needsInstallPermission?: boolean;
    message?: string;
  }>;
  getApkDownloadProgress(): Promise<{
    status: 'idle' | 'downloading' | 'installing' | 'done' | 'error';
    percent: number;
    downloadedBytes: number;
    totalBytes: number;
    error?: string;
  }>;
}

export const LinseNative = registerPlugin<LinseNativePluginInterface>('LinseNative');

/** 判断当前是否运行在 Capacitor Android / iOS 原生容器内 */
export function isNativeApp(): boolean {
  try {
    return Capacitor.isNativePlatform();
  } catch {
    return false;
  }
}

/**
 * 统一无跨域 HTTP 桥接：
 * - Android Capacitor 环境：直接调用原生 OkHttp 插件（零 CORS，支持任意 Referer / Cookie / UA）
 * - 浏览器预览环境：经由 Vite 内置 /api/proxy 中间件转发
 */
export async function httpRequest(req: HttpBridgeRequest): Promise<HttpBridgeResponse> {
  const normalized: HttpBridgeRequest = {
    url: req.url,
    method: req.method || 'GET',
    headers: req.headers || {},
    body: req.body,
    responseType: req.responseType || 'text',
    timeout: req.timeout || 18000,
  };

  if (isNativeApp()) {
    return await LinseNative.httpRequest(normalized);
  }

  const res = await fetch('/api/proxy', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(normalized),
  });

  if (!res.ok) {
    let errText = `Proxy HTTP ${res.status}`;
    try {
      const data = (await res.json()) as { error?: string };
      if (data.error) errText = data.error;
    } catch {
      // ignore
    }
    throw new Error(errText);
  }

  return (await res.json()) as HttpBridgeResponse;
}

export async function httpGetJson<T = unknown>(
  url: string,
  headers?: Record<string, string>,
): Promise<T> {
  const resp = await httpRequest({ url, method: 'GET', headers });
  if (resp.status >= 400) {
    throw new Error(`HTTP ${resp.status} for ${url}`);
  }
  return JSON.parse(resp.body) as T;
}

export async function httpPostJson<T = unknown>(
  url: string,
  payload: unknown,
  headers?: Record<string, string>,
): Promise<T> {
  const resp = await httpRequest({
    url,
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(headers || {}),
    },
    body: typeof payload === 'string' ? payload : JSON.stringify(payload),
  });
  if (resp.status >= 400) {
    throw new Error(`HTTP ${resp.status} for ${url}`);
  }
  return JSON.parse(resp.body) as T;
}

/**
 * 将需要自定义请求头（如 Bilibili Referer）或防盗链的音频/封面 URL 转换为可访问的代理地址（浏览器模式）
 * 在 Android 原生环境下音频会直接交给原生 Media3 ExoPlayer 注入 Header，封面图也可直接透传
 */
export function buildProxiedMediaUrl(
  url: string,
  headers?: Record<string, string>,
): string {
  if (!url) return '';
  if (url.startsWith('blob:') || url.startsWith('data:') || url.startsWith('/')) {
    return url;
  }
  if (isNativeApp()) {
    return url;
  }
  const params = new URLSearchParams();
  params.set('url', url);
  if (headers) {
    const referer = headers.Referer || headers.referer;
    const ua = headers['User-Agent'] || headers['user-agent'];
    const cookie = headers.Cookie || headers.cookie;
    if (referer) params.set('referer', referer);
    if (ua) params.set('ua', ua);
    if (cookie) params.set('cookie', cookie);
  }
  return `/api/proxy?${params.toString()}`;
}

/** 将本机绝对文件路径安全转换为 Capacitor WebView 可直接加载的 URL */
export function convertNativeFileSrc(filePath?: string): string {
  if (!filePath) return '';
  if (filePath.startsWith('http://') || filePath.startsWith('https://') || filePath.startsWith('data:') || filePath.startsWith('blob:')) {
    return filePath;
  }
  try {
    return Capacitor.convertFileSrc(filePath);
  } catch {
    return filePath;
  }
}

/** 封面图防盗链代理（仅对严格校验 Referer 的 Bilibili 封面走代理；网易云/QQ/酷我/iTunes 配合 no-referrer 直接高速加载） */
export function buildProxiedArtworkUrl(url?: string, forceCorsProxy = false): string {
  if (!url) return '';
  if (url.startsWith('blob:') || url.startsWith('data:') || url.startsWith('/')) {
    return url;
  }
  const cleanUrl = url.startsWith('//') ? `https:${url}` : url.replace(/^http:\/\//i, 'https://');
  if (isNativeApp()) {
    return cleanUrl;
  }
  const needsBiliProxy = cleanUrl.includes('hdslb.com') || cleanUrl.includes('bilibili');
  if (!needsBiliProxy && !forceCorsProxy) {
    return cleanUrl;
  }
  const headers: Record<string, string> = {};
  if (needsBiliProxy) {
    headers.Referer = 'https://www.bilibili.com/';
  } else if (cleanUrl.includes('qq.com') || cleanUrl.includes('gtimg.cn')) {
    headers.Referer = 'https://y.qq.com/';
  } else if (cleanUrl.includes('126.net') || cleanUrl.includes('163.com')) {
    headers.Referer = 'https://music.163.com/';
  }
  return buildProxiedMediaUrl(cleanUrl, headers);
}
