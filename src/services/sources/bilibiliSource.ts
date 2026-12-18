import CryptoJS from 'crypto-js';
import { httpRequest } from '@/services/httpBridge';
import type { MusicTrack, QualityLevel, StreamResolution } from '@/types/music';

const BILI_HEADERS: Record<string, string> = {
  Referer: 'https://www.bilibili.com/',
  Origin: 'https://www.bilibili.com',
  'User-Agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
};

const MIXIN_KEY_ENC_TAB = [
  46, 47, 18, 2, 53, 8, 23, 32, 15, 50, 10, 31, 58, 3, 45, 35, 27, 43, 5, 49, 33, 9, 42, 19, 29,
  28, 14, 39, 12, 38, 41, 13, 37, 48, 7, 16, 24, 55, 40, 61, 26, 17, 0, 1, 60, 51, 30, 4, 22, 25,
  54, 21, 56, 59, 6, 63, 57, 62, 11, 36, 20, 34, 44, 52,
];

let cachedWbi: { mixinKey: string; fetchedAt: number } | null = null;
let cachedBuvidCookie = '';
const cidCache = new Map<string, number>();

/** 应用启动后后台预热 Bilibili 鉴权参数，点歌时立省 2 次网络往返 */
export function prefetchBiliRuntime(): void {
  void ensureBuvidCookie().then(() => getWbiMixinKey()).catch(() => {});
}

