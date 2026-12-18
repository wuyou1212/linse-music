import { resolveNeteaseDirectStream } from '@/services/accounts/neteaseAccount';
import { resolveQQDirectStream } from '@/services/accounts/qqMusicAccount';
import { resolveBilibiliAudioUrl, searchBilibiliTracks } from '@/services/sources/bilibiliSource';
import { searchSubsonicTracks } from '@/services/sources/openSources';
import { searchCatalogByPlatform } from '@/services/sources/lxCatalogSearch';
import { isLxPluginLoaded, loadLxPlugin, resolveLxMusicUrl } from '@/services/plugins/lxRuntime';
import {
  isMusicFreeLoaded,
  loadMusicFreePlugin,
  resolveMusicFreeUrl,
  searchMusicFreePlugin,
} from '@/services/plugins/musicFreeRuntime';
import type {
  ConnectedAccount,
  InstalledPlugin,
  MusicTrack,
  QualityLevel,
  StreamResolution,
  SubsonicConfig,
} from '@/types/music';

export interface UnifiedSearchResult {
  tracks: MusicTrack[];
  sourceCounts: Record<string, number>;
  activeSources: string[];
}

/** 收集当前启用的 LX / 青听平台映射（严格仅限用户已导入并启用的音源！） */
function collectImportedCatalogPlatforms(
  plugins: InstalledPlugin[],
): Array<{ platform: string; sourceId: string; sourceName: string }> {
  const enabledSorted = [...plugins]
    .filter((p) => p.enabled && p.status === 'ready')
    .sort((a, b) => a.priority - b.priority);

  const map = new Map<string, { platform: string; sourceId: string; sourceName: string }>();
  const supportedCatalogCodes = new Set(['wy', 'tx', 'kw', 'kg', 'mg', 'qs']);

  for (const p of enabledSorted) {
    if (p.format !== 'lx') continue;
    for (const code of p.platforms) {
      const lower = code.toLowerCase();
      if (supportedCatalogCodes.has(lower) && !map.has(lower)) {
        map.set(lower, { platform: lower, sourceId: p.id, sourceName: p.name });
      }
    }
  }

  for (const p of enabledSorted) {
    if (p.format !== 'qingmusic') continue;
    for (const code of p.platforms) {
      const lower = code.toLowerCase();
      if (supportedCatalogCodes.has(lower) && !map.has(lower)) {
        const lineName = p.qingLines?.find((l) => l.id.toLowerCase() === lower)?.name;
        map.set(lower, {
          platform: lower,
          sourceId: p.id,
          sourceName: lineName || p.name,
        });
      }
    }
  }

  return Array.from(map.values());
}

/** 确保 LX 插件在内存中已热加载 */
async function ensureLxLoaded(plugin: InstalledPlugin): Promise<boolean> {
  if (isLxPluginLoaded(plugin.id)) return true;
  try {
    await loadLxPlugin(plugin.id, plugin.rawCode, {
      name: plugin.name,
      description: plugin.description,
      version: plugin.version,
      author: plugin.author,
    });
    return true;
  } catch {
    return false;
  }
}

/** 确保 MusicFree 插件在内存中已热加载 */
function ensureMusicFreeLoaded(plugin: InstalledPlugin): boolean {
  if (isMusicFreeLoaded(plugin.id)) return true;
  try {
    loadMusicFreePlugin(plugin.id, plugin.rawCode, plugin.userVariables || {});
    return true;
  } catch {
    return false;
  }
}

/**
 * 纯导入音源聚合搜索（严格按用户要求：只从已导入的音源插件里搜，不混入电台/iTunes/未导入源）：
 * - 已导入并启用的 MusicFree 插件（如 元力KW / 元力QQ / 元力KG / 元力WY / 小芸音乐）
 * - 已导入并启用的 LX / 青听平台线路
 * - 本地已导入音频 & 用户手动开启的 Navidrome 私有曲库
 */
