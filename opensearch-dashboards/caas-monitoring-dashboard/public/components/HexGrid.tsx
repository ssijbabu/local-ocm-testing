// Honeycomb hex-grid + right-anchored detail drawer, styled after the
// "fleet of clusters" reference the user pointed at — reused here for
// node/pod *status* (this is a single cluster, so hexagons map to real
// nodes/pods, not fabricated per-cluster tiles). @grafana/ui's own Drawer
// hardcodes `placement: "right"` (checked its source — no prop to change
// it), so this panel is hand-rolled rather than fought out of the native
// component — which also means it's free to be re-anchored on request
// (right here; was left earlier in this project).
import React, { useEffect, useRef, useState } from 'react';
import { useTheme2 } from '../shim/theme';
import { Severity, fonts, useSeverityColors } from './kubefleetStyle';

export interface HexItem {
  id: string;
  label: string;
  tone: Severity;
}

// Pointy-top hexagon tessellation: for a hexagon with "radius" R (center to
// vertex), width = R*sqrt(3), height = R*2. Packing rows at 0.75*height
// apart, with every other row offset by half a width, produces the tight
// honeycomb weave from the reference image.
const HEX_R = 22;
const HEX_W = HEX_R * Math.sqrt(3);
const HEX_H = HEX_R * 2;
const ROW_STEP = HEX_H * 0.75;

function Hexagon({
  item,
  selected,
  onClick,
  size = HEX_R,
}: {
  item: HexItem;
  selected: boolean;
  onClick: () => void;
  size?: number;
}) {
  const sev = useSeverityColors();
  const theme = useTheme2();
  const w = size * Math.sqrt(3);
  const h = size * 2;
  // An SVG <polygon> instead of a clip-path div — clip-path clips away any
  // border/outline drawn on the element itself, so it can't get a visible
  // border; an SVG shape's stroke isn't clipped and draws cleanly around
  // the actual hexagon edge.
  const points = `${w / 2},0 ${w},${h * 0.25} ${w},${h * 0.75} ${w / 2},${h} 0,${h * 0.75} 0,${h * 0.25}`;
  return (
    <svg
      width={w}
      height={h}
      onClick={onClick}
      role="button"
      style={{ position: 'absolute', cursor: 'pointer', overflow: 'visible' }}
    >
      <title>{item.label}</title>
      <polygon
        points={points}
        fill={sev[item.tone].dot}
        stroke={selected ? theme.colors.text.primary : theme.colors.border.strong}
        strokeWidth={selected ? 2 : 1}
      />
    </svg>
  );
}

