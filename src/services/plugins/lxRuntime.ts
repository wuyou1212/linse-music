import CryptoJS from 'crypto-js';
import qs from 'qs';
import { httpRequest } from '@/services/httpBridge';
import type { QualityLevel } from '@/types/music';

export interface LxSourceDeclaration {
  name?: string;
  type: 'music';
  actions: string[];
  qualitys: string[];
}

export interface LxInitPayload {
  status: boolean;
  openDevTools?: boolean;
  sources: Record<string, LxSourceDeclaration>;
}

export interface LxRequestEvent {
  source: string;
  action: 'musicUrl' | 'lyric' | 'pic' | string;
  info: {
    type?: string;
    musicInfo: Record<string, unknown>;
  };
}

type LxRequestHandler = (event: LxRequestEvent) => Promise<unknown> | unknown;

interface LoadedLxInstance {
  pluginId: string;
  sources: Record<string, LxSourceDeclaration>;
  requestHandler: LxRequestHandler | null;
}

const loadedLxInstances = new Map<string, LoadedLxInstance>();

const EVENT_NAMES = {
  inited: 'inited',
  request: 'request',
  updateAlert: 'updateAlert',
} as const;

/** 将 Uint8Array 转为任意编码字符串 */
function uint8ToString(bytes: Uint8Array, format: string = 'utf8'): string {
  const enc = format.toLowerCase();
  if (enc === 'hex') {
    return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  }
  if (enc === 'base64') {
    let binary = '';
    for (let i = 0; i < bytes.length; i += 1) {
      binary += String.fromCharCode(bytes[i]);
    }
    return btoa(binary);
  }
  if (enc === 'latin1' || enc === 'binary') {
    let str = '';
    for (let i = 0; i < bytes.length; i += 1) {
      str += String.fromCharCode(bytes[i]);
    }
    return str;
  }
  return new TextDecoder('utf-8').decode(bytes);
}

/** 将字符串或数组转为 Uint8Array */
function toUint8Array(data: unknown, encoding: string = 'utf8'): Uint8Array {
  if (data instanceof Uint8Array) return data;
  if (data instanceof ArrayBuffer) return new Uint8Array(data);
  if (Array.isArray(data)) return new Uint8Array(data);
  const str = String(data ?? '');
  const enc = encoding.toLowerCase();
  if (enc === 'hex') {
    const clean = str.replace(/[^0-9a-f]/gi, '');
    const out = new Uint8Array(clean.length / 2);
    for (let i = 0; i < out.length; i += 1) {
      out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
    }
    return out;
  }
  if (enc === 'base64') {
    const bin = atob(str);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i += 1) {
      out[i] = bin.charCodeAt(i);
    }
    return out;
  }
  if (enc === 'latin1' || enc === 'binary') {
    const out = new Uint8Array(str.length);
    for (let i = 0; i < str.length; i += 1) {
      out[i] = str.charCodeAt(i) & 0xff;
    }
    return out;
  }
  return new TextEncoder().encode(str);
}

function uint8ToWordArray(bytes: Uint8Array): CryptoJS.lib.WordArray {
  const words: number[] = [];
  for (let i = 0; i < bytes.length; i += 1) {
    words[i >>> 2] = (words[i >>> 2] || 0) | ((bytes[i] & 0xff) << (24 - (i % 4) * 8));
  }
  return CryptoJS.lib.WordArray.create(words, bytes.length);
}

function wordArrayToUint8(wa: CryptoJS.lib.WordArray): Uint8Array {
  const out = new Uint8Array(wa.sigBytes);
  for (let i = 0; i < wa.sigBytes; i += 1) {
    out[i] = (wa.words[i >>> 2] >>> (24 - (i % 4) * 8)) & 0xff;
  }
  return out;
}

