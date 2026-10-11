// Fleet Map: two maps on one canvas — Objects (every kind and how they relate, after Headlamp's Map)
// and Network (how traffic gets in and where NetworkPolicies let it go). A toolbar picks clusters,
// namespaces, the grouping, a search, Only problems and what to draw (Sources / Layers); the map is
// React Flow; a click on an object shows its details and lights up what it connects to. Every choice
// is in the URL, so a view can be shared.
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  Background,
  BackgroundVariant,
  ControlButton,
  Controls,
  Edge,
  MarkerType,
  MiniMap,
  Node,
  Panel,
  ReactFlow,
  ReactFlowProvider,
  NodeChange,
  useNodesState,
  useReactFlow,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import { EuiButtonGroup, EuiIcon, EuiComboBox, EuiFieldSearch, EuiFlexGroup, EuiFlexItem, EuiLoadingSpinner, EuiSelect, EuiSwitch, EuiToolTip } from '@elastic/eui';
import type { ScopedHistory } from '../../../../src/core/public';
import { DEFAULT_KINDS, DEFAULT_LAYERS, KIND_BY_RESOURCE, MapNode, MapResponse, NETWORK_LAYERS, NetworkLayers, ScopeResponse } from '../../common';
import { setTitle, useLive } from '../lib/api';
import { EMPTY_LAYOUT, GROUP_BY, GroupBy, Layout, NODE_H, NODE_W, drawnAsOf, drawnEdges, elkLayout, layout } from '../lib/layout';
import { EDGE_TYPES, RoutedData } from './edges';
import { C, TONE, ago, isDark } from '../lib/theme';
import { Details } from './Details';
import { NODE_TYPES, ObjectData, SummaryData } from './nodes';
import { Layers, Sources } from './Sources';

export type Mode = 'objects' | 'network';
const PATH: Record<Mode, string> = { objects: '/', network: '/network' };
// Pods fold into workloads on the Network map, so there's no grouping by node.
const GROUPS: Record<Mode, typeof GROUP_BY> = { objects: GROUP_BY, network: GROUP_BY.filter((g) => g.value !== 'node') };

// Groups bigger than this start collapsed.
const COLLAPSE_AT = 60;
const problem = (n: MapNode) => n.tone === 'critical' || n.tone === 'warning';
const list = (v: string | null) => (v ? v.split(',').filter(Boolean) : []);

interface View {
  clusters: string[];
  namespaces: string[];
  group: GroupBy;
  kinds: string[];
  layers: NetworkLayers;
  q: string;
  problems: boolean;
  sel?: string;
}

const layersText = (l: NetworkLayers) => NETWORK_LAYERS.filter((x) => l[x.id]).map((x) => x.id).join(',');

function readView(search: string, mode: Mode): View {
  const p = new URLSearchParams(search);
  const group = (p.get('group') as GroupBy) || 'namespace';
  const on = new Set(list(p.get('layers')));
  return {
    clusters: list(p.get('clusters')),
    namespaces: list(p.get('ns')),
    group: GROUPS[mode].some((g) => g.value === group) ? group : 'namespace',
    kinds: p.has('kinds') ? list(p.get('kinds')).filter((k) => KIND_BY_RESOURCE.has(k)) : DEFAULT_KINDS,
    layers: p.has('layers') ? (Object.fromEntries(NETWORK_LAYERS.map((l) => [l.id, on.has(l.id)])) as unknown as NetworkLayers) : DEFAULT_LAYERS,
    q: p.get('q') ?? '',
    problems: p.get('problems') === 'true',
    sel: p.get('sel') ?? undefined,
  };
}

function writeView(v: View, mode: Mode) {
  const p = new URLSearchParams();
  if (v.clusters.length) p.set('clusters', v.clusters.join(','));
  if (v.namespaces.length) p.set('ns', v.namespaces.join(','));
  if (v.group !== 'namespace') p.set('group', v.group);
  if (mode === 'objects' && v.kinds.join(',') !== DEFAULT_KINDS.join(',')) p.set('kinds', v.kinds.join(','));
  if (mode === 'network' && layersText(v.layers) !== layersText(DEFAULT_LAYERS)) p.set('layers', layersText(v.layers));
  if (v.q) p.set('q', v.q);
  if (v.problems) p.set('problems', 'true');
  if (v.sel) p.set('sel', v.sel);
  return p.toString();
}

