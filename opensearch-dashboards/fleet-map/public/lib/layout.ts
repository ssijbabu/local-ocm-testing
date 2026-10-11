// Where everything goes. Objects are put into groups (namespace, instance, node, cluster or none);
// inside a group each connected set of objects is laid out left to right with dagre (owners on the
// left, what they own and use on the right), and the sets — then the groups — are packed in rows.
import * as dagre from '@dagrejs/dagre';
import ELK from 'elkjs/lib/elk.bundled.js';
import type { MapEdge, MapNode } from '../../common';

export type GroupBy = 'namespace' | 'instance' | 'node' | 'cluster' | 'none';

export const GROUP_BY: Array<{ value: GroupBy; text: string }> = [
  { value: 'namespace', text: 'Namespace' },
  { value: 'instance', text: 'Instance' },
  { value: 'node', text: 'Node' },
  { value: 'cluster', text: 'Cluster' },
  { value: 'none', text: 'None' },
];

export const NODE_W = 236;
export const NODE_H = 62;
export const SUMMARY_W = 300;
export const SUMMARY_H = 96;
const PAD = 16;
export const HEADER = 34;
const GAP = 28;

export interface Group {
  key: string;
  // A box of its own, unframed (a peer outside the cluster on the Network map).
  free: boolean;
  label: string;
  cluster?: string;
  members: MapNode[];
  collapsed: boolean;
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface Route {
  // The edge's path, absolute, from source to target (orthogonal, around every box).
  points: Array<{ x: number; y: number }>;
  // Where its label goes (top-left, absolute), when it has one.
  label?: { x: number; y: number; w: number; h: number };
}

export interface Layout {
  groups: Group[];
  // Each object's position, relative to its group (absolute when not grouped).
  pos: Map<string, { x: number; y: number }>;
  groupOf: Map<string, string>;
  // Routed edges, by drawn edge id (ELK layouts only; otherwise edges are curves).
  routes?: Map<string, Route>;
}

export const EMPTY_LAYOUT: Layout = { groups: [], pos: new Map(), groupOf: new Map() };

export interface DrawnEdge extends MapEdge {
  // Of the original edges, the one this stands for (several when they meet at a collapsed group).
  of: MapEdge;
}

// The edges as drawn: an end inside a collapsed group goes to the group's summary instead.
export function drawnEdges(edges: MapEdge[], drawnAs: Map<string, string>): DrawnEdge[] {
  const seen = new Set<string>();
  const out: DrawnEdge[] = [];
  for (const e of edges) {
    const s = drawnAs.get(e.source);
    const t = drawnAs.get(e.target);
    if (!s || !t || s === t) continue;
    const id = s === e.source && t === e.target ? e.id : `${s}->${t}`;
    if (seen.has(id)) continue;
    seen.add(id);
    out.push({ ...e, id, source: s, target: t, of: e });
  }
  return out;
}

export function drawnAsOf(groups: Group[]) {
  const m = new Map<string, string>();
  groups.forEach((g) => g.members.forEach((n) => m.set(n.id, g.collapsed ? `s:${g.key}` : n.id)));
  return m;
}

const SEP = '\u001f';
const FREE = `free${SEP}`;

export interface LayoutOptions {
  // The label for the group of objects with no namespace.
  noNamespace?: string;
  // Virtual boxes (outside the cluster, IP blocks, any source) are placed on their own, by their
  // edges, instead of in one shared group — so traffic in starts on the left and egress ends on the right.
  freeVirtual?: boolean;
}

// The group an object starts in; undefined: it takes its neighbours' (below).
function keyOf(n: MapNode, by: GroupBy): string | undefined {
  switch (by) {
    case 'namespace':
      return n.namespace ? `${n.cluster}${SEP}${n.namespace}` : undefined;
    case 'instance':
      return n.instance ? `${n.cluster}${SEP}${n.namespace}${SEP}${n.instance}` : undefined;
    case 'node':
      return n.node ? `${n.cluster}${SEP}${n.node}` : undefined;
    case 'cluster':
      return n.cluster;
    default:
      return '';
  }
}

// Objects that never take a neighbour's group, and where they go instead.
function fallback(n: MapNode, by: GroupBy): { key: string; inherit: boolean } {
  switch (by) {
    case 'namespace':
      // A PersistentVolume belongs with its claim; Nodes and StorageClasses serve every namespace.
      return { key: `${n.cluster}${SEP}`, inherit: n.resource === 'persistentvolumes' };
    case 'instance':
      return { key: `${n.cluster}${SEP}${n.namespace}${SEP}`, inherit: n.resource !== 'nodes' && n.resource !== 'storageclasses' };
    case 'node':
      return { key: `${n.cluster}${SEP}`, inherit: n.resource !== 'storageclasses' };
    default:
      return { key: '', inherit: false };
  }
}

function labelOf(key: string, by: GroupBy, multiCluster: boolean, noNamespace: string): { label: string; cluster?: string } {
  const [cluster, a, b] = key.split(SEP);
  const c = multiCluster ? cluster : undefined;
  switch (by) {
    case 'namespace':
      return { label: a || noNamespace, cluster: c };
    case 'instance':
      return { label: b ? `${b}` : `${a || 'cluster-scoped'} · no instance`, cluster: c };
    case 'node':
      return { label: a || 'Not on a node', cluster: c };
    case 'cluster':
      return { label: cluster };
    default:
      return { label: '' };
  }
}

export function assignGroups(nodes: MapNode[], edges: MapEdge[], by: GroupBy, freeVirtual = false): Map<string, string> {
  const group = new Map<string, string>();
  const pending: MapNode[] = [];
  for (const n of nodes) {
    const k = freeVirtual && by !== 'none' && n.virtual ? `${FREE}${n.id}` : keyOf(n, by);
    if (k !== undefined) group.set(n.id, k);
    else pending.push(n);
  }
  const nbrs = new Map<string, string[]>();
  for (const e of edges) {
    nbrs.set(e.source, [...(nbrs.get(e.source) ?? []), e.target]);
    nbrs.set(e.target, [...(nbrs.get(e.target) ?? []), e.source]);
  }
  // A few rounds: a Deployment takes its Pods' node, then its ConfigMap takes the Deployment's.
  let left = pending.filter((n) => fallback(n, by).inherit);
  for (let round = 0; round < 4 && left.length; round++) {
    const next: MapNode[] = [];
    for (const n of left) {
      const votes = new Map<string, number>();
      for (const m of nbrs.get(n.id) ?? []) {
        const k = group.get(m);
        if (k !== undefined) votes.set(k, (votes.get(k) ?? 0) + 1);
      }
      if (!votes.size) {
        next.push(n);
        continue;
      }
      group.set(n.id, Array.from(votes.entries()).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0][0]);
    }
    left = next;
  }
  for (const n of pending) if (!group.has(n.id)) group.set(n.id, fallback(n, by).key);
  return group;
}

