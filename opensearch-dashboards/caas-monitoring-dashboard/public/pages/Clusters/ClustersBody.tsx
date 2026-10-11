import React, { useEffect, useMemo, useState } from 'react';
import { useTheme2 } from '../../shim/theme';
import { useFitHeight } from '../../utils/useFitHeight';
import { Combobox } from '../../shim/Combobox';
import type { ComboboxOption } from '../../shim/Combobox';
import { locationService } from '../../shim/location';
import { ShellLayout } from '../../components/ShellLayout';
import {
  Chip,
  Severity,
  SectionHead,
  SimBadge,
  formatBytes,
  fonts,
  MultiSelectFilter,
  PanelSectionHeading,
  ColumnBox,
  ALERT_DESCRIPTIONS,
  ResourceUtilizationCell,
  PodShareTable,
  PodUsageItem,
  gridColumns,
} from '../../components/kubefleetStyle';
import { HexGrid, HexItem, SidePanel, DetailRow } from '../../components/HexGrid';
import { useAutoRefresh } from '../../utils/useAutoRefresh';
import { useShowAll } from '../../utils/globalControls';
import { nodesUrlForSearch } from '../../utils/utils.routing';

// One cluster, real or simulated — the real row comes from this single-node
// cluster's own actual Prometheus data; simulated rows are the 50-cluster
// fake fleet (see K8s/simulated-fleet/generate.js), aggregated per cluster.
export interface ClusterRow {
  key: string;
  clusterName: string;
  environment: string;
  clusterGroup: string;
  nodesReady: number;
  nodesTotal: number;
  cordonedNodes: number;
  podsRunning: number;
  podsTotal: number;
  podsPending: number;
  criticalAlerts: number;
  warningAlerts: number;
  cpuUsedCores: number;
  cpuTotalCores: number;
  memUsedBytes: number;
  memTotalBytes: number;
  diskUsedBytes: number;
  diskTotalBytes: number;
  k8sVersion: string;
  tags: string[];
  deployment: string;
  isReal: boolean;
}

// A real, currently-firing Prometheus/Grafana alert — there's exactly one
// real cluster here, so every firing alert is attributed to it (there's no
// simulated ALERTS series; simulated clusters' severity is instead derived
// from their own nodesReady/nodesTotal, see clustersScene.ts).
export interface ClusterAlertItem {
  cluster: string;
  alertname: string;
  severity: 'critical' | 'warning';
}

// One node belonging to some cluster — real or simulated, enough detail
// for the side panel's "Problematic nodes" table (not the full Nodes
// page's own richer NodeItem — this is a compact troubleshooting view,
// not a replacement for that page).
export interface ClusterNodeItem {
  key: string;
  cluster: string;
  status: Severity;
  cpuUsed: number;
  cpuTotal: number;
  memUsed: number;
  memTotal: number;
  unschedulable: boolean;
}

// One pod belonging to some cluster — shares PodShareTable's minimal shape
// (see kubefleetStyle.tsx) plus the `cluster` attribution this page needs
// to scope it to whichever cluster's side panel is open.
export interface ClusterPodItem extends PodUsageItem {
  cluster: string;
}

export interface ClustersBodyProps {
  clusters: ClusterRow[];
  alerts: ClusterAlertItem[];
  nodes: ClusterNodeItem[];
  pods: ClusterPodItem[];
  loading: boolean;
  onRefresh: () => void;
}

type GroupBy = 'none' | 'environment' | 'clusterGroup' | 'deployment' | 'status' | 'maintenance';
type SortBy = 'name' | 'status';

const GROUP_BY_OPTIONS: Array<ComboboxOption<GroupBy>> = [
  { label: 'No grouping', value: 'none' },
  { label: 'Environment', value: 'environment' },
  { label: 'Cluster group', value: 'clusterGroup' },
  { label: 'Deployment', value: 'deployment' },
  { label: 'Status', value: 'status' },
  { label: 'Maintenance', value: 'maintenance' },
];