// What a search matches: name, kind, namespace, or a label (k=v, or part of either).
function matches(n: MapNode, q: string) {
  const t = q.toLowerCase();
  if (n.name.toLowerCase().includes(t) || n.kind.toLowerCase().includes(t) || n.namespace.toLowerCase().includes(t)) return true;
  return Object.entries(n.labels).some(([k, v]) => `${k}=${v}`.toLowerCase().includes(t));
}

function useFillHeight() {
  const ref = useRef<HTMLDivElement>(null);
  const [h, setH] = useState(600);
  useLayoutEffect(() => {
    const fit = () => ref.current && setH(Math.max(360, window.innerHeight - ref.current.getBoundingClientRect().top));
    fit();
    window.addEventListener('resize', fit);
    return () => window.removeEventListener('resize', fit);
  }, []);
  return { ref, h };
}

function Toolbar({
  mode,
  onMode,
  view,
  set,
  scope,
  counts,
  search,
  setSearch,
}: {
  mode: Mode;
  onMode: (m: Mode) => void;
  view: View;
  set: (p: Partial<View>) => void;
  scope?: ScopeResponse;
  counts: Map<string, number>;
  search: string;
  setSearch: (s: string) => void;
}) {
  const nsOptions = useMemo(() => {
    const names = new Set((scope?.namespaces ?? []).filter((n) => !view.clusters.length || view.clusters.includes(n.cluster)).map((n) => n.name));
    return Array.from(names).map((label) => ({ label }));
  }, [scope, view.clusters]);
  return (
    <div style={{ flex: 'none', padding: '10px 14px', borderBottom: `1px solid ${C.border}`, background: C.card }}>
    <EuiFlexGroup gutterSize="s" alignItems="center" wrap responsive={false}>
      <EuiFlexItem grow={false}>
        <EuiButtonGroup
          legend="Map"
          buttonSize="compressed"
          idSelected={`mode-${mode}`}
          onChange={(id) => onMode(id.replace('mode-', '') as Mode)}
          options={[
            { id: 'mode-objects', label: 'Objects', iconType: 'apps', 'data-test-subj': 'mapModeObjects' },
            { id: 'mode-network', label: 'Network', iconType: 'globe', 'data-test-subj': 'mapModeNetwork' },
          ]}
        />
      </EuiFlexItem>
      <EuiFlexItem grow={false} style={{ width: 230 }}>
        <EuiComboBox
          compressed
          aria-label="Clusters"
          placeholder="All clusters"
          data-test-subj="mapClusters"
          options={(scope?.clusters ?? []).map((label) => ({ label }))}
          selectedOptions={view.clusters.map((label) => ({ label }))}
          onChange={(o) => set({ clusters: o.map((x) => x.label), sel: undefined })}
        />
      </EuiFlexItem>
      <EuiFlexItem grow={false} style={{ width: 260 }}>
        <EuiComboBox
          compressed
          aria-label="Namespaces"
          placeholder="All namespaces"
          data-test-subj="mapNamespaces"
          options={nsOptions}
          selectedOptions={view.namespaces.map((label) => ({ label }))}
          onChange={(o) => set({ namespaces: o.map((x) => x.label), sel: undefined })}
        />
      </EuiFlexItem>
      <EuiFlexItem grow={false} style={{ width: 170 }}>
        <EuiSelect
          compressed
          prepend="Group"
          aria-label="Group by"
          data-test-subj="mapGroupBy"
          options={GROUPS[mode]}
          value={view.group}
          onChange={(e) => set({ group: e.target.value as GroupBy })}
        />
      </EuiFlexItem>
      <EuiFlexItem grow={false} style={{ width: 240 }}>
        <EuiFieldSearch compressed placeholder="Search name, kind, label" value={search} onChange={(e) => setSearch(e.target.value)} isClearable data-test-subj="mapSearch" />
      </EuiFlexItem>
      <EuiFlexItem grow={false}>
        <EuiSwitch compressed label="Only problems" checked={view.problems} onChange={(e) => set({ problems: e.target.checked })} data-test-subj="mapProblems" />
      </EuiFlexItem>
      <EuiFlexItem grow={false}>
        {mode === 'objects' ? (
          <Sources kinds={view.kinds} onChange={(kinds) => set({ kinds })} counts={counts} />
        ) : (
          <Layers layers={view.layers} onChange={(layers) => set({ layers })} />
        )}
      </EuiFlexItem>
    </EuiFlexGroup>
    </div>
  );
}

