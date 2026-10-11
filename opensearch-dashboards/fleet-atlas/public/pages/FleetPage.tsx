// Fleet view: the hub in the middle, its members around it; one platform per cluster, one block per
// node (height = CPU), links for the telemetry each member sends to the hub. Five modes colour the
// same map for health, lifecycle, policy, telemetry or recent changes.
import React, { useContext, useEffect, useMemo, useState } from 'react';
import { useHistory } from 'react-router-dom';
import type { AtlasCluster, FleetResponse } from '../../common';
import { setTitle, useLive } from '../lib/api';
import { Box, Vec3 } from '../lib/iso';
import { C, MONO, TONE, ago, rate } from '../lib/theme';
import { IsoMap, Label, Link } from '../components/IsoMap';
import { Card, Dot, ErrorLine, Loading, Marker, Stat } from '../components/ui';
import { FleetContext } from '../components/App';

export type Mode = 'health' | 'lifecycle' | 'policy' | 'telemetry' | 'changes';
const MODES: Array<{ id: Mode; label: string }> = [
  { id: 'health', label: 'Health' },
  { id: 'lifecycle', label: 'Lifecycle' },
  { id: 'policy', label: 'Policy' },
  { id: 'telemetry', label: 'Telemetry' },
  { id: 'changes', label: 'Changes' },
];

const CELL = 1;
const CUBE = 0.62;
const LEVEL = 0.3; // one cube per 30% CPU

export function levels(cpu?: number) {
  return cpu === undefined ? 1 : Math.max(1, Math.min(4, Math.ceil(cpu / LEVEL)));
}

// Where each cluster sits: the hub at the origin, members on rings around it.
function layout(clusters: AtlasCluster[]) {
  const pos = new Map<string, Vec3>();
  const hub = clusters.find((c) => c.role === 'hub');
  const members = clusters.filter((c) => c !== hub);
  if (hub) pos.set(hub.name, [0, 0, 0]);
  let i = 0;
  for (let ring = 0; i < members.length; ring++) {
    const cap = 4 * (ring + 1);
    const n = Math.min(cap, members.length - i);
    const r = 9 + ring * 7;
    for (let k = 0; k < n; k++, i++) {
      const a = Math.PI + (k * 2 * Math.PI) / n + (ring % 2 ? Math.PI / n : 0);
      pos.set(members[i].name, [Math.cos(a) * r, Math.sin(a) * r, 0]);
    }
  }
  return pos;
}

function grid(n: number) {
  const cols = Math.max(2, Math.ceil(Math.sqrt(n)));
  return { cols, rows: Math.max(2, Math.ceil(n / cols)) };
}

