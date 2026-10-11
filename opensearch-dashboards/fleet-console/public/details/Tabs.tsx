// The details tabs other than Overview.
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { EuiButtonEmpty, EuiButtonGroup, EuiCodeBlock, EuiFieldSearch, EuiFlexGroup, EuiFlexItem, EuiLink, EuiSelect, EuiSwitch } from '@elastic/eui';
import type { ObjectRef, Tone } from '../../common';
import { refKey } from '../../common';
import { isStatus } from '../../common/diff';
import { copy, useApi } from '../lib/api';
import { MONO, TONE_COLOR, age, clusterColor, dateTime, theme } from '../lib/format';
import { toYaml } from '../lib/yaml';
import { useFleet } from '../lib/state';
import { TimeChart, Series, Threshold, Unit } from '../components/Charts';
import { CompareResponse, DiffTable } from '../components/DiffTable';
import { Card, EngineBadge, Empty, ErrorBox, Loading, MiniTable, Mono, ToneText } from '../components/ui';
import type { Details, RelNode } from './Overview';

// ── YAML ───────────────────────────────────────────────────────────────────────────────────

export function YamlTab({ d }: { d: Details }) {
  const [managed, setManaged] = useState(false);
  const [find, setFind] = useState('');
  const yaml = useMemo(() => {
    const o = JSON.parse(JSON.stringify(d.object));
    if (!managed && o.metadata) delete o.metadata.managedFields;
    return toYaml(o);
  }, [d.object, managed]);
  const lines = yaml.split('\n');
  const hits = find ? lines.map((l, i) => (l.toLowerCase().includes(find.toLowerCase()) ? i : -1)).filter((i) => i >= 0) : [];
  return (
    <div>
      <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false} style={{ marginBottom: 8 }}>
        <EuiFlexItem>
          <EuiFieldSearch compressed fullWidth placeholder="Find in YAML" value={find} onChange={(e) => setFind(e.target.value)} isClearable />
        </EuiFlexItem>
        {find && (
          <EuiFlexItem grow={false}>
            <span style={{ fontSize: 12, color: theme.euiTextSubduedColor }}>{hits.length} lines</span>
          </EuiFlexItem>
        )}
        <EuiFlexItem grow={false}>
          <EuiSwitch compressed label="managedFields" checked={managed} onChange={(e) => setManaged(e.target.checked)} />
        </EuiFlexItem>
        <EuiFlexItem grow={false}>
          <EuiButtonEmpty size="xs" iconType="copy" onClick={() => copy(yaml, 'Copied the YAML')}>
            Copy
          </EuiButtonEmpty>
        </EuiFlexItem>
      </EuiFlexGroup>
      {d.ref.resource === 'configmaps' && (
        <div style={{ fontSize: 12, color: theme.euiTextSubduedColor, marginBottom: 6 }}>
          ConfigMap data is not collected; its key names are on the Overview tab.
        </div>
      )}
      {find ? (
        <div
          style={{
            fontFamily: MONO,
            fontSize: 12,
            border: `1px solid ${theme.euiBorderColor}`,
            borderRadius: 6,
            background: theme.euiColorEmptyShade,
            overflow: 'auto',
          }}
        >
          {lines.map((l, i) => {
            const hit = hits.includes(i);
            return (
              <div
                key={i}
                style={{
                  whiteSpace: 'pre',
                  padding: '0 8px',
                  background: hit ? `${theme.euiColorWarning}33` : undefined,
                  display: hit || hits.some((h) => Math.abs(h - i) <= 2) ? undefined : 'none',
                }}
              >
                <span style={{ color: theme.euiTextSubduedColor, display: 'inline-block', width: 40 }}>{i + 1}</span>
                {l}
              </div>
            );
          })}
        </div>
      ) : (
        <EuiCodeBlock language="yaml" fontSize="s" paddingSize="s" isCopyable={false}>
          {yaml}
        </EuiCodeBlock>
      )}
    </div>
  );
}

// ── Events ─────────────────────────────────────────────────────────────────────────────────

