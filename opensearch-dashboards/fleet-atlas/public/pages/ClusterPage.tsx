// One cluster: its node pools as regions on one platform, a column per node (one block per 30% CPU),
// the selected node, lifecycle, policy, and what happened in the last 30 minutes.
import React, { useEffect, useMemo } from 'react';
import { useHistory, useLocation, useParams } from 'react-router-dom';
import type { AtlasCluster, AtlasNode, Attention, Change } from '../../common';
import { consoleUrl, setTitle, useLive } from '../lib/api';
import { Box, Vec3 } from '../lib/iso';
import { C, MONO, ago, hhmmss, rate } from '../lib/theme';
import { IsoMap, Label } from '../components/IsoMap';
import { Card, Chip, Dot, Empty, ErrorLine, Loading, Mono } from '../components/ui';
import type { PolicyRow } from './PoliciesPage';

interface ClusterResponse {
  found: boolean;
  cluster: AtlasCluster;
  fleetNewest: string;
  hub: string;
  pods: Record<string, { total: number; running: number; pending: number; failed: number }>;
  pendingPods: number;
  policies: PolicyRow[];
  changes: Change[];
  attention: Attention[];
}

const COL = 1.35;
const BLOCK = 0.9;
const STEP = 0.62;
const PLATFORM_H = 0.45;

function scene(c: AtlasCluster, selected: string | undefined, select: (n: string) => void) {
  const boxes: Box[] = [];
  const labels: Label[] = [];
  // Pools side by side along x, each a grid of columns.
  const pools = c.pools.map((p) => {
    const nodes = c.nodes.filter((n) => n.pool === p.name);
    const cols = Math.max(1, Math.ceil(Math.sqrt(nodes.length)));
    const rows = Math.ceil(nodes.length / cols);
    return { ...p, list: nodes, cols, rows, w: cols * COL + 0.5, d: rows * COL + 0.5 };
  });
  const depth = Math.max(3, ...pools.map((p) => p.d));
  const width = pools.reduce((t, p) => t + p.w, 0) + 0.8 * (pools.length + 1);
  const W = Math.max(width, 6);
  const D = depth + 1.6;
  boxes.push({ id: 'platform', group: 'c', layer: 0, at: [-W / 2, -D / 2, 0], size: [W, D, PLATFORM_H], color: C.platform });
  let x = -W / 2 + 0.8;
  for (const p of pools) {
    const y = -D / 2 + 0.8 + (depth - p.d) / 2;
    const allReady = p.ready === p.nodes;
    boxes.push({ id: `pool:${p.name}`, group: 'c', layer: 1, at: [x, y, PLATFORM_H], size: [p.w, p.d, 0.02], color: allReady ? '#e9edf5' : '#fbecd0' });
    p.list.forEach((n, i) => {
      const bx = x + 0.25 + (i % p.cols) * COL + (COL - BLOCK) / 2;
      const by = y + 0.25 + Math.floor(i / p.cols) * COL + (COL - BLOCK) / 2;
      const notReady = n.ready !== 'True';
      const color = notReady ? C.nodeNotReady : c.role === 'hub' && n.controlPlane ? C.hub : C.node;
      const lv = n.cpu === undefined ? 1 : Math.max(1, Math.ceil(n.cpu / 0.3));
      const sel = n.name === selected;
      if (sel) boxes.push({ id: `sel:${n.name}`, group: 'c', layer: 1, at: [bx - 0.18, by - 0.18, PLATFORM_H + 0.02], size: [BLOCK + 0.36, BLOCK + 0.36, 0.01], color: notReady ? '#fde7bd' : '#dfe6fa', outline: notReady ? '#b8770b' : C.link, dashed: true });
      for (let k = 0; k < lv; k++)
        boxes.push({
          id: `n:${n.name}:${k}`,
          group: 'c',
          layer: 2,
          at: [bx, by, PLATFORM_H + 0.03 + k * STEP],
          size: [BLOCK, BLOCK, STEP - 0.04],
          color,
          title: `${n.name} · Ready=${n.ready}${n.cpu !== undefined ? ` · CPU ${Math.round(n.cpu * 100)}%` : ''}`,
          onClick: () => select(n.name),
        });
      if (notReady) labels.push({ id: `nr:${n.name}`, at: [bx + BLOCK / 2, by + BLOCK / 2, PLATFORM_H + lv * STEP], dy: -22, content: <span style={{ display: 'inline-flex', width: 24, height: 24, borderRadius: 12, background: '#b8770b', color: '#fff', fontWeight: 700, alignItems: 'center', justifyContent: 'center', boxShadow: '0 1px 3px rgba(0,0,0,.3)' }}>!</span> });
    });
    const ok = p.ready === p.nodes;
    labels.push({
      id: `pl:${p.name}`,
      at: [x + p.w, y + p.d, PLATFORM_H],
      dx: 40,
      dy: 26,
      align: 'left',
      leader: true,
      content: (
        <div style={{ whiteSpace: 'nowrap' }}>
          <div style={{ fontSize: 14, fontWeight: 700 }}>{p.name}</div>
          <div style={{ fontFamily: MONO, fontSize: 11.5, color: ok ? C.subdued : '#a8650b' }}>
            {p.nodes} node{p.nodes === 1 ? '' : 's'}
            {p.instanceType ? ` · ${p.instanceType}` : ''} · {p.ready}/{p.nodes} ready
          </div>
        </div>
      ),
    });
    x += p.w + 0.8;
  }
  return { boxes, labels };
}

