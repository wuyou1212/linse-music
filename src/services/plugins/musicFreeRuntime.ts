import CryptoJS from 'crypto-js';
import * as cheerio from 'cheerio';
import he from 'he';
import dayjs from 'dayjs';
import qs from 'qs';
import bigInt from 'big-integer';
import { httpRequest } from '@/services/httpBridge';
import type { MusicTrack, QualityLevel, StreamResolution } from '@/types/music';

interface MusicFreeModule {
  platform?: string;
  version?: string;
  author?: string;
  description?: string;
  srcUrl?: string;
  userVariables?: Array<{ key: string; name?: string; hint?: string }>;
  supportedSearchType?: string[];
  search?: (
    query: string,
    page: number,
    type: string,
  ) => Promise<unknown>;
  getMediaSource?: (
    musicItem: Record<string, unknown>,
    quality?: string,
  ) => Promise<unknown>;
  getMusicInfo?: (
    musicItem: Record<string, unknown>,
  ) => Promise<Record<string, unknown> | null>;
  getLyric?: (
    musicItem: Record<string, unknown>,
  ) => Promise<{ rawLrc?: string; translation?: string } | null>;
  getTopLists?: () => Promise<Array<Record<string, unknown>>>;
  getTopListDetail?: (
    topListItem: Record<string, unknown>,
  ) => Promise<{ musicList?: Array<Record<string, unknown>> }>;
  importMusicSheet?: (urlLike: string) => Promise<Array<Record<string, unknown>>>;
}

interface LoadedMusicFreeInstance {
  pluginId: string;
  mod: MusicFreeModule;
  userVariables: Record<string, string>;
}

const loadedMusicFree = new Map<string, LoadedMusicFreeInstance>();

function normalizeMediaUrl(u: unknown): string | undefined {
  if (typeof u !== 'string') return undefined;
  const trimmed = u.trim();
  if (!trimmed) return undefined;
  if (trimmed.startsWith('//')) return `https:${trimmed}`;
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  return undefined;
}

function parseFlexibleDuration(raw: unknown): number {
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    return raw > 10000 ? Math.round(raw / 1000) : Math.round(raw);
  }
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (/^\d+(\.\d+)?$/.test(trimmed)) {
      const n = Number(trimmed);
      return n > 10000 ? Math.round(n / 1000) : Math.round(n);
    }
    const parts = trimmed.split(':').map((p) => Number(p));
    if (parts.length === 2 && parts.every(Number.isFinite)) {
      return Math.round(parts[0] * 60 + parts[1]);
    }
    if (parts.length === 3 && parts.every(Number.isFinite)) {
      return Math.round(parts[0] * 3600 + parts[1] * 60 + parts[2]);
    }
  }
  return 0;
}

/** 将请求配置中的 headers 安全扁平化合并（兼容 axios.defaults.headers.common/get/post） */
function mergeAxiosHeaders(
  baseDefaults: Record<string, unknown> | undefined,
  cfgHeaders: unknown,
  method: string,
): Record<string, string> {
  const out: Record<string, string> = {};
  const applyObj = (obj: unknown) => {
    if (!obj || typeof obj !== 'object') return;
    for (const [k, v] of Object.entries(obj as Record<string, unknown>)) {
      if (v === undefined || v === null || typeof v === 'object') continue;
      out[k] = String(v);
    }
  };
  if (baseDefaults && typeof baseDefaults === 'object') {
    applyObj((baseDefaults as Record<string, unknown>).common);
    applyObj((baseDefaults as Record<string, unknown>)[method.toLowerCase()]);
    applyObj(baseDefaults);
  }
  applyObj(cfgHeaders);
  return out;
}

function base64ToArrayBuffer(b64: string): ArrayBuffer {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
  return bytes.buffer;
}