export function EventsTab({ d }: { d: Details }) {
  const { openObject } = useFleet();
  const [warnOnly, setWarnOnly] = useState(false);
  const isNs = d.ref.resource === 'namespaces';
  const evs = d.events.filter((e) => !warnOnly || e.type === 'Warning');
  return (
    <div>
      <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false} style={{ marginBottom: 8 }}>
        <EuiFlexItem>
          <span style={{ fontSize: 12, color: theme.euiTextSubduedColor }}>
            {isNs ? 'Events in this namespace' : 'Events about this object'} in the last 24 hours (Kubernetes keeps them for one hour; these are from OpenSearch).
          </span>
        </EuiFlexItem>
        <EuiFlexItem grow={false}>
          <EuiSwitch compressed label="Warnings only" checked={warnOnly} onChange={(e) => setWarnOnly(e.target.checked)} />
        </EuiFlexItem>
      </EuiFlexGroup>
      <MiniTable
        columns={isNs ? ['Last seen', 'Type', 'Kind', 'Object', 'Reason', 'Message', 'Count', 'From'] : ['Last seen', 'Type', 'Reason', 'Message', 'Count', 'From']}
        rows={evs.map((e) => ({
          key: e.key,
          tone: e.type === 'Warning' ? 'warning' : undefined,
          cells: [
            <span key="t" title={dateTime(e.last)}>
              {age(e.last)} ago
            </span>,
            <ToneText key="ty" tone={e.type === 'Warning' ? 'warning' : undefined}>
              {e.type}
            </ToneText>,
            ...(isNs
              ? [
                  e.object?.kind ?? '',
                  e.object?.resource ? (
                    <EuiLink key="o" onClick={() => openObject({ cluster: d.ref.cluster, resource: e.object!.resource!, namespace: e.object!.namespace, name: e.object!.name })}>
                      <Mono>{e.object.name}</Mono>
                    </EuiLink>
                  ) : (
                    <Mono key="o">{e.object?.name ?? ''}</Mono>
                  ),
                ]
              : []),
            e.reason,
            <span key="m" style={{ wordBreak: 'break-word' }}>
              {e.message}
            </span>,
            e.count,
            e.source,
          ],
        }))}
        empty={isNs ? 'No events in this namespace in the last 24 hours' : 'No events in the last 24 hours'}
      />
    </div>
  );
}

// ── Relations ──────────────────────────────────────────────────────────────────────────────

export function RelationsTab({ d }: { d: Details }) {
  const { openObject, navigate } = useFleet();
  const { center, nodes, edges } = d.relations;
  // Layers: the object in the middle, what points at it to the left, what it points at to the right.
  const layout = useMemo(() => {
    const layer = new Map<string, number>([[center, 0]]);
    const queue = [center];
    while (queue.length) {
      const id = queue.shift()!;
      const l = layer.get(id)!;
      for (const e of edges) {
        if (e.from === id && !layer.has(e.to)) {
          layer.set(e.to, l + 1);
          queue.push(e.to);
        }
        if (e.to === id && !layer.has(e.from)) {
          layer.set(e.from, l - 1);
          queue.push(e.from);
        }
      }
    }
    nodes.forEach((n) => !layer.has(n.id) && layer.set(n.id, 1));
    const byLayer = new Map<number, RelNode[]>();
    nodes.forEach((n) => byLayer.set(layer.get(n.id)!, [...(byLayer.get(layer.get(n.id)!) ?? []), n]));
    const layers = Array.from(byLayer.keys()).sort((a, b) => a - b);
    const W = 210;
    const H = 46;
    const GAPX = 70;
    const GAPY = 14;
    const maxRows = Math.max(...Array.from(byLayer.values()).map((l) => l.length));
    const pos = new Map<string, { x: number; y: number }>();
    layers.forEach((l, li) => {
      const col = byLayer.get(l)!.sort((a, b) => a.kind.localeCompare(b.kind) || a.name.localeCompare(b.name));
      const offset = ((maxRows - col.length) * (H + GAPY)) / 2;
      col.forEach((n, i) => pos.set(n.id, { x: li * (W + GAPX) + 10, y: offset + i * (H + GAPY) + 10 }));
    });
    return { pos, W, H, width: layers.length * (W + GAPX) - GAPX + 20, height: maxRows * (H + GAPY) + 20 };
  }, [center, nodes, edges]);

  if (nodes.length <= 1) return <Empty>No related objects found.</Empty>;
  return <RelationsGraph layout={layout} nodes={nodes} edges={edges} center={center} onOpen={(n) => (n.link ? navigate(n.link.path, n.link.params) : n.ref && openObject(refKey(n.ref)))} />;
}

