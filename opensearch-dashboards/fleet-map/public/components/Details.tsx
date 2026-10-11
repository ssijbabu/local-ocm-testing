// The selected object: what it is, its state, and what it connects to (click one to go there).
import React from 'react';
import { EuiBadge, EuiButton, EuiButtonIcon, EuiHorizontalRule, EuiText } from '@elastic/eui';
import type { MapEdge, MapNode } from '../../common';
import { consoleUrl } from '../lib/api';
import { C, MONO, TONE, ago } from '../lib/theme';

function Rel({ dir, e, other, onGo }: { dir: 'out' | 'in'; e: MapEdge; other?: MapNode; onGo: (id: string) => void }) {
  if (!other) return null;
  return (
    <div
      onClick={() => onGo(other.id)}
      data-test-subj="mapRelation"
      style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '4px 6px', borderRadius: 6, cursor: 'pointer', fontSize: 12.5 }}
      onMouseEnter={(ev) => (ev.currentTarget.style.background = `${C.primary}14`)}
      onMouseLeave={(ev) => (ev.currentTarget.style.background = 'transparent')}
    >
      <span style={{ color: e.type === 'policy' ? C.policy : C.subdued, minWidth: 74 }} title={e.detail ? `NetworkPolicy: ${e.detail}` : undefined}>
        {e.type ? `${dir === 'out' ? '→' : '←'} ${e.label}` : dir === 'out' ? e.label : `${e.label} by`}
      </span>
      <span style={{ width: 7, height: 7, borderRadius: '50%', background: TONE[other.tone], flex: 'none' }} />
      <span style={{ color: C.subdued }}>{other.kind}</span>
      <span style={{ fontFamily: MONO, color: C.text, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{other.name}</span>
    </div>
  );
}

export function Details({ n, edges, byId, onGo, onClose }: { n: MapNode; edges: MapEdge[]; byId: Map<string, MapNode>; onGo: (id: string) => void; onClose: () => void }) {
  const out = edges.filter((e) => e.source === n.id);
  const inc = edges.filter((e) => e.target === n.id);
  const labels = Object.entries(n.labels);
  return (
    <div
      data-test-subj="mapDetails"
      onWheel={(e) => e.stopPropagation()}
      style={{
        position: 'absolute',
        top: 12,
        right: 12,
        bottom: 12,
        width: 380,
        maxWidth: 'calc(100% - 24px)',
        overflow: 'auto',
        background: C.card,
        border: `1px solid ${C.border}`,
        borderRadius: 10,
        boxShadow: '0 6px 24px rgba(0,0,0,0.12)',
        padding: 16,
        zIndex: 5,
      }}
    >
      <div style={{ display: 'flex', alignItems: 'flex-start', gap: 8 }}>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontSize: 12, color: C.subdued }}>{n.kind}</div>
          <div style={{ fontFamily: MONO, fontSize: 15, fontWeight: 600, color: C.text, wordBreak: 'break-all' }}>{n.name}</div>
        </div>
        <EuiButtonIcon iconType="cross" aria-label="Close" onClick={onClose} data-test-subj="mapDetailsClose" />
      </div>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 8, flexWrap: 'wrap' }}>
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 13, color: n.tone === 'neutral' ? C.text : TONE[n.tone] }}>
          <span style={{ width: 9, height: 9, borderRadius: '50%', background: TONE[n.tone] }} />
          {n.status || '—'}
        </span>
      </div>
      <table style={{ width: '100%', marginTop: 12, fontSize: 12.5, borderCollapse: 'collapse' }}>
        <tbody>
          {(
            [
              ['Cluster', n.cluster],
              ['Namespace', n.namespace || '—'],
              ...(n.created ? [['Age', ago(n.created)]] : []),
              ...n.info,
            ] as Array<[string, string]>
          ).map(([k, v]) => (
            <tr key={k}>
              <td style={{ color: C.subdued, padding: '3px 10px 3px 0', verticalAlign: 'top', whiteSpace: 'nowrap' }}>{k}</td>
              <td style={{ color: C.text, padding: '3px 0', wordBreak: 'break-word', whiteSpace: 'pre-line', fontFamily: k === 'Images' || k === 'Pod IP' || k === 'Cluster IP' ? MONO : undefined }}>{v}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {!n.missing && !n.virtual && (
        <EuiButton size="s" iconType="popout" href={consoleUrl(n.resource, n.id, n.cluster)} target="_blank" style={{ marginTop: 12 }} data-test-subj="mapOpenConsole">
          Open in Fleet Console
        </EuiButton>
      )}
      {(out.length > 0 || inc.length > 0) && (
        <>
          <EuiHorizontalRule margin="m" />
          <EuiText size="xs">
            <h4>Connections ({out.length + inc.length})</h4>
          </EuiText>
          <div style={{ marginTop: 4 }}>
            {inc.map((e) => (
              <Rel key={e.id} dir="in" e={e} other={byId.get(e.source)} onGo={onGo} />
            ))}
            {out.map((e) => (
              <Rel key={e.id} dir="out" e={e} other={byId.get(e.target)} onGo={onGo} />
            ))}
          </div>
        </>
      )}
      {labels.length > 0 && (
        <>
          <EuiHorizontalRule margin="m" />
          <EuiText size="xs">
            <h4>Labels</h4>
          </EuiText>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4, marginTop: 6 }}>
            {labels.map(([k, v]) => (
              <EuiBadge key={k} color="hollow" title={`${k}=${v}`}>
                {k}={v}
              </EuiBadge>
            ))}
          </div>
        </>
      )}
    </div>
  );
}