/** 为 MusicFree 插件构造高兼容 axios 适配器（兼容 default/interceptors/URLSearchParams/arraybuffer/协议相对 URL） */
function createAxiosShim() {
  const defaultHeaders: Record<string, unknown> = { common: {}, get: {}, post: {} };

  async function requestImpl(
    configOrUrl: string | Record<string, unknown>,
    extra?: Record<string, unknown>,
    instanceDefaults?: Record<string, unknown>,
  ) {
    const mergedCfg: Record<string, unknown> =
      typeof configOrUrl === 'string'
        ? { ...(instanceDefaults || {}), url: configOrUrl, ...(extra || {}) }
        : { ...(instanceDefaults || {}), ...configOrUrl, ...(extra || {}) };

    let finalUrl = String(mergedCfg.url || '').trim();
    if (finalUrl.startsWith('//')) {
      finalUrl = `https:${finalUrl}`;
    }
    const baseURL = String(mergedCfg.baseURL || '').trim();
    if (baseURL && !/^https?:\/\//i.test(finalUrl)) {
      const cleanBase = baseURL.startsWith('//') ? `https:${baseURL}` : baseURL;
      finalUrl = `${cleanBase.replace(/\/$/, '')}/${finalUrl.replace(/^\//, '')}`;
    }

    if (mergedCfg.params && typeof mergedCfg.params === 'object') {
      let serialized = '';
      const serializer = mergedCfg.paramsSerializer as
        | ((p: Record<string, unknown>) => string)
        | { serialize?: (p: Record<string, unknown>) => string }
        | undefined;
      if (typeof serializer === 'function') {
        serialized = serializer(mergedCfg.params as Record<string, unknown>);
      } else if (serializer && typeof serializer.serialize === 'function') {
        serialized = serializer.serialize(mergedCfg.params as Record<string, unknown>);
      } else if (mergedCfg.params instanceof URLSearchParams) {
        serialized = mergedCfg.params.toString();
      } else {
        serialized = qs.stringify(mergedCfg.params as Record<string, unknown>, {
          arrayFormat: 'repeat',
        });
      }
      if (serialized) {
        finalUrl += (finalUrl.includes('?') ? '&' : '?') + serialized;
      }
    }

    const method = String(mergedCfg.method || 'GET').toUpperCase() as
      | 'GET'
      | 'POST'
      | 'PUT'
      | 'DELETE'
      | 'HEAD'
      | 'PATCH';

    const headers = mergeAxiosHeaders(
      (instanceDefaults?.headers as Record<string, unknown> | undefined) || defaultHeaders,
      mergedCfg.headers,
      method,
    );

    let bodyStr: string | undefined;
    if (mergedCfg.data !== undefined && mergedCfg.data !== null) {
      if (typeof mergedCfg.data === 'string') {
        bodyStr = mergedCfg.data;
      } else if (mergedCfg.data instanceof URLSearchParams) {
        bodyStr = mergedCfg.data.toString();
        if (!Object.keys(headers).some((k) => k.toLowerCase() === 'content-type')) {
          headers['Content-Type'] = 'application/x-www-form-urlencoded';
        }
      } else {
        const ct =
          Object.entries(headers).find(([k]) => k.toLowerCase() === 'content-type')?.[1] || '';
        if (ct.toLowerCase().includes('x-www-form-urlencoded')) {
          bodyStr = qs.stringify(mergedCfg.data as Record<string, unknown>);
        } else {
          bodyStr = JSON.stringify(mergedCfg.data);
          if (!ct) headers['Content-Type'] = 'application/json';
        }
      }
    }

    const wantsBinary =
      mergedCfg.responseType === 'arraybuffer' || mergedCfg.responseType === 'blob';

    const resp = await httpRequest({
      url: finalUrl,
      method,
      headers,
      body: bodyStr,
      responseType: wantsBinary ? 'base64' : 'text',
      timeout: typeof mergedCfg.timeout === 'number' ? Math.max(4000, Math.min(mergedCfg.timeout, 12000)) : 9000,
    });

    let data: unknown = resp.body;
    if (wantsBinary) {
      data = base64ToArrayBuffer(resp.body);
    } else if (mergedCfg.responseType !== 'text') {
      const cleaned = resp.body.replace(/^\uFEFF/, '').trim();
      if (
        (cleaned.startsWith('{') && cleaned.endsWith('}')) ||
        (cleaned.startsWith('[') && cleaned.endsWith(']'))
      ) {
        try {
          data = JSON.parse(cleaned);
        } catch {
          data = resp.body;
        }
      }
    }

    return {
      status: resp.status,
      statusText: resp.statusText || 'OK',
      headers: resp.headers,
      data,
      config: mergedCfg,
      request: { responseURL: resp.url },
    };
  }

  const makeInterceptors = () => ({
    request: { use: () => 0, eject: () => {} },
    response: { use: () => 0, eject: () => {} },
  });

  const buildInstance = (defaults?: Record<string, unknown>) => {
    const inst = (cfg: string | Record<string, unknown>, extra?: Record<string, unknown>) =>
      requestImpl(cfg, extra, defaults);
    return Object.assign(inst, {
      request: (cfg: Record<string, unknown>) => requestImpl(cfg, undefined, defaults),
      get: (url: string, cfg?: Record<string, unknown>) =>
        requestImpl({ ...(cfg || {}), url, method: 'GET' }, undefined, defaults),
      post: (url: string, data?: unknown, cfg?: Record<string, unknown>) =>
        requestImpl({ ...(cfg || {}), url, data, method: 'POST' }, undefined, defaults),
      put: (url: string, data?: unknown, cfg?: Record<string, unknown>) =>
        requestImpl({ ...(cfg || {}), url, data, method: 'PUT' }, undefined, defaults),
      patch: (url: string, data?: unknown, cfg?: Record<string, unknown>) =>
        requestImpl({ ...(cfg || {}), url, data, method: 'PATCH' }, undefined, defaults),
      delete: (url: string, cfg?: Record<string, unknown>) =>
        requestImpl({ ...(cfg || {}), url, method: 'DELETE' }, undefined, defaults),
      head: (url: string, cfg?: Record<string, unknown>) =>
        requestImpl({ ...(cfg || {}), url, method: 'HEAD' }, undefined, defaults),
      interceptors: makeInterceptors(),
      defaults: { headers: { ...defaultHeaders, ...((defaults?.headers as object) || {}) } },
    });
  };

  const axiosFn = Object.assign(buildInstance(), {
    create: (defaults?: Record<string, unknown>) => buildInstance(defaults),
    isAxiosError: (err: unknown) => Boolean(err && (err as { isAxiosError?: boolean }).isAxiosError),
    CancelToken: { source: () => ({ token: {}, cancel: () => {} }) },
  });
  (axiosFn as unknown as Record<string, unknown>).default = axiosFn;
  (axiosFn as unknown as Record<string, unknown>).__esModule = true;

  return axiosFn;
}

