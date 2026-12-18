import { httpRequest } from '@/services/httpBridge';
import type { MusicTrack } from '@/types/music';

/** 平台代码中文显示名称 */
export const PLATFORM_LABELS: Record<string, string> = {
  wy: '网易云 (WY)',
  tx: 'QQ 音乐 (TX)',
  kw: '酷我 (KW)',
  kg: '酷狗 (KG)',
  mg: '咪咕 (MG)',
  qs: '汽水 (QS)',
  bili: 'Bilibili',
  bilibili: 'Bilibili 音频',
  subsonic: 'Navidrome',
  local: '本地音乐',
};

function formatInterval(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`;
}

/**
 * 网易云公开目录元数据检索（为 LX / 青听 wy 线路提供真实 songmid / id / 封面）
 */
async function searchWyCatalog(keyword: string, sourceId: string, sourceName: string): Promise<MusicTrack[]> {
  try {
    const resp = await httpRequest({
      url: 'https://music.163.com/api/cloudsearch/pc',
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        Referer: 'https://music.163.com/',
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
      },
      body: `s=${encodeURIComponent(keyword)}&type=1&limit=18&offset=0&total=true`,
      timeout: 6500,
    });
    const json = JSON.parse(resp.body) as {
      result?: { songs?: Array<Record<string, unknown>> };
    };
    const songs = json?.result?.songs || [];
    return songs.map((song) => {
      const id = String(song.id);
      const artists = Array.isArray(song.ar)
        ? (song.ar as Array<{ name?: string }>).map((a) => a.name).filter(Boolean).join(' / ')
        : '未知艺人';
      const albumObj = (song.al as { id?: number; name?: string; picUrl?: string } | undefined) || {};
      const durationSec = Math.round(Number(song.dt || 0) / 1000);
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
          qualitys: [
            { type: '128k', size: '' },
            { type: '320k', size: '' },
            { type: 'flac', size: '' },
            { type: 'flac24bit', size: '' },
          ],
        },
      };

      return {
        id: `${sourceId}:wy:${id}`,
        rawId: id,
        sourceId,
        platform: 'wy',
        sourceName: `${sourceName} · 网易云`,
        title: String(song.name || '未知曲目'),
        artist: artists,
        album: albumObj.name || '',
        durationSec,
        artworkUrl,
        extra: { lxPlatform: 'wy', lxMusicInfo },
      };
    });
  } catch {
    return [];
  }
}

/**
 * QQ 音乐公开目录元数据检索（改用实测稳定的 client_search_cp，返回真实 songmid / media_mid / 封面）
 */
async function searchTxCatalog(keyword: string, sourceId: string, sourceName: string): Promise<MusicTrack[]> {
  try {
    const resp = await httpRequest({
      url: `https://c.y.qq.com/soso/fcgi-bin/client_search_cp?p=1&n=20&w=${encodeURIComponent(keyword)}&format=json&cr=1&g_tk=5381`,
      method: 'GET',
      headers: {
        Referer: 'https://y.qq.com/',
        Origin: 'https://y.qq.com',
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
      },
      timeout: 7500,
    });
    const json = JSON.parse(resp.body) as {
      data?: { song?: { list?: Array<Record<string, unknown>> } };
    };
    const songs = json?.data?.song?.list || [];
    return songs
      .filter((s) => Boolean(s.songmid || s.mid))
      .map((song) => {
        const mid = String(song.songmid || song.mid);
        const songId = String(song.songid || song.id || '');
        const singers = Array.isArray(song.singer)
          ? (song.singer as Array<{ name?: string }>).map((a) => a.name).filter(Boolean).join(' / ')
          : '未知艺人';
        const albumMid = String(song.albummid || '');
        const albumName = String(song.albumname || '');
        const strMediaMid = String(song.media_mid || song.strMediaMid || mid);
        const durationSec = Number(song.interval || 0);
        const artworkUrl = albumMid
          ? `https://y.gtimg.cn/music/photo_new/T002R500x500M000${albumMid}.jpg`
          : undefined;
        const title = String(song.songname || song.name || song.title || '未知曲目');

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
          id: `${sourceId}:tx:${mid}`,
          rawId: mid,
          sourceId,
          platform: 'tx',
          sourceName: `${sourceName} · QQ音乐`,
          title,
          artist: singers,
          album: albumName,
          durationSec,
          artworkUrl,
          extra: { lxPlatform: 'tx', lxMusicInfo },
        };
      });
  } catch {
    return [];
  }
}

