// The visual key: every mark on the map, what it shows, and where its data comes from on this fleet.
import React, { useEffect } from 'react';
import { setTitle } from '../lib/api';
import { C, MONO } from '../lib/theme';

type Status = 'Built' | 'Derived' | 'Not collected';

const MARKS: Array<{ swatch: React.ReactNode; mark: string; shows: string; source: string; refresh: string; status: Status }> = [
  { swatch: <Plat />, mark: 'Platform', shows: 'one cluster: name, environment, Kubernetes version, whether it reports', source: 'k8sobjects nodes · any record with k8s.cluster.name', refresh: '1 min', status: 'Built' },
  { swatch: <Cubes />, mark: 'Block', shows: 'one node. Blue = Ready, amber = NotReady or Unknown, grey = hub control plane', source: 'k8sobjects · Node objects (conditions, labels)', refresh: '1 min', status: 'Built' },
  { swatch: <Cubes tall />, mark: 'Block height', shows: 'node CPU use, one level per 30% of allocatable', source: 'kubeletstats · k8s.node.cpu.usage (otel-agent DaemonSet)', refresh: '30 s', status: 'Built' },
  { swatch: <Badge c={C.lifecycle}>↑</Badge>, mark: 'Behind the fleet', shows: 'the cluster runs an older Kubernetes than the newest in the fleet; ≠ when its nodes differ', source: 'k8sobjects · nodeInfo.kubeletVersion, compared across clusters', refresh: '1 min', status: 'Derived' },
  { swatch: <Badge c={C.lifecycle}>R</Badge>, mark: 'Upgrades and retirements', shows: 'provider upgrade targets, version retirement dates', source: 'needs a cloud receiver (aks_updates / Advisor) — none on this fleet', refresh: '—', status: 'Not collected' },
  { swatch: <Badge c={C.policy}>8</Badge>, mark: 'Policy count', shows: 'Gatekeeper audit violations and Kyverno failing results, per policy and object in the panel', source: 'k8sobjects · constraint status.violations · PolicyReports', refresh: '1 min', status: 'Built' },
  { swatch: <svg width={56} height={14}><line x1={2} y1={11} x2={54} y2={3} stroke={C.link} strokeWidth={3} strokeDasharray="7 5" /><circle cx={30} cy={7} r={4} fill={C.link} /></svg>, mark: 'Link', shows: 'telemetry from a member to the hub; width = records per second', source: "collectors' internal metrics · otelcol_exporter_sent_*", refresh: '30 s', status: 'Built' },
  { swatch: <span style={{ display: 'inline-block', width: 54, height: 18, borderRadius: 9, background: '#e2f3e7' }} />, mark: 'Diagnostics chip', shows: 'cloud diagnostic settings and control-plane logs', source: 'needs a cloud receiver (aks_diagnostics) — none on this fleet', refresh: '—', status: 'Not collected' },
  { swatch: <span style={{ display: 'inline-flex', gap: 4 }}><span style={{ width: 24, height: 24, borderRadius: 5, background: '#f1f3f8', border: `1px solid ${C.border}` }} /><span style={{ width: 24, height: 24, borderRadius: 5, background: '#fdf1d8', border: '1px solid #f0d49a' }} /></span>, mark: 'Timeline cards', shows: 'object changes with before and after values, created / deleted, warning and node events', source: 'k8sobjects pull-to-pull diffs · k8s events (watch)', refresh: '1 min', status: 'Built' },
  { swatch: <svg width={44} height={26}><rect x={14} y={1} width={16} height={9} rx={2} fill="#141a26" /><line x1={22} y1={10} x2={6} y2={22} stroke={C.link} /><line x1={22} y1={10} x2={38} y2={22} stroke={C.link} /><circle cx={6} cy={22} r={3} fill={C.link} /><circle cx={38} cy={22} r={3} fill={C.link} /></svg>, mark: 'Hub and members', shows: 'which clusters the hub manages, joined and available', source: 'k8sobjects · ManagedCluster objects on the OCM hub', refresh: '1 min', status: 'Built' },
];