/** 构造与官方 LX Music v2 完全一致的 globalThis.lx 运行时环境 */
function createLxApi(
  pluginId: string,
  meta: {
    name: string;
    description: string;
    version: string;
    author: string;
    homepage?: string;
    rawScript: string;
  },
  onInited: (payload: LxInitPayload) => void,
  onRegisterHandler: (handler: LxRequestHandler) => void,
) {
  const lxRequest = (
    url: string,
    optionsOrCb?: Record<string, unknown> | ((err: Error | null, resp: unknown, body: unknown) => void),
    maybeCb?: (err: Error | null, resp: unknown, body: unknown) => void,
  ) => {
    let options: Record<string, unknown> = {};
    let callback: ((err: Error | null, resp: unknown, body: unknown) => void) | undefined;

    if (typeof optionsOrCb === 'function') {
      callback = optionsOrCb;
    } else {
      options = optionsOrCb || {};
      callback = maybeCb;
    }

    let aborted = false;

    const method = String(options.method || 'GET').toUpperCase() as
      | 'GET'
      | 'POST'
      | 'PUT'
      | 'DELETE'
      | 'HEAD'
      | 'PATCH';

    const headers: Record<string, string> = {};
    if (options.headers && typeof options.headers === 'object') {
      for (const [k, v] of Object.entries(options.headers as Record<string, unknown>)) {
        if (v !== undefined && v !== null) headers[k] = String(v);
      }
    }

    let bodyStr: string | undefined;
    if (options.form && typeof options.form === 'object') {
      bodyStr = qs.stringify(options.form as Record<string, unknown>);
      if (!Object.keys(headers).some((k) => k.toLowerCase() === 'content-type')) {
        headers['Content-Type'] = 'application/x-www-form-urlencoded';
      }
    } else if (options.body !== undefined && options.body !== null) {
      if (typeof options.body === 'string') {
        bodyStr = options.body;
      } else {
        bodyStr = JSON.stringify(options.body);
        if (!Object.keys(headers).some((k) => k.toLowerCase() === 'content-type')) {
          headers['Content-Type'] = 'application/json';
        }
      }
    }

    const timeout = typeof options.timeout === 'number' ? Math.min(options.timeout, 12000) : 9000;

    void httpRequest({
      url,
      method,
      headers,
      body: bodyStr,
      timeout,
    })
      .then((res) => {
        if (aborted) return;
        let parsedBody: unknown = res.body;
        const trimmed = res.body.trim();
        if (
          (trimmed.startsWith('{') && trimmed.endsWith('}')) ||
          (trimmed.startsWith('[') && trimmed.endsWith(']'))
        ) {
          try {
            parsedBody = JSON.parse(trimmed);
          } catch {
            parsedBody = res.body;
          }
        }
        const lxResp = {
          statusCode: res.status,
          statusMessage: res.statusText || '',
          headers: res.headers,
          body: parsedBody,
          raw: res.body,
        };
        callback?.(null, lxResp, parsedBody);
      })
      .catch((err: unknown) => {
        if (aborted) return;
        const errorObj = err instanceof Error ? err : new Error(String(err));
        callback?.(errorObj, { statusCode: 0, headers: {}, body: null }, null);
      });

    return () => {
      aborted = true;
    };
  };

  return {
    EVENT_NAMES,
    version: '2.0.0',
    env: 'mobile',
    currentScriptInfo: {
      name: meta.name,
      description: meta.description,
      version: meta.version,
      author: meta.author,
      homepage: meta.homepage || '',
      rawScript: meta.rawScript,
    },
    request: lxRequest,
    on(eventName: string, handler: unknown) {
      if (eventName === EVENT_NAMES.request && typeof handler === 'function') {
        onRegisterHandler(handler as LxRequestHandler);
      }
    },
    send(eventName: string, data: unknown) {
      if (eventName === EVENT_NAMES.inited && data && typeof data === 'object') {
        onInited(data as LxInitPayload);
      }
      return Promise.resolve();
    },
    utils: {
      buffer: {
        from(data: unknown, encoding?: string) {
          return toUint8Array(data, encoding);
        },
        bufToString(buf: Uint8Array, format?: string) {
          return uint8ToString(toUint8Array(buf), format);
        },
      },
      crypto: {
        aesEncrypt(
          buffer: Uint8Array | string,
          mode: string,
          key: Uint8Array | string,
          iv?: Uint8Array | string,
        ) {
          const dataWa = uint8ToWordArray(toUint8Array(buffer));
          const keyWa = uint8ToWordArray(toUint8Array(key));
          const ivWa = iv ? uint8ToWordArray(toUint8Array(iv)) : undefined;
          const lower = (mode || 'aes-128-ecb').toLowerCase();
          const cipherMode = lower.includes('cbc') ? CryptoJS.mode.CBC : CryptoJS.mode.ECB;
          const encrypted = CryptoJS.AES.encrypt(dataWa, keyWa, {
            mode: cipherMode,
            iv: ivWa,
            padding: CryptoJS.pad.Pkcs7,
          });
          return wordArrayToUint8(encrypted.ciphertext);
        },
        md5(str: string) {
          return CryptoJS.MD5(String(str)).toString(CryptoJS.enc.Hex);
        },
        randomBytes(size: number) {
          const arr = new Uint8Array(size);
          crypto.getRandomValues(arr);
          return arr;
        },
      },
      zlib: {
        async inflate(buf: Uint8Array) {
          const stream = new DecompressionStream('deflate');
          const writer = stream.writable.getWriter();
          await writer.write(new Uint8Array(toUint8Array(buf)));
          await writer.close();
          const resBuf = await new Response(stream.readable).arrayBuffer();
          return new Uint8Array(resBuf);
        },
        async deflate(buf: Uint8Array) {
          const stream = new CompressionStream('deflate');
          const writer = stream.writable.getWriter();
          await writer.write(new Uint8Array(toUint8Array(buf)));
          await writer.close();
          const resBuf = await new Response(stream.readable).arrayBuffer();
          return new Uint8Array(resBuf);
        },
      },
    },
    _pluginId: pluginId,
  };
}