const SORT_BY_OPTIONS: Array<ComboboxOption<SortBy>> = [
  { label: 'Name', value: 'name' },
  { label: 'Status', value: 'status' },
];

const STATUS_RANK: Record<Severity, number> = { critical: 0, warning: 1, healthy: 2 };

// All nodes cordoned: the cluster is in maintenance; some: partly cordoned.
function maintenanceLabel(c: ClusterRow): string {
  if (c.nodesTotal > 0 && c.cordonedNodes === c.nodesTotal) {
    return 'In maintenance';
  }
  return c.cordonedNodes > 0 ? 'Partly cordoned' : 'Schedulable';
}

function severityForCluster(c: ClusterRow): Severity {
  if (c.criticalAlerts > 0 || (c.nodesTotal > 0 && c.nodesReady < c.nodesTotal)) {
    return 'critical';
  }
  // Cordoned nodes (maintenance) are a warning, as they are on the Nodes page.
  if (c.warningAlerts > 0 || c.cordonedNodes > 0) {
    return 'warning';
  }
  return 'healthy';
}

// dot | Cluster | Environment | Cluster group | K8s Version | Tags |
// Deployment | Resource Utilization | Nodes | Pods | Source — wider than
// the viewport once every dimension is added, so the table scrolls
// horizontally (minWidth on both header and rows), same tradeoff the
// Nodes/Workloads tables already make.
const CLUSTER_ROW_COLUMNS = gridColumns('20px 1.1fr 0.8fr 0.8fr 0.7fr 1.3fr 0.8fr 2.6fr 0.6fr 0.7fr 0.6fr');
// Wide enough for the resource cell's own ~320px minimum.
const CLUSTER_TABLE_MIN_WIDTH = 1500;

// Query-string keys this page reads/writes for filter/group/sort/showAll
// persistence — prefixed (`c_...`) so they can't collide with Grafana's own
// reserved params, or with the Nodes (`n_...`)/Workloads (`w_...`) pages'
// own keys if state ever needed to coexist in one URL.
const URL_KEYS = {
  search: 'c_q',
  environment: 'c_env',
  clusterGroup: 'c_cg',
  deployment: 'c_dep',
  groupBy: 'c_group',
  sortBy: 'c_sort',
  sortDesc: 'c_desc',
  showAll: 'c_all',
} as const;

