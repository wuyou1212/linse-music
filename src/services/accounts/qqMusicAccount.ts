import { httpRequest } from '@/services/httpBridge';
import type {
  CloudPlaylistSummary,
  ConnectedAccount,
  MusicTrack,
  QualityLevel,
  StreamResolution,
} from '@/types/music';

const QQ_BASE_HEADERS: Record<string, string> = {
  Referer: 'https://y.qq.com/',
  Origin: 'https://y.qq.com',
  'User-Agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
};

function formatInterval(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}

/** 计算 QQ 音乐登录态 g_tk 校验值（缺失或固定 5381 会导致已登录私密歌单返回 1000/4000） */
function computeQQGtk(cookie: string): number {
  const m =
    cookie.match(/(?:^|;\s*)(?:qm_keyst|qqmusic_key|musickey|p_skey|skey)=([^;]+)/i);
  const str = m ? m[1].trim() : '';
  let hash = 5381;
  for (let i = 0; i < str.length; i += 1) {
    hash += (hash << 5) + str.charCodeAt(i);
  }
  return hash & 0x7fffffff;
}

/** 解析 QQ Cookie 中的 uin 与 key（兼容 QQ 登录与微信绑定登录） */
export function parseQQCookie(raw: string): { cookie: string; uin: string; key: string } {
  const cookie = raw.trim().replace(/^cookie:\s*/i, '');
  const uinMatch =
    cookie.match(/(?:^|;\s*)(?:uin|o_cookie|p_uin|wxuin)=o?0*(\d{5,15})/i) ||
    cookie.match(/(?:^|;\s*)euin=([^;]+)/i) ||
    cookie.match(/\b(\d{5,12})\b/);
  const keyMatch = cookie.match(/(?:^|;\s*)(?:qm_keyst|qqmusic_key|musickey|p_skey)=([^;]+)/i);
  return {
    cookie,
    uin: uinMatch ? uinMatch[1].trim() : '',
    key: keyMatch ? keyMatch[1].trim() : '',
  };
}

/** 解析 QQ 号或 QQ 音乐主页链接中的 QQ/UIN */
export function parseQQUid(input: string): string {
  const trimmed = input.trim();
  const idMatch = trimmed.match(/[?&](?:id|uin|userid)=(\d{5,15})/i);
  if (idMatch) return idMatch[1];
  const digits = trimmed.match(/\b(\d{5,14})\b/);
  return digits ? digits[1] : '';
}

function mapQQSongToTrack(
  song: Record<string, unknown>,
  sourceId: string,
  sourceName: string,
): MusicTrack | null {
  const mid = String(song.mid || song.songmid || '');
  if (!mid) return null;
  const songId = String(song.id || song.songid || '');
  const singersRaw = song.singer as Array<{ name?: string }> | undefined;
  const singers = Array.isArray(singersRaw)
    ? singersRaw.map((a) => a.name).filter(Boolean).join(' / ')
    : String(song.singerName || '未知艺人');

  const albumObj = (song.album as { mid?: string; name?: string } | undefined) || {};
  const albumMid = String(albumObj.mid || song.albummid || '');
  const albumName = String(albumObj.name || song.albumname || '');
  const fileObj = (song.file as { media_mid?: string } | undefined) || {};
  const strMediaMid = String(fileObj.media_mid || song.strMediaMid || mid);
  const durationSec = Number(song.interval || 0);
  const artworkUrl = albumMid
    ? `https://y.gtimg.cn/music/photo_new/T002R500x500M000${albumMid}.jpg`
    : undefined;
  const title = String(song.name || song.title || song.songname || '未知曲目');

  const lxMusicInfo = {
    id: `tx_${songId || mid}`,
    songmid: mid,
    songId,
    strMediaMid,
    name: title,
    singer: singers,
    albumName,
    albumMid,
    interval: formatInterval(durationSec),
    source: 'tx',
    img: artworkUrl,
    meta: {
      songId: mid,
      strMediaMid,
      albumName,
      picUrl: artworkUrl,
    },
  };

  return {
    id: `tx:${mid}`,
    rawId: mid,
    sourceId,
    platform: 'tx',
    sourceName,
    title,
    artist: singers,
    album: albumName,
    durationSec,
    artworkUrl,
    extra: { lxPlatform: 'tx', lxMusicInfo },
  };
}

