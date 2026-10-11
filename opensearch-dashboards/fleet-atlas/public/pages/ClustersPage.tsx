// Every cluster in one table.
import React, { useContext, useEffect } from 'react';
import { useHistory } from 'react-router-dom';
import { setTitle } from '../lib/api';
import { C, MONO, ago, rate } from '../lib/theme';
import { FleetContext } from '../components/App';
import { Card, Chip, ErrorLine, Loading } from '../components/ui';

const th: React.CSSProperties = { textAlign: 'left', padding: '10px 14px', fontSize: 12, fontWeight: 600, color: C.subdued, borderBottom: `1px solid ${C.border}`, whiteSpace: 'nowrap' };
const td: React.CSSProperties = { padding: '11px 14px', borderBottom: `1px solid ${C.border}`, fontSize: 13.5, verticalAlign: 'top' };

export function ClustersPage() {
  const { fleet, error } = useContext(FleetContext);
  const history = useHistory();
  useEffect(() => setTitle('Clusters'), []);
  if (error) return <ErrorLine error={error} />;
  if (!fleet) return <Loading />;
  return (
    <Card title="Clusters" pad={false}>
      <div style={{ fontSize: 13, color: C.subdued, padding: '2px 20px 12px' }}>{fleet.clusters.length} clusters report to OpenSearch · click one to open its map</div>
      <table style={{ borderCollapse: 'collapse', width: '100%', fontSize: 13.5 }}>
        <thead>
          <tr>
            {['Cluster', 'Role', 'Environment', 'Kubernetes', 'Nodes', 'Node pools', 'OCM', 'Policy', 'Telemetry', 'Last data'].map((h) => (
              <th key={h} style={th}>
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {fleet.clusters.map((c) => {
            const ready = c.nodes.filter((n) => n.ready === 'True').length;
            const v = c.policy.gatekeeper + c.policy.kyverno;
            return (
              <tr key={c.name} onClick={() => history.push(`/cluster/${c.name}`)} style={{ cursor: 'pointer' }}>
                <td style={{ ...td, fontWeight: 700 }}>{c.name}</td>
                <td style={td}>{c.role}</td>
                <td style={td}>{c.environment || '—'}</td>
                <td style={{ ...td, fontFamily: MONO }}>
                  {c.kubernetes}
                  {c.lifecycle.behind && <div style={{ fontSize: 12, color: C.lifecycle }}>↑ {c.lifecycle.newest} in the fleet</div>}
                  {c.lifecycle.skew.length > 0 && <div style={{ fontSize: 12, color: C.lifecycle }}>≠ {c.lifecycle.skew.join(', ')}</div>}
                </td>
                <td style={td}>
                  <Chip tone={ready < c.nodes.length ? 'warning' : 'healthy'}>
                    {ready}/{c.nodes.length} ready
                  </Chip>
                </td>
                <td style={td}>{c.pools.map((p) => `${p.name} (${p.ready}/${p.nodes})`).join(', ')}</td>
                <td style={td}>{c.role === 'hub' ? 'hub' : c.ocm ? <Chip tone={c.ocm.available === 'True' ? 'healthy' : 'critical'}>{c.ocm.available === 'True' ? 'Available' : `Available=${c.ocm.available}`}</Chip> : 'not managed'}</td>
                <td style={{ ...td, color: v ? C.policy : C.ok }}>{v ? `${v} violations` : '✓'}</td>
                <td style={{ ...td, fontFamily: MONO }}>{rate(c.telemetry.recordsPerSec)}</td>
                <td style={{ ...td, color: c.reporting ? C.text : C.policy }}>{ago(c.lastSeen)} ago</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </Card>
  );
}
