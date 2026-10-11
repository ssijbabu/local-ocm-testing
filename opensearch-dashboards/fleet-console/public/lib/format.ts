import { euiThemeVars } from '@osd/ui-shared-deps/theme';
import type { Tone } from '../../common';

export const theme = euiThemeVars as unknown as Record<string, string>;
export const isDark = parseInt((theme.euiColorEmptyShade ?? '#ffffff').slice(1, 3), 16) < 0x80;
export const MONO = 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';

export function age(t?: string | number): string {
  const ms = t === undefined ? NaN : Date.now() - (typeof t === 'number' ? t : Date.parse(t));
  if (!isFinite(ms)) return '—';
  const s = Math.max(0, ms / 1000);
  if (s < 60) return `${Math.floor(s)}s`;
  if (s < 3600) return `${Math.floor(s / 60)}m`;
  if (s < 86400) return `${Math.floor(s / 3600)}h`;
  return `${Math.floor(s / 86400)}d`;
}

export function cores(v?: number) {
  if (v === undefined || v === null || !isFinite(v)) return '—';
  return v < 1 ? `${Math.round(v * 1000)}m` : v.toFixed(2);
}

export function bytes(v?: number) {
  if (v === undefined || v === null || !isFinite(v)) return '—';
  const u = ['B', 'Ki', 'Mi', 'Gi', 'Ti'];
  let i = 0;
  let n = v;
  while (n >= 1024 && i < u.length - 1) {
    n /= 1024;
    i++;
  }
  return `${n >= 100 || i === 0 ? Math.round(n) : n.toFixed(1)}${u[i]}`;
}

export const time = (t: string | number) => new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
export const dateTime = (t: string | number) => new Date(t).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit' });

// One stable colour per cluster (colour-blind-safe palette), for the bar on its rows.
const CLUSTER_PALETTE = ['#0077BB', '#EE7733', '#009988', '#CC3311', '#33BBEE', '#EE3377', '#AA8800', '#7755CC'];
export function clusterColor(name: string) {
  let h = 0;
  for (let i = 0; i < name.length; i++) h = (h * 31 + name.charCodeAt(i)) >>> 0;
  return CLUSTER_PALETTE[h % CLUSTER_PALETTE.length];
}

export const TONE_COLOR: Record<Tone, string> = {
  healthy: theme.euiColorSuccess,
  warning: theme.euiColorWarning,
  critical: theme.euiColorDanger,
  neutral: theme.euiColorMediumShade,
};

// OUI badge/health colours per tone.
export const TONE_HEALTH: Record<Tone, string> = { healthy: 'success', warning: 'warning', critical: 'danger', neutral: 'subdued' };

export const ENGINE = {
  kyverno: { label: 'Kyverno', color: isDark ? '#c4b5fd' : '#6d28d9', bg: isDark ? 'rgba(167,139,250,.18)' : 'rgba(124,58,237,.10)' },
  gatekeeper: { label: 'Gatekeeper', color: isDark ? '#93c5fd' : '#1d4ed8', bg: isDark ? 'rgba(96,165,250,.18)' : 'rgba(37,99,235,.10)' },
};

export const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString()} ${n === 1 ? one : many}`;
