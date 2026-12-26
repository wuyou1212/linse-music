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

// ==================== 极速起播：解析直链缓存 & 故障线路熔断器 ====================
const STREAM_MEM_CACHE = new Map<string, { stream: StreamResolution; expiresAt: number }>();
const SOURCE_HEALTH = new Map<string, { failCount: number; cooldownUntil: number }>();

export function invalidateStreamCache(trackId: string): void {
  for (const key of Array.from(STREAM_MEM_CACHE.keys())) {
    if (key.startsWith(`${trackId}|`)) {
      STREAM_MEM_CACHE.delete(key);
    }
  }
}

function isSourceCooling(sourceKey: string): boolean {
  const st = SOURCE_HEALTH.get(sourceKey);
  if (!st) return false;
  if (Date.now() < st.cooldownUntil) return true;
  if (st.cooldownUntil > 0) {
    SOURCE_HEALTH.delete(sourceKey);
  }
  return false;
}

function markSourceResult(sourceKey: string, ok: boolean, pluginId?: string): void {
  const keys = pluginId ? [sourceKey, `plugin:${pluginId}`] : [sourceKey];
  if (ok) {
    for (const k of keys) SOURCE_HEALTH.delete(k);
    return;
  }
  for (const k of keys) {
    const prev = SOURCE_HEALTH.get(k) || { failCount: 0, cooldownUntil: 0 };
    const failCount = prev.failCount + 1;
    // 连续失败 2 次自动冷却 5 分钟，整包跳过已宕机的第三方源（如失联域名），避免每首歌都白等超时！
    const cooldownUntil = failCount >= 2 ? Date.now() + 300_000 : 0;
    SOURCE_HEALTH.set(k, { failCount, cooldownUntil });
  }
}

function isPluginOrRouteCooling(sourceKey: string, pluginId?: string): boolean {
  if (isSourceCooling(sourceKey)) return true;
  if (pluginId && isSourceCooling(`plugin:${pluginId}`)) return true;
  return false;
}

/** 并发竞速：返回第一个非 null 结果；全部失败则返回 null（零无谓等待！） */
async function raceFirstValid<T>(tasks: Array<Promise<T | null>>): Promise<T | null> {
  if (tasks.length === 0) return null;
  return new Promise<T | null>((resolve) => {
    let remaining = tasks.length;
    let settled = false;
    for (const task of tasks) {
      task
        .then((val) => {
          if (!settled && val !== null && val !== undefined) {
            settled = true;
            resolve(val);
            return;
          }
          remaining -= 1;
          if (!settled && remaining <= 0) {
            settled = true;
            resolve(null);
          }
        })
        .catch(() => {
          remaining -= 1;
          if (!settled && remaining <= 0) {
            settled = true;
            resolve(null);
          }
        });
    }
  });
}

// ==================== 严格同曲指纹校验引擎（杜绝自动换源换到同名不同歌手或翻唱/DJ！） ====================
const VARIANT_POLLUTION_RE =
  /dj版|dj\b|慢摇|串烧|伴奏|消音|纯音乐|翻唱|cover|钢琴版|吉他弹唱|吉他版|笛子|古筝|二胡|唢呐|变速|0\.8x|1\.2x|1\.5x|升调|降调|鬼畜|教学|教程|试听|片段|铃声|高潮版|朗诵|合集|歌单|电台|饭拍|reaction|解说|卡点|人声版|清唱/i;
const QUALITY_BONUS_RE = /原唱|官方|mv|audio|无损|hi-?res|flac|纯享|动态歌词|lyrics/i;

function stripBrackets(s: string): string {
  return s
    .replace(/【[^】]*】|\[[^\]]*\]|\([^)]*\)|（[^）]*）|《[^》]*》/g, ' ')
    .trim();
}

