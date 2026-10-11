// OSD's theme for surfaces and text (light or dark); status colours shared with the other plugins.
import { euiThemeVars } from '@osd/ui-shared-deps/theme';
import type { Tone } from '../../common';

const v = euiThemeVars as unknown as Record<string, string>;
export const isDark = parseInt((v.euiColorEmptyShade ?? '#ffffff').slice(1, 3), 16) < 0x80;

export const C = {
  card: v.euiColorEmptyShade,
  virtual: isDark ? '#22262e' : '#eef1f6',
  policy: isDark ? '#4fb37a' : '#2f8f4e',
  canvas: isDark ? '#16191f' : '#f4f6f9',
  group: isDark ? 'rgba(255,255,255,0.03)' : 'rgba(255,255,255,0.75)',
  groupBorder: isDark ? '#343a46' : '#cfd6e1',
  border: v.euiBorderColor,
  text: v.euiTextColor,
  subdued: v.euiTextSubduedColor,
  primary: v.euiColorPrimary,
  edge: isDark ? '#5d6675' : '#a3adbd',
  dot: isDark ? '#2a2f39' : '#d5dbe4',
};

export const TONE: Record<Tone, string> = {
  healthy: v.euiColorSuccess ?? '#2f8f4e',
  warning: v.euiColorWarning ?? '#e3a019',
  critical: v.euiColorDanger ?? '#c9362b',
  neutral: isDark ? '#69707d' : '#98a2b3',
};

export const MONO = 'ui-monospace, "Roboto Mono", SFMono-Regular, Menlo, monospace';

export function ago(t?: string | number) {
  if (t === undefined) return '—';
  const s = (Date.now() - (typeof t === 'number' ? t : Date.parse(t))) / 1000;
  if (!isFinite(s)) return '—';
  if (s < 60) return `${Math.max(0, Math.floor(s))}s`;
  if (s < 3600) return `${Math.floor(s / 60)}m`;
  if (s < 86400) return `${Math.floor(s / 3600)}h`;
  return `${Math.floor(s / 86400)}d`;
}
