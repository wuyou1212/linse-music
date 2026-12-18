import { useEffect, useRef, useState } from 'react';
import QRCode from 'qrcode';
import {
  CheckCircle2,
  ExternalLink,
  Globe,
  KeyRound,
  Library,
  Link2,
  Loader2,
  LogOut,
  Plus,
  QrCode,
  RefreshCw,
  UserCheck,
  UserRound,
} from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { createNeteaseQrLogin, pollNeteaseQrLogin } from '@/services/accounts/neteaseAccount';
import { isNativeApp, LinseNative } from '@/services/httpBridge';
import { useLinseStore } from '@/store/useLinseStore';
import type { ConnectedAccount } from '@/types/music';
import { cn } from '@/lib/utils';

type AccountProvider = 'netease' | 'qq' | 'qishui';
type LoginTab = 'uid' | 'web' | 'cookie';

interface ProviderMeta {
  id: AccountProvider;
  shortName: string;
  brandName: string;
  symbol: string;
  loginUrl: string;
  dotColor: string;
  accentText: string;
  accentBadge: string;
  symbolClass: string;
}

const PROVIDERS: ProviderMeta[] = [
  {
    id: 'netease',
    shortName: '网易云',
    brandName: '网易云音乐',
    symbol: '云',
    loginUrl: 'https://music.163.com/',
    dotColor: '#fb7185',
    accentText: 'text-rose-300',
    accentBadge: 'border-rose-400/35 bg-rose-500/15 text-rose-200',
    symbolClass: 'border-rose-400/40 bg-rose-500/20 text-rose-200',
  },
  {
    id: 'qq',
    shortName: 'QQ 音乐',
    brandName: 'QQ 音乐',
    symbol: 'Q',
    loginUrl: 'https://y.qq.com/',
    dotColor: '#34d399',
    accentText: 'text-emerald-300',
    accentBadge: 'border-emerald-400/35 bg-emerald-500/15 text-emerald-200',
    symbolClass: 'border-emerald-400/40 bg-emerald-500/20 text-emerald-200',
  },
  {
    id: 'qishui',
    shortName: '汽水音乐',
    brandName: '汽水音乐',
    symbol: '汽',
    loginUrl: 'https://music.douyin.com/qishui/',
    dotColor: '#22d3ee',
    accentText: 'text-cyan-300',
    accentBadge: 'border-cyan-400/35 bg-cyan-500/15 text-cyan-200',
    symbolClass: 'border-cyan-400/40 bg-cyan-500/20 text-cyan-200',
  },
];

interface SingleAccountBodyProps {
  meta: ProviderMeta;
  account: ConnectedAccount | null;
  busy: boolean;
  onConnect: (authMode: 'cookie' | 'uid', credential: string) => Promise<void>;
  onDisconnect: () => Promise<void>;
  onRefresh: () => Promise<void>;
  onAppendQishuiLink?: (link: string) => Promise<void>;
  onOpenLibrary: () => void;
}