function normalizeMatchToken(s: string): string {
  return s
    .toLowerCase()
    .replace(/['’`\-_·•.,!?！？，。：:；;~～""“”\s]+/g, '')
    .trim();
}

function extractCoreTitle(raw: string): string {
  const cleaned = stripBrackets(raw || '');
  const norm = normalizeMatchToken(cleaned);
  return norm || normalizeMatchToken(raw || '');
}

function splitArtistTokens(raw: string): string[] {
  if (!raw) return [];
  const cleaned = raw
    .replace(/未知艺人|未知歌手|本地音乐|本地音频|群星|various artists|\bva\b/gi, '')
    .trim();
  if (!cleaned) return [];
  const rawParts = cleaned
    .split(/[\/、,&，;；+×]|feat\.?|ft\./i)
    .flatMap((seg) => {
      // 同时拆分如 "G.E.M. 邓紫棋" / "周杰伦 (Jay Chou)" 中的中英文别名
      const inner: string[] = [seg];
      const bracketMatches = seg.match(/\(([^)]+)\)|（([^）]+)）/g);
      if (bracketMatches) {
        for (const bm of bracketMatches) inner.push(bm.replace(/[()（）]/g, ''));
      }
      const spaceParts = stripBrackets(seg).split(/\s+/).filter((w) => w.length >= 2);
      if (spaceParts.length >= 2 && spaceParts.length <= 3) {
        inner.push(...spaceParts);
      }
      return inner;
    });
  return Array.from(
    new Set(
      rawParts
        .map((p) => normalizeMatchToken(stripBrackets(p)))
        .filter((p) => p.length >= 1),
    ),
  );
}

function charOverlapRatio(a: string, b: string): number {
  if (!a || !b) return 0;
  if (a === b) return 1;
  if (a.includes(b) || b.includes(a)) {
    return Math.min(a.length, b.length) / Math.max(a.length, b.length);
  }
  const setA = new Set(a.split(''));
  let hits = 0;
  for (const ch of b) {
    if (setA.has(ch)) hits += 1;
  }
  return hits / Math.max(a.length, b.length);
}

/**
 * 严格同曲匹配打分：
 * - 返回 < 65 一律视为非同一首歌，宁可提示手动切源也不张冠李戴！
 * - 核心校验：主歌名必须吻合 + 原唱歌手必须命中 + 杜绝 DJ/翻唱/伴奏/片段污染 + 时长误差窗口
 */
export function scoreStrictTrackMatch(
  target: MusicTrack,
  candidate: MusicTrack,
  isBilibili = false,
): number {
  const targetCore = extractCoreTitle(target.title);
  const candCore = extractCoreTitle(candidate.title);
  const candFullRaw = `${candidate.title} ${candidate.artist}`;
  const candFullNorm = normalizeMatchToken(candFullRaw);
  if (!targetCore || !candCore) return -1000;

  // 1. 歌名严格校验
  let titleScore = 0;
  if (candCore === targetCore) {
    titleScore = 60;
  } else if (candCore.includes(targetCore) || targetCore.includes(candCore)) {
    const ratio = Math.min(candCore.length, targetCore.length) / Math.max(candCore.length, targetCore.length);
    if (!isBilibili && ratio < 0.45) return -1000;
    titleScore = isBilibili ? 48 : 38 + Math.round(ratio * 18);
  } else {
    const overlap = charOverlapRatio(targetCore, candCore);
    if (overlap < 0.72) return -1000;
    titleScore = Math.round(overlap * 48);
  }

  // 2. 歌手硬性校验（防同名不同歌手的核心防线！）
  const targetArtists = splitArtistTokens(target.artist);
  const candArtists = splitArtistTokens(candidate.artist);
  let artistScore = 0;
  if (targetArtists.length > 0) {
    let artistMatched = false;
    for (const ta of targetArtists) {
      if (ta.length < 1) continue;
      if (
        candArtists.some((ca) => ca === ta || ca.includes(ta) || ta.includes(ca)) ||
        (isBilibili && candFullNorm.includes(ta))
      ) {
        artistMatched = true;
        break;
      }
      // 中英文混排长歌手名容忍 75% 字符重合
      if (ta.length >= 3 && candArtists.some((ca) => charOverlapRatio(ta, ca) >= 0.75)) {
        artistMatched = true;
        break;
      }
    }
    if (!artistMatched) {
      // 原唱歌手完全没命中 -> 一票否决，绝对禁止换成别的歌手同名歌！
      return -1000;
    }
    artistScore = 40;
  } else {
    artistScore = 20;
  }

  // 3. 版本污染严格隔离（原曲不是 DJ/翻唱/伴奏 时，直接踢掉污染版本；原唱/无损/官方 MV 给加分）
  const targetHasPollution = VARIANT_POLLUTION_RE.test(target.title);
  const candHasPollution = VARIANT_POLLUTION_RE.test(candidate.title);
  if (!targetHasPollution && candHasPollution) {
    return -1000;
  }
  const targetIsLive = /\blive\b|现场/i.test(target.title);
  const candIsLive = /\blive\b|现场/i.test(candidate.title);
  if (!targetIsLive && candIsLive) {
    titleScore -= 14;
  }
  if (isBilibili && QUALITY_BONUS_RE.test(candidate.title)) {
    titleScore += 8;
  }

  // 4. 时长硬核窗口（杜绝 30s 试听片段或 10 分钟串烧）
  const targetDur = target.durationSec || 0;
  const candDur = candidate.durationSec || 0;
  let durScore = 0;
  if (candDur > 0 && candDur < 45 && (targetDur === 0 || targetDur >= 75)) {
    return -1000;
  }
  if (targetDur > 40 && candDur > 0) {
    const diff = Math.abs(candDur - targetDur);
    const maxAllowed = Math.max(32, targetDur * 0.25);
    if (diff > maxAllowed) {
      return -1000;
    }
    if (diff <= 6) durScore = 18;
    else if (diff <= 15) durScore = 12;
    else durScore = 5;
  } else if (isBilibili && candDur > 480 && targetDur === 0) {
    // 无目标时长时 B站拒绝超过 8 分钟的合集视频
    return -1000;
  }

  return titleScore + artistScore + durScore;
}

function pickStrictMatchingCandidates(
  target: MusicTrack,
  candidates: MusicTrack[],
  isBilibili = false,
  minScore = 65,
): MusicTrack[] {
  return candidates
    .map((c) => ({ track: c, score: scoreStrictTrackMatch(target, c, isBilibili) }))
    .filter((item) => item.score >= minScore)
    .sort((a, b) => b.score - a.score)
    .map((item) => item.track);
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

/** 开放音频兜底（严格同曲指纹校验：必须命中歌手、剔除翻唱/DJ/片段、严控时长误差，宁缺毋滥！） */
export async function resolveOpenFallbackStream(
  track: MusicTrack,
  preferredQuality: QualityLevel,
  reasonPrefix = '自动换源',
): Promise<StreamResolution | null> {
  const cleanTitle = stripBrackets(track.title).trim() || track.title;
  const cleanArtist = track.artist
    .replace(/未知艺人|未知曲目|本地音乐|本地音频/g, '')
    .trim();
  const fallbackQuery = `${cleanTitle} ${cleanArtist}`.trim();
  if (!fallbackQuery) return null;

  if (track.platform !== 'bilibili') {
    try {
      const biliList = await searchBilibiliTracks(fallbackQuery, 1);
      const strictList = pickStrictMatchingCandidates(track, biliList, true, 66);
      if (strictList.length > 0) {
        // 前 2 条最高分同曲候选并发解析，谁快用谁
        const won = await raceFirstValid(
          strictList.slice(0, 2).map(async (candidate) => {
            const biliRes = await resolveBilibiliAudioUrl(candidate, preferredQuality);
            if (!biliRes) return null;
            return {
              ...biliRes,
              resolvedBy: `${reasonPrefix} · Bilibili 同曲原声`,
            } as StreamResolution;
          }),
        );
        if (won) return won;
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

  // 1. 本地文件、离线缓存与直链 0ms 瞬开
  if (track.directUrl && !forcePluginId) {
    return {
      url: track.directUrl,
      headers: track.headers,
      quality: 'flac',
      resolvedBy: track.sourceName,
      isLive: track.isLive,
    };
  }

  // 1b. 15 分钟内存解析高速缓存命中，切回重播 0ms 瞬开
  const cacheKey = `${track.id}|${preferredQuality}|${forcePluginId || ''}`;
  const memHit = STREAM_MEM_CACHE.get(cacheKey);
  if (memHit && memHit.expiresAt > Date.now()) {
    return memHit.stream;
  }

  const cacheAndReturn = (res: StreamResolution): StreamResolution => {
    STREAM_MEM_CACHE.set(cacheKey, {
      stream: res,
      expiresAt: Date.now() + 15 * 60 * 1000,
    });
    return res;
  };

  const enabledPlugins = [...plugins]
    .filter((p) => p.enabled && p.status === 'ready')
    .sort((a, b) => a.priority - b.priority);

  const directMf = enabledPlugins.find(
    (p) => p.format === 'musicfree' && p.id === (forcePluginId || track.sourceId),
  );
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

  const isUnmatchedQQ = Boolean(track.extra?.unmatchedQQ);

  // 构建「精准同曲兜底通道」（支持并发竞速：健康插件 + 精准同曲 Bilibili 原声）
  const runStrictFallback = async (): Promise<StreamResolution | null> => {
    const cleanTitle = stripBrackets(track.title).trim() || track.title;
    const cleanArtist = track.artist
      .replace(/未知艺人|未知歌手|未知曲目|本地音乐|本地音频/g, '')
      .trim();
    const fallbackQuery = `${cleanTitle} ${cleanArtist}`.trim();
    if (!fallbackQuery) return null;

    const raceTasks: Array<Promise<StreamResolution | null>> = [];

    // 6a. 并发竞速：其他已导入的健康 MusicFree 插件（仅接受严格同曲匹配！）
    for (const mf of enabledPlugins.filter(
      (p) => p.format === 'musicfree' && p.id !== directMf?.id,
    )) {
      const hk = `mf:${mf.id}`;
      if (isPluginOrRouteCooling(hk, mf.id) || !ensureMusicFreeLoaded(mf)) continue;
      raceTasks.push(
        (async () => {
          try {
            const rawCandidates = await searchMusicFreePlugin(mf.id, mf.name, fallbackQuery, 1);
            const strictMatched = pickStrictMatchingCandidates(track, rawCandidates, false, 68);
            const best = strictMatched[0];
            if (!best) return null;
            const mfRes = await resolveMusicFreeUrl(mf.id, mf.name, best, preferredQuality);
            markSourceResult(hk, Boolean(mfRes), mf.id);
            if (mfRes) {
              return { ...mfRes, resolvedBy: `精准换源 · ${mf.name}` };
            }
          } catch {
            markSourceResult(hk, false, mf.id);
          }
          return null;
        })(),
      );
    }

    // 6b. 并发竞速：其他健康的 LX 平台（无 mid 的 QQ 本地/无版权曲目连 tx 也一并按歌名重搜匹配！）
    const altPlatforms = ['kw', 'tx', 'wy', 'kg', 'mg'].filter(
      (c) => isUnmatchedQQ || c !== lxPlatform,
    );
    const seenAltPlat = new Set<string>();
    for (const altCode of altPlatforms) {
      if (seenAltPlat.has(altCode)) continue;
      const lxPlugin = enabledPlugins.find(
        (p) =>
          p.format === 'lx' &&
          p.platforms.map((x) => x.toLowerCase()).includes(altCode) &&
          !isPluginOrRouteCooling(`lx:${p.id}:${altCode}`, p.id),
      );
      if (!lxPlugin) continue;
      seenAltPlat.add(altCode);
      const hk = `lx:${lxPlugin.id}:${altCode}`;
      raceTasks.push(
        (async () => {
          try {
            if (!(await ensureLxLoaded(lxPlugin))) return null;
            const rawCandidates = await searchCatalogByPlatform(
              altCode,
              fallbackQuery,
              lxPlugin.id,
              lxPlugin.name,
            );
            const strictMatched = pickStrictMatchingCandidates(track, rawCandidates, false, 68);
            const best = strictMatched[0];
            if (!best?.extra?.lxMusicInfo) return null;
            const resolved = await resolveLxMusicUrl(
              lxPlugin.id,
              altCode,
              best.extra.lxMusicInfo as Record<string, unknown>,
              preferredQuality,
            );
            markSourceResult(hk, Boolean(resolved), lxPlugin.id);
            if (resolved) {
              return {
                url: resolved.url,
                quality: resolved.quality,
                resolvedBy: `精准换源 · ${lxPlugin.name} (${altCode.toUpperCase()})`,
              };
            }
          } catch {
            markSourceResult(hk, false, lxPlugin.id);
          }
          return null;
        })(),
      );
    }

    // 6c. 当没有其他健康音乐插件、或所有插件都可能慢时，把严格同曲 Bilibili 原声一起纳入竞速（不再串行干等！）
    raceTasks.push(resolveOpenFallbackStream(track, preferredQuality, '精准换源'));

    return raceFirstValid(raceTasks);
  };

  // ==================== 极速对冲起播调度（Staggered Hedging） ====================
  // 主源先跑；无 mid 的 QQ 本地/无版权曲目或已熔断源 0ms 直接走全网精准换源；
  // 主源超过 1100ms 无响应时后台提前热启兜底，彻底消除「点好久才播放」！
  const primaryTask = (async (): Promise<StreamResolution | null> => {
    if (isUnmatchedQQ && !forcePluginId) {
      return null;
    }

    // 2. MusicFree 插件来源曲目
    if (directMf && ensureMusicFreeLoaded(directMf)) {
      const mfHealthKey = `mf:${directMf.id}`;
      if (forcePluginId || !isPluginOrRouteCooling(mfHealthKey, directMf.id)) {
        const mfRes = await resolveMusicFreeUrl(directMf.id, directMf.name, track, preferredQuality);
        markSourceResult(mfHealthKey, Boolean(mfRes), directMf.id);
        if (mfRes) return mfRes;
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

    // 5. 健康 LX 插件并发竞速（自动整包跳过已失联熔断的插件，不再白等 4~8 秒！）
    if (candidateLxPlugins.length > 0) {
      const healthyLx = forcePluginId
        ? candidateLxPlugins
        : candidateLxPlugins.filter((p) => !isPluginOrRouteCooling(`lx:${p.id}:${lxPlatform}`, p.id));

      if (healthyLx.length > 0) {
        const primaryLxRes = await raceFirstValid(
          healthyLx.map(async (lxPlugin) => {
            const hk = `lx:${lxPlugin.id}:${lxPlatform}`;
            if (!(await ensureLxLoaded(lxPlugin))) return null;
            const resolved = await resolveLxMusicUrl(
              lxPlugin.id,
              lxPlatform,
              lxMusicInfo,
              preferredQuality,
            );
            markSourceResult(hk, Boolean(resolved), lxPlugin.id);
            if (!resolved) return null;
            return {
              url: resolved.url,
              quality: resolved.quality,
              resolvedBy: `${lxPlugin.name} · ${lxPlatform.toUpperCase()}`,
            } as StreamResolution;
          }),
        );
        if (primaryLxRes) return primaryLxRes;
      }
    }

    return null;
  })();

  if ((!autoFallback && !isUnmatchedQQ) || forcePluginId) {
    const directOnly = await primaryTask;
    if (directOnly) return cacheAndReturn(directOnly);
  } else {
    // 1.1 秒后若主源还没回音，悄悄并行启动精准换源预热，谁先拿到有效流立即起播！
    let hedgeStarted = false;
    let hedgePromise: Promise<StreamResolution | null> | null = null;
    const startHedge = () => {
      if (!hedgeStarted) {
        hedgeStarted = true;
        hedgePromise = runStrictFallback();
      }
      return hedgePromise!;
    };

    const hedgedResult = await new Promise<StreamResolution | null>((resolve) => {
      let done = false;
      const timer = setTimeout(() => {
        if (done) return;
        void startHedge().then((fb) => {
          if (!done && fb) {
            done = true;
            resolve(fb);
          }
        });
      }, 1100);

      void primaryTask.then((prim) => {
        clearTimeout(timer);
        if (done) return;
        if (prim) {
          done = true;
          resolve(prim);
          return;
        }
        // 主源已失败/跳过：立刻等待（或启动）精准换源结果
        void startHedge().then((fb) => {
          if (!done) {
            done = true;
            resolve(fb);
          }
        });
      });
    });

    if (hedgedResult) return cacheAndReturn(hedgedResult);
  }

  throw new Error(
    enabledPlugins.length === 0
      ? '当前尚未导入任何可用音源，请前往「设置」导入可用音源或开启自动换源'
      : `暂未匹配到《${track.title}》的同歌手准确可播源，请点播放页「切歌源」手动挑选并下载到本地`,
  );
}
