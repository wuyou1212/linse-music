# Linse Design System (Folia Web Fidelity + Spatial 3D Craft)

## Design Direction
- **Reference Anchor**: Folia Web (`folia-major`) — an obsidian `#09090b` immersive audio-visual sanctuary driven by a full-viewport living album-color fluid aura, deep frosted glass surfaces (`backdrop-filter: blur(28px)`), spatial 3D perspective album jewel & stage choreography, and six named full-screen "文字 PV" lyric stages (*Diorama*, *Pendolo*, *Luminous*, *Fume*, *Tilt*, *Cappella*).
- **Installed Skill Stack Applied**:
  - `shadcn/ui` (`components.json`, semantic CSS custom properties, Radix primitives, accessible keyboard/focus rings)
  - `animate-ui` (`@animate-ui/react` primitives + `AnimateUIProvider` + `ReducedMotionConfig` + `spring`/`transition` motion tokens)
  - `magic-ui` (`@magicui/magic-card`, `@magicui/border-beam`, `@magicui/blur-fade`, `@magicui/particles`, `@magicui/shine-border`, `@magicui/number-ticker`)
  - `21st` (reference discovery & automated `21st check` UI audit)
  - `frontend-design` + `fixing-motion-performance` (GPU `transform`/`opacity` only, pause off-screen loops, honor `prefers-reduced-motion`, tabular numerals for all durations/bitrates)

## Surface & Color Hierarchy
- **Canvas**: `#09090b` (obsidian stage) overlaid by dynamic album-extracted 3-point WebGL/Canvas living fluid aura (cyan `#22d3ee`, glacier blue `#38bdf8`, warm amber `#f59e0b` default Linse prism palette; smoothly interpolates when track cover changes).
- **Glass Surfaces**:
  - Primary sidebar / dock: `rgba(14, 15, 22, 0.56)` + `backdrop-filter: blur(28px) saturate(160%)` + `1px solid rgba(255,255,255,0.09)` inner hairline.
  - Elevated glass card / sheet: `rgba(20, 22, 32, 0.64)` + radial mouse-tracking `MagicCard` spotlight.
  - Active jewel / playing card: subtle `BorderBeam` luminous edge (only on the active focal stage/card — never spammed across every row).
- **Typography**:
  - Display / Lyrics: `'Space Grotesk', 'Noto Sans SC', 'PingFang SC', 'Microsoft YaHei', sans-serif` (bold editorial tracking `-0.025em` for hero lyric lines).
  - Body / UI: `'Inter', 'Noto Sans SC', system-ui, sans-serif`.
  - Timecodes / Bitrates / Offsets: `font-variant-numeric: tabular-nums` + monospace accents.

## Responsive Layout (Folia Web Desktop + Native-Feeling Mobile)
- **Desktop / Tablet (`>= 1024px`)**: Authentic Folia Web 3-zone spatial layout — left translucent glass sidebar (`256px`), main fluid scroll stage with sticky translucent header, bottom floating full-width glass transport dock, plus instant expansion into full-viewport 3D Lyrics PV Stage.
- **Mobile (`< 1024px`, Android Capacitor target)**: Compact translucent top bar, full-bleed glass cards with `44px+` touch targets, floating glass MiniPlayer stacked smoothly above a compact glass bottom capsule dock (Respecting `env(safe-area-inset-top/bottom)`), and swipe-up full-screen Folia Stage.