function SingleAccountBody({
  meta,
  account,
  busy,
  onConnect,
  onDisconnect,
  onRefresh,
  onAppendQishuiLink,
  onOpenLibrary,
}: SingleAccountBodyProps) {
  const isNetease = meta.id === 'netease';
  const isQishui = meta.id === 'qishui';
  const [loginTab, setLoginTab] = useState<LoginTab>('uid');
  const [inputVal, setInputVal] = useState('');
  const [appendLink, setAppendLink] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const [qrOpen, setQrOpen] = useState(false);
  const [qrDataUrl, setQrDataUrl] = useState('');
  const [qrStatusText, setQrStatusText] = useState('正在生成官方登录二维码...');
  const pollRef = useRef<number | null>(null);

  const stopQrPolling = () => {
    if (pollRef.current !== null) {
      window.clearInterval(pollRef.current);
      pollRef.current = null;
    }
  };

  useEffect(() => () => stopQrPolling(), []);

  const handleSubmitForm = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!inputVal.trim()) return;
    setSubmitting(true);
    try {
      await onConnect(loginTab === 'cookie' ? 'cookie' : 'uid', inputVal.trim());
      setInputVal('');
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      if (meta.id === 'qq' && loginTab === 'uid' && /隐私保护|网页登录/.test(msg)) {
        setLoginTab('web');
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleAppendQishui = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!appendLink.trim() || !onAppendQishuiLink) return;
    setSubmitting(true);
    try {
      await onAppendQishuiLink(appendLink.trim());
      setAppendLink('');
    } catch {
      // toast 已提示
    } finally {
      setSubmitting(false);
    }
  };

  const startNeteaseQrLogin = async () => {
    stopQrPolling();
    setQrOpen(true);
    setQrDataUrl('');
    setQrStatusText('正在向网易云官方请求二维码...');
    try {
      const { unikey, qrUrl } = await createNeteaseQrLogin();
      const dataUrl = await QRCode.toDataURL(qrUrl, {
        width: 220,
        margin: 2,
        color: { dark: '#09090b', light: '#ffffff' },
      });
      setQrDataUrl(dataUrl);
      setQrStatusText('请打开「网易云音乐」App 扫一扫确认登录');

      pollRef.current = window.setInterval(() => {
        void pollNeteaseQrLogin(unikey)
          .then(async (res) => {
            if (res.status === 'scanned') {
              setQrStatusText('已扫码，请在手机上点击确认登录');
            } else if (res.status === 'expired') {
              stopQrPolling();
              setQrStatusText('二维码已过期，请点击下方重新生成');
            } else if (res.status === 'success' && res.cookie) {
              stopQrPolling();
              setQrStatusText('授权成功，正在同步你的歌单...');
              try {
                await onConnect('cookie', res.cookie);
                setQrOpen(false);
              } catch {
                setQrStatusText('同步失败，请重试');
              }
            }
          })
          .catch(() => {});
      }, 2200);
    } catch (err) {
      setQrStatusText(err instanceof Error ? err.message : '二维码获取失败');
    }
  };

  const handleWebLogin = async () => {
    if (isNativeApp()) {
      setSubmitting(true);
      try {
        const res = await LinseNative.openWebLogin({
          provider: meta.id,
          url: meta.loginUrl,
          title: `${meta.brandName}电脑版网页登录`,
          clearExisting: !account?.connected,
        });
        if (res.cancelled) {
          toast.info('已取消网页登录');
          return;
        }
        if (res.cookie && res.cookie.trim()) {
          await onConnect('cookie', res.cookie);
        } else {
          toast.error('未检测到登录态 Cookie，请确认已完成登录后再点右上角「完成授权」');
        }
      } catch (err) {
        toast.error(err instanceof Error ? err.message : '网页登录失败');
      } finally {
        setSubmitting(false);
      }
      return;
    }

    if (isNetease) {
      void startNeteaseQrLogin();
    } else {
      window.open(meta.loginUrl, '_blank', 'noopener,noreferrer');
      setLoginTab('cookie');
      toast.info(`已在浏览器打开${meta.brandName}电脑版官网，登录后复制 Cookie 粘贴即可`);
    }
  };

  return (
    <>
      <div className="space-y-3.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <span
              className={cn(
                'flex h-8 w-8 items-center justify-center rounded-xl border text-xs font-black',
                meta.symbolClass,
              )}
            >
              {meta.symbol}
            </span>
            <div>
              <p className="text-sm font-bold text-white">{meta.brandName}</p>
              <p className="text-[11px] text-white/50">
                {account?.connected
                  ? '已接入乐土画廊、发现唱片架与云端曲库'
                  : isQishui
                    ? '支持汽水歌单分享链接秒同步、电脑版网页登录与 Cookie'
                    : '支持账号直连同步歌单、电脑版网页登录与 Cookie'}
              </p>
            </div>
          </div>

          {account?.connected && (
            <Badge variant="outline" className={cn('text-[10px]', meta.accentBadge)}>
              <CheckCircle2 className="mr-1 h-3 w-3" />
              {account.vipLabel || '已连接'}
            </Badge>
          )}
        </div>

        {account?.connected ? (
          <div className="space-y-3">
            <div className="flex items-center gap-3 rounded-2xl border border-white/10 bg-white/[0.04] p-3">
              {account.avatarUrl ? (
                <img
                  src={account.avatarUrl}
                  alt={account.nickname}
                  referrerPolicy="no-referrer"
                  className="h-10 w-10 rounded-full border border-white/20 object-cover"
                />
              ) : (
                <div className="flex h-10 w-10 items-center justify-center rounded-full bg-white/10">
                  <UserCheck className={cn('h-5 w-5', meta.accentText)} />
                </div>
              )}
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-bold text-white">{account.nickname}</p>
                <p className="mt-0.5 text-[11px] text-white/55">
                  ID: {account.uid} · 已同步 {account.playlists.length} 个云端歌单
                </p>
              </div>
            </div>

            {/* 汽水音乐专属：已连接后仍可随时追加导入更多汽水 App 分享歌单 */}
            {isQishui && onAppendQishuiLink && (
              <form onSubmit={handleAppendQishui} className="flex gap-2">
                <Input
                  value={appendLink}
                  onChange={(e) => setAppendLink(e.target.value)}
                  placeholder="继续粘贴汽水歌单分享链接追加同步..."
                  className="h-9 flex-1 rounded-xl border-white/14 bg-white/[0.05] text-xs text-white placeholder:text-white/40"
                />
                <Button
                  type="submit"
                  size="sm"
                  disabled={submitting || !appendLink.trim()}
                  className="h-9 shrink-0 rounded-xl bg-cyan-400/20 px-3 text-xs text-cyan-100 hover:bg-cyan-400/30"
                >
                  <Plus className="mr-1 h-3.5 w-3.5" />
                  导入
                </Button>
              </form>
            )}

            <div className="flex flex-wrap items-center gap-2">
              <Button
                size="sm"
                onClick={onOpenLibrary}
                className="btn-3d-tactile h-8 rounded-full bg-white px-3.5 text-xs font-semibold text-zinc-950 hover:bg-zinc-200"
              >
                <Library className="mr-1.5 h-3.5 w-3.5" />
                查看歌单
              </Button>
              <Button
                size="sm"
                variant="secondary"
                disabled={busy}
                onClick={() => void onRefresh()}
                className="h-8 rounded-full bg-white/10 px-3 text-xs text-white hover:bg-white/15"
              >
                <RefreshCw className={cn('mr-1 h-3.5 w-3.5', busy && 'animate-spin')} />
                同步
              </Button>
              {account.authMode !== 'cookie' && (
                <Button
                  size="sm"
                  variant="outline"
                  disabled={submitting}
                  onClick={() => void handleWebLogin()}
                  className="h-8 rounded-full border-cyan-400/35 bg-cyan-400/12 px-3 text-xs text-cyan-200 hover:bg-cyan-400/20"
                >
                  <Globe className="mr-1 h-3.5 w-3.5" />
                  电脑版网页授权
                </Button>
              )}
              <Button
                size="sm"
                variant="ghost"
                onClick={() => void onDisconnect()}
                className="ml-auto h-8 rounded-full px-2.5 text-xs text-white/60 hover:bg-rose-500/15 hover:text-rose-300"
              >
                <LogOut className="mr-1 h-3.5 w-3.5" />
                断开
              </Button>
            </div>
          </div>
        ) : (
          <div className="space-y-3">
            <div className="grid grid-cols-3 gap-1 rounded-xl bg-white/[0.05] p-1">
              <button
                type="button"
                onClick={() => setLoginTab('uid')}
                className={cn(
                  'flex items-center justify-center gap-1 rounded-lg py-1.5 text-[11px] font-medium transition',
                  loginTab === 'uid'
                    ? 'bg-white text-zinc-950 shadow-sm'
                    : 'text-white/65 hover:text-white',
                )}
              >
                {isQishui ? <Link2 className="h-3 w-3" /> : <UserRound className="h-3 w-3" />}
                {isNetease ? 'UID 同步' : isQishui ? '分享链接' : 'QQ 号直连'}
              </button>
              <button
                type="button"
                onClick={() => setLoginTab('web')}
                className={cn(
                  'flex items-center justify-center gap-1 rounded-lg py-1.5 text-[11px] font-medium transition',
                  loginTab === 'web'
                    ? 'bg-white text-zinc-950 shadow-sm'
                    : 'text-white/65 hover:text-white',
                )}
              >
                <Globe className="h-3 w-3" />
                网页登录
              </button>
              <button
                type="button"
                onClick={() => setLoginTab('cookie')}
                className={cn(
                  'flex items-center justify-center gap-1 rounded-lg py-1.5 text-[11px] font-medium transition',
                  loginTab === 'cookie'
                    ? 'bg-white text-zinc-950 shadow-sm'
                    : 'text-white/65 hover:text-white',
                )}
              >
                <KeyRound className="h-3 w-3" />
                Cookie
              </button>
            </div>

            {loginTab === 'web' ? (
              <div className="space-y-2.5 rounded-2xl border border-white/10 bg-white/[0.03] p-3.5">
                <p className="text-xs leading-relaxed text-white/65">
                  {isNativeApp()
                    ? `已锁定${meta.brandName}电脑版官网（支持双指放大登录、顶部可随时切换账号）；登录任意账号自动捕获 Cookie 同步歌单。`
                    : isNetease
                      ? '支持使用手机「网易云音乐」App 直接扫码完成官方授权，免复制 Cookie。'
                      : `手机 APK 端点击即可在软件内弹出${meta.brandName}电脑版官方登录页自动捕 Cookie。`}
                </p>
                <div className="flex flex-wrap gap-2">
                  <Button
                    size="sm"
                    disabled={submitting}
                    onClick={() => void handleWebLogin()}
                    className="btn-3d-tactile h-9 rounded-full bg-white px-4 text-xs font-semibold text-zinc-950 hover:bg-zinc-200"
                  >
                    {submitting ? (
                      <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                    ) : isNetease && !isNativeApp() ? (
                      <QrCode className="mr-1.5 h-3.5 w-3.5" />
                    ) : (
                      <ExternalLink className="mr-1.5 h-3.5 w-3.5" />
                    )}
                    {isNativeApp()
                      ? `打开${meta.brandName}电脑版登录`
                      : isNetease
                        ? '打开官方二维码扫码登录'
                        : `前往${meta.brandName}官网`}
                  </Button>
                  {isNetease && isNativeApp() && (
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => void startNeteaseQrLogin()}
                      className="h-9 rounded-full border-white/16 bg-white/[0.06] px-3.5 text-xs text-white"
                    >
                      <QrCode className="mr-1.5 h-3.5 w-3.5 text-rose-300" />
                      二维码扫码
                    </Button>
                  )}
                </div>
              </div>
            ) : (
              <form onSubmit={handleSubmitForm} className="space-y-2.5">
                {loginTab === 'uid' ? (
                  <Input
                    value={inputVal}
                    onChange={(e) => setInputVal(e.target.value)}
                    placeholder={
                      isNetease
                        ? '输入网易云纯数字 UID 或个人主页链接'
                        : isQishui
                          ? '粘贴汽水音乐 App 分享的歌单链接（qishui.douyin.com/s/...）'
                          : '输入公开主页 QQ 号（私密账号请切「网页登录」）'
                    }
                    className="h-10 rounded-xl border-white/14 bg-white/[0.06] text-xs text-white placeholder:text-white/40"
                  />
                ) : (
                  <textarea
                    value={inputVal}
                    onChange={(e) => setInputVal(e.target.value)}
                    rows={2}
                    placeholder={
                      isNetease
                        ? '粘贴含 MUSIC_U=... 的网页端 Cookie'
                        : isQishui
                          ? '粘贴含 sessionid / sid_tt / ttwid 的汽水音乐网页 Cookie'
                          : '粘贴含 uin 与 qm_keyst 的 QQ 音乐网页端 Cookie'
                    }
                    className="w-full rounded-xl border border-white/14 bg-white/[0.06] p-2.5 font-mono text-[11px] text-white placeholder:text-white/40 focus:border-cyan-400/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400/60"
                  />
                )}

                <div className="flex items-center justify-between gap-2">
                  <span className="text-[10px] text-white/45">
                    {loginTab === 'uid'
                      ? isQishui
                        ? '在汽水音乐歌单点「分享 → 复制链接」直接粘贴'
                        : isNetease
                          ? '免密同步公开自建歌单与曲目'
                          : '仅公开主页可免密直连；私密号请用「网页登录」'
                      : '凭据仅保存在本机设备'}
                  </span>
                  <Button
                    type="submit"
                    size="sm"
                    disabled={submitting || !inputVal.trim()}
                    className="btn-3d-tactile h-8 shrink-0 rounded-full bg-white px-4 text-xs font-semibold text-zinc-950 hover:bg-zinc-200"
                  >
                    {submitting ? <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" /> : null}
                    立即接入
                  </Button>
                </div>
              </form>
            )}
          </div>
        )}
      </div>

      {isNetease && (
        <Dialog
          open={qrOpen}
          onOpenChange={(open) => {
            setQrOpen(open);
            if (!open) stopQrPolling();
          }}
        >
          <DialogContent className="glass-3d-slab max-w-xs border-white/15 text-center text-white">
            <DialogHeader>
              <DialogTitle className="text-center text-base">网易云音乐扫码登录</DialogTitle>
              <DialogDescription className="text-center text-xs text-white/60">
                直连网易云官方授权接口，扫码后自动同步私密歌单与每日推荐
              </DialogDescription>
            </DialogHeader>
            <div className="flex flex-col items-center gap-3 py-2">
              {qrDataUrl ? (
                <div className="overflow-hidden rounded-2xl border-4 border-white bg-white p-1 shadow-xl">
                  <img src={qrDataUrl} alt="网易云登录二维码" className="h-48 w-48" />
                </div>
              ) : (
                <div className="flex h-48 w-48 items-center justify-center rounded-2xl bg-white/10">
                  <Loader2 className="h-8 w-8 animate-spin text-rose-300" />
                </div>
              )}
              <p className="text-xs font-medium text-white/80">{qrStatusText}</p>
              <Button
                size="sm"
                variant="secondary"
                onClick={() => void startNeteaseQrLogin()}
                className="rounded-full bg-white/10 px-4 text-xs text-white hover:bg-white/15"
              >
                <RefreshCw className="mr-1.5 h-3.5 w-3.5" />
                刷新二维码
              </Button>
            </div>
          </DialogContent>
        </Dialog>
      )}
    </>
  );
}