export async function searchAllSources(params: {
  keyword: string;
  filterPlatform?: string;
  plugins: InstalledPlugin[];
  subsonic: SubsonicConfig;
  localTracks: MusicTrack[];
  neteaseAccount?: ConnectedAccount | null;
  qqAccount?: ConnectedAccount | null;
}): Promise<UnifiedSearchResult> {
  const {
    keyword,
    filterPlatform = 'all',
    plugins,
    subsonic,
    localTracks,
  } = params;
  const q = keyword.trim();
  if (!q) {
    return { tracks: [], sourceCounts: {}, activeSources: [] };
  }

  const tasks: Array<Promise<{ key: string; tracks: MusicTrack[] }>> = [];
  const shouldRun = (key: string) => filterPlatform === 'all' || filterPlatform === key;

  // 1. 已导入的 MusicFree 插件并发搜索（各自独立分页标签，与 MusicFree 体验一致）
  const mfPlugins = plugins
    .filter((p) => p.enabled && p.status === 'ready' && p.format === 'musicfree')
    .sort((a, b) => a.priority - b.priority);

  for (const p of mfPlugins) {
    if (shouldRun(p.id) || shouldRun('musicfree')) {
      if (ensureMusicFreeLoaded(p)) {
        tasks.push(
          searchMusicFreePlugin(p.id, p.name, q, 1)
            .then((tracks) => ({ key: p.id, tracks }))
            .catch(() => ({ key: p.id, tracks: [] })),
        );
      }
    }
  }

  // 2. 已导入的 LX / 青听平台目录并发搜索（仅限已导入源声明支持的平台）
  const catalogTargets = collectImportedCatalogPlatforms(plugins);
  for (const target of catalogTargets) {
    if (shouldRun(target.platform) || shouldRun(target.sourceId)) {
      tasks.push(
        searchCatalogByPlatform(target.platform, q, target.sourceId, target.sourceName)
          .then((tracks) => ({ key: target.platform, tracks }))
          .catch(() => ({ key: target.platform, tracks: [] })),
      );
    }
  }

  // 3. 若用户导入的青听源启用了 bili 线路，支持搜索 Bilibili 线路
  const hasImportedBili = plugins.some(
    (p) =>
      p.enabled &&
      p.status === 'ready' &&
      p.platforms.some((c) => c.toLowerCase() === 'bilibili' || c.toLowerCase() === 'bili'),
  );
  if (hasImportedBili && shouldRun('bilibili')) {
    tasks.push(
      searchBilibiliTracks(q, 1)
        .then((tracks) => ({ key: 'bilibili', tracks }))
        .catch(() => ({ key: 'bilibili', tracks: [] })),
    );
  }

  // 4. 用户自建私有 Navidrome 与本地已导入音乐
  if (subsonic.enabled && shouldRun('subsonic')) {
    tasks.push(
      searchSubsonicTracks(subsonic, q)
        .then((tracks) => ({ key: 'subsonic', tracks }))
        .catch(() => ({ key: 'subsonic', tracks: [] })),
    );
  }
  if (localTracks.length > 0 && shouldRun('local')) {
    const lower = q.toLowerCase();
    const matched = localTracks.filter(
      (t) =>
        t.title.toLowerCase().includes(lower) ||
        t.artist.toLowerCase().includes(lower) ||
        t.album.toLowerCase().includes(lower),
    );
    tasks.push(Promise.resolve({ key: 'local', tracks: matched }));
  }

  const settled = await Promise.all(tasks);
  const sourceCounts: Record<string, number> = {};
  const activeSources: string[] = [];

  // 若选定了单一音源标签，保持该源原始排序；若查看全部聚合，按优先级交错展示
  const buckets: MusicTrack[][] = [];
  for (const item of settled) {
    if (item.tracks.length > 0) {
      sourceCounts[item.key] = (sourceCounts[item.key] || 0) + item.tracks.length;
      if (!activeSources.includes(item.key)) activeSources.push(item.key);
      buckets.push(item.tracks);
    }
  }

  const merged: MusicTrack[] = [];
  const seenIds = new Set<string>();
  if (buckets.length === 1) {
    for (const track of buckets[0]) {
      if (!seenIds.has(track.id)) {
        seenIds.add(track.id);
        merged.push(track);
      }
    }
  } else {
    const maxLen = Math.max(0, ...buckets.map((b) => b.length));
    for (let i = 0; i < maxLen; i += 1) {
      for (const bucket of buckets) {
        const track = bucket[i];
        if (track && !seenIds.has(track.id)) {
          seenIds.add(track.id);
          merged.push(track);
        }
      }
    }
  }

  return { tracks: merged, sourceCounts, activeSources };
}

