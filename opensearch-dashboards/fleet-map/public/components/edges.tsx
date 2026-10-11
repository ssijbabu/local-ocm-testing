// An edge drawn along the route ELK planned for it (orthogonal, around every box), with its label in
// the space ELK kept for it. Without a route (a box was dragged), a plain curve between the handles.
import React, { memo } from 'react';
import { BaseEdge, EdgeLabelRenderer, EdgeProps, getBezierPath } from '@xyflow/react';
import type { Route } from '../lib/layout';
import { C } from '../lib/theme';

export interface RoutedData extends Record<string, unknown> {
  route?: Route;
  text?: string;
  color: string;
  lit: boolean;
}

// Straight runs joined by small arcs.
function roundedPath(pts: Array<{ x: number; y: number }>, r = 8) {
  if (pts.length < 2) return '';
  let d = `M ${pts[0].x} ${pts[0].y}`;
  for (let i = 1; i < pts.length - 1; i++) {
    const [a, b, c] = [pts[i - 1], pts[i], pts[i + 1]];
    const l1 = Math.hypot(b.x - a.x, b.y - a.y);
    const l2 = Math.hypot(c.x - b.x, c.y - b.y);
    const k = Math.min(r, l1 / 2, l2 / 2);
    const p1 = { x: b.x + ((a.x - b.x) / (l1 || 1)) * k, y: b.y + ((a.y - b.y) / (l1 || 1)) * k };
    const p2 = { x: b.x + ((c.x - b.x) / (l2 || 1)) * k, y: b.y + ((c.y - b.y) / (l2 || 1)) * k };
    d += ` L ${p1.x} ${p1.y} Q ${b.x} ${b.y} ${p2.x} ${p2.y}`;
  }
  const z = pts[pts.length - 1];
  return `${d} L ${z.x} ${z.y}`;
}

export const RoutedEdge = memo((p: EdgeProps & { data: RoutedData }) => {
  const { route, text, color, lit } = p.data;
  let path: string;
  let lx: number;
  let ly: number;
  if (route) {
    path = roundedPath(route.points);
    const l = route.label;
    lx = l ? l.x + l.w / 2 : route.points[Math.floor(route.points.length / 2)].x;
    ly = l ? l.y + l.h / 2 : route.points[Math.floor(route.points.length / 2)].y;
  } else {
    [path, lx, ly] = getBezierPath(p);
  }
  return (
    <>
      <BaseEdge id={p.id} path={path} markerEnd={p.markerEnd} style={p.style} interactionWidth={12} />
      {text && (
        <EdgeLabelRenderer>
          <div
            className="nodrag nopan"
            style={{
              position: 'absolute',
              transform: `translate(-50%, -50%) translate(${lx}px, ${ly}px)`,
              fontSize: lit ? 11 : 10,
              lineHeight: '13px',
              padding: '0 3px',
              borderRadius: 3,
              whiteSpace: 'nowrap',
              background: C.canvas,
              color: lit ? C.text : color,
              opacity: (p.style?.opacity as number) ?? 1,
              pointerEvents: 'none',
              zIndex: lit ? 11 : 1,
            }}
          >
            {text}
          </div>
        </EdgeLabelRenderer>
      )}
    </>
  );
});

export const EDGE_TYPES = { routed: RoutedEdge };
