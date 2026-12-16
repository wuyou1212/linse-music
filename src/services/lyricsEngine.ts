import { httpRequest } from '@/services/httpBridge';
import { getMusicFreeLyric } from '@/services/plugins/musicFreeRuntime';
import { fetchPlatformPublicLyric, searchCatalogByPlatform } from '@/services/sources/lxCatalogSearch';
import type { InstalledPlugin, LyricCandidate, LyricLine, LyricWord, MusicTrack } from '@/types/music';

function decodeHtmlEntities(str: string): string {
  return str
    .replace(/&apos;|&#39;|&#x27;/gi, "'")
    .replace(/&quot;|&#34;/gi, '"')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&nbsp;/gi, ' ');
}

function decodeBase64Utf8(b64: string): string {
  try {
    const clean = b64.replace(/\s+/g, '');
    const bin = atob(clean);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
    return new TextDecoder('utf-8').decode(bytes);
  } catch {
    return '';
  }
}

function cleanSongKeyword(title: string): string {
  return title
    // 移除括弧中的别名/副标题（如 ENEMY (宿敌) / Heartbeat (Explicit)），显著提升网易云/QQ 双语译文命中率
    .replace(/【[^】]*】|\[[^\]]*\]|（[^）]*）|\([^)]*\)/gi, '')
    .replace(/\b(MV|4K|Hi-Res|FLAC|320K|Official\s+Video|Audio)\b/gi, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/** 判断一段歌词是否为外语歌词（中文字符占比低于 18% 且包含足够外语字母/假名/谚文） */
function isForeignLyricText(rawLrc: string): boolean {
  const pure = rawLrc.replace(/\[[^\]]*\]|<[^>]*>/g, '').trim();
  if (pure.length < 24) return false;
  const cjkCount = (pure.match(/[\u4e00-\u9fff]/g) || []).length;
  const foreignCount = (pure.match(/[A-Za-z\u3040-\u30ff\uac00-\ud7af]/g) || []).length;
  return foreignCount >= 24 && cjkCount / Math.max(1, cjkCount + foreignCount) < 0.18;
}

const autoTransCache = new Map<string, Map<number, string>>();

/** 当 5 大词库均未收录该外语歌的人工中文译文时，自动调用国内可直连的免费翻译接口按批次补齐流畅中文翻译 */
async function autoTranslateLinesToChinese(
  cacheKey: string,
  lines: LyricLine[],
): Promise<LyricLine[]> {
  const existing = autoTransCache.get(cacheKey);
  if (existing) {
    return lines.map((l, idx) => ({
      ...l,
      translation: l.translation || existing.get(idx),
    }));
  }

  const indices: number[] = [];
  for (let i = 0; i < lines.length && indices.length < 56; i += 1) {
    const t = lines[i].text.trim();
    if (!t || lines[i].translation) continue;
    if (/^(作词|作曲|编曲|词|曲|混音|制作人)\s*[:：]/.test(t)) continue;
    if (/[A-Za-z\u3040-\u30ff\uac00-\ud7af]{2,}/.test(t)) {
      indices.push(i);
    }
  }
  if (indices.length === 0) return lines;

  const translatedMap = new Map<number, string>();
  const batchSize = 6;
  const batches: number[][] = [];
  for (let i = 0; i < indices.length; i += batchSize) {
    batches.push(indices.slice(i, i + batchSize));
  }

  for (let b = 0; b < batches.length; b += 3) {
    const slice = batches.slice(b, b + 3);
    await Promise.all(
      slice.map(async (batch) => {
        const joined = batch.map((idx) => lines[idx].text.trim()).join('\n');
        if (joined.length > 480) {
          for (const idx of batch) {
            try {
              const resp = await httpRequest({
                url: `https://api.mymemory.translated.net/get?q=${encodeURIComponent(lines[idx].text.trim())}&langpair=autodetect|zh-CN`,
                timeout: 4500,
              });
              const json = JSON.parse(resp.body) as { responseData?: { translatedText?: string } };
              const zh = json?.responseData?.translatedText?.trim();
              if (zh && /[\u4e00-\u9fff]/.test(zh)) translatedMap.set(idx, zh);
            } catch {
              // ignore
            }
          }
          return;
        }
        try {
          const resp = await httpRequest({
            url: `https://api.mymemory.translated.net/get?q=${encodeURIComponent(joined)}&langpair=autodetect|zh-CN`,
            timeout: 5000,
          });
          const json = JSON.parse(resp.body) as { responseData?: { translatedText?: string } };
          const zhBlock = json?.responseData?.translatedText || '';
          const parts = zhBlock.split('\n').map((s) => s.trim());
          if (parts.length === batch.length) {
            batch.forEach((idx, k) => {
              if (parts[k] && /[\u4e00-\u9fff]/.test(parts[k])) {
                translatedMap.set(idx, parts[k]);
              }
            });
          } else if (parts[0] && /[\u4e00-\u9fff]/.test(parts[0])) {
            for (const idx of batch) {
              try {
                const r2 = await httpRequest({
                  url: `https://api.mymemory.translated.net/get?q=${encodeURIComponent(lines[idx].text.trim())}&langpair=autodetect|zh-CN`,
                  timeout: 4000,
                });
                const j2 = JSON.parse(r2.body) as { responseData?: { translatedText?: string } };
                const zh = j2?.responseData?.translatedText?.trim();
                if (zh && /[\u4e00-\u9fff]/.test(zh)) translatedMap.set(idx, zh);
              } catch {
                // ignore
              }
            }
          }
        } catch {
          // ignore
        }
      }),
    );
  }

  if (translatedMap.size > 0) {
    autoTransCache.set(cacheKey, translatedMap);
  }

  return lines.map((l, idx) => ({
    ...l,
    translation: l.translation || translatedMap.get(idx),
  }));
}

function parseTimestampToMs(minStr: string, secStr: string, fracStr?: string): number {
  const m = Number(minStr) || 0;
  const s = Number(secStr) || 0;
  let ms = 0;
  if (fracStr) {
    const clean = fracStr.replace(/^\D+/, '');
    if (clean.length === 1) ms = Number(clean) * 100;
    else if (clean.length === 2) ms = Number(clean) * 10;
    else ms = Number(clean.slice(0, 3));
  }
  return m * 60 * 1000 + s * 1000 + ms;
}

/** 解析增强逐字 LRC（如 `<00:12.34>夜<00:12.80>空`） */
function parseEnhancedWords(content: string, lineStartMs: number): { cleanText: string; words?: LyricWord[] } {
  const tokenRegex = /<(\d{1,2}):(\d{2})(?:[.:](\d{1,3}))?>([^<]*)/g;
  const matches = Array.from(content.matchAll(tokenRegex));
  if (matches.length === 0) {
    return { cleanText: decodeHtmlEntities(content).trim() };
  }
  const words: LyricWord[] = [];
  let cleanText = '';
  for (let i = 0; i < matches.length; i += 1) {
    const m = matches[i];
    const startMs = parseTimestampToMs(m[1], m[2], m[3]);
    const text = decodeHtmlEntities(m[4] || '');
    const nextStart =
      i + 1 < matches.length
        ? parseTimestampToMs(matches[i + 1][1], matches[i + 1][2], matches[i + 1][3])
        : startMs + Math.max(280, text.length * 160);
    if (text) {
      words.push({
        startMs: Math.max(lineStartMs, startMs),
        durationMs: Math.max(120, nextStart - startMs),
        text,
      });
      cleanText += text;
    }
  }
  return { cleanText: cleanText.trim(), words: words.length > 0 ? words : undefined };
}

/** 将歌词拆分为「英文整词 + 中文单字」令牌，防止英文单词被硬生生拆断换行（如 Heart / be / at） */
function tokenizeLyricForSweep(text: string): string[] {
  const matches = text.match(/[A-Za-z0-9''’\-]+|\s+|[^\sA-Za-z0-9''’\-]/g);
  return matches ? matches : Array.from(text);
}

/** 解析标准 LRC / 增强 LRC（支持 [offset:±ms] 头部偏移与双语译文） */
export function parseLyrics(rawLrc: string, translatedLrc?: string): LyricLine[] {
  if (!rawLrc || !rawLrc.trim()) return [];

  const parseSingle = (input: string) => {
    const normalized = decodeHtmlEntities(input).replace(/\r\n/g, '\n');
    // 读取 LRC 头部自带 [offset:±ms] 偏移量（许多 QQ / 酷狗歌词依赖该标签精准对轨）
    const offsetMatch = normalized.match(/\[offset:\s*([+-]?\d+)\s*\]/i);
    const headerOffsetMs = offsetMatch ? Number(offsetMatch[1]) || 0 : 0;

    const rows: Array<{ timeMs: number; text: string; words?: LyricWord[] }> = [];
    const lines = normalized.split('\n');
    const tagRegex = /\[(\d{1,2}):(\d{2})(?:[.:](\d{1,3}))?\]/g;

    for (const rawLine of lines) {
      const tags = Array.from(rawLine.matchAll(tagRegex));
      if (tags.length === 0) continue;
      const content = rawLine.replace(tagRegex, '').trim();
      if (!content) continue;
      for (const tag of tags) {
        const rawMs = parseTimestampToMs(tag[1], tag[2], tag[3]);
        const timeMs = Math.max(0, rawMs - headerOffsetMs);
        const { cleanText, words } = parseEnhancedWords(content, timeMs);
        if (cleanText) {
          rows.push({ timeMs, text: cleanText, words });
        }
      }
    }
    rows.sort((a, b) => a.timeMs - b.timeMs);
    return rows;
  };

  const mainRows = parseSingle(rawLrc);
  if (mainRows.length === 0) {
    const plainLines = decodeHtmlEntities(rawLrc)
      .split('\n')
      .map((l) => l.replace(/^\[[^\]]+\]/g, '').trim())
      .filter(Boolean);
    return plainLines.map((text, idx) => ({
      timeMs: idx * 4000,
      endMs: (idx + 1) * 4000,
      text,
    }));
  }

  const transRows = translatedLrc ? parseSingle(translatedLrc) : [];
  const merged: LyricLine[] = [];

  for (let i = 0; i < mainRows.length; i += 1) {
    const curr = mainRows[i];
    const next = mainRows[i + 1];
    if (next && Math.abs(next.timeMs - curr.timeMs) <= 80 && next.text !== curr.text) {
      merged.push({
        timeMs: curr.timeMs,
        endMs: mainRows[i + 2]?.timeMs ?? curr.timeMs + 5000,
        text: curr.text,
        translation: next.text,
        words: curr.words,
      });
      i += 1;
      continue;
    }

    let matchedTrans: string | undefined;
    if (transRows.length > 0) {
      let bestHit: { text: string; diff: number } | null = null;
      for (const t of transRows) {
        const diff = Math.abs(t.timeMs - curr.timeMs);
        if (diff <= 950 && t.text !== curr.text && (!bestHit || diff < bestHit.diff)) {
          bestHit = { text: t.text, diff };
        }
      }
      if (bestHit) matchedTrans = bestHit.text;
    }

    merged.push({
      timeMs: curr.timeMs,
      endMs: next ? next.timeMs : curr.timeMs + 5000,
      text: curr.text,
      translation: matchedTrans,
      words: curr.words,
    });
  }

  // 生成「英文整词 + 中文单字」逐词扫光时间片（兼顾精准律动与绝不拆断英文单词）
  return merged.map((line) => {
    if (line.words && line.words.length > 0) return line;
    const span = Math.max(800, Math.min(8500, line.endMs - line.timeMs));
    const tokens = tokenizeLyricForSweep(line.text);
    if (tokens.length === 0) return line;
    const totalWeight = tokens.reduce((sum, tok) => sum + Math.max(1, tok.trim().length || 0.4), 0);
    let cursor = line.timeMs;
    return {
      ...line,
      words: tokens.map((tok) => {
        const weight = Math.max(1, tok.trim().length || 0.4);
        const dur = Math.max(90, Math.round((span * weight) / totalWeight));
        const item: LyricWord = {
          startMs: Math.round(cursor),
          durationMs: dur,
          text: tok,
        };
        cursor += (span * weight) / totalWeight;
        return item;
      }),
    };
  });
}

