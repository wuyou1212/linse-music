import { useRef, useState } from 'react';
import {
  Activity,
  AlertCircle,
  ArrowDown,
  ArrowUp,
  Box,
  CheckCircle2,
  Clock,
  Code2,
  FileUp,
  Gauge,
  Languages,
  Link2,
  Loader2,
  PlugZap,
  Search,
  Settings2,
  ShieldCheck,
  Sliders,
  Trash2,
  Waves,
} from 'lucide-react';
import { toast } from 'sonner';
import { BlurFade } from '@/components/ui/blur-fade';
import { BorderBeam } from '@/components/ui/border-beam';
import { MagicCard } from '@/components/ui/magic-card';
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
import { SpatialCard3D } from '@/components/spatial/SpatialCard3D';
import { AccountConnectCards } from '@/components/accounts/AccountConnectCards';
import { ChinaAppUpdateCard } from '@/components/settings/ChinaAppUpdateCard';
import { AudioEffectsDialog } from '@/components/folia/StageDialogs';
import { useLinseStore } from '@/store/useLinseStore';
import type { InstalledPlugin, QualityLevel } from '@/types/music';
import { cn } from '@/lib/utils';

const QUALITIES: QualityLevel[] = ['128k', '320k', 'flac', 'flac24bit'];
const RATES = [0.75, 1, 1.25, 1.5, 2];
const SLEEP_MINUTES = [15, 30, 60];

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

/**
 * 精简高实用「设置」页：
 * 1. 内置完整「全网音源与插件管理」（无需单独音源页）
 * 2. 核心音频控制：首选音质、自动换源兜底、5 段均衡器、播放倍速、睡眠定时
 * 3. 3D 视听与数据工具：3D 空间光影开关、Smart Beat 律动、双语译文、清空历史、JSON 备份与还原
 * 4. 品牌署名：Linse · 作者：阿良木（零多余文案）
 */