interface Box {
  w: number;
  h: number;
  pos: Map<string, { x: number; y: number }>;
}

// Rows of boxes, biggest first (those in `first` before all), about `width` wide.
function shelf(boxes: Box[], width: number, gap: number, first = new Set<number>()): { w: number; h: number; at: Array<{ x: number; y: number }> } {
  const order = boxes.map((b, i) => i).sort((a, b) => Number(first.has(b)) - Number(first.has(a)) || boxes[b].h * boxes[b].w - boxes[a].h * boxes[a].w);
  const at: Array<{ x: number; y: number }> = new Array(boxes.length);
  let x = 0;
  let y = 0;
  let rowH = 0;
  let w = 0;
  for (const i of order) {
    const b = boxes[i];
    if (x > 0 && x + b.w > width) {
      y += rowH + gap;
      x = 0;
      rowH = 0;
    }
    at[i] = { x, y };
    x += b.w + gap;
    rowH = Math.max(rowH, b.h);
    w = Math.max(w, x - gap);
  }
  return { w, h: y + rowH, at };
}

function layoutComponent(ids: string[], edges: MapEdge[]): Box {
  if (ids.length === 1) return { w: NODE_W, h: NODE_H, pos: new Map([[ids[0], { x: 0, y: 0 }]]) };
  const g = new dagre.graphlib.Graph();
  g.setGraph({ rankdir: 'LR', nodesep: 14, ranksep: 56, marginx: 0, marginy: 0 });
  g.setDefaultEdgeLabel(() => ({}));
  ids.forEach((id) => g.setNode(id, { width: NODE_W, height: NODE_H }));
  edges.forEach((e) => g.setEdge(e.source, e.target));
  dagre.layout(g);
  const pos = new Map<string, { x: number; y: number }>();
  let w = 0;
  let h = 0;
  for (const id of ids) {
    const n = g.node(id);
    const p = { x: n.x - NODE_W / 2, y: n.y - NODE_H / 2 };
    pos.set(id, p);
    w = Math.max(w, p.x + NODE_W);
    h = Math.max(h, p.y + NODE_H);
  }
  return { w, h, pos };
}

