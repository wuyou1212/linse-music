import { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { AnimateUIProvider } from '@animate-ui/react/provider';
import { ReducedMotionConfig } from '@animate-ui/react/utils/motion';
import {
  Disc3,
  Library,
  Palette,
  Search,
  Settings,
  Sparkles,
} from 'lucide-react';
import { Toaster, toast } from 'sonner';
import { isNativeApp, LinseNative } from '@/services/httpBridge';
import { getAppThemeById } from '@/services/themePresets';
import { TooltipProvider } from '@/components/ui/tooltip';
import { Badge } from '@/components/ui/badge';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { FluidAuraBackdrop } from '@/components/folia/FluidAuraBackdrop';
import { DynamicIslandCapsule } from '@/components/folia/DynamicIslandCapsule';
import { FoliaPlayerBar } from '@/components/folia/FoliaPlayerBar';
import { QueueDialog } from '@/components/folia/StageDialogs';
import { TrackArtwork } from '@/components/folia/TrackArtwork';
import { NowPlayingStageOverlay } from '@/components/elysium/NowPlayingStageOverlay';
import { StartupUpdatePrompt } from '@/components/settings/StartupUpdatePrompt';
import { ThemeGalleryPicker } from '@/components/settings/ThemeGalleryPicker';
import { DiscoverPage } from '@/pages/DiscoverPage';
import { ElysiumPage } from '@/pages/ElysiumPage';
import { LibraryPage } from '@/pages/LibraryPage';
import { SettingsPage } from '@/pages/SettingsPage';
import { useLinseStore } from '@/store/useLinseStore';
import type { NavTab } from '@/types/music';
import { cn } from '@/lib/utils';

const NAV_ITEMS: Array<{
  id: NavTab;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  { id: 'discover', label: '发现', icon: Disc3 },
  { id: 'elysium', label: '乐土', icon: Sparkles },
  { id: 'library', label: '曲库', icon: Library },
  { id: 'settings', label: '设置', icon: Settings },
];

function LinseShell() {
  const activeTab = useLinseStore((s) => s.activeTab);
  const setActiveTab = useLinseStore((s) => s.setActiveTab);
  const setSearchOpen = useLinseStore((s) => s.setSearchOpen);
  const plugins = useLinseStore((s) => s.plugins);
  const neteaseAccount = useLinseStore((s) => s.neteaseAccount);
  const qqAccount = useLinseStore((s) => s.qqAccount);
  const qishuiAccount = useLinseStore((s) => s.qishuiAccount);
  const settings = useLinseStore((s) => s.settings);
  const currentTrack = useLinseStore((s) => s.currentTrack);
  const isPlaying = useLinseStore((s) => s.isPlaying);
  const stageOpen = useLinseStore((s) => s.stageOpen);
  const openElysiumStage = useLinseStore((s) => s.openElysiumStage);
  const initApp = useLinseStore((s) => s.initApp);

  const [themeDialogOpen, setThemeDialogOpen] = useState(false);
  const lastBackPressRef = useRef<number>(0);
  const activeTheme = getAppThemeById(settings.appTheme);
  const isLightTheme = activeTheme.mode === 'light';

  useEffect(() => {
    void initApp();
  }, [initApp]);

  // 响应安卓系统返回键与全面屏侧滑返回手势：严格逐层回退，绝不误退软件
  useEffect(() => {
    const handleBackPress = () => {
      // 1. 优先关闭任意打开的弹窗 Dialog（如换源弹窗、二维码弹窗、均衡器等）
      const openDialog = document.querySelector('[role="dialog"][data-state="open"]');
      if (openDialog) {
        const closeBtn = openDialog.querySelector('button[data-slot="dialog-close"]') as HTMLButtonElement | null;
        if (closeBtn) {
          closeBtn.click();
        } else {
          window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
        }
        return;
      }

      const st = useLinseStore.getState();

      // 2. 全屏流体演出舞台打开时，收起舞台回到画廊/页面
      if (st.stageOpen) {
        st.setStageOpen(false);
        return;
      }

      // 3. 待播队列弹窗打开时，关闭队列
      if (st.queueDrawerOpen) {
        st.setQueueDrawerOpen(false);
        return;
      }

      // 4. 发现页搜索结果抽屉打开时，返回唱片阁
      if (st.activeTab === 'discover' && st.searchOpen) {
        st.clearSearch();
        return;
      }

      // 5. 曲库页若正处于歌单详情内，先退回歌单列表
      if (st.activeTab === 'library') {
        const libEv = new CustomEvent('linse-library-back', { cancelable: true });
        const notPrevented = window.dispatchEvent(libEv);
        if (!notPrevented) return;
      }

      // 6. 非首页标签时，先退回「发现」首页
      if (st.activeTab !== 'discover') {
        st.setActiveTab('discover');
        return;
      }

      // 7. 已处于根页面：2 秒内双击返回才切至后台继续播放，绝不直接杀进程
      const now = Date.now();
      if (now - lastBackPressRef.current < 2000) {
        lastBackPressRef.current = 0;
        if (isNativeApp()) {
          void LinseNative.moveAppToBackground();
        }
      } else {
        lastBackPressRef.current = now;
        toast.info('再按一次返回切至后台播放');
      }
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      const openDialog = document.querySelector('[role="dialog"][data-state="open"]');
      if (openDialog) return; // Dialog 自身已处理 Escape
      const st = useLinseStore.getState();
      if (st.stageOpen) {
        st.setStageOpen(false);
      } else if (st.queueDrawerOpen) {
        st.setQueueDrawerOpen(false);
      } else if (st.activeTab === 'discover' && st.searchOpen) {
        st.clearSearch();
      }
    };

    window.addEventListener('linse-back-press', handleBackPress);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('linse-back-press', handleBackPress);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, []);

  const activePluginCount = plugins.filter((p) => p.enabled && p.status === 'ready').length;
  const connectedAccountsCount =
    (neteaseAccount?.connected ? 1 : 0) +
    (qqAccount?.connected ? 1 : 0) +
    (qishuiAccount?.connected ? 1 : 0);
  const inElysium = activeTab === 'elysium';
  const showDynamicIsland = Boolean(
    currentTrack && !stageOpen && settings.dynamicIslandEnabled !== false && !inElysium,
  );

  return (
    <div
      className={cn(
        'relative flex h-full w-full overflow-hidden',
        isLightTheme ? 'text-[var(--linse-ink)]' : 'text-zinc-50',
      )}
    >
      {/* 全视口专辑流体光晕 + 悬浮微粒背景 */}
      <FluidAuraBackdrop />

      {/* 3D 空间应用外壳（展开全屏演出舞台时彻底退隐，零透底） */}
      <div
        aria-hidden={stageOpen}
        className={cn(
          'relative z-10 flex h-full w-full flex-col transition-all duration-300 lg:flex-row lg:gap-4 lg:p-4',
          stageOpen && 'pointer-events-none scale-[0.97] opacity-0',
        )}
      >
        {/* 桌面端 3D 磨砂玻璃侧栏 */}
        <aside className="glass-3d-slab hidden w-64 shrink-0 flex-col justify-between rounded-[28px] p-4 lg:flex">
            <div className="space-y-6">
              {/* 品牌标识（采用全新磨砂光学叶瓣图标，署名阿良木） */}
              <div className="flex items-center justify-between gap-2 px-2 pt-1">
                <div className="flex items-center gap-3">
                  <img
                    src="/icon.png"
                    alt="Linse"
                    className="h-11 w-11 rounded-2xl border border-white/20 shadow-[0_10px_28px_rgba(0,0,0,0.35)]"
                  />
                  <div>
                    <p className="text-base font-bold tracking-tight text-white">Linse</p>
                    <p className="text-[11px] text-white/50">by 阿良木</p>
                  </div>
                </div>
                <button
                  type="button"
                  title={`切换外观主题（当前：${activeTheme.name}）`}
                  aria-label="切换外观主题"
                  onClick={() => setThemeDialogOpen(true)}
                  className="glass-3d-dock flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-cyan-200 transition hover:scale-105 active:scale-95"
                >
                  <Palette className="h-4 w-4" />
                </button>
              </div>

              {/* 4 栏精简 3D 导航 */}
              <nav className="space-y-1.5" aria-label="主导航">
                {NAV_ITEMS.map((item) => {
                  const Icon = item.icon;
                  const active = activeTab === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => setActiveTab(item.id)}
                      className={cn(
                        'relative flex w-full items-center justify-between rounded-2xl px-3.5 py-2.5 text-sm font-medium transition-colors',
                        active ? 'text-white' : 'text-white/60 hover:bg-white/[0.05] hover:text-white',
                      )}
                    >
                      {active && (
                        <motion.span
                          layoutId="desktopSidebarPill"
                          transition={{ type: 'spring', stiffness: 360, damping: 30 }}
                          className="absolute inset-0 rounded-2xl border border-white/18 bg-white/[0.12] shadow-[inset_0_1px_0_rgba(255,255,255,0.22),0_10px_24px_rgba(0,0,0,0.35)]"
                        />
                      )}
                      <span className="relative z-10 flex items-center gap-3">
                        <Icon
                          className={cn(
                            'h-4 w-4',
                            active ? 'text-cyan-300' : 'text-white/55',
                          )}
                        />
                        {item.label}
                      </span>
                      {item.id === 'settings' && (activePluginCount > 0 || connectedAccountsCount > 0) && (
                        <Badge className="relative z-10 bg-cyan-400/20 px-1.5 py-0 text-[10px] text-cyan-200">
                          {activePluginCount + connectedAccountsCount}
                        </Badge>
                      )}
                    </button>
                  );
                })}
              </nav>

              {/* 已接入的网易云 / QQ 音乐 / 汽水音乐个人账号状态徽章 */}
              {(neteaseAccount?.connected || qqAccount?.connected || qishuiAccount?.connected) && (
                <div className="space-y-1.5 border-t border-white/10 pt-3">
                  {neteaseAccount?.connected && (
                    <button
                      type="button"
                      onClick={() => setActiveTab('library')}
                      className="flex w-full items-center gap-2 rounded-xl bg-rose-500/10 px-2.5 py-1.5 text-left transition hover:bg-rose-500/20"
                    >
                      {neteaseAccount.avatarUrl ? (
                        <img
                          src={neteaseAccount.avatarUrl}
                          alt={neteaseAccount.nickname}
                          referrerPolicy="no-referrer"
                          className="h-6 w-6 rounded-full object-cover"
                        />
                      ) : (
                        <span className="flex h-6 w-6 items-center justify-center rounded-full bg-rose-500/30 text-[10px] font-bold text-rose-100">
                          云
                        </span>
                      )}
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-[11px] font-semibold text-rose-100">
                          {neteaseAccount.nickname}
                        </p>
                        <p className="text-[9px] text-rose-200/65">网易云已同步</p>
                      </div>
                    </button>
                  )}
                  {qqAccount?.connected && (
                    <button
                      type="button"
                      onClick={() => setActiveTab('library')}
                      className="flex w-full items-center gap-2 rounded-xl bg-emerald-500/10 px-2.5 py-1.5 text-left transition hover:bg-emerald-500/20"
                    >
                      {qqAccount.avatarUrl ? (
                        <img
                          src={qqAccount.avatarUrl}
                          alt={qqAccount.nickname}
                          referrerPolicy="no-referrer"
                          className="h-6 w-6 rounded-full object-cover"
                        />
                      ) : (
                        <span className="flex h-6 w-6 items-center justify-center rounded-full bg-emerald-500/30 text-[10px] font-bold text-emerald-100">
                          Q
                        </span>
                      )}
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-[11px] font-semibold text-emerald-100">
                          {qqAccount.nickname}
                        </p>
                        <p className="text-[9px] text-emerald-200/65">QQ 音乐已同步</p>
                      </div>
                    </button>
                  )}
                  {qishuiAccount?.connected && (
                    <button
                      type="button"
                      onClick={() => setActiveTab('library')}
                      className="flex w-full items-center gap-2 rounded-xl bg-cyan-500/10 px-2.5 py-1.5 text-left transition hover:bg-cyan-500/20"
                    >
                      {qishuiAccount.avatarUrl ? (
                        <img
                          src={qishuiAccount.avatarUrl}
                          alt={qishuiAccount.nickname}
                          referrerPolicy="no-referrer"
                          className="h-6 w-6 rounded-full object-cover"
                        />
                      ) : (
                        <span className="flex h-6 w-6 items-center justify-center rounded-full bg-cyan-500/30 text-[10px] font-bold text-cyan-100">
                          汽
                        </span>
                      )}
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-[11px] font-semibold text-cyan-100">
                          {qishuiAccount.nickname}
                        </p>
                        <p className="text-[9px] text-cyan-200/65">汽水音乐已同步</p>
                      </div>
                    </button>
                  )}
                </div>
              )}
            </div>

            {/* 侧栏底部：3D 黑胶速览卡，一键展开全屏视觉舞台 */}
            <button
              type="button"
              onClick={() => {
                if (currentTrack) openElysiumStage();
                else setActiveTab('elysium');
              }}
              className="glass-3d-card group flex items-center gap-3 rounded-2xl p-3 text-left transition hover:border-cyan-400/40"
            >
              <div className="relative h-11 w-11 shrink-0">
                <div
                  className={cn(
                    'vinyl-grooves absolute inset-0.5 translate-x-2 rounded-full opacity-90',
                    isPlaying && 'animate-vinyl-spin',
                  )}
                />
                <TrackArtwork
                  src={currentTrack?.artworkUrl}
                  alt={currentTrack?.title || '演出舞台'}
                  isLive={currentTrack?.isLive}
                  className="relative z-10 h-full w-full rounded-xl ring-1 ring-white/20"
                />
              </div>
              <div className="min-w-0 flex-1 pl-1">
                <p className="flex items-center gap-1 text-xs font-bold text-cyan-200">
                  <Sparkles className="h-3 w-3" />
                  {currentTrack ? '展开全屏演出舞台' : '浏览乐土唱片画廊'}
                </p>
                <p className="mt-0.5 truncate text-[11px] text-white/60">
                  {currentTrack ? currentTrack.title : '点击唱片冲入流体歌词剧场'}
                </p>
              </div>
            </button>
          </aside>

        {/* 右侧主视口 */}
        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          {/* 移动端紧凑 3D 玻璃顶栏（仅首页「发现」保留；播放时自动让出正中空间给灵动岛胶囊，左中右绝对对称零重叠） */}
          {activeTab === 'discover' && (
            <header
              style={{
                paddingTop:
                  'calc(max(env(safe-area-inset-top, 0px), var(--linse-safe-top, 0px)) + 8px)',
              }}
              className="flex items-center justify-between px-4 pb-2 lg:hidden"
            >
              <div className="flex items-center gap-2">
                <img
                  src="/icon.png"
                  alt="Linse"
                  className="h-8 w-8 rounded-xl border border-white/18 shadow-md"
                />
                <div className="flex items-baseline">
                  <span className="text-sm font-bold tracking-tight text-white">Linse</span>
                  {!showDynamicIsland && (
                    <span className="ml-1.5 text-[10px] text-white/45">阿良木</span>
                  )}
                </div>
              </div>

              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  aria-label="切换外观主题"
                  title={`切换主题（当前：${activeTheme.name}）`}
                  onClick={() => setThemeDialogOpen(true)}
                  className="glass-3d-dock flex h-9 w-9 items-center justify-center rounded-full text-cyan-200 transition active:scale-95"
                >
                  <Palette className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  aria-label="快捷全网搜索"
                  onClick={() => {
                    const st = useLinseStore.getState();
                    st.setSearchOpen(!st.searchOpen);
                  }}
                  className="glass-3d-dock flex h-9 w-9 items-center justify-center rounded-full text-white/85"
                >
                  <Search className="h-4 w-4" />
                </button>
                {currentTrack && !showDynamicIsland && (
                  <button
                    type="button"
                    onClick={() => openElysiumStage()}
                    className="glass-3d-dock flex h-9 items-center gap-1 rounded-full px-3 text-xs font-medium text-cyan-100"
                  >
                    <Sparkles className="h-3.5 w-3.5 text-cyan-300" />
                    舞台
                  </button>
                )}
              </div>
            </header>
          )}

          {/* 主内容滚动区（非首页隐藏外层顶栏后自动补足状态栏安全边距） */}
          <main
            className={cn(
              'min-h-0 flex-1',
              inElysium
                ? 'overflow-hidden p-0'
                : cn(
                    'linse-scroll overflow-y-auto px-4 sm:px-6 lg:px-4 lg:pt-2',
                    activeTab === 'discover' ? 'pt-2' : 'lg:pt-2',
                  ),
            )}
            style={
              !inElysium && activeTab !== 'discover'
                ? {
                    paddingTop: showDynamicIsland
                      ? 'calc(max(env(safe-area-inset-top, 0px), var(--linse-safe-top, 0px)) + 52px)'
                      : 'calc(max(env(safe-area-inset-top, 0px), var(--linse-safe-top, 0px)) + 14px)',
                  }
                : undefined
            }
          >
            <AnimatePresence mode="wait">
              <motion.div
                key={activeTab}
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -6 }}
                transition={{ duration: 0.2, ease: 'easeOut' }}
                className={inElysium ? 'h-full w-full' : undefined}
              >
                {activeTab === 'discover' && <DiscoverPage />}
                {activeTab === 'elysium' && <ElysiumPage />}
                {activeTab === 'library' && <LibraryPage />}
                {activeTab === 'settings' && <SettingsPage />}
              </motion.div>
            </AnimatePresence>
          </main>

          {/* 底部悬浮播放控制坞 + 移动端 4 栏 3D 胶囊导航 */}
          <div
            style={{
              paddingBottom:
                'calc(max(env(safe-area-inset-bottom, 0px), var(--linse-safe-bottom, 0px)) + 10px)',
            }}
            className="shrink-0 space-y-2 px-3 pt-1.5 sm:px-4 lg:px-0 lg:pb-0"
          >
            <FoliaPlayerBar />

            <nav
              aria-label="移动端导航"
              className="glass-3d-dock grid grid-cols-4 items-center rounded-full p-1 lg:hidden"
            >
              {NAV_ITEMS.map((item) => {
                const Icon = item.icon;
                const active = activeTab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setActiveTab(item.id)}
                    className={cn(
                      'relative flex flex-col items-center justify-center gap-0.5 rounded-full py-2 text-[10px] font-medium transition',
                      active ? 'text-cyan-200' : 'text-white/55',
                    )}
                  >
                    {active && (
                      <motion.span
                        layoutId="mobileNavCapsule"
                        transition={{ type: 'spring', stiffness: 360, damping: 30 }}
                        className="absolute inset-0 rounded-full border border-white/15 bg-white/[0.12] shadow-inner"
                      />
                    )}
                    <span className="relative z-10">
                      <Icon className="h-4 w-4" />
                    </span>
                    <span className="relative z-10">{item.label}</span>
                  </button>
                );
              })}
            </nav>
          </div>
        </div>
      </div>

      {/* 顶部交互式应用内灵动岛（实时歌词 + 展开播控卡片） */}
      <DynamicIslandCapsule />

      {/* 全屏 WebGL 流体沉浸演出舞台 */}
      <NowPlayingStageOverlay />

      {/* 全局待播队列弹窗 */}
      <QueueDialog />

      {/* 快捷 8 主题切换画廊弹窗（首页与桌面端侧栏一键直达） */}
      <Dialog open={themeDialogOpen} onOpenChange={setThemeDialogOpen}>
        <DialogContent className="glass-3d-slab max-h-[82vh] max-w-lg overflow-y-auto border-white/15 text-white">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-base">
              <Palette className="h-4 w-4 text-cyan-300" />
              外观与高定主题画廊
            </DialogTitle>
            <DialogDescription className="text-xs text-white/55">
              4 套明朗浅色艺术画廊 + 4 套深邃暗夜丝绒主题，点选即刻实时换肤
            </DialogDescription>
          </DialogHeader>
          <ThemeGalleryPicker compact />
        </DialogContent>
      </Dialog>

      {/* 启动自动检查更新弹窗 */}
      <StartupUpdatePrompt />

      {/* 玻璃质感全局消息提醒（自动避开手机状态栏与灵动岛胶囊，并随浅/深主题自动换肤） */}
      <Toaster
        theme={activeTheme.mode}
        position="top-center"
        toastOptions={{
          style: isLightTheme
            ? {
                marginTop: showDynamicIsland
                  ? 'calc(max(env(safe-area-inset-top, 0px), var(--linse-safe-top, 0px)) + 50px)'
                  : 'max(env(safe-area-inset-top, 0px), var(--linse-safe-top, 0px))',
                background: 'rgba(255, 255, 255, 0.92)',
                backdropFilter: 'blur(24px)',
                border: '1px solid rgba(15, 23, 42, 0.12)',
                color: activeTheme.previewInk,
                boxShadow: '0 14px 36px -10px rgba(15, 23, 42, 0.18)',
              }
            : {
                marginTop: showDynamicIsland
                  ? 'calc(max(env(safe-area-inset-top, 0px), var(--linse-safe-top, 0px)) + 50px)'
                  : 'max(env(safe-area-inset-top, 0px), var(--linse-safe-top, 0px))',
                background: 'rgba(15, 17, 26, 0.9)',
                backdropFilter: 'blur(24px)',
                border: '1px solid rgba(255,255,255,0.16)',
                color: '#fafafa',
              },
        }}
      />
    </div>
  );
}

export default function App() {
  return (
    <AnimateUIProvider tempo={1}>
      <ReducedMotionConfig>
        <TooltipProvider>
          <LinseShell />
        </TooltipProvider>
      </ReducedMotionConfig>
    </AnimateUIProvider>
  );
}
