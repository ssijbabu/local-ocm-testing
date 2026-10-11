// Fleet home: what the fleet reports, its state, and where to go next.
import React, { useEffect, useRef, useState } from 'react';
import { EuiButtonEmpty, EuiFlexGroup, EuiFlexItem } from '@elastic/eui';
import type { Tone } from '../../common';
import { refKey } from '../../common';
import { caasUrl, setBreadcrumbs, useApi } from '../lib/api';
import { ClusterRec, useCatalog } from '../lib/catalog';
import { MONO, TONE_COLOR, age, bytes, clusterColor, cores, theme } from '../lib/format';
import { useFleet, useScopeQuery } from '../lib/state';
import { Card, ClusterTag, Empty, ErrorBox, KpiRow, Loading, MiniTable, PageTitle, ToneText } from '../components/ui';
import type { AttentionResponse } from './AttentionPage';
import { problemText } from './AttentionPage';

function clusterTone(c: ClusterRec): Tone {
  if (!c.reporting || c.nodesReady < c.nodes || c.ocm?.available === 'False') return 'critical';
  if (c.podsProblem > 0 || c.warningsLastHour > 20) return 'warning';
  return 'healthy';
}

// Pointy-top hexagons in a honeycomb: each row is shifted by half a hex and tucked a quarter up into
// the row above, so neighbours share their edges.
const HEX_W = 104;
const HEX_H = 120; // 2 / √3 × width: a regular hexagon
const HEX_GAP = 4;

function Hex({ c, x, y, onClick }: { c: ClusterRec; x: number; y: number; onClick: () => void }) {
  const tone = clusterTone(c);
  const w = HEX_W;
  const h = HEX_H;
  const pts = [
    [w / 2, 0],
    [w, h / 4],
    [w, (3 * h) / 4],
    [w / 2, h],
    [0, (3 * h) / 4],
    [0, h / 4],
  ]
    .map((p) => p.join(','))
    .join(' ');
  return (
    <g transform={`translate(${x},${y})`} style={{ cursor: 'pointer' }} onClick={onClick} data-test-subj="clusterHex">
      <title>{`${c.name}: ${c.reporting ? 'reporting' : `no data for ${age(c.lastSeen)}`} · nodes ${c.nodesReady}/${c.nodes} · ${c.podsProblem} pods with problems`}</title>
      <polygon points={pts} fill={`${TONE_COLOR[tone]}22`} stroke={TONE_COLOR[tone]} strokeWidth={2} strokeLinejoin="round" />
      <rect x={w / 2 - 14} y={h / 2 - 26} width={28} height={3} rx={1.5} fill={clusterColor(c.name)} />
      <text x={w / 2} y={h / 2 + 2} textAnchor="middle" fontSize={11} fontFamily={MONO} fill={theme.euiTextColor}>
        {c.name.length > 13 ? `${c.name.slice(0, 12)}…` : c.name}
      </text>
      <text x={w / 2} y={h / 2 + 18} textAnchor="middle" fontSize={10} fill={theme.euiTextSubduedColor}>
        {c.group} · {c.podsProblem ? `${c.podsProblem} ⚠` : '✓'}
      </text>
    </g>
  );
}

function Honeycomb({ clusters, onOpen }: { clusters: ClusterRec[]; onOpen: (c: ClusterRec) => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(600);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setWidth(el.clientWidth));
    ro.observe(el);
    setWidth(el.clientWidth);
    return () => ro.disconnect();
  }, []);
  const dx = HEX_W + HEX_GAP;
  const dy = (HEX_H * 3) / 4 + (HEX_GAP * Math.sqrt(3)) / 2;
  // Room for the half-hex shift of odd rows (only needed once there is a second row).
  const fit = Math.max(1, Math.floor((width - dx / 2 + HEX_GAP) / dx));
  const cols = clusters.length <= Math.max(1, Math.floor((width + HEX_GAP) / dx)) ? clusters.length : fit;
  const rows = Math.ceil(clusters.length / Math.max(1, cols));
  const svgW = cols * dx - HEX_GAP + (rows > 1 ? dx / 2 : 0);
  const svgH = (rows - 1) * dy + HEX_H;
  return (
    <div ref={ref} style={{ width: '100%' }}>
      <svg width={Math.max(0, svgW) + 2} height={svgH + 2} style={{ overflow: 'visible', display: 'block' }}>
        <g transform="translate(1,1)">
          {clusters.map((c, i) => {
            const r = Math.floor(i / cols);
            const col = i % cols;
            return <Hex key={c.name} c={c} x={col * dx + (r % 2 ? dx / 2 : 0)} y={r * dy} onClick={() => onOpen(c)} />;
          })}
        </g>
      </svg>
    </div>
  );
}