const axiosShim = createAxiosShim();

/** 为插件提供通过原生 httpBridge 转发的免跨域 fetch */
function createSandboxedFetch() {
  return async (input: string | URL | Request, init?: RequestInit) => {
    const url =
      typeof input === 'string'
        ? input
        : input instanceof URL
          ? input.toString()
          : input.url;
    const headers: Record<string, string> = {};
    if (init?.headers) {
      if (init.headers instanceof Headers) {
        init.headers.forEach((v, k) => {
          headers[k] = v;
        });
      } else if (Array.isArray(init.headers)) {
        for (const [k, v] of init.headers) headers[k] = v;
      } else {
        for (const [k, v] of Object.entries(init.headers)) {
          if (v !== undefined) headers[k] = String(v);
        }
      }
    }
    const method = (init?.method || 'GET').toUpperCase() as
      | 'GET'
      | 'POST'
      | 'PUT'
      | 'DELETE'
      | 'HEAD'
      | 'PATCH';
    const body =
      typeof init?.body === 'string'
        ? init.body
        : init?.body instanceof URLSearchParams
          ? init.body.toString()
          : undefined;
    const res = await httpRequest({ url, method, headers, body, timeout: 9000 });
    return {
      ok: res.status >= 200 && res.status < 300,
      status: res.status,
      statusText: res.statusText || '',
      url: res.url,
      headers: new Headers(
        Object.entries(res.headers).map(
          ([k, v]) => [k, Array.isArray(v) ? v.join(', ') : String(v)] as [string, string],
        ),
      ),
      text: async () => res.body,
      json: async () => JSON.parse(res.body.replace(/^\uFEFF/, '')),
    };
  };
}

const sandboxedFetch = createSandboxedFetch();