export function FleetPage() {
  const { fleet: base, error } = useContext(FleetContext);
  const [mode, setMode] = useState<Mode>('health');
  const [hover, setHover] = useState<string>();
  const history = useHistory();
  // Changes per cluster are computed only when that mode is on.
  const withChanges = useLive<FleetResponse>(mode === 'changes' ? 'fleet' : undefined, { changes: true }, 60);
  const fleet = mode === 'changes' && withChanges.data ? withChanges.data : base;
  useEffect(() => setTitle('Fleet'), []);

  const scene = useMemo(() => {
    if (!fleet) return undefined;
    const pos = layout(fleet.clusters);
    const boxes: Box[] = [];
    const labels: Label[] = [];
    const links: Link[] = [];
    const maxRate = Math.max(1, ...fleet.clusters.map((c) => c.telemetry.recordsPerSec));
    for (const c of fleet.clusters) {
      const [cx, cy] = pos.get(c.name)!;
      const { cols, rows } = grid(c.nodes.length);
      const w = cols * CELL + 1.2;
      const d = rows * CELL + 1.2;
      const x0 = cx - w / 2;
      const y0 = cy - d / 2;
      const hubC = c.role === 'hub';
      const violations = c.policy.gatekeeper + c.policy.kyverno;
      const tint =
        mode === 'policy' && violations ? '#f6dcd8' : mode === 'lifecycle' && (c.lifecycle.behind || c.lifecycle.skew.length) ? '#e6defa' : mode === 'changes' && c.changes ? '#d7efe9' : !c.reporting ? '#e3e5ea' : C.platform;
      boxes.push({
        id: `p:${c.name}`,
        group: c.name,
        layer: 0,
        at: [x0, y0, 0],
        size: [w, d, 0.35],
        color: tint,
        outline: hover === c.name ? C.link : undefined,
        title: `${c.name} — open the cluster`,
        onClick: () => history.push(`/cluster/${c.name}`),
        onHover: (on) => setHover(on ? c.name : undefined),
      });
      c.nodes.forEach((n, i) => {
        const col = i % cols;
        const row = Math.floor(i / cols);
        const bx = x0 + 0.6 + col * CELL + (CELL - CUBE) / 2;
        const by = y0 + 0.6 + row * CELL + (CELL - CUBE) / 2;
        const notReady = n.ready !== 'True';
        let color = hubC && n.controlPlane ? C.hub : C.node;
        if (notReady) color = C.nodeNotReady;
        if (mode === 'lifecycle' && c.lifecycle.newest && n.kubelet !== c.lifecycle.newest) color = C.lifecycle;
        const faded = (mode === 'policy' || mode === 'telemetry' || mode === 'changes') && !notReady;
        const lv = levels(n.cpu);
        for (let k = 0; k < lv; k++) {
          boxes.push({
            id: `n:${c.name}:${n.name}:${k}`,
            group: c.name,
            layer: 2,
            at: [bx, by, 0.35 + k * CUBE],
            size: [CUBE, CUBE, CUBE],
            color,
            opacity: faded ? 0.55 : 1,
            title: `${n.name} · ${n.pool} · Ready=${n.ready}${n.cpu !== undefined ? ` · CPU ${Math.round(n.cpu * 100)}%` : ''}`,
            onClick: () => history.push(`/cluster/${c.name}?node=${encodeURIComponent(n.name)}`),
          });
        }
        if (notReady && mode === 'health')
          labels.push({ id: `nr:${c.name}:${n.name}`, at: [bx + CUBE / 2, by + CUBE / 2, 0.35 + lv * CUBE], dy: -18, content: <Marker color={C.nodeNotReady} title={`${n.name}: Ready=${n.ready}`}>!</Marker> });
      });
      // The card above the platform, with its markers.
      const markers: React.ReactNode[] = [];
      if (c.nodes.some((n) => n.ready !== 'True') || !c.reporting) markers.push(<Marker key="n" color={C.nodeNotReady} title={!c.reporting ? 'not reporting' : 'a node is not ready'}>!</Marker>);
      if (c.lifecycle.behind) markers.push(<Marker key="l" color={C.lifecycle} title={`behind the fleet: ${c.kubernetes} → ${c.lifecycle.newest}`}>↑</Marker>);
      if (c.lifecycle.skew.length) markers.push(<Marker key="s" color={C.lifecycle} title={`version skew: ${c.lifecycle.skew.join(', ')}`}>≠</Marker>);
      if (violations) markers.push(<Marker key="p" color={C.policy} title={`${violations} policy violations`}>{violations}</Marker>);
      if (mode === 'changes' && c.changes) markers.push(<Marker key="c" color={C.change} title={`${c.changes} changes and warnings in the last 30 min`}>Δ{c.changes}</Marker>);
      const ready = c.nodes.filter((n) => n.ready === 'True').length;
      labels.push({
        id: `l:${c.name}`,
        at: [cx, cy, 0.35 + Math.max(1, ...c.nodes.map((n) => levels(n.cpu))) * CUBE],
        dy: -46,
        content: (
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <div
              onClick={() => history.push(`/cluster/${c.name}`)}
              style={{
                cursor: 'pointer',
                padding: '6px 12px',
                borderRadius: 8,
                textAlign: 'center',
                background: hubC ? '#141a26' : C.card,
                color: hubC ? '#fff' : C.text,
                border: hubC ? 'none' : `1px solid ${C.border}`,
                boxShadow: '0 1px 4px rgba(15,23,42,.12)',
                whiteSpace: 'nowrap',
              }}
            >
              <div style={{ fontSize: 13, fontWeight: 700 }}>{c.name}</div>
              <div style={{ fontSize: 11, fontFamily: MONO, opacity: 0.85 }}>
                {hubC ? `hub · ${c.kubernetes}` : `${c.region ?? (c.environment.toLowerCase() || 'kind')} · ${c.kubernetes.replace(/^v/, '')} · ${ready === c.nodes.length ? c.nodes.length : `${ready}/${c.nodes.length} ready`}`}
              </div>
            </div>
            {markers}
          </div>
        ),
      });
    }
    // Telemetry links: each member's collectors → the hub's gateway.
    const hub = fleet.clusters.find((c) => c.role === 'hub');
    if (hub) {
      const hp = pos.get(hub.name)!;
      for (const c of fleet.clusters.filter((x) => x !== hub)) {
        const p = pos.get(c.name)!;
        const r = c.telemetry.recordsPerSec;
        const width = 1.5 + 4 * Math.sqrt(r / maxRate);
        const emph = mode === 'telemetry';
        links.push({
          id: `t:${c.name}`,
          from: [p[0], p[1], 0.17],
          to: [hp[0], hp[1], 0.17],
          width: emph ? width * 1.4 : width,
          color: c.reporting ? C.link : C.hub,
          dashed: true,
          flow: c.reporting && r > 0 ? Math.max(1.2, 6 - Math.log10(1 + r) * 1.6) : undefined,
          title: `${c.name} → ${hub.name}: ${rate(r)} (logs ${rate(c.telemetry.logsPerSec)}, metrics ${rate(c.telemetry.metricsPerSec)})`,
        });
        if (emph)
          labels.push({
            id: `tl:${c.name}`,
            at: [(p[0] + hp[0]) / 2, (p[1] + hp[1]) / 2, 0.2],
            dy: -14,
            content: <span style={{ fontFamily: MONO, fontSize: 11.5, padding: '2px 7px', borderRadius: 6, background: C.card, border: `1px solid ${C.border}`, color: C.link, whiteSpace: 'nowrap' }}>{rate(r)}</span>,
          });
      }
    }
    return { boxes, labels, links, pos };
  }, [fleet, mode, hover]);

  const f = fleet;
  const hub = f?.clusters.find((c) => c.role === 'hub');
  const available = f ? f.clusters.filter((c) => c.reporting && (c.role === 'hub' || c.ocm?.available === 'True')).length : 0;
  const nodes = f ? f.clusters.flatMap((c) => c.nodes) : [];
  const violations = f ? f.clusters.reduce((t, c) => t + c.policy.gatekeeper + c.policy.kyverno, 0) : 0;

  return (
    <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) 320px', gap: 20, alignItems: 'start' }}>
      <div>
        <ErrorLine error={error} />
        <Card
          pad={false}
          title={
            <div>
              <div style={{ fontSize: 19, fontWeight: 600 }}>Fleet view{hub ? ` · hub ${hub.name}` : ''}</div>
              <div style={{ fontSize: 13, color: C.subdued, marginTop: 2 }}>Drag to orbit · Shift-drag to pan · Scroll to zoom · Arrow keys and + / − when the map is focused</div>
            </div>
          }
          right={
            <div style={{ display: 'flex', gap: 6 }}>
              {MODES.map((m) => (
                <button
                  key={m.id}
                  onClick={() => setMode(m.id)}
                  data-test-subj={`atlasMode-${m.id}`}
                  style={{
                    padding: '7px 12px',
                    borderRadius: 8,
                    fontSize: 13,
                    fontWeight: 600,
                    cursor: 'pointer',
                    border: `1px solid ${mode === m.id ? '#2d5bd0' : '#b9c7ee'}`,
                    background: mode === m.id ? '#2d5bd0' : '#eef2fc',
                    color: mode === m.id ? '#fff' : '#1d3f99',
                  }}
                >
                  {m.label}
                </button>
              ))}
            </div>
          }
        >
          <div style={{ marginTop: 14, borderTop: `1px solid ${C.border}` }}>
            {!scene ? (
              <Loading />
            ) : (
              <IsoMap boxes={scene.boxes} links={scene.links} labels={scene.labels} groupCenter={(g) => scene.pos.get(g) ?? [0, 0, 0]} height={560} />
            )}
          </div>
          <Legend mode={mode} />
        </Card>
      </div>
      <div>
        <Card title="Fleet health">
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 16 }}>
            <Stat value={f ? `${available}/${f.clusters.length}` : '…'} label="clusters available" tone={f && available < f.clusters.length ? 'critical' : undefined} />
            <Stat value={f ? `${nodes.filter((n) => n.ready === 'True').length}/${nodes.length}` : '…'} label="nodes ready" tone={nodes.some((n) => n.ready !== 'True') ? 'warning' : undefined} />
            <Stat value={f ? f.clusters.filter((c) => c.lifecycle.behind).length : '…'} label="clusters behind the fleet" />
            <Stat value={f ? violations : '…'} label="policy violations" tone={violations ? 'critical' : undefined} />
          </div>
        </Card>
        <Card title="Needs attention">
          {!f ? (
            <Loading />
          ) : f.attention.length === 0 ? (
            <div style={{ color: C.ok, fontSize: 14 }}>✓ Nothing needs attention</div>
          ) : (
            f.attention.slice(0, 6).map((a, i) => (
              <div key={i} style={{ display: 'flex', gap: 10, padding: '10px 0', borderTop: i ? `1px solid ${C.border}` : undefined }}>
                <span style={{ marginTop: 5 }}>
                  {a.kind === 'policy' ? <span style={{ display: 'inline-block', width: 10, height: 10, background: C.policy, borderRadius: 2 }} /> : <Dot color={a.kind === 'node' || a.kind === 'telemetry' || a.kind === 'ocm' ? (a.tone === 'critical' ? C.nodeNotReady : TONE[a.tone]) : C.lifecycle} />}
                </span>
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontSize: 14, fontWeight: 600 }}>
                    {a.cluster} · {a.title}
                  </div>
                  <div style={{ fontSize: 13, color: C.subdued, wordBreak: 'break-word' }}>
                    {a.detail}
                    {a.since ? ` · since ${new Date(a.since).toISOString().slice(11, 16)} (${ago(a.since)})` : ''}
                  </div>
                  {i === 0 && (
                    <a style={{ fontSize: 13, cursor: 'pointer', textDecoration: 'underline', color: '#1d3f99' }} onClick={() => history.push(`/cluster/${a.cluster}${a.node ? `?node=${encodeURIComponent(a.node)}` : ''}`)}>
                      Open cluster
                    </a>
                  )}
                </div>
              </div>
            ))
          )}
          {f && f.attention.length > 6 && <div style={{ fontSize: 12.5, color: C.subdued, paddingTop: 6 }}>+ {f.attention.length - 6} more on the clusters' pages</div>}
        </Card>
        <Card title="Telemetry pipeline">
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 10 }}>
            <Stat value={f ? rate(f.pipeline.recordsPerSec).replace('/s', '') : '…'} label="records/s in" />
            <Stat value={f ? Math.round(f.pipeline.dropped) : '…'} label="dropped (5 min)" tone={f && f.pipeline.dropped > 0 ? 'critical' : undefined} />
            <Stat value={f ? Math.round(f.pipeline.queue) : '…'} label={`gateway queue${f?.pipeline.queueCapacity ? ` / ${f.pipeline.queueCapacity}` : ''}`} tone={f && f.pipeline.queueCapacity && f.pipeline.queue > f.pipeline.queueCapacity * 0.5 ? 'warning' : undefined} />
          </div>
          <div style={{ fontSize: 13, color: C.subdued, marginTop: 12 }}>Members' collectors → hub gateway → OpenSearch. Link width on the map follows each cluster's rate (from the collectors' own exporter counters).</div>
        </Card>
      </div>
    </div>
  );
}

