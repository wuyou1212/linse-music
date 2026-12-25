import { Check, Moon, Palette, Sun } from 'lucide-react';
import { APP_THEMES, type AppThemeDefinition } from '@/services/themePresets';
import { useLinseStore } from '@/store/useLinseStore';
import { cn } from '@/lib/utils';

interface ThemeGalleryPickerProps {
  compact?: boolean;
  onSelectComplete?: () => void;
}

/**
 * Linse 八大高定艺术主题画廊选择器：
 * - 上半区：4 套明朗清雅浅色系（瓷韵晨雾 / 法式羊皮纸 / 初樱柔缎 / 青瓷竹露）
 * - 下半区：4 套深邃意境暗夜系（蔚蓝星海 / 森野绿绒 / 落日黑胶 / 曜石棱镜）
 * - 每张主题卡片内置微缩 3D 黑胶 + 磨砂玻璃 UI 实时预览，点击瞬间全局换肤并同步原生状态栏
 */
export function ThemeGalleryPicker({
  compact = false,
  onSelectComplete,
}: ThemeGalleryPickerProps) {
  const activeThemeId = useLinseStore((s) => s.settings.appTheme) || 'porcelain_mist';
  const setAppTheme = useLinseStore((s) => s.setAppTheme);

  const lightThemes = APP_THEMES.filter((t) => t.mode === 'light');
  const darkThemes = APP_THEMES.filter((t) => t.mode === 'dark');

  const handleSelect = (theme: AppThemeDefinition) => {
    void setAppTheme(theme.id);
    onSelectComplete?.();
  };

  const renderCard = (theme: AppThemeDefinition) => {
    const active = activeThemeId === theme.id;
    const isLight = theme.mode === 'light';

    return (
      <button
        key={theme.id}
        type="button"
        onClick={() => handleSelect(theme)}
        aria-pressed={active}
        style={
          active
            ? {
                borderColor: theme.accentHex,
                boxShadow: `0 0 0 2px ${theme.accentHex}40, 0 12px 26px -10px ${theme.accentHex}55`,
              }
            : undefined
        }
        className={cn(
          'group relative flex flex-col overflow-hidden rounded-[20px] border text-left transition-all duration-200 active:scale-[0.97]',
          active
            ? 'bg-white/[0.08]'
            : 'border-white/12 bg-white/[0.04] hover:border-white/28 hover:bg-white/[0.07]',
        )}
      >
        {/* 主题微缩实时 UI 预览画框（添加 linse-media-overlay 保持自身真实浅/深色渲染，不受全局反转影响） */}
        <div
          className={cn(
            'linse-media-overlay relative w-full overflow-hidden',
            compact ? 'h-20 p-2.5' : 'h-24 p-3',
          )}
          style={{ background: theme.previewGradient }}
        >
          {/* 模拟流光水彩光团 */}
          <span
            aria-hidden
            className="pointer-events-none absolute -right-4 -top-5 h-16 w-16 rounded-full opacity-60 blur-xl"
            style={{ backgroundColor: theme.auraColors[0] }}
          />
          <span
            aria-hidden
            className="pointer-events-none absolute -bottom-5 left-2 h-14 w-14 rounded-full opacity-50 blur-xl"
            style={{ backgroundColor: theme.auraColors[1] }}
          />

          {/* 顶部三色色卡珠 + 选中勾选章 */}
          <div className="relative z-10 flex items-center justify-between">
            <div className="flex items-center gap-1 rounded-full px-1.5 py-0.5" style={{ backgroundColor: isLight ? 'rgba(255,255,255,0.72)' : 'rgba(0,0,0,0.36)' }}>
              {theme.auraColors.map((hex, i) => (
                <span
                  key={i}
                  className="h-2 w-2 rounded-full ring-1 ring-black/10"
                  style={{ backgroundColor: hex }}
                />
              ))}
            </div>

            {active && (
              <span
                className="flex h-5 w-5 items-center justify-center rounded-full shadow-md"
                style={{ backgroundColor: theme.accentHex, color: '#ffffff' }}
              >
                <Check className="h-3 w-3 stroke-[3]" />
              </span>
            )}
          </div>

          {/* 底部微缩 3D 磨砂玻璃播放卡 + 半抽出黑胶碟片 */}
          <div
            className="relative z-10 mt-2.5 flex items-center gap-2 rounded-xl border px-2 py-1.5 backdrop-blur-md"
            style={{
              backgroundColor: theme.previewSurface,
              borderColor: isLight ? 'rgba(15,23,42,0.10)' : 'rgba(255,255,255,0.16)',
              boxShadow: isLight
                ? '0 6px 16px -4px rgba(15,23,42,0.12)'
                : '0 8px 18px -4px rgba(0,0,0,0.45)',
            }}
          >
            {/* 微缩封面 + 露边黑胶 */}
            <div className="relative h-6 w-6 shrink-0">
              <span
                aria-hidden
                className="absolute inset-0.5 translate-x-1.5 rounded-full bg-zinc-900 ring-1 ring-white/20"
              />
              <span
                aria-hidden
                className="relative z-10 block h-full w-full rounded-md shadow-sm"
                style={{
                  background: `linear-gradient(135deg, ${theme.accentHex}, ${theme.auraColors[1]})`,
                }}
              />
            </div>

            <div className="min-w-0 flex-1 pl-0.5">
              <div
                className="h-1.5 w-12 rounded-full opacity-85"
                style={{ backgroundColor: theme.previewInk }}
              />
              <div
                className="mt-1 h-1 w-8 rounded-full opacity-40"
                style={{ backgroundColor: theme.previewInk }}
              />
            </div>

            <span
              className="h-3.5 w-3.5 shrink-0 rounded-full"
              style={{ backgroundColor: theme.accentHex }}
            />
          </div>
        </div>

        {/* 主题名称与艺术注解 */}
        <div className={cn('flex flex-1 flex-col justify-between', compact ? 'p-2.5' : 'p-3')}>
          <div>
            <p className="truncate text-[13px] font-bold text-white">{theme.name}</p>
            <p className="mt-0.5 truncate text-[10px] font-medium tracking-wide text-white/48">
              {theme.englishName}
            </p>
          </div>
          {!compact && (
            <p className="mt-1.5 line-clamp-1 text-[10px] leading-relaxed text-white/58">
              {theme.tagline}
            </p>
          )}
        </div>
      </button>
    );
  };

  return (
    <div className="space-y-4">
      {/* 4 套高定浅色主题 */}
      <div className="space-y-2">
        <div className="flex items-center justify-between">
          <p className="flex items-center gap-1.5 text-xs font-semibold text-white/85">
            <Sun className="h-3.5 w-3.5 text-amber-300" />
            明朗清雅 · 浅色高定（4 套）
          </p>
          <span className="text-[10px] text-white/45">自动联动浅色状态栏与水彩光晕</span>
        </div>
        <div
          className={cn(
            'grid gap-2.5',
            compact ? 'grid-cols-2' : 'grid-cols-2 md:grid-cols-4',
          )}
        >
          {lightThemes.map(renderCard)}
        </div>
      </div>

      {/* 4 套深邃氛围暗夜主题 */}
      <div className="space-y-2">
        <div className="flex items-center justify-between">
          <p className="flex items-center gap-1.5 text-xs font-semibold text-white/85">
            <Moon className="h-3.5 w-3.5 text-cyan-300" />
            深邃意境 · 暗夜画廊（4 套）
          </p>
          <span className="text-[10px] text-white/45">告别单一纯黑 · 丝绒折光层次</span>
        </div>
        <div
          className={cn(
            'grid gap-2.5',
            compact ? 'grid-cols-2' : 'grid-cols-2 md:grid-cols-4',
          )}
        >
          {darkThemes.map(renderCard)}
        </div>
      </div>

      {!compact && (
        <div className="flex items-center gap-2 rounded-2xl border border-white/10 bg-white/[0.03] px-3 py-2 text-[11px] text-white/60">
          <Palette className="h-3.5 w-3.5 shrink-0 text-cyan-300" />
          <span>
            全屏「乐土演出舞台」与顶部灵动岛始终保持高对比光学质感；也可随时在首页右上角点击调色盘图标秒切主题。
          </span>
        </div>
      )}
    </div>
  );
}
