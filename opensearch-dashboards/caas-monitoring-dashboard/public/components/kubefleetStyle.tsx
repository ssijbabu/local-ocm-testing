// Shared visual primitives ported from the "kubefleet" reference design,
// adapted to follow Grafana's own selected theme (light or dark) via
// useTheme2() instead of the reference's hardcoded light-mode palette.
import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTheme2 } from '../shim/theme';
import type { GrafanaTheme2 } from '../shim/theme';
import { workloadsUrlForSearch } from '../utils/utils.routing';

export type Severity = 'critical' | 'warning' | 'healthy';

export interface SeverityPalette {
  fg: string;
  bg: string;
  dot: string;
  label: string;
}

const LABELS: Record<Severity, string> = { critical: 'Critical', warning: 'Warning', healthy: 'Healthy' };

function richColorFor(theme: GrafanaTheme2, s: Severity) {
  return s === 'critical' ? theme.colors.error : s === 'warning' ? theme.colors.warning : theme.colors.success;
}

export function useSeverityColors(): Record<Severity, SeverityPalette> {
  const theme = useTheme2();
  const build = (s: Severity): SeverityPalette => {
    const c = richColorFor(theme, s);
    return { fg: c.text, bg: c.transparent, dot: c.main, label: LABELS[s] };
  };
  return { critical: build('critical'), warning: build('warning'), healthy: build('healthy') };
}

const MONO = "ui-monospace, 'SF Mono', 'JetBrains Mono', Menlo, Consolas, monospace";
const SANS = "-apple-system, BlinkMacSystemFont, 'Segoe UI Variable', 'Segoe UI', system-ui, sans-serif";
export const fonts = { mono: MONO, sans: SANS };

// Keyframes reference the theme's current error color, so bake it in as a
// dynamic <style> component using the live theme rather than a static string.
export function PulseKeyframes() {
  const theme = useTheme2();
  const c = theme.colors.error.main;
  return (
    <style>{`
@keyframes kubefleet-pulse {
  0%   { box-shadow: 0 0 0 0 ${c}73; }
  70%  { box-shadow: 0 0 0 6px ${c}00; }
  100% { box-shadow: 0 0 0 0 ${c}00; }
}`}</style>
  );
}

// Column template for a table whose header and rows are separate grids: an `fr` track's minimum is
// its content, so each grid would size its columns to its own content and the header drifts out of
// line with the rows. minmax(0, …) makes every grid with this template the same; cells truncate.
export function gridColumns(template: string): string {
  return template.replace(/(\d*\.?\d+)fr/g, 'minmax(0, $1fr)');
}

export function StatusDot({ severity, size = 8, pulse = false }: { severity: Severity; size?: number; pulse?: boolean }) {
  const sev = useSeverityColors();
  const c = sev[severity] || sev.healthy;
  return (
    <span
      style={{
        display: 'inline-block',
        width: size,
        height: size,
        borderRadius: '50%',
        background: c.dot,
        flexShrink: 0,
        animation: pulse && severity === 'critical' ? 'kubefleet-pulse 1.6s infinite' : 'none',
      }}
    />
  );
}

export function Chip({ children, tone = 'neutral' }: { children?: React.ReactNode; tone?: Severity | 'neutral' | 'accent' }) {
  const theme = useTheme2();
  const sev = useSeverityColors();
  const palette =
    tone === 'neutral'
      ? { bg: theme.colors.background.secondary, fg: theme.colors.text.secondary }
      : tone === 'accent'
        ? { bg: theme.colors.info.transparent, fg: theme.colors.info.text }
        : { bg: sev[tone].bg, fg: sev[tone].fg };
  return (
    <span
      style={{
        display: 'inline-block',
        maxWidth: '100%',
        overflow: 'hidden',
        textOverflow: 'ellipsis',
        verticalAlign: 'middle',
        padding: '2px 8px',
        borderRadius: theme.shape.radius.sm,
        fontSize: 11.5,
        fontWeight: 500,
        letterSpacing: '.01em',
        background: palette.bg,
        color: palette.fg,
        lineHeight: 1.4,
        whiteSpace: 'nowrap',
      }}
    >
      {children}
    </span>
  );
}