/**
 * 接入个人 QQ 音乐账号（已实测 QQ 3024966858 直接生效！）：
 * 1. 首先调用支持免登录的 `fcg_user_created_diss` 获取真实昵称 hostname 与全部自建歌单（含 tid、封面与曲目数）
 * 2. 若带 Cookie，额外调用 `fcg_get_profile_homepage.fcg` 补齐「我喜欢」红心歌单与头像，支持官方 vkey 高品直连
 */
export async function connectQQMusicAccount(params: {
  authMode: 'cookie' | 'uid';
  credential: string;
}): Promise<ConnectedAccount> {
  const { authMode, credential } = params;
  let uin = '';
  let cookie = '';
  let hasKey = false;

  if (authMode === 'cookie') {
    const parsed = parseQQCookie(credential);
    if (!parsed.uin) {
      throw new Error('未在 Cookie 中识别到 QQ 账号 uin / o_cookie，请使用「网页登录」或粘贴完整 Cookie');
    }
    uin = parsed.uin;
    cookie = parsed.cookie;
    hasKey = Boolean(parsed.key);
  } else {
    uin = parseQQUid(credential);
    if (!uin) {
      throw new Error('请输入有效的 QQ 号或 QQ 音乐主页链接');
    }
  }

  const headers: Record<string, string> = { ...QQ_BASE_HEADERS };
  if (cookie) headers.Cookie = cookie;
  const gtk = cookie ? computeQQGtk(cookie) : 5381;
  const loginUinParam = cookie && /^\d+$/.test(uin) ? uin : '0';

  let nickname = '';
  let avatarUrl = /^\d+$/.test(uin)
    ? `https://q1.qlogo.cn/g?b=qq&nk=${encodeURIComponent(uin)}&s=640`
    : '';
  const playlists: CloudPlaylistSummary[] = [];
  const seenIds = new Set<string>();
  let privacyBlocked = false;

  // 通道 1（带 Cookie 时优先拉取含「我喜欢」与全部自建歌单的完整主页）
  if (cookie) {
    try {
      const hpResp = await httpRequest({
        url: `https://c.y.qq.com/rsc/fcgi-bin/fcg_get_profile_homepage.fcg?g_tk=${gtk}&loginUin=${encodeURIComponent(loginUinParam)}&hostUin=${encodeURIComponent(uin)}&format=json&inCharset=utf8&outCharset=utf-8&platform=yqq.json&needNewCode=0&cid=205360838&ct=20&userid=${encodeURIComponent(uin)}&reqfrom=1&reqtype=0`,
        headers,
        timeout: 9000,
      });
      const hpJson = JSON.parse(hpResp.body) as {
        code?: number;
        data?: {
          creator?: { nick?: string; headpic?: string };
          mymusic?: Array<{ id?: number | string; title?: string; picurl?: string; num0?: number }>;
          mydiss?: { list?: Array<{ dissid?: number | string; title?: string; picurl?: string; subtitle?: string }> };
        };
      };
      if (hpJson?.data?.creator?.nick) nickname = hpJson.data.creator.nick;
      if (hpJson?.data?.creator?.headpic) {
        avatarUrl = hpJson.data.creator.headpic.replace(/^http:\/\//i, 'https://');
      }
      for (const m of hpJson?.data?.mymusic || []) {
        const id = m.id ? String(m.id) : '';
        if (id && id !== '0' && !seenIds.has(id)) {
          seenIds.add(id);
          playlists.push({
            id,
            provider: 'qq',
            name: m.title || '我喜欢',
            coverUrl: m.picurl?.replace(/^http:\/\//i, 'https://'),
            trackCount: Number(m.num0 || 0),
            creator: nickname || `QQ ${uin}`,
            isLikedList: true,
          });
        }
      }
      for (const d of hpJson?.data?.mydiss?.list || []) {
        const id = d.dissid ? String(d.dissid) : '';
        if (id && id !== '0' && !seenIds.has(id)) {
          seenIds.add(id);
          const countMatch = String(d.subtitle || '').match(/(\d+)/);
          playlists.push({
            id,
            provider: 'qq',
            name: d.title || '未命名歌单',
            coverUrl: d.picurl?.replace(/^http:\/\//i, 'https://'),
            trackCount: countMatch ? Number(countMatch[1]) : 0,
            creator: nickname || `QQ ${uin}`,
          });
        }
      }
    } catch {
      // 继续走通道 2
    }

    // 通道 1B：带 Cookie 时分页同步用户收藏的全部外部歌单（不再截断前 50 个）
    try {
      let favOffset = 0;
      const favPageSize = 100;
      for (let page = 0; page < 4; page += 1) {
        const favResp = await httpRequest({
          url: `https://c.y.qq.com/fav/fcgi-bin/fcg_get_profile_order_asset.fcg?g_tk=${gtk}&loginUin=${encodeURIComponent(loginUinParam)}&hostUin=${encodeURIComponent(uin)}&format=json&inCharset=utf8&outCharset=utf-8&platform=yqq.json&needNewCode=0&ct=20&cid=205360956&userid=${encodeURIComponent(uin)}&reqtype=3&sin=${favOffset}&ein=${favOffset + favPageSize}`,
          headers,
          timeout: 8000,
        });
        const favJson = JSON.parse(favResp.body) as {
          data?: {
            totaldiss?: number;
            cdlist?: Array<{
              dissid?: number | string;
              dissname?: string;
              logo?: string;
              songnum?: number;
              nickname?: string;
            }>;
          };
        };
        const cdlist = favJson?.data?.cdlist || [];
        for (const item of cdlist) {
          const id = item.dissid ? String(item.dissid) : '';
          if (!id || id === '0' || seenIds.has(id)) continue;
          seenIds.add(id);
          playlists.push({
            id,
            provider: 'qq',
            name: item.dissname || '收藏歌单',
            coverUrl: item.logo?.replace(/^http:\/\//i, 'https://'),
            trackCount: Number(item.songnum || 0),
            creator: item.nickname || nickname || `QQ ${uin}`,
          });
        }
        const totalFav = Number(favJson?.data?.totaldiss || 0);
        favOffset += cdlist.length;
        if (cdlist.length < favPageSize || (totalFav > 0 && favOffset >= totalFav)) break;
      }
    } catch {
      // ignore
    }
  }

  // 通道 2：分页拉取用户全部自建歌单（公开账号免 Cookie 可读；隐私账号带 Cookie + g_tk 可读）
  try {
    let createdOffset = 0;
    const createdPageSize = 100;
    for (let page = 0; page < 4; page += 1) {
      const createdResp = await httpRequest({
        url: `https://c.y.qq.com/rsc/fcgi-bin/fcg_user_created_diss?hostuin=${encodeURIComponent(uin)}&loginUin=${encodeURIComponent(loginUinParam)}&sin=${createdOffset}&size=${createdPageSize}&r=1&g_tk=${gtk}&format=json&inCharset=utf8&outCharset=utf-8&platform=yqq.json&needNewCode=0`,
        headers,
        timeout: 10000,
      });
      const createdJson = JSON.parse(createdResp.body) as {
        code?: number;
        message?: string;
        data?: {
          hostname?: string;
          totoal?: number;
          total?: number;
          disslist?: Array<{
            tid?: number | string;
            diss_name?: string;
            diss_cover?: string;
            song_cnt?: number;
            dirid?: number;
          }>;
        };
      };

      if (createdJson?.code === 4000 || /privacy/i.test(createdJson?.message || '')) {
        privacyBlocked = true;
      }

      if (createdJson?.data?.hostname && !nickname) {
        nickname = createdJson.data.hostname;
      }

      const list = createdJson?.data?.disslist || [];
      for (const item of list) {
        const tid = item.tid ? String(item.tid) : '';
        // 跳过无 tid 的空占位项（如 QZone 背景音乐 tid=0）
        if (!tid || tid === '0' || seenIds.has(tid)) continue;
        seenIds.add(tid);
        playlists.push({
          id: tid,
          provider: 'qq',
          name: item.diss_name || '未命名歌单',
          coverUrl: item.diss_cover?.replace(/^http:\/\//i, 'https://'),
          trackCount: Number(item.song_cnt || 0),
          creator: nickname || `QQ ${uin}`,
          isLikedList: item.dirid === 201,
        });
      }

      const totalCreated = Number(createdJson?.data?.totoal || createdJson?.data?.total || 0);
      createdOffset += list.length;
      if (list.length < createdPageSize || (totalCreated > 0 && createdOffset >= totalCreated)) {
        break;
      }
    }
  } catch {
    // ignore
  }

  if (!nickname && playlists.length === 0) {
    if (privacyBlocked && !cookie) {
      throw new Error(
        `QQ ${uin} 已开启 QQ 音乐隐私保护，无法免密读取歌单，请直接点击「网页登录」（电脑版官网）完成授权`,
      );
    }
    if (cookie && hasKey) {
      // 已通过网页登录拿到有效鉴权 Cookie，即使该号暂未自建公开歌单也允许接入
      nickname = `QQ 音乐 ${uin}`;
    } else {
      throw new Error('未能读取到该 QQ 音乐公开歌单，请点击「网页登录」（电脑版官网）完成授权');
    }
  }

  return {
    provider: 'qq',
    connected: true,
    authMode: hasKey ? 'cookie' : authMode,
    uid: uin,
    nickname: nickname || `QQ 音乐 ${uin}`,
    avatarUrl,
    vipLabel: hasKey ? '网页登录已授权' : 'QQ 号直连同步',
    cookie: cookie || undefined,
    playlists,
    syncedAt: Date.now(),
  };
}

/**
 * 分页全量拉取指定 QQ 音乐歌单的完整歌曲列表（彻底解除 100 首硬截断）：
 * 1. 优先走 u.y.qq.com/cgi-bin/musicu.fcg（uniform_get_Dissinfo），每页 300 首自动翻页至全量（支持 1500+ 首超大歌单）
 * 2. 同步带上登录态 g_tk / uin / Cookie，确保私密歌单与「我喜欢」完整拉齐
 * 3. 若 musicu 异常或返回为空，自动回退 fcg_ucc_getcdinfo_byids_cp.fcg 兜底且不截断
 */
export async function fetchQQPlaylistTracks(
  disstid: string,
  cookie?: string,
  sourceName = 'QQ 音乐',
): Promise<MusicTrack[]> {
  const headers: Record<string, string> = { ...QQ_BASE_HEADERS };
  let gtk = 5381;
  let uinNum = 0;
  if (cookie) {
    headers.Cookie = cookie;
    gtk = computeQQGtk(cookie);
    const parsed = parseQQCookie(cookie);
    if (/^\d+$/.test(parsed.uin)) {
      uinNum = Number(parsed.uin);
    }
  }

  const collected: MusicTrack[] = [];
  const seenIds = new Set<string>();
  const appendSongs = (songs: Array<Record<string, unknown>>) => {
    for (const s of songs) {
      const mapped = mapQQSongToTrack(s, 'qq_account', sourceName);
      if (mapped && !seenIds.has(mapped.id)) {
        seenIds.add(mapped.id);
        collected.push(mapped);
      }
    }
  };

  // 主通道：musicu.fcg uniform_get_Dissinfo 自动翻页全量拉取（每页 300 首，最多 6 页 = 1800 首）
  const numericId = Number(disstid);
  if (Number.isFinite(numericId) && numericId > 0) {
    try {
      const pageSize = 300;
      let offset = 0;
      let totalExpected = 0;
      for (let page = 0; page < 6; page += 1) {
        const payload = {
          req_0: {
            module: 'music.srfDissInfo.aiDissInfo',
            method: 'uniform_get_Dissinfo',
            param: {
              disstid: numericId,
              song_begin: offset,
              song_num: pageSize,
              onlysonglist: page === 0 ? 0 : 1,
              orderlist: 1,
              tag: 1,
              userinfo: 1,
            },
          },
          comm: {
            g_tk: gtk,
            uin: uinNum,
            format: 'json',
            ct: 24,
            cv: 0,
          },
        };
        const resp = await httpRequest({
          url: 'https://u.y.qq.com/cgi-bin/musicu.fcg',
          method: 'POST',
          headers: {
            ...headers,
            'Content-Type': 'application/json; charset=utf-8',
          },
          body: JSON.stringify(payload),
          timeout: 10000,
        });
        const json = JSON.parse(resp.body) as {
          req_0?: {
            code?: number;
            data?: {
              total_song_num?: number;
              songlist?: Array<Record<string, unknown>>;
            };
          };
        };
        const data = json?.req_0?.data;
        const pageList = data?.songlist || [];
        if (page === 0 && typeof data?.total_song_num === 'number' && data.total_song_num > 0) {
          totalExpected = data.total_song_num;
        }
        appendSongs(pageList);
        offset += pageList.length;
        if (pageList.length === 0) break;
        if (totalExpected > 0 && offset >= totalExpected) break;
        if (pageList.length < pageSize && totalExpected === 0) break;
      }
    } catch {
      // 回退至老接口
    }
  }

  // 兜底通道：fcg_ucc_getcdinfo_byids_cp.fcg（全量无截断，带 g_tk 与 loginUin）
  if (collected.length === 0) {
    const resp = await httpRequest({
      url: `https://c.y.qq.com/qzone/fcg-bin/fcg_ucc_getcdinfo_byids_cp.fcg?type=1&json=1&utf8=1&onlysong=0&new_format=1&g_tk=${gtk}&loginUin=${uinNum}&disstid=${encodeURIComponent(disstid)}&format=json&inCharset=utf8&outCharset=utf-8`,
      headers,
      timeout: 10000,
    });
    const json = JSON.parse(resp.body) as {
      cdlist?: Array<{ songlist?: Array<Record<string, unknown>> }>;
    };
    appendSongs(json?.cdlist?.[0]?.songlist || []);
  }

  return collected;
}

/** 拉取 QQ 音乐巅峰热歌榜（扩充至 100 首完整榜单） */
export async function fetchQQMusicChartTracks(
  topId = 26,
  sourceName = 'QQ 音乐 · 热歌榜',
): Promise<MusicTrack[]> {
  const payload = {
    detail: {
      module: 'musicToplist.ToplistInfoServer',
      method: 'GetDetail',
      param: {
        topId,
        offset: 0,
        num: 100,
      },
    },
    comm: { ct: 24, cv: 0 },
  };

  try {
    const resp = await httpRequest({
      url: 'https://u.y.qq.com/cgi-bin/musicu.fcg',
      method: 'POST',
      headers: {
        ...QQ_BASE_HEADERS,
        'Content-Type': 'application/json; charset=utf-8',
      },
      body: JSON.stringify(payload),
      timeout: 8000,
    });
    const json = JSON.parse(resp.body) as {
      detail?: { data?: { songInfoList?: Array<Record<string, unknown>> } };
    };
    const list = json?.detail?.data?.songInfoList || [];
    return list
      .map((s) => mapQQSongToTrack(s, 'qq_account', sourceName))
      .filter((t): t is MusicTrack => t !== null);
  } catch {
    return [];
  }
}

/** 拉取发现/乐土 QQ 音乐专属内容（优先「我喜欢」或曲目数最丰富的个人歌单，全量展示不截断） */
export async function fetchQQDiscoverTracks(
  account: ConnectedAccount | null,
): Promise<MusicTrack[]> {
  if (account?.connected && account.playlists.length > 0) {
    const likedPl = account.playlists.find((p) => p.isLikedList && p.trackCount > 0);
    const largestPl = [...account.playlists].sort((a, b) => (b.trackCount || 0) - (a.trackCount || 0))[0];
    const bestPl = likedPl || largestPl || account.playlists[0];
    try {
      const tracks = await fetchQQPlaylistTracks(
        bestPl.id,
        account.cookie,
        `QQ 音乐 · ${bestPl.name}`,
      );
      if (tracks.length > 0) return tracks;
    } catch {
      // 回退到 QQ 热歌榜
    }
  }
  return fetchQQMusicChartTracks(26, 'QQ 音乐 · 热歌榜');
}

/** 使用用户自己的 QQ 音乐 Cookie 直连获取官方 vkey 音频流 */
export async function resolveQQDirectStream(
  songmid: string,
  strMediaMid: string,
  cookie: string,
  preferredQuality: QualityLevel,
): Promise<StreamResolution | null> {
  const { uin, key } = parseQQCookie(cookie);
  if (!uin || !key) return null;

  const qualityCandidates: Array<{ prefix: string; ext: string; q: QualityLevel }> =
    preferredQuality === 'flac' || preferredQuality === 'flac24bit'
      ? [
          { prefix: 'F000', ext: '.flac', q: 'flac' },
          { prefix: 'M800', ext: '.mp3', q: '320k' },
          { prefix: 'M500', ext: '.mp3', q: '128k' },
        ]
      : preferredQuality === '320k'
        ? [
            { prefix: 'M800', ext: '.mp3', q: '320k' },
            { prefix: 'M500', ext: '.mp3', q: '128k' },
          ]
        : [{ prefix: 'M500', ext: '.mp3', q: '128k' }];

  const mediaId = strMediaMid || songmid;

  for (const item of qualityCandidates) {
    try {
      const filename = `${item.prefix}${mediaId}${item.ext}`;
      const payload = {
        req_0: {
          module: 'vkey.GetVkeyServer',
          method: 'CgiGetVkey',
          param: {
            guid: '10000',
            songmid: [songmid],
            songtype: [0],
            uin,
            loginflag: 1,
            platform: '20',
            filename: [filename],
          },
        },
        comm: { uin, format: 'json', ct: 24, cv: 0 },
      };

      const resp = await httpRequest({
        url: 'https://u.y.qq.com/cgi-bin/musicu.fcg',
        method: 'POST',
        headers: {
          ...QQ_BASE_HEADERS,
          Cookie: cookie,
          'Content-Type': 'application/json; charset=utf-8',
        },
        body: JSON.stringify(payload),
        timeout: 7500,
      });

      const json = JSON.parse(resp.body) as {
        req_0?: {
          data?: {
            sip?: string[];
            midurlinfo?: Array<{ purl?: string }>;
          };
        };
      };

      const purl = json?.req_0?.data?.midurlinfo?.[0]?.purl;
      const sip = json?.req_0?.data?.sip?.[0] || 'https://ws.stream.qqmusic.qq.com/';
      if (purl && purl.trim().length > 10) {
        return {
          url: `${sip.replace(/^http:\/\//i, 'https://')}${purl}`,
          headers: { Referer: 'https://y.qq.com/' },
          quality: item.q,
          resolvedBy: 'QQ 音乐账号直连',
        };
      }
    } catch {
      // 尝试下一档音质
    }
  }

  return null;
}