function NodePanel({ cluster, n, pods }: { cluster: string; n?: AtlasNode; pods?: { total: number; running: number; pending: number; failed: number } }) {
  if (!n) return <Card title="Selected node"><Empty>Click a node on the map.</Empty></Card>;
  const bad = n.ready !== 'True';
  const conds = n.badConditions.length ? n.badConditions : ['Ready=True'];
  return (
    <Card highlight={bad ? '#e8c27a' : undefined} style={bad ? { background: '#fffcf5' } : undefined}>
      <div style={{ fontSize: 12, letterSpacing: 0.6, color: '#a8650b', fontFamily: MONO, marginBottom: 6 }}>SELECTED NODE</div>
      <div style={{ fontSize: 17, fontWeight: 700, wordBreak: 'break-all' }}>{n.name}</div>
      <div style={{ fontSize: 13, color: C.subdued }}>
        {n.pool} pool{n.instanceType ? ` · ${n.instanceType}` : ''}
        {n.zone ? ` · zone ${n.zone}` : ''}
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 14, marginTop: 14 }}>
        <div>
          <div style={{ fontSize: 12.5, color: C.subdued }}>Status</div>
          <div style={{ fontWeight: 700, color: bad ? '#a8650b' : C.ok }}>{n.ready === 'True' ? 'Ready' : n.ready === 'False' ? 'NotReady' : 'Unknown'}</div>
        </div>
        <div>
          <div style={{ fontSize: 12.5, color: C.subdued }}>Since</div>
          <Mono style={{ fontSize: 14 }}>{n.readySince ? `${hhmmss(n.readySince)} · ${ago(n.readySince)}` : '—'}</Mono>
        </div>
        <div>
          <div style={{ fontSize: 12.5, color: C.subdued }}>CPU · memory</div>
          <div>
            {n.cpu !== undefined ? `${Math.round(n.cpu * 100)}%` : '—'} · {n.memory !== undefined ? `${Math.round(n.memory * 100)}%` : '—'}
          </div>
        </div>
        <div>
          <div style={{ fontSize: 12.5, color: C.subdued }}>Pods on node</div>
          <div>{pods ? `${pods.running} running of ${pods.total}${pods.pending ? ` · ${pods.pending} pending` : ''}` : '0'}</div>
        </div>
        <div>
          <div style={{ fontSize: 12.5, color: C.subdued }}>Kubelet</div>
          <Mono>{n.kubelet || '—'}</Mono>
        </div>
        <div>
          <div style={{ fontSize: 12.5, color: C.subdued }}>Scheduling</div>
          <div>{n.cordoned ? 'cordoned' : 'schedulable'}</div>
        </div>
      </div>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 14 }}>
        {conds.map((c) => (
          <span key={c} style={{ fontFamily: MONO, fontSize: 12, padding: '3px 8px', borderRadius: 6, background: bad || n.badConditions.length ? '#fdf1d8' : '#e2f3e7', color: bad || n.badConditions.length ? '#8a5300' : C.ok }}>
            {c}
          </span>
        ))}
      </div>
      <div style={{ fontSize: 13, color: C.subdued, marginTop: 12 }}>
        From the node object (k8sobjects, every minute) and kubeletstats (every 30 s).{' '}
        <a href={consoleUrl('/r/nodes', { open: `${cluster}/nodes//${n.name}` })} style={{ color: '#1d3f99' }}>
          Open in Fleet Console ↗
        </a>
      </div>
    </Card>
  );
}

