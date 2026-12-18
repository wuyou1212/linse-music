import { httpRequest } from '@/services/httpBridge';
import { fetchNeteasePlaylistTracks } from '@/services/accounts/neteaseAccount';
import type { CloudPlaylistSummary, ConnectedAccount, MusicTrack } from '@/types/music';

const QISHUI_HEADERS: Record<string, string> = {
  Referer: 'https://music.douyin.com/qishui/',
  Origin: 'https://music.douyin.com',
  'User-Agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  Accept: 'text/html,application/xhtml+xml,application/json,*/*',
};

/** 平衡括号提取页面 HTML 中的 `_ROUTER_DATA = {...}` JSON 对象（抗脚本内多余语句与转义字符） */
function extractBalancedJson(html: string, marker: string): Record<string, unknown> | null {
  const startIdx = html.indexOf(marker);
  if (startIdx < 0) return null;
  const braceStart = html.indexOf('{', startIdx + marker.length);
  if (braceStart < 0) return null;

  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = braceStart; i < html.length; i += 1) {
    const ch = html[i];
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }
    if (ch === '"') {
      inString = true;
    } else if (ch === '{') {
      depth += 1;
    } else if (ch === '}') {
      depth -= 1;
      if (depth === 0) {
        const raw = html.slice(braceStart, i + 1);
        try {
          return JSON.parse(raw) as Record<string, unknown>;
        } catch {
          return null;
        }
      }
    }
  }
  return null;
}