// Marks a widget/section as simulated (mock, client-side-only data — never
// routed through a Prometheus/Loki query) rather than live telemetry. Used
// on Control Plane / Platform Components sections this environment has no
// real data source for (etcd, scheduler, certs, service mesh, CNI,
// autoscaler, backup/DR) — per explicit instruction to build these anyway
// but keep them clearly, visibly distinguished from real data, not silently
// blended in.
export function SimBadge() {
  const theme = useTheme2();
  return (
    <span
      title="Simulated data — not connected to a live source in this environment"
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        padding: '1px 6px',
        borderRadius: theme.shape.radius.sm,
        fontSize: 10.5,
        fontWeight: 600,
        letterSpacing: '.02em',
        color: theme.colors.text.secondary,
        border: `1px dashed ${theme.colors.border.medium}`,
        whiteSpace: 'nowrap',
      }}
    >
      * SIMULATED
    </span>
  );
}

export function SimFootnote() {
  const theme = useTheme2();
  return (
    <div style={{ fontSize: 11, color: theme.colors.text.secondary, marginTop: 4 }}>
      * Simulated data — not connected to a live source in this environment.
    </div>
  );
}

// A KPI tile: a label, a big number and an optional hint; `tone` colours the number (a non-zero
// failure count). Tiles go in a StatRow, which draws the hairlines between them.
export function StatTile({ label, value, hint, tone }: { label: string; value: React.ReactNode; hint?: React.ReactNode; tone?: Severity }) {
  const theme = useTheme2();
  const color = tone === 'critical' ? theme.colors.error.text : tone === 'warning' ? theme.colors.warning.text : theme.colors.text.primary;
  return (
    <div style={{ background: theme.colors.background.primary, padding: '18px 20px', minWidth: 0 }}>
      <div style={{ fontSize: 10.5, letterSpacing: '.08em', textTransform: 'uppercase', color: theme.colors.text.secondary, fontWeight: 500 }}>
        {label}
      </div>
      <div style={{ fontFamily: MONO, fontSize: 28, color, marginTop: 12 }}>{value}</div>
      {hint && <div style={{ fontSize: 11.5, color: theme.colors.text.secondary, marginTop: 6 }}>{hint}</div>}
    </div>
  );
}

export function StatRow({ children, minTileWidth = 180 }: { children: React.ReactNode; minTileWidth?: number }) {
  const theme = useTheme2();
  return (
    <div
      style={{
        display: 'grid',
        gridTemplateColumns: `repeat(auto-fit, minmax(${minTileWidth}px, 1fr))`,
        gap: 1,
        background: theme.colors.border.weak,
        border: `1px solid ${theme.colors.border.weak}`,
        borderRadius: theme.shape.radius.default,
        overflow: 'hidden',
      }}
    >
      {children}
    </div>
  );
}

export function SectionHead({ title, hint, right }: { title: string; hint?: string; right?: React.ReactNode }) {
  const theme = useTheme2();
  return (
    <div
      style={{
        display: 'flex',
        alignItems: 'baseline',
        justifyContent: 'space-between',
        padding: '0 0 10px',
        borderBottom: `1px solid ${theme.colors.border.weak}`,
        marginBottom: 14,
      }}
    >
      <div style={{ display: 'flex', alignItems: 'baseline', gap: 12 }}>
        <h2 style={{ margin: 0, fontFamily: SANS, fontSize: 20, fontWeight: 600, color: theme.colors.text.primary, letterSpacing: '-.005em' }}>
          {title}
        </h2>
        {hint && <span style={{ fontSize: 12, color: theme.colors.text.secondary }}>{hint}</span>}
      </div>
      {right}
    </div>
  );
}

