import { httpRequest } from '@/services/httpBridge';
import type {
  CloudPlaylistSummary,
  ConnectedAccount,
  MusicTrack,
  QualityLevel,
  StreamResolution,
} from '@/types/music';

const WY_BASE_HEADERS: Record<string, string> = {
  Referer: 'https://music.163.com/',
  Origin: 'https://music.163.com',
  'User-Agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
};

function formatInterval(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}

/** 从用户输入中规范化提取网易云 Cookie（支持只填 MUSIC_U 的值或完整 Cookie 串） */
export function normalizeNeteaseCookie(raw: string): string {
  const trimmed = raw.trim().replace(/^cookie:\s*/i, '');
  if (!trimmed) return '';
  if (/MUSIC_U=/i.test(trimmed)) return trimmed;
  // 用户只粘贴了 MUSIC_U 的纯 token 值
  if (!trimmed.includes('=') && trimmed.length > 30) {
    return `MUSIC_U=${trimmed}; os=pc; appver=8.10.05`;
  }
  return trimmed;
}

/** 从主页链接或纯数字文本中解析网易云 UID */
export function parseNeteaseUid(input: string): string {
  const trimmed = input.trim();
  const urlMatch = trimmed.match(/[?&]id=(\d+)/);
  if (urlMatch) return urlMatch[1];
  const digits = trimmed.match(/^\d{1,14}$/) || trimmed.match(/\b(\d{1,14})\b/);
  return digits ? (digits[1] || digits[0]) : '';
}

function mapNeteaseSongToTrack(
  song: Record<string, unknown>,
  sourceId: string,
  sourceName: string,
): MusicTrack {
  const id = String(song.id);
  const arList = (song.ar || song.artists) as Array<{ name?: string }> | undefined;
  const artists = Array.isArray(arList)
    ? arList.map((a) => a.name).filter(Boolean).join(' / ')
    : '未知艺人';
  const albumObj = ((song.al || song.album) as { id?: number; name?: string; picUrl?: string } | undefined) || {};
  const dtRaw = Number(song.dt || song.duration || 0);
  const durationSec = dtRaw > 10000 ? Math.round(dtRaw / 1000) : Math.round(dtRaw);
  const artworkUrl = albumObj.picUrl
    ? `${albumObj.picUrl.replace(/^http:\/\//i, 'https://')}?param=500y500`
    : undefined;

  const lxMusicInfo = {
    id: `wy_${id}`,
    songmid: id,
    name: String(song.name || ''),
    singer: artists,
    albumName: albumObj.name || '',
    albumId: albumObj.id ? String(albumObj.id) : '',
    interval: formatInterval(durationSec),
    source: 'wy',
    img: artworkUrl,
    meta: {
      songId: id,
      albumName: albumObj.name || '',
      picUrl: artworkUrl,
    },
  };

  return {
    id: `wy:${id}`,
    rawId: id,
    sourceId,
    platform: 'wy',
    sourceName,
    title: String(song.name || '未知曲目'),
    artist: artists,
    album: albumObj.name || '',
    durationSec,
    artworkUrl,
    extra: { lxPlatform: 'wy', lxMusicInfo },
  };
}

/**
 * 接入个人网易云音乐账号：
 * - authMode = 'cookie'：验证 MUSIC_U Cookie，读取真实昵称/头像/VIP 身份、每日推荐与全部私密/公开歌单，支持直连播放
 * - authMode = 'uid'：免 Cookie，仅凭 UID 或个人主页链接一键同步全部公开歌单与「我喜欢的音乐」
 */
