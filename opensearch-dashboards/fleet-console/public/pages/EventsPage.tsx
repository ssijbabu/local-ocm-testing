// Events: Kubernetes events from every cluster in view, beyond the API server's one hour.
import React, { useEffect, useMemo, useState } from 'react';
import { EuiButtonGroup, EuiFieldSearch, EuiFlexGroup, EuiFlexItem, EuiSelect } from '@elastic/eui';
import type { Column, Row } from '../../common';
import { setBreadcrumbs, useApi } from '../lib/api';
import { rowFilter } from '../lib/filter';
import { useFillHeight } from '../lib/hooks';
import { useFleet, useScopeQuery } from '../lib/state';
import { ResourceGrid } from '../components/ResourceGrid';
import { ErrorBox, KpiRow, Loading, NothingFailing, PageTitle } from '../components/ui';
import { MiniTable } from '../components/ui';

const COLUMNS: Column[] = [
  { id: 'cluster', label: 'Cluster', width: 120 },
  { id: 'namespace', label: 'Namespace', width: 140 },
  { id: 'last', label: 'Last seen', width: 90 },
  { id: 'type', label: 'Type', width: 80 },
  { id: 'reason', label: 'Reason', width: 150 },
  { id: 'object', label: 'Object', width: 260 },
  { id: 'message', label: 'Message', width: 480 },
  { id: 'count', label: 'Count', width: 70, numeric: true },
];

export function EventsPage() {
  const fleet = useFleet();
  const scope = useScopeQuery();
  const [minutes, setMinutes] = useState(fleet.param('minutes') ?? '60');
  const [q, setQ] = useState(fleet.param('text') ?? '');
  const [group, setGroup] = useState('none');
  const { data, error, loading } = useApi<{ rows: Row[] }>('events', { ...scope, minutes, type: fleet.showAll ? undefined : 'Warning' }, fleet.tick);
  const { ref, height } = useFillHeight<HTMLDivElement>(20, 260);
  useEffect(() => setBreadcrumbs('Events'), []);
  const rows = useMemo(() => (data?.rows ?? []).filter(rowFilter(q)), [data, q]);
  const warnings = rows.filter((r) => r.cells.type?.text === 'Warning');
  const grouped = useMemo(() => {
    if (group === 'none') return [];
    const m = new Map<string, { key: string; count: number; events: number; warnings: number }>();
    for (const r of rows) {
      const k = group === 'reason' ? r.cells.reason.text : `${r.ref.cluster} · ${r.cells.object.text}`;
      const g = m.get(k) ?? { key: k, count: 0, events: 0, warnings: 0 };
      g.count += Number(r.cells.count.sort ?? 1);
      g.events++;
      if (r.cells.type.text === 'Warning') g.warnings++;
      m.set(k, g);
    }
    return Array.from(m.values()).sort((a, b) => b.count - a.count);
  }, [rows, group]);
  return (
    <>
      <PageTitle title="Events" subtitle={`Kubernetes events, as the collectors watched them${fleet.showAll ? '' : ' — Warnings only (Show all is off)'}`} />
      {data && (
        <KpiRow
          items={[
            { label: 'Events', value: rows.length.toLocaleString() },
            { label: 'Warnings', value: warnings.length.toLocaleString(), tone: warnings.length ? 'warning' : undefined },
            { label: 'Objects', value: new Set(rows.map((r) => `${r.ref.cluster}/${r.cells.object.text}`)).size },
            { label: 'Clusters', value: new Set(rows.map((r) => r.ref.cluster)).size },
          ]}
        />
      )}
      <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false} style={{ flexGrow: 0, marginBottom: 8 }}>
        <EuiFlexItem>
          <EuiFieldSearch compressed fullWidth placeholder="Columns: reason:BackOff · -type:Normal · object:Pod/api   Words: nginx · -kube-system" value={q} onChange={(e) => setQ(e.target.value)} isClearable />
        </EuiFlexItem>
        <EuiFlexItem grow={false}>
          <EuiButtonGroup legend="Group by" buttonSize="compressed" idSelected={group} onChange={setGroup} options={[{ id: 'none', label: 'Events' }, { id: 'object', label: 'By object' }, { id: 'reason', label: 'By reason' }]} />
        </EuiFlexItem>
        <EuiFlexItem grow={false}>
          <EuiSelect
            compressed
            value={minutes}
            onChange={(e) => setMinutes(e.target.value)}
            options={[
              { value: '15', text: 'Last 15 minutes' },
              { value: '60', text: 'Last hour' },
              { value: '360', text: 'Last 6 hours' },
              { value: '1440', text: 'Last 24 hours' },
              { value: '10080', text: 'Last 7 days' },
            ]}
          />
        </EuiFlexItem>
      </EuiFlexGroup>
      <ErrorBox error={error} />
      <div ref={ref} style={{ flex: 1, minHeight: 0 }}>
        {loading ? (
          <Loading what="Loading events" />
        ) : data && rows.length === 0 && !fleet.showAll ? (
          <NothingFailing what="No warning events" onShowAll={() => fleet.setShowAll(true)} />
        ) : group !== 'none' ? (
          <div style={{ maxHeight: height, overflow: 'auto' }}>
            <MiniTable columns={[group === 'reason' ? 'Reason' : 'Object', 'Occurrences', 'Events', 'Warnings']} rows={grouped.map((g) => ({ key: g.key, tone: g.warnings ? 'warning' : undefined, cells: [g.key, g.count, g.events, g.warnings] }))} onRow={(k) => { setGroup('none'); setQ(group === 'reason' ? `reason:${k}` : `object:${k.split(' · ')[1]}`); }} />
          </div>
        ) : (
          data && <ResourceGrid id="events" columns={COLUMNS} rows={rows} height={height} onOpen={(r) => r.ref.resource && fleet.openObject(r.ref, 'events')} defaultSort={{ id: 'last', desc: true }} />
        )}
      </div>
    </>
  );
}