/** 开放音频兜底（按目标曲目时长智能择优 Bilibili 完整音轨，杜绝匹配到短剪辑导致后半段跳歌！） */
export async function resolveOpenFallbackStream(
  track: MusicTrack,
  preferredQuality: QualityLevel,
  reasonPrefix = '自动换源',
): Promise<StreamResolution | null> {
  const fallbackQuery = `${track.title} ${track.artist}`
    .replace(/未知艺人|未知曲目|本地音乐|本地音频/g, '')
    .trim();
  if (!fallbackQuery) return null;

  if (track.platform !== 'bilibili') {
    try {
      const biliList = await searchBilibiliTracks(fallbackQuery, 1);
      const targetDur = track.durationSec || 0;
      const ranked = [...biliList].sort((a, b) => {
        const scoreDur = (d: number) => {
          if (!d) return 9999;
          if (d < 50) return 5000; // 排除几十秒短视频剪辑
          if (targetDur > 40) return Math.abs(d - targetDur);
          // 无目标时长时优先 2~6 分钟正常单曲长度
          return d >= 110 && d <= 390 ? 0 : Math.abs(d - 220);
        };
        return scoreDur(a.durationSec) - scoreDur(b.durationSec);
      });

      for (const candidate of ranked.slice(0, 4)) {
        const biliRes = await resolveBilibiliAudioUrl(candidate, preferredQuality);
        if (biliRes) {
          return {
            ...biliRes,
            resolvedBy: `${reasonPrefix} · Bilibili 完整音频`,
          };
        }
      }
    } catch {
      // ignore
    }
  }

  return null;
}

export interface TrackSourceCandidate {
  id: string;
  label: string;
  badge: string;
  track: MusicTrack;
  pluginId?: string;
}

/** 为正在播放的当前歌曲跨全源检索可切换的候选歌源（供收藏键左侧「切歌源」弹窗一键热切！） */
export async function searchAlternativeSourcesForTrack(params: {
  track: MusicTrack;
  plugins: InstalledPlugin[];
  neteaseAccount?: ConnectedAccount | null;
  qqAccount?: ConnectedAccount | null;
}): Promise<TrackSourceCandidate[]> {
  const { track, plugins, neteaseAccount, qqAccount } = params;
  const query = `${track.title} ${track.artist}`
    .replace(/未知艺人|未知曲目|本地音乐|本地音频/g, '')
    .replace(/【[^】]*】|\[[^\]]*\]|\([^)]*\)/g, '')
    .trim();
  if (!query) return [];

  const enabledPlugins = [...plugins]
    .filter((p) => p.enabled && p.status === 'ready')
    .sort((a, b) => a.priority - b.priority);

  const tasks: Array<Promise<TrackSourceCandidate[]>> = [];

  // 1. 已导入的 MusicFree 插件候选
  for (const p of enabledPlugins.filter((x) => x.format === 'musicfree')) {
    if (!ensureMusicFreeLoaded(p)) continue;
    tasks.push(
      searchMusicFreePlugin(p.id, p.name, query, 1)
        .then((list) =>
          list.slice(0, 3).map((t) => ({
            id: `alt_mf_${p.id}_${t.rawId}`,
            label: p.name,
            badge: '已导插件',
            track: t,
            pluginId: p.id,
          })),
        )
        .catch(() => []),
    );
  }

  // 2. 已导入 LX / 青听插件对应的各大平台候选
  const seenPlat = new Set<string>();
  for (const p of enabledPlugins.filter((x) => x.format === 'lx' || x.format === 'qingmusic')) {
    for (const code of p.platforms) {
      const lower = code.toLowerCase();
      if (!['kw', 'tx', 'wy', 'kg', 'mg', 'qs'].includes(lower) || seenPlat.has(lower)) continue;
      seenPlat.add(lower);
      tasks.push(
        searchCatalogByPlatform(lower, query, p.id, p.name)
          .then((list) =>
            list.slice(0, 2).map((t) => ({
              id: `alt_lx_${p.id}_${lower}_${t.rawId}`,
              label: `${p.name} · ${lower.toUpperCase()}`,
              badge: lower.toUpperCase(),
              track: t,
              pluginId: p.format === 'lx' ? p.id : undefined,
            })),
          )
          .catch(() => []),
      );
    }
  }

  // 3. 若已连接个人网易云 / QQ 账号且未在上面覆盖，补充官方直连通道
  if (neteaseAccount?.connected && neteaseAccount.cookie && !seenPlat.has('wy')) {
    tasks.push(
      searchCatalogByPlatform('wy', query, 'netease_account', '网易云直连')
        .then((list) =>
          list.slice(0, 2).map((t) => ({
            id: `alt_wy_acct_${t.rawId}`,
            label: '网易云个人直连',
            badge: '账号',
            track: t,
          })),
        )
        .catch(() => []),
    );
  }
  if (qqAccount?.connected && qqAccount.cookie && !seenPlat.has('tx')) {
    tasks.push(
      searchCatalogByPlatform('tx', query, 'qq_account', 'QQ音乐直连')
        .then((list) =>
          list.slice(0, 2).map((t) => ({
            id: `alt_tx_acct_${t.rawId}`,
            label: 'QQ 音乐个人直连',
            badge: '账号',
            track: t,
          })),
        )
        .catch(() => []),
    );
  }

  // 4. Bilibili 多候选音轨（按时长接近度排序，方便用户挑选完整录音室版！）
  tasks.push(
    searchBilibiliTracks(query, 1)
      .then((list) => {
        const targetDur = track.durationSec || 0;
        const sorted = [...list].sort((a, b) => {
          if (targetDur > 30) {
            return Math.abs((a.durationSec || 0) - targetDur) - Math.abs((b.durationSec || 0) - targetDur);
          }
          return 0;
        });
        return sorted.slice(0, 5).map((t) => ({
          id: `alt_bili_${t.rawId}`,
          label: 'Bilibili 完整音轨',
          badge: 'B站',
          track: t,
        }));
      })
      .catch(() => []),
  );

  const groups = await Promise.all(tasks);
  return groups.flat();
}