// The graph, zoomable (wheel, + / −) and draggable: drag the background to pan, drag a box to move it;
// a click that doesn't move opens the box.
function RelationsGraph({
  layout,
  nodes,
  edges,
  center,
  onOpen,
}: {
  layout: { pos: Map<string, { x: number; y: number }>; W: number; H: number; width: number; height: number };
  nodes: RelNode[];
  edges: Array<{ from: string; to: string; label: string }>;
  center: string;
  onOpen: (n: RelNode) => void;
}) {
  const { W, H } = layout;
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(800);
  const height = Math.max(300, Math.min(560, layout.height + 60));
  const [view, setView] = useState({ k: 1, tx: 0, ty: 0 });
  const [moved, setMoved] = useState<Record<string, { x: number; y: number }>>({});
  const drag = useRef<{ mode: 'pan' | 'node'; id?: string; x: number; y: number; ox: number; oy: number; moved: boolean } | null>(null);
  const [dragging, setDragging] = useState<string>();

  const fit = (w = width) => {
    const k = Math.min(1.2, (w - 40) / layout.width, (height - 40) / layout.height);
    setView({ k, tx: (w - layout.width * k) / 2, ty: (height - layout.height * k) / 2 });
  };

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver((e) => {
      const w = e[0].contentRect.width;
      setWidth(w);
      fit(w);
    });
    ro.observe(el);
    // Wheel zoom around the cursor (a non-passive listener, so the page doesn't scroll instead).
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const r = el.getBoundingClientRect();
      const mx = e.clientX - r.left;
      const my = e.clientY - r.top;
      setView((v) => {
        const k = Math.max(0.2, Math.min(3, v.k * Math.exp(-e.deltaY * 0.0015)));
        return { k, tx: mx - (mx - v.tx) * (k / v.k), ty: my - (my - v.ty) * (k / v.k) };
      });
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => {
      ro.disconnect();
      el.removeEventListener('wheel', onWheel);
    };
  }, [layout]);

  const P = (id: string) => moved[id] ?? layout.pos.get(id);
  const zoomBy = (f: number) =>
    setView((v) => {
      const k = Math.max(0.2, Math.min(3, v.k * f));
      const cx = width / 2;
      const cy = height / 2;
      return { k, tx: cx - (cx - v.tx) * (k / v.k), ty: cy - (cy - v.ty) * (k / v.k) };
    });

  const onDown = (e: React.PointerEvent, id?: string) => {
    e.stopPropagation();
    const p = id ? P(id)! : undefined;
    drag.current = { mode: id ? 'node' : 'pan', id, x: e.clientX, y: e.clientY, ox: id ? p!.x : view.tx, oy: id ? p!.y : view.ty, moved: false };
    (e.currentTarget as Element).setPointerCapture?.(e.pointerId);
    if (id) setDragging(id);
  };
  const onMove = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d) return;
    const dx = e.clientX - d.x;
    const dy = e.clientY - d.y;
    if (Math.abs(dx) + Math.abs(dy) > 3) d.moved = true;
    if (d.mode === 'pan') setView((v) => ({ ...v, tx: d.ox + dx, ty: d.oy + dy }));
    else setMoved((m) => ({ ...m, [d.id!]: { x: d.ox + dx / view.k, y: d.oy + dy / view.k } }));
  };
  const onUp = () => {
    const d = drag.current;
    drag.current = null;
    setDragging(undefined);
    if (d?.mode === 'node' && !d.moved) {
      const n = nodes.find((x) => x.id === d.id);
      if (n && (n.ref || n.link) && n.id !== center) onOpen(n);
    }
  };

  const btn: React.CSSProperties = {
    minWidth: 30,
    height: 28,
    padding: '0 8px',
    border: `1px solid ${theme.euiBorderColor}`,
    borderRadius: 5,
    background: theme.euiColorEmptyShade,
    color: theme.euiTextColor,
    cursor: 'pointer',
    fontSize: 13,
  };

  return (
    <div>
      <div style={{ fontSize: 12, color: theme.euiTextSubduedColor, marginBottom: 8 }}>
        Owners, what it selects, mounts, routes to and runs on. Dashed: referenced but not collected (Secrets) or not found. Scroll to zoom, drag to pan, drag a
        box to move it, click a box to open it.
      </div>
      <div
        ref={box}
        data-test-subj="relationsGraph"
        style={{
          position: 'relative',
          height,
          overflow: 'hidden',
          border: `1px solid ${theme.euiBorderColor}`,
          borderRadius: 6,
          background: theme.euiColorEmptyShade,
          touchAction: 'none',
        }}
      >
        <svg
          width={width}
          height={height}
          style={{ display: 'block', cursor: drag.current?.mode === 'pan' ? 'grabbing' : 'grab', userSelect: 'none' }}
          onPointerDown={(e) => onDown(e)}
          onPointerMove={onMove}
          onPointerUp={onUp}
          onPointerCancel={onUp}
        >
          <defs>
            <marker id="fc-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
              <path d="M 0 0 L 10 5 L 0 10 z" fill={theme.euiColorMediumShade} />
            </marker>
          </defs>
          <g transform={`translate(${view.tx},${view.ty}) scale(${view.k})`}>
            {edges.map((e, i) => {
              const a = P(e.from);
              const b = P(e.to);
              if (!a || !b) return null;
              const forward = b.x + W / 2 >= a.x + W / 2;
              const x1 = forward ? a.x + W : a.x;
              const x2 = forward ? b.x : b.x + W;
              const y1 = a.y + H / 2;
              const y2 = b.y + H / 2;
              const mx = (x1 + x2) / 2;
              return (
                <g key={i}>
                  <path
                    d={`M ${x1} ${y1} C ${mx} ${y1}, ${mx} ${y2}, ${x2} ${y2}`}
                    fill="none"
                    stroke={theme.euiColorMediumShade}
                    strokeWidth={1.2}
                    markerEnd="url(#fc-arrow)"
                  />
                  <text x={mx} y={(y1 + y2) / 2 - 4} textAnchor="middle" fontSize={10} fill={theme.euiTextSubduedColor}>
                    {e.label}
                  </text>
                </g>
              );
            })}
            {nodes.map((n) => {
              const p = P(n.id)!;
              const isCenter = n.id === center;
              const tone: Tone = n.missing ? 'warning' : n.tone ?? 'neutral';
              return (
                <g
                  key={n.id}
                  transform={`translate(${p.x},${p.y})`}
                  style={{ cursor: dragging === n.id ? 'grabbing' : (n.ref || n.link) && !isCenter ? 'pointer' : 'move' }}
                  onPointerDown={(e) => onDown(e, n.id)}
                  data-test-subj={`relNode-${n.kind}`}
                >
                  <title>{`${n.kind} ${n.namespace ? `${n.namespace}/` : ''}${n.name}${n.note ? ` — ${n.note}` : ''}${
                    n.status ? ` — ${n.status}` : ''
                  }`}</title>
                  <rect
                    width={W}
                    height={H}
                    rx={6}
                    fill={isCenter ? theme.euiFocusBackgroundColor ?? theme.euiColorLightShade : theme.euiColorEmptyShade}
                    stroke={n.missing ? theme.euiColorWarning : isCenter || dragging === n.id ? theme.euiColorPrimary : theme.euiBorderColor}
                    strokeWidth={isCenter || dragging === n.id ? 2 : 1}
                    strokeDasharray={n.missing ? '4 3' : undefined}
                  />
                  <rect width={4} height={H} rx={2} fill={TONE_COLOR[tone]} />
                  <text x={12} y={17} fontSize={10.5} fill={theme.euiTextSubduedColor}>
                    {n.kind}
                    {n.status ? ` · ${n.status}` : n.missing ? ` · ${n.note ?? 'missing'}` : ''}
                  </text>
                  <text x={12} y={34} fontSize={12} fontFamily={MONO} fill={theme.euiTextColor}>
                    {n.name.length > 26 ? `${n.name.slice(0, 25)}…` : n.name}
                  </text>
                </g>
              );
            })}
          </g>
        </svg>
        <div
          onPointerDown={(e) => e.stopPropagation()}
          style={{
            position: 'absolute',
            right: 10,
            bottom: 10,
            display: 'flex',
            alignItems: 'center',
            gap: 4,
            padding: 4,
            background: theme.euiColorEmptyShade,
            border: `1px solid ${theme.euiBorderColor}`,
            borderRadius: 7,
            boxShadow: '0 1px 4px rgba(0,0,0,.08)',
          }}
        >
          <button style={btn} title="Zoom out" onClick={() => zoomBy(1 / 1.25)} data-test-subj="relZoomOut">
            −
          </button>
          <button style={btn} title="Zoom in" onClick={() => zoomBy(1.25)} data-test-subj="relZoomIn">
            +
          </button>
          <button style={btn} title="Fit the graph in view" onClick={() => fit()} data-test-subj="relFit">
            Fit
          </button>
          <button
            style={{ ...btn, opacity: Object.keys(moved).length ? 1 : 0.5 }}
            title="Put moved boxes back"
            disabled={!Object.keys(moved).length}
            onClick={() => (setMoved({}), fit())}
            data-test-subj="relReset"
          >
            Reset layout
          </button>
          <span style={{ fontFamily: MONO, fontSize: 11.5, color: theme.euiTextSubduedColor, padding: '0 6px' }}>{Math.round(view.k * 100)}%</span>
        </div>
      </div>
    </div>
  );
}

