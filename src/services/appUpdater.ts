import { httpRequest } from '@/services/httpBridge';

/** 当前客户端内置版本号（与 android/app/build.gradle 保持同步） */
export const APP_VERSION = '3.0.0';
export const APP_VERSION_CODE = 12;

/** 默认绑定云端 GitHub 仓库（与「图书馆」wuyou1212/library 同款自动发版方案） */
export const DEFAULT_GITHUB_REPO = 'wuyou1212/linse-music';

export type UpdateChannel = 'github_cn' | 'gitee' | 'custom_json';

export interface ChinaMirrorOption {
  id: string;
  label: string;
  prefix: string;
}

/** 内置 2026 国内实测全绿高速加速节点（淘汰失效/劫持节点，EdgeOne / 香港直连 / CDN 多线并发竞速） */
export const CHINA_GITHUB_MIRRORS: ChinaMirrorOption[] = [
  { id: 'edgeone_org', label: '国内极速 1（EdgeOne 边缘）', prefix: 'https://edgeone.gh-proxy.org/' },
  { id: 'hk_org', label: '国内极速 2（香港直连）', prefix: 'https://hk.gh-proxy.org/' },
  { id: 'cdn_org', label: '国内极速 3（CDN 节点）', prefix: 'https://cdn.gh-proxy.org/' },
  { id: 'ghproxy_org', label: '国内极速 4（gh-proxy.org）', prefix: 'https://gh-proxy.org/' },
  { id: 'ghproxy_com', label: '备用加速（gh-proxy.com）', prefix: 'https://gh-proxy.com/' },
  { id: 'direct', label: 'GitHub 直连', prefix: '' },
];

export interface UpdateConfig {
  channel: UpdateChannel;
  githubRepo: string;        // 默认 wuyou1212/linse-music
  giteeRepo: string;         // 可选 Gitee 仓库，例如 wuyou1212/linse-music
  mirrorId: string;          // 默认 ghproxy_com
  customManifestUrl: string; // 可选自定义国内直链 JSON
  autoCheckOnLaunch?: boolean; // 启动软件时自动检测新版本并弹窗提醒（默认开启）
}

export interface UpdateCheckResult {
  hasUpdate: boolean;
  currentVersion: string;
  currentVersionCode: number;
  latestVersion: string;
  latestVersionCode?: number;
  releaseName: string;
  changelog: string;
  publishedAt?: string;
  apkUrl?: string;
  apkUrls: string[];
  apkFileName: string;
  apkSizeBytes?: number;
  sourceUsed: string;
}

const UPDATE_CONFIG_KEY = 'linse_china_update_config_v3';

export const DEFAULT_UPDATE_CONFIG: UpdateConfig = {
  channel: 'github_cn',
  githubRepo: DEFAULT_GITHUB_REPO,
  giteeRepo: '',
  mirrorId: 'edgeone_org',
  customManifestUrl: '',
  autoCheckOnLaunch: true,
};

export function loadUpdateConfig(): UpdateConfig {
  try {
    const raw =
      localStorage.getItem(UPDATE_CONFIG_KEY) ||
      localStorage.getItem('linse_china_update_config_v2');
    if (!raw) return { ...DEFAULT_UPDATE_CONFIG };
    const parsed = JSON.parse(raw) as Partial<UpdateConfig>;
    const merged: UpdateConfig = { ...DEFAULT_UPDATE_CONFIG, ...parsed };
    if (!merged.githubRepo?.trim()) {
      merged.githubRepo = DEFAULT_GITHUB_REPO;
    }
    if (!CHINA_GITHUB_MIRRORS.some((m) => m.id === merged.mirrorId) || merged.mirrorId === 'ghproxy_com') {
      merged.mirrorId = 'edgeone_org';
    }
    return merged;
  } catch {
    return { ...DEFAULT_UPDATE_CONFIG };
  }
}

export function saveUpdateConfig(cfg: UpdateConfig): void {
  try {
    localStorage.setItem(UPDATE_CONFIG_KEY, JSON.stringify(cfg));
  } catch {
    // ignore
  }
}

