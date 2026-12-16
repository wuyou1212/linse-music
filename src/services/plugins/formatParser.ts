import type { QingMusicLine } from '@/types/music';

export interface ScriptHeaderMeta {
  name?: string;
  version?: string;
  author?: string;
  description?: string;
  updateUrl?: string;
  homepage?: string;
}

export type DetectedSourcePayload =
  | {
      kind: 'qingmusic';
      meta: ScriptHeaderMeta;
      lines: QingMusicLine[];
      rawCode: string;
    }
  | {
      kind: 'subscription';
      meta: ScriptHeaderMeta;
      urls: Array<{ url: string; name?: string }>;
      rawCode: string;
    }
  | {
      kind: 'lx';
      meta: ScriptHeaderMeta;
      rawCode: string;
    }
  | {
      kind: 'musicfree';
      meta: ScriptHeaderMeta;
      rawCode: string;
    };

/** 去除 UTF-8 BOM 并规整换行 */
export function normalizeSourceText(raw: string): string {
  return raw.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').trim();
}

/** 提取脚本或 JSON 顶部的 JSDoc 注释元信息（@name / @version / @author / @description / @update_url） */
export function extractHeaderMeta(raw: string): ScriptHeaderMeta {
  const head = raw.slice(0, 4000);
  const readTag = (tag: string): string | undefined => {
    const regex = new RegExp(`@${tag}\\s+([^\\n*]+)`, 'i');
    const match = head.match(regex);
    return match ? match[1].trim() : undefined;
  };
  return {
    name: readTag('name'),
    version: readTag('version'),
    author: readTag('author'),
    description: readTag('description'),
    updateUrl: readTag('update_url') || readTag('updateUrl'),
    homepage: readTag('homepage'),
  };
}

/**
 * 字符串感知的 JSON 注释剥离器：
 * 安全移除 JSON 字符串外部的 `/* ... *\/` 与 `// ...` 注释以及尾随逗号，
 * 绝不会误伤 URL 内部的 `https://`！
 */
export function stripJsonComments(input: string): string {
  let out = '';
  let inString = false;
  let escaped = false;
  let i = 0;

  while (i < input.length) {
    const ch = input[i];
    const next = input[i + 1];

    if (inString) {
      out += ch;
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      i += 1;
      continue;
    }

    if (ch === '"') {
      inString = true;
      out += ch;
      i += 1;
      continue;
    }

    // 块注释 /* ... */
    if (ch === '/' && next === '*') {
      i += 2;
      while (i < input.length && !(input[i] === '*' && input[i + 1] === '/')) {
        i += 1;
      }
      i += 2;
      continue;
    }

    // 行注释 // ...
    if (ch === '/' && next === '/') {
      i += 2;
      while (i < input.length && input[i] !== '\n') {
        i += 1;
      }
      continue;
    }

    out += ch;
    i += 1;
  }

  // 移除对象或数组中的尾随逗号
  return out.replace(/,\s*([}\]])/g, '$1').trim();
}

function tryParseJsonWithComments(raw: string): unknown | null {
  const cleaned = stripJsonComments(raw);
  if (!cleaned.startsWith('{') && !cleaned.startsWith('[')) {
    return null;
  }
  try {
    return JSON.parse(cleaned);
  } catch {
    return null;
  }
}

/**
 * 自动识别用户导入的任意音源/插件内容：
 * 1. 青听音源配置（含顶部 JSDoc 注释与 lines 数组，如 QingMusic/music.json）
 * 2. 订阅清单 JSON（plugins / sources / data 数组）
 * 3. LX Music v2 自定义音源脚本（如 changqing/latest.js）
 * 4. MusicFree JS 插件（module.exports）
 */