export function HexGrid({
  items,
  selectedId,
  onSelect,
  singleRow,
  rowHeight = 48,
  maxSize = HEX_R,
}: {
  items: HexItem[];
  selectedId?: string;
  onSelect: (id: string) => void;
  // Fixed-height, one-row layout: hex size shrinks (both dimensions, kept
  // proportional so it stays a regular hexagon) to whatever fits every item
  // into that one row without wrapping, instead of the default multi-row
  // honeycomb that wraps at a fixed hex size.
  singleRow?: boolean;
  rowHeight?: number;
  // Ceiling on the hex radius in singleRow/dynamic mode — without one, a
  // group with very few items in a wide column can grow hexagons well past
  // the size used everywhere else in the app (up to the 4x row-height
  // budget), which looks inconsistent next to a group whose hexagons are
  // legibility-floor-sized. Defaults to the same radius the static
  // (non-singleRow) honeycomb grid always uses, so hex size never exceeds
  // what's "normal" elsewhere in the app unless explicitly raised.
  maxSize?: number;
}) {
  const theme = useTheme2();
  const containerRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(600);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) {
      return;
    }
    const ro = new ResizeObserver((entries) => setWidth(entries[0].contentRect.width));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  if (items.length === 0) {
    return (
      <div style={{ padding: '16px 0', fontSize: 12.5, color: theme.colors.text.secondary }}>No items match this filter.</div>
    );
  }

  if (singleRow) {
    // Cramming many items into a literal single row shrinks hexagons past
    // legibility (sub-pixel radii render as an indistinguishable smear, not
    // a honeycomb) — so this isn't really "always one row," it's "as few
    // rows as fit within a height budget capped at 4x the base row height,
    // never shrinking hexagons below a readable floor." Search row counts
    // 1..8 and keep whichever maximizes the resulting hex radius: few items
    // stay on one row (more rows would only waste height), many items
    // spread across more rows once a single row would go below the floor.
    // Same honeycomb math as the default multi-row grid below (rows packed
    // at 0.75x hex height, alternate rows offset by half a hex width) — a
    // strict unoffset grid leaves each hexagon's corner notches empty
    // between rows (visible as diamond-shaped holes), which is what a first
    // version of this got wrong. Row height compounds as
    // hexH*(1 + 0.75*(rows-1)), not rows*hexH, once rows are packed this
    // way — solved for r below instead of assuming a flat rows*hexH budget.
    const MIN_R = 9;
    const maxHeight = rowHeight * 4;
    let bestRows = 1;
    let bestR = 0;
    for (let rows = 1; rows <= 8; rows++) {
      const perRow = Math.ceil(items.length / rows);
      const rFromWidth = width / (perRow + 0.5) / Math.sqrt(3);
      const rFromHeight = maxHeight / (2 * (1 + 0.75 * (rows - 1)));
      // maxSize applied inside the search (not clamped after picking a row
      // count) so it finds the most compact row count that actually reaches
      // the cap, rather than over-spreading items across more rows than
      // necessary and then shrinking back down.
      const r = Math.min(rFromWidth, rFromHeight, maxSize);
      if (r > bestR) {
        bestR = r;
        bestRows = rows;
      }
    }
    // bestR is already bounded by maxHeight, maxSize, and the container
    // width (via rFromWidth/rFromHeight/maxSize in the search above) — just
    // floor it above zero for the pathological case of a near-zero-width
    // container.
    const r = Math.max(3, bestR);
    const perRow = Math.ceil(items.length / bestRows);
    const hexW = r * Math.sqrt(3);
    const hexH = r * 2;
    const rowStep = hexH * 0.75;
    const containerHeight = (bestRows - 1) * rowStep + hexH;
    const belowFloor = bestR < MIN_R && bestRows >= 8;

    return (
      <div ref={containerRef} style={{ position: 'relative', width: '100%', height: containerHeight }}>
        {items.map((item, i) => {
          const row = Math.floor(i / perRow);
          const col = i % perRow;
          const x = col * hexW + (row % 2 === 1 ? hexW / 2 : 0);
          const y = row * rowStep;
          return (
            <div key={item.id} style={{ position: 'absolute', left: x, top: y }}>
              <Hexagon item={item} selected={item.id === selectedId} onClick={() => onSelect(item.id)} size={r} />
            </div>
          );
        })}
        {belowFloor && (
          <div style={{ position: 'absolute', bottom: -18, fontSize: 10.5, color: theme.colors.text.secondary }}>
            {items.length} items — too many to show individually at a readable size
          </div>
        )}
      </div>
    );
  }

  const perRow = Math.max(1, Math.floor((width - HEX_W / 2) / HEX_W));
  const rows = Math.ceil(items.length / perRow);
  const containerHeight = (rows - 1) * ROW_STEP + HEX_H;

  return (
    <div ref={containerRef} style={{ position: 'relative', width: '100%', height: containerHeight }}>
      {items.map((item, i) => {
        const row = Math.floor(i / perRow);
        const col = i % perRow;
        const x = col * HEX_W + (row % 2 === 1 ? HEX_W / 2 : 0);
        const y = row * ROW_STEP;
        return (
          <div key={item.id} style={{ position: 'absolute', left: x, top: y }}>
            <Hexagon item={item} selected={item.id === selectedId} onClick={() => onSelect(item.id)} />
          </div>
        );
      })}
    </div>
  );
}

export function SidePanel({
  title,
  subtitle,
  onClose,
  children,
}: {
  title: string;
  subtitle?: string;
  onClose: () => void;
  children?: React.ReactNode;
}) {
  const theme = useTheme2();
  // Below OpenSearch Dashboards' fixed header, which would otherwise cover the panel's title.
  const [top] = React.useState(() => Math.max(0, document.querySelector('header')?.getBoundingClientRect().bottom ?? 0));
  return (
    <>
      <div
        onClick={onClose}
        style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.35)', zIndex: 1000 }}
      />
      <div
        style={{
          position: 'fixed',
          top,
          right: 0,
          bottom: 0,
          width: 720,
          maxWidth: '90vw',
          background: theme.colors.background.primary,
          borderLeft: `1px solid ${theme.colors.border.weak}`,
          boxShadow: theme.shadows.z3,
          zIndex: 1001,
          display: 'flex',
          flexDirection: 'column',
          overflowY: 'auto',
        }}
      >
        <div
          style={{
            display: 'flex',
            alignItems: 'flex-start',
            justifyContent: 'space-between',
            padding: '16px 20px',
            borderBottom: `1px solid ${theme.colors.border.weak}`,
          }}
        >
          <div>
            <div style={{ fontFamily: fonts.mono, fontSize: 15, fontWeight: 600, color: theme.colors.text.primary }}>{title}</div>
            {subtitle && <div style={{ fontSize: 11.5, color: theme.colors.text.secondary, marginTop: 2 }}>{subtitle}</div>}
          </div>
          <button
            onClick={onClose}
            style={{
              border: 'none',
              background: 'transparent',
              color: theme.colors.text.secondary,
              cursor: 'pointer',
              fontSize: 16,
              lineHeight: 1,
              padding: 4,
            }}
          >
            ✕
          </button>
        </div>
        <div style={{ padding: '16px 20px', display: 'flex', flexDirection: 'column', gap: 14 }}>{children}</div>
      </div>
    </>
  );
}

export function DetailRow({ label, value }: { label: string; value: React.ReactNode }) {
  const theme = useTheme2();
  return (
    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
      <span style={{ fontSize: 11.5, color: theme.colors.text.secondary }}>{label}</span>
      <span style={{ fontFamily: fonts.mono, fontSize: 12.5, color: theme.colors.text.primary, textAlign: 'right' }}>{value}</span>
    </div>
  );
}
