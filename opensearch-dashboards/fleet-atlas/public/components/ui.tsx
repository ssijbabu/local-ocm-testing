import React from 'react';
import type { Tone } from '../../common';
import { C, MONO, SANS, TONE } from '../lib/theme';

export function Card({ title, right, children, pad = true, style, highlight }: { title?: React.ReactNode; right?: React.ReactNode; children: React.ReactNode; pad?: boolean; style?: React.CSSProperties; highlight?: string }) {
  return (
    <div style={{ background: C.card, border: `1px solid ${highlight ?? C.border}`, borderRadius: 14, marginBottom: 16, overflow: 'hidden', ...style }}>
      {(title || right) && (
        <div style={{ display: 'flex', alignItems: 'flex-start', gap: 12, padding: '18px 20px 0' }}>
          <div style={{ flex: 1, minWidth: 0 }}>{typeof title === 'string' ? <div style={{ fontSize: 17, fontWeight: 600 }}>{title}</div> : title}</div>
          {right}
        </div>
      )}
      <div style={{ padding: pad ? '14px 20px 18px' : 0 }}>{children}</div>
    </div>
  );
}

export function Stat({ value, label, tone }: { value: React.ReactNode; label: string; tone?: Tone }) {
  const color = tone === 'critical' ? C.policy : tone === 'warning' ? '#a8650b' : C.text;
  return (
    <div>
      <div style={{ fontSize: 26, fontFamily: MONO, color, lineHeight: 1.2 }}>{value}</div>
      <div style={{ fontSize: 12.5, color: C.subdued }}>{label}</div>
    </div>
  );
}

export function Dot({ color, size = 10 }: { color: string; size?: number }) {
  return <span style={{ display: 'inline-block', width: size, height: size, borderRadius: '50%', background: color, flexShrink: 0 }} />;
}

export function Chip({ children, tone, color, bg }: { children: React.ReactNode; tone?: Tone; color?: string; bg?: string }) {
  const c = color ?? (tone ? (tone === 'warning' ? '#8a5300' : TONE[tone]) : C.text);
  const b = bg ?? (tone === 'warning' ? '#fdf1d8' : tone === 'critical' ? '#fbe4e1' : tone === 'healthy' ? '#e2f3e7' : tone === 'neutral' ? '#ece6fb' : '#eef1f6');
  return <span style={{ fontSize: 12.5, fontWeight: 600, padding: '4px 10px', borderRadius: 8, background: b, color: c, whiteSpace: 'nowrap', fontFamily: SANS }}>{children}</span>;
}

export function Mono({ children, style }: { children: React.ReactNode; style?: React.CSSProperties }) {
  return <span style={{ fontFamily: MONO, ...style }}>{children}</span>;
}

// A round marker badge on the map: ↑ lifecycle, ! node, a number for policy, Δ for changes.
export function Marker({ color, children, title }: { color: string; children: React.ReactNode; title?: string }) {
  return (
    <span title={title} style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', minWidth: 22, height: 22, padding: '0 5px', borderRadius: 11, background: color, color: '#fff', fontSize: 12, fontWeight: 700, boxShadow: '0 1px 3px rgba(0,0,0,.25)' }}>
      {children}
    </span>
  );
}

export function Empty({ children }: { children: React.ReactNode }) {
  return <div style={{ padding: 20, textAlign: 'center', color: C.subdued, fontSize: 13 }}>{children}</div>;
}

export function ErrorLine({ error }: { error?: string }) {
  if (!error) return null;
  return <div style={{ padding: '10px 14px', marginBottom: 12, borderRadius: 10, background: '#fbe4e1', color: C.policy, fontSize: 13, fontFamily: MONO }}>{error}</div>;
}

export function Loading() {
  return <div style={{ padding: 40, textAlign: 'center', color: C.subdued, fontSize: 14 }}>Loading the fleet…</div>;
}