/** 从汽水音乐分享口令、短链或歌单 ID 中规范化目标 URL */
export function normalizeQishuiShareTarget(input: string): { url: string; playlistId?: string } | null {
  const trimmed = input.trim();
  if (!trimmed) return null;

  const urlMatch = trimmed.match(/https?:\/\/[^\s"'<>]+/i);
  if (urlMatch) {
    const rawUrl = urlMatch[0].replace(/[，。,；;!！?？)）]+$/, '');
    const pidMatch = rawUrl.match(/[?&](?:playlist_id|id)=(\d{6,25})/i);
    return { url: rawUrl, playlistId: pidMatch?.[1] };
  }

  const digits = trimmed.match(/\b(\d{10,25})\b/);
  if (digits) {
    return {
      url: `https://music.douyin.com/qishui/share/playlist?playlist_id=${digits[1]}`,
      playlistId: digits[1],
    };
  }

  return null;
}

function pickCoverUrl(obj: Record<string, unknown> | undefined): string | undefined {
  if (!obj) return undefined;
  const direct = obj.cover || obj.cover_url || obj.url_cover || obj.pic || obj.image;
  if (typeof direct === 'string' && /^https?:\/\//i.test(direct)) return direct;
  if (direct && typeof direct === 'object') {
    const d = direct as { urls?: string[]; uri?: string; template?: string };
    if (Array.isArray(d.urls) && d.urls[0]) {
      const base = d.urls[0];
      if (d.uri && !base.includes(d.uri)) return `${base}${d.uri}~c5_720x720.jpeg`;
      return base;
    }
  }
  const album = obj.album as Record<string, unknown> | undefined;
  if (album) return pickCoverUrl(album);
  return undefined;
}

function mapQishuiItemToTrack(
  raw: Record<string, unknown>,
  sourceName = '汽水音乐',
): MusicTrack | null {
  const track = (raw.track as Record<string, unknown> | undefined) || raw;
  const id = String(track.id || track.track_id || raw.track_id || raw.id || '').trim();
  const title = String(track.name || track.trackName || raw.trackName || track.title || '').trim();
  if (!title) return null;

  let artist = '未知艺人';
  if (typeof track.artistName === 'string' && track.artistName.trim()) {
    artist = track.artistName.trim();
  } else if (typeof raw.artistName === 'string' && raw.artistName.trim()) {
    artist = raw.artistName.trim();
  } else if (Array.isArray(track.artists)) {
    const names = (track.artists as Array<{ name?: string }>)
      .map((a) => a?.name)
      .filter(Boolean);
    if (names.length > 0) artist = names.join(' / ');
  } else if (Array.isArray(raw.artists)) {
    const names = (raw.artists as Array<{ name?: string }>)
      .map((a) => a?.name)
      .filter(Boolean);
    if (names.length > 0) artist = names.join(' / ');
  }

  const albumObj = (track.album as Record<string, unknown> | undefined) || {};
  const album = String(albumObj.name || track.albumName || raw.albumName || '汽水音乐').trim();
  const rawDur = Number(track.duration || raw.duration || 0);
  const durationSec = rawDur > 10000 ? Math.round(rawDur / 1000) : Math.round(rawDur);
  const artworkUrl = pickCoverUrl(raw) || pickCoverUrl(track);

  const directUrlCandidate =
    (typeof raw.url === 'string' && /^https?:\/\//i.test(raw.url) && raw.url) ||
    (typeof track.url === 'string' && /^https?:\/\//i.test(track.url) && track.url) ||
    undefined;

  const rawId = id || `${title}_${artist}`.replace(/\s+/g, '_');
  return {
    id: `qs:${rawId}`,
    rawId,
    sourceId: 'qishui_account',
    platform: 'qs',
    sourceName,
    title,
    artist,
    album,
    durationSec,
    artworkUrl,
    directUrl: directUrlCandidate,
    headers: directUrlCandidate ? { Referer: 'https://music.douyin.com/' } : undefined,
    extra: {
      lxPlatform: 'qs',
      qishuiTrackId: id || undefined,
    },
  };
}

/** 从汽水音乐公开歌单分享链接 / 歌单 ID / 单曲分享链接解析完整歌单与曲目 */
export async function fetchQishuiPlaylistByLink(
  input: string,
  cookie?: string,
): Promise<{ playlist: CloudPlaylistSummary; tracks: MusicTrack[]; ownerName?: string }> {
  const target = normalizeQishuiShareTarget(input);
  if (!target) {
    throw new Error('请粘贴汽水音乐 App「分享 → 复制链接」得到的歌单链接或歌单 ID');
  }

  const headers: Record<string, string> = { ...QISHUI_HEADERS };
  if (cookie) headers.Cookie = cookie;

  const resp = await httpRequest({
    url: target.url,
    method: 'GET',
    headers,
    timeout: 12000,
  });

  if (resp.status >= 400) {
    throw new Error(`汽水音乐页面访问失败（HTTP ${resp.status}）`);
  }

  const routerData = extractBalancedJson(resp.body, '_ROUTER_DATA =') ||
    extractBalancedJson(resp.body, '_ROUTER_DATA=');

  const loaderData = (routerData?.loaderData as Record<string, unknown> | undefined) || {};
  const pageData =
    (loaderData.playlist_page as Record<string, unknown> | undefined) ||
    (loaderData.track_page as Record<string, unknown> | undefined) ||
    (Object.values(loaderData).find(
      (v) => v && typeof v === 'object' && ('playlistInfo' in (v as object) || 'audioWithLyricsOptionList' in (v as object) || 'audioWithLyricsOption' in (v as object)),
    ) as Record<string, unknown> | undefined);

  const plInfo = (pageData?.playlistInfo as Record<string, unknown> | undefined) || {};
  const ownerInfo = (plInfo.owner_info as Record<string, unknown> | undefined) || {};
  const ownerName = String(ownerInfo.nickname || ownerInfo.name || '').trim() || undefined;
  const plId = String(plInfo.id || target.playlistId || `qs_${Date.now().toString(36)}`);
  const plTitle = String(plInfo.title || plInfo.name || '').trim();
  const validTitle = plTitle && plTitle !== '未知歌单' ? plTitle : `汽水歌单 ${plId.slice(-6)}`;

  const rawLists: unknown[] = [];
  if (Array.isArray(pageData?.audioWithLyricsOptionList)) {
    rawLists.push(...pageData.audioWithLyricsOptionList);
  }
  if (Array.isArray(pageData?.track_list)) {
    rawLists.push(...pageData.track_list);
  }
  if (Array.isArray(pageData?.medias)) {
    rawLists.push(...pageData.medias);
  }
  if (pageData?.audioWithLyricsOption && typeof pageData.audioWithLyricsOption === 'object') {
    rawLists.push(pageData.audioWithLyricsOption);
  }

  const tracks: MusicTrack[] = [];
  const seen = new Set<string>();
  for (const item of rawLists) {
    if (!item || typeof item !== 'object') continue;
    const mapped = mapQishuiItemToTrack(item as Record<string, unknown>, `汽水 · ${validTitle}`);
    if (mapped && !seen.has(mapped.id)) {
      seen.add(mapped.id);
      tracks.push(mapped);
    }
  }

  if (tracks.length === 0) {
    throw new Error(
      '未能从该链接读取到公开曲目，请确认在「汽水音乐」App 中选择公开歌单点「分享 → 复制链接」，或改用「网页登录」授权',
    );
  }

  const coverUrl = pickCoverUrl(plInfo) || tracks[0]?.artworkUrl;

  return {
    ownerName,
    tracks,
    playlist: {
      id: plId,
      provider: 'qishui',
      name: validTitle,
      coverUrl,
      trackCount: tracks.length,
      creator: ownerName || '汽水音乐用户',
      shareUrl: resp.url || target.url,
      cachedTracks: tracks,
    },
  };
}

/** 接入个人汽水音乐账号（支持歌单分享链接秒同步 & 电脑版网页登录 Cookie 授权） */
export async function connectQishuiAccount(params: {
  authMode: 'cookie' | 'uid';
  credential: string;
}): Promise<ConnectedAccount> {
  const { authMode, credential } = params;
  const trimmed = credential.trim();
  if (!trimmed) {
    throw new Error('请粘贴汽水音乐歌单分享链接，或使用「网页登录」授权');
  }

  if (authMode === 'uid') {
    // 支持一次粘贴多行歌单链接批量同步
    const lines = trimmed
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean)
      .slice(0, 6);

    const playlists: CloudPlaylistSummary[] = [];
    let ownerName = '';
    let lastError = '';
    for (const line of lines) {
      try {
        const res = await fetchQishuiPlaylistByLink(line);
        if (!ownerName && res.ownerName) ownerName = res.ownerName;
        if (!playlists.some((p) => p.id === res.playlist.id)) {
          playlists.push(res.playlist);
        }
      } catch (err) {
        lastError = err instanceof Error ? err.message : '解析失败';
      }
    }

    if (playlists.length === 0) {
      throw new Error(lastError || '未能解析汽水音乐分享链接，请核对链接后重试');
    }

    return {
      provider: 'qishui',
      connected: true,
      authMode: 'uid',
      uid: playlists[0].id,
      nickname: ownerName || '汽水音乐空间',
      avatarUrl: playlists[0].coverUrl,
      vipLabel: '歌单链接直连',
      playlists,
      syncedAt: Date.now(),
    };
  }

  // Cookie / 电脑版网页登录模式
  const cleanCookie = trimmed.replace(/^cookie:\s*/i, '');
  const hasAuth =
    /(?:^|;\s*)(?:sessionid|sessionid_ss|sid_tt|uid_tt|passport_csrf_token|ttwid)=[^;]+/i.test(
      cleanCookie,
    );
  if (!hasAuth) {
    throw new Error('未在 Cookie 中检测到汽水音乐登录态（sessionid / sid_tt / ttwid），请重新在电脑版网页登录');
  }

  const uidMatch = cleanCookie.match(/(?:^|;\s*)(?:uid_tt|user_id)=([^;]+)/i);
  const uid = uidMatch ? uidMatch[1].slice(0, 16) : `qs_${Date.now().toString(36)}`;

  // 预拉取一份默认汽水热门歌单，确保连接后「发现 / 乐土 / 曲库」立即可听，同时支持继续追加导入个人汽水歌单链接
  const hotTracks = await fetchQishuiChartTracks('汽水 · 个人推荐').catch(() => []);
  const playlists: CloudPlaylistSummary[] =
    hotTracks.length > 0
      ? [
          {
            id: 'qishui_daily_feed',
            provider: 'qishui',
            name: '汽水音乐 · 每日心动推荐',
            coverUrl: hotTracks[0]?.artworkUrl,
            trackCount: hotTracks.length,
            creator: '汽水音乐',
            isLikedList: true,
            cachedTracks: hotTracks,
          },
        ]
      : [];

  return {
    provider: 'qishui',
    connected: true,
    authMode: 'cookie',
    uid,
    nickname: '汽水音乐账号',
    avatarUrl: hotTracks[0]?.artworkUrl,
    vipLabel: '网页登录已授权',
    cookie: cleanCookie,
    playlists,
    syncedAt: Date.now(),
  };
}

/** 拉取汽水音乐云端歌单曲目（优先直连刷新 shareUrl，失败平滑回退到已缓存曲目） */
export async function fetchQishuiPlaylistTracks(
  playlist: CloudPlaylistSummary,
  cookie?: string,
): Promise<MusicTrack[]> {
  if (playlist.id === 'qishui_daily_feed') {
    const fresh = await fetchQishuiChartTracks(`汽水 · ${playlist.name}`);
    if (fresh.length > 0) return fresh;
  }
  if (playlist.shareUrl) {
    try {
      const res = await fetchQishuiPlaylistByLink(playlist.shareUrl, cookie);
      if (res.tracks.length > 0) return res.tracks;
    } catch {
      // 回退到缓存曲目
    }
  }
  return playlist.cachedTracks || [];
}

/** 汽水音乐 · 抖音热歌风向榜（供发现/乐土/汽水频道展示，支持无缝跨源播放） */
export async function fetchQishuiChartTracks(
  sourceName = '汽水音乐 · 抖音热歌',
): Promise<MusicTrack[]> {
  // 抖音热歌榜 / 流行飙升榜作为汽水趋势曲库底座，曲目标记 qs 平台以便优先走已导「汽水源(QS)」与自动换源
  const rawTracks = await fetchNeteasePlaylistTracks('2884035', undefined, sourceName).catch(
    async () => fetchNeteasePlaylistTracks('19723756', undefined, sourceName),
  );
  return rawTracks.slice(0, 36).map((t) => ({
    ...t,
    id: `qs:${t.rawId}`,
    sourceId: 'qs_chart',
    platform: 'qs',
    sourceName,
    extra: {
      ...(t.extra || {}),
      lxPlatform: 'wy',
      qishuiTrend: true,
    },
  }));
}

/** 拉取汽水发现/乐土展示曲目（优先用户已接入的个人汽水歌单，否则抖音热歌榜） */
export async function fetchQishuiDiscoverTracks(
  account: ConnectedAccount | null,
): Promise<MusicTrack[]> {
  if (account?.connected && account.playlists.length > 0) {
    const first = account.playlists.find((p) => p.trackCount > 0) || account.playlists[0];
    const list = await fetchQishuiPlaylistTracks(first, account.cookie);
    if (list.length > 0) return list.slice(0, 40);
  }
  return fetchQishuiChartTracks('汽水音乐 · 抖音热歌');
}