export function detectSourcePayload(rawInput: string, fallbackName?: string): DetectedSourcePayload {
  const rawCode = normalizeSourceText(rawInput);
  if (!rawCode) {
    throw new Error('音源内容为空，请检查链接或文件内容');
  }

  // 防止导入了 404/防盗链 HTML 页面
  if (/^<!doctype\s+html|^<html[\s>]/i.test(rawCode)) {
    throw new Error('目标地址返回的是网页 HTML 而非音源脚本或 JSON，请检查直链地址（如 GitHub 请使用 raw.githubusercontent.com）');
  }

  const meta = extractHeaderMeta(rawCode);
  if (!meta.name && fallbackName) {
    meta.name = fallbackName;
  }

  // 1. 尝试按带注释的 JSON 解析
  const parsedJson = tryParseJsonWithComments(rawCode);
  if (parsedJson !== null) {
    // 1a. 青听音源配置：{ lines: [...] }
    if (
      typeof parsedJson === 'object' &&
      !Array.isArray(parsedJson) &&
      Array.isArray((parsedJson as { lines?: unknown }).lines)
    ) {
      const obj = parsedJson as {
        name?: string;
        version?: string;
        author?: string;
        description?: string;
        lines: Array<Record<string, unknown>>;
      };
      const lines: QingMusicLine[] = obj.lines
        .filter((item) => item && typeof item.id === 'string')
        .map((item) => ({
          id: String(item.id).toLowerCase(),
          name: String(item.name || item.id),
          enabled: item.enabled !== false,
          searchApi: typeof item.searchApi === 'string' ? item.searchApi : undefined,
          detailApi: typeof item.detailApi === 'string' ? item.detailApi : undefined,
          levels: Array.isArray(item.levels) ? item.levels.map(String) : undefined,
        }));

      if (lines.length === 0) {
        throw new Error('青听配置文件中未找到有效的音源线路（lines）');
      }

      return {
        kind: 'qingmusic',
        meta: {
          name: meta.name || obj.name || fallbackName || '青听多线路音源',
          version: meta.version || obj.version || '1.0.0',
          author: meta.author || obj.author || 'QingMusic',
          description: meta.description || obj.description || `包含 ${lines.length} 条平台音源线路`,
          updateUrl: meta.updateUrl,
        },
        lines,
        rawCode,
      };
    }

    // 1b. 订阅清单 JSON（plugins / sources / data / list / 根数组）
    const candidateArray = Array.isArray(parsedJson)
      ? parsedJson
      : typeof parsedJson === 'object'
        ? ((parsedJson as Record<string, unknown>).plugins ||
            (parsedJson as Record<string, unknown>).sources ||
            (parsedJson as Record<string, unknown>).data ||
            (parsedJson as Record<string, unknown>).list)
        : null;

    if (Array.isArray(candidateArray)) {
      const urls = candidateArray
        .map((item) => {
          if (typeof item === 'string' && /^https?:\/\//i.test(item)) {
            return { url: item };
          }
          if (item && typeof item === 'object') {
            const rec = item as Record<string, unknown>;
            const u = rec.url || rec.src || rec.scriptUrl || rec.link;
            if (typeof u === 'string' && /^https?:\/\//i.test(u)) {
              return {
                url: u,
                name: typeof rec.name === 'string' ? rec.name : undefined,
              };
            }
          }
          return null;
        })
        .filter((x): x is { url: string; name?: string } => x !== null);

      if (urls.length > 0) {
        return {
          kind: 'subscription',
          meta,
          urls,
          rawCode,
        };
      }
    }

    throw new Error('已识别为 JSON，但既不包含青听 lines 线路配置，也不包含有效的插件订阅列表');
  }

  // 2. 识别 JS 脚本类型：先精准识别 MusicFree CommonJS/Webpack/ES 插件，再识别 LX Music v2
  const hasExplicitLx =
    /\bglobalThis\.lx\b|\bwindow\.lx\b|\blx\.EVENT_NAMES\b|\blx\.request\b|\blx\.send\b/.test(rawCode) ||
    (/globalThis/.test(rawCode) && /['"]inited['"]/.test(rawCode) && /['"]musicUrl['"]/.test(rawCode));

  const looksLikeMusicFree =
    !hasExplicitLx &&
    (/\bmodule\.exports\b|module\[['"]exports['"]\]|\bexports\.default\b|\bexports\.platform\b|\bexports\.search\b|\bexports\.getMediaSource\b/.test(
      rawCode,
    ) ||
      (/\bgetMediaSource\b/.test(rawCode) && /\bplatform\b/.test(rawCode)));

  if (looksLikeMusicFree) {
    return {
      kind: 'musicfree',
      meta: {
        ...meta,
        name: meta.name || fallbackName || 'MusicFree 音源插件',
        version: meta.version || '1.0.0',
        author: meta.author || '第三方插件作者',
        description: meta.description || 'MusicFree 规范 JS 音源插件',
      },
      rawCode,
    };
  }

  const looksLikeLx =
    hasExplicitLx ||
    /\bEVENT_NAMES\b/.test(rawCode) ||
    (/@update_url/i.test(rawCode) && !/\bmodule\.exports\b/.test(rawCode));

  if (looksLikeLx) {
    return {
      kind: 'lx',
      meta: {
        ...meta,
        name: meta.name || fallbackName || 'LX 自定义音源',
        version: meta.version || '1.0.0',
        author: meta.author || '第三方源作者',
        description: meta.description || 'LX Music v2 自定义音源脚本',
      },
      rawCode,
    };
  }

  // 兜底：若存在 @name 注释的混淆 JS（许多 LX 混淆源隐藏了明文关键字），优先按 LX v2 尝试执行
  if (meta.name || /function\s*\(|=>|\bconst\b|\bvar\b/.test(rawCode)) {
    return {
      kind: 'lx',
      meta: {
        ...meta,
        name: meta.name || fallbackName || '自定义 JS 音源',
        version: meta.version || '1.0.0',
        author: meta.author || '未知作者',
        description: meta.description || '自定义 JavaScript 音源脚本',
      },
      rawCode,
    };
  }

  throw new Error('无法识别该音源格式，请确认文件为 LX Music (.js)、MusicFree (.js/.json) 或青听配置 (music.json)');
}