// ── Usage ──────────────────────────────────────────────────────────────────────────────────

const USAGE_RANGES = [
  { value: '60', text: 'Last hour' },
  { value: '360', text: 'Last 6 hours' },
  { value: '1440', text: 'Last 24 hours' },
  { value: '10080', text: 'Last 7 days' },
];

export function UsageTab({ d }: { d: Details }) {
  const [minutes, setMinutes] = useState('60');
  const { tick } = useFleet();
  const { data, error, loading } = useApi<any>('usage', { key: refKey(d.ref), minutes }, tick);
  const th = (req?: number, lim?: number): Threshold[] => [
    ...(req !== undefined ? [{ value: req, label: 'request', color: theme.euiColorPrimary }] : []),
    ...(lim !== undefined ? [{ value: lim, label: 'limit', color: theme.euiColorDanger }] : []),
  ];
  const chart = (title: string, id: string, series: Series[] | undefined, unit: Unit, thresholds: Threshold[] = [], stacked = false) =>
    series && (
      <Card title={title}>
        <TimeChart id={id} series={series} unit={unit} thresholds={thresholds} type={stacked ? 'area' : 'line'} stacked={stacked} />
      </Card>
    );
  return (
    <div>
      <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false} style={{ marginBottom: 8 }}>
        <EuiFlexItem>
          <span style={{ fontSize: 12, color: theme.euiTextSubduedColor }}>From the kubeletstats metrics (every 30 s).</span>
        </EuiFlexItem>
        <EuiFlexItem grow={false}>
          <EuiSelect compressed options={USAGE_RANGES} value={minutes} onChange={(e) => setMinutes(e.target.value)} />
        </EuiFlexItem>
      </EuiFlexGroup>
      <ErrorBox error={error} />
      {loading && <Loading what="Loading usage" />}
      {data?.kind === 'pod' && (
        <>
          {chart('CPU by container', 'cpu', data.cpu, 'cores', th(data.cpuRequest, data.cpuLimit), true)}
          {chart('Memory (working set) by container', 'mem', data.memory, 'bytes', th(data.memRequest, data.memLimit), true)}
          {chart('Network', 'net', data.network, 'bytes')}
        </>
      )}
      {data?.kind === 'workload' && (
        <>
          {chart('CPU (all pods)', 'cpu', data.cpu, 'cores', th(data.cpuRequest, data.cpuLimit))}
          {chart('Memory (all pods)', 'mem', data.memory, 'bytes', th(data.memRequest, data.memLimit))}
          {chart('CPU by pod', 'cpup', data.cpuByPod, 'cores')}
          {chart('Memory by pod', 'memp', data.memoryByPod, 'bytes')}
        </>
      )}
      {data?.kind === 'node' && (
        <>
          {chart('CPU', 'cpu', data.cpu, 'cores', data.cpuAllocatable ? [{ value: data.cpuAllocatable, label: 'allocatable' }] : [])}
          {chart('Memory (working set)', 'mem', data.memory, 'bytes', data.memAllocatable ? [{ value: data.memAllocatable, label: 'allocatable' }] : [])}
          {chart('CPU by namespace', 'cpuns', data.cpuByNamespace, 'cores', [], true)}
          {chart('Filesystem used', 'fs', data.filesystem, 'bytes')}
        </>
      )}
      {data?.kind === 'none' && <Empty>No usage metrics for this kind.</Empty>}
    </div>
  );
}

