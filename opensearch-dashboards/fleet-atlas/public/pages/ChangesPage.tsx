// Changes: what changed on every cluster (diffs between the collector's pulls of an object, with
// before and after), objects created and deleted, and warning and node events.
import React, { useContext, useEffect, useState } from 'react';
import { useHistory, useLocation } from 'react-router-dom';
import type { Change } from '../../common';
import { setTitle, useLive } from '../lib/api';
import { C, MONO, hhmmss } from '../lib/theme';
import { FleetContext } from '../components/App';
import { Card, Empty, ErrorLine, Loading } from '../components/ui';

export function ChangesPage() {
  const location = useLocation();
  const history = useHistory();
  const { fleet } = useContext(FleetContext);
  const params = new URLSearchParams(location.search);
  const cluster = params.get('cluster') ?? '';
  const [minutes, setMinutes] = useState(params.get('minutes') ?? '60');
  const [type, setType] = useState<'all' | 'change' | 'event'>('all');
  const { data, error } = useLive<{ changes: Change[] }>('changes', { clusters: cluster, minutes }, 60);
  useEffect(() => setTitle('Changes'), []);
  const rows = (data?.changes ?? []).filter((c) => type === 'all' || c.type === type);
  const sel: React.CSSProperties = { height: 34, borderRadius: 8, border: `1px solid ${C.border}`, padding: '0 10px', background: C.card, color: C.text, fontSize: 13 };
  return (
    <Card
      title="Changes"
      right={
        <div style={{ display: 'flex', gap: 8 }}>
          <select style={sel} value={cluster} onChange={(e) => history.replace(`/changes${e.target.value ? `?cluster=${e.target.value}` : ''}`)}>
            <option value="">All clusters</option>
            {(fleet?.clusters ?? []).map((c) => (
              <option key={c.name}>{c.name}</option>
            ))}
          </select>
          <select style={sel} value={type} onChange={(e) => setType(e.target.value as any)}>
            <option value="all">Changes and events</option>
            <option value="change">Object changes</option>
            <option value="event">Events (warnings, nodes)</option>
          </select>
          <select style={sel} value={minutes} onChange={(e) => setMinutes(e.target.value)}>
            <option value="30">Last 30 minutes</option>
            <option value="60">Last hour</option>
            <option value="360">Last 6 hours</option>
            <option value="1440">Last 24 hours</option>
          </select>
        </div>
      }
    >
      <ErrorLine error={error} />
      <div style={{ fontSize: 13, color: C.subdued, marginBottom: 12 }}>
        Workloads, nodes, services, namespaces, Helm releases and OCM objects, compared pull to pull (every 1–2 minutes); status is left out except Ready / Available conditions.
      </div>
      {!data ? (
        <Loading />
      ) : rows.length === 0 ? (
        <Empty>Nothing changed in this window.</Empty>
      ) : (
        rows.slice(0, 400).map((c, i) => {
          const bar = c.tone === 'critical' ? C.policy : c.tone === 'warning' ? C.nodeNotReady : c.tone === 'healthy' ? C.ok : c.type === 'event' ? C.hub : C.link;
          return (
            <div key={i} style={{ display: 'flex', gap: 14, padding: '10px 0', borderTop: i ? `1px solid ${C.border}` : undefined }}>
              <div style={{ width: 70, flexShrink: 0, fontFamily: MONO, fontSize: 12.5, color: C.subdued }}>{hhmmss(c.time)}</div>
              <div style={{ width: 4, borderRadius: 2, background: bar, flexShrink: 0 }} />
              <div style={{ minWidth: 0, flex: 1 }}>
                <div style={{ fontSize: 14 }}>
                  <b>{c.title}</b>
                  <span style={{ color: C.subdued }}> · </span>
                  <a style={{ cursor: 'pointer', color: '#1d3f99' }} onClick={() => history.push(`/cluster/${c.cluster}`)}>
                    {c.cluster}
                  </a>
                  <span style={{ fontSize: 12, color: C.subdued, marginLeft: 8 }}>{c.type === 'event' ? 'event' : 'change'}</span>
                </div>
                <div style={{ fontSize: 13, color: C.subdued, wordBreak: 'break-word' }}>{c.detail}</div>
                {c.fields && c.fields.length > 0 && (
                  <table style={{ borderCollapse: 'collapse', fontFamily: MONO, fontSize: 12, marginTop: 4 }}>
                    <tbody>
                      {c.fields.slice(0, 8).map((f) => (
                        <tr key={f.path}>
                          <td style={{ padding: '1px 12px 1px 0', color: C.subdued, wordBreak: 'break-all' }}>{f.path}</td>
                          <td style={{ padding: '1px 8px', color: C.policy, textDecoration: f.before !== undefined ? 'line-through' : undefined, wordBreak: 'break-all' }}>{f.before ?? '∅'}</td>
                          <td style={{ padding: '1px 0', color: C.ok, wordBreak: 'break-all' }}>{f.after ?? '∅'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>
            </div>
          );
        })
      )}
    </Card>
  );
}