/** 规范化版本号并比较：remote > current 返回正数，相等返回 0，否则返回负数 */
export function compareSemver(remoteRaw: string, currentRaw: string): number {
  const parse = (v: string) =>
    v
      .replace(/^v/i, '')
      .split(/[-+]/)[0]
      .split('.')
      .map((n) => parseInt(n.replace(/\D/g, ''), 10) || 0);
  const a = parse(remoteRaw);
  const b = parse(currentRaw);
  const len = Math.max(a.length, b.length, 3);
  for (let i = 0; i < len; i += 1) {
    const da = a[i] || 0;
    const db = b[i] || 0;
    if (da !== db) return da - db;
  }
  return 0;
}

function getOrderedMirrors(preferredMirrorId: string): ChinaMirrorOption[] {
  return [
    ...CHINA_GITHUB_MIRRORS.filter((m) => m.id === preferredMirrorId),
    ...CHINA_GITHUB_MIRRORS.filter((m) => m.id !== preferredMirrorId),
  ];
}

/** 将 GitHub 下载直链包装为多条国内高速加速备选地址（首选用户指定节点，其余自动兜底） */
export function buildChinaDownloadUrls(rawUrl: string, preferredMirrorId: string): string[] {
  const trimmed = rawUrl.trim();
  if (!trimmed) return [];
  if (!/github\.com|githubusercontent\.com/i.test(trimmed)) {
    return [trimmed];
  }
  const ordered = getOrderedMirrors(preferredMirrorId);
  const out: string[] = [];
  for (const m of ordered) {
    const u = m.prefix ? `${m.prefix}${trimmed}` : trimmed;
    if (!out.includes(u)) out.push(u);
  }
  return out;
}

interface UnifiedManifestDto {
  updatedAt?: string;
  publishedAt?: string;
  android?: {
    versionName?: string;
    versionCode?: number;
    downloadUrl?: string;
    sizeBytes?: number;
    notes?: string;
  };
  version?: string;
  latestVersion?: string;
  versionCode?: number;
  name?: string;
  changelog?: string;
  notes?: string;
  apkUrl?: string;
  url?: string;
  mirrorUrls?: string[];
  size?: number;
}

interface GitHubReleaseDto {
  tag_name?: string;
  name?: string;
  body?: string;
  published_at?: string;
  assets?: Array<{ name?: string; browser_download_url?: string; size?: number }>;
}

function extractFileNameFromUrl(url: string, fallbackVersion: string): string {
  try {
    const seg = new URL(url).pathname.split('/').pop() || '';
    if (seg.toLowerCase().endsWith('.apk')) return decodeURIComponent(seg);
  } catch {
    // ignore
  }
  return `Linse-v${fallbackVersion}.apk`;
}