export function MeterBar({ value, threshold = [60, 85] }: { value: number; threshold?: [number, number] }) {
  const theme = useTheme2();
  const sev = useSeverityColors();
  const color = value >= threshold[1] ? sev.critical.dot : value >= threshold[0] ? sev.warning.dot : sev.healthy.dot;
  return (
    <div style={{ width: '100%', height: 4, borderRadius: 999, background: theme.colors.background.secondary, overflow: 'hidden' }}>
      <div
        style={{
          width: `${Math.min(100, Math.max(0, value))}%`,
          height: '100%',
          background: color,
          transition: 'width .6s cubic-bezier(.4,.2,.2,1)',
        }}
      />
    </div>
  );
}

// A table cell combining CPU/Memory/Disk into 3 stacked mini-rows sharing
// one grid — originally the Fleet (Overview) page's per-cluster used/total
// display; generalized here so the Nodes table can reuse the exact same
// layout for its used/*requested* numbers. All three rows share one grid
// (not three independent ones per metric) so the bar/percent/detail
// sub-columns line up at identical widths across CPU, Memory, and Disk —
// that's what actually makes the bars visually align.
export interface ResourceUtilizationRow {
  label: string;
  // Undefined => no meaningful denominator to show a percentage against
  // (e.g. a simulated pod with no per-pod request metric) — renders "—"
  // and the bar's slot stays blank instead of fabricating a number.
  pct?: number;
  detail: string;
  // Undefined => plain used% MeterBar, no marker. Provided => a request-
  // marker tick is drawn on the bar, same convention as ReqUsedBar
  // elsewhere on the Nodes page.
  reqPct?: number;
}

// A table cell combining several resources (CPU/Memory/Disk for a node,
// CPU/Memory for a pod — any row count) into stacked mini-rows sharing one
// grid. Originally the Fleet (Overview) page's per-cluster used/total
// display (3 fixed CPU/Memory/Disk props); generalized to a plain `rows`
// array once the Nodes table needed request-marker ticks and the Workloads
// table needed just 2 rows (pods have no disk usage metric) with some rows
// lacking any percentage at all (simulated pods have no per-pod request
// baseline). All rows share one grid (not one per metric) so the bar/
// percent/detail sub-columns line up at identical widths across rows.
export function ResourceUtilizationCell({ rows }: { rows: ResourceUtilizationRow[] }) {
  const theme = useTheme2();
  const sev = useSeverityColors();
  return (
    <div
      style={{
        display: 'grid',
        gridTemplateColumns: '50px 1fr 44px 150px',
        columnGap: 8,
        rowGap: 6,
        alignItems: 'center',
        minWidth: 320,
      }}
    >
      {rows.map((r) => (
        <React.Fragment key={r.label}>
          <span style={{ fontSize: 11, color: theme.colors.text.secondary }}>{r.label}:</span>
          {r.pct === undefined ? (
            <div />
          ) : r.reqPct === undefined ? (
            <MeterBar value={r.pct} />
          ) : (
            <div
              style={{
                position: 'relative',
                height: 4,
                borderRadius: 99,
                background: theme.colors.background.secondary,
                border: `1px solid ${theme.colors.border.weak}`,
                boxSizing: 'border-box',
              }}
            >
              <div
                style={{
                  position: 'absolute',
                  inset: 0,
                  width: `${Math.min(100, Math.max(0, r.pct))}%`,
                  borderRadius: 99,
                  background: r.pct >= 85 ? sev.critical.dot : r.pct >= 60 ? sev.warning.dot : sev.healthy.dot,
                }}
              />
              <div
                title="Requested"
                style={{ position: 'absolute', top: -2, bottom: -2, left: `${Math.min(100, r.reqPct)}%`, width: 2, background: theme.colors.text.primary }}
              />
            </div>
          )}
          <span style={{ fontFamily: fonts.mono, fontSize: 11, textAlign: 'right', color: theme.colors.text.primary }}>
            {r.pct === undefined ? '—' : `${r.pct.toFixed(1)}%`}
          </span>
          <span style={{ fontFamily: fonts.mono, fontSize: 11, color: theme.colors.text.secondary, whiteSpace: 'nowrap' }}>({r.detail})</span>
        </React.Fragment>
      ))}
    </div>
  );
}

