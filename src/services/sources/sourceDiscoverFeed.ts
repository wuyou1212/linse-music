import { fetchNeteaseDiscoverTracks, fetchNeteasePlaylistTracks } from '@/services/accounts/neteaseAccount';
import {
  fetchQQDiscoverTracks,
  fetchQQMusicChartTracks,
  fetchQQPlaylistTracks,
} from '@/services/accounts/qqMusicAccount';
import {
  fetchQishuiChartTracks,
  fetchQishuiDiscoverTracks,
  fetchQishuiPlaylistTracks,
} from '@/services/accounts/qishuiAccount';
import { fetchBilibiliMusicChart } from '@/services/sources/bilibiliSource';
import { searchCatalogByPlatform } from '@/services/sources/lxCatalogSearch';
import { isMusicFreeLoaded, loadMusicFreePlugin, searchMusicFreePlugin } from '@/services/plugins/musicFreeRuntime';
import type {
  ConnectedAccount,
  DiscoverSourceOption,
  InstalledPlugin,
  MusicTrack,
} from '@/types/music';

/**
 * 动态生成「发现」页可选的音源频道列表：
 * 严格按用户已接入的个人账号（网易云/QQ音乐）、已导入的自定义音源（LX/青听/MusicFree）及内置开放音源排布
 */
export function buildDiscoverSourceOptions(params: {
  neteaseAccount: ConnectedAccount | null;
  qqAccount: ConnectedAccount | null;
  qishuiAccount?: ConnectedAccount | null;
  plugins: InstalledPlugin[];
  favoritesCount: number;
  localCount: number;
}): DiscoverSourceOption[] {
  const { neteaseAccount, qqAccount, qishuiAccount, plugins, favoritesCount, localCount } = params;
  const options: DiscoverSourceOption[] = [];
  const seen = new Set<string>();
  const pushOnce = (opt: DiscoverSourceOption) => {
    if (seen.has(opt.id)) return;
    seen.add(opt.id);
    options.push(opt);
  };

  // 1. 优先展示用户已接入的网易云、QQ 音乐、汽水音乐个人账号及全部云端歌单（解除原先 4 个歌单截断）
  if (neteaseAccount?.connected) {
    pushOnce({
      id: 'netease_personal',
      label: `网易云 · ${neteaseAccount.nickname}`,
      badge: '账号',
      platform: 'wy',
      accent: '#fb7185',
    });
    for (const pl of neteaseAccount.playlists.slice(0, 50)) {
      pushOnce({
        id: `wy_pl:${pl.id}`,
        label: `云 · ${pl.name}`,
        badge: pl.trackCount ? `${pl.trackCount}首` : '歌单',
        platform: 'wy',
        accent: '#f43f5e',
      });
    }
  }
  if (qqAccount?.connected) {
    pushOnce({
      id: 'qq_personal',
      label: `QQ · ${qqAccount.nickname}`,
      badge: '账号',
      platform: 'tx',
      accent: '#34d399',
    });
    for (const pl of qqAccount.playlists.slice(0, 50)) {
      pushOnce({
        id: `qq_pl:${pl.id}`,
        label: `QQ · ${pl.name}`,
        badge: pl.trackCount ? `${pl.trackCount}首` : '歌单',
        platform: 'tx',
        accent: '#10b981',
      });
    }
  }
  if (qishuiAccount?.connected) {
    pushOnce({
      id: 'qishui_personal',
      label: `汽水 · ${qishuiAccount.nickname}`,
      badge: '账号',
      platform: 'qs',
      accent: '#38bdf8',
    });
    for (const pl of qishuiAccount.playlists.slice(0, 50)) {
      pushOnce({
        id: `qs_pl:${pl.id}`,
        label: `汽水 · ${pl.name}`,
        badge: pl.trackCount ? `${pl.trackCount}首` : '歌单',
        platform: 'qs',
        accent: '#06b6d4',
      });
    }
  }

  // 2. 展示已启用的自定义 LX / 青听 / MusicFree 插件所覆盖的音源频道
  const enabledPlugins = [...plugins]
    .filter((p) => p.enabled && p.status === 'ready')
    .sort((a, b) => a.priority - b.priority);

  for (const p of enabledPlugins) {
    if (p.format === 'lx' || p.format === 'qingmusic') {
      const codes = p.platforms.map((c) => c.toLowerCase());
      if (codes.includes('wy')) {
        pushOnce({
          id: 'wy_chart',
          label: '网易云热歌',
          badge: p.name.slice(0, 6),
          platform: 'wy',
          accent: '#fb7185',
        });
      }
      if (codes.includes('tx')) {
        pushOnce({
          id: 'tx_chart',
          label: 'QQ 音乐巅峰',
          badge: p.name.slice(0, 6),
          platform: 'tx',
          accent: '#34d399',
        });
      }
      if (codes.includes('kw')) {
        pushOnce({
          id: 'kw_chart',
          label: '酷我热歌',
          badge: p.name.slice(0, 6),
          platform: 'kw',
          accent: '#fbbf24',
        });
      }
      if (codes.includes('kg')) {
        pushOnce({
          id: 'kg_chart',
          label: '酷狗飙升',
          badge: p.name.slice(0, 6),
          platform: 'kg',
          accent: '#38bdf8',
        });
      }
      if (codes.includes('mg')) {
        pushOnce({
          id: 'mg_chart',
          label: '咪咕热门',
          badge: p.name.slice(0, 6),
          platform: 'mg',
          accent: '#f472b6',
        });
      }
      if (codes.includes('qs')) {
        pushOnce({
          id: 'qs_chart',
          label: '汽水 · 抖音热歌',
          badge: p.name.slice(0, 6),
          platform: 'qs',
          accent: '#22d3ee',
        });
      }
    } else if (p.format === 'musicfree') {
      pushOnce({
        id: `mf:${p.id}`,
        label: p.name,
        badge: '插件',
        platform: p.id,
        accent: '#a78bfa',
      });
    }
  }

  // 3. 始终提供主流平台热榜与内置开放直连源，方便用户随时切源试听不同风格的 3D 唱片架
  pushOnce({
    id: 'wy_chart',
    label: '网易云热歌',
    badge: '热榜',
    platform: 'wy',
    accent: '#fb7185',
  });
  pushOnce({
    id: 'tx_chart',
    label: 'QQ 音乐巅峰',
    badge: '热榜',
    platform: 'tx',
    accent: '#34d399',
  });
  pushOnce({
    id: 'qs_chart',
    label: '汽水 · 抖音热歌',
    badge: '热榜',
    platform: 'qs',
    accent: '#22d3ee',
  });
  pushOnce({
    id: 'bilibili',
    label: 'Bilibili 音乐',
    badge: '直连',
    platform: 'bilibili',
    accent: '#22d3ee',
  });

  if (favoritesCount > 0) {
    pushOnce({
      id: 'favorites',
      label: `我的收藏 (${favoritesCount})`,
      badge: '本机',
      platform: 'local',
      accent: '#f43f5e',
    });
  }
  if (localCount > 0) {
    pushOnce({
      id: 'local',
      label: `本地无损 (${localCount})`,
      badge: '离线',
      platform: 'local',
      accent: '#2dd4bf',
    });
  }

  return options;
}

