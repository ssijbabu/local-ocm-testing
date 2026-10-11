// One kind across every cluster and namespace in view.
import React, { useEffect, useMemo, useState } from 'react';
import { useParams } from 'react-router-dom';
import { EuiButtonEmpty, EuiFieldSearch, EuiFlexGroup, EuiFlexItem } from '@elastic/eui';
import type { Column, Row, Tone } from '../../common';
import { copy, setBreadcrumbs, useApi } from '../lib/api';
import { useCatalog } from '../lib/catalog';
import { rowFilter } from '../lib/filter';
import { theme, plural } from '../lib/format';
import { useFillHeight } from '../lib/hooks';
import { useFleet, useScopeQuery } from '../lib/state';
import { ColumnsButton, ResourceGrid, useHiddenColumns } from '../components/ResourceGrid';
import { Empty, ErrorBox, Loading, NothingFailing, PageTitle, StaleStrip, ToneBadge } from '../components/ui';

interface Table {
  resource: string;
  columns: Column[];
  rows: Row[];
  stale: string[];
  tones: Record<Tone, number>;
}

const LOGGABLE = new Set(['pods', 'deployments', 'statefulsets', 'daemonsets', 'replicasets', 'jobs']);
const WORKLOAD_KIND: Record<string, string> = { deployments: 'Deployment', statefulsets: 'StatefulSet', daemonsets: 'DaemonSet', replicasets: 'ReplicaSet', jobs: 'Job' };