export function ClustersBody(props: ClustersBodyProps) {
  const theme = useTheme2();
  const fit = useFitHeight();
  const initialParams = locationService.getSearchObject();
  const [search, setSearch] = useState(() => (typeof initialParams[URL_KEYS.search] === 'string' ? (initialParams[URL_KEYS.search] as string) : ''));
  const [environmentFilter, setEnvironmentFilter] = useState<string | null>(() =>
    typeof initialParams[URL_KEYS.environment] === 'string' ? (initialParams[URL_KEYS.environment] as string) : null
  );
  const [clusterGroupFilter, setClusterGroupFilter] = useState<string[]>(() => {
    const raw = initialParams[URL_KEYS.clusterGroup];
    return typeof raw === 'string' && raw.length > 0 ? raw.split(',') : [];
  });
  const [deploymentFilter, setDeploymentFilter] = useState<string | null>(() =>
    typeof initialParams[URL_KEYS.deployment] === 'string' ? (initialParams[URL_KEYS.deployment] as string) : null
  );
  const [groupBy, setGroupBy] = useState<GroupBy>(() =>
    typeof initialParams[URL_KEYS.groupBy] === 'string' ? (initialParams[URL_KEYS.groupBy] as GroupBy) : 'environment'
  );
  const [sortBy, setSortBy] = useState<SortBy>(() =>
    typeof initialParams[URL_KEYS.sortBy] === 'string' ? (initialParams[URL_KEYS.sortBy] as SortBy) : 'status'
  );
  const [sortDesc, setSortDesc] = useState(() => initialParams[URL_KEYS.sortDesc] === '1');
  const [selectedKey, setSelectedKey] = useState<string | undefined>(undefined);
  // Everything is shown by default; switching the global Show all off narrows this page to the
  // items with problems.
  // The global Show all switch (above the page tabs).
  const [showAll, setShowAll] = useShowAll(initialParams[URL_KEYS.showAll] === '1');
  useAutoRefresh(props.onRefresh);
  const shellProps = {};

  useEffect(() => {
    locationService.partial(
      {
        [URL_KEYS.search]: search || undefined,
        [URL_KEYS.environment]: environmentFilter || undefined,
        [URL_KEYS.clusterGroup]: clusterGroupFilter.length > 0 ? clusterGroupFilter.join(',') : undefined,
        [URL_KEYS.deployment]: deploymentFilter || undefined,
        [URL_KEYS.groupBy]: groupBy !== 'environment' ? groupBy : undefined,
        [URL_KEYS.sortBy]: sortBy !== 'status' ? sortBy : undefined,
        [URL_KEYS.sortDesc]: sortDesc ? '1' : undefined,
        [URL_KEYS.showAll]: showAll ? '1' : undefined,
      },
      true
    );
  }, [search, environmentFilter, clusterGroupFilter, deploymentFilter, groupBy, sortBy, sortDesc, showAll]);

  const allClusters = props.clusters;

  const alertsByCluster = useMemo(() => {
    const map = new Map<string, ClusterAlertItem[]>();
    for (const a of props.alerts) {
      const list = map.get(a.cluster) ?? [];
      list.push(a);
      map.set(a.cluster, list);
    }
    return map;
  }, [props.alerts]);

  const toned = useMemo(() => allClusters.map((c) => ({ cluster: c, status: severityForCluster(c) })), [allClusters]);

  const environmentOptions = useMemo(
    () => Array.from(new Set(allClusters.map((c) => c.environment))).sort().map((e) => ({ label: e, value: e })),
    [allClusters]
  );
  const clusterGroupOptions = useMemo(() => {
    const scoped = environmentFilter ? allClusters.filter((c) => c.environment === environmentFilter) : allClusters;
    return Array.from(new Set(scoped.map((c) => c.clusterGroup))).sort().map((g) => ({ label: g, value: g }));
  }, [allClusters, environmentFilter]);
  const deploymentOptions = useMemo(
    () => Array.from(new Set(allClusters.map((c) => c.deployment))).sort().map((dep) => ({ label: dep, value: dep })),
    [allClusters]
  );

  const filtered = useMemo(
    () =>
      toned.filter(
        ({ cluster, status }) =>
          (showAll || status !== 'healthy') &&
          cluster.clusterName.toLowerCase().includes(search.toLowerCase()) &&
          (!environmentFilter || cluster.environment === environmentFilter) &&
          (clusterGroupFilter.length === 0 || clusterGroupFilter.includes(cluster.clusterGroup)) &&
          (!deploymentFilter || cluster.deployment === deploymentFilter)
      ),
    [toned, showAll, search, environmentFilter, clusterGroupFilter, deploymentFilter]
  );

  const sorted = useMemo(() => {
    const withDir = (cmp: number) => (sortDesc ? -cmp : cmp);
    return [...filtered].sort((a, b) => {
      switch (sortBy) {
        case 'status':
          return withDir(STATUS_RANK[a.status] - STATUS_RANK[b.status]);
        default:
          return withDir(a.cluster.clusterName.localeCompare(b.cluster.clusterName));
      }
    });
  }, [filtered, sortBy, sortDesc]);

  const groups = useMemo(() => {
    if (groupBy === 'none') {
      return [{ key: 'all', label: null as string | null, items: sorted }];
    }
    const map = new Map<string, typeof sorted>();
    for (const t of sorted) {
      const key = groupBy === 'status' ? t.status : groupBy === 'maintenance' ? maintenanceLabel(t.cluster) : (t.cluster[groupBy] as string);
      const list = map.get(key) ?? [];
      list.push(t);
      map.set(key, list);
    }
    return Array.from(map.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([key, items]) => ({ key, label: key, items }));
  }, [sorted, groupBy]);

  const selected = allClusters.find((c) => c.key === selectedKey);
  const selectedAlerts = selected ? alertsByCluster.get(selected.key) ?? [] : [];

  const inputStyle: React.CSSProperties = {
    background: theme.colors.background.primary,
    border: `1px solid ${theme.colors.border.medium}`,
    borderRadius: theme.shape.radius.sm,
    padding: '5px 9px',
    fontSize: 12,
    fontFamily: 'inherit',
    color: theme.colors.text.primary,
    height: 30,
    boxSizing: 'border-box',
  };

  if (props.loading) {
    return (
      <ShellLayout {...shellProps}>
        <div style={{ padding: '20px 28px', color: theme.colors.text.secondary, fontSize: 13 }}>Loading clusters…</div>
      </ShellLayout>
    );
  }

  return (
    <ShellLayout {...shellProps}>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 12, padding: '20px 28px 40px' }}>
        {/* ── Row 1: Filter by ───────────────────────────────────────── */}
        <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'nowrap', overflowX: 'auto', paddingBottom: 2 }}>
          <span style={{ fontSize: 11.5, color: theme.colors.text.secondary, flexShrink: 0 }}>Filter by</span>
          <div style={{ display: 'flex', alignItems: 'center', ...inputStyle, minWidth: 160, flexShrink: 0 }}>
            <input
              placeholder="Search clusters…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              style={{ border: 0, outline: 'none', background: 'transparent', flex: 1, fontSize: 12.5, fontFamily: 'inherit', color: theme.colors.text.primary }}
            />
          </div>
          <div style={{ flexShrink: 0 }}>
            <Combobox
              placeholder="Environment"
              options={environmentOptions}
              value={environmentFilter}
              onChange={(opt) => setEnvironmentFilter(opt?.value ?? null)}
              isClearable
              width={16}
            />
          </div>
          <div style={{ flexShrink: 0 }}>
            <MultiSelectFilter placeholder="Cluster group" options={clusterGroupOptions} value={clusterGroupFilter} onChange={setClusterGroupFilter} width={180} />
          </div>
          <div style={{ flexShrink: 0 }}>
            <Combobox
              placeholder="Deployment"
              options={deploymentOptions}
              value={deploymentFilter}
              onChange={(opt) => setDeploymentFilter(opt?.value ?? null)}
              isClearable
              width={18}
            />
          </div>
        </div>

        {/* ── Row 2: Group by / Sort by ──────────────────────────────── */}
        <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
          <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <span style={{ fontSize: 11.5, color: theme.colors.text.secondary }}>Group by</span>
            <Combobox options={GROUP_BY_OPTIONS} value={groupBy} onChange={(opt) => setGroupBy(opt.value)} width={16} />
          </div>
          <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <span style={{ fontSize: 11.5, color: theme.colors.text.secondary }}>Sort by</span>
            <Combobox options={SORT_BY_OPTIONS} value={sortBy} onChange={(opt) => setSortBy(opt.value)} width={14} />
            <button
              onClick={() => setSortDesc((v) => !v)}
              title={sortDesc ? 'Descending' : 'Ascending'}
              style={{
                border: `1px solid ${theme.colors.border.medium}`,
                background: theme.colors.background.primary,
                borderRadius: theme.shape.radius.sm,
                height: 30,
                width: 30,
                cursor: 'pointer',
                color: theme.colors.text.primary,
                fontSize: 13,
              }}
            >
              {sortDesc ? '↓' : '↑'}
            </button>
          </div>
          <span style={{ fontSize: 12, color: theme.colors.text.secondary, marginLeft: 'auto' }}>
            showing <b>{filtered.length}</b> of {allClusters.length} clusters
          </span>
        </div>

        {/* ── Hex grid, one fixed-height column per group ───────────── */}
        {sorted.length === 0 ? (
          <EmptyState showAll={showAll} onShowAll={() => setShowAll(true)} />
        ) : (
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 16 }}>
            {groups.map((g) => (
              <div
                key={g.key}
                style={{
                  background: theme.colors.background.primary,
                  border: `1px solid ${theme.colors.border.weak}`,
                  borderRadius: theme.shape.radius.default,
                  padding: '16px',
                  minWidth: 0,
                }}
              >
                {g.label !== null && <SectionHead title={g.label} hint={`${g.items.length} cluster${g.items.length === 1 ? '' : 's'}`} />}
                <HexGrid
                  items={g.items.map(
                    ({ cluster, status }): HexItem => ({
                      id: cluster.key,
                      label:
                        `Cluster: ${cluster.clusterName}\n` +
                        `Environment: ${cluster.environment}\n` +
                        `Cluster group: ${cluster.clusterGroup}\n` +
                        `Deployment: ${cluster.deployment}\n` +
                        `Nodes: ${cluster.nodesReady}/${cluster.nodesTotal}${cluster.cordonedNodes > 0 ? ` (${cluster.cordonedNodes} cordoned)` : ''}\n` +
                        (cluster.cordonedNodes > 0 ? `${maintenanceLabel(cluster)}\n` : '') +
                        `Status: ${status}${cluster.isReal ? ' (real)' : ' (simulated)'}`,
                      tone: status,
                    })
                  )}
                  selectedId={selectedKey}
                  onSelect={setSelectedKey}
                  singleRow
                  rowHeight={48}
                  maxSize={14}
                />
              </div>
            ))}
          </div>
        )}

        {/* ── Cluster list ───────────────────────────────────────────── */}
        <div style={{ background: theme.colors.background.primary, border: `1px solid ${theme.colors.border.weak}`, borderRadius: theme.shape.radius.default, padding: '16px 20px' }}>
          <SectionHead title="Clusters" hint={`${sorted.length} matching the current filters`} />
          {sorted.length === 0 ? (
            <EmptyState showAll={showAll} onShowAll={() => setShowAll(true)} />
          ) : (
            <div ref={fit.ref} style={{ maxHeight: fit.maxHeight, overflowY: 'auto', overflowX: 'auto' }}>
              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: CLUSTER_ROW_COLUMNS,
                  gap: 10,
                  minWidth: CLUSTER_TABLE_MIN_WIDTH,
                  fontSize: 10.5,
                  textTransform: 'uppercase',
                  letterSpacing: '.06em',
                  color: theme.colors.text.secondary,
                  paddingBottom: 6,
                  borderBottom: `1px solid ${theme.colors.border.weak}`,
                  position: 'sticky',
                  top: 0,
                  zIndex: 1,
                  background: theme.colors.background.primary,
                }}
              >
                <span />
                <span>Cluster</span>
                <span>Environment</span>
                <span>Cluster group</span>
                <span>K8s Version</span>
                <span>Tags</span>
                <span>Deployment</span>
                <span>Resource Utilization</span>
                <span>Nodes</span>
                <span>Pods</span>
                <span>Source</span>
              </div>
              {sorted.map(({ cluster: c, status }) => {
                const cpuPct = c.cpuTotalCores > 0 ? (c.cpuUsedCores / c.cpuTotalCores) * 100 : 0;
                const memPct = c.memTotalBytes > 0 ? (c.memUsedBytes / c.memTotalBytes) * 100 : 0;
                const diskPct = c.diskTotalBytes > 0 ? (c.diskUsedBytes / c.diskTotalBytes) * 100 : 0;
                return (
                  <div
                    key={c.key}
                    onClick={() => setSelectedKey(c.key)}
                    style={{
                      display: 'grid',
                      gridTemplateColumns: CLUSTER_ROW_COLUMNS,
                      gap: 10,
                      minWidth: CLUSTER_TABLE_MIN_WIDTH,
                      padding: '7px 0',
                      alignItems: 'center',
                      fontSize: 12,
                      cursor: 'pointer',
                      borderBottom: `1px solid ${theme.colors.border.weak}`,
                    }}
                  >
                    <span
                      style={{
                        width: 8,
                        height: 8,
                        borderRadius: '50%',
                        background: status === 'critical' ? theme.colors.error.main : status === 'warning' ? theme.colors.warning.main : theme.colors.success.main,
                      }}
                    />
                    <span
                      title={c.clusterName}
                      style={{ fontFamily: fonts.mono, color: theme.colors.text.primary, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}
                    >
                      {c.clusterName}
                    </span>
                    <span style={{ color: theme.colors.text.secondary }}>{c.environment}</span>
                    <span style={{ color: theme.colors.text.secondary }}>{c.clusterGroup}</span>
                    <span style={{ fontFamily: fonts.mono, color: theme.colors.text.primary }}>{c.k8sVersion}</span>
                    <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap' }}>
                      {c.tags.length > 0 ? (
                        c.tags.map((t) => (
                          <Chip key={t} tone="neutral">
                            {t}
                          </Chip>
                        ))
                      ) : (
                        <span style={{ color: theme.colors.text.secondary }}>—</span>
                      )}
                    </div>
                    <Chip tone={c.deployment === 'Azure' ? 'accent' : 'neutral'}>{c.deployment}</Chip>
                    <ResourceUtilizationCell
                      rows={[
                        { label: 'CPU', pct: cpuPct, detail: `${c.cpuUsedCores.toFixed(2)}/${c.cpuTotalCores.toFixed(0)} cores` },
                        { label: 'Memory', pct: memPct, detail: `${formatBytes(c.memUsedBytes)}/${formatBytes(c.memTotalBytes)}` },
                        { label: 'Disk', pct: diskPct, detail: `${formatBytes(c.diskUsedBytes)}/${formatBytes(c.diskTotalBytes)}` },
                      ]}
                    />
                    <span style={{ color: theme.colors.text.primary }}>
                      <b style={{ fontVariantNumeric: 'tabular-nums' }}>{c.nodesReady}</b>
                      <span style={{ color: theme.colors.text.secondary }}>/{c.nodesTotal}</span>
                    </span>
                    <span style={{ color: theme.colors.text.primary }}>
                      <b style={{ fontVariantNumeric: 'tabular-nums' }}>{c.podsRunning}</b>
                      <span style={{ color: theme.colors.text.secondary }}>/{c.podsTotal}</span>
                      {c.podsPending > 0 && <span style={{ color: theme.colors.warning.main, marginLeft: 4 }}>· {c.podsPending}</span>}
                    </span>
                    {c.isReal ? <Chip tone="accent">Real</Chip> : <SimBadge />}
                  </div>
                );
              })}
            </div>
          )}
        </div>

      </div>

      {selected && (
        <SidePanel
          title={selected.clusterName}
          subtitle={`${selected.environment} · ${selected.clusterGroup} · k8s ${selected.k8sVersion}`}
          onClose={() => setSelectedKey(undefined)}
        >
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            <Chip tone={toned.find((t) => t.cluster.key === selected.key)?.status ?? 'healthy'}>
              {toned.find((t) => t.cluster.key === selected.key)?.status ?? 'healthy'}
            </Chip>
            {selected.cordonedNodes > 0 && <Chip tone="warning">{maintenanceLabel(selected)}</Chip>}
            {selected.isReal ? <Chip tone="accent">Real</Chip> : <SimBadge />}
          </div>

          <PanelSectionHeading>Cluster info</PanelSectionHeading>
          <ColumnBox columns={3}>
            {[
              { label: 'Environment', value: selected.environment },
              { label: 'Cluster group', value: selected.clusterGroup },
              { label: 'Cluster', value: selected.clusterName },
              { label: 'K8s version', value: selected.k8sVersion },
              { label: 'Deployment', value: selected.deployment },
              { label: 'Tags', value: selected.tags.length > 0 ? selected.tags.join(', ') : '—' },
            ].map((row, i) => (
              <div key={row.label} style={{ paddingRight: i % 3 !== 2 ? 16 : 0, paddingLeft: i % 3 !== 0 ? 16 : 0, marginBottom: 10 }}>
                <DetailRow label={row.label} value={row.value} />
              </div>
            ))}
          </ColumnBox>

          <ClusterIssuesList cluster={selected} alerts={selectedAlerts} />

          <PanelSectionHeading>Resource usage</PanelSectionHeading>
          <div style={{ border: `1px solid ${theme.colors.border.weak}`, borderRadius: theme.shape.radius.default, padding: '14px 16px' }}>
            <ResourceUtilizationCell
              rows={[
                {
                  label: 'CPU',
                  pct: selected.cpuTotalCores > 0 ? (selected.cpuUsedCores / selected.cpuTotalCores) * 100 : 0,
                  detail: `${selected.cpuUsedCores.toFixed(2)}/${selected.cpuTotalCores.toFixed(0)} cores`,
                },
                {
                  label: 'Memory',
                  pct: selected.memTotalBytes > 0 ? (selected.memUsedBytes / selected.memTotalBytes) * 100 : 0,
                  detail: `${formatBytes(selected.memUsedBytes)}/${formatBytes(selected.memTotalBytes)}`,
                },
                {
                  label: 'Disk',
                  pct: selected.diskTotalBytes > 0 ? (selected.diskUsedBytes / selected.diskTotalBytes) * 100 : 0,
                  detail: `${formatBytes(selected.diskUsedBytes)}/${formatBytes(selected.diskTotalBytes)}`,
                },
              ]}
            />
          </div>

          <PanelSectionHeading>Fleet counts</PanelSectionHeading>
          <ColumnBox columns={3}>
            <div style={{ paddingRight: 16 }}>
              <DetailRow
                label="Nodes ready"
                value={`${selected.nodesReady}/${selected.nodesTotal}${selected.cordonedNodes > 0 ? ` · ${selected.cordonedNodes} cordoned` : ''}`}
              />
            </div>
            <div style={{ paddingLeft: 16, paddingRight: 16 }}>
              <DetailRow label="Pods running" value={`${selected.podsRunning}/${selected.podsTotal}`} />
            </div>
            <div style={{ paddingLeft: 16 }}>
              <DetailRow label="Pods pending" value={selected.podsPending} />
            </div>
          </ColumnBox>

          <ClusterNodesTable nodes={props.nodes.filter((n) => n.cluster === selected.clusterName)} />

          <PodShareTable pods={props.pods.filter((p) => p.cluster === selected.clusterName)} title="Problematic pods" />
        </SidePanel>
      )}
    </ShellLayout>
  );
}