// ── Policies ───────────────────────────────────────────────────────────────────────────────

export function PoliciesTab({ d }: { d: Details }) {
  const [engine, setEngine] = useState('all');
  const isNs = d.ref.resource === 'namespaces';
  const ps = d.policies.filter((p) => engine === 'all' || p.engine === engine);
  const fail = (r: string) => r === 'fail' || r === 'error' || r === 'deny';
  // Gatekeeper has no rules; drop the column when nothing fills it.
  const rules = ps.some((p) => p.rule);
  return (
    <div>
      <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false} style={{ marginBottom: 8 }}>
        <EuiFlexItem>
          <span style={{ fontSize: 12, color: theme.euiTextSubduedColor }}>
            Kyverno policy report results and Gatekeeper audit violations about {isNs ? 'the objects in this namespace, and the namespace itself' : 'this object'}.
          </span>
        </EuiFlexItem>
        <EuiFlexItem grow={false}>
          <EuiButtonGroup
            legend="Engine"
            buttonSize="compressed"
            idSelected={engine}
            onChange={setEngine}
            options={[
              { id: 'all', label: 'All' },
              { id: 'kyverno', label: 'Kyverno' },
              { id: 'gatekeeper', label: 'Gatekeeper' },
            ]}
          />
        </EuiFlexItem>
      </EuiFlexGroup>
      <MiniTable
        columns={['Engine', 'Policy', ...(rules ? ['Rule'] : []), ...(isNs ? ['Type', 'Object'] : []), 'Result', 'Message']}
        rows={ps
          .sort((a, b) => Number(fail(b.result)) - Number(fail(a.result)))
          .map((p, i) => ({
            key: String(i),
            tone: fail(p.result) ? 'critical' : p.result === 'warn' || p.action === 'warn' || p.action === 'dryrun' ? 'warning' : 'healthy',
            cells: [
              <EngineBadge key="e" engine={p.engine} />,
              <Mono key="p">{p.policy}</Mono>,
              ...(rules ? [p.rule] : []),
              ...(isNs ? [p.object?.kind ?? '', <Mono key="o">{p.object?.name ?? ''}</Mono>] : []),
              <ToneText key="r" tone={fail(p.result) ? 'critical' : p.result === 'pass' ? 'healthy' : 'warning'}>
                {p.result}
              </ToneText>,
              <span key="m" style={{ wordBreak: 'break-word' }}>
                {p.message}
              </span>,
            ],
          }))}
        empty={`No policy results about ${isNs ? 'this namespace' : 'this object'} (Kyverno reports on the hub, Gatekeeper audits on the members).`}
      />
    </div>
  );
}

