// Time series charts on @elastic/charts (bundled with OpenSearch Dashboards).
import React from 'react';
import { AreaSeries, Axis, BarSeries, Chart, DARK_THEME, LIGHT_THEME, LineAnnotation, LineSeries, Position, ScaleType, Settings, timeFormatter, niceTimeFormatByDay } from '@elastic/charts';
import { bytes, cores, isDark, theme } from '../lib/format';

export interface Series {
  name: string;
  points: Array<[number, number]>;
}

export type Unit = 'cores' | 'bytes' | 'count' | 'bytes/s' | 'percent' | 'none';

export function formatUnit(v: number, unit: Unit) {
  if (!isFinite(v)) return '—';
  switch (unit) {
    case 'cores':
      return cores(v);
    case 'bytes':
      return bytes(v);
    case 'bytes/s':
      return `${bytes(v)}/s`;
    case 'percent':
      return `${v.toFixed(1)}%`;
    case 'count':
      return Math.abs(v) >= 1000 ? `${(v / 1000).toFixed(1)}k` : String(Math.round(v * 100) / 100);
    default:
      return Math.abs(v) >= 100 ? v.toFixed(0) : Math.abs(v) >= 1 ? v.toFixed(2) : v.toPrecision(3);
  }
}

// Points split where data is missing (more than 3× the usual spacing): a break, not a line across.
function withGaps(points: Array<[number, number]>): Array<[number, number | null]> {
  if (points.length < 3) return points;
  const steps = points.slice(1).map((p, i) => p[0] - points[i][0]).sort((a, b) => a - b);
  const usual = steps[Math.floor(steps.length / 2)] || 1;
  const out: Array<[number, number | null]> = [points[0]];
  for (let i = 1; i < points.length; i++) {
    if (points[i][0] - points[i - 1][0] > usual * 3) out.push([points[i - 1][0] + usual, null]);
    out.push(points[i]);
  }
  return out;
}

export interface Threshold {
  value: number;
  label: string;
  color?: string;
}

export function TimeChart({
  id,
  series,
  unit,
  height = 200,
  type = 'line',
  stacked,
  thresholds = [],
  onBrush,
  legend = true,
}: {
  id: string;
  series: Series[];
  unit: Unit;
  height?: number;
  type?: 'line' | 'area' | 'bar';
  stacked?: boolean;
  thresholds?: Threshold[];
  onBrush?: (from: number, to: number) => void;
  legend?: boolean;
}) {
  const all = series.flatMap((s) => s.points);
  if (!all.length) return <div style={{ height, display: 'flex', alignItems: 'center', justifyContent: 'center', color: theme.euiTextSubduedColor, fontSize: 13 }}>No data in this range</div>;
  const min = Math.min(...all.map((p) => p[0]));
  const max = Math.max(...all.map((p) => p[0]));
  const fmt = timeFormatter(niceTimeFormatByDay(Math.max(1, (max - min) / 86_400_000)));
  const Series = type === 'bar' ? BarSeries : type === 'area' ? AreaSeries : LineSeries;
  return (
    <div style={{ height }}>
      <Chart>
        <Settings
          baseTheme={isDark ? DARK_THEME : LIGHT_THEME}
          showLegend={legend && series.length > 1}
          legendPosition={Position.Bottom}
          onBrushEnd={onBrush ? (e: any) => e.x && onBrush(e.x[0], e.x[1]) : undefined}
          theme={{ background: { color: 'transparent' }, lineSeriesStyle: { point: { visible: 'never' } }, areaSeriesStyle: { point: { visible: 'never' } } } as any}
        />
        <Axis id={`${id}-x`} position={Position.Bottom} tickFormat={fmt} />
        <Axis id={`${id}-y`} position={Position.Left} tickFormat={(v) => formatUnit(v, unit)} ticks={4} />
        {series.map((s) => (
          <Series
            key={s.name}
            id={`${id}-${s.name}`}
            name={s.name}
            xScaleType={ScaleType.Time}
            yScaleType={ScaleType.Linear}
            data={type === 'bar' ? s.points : withGaps(s.points)}
            xAccessor={0}
            yAccessors={[1]}
            stackAccessors={stacked ? [0] : undefined}
          />
        ))}
        {thresholds.map((t) => (
          <LineAnnotation
            key={t.label}
            id={`${id}-t-${t.label}`}
            domainType={'yDomain' as any}
            dataValues={[{ dataValue: t.value, details: `${t.label}: ${formatUnit(t.value, unit)}` }]}
            style={{ line: { stroke: t.color ?? theme.euiColorDanger, strokeWidth: 1, dash: [4, 4], opacity: 0.9 } } as any}
            marker={<span style={{ fontSize: 10, color: t.color ?? theme.euiColorDanger }}>{t.label}</span>}
            markerPosition={Position.Right}
          />
        ))}
      </Chart>
    </div>
  );
}