const EdgeKey = ({ color, dash, label }: { color: string; dash?: string; label: string }) => (
  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
    <svg width={22} height={6}>
      <line x1={0} y1={3} x2={22} y2={3} stroke={color} strokeWidth={2} strokeDasharray={dash} />
    </svg>
    {label}
  </span>
);

function Legend({ mode, nodes, edges, data, fetching, error }: { mode: Mode; nodes: MapNode[]; edges: number; data?: MapResponse; fetching: boolean; error?: string }) {
  const tones = { healthy: 0, warning: 0, critical: 0 } as Record<string, number>;
  nodes.forEach((n) => n.tone in tones && tones[n.tone]++);
  return (
    <div
      style={{ display: 'flex', alignItems: 'center', gap: 12, fontSize: 12, color: C.subdued, background: C.card, border: `1px solid ${C.border}`, borderRadius: 8, padding: '5px 10px' }}
      data-test-subj="mapLegend"
    >
      <span>
        <strong style={{ color: C.text }}>{nodes.length}</strong> objects · {edges} connections
      </span>
      {(['healthy', 'warning', 'critical'] as const).map((t) => (
        <span key={t} style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
          <span style={{ width: 8, height: 8, borderRadius: '50%', background: TONE[t] }} />
          {tones[t]}
        </span>
      ))}
      {mode === 'network' && (
        <>
          <EdgeKey color={C.edge} label="traffic" />
          <EdgeKey color={C.policy} dash="6 4" label="policy allows" />
        </>
      )}
      {data && (
        <EuiToolTip content="From the OpenTelemetry collectors' pulls in OpenSearch; refreshed every minute">
          <span>updated {ago(data.generatedAt)} ago</span>
        </EuiToolTip>
      )}
      {fetching && <EuiLoadingSpinner size="s" />}
      {data?.truncated.length ? <span style={{ color: TONE.warning }}>Capped: {data.truncated.join(', ')}</span> : null}
      {error && <span style={{ color: TONE.critical }}>{error}</span>}
    </div>
  );
}