/** 真正基于 Uint8Array 的 Node Buffer 兼容实现（支持下标访问、concat、alloc、toString） */
function createBufferPolyfill() {
  const attachMethods = (bytes: Uint8Array) => {
    const buf = bytes as Uint8Array & {
      toString: (encoding?: string) => string;
    };
    Object.defineProperty(buf, 'toString', {
      value(outEnc: string = 'utf8') {
        const e = outEnc.toLowerCase();
        if (e === 'base64') {
          let bin = '';
          for (let i = 0; i < buf.length; i += 1) bin += String.fromCharCode(buf[i]);
          return btoa(bin);
        }
        if (e === 'hex') {
          return Array.from(buf, (b) => b.toString(16).padStart(2, '0')).join('');
        }
        if (e === 'latin1' || e === 'binary') {
          let s = '';
          for (let i = 0; i < buf.length; i += 1) s += String.fromCharCode(buf[i]);
          return s;
        }
        return new TextDecoder('utf-8').decode(buf);
      },
      configurable: true,
      writable: true,
    });
    return buf;
  };

  return {
    from(input: unknown, encoding: string = 'utf8') {
      if (input instanceof Uint8Array) return attachMethods(new Uint8Array(input));
      if (input instanceof ArrayBuffer) return attachMethods(new Uint8Array(input));
      if (Array.isArray(input)) return attachMethods(new Uint8Array(input));
      const str = String(input ?? '');
      const enc = encoding.toLowerCase();
      let bytes: Uint8Array;
      if (enc === 'base64') {
        const bin = atob(str);
        bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
      } else if (enc === 'hex') {
        const clean = str.replace(/[^0-9a-f]/gi, '');
        bytes = new Uint8Array(clean.length / 2);
        for (let i = 0; i < bytes.length; i += 1) {
          bytes[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
        }
      } else if (enc === 'latin1' || enc === 'binary') {
        bytes = new Uint8Array(str.length);
        for (let i = 0; i < str.length; i += 1) bytes[i] = str.charCodeAt(i) & 0xff;
      } else {
        bytes = new TextEncoder().encode(str);
      }
      return attachMethods(bytes);
    },
    alloc(size: number, fill = 0) {
      const b = new Uint8Array(Math.max(0, size));
      if (fill) b.fill(fill);
      return attachMethods(b);
    },
    concat(list: Uint8Array[]) {
      const total = list.reduce((acc, item) => acc + item.length, 0);
      const out = new Uint8Array(total);
      let offset = 0;
      for (const item of list) {
        out.set(item, offset);
        offset += item.length;
      }
      return attachMethods(out);
    },
    isBuffer(obj: unknown) {
      return obj instanceof Uint8Array;
    },
    byteLength(str: string) {
      return new TextEncoder().encode(String(str)).length;
    },
  };
}

const BufferShim = createBufferPolyfill();

/** 轻量 Node crypto 兼容层（供部分 MusicFree 插件调用 createHash/createHmac/randomBytes） */
function createNodeCryptoShim() {
  const hashAlgo = (alg: string) => {
    const a = alg.toLowerCase().replace(/[^a-z0-9]/g, '');
    if (a === 'sha256') return CryptoJS.SHA256;
    if (a === 'sha1') return CryptoJS.SHA1;
    if (a === 'sha512') return CryptoJS.SHA512;
    return CryptoJS.MD5;
  };
  const hmacAlgo = (alg: string) => {
    const a = alg.toLowerCase().replace(/[^a-z0-9]/g, '');
    if (a === 'sha256') return CryptoJS.HmacSHA256;
    if (a === 'sha1') return CryptoJS.HmacSHA1;
    return CryptoJS.HmacMD5;
  };
  return {
    createHash(alg: string) {
      let acc = '';
      return {
        update(data: string | Uint8Array) {
          acc += typeof data === 'string' ? data : new TextDecoder().decode(data);
          return this;
        },
        digest(enc: string = 'hex') {
          const wa = hashAlgo(alg)(acc);
          if (enc === 'base64') return wa.toString(CryptoJS.enc.Base64);
          return wa.toString(CryptoJS.enc.Hex);
        },
      };
    },
    createHmac(alg: string, key: string) {
      let acc = '';
      return {
        update(data: string | Uint8Array) {
          acc += typeof data === 'string' ? data : new TextDecoder().decode(data);
          return this;
        },
        digest(enc: string = 'hex') {
          const wa = hmacAlgo(alg)(acc, key);
          if (enc === 'base64') return wa.toString(CryptoJS.enc.Base64);
          return wa.toString(CryptoJS.enc.Hex);
        },
      };
    },
    randomBytes(n: number) {
      const arr = new Uint8Array(n);
      crypto.getRandomValues(arr);
      return BufferShim.from(arr);
    },
  };
}

const nodeCryptoShim = createNodeCryptoShim();

/** 为 CommonJS / ES 转译模块同时挂接 default 导出，杜绝 require('xxx').default 报错 */
function withDefaultExport<T extends object>(mod: T): T & { default: T } {
  if ('default' in mod) return mod as T & { default: T };
  return Object.assign(Object.create(Object.getPrototypeOf(mod)), mod, { default: mod });
}

const wrappedCheerio = withDefaultExport({ ...cheerio });
const wrappedCryptoJs = withDefaultExport(CryptoJS);
const wrappedHe = withDefaultExport(he);
const wrappedQs = withDefaultExport(qs);
const wrappedDayjs = Object.assign((...args: Parameters<typeof dayjs>) => dayjs(...args), dayjs, {
  default: dayjs,
});
const wrappedBigInt = Object.assign((...args: Parameters<typeof bigInt>) => bigInt(...args), bigInt, {
  default: bigInt,
});

/** 加载并实例化一个 MusicFree 规范 JS 插件（注入完整兼容依赖，适配元力/小芸等全部社区插件） */
export function loadMusicFreePlugin(
  pluginId: string,
  rawCode: string,
  userVariables: Record<string, string> = {},
): {
  platform: string;
  version: string;
  author: string;
  description: string;
  userVariableSpecs: Array<{ key: string; name?: string; hint?: string }>;
} {
  const moduleObj: { exports: unknown } = { exports: {} };
  const env = {
    getUserVariables: () => ({ ...(loadedMusicFree.get(pluginId)?.userVariables || userVariables) }),
    os: 'android',
    appVersion: '0.6.0',
  };

  const requireFn = (modName: string): unknown => {
    const clean = modName.replace(/^node:/, '');
    switch (clean) {
      case 'axios':
        return axiosShim;
      case 'cheerio':
        return wrappedCheerio;
      case 'crypto-js':
        return wrappedCryptoJs;
      case 'he':
        return wrappedHe;
      case 'dayjs':
      case 'moment':
        return wrappedDayjs;
      case 'qs':
      case 'querystring':
        return wrappedQs;
      case 'big-integer':
        return wrappedBigInt;
      case 'buffer':
        return { Buffer: BufferShim, default: { Buffer: BufferShim } };
      case 'crypto':
        return nodeCryptoShim;
      case 'url':
        return { URL, URLSearchParams };
      case 'util':
        return { TextEncoder, TextDecoder };
      case '@react-native-cookies/cookies':
        return {
          default: {
            get: async () => ({}),
            set: async () => true,
            clearAll: async () => true,
          },
          get: async () => ({}),
          set: async () => true,
          clearAll: async () => true,
        };
      default:
        throw new Error(`MusicFree 沙箱暂不支持模块: ${modName}`);
    }
  };

  const processShim = { env: {} };

  try {
    // 不可强加 "use strict"，兼容经过混淆打包的社区 MusicFree 插件（如元力/小芸等）
    const fn = new Function(
      'module',
      'exports',
      'require',
      'env',
      'Buffer',
      'process',
      'global',
      'fetch',
      rawCode,
    );
    fn(
      moduleObj,
      moduleObj.exports,
      requireFn,
      env,
      BufferShim,
      processShim,
      globalThis,
      sandboxedFetch,
    );
  } catch (err) {
    throw new Error(
      `MusicFree 插件执行失败：${err instanceof Error ? err.message : String(err)}`,
    );
  }

  let rawExported = moduleObj.exports as Record<string, unknown> | undefined;
  // 兼容 Babel / Rollup / TypeScript 的 module.exports = { __esModule: true, default: {...} }
  if (
    rawExported &&
    typeof rawExported === 'object' &&
    rawExported.default &&
    typeof rawExported.default === 'object'
  ) {
    rawExported = rawExported.default as Record<string, unknown>;
  }
  if (!rawExported || typeof rawExported !== 'object') {
    throw new Error('MusicFree 插件未通过 module.exports 导出有效对象');
  }

  const exported = rawExported as unknown as MusicFreeModule;
  const platform = String(exported.platform || 'MusicFree 插件').trim();
  loadedMusicFree.set(pluginId, {
    pluginId,
    mod: exported,
    userVariables: { ...userVariables },
  });

  return {
    platform,
    version: String(exported.version || '1.0.0'),
    author: String(exported.author || '第三方插件作者'),
    description: String(exported.description || `${platform} 音源插件`),
    userVariableSpecs: Array.isArray(exported.userVariables) ? exported.userVariables : [],
  };
}

export function updateMusicFreeUserVariables(
  pluginId: string,
  vars: Record<string, string>,
): void {
  const inst = loadedMusicFree.get(pluginId);
  if (inst) {
    inst.userVariables = { ...vars };
  }
}

export function unloadMusicFreePlugin(pluginId: string): void {
  loadedMusicFree.delete(pluginId);
}

export function isMusicFreeLoaded(pluginId: string): boolean {
  return loadedMusicFree.has(pluginId);
}

export async function searchMusicFreePlugin(
  pluginId: string,
  sourceName: string,
  query: string,
  page = 1,
): Promise<MusicTrack[]> {
  const inst = loadedMusicFree.get(pluginId);
  if (!inst || typeof inst.mod.search !== 'function') return [];

  const res = await Promise.race([
    inst.mod.search(query, page, 'music'),
    new Promise<null>((_, reject) => setTimeout(() => reject(new Error('插件搜索超时')), 7500)),
  ]);

  let rows: Array<Record<string, unknown>> = [];
  if (Array.isArray(res)) {
    rows = res as Array<Record<string, unknown>>;
  } else if (res && typeof res === 'object') {
    const rec = res as Record<string, unknown>;
    if (Array.isArray(rec.data)) rows = rec.data as Array<Record<string, unknown>>;
    else if (Array.isArray(rec.list)) rows = rec.list as Array<Record<string, unknown>>;
    else if (Array.isArray(rec.songs)) rows = rec.songs as Array<Record<string, unknown>>;
  }

  return rows.map((item, idx) => {
    const rawId = String(item.id ?? item.bvid ?? item.songmid ?? item.mid ?? `${Date.now()}_${idx}`);
    const durationSec = parseFlexibleDuration(item.duration ?? item.interval);
    const artist =
      typeof item.artist === 'string' && item.artist.trim()
        ? item.artist.trim()
        : typeof item.singer === 'string' && item.singer.trim()
          ? item.singer.trim()
          : Array.isArray(item.artists)
            ? (item.artists as Array<{ name?: string }>)
                .map((a) => (typeof a === 'string' ? a : a?.name))
                .filter(Boolean)
                .join(' / ') || '未知艺人'
            : '未知艺人';

    const artworkUrl = normalizeMediaUrl(
      item.artwork || item.pic || item.picUrl || item.coverImg || item.img,
    );
    const inlineDirect = !inst.mod.getMediaSource ? normalizeMediaUrl(item.url) : undefined;

    return {
      id: `${pluginId}:${rawId}`,
      rawId,
      sourceId: pluginId,
      platform: pluginId,
      sourceName,
      title: String(item.title || item.name || item.songname || '未知曲目').trim(),
      artist,
      album: String(item.album || item.albumName || item.albumname || '').trim(),
      durationSec,
      artworkUrl,
      directUrl: inlineDirect,
      extra: { musicFreeItem: item },
    };
  });
}

function extractMediaSourceOutput(
  res: unknown,
  sourceName: string,
  quality: QualityLevel,
): StreamResolution | null {
  if (!res) return null;
  if (typeof res === 'string') {
    const u = normalizeMediaUrl(res);
    return u ? { url: u, quality, resolvedBy: sourceName } : null;
  }
  if (typeof res === 'object') {
    const obj = res as Record<string, unknown>;
    const nested = obj.data && typeof obj.data === 'object' ? (obj.data as Record<string, unknown>) : null;
    const rawUrl = obj.url || obj.playUrl || nested?.url || nested?.playUrl;
    const u = normalizeMediaUrl(rawUrl);
    if (u) {
      const headers: Record<string, string> = {};
      const srcHeaders = (obj.headers || nested?.headers) as Record<string, unknown> | undefined;
      if (srcHeaders && typeof srcHeaders === 'object') {
        for (const [k, v] of Object.entries(srcHeaders)) {
          if (v !== undefined && v !== null) headers[k] = String(v);
        }
      }
      const ua = obj.userAgent || nested?.userAgent;
      if (typeof ua === 'string' && ua && !headers['User-Agent']) {
        headers['User-Agent'] = ua;
      }
      return {
        url: u,
        headers: Object.keys(headers).length > 0 ? headers : undefined,
        quality,
        resolvedBy: sourceName,
      };
    }
  }
  return null;
}

export async function resolveMusicFreeUrl(
  pluginId: string,
  sourceName: string,
  track: MusicTrack,
  preferredQuality: QualityLevel,
): Promise<StreamResolution | null> {
  const inst = loadedMusicFree.get(pluginId);
  if (!inst) return null;

  let mfItem: Record<string, unknown> = (track.extra?.musicFreeItem as Record<string, unknown>) || {
    id: track.rawId,
    title: track.title,
    artist: track.artist,
    album: track.album,
    artwork: track.artworkUrl,
  };

  if (typeof inst.mod.getMediaSource === 'function') {
    const qualityMap: Record<QualityLevel, string[]> = {
      flac24bit: ['super', 'standard'],
      flac: ['super', 'standard'],
      '320k': ['high', 'standard'],
      '128k': ['standard', 'low'],
    };

    const tryResolve = async (itemObj: Record<string, unknown>) => {
      for (const q of qualityMap[preferredQuality] || ['high', 'standard']) {
        try {
          const res = await Promise.race([
            inst.mod.getMediaSource!(itemObj, q),
            new Promise<null>((_, reject) =>
              setTimeout(() => reject(new Error('MF_TIMEOUT')), 5500),
            ),
          ]);
          const parsed = extractMediaSourceOutput(res, sourceName, preferredQuality);
          if (parsed) return parsed;
        } catch (err) {
          if (err instanceof Error && err.message === 'MF_TIMEOUT') {
            break;
          }
        }
      }
      return null;
    };

    const first = await tryResolve(mfItem);
    if (first) return first;

    // 部分插件需先通过 getMusicInfo 补齐加密字段后再调 getMediaSource
    if (typeof inst.mod.getMusicInfo === 'function') {
      try {
        const enriched = await inst.mod.getMusicInfo(mfItem);
        if (enriched && typeof enriched === 'object') {
          mfItem = { ...mfItem, ...enriched };
          const second = await tryResolve(mfItem);
          if (second) return second;
        }
      } catch {
        // ignore
      }
    }
  }

  // 若插件搜索结果项本身已携带直链 url，作为兜底直接返回
  const inlineUrl = normalizeMediaUrl(mfItem.url);
  if (inlineUrl) {
    return {
      url: inlineUrl,
      quality: preferredQuality,
      resolvedBy: sourceName,
    };
  }

  return null;
}

export async function getMusicFreeLyric(
  pluginId: string,
  track: MusicTrack,
): Promise<{ rawLrc?: string; translation?: string } | null> {
  const inst = loadedMusicFree.get(pluginId);
  if (!inst || typeof inst.mod.getLyric !== 'function') return null;
  const mfItem = (track.extra?.musicFreeItem as Record<string, unknown>) || {
    id: track.rawId,
    title: track.title,
    artist: track.artist,
  };
  try {
    return await inst.mod.getLyric(mfItem);
  } catch {
    return null;
  }
}

export async function importSheetViaMusicFree(
  urlLike: string,
): Promise<{ tracks: MusicTrack[]; provider: string } | null> {
  for (const [pluginId, inst] of loadedMusicFree.entries()) {
    if (typeof inst.mod.importMusicSheet !== 'function') continue;
    try {
      const items = await inst.mod.importMusicSheet(urlLike);
      if (Array.isArray(items) && items.length > 0) {
        const provider = String(inst.mod.platform || pluginId);
        const tracks: MusicTrack[] = items.map((item, idx) => {
          const rawId = String(item.id ?? `${Date.now()}_${idx}`);
          return {
            id: `${pluginId}:${rawId}`,
            rawId,
            sourceId: pluginId,
            platform: pluginId,
            sourceName: provider,
            title: String(item.title || item.name || '未知曲目'),
            artist: String(item.artist || item.singer || '未知艺人'),
            album: String(item.album || ''),
            durationSec: parseFlexibleDuration(item.duration),
            artworkUrl: normalizeMediaUrl(item.artwork || item.pic || item.coverImg),
            extra: { musicFreeItem: item },
          };
        });
        return { tracks, provider };
      }
    } catch {
      // 尝试下一个支持歌单导入的插件
    }
  }
  return null;
}