export async function connectNeteaseAccount(params: {
  authMode: 'cookie' | 'uid';
  credential: string;
}): Promise<ConnectedAccount> {
  const { authMode, credential } = params;

  let uid = '';
  let nickname = '';
  let avatarUrl: string | undefined;
  let vipLabel: string | undefined;
  let normalizedCookie = '';

  if (authMode === 'cookie') {
    normalizedCookie = normalizeNeteaseCookie(credential);
    if (!normalizedCookie) {
      throw new Error('请输入有效的网易云 MUSIC_U 或网页端完整 Cookie');
    }

    const resp = await httpRequest({
      url: 'https://music.163.com/api/nuser/account/get',
      method: 'POST',
      headers: {
        ...WY_BASE_HEADERS,
        Cookie: normalizedCookie,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: '',
      timeout: 12000,
    });

    const json = JSON.parse(resp.body) as {
      code?: number;
      account?: { id?: number; vipType?: number; userName?: string };
      profile?: { userId?: number; nickname?: string; avatarUrl?: string; vipType?: number };
    };

    const acctId = json?.profile?.userId || json?.account?.id;
    if (!acctId) {
      throw new Error('Cookie 无效或已过期，请确认包含最新的 MUSIC_U 字段');
    }

    uid = String(acctId);
    nickname = json.profile?.nickname || json.account?.userName || `网易云用户 ${uid}`;
    avatarUrl = json.profile?.avatarUrl?.replace(/^http:\/\//i, 'https://');
    const vipType = Number(json.profile?.vipType || json.account?.vipType || 0);
    vipLabel = vipType > 0 ? '黑胶 VIP 已授权' : '账号已授权';
  } else {
    uid = parseNeteaseUid(credential);
    if (!uid) {
      throw new Error('请输入正确的网易云用户 UID 或个人主页链接（如 id=123456）');
    }
    const detailResp = await httpRequest({
      url: `https://music.163.com/api/v1/user/detail/${encodeURIComponent(uid)}`,
      headers: WY_BASE_HEADERS,
      timeout: 10000,
    });
    const detail = JSON.parse(detailResp.body) as {
      code?: number;
      profile?: { nickname?: string; avatarUrl?: string };
    };
    if (detail?.code && detail.code !== 200 && !detail.profile) {
      throw new Error(`未找到 UID 为 ${uid} 的网易云用户`);
    }
    nickname = detail?.profile?.nickname || `网易云用户 ${uid}`;
    avatarUrl = detail?.profile?.avatarUrl?.replace(/^http:\/\//i, 'https://');
    vipLabel = '公开歌单同步';
  }

  const playlists = await fetchNeteaseUserPlaylists(uid, normalizedCookie || undefined);

  return {
    provider: 'netease',
    connected: true,
    authMode,
    uid,
    nickname,
    avatarUrl,
    vipLabel,
    cookie: normalizedCookie || undefined,
    playlists,
    syncedAt: Date.now(),
  };
}

/** 拉取用户的全部网易云歌单（含「我喜欢的音乐」） */
export async function fetchNeteaseUserPlaylists(
  uid: string,
  cookie?: string,
): Promise<CloudPlaylistSummary[]> {
  const headers: Record<string, string> = { ...WY_BASE_HEADERS };
  if (cookie) headers.Cookie = cookie;

  const resp = await httpRequest({
    url: `https://music.163.com/api/user/playlist?uid=${encodeURIComponent(uid)}&limit=60&offset=0`,
    headers,
    timeout: 10000,
  });
  const json = JSON.parse(resp.body) as {
    playlist?: Array<{
      id: number;
      name: string;
      coverImgUrl?: string;
      trackCount?: number;
      description?: string;
      specialType?: number;
      creator?: { nickname?: string };
    }>;
  };
  const list = json?.playlist || [];
  return list.map((pl, idx) => ({
    id: String(pl.id),
    provider: 'netease',
    name: pl.name || '未命名歌单',
    coverUrl: pl.coverImgUrl
      ? `${pl.coverImgUrl.replace(/^http:\/\//i, 'https://')}?param=400y400`
      : undefined,
    trackCount: Number(pl.trackCount || 0),
    creator: pl.creator?.nickname,
    description: pl.description,
    isLikedList: idx === 0 || pl.specialType === 5,
  }));
}

/** 拉取网易云歌单或官方榜单的完整曲目列表（如热歌榜 3778678 / 飙升榜 19723756 / 个人歌单） */
export async function fetchNeteasePlaylistTracks(
  playlistId: string,
  cookie?: string,
  sourceName = '网易云音乐',
): Promise<MusicTrack[]> {
  const headers: Record<string, string> = {
    ...WY_BASE_HEADERS,
    'Content-Type': 'application/x-www-form-urlencoded',
  };
  if (cookie) headers.Cookie = cookie;

  const resp = await httpRequest({
    url: 'https://music.163.com/api/v6/playlist/detail',
    method: 'POST',
    headers,
    body: `id=${encodeURIComponent(playlistId)}&n=1000&s=0`,
    timeout: 10000,
  });
  const json = JSON.parse(resp.body) as {
    playlist?: {
      tracks?: Array<Record<string, unknown>>;
      trackIds?: Array<{ id: number }>;
    };
  };

  const directTracks = (json?.playlist?.tracks || []).map((s) =>
    mapNeteaseSongToTrack(s, 'netease_account', sourceName),
  );
  const allTrackIds = json?.playlist?.trackIds || [];

  // 若接口返回的 trackIds 数量多于直接附带的 tracks（例如未登录或大歌单仅附带前 10~20 首），自动分批补齐完整曲目（上限 600 首）
  if (allTrackIds.length > directTracks.length) {
    const existingIds = new Set(directTracks.map((t) => t.rawId));
    const missingIds = allTrackIds
      .slice(0, 600)
      .filter((t) => !existingIds.has(String(t.id)))
      .map((t) => ({ id: t.id }));

    const merged = [...directTracks];
    const chunkSize = 200;
    for (let i = 0; i < missingIds.length; i += chunkSize) {
      const batch = missingIds.slice(i, i + chunkSize);
      try {
        const detailResp = await httpRequest({
          url: 'https://music.163.com/api/v3/song/detail',
          method: 'POST',
          headers,
          body: `c=${encodeURIComponent(JSON.stringify(batch))}`,
          timeout: 10000,
        });
        const detailJson = JSON.parse(detailResp.body) as { songs?: Array<Record<string, unknown>> };
        for (const s of detailJson?.songs || []) {
          const mapped = mapNeteaseSongToTrack(s, 'netease_account', sourceName);
          if (!existingIds.has(mapped.rawId)) {
            existingIds.add(mapped.rawId);
            merged.push(mapped);
          }
        }
      } catch {
        break;
      }
    }
    if (merged.length > 0) return merged;
  }

  return directTracks;
}

/** 获取网易云个人每日推荐（需要 Cookie，无 Cookie 时自动回退个人喜欢歌单或热歌榜） */
export async function fetchNeteaseDiscoverTracks(
  account: ConnectedAccount | null,
): Promise<MusicTrack[]> {
  if (account?.connected && account.cookie) {
    try {
      const resp = await httpRequest({
        url: 'https://music.163.com/api/v1/discovery/recommend/songs',
        method: 'POST',
        headers: {
          ...WY_BASE_HEADERS,
          Cookie: account.cookie,
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: '',
        timeout: 8000,
      });
      const json = JSON.parse(resp.body) as {
        data?: { dailySongs?: Array<Record<string, unknown>> };
        recommend?: Array<Record<string, unknown>>;
      };
      const daily = json?.data?.dailySongs || json?.recommend || [];
      if (daily.length > 0) {
        return daily.map((s) => mapNeteaseSongToTrack(s, 'netease_account', '网易云 · 每日推荐'));
      }
    } catch {
      // 回退到用户喜欢的音乐或热歌榜
    }
  }

  if (account?.connected && account.playlists.length > 0) {
    try {
      const likedPl = account.playlists[0];
      const tracks = await fetchNeteasePlaylistTracks(
        likedPl.id,
        account.cookie,
        `网易云 · ${likedPl.name}`,
      );
      if (tracks.length > 0) return tracks;
    } catch {
      // ignore
    }
  }

  // 默认公开热歌榜（3778678）
  return fetchNeteasePlaylistTracks('3778678', account?.cookie, '网易云 · 热歌榜');
}

/** 使用用户自己的网易云 Cookie 直连获取官方播放音轨 */
export async function resolveNeteaseDirectStream(
  songId: string,
  cookie: string,
  preferredQuality: QualityLevel,
): Promise<StreamResolution | null> {
  if (!cookie) return null;
  const levelMap: Record<QualityLevel, { level: string; br: number }> = {
    flac24bit: { level: 'hires', br: 999000 },
    flac: { level: 'lossless', br: 999000 },
    '320k': { level: 'exhigh', br: 320000 },
    '128k': { level: 'standard', br: 128000 },
  };
  const cfg = levelMap[preferredQuality] || levelMap['320k'];

  // 1. 尝试新版 v1 接口
  try {
    const resp = await httpRequest({
      url: 'https://music.163.com/api/song/enhance/player/url/v1',
      method: 'POST',
      headers: {
        ...WY_BASE_HEADERS,
        Cookie: cookie,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: `ids=${encodeURIComponent(`[${songId}]`)}&level=${cfg.level}&encodeType=aac`,
      timeout: 8000,
    });
    const json = JSON.parse(resp.body) as {
      data?: Array<{ url?: string; freeTrialInfo?: unknown; level?: string }>;
    };
    const item = json?.data?.[0];
    // 跳过仅 30 秒试听片段，让无版权曲目走自动换源获取完整版
    if (item?.url && /^https?:\/\//i.test(item.url) && !item.freeTrialInfo) {
      return {
        url: item.url.replace(/^http:\/\//i, 'https://'),
        headers: { Referer: 'https://music.163.com/' },
        quality: preferredQuality,
        resolvedBy: '网易云账号直连',
      };
    }
  } catch {
    // 尝试兼容接口
  }

  // 2. 兼容老版 enhance/player/url
  try {
    const resp = await httpRequest({
      url: 'https://music.163.com/api/song/enhance/player/url',
      method: 'POST',
      headers: {
        ...WY_BASE_HEADERS,
        Cookie: cookie,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: `ids=${encodeURIComponent(`[${songId}]`)}&br=${cfg.br}`,
      timeout: 8000,
    });
    const json = JSON.parse(resp.body) as {
      data?: Array<{ url?: string; freeTrialInfo?: unknown }>;
    };
    const item = json?.data?.[0];
    if (item?.url && /^https?:\/\//i.test(item.url) && !item.freeTrialInfo) {
      return {
        url: item.url.replace(/^http:\/\//i, 'https://'),
        headers: { Referer: 'https://music.163.com/' },
        quality: preferredQuality,
        resolvedBy: '网易云账号直连',
      };
    }
  } catch {
    // ignore
  }

  return null;
}

/** 获取网易云官方二维码登录 key 与扫码地址（全平台直连，无需后端） */
export async function createNeteaseQrLogin(): Promise<{ unikey: string; qrUrl: string }> {
  const resp = await httpRequest({
    url: `https://music.163.com/api/login/qrcode/unikey?type=1&_t=${Date.now()}`,
    headers: WY_BASE_HEADERS,
    timeout: 10000,
  });
  const json = JSON.parse(resp.body) as { code?: number; unikey?: string };
  if (!json?.unikey) {
    throw new Error('获取网易云登录二维码失败，请稍后重试');
  }
  return {
    unikey: json.unikey,
    qrUrl: `https://music.163.com/login?codekey=${encodeURIComponent(json.unikey)}`,
  };
}

/** 轮询网易云二维码扫码状态（800 过期 / 801 等待扫码 / 802 待确认 / 803 登录成功并提取 MUSIC_U） */
export async function pollNeteaseQrLogin(
  unikey: string,
): Promise<{ status: 'waiting' | 'scanned' | 'expired' | 'success'; cookie?: string; message?: string }> {
  const resp = await httpRequest({
    url: `https://music.163.com/api/login/qrcode/client/login?type=1&key=${encodeURIComponent(unikey)}&_t=${Date.now()}`,
    headers: WY_BASE_HEADERS,
    timeout: 10000,
  });
  const json = JSON.parse(resp.body) as { code?: number; message?: string };
  if (json.code === 800) return { status: 'expired', message: '二维码已过期，请刷新' };
  if (json.code === 801) return { status: 'waiting', message: '请使用网易云音乐 App 扫码' };
  if (json.code === 802) return { status: 'scanned', message: '已扫码，请在手机上确认登录' };
  if (json.code === 803) {
    const rawSetCookies = resp.headers['set-cookie'];
    const cookieList = Array.isArray(rawSetCookies)
      ? rawSetCookies
      : rawSetCookies
        ? [String(rawSetCookies)]
        : [];
    const joined = cookieList
      .map((line) => line.split(';')[0]?.trim())
      .filter(Boolean)
      .join('; ');
    return { status: 'success', cookie: joined, message: '扫码授权成功' };
  }
  return { status: 'waiting', message: json.message || '等待扫码...' };
}