/**
 * 加载并初始化一个 LX Music v2 自定义音源脚本（完整支持混淆脚本如 changqing/latest.js）
 */
export async function loadLxPlugin(
  pluginId: string,
  rawCode: string,
  meta: {
    name: string;
    description: string;
    version: string;
    author: string;
    homepage?: string;
  },
): Promise<{
  platforms: string[];
  platformQualities: Record<string, string[]>;
  sources: Record<string, LxSourceDeclaration>;
}> {
  let registeredHandler: LxRequestHandler | null = null;
  let initPayload: LxInitPayload | null = null;

  let resolveInit!: (val: LxInitPayload) => void;
  const initPromise = new Promise<LxInitPayload>((resolve) => {
    resolveInit = resolve;
  });

  const lxApi = createLxApi(
    pluginId,
    { ...meta, rawScript: rawCode },
    (payload) => {
      initPayload = payload;
      const existing = loadedLxInstances.get(pluginId);
      if (existing && payload?.sources && Object.keys(payload.sources).length > 0) {
        existing.sources = payload.sources;
      }
      resolveInit(payload);
    },
    (handler) => {
      registeredHandler = handler;
      const existing = loadedLxInstances.get(pluginId);
      if (existing) {
        existing.requestHandler = handler;
      }
    },
  );

  // 注入独立的 globalThis.lx 代理，同时提供 sandboxed globalThis，避免多个 LX 插件互相覆盖
  const sandboxGlobal = new Proxy(globalThis as Record<string, unknown>, {
    get(target, prop) {
      if (prop === 'lx') return lxApi;
      if (prop === 'globalThis' || prop === 'self' || prop === 'window') return sandboxGlobal;
      const val = target[prop as string];
      if (typeof val === 'function') {
        return val.bind(target);
      }
      return val;
    },
    has(target, prop) {
      if (prop === 'lx') return true;
      return prop in target;
    },
  });

  // 某些混淆脚本会直接读真实 globalThis.lx，初始化期间临时挂接并在同步阶段后恢复
  const prevGlobalLx = (globalThis as Record<string, unknown>).lx;
  (globalThis as Record<string, unknown>).lx = lxApi;

  try {
    // 不可强加 "use strict"，避免部分混淆 LX 脚本在严格模式下抛错
    const runner = new Function('globalThis', 'window', 'self', 'lx', rawCode);
    runner(sandboxGlobal, sandboxGlobal, sandboxGlobal, lxApi);
  } catch (err) {
    (globalThis as Record<string, unknown>).lx = prevGlobalLx;
    throw new Error(
      `LX 音源脚本执行失败：${err instanceof Error ? err.message : String(err)}`,
    );
  }

  // 等待脚本调用 send(EVENT_NAMES.inited, ...)（最多 10 秒，兼容初始化前联网检查更新的混淆脚本）
  const result = await Promise.race<LxInitPayload | null>([
    initPromise,
    new Promise<null>((resolve) => setTimeout(() => resolve(null), 10000)),
  ]);

  if (prevGlobalLx === undefined) {
    delete (globalThis as Record<string, unknown>).lx;
  } else {
    (globalThis as Record<string, unknown>).lx = prevGlobalLx;
  }

  const finalPayload = result || initPayload;
  if (!finalPayload && !registeredHandler) {
    throw new Error('该 LX 脚本未注册 request 处理器也未完成初始化（inited）');
  }

  const sources: Record<string, LxSourceDeclaration> =
    finalPayload?.sources && Object.keys(finalPayload.sources).length > 0
      ? finalPayload.sources
      : {
          wy: { type: 'music', actions: ['musicUrl'], qualitys: ['128k', '320k', 'flac'] },
          tx: { type: 'music', actions: ['musicUrl'], qualitys: ['128k', '320k', 'flac'] },
          kw: { type: 'music', actions: ['musicUrl'], qualitys: ['128k', '320k', 'flac'] },
          kg: { type: 'music', actions: ['musicUrl'], qualitys: ['128k', '320k', 'flac'] },
          mg: { type: 'music', actions: ['musicUrl'], qualitys: ['128k', '320k', 'flac'] },
        };

  loadedLxInstances.set(pluginId, {
    pluginId,
    sources,
    requestHandler: registeredHandler,
  });

  const platforms = Object.keys(sources);
  const platformQualities: Record<string, string[]> = {};
  for (const [key, decl] of Object.entries(sources)) {
    platformQualities[key] = Array.isArray(decl.qualitys) ? decl.qualitys : ['128k', '320k'];
  }

  return { platforms, platformQualities, sources };
}

