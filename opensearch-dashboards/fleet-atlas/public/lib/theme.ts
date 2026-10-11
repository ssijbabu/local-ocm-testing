// Fleet Atlas colours: OSD's theme for surfaces and text (light or dark), the atlas's own palette for
// marks on the map — the same in both, so a block means the same everywhere.
import { euiThemeVars } from '@osd/ui-shared-deps/theme';
import type { Tone } from '../../common';

const v = euiThemeVars as unknown as Record<string, string>;
export const isDark = parseInt((v.euiColorEmptyShade ?? '#ffffff').slice(1, 3), 16) < 0x80;

export const C = {
  page: isDark ? v.euiPageBackgroundColor : '#e6eaf1',
  card: v.euiColorEmptyShade,
  border: isDark ? v.euiBorderColor : '#d9dee8',
  text: v.euiTextColor,
  subdued: v.euiTextSubduedColor,
  textLink: v.euiLinkColor,
  mapBg: isDark ? '#1b1f27' : '#edf0f5',
  mapDot: isDark ? '#2c323d' : '#cfd5df',
  // Marks
  node: '#5b7fd6',
  nodeNotReady: '#e3a019',
  hub: '#7c8595',
  platform: isDark ? '#3a404b' : '#f7f8fb',
  platformSide: '#c4cad4',
  link: '#3b6fd6',
  lifecycle: '#6d3fd0',
  policy: '#c9362b',
  change: '#0e8a7a',
  ok: '#2f8f4e',
};

export const MONO = 'ui-monospace, "IBM Plex Mono", SFMono-Regular, Menlo, monospace';
export const SANS = '"IBM Plex Sans", Inter, system-ui, -apple-system, "Segoe UI", sans-serif';

export const TONE: Record<Tone, string> = { healthy: C.ok, warning: C.nodeNotReady, critical: C.policy, neutral: C.lifecycle };

export function rate(v: number) {
  if (!isFinite(v)) return '—';
  if (v >= 1000) return `${(v / 1000).toFixed(1)}k/s`;
  return `${v >= 10 ? Math.round(v) : v.toFixed(1)}/s`;
}

export const hhmm = (t: string | number) => new Date(t).toISOString().slice(11, 16);
export const hhmmss = (t: string | number) => new Date(t).toISOString().slice(11, 19);

export function ago(t?: string | number) {
  if (t === undefined) return '—';
  const s = (Date.now() - (typeof t === 'number' ? t : Date.parse(t))) / 1000;
  if (!isFinite(s)) return '—';
  if (s < 60) return `${Math.max(0, Math.floor(s))}s`;
  if (s < 3600) return `${Math.floor(s / 60)} min`;
  if (s < 86400) return `${Math.floor(s / 3600)} h`;
  return `${Math.floor(s / 86400)} d`;
}
