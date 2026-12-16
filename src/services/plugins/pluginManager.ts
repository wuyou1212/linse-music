import { get, set } from 'idb-keyval';
import { httpRequest } from '@/services/httpBridge';
import { detectSourcePayload } from '@/services/plugins/formatParser';
import { loadLxPlugin, unloadLxPlugin } from '@/services/plugins/lxRuntime';
import {
  loadMusicFreePlugin,
  unloadMusicFreePlugin,
  updateMusicFreeUserVariables,
} from '@/services/plugins/musicFreeRuntime';
import type { InstalledPlugin } from '@/types/music';

const PLUGINS_STORAGE_KEY = 'linse_installed_plugins_v2';

export interface InstallResult {
  installed: InstalledPlugin[];
  skipped: number;
  errors: string[];
  summary: string;
}

function makePluginId(prefix: string, seed: string): string {
  let hash = 0;
  for (let i = 0; i < seed.length; i += 1) {
    hash = (hash * 31 + seed.charCodeAt(i)) >>> 0;
  }
  return `${prefix}_${hash.toString(36)}`;
}

/** 同步读取本地备份，确保页面刷新后 0ms 立即展示已导入音源 */
export function readCachedPluginsSync(): InstalledPlugin[] {
  try {
    const raw = localStorage.getItem(PLUGINS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as InstalledPlugin[]) : [];
  } catch {
    return [];
  }
}

/** 从 IndexedDB / localStorage 加载并热激活所有已保存的插件与音源配置 */
export async function hydratePluginsFromStorage(): Promise<InstalledPlugin[]> {
  let saved: InstalledPlugin[] = [];
  try {
    const fromIdb = await get<InstalledPlugin[]>(PLUGINS_STORAGE_KEY);
    if (Array.isArray(fromIdb) && fromIdb.length > 0) {
      saved = fromIdb;
    }
  } catch {
    // ignore IDB read error
  }
  if (saved.length === 0) {
    saved = readCachedPluginsSync();
  }
  if (saved.length === 0) return [];

  const hydrated: InstalledPlugin[] = [];

  for (const plugin of saved) {
    if (!plugin.enabled) {
      hydrated.push({ ...plugin, status: 'ready' });
      continue;
    }

    if (plugin.format === 'lx') {
      try {
        const res = await loadLxPlugin(plugin.id, plugin.rawCode, {
          name: plugin.name,
          description: plugin.description,
          version: plugin.version,
          author: plugin.author,
        });
        hydrated.push({
          ...plugin,
          platforms: res.platforms,
          platformQualities: res.platformQualities,
          status: 'ready',
          lastError: undefined,
        });
      } catch (err) {
        hydrated.push({
          ...plugin,
          status: 'error',
          lastError: err instanceof Error ? err.message : String(err),
        });
      }
    } else if (plugin.format === 'musicfree') {
      try {
        const res = loadMusicFreePlugin(plugin.id, plugin.rawCode, plugin.userVariables || {});
        hydrated.push({
          ...plugin,
          userVariableSpecs: res.userVariableSpecs,
          status: 'ready',
          lastError: undefined,
        });
      } catch (err) {
        hydrated.push({
          ...plugin,
          status: 'error',
          lastError: err instanceof Error ? err.message : String(err),
        });
      }
    } else {
      hydrated.push({ ...plugin, status: 'ready', lastError: undefined });
    }
  }

  await persistPlugins(hydrated);
  return hydrated;
}

export async function persistPlugins(plugins: InstalledPlugin[]): Promise<void> {
  try {
    localStorage.setItem(PLUGINS_STORAGE_KEY, JSON.stringify(plugins));
  } catch {
    // localStorage 满容时仍由 IndexedDB 保障持久存储
  }
  try {
    await set(PLUGINS_STORAGE_KEY, plugins);
  } catch {
    // ignore
  }
}

/** 规范化常见托管地址（如 github.com/blob 自动转换为 raw.githubusercontent.com） */
export function normalizePluginUrl(inputUrl: string): string {
  const trimmed = inputUrl.trim();
  const ghBlob = trimmed.match(
    /^https?:\/\/github\.com\/([^/]+)\/([^/]+)\/blob\/(.+)$/i,
  );
  if (ghBlob) {
    return `https://raw.githubusercontent.com/${ghBlob[1]}/${ghBlob[2]}/${ghBlob[3]}`;
  }
  return trimmed;
}