function MapCanvas({ history, mode }: { history: ScopedHistory; mode: Mode }) {
  const [view, setView] = useState<View>(() => readView(history.location.search, mode));
  const set = useCallback((p: Partial<View>) => setView((v) => ({ ...v, ...p })), []);
  useEffect(() => {
    const s = writeView(view, mode);
    if (s !== history.location.search.replace(/^\?/, '')) history.replace({ search: s });
  }, [view, history, mode]);
  useEffect(() => setTitle(mode === 'network' ? 'Network' : 'Objects'), [mode]);
  // The other map keeps the scope (clusters, namespaces), not the rest.
  const onMode = useCallback(
    (m: Mode) => {
      const p = new URLSearchParams();
      if (view.clusters.length) p.set('clusters', view.clusters.join(','));
      if (view.namespaces.length) p.set('ns', view.namespaces.join(','));
      history.push({ pathname: PATH[m], search: p.toString() });
    },
    [history, view.clusters, view.namespaces]
  );

  // The search box applies after a pause in typing.
  const [search, setSearch] = useState(view.q);
  useEffect(() => {
    const t = window.setTimeout(() => set({ q: search.trim() }), 250);
    return () => window.clearTimeout(t);
  }, [search, set]);

  const { data: scope } = useLive<ScopeResponse>('scope', {}, 300);
  const { data, error, fetching } = useLive<MapResponse>(
    mode === 'network' ? 'network' : 'map',
    mode === 'network'
      ? { clusters: view.clusters.join(','), namespaces: view.namespaces.join(','), layers: layersText(view.layers) }
      : { clusters: view.clusters.join(','), namespaces: view.namespaces.join(','), kinds: view.kinds.join(',') },
    60
  );
  const multiCluster = view.clusters.length !== 1 && (scope?.clusters.length ?? 0) > 1;

  const byId = useMemo(() => new Map((data?.nodes ?? []).map((n) => [n.id, n])), [data]);
  const counts = useMemo(() => {
    const m = new Map<string, number>();
    (data?.nodes ?? []).forEach((n) => m.set(n.resource, (m.get(n.resource) ?? 0) + 1));
    return m;
  }, [data]);

  // What's shown: everything, or what the search / Only problems picks plus its neighbours (for context).
  const visible = useMemo(() => {
    const nodes = data?.nodes ?? [];
    const edges = data?.edges ?? [];
    if (!view.q && !view.problems) return { nodes, edges };
    const seeds = new Set(nodes.filter((n) => (!view.q || matches(n, view.q)) && (!view.problems || problem(n))).map((n) => n.id));
    const keep = new Set(seeds);
    edges.forEach((e) => {
      if (seeds.has(e.source)) keep.add(e.target);
      if (seeds.has(e.target)) keep.add(e.source);
    });
    return { nodes: nodes.filter((n) => keep.has(n.id)), edges: edges.filter((e) => keep.has(e.source) && keep.has(e.target)), seeds };
  }, [data, view.q, view.problems]);

  // Groups opened or closed by hand, against the default (big ones closed). Reset with the grouping.
  const [toggled, setToggled] = useState<Set<string>>(new Set());
  useEffect(() => setToggled(new Set()), [view.group]);
  const toggle = useCallback((key: string) => setToggled((t) => (t.has(key) ? new Set(Array.from(t).filter((k) => k !== key)) : new Set([...Array.from(t), key]))), []);

  // Laid out again only when what's on the map changes, not on every refresh.
  // Rearrange: lay everything out again (dragged boxes go back) and fit.
  const [tidy, setTidy] = useState(0);
  const structure = useMemo(
    () => `${tidy}|${view.group}|${multiCluster}|${Array.from(toggled).sort().join(',')}|${visible.nodes.map((n) => n.id).sort().join(',')}|${visible.edges.map((e) => e.id).sort().join(',')}`,
    [visible, view.group, toggled, multiCluster, tidy]
  );
  // Laid out by ELK: edges routed around every box, labels given room. ELK runs off the render; until
  // it lands the last layout stays on screen. Very big maps fall back to dagre (curved edges).
  const [lay, setLay] = useState<Layout>(EMPTY_LAYOUT);
  const [laying, setLaying] = useState(false);
  useEffect(() => {
    let live = true;
    const collapsed = (key: string, size: number) => (size > COLLAPSE_AT) !== toggled.has(key);
    const opts = { noNamespace: mode === 'network' ? 'Cluster-wide' : 'Cluster-scoped', freeVirtual: mode === 'network' };
    const dagreLayout = () => layout(visible.nodes, visible.edges, view.group, collapsed, multiCluster, opts);
    if (visible.nodes.length > 1500) {
      setLay(dagreLayout());
      return;
    }
    setLaying(true);
    elkLayout(visible.nodes, visible.edges, view.group, collapsed, multiCluster, { ...opts, labels: true })
      .catch(() => dagreLayout())
      .then((l) => {
        if (!live) return;
        setLay(l);
        setLaying(false);
      });
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [structure]);

  // Where each object is drawn: itself, or its collapsed group's summary.
  const drawnAs = useMemo(() => drawnAsOf(lay.groups), [lay]);
  // Boxes moved by hand since the layout: their edges no longer follow the planned routes.
  const [moved, setMoved] = useState<Set<string>>(new Set());
  useEffect(() => setMoved(new Set()), [lay]);

  const focus = useMemo(() => {
    const f = new Set<string>();
    if (!view.sel) return f;
    f.add(view.sel);
    visible.edges.forEach((e) => {
      if (e.source === view.sel) f.add(e.target);
      if (e.target === view.sel) f.add(e.source);
    });
    return f;
  }, [view.sel, visible]);

  const decorate = useCallback(
    (n: Node): Node => {
      if (n.type === 'object') {
        const obj = byId.get(n.id) ?? (n.data as ObjectData).n;
        const seed = !visible.seeds || visible.seeds.has(n.id);
        return { ...n, selected: n.id === view.sel, data: { n: obj, dim: (!!view.sel && !focus.has(n.id)) || !seed, focus: !!view.sel && focus.has(n.id) && n.id !== view.sel, showCluster: multiCluster && view.group !== 'cluster' } };
      }
      if (n.type === 'summary') {
        const g = lay.groups.find((x) => `s:${x.key}` === n.id)!;
        return { ...n, data: { ...(n.data as SummaryData), dim: !!view.sel && !g.members.some((m) => focus.has(m.id)) } };
      }
      return n;
    },
    [byId, view.sel, focus, visible, multiCluster, view.group, lay]
  );

  const [nodes, setNodes, applyNodeChanges] = useNodesState<Node>([]);
  const onNodesChange = useCallback(
    (changes: NodeChange<Node>[]) => {
      const dragged = changes.filter((c) => c.type === 'position' && c.dragging).map((c) => (c as { id: string }).id);
      if (dragged.length && lay.routes)
        setMoved((m) => {
          const next = new Set(m);
          for (const id of dragged) {
            next.add(id);
            // A group moved: everything in it moved.
            const g = id.startsWith('g:') ? lay.groups.find((x) => `g:${x.key}` === id) : undefined;
            g?.members.forEach((n) => next.add(n.id));
          }
          return next.size === m.size ? m : next;
        });
      applyNodeChanges(changes);
    },
    [applyNodeChanges, lay]
  );
  const rf = useReactFlow();
  const fitKey = useRef('');
  useEffect(() => {
    const out: Node[] = [];
    for (const g of lay.groups) {
      const problems = g.members.filter(problem).length;
      if (view.group !== 'none' && g.collapsed && !g.free) {
        const kinds = new Map<string, number>();
        g.members.forEach((m) => kinds.set(KIND_BY_RESOURCE.get(m.resource)?.label ?? m.kind, (kinds.get(KIND_BY_RESOURCE.get(m.resource)?.label ?? m.kind) ?? 0) + 1));
        out.push({
          id: `s:${g.key}`,
          type: 'summary',
          position: { x: g.x, y: g.y },
          data: { label: g.label, cluster: g.cluster, count: g.members.length, problems, kinds: Array.from(kinds.entries()).sort((a, b) => b[1] - a[1]), dim: false, onToggle: () => toggle(g.key) },
        });
        continue;
      }
      const framed = view.group !== 'none' && !g.free;
      if (framed) {
        out.push({
          id: `g:${g.key}`,
          type: 'frame',
          position: { x: g.x, y: g.y },
          width: g.w,
          height: g.h,
          selectable: false,
          zIndex: -1,
          data: { label: g.label, cluster: g.cluster, count: g.members.length, problems, w: g.w, h: g.h, onToggle: () => toggle(g.key) },
        });
      }
      for (const m of g.members) {
        const p = lay.pos.get(m.id)!;
        out.push(
          decorate({
            id: m.id,
            type: 'object',
            position: framed ? p : { x: p.x + g.x, y: p.y + g.y },
            parentId: framed ? `g:${g.key}` : undefined,
            width: NODE_W,
            height: NODE_H,
            data: { n: m, dim: false, focus: false, showCluster: false },
          })
        );
      }
    }
    setNodes(out);
    // Fit when the view changes (scope, kinds, grouping, filters) — not when a refresh adds a pod.
    const key = `${tidy}|${view.clusters}|${view.namespaces}|${view.kinds}|${layersText(view.layers)}|${view.group}|${view.q}|${view.problems}`;
    if (key !== fitKey.current && out.length) {
      fitKey.current = key;
      window.setTimeout(() => rf.fitView({ padding: 0.08, duration: 250, maxZoom: 1 }), 30);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lay]);
  useEffect(() => {
    setNodes((prev) => prev.map(decorate));
  }, [decorate, setNodes]);

  const edges: Edge[] = useMemo(() => {
    const out: Edge[] = [];
    for (const e of drawnEdges(visible.edges, drawnAs)) {
      const { id, source: s, target: t } = e;
      const lit = !!view.sel && (e.of.source === view.sel || e.of.target === view.sel);
      const policy = e.type === 'policy';
      const color = lit ? C.primary : policy ? C.policy : C.edge;
      // On the Network map the labels (hosts, ports, what a policy allows) are the point: always shown.
      const showLabel = lit || (mode === 'network' && !view.sel);
      const route = lay.routes && !moved.has(s) && !moved.has(t) ? lay.routes.get(id) : undefined;
      out.push({
        id,
        source: s,
        target: t,
        type: 'routed',
        zIndex: lit ? 10 : 0,
        data: { route, text: showLabel ? e.label : undefined, color, lit } as RoutedData,
        style: {
          stroke: color,
          strokeWidth: lit ? 2 : 1.2,
          strokeDasharray: policy ? '6 4' : e.type === 'endpoint' ? '2 3' : undefined,
          opacity: view.sel && !lit ? 0.25 : 1,
        },
        markerEnd: { type: MarkerType.ArrowClosed, color, width: 16, height: 16 },
      });
    }
    return out;
  }, [visible, drawnAs, view.sel, mode, lay, moved]);

  // Going to an object from the details panel: open its group if it's closed, then centre on it.
  const centreOn = useRef<string>();
  const go = useCallback(
    (id: string) => {
      const g = lay.groups.find((x) => x.collapsed && x.members.some((m) => m.id === id));
      if (g) toggle(g.key);
      centreOn.current = id;
      set({ sel: id });
    },
    [lay, toggle, set]
  );
  useEffect(() => {
    const id = centreOn.current;
    if (!id) return;
    const n = rf.getInternalNode(id);
    if (!n) return;
    centreOn.current = undefined;
    const p = n.internals.positionAbsolute;
    rf.setCenter(p.x + NODE_W / 2, p.y + NODE_H / 2, { zoom: Math.max(rf.getZoom(), 0.9), duration: 300 });
  }, [nodes, rf]);

  const selected = view.sel ? byId.get(view.sel) : undefined;
  const { ref, h } = useFillHeight();

  return (
    <div ref={ref} style={{ height: h, display: 'flex', flexDirection: 'column', background: C.canvas }}>
      <Toolbar mode={mode} onMode={onMode} view={view} set={set} scope={scope} counts={counts} search={search} setSearch={setSearch} />
      <div style={{ flex: 1, position: 'relative', minHeight: 0 }} data-test-subj="fleetMap">
        <ReactFlow
          nodes={nodes}
          edges={edges}
          onNodesChange={onNodesChange}
          nodeTypes={NODE_TYPES}
          edgeTypes={EDGE_TYPES}
          colorMode={isDark ? 'dark' : 'light'}
          onNodeClick={(_, n) => {
            if (n.type === 'object') set({ sel: n.id === view.sel ? undefined : n.id });
          }}
          onPaneClick={() => view.sel && set({ sel: undefined })}
          nodesConnectable={false}
          edgesFocusable={false}
          elementsSelectable
          minZoom={0.05}
          maxZoom={2}
          onlyRenderVisibleElements
          style={{ background: C.canvas }}
        >
          <Background variant={BackgroundVariant.Dots} gap={18} size={1.2} color={C.dot} />
          <Controls showInteractive={false} position="bottom-left">
            <ControlButton onClick={() => setTidy((t) => t + 1)} title="Rearrange: lay the map out again" aria-label="Rearrange" data-test-subj="mapRearrange">
              <EuiIcon type="grid" size="s" />
            </ControlButton>
          </Controls>
          {!selected && (
          <MiniMap
            pannable
            zoomable
            position="bottom-right"
            nodeColor={(n) => (n.type === 'object' ? TONE[((n.data as ObjectData).n?.tone ?? 'neutral') as keyof typeof TONE] : n.type === 'summary' ? C.groupBorder : 'transparent')}
            nodeStrokeColor={(n) => (n.type === 'frame' ? C.groupBorder : 'transparent')}
            style={{ background: C.card, border: `1px solid ${C.border}` }}
          />
          )}
          <Panel position="top-left">
            <Legend mode={mode} nodes={visible.nodes} edges={visible.edges.length} data={data} fetching={fetching || laying} error={error} />
          </Panel>
        </ReactFlow>
        {!data && !error && (
          <div style={{ position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 10, color: C.subdued }}>
            <EuiLoadingSpinner size="l" /> Loading the map…
          </div>
        )}
        {data && visible.nodes.length === 0 && (
          <div style={{ position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', color: C.subdued, pointerEvents: 'none' }}>
            {view.q || view.problems
              ? 'Nothing matches the search / Only problems.'
              : mode === 'network'
              ? 'No Services, Ingresses or network policies in this scope.'
              : 'No objects of the chosen kinds in this scope.'}
          </div>
        )}
        {selected && <Details n={selected} edges={data?.edges ?? []} byId={byId} onGo={go} onClose={() => set({ sel: undefined })} />}
      </div>
    </div>
  );
}

export function App({ history }: { history: ScopedHistory }) {
  const [path, setPath] = useState(history.location.pathname);
  useEffect(() => history.listen((l) => setPath(l.pathname)), [history]);
  const mode: Mode = path.startsWith('/network') ? 'network' : 'objects';
  return (
    <ReactFlowProvider key={mode}>
      <MapCanvas history={history} mode={mode} />
    </ReactFlowProvider>
  );
}
