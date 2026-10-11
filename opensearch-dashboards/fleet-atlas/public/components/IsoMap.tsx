// The map: boxes (platforms, regions, blocks), links between points on the ground, and HTML labels
// anchored to world points. Drag to orbit, shift-drag to pan, scroll to zoom; arrow keys and + / −
// when focused; a toolbar with the same.
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Box, Camera, DEFAULT_CAMERA, Projector, Vec3, boxFaces, order } from '../lib/iso';
import { C, MONO } from '../lib/theme';

export interface Link {
  id: string;
  from: Vec3;
  to: Vec3;
  width: number;
  color: string;
  dashed?: boolean;
  // Moving dots along the link (telemetry flowing); seconds per trip.
  flow?: number;
  title?: string;
}

export interface Label {
  id: string;
  at: Vec3;
  // Offset in pixels from the projected point, and anchor.
  dx?: number;
  dy?: number;
  align?: 'center' | 'left' | 'right';
  content: React.ReactNode;
  // Draw a leader line from the point to the label.
  leader?: boolean;
}

interface Props {
  boxes: Box[];
  links?: Link[];
  labels?: Label[];
  groupCenter: (g: string) => Vec3;
  height: number;
  // Drawn on top of the map, top-left.
  overlay?: React.ReactNode;
  initial?: Partial<Camera>;
}

const btn: React.CSSProperties = {
  width: 36,
  height: 34,
  border: `1px solid ${C.border}`,
  borderRadius: 8,
  background: C.card,
  cursor: 'pointer',
  display: 'inline-flex',
  alignItems: 'center',
  justifyContent: 'center',
  color: C.text,
  fontSize: 16,
};

function Icon({ d }: { d: string }) {
  return (
    <svg width={18} height={18} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
      <path d={d} />
    </svg>
  );
}