function Legend({ mode }: { mode: Mode }) {
  const item = (swatch: React.ReactNode, text: string) => (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8, marginRight: 22, fontSize: 13.5 }}>
      {swatch}
      {text}
    </span>
  );
  const sq = (c: string) => <span style={{ width: 14, height: 14, borderRadius: 3, background: c, display: 'inline-block' }} />;
  const circ = (c: string) => <span style={{ width: 14, height: 14, borderRadius: '50%', background: c, display: 'inline-block' }} />;
  return (
    <div style={{ padding: '14px 20px', borderTop: `1px solid ${C.border}`, lineHeight: '26px' }}>
      {item(sq(mode === 'lifecycle' ? C.node : C.node), 'Node ready · height = CPU')}
      {item(sq(C.nodeNotReady), 'Node not ready')}
      {item(sq(C.hub), 'Hub control plane')}
      {mode === 'lifecycle' ? item(sq(C.lifecycle), 'Older Kubernetes than the newest in the fleet') : item(circ(C.lifecycle), 'Behind the fleet (↑) or version skew (≠)')}
      {item(circ(C.policy), 'Policy violations')}
      {mode === 'changes' && item(circ(C.change), 'Changes and warnings, last 30 min')}
      <br />
      {item(<span style={{ width: 22, borderTop: `3px dashed ${C.link}`, display: 'inline-block' }} />, 'Telemetry to hub · width = rate')}
    </div>
  );
}
