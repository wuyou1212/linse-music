import { useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  Activity,
  AlertCircle,
  ArrowDown,
  ArrowUp,
  BellRing,
  Box,
  CheckCircle2,
  ChevronDown,
  Clock,
  CloudDownload,
  Code2,
  Download,
  FileUp,
  FolderOpen,
  FolderOutput,
  Gauge,
  HardDriveDownload,
  Languages,
  Link2,
  Loader2,
  Palette,
  Play,
  PlugZap,
  RefreshCw,
  Search,
  Settings2,
  ShieldCheck,
  Sliders,
  Sparkles,
  Trash2,
  UserRound,
  Waves,
} from 'lucide-react';
import { toast } from 'sonner';
import { BlurFade } from '@/components/ui/blur-fade';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import { Badge } from '@/components/ui/badge';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { TrackArtwork } from '@/components/folia/TrackArtwork';
import { AccountConnectCards } from '@/components/accounts/AccountConnectCards';
import { ChinaAppUpdateCard } from '@/components/settings/ChinaAppUpdateCard';
import { ThemeGalleryPicker } from '@/components/settings/ThemeGalleryPicker';
import { AudioEffectsDialog } from '@/components/folia/StageDialogs';
import { APP_VERSION } from '@/services/appUpdater';
import { isNativeApp, LinseNative } from '@/services/httpBridge';
import { getAppThemeById } from '@/services/themePresets';
import { useLinseStore } from '@/store/useLinseStore';
import type { InstalledPlugin, MusicTrack, QualityLevel } from '@/types/music';
import { cn } from '@/lib/utils';

const QUALITIES: QualityLevel[] = ['128k', '320k', 'flac', 'flac24bit'];
const RATES = [0.75, 1, 1.25, 1.5, 2];
const SLEEP_MINUTES = [15, 30, 60];

type SettingsSectionKey =
  | 'appearance'
  | 'accounts'
  | 'plugins'
  | 'downloads'
  | 'audioVisual'
  | 'updateAbout';

const FORMAT_META: Record<InstalledPlugin['format'], { label: string; colorClass: string }> = {
  lx: {
    label: 'LX v2 音源',
    colorClass: 'border-cyan-400/40 bg-cyan-400/15 text-cyan-200',
  },
  qingmusic: {
    label: '青听多线路',
    colorClass: 'border-emerald-400/40 bg-emerald-400/15 text-emerald-200',
  },
  musicfree: {
    label: 'MusicFree 插件',
    colorClass: 'border-amber-400/40 bg-amber-400/15 text-amber-200',
  },
};

interface SettingsAccordionProps {
  title: string;
  subtitle: string;
  badge?: string;
  badgeTone?: 'cyan' | 'emerald' | 'neutral';
  icon: React.ReactNode;
  open: boolean;
  onToggle: () => void;
  children: React.ReactNode;
}