export function IsoMap({ boxes, links = [], labels = [], groupCenter, height, overlay, initial }: Props) {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(900);
  const [cam, setCam] = useState<Camera>({ ...DEFAULT_CAMERA, ...initial });
  const drag = useRef<{ x: number; y: number; pan: boolean; moved: boolean } | null>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver((e) => setWidth(e[0].contentRect.width));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Fit the scene (at the default camera) into the view: the scale everything is drawn at.
  // The scene's centre on the ground: what the camera orbits around.
  const origin = useMemo<Vec3>(() => {
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (const b of boxes) {
      x0 = Math.min(x0, b.at[0]);
      x1 = Math.max(x1, b.at[0] + b.size[0]);
      y0 = Math.min(y0, b.at[1]);
      y1 = Math.max(y1, b.at[1] + b.size[1]);
    }
    return isFinite(x0) ? [(x0 + x1) / 2, (y0 + y1) / 2, 0] : [0, 0, 0];
  }, [boxes]);

  const fit = useMemo(() => {
    const pr = new Projector({ ...DEFAULT_CAMERA, ...initial, zoom: 1, panX: 0, panY: 0 }, 1, 0, 0, origin);
    let x0 = Infinity;
    let x1 = -Infinity;
    let y0 = Infinity;
    let y1 = -Infinity;
    for (const b of boxes) {
      for (const i of [0, 1, 2, 3, 4, 5, 6, 7]) {
        const [x, y] = pr.p([b.at[0] + (i & 1 ? b.size[0] : 0), b.at[1] + (i & 2 ? b.size[1] : 0), b.at[2] + (i & 4 ? b.size[2] : 0)]);
        x0 = Math.min(x0, x);
        x1 = Math.max(x1, x);
        y0 = Math.min(y0, y);
        y1 = Math.max(y1, y);
      }
    }
    if (!isFinite(x0)) return { scale: 30, ox: 0, oy: 0 };
    // Capped, so a small fleet isn't blown up to fill the view.
    const scale = Math.min((width * 0.8) / Math.max(1, x1 - x0), ((height - 70) * 0.75) / Math.max(1, y1 - y0), 48);
    return { scale, ox: -((x0 + x1) / 2) * scale, oy: -((y0 + y1) / 2) * scale + 10 };
  }, [boxes, width, height, origin]);

  const pr = new Projector(cam, fit.scale, width / 2 + fit.ox, height / 2 + fit.oy - 20, origin);
  const sorted = order(pr, boxes, groupCenter);

  const set = (f: (c: Camera) => Camera) => setCam((c) => {
    const n = f(c);
    return { ...n, tilt: Math.max(10, Math.min(85, n.tilt)), zoom: Math.max(0.3, Math.min(4, n.zoom)), yaw: ((n.yaw % 360) + 540) % 360 - 180 };
  });

  const onKey = (e: React.KeyboardEvent) => {
    const k = e.key;
    if (k === 'ArrowLeft') set((c) => ({ ...c, yaw: c.yaw - 15 }));
    else if (k === 'ArrowRight') set((c) => ({ ...c, yaw: c.yaw + 15 }));
    else if (k === 'ArrowUp') set((c) => ({ ...c, tilt: c.tilt + 5 }));
    else if (k === 'ArrowDown') set((c) => ({ ...c, tilt: c.tilt - 5 }));
    else if (k === '+' || k === '=') set((c) => ({ ...c, zoom: c.zoom * 1.15 }));
    else if (k === '-' || k === '_') set((c) => ({ ...c, zoom: c.zoom / 1.15 }));
    else if (k === '0') setCam({ ...DEFAULT_CAMERA, ...initial });
    else return;
    e.preventDefault();
  };

  return (
    <div
      ref={ref}
      tabIndex={0}
      onKeyDown={onKey}
      onWheel={(e) => {
        e.preventDefault();
        const f = Math.exp(-e.deltaY * 0.0015);
        set((c) => ({ ...c, zoom: c.zoom * f }));
      }}
      onPointerDown={(e) => {
        drag.current = { x: e.clientX, y: e.clientY, pan: e.shiftKey, moved: false };
        (e.target as HTMLElement).setPointerCapture?.(e.pointerId);
      }}
      onPointerMove={(e) => {
        const d = drag.current;
        if (!d) return;
        const dx = e.clientX - d.x;
        const dy = e.clientY - d.y;
        if (Math.abs(dx) + Math.abs(dy) > 3) d.moved = true;
        d.x = e.clientX;
        d.y = e.clientY;
        if (d.pan) set((c) => ({ ...c, panX: c.panX + dx, panY: c.panY + dy }));
        else set((c) => ({ ...c, yaw: c.yaw + dx * 0.4, tilt: c.tilt + dy * 0.2 }));
      }}
      onPointerUp={() => setTimeout(() => (drag.current = null), 0)}
      onClickCapture={(e) => {
        if (drag.current?.moved) {
          e.stopPropagation();
          drag.current = null;
        }
      }}
      style={{
        position: 'relative',
        height,
        overflow: 'hidden',
        outline: 'none',
        cursor: drag.current ? 'grabbing' : 'grab',
        background: C.mapBg,
        backgroundImage: `radial-gradient(${C.mapDot} 1px, transparent 1px)`,
        backgroundSize: '22px 22px',
        userSelect: 'none',
      }}
      data-test-subj="atlasMap"
    >
      <svg width={width} height={height} style={{ position: 'absolute', inset: 0 }}>
        {links.map((l) => {
          const [x1, y1] = pr.p(l.from);
          const [x2, y2] = pr.p(l.to);
          const d = `M ${x1} ${y1} L ${x2} ${y2}`;
          return (
            <g key={l.id}>
              <title>{l.title}</title>
              <path d={d} stroke={l.color} strokeWidth={l.width} strokeDasharray={l.dashed ? `${l.width * 3} ${l.width * 2.4}` : undefined} fill="none" strokeLinecap="round" />
              {l.flow && (
                <circle r={Math.max(3, l.width * 1.1)} fill={l.color}>
                  <animateMotion dur={`${l.flow}s`} repeatCount="indefinite" path={d} />
                </circle>
              )}
            </g>
          );
        })}
        {sorted.map((b) => {
          const faces = boxFaces(pr, b);
          return (
            <g
              key={b.id}
              opacity={b.opacity ?? 1}
              style={{ cursor: b.onClick ? 'pointer' : undefined }}
              onClick={b.onClick}
              onMouseEnter={() => b.onHover?.(true)}
              onMouseLeave={() => b.onHover?.(false)}
            >
              {b.title && <title>{b.title}</title>}
              {faces.map((f) => (
                <polygon key={f.key} points={f.points} fill={f.fill} stroke={f.stroke} strokeWidth={0.8} strokeLinejoin="round" />
              ))}
              {b.outline &&
                faces
                  .filter((f) => f.key.endsWith(':001'))
                  .map((f) => <polygon key={`${f.key}-o`} points={f.points} fill="none" stroke={b.outline} strokeWidth={2.2} strokeDasharray={b.dashed ? '5 4' : undefined} />)}
            </g>
          );
        })}
        {labels
          .filter((l) => l.leader)
          .map((l) => {
            const [x, y] = pr.p(l.at);
            return <line key={`${l.id}-leader`} x1={x} y1={y} x2={x + (l.dx ?? 0)} y2={y + (l.dy ?? 0)} stroke={C.subdued} strokeWidth={1} />;
          })}
      </svg>
      {labels.map((l) => {
        const [x, y] = pr.p(l.at);
        const tx = l.align === 'left' ? '0' : l.align === 'right' ? '-100%' : '-50%';
        return (
          <div key={l.id} style={{ position: 'absolute', left: x + (l.dx ?? 0), top: y + (l.dy ?? 0), transform: `translate(${tx}, -50%)`, pointerEvents: 'auto' }} onPointerDown={(e) => e.stopPropagation()}>
            {l.content}
          </div>
        );
      })}
      {overlay && <div style={{ position: 'absolute', left: 16, top: 12 }}>{overlay}</div>}
      <div
        onPointerDown={(e) => e.stopPropagation()}
        style={{ position: 'absolute', right: 14, bottom: 14, display: 'flex', alignItems: 'center', gap: 6, padding: 6, background: C.card, border: `1px solid ${C.border}`, borderRadius: 10, boxShadow: '0 2px 8px rgba(15,23,42,.08)' }}
      >
        <button style={btn} title="Orbit left (←)" onClick={() => set((c) => ({ ...c, yaw: c.yaw - 15 }))}>
          <Icon d="M3 12a9 9 0 1 0 3-6.7L3 8M3 3v5h5" />
        </button>
        <button style={btn} title="Orbit right (→)" onClick={() => set((c) => ({ ...c, yaw: c.yaw + 15 }))}>
          <Icon d="M21 12a9 9 0 1 1-3-6.7L21 8M21 3v5h-5" />
        </button>
        <button style={btn} title="Tilt up (↑)" onClick={() => set((c) => ({ ...c, tilt: c.tilt + 5 }))}>
          <Icon d="M6 15l6-6 6 6" />
        </button>
        <button style={btn} title="Tilt down (↓)" onClick={() => set((c) => ({ ...c, tilt: c.tilt - 5 }))}>
          <Icon d="M6 9l6 6 6-6" />
        </button>
        <button style={btn} title="Zoom out (−)" onClick={() => set((c) => ({ ...c, zoom: c.zoom / 1.2 }))}>
          <Icon d="M5 12h14" />
        </button>
        <button style={btn} title="Zoom in (+)" onClick={() => set((c) => ({ ...c, zoom: c.zoom * 1.2 }))}>
          <Icon d="M12 5v14M5 12h14" />
        </button>
        <button style={{ ...btn, width: 'auto', padding: '0 12px', fontSize: 13, fontWeight: 600 }} onClick={() => setCam({ ...DEFAULT_CAMERA, ...initial })}>
          Reset view
        </button>
        <span style={{ fontFamily: MONO, fontSize: 12, color: C.text, padding: '0 6px', whiteSpace: 'nowrap' }}>
          yaw {Math.round(cam.yaw)}° · tilt {Math.round(cam.tilt)}° · {Math.round(cam.zoom * 100)}%
        </span>
      </div>
    </div>
  );
}
