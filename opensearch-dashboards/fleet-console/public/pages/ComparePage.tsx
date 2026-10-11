// Compare: the copies of one object across clusters, or any pinned / marked objects.
import React, { useEffect } from 'react';
import { EuiButtonEmpty, EuiFlexGroup, EuiFlexItem } from '@elastic/eui';
import { refKey } from '../../common';
import { setBreadcrumbs, useApi } from '../lib/api';
import { useFillHeight } from '../lib/hooks';
import { MONO, theme } from '../lib/format';
import { useFleet } from '../lib/state';
import { CompareResponse, DiffTable } from '../components/DiffTable';
import { Card, ClusterTag, Empty, ErrorBox, Loading, MiniTable, PageTitle } from '../components/ui';

export function ComparePage() {
  const fleet = useFleet();
  const { param, pins, unpin, clearPins, openObject, navigate } = fleet;
  const keys = param('keys');
  const resource = param('resource');
  const name = param('name');
  const namespace = param('namespace') ?? '';
  const query = keys ? { keys } : resource && name ? { resource, namespace, name, clusters: fleet.clusters.join(',') } : undefined;
  const { data, error, loading } = useApi<CompareResponse>(query ? 'compare' : undefined, query ?? {}, fleet.tick);
  const { ref, height } = useFillHeight<HTMLDivElement>(30, 300);
  useEffect(() => setBreadcrumbs('Compare'), []);

  const title = keys ? `${keys.split(',').length} objects` : resource && name ? `${resource} ${namespace ? `${namespace}/` : ''}${name}` : 'Compare';
  return (
    <>
      <PageTitle
        title={<>Compare {query && <span style={{ fontFamily: MONO, fontSize: 16 }}>· {title}</span>}</>}
        subtitle={keys ? 'Any objects, side by side' : resource ? `Its copies in ${data ? data.columns.length : '…'} clusters — only the fields that differ, the odd one out marked ◆.` : 'Pick objects to compare: pin them (+) or mark rows in a table.'}
      />
      {(!query || pins.length > 0) && (
        <Card
          title={`Pinned (${pins.length})`}
          right={
            pins.length > 0 && (
              <EuiFlexGroup gutterSize="s" responsive={false}>
                <EuiFlexItem grow={false}>
                  <EuiButtonEmpty size="xs" iconType="aggregate" disabled={pins.length < 2} onClick={() => navigate('/compare', { keys: pins.map(refKey).join(',') })}>
                    Compare pinned
                  </EuiButtonEmpty>
                </EuiFlexItem>
                <EuiFlexItem grow={false}>
                  <EuiButtonEmpty size="xs" color="danger" onClick={clearPins}>
                    Unpin all
                  </EuiButtonEmpty>
                </EuiFlexItem>
              </EuiFlexGroup>
            )
          }
        >
          {pins.length === 0 ? (
            <Empty>Nothing pinned. Open an object and press + (or Pin), or mark rows in a table and choose “Compare marked”. “=” on a table compares a row with its copies in every cluster.</Empty>
          ) : (
            <MiniTable
              columns={['Kind', 'Object', 'Cluster', '']}
              rows={pins.map((p) => ({
                key: refKey(p),
                cells: [p.resource, <span key="o" style={{ fontFamily: MONO }}>{p.namespace ? `${p.namespace}/` : ''}{p.name}</span>, <ClusterTag key="c" name={p.cluster} />, <a key="u" onClick={(e) => { e.stopPropagation(); unpin(p); }} style={{ cursor: 'pointer' }}>unpin</a>],
              }))}
              onRow={(k) => openObject(k)}
            />
          )}
        </Card>
      )}
      <ErrorBox error={error} />
      {loading && <Loading what="Comparing" />}
      <div ref={ref}>{data && <DiffTable data={data} height={height} onOpen={(r) => openObject(refKey(r))} />}</div>
      {data && <div style={{ fontSize: 12, color: theme.euiTextSubduedColor, marginTop: 8 }}>Lists of containers, env, ports and volumes are matched by name. Values of credential-like fields are masked.</div>}
    </>
  );
}
