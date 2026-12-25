import { isNativeApp, LinseNative } from '@/services/httpBridge';
import type { AppThemeId } from '@/types/music';

export interface AppThemeDefinition {
  id: AppThemeId;
  name: string;
  englishName: string;
  tagline: string;
  mode: 'light' | 'dark';
  /** Android 系统状态栏与底栏颜色 */
  systemBarHex: string;
  /** true 表示浅色底（状态栏图标设为深色） */
  lightSystemBarIcons: boolean;
  /** 页面基底色 */
  bgHex: string;
  /** 主视觉点缀色 */
  accentHex: string;
  /** 主题专属三色流光（未播歌或浅色水彩底时主导氛围） */
  auraColors: [string, string, string];
  /** 主题微缩卡片预览渐变 */
  previewGradient: string;
  /** 预览卡片上的模拟表面色与文字色 */
  previewSurface: string;
  previewInk: string;
}

/**
 * Linse 八大高定艺术主题：
 * - 4 套明朗高雅浅色系（瓷韵晨雾 / 法式羊皮纸 / 初樱柔缎 / 青瓷竹露）
 * - 4 套深邃氛围深色系（蔚蓝星海 / 森野绿绒 / 落日黑胶 / 曜石棱镜）
 */
export const APP_THEMES: AppThemeDefinition[] = [
  {
    id: 'porcelain_mist',
    name: '瓷韵晨雾',
    englishName: 'Porcelain Mist',
    tagline: '美术馆晨光 · 天青冰瓷白玉玻璃',
    mode: 'light',
    systemBarHex: '#F2F5FA',
    lightSystemBarIcons: true,
    bgHex: '#F2F5FA',
    accentHex: '#0284C7',
    auraColors: ['#7DD3FC', '#A5B4FC', '#FDE68A'],
    previewGradient: 'linear-gradient(135deg, #F8FAFC 0%, #E0F2FE 52%, #EEF2FF 100%)',
    previewSurface: 'rgba(255, 255, 255, 0.86)',
    previewInk: '#0F172A',
  },
  {
    id: 'warm_parchment',
    name: '法式羊皮纸',
    englishName: 'Warm Editorial',
    tagline: '复古黑胶画报 · 象牙暖纸与琥珀金',
    mode: 'light',
    systemBarHex: '#F7F1E6',
    lightSystemBarIcons: true,
    bgHex: '#F7F1E6',
    accentHex: '#B45309',
    auraColors: ['#FDBA74', '#FBCFE8', '#FDE68A'],
    previewGradient: 'linear-gradient(135deg, #FBF7EF 0%, #F5E6D3 55%, #FDE8D7 100%)',
    previewSurface: 'rgba(255, 252, 246, 0.86)',
    previewInk: '#291D14',
  },
  {
    id: 'sakura_silk',
    name: '初樱柔缎',
    englishName: 'Sakura Silk',
    tagline: '京都雾樱霞光 · 珠光柔粉与丁香雾',
    mode: 'light',
    systemBarHex: '#FCF4F7',
    lightSystemBarIcons: true,
    bgHex: '#FCF4F7',
    accentHex: '#DB2777',
    auraColors: ['#F9A8D4', '#C4B5FD', '#FED7AA'],
    previewGradient: 'linear-gradient(135deg, #FFF5F8 0%, #FCE7F3 52%, #F3E8FF 100%)',
    previewSurface: 'rgba(255, 250, 252, 0.86)',
    previewInk: '#311524',
  },
  {
    id: 'celadon_jade',
    name: '青瓷竹露',
    englishName: 'Celadon Jade',
    tagline: '东方宋韵青瓷 · 玉脂清露与松石翠',
    mode: 'light',
    systemBarHex: '#EDF6F3',
    lightSystemBarIcons: true,
    bgHex: '#EDF6F3',
    accentHex: '#0D9488',
    auraColors: ['#5EEAD4', '#93C5FD', '#D9F99D'],
    previewGradient: 'linear-gradient(135deg, #F2FAF7 0%, #CCFBF1 52%, #E0F2FE 100%)',
    previewSurface: 'rgba(250, 255, 253, 0.86)',
    previewInk: '#0D2925',
  },
  {
    id: 'midnight_sapphire',
    name: '蔚蓝星海',
    englishName: 'Midnight Sapphire',
    tagline: '深海蓝宝石 · 北欧极光冰蓝丝绒',
    mode: 'dark',
    systemBarHex: '#0A1328',
    lightSystemBarIcons: false,
    bgHex: '#0A1328',
    accentHex: '#38BDF8',
    auraColors: ['#38BDF8', '#818CF8', '#2DD4BF'],
    previewGradient: 'linear-gradient(135deg, #091124 0%, #142850 55%, #1B3A6B 100%)',
    previewSurface: 'rgba(23, 39, 74, 0.72)',
    previewInk: '#F1F5F9',
  },
  {
    id: 'emerald_velvet',
    name: '森野绿绒',
    englishName: 'Emerald Velvet',
    tagline: '英伦音乐厅 · 墨绿天鹅绒与黄铜金',
    mode: 'dark',
    systemBarHex: '#081B17',
    lightSystemBarIcons: false,
    bgHex: '#081B17',
    accentHex: '#34D399',
    auraColors: ['#10B981', '#F59E0B', '#2DD4BF'],
    previewGradient: 'linear-gradient(135deg, #071915 0%, #0F352C 55%, #16483C 100%)',
    previewSurface: 'rgba(16, 46, 39, 0.72)',
    previewInk: '#ECFDF5',
  },
  {
    id: 'amber_vinyl',
    name: '落日黑胶',
    englishName: 'Amber Vinyl',
    tagline: '东京爵士深夜 · 醇厚暖棕与琥珀余晖',
    mode: 'dark',
    systemBarHex: '#18100C',
    lightSystemBarIcons: false,
    bgHex: '#18100C',
    accentHex: '#F59E0B',
    auraColors: ['#FB923C', '#F43F5E', '#FBBF24'],
    previewGradient: 'linear-gradient(135deg, #170F0B 0%, #341D14 55%, #4A2718 100%)',
    previewSurface: 'rgba(46, 29, 21, 0.74)',
    previewInk: '#FEF3C7',
  },
  {
    id: 'obsidian_prism',
    name: '曜石棱镜',
    englishName: 'Obsidian Prism',
    tagline: '经典暗夜光学 · 极简纯黑曜石折射',
    mode: 'dark',
    systemBarHex: '#09090B',
    lightSystemBarIcons: false,
    bgHex: '#09090B',
    accentHex: '#22D3EE',
    auraColors: ['#22D3EE', '#818CF8', '#F472B6'],
    previewGradient: 'linear-gradient(135deg, #09090B 0%, #171B2B 55%, #1F182B 100%)',
    previewSurface: 'rgba(24, 26, 38, 0.74)',
    previewInk: '#FAFAFA',
  },
];