/**
 * 高保真音源直连解析链路（零误杀预探活，直接交付插件解析出的真实直链给播放器）：
 * 1. 本地文件（content:// / file:// / blob:）与 Navidrome 直链秒播
 * 2. MusicFree 插件来源曲目 -> 直接调用该插件 getMediaSource 返回真实直链与 headers（不做破坏性 Range 预探测！）
 * 3. 已授权个人网易云 / QQ 音乐账号 -> 优先官方直连
 * 4. LX / 青听平台曲目（wy/tx/kw/kg/mg）-> 调用已安装 LX 音源脚本解析
 * 5. 自动跨源换源（优先其他已导入 MusicFree / LX 音源，最后 Bilibili 兜底）
 */
export async function resolvePlayableStream(params: {
  track: MusicTrack;
  plugins: InstalledPlugin[];
  preferredQuality: QualityLevel;
  autoFallback: boolean;
  forcePluginId?: string;
  neteaseAccount?: ConnectedAccount | null;
  qqAccount?: ConnectedAccount | null;
}): Promise<StreamResolution> {
  const {
    track,
    plugins,
    preferredQuality,
    autoFallback,
    forcePluginId,
    neteaseAccount,
    qqAccount,
  } = params;

  // 1. 本地文件与直链优先秒播
  if (track.directUrl && !forcePluginId) {
    return {
      url: track.directUrl,
      headers: track.headers,
      quality: 'flac',
      resolvedBy: track.sourceName,
      isLive: track.isLive,
    };
  }

  const enabledPlugins = [...plugins]
    .filter((p) => p.enabled && p.status === 'ready')
    .sort((a, b) => a.priority - b.priority);

  // 2. MusicFree 插件来源曲目（优先直调本插件 getMediaSource，不做破坏性预探活！）
  const directMf = enabledPlugins.find(
    (p) => p.format === 'musicfree' && p.id === (forcePluginId || track.sourceId),
  );
  if (directMf && ensureMusicFreeLoaded(directMf)) {
    const mfRes = await resolveMusicFreeUrl(directMf.id, directMf.name, track, preferredQuality);
    if (mfRes) {
      return mfRes;
    }
  }

  // 3. 个人已授权网易云音乐 / QQ 音乐账号直连解析
  if (!forcePluginId) {
    if (track.platform === 'wy' && neteaseAccount?.connected && neteaseAccount.cookie) {
      const wyDirect = await resolveNeteaseDirectStream(
        track.rawId,
        neteaseAccount.cookie,
        preferredQuality,
      );
      if (wyDirect) return wyDirect;
    }
    if (track.platform === 'tx' && qqAccount?.connected && qqAccount.cookie) {
      const lxInfo = (track.extra?.lxMusicInfo as Record<string, unknown> | undefined) || {};
      const strMediaMid = String(lxInfo.strMediaMid || track.rawId);
      const qqDirect = await resolveQQDirectStream(
        track.rawId,
        strMediaMid,
        qqAccount.cookie,
        preferredQuality,
      );
      if (qqDirect) return qqDirect;
    }
  }

  // 4. Bilibili 音频流
  if ((track.platform === 'bilibili' || track.platform === 'bili') && !forcePluginId) {
    const biliRes = await resolveBilibiliAudioUrl(track, preferredQuality);
    if (biliRes) return biliRes;
  }

  // 5. LX / 青听平台曲目（wy / tx / kw / kg / mg）-> 调用已安装的 LX 音源脚本直接交付直链
  const lxPlatform = String(track.extra?.lxPlatform || track.platform).toLowerCase();
  const lxMusicInfo = (track.extra?.lxMusicInfo as Record<string, unknown> | undefined) || {
    songmid: track.rawId,
    id: `${lxPlatform}_${track.rawId}`,
    name: track.title,
    singer: track.artist,
    albumName: track.album,
    source: lxPlatform,
  };

  const candidateLxPlugins = enabledPlugins.filter((p) => {
    if (p.format !== 'lx') return false;
    if (forcePluginId && p.id !== forcePluginId) return false;
    return p.platforms.map((x) => x.toLowerCase()).includes(lxPlatform);
  });

  for (const lxPlugin of candidateLxPlugins) {
    if (await ensureLxLoaded(lxPlugin)) {
      const resolved = await resolveLxMusicUrl(
        lxPlugin.id,
        lxPlatform,
        lxMusicInfo,
        preferredQuality,
      );
      if (resolved) {
        return {
          url: resolved.url,
          quality: resolved.quality,
          resolvedBy: `${lxPlugin.name} · ${lxPlatform.toUpperCase()}`,
        };
      }
    }
  }

  // 6. 自动跨源换源（优先遍历用户已导入的其他 MusicFree / LX 插件，最后才用 Bilibili 兜底）
  if (autoFallback) {
    const fallbackQuery = `${track.title} ${track.artist}`.replace(/未知艺人|未知曲目/g, '').trim();

    // 6a. 优先遍历已导入的 MusicFree 插件（如 元力KW / 元力QQ / 小芸音乐）
    for (const mf of enabledPlugins.filter(
      (p) => p.format === 'musicfree' && p.id !== directMf?.id,
    )) {
      if (!ensureMusicFreeLoaded(mf)) continue;
      try {
        const candidates = await searchMusicFreePlugin(mf.id, mf.name, fallbackQuery, 1);
        if (candidates[0]) {
          const mfRes = await resolveMusicFreeUrl(mf.id, mf.name, candidates[0], preferredQuality);
          if (mfRes) {
            return { ...mfRes, resolvedBy: `换源 · ${mf.name}` };
          }
        }
      } catch {
        // ignore
      }
    }

    // 6b. 尝试已导入的其他 LX 插件
    const altPlatforms = ['kw', 'tx', 'wy', 'kg', 'mg'].filter((c) => c !== lxPlatform);
    for (const lxPlugin of enabledPlugins.filter((p) => p.format === 'lx')) {
      if (!(await ensureLxLoaded(lxPlugin))) continue;
      for (const altCode of altPlatforms) {
        if (!lxPlugin.platforms.map((x) => x.toLowerCase()).includes(altCode)) continue;
        try {
          const candidates = await searchCatalogByPlatform(
            altCode,
            fallbackQuery,
            lxPlugin.id,
            lxPlugin.name,
          );
          const first = candidates[0];
          if (first?.extra?.lxMusicInfo) {
            const resolved = await resolveLxMusicUrl(
              lxPlugin.id,
              altCode,
              first.extra.lxMusicInfo as Record<string, unknown>,
              preferredQuality,
            );
            if (resolved) {
              return {
                url: resolved.url,
                quality: resolved.quality,
                resolvedBy: `换源 · ${lxPlugin.name} (${altCode.toUpperCase()})`,
              };
            }
          }
        } catch {
          // ignore
        }
      }
    }

    // 6c. 最终兜底：Bilibili 完整音轨
    const openFallback = await resolveOpenFallbackStream(track, preferredQuality, '自动换源');
    if (openFallback) return openFallback;
  }

  throw new Error(
    enabledPlugins.length === 0
      ? '当前尚未导入任何可用音源，请前往「设置」导入 MusicFree / LX / 青听音源'
      : `「${track.sourceName}」暂未解析到可播直链，请在搜索栏切换其他已导音源或开启自动换源`,
  );
}