/**
 * 酷我音乐公开目录元数据检索（为 LX / 青听 kw 线路提供真实 songmid / rid）
 */
async function searchKwCatalog(keyword: string, sourceId: string, sourceName: string): Promise<MusicTrack[]> {
  try {
    const resp = await httpRequest({
      url: `https://search.kuwo.cn/r.s?client=kt&all=${encodeURIComponent(keyword)}&pn=0&rn=16&uid=794762570&ver=kwplayer_ar_9.2.2.1&vipver=1&show_copyright_off=1&newver=1&ft=music&cluster=0&strategy=2012&encoding=utf8&rformat=json&vermerge=1&mobi=1&issubtitle=1`,
      headers: {
        Referer: 'https://www.kuwo.cn/',
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
      },
      timeout: 6500,
    });
    const json = JSON.parse(resp.body) as { abslist?: Array<Record<string, unknown>> };
    const list = json?.abslist || [];
    return list
      .filter((item) => Boolean(item.MUSICRID))
      .map((item) => {
        const rid = String(item.MUSICRID).replace(/^MUSIC_/i, '');
        const durationSec = Number(item.DURATION || 0);
        const rawPic = String(item.web_albumpic_short || item.hts_MVPIC || '');
        const artworkUrl = rawPic
          ? rawPic.startsWith('http')
            ? rawPic.replace(/^http:\/\//i, 'https://')
            : `https://img4.kuwo.cn/star/albumcover/${rawPic.replace(/^120\//, '500/')}`
          : undefined;
        const name = String(item.SONGNAME || item.NAME || '未知曲目').replace(/&nbsp;/g, ' ');
        const singer = String(item.ARTIST || '未知艺人').replace(/&/g, ' / ');
        const album = String(item.ALBUM || '');

        const lxMusicInfo = {
          id: `kw_${rid}`,
          songmid: rid,
          name,
          singer,
          albumName: album,
          interval: formatInterval(durationSec),
          source: 'kw',
          img: artworkUrl,
          meta: {
            songId: rid,
            albumName: album,
            picUrl: artworkUrl,
          },
        };

        return {
          id: `${sourceId}:kw:${rid}`,
          rawId: rid,
          sourceId,
          platform: 'kw',
          sourceName: `${sourceName} · 酷我`,
          title: name,
          artist: singer,
          album,
          durationSec,
          artworkUrl,
          extra: { lxPlatform: 'kw', lxMusicInfo },
        };
      });
  } catch {
    return [];
  }
}

/**
 * 酷狗音乐公开目录元数据检索（改用实测稳定的 mobilecdn v3 接口，返回真实 hash / sqhash / 封面）
 */
async function searchKgCatalog(keyword: string, sourceId: string, sourceName: string): Promise<MusicTrack[]> {
  try {
    const resp = await httpRequest({
      url: `http://mobilecdn.kugou.com/api/v3/search/song?format=json&keyword=${encodeURIComponent(keyword)}&page=1&pagesize=20&showtype=1`,
      headers: {
        Referer: 'https://www.kugou.com/',
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
      },
      timeout: 7500,
    });
    const json = JSON.parse(resp.body) as {
      data?: { info?: Array<Record<string, unknown>> };
    };
    const list = json?.data?.info || [];
    return list
      .filter((item) => Boolean(item.hash))
      .map((item) => {
        const hash = String(item.hash);
        const sqHash = String(item.sqhash || '');
        const hqHash = String(item['320hash'] || '');
        const audioId = String(item.album_audio_id || item.audio_id || hash);
        const durationSec = Number(item.duration || 0);
        const name = String(item.songname || item.songname_original || '未知曲目').replace(/<\/?em>/g, '');
        const singer = String(item.singername || '未知艺人').replace(/<\/?em>/g, '');
        const album = String(item.album_name || '');
        const transParam = (item.trans_param as { union_cover?: string } | undefined) || {};
        const rawImg = String(transParam.union_cover || item.img || '');
        const artworkUrl = rawImg
          ? rawImg.replace('{size}', '400').replace(/^http:\/\//i, 'https://')
          : undefined;

        const lxMusicInfo = {
          id: `kg_${audioId}`,
          songmid: audioId,
          hash,
          name,
          singer,
          albumName: album,
          albumId: String(item.album_id || ''),
          interval: formatInterval(durationSec),
          source: 'kg',
          img: artworkUrl,
          _types: {
            '128k': { hash },
            '320k': { hash: hqHash || hash },
            flac: { hash: sqHash || hqHash || hash },
          },
          meta: {
            songId: audioId,
            hash,
            albumName: album,
            picUrl: artworkUrl,
          },
        };

        return {
          id: `${sourceId}:kg:${hash}`,
          rawId: hash,
          sourceId,
          platform: 'kg',
          sourceName: `${sourceName} · 酷狗`,
          title: name,
          artist: singer,
          album,
          durationSec,
          artworkUrl,
          extra: { lxPlatform: 'kg', lxMusicInfo },
        };
      });
  } catch {
    return [];
  }
}

/**
 * 咪咕音乐公开目录元数据检索（为 LX / 青听 mg 线路提供真实 copyrightId）
 */
async function searchMgCatalog(keyword: string, sourceId: string, sourceName: string): Promise<MusicTrack[]> {
  try {
    const resp = await httpRequest({
      url: `https://pd.musicapp.migu.cn/MIGUM3.0/v1.0/content/search_all.do?text=${encodeURIComponent(keyword)}&pageNo=1&pageSize=15&searchSwitch=%7B%22song%22%3A1%7D`,
      headers: {
        Referer: 'https://music.migu.cn/',
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
      },
      timeout: 6500,
    });
    const json = JSON.parse(resp.body) as {
      songResultData?: { result?: Array<Record<string, unknown>> };
    };
    const list = json?.songResultData?.result || [];
    return list
      .filter((item) => Boolean(item.copyrightId || item.id))
      .map((item) => {
        const copyrightId = String(item.copyrightId || item.id);
        const songId = String(item.id || copyrightId);
        const singers = Array.isArray(item.singers)
          ? (item.singers as Array<{ name?: string }>).map((s) => s.name).filter(Boolean).join(' / ')
          : '未知艺人';
        const albums = Array.isArray(item.albums) ? (item.albums as Array<{ name?: string }>) : [];
        const album = albums[0]?.name || '';
        const imgs = Array.isArray(item.imgItems) ? (item.imgItems as Array<{ img?: string }>) : [];
        const artworkUrl = imgs[0]?.img?.replace(/^http:\/\//i, 'https://');
        const name = String(item.name || '未知曲目');

        const lxMusicInfo = {
          id: `mg_${songId}`,
          songmid: songId,
          copyrightId,
          name,
          singer: singers,
          albumName: album,
          interval: '00:00',
          source: 'mg',
          img: artworkUrl,
          meta: {
            songId,
            copyrightId,
            albumName: album,
            picUrl: artworkUrl,
          },
        };

        return {
          id: `${sourceId}:mg:${copyrightId}`,
          rawId: copyrightId,
          sourceId,
          platform: 'mg',
          sourceName: `${sourceName} · 咪咕`,
          title: name,
          artist: singers,
          album,
          durationSec: 0,
          artworkUrl,
          extra: { lxPlatform: 'mg', lxMusicInfo },
        };
      });
  } catch {
    return [];
  }
}

/** 按平台代码调度公开曲库目录搜索（让导入的 LX / 青听音源真正搜得出、点得播！） */
export async function searchCatalogByPlatform(
  platform: string,
  keyword: string,
  sourceId: string,
  sourceName: string,
): Promise<MusicTrack[]> {
  switch (platform.toLowerCase()) {
    case 'wy':
      return searchWyCatalog(keyword, sourceId, sourceName);
    case 'tx':
      return searchTxCatalog(keyword, sourceId, sourceName);
    case 'kw':
      return searchKwCatalog(keyword, sourceId, sourceName);
    case 'kg':
      return searchKgCatalog(keyword, sourceId, sourceName);
    case 'mg':
      return searchMgCatalog(keyword, sourceId, sourceName);
    case 'qs':
      return (await searchWyCatalog(keyword, sourceId, `${sourceName} · 汽水`)).map((t) => ({
        ...t,
        id: `${sourceId}:qs:${t.rawId}`,
        platform: 'qs',
        sourceName: `${sourceName} · 汽水`,
      }));
    default:
      return [];
  }
}

/** 抓取网易云/QQ/酷我平台公开歌词（优先给对应平台曲目配齐逐行与双语翻译歌词） */
export async function fetchPlatformPublicLyric(
  track: MusicTrack,
): Promise<{ rawLrc: string; translatedLrc?: string; source: string } | null> {
  try {
    if (track.platform === 'wy') {
      const resp = await httpRequest({
        url: `https://music.163.com/api/song/lyric?id=${encodeURIComponent(track.rawId)}&lv=1&tv=1&yv=1`,
        headers: { Referer: 'https://music.163.com/' },
        timeout: 8000,
      });
      const json = JSON.parse(resp.body) as {
        lrc?: { lyric?: string };
        tlyric?: { lyric?: string };
      };
      if (json?.lrc?.lyric) {
        return {
          rawLrc: json.lrc.lyric,
          translatedLrc: json.tlyric?.lyric || undefined,
          source: '网易云歌词',
        };
      }
    } else if (track.platform === 'tx') {
      const resp = await httpRequest({
        url: `https://c.y.qq.com/lyric/fcgi-bin/fcg_query_lyric_new.fcg?songmid=${encodeURIComponent(track.rawId)}&format=json&nobase64=1`,
        headers: { Referer: 'https://y.qq.com/' },
        timeout: 8000,
      });
      const json = JSON.parse(resp.body) as { lyric?: string; trans?: string };
      if (json?.lyric) {
        return {
          rawLrc: json.lyric,
          translatedLrc: json.trans || undefined,
          source: 'QQ 音乐歌词',
        };
      }
    } else if (track.platform === 'kw') {
      const resp = await httpRequest({
        url: `https://m.kuwo.cn/newh5/singles/songinfoandlrc?musicId=${encodeURIComponent(track.rawId)}`,
        headers: { Referer: 'https://m.kuwo.cn/' },
        timeout: 8000,
      });
      const json = JSON.parse(resp.body) as {
        data?: { lrclist?: Array<{ lineLyric?: string; time?: string }> };
      };
      const rows = json?.data?.lrclist;
      if (Array.isArray(rows) && rows.length > 0) {
        const rawLrc = rows
          .map((r) => {
            const sec = Number(r.time || 0);
            const m = Math.floor(sec / 60);
            const s = (sec % 60).toFixed(2).padStart(5, '0');
            return `[${String(m).padStart(2, '0')}:${s}]${r.lineLyric || ''}`;
          })
          .join('\n');
        return { rawLrc, source: '酷我歌词' };
      }
    }
  } catch {
    // 交给 LRCLIB 兜底
  }
  return null;
}
