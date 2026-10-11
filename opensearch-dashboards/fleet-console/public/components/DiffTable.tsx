// Compare: one column per object, one row per field that differs (or every field), the odd one out
// marked ◆. Status and always-changing fields are hidden until asked for.
import React, { useMemo, useState } from 'react';
import { EuiButtonEmpty, EuiFieldSearch, EuiFlexGroup, EuiFlexItem, EuiSwitch } from '@elastic/eui';
import type { ObjectRef } from '../../common';
import type { DiffRow } from '../../common/diff';
import { maskValue } from '../../common/diff';
import { copy } from '../lib/api';
import { MONO, clusterColor, theme } from '../lib/format';
import { Empty } from './ui';

export interface CompareResponse {
  objects: Array<{ ref: ObjectRef; found: boolean; seen?: number }>;
  columns: ObjectRef[];
  rows: DiffRow[];
}

function colLabel(r: ObjectRef, all: ObjectRef[]) {
  const sameName = all.every((x) => x.name === all[0].name && x.namespace === all[0].namespace && x.resource === all[0].resource);
  if (sameName) return r.cluster;
  return `${r.cluster} · ${r.namespace ? `${r.namespace}/` : ''}${r.name}`;
}

export function DiffTable({ data, height, onOpen }: { data: CompareResponse; height?: number; onOpen?: (r: ObjectRef) => void }) {
  const [status, setStatus] = useState(false);
  const [noisy, setNoisy] = useState(false);
  const [filter, setFilter] = useState('');
  const rows = useMemo(
    () => data.rows.filter((r) => (status || !r.status) && (noisy || !r.noisy) && (!filter || r.path.toLowerCase().includes(filter.toLowerCase()))),
    [data.rows, status, noisy, filter]
  );
  const missing = data.objects.filter((o) => !o.found);
  const asText = () =>
    [['field', ...data.columns.map((c) => colLabel(c, data.columns))].join('\t'), ...rows.map((r) => [r.path, ...r.values.map((v) => maskValue(r.path, v) ?? '—')].join('\t'))].join('\n');

  return (
    <div>
      <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false} wrap style={{ marginBottom: 8 }}>
        <EuiFlexItem style={{ minWidth: 200 }}>
          <EuiFieldSearch compressed fullWidth placeholder="Filter fields" value={filter} onChange={(e) => setFilter(e.target.value)} isClearable />
        </EuiFlexItem>
        <EuiFlexItem grow={false}>
          <EuiSwitch compressed label="Status" checked={status} onChange={(e) => setStatus(e.target.checked)} />
        </EuiFlexItem>
        <EuiFlexItem grow={false}>
          <EuiSwitch compressed label="Always-changing fields" checked={noisy} onChange={(e) => setNoisy(e.target.checked)} />
        </EuiFlexItem>
        <EuiFlexItem grow={false}>
          <EuiButtonEmpty size="xs" iconType="copy" onClick={() => copy(asText(), 'Copied the table')}>
            Copy as table
          </EuiButtonEmpty>
        </EuiFlexItem>
      </EuiFlexGroup>
      {missing.length > 0 && (
        <div style={{ fontSize: 12, color: theme.euiColorWarningText, marginBottom: 6 }}>
          Not found (deleted, or not reported): {missing.map((m) => `${m.ref.cluster}/${m.ref.namespace}/${m.ref.name}`).join(', ')}
        </div>
      )}
      {data.columns.length < 2 ? (
        <Empty>Only one copy — nothing to compare it with. Pin objects (+) or mark rows to compare different objects.</Empty>
      ) : rows.length === 0 ? (
        <Empty>✓ No differences{!status || !noisy ? ' (with status and always-changing fields hidden)' : ''}.</Empty>
      ) : (
        <div style={{ maxHeight: height, overflow: 'auto', border: `1px solid ${theme.euiBorderColor}`, borderRadius: 6, background: theme.euiColorEmptyShade }}>
          <table style={{ borderCollapse: 'collapse', width: '100%', fontSize: 12, fontFamily: MONO }}>
            <thead style={{ position: 'sticky', top: 0, background: theme.euiColorLightestShade, zIndex: 1 }}>
              <tr>
                <th style={{ textAlign: 'left', padding: '6px 8px', borderBottom: `1px solid ${theme.euiBorderColor}`, fontFamily: 'inherit' }}>Field ({rows.length})</th>
                {data.columns.map((c) => (
                  <th
                    key={`${c.cluster}/${c.namespace}/${c.name}`}
                    onClick={() => onOpen?.(c)}
                    style={{ textAlign: 'left', padding: '6px 8px', borderBottom: `1px solid ${theme.euiBorderColor}`, cursor: onOpen ? 'pointer' : undefined, whiteSpace: 'nowrap' }}
                  >
                    <span style={{ display: 'inline-block', width: 3, height: 12, background: clusterColor(c.cluster), marginRight: 6, verticalAlign: 'middle' }} />
                    {colLabel(c, data.columns)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.path} style={{ borderBottom: `1px solid ${theme.euiBorderColor}` }}>
                  <td style={{ padding: '4px 8px', color: r.status || r.noisy ? theme.euiTextSubduedColor : undefined, wordBreak: 'break-all', minWidth: 220, verticalAlign: 'top' }}>{r.path}</td>
                  {r.values.map((v, i) => {
                    const odd = r.odd.includes(i);
                    const shown = maskValue(r.path, v);
                    return (
                      <td
                        key={i}
                        style={{
                          padding: '4px 8px',
                          verticalAlign: 'top',
                          wordBreak: 'break-all',
                          maxWidth: 360,
                          background: odd ? (theme.euiColorWarning + '22') : undefined,
                          color: v === undefined ? theme.euiTextSubduedColor : undefined,
                        }}
                      >
                        {v === undefined ? '—' : shown}
                        {odd && <span style={{ color: theme.euiColorWarningText, marginLeft: 4 }}>◆</span>}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