/** 同类设置项统一手风琴折叠容器 */
function SettingsAccordionCard({
  title,
  subtitle,
  badge,
  badgeTone = 'neutral',
  icon,
  open,
  onToggle,
  children,
}: SettingsAccordionProps) {
  return (
    <section className="glass-3d-card overflow-hidden rounded-[24px] transition-colors">
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={open}
        className="flex w-full items-center justify-between gap-3 px-4 py-4 text-left transition hover:bg-white/[0.03] sm:px-5"
      >
        <div className="flex min-w-0 items-center gap-3">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl border border-white/12 bg-white/[0.06]">
            {icon}
          </span>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-[15px] font-bold text-white">{title}</h2>
              {badge && (
                <Badge
                  className={cn(
                    'border px-2 py-0 text-[10px] font-medium',
                    badgeTone === 'emerald' &&
                      'border-emerald-400/35 bg-emerald-400/15 text-emerald-200',
                    badgeTone === 'cyan' &&
                      'border-cyan-400/35 bg-cyan-400/15 text-cyan-200',
                    badgeTone === 'neutral' &&
                      'border-white/14 bg-white/10 text-white/75',
                  )}
                >
                  {badge}
                </Badge>
              )}
            </div>
            <p className="mt-0.5 truncate text-[11px] text-white/50">{subtitle}</p>
          </div>
        </div>

        <span
          className={cn(
            'flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-white/10 bg-white/[0.05] text-white/65 transition-transform duration-200',
            open && 'rotate-180 bg-white/12 text-white',
          )}
        >
          <ChevronDown className="h-4 w-4" />
        </span>
      </button>

      <AnimatePresence initial={false}>
        {open && (
          <motion.div
            key="body"
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: 'auto', opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
            className="overflow-hidden"
          >
            <div className="border-t border-white/10 px-4 pb-4 pt-3.5 sm:px-5 sm:pb-5">
              {children}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </section>
  );
}

/**
 * 精简收纳版「设置」页（4 大同类手风琴分组，默认仅展开账号中枢，其余按需展开，彻底告别冗长平铺）：
 * 1. 个人音乐账号（网易云 / QQ 音乐 / 汽水音乐 三合一标签）
 * 2. 全网音源与插件（链接 / 本地文件 / 粘贴代码 + 优先级管理）
 * 3. 音质、音效与视觉偏好（音质、倍速、定时、EQ、换源兜底、3D 光影、Smart Beat、双语歌词、灵动岛胶囊、通知栏权限）
 * 4. 软件更新与关于（国内高速检查更新 + Linse 版本与作者阿良木）
 */
export function SettingsPage() {
  const plugins = useLinseStore((s) => s.plugins);
  const pluginBusy = useLinseStore((s) => s.pluginBusy);
  const settings = useLinseStore((s) => s.settings);
  const sleepTimerEndAt = useLinseStore((s) => s.sleepTimerEndAt);
  const neteaseAccount = useLinseStore((s) => s.neteaseAccount);
  const qqAccount = useLinseStore((s) => s.qqAccount);
  const qishuiAccount = useLinseStore((s) => s.qishuiAccount);
  const cachedTracks = useLinseStore((s) => s.cachedTracks);
  const cachedTotalBytes = useLinseStore((s) => s.cachedTotalBytes);
  const cachedStorageDir = useLinseStore((s) => s.cachedStorageDir);
  const localTracks = useLinseStore((s) => s.localTracks);

  const installFromUrl = useLinseStore((s) => s.installFromUrl);
  const installFromText = useLinseStore((s) => s.installFromText);
  const togglePluginEnabled = useLinseStore((s) => s.togglePluginEnabled);
  const removePlugin = useLinseStore((s) => s.removePlugin);
  const movePluginPriority = useLinseStore((s) => s.movePluginPriority);
  const updatePluginVars = useLinseStore((s) => s.updatePluginVars);
  const updateSettings = useLinseStore((s) => s.updateSettings);
  const setPreferredQuality = useLinseStore((s) => s.setPreferredQuality);
  const setPlaybackRate = useLinseStore((s) => s.setPlaybackRate);
  const setSleepTimerMinutes = useLinseStore((s) => s.setSleepTimerMinutes);
  const runSearch = useLinseStore((s) => s.runSearch);
  const playTrack = useLinseStore((s) => s.playTrack);
  const refreshCachedTracks = useLinseStore((s) => s.refreshCachedTracks);
  const exportCachedTrackToMusic = useLinseStore((s) => s.exportCachedTrackToMusic);
  const removeCachedTrack = useLinseStore((s) => s.removeCachedTrack);
  const clearAllCachedTracks = useLinseStore((s) => s.clearAllCachedTracks);
  const importLocalFolderNative = useLinseStore((s) => s.importLocalFolderNative);

  const [openSections, setOpenSections] = useState<Record<SettingsSectionKey, boolean>>({
    appearance: true,
    accounts: true,
    plugins: false,
    downloads: false,
    audioVisual: false,
    updateAbout: false,
  });

  const activeTheme = getAppThemeById(settings.appTheme);

  const [urlInput, setUrlInput] = useState('');
  const [pasteInput, setPasteInput] = useState('');
  const [pasteName, setPasteName] = useState('');
  const [downloadSearch, setDownloadSearch] = useState('');
  const [confirmClearDownloads, setConfirmClearDownloads] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const [editingVarsPlugin, setEditingVarsPlugin] = useState<InstalledPlugin | null>(null);
  const [varsDraft, setVarsDraft] = useState<Record<string, string>>({});
  const [eqDialogOpen, setEqDialogOpen] = useState(false);

  const fileInputRef = useRef<HTMLInputElement>(null);

  const toggleSection = (key: SettingsSectionKey) => {
    setOpenSections((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const sortedPlugins = [...plugins].sort((a, b) => a.priority - b.priority);
  const readyPluginCount = sortedPlugins.filter((p) => p.enabled && p.status === 'ready').length;
  const connectedAccountCount =
    (neteaseAccount?.connected ? 1 : 0) +
    (qqAccount?.connected ? 1 : 0) +
    (qishuiAccount?.connected ? 1 : 0);

  const remainingSleepMin = sleepTimerEndAt
    ? Math.max(1, Math.ceil((sleepTimerEndAt - Date.now()) / 60000))
    : null;

  const handleInstallUrl = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!urlInput.trim()) return;
    try {
      await installFromUrl(urlInput.trim());
      setUrlInput('');
    } catch {
      // toast 已反馈错误
    }
  };

  const handleLocalFiles = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    for (const file of Array.from(files)) {
      try {
        const text = await file.text();
        await installFromText(text, file.name.replace(/\.(js|json|txt)$/i, ''));
      } catch {
        // ignore
      }
    }
  };

  const handlePasteInstall = async () => {
    if (!pasteInput.trim()) return;
    try {
      await installFromText(pasteInput, pasteName.trim() || undefined);
      setPasteInput('');
      setPasteName('');
    } catch {
      // ignore
    }
  };

  const handleOpenNotificationSettings = async () => {
    if (!isNativeApp()) {
      toast.info('请在手机端打开，系统将直达通知栏与澎湃超级岛权限设置');
      return;
    }
    try {
      await LinseNative.openNotificationSettings();
    } catch {
      toast.info('请前往手机「设置 → 应用管理 → Linse → 通知管理」开启通知与超级岛权限');
    }
  };

  return (
    <div className="mx-auto max-w-4xl space-y-3.5 pb-10">
      <BlurFade delay={0.02} duration={0.28}>
        <div className="flex items-end justify-between gap-3 px-1">
          <div>
            <h1 className="text-2xl font-bold tracking-tight text-white">设置中心</h1>
            <p className="mt-0.5 text-xs text-white/50">
              同类功能已分组收纳，点击任意卡片即可展开调节
            </p>
          </div>
          <Badge className="border border-white/12 bg-white/[0.06] px-2.5 py-0.5 text-[10px] text-cyan-200">
            v{APP_VERSION}
          </Badge>
        </div>
      </BlurFade>

      {/* ==================== 分组 0：外观与高定主题画廊（8 套浅色/暗夜艺术主题） ==================== */}
      <BlurFade delay={0.025} duration={0.28}>
        <SettingsAccordionCard
          title="外观与主题画廊"
          subtitle="8 套高定艺术主题 · 4 套明朗浅色画廊 + 4 套深邃暗夜丝绒"
          badge={`${activeTheme.name} · ${activeTheme.mode === 'light' ? '浅色' : '暗夜'}`}
          badgeTone="cyan"
          icon={<Palette className="h-4.5 w-4.5 text-cyan-300" />}
          open={openSections.appearance}
          onToggle={() => toggleSection('appearance')}
        >
          <ThemeGalleryPicker />
        </SettingsAccordionCard>
      </BlurFade>

      {/* ==================== 分组 1：个人音乐账号（网易云 / QQ 音乐 / 汽水音乐） ==================== */}
      <BlurFade delay={0.03} duration={0.3}>
        <SettingsAccordionCard
          title="个人音乐账号"
          subtitle="网易云音乐 · QQ 音乐 · 汽水音乐 同步个人歌单与收藏"
          badge={connectedAccountCount > 0 ? `已连 ${connectedAccountCount}/3` : '未连接'}
          badgeTone={connectedAccountCount > 0 ? 'emerald' : 'neutral'}
          icon={<UserRound className="h-4.5 w-4.5 text-cyan-300" />}
          open={openSections.accounts}
          onToggle={() => toggleSection('accounts')}
        >
          <AccountConnectCards />
        </SettingsAccordionCard>
      </BlurFade>

      {/* ==================== 分组 2：全网音源与插件管理 ==================== */}
      <BlurFade delay={0.05} duration={0.3}>
        <SettingsAccordionCard
          title="全网音源与插件"
          subtitle="兼容 LX Music v2 (.js)、青听 music.json（含汽水源 QS）与 MusicFree"
          badge={
            sortedPlugins.length > 0
              ? `已就绪 ${readyPluginCount}/${sortedPlugins.length}`
              : '去导入'
          }
          badgeTone={readyPluginCount > 0 ? 'cyan' : 'neutral'}
          icon={<PlugZap className="h-4.5 w-4.5 text-emerald-300" />}
          open={openSections.plugins}
          onToggle={() => toggleSection('plugins')}
        >
          <Tabs defaultValue="url" className="w-full">
            <TabsList className="grid w-full grid-cols-3 border border-white/10 bg-white/[0.06]">
              <TabsTrigger value="url" className="gap-1.5 text-xs">
                <Link2 className="h-3.5 w-3.5" />
                链接导入
              </TabsTrigger>
              <TabsTrigger value="file" className="gap-1.5 text-xs">
                <FileUp className="h-3.5 w-3.5" />
                本地文件
              </TabsTrigger>
              <TabsTrigger value="paste" className="gap-1.5 text-xs">
                <Code2 className="h-3.5 w-3.5" />
                粘贴代码
              </TabsTrigger>
            </TabsList>

            <TabsContent value="url" className="mt-3.5">
              <form onSubmit={handleInstallUrl} className="flex flex-col gap-2 sm:flex-row">
                <Input
                  value={urlInput}
                  onChange={(e) => setUrlInput(e.target.value)}
                  placeholder="粘贴 .js / music.json / plugins.json 直链"
                  className="h-10 flex-1 rounded-xl border-white/14 bg-white/[0.06] text-xs text-white placeholder:text-white/40"
                />
                <Button
                  type="submit"
                  disabled={pluginBusy || !urlInput.trim()}
                  className="btn-3d-tactile h-10 rounded-xl bg-white px-5 text-xs font-semibold text-zinc-950 hover:bg-zinc-200"
                >
                  {pluginBusy ? (
                    <>
                      <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                      解析中...
                    </>
                  ) : (
                    '拉取并激活'
                  )}
                </Button>
              </form>
            </TabsContent>

            <TabsContent value="file" className="mt-3.5">
              <input
                ref={fileInputRef}
                type="file"
                multiple
                accept=".js,.json,.txt,application/json,text/javascript,text/plain,*/*"
                className="hidden"
                onChange={(e) => {
                  void handleLocalFiles(e.target.files);
                  e.target.value = '';
                }}
              />
              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  setDragOver(true);
                }}
                onDragLeave={() => setDragOver(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setDragOver(false);
                  void handleLocalFiles(e.dataTransfer.files);
                }}
                onClick={() => fileInputRef.current?.click()}
                className={cn(
                  'flex cursor-pointer flex-col items-center justify-center rounded-2xl border-2 border-dashed px-5 py-6 text-center transition',
                  dragOver
                    ? 'border-cyan-400 bg-cyan-400/15'
                    : 'border-white/15 bg-white/[0.03] hover:border-cyan-400/45 hover:bg-white/[0.06]',
                )}
              >
                {pluginBusy ? (
                  <Loader2 className="h-6 w-6 animate-spin text-cyan-300" />
                ) : (
                  <FileUp className="h-6 w-6 text-cyan-300" />
                )}
                <p className="mt-2 text-xs font-semibold text-white">
                  点击选择或拖入本地 `.js` / `.json` 音源文件
                </p>
                <p className="mt-0.5 text-[11px] text-white/50">
                  自动去除 UTF-8 BOM 与块注释，导入后立即可搜可播
                </p>
              </div>
            </TabsContent>

            <TabsContent value="paste" className="mt-3.5 space-y-2">
              <Input
                value={pasteName}
                onChange={(e) => setPasteName(e.target.value)}
                placeholder="可选：音源显示名（留空自动读取 @name）"
                className="h-9 rounded-xl border-white/14 bg-white/[0.06] text-xs text-white"
              />
              <textarea
                value={pasteInput}
                onChange={(e) => setPasteInput(e.target.value)}
                rows={4}
                placeholder="粘贴完整的 LX Music 脚本、青听 music.json 或 MusicFree 插件源码..."
                className="w-full rounded-xl border border-white/14 bg-white/[0.06] p-3 font-mono text-xs text-white placeholder:text-white/40 focus:border-cyan-400/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400/60"
              />
              <div className="flex justify-end">
                <Button
                  size="sm"
                  disabled={pluginBusy || !pasteInput.trim()}
                  onClick={() => void handlePasteInstall()}
                  className="btn-3d-tactile rounded-xl bg-white px-5 text-xs font-semibold text-zinc-950"
                >
                  解析并导入
                </Button>
              </div>
            </TabsContent>
          </Tabs>

          {/* 已装音源列表 */}
          <div className="mt-4 space-y-2 border-t border-white/10 pt-3.5">
            <div className="flex items-center justify-between text-[11px] text-white/55">
              <span>已导入音源（{sortedPlugins.length}）</span>
              <span>搜索仅检索已导入音源与本地曲库</span>
            </div>

            {sortedPlugins.length === 0 ? (
              <p className="rounded-xl bg-white/[0.03] py-4 text-center text-xs text-white/45">
                尚未导入第三方音源，导入后在首页搜索栏即可跨平台聚合搜歌
              </p>
            ) : (
              <div className="space-y-2">
                {sortedPlugins.map((plugin, idx) => {
                  const badgeMeta = FORMAT_META[plugin.format];
                  return (
                    <div
                      key={plugin.id}
                      className={cn(
                        'rounded-2xl border border-white/10 bg-white/[0.04] p-3 transition',
                        !plugin.enabled && 'opacity-55',
                      )}
                    >
                      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                        <div className="min-w-0 space-y-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="text-xs font-bold text-white">{plugin.name}</span>
                            <Badge variant="outline" className={cn('text-[10px]', badgeMeta.colorClass)}>
                              {badgeMeta.label}
                            </Badge>
                            {plugin.status === 'ready' ? (
                              <span className="inline-flex items-center gap-0.5 text-[10px] text-emerald-300">
                                <CheckCircle2 className="h-3 w-3" />
                                {plugin.enabled ? '就绪' : '停用'}
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-0.5 text-[10px] text-rose-300">
                                <AlertCircle className="h-3 w-3" />
                                异常
                              </span>
                            )}
                          </div>
                          <div className="flex flex-wrap gap-1">
                            {(plugin.qingLines
                              ? plugin.qingLines.map((l) => `${l.name}(${l.id.toUpperCase()})`)
                              : plugin.platforms.map((c) => c.toUpperCase())
                            ).map((tag) => (
                              <span
                                key={tag}
                                className="rounded-md bg-white/8 px-1.5 py-0.5 text-[10px] text-cyan-200/90"
                              >
                                {tag}
                              </span>
                            ))}
                          </div>
                        </div>

                        <div className="flex shrink-0 items-center gap-1">
                          <Button
                            size="sm"
                            variant="secondary"
                            onClick={() => void runSearch('周杰伦', 'all')}
                            className="h-7 rounded-full bg-cyan-400/15 px-2.5 text-[11px] text-cyan-200 hover:bg-cyan-400/25"
                          >
                            <Search className="mr-1 h-3 w-3" />
                            试搜
                          </Button>
                          {plugin.format === 'musicfree' &&
                            plugin.userVariableSpecs &&
                            plugin.userVariableSpecs.length > 0 && (
                              <Button
                                size="icon"
                                variant="ghost"
                                onClick={() => {
                                  setEditingVarsPlugin(plugin);
                                  setVarsDraft({ ...(plugin.userVariables || {}) });
                                }}
                                className="h-7 w-7 text-white/70 hover:bg-white/10"
                              >
                                <Settings2 className="h-3.5 w-3.5" />
                              </Button>
                            )}
                          <Button
                            size="icon"
                            variant="ghost"
                            disabled={idx === 0}
                            onClick={() => void movePluginPriority(plugin.id, 'up')}
                            className="h-7 w-7 text-white/60 hover:bg-white/10"
                          >
                            <ArrowUp className="h-3.5 w-3.5" />
                          </Button>
                          <Button
                            size="icon"
                            variant="ghost"
                            disabled={idx === sortedPlugins.length - 1}
                            onClick={() => void movePluginPriority(plugin.id, 'down')}
                            className="h-7 w-7 text-white/60 hover:bg-white/10"
                          >
                            <ArrowDown className="h-3.5 w-3.5" />
                          </Button>
                          <Switch
                            checked={plugin.enabled}
                            onCheckedChange={() => void togglePluginEnabled(plugin.id)}
                          />
                          <Button
                            size="icon"
                            variant="ghost"
                            onClick={() => void removePlugin(plugin.id)}
                            className="h-7 w-7 text-white/55 hover:bg-rose-500/15 hover:text-rose-300"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </Button>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </SettingsAccordionCard>
      </BlurFade>

      {/* ==================== 分组 3：下载到本地的音乐管理 ==================== */}
      <BlurFade delay={0.06} duration={0.3}>
        <SettingsAccordionCard
          title="下载与本地音乐管理"
          subtitle="管理已下载到本机的离线歌曲、存储占用、导出到手机 Music 目录与清理"
          badge={
            cachedTracks.length > 0
              ? `已下载 ${cachedTracks.length} 首 · ${(cachedTotalBytes / (1024 * 1024)).toFixed(1)} MB`
              : `本机 ${localTracks.length} 首`
          }
          badgeTone={cachedTracks.length > 0 ? 'emerald' : 'neutral'}
          icon={<HardDriveDownload className="h-4.5 w-4.5 text-emerald-300" />}
          open={openSections.downloads}
          onToggle={() => toggleSection('downloads')}
        >
          <div className="space-y-3.5">
            {/* 存储总览 + 快捷操作 */}
            <div className="space-y-3 rounded-2xl border border-emerald-400/18 bg-white/[0.03] p-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p className="text-xs font-bold text-white">
                    已下载离线曲目：{cachedTracks.length} 首（占用{' '}
                    {(cachedTotalBytes / (1024 * 1024)).toFixed(1)} MB）
                  </p>
                  <p className="mt-0.5 break-all text-[10px] text-white/45">
                    保存目录：{cachedStorageDir}（播放时 0ms 本地直读，无网免流且绝不换错源）
                  </p>
                </div>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => void refreshCachedTracks()}
                  className="h-7 rounded-full border border-white/10 bg-white/[0.05] px-2.5 text-[11px] text-white/80 hover:bg-white/12"
                >
                  <RefreshCw className="mr-1 h-3 w-3" />
                  刷新
                </Button>
              </div>

              {/* 快捷操作按钮行 */}
              <div className="flex flex-wrap items-center gap-2">
                {cachedTracks.length > 0 && (
                  <Button
                    size="sm"
                    onClick={() => {
                      const offlineList: MusicTrack[] = cachedTracks.map((c) => ({
                        id: c.trackId,
                        rawId: c.trackId,
                        sourceId: 'offline_cache',
                        platform: 'local',
                        sourceName: '本地已下载',
                        title: c.title,
                        artist: c.artist,
                        album: c.album,
                        durationSec: c.durationSec,
                        artworkUrl: c.artworkUrl,
                        directUrl: c.audioUri,
                      }));
                      void playTrack(offlineList[0], offlineList);
                    }}
                    className="btn-3d-tactile h-8 rounded-full bg-white px-3.5 text-xs font-semibold text-zinc-950 hover:bg-zinc-200"
                  >
                    <Play className="mr-1 h-3 w-3 fill-current" />
                    播放全部已下载
                  </Button>
                )}

                {isNativeApp() && (
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => void importLocalFolderNative()}
                    className="h-8 rounded-full border-white/15 bg-white/[0.05] px-3 text-xs text-white/85 hover:bg-white/12"
                  >
                    <FolderOpen className="mr-1 h-3.5 w-3.5 text-cyan-300" />
                    导入手机音乐文件夹
                  </Button>
                )}

                {cachedTracks.length > 0 && (
                  confirmClearDownloads ? (
                    <div className="flex items-center gap-1.5">
                      <Button
                        size="sm"
                        variant="destructive"
                        onClick={() => {
                          setConfirmClearDownloads(false);
                          void clearAllCachedTracks();
                        }}
                        className="h-8 rounded-full px-3 text-xs"
                      >
                        确认清空全部
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => setConfirmClearDownloads(false)}
                        className="h-8 rounded-full px-2.5 text-xs text-white/65"
                      >
                        取消
                      </Button>
                    </div>
                  ) : (
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => setConfirmClearDownloads(true)}
                      className="h-8 rounded-full text-xs text-rose-300 hover:bg-rose-500/15"
                    >
                      <Trash2 className="mr-1 h-3.5 w-3.5" />
                      清空全部下载
                    </Button>
                  )
                )}
              </div>

              {/* 下载首选音质快速选择 */}
              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-white/8 pt-2.5">
                <span className="flex items-center gap-1.5 text-[11px] text-white/65">
                  <Download className="h-3.5 w-3.5 text-emerald-300" />
                  下载与播放首选音质
                </span>
                <div className="flex flex-wrap gap-1">
                  {QUALITIES.map((q) => (
                    <button
                      key={q}
                      type="button"
                      onClick={() => void setPreferredQuality(q)}
                      className={cn(
                        'rounded-full border px-2.5 py-0.5 text-[10px] font-semibold uppercase transition',
                        settings.preferredQuality === q
                          ? 'border-emerald-400 bg-emerald-400 text-zinc-950'
                          : 'border-white/12 bg-white/[0.05] text-white/70 hover:bg-white/12',
                      )}
                    >
                      {q}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {/* 已下载歌曲搜索与明细管理列表 */}
            {cachedTracks.length === 0 ? (
              <div className="rounded-2xl border border-white/8 bg-white/[0.025] px-4 py-6 text-center">
                <p className="text-xs font-medium text-white/65">暂无下载到本地的歌曲</p>
                <p className="mt-1 text-[11px] text-white/40">
                  在播放页右上角或任意歌曲行点击「下载」按钮，即可把准确歌源保存到这里离线管理与无网播放
                </p>
              </div>
            ) : (
              <div className="space-y-2.5">
                <div className="relative">
                  <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-white/40" />
                  <Input
                    value={downloadSearch}
                    onChange={(e) => setDownloadSearch(e.target.value)}
                    placeholder="搜索已下载歌名或歌手..."
                    className="h-9 rounded-xl border-white/12 bg-white/[0.05] pl-8 text-xs text-white placeholder:text-white/40"
                  />
                </div>

                <div className="max-h-80 space-y-1.5 overflow-y-auto pr-0.5">
                  {cachedTracks
                    .filter((item) => {
                      const kw = downloadSearch.trim().toLowerCase();
                      if (!kw) return true;
                      return (
                        item.title.toLowerCase().includes(kw) ||
                        item.artist.toLowerCase().includes(kw)
                      );
                    })
                    .map((item) => {
                      const offlineList: MusicTrack[] = cachedTracks.map((c) => ({
                        id: c.trackId,
                        rawId: c.trackId,
                        sourceId: 'offline_cache',
                        platform: 'local',
                        sourceName: '本地已下载',
                        title: c.title,
                        artist: c.artist,
                        album: c.album,
                        durationSec: c.durationSec,
                        artworkUrl: c.artworkUrl,
                        directUrl: c.audioUri,
                      }));
                      const target = offlineList.find((t) => t.id === item.trackId) || offlineList[0];
                      const sizeMb =
                        item.sizeBytes > 0
                          ? `${(item.sizeBytes / (1024 * 1024)).toFixed(1)} MB`
                          : '';
                      return (
                        <div
                          key={item.trackId}
                          className="flex items-center gap-2.5 rounded-2xl border border-white/10 bg-white/[0.035] px-2.5 py-2 transition hover:border-emerald-400/35"
                        >
                          <button
                            type="button"
                            onClick={() => void playTrack(target, offlineList)}
                            className="flex min-w-0 flex-1 items-center gap-2.5 text-left"
                          >
                            <TrackArtwork
                              src={item.artworkUrl}
                              alt={item.title}
                              className="h-10 w-10 shrink-0 rounded-xl ring-1 ring-white/15"
                            />
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-1.5">
                                <p className="truncate text-xs font-semibold text-white">
                                  {item.title}
                                </p>
                                <span className="shrink-0 rounded bg-emerald-400/15 px-1.5 py-0.5 text-[9px] font-medium uppercase text-emerald-200">
                                  {item.quality}
                                </span>
                              </div>
                              <p className="mt-0.5 truncate text-[10px] text-white/50">
                                {item.artist}
                                {sizeMb ? ` · ${sizeMb}` : ''}
                              </p>
                            </div>
                          </button>

                          <div className="flex shrink-0 items-center gap-0.5">
                            <Button
                              size="icon"
                              variant="ghost"
                              title="导出到手机 Music/Linse 公共目录"
                              aria-label={`导出 ${item.title} 到手机音乐目录`}
                              onClick={() => void exportCachedTrackToMusic(item.trackId)}
                              className="h-7 w-7 rounded-full text-white/60 hover:bg-cyan-400/15 hover:text-cyan-200"
                            >
                              <FolderOutput className="h-3.5 w-3.5" />
                            </Button>
                            <Button
                              size="icon"
                              variant="ghost"
                              title="删除本地下载"
                              aria-label={`删除 ${item.title}`}
                              onClick={() => void removeCachedTrack(item.trackId)}
                              className="h-7 w-7 rounded-full text-white/50 hover:bg-rose-500/15 hover:text-rose-300"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </Button>
                          </div>
                        </div>
                      );
                    })}
                </div>
              </div>
            )}
          </div>
        </SettingsAccordionCard>
      </BlurFade>

      {/* ==================== 分组 4：音质、音效与视觉偏好 ==================== */}
      <BlurFade delay={0.07} duration={0.3}>
        <SettingsAccordionCard
          title="音质、音效与视觉偏好"
          subtitle="首选音质、倍速、5 段均衡器、3D 视效与灵动岛/通知栏播控"
          badge={`${settings.preferredQuality.toUpperCase()} · ${settings.playbackRate}x`}
          badgeTone="cyan"
          icon={<Sliders className="h-4.5 w-4.5 text-violet-300" />}
          open={openSections.audioVisual}
          onToggle={() => toggleSection('audioVisual')}
        >
          <div className="space-y-4">
            {/* 音频核心策略块 */}
            <div className="space-y-3.5 rounded-2xl border border-white/10 bg-white/[0.03] p-3.5">
              {/* 首选音质 */}
              <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                <div className="flex items-center gap-2">
                  <Waves className="h-4 w-4 text-cyan-300" />
                  <span className="text-xs font-bold text-white">首选音质</span>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {QUALITIES.map((q) => (
                    <button
                      key={q}
                      type="button"
                      onClick={() => void setPreferredQuality(q)}
                      className={cn(
                        'rounded-full border px-3 py-1 text-[11px] font-semibold uppercase transition',
                        settings.preferredQuality === q
                          ? 'border-cyan-400 bg-cyan-400 text-zinc-950'
                          : 'border-white/12 bg-white/[0.05] text-white/75 hover:bg-white/12',
                      )}
                    >
                      {q}
                    </button>
                  ))}
                </div>
              </div>

              {/* 播放倍速 */}
              <div className="flex flex-col gap-2 border-t border-white/8 pt-3 sm:flex-row sm:items-center sm:justify-between">
                <div className="flex items-center gap-2">
                  <Gauge className="h-4 w-4 text-cyan-300" />
                  <span className="text-xs font-bold text-white">播放倍速</span>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {RATES.map((r) => (
                    <button
                      key={r}
                      type="button"
                      onClick={() => void setPlaybackRate(r)}
                      className={cn(
                        'tabular-nums rounded-full border px-2.5 py-1 text-[11px] font-medium transition',
                        settings.playbackRate === r
                          ? 'border-white bg-white text-zinc-950'
                          : 'border-white/12 bg-white/[0.05] text-white/75 hover:bg-white/12',
                      )}
                    >
                      {r}x
                    </button>
                  ))}
                </div>
              </div>

              {/* 睡眠定时 & 5 段均衡器 */}
              <div className="flex flex-col gap-2 border-t border-white/8 pt-3 sm:flex-row sm:items-center sm:justify-between">
                <div className="flex items-center gap-2">
                  <Clock className="h-4 w-4 text-cyan-300" />
                  <span className="text-xs font-bold text-white">睡眠定时</span>
                  {remainingSleepMin && (
                    <Badge className="bg-cyan-400/20 text-[10px] text-cyan-200">
                      剩 {remainingSleepMin} 分钟
                    </Badge>
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  {SLEEP_MINUTES.map((m) => (
                    <Button
                      key={m}
                      size="sm"
                      variant="secondary"
                      onClick={() => setSleepTimerMinutes(m)}
                      className="h-7 rounded-full bg-white/8 px-2.5 text-[11px] text-white hover:bg-white/15"
                    >
                      {m}分
                    </Button>
                  ))}
                  {remainingSleepMin && (
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => setSleepTimerMinutes(null)}
                      className="h-7 rounded-full px-2 text-[11px] text-rose-300 hover:bg-rose-500/15"
                    >
                      取消
                    </Button>
                  )}
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => setEqDialogOpen(true)}
                    className="h-7 rounded-full border-cyan-400/40 bg-cyan-400/12 px-2.5 text-[11px] text-cyan-200 hover:bg-cyan-400/20"
                  >
                    <Sliders className="mr-1 h-3 w-3" />
                    5 段均衡器
                  </Button>
                </div>
              </div>
            </div>

            {/* 视听体验与灵动岛开关列表 */}
            <div className="divide-y divide-white/8 rounded-2xl border border-white/10 bg-white/[0.03] px-3.5">
              <div className="flex items-center justify-between py-3">
                <div className="pr-3">
                  <p className="flex items-center gap-1.5 text-xs font-semibold text-white">
                    <Sparkles className="h-3.5 w-3.5 text-cyan-300" />
                    顶部灵动岛实时歌词胶囊
                  </p>
                  <p className="mt-0.5 text-[11px] text-white/50">
                    在顶部挖孔区展示可点击展开的悬浮灵动岛，并同步实时歌词到系统通知栏 / 澎湃超级岛
                  </p>
                </div>
                <Switch
                  checked={settings.dynamicIslandEnabled !== false}
                  onCheckedChange={(v) => void updateSettings({ dynamicIslandEnabled: v })}
                />
              </div>

              <div className="flex items-center justify-between py-3">
                <div className="pr-3">
                  <p className="flex items-center gap-1.5 text-xs font-semibold text-white">
                    <BellRing className="h-3.5 w-3.5 text-sky-300" />
                    系统通知栏与超级岛权限
                  </p>
                  <p className="mt-0.5 text-[11px] text-white/50">
                    开启通知与焦点通知 / 超级岛权限后，锁屏、息屏与状态栏挖孔区均可直接切歌与看词
                  </p>
                </div>
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => void handleOpenNotificationSettings()}
                  className="h-7 shrink-0 rounded-full border border-white/12 bg-white/10 px-3 text-[11px] text-white hover:bg-white/18"
                >
                  去设置
                </Button>
              </div>

              <div className="flex items-center justify-between py-3">
                <div className="pr-3">
                  <p className="flex items-center gap-1.5 text-xs font-semibold text-white">
                    <ShieldCheck className="h-3.5 w-3.5 text-emerald-300" />
                    全网无感自动换源兜底
                  </p>
                  <p className="mt-0.5 text-[11px] text-white/50">
                    主源超时或返回 522 时自动探活并切至可用源或 Bilibili 完整音轨
                  </p>
                </div>
                <Switch
                  checked={settings.autoFallback}
                  onCheckedChange={(v) => void updateSettings({ autoFallback: v })}
                />
              </div>

              <div className="flex items-center justify-between py-3">
                <div className="pr-3">
                  <p className="flex items-center gap-1.5 text-xs font-semibold text-white">
                    <Box className="h-3.5 w-3.5 text-cyan-300" />
                    全界面 3D 空间透视与光影视差
                  </p>
                  <p className="mt-0.5 text-[11px] text-white/50">
                    卡片 3D 倾角与高光折射；低电量时可一键关闭省电
                  </p>
                </div>
                <Switch
                  checked={settings.spatial3DEnabled}
                  onCheckedChange={(v) => void updateSettings({ spatial3DEnabled: v })}
                />
              </div>

              <div className="flex items-center justify-between py-3">
                <div className="pr-3">
                  <p className="flex items-center gap-1.5 text-xs font-semibold text-white">
                    <Activity className="h-3.5 w-3.5 text-violet-300" />
                    Smart Beat 声波节拍律动
                  </p>
                  <p className="mt-0.5 text-[11px] text-white/50">
                    实时采样低频能量，驱动流体光晕与舞台星环随节拍呼吸
                  </p>
                </div>
                <Switch
                  checked={settings.smartBeat}
                  onCheckedChange={(v) => void updateSettings({ smartBeat: v })}
                />
              </div>

              <div className="flex items-center justify-between py-3">
                <div className="pr-3">
                  <p className="flex items-center gap-1.5 text-xs font-semibold text-white">
                    <Languages className="h-3.5 w-3.5 text-amber-300" />
                    双语歌词译文显示
                  </p>
                  <p className="mt-0.5 text-[11px] text-white/50">
                    外语歌曲在舞台与灵动岛自动匹配中文翻译
                  </p>
                </div>
                <Switch
                  checked={settings.showTranslation}
                  onCheckedChange={(v) => void updateSettings({ showTranslation: v })}
                />
              </div>
            </div>
          </div>
        </SettingsAccordionCard>
      </BlurFade>

      {/* ==================== 分组 4：软件更新与关于 ==================== */}
      <BlurFade delay={0.09} duration={0.3}>
        <SettingsAccordionCard
          title="软件更新与关于"
          subtitle="GitHub 国内多线路高速检查更新 · 作者：阿良木"
          badge={`v${APP_VERSION}`}
          badgeTone="neutral"
          icon={<CloudDownload className="h-4.5 w-4.5 text-cyan-300" />}
          open={openSections.updateAbout}
          onToggle={() => toggleSection('updateAbout')}
        >
          <div className="space-y-3.5">
            <ChinaAppUpdateCard />

            <div className="flex items-center justify-between gap-3 rounded-2xl border border-white/10 bg-white/[0.03] p-4">
              <div className="flex items-center gap-3.5">
                <img
                  src="/icon.png"
                  alt="Linse"
                  className="h-12 w-12 rounded-2xl border border-white/15 shadow-lg"
                />
                <div>
                  <div className="flex items-center gap-2">
                    <span className="text-sm font-bold text-white">Linse</span>
                    <Badge className="bg-white/12 text-[10px] text-cyan-200">
                      v{APP_VERSION}
                    </Badge>
                  </div>
                  <p className="mt-0.5 text-xs text-white/60">
                    作者：<span className="font-semibold text-white">阿良木</span>
                  </p>
                </div>
              </div>
              <span className="hidden text-xs text-white/40 sm:inline">
                3D 空间全网视听播放器
              </span>
            </div>
          </div>
        </SettingsAccordionCard>
      </BlurFade>

      {/* MusicFree 插件变量编辑弹窗 */}
      <Dialog
        open={Boolean(editingVarsPlugin)}
        onOpenChange={(open) => !open && setEditingVarsPlugin(null)}
      >
        <DialogContent className="glass-3d-slab max-w-md border-white/14 text-white">
          <DialogHeader>
            <DialogTitle className="text-base">
              插件变量 · {editingVarsPlugin?.name}
            </DialogTitle>
            <DialogDescription className="text-xs text-white/55">
              自定义 Cookie / Token 仅保存在本机
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            {editingVarsPlugin?.userVariableSpecs?.map((spec) => (
              <div key={spec.key} className="space-y-1">
                <label className="text-xs font-medium text-white/80">
                  {spec.name || spec.key}
                </label>
                <Input
                  value={varsDraft[spec.key] || ''}
                  onChange={(e) =>
                    setVarsDraft((prev) => ({ ...prev, [spec.key]: e.target.value }))
                  }
                  placeholder={spec.hint || spec.key}
                  className="border-white/15 bg-white/[0.06] text-xs text-white"
                />
              </div>
            ))}
            <Button
              onClick={() => {
                if (editingVarsPlugin) {
                  void updatePluginVars(editingVarsPlugin.id, varsDraft);
                  setEditingVarsPlugin(null);
                }
              }}
              className="btn-3d-tactile w-full rounded-xl bg-white font-semibold text-zinc-950"
            >
              保存
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      <AudioEffectsDialog open={eqDialogOpen} onOpenChange={setEqDialogOpen} />
    </div>
  );
}