/**
 * 按用户在「发现」页选择的源，精准拉取该源对应的专辑唱片与音乐列表
 */
export async function fetchDiscoverTracksBySource(params: {
  sourceId: string;
  neteaseAccount: ConnectedAccount | null;
  qqAccount: ConnectedAccount | null;
  qishuiAccount?: ConnectedAccount | null;
  plugins: InstalledPlugin[];
  favorites: MusicTrack[];
  localTracks: MusicTrack[];
}): Promise<MusicTrack[]> {
  const { sourceId, neteaseAccount, qqAccount, qishuiAccount, plugins, favorites, localTracks } = params;

  if (sourceId === 'favorites') return favorites;
  if (sourceId === 'local') return localTracks;

  if (sourceId === 'netease_personal') {
    return fetchNeteaseDiscoverTracks(neteaseAccount);
  }
  if (sourceId.startsWith('wy_pl:')) {
    const pid = sourceId.slice(6);
    const pl = neteaseAccount?.playlists.find((p) => p.id === pid);
    return fetchNeteasePlaylistTracks(
      pid,
      neteaseAccount?.cookie,
      `网易云 · ${pl?.name || '云端歌单'}`,
    );
  }
  if (sourceId === 'qq_personal') {
    return fetchQQDiscoverTracks(qqAccount);
  }
  if (sourceId.startsWith('qq_pl:')) {
    const pid = sourceId.slice(6);
    const pl = qqAccount?.playlists.find((p) => p.id === pid);
    return fetchQQPlaylistTracks(
      pid,
      qqAccount?.cookie,
      `QQ 音乐 · ${pl?.name || '云端歌单'}`,
    );
  }
  if (sourceId === 'qishui_personal') {
    return fetchQishuiDiscoverTracks(qishuiAccount || null);
  }
  if (sourceId.startsWith('qs_pl:')) {
    const pid = sourceId.slice(6);
    const pl = qishuiAccount?.playlists.find((p) => p.id === pid);
    if (pl) {
      return fetchQishuiPlaylistTracks(pl, qishuiAccount?.cookie);
    }
    return fetchQishuiChartTracks('汽水音乐 · 抖音热歌');
  }
  if (sourceId === 'qs_chart') {
    return fetchQishuiChartTracks('汽水音乐 · 抖音热歌');
  }
  if (sourceId === 'wy_chart') {
    return fetchNeteasePlaylistTracks('3778678', neteaseAccount?.cookie, '网易云 · 热歌榜');
  }
  if (sourceId === 'tx_chart') {
    const qqList = await fetchQQMusicChartTracks(26, 'QQ 音乐 · 巅峰热歌');
    if (qqList.length > 0) return qqList;
    return searchCatalogByPlatform('tx', '热门华语', 'tx_chart', 'QQ 音乐');
  }
  if (sourceId === 'kw_chart') {
    return searchCatalogByPlatform('kw', '华语热歌 精选', 'kw_chart', '酷我');
  }
  if (sourceId === 'kg_chart') {
    return searchCatalogByPlatform('kg', '流行热歌', 'kg_chart', '酷狗');
  }
  if (sourceId === 'mg_chart') {
    return searchCatalogByPlatform('mg', '华语金曲', 'mg_chart', '咪咕');
  }
  if (sourceId === 'bilibili') {
    return fetchBilibiliMusicChart();
  }

  if (sourceId.startsWith('mf:')) {
    const pluginId = sourceId.slice(3);
    const plugin = plugins.find((p) => p.id === pluginId);
    if (plugin) {
      if (!isMusicFreeLoaded(plugin.id)) {
        try {
          loadMusicFreePlugin(plugin.id, plugin.rawCode, plugin.userVariables || {});
        } catch {
          return [];
        }
      }
      return searchMusicFreePlugin(plugin.id, plugin.name, '热门', 1);
    }
  }

  return fetchNeteasePlaylistTracks('3778678', neteaseAccount?.cookie, '网易云 · 热歌榜');
}