// One group's contents: its connected sets, each laid out by dagre, packed in rows.
function layoutMembers(members: MapNode[], edges: MapEdge[]): Box {
  const ids = new Set(members.map((m) => m.id));
  const inner = edges.filter((e) => ids.has(e.source) && ids.has(e.target));
  const parent = new Map<string, string>();
  const find = (x: string): string => {
    let r = x;
    while (parent.get(r) !== r) r = parent.get(r)!;
    parent.set(x, r);
    return r;
  };
  ids.forEach((id) => parent.set(id, id));
  inner.forEach((e) => parent.set(find(e.source), find(e.target)));
  const comps = new Map<string, string[]>();
  // Sorted, so the same data always lands the same way.
  for (const m of members.slice().sort((a, b) => a.kind.localeCompare(b.kind) || a.name.localeCompare(b.name))) {
    const r = find(m.id);
    comps.set(r, [...(comps.get(r) ?? []), m.id]);
  }
  const boxes = Array.from(comps.values()).map((c) => {
    const set = new Set(c);
    return layoutComponent(c, inner.filter((e) => set.has(e.source)));
  });
  const area = boxes.reduce((s, b) => s + (b.w + GAP) * (b.h + GAP), 0);
  const widest = Math.max(...boxes.map((b) => b.w));
  const packed = shelf(boxes, Math.max(widest, Math.sqrt(area) * 1.5), GAP / 2);
  const pos = new Map<string, { x: number; y: number }>();
  boxes.forEach((b, i) => b.pos.forEach((p, id) => pos.set(id, { x: p.x + packed.at[i].x, y: p.y + packed.at[i].y })));
  return { w: packed.w, h: packed.h, pos };
}

export function layout(
  nodes: MapNode[],
  edges: MapEdge[],
  by: GroupBy,
  isCollapsed: (key: string, size: number) => boolean,
  multiCluster: boolean,
  opts: LayoutOptions = {}
): Layout {
  const groupOf = assignGroups(nodes, edges, by, opts.freeVirtual);
  const members = new Map<string, MapNode[]>();
  for (const n of nodes) {
    const k = groupOf.get(n.id)!;
    members.set(k, [...(members.get(k) ?? []), n]);
  }
  const keys = Array.from(members.keys()).sort();
  const pos = new Map<string, { x: number; y: number }>();
  const groups: Group[] = [];
  for (const key of keys) {
    const m = members.get(key)!;
    const free = key.startsWith(FREE);
    const collapsed = by !== 'none' && !free && isCollapsed(key, m.length);
    const { label, cluster } = free ? { label: '', cluster: undefined } : labelOf(key, by, multiCluster, opts.noNamespace ?? 'Cluster-scoped');
    if (collapsed) {
      groups.push({ key, free, label, cluster, members: m, collapsed, x: 0, y: 0, w: SUMMARY_W, h: SUMMARY_H });
      continue;
    }
    const inner = layoutMembers(m, edges);
    const framed = by !== 'none' && !free;
    const off = framed ? { x: PAD, y: HEADER + PAD / 2 } : { x: 0, y: 0 };
    inner.pos.forEach((p, id) => pos.set(id, { x: p.x + off.x, y: p.y + off.y }));
    const w = Math.max(inner.w + 2 * off.x, framed ? 260 : 0);
    const h = inner.h + off.y + (framed ? PAD : 0);
    groups.push({ key, free, label, cluster, members: m, collapsed, x: 0, y: 0, w, h });
  }
  placeGroups(groups, edges, groupOf);
  return { groups, pos, groupOf };
}