export const DEFAULT_APP_THEME: AppThemeId = 'porcelain_mist';

export function getAppThemeById(themeId?: string): AppThemeDefinition {
  return (
    APP_THEMES.find((t) => t.id === themeId) ||
    APP_THEMES.find((t) => t.id === DEFAULT_APP_THEME) ||
    APP_THEMES[0]
  );
}

/** 将所选主题实时注入 DOM 根属性、主题色变量与 Android 原生状态栏/导航栏颜色 */
export function applyAppTheme(themeId?: AppThemeId): AppThemeDefinition {
  const theme = getAppThemeById(themeId);
  if (typeof document !== 'undefined') {
    const root = document.documentElement;
    root.setAttribute('data-theme', theme.id);
    root.setAttribute('data-theme-mode', theme.mode);
    if (theme.mode === 'dark') {
      root.classList.add('dark');
      root.classList.remove('light');
    } else {
      root.classList.remove('dark');
      root.classList.add('light');
    }
    root.style.setProperty('--linse-bg', theme.bgHex);
    root.style.setProperty('--linse-theme-accent', theme.accentHex);
    root.style.setProperty('--linse-theme-aura-1', theme.auraColors[0]);
    root.style.setProperty('--linse-theme-aura-2', theme.auraColors[1]);
    root.style.setProperty('--linse-theme-aura-3', theme.auraColors[2]);

    const metaTheme = document.querySelector('meta[name="theme-color"]');
    if (metaTheme) {
      metaTheme.setAttribute('content', theme.systemBarHex);
    }
  }

  if (isNativeApp()) {
    void LinseNative.setSystemBarStyle({
      backgroundColor: theme.systemBarHex,
      lightIcons: theme.lightSystemBarIcons,
    }).catch(() => {});
  }

  return theme;
}