// Compact "used vs requested" bar for a table cell — a plain used% MeterBar
// can't tell "busy" apart from "over-committed" (a node at 40% used but
// already 90% requested needs capacity added *now*, before usage catches
// up to it). The thin marker line is the request line; the fill is usage.
export function ReqUsedBar({
  used,
  requested,
  total,
  formatValue,
  fullWidth,
  label,
}: {
  used: number;
  requested: number;
  total: number;
  formatValue: (n: number) => string;
  // Table cells want a compact fixed width; the node detail panel wants
  // the bar to fill its container and a title (e.g. "CPU") above it.
  fullWidth?: boolean;
  label?: string;
}) {
  const theme = useTheme2();
  const sev = useSeverityColors();
  const usedPct = total > 0 ? Math.min(100, (used / total) * 100) : 0;
  const reqPct = total > 0 ? Math.min(100, (requested / total) * 100) : 0;
  const color = usedPct >= 85 ? sev.critical.dot : usedPct >= 60 ? sev.warning.dot : sev.healthy.dot;
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 3, width: fullWidth ? '100%' : undefined, minWidth: fullWidth ? undefined : 86 }}>
      {label && (
        <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11.5, color: theme.colors.text.secondary }}>
          <span>{label}</span>
          <span style={{ fontFamily: fonts.mono }}>{usedPct.toFixed(0)}%</span>
        </div>
      )}
      <div
        style={{
          position: 'relative',
          height: fullWidth ? 6 : 5,
          borderRadius: 99,
          background: theme.colors.background.secondary,
          border: `1px solid ${theme.colors.border.weak}`,
          boxSizing: 'border-box',
        }}
      >
        <div style={{ position: 'absolute', inset: 0, width: `${usedPct}%`, borderRadius: 99, background: color }} />
        <div
          title={`Requested: ${formatValue(requested)}`}
          style={{ position: 'absolute', top: -2, bottom: -2, left: `${reqPct}%`, width: 2, background: theme.colors.text.primary }}
        />
      </div>
      <span
        style={{
          fontSize: fullWidth ? 11 : 10,
          fontFamily: fonts.mono,
          color: theme.colors.text.secondary,
          // The compact table-cell text ("27.4 / 12.4 req") is short enough
          // to always fit on one line — nowrap there just guards against an
          // odd wrap. The fullWidth panel text is longer ("X used / Y
          // requested") and sits in a narrower 1/3-width grid column, so
          // forcing nowrap there overflowed straight past the panel's own
          // edge instead of wrapping to a second line.
          whiteSpace: fullWidth ? 'normal' : 'nowrap',
        }}
      >
        {fullWidth ? `${formatValue(used)} used / ${formatValue(requested)} requested` : `${formatValue(used)} / ${formatValue(requested)} req`}
      </span>
    </div>
  );
}

export function formatBytes(bytes: number, decimals = 1): string {
  if (!isFinite(bytes) || bytes === 0) {
    return '0 B';
  }
  const k = 1024;
  const sizes = ['B', 'KiB', 'MiB', 'GiB', 'TiB'];
  const i = Math.min(sizes.length - 1, Math.floor(Math.log(Math.abs(bytes)) / Math.log(k)));
  return `${(bytes / Math.pow(k, i)).toFixed(decimals)} ${sizes[i]}`;
}

export function Switch({
  checked,
  onChange,
  label,
  disabled = false,
  title,
}: {
  checked: boolean;
  onChange: (v: boolean) => void;
  label?: string;
  disabled?: boolean;
  title?: string;
}) {
  const theme = useTheme2();
  const sev = useSeverityColors();
  return (
    <label
      title={title}
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: 6,
        fontSize: 11.5,
        color: theme.colors.text.secondary,
        cursor: disabled ? 'not-allowed' : 'pointer',
        opacity: disabled ? 0.45 : 1,
      }}
    >
      {label}
      <span
        onClick={() => !disabled && onChange(!checked)}
        role="switch"
        aria-checked={checked}
        style={{
          width: 28,
          height: 16,
          borderRadius: 999,
          background: checked ? sev.healthy.dot : theme.colors.background.secondary,
          border: `1px solid ${checked ? sev.healthy.dot : theme.colors.border.medium}`,
          position: 'relative',
          transition: 'background .15s, border-color .15s',
          flexShrink: 0,
        }}
      >
        <span
          style={{
            position: 'absolute',
            top: 1,
            left: checked ? 13 : 1,
            width: 12,
            height: 12,
            borderRadius: '50%',
            background: theme.colors.background.primary,
            transition: 'left .15s',
          }}
        />
      </span>
    </label>
  );
}

