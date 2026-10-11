// A small SVG line chart standing in for Grafana's time series panel on the Control Plane page:
// one line per series, a time axis, a value axis with the panel's unit, a legend, and a hover
// readout of every series at the nearest timestamp.
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useTheme2 } from '../shim/theme';
import { fonts } from './kubefleetStyle';

export interface ChartSeries {
  name: string;
  points: Array<[number, number]>;
}

// A categorical palette that reads on both the light and dark OUI backgrounds.
const PALETTE = ['#3B82F6', '#10B981', '#F59E0B', '#EF4444', '#8B5CF6', '#06B6D4', '#EC4899', '#84CC16', '#F97316', '#64748B'];

function niceMax(v: number): number {
  if (v <= 0) {
    return 1;
  }
  const p = Math.pow(10, Math.floor(Math.log10(v)));
  const n = v / p;
  return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10) * p;
}

// A series' points split where data is missing — a gap of more than 3× its usual spacing (the
// collectors stopped, the host slept) — so the chart shows a break instead of a line across it.
function segments(points: Array<[number, number]>): Array<Array<[number, number]>> {
  if (points.length < 3) {
    return [points];
  }
  const steps = points.slice(1).map((p, i) => p[0] - points[i][0]).sort((a, b) => a - b);
  const usual = steps[Math.floor(steps.length / 2)];
  const out: Array<Array<[number, number]>> = [[points[0]]];
  for (let i = 1; i < points.length; i++) {
    if (points[i][0] - points[i - 1][0] > usual * 3) {
      out.push([]);
    }
    out[out.length - 1].push(points[i]);
  }
  return out;
}

function formatValue(v: number, unit: string): string {
  const abs = Math.abs(v);
  const num = abs >= 100 ? v.toFixed(0) : abs >= 10 ? v.toFixed(1) : abs >= 1 ? v.toFixed(2) : v.toFixed(3);
  return unit ? `${num} ${unit}` : num;
}

export function TimeSeriesChart({ title, series, unit, height = 220 }: { title: string; series: ChartSeries[]; unit: string; height?: number }) {
  const theme = useTheme2();
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(600);
  const [hoverX, setHoverX] = useState<number | null>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el) {
      return;
    }
    const ro = new ResizeObserver((entries) => setWidth(entries[0].contentRect.width));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const sorted = useMemo(
    () =>
      series
        .filter((s) => s.points.length > 0)
        .map((s, i) => ({ ...s, color: PALETTE[i % PALETTE.length] }))
        .sort((a, b) => a.name.localeCompare(b.name)),
    [series]
  );
  const allPoints = sorted.flatMap((s) => s.points);
  const tMin = Math.min(...allPoints.map((p) => p[0]));
  const tMax = Math.max(...allPoints.map((p) => p[0]));
  const vMax = niceMax(Math.max(0, ...allPoints.map((p) => p[1])));

  const pad = { left: 84, right: 12, top: 10, bottom: 22 };
  const plotW = Math.max(10, width - pad.left - pad.right);
  const plotH = height - pad.top - pad.bottom;
  const x = (t: number) => pad.left + (tMax > tMin ? ((t - tMin) / (tMax - tMin)) * plotW : plotW / 2);
  const y = (v: number) => pad.top + plotH - (v / vMax) * plotH;

  const hoverT =
    hoverX === null || allPoints.length === 0
      ? null
      : allPoints.reduce((best, p) => (Math.abs(x(p[0]) - hoverX) < Math.abs(x(best) - hoverX) ? p[0] : best), allPoints[0][0]);

  const card: React.CSSProperties = {
    background: theme.colors.background.primary,
    border: `1px solid ${theme.colors.border.weak}`,
    borderRadius: theme.shape.radius.default,
    padding: '14px 16px',
    minWidth: 0,
    flex: 1,
  };

  return (
    <div style={card}>
      <div style={{ fontSize: 13, fontWeight: 600, color: theme.colors.text.primary, marginBottom: 8 }}>{title}</div>
      <div ref={ref} style={{ position: 'relative', width: '100%' }}>
        {sorted.length === 0 ? (
          <div style={{ height, display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 12.5, color: theme.colors.text.secondary }}>
            No data in this time range.
          </div>
        ) : (
          <svg
            width={width}
            height={height}
            onMouseMove={(e) => setHoverX(e.clientX - (e.currentTarget.getBoundingClientRect().left ?? 0))}
            onMouseLeave={() => setHoverX(null)}
            style={{ display: 'block' }}
          >
            {[0, 0.25, 0.5, 0.75, 1].map((f) => (
              <g key={f}>
                <line x1={pad.left} x2={pad.left + plotW} y1={y(vMax * f)} y2={y(vMax * f)} stroke={theme.colors.border.weak} />
                <text x={pad.left - 6} y={y(vMax * f) + 3} textAnchor="end" fontSize={10} fill={theme.colors.text.secondary} fontFamily={fonts.mono}>
                  {formatValue(vMax * f, unit)}
                </text>
              </g>
            ))}
            {[0, 0.5, 1].map((f) => {
              const t = tMin + (tMax - tMin) * f;
              return (
                <text
                  key={f}
                  x={x(t)}
                  y={height - 6}
                  textAnchor={f === 0 ? 'start' : f === 1 ? 'end' : 'middle'}
                  fontSize={10}
                  fill={theme.colors.text.secondary}
                  fontFamily={fonts.mono}
                >
                  {new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                </text>
              );
            })}
            {sorted.map((s) =>
              segments(s.points).map((seg, i) => (
                <polyline
                  key={`${s.name}/${i}`}
                  fill="none"
                  stroke={s.color}
                  strokeWidth={1.5}
                  points={seg.map((p) => `${x(p[0])},${y(p[1])}`).join(' ')}
                />
              ))
            )}
            {hoverT !== null && <line x1={x(hoverT)} x2={x(hoverT)} y1={pad.top} y2={pad.top + plotH} stroke={theme.colors.text.secondary} strokeDasharray="3 3" />}
          </svg>
        )}
        {hoverT !== null && (
          <div
            style={{
              position: 'absolute',
              top: 8,
              left: Math.min(x(hoverT) + 12, width - 220),
              background: theme.colors.background.primary,
              border: `1px solid ${theme.colors.border.medium}`,
              borderRadius: theme.shape.radius.sm,
              boxShadow: theme.shadows.z2,
              padding: '6px 8px',
              fontSize: 11,
              pointerEvents: 'none',
              minWidth: 180,
            }}
          >
            <div style={{ color: theme.colors.text.secondary, marginBottom: 4, fontFamily: fonts.mono }}>{new Date(hoverT).toLocaleTimeString()}</div>
            {sorted.map((s) => {
              const p = s.points.find((pt) => pt[0] === hoverT);
              return p ? (
                <div key={s.name} style={{ display: 'flex', alignItems: 'center', gap: 6, color: theme.colors.text.primary }}>
                  <span style={{ width: 8, height: 8, borderRadius: 2, background: s.color, flexShrink: 0 }} />
                  <span style={{ flex: 1 }}>{s.name}</span>
                  <span style={{ fontFamily: fonts.mono }}>{formatValue(p[1], unit)}</span>
                </div>
              ) : null;
            })}
          </div>
        )}
      </div>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '4px 12px', marginTop: 8 }}>
        {sorted.map((s) => (
          <span key={s.name} style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: 11, color: theme.colors.text.secondary }}>
            <span style={{ width: 10, height: 3, borderRadius: 2, background: s.color }} />
            {s.name}
          </span>
        ))}
      </div>
    </div>
  );
}