export function HomePage() {
  const { clusters, hub, loading, error } = useCatalog();
  const fleet = useFleet();
  const scope = useScopeQuery();
  const att = useApi<AttentionResponse>('attention', scope, fleet.tick);
  useEffect(() => setBreadcrumbs('Home'), []);
  const inView = fleet.clusters.length ? clusters.filter((c) => fleet.clusters.includes(c.name)) : clusters;
  const sum = (f: (c: ClusterRec) => number) => inView.reduce((s, c) => s + f(c), 0);
  const reporting = inView.filter((c) => c.reporting).length;
  const nodes = sum((c) => c.nodes);
  const nodesReady = sum((c) => c.nodesReady);
  const pods = sum((c) => c.pods);
  const podsProblem = sum((c) => c.podsProblem);
  const problems = (att.data?.critical ?? 0) + (att.data?.warning ?? 0);

  const top = (att.data?.groups ?? []).flatMap((g) => g.rows.map((r) => ({ g, r }))).sort((a, b) => (a.r.tone === 'critical' ? 0 : 1) - (b.r.tone === 'critical' ? 0 : 1)).slice(0, 6);

  return (
    <>
      <PageTitle title="Fleet" subtitle={`${inView.length} clusters reporting to OpenSearch · hub ${hub}`} />
      <ErrorBox error={error} />
      {loading && !clusters.length ? (
        <Loading what="Loading the fleet" />
      ) : (
        <>
          <KpiRow
            items={[
              { label: 'Clusters', value: `${reporting}/${inView.length}`, hint: reporting < inView.length ? `${inView.length - reporting} not reporting` : 'all reporting', tone: reporting < inView.length ? 'critical' : undefined },
              { label: 'Nodes', value: `${nodesReady}/${nodes}`, hint: 'Ready', tone: nodesReady < nodes ? 'critical' : undefined, onClick: () => fleet.navigate('/r/nodes') },
              { label: 'Pods', value: pods.toLocaleString(), hint: podsProblem ? `${podsProblem} with problems` : 'none failing', tone: podsProblem ? 'warning' : undefined, onClick: () => fleet.navigate('/r/pods') },
              { label: 'Needs attention', value: att.data ? problems : '…', hint: att.data ? `${att.data.critical} critical · ${att.data.warning} warning` : '', tone: att.data?.critical ? 'critical' : problems ? 'warning' : undefined, onClick: () => fleet.navigate('/attention') },
              { label: 'Warning events (1h)', value: sum((c) => c.warningsLastHour).toLocaleString(), onClick: () => fleet.navigate('/events') },
            ]}
          />
          <EuiFlexGroup gutterSize="m" responsive={false} alignItems="flexStart">
            <EuiFlexItem grow={2}>
              <Card title="Clusters" hint="Colour: the worst problem · click to show only that cluster">
                {inView.length ? <Honeycomb clusters={inView} onOpen={(c) => fleet.setScope({ clusters: [c.name] })} /> : <Empty>No cluster has reported yet.</Empty>}
              </Card>
            </EuiFlexItem>
            <EuiFlexItem grow={3}>
              <Card title="Needs attention" right={<EuiButtonEmpty size="xs" onClick={() => fleet.navigate('/attention')}>See all →</EuiButtonEmpty>}>
                {att.loading ? (
                  <Loading />
                ) : top.length === 0 ? (
                  <div style={{ color: theme.euiColorSuccessText, fontSize: 13, padding: 8 }}>✓ Nothing failing</div>
                ) : (
                  <MiniTable
                    columns={['', 'Problem', 'Object', 'Where']}
                    rows={top.map(({ g, r }) => ({
                      key: r.key,
                      tone: r.tone,
                      cells: [g.kind, <ToneText key="p" tone={r.tone}>{problemText(g.resource, r)}</ToneText>, <span key="o" style={{ fontFamily: MONO, fontSize: 12 }}>{r.ref.namespace ? `${r.ref.namespace}/` : ''}{r.ref.name}</span>, <ClusterTag key="c" name={r.ref.cluster} />],
                    }))}
                    onRow={(k) => fleet.openObject(k)}
                  />
                )}
              </Card>
            </EuiFlexItem>
          </EuiFlexGroup>
          <Card title="Cluster table" pad={false}>
            <MiniTable
              columns={['Cluster', 'Group', 'Environment', 'Kubernetes', 'Reporting', 'Nodes', 'Pods', 'CPU', 'Memory', 'OCM', 'Warnings (1h)', '']}
              rows={inView.map((c) => {
                const tone = clusterTone(c);
                return {
                  key: c.name,
                  tone,
                  cells: [
                    <ClusterTag key="n" name={c.name} />,
                    c.group,
                    c.environment || '—',
                    c.kubernetes || '—',
                    <ToneText key="r" tone={c.reporting ? 'healthy' : 'critical'}>{c.reporting ? `✓ ${age(c.lastSeen)} ago` : `⚠ ${age(c.lastSeen)} ago`}</ToneText>,
                    <ToneText key="nd" tone={c.nodesReady < c.nodes ? 'critical' : undefined}>{c.nodesReady}/{c.nodes}</ToneText>,
                    <span key="p">{c.pods}{c.podsProblem ? <ToneText tone="warning"> · {c.podsProblem} ⚠</ToneText> : ''}</span>,
                    `${cores(c.cpuUsed)} / ${cores(c.cpuAllocatable)}`,
                    `${bytes(c.memUsed)} / ${bytes(c.memAllocatable)}`,
                    c.group === 'hub' ? 'hub' : c.ocm ? <ToneText key="o" tone={c.ocm.available === 'True' ? 'healthy' : 'critical'}>{c.ocm.available === 'True' ? 'Available' : `Available ${c.ocm.available}`}</ToneText> : '—',
                    c.warningsLastHour,
                    <span key="a" style={{ whiteSpace: 'nowrap' }}>
                      <a onClick={(e) => { e.stopPropagation(); fleet.setScope({ clusters: [c.name] }); }} style={{ cursor: 'pointer', marginRight: 10 }}>select</a>
                      <a href={caasUrl('clusters', { c_q: c.name })} onClick={(e) => e.stopPropagation()}>CaaS ↗</a>
                    </span>,
                  ],
                };
              })}
              onRow={(k) => fleet.openObject({ cluster: hub, resource: 'managedclusters', namespace: '', name: k })}
            />
          </Card>
          {fleet.pins.length > 0 && (
            <Card
              title="Pinned"
              right={
                <EuiFlexGroup gutterSize="s" responsive={false}>
                  <EuiFlexItem grow={false}>
                    <EuiButtonEmpty size="xs" disabled={fleet.pins.length < 2} onClick={() => fleet.navigate('/compare', { keys: fleet.pins.map(refKey).join(',') })}>
                      Compare pinned →
                    </EuiButtonEmpty>
                  </EuiFlexItem>
                  <EuiFlexItem grow={false}>
                    <EuiButtonEmpty size="xs" color="danger" onClick={fleet.clearPins}>
                      Unpin all
                    </EuiButtonEmpty>
                  </EuiFlexItem>
                </EuiFlexGroup>
              }
            >
              <MiniTable
                columns={['Kind', 'Object', 'Cluster', '']}
                rows={fleet.pins.map((p) => ({
                  key: refKey(p),
                  cells: [
                    p.resource,
                    <span key="o" style={{ fontFamily: MONO }}>{p.namespace ? `${p.namespace}/` : ''}{p.name}</span>,
                    <ClusterTag key="c" name={p.cluster} />,
                    <a key="u" onClick={(e) => { e.stopPropagation(); fleet.unpin(p); }} style={{ cursor: 'pointer' }}>unpin</a>,
                  ],
                }))}
                onRow={(k) => fleet.openObject(k)}
              />
            </Card>
          )}
        </>
      )}
    </>
  );
}