/** 词源 1：酷狗官方歌词库（国内直连高速、按时长精准检索，返回多版本 LRC） */
async function searchKugouLyricCandidates(
  keyword: string,
  durationSec?: number,
): Promise<LyricCandidate[]> {
  try {
    const durParam = durationSec && durationSec > 20 ? `&duration=${Math.round(durationSec * 1000)}` : '';
    const searchResp = await httpRequest({
      url: `https://lyrics.kugou.com/search?ver=1&man=yes&client=mobi&keyword=${encodeURIComponent(keyword)}${durParam}`,
      headers: { 'User-Agent': 'Mozilla/5.0' },
      timeout: 5500,
    });
    const json = JSON.parse(searchResp.body) as {
      candidates?: Array<{
        id: string;
        accesskey: string;
        song?: string;
        singer?: string;
        duration?: number;
      }>;
    };
    const top = (json.candidates || []).slice(0, 3);
    if (top.length === 0) return [];

    const fetched = await Promise.all(
      top.map(async (c): Promise<LyricCandidate | null> => {
        try {
          const dlResp = await httpRequest({
            url: `https://lyrics.kugou.com/download?ver=1&client=pc&id=${encodeURIComponent(c.id)}&accesskey=${encodeURIComponent(c.accesskey)}&fmt=lrc&charset=utf8`,
            headers: { 'User-Agent': 'Mozilla/5.0' },
            timeout: 5000,
          });
          const dlJson = JSON.parse(dlResp.body) as { content?: string };
          if (!dlJson.content) return null;
          const rawLrc = decodeBase64Utf8(dlJson.content);
          if (!rawLrc.trim()) return null;
          return {
            id: `kg_lrc:${c.id}`,
            title: c.song || keyword,
            artist: c.singer || '',
            durationSec: c.duration ? Math.round(c.duration / 1000) : undefined,
            source: '酷狗精准词库',
            rawLrc,
            isSynced: /\[\d{1,2}:\d{2}/.test(rawLrc),
          };
        } catch {
          return null;
        }
      }),
    );
    return fetched.filter((x): x is LyricCandidate => x !== null);
  } catch {
    return [];
  }
}

/** 词源 2：网易云音乐跨平台精准搜词（带双语译文） */
async function searchNeteaseLyricCandidates(keyword: string): Promise<LyricCandidate[]> {
  try {
    const tracks = await searchCatalogByPlatform('wy', keyword, 'lrc_wy', '网易云');
    const top = tracks.slice(0, 2);
    const fetched = await Promise.all(
      top.map(async (t): Promise<LyricCandidate | null> => {
        const lrc = await fetchPlatformPublicLyric(t);
        if (!lrc?.rawLrc) return null;
        return {
          id: `wy_lrc:${t.rawId}`,
          title: t.title,
          artist: t.artist,
          album: t.album,
          durationSec: t.durationSec || undefined,
          source: lrc.translatedLrc ? '网易云 · 双语词源' : '网易云词库',
          rawLrc: lrc.rawLrc,
          translatedLrc: lrc.translatedLrc,
          isSynced: /\[\d{1,2}:\d{2}/.test(lrc.rawLrc),
        };
      }),
    );
    return fetched.filter((x): x is LyricCandidate => x !== null);
  } catch {
    return [];
  }
}

/** 词源 3：QQ 音乐跨平台精准搜词（带双语译文） */
async function searchQQLyricCandidates(keyword: string): Promise<LyricCandidate[]> {
  try {
    const tracks = await searchCatalogByPlatform('tx', keyword, 'lrc_tx', 'QQ音乐');
    const top = tracks.slice(0, 2);
    const fetched = await Promise.all(
      top.map(async (t): Promise<LyricCandidate | null> => {
        const lrc = await fetchPlatformPublicLyric(t);
        if (!lrc?.rawLrc) return null;
        return {
          id: `tx_lrc:${t.rawId}`,
          title: t.title,
          artist: t.artist,
          album: t.album,
          durationSec: t.durationSec || undefined,
          source: lrc.translatedLrc ? 'QQ 音乐 · 双语词源' : 'QQ 音乐词库',
          rawLrc: lrc.rawLrc,
          translatedLrc: lrc.translatedLrc,
          isSynced: /\[\d{1,2}:\d{2}/.test(lrc.rawLrc),
        };
      }),
    );
    return fetched.filter((x): x is LyricCandidate => x !== null);
  } catch {
    return [];
  }
}

/** 词源 4：酷我官方搜词 */
async function searchKuwoLyricCandidates(keyword: string): Promise<LyricCandidate[]> {
  try {
    const tracks = await searchCatalogByPlatform('kw', keyword, 'lrc_kw', '酷我');
    const first = tracks[0];
    if (!first) return [];
    const lrc = await fetchPlatformPublicLyric(first);
    if (!lrc?.rawLrc) return [];
    return [
      {
        id: `kw_lrc:${first.rawId}`,
        title: first.title,
        artist: first.artist,
        durationSec: first.durationSec || undefined,
        source: '酷我词库',
        rawLrc: lrc.rawLrc,
        isSynced: /\[\d{1,2}:\d{2}/.test(lrc.rawLrc),
      },
    ];
  } catch {
    return [];
  }
}

/** 词源 5：LRCLIB 国际社区同步词库（英文/日文歌补充） */
export async function searchLrclibCandidates(
  title: string,
  artist?: string,
): Promise<LyricCandidate[]> {
  const cleanTitle = cleanSongKeyword(title);
  const query = [cleanTitle, artist && artist !== '未知艺人' && artist !== 'UP 主' ? artist : '']
    .filter(Boolean)
    .join(' ');
  if (!query) return [];

  try {
    const resp = await httpRequest({
      url: `https://lrclib.net/api/search?q=${encodeURIComponent(query)}`,
      headers: { 'User-Agent': 'LinseMusic/2.4 (https://github.com/linse-music)' },
      timeout: 5500,
    });
    const list = JSON.parse(resp.body) as Array<Record<string, unknown>>;
    if (!Array.isArray(list)) return [];
    return list
      .filter((item) => Boolean(item.syncedLyrics || item.plainLyrics))
      .slice(0, 4)
      .map((item) => ({
        id: `lrclib:${item.id}`,
        title: String(item.trackName || item.name || title),
        artist: String(item.artistName || artist || ''),
        album: item.albumName ? String(item.albumName) : undefined,
        durationSec: item.duration ? Math.round(Number(item.duration)) : undefined,
        source: item.syncedLyrics ? 'LRCLIB · 时间轴' : 'LRCLIB · 纯文本',
        rawLrc: String(item.syncedLyrics || item.plainLyrics || ''),
        isSynced: Boolean(item.syncedLyrics),
      }));
  } catch {
    return [];
  }
}

/** 按「歌名匹配 + 歌手匹配 + 时长贴合度 + 排斥误配 DJ/Remix 版 + 双语时间轴」综合打分排序 */
function scoreLyricCandidate(
  cand: LyricCandidate,
  targetTitle: string,
  targetArtist: string,
  targetDurationSec: number,
): number {
  let score = 0;
  const norm = (s: string) =>
    cleanSongKeyword(s)
      .toLowerCase()
      .replace(/[\s\-_'"’·.,!?()（）【】[\]]+/g, '');

  const tTitle = norm(targetTitle);
  const cTitle = norm(cand.title);
  const tArtist = norm(targetArtist);
  const cArtist = norm(cand.artist);

  if (cTitle && tTitle) {
    if (cTitle === tTitle) score += 50;
    else if (cTitle.includes(tTitle) || tTitle.includes(cTitle)) score += 32;
    else score -= 18;
  }

  if (cArtist && tArtist && tArtist !== '未知艺人' && tArtist !== '本地音乐') {
    if (cArtist === tArtist || cArtist.includes(tArtist) || tArtist.includes(cArtist)) {
      score += 34;
    } else {
      score -= 10;
    }
  }

  // 防止原版歌曲被错配成 DJ / Remix / 翻唱 / 伴奏 歌词
  const specialTag = /\b(dj|remix|live|cover|伴奏|纯音乐|加速|降调|剪辑)\b|DJ|伴奏|翻唱|野马版/i;
  if (!specialTag.test(targetTitle) && specialTag.test(`${cand.title} ${cand.rawLrc.slice(0, 140)}`)) {
    score -= 42;
  }

  // 时长匹配权重：时长贴合度直接决定时间轴是否对得上！
  if (targetDurationSec > 25 && cand.durationSec && cand.durationSec > 25) {
    const diff = Math.abs(cand.durationSec - targetDurationSec);
    if (diff <= 3) score += 40;
    else if (diff <= 8) score += 22;
    else if (diff <= 16) score += 6;
    else if (diff > 30) score -= 28;
  }

  if (cand.isSynced) score += 26;
  // 外语歌强优先选择带人工中文翻译（tlyric / trans）的双语词源！
  const foreign = isForeignLyricText(cand.rawLrc);
  if (cand.translatedLrc && /[\u4e00-\u9fff]/.test(cand.translatedLrc)) {
    score += foreign ? 52 : 14;
  }
  // 排除只有 1-2 行的无效“纯音乐请欣赏”占位词
  const lineCount = cand.rawLrc.split('\n').filter((l) => /\[\d{1,2}:\d{2}/.test(l)).length;
  if (lineCount <= 3) score -= 35;

  return score;
}

/** 供歌词弹窗内用户手动输入关键词跨 5 大词库检索歌词 */
export async function searchManualLyricCandidates(
  keyword: string,
  targetDurationSec = 0,
): Promise<LyricCandidate[]> {
  const q = keyword.trim();
  if (!q) return [];
  const [wy, tx, kg, kw, lrc] = await Promise.all([
    searchNeteaseLyricCandidates(q),
    searchQQLyricCandidates(q),
    searchKugouLyricCandidates(q, targetDurationSec),
    searchKuwoLyricCandidates(q),
    searchLrclibCandidates(q),
  ]);
  const all = [...wy, ...tx, ...kg, ...kw, ...lrc];
  const seen = new Set<string>();
  const deduped = all.filter((c) => {
    if (seen.has(c.id)) return false;
    seen.add(c.id);
    return true;
  });
  return deduped.sort(
    (a, b) =>
      scoreLyricCandidate(b, q, '', targetDurationSec) -
      scoreLyricCandidate(a, q, '', targetDurationSec),
  );
}

/** 5 源并发级联抓取最佳精准歌词 + 多源候选切换列表（国内零翻墙高速直连） */
export async function fetchLyricsForTrack(
  track: MusicTrack,
  plugins: InstalledPlugin[],
  overrideDurationSec?: number,
): Promise<{ lines: LyricLine[]; sourceLabel: string; candidates: LyricCandidate[] }> {
  const cleanTitle = cleanSongKeyword(track.title) || track.title;
  const cleanArtist =
    track.artist && track.artist !== '未知艺人' && track.artist !== '本地音乐' && track.artist !== '本地音频'
      ? track.artist.split('/')[0].trim()
      : '';
  const query = [cleanTitle, cleanArtist].filter(Boolean).join(' ').trim();
  const targetDur = overrideDurationSec && overrideDurationSec > 20 ? overrideDurationSec : track.durationSec || 0;

  const mfPlugin = plugins.find(
    (p) => p.enabled && p.format === 'musicfree' && p.id === track.sourceId,
  );

  // 5 路国内+海外主流词库并发抓取，最快获得全部候选
  const [mfLrc, directPlatformLrc, wyList, txList, kgList, kwList, lrclibList] = await Promise.all([
    mfPlugin ? getMusicFreeLyric(mfPlugin.id, track).catch(() => null) : Promise.resolve(null),
    fetchPlatformPublicLyric(track).catch(() => null),
    query ? searchNeteaseLyricCandidates(query) : Promise.resolve([]),
    query ? searchQQLyricCandidates(query) : Promise.resolve([]),
    query ? searchKugouLyricCandidates(query, targetDur) : Promise.resolve([]),
    query ? searchKuwoLyricCandidates(query) : Promise.resolve([]),
    query ? searchLrclibCandidates(cleanTitle, cleanArtist) : Promise.resolve([]),
  ]);

  const rawCandidates: LyricCandidate[] = [];

  if (mfLrc?.rawLrc) {
    rawCandidates.push({
      id: `mf:${track.id}`,
      title: track.title,
      artist: track.artist,
      durationSec: track.durationSec || undefined,
      source: `${mfPlugin?.name || '插件'} 原生词源`,
      rawLrc: mfLrc.rawLrc,
      translatedLrc: mfLrc.translation,
      isSynced: /\[\d{1,2}:\d{2}/.test(mfLrc.rawLrc),
    });
  }

  if (directPlatformLrc?.rawLrc) {
    rawCandidates.push({
      id: `direct:${track.platform}:${track.rawId}`,
      title: track.title,
      artist: track.artist,
      durationSec: track.durationSec || undefined,
      source: directPlatformLrc.source,
      rawLrc: directPlatformLrc.rawLrc,
      translatedLrc: directPlatformLrc.translatedLrc,
      isSynced: /\[\d{1,2}:\d{2}/.test(directPlatformLrc.rawLrc),
    });
  }

  rawCandidates.push(...wyList, ...txList, ...kgList, ...kwList, ...lrclibList);

  const seen = new Set<string>();
  const candidates = rawCandidates
    .filter((c) => {
      if (!c.rawLrc || !c.rawLrc.trim()) return false;
      if (seen.has(c.id)) return false;
      seen.add(c.id);
      return true;
    })
    .sort(
      (a, b) =>
        scoreLyricCandidate(b, cleanTitle, cleanArtist, targetDur) -
        scoreLyricCandidate(a, cleanTitle, cleanArtist, targetDur),
    );

  const best = candidates.find((c) => c.isSynced) || candidates[0];
  if (!best) {
    return { lines: [], sourceLabel: '纯音乐 / 暂无歌词', candidates: [] };
  }

  // 若主选词源是外语且本身没带中文译文，自动从同批次网易云/QQ 双语候选中借用人工中文译文轨！
  let mergedTranslatedLrc = best.translatedLrc;
  const bestIsForeign = isForeignLyricText(best.rawLrc);
  if (bestIsForeign && (!mergedTranslatedLrc || !/[\u4e00-\u9fff]/.test(mergedTranslatedLrc))) {
    const bilingualDonor = candidates.find(
      (c) => c.translatedLrc && /[\u4e00-\u9fff]/.test(c.translatedLrc),
    );
    if (bilingualDonor?.translatedLrc) {
      mergedTranslatedLrc = bilingualDonor.translatedLrc;
    }
  }

  let parsedLines = parseLyrics(best.rawLrc, mergedTranslatedLrc);
  let finalSourceLabel = best.source;

  // 若仍是纯外语且 5 大词库均无现成人工中文译文，自动免费翻译补齐逐行中文译文！
  const hasAnyChineseTrans = parsedLines.some((l) => l.translation && /[\u4e00-\u9fff]/.test(l.translation));
  if (bestIsForeign && !hasAnyChineseTrans && parsedLines.length > 0) {
    parsedLines = await autoTranslateLinesToChinese(track.id, parsedLines);
    if (parsedLines.some((l) => l.translation)) {
      finalSourceLabel = `${best.source} · 自动中译`;
    }
  } else if (bestIsForeign && hasAnyChineseTrans && !finalSourceLabel.includes('双语')) {
    finalSourceLabel = `${best.source} · 双语`;
  }

  return {
    lines: parsedLines,
    sourceLabel: finalSourceLabel,
    candidates,
  };
}