/** 从远程 URL 下载并安装音源（支持 LX .js、青听 music.json、MusicFree .js 及订阅清单 .json） */
export async function installPluginFromUrl(
  rawUrl: string,
  existingPlugins: InstalledPlugin[],
): Promise<InstallResult> {
  const url = normalizePluginUrl(rawUrl);
  if (!/^https?:\/\//i.test(url)) {
    throw new Error('请输入有效的 http:// 或 https:// 音源地址');
  }

  const resp = await httpRequest({
    url,
    method: 'GET',
    headers: {
      Accept: 'application/json, text/javascript, text/plain, */*',
    },
    timeout: 22000,
  });

  if (resp.status >= 400) {
    throw new Error(`下载音源失败（HTTP ${resp.status}），请检查链接是否可访问`);
  }

  const fileName = decodeURIComponent(url.split('?')[0].split('/').pop() || 'remote_source').replace(
    /\.(js|json|txt)$/i,
    '',
  );

  return installPluginFromText(resp.body, existingPlugins, {
    sourceUrl: url,
    fallbackName: fileName,
  });
}

/** 从文本内容（本地上传文件、粘贴脚本/JSON 或 URL 下载结果）统一解析并激活 */
export async function installPluginFromText(
  rawText: string,
  existingPlugins: InstalledPlugin[],
  options?: { sourceUrl?: string; fallbackName?: string },
): Promise<InstallResult> {
  const detected = detectSourcePayload(rawText, options?.fallbackName);

  // 1. 订阅清单：并发拉取内部所有插件 URL
  if (detected.kind === 'subscription') {
    const installed: InstalledPlugin[] = [];
    const errors: string[] = [];
    let currentList = [...existingPlugins];

    for (const item of detected.urls) {
      try {
        let resolvedUrl = item.url;
        if (!/^https?:\/\//i.test(resolvedUrl) && options?.sourceUrl) {
          resolvedUrl = new URL(resolvedUrl, options.sourceUrl).toString();
        }
        const subRes = await installPluginFromUrl(resolvedUrl, currentList);
        for (const p of subRes.installed) {
          const namedPlugin = item.name && p.name === 'MusicFree 插件' ? { ...p, name: item.name } : p;
          installed.push(namedPlugin);
          currentList = mergePluginList(currentList, namedPlugin);
        }
      } catch (err) {
        errors.push(`${item.name || item.url}: ${err instanceof Error ? err.message : String(err)}`);
      }
    }

    if (installed.length === 0 && errors.length > 0) {
      throw new Error(`订阅内音源均导入失败：${errors[0]}`);
    }

    return {
      installed,
      skipped: errors.length,
      errors,
      summary: `成功从订阅导入 ${installed.length} 个音源${errors.length > 0 ? `（${errors.length} 个失败）` : ''}`,
    };
  }

  // 2. 青听多线路配置（QingMusic music.json）
  if (detected.kind === 'qingmusic') {
    const name = detected.meta.name || options?.fallbackName || '青听音源';
    const id = makePluginId('qm', options?.sourceUrl || name);
    const enabledPlatforms = detected.lines
      .filter((l) => l.enabled)
      .map((l) => (l.id === 'bili' ? 'bilibili' : l.id));

    const platformQualities: Record<string, string[]> = {};
    for (const line of detected.lines) {
      const code = line.id === 'bili' ? 'bilibili' : line.id;
      platformQualities[code] = line.levels || ['128k', '320k', 'flac'];
    }

    const plugin: InstalledPlugin = {
      id,
      name,
      version: detected.meta.version || '1.0.0',
      author: detected.meta.author || 'QingMusic',
      description:
        detected.meta.description ||
        `已激活 ${detected.lines.filter((l) => l.enabled).length} 条线路：${detected.lines.map((l) => l.name).join(' / ')}`,
      format: 'qingmusic',
      sourceUrl: options?.sourceUrl,
      updateUrl: detected.meta.updateUrl,
      enabled: true,
      priority: existingPlugins.length,
      installedAt: Date.now(),
      rawCode: detected.rawCode,
      platforms: enabledPlatforms,
      platformQualities,
      qingLines: detected.lines,
      status: 'ready',
    };

    return {
      installed: [plugin],
      skipped: 0,
      errors: [],
      summary: `已导入青听音源「${plugin.name}」，激活 ${enabledPlatforms.length} 条平台线路`,
    };
  }

  // 3. LX Music v2 自定义音源脚本（如 changqing/latest.js）
  if (detected.kind === 'lx') {
    const name = detected.meta.name || options?.fallbackName || 'LX 自定义音源';
    const id = makePluginId('lx', options?.sourceUrl || name);

    const loaded = await loadLxPlugin(id, detected.rawCode, {
      name,
      description: detected.meta.description || 'LX Music v2 自定义音源',
      version: detected.meta.version || '1.0.0',
      author: detected.meta.author || '第三方源作者',
      homepage: detected.meta.homepage,
    });

    const plugin: InstalledPlugin = {
      id,
      name,
      version: detected.meta.version || '1.0.0',
      author: detected.meta.author || '第三方源作者',
      description:
        detected.meta.description ||
        `LX 音源 · 支持平台：${loaded.platforms.map((p) => p.toUpperCase()).join(' / ')}`,
      format: 'lx',
      sourceUrl: options?.sourceUrl,
      updateUrl: detected.meta.updateUrl,
      enabled: true,
      priority: 0, // 新导入的 LX 源默认置于高优先级
      installedAt: Date.now(),
      rawCode: detected.rawCode,
      platforms: loaded.platforms,
      platformQualities: loaded.platformQualities,
      status: 'ready',
    };

    return {
      installed: [plugin],
      skipped: 0,
      errors: [],
      summary: `已激活 LX 音源「${plugin.name}」（支持 ${loaded.platforms.map((p) => p.toUpperCase()).join(' / ')}，搜索即可直接播放）`,
    };
  }

  // 4. MusicFree JS 插件
  const tempId = makePluginId('mf', options?.sourceUrl || detected.meta.name || String(Date.now()));
  const existing = existingPlugins.find((p) => p.id === tempId);
  const loadedMf = loadMusicFreePlugin(tempId, detected.rawCode, existing?.userVariables || {});

  const plugin: InstalledPlugin = {
    id: tempId,
    name: loadedMf.platform || detected.meta.name || options?.fallbackName || 'MusicFree 插件',
    version: loadedMf.version || detected.meta.version || '1.0.0',
    author: loadedMf.author || detected.meta.author || '第三方插件作者',
    description: loadedMf.description || detected.meta.description || 'MusicFree 规范音源插件',
    format: 'musicfree',
    sourceUrl: options?.sourceUrl,
    enabled: true,
    priority: existing ? existing.priority : existingPlugins.length,
    installedAt: Date.now(),
    rawCode: detected.rawCode,
    platforms: [loadedMf.platform],
    status: 'ready',
    userVariables: existing?.userVariables || {},
    userVariableSpecs: loadedMf.userVariableSpecs,
  };

  return {
    installed: [plugin],
    skipped: 0,
    errors: [],
    summary: `已激活 MusicFree 插件「${plugin.name}」v${plugin.version}`,
  };
}

export function mergePluginList(
  list: InstalledPlugin[],
  incoming: InstalledPlugin,
): InstalledPlugin[] {
  const idx = list.findIndex((p) => p.id === incoming.id);
  if (idx >= 0) {
    const next = [...list];
    next[idx] = { ...incoming, priority: list[idx].priority };
    return next;
  }
  return [incoming, ...list].map((p, i) => ({ ...p, priority: i }));
}

export function removePluginRuntime(plugin: InstalledPlugin): void {
  if (plugin.format === 'lx') unloadLxPlugin(plugin.id);
  if (plugin.format === 'musicfree') unloadMusicFreePlugin(plugin.id);
}

export function syncPluginUserVariables(
  plugin: InstalledPlugin,
  vars: Record<string, string>,
): void {
  if (plugin.format === 'musicfree') {
    updateMusicFreeUserVariables(plugin.id, vars);
  }
}