function parseManifestOrReleasePayload(
  rawBody: string,
  preferredMirrorId: string,
  sourceUsed: string,
): UpdateCheckResult | null {
  const trimmed = rawBody.replace(/^\uFEFF/, '').trim();
  if (!trimmed.startsWith('{')) return null;

  let json: UnifiedManifestDto & GitHubReleaseDto;
  try {
    json = JSON.parse(trimmed) as UnifiedManifestDto & GitHubReleaseDto;
  } catch {
    return null;
  }

  // 1. 图书馆同款统一 manifest 格式：{ android: { versionName, versionCode, downloadUrl, sizeBytes, notes } }
  if (json.android && typeof json.android === 'object') {
    const a = json.android;
    const latest = String(a.versionName || json.version || '').replace(/^v/i, '').trim();
    const remoteCode = typeof a.versionCode === 'number' ? a.versionCode : undefined;
    const rawUrl = String(a.downloadUrl || json.apkUrl || '').trim();
    if (!latest) return null;
    const apkUrls = rawUrl ? buildChinaDownloadUrls(rawUrl, preferredMirrorId) : [];
    const newer =
      (typeof remoteCode === 'number' && remoteCode > APP_VERSION_CODE) ||
      compareSemver(latest, APP_VERSION) > 0;
    return {
      hasUpdate: newer && apkUrls.length > 0,
      currentVersion: APP_VERSION,
      currentVersionCode: APP_VERSION_CODE,
      latestVersion: latest,
      latestVersionCode: remoteCode,
      releaseName: json.name || `Linse v${latest}`,
      changelog: a.notes || json.changelog || json.notes || '性能优化与体验改进',
      publishedAt: json.updatedAt || json.publishedAt,
      apkUrl: apkUrls[0],
      apkUrls,
      apkFileName: extractFileNameFromUrl(rawUrl, latest),
      apkSizeBytes: typeof a.sizeBytes === 'number' ? a.sizeBytes : json.size,
      sourceUsed,
    };
  }

  // 2. 扁平 JSON 清单格式：{ version, changelog, apkUrl, size }
  if (json.version || json.latestVersion) {
    const latest = String(json.version || json.latestVersion || '').replace(/^v/i, '').trim();
    if (!latest) return null;
    const primaryApk = String(json.apkUrl || json.url || '').trim();
    const extraMirrors = Array.isArray(json.mirrorUrls)
      ? json.mirrorUrls.map(String).filter((u) => /^https?:\/\//i.test(u))
      : [];
    const apkUrls = Array.from(
      new Set([
        ...(primaryApk ? buildChinaDownloadUrls(primaryApk, preferredMirrorId) : []),
        ...extraMirrors,
      ]),
    );
    const remoteCode = typeof json.versionCode === 'number' ? json.versionCode : undefined;
    const newer =
      (typeof remoteCode === 'number' && remoteCode > APP_VERSION_CODE) ||
      compareSemver(latest, APP_VERSION) > 0;
    return {
      hasUpdate: newer && apkUrls.length > 0,
      currentVersion: APP_VERSION,
      currentVersionCode: APP_VERSION_CODE,
      latestVersion: latest,
      latestVersionCode: remoteCode,
      releaseName: json.name || `Linse v${latest}`,
      changelog: json.changelog || json.notes || '包含体验优化与问题修复',
      publishedAt: json.publishedAt || json.updatedAt,
      apkUrl: apkUrls[0],
      apkUrls,
      apkFileName: primaryApk ? extractFileNameFromUrl(primaryApk, latest) : `Linse-v${latest}.apk`,
      apkSizeBytes: typeof json.size === 'number' ? json.size : undefined,
      sourceUsed,
    };
  }

  // 3. GitHub Releases API JSON：{ tag_name, assets: [...] }（同时兼容 v2.5.0 与滚动 latest tag）
  if (Array.isArray(json.assets)) {
    const apkAsset = json.assets.find((item) =>
      String(item.name || '').toLowerCase().endsWith('.apk'),
    );
    const apkName = String(apkAsset?.name || '');
    const tagRaw = String(json.tag_name || '').trim();
    const verFromApk = apkName.match(/v?(\d+\.\d+\.\d+)/i)?.[1];
    const verFromTag = tagRaw.match(/(\d+\.\d+\.\d+)/)?.[1];
    const latest = verFromTag || verFromApk || '';
    if (!latest) return null;
    const rawApkUrl = String(apkAsset?.browser_download_url || '').trim();
    const apkUrls = rawApkUrl ? buildChinaDownloadUrls(rawApkUrl, preferredMirrorId) : [];
    return {
      hasUpdate: compareSemver(latest, APP_VERSION) > 0 && apkUrls.length > 0,
      currentVersion: APP_VERSION,
      currentVersionCode: APP_VERSION_CODE,
      latestVersion: latest,
      releaseName: json.name || `Linse v${latest}`,
      changelog: json.body || 'GitHub 云端自动发布新版本',
      publishedAt: json.published_at,
      apkUrl: apkUrls[0],
      apkUrls,
      apkFileName: apkName || `Linse-v${latest}.apk`,
      apkSizeBytes: apkAsset?.size,
      sourceUsed,
    };
  }

  return null;
}

/** 并发竞速拉取首个合法更新清单（任一国内节点在 1~2 秒返回合法 JSON 立即胜出，告别逐条死等！） */
async function raceManifestCandidates(
  candidates: Array<{ url: string; label: string }>,
  preferredMirrorId: string,
  timeoutMs = 6500,
): Promise<{ result: UpdateCheckResult | null; lastError: string }> {
  if (candidates.length === 0) return { result: null, lastError: '' };
  return new Promise((resolve) => {
    let remaining = candidates.length;
    let settled = false;
    let lastError = '连接超时';

    for (const c of candidates) {
      void httpRequest({
        url: c.url,
        method: 'GET',
        headers: {
          Accept: 'application/json, text/plain, */*',
          'User-Agent': `LinseMusic-Android/${APP_VERSION}`,
        },
        timeout: timeoutMs,
      })
        .then((resp) => {
          if (settled) return;
          if (resp.status >= 200 && resp.status < 300) {
            const parsed = parseManifestOrReleasePayload(resp.body, preferredMirrorId, c.label);
            if (parsed) {
              settled = true;
              resolve({ result: parsed, lastError: '' });
              return;
            }
            lastError = '节点返回非清单页面';
          } else {
            lastError = `HTTP ${resp.status}`;
          }
          remaining -= 1;
          if (remaining <= 0 && !settled) {
            settled = true;
            resolve({ result: null, lastError });
          }
        })
        .catch((err: unknown) => {
          if (settled) return;
          lastError = err instanceof Error ? err.message : '网络超时';
          remaining -= 1;
          if (remaining <= 0 && !settled) {
            settled = true;
            resolve({ result: null, lastError });
          }
        });
    }
  });
}

/**
 * 统一国内检查更新引擎（多线并发竞速，1~2 秒极速查更）：
 * - 第一梯队同时并发请求 EdgeOne / 香港直连 / CDN / gh-proxy.org / Fastly jsDelivr / gh-proxy.com
 * - 任一国内节点率先返回有效 JSON 立即展示更新，并附带全部 6 条高速下载节点自动故障转移
 */
export async function checkChinaAppUpdate(cfg: UpdateConfig): Promise<UpdateCheckResult> {
  // 1. GitHub Releases 云端直连 + 国内多线路并发竞速（默认主通道）
  if (cfg.channel === 'github_cn') {
    const repo = (cfg.githubRepo || DEFAULT_GITHUB_REPO)
      .trim()
      .replace(/^https?:\/\/github\.com\//i, '')
      .replace(/\.git$/i, '')
      .replace(/\/+$/, '');
    if (!repo || !repo.includes('/')) {
      throw new Error('请填写有效的 GitHub 仓库路径（如 wuyou1212/linse-music）');
    }

    const latestReleaseManifest = `https://github.com/${repo}/releases/latest/download/update_manifest.json`;
    const rawMainManifest = `https://raw.githubusercontent.com/${repo}/main/update_manifest.json`;
    const fastlyJsDelivr = `https://fastly.jsdelivr.net/gh/${repo}@main/update_manifest.json`;
    const cdnJsDelivr = `https://cdn.jsdelivr.net/gh/${repo}@main/update_manifest.json`;
    const githubApiLatest = `https://api.github.com/repos/${repo}/releases/latest`;

    const mirrors = getOrderedMirrors(cfg.mirrorId);
    const proxyMirrors = mirrors.filter((m) => Boolean(m.prefix));

    // 第一梯队（6 路国内高速节点并发竞速，通常 1~2 秒即完成！）
    const wave1: Array<{ url: string; label: string }> = [
      ...proxyMirrors.slice(0, 5).map((m) => ({
        url: `${m.prefix}${latestReleaseManifest}`,
        label: `国内极速 (${new URL(m.prefix).hostname})`,
      })),
      { url: fastlyJsDelivr, label: '国内 CDN (fastly.jsdelivr.net)' },
    ];

    const r1 = await raceManifestCandidates(wave1, cfg.mirrorId, 6500);
    if (r1.result) return r1.result;

    // 第二梯队（国内 CDN + Raw 镜像 + API 兜底并发竞速）
    const wave2: Array<{ url: string; label: string }> = [
      { url: cdnJsDelivr, label: '国内 CDN (cdn.jsdelivr.net)' },
      ...proxyMirrors.slice(0, 3).map((m) => ({
        url: `${m.prefix}${rawMainManifest}`,
        label: `Raw 加速 (${new URL(m.prefix).hostname})`,
      })),
      { url: latestReleaseManifest, label: 'GitHub 官方直连' },
      { url: githubApiLatest, label: 'GitHub API 直连' },
    ];

    const r2 = await raceManifestCandidates(wave2, cfg.mirrorId, 7500);
    if (r2.result) return r2.result;

    throw new Error(
      `当前网络暂无法连接 ${repo} 更新通道（${r2.lastError || r1.lastError || '请切换 Wi-Fi/5G 后重试'}）`,
    );
  }

  // 2. 自定义国内直链清单 JSON
  if (cfg.channel === 'custom_json') {
    const url = cfg.customManifestUrl.trim();
    if (!/^https?:\/\//i.test(url)) {
      throw new Error('请先填写有效的国内更新清单 JSON 链接（如 https://.../update_manifest.json）');
    }
    const resp = await httpRequest({
      url,
      method: 'GET',
      headers: { Accept: 'application/json, text/plain, */*' },
      timeout: 12000,
    });
    if (resp.status >= 400) {
      throw new Error(`拉取更新清单失败（HTTP ${resp.status}）`);
    }
    const parsed = parseManifestOrReleasePayload(resp.body, cfg.mirrorId, '自定义国内直链清单');
    if (!parsed) {
      throw new Error('更新清单 JSON 格式无效或缺少版本号字段');
    }
    return parsed;
  }

  // 3. Gitee Releases 国内官方直连通道
  const repo = cfg.giteeRepo.trim().replace(/^https?:\/\/gitee\.com\//i, '').replace(/\/+$/, '');
  if (!repo || !repo.includes('/')) {
    throw new Error('请先在上方填写 Gitee 仓库路径（格式：用户名/仓库名）');
  }
  const resp = await httpRequest({
    url: `https://gitee.com/api/v5/repos/${repo}/releases/latest`,
    method: 'GET',
    headers: { Accept: 'application/json' },
    timeout: 12000,
  });
  if (resp.status === 404) {
    throw new Error('该 Gitee 仓库尚未发布 Release 版本，请核对仓库路径');
  }
  if (resp.status >= 400) {
    throw new Error(`Gitee 接口返回 HTTP ${resp.status}`);
  }
  const rel = JSON.parse(resp.body) as {
    tag_name?: string;
    name?: string;
    body?: string;
    created_at?: string;
    assets?: Array<{ name?: string; browser_download_url?: string }>;
  };
  const latest = String(rel.tag_name || '').replace(/^v/i, '').trim();
  if (!latest) throw new Error('未能从 Gitee Release 读取版本号');
  const apkAsset = (rel.assets || []).find((a) =>
    String(a.name || a.browser_download_url || '').toLowerCase().endsWith('.apk'),
  );
  const apkUrl = apkAsset?.browser_download_url || '';
  return {
    hasUpdate: compareSemver(latest, APP_VERSION) > 0 && Boolean(apkUrl),
    currentVersion: APP_VERSION,
    currentVersionCode: APP_VERSION_CODE,
    latestVersion: latest,
    releaseName: rel.name || `Linse v${latest}`,
    changelog: rel.body || 'Gitee 国内直连最新发行版',
    publishedAt: rel.created_at,
    apkUrl: apkUrl || undefined,
    apkUrls: apkUrl ? [apkUrl] : [],
    apkFileName: apkAsset?.name || `Linse-v${latest}.apk`,
    sourceUsed: `Gitee 国内直连 (${repo})`,
  };
}