// Where the groups go. Groups that connect are laid out together by dagre, left to right along their
// connections (so an edge between groups runs forward, not across the map); groups that connect to
// nothing else are packed in rows after them.
function placeGroups(groups: Group[], edges: MapEdge[], groupOf: Map<string, string>) {
  const index = new Map(groups.map((g, i) => [g.key, i]));
  const links = new Map<string, { a: number; b: number; n: number }>();
  for (const e of edges) {
    const a = index.get(groupOf.get(e.source) ?? '');
    const b = index.get(groupOf.get(e.target) ?? '');
    if (a === undefined || b === undefined || a === b) continue;
    const k = `${a}>${b}`;
    links.set(k, { a, b, n: (links.get(k)?.n ?? 0) + 1 });
  }
  const parent = groups.map((_, i) => i);
  const find = (x: number): number => (parent[x] === x ? x : (parent[x] = find(parent[x])));
  links.forEach(({ a, b }) => (parent[find(a)] = find(b)));
  const comps = new Map<number, number[]>();
  groups.forEach((_, i) => comps.set(find(i), [...(comps.get(find(i)) ?? []), i]));

  const boxes: Array<Box & { members: number[]; at: Map<number, { x: number; y: number }> }> = [];
  for (const m of comps.values()) {
    if (m.length === 1) {
      const g = groups[m[0]];
      boxes.push({ w: g.w, h: g.h, pos: new Map(), members: m, at: new Map([[m[0], { x: 0, y: 0 }]]) });
      continue;
    }
    const dg = new dagre.graphlib.Graph();
    dg.setGraph({ rankdir: 'LR', nodesep: GAP, ranksep: 90, marginx: 0, marginy: 0 });
    dg.setDefaultEdgeLabel(() => ({}));
    m.forEach((i) => dg.setNode(String(i), { width: groups[i].w, height: groups[i].h }));
    links.forEach(({ a, b, n }) => m.includes(a) && dg.setEdge(String(a), String(b), { weight: n }));
    dagre.layout(dg);
    const at = new Map<number, { x: number; y: number }>();
    let w = 0;
    let h = 0;
    for (const i of m) {
      const n = dg.node(String(i));
      const p = { x: n.x - groups[i].w / 2, y: n.y - groups[i].h / 2 };
      at.set(i, p);
      w = Math.max(w, p.x + groups[i].w);
      h = Math.max(h, p.y + groups[i].h);
    }
    boxes.push({ w, h, pos: new Map(), members: m, at });
  }
  // Connected sets first (biggest first), then the rest.
  const first = new Set(boxes.map((b, i) => (b.members.length > 1 ? i : -1)).filter((i) => i >= 0));
  const area = boxes.reduce((s, b) => s + (b.w + GAP) * (b.h + GAP), 0);
  const widest = Math.max(0, ...boxes.map((b) => b.w));
  const packed = shelf(boxes, Math.max(widest, Math.sqrt(area) * 1.7), GAP * 1.5, first);
  boxes.forEach((b, bi) => b.at.forEach((p, i) => Object.assign(groups[i], { x: packed.at[bi].x + p.x, y: packed.at[bi].y + p.y })));
}

// ── ELK ───────────────────────────────────────────────────────────────────────────────────
// Both maps are laid out by ELK (layered, left to right) in one pass over groups and their
// contents: it orders groups and boxes along the traffic, routes every edge orthogonally around the
// boxes and frames, and keeps room for the labels — so nothing is drawn over anything else.

const elk = new ELK();
const LABEL_H = 14;
const labelW = (t: string) => Math.ceil(t.length * 5.8) + 10;

const ELK_OPTIONS: Record<string, string> = {
  'elk.algorithm': 'layered',
  'elk.direction': 'RIGHT',
  'elk.hierarchyHandling': 'INCLUDE_CHILDREN',
  'elk.edgeRouting': 'ORTHOGONAL',
  'elk.layered.spacing.nodeNodeBetweenLayers': '60',
  'elk.layered.spacing.edgeNodeBetweenLayers': '16',
  'elk.spacing.nodeNode': '18',
  'elk.spacing.edgeNode': '14',
  'elk.spacing.edgeEdge': '8',
  'elk.spacing.edgeLabel': '3',
  'elk.layered.nodePlacement.strategy': 'NETWORK_SIMPLEX',
  'elk.layered.considerModelOrder.strategy': 'NODES_AND_EDGES',
  'elk.edgeLabels.placement': 'CENTER',
};