// ── Compare ────────────────────────────────────────────────────────────────────────────────

export function CompareTab({ d }: { d: Details }) {
  const { openObject, pins, pin, unpin, navigate } = useFleet();
  const { data, error, loading } = useApi<CompareResponse>('compare', { resource: d.ref.resource, namespace: d.ref.namespace, name: d.ref.name });
  const pinned = pins.some((p) => refKey(p) === refKey(d.ref));
  return (
    <div>
      <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false} style={{ marginBottom: 8 }}>
        <EuiFlexItem>
          <span style={{ fontSize: 12, color: theme.euiTextSubduedColor }}>
            This object against its copies (same namespace and name) in {d.elsewhere.length ? d.elsewhere.join(', ') : 'no other cluster'}.
          </span>
        </EuiFlexItem>
        <EuiFlexItem grow={false}>
          <EuiButtonEmpty size="xs" iconType={pinned ? 'pinFilled' : 'pin'} onClick={() => (pinned ? unpin(d.ref) : pin(d.ref))}>
            {pinned ? 'Unpin (+)' : 'Pin for Compare (+)'}
          </EuiButtonEmpty>
        </EuiFlexItem>
        {pins.length > 0 && (
          <EuiFlexItem grow={false}>
            <EuiButtonEmpty
              size="xs"
              iconType="aggregate"
              onClick={() => navigate('/compare', { keys: Array.from(new Set([...pins.map(refKey), refKey(d.ref)])).join(',') })}
            >
              Compare with {pins.filter((p) => refKey(p) !== refKey(d.ref)).length} pinned
            </EuiButtonEmpty>
          </EuiFlexItem>
        )}
      </EuiFlexGroup>
      <ErrorBox error={error} />
      {loading && <Loading what="Comparing" />}
      {data && <DiffTable data={data} onOpen={(r) => openObject(refKey(r))} />}
    </div>
  );
}