function EmptyState({ showAll, onShowAll }: { showAll: boolean; onShowAll: () => void }) {
  const theme = useTheme2();
  return (
    <div style={{ padding: '32px 20px', textAlign: 'center', color: theme.colors.text.secondary, fontSize: 13, border: `1px dashed ${theme.colors.border.medium}`, borderRadius: theme.shape.radius.default }}>
      {showAll ? (
        'No clusters match the current filters.'
      ) : (
        <>
          No problematic clusters match the current filters — nice.{' '}
          <button
            onClick={onShowAll}
            style={{ border: 'none', background: 'none', color: theme.colors.text.link, cursor: 'pointer', font: 'inherit', padding: 0, textDecoration: 'underline' }}
          >
            Show all
          </button>{' '}
          to see healthy clusters too.
        </>
      )}
    </div>
  );
}

// Same "real alerts only" pattern as the Nodes/Workloads pages — for the
// real cluster, this is the same live ALERTS{alertstate="firing"} query
// every other page reads; for a simulated cluster, an honest note that
// alerting never evaluates it, rather than a fabricated result.
function ClusterIssuesList({ cluster, alerts }: { cluster: ClusterRow; alerts: ClusterAlertItem[] }) {
  const theme = useTheme2();
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      <PanelSectionHeading>Needs attention</PanelSectionHeading>
      <div style={{ border: `1px solid ${theme.colors.border.weak}`, borderRadius: theme.shape.radius.default, padding: '12px 16px' }}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          {cluster.isReal ? (
            alerts.length === 0 ? (
              <div style={{ display: 'flex', gap: 8, fontSize: 12.5, color: theme.colors.success.main }}>
                <span>✓</span>
                <span>No OpenSearch alerts firing for this cluster.</span>
              </div>
            ) : (
              alerts.map((a, i) => (
                <div key={i} style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12.5, color: theme.colors.text.primary }}>
                    <Chip tone={a.severity}>{a.severity}</Chip>
                    <span style={{ fontFamily: fonts.mono }}>{a.alertname}</span>
                  </div>
                  {ALERT_DESCRIPTIONS[a.alertname] && (
                    <span style={{ fontSize: 11, color: theme.colors.text.secondary, paddingLeft: 2 }}>{ALERT_DESCRIPTIONS[a.alertname]}</span>
                  )}
                </div>
              ))
            )
          ) : (
            <div style={{ fontSize: 11.5, color: theme.colors.text.secondary }}>
              * Alert monitors only evaluate this cluster's own real metrics — not evaluated against the simulated fleet.
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

// Only the unhealthy nodes — same declutter as the fleet-wide Nodes page's
// default "problem-only" view and the DaemonSet coverage table. Row click
// navigates to the Nodes page pre-filtered to that node, so this side
// panel stays a compact troubleshooting summary, not a second copy of the
// Nodes page's own richer detail.
function ClusterNodesTable({ nodes }: { nodes: ClusterNodeItem[] }) {
  const theme = useTheme2();
  const rows = nodes.filter((n) => n.status !== 'healthy').sort((a, b) => (a.status === b.status ? 0 : a.status === 'critical' ? -1 : 1));
  const columns = gridColumns('1.4fr 0.8fr 0.9fr 0.9fr 0.9fr');

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      <PanelSectionHeading>Problematic nodes</PanelSectionHeading>
      <div style={{ border: `1px solid ${theme.colors.border.weak}`, borderRadius: theme.shape.radius.default, padding: '10px 16px' }}>
        {rows.length === 0 ? (
          <div style={{ display: 'flex', gap: 8, fontSize: 12.5, color: theme.colors.success.main }}>
            <span>✓</span>
            <span>All nodes in this cluster are healthy.</span>
          </div>
        ) : (
          <>
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: columns,
                gap: 8,
                fontSize: 10.5,
                textTransform: 'uppercase',
                letterSpacing: '.05em',
                color: theme.colors.text.secondary,
                paddingBottom: 6,
                borderBottom: `1px solid ${theme.colors.border.weak}`,
              }}
            >
              <span>Node</span>
              <span>Status</span>
              <span>CPU</span>
              <span>Memory</span>
              <span>Cordoned</span>
            </div>
            {rows.map((n) => {
              const cpuPct = n.cpuTotal > 0 ? (n.cpuUsed / n.cpuTotal) * 100 : 0;
              const memPct = n.memTotal > 0 ? (n.memUsed / n.memTotal) * 100 : 0;
              return (
                <a
                  key={n.key}
                  href={nodesUrlForSearch(n.key)}
                  style={{
                    display: 'grid',
                    gridTemplateColumns: columns,
                    gap: 8,
                    padding: '7px 0',
                    fontSize: 12,
                    alignItems: 'center',
                    borderBottom: `1px solid ${theme.colors.border.weak}`,
                    color: 'inherit',
                    textDecoration: 'none',
                    cursor: 'pointer',
                  }}
                >
                  <span
                    title={n.key}
                    style={{ fontFamily: fonts.mono, color: theme.colors.text.primary, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}
                  >
                    {n.key}
                  </span>
                  <span>
                    <Chip tone={n.status}>{n.status}</Chip>
                  </span>
                  <span style={{ fontFamily: fonts.mono, color: theme.colors.text.primary }}>{cpuPct.toFixed(0)}%</span>
                  <span style={{ fontFamily: fonts.mono, color: theme.colors.text.primary }}>{memPct.toFixed(0)}%</span>
                  <span>{n.unschedulable ? <Chip tone="warning">Cordoned</Chip> : <span style={{ color: theme.colors.text.disabled }}>—</span>}</span>
                </a>
              );
            })}
          </>
        )}
      </div>
    </div>
  );
}