export function unloadLxPlugin(pluginId: string): void {
  loadedLxInstances.delete(pluginId);
}

export function isLxPluginLoaded(pluginId: string): boolean {
  return loadedLxInstances.has(pluginId);
}

/**
 * 调用已加载的 LX Music 插件解析真实音频播放地址（支持自动降级音质）
 */
export async function resolveLxMusicUrl(
  pluginId: string,
  platform: string,
  musicInfo: Record<string, unknown>,
  preferredQuality: QualityLevel,
): Promise<{ url: string; quality: QualityLevel } | null> {
  const inst = loadedLxInstances.get(pluginId);
  if (!inst || !inst.requestHandler) return null;

  const sourceDecl = inst.sources[platform];
  if (!sourceDecl) return null;

  const available = Array.isArray(sourceDecl.qualitys) && sourceDecl.qualitys.length > 0
    ? sourceDecl.qualitys
    : ['320k', '128k'];

  // 极速起播策略：最多尝试「首选音质 + 通用兜底音质」2 档，且遇网络超时立即熔断，告别单源死等 48 秒
  const allOrder: QualityLevel[] = ['flac24bit', 'flac', '320k', '128k'];
  const startIdx = Math.max(0, allOrder.indexOf(preferredQuality));
  const ordered = [
    ...allOrder.slice(startIdx),
    ...allOrder.slice(0, startIdx).reverse(),
  ].filter((q) => available.includes(q));

  const primaryQ = ordered[0] || (available[0] as QualityLevel);
  const fallbackQ = ordered.find((q) => q !== primaryQ && (q === '128k' || q === '320k'));
  const qualitiesToTry: QualityLevel[] = fallbackQ ? [primaryQ, fallbackQ] : [primaryQ];

  for (const quality of qualitiesToTry) {
    try {
      const res = await Promise.race([
        Promise.resolve(
          inst.requestHandler({
            source: platform,
            action: 'musicUrl',
            info: {
              type: quality,
              musicInfo,
            },
          }),
        ),
        new Promise<null>((_, reject) =>
          setTimeout(() => reject(new Error('LX_TIMEOUT')), 5500),
        ),
      ]);

      if (typeof res === 'string' && /^https?:\/\//i.test(res.trim())) {
        return { url: res.trim(), quality };
      }
      if (res && typeof res === 'object' && typeof (res as { url?: unknown }).url === 'string') {
        const u = String((res as { url: string }).url).trim();
        if (/^https?:\/\//i.test(u)) {
          return { url: u, quality };
        }
      }
    } catch (err) {
      // 上游直接超时说明节点失联，立即熔断退出以便高速切换其他可用源
      if (err instanceof Error && err.message === 'LX_TIMEOUT') {
        break;
      }
    }
  }

  return null;
}