// A fixed-height multi-select trigger + checkbox dropdown. Built to replace
// @grafana/ui's MultiCombobox for filter bars: that component's own styles
// hard-code `flexWrap: isOpen ? "wrap" : "nowrap"` (checked its source —
// no prop exposes this), so its trigger box grows *taller* every time
// another value is selected while the dropdown is open, pushing the rest
// of the filter row down. This one never resizes — it always shows a
// fixed-height row of the first couple of selections plus a "+N" count,
// and the checkbox list opens in its own floating panel below.
//
// The panel is rendered through a portal into document.body instead of as
// a normal absolutely-positioned child. The filter bar row it lives in has
// `overflowX: 'auto'` (so the row itself can scroll instead of wrap on
// narrow screens) — per the CSS spec, setting overflow-x to anything but
// `visible` forces the browser to also treat overflow-y as `auto`, not
// `visible`, even though it's never set explicitly. That silently clips
// any absolutely-positioned descendant (like this dropdown) to the row's
// own ~34px height, so only its first ~one option row ever painted despite
// the full option list existing correctly in the DOM (confirmed via
// getBoundingClientRect on the hidden rows — they had correct positions,
// just visually clipped by the ancestor). A portal escapes that ancestor's
// clipping box entirely; position is computed from the trigger's own
// bounding rect on open.
export interface MultiSelectFilterOption {
  label: string;
  value: string;
}

export function MultiSelectFilter({
  placeholder,
  options,
  value,
  onChange,
  width = 180,
}: {
  placeholder: string;
  options: MultiSelectFilterOption[];
  value: string[];
  onChange: (value: string[]) => void;
  width?: number;
}) {
  const theme = useTheme2();
  const [open, setOpen] = useState(false);
  const [panelPos, setPanelPos] = useState<{ top: number; left: number } | null>(null);
  const triggerRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) {
      return;
    }
    const onDocClick = (e: MouseEvent) => {
      const target = e.target as Node;
      if (triggerRef.current?.contains(target) || panelRef.current?.contains(target)) {
        return;
      }
      setOpen(false);
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, [open]);

  const openPanel = () => {
    const rect = triggerRef.current?.getBoundingClientRect();
    if (rect) {
      setPanelPos({ top: rect.bottom + 4, left: rect.left });
    }
    setOpen((o) => !o);
  };

  const toggle = (v: string) => {
    onChange(value.includes(v) ? value.filter((x) => x !== v) : [...value, v]);
  };

  const labelFor = (v: string) => options.find((o) => o.value === v)?.label ?? v;
  const VISIBLE = 2;

  return (
    <div style={{ position: 'relative', width }}>
      <div
        ref={triggerRef}
        onClick={openPanel}
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 4,
          height: 30,
          boxSizing: 'border-box',
          border: `1px solid ${open ? theme.colors.primary.border : theme.colors.border.medium}`,
          borderRadius: theme.shape.radius.sm,
          padding: '0 8px',
          background: theme.colors.background.primary,
          cursor: 'pointer',
          overflow: 'hidden',
        }}
      >
        {value.length === 0 ? (
          <span style={{ color: theme.colors.text.secondary, fontSize: 12, flex: 1 }}>{placeholder}</span>
        ) : (
          <div style={{ display: 'flex', gap: 4, overflow: 'hidden', flexWrap: 'nowrap', flex: 1, minWidth: 0 }}>
            {value.slice(0, VISIBLE).map((v) => (
              <span
                key={v}
                style={{
                  background: theme.colors.background.secondary,
                  borderRadius: theme.shape.radius.sm,
                  padding: '1px 6px',
                  fontSize: 11,
                  whiteSpace: 'nowrap',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                }}
              >
                {labelFor(v)}
              </span>
            ))}
            {value.length > VISIBLE && (
              <span style={{ fontSize: 11, color: theme.colors.text.secondary, flexShrink: 0 }}>+{value.length - VISIBLE}</span>
            )}
          </div>
        )}
        <span style={{ color: theme.colors.text.secondary, fontSize: 11, flexShrink: 0 }}>▾</span>
      </div>
      {open &&
        panelPos &&
        createPortal(
          <div
            ref={panelRef}
            style={{
              position: 'fixed',
              top: panelPos.top,
              left: panelPos.left,
              background: theme.colors.background.primary,
              border: `1px solid ${theme.colors.border.weak}`,
              borderRadius: theme.shape.radius.default,
              boxShadow: theme.shadows.z2,
              zIndex: 1100,
              minWidth: width,
              padding: 4,
              maxHeight: 240,
              overflowY: 'auto',
            }}
          >
            {options.map((opt) => (
              <label
                key={opt.value}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 8,
                  padding: '5px 8px',
                  fontSize: 12.5,
                  cursor: 'pointer',
                  borderRadius: theme.shape.radius.sm,
                  color: theme.colors.text.primary,
                }}
              >
                <input type="checkbox" checked={value.includes(opt.value)} onChange={() => toggle(opt.value)} />
                {opt.label}
              </label>
            ))}
          </div>,
          document.body
        )}
    </div>
  );
}