export function ResourcePage() {
  const { resource } = useParams<{ resource: string }>();
  const fleet = useFleet();
  const { showAll, setShowAll, tick, open, openObject, param, setParams, navigate, pin, clusters, namespaces } = fleet;
  const { kind } = useCatalog();
  const info = kind(resource);
  const scope = useScopeQuery();
  const { data, error, loading, busy } = useApi<Table>('objects', { resource, ...scope, problems: !showAll }, tick);
  const [q, setQ] = useState(param('q') ?? '');
  const [marks, setMarks] = useState<Set<string>>(new Set());
  const [hidden, setHidden] = useHiddenColumns(resource);
  const { ref, height } = useFillHeight<HTMLDivElement>(20, 240);

  useEffect(() => setBreadcrumbs(info?.label ?? resource), [info?.label, resource]);
  useEffect(() => setMarks(new Set()), [resource]);
  useEffect(() => setQ(param('q') ?? ''), [resource]);

  const rows = useMemo(() => (data ? data.rows.filter(rowFilter(q)) : []), [data, q]);
  const marked = rows.filter((r) => marks.has(r.key));
  const openRow = open ? rows.find((r) => r.key === open) : undefined;

  // `=`: compare the cursor row (or the open one) with its copies in the other clusters.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA')) return;
      const target = openRow ?? marked[0];
      if (e.key === '=' && target) navigate('/compare', { resource, namespace: target.ref.namespace, name: target.ref.name });
      if (e.key === '+' && target) pin(target.ref);
      if (e.key === '/' && !e.metaKey) {
        e.preventDefault();
        (document.querySelector('[data-test-subj="fleetTableFilter"]') as HTMLInputElement | null)?.focus();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const tones = data?.tones;
  const problems = (tones?.critical ?? 0) + (tones?.warning ?? 0);
  const scopeText = `${clusters.length ? plural(clusters.length, 'cluster') : 'all clusters'}${info?.namespaced !== false ? ` · ${namespaces.length ? namespaces.join(', ') : 'all namespaces'}` : ''}`;

  return (
    <>
      <PageTitle
        title={info?.label ?? resource}
        subtitle={
          <>
            {info ? `${info.kind}${info.group ? ` · ${info.group}` : ''}` : resource} · {scopeText}
            {info?.interval ? ` · pulled every ${info.interval >= 60 ? `${info.interval / 60} min` : `${info.interval}s`}` : ''}
          </>
        }
        right={
          tones && (
            <EuiFlexGroup gutterSize="s" responsive={false}>
              {tones.critical > 0 && <EuiFlexItem grow={false}><ToneBadge tone="critical">{tones.critical} critical</ToneBadge></EuiFlexItem>}
              {tones.warning > 0 && <EuiFlexItem grow={false}><ToneBadge tone="warning">{tones.warning} warning</ToneBadge></EuiFlexItem>}
              <EuiFlexItem grow={false}>
                <ToneBadge tone="neutral">{(tones.healthy + tones.neutral + problems).toLocaleString()} total</ToneBadge>
              </EuiFlexItem>
            </EuiFlexGroup>
          )
        }
      />
      <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false} style={{ flexGrow: 0, marginBottom: 8 }}>
        <EuiFlexItem>
          <EuiFieldSearch
            compressed
            fullWidth
            placeholder="Labels: app=web · tier!=db   Columns: status:CrashLoop · -status:Running   Words: nginx · -kube-system   ( / )"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onSearch={(v) => setParams({ q: v || undefined }, true)}
            incremental
            isClearable
            data-test-subj="fleetTableFilter"
          />
        </EuiFlexItem>
        {data && (
          <EuiFlexItem grow={false}>
            <ColumnsButton id={resource} columns={data.columns} hidden={hidden} setHidden={setHidden} />
          </EuiFlexItem>
        )}
        <EuiFlexItem grow={false}>
          <span style={{ fontSize: 12, color: theme.euiTextSubduedColor, whiteSpace: 'nowrap' }}>
            {busy && !loading ? 'refreshing… ' : ''}
            {data ? `${rows.length.toLocaleString()} rows` : ''}
          </span>
        </EuiFlexItem>
      </EuiFlexGroup>
      {marked.length > 0 && (
        <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false} style={{ flexGrow: 0, marginBottom: 8, padding: '4px 8px', background: theme.euiColorLightestShade, borderRadius: 4 }}>
          <EuiFlexItem grow={false}>
            <span style={{ fontSize: 12, fontWeight: 600 }}>{marked.length} marked</span>
          </EuiFlexItem>
          <EuiFlexItem grow={false}>
            <EuiButtonEmpty size="xs" iconType="aggregate" disabled={marked.length < 2} onClick={() => navigate('/compare', { keys: marked.slice(0, 12).map((r) => r.key).join(',') })}>
              Compare marked
            </EuiButtonEmpty>
          </EuiFlexItem>
          <EuiFlexItem grow={false}>
            <EuiButtonEmpty size="xs" iconType="pin" onClick={() => marked.forEach((r) => pin(r.ref))}>
              Pin for Compare
            </EuiButtonEmpty>
          </EuiFlexItem>
          {LOGGABLE.has(resource) && (
            <EuiFlexItem grow={false}>
              <EuiButtonEmpty
                size="xs"
                iconType="logsApp"
                onClick={() =>
                  resource === 'pods'
                    ? navigate('/logs', { clusters: Array.from(new Set(marked.map((r) => r.ref.cluster))).join(','), pods: marked.map((r) => r.ref.name).join(',') })
                    : navigate('/logs', { clusters: marked[0].ref.cluster, ns: marked[0].ref.namespace, workloadKind: WORKLOAD_KIND[resource], workloadName: marked[0].ref.name })
                }
              >
                Logs
              </EuiButtonEmpty>
            </EuiFlexItem>
          )}
          <EuiFlexItem grow={false}>
            <EuiButtonEmpty size="xs" iconType="copy" onClick={() => copy(marked.map((r) => r.ref.name).join('\n'), `Copied ${marked.length} names`)}>
              Copy names
            </EuiButtonEmpty>
          </EuiFlexItem>
          <EuiFlexItem grow={false}>
            <EuiButtonEmpty size="xs" color="text" onClick={() => setMarks(new Set())}>
              Clear
            </EuiButtonEmpty>
          </EuiFlexItem>
        </EuiFlexGroup>
      )}
      <ErrorBox error={error} />
      {data && <StaleStrip clusters={data.stale} what={info?.label} />}
      <div ref={ref} style={{ flex: 1, minHeight: 0 }}>
        {loading ? (
          <Loading what={`Loading ${info?.label ?? resource}`} />
        ) : !data ? null : data.rows.length === 0 && !showAll ? (
          <NothingFailing what={`No ${info?.label ?? resource} with a problem`} onShowAll={() => setShowAll(true)} />
        ) : rows.length === 0 ? (
          <Empty>{data.rows.length ? 'No rows match the filter.' : `No ${info?.label ?? resource} reported in this scope.`}</Empty>
        ) : (
          <ResourceGrid
            id={resource}
            columns={data.columns}
            rows={rows}
            height={height}
            selectedKey={open}
            onOpen={(r) => (resource === 'events' ? r.ref.resource && openObject(r.ref, 'events') : openObject(r.key))}
            marks={marks}
            onMarks={setMarks}
          />
        )}
      </div>
    </>
  );
}