function stripHtmlTags(raw: string): string {
  return raw
    .replace(/<[^>]+>/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .trim();
}

function parseBiliDuration(raw: unknown): number {
  if (typeof raw === 'number') return raw;
  const s = String(raw || '').trim();
  if (!s) return 0;
  const parts = s.split(':').map((p) => Number(p));
  if (parts.some((n) => !Number.isFinite(n))) return 0;
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  return parts[0] || 0;
}

function normalizeBiliPic(pic?: string): string | undefined {
  if (!pic) return undefined;
  const trimmed = pic.trim();
  if (!trimmed) return undefined;
  if (trimmed.startsWith('//')) return `https:${trimmed}`;
  return trimmed.replace(/^http:\/\//i, 'https://');
}

async function ensureBuvidCookie(): Promise<string> {
  if (cachedBuvidCookie) return cachedBuvidCookie;
  try {
    const res = await httpRequest({
      url: 'https://api.bilibili.com/x/frontend/finger/spi',
      headers: BILI_HEADERS,
      timeout: 4500,
    });
    const json = JSON.parse(res.body) as { data?: { b_3?: string; b_4?: string } };
    if (json?.data?.b_3) {
      cachedBuvidCookie = `buvid3=${json.data.b_3}; buvid4=${json.data.b_4 || ''}`;
      return cachedBuvidCookie;
    }
  } catch {
    // ignore
  }
  const fallbackId = `${crypto.randomUUID().toUpperCase()}infoc`;
  cachedBuvidCookie = `buvid3=${fallbackId}`;
  return cachedBuvidCookie;
}

async function getWbiMixinKey(): Promise<string | null> {
  if (cachedWbi && Date.now() - cachedWbi.fetchedAt < 1000 * 60 * 30) {
    return cachedWbi.mixinKey;
  }
  try {
    const cookie = await ensureBuvidCookie();
    const res = await httpRequest({
      url: 'https://api.bilibili.com/x/web-interface/nav',
      headers: { ...BILI_HEADERS, Cookie: cookie },
      timeout: 4500,
    });
    const json = JSON.parse(res.body) as {
      data?: { wbi_img?: { img_url?: string; sub_url?: string } };
    };
    const imgUrl = json?.data?.wbi_img?.img_url || '';
    const subUrl = json?.data?.wbi_img?.sub_url || '';
    const imgKey = imgUrl.slice(imgUrl.lastIndexOf('/') + 1, imgUrl.lastIndexOf('.'));
    const subKey = subUrl.slice(subUrl.lastIndexOf('/') + 1, subUrl.lastIndexOf('.'));
    const orig = imgKey + subKey;
    if (orig.length < 32) return null;
    const mixinKey = MIXIN_KEY_ENC_TAB.map((i) => orig[i] || '')
      .join('')
      .slice(0, 32);
    cachedWbi = { mixinKey, fetchedAt: Date.now() };
    return mixinKey;
  } catch {
    return null;
  }
}

function signWbiParams(params: Record<string, string | number>, mixinKey: string): string {
  const wts = Math.floor(Date.now() / 1000);
  const full: Record<string, string> = {};
  for (const [k, v] of Object.entries({ ...params, wts })) {
    full[k] = String(v).replace(/[!'()*]/g, '');
  }
  const sorted = Object.keys(full)
    .sort()
    .map((k) => `${encodeURIComponent(k)}=${encodeURIComponent(full[k])}`)
    .join('&');
  const wRid = CryptoJS.MD5(sorted + mixinKey).toString(CryptoJS.enc.Hex);
  return `${sorted}&w_rid=${wRid}`;
}

/** 搜索 Bilibili 音乐区 / 全站视频音频 */
export async function searchBilibiliTracks(keyword: string, page = 1): Promise<MusicTrack[]> {
  const cookie = await ensureBuvidCookie();
  const url = `https://api.bilibili.com/x/web-interface/search/type?search_type=video&keyword=${encodeURIComponent(keyword)}&page=${page}&page_size=14&order=totalrank`;
  const resp = await httpRequest({
    url,
    headers: { ...BILI_HEADERS, Cookie: cookie },
    timeout: 5500,
  });
  const json = JSON.parse(resp.body) as {
    code?: number;
    data?: { result?: Array<Record<string, unknown>> };
  };
  const items = json?.data?.result || [];
  return items
    .filter((item) => Boolean(item.bvid))
    .map((item) => {
      const bvid = String(item.bvid);
      const aid = item.aid ? String(item.aid) : undefined;
      return {
        id: `bilibili:${bvid}`,
        rawId: bvid,
        sourceId: 'bilibili',
        platform: 'bilibili',
        sourceName: 'Bilibili 音频',
        title: stripHtmlTags(String(item.title || '未知标题')),
        artist: String(item.author || 'UP 主'),
        album: String(item.typename || 'Bilibili 音乐'),
        durationSec: parseBiliDuration(item.duration),
        artworkUrl: normalizeBiliPic(String(item.pic || '')),
        extra: { bvid, aid },
      };
    });
}

/** 获取 Bilibili 音乐区实时热榜（rid=3），开箱即播 */
export async function fetchBilibiliMusicChart(): Promise<MusicTrack[]> {
  const cookie = await ensureBuvidCookie();
  try {
    const resp = await httpRequest({
      url: 'https://api.bilibili.com/x/web-interface/ranking/v2?rid=3&type=all',
      headers: { ...BILI_HEADERS, Cookie: cookie },
    });
    const json = JSON.parse(resp.body) as {
      data?: { list?: Array<Record<string, unknown>> };
    };
    const list = json?.data?.list || [];
    if (list.length > 0) {
      return list.slice(0, 24).map((item) => {
        const bvid = String(item.bvid);
        const owner = (item.owner as { name?: string } | undefined) || {};
        return {
          id: `bilibili:${bvid}`,
          rawId: bvid,
          sourceId: 'bilibili',
          platform: 'bilibili',
          sourceName: 'Bilibili 音乐榜',
          title: stripHtmlTags(String(item.title || '')),
          artist: owner.name || 'UP 主',
          album: String(item.tname || 'Bilibili 音乐'),
          durationSec: Number(item.duration || 0),
          artworkUrl: normalizeBiliPic(String(item.pic || '')),
          extra: { bvid, cid: item.cid ? Number(item.cid) : undefined },
        };
      });
    }
  } catch {
    // 兜底用关键词搜索
  }
  return searchBilibiliTracks('纯音乐 钢琴 轻音乐', 1);
}

/** 解析 Bilibili 视频的最高品质 DASH 音频流（返回带 Referer 头的真实可播流） */
export async function resolveBilibiliAudioUrl(
  track: MusicTrack,
  preferredQuality: QualityLevel,
): Promise<StreamResolution | null> {
  const bvid = String(track.extra?.bvid || track.rawId);
  if (!bvid) return null;
  const cookie = await ensureBuvidCookie();

  // 1. 并发获取 cid（带内存缓存）与 WBI 签名密钥，节省一次完整网络往返！
  let cid = Number(track.extra?.cid || cidCache.get(bvid) || 0);
  const fetchCidPromise = cid
    ? Promise.resolve(cid)
    : httpRequest({
        url: `https://api.bilibili.com/x/web-interface/view?bvid=${encodeURIComponent(bvid)}`,
        headers: { ...BILI_HEADERS, Cookie: cookie },
        timeout: 5000,
      })
        .then((viewResp) => {
          const viewJson = JSON.parse(viewResp.body) as {
            data?: { cid?: number; pages?: Array<{ cid?: number }> };
          };
          const resolvedCid = Number(viewJson?.data?.cid || viewJson?.data?.pages?.[0]?.cid || 0);
          if (resolvedCid) cidCache.set(bvid, resolvedCid);
          return resolvedCid;
        })
        .catch(() => 0);

  const [resolvedCid, mixinKey] = await Promise.all([fetchCidPromise, getWbiMixinKey()]);
  cid = resolvedCid;
  if (!cid) return null;

  // 2. 尝试 WBI 签名 DASH 接口，失败时回退普通接口
  const urlsToTry: string[] = [];
  if (mixinKey) {
    const query = signWbiParams(
      { bvid, cid, qn: 80, fnval: 16, fnver: 0, fourk: 1 },
      mixinKey,
    );
    urlsToTry.push(`https://api.bilibili.com/x/player/wbi/playurl?${query}`);
  }
  urlsToTry.push(
    `https://api.bilibili.com/x/player/playurl?bvid=${encodeURIComponent(bvid)}&cid=${cid}&qn=64&fnval=16`,
  );

  for (const apiUrl of urlsToTry) {
    try {
      const resp = await httpRequest({
        url: apiUrl,
        headers: { ...BILI_HEADERS, Cookie: cookie },
        timeout: 5500,
      });
      const json = JSON.parse(resp.body) as {
        code?: number;
        data?: {
          dash?: {
            audio?: Array<{
              id: number;
              baseUrl?: string;
              base_url?: string;
              backupUrl?: string[];
              bandwidth?: number;
              codecs?: string;
              mimeType?: string;
            }>;
          };
          durl?: Array<{ url?: string }>;
        };
      };

      const audios = json?.data?.dash?.audio || [];
      if (audios.length > 0) {
        // 按带宽降序，优先选兼容性最好的 mp4a (AAC)，并过滤易触发 403 的 mcdn 节点优先取 upos 备用镜像
        const sorted = [...audios].sort((a, b) => (b.bandwidth || 0) - (a.bandwidth || 0));
        const picked =
          preferredQuality === '128k'
            ? sorted[sorted.length - 1]
            : sorted.find((a) => (a.codecs || '').includes('mp4a')) || sorted[0];
        const allUrls = [
          ...(picked.backupUrl || []),
          picked.baseUrl,
          picked.base_url,
        ].filter((u): u is string => Boolean(u && /^https?:\/\//i.test(u)));
        const streamUrl =
          allUrls.find((u) => !u.includes('mcdn.bilivideo')) || allUrls[0];
        if (streamUrl) {
          return {
            url: streamUrl,
            headers: {
              Referer: 'https://www.bilibili.com/',
              Origin: 'https://www.bilibili.com',
              'User-Agent': BILI_HEADERS['User-Agent'],
            },
            quality: preferredQuality === '128k' ? '128k' : '320k',
            resolvedBy: 'Bilibili DASH 音频',
            mimeType: picked.mimeType || 'audio/mp4',
          };
        }
      }

      const durl = json?.data?.durl?.[0]?.url;
      if (durl) {
        return {
          url: durl,
          headers: {
            Referer: 'https://www.bilibili.com/',
            'User-Agent': BILI_HEADERS['User-Agent'],
          },
          quality: '128k',
          resolvedBy: 'Bilibili 音频直链',
        };
      }
    } catch {
      // 尝试下一个接口
    }
  }

  return null;
}