/** 网易云 / QQ 音乐 / 汽水音乐三合一紧凑收纳账号中心（告别三张占满屏幕的长卡片） */
export function AccountConnectCards() {
  const neteaseAccount = useLinseStore((s) => s.neteaseAccount);
  const qqAccount = useLinseStore((s) => s.qqAccount);
  const qishuiAccount = useLinseStore((s) => s.qishuiAccount);
  const accountBusy = useLinseStore((s) => s.accountBusy);
  const connectNetease = useLinseStore((s) => s.connectNetease);
  const disconnectNetease = useLinseStore((s) => s.disconnectNetease);
  const refreshNeteaseAccount = useLinseStore((s) => s.refreshNeteaseAccount);
  const connectQQ = useLinseStore((s) => s.connectQQ);
  const disconnectQQ = useLinseStore((s) => s.disconnectQQ);
  const refreshQQAccount = useLinseStore((s) => s.refreshQQAccount);
  const connectQishui = useLinseStore((s) => s.connectQishui);
  const disconnectQishui = useLinseStore((s) => s.disconnectQishui);
  const refreshQishuiAccount = useLinseStore((s) => s.refreshQishuiAccount);
  const addQishuiPlaylistLink = useLinseStore((s) => s.addQishuiPlaylistLink);
  const setActiveTab = useLinseStore((s) => s.setActiveTab);

  const [activeProvider, setActiveProvider] = useState<AccountProvider>('qq');

  const accountMap: Record<AccountProvider, ConnectedAccount | null> = {
    netease: neteaseAccount,
    qq: qqAccount,
    qishui: qishuiAccount,
  };

  const activeMeta = PROVIDERS.find((p) => p.id === activeProvider) || PROVIDERS[0];

  return (
    <div className="space-y-3.5">
      {/* 顶部三平台快速切换胶囊（带实时绿/红/青在线状态圆点） */}
      <div className="grid grid-cols-3 gap-1.5 rounded-2xl border border-white/10 bg-white/[0.04] p-1">
        {PROVIDERS.map((p) => {
          const connected = Boolean(accountMap[p.id]?.connected);
          const selected = activeProvider === p.id;
          return (
            <button
              key={p.id}
              type="button"
              onClick={() => setActiveProvider(p.id)}
              className={cn(
                'flex items-center justify-center gap-1.5 rounded-xl py-2 text-xs font-semibold transition',
                selected
                  ? 'bg-white text-zinc-950 shadow-sm'
                  : 'text-white/70 hover:bg-white/[0.06] hover:text-white',
              )}
            >
              <span
                className="h-2 w-2 rounded-full"
                style={{
                  backgroundColor: connected ? p.dotColor : 'rgba(255,255,255,0.22)',
                  boxShadow: connected ? `0 0 8px ${p.dotColor}` : 'none',
                }}
              />
              <span>{p.shortName}</span>
            </button>
          );
        })}
      </div>

      {/* 当前选中平台的紧凑表单/状态区 */}
      <SingleAccountBody
        key={activeMeta.id}
        meta={activeMeta}
        account={accountMap[activeMeta.id]}
        busy={accountBusy}
        onConnect={
          activeMeta.id === 'netease'
            ? connectNetease
            : activeMeta.id === 'qq'
              ? connectQQ
              : connectQishui
        }
        onDisconnect={
          activeMeta.id === 'netease'
            ? disconnectNetease
            : activeMeta.id === 'qq'
              ? disconnectQQ
              : disconnectQishui
        }
        onRefresh={
          activeMeta.id === 'netease'
            ? refreshNeteaseAccount
            : activeMeta.id === 'qq'
              ? refreshQQAccount
              : refreshQishuiAccount
        }
        onAppendQishuiLink={activeMeta.id === 'qishui' ? addQishuiPlaylistLink : undefined}
        onOpenLibrary={() => setActiveTab('library')}
      />
    </div>
  );
}