// One ELK run: some top-level boxes (groups, summaries, unframed objects) and the edges among them.
// Positions come back relative to the run; edges absolute within it.
async function runElk(children: any[], edges: any[]) {
  const out: any = await elk.layout({ id: 'root', layoutOptions: ELK_OPTIONS, children, edges } as any);
  const abs = new Map<string, { x: number; y: number }>([['root', { x: 0, y: 0 }]]);
  for (const c of out.children ?? []) abs.set(c.id, { x: c.x, y: c.y });
  const routes = new Map<string, Route>();
  for (const e of out.edges ?? []) {
    const o = abs.get(e.container ?? 'root') ?? { x: 0, y: 0 };
    const sec = e.sections?.[0];
    if (!sec) continue;
    const points = [sec.startPoint, ...(sec.bendPoints ?? []), sec.endPoint].map((q: any) => ({ x: q.x + o.x, y: q.y + o.y }));
    const l = e.labels?.[0];
    routes.set(e.id, { points, label: l ? { x: l.x + o.x, y: l.y + o.y, w: l.width, h: l.height } : undefined });
  }
  return { children: (out.children ?? []) as any[], routes, w: out.width ?? 0, h: out.height ?? 0 };
}

export async function elkLayout(
  nodes: MapNode[],
  edges: MapEdge[],
  by: GroupBy,
  isCollapsed: (key: string, size: number) => boolean,
  multiCluster: boolean,
  opts: LayoutOptions & { labels?: boolean } = {}
): Promise<Layout> {
  const groupOf = assignGroups(nodes, edges, by, opts.freeVirtual);
  const members = new Map<string, MapNode[]>();
  for (const n of nodes) members.set(groupOf.get(n.id)!, [...(members.get(groupOf.get(n.id)!) ?? []), n]);
  const keys = Array.from(members.keys()).sort();
  const groups: Group[] = keys.map((key) => {
    const m = members.get(key)!.slice().sort((a, b) => a.kind.localeCompare(b.kind) || a.name.localeCompare(b.name));
    const free = key.startsWith(FREE);
    const { label, cluster } = free ? { label: '', cluster: undefined } : labelOf(key, by, multiCluster, opts.noNamespace ?? 'Cluster-scoped');
    return { key, free, label, cluster, members: m, collapsed: by !== 'none' && !free && isCollapsed(key, m.length), x: 0, y: 0, w: 0, h: 0 };
  });
  const framed = (g: Group) => by !== 'none' && !g.free && !g.collapsed;
  const leaf = (n: MapNode) => ({ id: n.id, width: NODE_W, height: NODE_H });
  const drawn = drawnEdges(edges, drawnAsOf(groups));
  const linked = new Set<string>();
  drawn.forEach((e) => (linked.add(e.source), linked.add(e.target)));

  // The top-level boxes: a framed group, a collapsed group's summary, or an unframed object.
  const units: Array<{ elk: any; group?: Group }> = [];
  const unitOf = new Map<string, number>(); // drawn node id → unit
  for (const g of groups) {
    if (g.collapsed) {
      unitOf.set(`s:${g.key}`, units.length);
      units.push({ elk: { id: `s:${g.key}`, width: SUMMARY_W, height: SUMMARY_H }, group: g });
    } else if (framed(g)) {
      // A group's unconnected objects (lone ConfigMaps, ServiceAccounts, ...) are packed in a block
      // beside what's connected, not stacked in one tall column.
      const lone = g.members.filter((n) => !linked.has(n.id));
      const pack = lone.length >= 3;
      g.members.forEach((n) => unitOf.set(n.id, units.length));
      units.push({
        group: g,
        elk: {
          id: `g:${g.key}`,
          layoutOptions: { 'elk.padding': `[top=${HEADER + 12},left=${PAD},bottom=${PAD},right=${PAD}]`, 'elk.nodeSize.constraints': 'MINIMUM_SIZE', 'elk.nodeSize.minimum': '(260,80)' },
          children: [
            ...(pack ? g.members.filter((n) => linked.has(n.id)) : g.members).map(leaf),
            ...(pack
              ? [
                  {
                    id: `p:${g.key}`,
                    layoutOptions: {
                      'elk.algorithm': 'rectpacking',
                      'elk.hierarchyHandling': 'SEPARATE_CHILDREN',
                      'elk.padding': '[top=0,left=0,bottom=0,right=0]',
                      'elk.spacing.nodeNode': '14',
                      'elk.aspectRatio': '3.5',
                    },
                    children: lone.map(leaf),
                  },
                ]
              : []),
          ],
        },
      });
    } else
      for (const n of g.members) {
        unitOf.set(n.id, units.length);
        units.push({ elk: leaf(n) });
      }
  }

  // Units joined by edges are laid out together, each such set in its own ELK run; the sets are then
  // packed in rows (connected sets first, biggest first) — ELK alone would stack them in one column.
  const parent = units.map((_, i) => i);
  const find = (x: number): number => (parent[x] === x ? x : (parent[x] = find(parent[x])));
  for (const e of drawn) {
    const a = unitOf.get(e.source);
    const b = unitOf.get(e.target);
    if (a !== undefined && b !== undefined) parent[find(a)] = find(b);
  }
  const sets = new Map<number, number[]>();
  units.forEach((_, i) => sets.set(find(i), [...(sets.get(find(i)) ?? []), i]));
  const elkEdge = (e: DrawnEdge) => ({
    id: e.id,
    sources: [e.source],
    targets: [e.target],
    labels: opts.labels && e.label ? [{ text: e.label, width: labelW(e.label), height: LABEL_H }] : undefined,
  });
  const runs = await Promise.all(
    Array.from(sets.values()).map(async (idx) => {
      const set = new Set(idx);
      const r = await runElk(
        idx.map((i) => units[i].elk),
        drawn.filter((e) => set.has(unitOf.get(e.source)!)).map(elkEdge)
      );
      return { ...r, size: idx.length };
    })
  );
  const boxes: Box[] = runs.map((r) => ({ w: r.w, h: r.h, pos: new Map() }));
  const first = new Set(runs.map((r, i) => (r.size > 1 ? i : -1)).filter((i) => i >= 0));
  const area = boxes.reduce((t, b) => t + (b.w + GAP) * (b.h + GAP), 0);
  const widest = Math.max(0, ...boxes.map((b) => b.w));
  const packed = shelf(boxes, Math.max(widest, Math.sqrt(area) * 1.8), GAP * 1.5, first);

  const pos = new Map<string, { x: number; y: number }>();
  const routes = new Map<string, Route>();
  const byKey = new Map(groups.map((g) => [g.key, g]));
  runs.forEach((r, ri) => {
    const o = packed.at[ri];
    for (const c of r.children) {
      if (c.id.startsWith('g:') || c.id.startsWith('s:')) {
        const g = byKey.get(c.id.slice(2))!;
        Object.assign(g, { x: c.x + o.x, y: c.y + o.y, w: c.width, h: c.height });
        for (const k of c.children ?? []) {
          if (k.id.startsWith('p:')) for (const j of k.children ?? []) pos.set(j.id, { x: k.x + j.x, y: k.y + j.y });
          else pos.set(k.id, { x: k.x, y: k.y });
        }
      } else pos.set(c.id, { x: c.x + o.x, y: c.y + o.y });
    }
    r.routes.forEach((rt, id) =>
      routes.set(id, {
        points: rt.points.map((q) => ({ x: q.x + o.x, y: q.y + o.y })),
        label: rt.label ? { ...rt.label, x: rt.label.x + o.x, y: rt.label.y + o.y } : undefined,
      })
    );
  });
  // Unframed objects carry absolute positions; their "groups" sit at the origin.
  for (const g of groups) if (!framed(g) && !g.collapsed) Object.assign(g, { x: 0, y: 0, w: 0, h: 0 });
  return { groups, pos, groupOf, routes };
}
