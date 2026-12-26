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

/** 计算 QQ 音乐登录态 g_tk 校验值（与 y.qq.com 官方顺序一致，缺失或固定 5381 会导致已登录私密/本地曲目被隐藏） */
function computeQQGtk(cookie: string): number {
  const m =
    cookie.match(/(?:^|;\s*)(?:qm_keyst|qqmusic_key|musickey|p_skey|skey|p_lskey|lskey)=([^;]+)/i);
  const str = m ? m[1].trim() : '';
  let hash = 5381;
  for (let i = 0; i < str.length; i += 1) {
    hash += (hash << 5) + str.charCodeAt(i);
  }
  return hash & 0x7fffffff;
}

/** 解析 QQ Cookie 中的 uin、key、euin 与登录类型（完整兼容 QQ 登录与微信登录） */
export function parseQQCookie(raw: string): {
  cookie: string;
  uin: string;
  key: string;
  euin: string;
  tmeLoginType: number;
} {
  const cookie = raw.trim().replace(/^cookie:\s*/i, '');
  const uinMatch =
    cookie.match(/(?:^|;\s*)(?:uin|o_cookie|p_uin|wxuin)=o?0*(\d{5,15})/i) ||
    cookie.match(/(?:^|;\s*)euin=([^;]+)/i) ||
    cookie.match(/\b(\d{5,12})\b/);
  const euinMatch = cookie.match(/(?:^|;\s*)euin=([^;]+)/i);
  const keyMatch = cookie.match(
    /(?:^|;\s*)(?:qm_keyst|qqmusic_key|musickey|p_skey|skey)=([^;]+)/i,
  );
  const loginTypeMatch = cookie.match(/(?:^|;\s*)tmeLoginType=(\d)/i);
  const isWechat =
    loginTypeMatch?.[1] === '1' ||
    /(?:^|;\s*)(?:wxuin|wxopenid)=[^;\s]+/i.test(cookie);
  return {
    cookie,
    uin: uinMatch ? uinMatch[1].trim() : '',
    key: keyMatch ? keyMatch[1].trim() : '',
    euin: euinMatch ? euinMatch[1].trim() : '',
    tmeLoginType: isWechat ? 1 : 2,
  };
}

/** 构造 y.qq.com 官方同款 musicu.fcg comm 鉴权信封（携带 authst / uin / tmeLoginType / g_tk，确保 owndir=1 返回完整曲目） */
function buildQQMusicuComm(cookie?: string): Record<string, unknown> {
  if (!cookie) {
    return {
      g_tk: 5381,
      uin: '0',
      format: 'json',
      inCharset: 'utf-8',
      outCharset: 'utf-8',
      ct: 24,
      cv: 0,
    };
  }
  const parsed = parseQQCookie(cookie);
  const gtk = computeQQGtk(cookie);
  return {
    g_tk: gtk,
    uin: parsed.uin || '0',
    authst: parsed.key || '',
    qqmusic_key: parsed.key || '',
    tmeLoginType: parsed.tmeLoginType,
    format: 'json',
    inCharset: 'utf-8',
    outCharset: 'utf-8',
    ct: 24,
    cv: 0,
  };
}

function stableShortHash(str: string): string {
  let h = 2166136261;
  for (let i = 0; i < str.length; i += 1) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(36);
}

