import CryptoJS from 'crypto-js';
import { httpRequest } from '@/services/httpBridge';
import type { MusicTrack, SubsonicConfig } from '@/types/music';

/** 全球公开电台检索（Radio Browser API，直链开箱即播） */
export async function searchRadioStations(query: string, limit = 16): Promise<MusicTrack[]> {
  const endpoint = query.trim()
    ? `https://de1.api.radio-browser.info/json/stations/byname/${encodeURIComponent(query.trim())}?limit=${limit}&hidebroken=true&order=clickcount&reverse=true`
    : `https://de1.api.radio-browser.info/json/stations/topclick/${limit}?hidebroken=true`;

  try {
    const resp = await httpRequest({
      url: endpoint,
      headers: { 'User-Agent': 'LinseMusic/2.0' },
      timeout: 10000,
    });
    const list = JSON.parse(resp.body) as Array<Record<string, unknown>>;
    if (!Array.isArray(list)) return [];
    return list
      .filter((st) => typeof st.url_resolved === 'string' && /^https?:\/\//i.test(String(st.url_resolved)))
      .map((st) => {
        const uuid = String(st.stationuuid || st.name);
        const bitrate = Number(st.bitrate || 0);
        return {
          id: `radiobrowser:${uuid}`,
          rawId: uuid,
          sourceId: 'radiobrowser',
          platform: 'radiobrowser',
          sourceName: '全球电台',
          title: String(st.name || 'Live Radio').trim(),
          artist: [st.country, st.tags ? String(st.tags).split(',').slice(0, 2).join(' · ') : '']
            .filter(Boolean)
            .join(' · ') || 'Online Radio',
          album: bitrate > 0 ? `LIVE · ${bitrate} kbps` : 'LIVE STREAM',
          durationSec: 0,
          artworkUrl: typeof st.favicon === 'string' && st.favicon.startsWith('http') ? st.favicon : undefined,
          isLive: true,
          directUrl: String(st.url_resolved),
        };
      });
  } catch {
    return [];
  }
}

/** Apple iTunes 公开检索（高分辨率封面 + 试听流，极快稳定） */
export async function searchItunesTracks(query: string, limit = 18): Promise<MusicTrack[]> {
  if (!query.trim()) return [];
  try {
    const resp = await httpRequest({
      url: `https://itunes.apple.com/search?term=${encodeURIComponent(query.trim())}&media=music&entity=song&limit=${limit}&country=CN`,
      timeout: 10000,
    });
    const json = JSON.parse(resp.body) as { results?: Array<Record<string, unknown>> };
    const rows = json?.results || [];
    return rows
      .filter((r) => Boolean(r.trackId) && Boolean(r.previewUrl))
      .map((r) => {
        const id = String(r.trackId);
        const rawArt = String(r.artworkUrl100 || '');
        const hiResArt = rawArt ? rawArt.replace(/100x100bb/i, '600x600bb') : undefined;
        return {
          id: `itunes:${id}`,
          rawId: id,
          sourceId: 'itunes',
          platform: 'itunes',
          sourceName: 'iTunes 曲库试听',
          title: String(r.trackName || '未知曲目'),
          artist: String(r.artistName || '未知艺人'),
          album: String(r.collectionName || ''),
          durationSec: Math.round(Number(r.trackTimeMillis || 30000) / 1000),
          artworkUrl: hiResArt,
          directUrl: String(r.previewUrl),
        };
      });
  } catch {
    return [];
  }
}

/** 构建 Navidrome / OpenSubsonic 认证参数（MD5 salt + token） */
function buildSubsonicAuth(cfg: SubsonicConfig): string {
  const salt = Math.random().toString(36).slice(2, 10);
  const token = CryptoJS.MD5(cfg.password + salt).toString(CryptoJS.enc.Hex);
  return `u=${encodeURIComponent(cfg.username)}&t=${token}&s=${salt}&v=1.16.1&c=LinseMusic&f=json`;
}

export async function searchSubsonicTracks(
  cfg: SubsonicConfig,
  query: string,
): Promise<MusicTrack[]> {
  if (!cfg.enabled || !cfg.serverUrl.trim() || !cfg.username.trim()) return [];
  const base = cfg.serverUrl.replace(/\/$/, '');
  const auth = buildSubsonicAuth(cfg);
  try {
    const resp = await httpRequest({
      url: `${base}/rest/search3.view?${auth}&query=${encodeURIComponent(query)}&songCount=25`,
      timeout: 10000,
    });
    const json = JSON.parse(resp.body) as {
      'subsonic-response'?: { searchResult3?: { song?: Array<Record<string, unknown>> } };
    };
    const songs = json?.['subsonic-response']?.searchResult3?.song || [];
    return songs.map((s) => {
      const id = String(s.id);
      const coverId = s.coverArt ? String(s.coverArt) : '';
      return {
        id: `subsonic:${id}`,
        rawId: id,
        sourceId: 'subsonic',
        platform: 'subsonic',
        sourceName: 'Navidrome 私有曲库',
        title: String(s.title || '未知曲目'),
        artist: String(s.artist || '未知艺人'),
        album: String(s.album || ''),
        durationSec: Number(s.duration || 0),
        artworkUrl: coverId ? `${base}/rest/getCoverArt.view?${auth}&id=${encodeURIComponent(coverId)}&size=600` : undefined,
        directUrl: `${base}/rest/stream.view?${auth}&id=${encodeURIComponent(id)}`,
      };
    });
  } catch {
    return [];
  }
}

export async function testSubsonicConnection(cfg: SubsonicConfig): Promise<boolean> {
  if (!cfg.serverUrl.trim() || !cfg.username.trim()) return false;
  const base = cfg.serverUrl.replace(/\/$/, '');
  const auth = buildSubsonicAuth(cfg);
  const resp = await httpRequest({
    url: `${base}/rest/ping.view?${auth}`,
    timeout: 8000,
  });
  const json = JSON.parse(resp.body) as { 'subsonic-response'?: { status?: string } };
  return json?.['subsonic-response']?.status === 'ok';
}