function Plat() {
  return (
    <svg width={60} height={30}>
      <polygon points="30,3 57,14 30,25 3,14" fill="#f7f8fb" stroke="#b9c0cc" />
      <polygon points="3,14 30,25 30,29 3,18" fill="#c4cad4" />
      <polygon points="57,14 30,25 30,29 57,18" fill="#aab1bd" />
    </svg>
  );
}
function Cubes({ tall }: { tall?: boolean }) {
  const cube = (x: number, y: number, c: string, h = 12) => (
    <g>
      <polygon points={`${x},${y} ${x + 10},${y - 5} ${x + 20},${y} ${x + 10},${y + 5}`} fill={c} />
      <polygon points={`${x},${y} ${x + 10},${y + 5} ${x + 10},${y + 5 + h} ${x},${y + h}`} fill={c} opacity={0.8} />
      <polygon points={`${x + 20},${y} ${x + 10},${y + 5} ${x + 10},${y + 5 + h} ${x + 20},${y + h}`} fill={c} opacity={0.62} />
    </g>
  );
  return <svg width={60} height={36}>{tall ? cube(20, 6, C.node, 24) : <>{cube(6, 14, C.node)}{cube(30, 14, C.nodeNotReady)}</>}</svg>;
}
function Badge({ c, children }: { c: string; children: React.ReactNode }) {
  return <span style={{ display: 'inline-flex', width: 30, height: 30, borderRadius: 15, background: c, color: '#fff', fontWeight: 700, alignItems: 'center', justifyContent: 'center' }}>{children}</span>;
}

const STATUS: Record<Status, { c: string; bg: string; note: string }> = {
  Built: { c: '#2f6b3d', bg: '#e2f3e7', note: 'the collectors already send it' },
  Derived: { c: '#5b3cc4', bg: '#ece6fb', note: 'computed from collected data' },
  'Not collected': { c: '#8a5300', bg: '#fdf1d8', note: 'needs a receiver this fleet does not run' },
};

export function KeyPage() {
  useEffect(() => setTitle('Key'), []);
  return (
    <div style={{ maxWidth: 1320, margin: '0 auto' }}>
      <div style={{ fontFamily: MONO, fontSize: 13, letterSpacing: 1, color: C.subdued, marginTop: 8 }}>FLEET ATLAS · VISUAL KEY</div>
      <div style={{ display: 'flex', alignItems: 'flex-end', gap: 24, flexWrap: 'wrap', margin: '6px 0 20px' }}>
        <div style={{ fontSize: 36, fontWeight: 700, lineHeight: 1.15, flex: 1, minWidth: 420 }}>Every mark on the map, and where its data comes from</div>
        <div style={{ display: 'flex', gap: 14, fontSize: 13, flexWrap: 'wrap' }}>
          {(Object.keys(STATUS) as Status[]).map((s) => (
            <span key={s} style={{ display: 'inline-flex', gap: 6, alignItems: 'center' }}>
              <span style={{ fontWeight: 600, padding: '2px 8px', borderRadius: 6, color: STATUS[s].c, background: STATUS[s].bg }}>{s}</span>
              {STATUS[s].note}
            </span>
          ))}
        </div>
      </div>
      <div style={{ background: C.card, border: `1px solid ${C.border}`, borderRadius: 14, overflow: 'hidden' }}>
        <table style={{ borderCollapse: 'collapse', width: '100%' }}>
          <thead>
            <tr style={{ background: C.page }}>
              {['Mark', 'What it shows', 'Source', 'Refresh', 'Status'].map((h) => (
                <th key={h} style={{ textAlign: 'left', padding: '12px 18px', fontSize: 13, fontWeight: 600, color: C.subdued }}>
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {MARKS.map((m) => (
              <tr key={m.mark} style={{ borderTop: `1px solid ${C.border}` }}>
                <td style={{ padding: '14px 18px', width: 90 }}>{m.swatch}</td>
                <td style={{ padding: '14px 18px', fontSize: 14 }}>
                  <b>{m.mark}</b> · {m.shows}
                </td>
                <td style={{ padding: '14px 18px', fontFamily: MONO, fontSize: 12.5 }}>{m.source}</td>
                <td style={{ padding: '14px 18px', fontSize: 14, whiteSpace: 'nowrap' }}>{m.refresh}</td>
                <td style={{ padding: '14px 18px' }}>
                  <span style={{ fontSize: 13, fontWeight: 600, padding: '3px 9px', borderRadius: 6, color: STATUS[m.status].c, background: STATUS[m.status].bg, whiteSpace: 'nowrap' }}>{m.status}</span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div style={{ fontSize: 13, color: C.subdued, marginTop: 14 }}>Refresh = how often the source reports with the collectors' current settings. The map reloads every 30 s, so a cluster's marks lag Kubernetes by up to one refresh.</div>
    </div>
  );
}
