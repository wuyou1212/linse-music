import { useEffect, useRef, useState } from 'react';
import { CloudDownload, ExternalLink, Loader2, PackageCheck, Sparkles } from 'lucide-react';
import { toast } from 'sonner';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import {
  checkChinaAppUpdate,
  loadUpdateConfig,
  type UpdateCheckResult,
} from '@/services/appUpdater';
import { isNativeApp, LinseNative } from '@/services/httpBridge';

function formatMb(bytes?: number): string {
  if (!bytes || bytes <= 0) return '';
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/**
 * 应用启动自动检查更新弹窗：
 * - 每次启动后延迟 ~1.4s 静默探测 GitHub Releases（自动走国内多线路加速），无网络或已是最新时不打扰
 * - 检测到新版本立即弹出玻璃感升级提示，支持应用内实时进度条下载、权限引导与一键覆盖安装
 */
export function StartupUpdatePrompt() {
  const checkedRef = useRef(false);
  const pollRef = useRef<number | null>(null);

  const [open, setOpen] = useState(false);
  const [release, setRelease] = useState<UpdateCheckResult | null>(null);
  const [downloading, setDownloading] = useState(false);
  const [dlPercent, setDlPercent] = useState(0);
  const [dlDetail, setDlDetail] = useState('');
  const [readyApkFileName, setReadyApkFileName] = useState<string | null>(null);

  const stopProgressPoll = () => {
    if (pollRef.current !== null) {
      window.clearInterval(pollRef.current);
      pollRef.current = null;
    }
  };

  useEffect(() => {
    const cfg = loadUpdateConfig();
    if (cfg.autoCheckOnLaunch === false) return;

    let cancelled = false;
    const timer = window.setTimeout(() => {
      if (cancelled || checkedRef.current) return;
      checkedRef.current = true;
      void checkChinaAppUpdate(cfg)
        .then((res) => {
          if (cancelled || !res.hasUpdate || res.apkUrls.length === 0) return;
          setRelease(res);
          setOpen(true);
        })
        .catch(() => {
          // 启动静默检查失败不弹报错打扰听歌
        });
    }, 1400);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      stopProgressPoll();
    };
  }, []);

  const handleInstallReady = async () => {
    if (!readyApkFileName) return;
    try {
      const res = await LinseNative.installDownloadedApk({ fileName: readyApkFileName });
      if (res.needsInstallPermission) {
        toast.info(res.message || '请先开启「允许安装未知来源应用」，返回后再点「立即安装」');
      } else {
        toast.success('已拉起系统安装器（覆盖安装不丢数据）');
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '拉起安装器失败');
    }
  };

  const handleUpdateNow = async () => {
    if (!release || release.apkUrls.length === 0) return;

    if (!isNativeApp()) {
      window.open(release.apkUrls[0], '_blank', 'noopener,noreferrer');
      toast.info('已在浏览器打开国内加速下载链接');
      return;
    }

    setDownloading(true);
    setDlPercent(0);
    setDlDetail('正在连接国内加速通道下载新版安装包...');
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
        urls: release.apkUrls,
        fileName: release.apkFileName,
      });
      setDlPercent(100);
      setReadyApkFileName(res.fileName || release.apkFileName);
      if (res.needsInstallPermission) {
        setDlDetail('下载完成，开启「允许安装未知来源应用」后返回点击「立即安装」');
        toast.info(res.message || '请先开启「允许安装未知来源应用」，返回后再点「立即安装」');
      } else {
        setDlDetail('下载完成，已拉起系统安装器（覆盖安装不丢数据）');
        toast.success('下载完成，请在弹出的系统窗口确认更新');
      }
    } catch (err) {
      setDlDetail(err instanceof Error ? err.message : '下载失败，可尝试浏览器直下');
      toast.error(err instanceof Error ? err.message : '应用内下载失败，可点击浏览器直下');
    } finally {
      stopProgressPoll();
      setDownloading(false);
    }
  };

  if (!release) return null;

  const sizeLabel = formatMb(release.apkSizeBytes);

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!downloading) setOpen(next);
      }}
    >
      <DialogContent className="glass-3d-slab z-[70] max-w-sm border-white/16 text-white">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-base">
            <span className="flex h-8 w-8 items-center justify-center rounded-xl border border-cyan-400/40 bg-cyan-400/15 text-cyan-200">
              <Sparkles className="h-4 w-4" />
            </span>
            <span>发现新版本 Linse v{release.latestVersion}</span>
          </DialogTitle>
          <DialogDescription className="flex flex-wrap items-center gap-2 pt-1 text-xs text-white/60">
            <span>
              当前 v{release.currentVersion} → 最新 v{release.latestVersion}
              {sizeLabel ? ` · ${sizeLabel}` : ''}
            </span>
            <Badge className="bg-white/10 text-[10px] text-cyan-200">{release.sourceUsed}</Badge>
          </DialogDescription>
        </DialogHeader>

        <div className="max-h-48 overflow-y-auto rounded-2xl border border-white/10 bg-white/[0.04] p-3.5 text-xs leading-relaxed text-white/80 whitespace-pre-line">
          {release.changelog}
        </div>

        {(downloading || dlDetail) && (
          <div className="space-y-1.5">
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/10">
              <div
                className="h-full rounded-full bg-cyan-400 transition-[width] duration-200"
                style={{ width: `${Math.max(downloading ? 5 : dlPercent, dlPercent)}%` }}
              />
            </div>
            <p className="tabular-nums text-[11px] text-cyan-200">{dlDetail}</p>
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
          <div className="flex items-center gap-2">
            {!downloading && (
              <Button
                size="sm"
                variant="ghost"
                onClick={() => setOpen(false)}
                className="h-9 rounded-full border border-white/12 bg-white/[0.05] px-3.5 text-xs text-white/75 hover:bg-white/10"
              >
                稍后再说
              </Button>
            )}
            <a
              href={release.apkUrls[0]}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex h-9 items-center gap-1 rounded-full border border-white/12 bg-white/[0.05] px-3 text-[11px] text-white/75 hover:bg-white/12"
            >
              <ExternalLink className="h-3 w-3" />
              浏览器直下
            </a>
          </div>

          {readyApkFileName && isNativeApp() ? (
            <Button
              size="sm"
              onClick={() => void handleInstallReady()}
              className="btn-3d-tactile h-9 rounded-full bg-cyan-400 px-4 text-xs font-bold text-zinc-950 hover:bg-cyan-300"
            >
              <PackageCheck className="mr-1.5 h-3.5 w-3.5" />
              立即安装
            </Button>
          ) : (
            <Button
              size="sm"
              disabled={downloading}
              onClick={() => void handleUpdateNow()}
              className="btn-3d-tactile h-9 rounded-full bg-white px-4 text-xs font-bold text-zinc-950 hover:bg-zinc-200"
            >
              {downloading ? (
                <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
              ) : (
                <CloudDownload className="mr-1.5 h-3.5 w-3.5" />
              )}
              {downloading ? '下载中...' : '立即更新'}
            </Button>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