export function PanelSectionHeading({ children }: { children: React.ReactNode }) {
  const theme = useTheme2();
  return <div style={{ fontSize: 14.5, fontWeight: 600, color: theme.colors.text.primary }}>{children}</div>;
}

// An N-column grid with continuous divider lines running the full content
// height — a per-item `borderRight` instead only draws a line across that
// one item's own row, leaving a visible gap at every row boundary (the
// grid's row-gap has no element to carry the border across it). Absolutely-
// positioned lines, sized off the box's own padding rather than per-item
// borders, stay unbroken regardless of how many rows the content wraps
// into. Shared by the Nodes and Workloads side panels (originally a
// Nodes-only "ThreeColumnBox" — generalized to any column count once
// Workloads needed a 2-column layout for pods, which have no disk usage).
export function ColumnBox({ columns = 3, children }: { columns?: number; children: React.ReactNode }) {
  const theme = useTheme2();
  const dividers = Array.from({ length: columns - 1 }, (_, i) => i + 1);
  return (
    <div
      style={{
        position: 'relative',
        display: 'grid',
        gridTemplateColumns: `repeat(${columns}, 1fr)`,
        border: `1px solid ${theme.colors.border.weak}`,
        borderRadius: theme.shape.radius.default,
        padding: '14px 16px',
      }}
    >
      {/* Percentages here would resolve against the box's own padding box
          (0 to 100% of the full width), not the grid's content box — which
          is inset by the box's 16px horizontal padding on each side. That
          few-pixel difference put the actual line noticeably off the true
          column boundary, drifting into neighboring column's text. calc()
          against the padding explicitly instead. */}
      {dividers.map((i) => (
        <div
          key={i}
          style={{ position: 'absolute', top: 14, bottom: 14, left: `calc(16px + (100% - 32px) * ${i} / ${columns})`, width: 1, background: theme.colors.border.weak }}
        />
      ))}
      {children}
    </div>
  );
}

