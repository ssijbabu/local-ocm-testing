// Stand-in for @grafana/ui's useTheme2(): the same token shape the page components were written
// against (colors.text.primary, colors.border.weak, colors.error.main, shape.radius.default, ...),
// filled from OpenSearch Dashboards' own OUI theme. euiThemeVars follows the user's light/dark
// setting (theme:darkMode), which only changes on a page reload — so one object serves every render.
import { euiThemeVars } from '@osd/ui-shared-deps/theme';

interface RichColor {
  main: string;
  text: string;
  transparent: string;
  border: string;
}

export interface GrafanaTheme2 {
  isDark: boolean;
  colors: {
    text: { primary: string; secondary: string; disabled: string; link: string };
    background: { canvas: string; primary: string; secondary: string };
    border: { weak: string; medium: string; strong: string };
    primary: RichColor;
    error: RichColor;
    warning: RichColor;
    success: RichColor;
    info: RichColor;
  };
  shape: { radius: { sm: string; default: string } };
  shadows: { z2: string; z3: string };
  spacing: (...units: number[]) => string;
}

const v = euiThemeVars as unknown as Record<string, string>;

function withAlpha(hex: string, alpha: number): string {
  const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex);
  if (!m) {
    return hex;
  }
  const [r, g, b] = m.slice(1).map((x) => parseInt(x, 16));
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

function rich(main: string, text: string): RichColor {
  return { main, text, transparent: withAlpha(main, 0.15), border: main };
}

const isDark = Boolean((euiThemeVars as any).euiColorEmptyShade && parseInt(v.euiColorEmptyShade.slice(1, 3), 16) < 0x80);

const THEME: GrafanaTheme2 = {
  isDark,
  colors: {
    text: { primary: v.euiTextColor, secondary: v.euiTextSubduedColor, disabled: v.euiColorDisabledText, link: v.euiLinkColor },
    background: { canvas: v.euiPageBackgroundColor, primary: v.euiColorEmptyShade, secondary: v.euiColorLightestShade },
    border: { weak: v.euiBorderColor, medium: v.euiColorLightShade, strong: v.euiColorMediumShade },
    primary: rich(v.euiColorPrimary, v.euiColorPrimaryText),
    error: rich(v.euiColorDanger, v.euiColorDangerText),
    warning: rich(v.euiColorWarning, v.euiColorWarningText),
    success: rich(v.euiColorSuccess, v.euiColorSuccessText),
    info: rich(v.euiColorPrimary, v.euiColorPrimaryText),
  },
  shape: { radius: { sm: v.euiBorderRadiusSmall, default: v.euiBorderRadius } },
  shadows: {
    z2: isDark ? '0 4px 12px rgba(0, 0, 0, 0.5)' : '0 4px 12px rgba(0, 0, 0, 0.12)',
    z3: isDark ? '0 8px 24px rgba(0, 0, 0, 0.6)' : '0 8px 24px rgba(0, 0, 0, 0.18)',
  },
  spacing: (...units: number[]) => units.map((u) => `${u * 8}px`).join(' '),
};

export function useTheme2(): GrafanaTheme2 {
  return THEME;
}
