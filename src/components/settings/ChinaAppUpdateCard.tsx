import { useEffect, useRef, useState } from 'react';
import {
  CheckCircle2,
  CloudDownload,
  ExternalLink,
  Globe,
  Loader2,
  PackageCheck,
  RefreshCw,
  Settings2,
  Sparkles,
} from 'lucide-react';
import { toast } from 'sonner';
import { SpatialCard3D } from '@/components/spatial/SpatialCard3D';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { Switch } from '@/components/ui/switch';
import {
  APP_VERSION,
  checkChinaAppUpdate,
  CHINA_GITHUB_MIRRORS,
  DEFAULT_GITHUB_REPO,
  loadUpdateConfig,
  saveUpdateConfig,
  type UpdateChannel,
  type UpdateCheckResult,
  type UpdateConfig,
} from '@/services/appUpdater';
import { isNativeApp, LinseNative } from '@/services/httpBridge';
import { cn } from '@/lib/utils';

function formatMb(bytes?: number): string {
  if (!bytes || bytes <= 0) return '';
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/**
 * 设置页「检查软件更新（GitHub 云端发布 + 国内多镜像加速）」模块：
 * - 默认零配置直连 wuyou1212/linse-music 的 GitHub Releases（与「图书馆」同款自动发版架构）
 * - 自动轮询多条国内加速节点探测 update_manifest.json 与流式下载 APK，覆盖安装不丢数据
 * - 完整处理 Android 8+「允许安装未知来源应用」权限引导与已下载包的「立即安装」复点
 */
export function ChinaAppUpdateCard() {
  const [config, setConfig] = useState<UpdateConfig>(() => loadUpdateConfig());
  const [configOpen, setConfigOpen] = useState(false);
  const [checking, setChecking] = useState(false);
  const [result, setResult] = useState<UpdateCheckResult | null>(null);
  const [downloading, setDownloading] = useState(false);
  const [dlPercent, setDlPercent] = useState(0);
  const [dlDetail, setDlDetail] = useState('');
  const [readyApkFileName, setReadyApkFileName] = useState<string | null>(null);
  const pollRef = useRef<number | null>(null);

  const stopProgressPoll = () => {
    if (pollRef.current !== null) {
      window.clearInterval(pollRef.current);
      pollRef.current = null;
    }
  };

  useEffect(() => () => stopProgressPoll(), []);

  const updateCfg = (patch: Partial<UpdateConfig>) => {
    const next = { ...config, ...patch };
    setConfig(next);
    saveUpdateConfig(next);
  };

  const handleCheckUpdate = async () => {
    const hasConfiguredTarget =
      config.channel === 'github_cn' ||
      (config.channel === 'gitee' && config.giteeRepo.trim().includes('/')) ||
      (config.channel === 'custom_json' && /^https?:\/\//i.test(config.customManifestUrl.trim()));

    if (!hasConfiguredTarget) {
      setConfigOpen(true);
      toast.info('请先填写更新仓库或更新清单 JSON 地址');
      return;
    }

    setChecking(true);
    setReadyApkFileName(null);
    setDlDetail('');
    try {
      const res = await checkChinaAppUpdate(config);
      setResult(res);
      if (res.hasUpdate) {
        toast.success(`发现新版本 v${res.latestVersion}（${res.sourceUsed}）`);
      } else {
        toast.success(`当前 v${res.currentVersion} 已是最新版本`);
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '检查更新失败，请检查网络');
    } finally {
      setChecking(false);
    }
  };

  const handleInstallReadyApk = async () => {
    if (!readyApkFileName) return;
    try {
      const res = await LinseNative.installDownloadedApk({ fileName: readyApkFileName });
      if (res.needsInstallPermission) {
        toast.info(res.message || '请先开启「允许安装未知来源应用」，返回后再点「立即安装」');
      } else {
        toast.success('已唤起系统安装器（覆盖安装不丢数据）');
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '拉起安装器失败');
    }
  };

  const handleDownloadInstall = async () => {
    if (!result || result.apkUrls.length === 0) {
      toast.error('该发行版未附带 .apk 安装包链接');
      return;
    }

    if (!isNativeApp()) {
      window.open(result.apkUrls[0], '_blank', 'noopener,noreferrer');
      toast.info('已在浏览器打开国内加速下载链接');
      return;
    }

    setDownloading(true);
    setDlPercent(0);
    setDlDetail('正在连接国内加速通道下载安装包...');
    stopProgressPoll();

    pollRef.current = window.setInterval(() => {
      void LinseNative.getApkDownloadProgress()
        .then((p) => {
          setDlPercent(p.percent);
          if (p.totalBytes > 0) {
            setDlDetail(`已下载 ${formatMb(p.downloadedBytes)} / ${formatMb(p.totalBytes)} (${p.percent}%)`);
          } else if (p.downloadedBytes > 0) {
            setDlDetail(`已下载 ${formatMb(p.downloadedBytes)}...`);
          }
        })
        .catch(() => {});
    }, 280);

    try {
      const res = await LinseNative.downloadAndInstallApk({
        urls: result.apkUrls,
        fileName: result.apkFileName,
      });
      setDlPercent(100);
      setReadyApkFileName(res.fileName || result.apkFileName);
      if (res.needsInstallPermission) {
        setDlDetail('下载完成，开启「允许安装未知来源应用」后返回点击「立即安装」');
        toast.info(res.message || '请先开启「允许安装未知来源应用」，返回后再点「立即安装」');
      } else {
        setDlDetail('下载完成，已拉起系统安装器（覆盖安装不丢数据）');
        toast.success('安装包下载完成，请在系统弹窗确认覆盖安装');
      }
    } catch (err) {
      setDlDetail(err instanceof Error ? err.message : '下载失败，请稍后重试');
      toast.error(err instanceof Error ? err.message : '应用内下载失败，可点击下方浏览器下载');
    } finally {
      stopProgressPoll();
      setDownloading(false);
    }
  };

  const channels: Array<{ id: UpdateChannel; label: string }> = [
    { id: 'github_cn', label: 'GitHub 国内加速' },
    { id: 'gitee', label: 'Gitee 直连' },
    { id: 'custom_json', label: '自定义 JSON' },
  ];

  const activeRepoDisplay = (config.githubRepo || DEFAULT_GITHUB_REPO).trim();

  return (
    <SpatialCard3D maxTilt={6} className="space-y-4 p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <span className="flex h-9 w-9 items-center justify-center rounded-xl border border-cyan-400/35 bg-cyan-400/15 text-cyan-200">
            <CloudDownload className="h-4.5 w-4.5" />
          </span>
          <div>
            <div className="flex items-center gap-2">
              <h2 className="text-sm font-bold text-white">检查软件更新</h2>
              <Badge className="bg-white/10 text-[10px] text-cyan-200">v{APP_VERSION}</Badge>
            </div>
            <p className="text-[11px] text-white/50">
              直连 GitHub 云端发版通道（{activeRepoDisplay}，内置国内多线路加速），应用内一键下载覆盖安装
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <Button
            size="sm"
            variant="ghost"
            onClick={() => setConfigOpen((v) => !v)}
            className="h-8 rounded-full border border-white/12 bg-white/[0.05] px-3 text-xs text-white/80 hover:bg-white/10"
          >
            <Settings2 className="mr-1 h-3.5 w-3.5" />
            线路配置
          </Button>
          <Button
            size="sm"
            disabled={checking || downloading}
            onClick={() => void handleCheckUpdate()}
            className="btn-3d-tactile h-8 rounded-full bg-white px-4 text-xs font-semibold text-zinc-950 hover:bg-zinc-200"
          >
            {checking ? (
              <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
            ) : (
              <RefreshCw className="mr-1.5 h-3.5 w-3.5" />
            )}
            {checking ? '检查中...' : '检查更新'}
          </Button>
        </div>
      </div>

      {/* 启动自动弹窗提醒开关 */}
      <div className="flex items-center justify-between gap-3 rounded-2xl border border-white/10 bg-white/[0.03] px-3.5 py-2.5">
        <div>
          <p className="text-xs font-medium text-white">启动软件时自动检查更新</p>
          <p className="text-[11px] text-white/45">发现云端新版本时在首页自动弹窗提示一键更新</p>
        </div>
        <Switch
          checked={config.autoCheckOnLaunch !== false}
          onCheckedChange={(checked) => updateCfg({ autoCheckOnLaunch: checked })}
        />
      </div>

      {/* 可折叠更新通道与加速线路配置 */}
      {configOpen && (
        <div className="space-y-3 rounded-2xl border border-white/10 bg-white/[0.03] p-3.5">
          <div className="grid grid-cols-3 gap-1 rounded-xl bg-white/[0.05] p-1">
            {channels.map((ch) => (
              <button
                key={ch.id}
                type="button"
                onClick={() => updateCfg({ channel: ch.id })}
                className={cn(
                  'rounded-lg py-1.5 text-[11px] font-medium transition',
                  config.channel === ch.id
                    ? 'bg-white text-zinc-950 shadow-sm'
                    : 'text-white/65 hover:text-white',
                )}
              >
                {ch.label}
              </button>
            ))}
          </div>

          {config.channel === 'github_cn' && (
            <div className="space-y-2.5">
              <div className="space-y-1.5">
                <label className="text-[11px] text-white/65">
                  GitHub 发版仓库（默认 {DEFAULT_GITHUB_REPO}，与「图书馆」同款自动发版）
                </label>
                <Input
                  value={config.githubRepo}
                  onChange={(e) => updateCfg({ githubRepo: e.target.value })}
                  placeholder={DEFAULT_GITHUB_REPO}
                  className="h-9 rounded-xl border-white/15 bg-white/[0.06] text-xs text-white"
                />
              </div>
              <div className="space-y-1.5">
                <label className="flex items-center gap-1 text-[11px] text-white/65">
                  <Globe className="h-3 w-3 text-cyan-300" />
                  首选国内加速节点（异常时自动顺延切换其余线路）
                </label>
                <div className="flex flex-wrap gap-1.5">
                  {CHINA_GITHUB_MIRRORS.map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => updateCfg({ mirrorId: m.id })}
                      className={cn(
                        'rounded-full border px-2.5 py-1 text-[10px] transition',
                        config.mirrorId === m.id
                          ? 'border-cyan-400/60 bg-cyan-400/20 text-cyan-100'
                          : 'border-white/10 bg-white/[0.04] text-white/65 hover:text-white',
                      )}
                    >
                      {m.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          )}

          {config.channel === 'gitee' && (
            <div className="space-y-1.5">
              <label className="text-[11px] text-white/65">Gitee 仓库路径（用户名/仓库名）</label>
              <Input
                value={config.giteeRepo}
                onChange={(e) => updateCfg({ giteeRepo: e.target.value })}
                placeholder="例如 wuyou1212/linse-music"
                className="h-9 rounded-xl border-white/15 bg-white/[0.06] text-xs text-white"
              />
            </div>
          )}

          {config.channel === 'custom_json' && (
            <div className="space-y-1.5">
              <label className="text-[11px] text-white/65">
                自定义更新清单 JSON（兼容 update_manifest.json / version + apkUrl）
              </label>
              <Input
                value={config.customManifestUrl}
                onChange={(e) => updateCfg({ customManifestUrl: e.target.value })}
                placeholder="https://你的国内域名/update_manifest.json"
                className="h-9 rounded-xl border-white/15 bg-white/[0.06] text-xs text-white"
              />
            </div>
          )}
        </div>
      )}

      {/* 检查结果展示卡片 */}
      {result && (
        <div
          className={cn(
            'space-y-2.5 rounded-2xl border p-3.5',
            result.hasUpdate
              ? 'border-cyan-400/35 bg-cyan-400/10'
              : 'border-emerald-400/25 bg-emerald-500/10',
          )}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              {result.hasUpdate ? (
                <Sparkles className="h-4 w-4 text-cyan-300" />
              ) : (
                <CheckCircle2 className="h-4 w-4 text-emerald-300" />
              )}
              <span className="text-xs font-bold text-white">
                {result.hasUpdate
                  ? `发现新版本 v${result.latestVersion}（当前 v${result.currentVersion}）`
                  : `当前 v${result.currentVersion} 已是最新`}
              </span>
            </div>
            <span className="text-[10px] text-white/55">{result.sourceUsed}</span>
          </div>

          <p className="whitespace-pre-line text-xs leading-relaxed text-white/75">
            {result.changelog}
          </p>

          {(downloading || dlDetail) && (
            <div className="space-y-1.5 pt-1">
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/10">
                <div
                  className="h-full rounded-full bg-cyan-400 transition-[width] duration-200"
                  style={{ width: `${Math.max(downloading ? 4 : dlPercent, dlPercent)}%` }}
                />
              </div>
              <p className="tabular-nums text-[10px] text-cyan-200">{dlDetail}</p>
            </div>
          )}

          {result.hasUpdate && result.apkUrls.length > 0 && (
            <div className="flex flex-wrap items-center gap-2 pt-1">
              {readyApkFileName && isNativeApp() ? (
                <Button
                  size="sm"
                  onClick={() => void handleInstallReadyApk()}
                  className="btn-3d-tactile h-8 rounded-full bg-cyan-400 px-4 text-xs font-semibold text-zinc-950 hover:bg-cyan-300"
                >
                  <PackageCheck className="mr-1.5 h-3.5 w-3.5" />
                  立即安装
                </Button>
              ) : (
                <Button
                  size="sm"
                  disabled={downloading}
                  onClick={() => void handleDownloadInstall()}
                  className="btn-3d-tactile h-8 rounded-full bg-white px-4 text-xs font-semibold text-zinc-950 hover:bg-zinc-200"
                >
                  {downloading ? (
                    <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <CloudDownload className="mr-1.5 h-3.5 w-3.5" />
                  )}
                  {downloading
                    ? '下载中...'
                    : isNativeApp()
                      ? '立即更新'
                      : '国内镜像下载 APK'}
                  {result.apkSizeBytes ? ` (${formatMb(result.apkSizeBytes)})` : ''}
                </Button>
              )}
              <a
                href={result.apkUrls[0]}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex h-8 items-center gap-1 rounded-full border border-white/15 bg-white/[0.06] px-3 text-[11px] text-white/80 hover:bg-white/12"
              >
                <ExternalLink className="h-3 w-3" />
                浏览器直下
              </a>
            </div>
          )}
        </div>
      )}
    </SpatialCard3D>
  );
}