// Prometheus alert rules carry a human-readable `description` annotation
// (see K8s/prometheus/values.yaml), but annotations aren't queryable via
// PromQL — the `ALERTS` metric every page here reads only exposes labels
// (alertname, severity, ...), not annotations. Rather than add a second,
// differently-shaped data-fetching path just for this, the same one-line
// descriptions are kept here, in one shared place so the Nodes and
// Workloads pages (both of which surface a subset of these alerts) can't
// drift out of sync with each other.
export const ALERT_DESCRIPTIONS: Record<string, string> = {
  KubeNodeNotReady: 'The node has been reporting NotReady for more than 5 minutes.',
  KubePodCrashLooping: 'A pod restarted more than 3 times in the last 15 minutes.',
  KubeDeploymentReplicasMismatch: 'A deployment has fewer available replicas than desired for more than 10 minutes.',
  KubeNodeCordoned: 'The node is cordoned (unschedulable) and not accepting new pods.',
  KubeNodePressure: 'The node is reporting Disk, Memory, or PID pressure.',
  KubeNodeCPUOvercommitted: "The node's actual CPU usage has exceeded the sum of its pods' CPU requests for 10+ minutes.",
  KubeNodeMemoryOvercommitted: "The node's actual memory usage has exceeded the sum of its pods' memory requests for 10+ minutes — risk of OOM.",
  KubeDaemonSetNotFullyScheduled: 'A DaemonSet has fewer ready pods than desired for more than 10 minutes.',
  KubePodResourceHog: 'This pod has used more than 35% of this cluster\'s total pod CPU or memory for 10+ minutes ("noisy neighbor").',
  KubePodNotRunning: 'This pod has been stuck in a non-Running phase (Pending, Failed, or Unknown) for more than 10 minutes.',
  FluxControllerDown: 'A Flux controller has had no available replica for 5 minutes — Flux is not reconciling its objects on this cluster.',
  FluxControllerMissing: 'A Flux controller Deployment is missing from this cluster (deleted, or Flux was never fully installed).',
  KyvernoControllerDown: 'A Kyverno controller has had no available replica for 5 minutes — admission, background scans or reports are not running on this cluster.',
  KyvernoControllerMissing: 'A Kyverno controller Deployment is missing from this cluster (deleted, or Kyverno was never fully installed).',
  GatekeeperControllerDown: 'An OPA Gatekeeper Deployment (webhook or audit) has had no available replica for 5 minutes — admission checks, mutations or audits are not running on this member cluster.',
  GatekeeperControllerMissing: 'An OPA Gatekeeper Deployment is missing from this member cluster (deleted, or Gatekeeper was never fully installed).',
  KubeNodeDown: 'Prometheus has been unable to scrape the kubelet on this node for more than 2 minutes — the node appears to be down or unreachable.',
};

// "Noisy neighbor" isn't a label the data carries — it's derived here from
// each pod's share of its *node's* own total pod usage (not the node's
// allocatable total, so it stays meaningful even on a lightly-loaded node)
// plus a restart-count threshold, the same class of signal the real
// KubePodResourceHog alert rule uses. Shared by the Nodes page (pods on one
// open node) and the Workloads page (a pod's co-located neighbors) so both
// apply the identical threshold.
// The share rule only applies on a busy node (the server's `nodeBusy`: at least 60% of its allocatable
// CPU or memory in use) — on an idle node the biggest pod always has a large share of almost nothing.
export const NOISY_SHARE_THRESHOLD = 0.35;
export const NOISY_RESTART_THRESHOLD = 3;

export function isNoisy(p: { nodeBusy?: boolean; restarts: number }, cpuShare: number, memShare: number): boolean {
  return (p.nodeBusy === true && (cpuShare >= NOISY_SHARE_THRESHOLD || memShare >= NOISY_SHARE_THRESHOLD)) || p.restarts >= NOISY_RESTART_THRESHOLD;
}

export interface PodUsageItem {
  node: string;
  name: string;
  namespace: string;
  cpuUsed: number;
  memUsedBytes: number;
  restarts: number;
  nodeBusy?: boolean;
}