export function SettingsPage() {
  const plugins = useLinseStore((s) => s.plugins);
  const pluginBusy = useLinseStore((s) => s.pluginBusy);
  const palette = useLinseStore((s) => s.palette);
  const settings = useLinseStore((s) => s.settings);
  const sleepTimerEndAt = useLinseStore((s) => s.sleepTimerEndAt);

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

  const [urlInput, setUrlInput] = useState('');
  const [pasteInput, setPasteInput] = useState('');
  const [pasteName, setPasteName] = useState('');
  const [dragOver, setDragOver] = useState(false);
  const [editingVarsPlugin, setEditingVarsPlugin] = useState<InstalledPlugin | null>(null);
  const [varsDraft, setVarsDraft] = useState<Record<string, string>>({});
  const [eqDialogOpen, setEqDialogOpen] = useState(false);

  const fileInputRef = useRef<HTMLInputElement>(null);

  const sortedPlugins = [...plugins].sort((a, b) => a.priority - b.priority);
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

  return (
    <div className="mx-auto max-w-4xl space-y-6 pb-10">
      <BlurFade delay={0.02} duration={0.32}>
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-white">设置、账号与全网音源</h1>
          <p className="mt-0.5 text-xs text-white/55">
            接入个人网易云音乐 / QQ 音乐、管理全网音源插件、音质策略与 3D 视听偏好
          </p>
        </div>
      </BlurFade>

      {/* ==================== 0. 个人音乐账号直连（网易云音乐 & QQ 音乐） ==================== */}
      <BlurFade delay={0.04} duration={0.34}>
        <AccountConnectCards />
      </BlurFade>

      {/* ==================== 1. 全网音源与插件中心（直接整合在设置内） ==================== */}
      <BlurFade delay={0.05} duration={0.36}>
        <MagicCard
          gradientFrom={palette.primary}
          gradientTo={palette.tertiary}
          gradientOpacity={0.2}
          className="glass-3d-slab relative overflow-hidden rounded-[26px] p-5 sm:p-6"
        >
          <BorderBeam
            size={120}
            duration={11}
            borderWidth={1.2}
            colorFrom={palette.primary}
            colorTo={palette.tertiary}
          />

          <Tabs defaultValue="url" className="relative z-10 w-full">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex items-center gap-2">
                <PlugZap className="h-5 w-5 text-cyan-300" />
                <div>
                  <h2 className="text-base font-bold text-white">全网音源与插件导入</h2>
                  <p className="text-[11px] text-white/50">
                    兼容 LX Music v2 (.js)、青听配置 (music.json) 与 MusicFree 插件 / 订阅
                  </p>
                </div>
              </div>

              <TabsList className="border border-white/10 bg-white/[0.06]">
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
            </div>

            <TabsContent value="url" className="mt-4">
              <form onSubmit={handleInstallUrl} className="flex flex-col gap-2 sm:flex-row">
                <Input
                  value={urlInput}
                  onChange={(e) => setUrlInput(e.target.value)}
                  placeholder="粘贴 .js / music.json / plugins.json 直链"
                  className="h-11 flex-1 rounded-xl border-white/14 bg-white/[0.06] text-sm text-white placeholder:text-white/40"
                />
                <Button
                  type="submit"
                  disabled={pluginBusy || !urlInput.trim()}
                  className="btn-3d-tactile h-11 rounded-xl bg-white px-6 font-semibold text-zinc-950 hover:bg-zinc-200"
                >
                  {pluginBusy ? (
                    <>
                      <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />
                      解析激活中...
                    </>
                  ) : (
                    '拉取并激活'
                  )}
                </Button>
              </form>
            </TabsContent>

            <TabsContent value="file" className="mt-4">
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
                  'flex cursor-pointer flex-col items-center justify-center rounded-2xl border-2 border-dashed px-6 py-7 text-center transition',
                  dragOver
                    ? 'border-cyan-400 bg-cyan-400/15'
                    : 'border-white/15 bg-white/[0.03] hover:border-cyan-400/45 hover:bg-white/[0.06]',
                )}
              >
                {pluginBusy ? (
                  <Loader2 className="h-7 w-7 animate-spin text-cyan-300" />
                ) : (
                  <FileUp className="h-7 w-7 text-cyan-300" />
                )}
                <p className="mt-2.5 text-sm font-semibold text-white">
                  点击选择或拖入本地 `.js` / `.json` 音源文件
                </p>
                <p className="mt-1 text-xs text-white/50">
                  自动去除 UTF-8 BOM 与 JSDoc 块注释，导入后立即可搜可播
                </p>
              </div>
            </TabsContent>

            <TabsContent value="paste" className="mt-4 space-y-2.5">
              <Input
                value={pasteName}
                onChange={(e) => setPasteName(e.target.value)}
                placeholder="可选：音源显示名（留空自动读取 @name）"
                className="h-10 rounded-xl border-white/14 bg-white/[0.06] text-sm text-white"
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
                  disabled={pluginBusy || !pasteInput.trim()}
                  onClick={() => void handlePasteInstall()}
                  className="btn-3d-tactile rounded-xl bg-white px-5 font-semibold text-zinc-950"
                >
                  解析并导入
                </Button>
              </div>
            </TabsContent>
          </Tabs>

          {/* 已装音源列表 */}
          <div className="relative z-10 mt-5 space-y-2.5 border-t border-white/10 pt-4">
            <div className="flex items-center justify-between text-xs text-white/60">
              <span>已导入自定义音源（{sortedPlugins.length}）</span>
              <span>搜索仅检索已导入音源与本地曲库</span>
            </div>

            {sortedPlugins.length === 0 ? (
              <p className="rounded-xl bg-white/[0.03] py-4 text-center text-xs text-white/45">
                尚未导入第三方音源，导入后在首页顶部搜索栏即可跨平台聚合搜歌
              </p>
            ) : (
              <div className="space-y-2">
                {sortedPlugins.map((plugin, idx) => {
                  const badgeMeta = FORMAT_META[plugin.format];
                  return (
                    <div
                      key={plugin.id}
                      className={cn(
                        'rounded-2xl border border-white/10 bg-white/[0.04] p-3.5 transition',
                        !plugin.enabled && 'opacity-55',
                      )}
                    >
                      <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
                        <div className="min-w-0 space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-sm font-bold text-white">{plugin.name}</span>
                            <Badge variant="outline" className={cn('text-[10px]', badgeMeta.colorClass)}>
                              {badgeMeta.label}
                            </Badge>
                            {plugin.status === 'ready' ? (
                              <span className="inline-flex items-center gap-1 text-[11px] text-emerald-300">
                                <CheckCircle2 className="h-3 w-3" />
                                {plugin.enabled ? '已就绪' : '已停用'}
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 text-[11px] text-rose-300">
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
        </MagicCard>
      </BlurFade>

      {/* ==================== 2. 音质与播放实用控制 ==================== */}
      <SpatialCard3D maxTilt={4} className="p-5 space-y-5">
        {/* 首选音质 */}
        <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-2">
            <Waves className="h-4 w-4 text-cyan-300" />
            <span className="text-sm font-bold text-white">首选音质</span>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {QUALITIES.map((q) => (
              <button
                key={q}
                type="button"
                onClick={() => void setPreferredQuality(q)}
                className={cn(
                  'rounded-full border px-3.5 py-1 text-xs font-semibold uppercase transition',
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
        <div className="flex flex-col gap-2.5 border-t border-white/8 pt-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-2">
            <Gauge className="h-4 w-4 text-cyan-300" />
            <span className="text-sm font-bold text-white">播放倍速</span>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {RATES.map((r) => (
              <button
                key={r}
                type="button"
                onClick={() => void setPlaybackRate(r)}
                className={cn(
                  'tabular-nums rounded-full border px-3 py-1 text-xs font-medium transition',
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
        <div className="flex flex-col gap-3 border-t border-white/8 pt-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-2">
            <Clock className="h-4 w-4 text-cyan-300" />
            <span className="text-sm font-bold text-white">睡眠定时</span>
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
                className="h-7 rounded-full bg-white/8 px-3 text-xs text-white hover:bg-white/15"
              >
                {m}分
              </Button>
            ))}
            {remainingSleepMin && (
              <Button
                size="sm"
                variant="ghost"
                onClick={() => setSleepTimerMinutes(null)}
                className="h-7 rounded-full px-2.5 text-xs text-rose-300 hover:bg-rose-500/15"
              >
                取消
              </Button>
            )}
            <Button
              size="sm"
              variant="outline"
              onClick={() => setEqDialogOpen(true)}
              className="ml-1 h-7 rounded-full border-cyan-400/40 bg-cyan-400/12 px-3 text-xs text-cyan-200 hover:bg-cyan-400/20"
            >
              <Sliders className="mr-1 h-3 w-3" />
              5 段均衡器
            </Button>
          </div>
        </div>
      </SpatialCard3D>

      {/* ==================== 3. 3D 视听体验与换源策略 ==================== */}
      <section className="glass-3d-card divide-y divide-white/8 rounded-[24px] px-5">
        <div className="flex items-center justify-between py-4">
          <div className="pr-4">
            <p className="flex items-center gap-1.5 text-sm font-semibold text-white">
              <ShieldCheck className="h-4 w-4 text-emerald-300" />
              全网无感自动换源兜底
            </p>
            <p className="mt-0.5 text-xs text-white/55">
              主源上游超时或返回 522 时自动探活并切至可用源或 Bilibili 完整音轨
            </p>
          </div>
          <Switch
            checked={settings.autoFallback}
            onCheckedChange={(v) => void updateSettings({ autoFallback: v })}
          />
        </div>

        <div className="flex items-center justify-between py-4">
          <div className="pr-4">
            <p className="flex items-center gap-1.5 text-sm font-semibold text-white">
              <Box className="h-4 w-4 text-cyan-300" />
              全界面 3D 空间透视与光影视差
            </p>
            <p className="mt-0.5 text-xs text-white/55">
              开启卡片 3D 指针倾角与高光折射；低电量时可一键关闭省电
            </p>
          </div>
          <Switch
            checked={settings.spatial3DEnabled}
            onCheckedChange={(v) => void updateSettings({ spatial3DEnabled: v })}
          />
        </div>

        <div className="flex items-center justify-between py-4">
          <div className="pr-4">
            <p className="flex items-center gap-1.5 text-sm font-semibold text-white">
              <Activity className="h-4 w-4 text-violet-300" />
              Smart Beat 声波节拍律动
            </p>
            <p className="mt-0.5 text-xs text-white/55">
              实时采样音频低频能量，驱动乐土几何星环与流体光晕随节拍呼吸
            </p>
          </div>
          <Switch
            checked={settings.smartBeat}
            onCheckedChange={(v) => void updateSettings({ smartBeat: v })}
          />
        </div>

        <div className="flex items-center justify-between py-4">
          <div className="pr-4">
            <p className="flex items-center gap-1.5 text-sm font-semibold text-white">
              <Languages className="h-4 w-4 text-amber-300" />
              双语歌词译文显示
            </p>
            <p className="mt-0.5 text-xs text-white/55">
              播放外语曲目时在乐土舞台底部自动呈现中文翻译
            </p>
          </div>
          <Switch
            checked={settings.showTranslation}
            onCheckedChange={(v) => void updateSettings({ showTranslation: v })}
          />
        </div>
      </section>

      {/* ==================== 4. 国内高速检查更新与一键安装 ==================== */}
      <ChinaAppUpdateCard />

      {/* ==================== 5. 关于与作者署名（阿良木） ==================== */}
      <SpatialCard3D maxTilt={8} className="p-5">
        <div className="flex items-center justify-between gap-4">
          <div className="flex items-center gap-4">
            <img
              src="/icon.png"
              alt="Linse"
              className="h-14 w-14 rounded-2xl border border-white/15 shadow-xl"
            />
            <div>
              <div className="flex items-center gap-2">
                <span className="text-base font-bold text-white">Linse</span>
                <Badge className="bg-white/12 text-[10px] text-cyan-200">v2.5</Badge>
              </div>
              <p className="mt-1 text-xs text-white/65">
                作者：<span className="font-semibold text-white">阿良木</span>
              </p>
            </div>
          </div>

          <span className="hidden text-xs text-white/40 sm:inline">
            3D 空间全网视听播放器
          </span>
        </div>
      </SpatialCard3D>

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