/** 清理 QQ 本地导入/无版权曲目常见尾部随机哈希后缀（如 `カワキヲアメク-美波#cifefbeed`） */
function cleanQQRawTitle(rawTitle: string): string {
  return rawTitle
    .replace(/#[0-9a-f]{6,12}$/i, '')
    .replace(/\.(?:mp3|flac|wav|m4a|ogg|aac)$/i, '')
    .trim();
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
  const rawMid = String(song.mid || song.songmid || '').trim();
  const hasRealMid = Boolean(rawMid && rawMid !== '0');
  const songId = String(song.id || song.songid || '').trim();
  const rawTitle = String(song.name || song.title || song.songname || '').trim();
  if (!hasRealMid && !rawTitle && !songId) return null;

  const singersRaw = song.singer as Array<{ id?: number; name?: string }> | undefined;
  let singers = Array.isArray(singersRaw)
    ? singersRaw
        .map((a) => String(a.name || '').trim())
        .filter((n) => Boolean(n) && n !== '未知歌手')
        .join(' / ')
    : String(song.singerName || '').replace(/未知歌手/g, '').trim();

  let title = cleanQQRawTitle(rawTitle) || '未知曲目';
  // QQ 本地导入/无版权歌曲常把「歌名-歌手」合在 title 中且歌手为未知歌手，自动拆分便于全网精准匹配播放
  if (!singers && !hasRealMid) {
    const dashMatch = title.match(/^(.+?)\s*[-－—]\s*(.+)$/);
    if (dashMatch && dashMatch[1].trim().length >= 1 && dashMatch[2].trim().length >= 1) {
      title = dashMatch[1].trim();
      singers = dashMatch[2].trim();
    }
  }
  if (!singers) {
    singers = hasRealMid ? '未知艺人' : '未知歌手';
  }

  const albumObj = (song.album as { mid?: string; name?: string } | undefined) || {};
  const albumMid = String(albumObj.mid || song.albummid || '').trim();
  const albumName = String(albumObj.name || song.albumname || '').trim();
  const fileObj = (song.file as { media_mid?: string } | undefined) || {};
  const syntheticId = `u_${songId && songId !== '0' ? songId : stableShortHash(`${title}|${singers}`)}`;
  const effectiveMid = hasRealMid ? rawMid : syntheticId;
  const strMediaMid = String(fileObj.media_mid || song.strMediaMid || (hasRealMid ? rawMid : ''));
  const durationSec = Number(song.interval || 0);
  const artworkUrl =
    albumMid && albumMid !== '0'
      ? `https://y.gtimg.cn/music/photo_new/T002R500x500M000${albumMid}.jpg`
      : undefined;

  const lxMusicInfo = {
    id: `tx_${songId || effectiveMid}`,
    songmid: hasRealMid ? rawMid : '',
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
      songId: hasRealMid ? rawMid : '',
      strMediaMid,
      albumName,
      picUrl: artworkUrl,
    },
  };

  return {
    id: `tx:${effectiveMid}`,
    rawId: effectiveMid,
    sourceId,
    platform: 'tx',
    sourceName: hasRealMid ? sourceName : `${sourceName} · 全网补播`,
    title,
    artist: singers,
    album: albumName,
    durationSec,
    artworkUrl,
    extra: {
      lxPlatform: 'tx',
      lxMusicInfo,
      unmatchedQQ: !hasRealMid,
    },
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

    // 通道 1C：使用 y.qq.com 官方新版 music.musicasset.PlaylistBaseRead.GetPlaylistByUin 补齐遗漏的自建/喜欢歌单
    try {
      const plBaseResp = await httpRequest({
        url: 'https://u.y.qq.com/cgi-bin/musicu.fcg',
        method: 'POST',
        headers: {
          ...headers,
          'Content-Type': 'application/json; charset=utf-8',
        },
        body: JSON.stringify({
          req_0: {
            module: 'music.musicasset.PlaylistBaseRead',
            method: 'GetPlaylistByUin',
            param: { uin: String(uin), bWithoutStatus: false },
          },
          comm: buildQQMusicuComm(cookie),
        }),
        timeout: 8000,
      });
      const plBaseJson = JSON.parse(plBaseResp.body) as {
        req_0?: {
          data?: {
            v_playlist?: Array<{
              tid?: number | string;
              dirId?: number;
              dirName?: string;
              picUrl?: string;
              songNum?: number;
            }>;
          };
        };
      };
      for (const item of plBaseJson?.req_0?.data?.v_playlist || []) {
        const tid = item.tid ? String(item.tid) : '';
        if (!tid || tid === '0' || seenIds.has(tid)) continue;
        seenIds.add(tid);
        playlists.push({
          id: tid,
          provider: 'qq',
          name: item.dirName || (item.dirId === 201 ? '我喜欢' : '未命名歌单'),
          coverUrl: item.picUrl?.replace(/^http:\/\//i, 'https://'),
          trackCount: Number(item.songNum || 0),
          creator: nickname || `QQ ${uin}`,
          isLikedList: item.dirId === 201,
        });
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
 * 分页全量拉取指定 QQ 音乐歌单的完整歌曲列表（彻底解决只返回 30 首与无 mid 曲目丢失问题）：
 * 1. 主通道：u.y.qq.com/cgi-bin/musicu.fcg（uniform_get_Dissinfo）携带完整 authst/uin/tmeLoginType/g_tk/Cookie，
 *    自动按 300 首/页翻页至全量（支持 3000 首超大歌单），保留全部本地云盘/无版权/无 mid 曲目供全网自动补播
 * 2. 补充通道：当主通道异常或带 Cookie 仍未拿到全量时，自动尝试 CgiGetDiss（移动端网关）与 fcg_ucc_getcdinfo_byids_cp 合并补齐
 */
export async function fetchQQPlaylistTracks(
  disstid: string,
  cookie?: string,
  sourceName = 'QQ 音乐',
): Promise<MusicTrack[]> {
  const headers: Record<string, string> = {
    ...QQ_BASE_HEADERS,
    Referer: `https://y.qq.com/n/ryqq_v2/playlist/${encodeURIComponent(disstid)}`,
  };
  let gtk = 5381;
  let uinStr = '0';
  let euin = '';
  if (cookie) {
    headers.Cookie = cookie;
    gtk = computeQQGtk(cookie);
    const parsed = parseQQCookie(cookie);
    uinStr = parsed.uin || '0';
    euin = parsed.euin || '';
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

  // 主通道：musicu.fcg uniform_get_Dissinfo 自动翻页全量拉取（每页 300 首，最多 10 页 = 3000 首）
  const numericId = Number(disstid);
  let totalExpected = 0;
  let ownerRecognized = false;

  if (Number.isFinite(numericId) && numericId > 0) {
    try {
      const pageSize = 300;
      let offset = 0;
      for (let page = 0; page < 10; page += 1) {
        const payload = {
          req_0: {
            module: 'music.srfDissInfo.aiDissInfo',
            method: 'uniform_get_Dissinfo',
            param: {
              disstid: numericId,
              userinfo: 1,
              tag: 1,
              orderlist: 1,
              song_begin: offset,
              song_num: pageSize,
              onlysonglist: page === 0 ? 0 : 1,
              enc_host_uin: euin,
              ctx: 1,
            },
          },
          comm: buildQQMusicuComm(cookie),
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
              hasmore?: number;
              dirinfo?: { owndir?: number; songnum?: number };
              songlist?: Array<Record<string, unknown>>;
            };
          };
        };
        const data = json?.req_0?.data;
        const pageList = data?.songlist || [];
        if (page === 0) {
          if (typeof data?.total_song_num === 'number' && data.total_song_num > 0) {
            totalExpected = data.total_song_num;
          } else if (typeof data?.dirinfo?.songnum === 'number' && data.dirinfo.songnum > 0) {
            totalExpected = data.dirinfo.songnum;
          }
          if (data?.dirinfo?.owndir === 1) {
            ownerRecognized = true;
          }
        }
        appendSongs(pageList);
        offset += pageList.length;
        if (pageList.length === 0) break;
        if (data?.hasmore === 0 && totalExpected > 0 && offset >= totalExpected) break;
        if (totalExpected > 0 && offset >= totalExpected) break;
        if (pageList.length < pageSize && data?.hasmore !== 1 && totalExpected === 0) break;
      }
    } catch {
      // 继续尝试补充通道
    }

    // 补充通道 A：带 Cookie 但主通道未触发 owndir=1（或返回为空）时，尝试移动端协议 CgiGetDiss（ct=11）补拉私有/本地曲目
    if ((cookie && !ownerRecognized) || collected.length === 0) {
      try {
        const commAndroid = {
          ...buildQQMusicuComm(cookie),
          ct: 11,
          cv: 12080008,
          platform: 'android',
        };
        const resp = await httpRequest({
          url: 'https://u.y.qq.com/cgi-bin/musicu.fcg',
          method: 'POST',
          headers: {
            ...headers,
            'Content-Type': 'application/json; charset=utf-8',
          },
          body: JSON.stringify({
            req_0: {
              module: 'srf_diss_info.DissInfoServer',
              method: 'CgiGetDiss',
              param: {
                disstid: numericId,
                song_begin: 0,
                song_num: 1000,
                onlysonglist: 0,
                orderlist: 1,
                tag: 1,
                userinfo: 1,
                enc_host_uin: euin,
              },
            },
            comm: commAndroid,
          }),
          timeout: 10000,
        });
        const json = JSON.parse(resp.body) as {
          req_0?: { data?: { songlist?: Array<Record<string, unknown>> } };
        };
        appendSongs(json?.req_0?.data?.songlist || []);
      } catch {
        // 继续尝试老接口兜底
      }
    }
  }

  // 补充通道 B：fcg_ucc_getcdinfo_byids_cp.fcg（全量无截断，带完整 Cookie / g_tk / loginUin / Referer）
  if (collected.length === 0 || (cookie && !ownerRecognized)) {
    try {
      const loginUinParam = /^\d+$/.test(uinStr) ? uinStr : '0';
      const resp = await httpRequest({
        url: `https://c.y.qq.com/qzone/fcg-bin/fcg_ucc_getcdinfo_byids_cp.fcg?type=1&json=1&utf8=1&onlysong=0&new_format=1&g_tk=${gtk}&loginUin=${encodeURIComponent(loginUinParam)}&disstid=${encodeURIComponent(disstid)}&format=json&inCharset=utf8&outCharset=utf-8`,
        headers,
        timeout: 10000,
      });
      const json = JSON.parse(resp.body) as {
        cdlist?: Array<{ songlist?: Array<Record<string, unknown>> }>;
      };
      appendSongs(json?.cdlist?.[0]?.songlist || []);
    } catch {
      // ignore
    }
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