export function PodShareTable<T extends PodUsageItem>({
  pods,
  title,
  onSelect,
}: {
  pods: T[];
  title: string;
  // Undefined (Nodes/Clusters pages' usage — a pod's own detail lives on a
  // different page) => each row is a plain link to the Workloads page,
  // pre-filtered to that pod's name. Provided (Workloads page's own "Other
  // pods on this node" list — the pod's detail is this same page's own
  // side panel) => clicking a row switches the panel to that pod in place,
  // instead of a same-page href navigation that Scenes wouldn't actually
  // pick up (the search box only reads its URL param once, on mount).
  onSelect?: (pod: T) => void;
}) {
  const theme = useTheme2();
  if (pods.length === 0) {
    return null;
  }
  const totalCpu = pods.reduce((s, p) => s + p.cpuUsed, 0) || 1;
  const totalMem = pods.reduce((s, p) => s + p.memUsedBytes, 0) || 1;
  const rows = pods
    .map((p) => {
      const cpuShare = p.cpuUsed / totalCpu;
      const memShare = p.memUsedBytes / totalMem;
      const noisy = isNoisy(p, cpuShare, memShare);
      return { ...p, cpuShare, memShare, noisy };
    })
    // Only the problem pods — same declutter as the DaemonSet coverage
    // table and the fleet-wide Nodes table's default "problem-only" view.
    .filter((p) => p.noisy)
    .sort((a, b) => b.cpuUsed - a.cpuUsed);
  const columns = gridColumns('1.6fr 1fr 0.8fr 0.9fr 0.7fr 1fr');

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      <PanelSectionHeading>{title}</PanelSectionHeading>
      <div style={{ border: `1px solid ${theme.colors.border.weak}`, borderRadius: theme.shape.radius.default, padding: '10px 16px' }}>
        {rows.length === 0 ? (
          <div style={{ display: 'flex', gap: 8, fontSize: 12.5, color: theme.colors.success.main }}>
            <span>✓</span>
            <span>No noisy neighbors — every pod here is within its fair share of CPU and memory.</span>
          </div>
        ) : (
          <>
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: columns,
                gap: 8,
                fontSize: 10.5,
                textTransform: 'uppercase',
                letterSpacing: '.05em',
                color: theme.colors.text.secondary,
                paddingBottom: 6,
                borderBottom: `1px solid ${theme.colors.border.weak}`,
              }}
            >
              <span>Pod</span>
              <span>Namespace</span>
              <span>CPU</span>
              <span>Memory</span>
              <span>Restarts</span>
              <span>Flag</span>
            </div>
            {rows.map((p) => {
              const rowStyle: React.CSSProperties = {
                display: 'grid',
                gridTemplateColumns: columns,
                gap: 8,
                padding: '7px 0',
                fontSize: 12,
                alignItems: 'center',
                borderBottom: `1px solid ${theme.colors.border.weak}`,
                cursor: 'pointer',
                color: 'inherit',
                textDecoration: 'none',
              };
              const content = (
                <>
                  <span
                    title={p.name}
                    style={{ fontFamily: fonts.mono, color: theme.colors.text.primary, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}
                  >
                    {p.name}
                  </span>
                  <span style={{ color: theme.colors.text.secondary, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{p.namespace}</span>
                  <span style={{ fontFamily: fonts.mono, color: p.cpuShare >= NOISY_SHARE_THRESHOLD ? theme.colors.warning.main : theme.colors.text.primary }}>
                    {p.cpuUsed.toFixed(2)} cores
                  </span>
                  <span style={{ fontFamily: fonts.mono, color: p.memShare >= NOISY_SHARE_THRESHOLD ? theme.colors.warning.main : theme.colors.text.primary }}>
                    {formatBytes(p.memUsedBytes)}
                  </span>
                  <span style={{ fontFamily: fonts.mono, color: p.restarts >= NOISY_RESTART_THRESHOLD ? theme.colors.error.main : theme.colors.text.primary }}>
                    {/* increase() extrapolates at range boundaries, so this can
                        legitimately be fractional (e.g. 3.2) even though restarts
                        are discrete events — round for display only. */}
                    {Math.round(p.restarts)}
                  </span>
                  <span>{p.noisy && <Chip tone="warning">Noisy neighbor</Chip>}</span>
                </>
              );
              return onSelect ? (
                <div key={`${p.namespace}/${p.name}`} onClick={() => onSelect(p)} style={rowStyle}>
                  {content}
                </div>
              ) : (
                <a key={`${p.namespace}/${p.name}`} href={workloadsUrlForSearch(p.name)} style={rowStyle}>
                  {content}
                </a>
              );
            })}
          </>
        )}
      </div>
    </div>
  );
}
