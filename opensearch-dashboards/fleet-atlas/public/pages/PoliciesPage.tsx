// Policy violations on every cluster: Gatekeeper audit results (constraint status) and Kyverno reports.
import React, { useEffect, useState } from 'react';
import { useHistory, useLocation } from 'react-router-dom';
import { setTitle, useLive } from '../lib/api';
import { C, MONO, ago } from '../lib/theme';
import { Card, Empty, ErrorLine, Loading } from '../components/ui';

export interface PolicyRow {
  cluster: string;
  engine: 'gatekeeper' | 'kyverno';
  policy: string;
  kind: string;
  violations: number;
  enforcement: string;
  lastAudit?: string;
  samples: Array<{ kind: string; namespace?: string; name: string; message: string }>;
}

const ENGINE = {
  kyverno: { label: 'Kyverno', color: '#6d28d9', bg: 'rgba(124,58,237,.10)' },
  gatekeeper: { label: 'Gatekeeper', color: '#1d4ed8', bg: 'rgba(37,99,235,.10)' },
};

export function PoliciesPage() {
  const location = useLocation();
  const history = useHistory();
  const cluster = new URLSearchParams(location.search).get('cluster') ?? '';
  const { data, error } = useLive<{ policies: PolicyRow[] }>('policies', { clusters: cluster }, 60);
  const [showAll, setShowAll] = useState(false);
  const [open, setOpen] = useState<string>();
  useEffect(() => setTitle('Policies'), []);
  if (error) return <ErrorLine error={error} />;
  if (!data) return <Loading />;
  const rows = data.policies.filter((p) => showAll || p.violations > 0);
  const total = data.policies.reduce((t, p) => t + p.violations, 0);
  return (
    <Card
      title={`Policy violations${cluster ? ` · ${cluster}` : ''}`}
      right={
        <label style={{ fontSize: 13, display: 'flex', gap: 6, alignItems: 'center' }}>
          <input type="checkbox" checked={showAll} onChange={(e) => setShowAll(e.target.checked)} />
          Show policies without violations
        </label>
      }
      pad={false}
    >
      <div style={{ fontSize: 13, color: C.subdued, padding: '2px 20px 12px' }}>
        {total} violations across {new Set(data.policies.filter((p) => p.violations).map((p) => p.cluster)).size} clusters · Gatekeeper from each constraint's audit status, Kyverno from its policy reports
        {cluster && (
          <>
            {' · '}
            <a style={{ cursor: 'pointer', color: '#1d3f99' }} onClick={() => history.push('/policies')}>
              all clusters
            </a>
          </>
        )}
      </div>
      {rows.length === 0 ? (
        <Empty>✓ No violations</Empty>
      ) : (
        <table style={{ borderCollapse: 'collapse', width: '100%', fontSize: 13.5 }}>
          <thead>
            <tr>
              {['Cluster', 'Engine', 'Policy', 'Mode', 'Violations', 'Last audit'].map((h) => (
                <th key={h} style={{ textAlign: 'left', padding: '10px 14px', fontSize: 12, color: C.subdued, borderBottom: `1px solid ${C.border}` }}>
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((p) => {
              const key = `${p.cluster}/${p.engine}/${p.policy}`;
              const e = ENGINE[p.engine];
              return (
                <React.Fragment key={key}>
                  <tr onClick={() => setOpen(open === key ? undefined : key)} style={{ cursor: 'pointer' }}>
                    <td style={{ padding: '10px 14px', borderBottom: `1px solid ${C.border}`, fontWeight: 600 }}>{p.cluster}</td>
                    <td style={{ padding: '10px 14px', borderBottom: `1px solid ${C.border}` }}>
                      <span style={{ fontSize: 12, fontWeight: 600, padding: '2px 8px', borderRadius: 10, color: e.color, background: e.bg }}>{e.label}</span>
                    </td>
                    <td style={{ padding: '10px 14px', borderBottom: `1px solid ${C.border}`, fontFamily: MONO, fontSize: 13 }}>
                      {open === key ? '▾ ' : '▸ '}
                      {p.engine === 'gatekeeper' ? `${p.kind}/${p.policy}` : p.policy}
                    </td>
                    <td style={{ padding: '10px 14px', borderBottom: `1px solid ${C.border}` }}>{p.enforcement}</td>
                    <td style={{ padding: '10px 14px', borderBottom: `1px solid ${C.border}`, fontFamily: MONO, color: p.violations ? C.policy : C.ok }}>{p.violations}</td>
                    <td style={{ padding: '10px 14px', borderBottom: `1px solid ${C.border}`, color: C.subdued }}>{p.lastAudit ? `${ago(p.lastAudit)} ago` : '—'}</td>
                  </tr>
                  {open === key && (
                    <tr>
                      <td colSpan={6} style={{ padding: '6px 14px 14px 40px', background: C.page, borderBottom: `1px solid ${C.border}` }}>
                        {p.samples.length === 0 ? (
                          <span style={{ fontSize: 13, color: C.subdued }}>No objects listed.</span>
                        ) : (
                          p.samples.map((s, i) => (
                            <div key={i} style={{ fontSize: 13, padding: '3px 0' }}>
                              <span style={{ fontFamily: MONO }}>
                                {s.kind} {s.namespace ? `${s.namespace}/` : ''}
                                {s.name}
                              </span>
                              <span style={{ color: C.subdued }}> — {s.message}</span>
                            </div>
                          ))
                        )}
                        {p.violations > p.samples.length && <div style={{ fontSize: 12, color: C.subdued }}>+ {p.violations - p.samples.length} more (Gatekeeper lists up to its audit limit)</div>}
                      </td>
                    </tr>
                  )}
                </React.Fragment>
              );
            })}
          </tbody>
        </table>
      )}
    </Card>
  );
}