// ── History ────────────────────────────────────────────────────────────────────────────────

interface HistoryResponse {
  copies: number;
  firstSeen?: number;
  hours: number;
  versions: Array<{
    from: number;
    to: number;
    resourceVersion: string;
    generation?: number;
    changes: Array<{ path: string; before?: string; after?: string }>;
  }>;
}

export function HistoryTab({ d }: { d: Details }) {
  const [hours, setHours] = useState('24');
  const [status, setStatus] = useState(false);
  const { data, error, loading } = useApi<HistoryResponse>('history', { key: refKey(d.ref), hours });
  return (
    <div>
      <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false} style={{ marginBottom: 8 }}>
        <EuiFlexItem>
          <span style={{ fontSize: 12, color: theme.euiTextSubduedColor }}>
            What changed, from the copies the collector pulled{data ? ` (${data.copies} copies since ${data.firstSeen ? dateTime(data.firstSeen) : '—'})` : ''}.
            Changes between two pulls show as one.
          </span>
        </EuiFlexItem>
        <EuiFlexItem grow={false}>
          <EuiSwitch compressed label="Status changes" checked={status} onChange={(e) => setStatus(e.target.checked)} />
        </EuiFlexItem>
        <EuiFlexItem grow={false}>
          <EuiSelect
            compressed
            value={hours}
            onChange={(e) => setHours(e.target.value)}
            options={[
              { value: '6', text: 'Last 6 hours' },
              { value: '24', text: 'Last 24 hours' },
              { value: '72', text: 'Last 3 days' },
            ]}
          />
        </EuiFlexItem>
      </EuiFlexGroup>
      <ErrorBox error={error} />
      {loading && <Loading what="Loading history" />}
      {data && data.versions.length === 0 && <Empty>No copies in this range.</Empty>}
      {data &&
        data.versions.map((v, i) => {
          const changes = v.changes.filter((c) => status || !isStatus(c.path));
          const last = i === data.versions.length - 1;
          if (!last && changes.length === 0) return null;
          return (
            <div key={`${v.from}-${v.resourceVersion}`} style={{ display: 'flex', gap: 12, marginBottom: 10 }}>
              <div style={{ width: 150, flexShrink: 0, fontSize: 12 }}>
                <div style={{ fontWeight: 600 }}>{dateTime(v.from)}</div>
                <div style={{ color: theme.euiTextSubduedColor }}>
                  {age(v.from)} ago{v.generation ? ` · gen ${v.generation}` : ''}
                </div>
              </div>
              <div style={{ flex: 1, minWidth: 0, borderLeft: `2px solid ${i === 0 ? theme.euiColorPrimary : theme.euiBorderColor}`, paddingLeft: 12 }}>
                {last && changes.length === 0 ? (
                  <span style={{ fontSize: 12, color: theme.euiTextSubduedColor }}>First copy in this range</span>
                ) : (
                  <table style={{ borderCollapse: 'collapse', fontFamily: MONO, fontSize: 12, width: '100%' }}>
                    <tbody>
                      {changes.slice(0, 40).map((c) => (
                        <tr key={c.path}>
                          <td
                            style={{ padding: '1px 8px 1px 0', color: theme.euiTextSubduedColor, verticalAlign: 'top', wordBreak: 'break-all', width: '40%' }}
                          >
                            {c.path}
                          </td>
                          <td
                            style={{
                              padding: '1px 8px',
                              verticalAlign: 'top',
                              wordBreak: 'break-all',
                              color: theme.euiColorDangerText,
                              textDecoration: c.before !== undefined ? 'line-through' : undefined,
                            }}
                          >
                            {c.before ?? ''}
                          </td>
                          <td style={{ padding: '1px 0', verticalAlign: 'top', wordBreak: 'break-all', color: theme.euiColorSuccessText }}>
                            {c.after ?? <i style={{ color: theme.euiTextSubduedColor }}>removed</i>}
                          </td>
                        </tr>
                      ))}
                      {changes.length > 40 && (
                        <tr>
                          <td colSpan={3} style={{ color: theme.euiTextSubduedColor }}>
                            + {changes.length - 40} more
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                )}
              </div>
            </div>
          );
        })}
    </div>
  );
}

export { clusterColor };
export type { ObjectRef };