export function ClusterPage() {
  const { name } = useParams<{ name: string }>();
  const location = useLocation();
  const history = useHistory();
  const nodeParam = new URLSearchParams(location.search).get('node') ?? undefined;
  const { data, error } = useLive<ClusterResponse>('cluster', { name }, 30);
  useEffect(() => setTitle(name), [name]);
  const c = data?.found ? data.cluster : undefined;
  const selected = nodeParam ?? c?.nodes.find((n) => n.ready !== 'True')?.name ?? c?.nodes[0]?.name;
  const select = (n: string) => history.replace({ pathname: location.pathname, search: `?node=${encodeURIComponent(n)}` });
  const sc = useMemo(() => (c ? scene(c, selected, select) : undefined), [c, selected]);

  if (error) return <ErrorLine error={error} />;
  if (!data) return <Loading />;
  if (!data.found || !c) return <Empty>No cluster named {name} reports to OpenSearch.</Empty>;

  const ready = c.nodes.filter((n) => n.ready === 'True').length;
  const node = c.nodes.find((n) => n.name === selected);
  const gk = data.policies.filter((p) => p.engine === 'gatekeeper');
  const ky = data.policies.filter((p) => p.engine === 'kyverno');
  const lastAudit = gk.map((p) => p.lastAudit).filter(Boolean).sort().pop();
  const fresh = data.changes.slice(0, 8);

  return (
    <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) 330px', gap: 20, alignItems: 'start' }}>
      <div>
        <Card
          pad={false}
          title={
            <div>
              <div style={{ fontSize: 22, fontWeight: 600 }}>{c.name}</div>
              <div style={{ fontSize: 13.5, color: C.subdued, marginTop: 2 }}>
                {[c.region, c.environment].filter(Boolean).join(' · ')} · Kubernetes {c.kubernetes.replace(/^v/, '')} · {c.pools.length} node pool{c.pools.length === 1 ? '' : 's'} · {c.nodes.length} node{c.nodes.length === 1 ? '' : 's'} · {c.role === 'hub' ? 'the OCM hub' : `managed by ${data.hub}`}
              </div>
            </div>
          }
          right={
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', justifyContent: 'flex-end' }}>
              <Chip tone={ready < c.nodes.length ? 'warning' : 'healthy'}>
                {ready}/{c.nodes.length} nodes ready
              </Chip>
              {c.lifecycle.behind ? <Chip tone="neutral">Behind fleet → {c.lifecycle.newest}</Chip> : <Chip tone="neutral">Newest in the fleet</Chip>}
              {c.role === 'member' && c.ocm && <Chip tone={c.ocm.available === 'True' ? 'healthy' : 'critical'}>OCM {c.ocm.available === 'True' ? 'Available' : `Available=${c.ocm.available}`}</Chip>}
              <Chip tone={c.reporting ? 'healthy' : 'critical'}>Telemetry {c.reporting ? rate(c.telemetry.recordsPerSec) : 'stopped'}</Chip>
            </div>
          }
        >
          <div style={{ marginTop: 14, borderTop: `1px solid ${C.border}` }}>
            {sc && <IsoMap key={c.name} boxes={sc.boxes} labels={sc.labels} groupCenter={() => [0, 0, 0] as Vec3} height={480} />}
          </div>
          <div style={{ padding: '14px 20px', borderTop: `1px solid ${C.border}`, fontSize: 13.5, display: 'flex', gap: 24, flexWrap: 'wrap' }}>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
              <span style={{ width: 14, height: 14, borderRadius: 3, background: C.node }} />
              Ready · one block per 30% CPU
            </span>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
              <span style={{ width: 14, height: 14, borderRadius: 3, background: C.nodeNotReady }} />
              Not ready (Ready=False or Unknown)
            </span>
            {c.role === 'hub' && (
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                <span style={{ width: 14, height: 14, borderRadius: 3, background: C.hub }} />
                Hub control plane
              </span>
            )}
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
              <span style={{ width: 14, height: 14, borderRadius: 3, border: '2px dashed #b8770b' }} />
              Selected
            </span>
          </div>
        </Card>
        <Card title="What happened · last 30 minutes" right={<a style={{ fontSize: 13, cursor: 'pointer', color: '#1d3f99' }} onClick={() => history.push(`/changes?cluster=${c.name}`)}>All changes →</a>}>
          {fresh.length === 0 ? (
            <Empty>Nothing changed and no warnings in the last 30 minutes.</Empty>
          ) : (
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, minmax(0, 1fr))', gap: 12 }}>
              {fresh
                .slice()
                .reverse()
                .map((e, i) => {
                  const bg = e.tone === 'critical' ? '#fbe4e1' : e.tone === 'warning' ? '#fdf1d8' : e.tone === 'healthy' ? '#e2f3e7' : '#f1f3f8';
                  return (
                    <div key={i} style={{ background: bg, borderRadius: 10, padding: '12px 14px', minWidth: 0 }} title={e.fields?.map((f) => `${f.path}: ${f.before ?? '∅'} → ${f.after ?? '∅'}`).join('\n')}>
                      <Mono style={{ fontSize: 12.5, color: C.subdued }}>{hhmmss(e.time)}</Mono>
                      <div style={{ fontWeight: 700, fontSize: 14, margin: '3px 0', wordBreak: 'break-word' }}>{e.title}</div>
                      <div style={{ fontSize: 12.5, color: C.subdued, overflow: 'hidden', display: '-webkit-box', WebkitLineClamp: 3, WebkitBoxOrient: 'vertical' as any, wordBreak: 'break-word' }}>{e.detail}</div>
                    </div>
                  );
                })}
            </div>
          )}
        </Card>
      </div>
      <div>
        <NodePanel cluster={c.name} n={node} pods={node ? data.pods[node.name] : undefined} />
        <Card title="Lifecycle">
          <div style={{ display: 'flex', gap: 10, marginBottom: 10 }}>
            <span style={{ marginTop: 5 }}>
              <Dot color={C.lifecycle} />
            </span>
            <div>
              <div style={{ fontWeight: 600 }}>{c.lifecycle.behind ? 'Behind the fleet' : 'Newest version in the fleet'}</div>
              <div style={{ fontSize: 13, color: C.subdued }}>
                {c.kubernetes}
                {c.lifecycle.behind ? ` → ${c.lifecycle.newest} runs elsewhere in the fleet` : ''}
              </div>
            </div>
          </div>
          {c.lifecycle.skew.length > 0 && (
            <div style={{ display: 'flex', gap: 10, marginBottom: 10 }}>
              <span style={{ marginTop: 5 }}>
                <Dot color={C.lifecycle} />
              </span>
              <div>
                <div style={{ fontWeight: 600 }}>Version skew</div>
                <div style={{ fontSize: 13, color: C.subdued }}>nodes run {c.lifecycle.skew.join(', ')}</div>
              </div>
            </div>
          )}
          <div style={{ fontSize: 12.5, color: C.subdued }}>Provider upgrades and retirement dates aren't collected (no AKS updates receiver on this fleet); versions come from the nodes.</div>
        </Card>
        <Card title={`Policy · ${gk.length ? 'Gatekeeper audit' : ky.length ? 'Kyverno reports' : 'none'}`}>
          {data.policies.filter((p) => p.violations).length === 0 ? (
            <div style={{ color: C.ok, fontSize: 14 }}>✓ No violations</div>
          ) : (
            data.policies
              .filter((p) => p.violations)
              .slice(0, 8)
              .map((p) => (
                <div key={`${p.engine}/${p.policy}`} style={{ display: 'flex', justifyContent: 'space-between', gap: 10, fontSize: 13.5, padding: '5px 0' }} title={p.samples.slice(0, 5).map((s) => `${s.kind} ${s.namespace ? `${s.namespace}/` : ''}${s.name}: ${s.message}`).join('\n')}>
                  <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{p.policy}</span>
                  <span style={{ color: C.policy, fontFamily: MONO }}>{p.violations}</span>
                </div>
              ))
          )}
          <div style={{ fontSize: 12.5, color: C.subdued, marginTop: 8 }}>
            {gk.length ? `Last audit ${lastAudit ? hhmmss(lastAudit).slice(0, 5) : '—'} · ${gk.every((p) => p.enforcement === 'dryrun') ? 'all in dryrun (report only)' : 'some enforced'}` : ky.length ? 'Kyverno background scans (audit)' : ''}
          </div>
          <a style={{ fontSize: 13, cursor: 'pointer', color: '#1d3f99' }} onClick={() => history.push(`/policies?cluster=${c.name}`)}>
            All policies →
          </a>
        </Card>
      </div>
    </div>
  );
}
