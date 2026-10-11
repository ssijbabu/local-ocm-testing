import React, { useEffect, useMemo, useState } from 'react';
import { useTheme2, Combobox } from '@grafana/ui';
import type { ComboboxOption } from '@grafana/ui';
import { locationService } from '@grafana/runtime';
import { ShellLayout } from '../../components/ShellLayout';
import {
  Chip,
  Severity,
  SectionHead,
  SimBadge,
  SimFootnote,
  formatBytes,
  fonts,
  MultiSelectFilter,
  PanelSectionHeading,
  ColumnBox,
  ALERT_DESCRIPTIONS,
  PodShareTable,
  NOISY_SHARE_THRESHOLD,
  NOISY_RESTART_THRESHOLD,
  ResourceUtilizationCell,
  ResourceUtilizationRow,
} from '../../components/kubefleetStyle';
import { HexGrid, HexItem, SidePanel, DetailRow } from '../../components/HexGrid';
import { useAutoRefresh } from '../../utils/useAutoRefresh';

// One pod, real or simulated — real pods come from this single-node
// cluster's actual OTel/kube-state-metrics data; simulated ones are
// fabricated per simulated node across the 50-cluster fake fleet (see
// K8s/simulated-fleet/generate.js), the same source that backs the Nodes
// page's per-node pod table. `phase` is undefined for simulated pods — the
// generator doesn't model pod phase (every fabricated pod is implicitly
// "running"), so this renders an honest "—" rather than a fabricated
// "Running". `cpuRequested`/`memRequested` are undefined for simulated
// pods for the same reason — no per-pod request metric exists there, only
// a per-node aggregate. `workloadType` is resolved from the real owner
// chain (Pod -> ReplicaSet -> Deployment, Pod -> Job -> CronJob, or
// DaemonSet/StatefulSet directly) for real pods, and from a fixed name-
// prefix mapping for simulated pods — see workloadsScene.ts's
// resolveWorkloadType/workloadTypeForSimName for why each approach is used
// on its own side.
export interface PodItem {
  key: string;
  name: string;
  namespace: string;
  node: string;
  environment: string;
  clusterGroup: string;
  cluster: string;
  phase?: string;
  workloadType: string;
  cpuUsed: number;
  memUsedBytes: number;
  restarts: number;
  cpuRequested?: number;
  memRequested?: number;
  isReal: boolean;
}

// A real, currently-firing Prometheus/Grafana alert attributed to one
// specific pod (KubePodCrashLooping, KubePodNotRunning, KubePodResourceHog)
// — see the `alerts` query comment in workloadsScene.ts for why node- and
// deployment-scoped alerts never appear here.
export interface PodAlertItem {
  podKey: string;
  alertname: string;
  severity: 'critical' | 'warning';
}

export interface WorkloadsBodyProps {
  pods: PodItem[];
  alerts: PodAlertItem[];
  loading: boolean;
  onRefresh: () => void;
}

type GroupBy = 'none' | 'environment' | 'clusterGroup' | 'namespace' | 'workloadType' | 'status';
type SortBy = 'name' | 'status';

const GROUP_BY_OPTIONS: Array<ComboboxOption<GroupBy>> = [
  { label: 'No grouping', value: 'none' },
  { label: 'Environment', value: 'environment' },
  { label: 'Cluster group', value: 'clusterGroup' },
  { label: 'Namespace', value: 'namespace' },
  { label: 'Workload type', value: 'workloadType' },
  { label: 'Status', value: 'status' },
];

const SORT_BY_OPTIONS: Array<ComboboxOption<SortBy>> = [
  { label: 'Name', value: 'name' },
  { label: 'Status', value: 'status' },
];

const STATUS_RANK: Record<Severity, number> = { critical: 0, warning: 1, healthy: 2 };

function podKeyForAlert(p: PodItem): string {
  return `${p.namespace}/${p.name}`;
}

// dot | Name | Namespace | Environment | Cluster group | Cluster | Node |
// Phase | Workload type | Resource Utilization (CPU/Memory combined, same
// pattern as the Nodes/Fleet pages' resource cell) | Restarts | Source —
// wider than the viewport once every dimension is added, so the table
// scrolls horizontally (minWidth on both header and rows), same tradeoff
// the Nodes table already makes.
const POD_ROW_COLUMNS = '20px 1.3fr 0.9fr 0.8fr 0.8fr 0.8fr 0.9fr 0.7fr 0.9fr 2.4fr 0.6fr 0.7fr';
const POD_TABLE_MIN_WIDTH = 1340;

// Query-string keys this page reads/writes for filter/group/sort/showAll
// persistence — prefixed (`w_...`) so they can't collide with Grafana's own
// reserved params, or with the Nodes page's own `n_...` keys if both pages'
// state ever needed to coexist in one URL.
const URL_KEYS = {
  search: 'w_q',
  environment: 'w_env',
  clusterGroup: 'w_cg',
  cluster: 'w_cl',
  namespace: 'w_ns',
  workloadType: 'w_wt',
  groupBy: 'w_group',
  sortBy: 'w_sort',
  sortDesc: 'w_desc',
  showAll: 'w_all',
} as const;

function toneForPod(pod: PodItem, alerts: PodAlertItem[], noisy: boolean): Severity {
  if (pod.phase === 'Failed' || pod.phase === 'Unknown') {
    return 'critical';
  }
  if (alerts.some((a) => a.severity === 'critical')) {
    return 'critical';
  }
  if (pod.phase === 'Pending') {
    return 'warning';
  }
  if (alerts.length > 0 || noisy) {
    return 'warning';
  }
  return 'healthy';
}

export function WorkloadsBody(props: WorkloadsBodyProps) {
  const theme = useTheme2();
  const initialParams = locationService.getSearchObject();
  const [search, setSearch] = useState(() => (typeof initialParams[URL_KEYS.search] === 'string' ? (initialParams[URL_KEYS.search] as string) : ''));
  const [environmentFilter, setEnvironmentFilter] = useState<string | null>(() =>
    typeof initialParams[URL_KEYS.environment] === 'string' ? (initialParams[URL_KEYS.environment] as string) : null
  );
  const [clusterGroupFilter, setClusterGroupFilter] = useState<string[]>(() => {
    const raw = initialParams[URL_KEYS.clusterGroup];
    return typeof raw === 'string' && raw.length > 0 ? raw.split(',') : [];
  });
  const [clusterFilter, setClusterFilter] = useState<string | null>(() =>
    typeof initialParams[URL_KEYS.cluster] === 'string' ? (initialParams[URL_KEYS.cluster] as string) : null
  );
  const [namespaceFilter, setNamespaceFilter] = useState<string | null>(() =>
    typeof initialParams[URL_KEYS.namespace] === 'string' ? (initialParams[URL_KEYS.namespace] as string) : null
  );
  const [workloadTypeFilter, setWorkloadTypeFilter] = useState<string | null>(() =>
    typeof initialParams[URL_KEYS.workloadType] === 'string' ? (initialParams[URL_KEYS.workloadType] as string) : null
  );
  const [groupBy, setGroupBy] = useState<GroupBy>(() =>
    typeof initialParams[URL_KEYS.groupBy] === 'string' ? (initialParams[URL_KEYS.groupBy] as GroupBy) : 'environment'
  );
  const [sortBy, setSortBy] = useState<SortBy>(() =>
    typeof initialParams[URL_KEYS.sortBy] === 'string' ? (initialParams[URL_KEYS.sortBy] as SortBy) : 'status'
  );
  const [sortDesc, setSortDesc] = useState(() => initialParams[URL_KEYS.sortDesc] === '1');
  const [selectedKey, setSelectedKey] = useState<string | undefined>(undefined);
  // Defaults to problem-only, same rationale as the Nodes page: with ~585
  // simulated pods plus this cluster's real ones, scanning past hundreds of
  // healthy hexagons to find the handful that aren't isn't a good default.
  const [showAll, setShowAll] = useState(() => initialParams[URL_KEYS.showAll] === '1');
  const { enabled: autoRefresh, setEnabled: setAutoRefresh } = useAutoRefresh(props.onRefresh);
  const shellProps = {
    autoRefreshEnabled: autoRefresh,
    onAutoRefreshChange: setAutoRefresh,
    rightControl: { label: 'Show all', checked: showAll, onChange: setShowAll },
  };

  useEffect(() => {
    locationService.partial(
      {
        [URL_KEYS.search]: search || undefined,
        [URL_KEYS.environment]: environmentFilter || undefined,
        [URL_KEYS.clusterGroup]: clusterGroupFilter.length > 0 ? clusterGroupFilter.join(',') : undefined,
        [URL_KEYS.cluster]: clusterFilter || undefined,
        [URL_KEYS.namespace]: namespaceFilter || undefined,
        [URL_KEYS.workloadType]: workloadTypeFilter || undefined,
        [URL_KEYS.groupBy]: groupBy !== 'environment' ? groupBy : undefined,
        [URL_KEYS.sortBy]: sortBy !== 'status' ? sortBy : undefined,
        [URL_KEYS.sortDesc]: sortDesc ? '1' : undefined,
        [URL_KEYS.showAll]: showAll ? '1' : undefined,
      },
      true
    );
  }, [search, environmentFilter, clusterGroupFilter, clusterFilter, namespaceFilter, workloadTypeFilter, groupBy, sortBy, sortDesc, showAll]);

  const allPods = props.pods;

  // Alerts keyed by pod, and the noisy-neighbor flag computed once across
  // the whole fleet (grouped by each pod's own node) — shared inputs for
  // both the tone computation below and the side panel's own lists.
  const alertsByPod = useMemo(() => {
    const map = new Map<string, PodAlertItem[]>();
    for (const a of props.alerts) {
      const list = map.get(a.podKey) ?? [];
      list.push(a);
      map.set(a.podKey, list);
    }
    return map;
  }, [props.alerts]);

  const noisyKeys = useMemo(() => {
    const totalsByNode = new Map<string, { cpu: number; mem: number }>();
    for (const p of allPods) {
      const t = totalsByNode.get(p.node) ?? { cpu: 0, mem: 0 };
      t.cpu += p.cpuUsed;
      t.mem += p.memUsedBytes;
      totalsByNode.set(p.node, t);
    }
    const set = new Set<string>();
    for (const p of allPods) {
      const t = totalsByNode.get(p.node);
      const cpuShare = t && t.cpu > 0 ? p.cpuUsed / t.cpu : 0;
      const memShare = t && t.mem > 0 ? p.memUsedBytes / t.mem : 0;
      if (cpuShare >= NOISY_SHARE_THRESHOLD || memShare >= NOISY_SHARE_THRESHOLD || p.restarts >= NOISY_RESTART_THRESHOLD) {
        set.add(p.key);
      }
    }
    return set;
  }, [allPods]);

  const toned = useMemo(
    () => allPods.map((p) => ({ pod: p, status: toneForPod(p, alertsByPod.get(podKeyForAlert(p)) ?? [], noisyKeys.has(p.key)) })),
    [allPods, alertsByPod, noisyKeys]
  );

  const environmentOptions = useMemo(
    () => Array.from(new Set(allPods.map((p) => p.environment))).sort().map((e) => ({ label: e, value: e })),
    [allPods]
  );
  const clusterGroupOptions = useMemo(() => {
    const scoped = environmentFilter ? allPods.filter((p) => p.environment === environmentFilter) : allPods;
    return Array.from(new Set(scoped.map((p) => p.clusterGroup))).sort().map((g) => ({ label: g, value: g }));
  }, [allPods, environmentFilter]);
  const clusterOptions = useMemo(() => {
    let scoped = environmentFilter ? allPods.filter((p) => p.environment === environmentFilter) : allPods;
    if (clusterGroupFilter.length > 0) {
      scoped = scoped.filter((p) => clusterGroupFilter.includes(p.clusterGroup));
    }
    const byCluster = new Map<string, PodItem>();
    for (const p of scoped) {
      if (!byCluster.has(p.cluster)) {
        byCluster.set(p.cluster, p);
      }
    }
    return Array.from(byCluster.values())
      .sort((a, b) => a.cluster.localeCompare(b.cluster))
      .map((p) => ({ label: p.cluster, value: p.cluster, group: `${p.environment} / ${p.clusterGroup}` }));
  }, [allPods, environmentFilter, clusterGroupFilter]);
  const namespaceOptions = useMemo(
    () => Array.from(new Set(allPods.map((p) => p.namespace))).sort().map((ns) => ({ label: ns, value: ns })),
    [allPods]
  );
  const workloadTypeOptions = useMemo(
    () => Array.from(new Set(allPods.map((p) => p.workloadType))).sort().map((wt) => ({ label: wt, value: wt })),
    [allPods]
  );

  const filtered = useMemo(
    () =>
      toned.filter(
        ({ pod, status }) =>
          (showAll || status !== 'healthy') &&
          pod.name.toLowerCase().includes(search.toLowerCase()) &&
          (!environmentFilter || pod.environment === environmentFilter) &&
          (clusterGroupFilter.length === 0 || clusterGroupFilter.includes(pod.clusterGroup)) &&
          (!clusterFilter || pod.cluster === clusterFilter) &&
          (!namespaceFilter || pod.namespace === namespaceFilter) &&
          (!workloadTypeFilter || pod.workloadType === workloadTypeFilter)
      ),
    [toned, showAll, search, environmentFilter, clusterGroupFilter, clusterFilter, namespaceFilter, workloadTypeFilter]
  );

  const sorted = useMemo(() => {
    const withDir = (cmp: number) => (sortDesc ? -cmp : cmp);
    return [...filtered].sort((a, b) => {
      switch (sortBy) {
        case 'status':
          return withDir(STATUS_RANK[a.status] - STATUS_RANK[b.status]);
        default:
          return withDir(a.pod.name.localeCompare(b.pod.name));
      }
    });
  }, [filtered, sortBy, sortDesc]);

  const groups = useMemo(() => {
    if (groupBy === 'none') {
      return [{ key: 'all', label: null as string | null, items: sorted }];
    }
    const map = new Map<string, typeof sorted>();
    for (const t of sorted) {
      const key = groupBy === 'status' ? t.status : (t.pod[groupBy] as string);
      const list = map.get(key) ?? [];
      list.push(t);
      map.set(key, list);
    }
    return Array.from(map.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([key, items]) => ({ key, label: key, items }));
  }, [sorted, groupBy]);

  const selected = allPods.find((p) => p.key === selectedKey);
  const selectedAlerts = selected ? alertsByPod.get(podKeyForAlert(selected)) ?? [] : [];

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
        <div style={{ padding: '20px 28px', color: theme.colors.text.secondary, fontSize: 13 }}>Loading workloads…</div>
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
              placeholder="Search pods…"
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
            <Combobox placeholder="Cluster" options={clusterOptions} value={clusterFilter} onChange={(opt) => setClusterFilter(opt?.value ?? null)} isClearable width={20} />
          </div>
          <div style={{ flexShrink: 0 }}>
            <Combobox
              placeholder="Namespace"
              options={namespaceOptions}
              value={namespaceFilter}
              onChange={(opt) => setNamespaceFilter(opt?.value ?? null)}
              isClearable
              width={18}
            />
          </div>
          <div style={{ flexShrink: 0 }}>
            <Combobox
              placeholder="Workload type"
              options={workloadTypeOptions}
              value={workloadTypeFilter}
              onChange={(opt) => setWorkloadTypeFilter(opt?.value ?? null)}
              isClearable
              width={20}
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
            showing <b>{filtered.length}</b> of {allPods.length} pods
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
                {g.label !== null && <SectionHead title={g.label} hint={`${g.items.length} pod${g.items.length === 1 ? '' : 's'}`} />}
                <HexGrid
                  items={g.items.map(
                    ({ pod, status }): HexItem => ({
                      id: pod.key,
                      label:
                        `Pod: ${pod.name}\n` +
                        `Namespace: ${pod.namespace}\n` +
                        `Environment: ${pod.environment}\n` +
                        `Cluster: ${pod.cluster}\n` +
                        `Phase: ${pod.phase ?? '—'}\n` +
                        `Status: ${status}${pod.isReal ? ' (real)' : ' (simulated)'}`,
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

        {/* ── Pod list ───────────────────────────────────────────────── */}
        <div style={{ background: theme.colors.background.primary, border: `1px solid ${theme.colors.border.weak}`, borderRadius: theme.shape.radius.default, padding: '16px 20px' }}>
          <SectionHead title="Pods" hint={`${sorted.length} matching the current filters`} />
          {sorted.length === 0 ? (
            <EmptyState showAll={showAll} onShowAll={() => setShowAll(true)} />
          ) : (
            <div style={{ maxHeight: 480, overflowY: 'auto', overflowX: 'auto' }}>
              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: POD_ROW_COLUMNS,
                  gap: 10,
                  minWidth: POD_TABLE_MIN_WIDTH,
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
                <span>Name</span>
                <span>Namespace</span>
                <span>Environment</span>
                <span>Cluster group</span>
                <span>Cluster</span>
                <span>Node</span>
                <span>Phase</span>
                <span>Workload type</span>
                <span>Resource Utilization</span>
                <span>Restarts</span>
                <span>Source</span>
              </div>
              {sorted.map(({ pod, status }) => (
                <div
                  key={pod.key}
                  onClick={() => setSelectedKey(pod.key)}
                  style={{
                    display: 'grid',
                    gridTemplateColumns: POD_ROW_COLUMNS,
                    gap: 10,
                    minWidth: POD_TABLE_MIN_WIDTH,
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
                    title={pod.name}
                    style={{ fontFamily: fonts.mono, color: theme.colors.text.primary, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}
                  >
                    {pod.name}
                  </span>
                  <span style={{ color: theme.colors.text.secondary, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{pod.namespace}</span>
                  <span style={{ color: theme.colors.text.secondary }}>{pod.environment}</span>
                  <span style={{ color: theme.colors.text.secondary }}>{pod.clusterGroup}</span>
                  <span style={{ color: theme.colors.text.secondary, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{pod.cluster}</span>
                  <span style={{ color: theme.colors.text.secondary, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{pod.node}</span>
                  <span style={{ color: theme.colors.text.secondary }}>{pod.phase ?? '—'}</span>
                  <span style={{ color: theme.colors.text.secondary }}>{pod.workloadType}</span>
                  <ResourceUtilizationCell rows={podUtilizationRows(pod)} />
                  <span style={{ fontFamily: fonts.mono, color: pod.restarts >= NOISY_RESTART_THRESHOLD ? theme.colors.error.main : theme.colors.text.primary }}>
                    {Math.round(pod.restarts)}
                  </span>
                  {pod.isReal ? <Chip tone="accent">Real</Chip> : <SimBadge />}
                </div>
              ))}
            </div>
          )}
        </div>

        <SimFootnote />
      </div>

      {selected && (
        <SidePanel
          title={selected.name}
          subtitle={`${selected.cluster} · ${selected.environment} · ${selected.namespace}`}
          onClose={() => setSelectedKey(undefined)}
        >
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            <Chip tone={toned.find((t) => t.pod.key === selected.key)?.status ?? 'healthy'}>{selected.phase ?? (selected.isReal ? 'Unknown' : '—')}</Chip>
            {selected.isReal ? <Chip tone="accent">Real</Chip> : <SimBadge />}
            {noisyKeys.has(selected.key) && <Chip tone="warning">Noisy neighbor</Chip>}
          </div>

          <PanelSectionHeading>Pod info</PanelSectionHeading>
          <ColumnBox columns={3}>
            {[
              { label: 'Namespace', value: selected.namespace },
              { label: 'Node', value: selected.node },
              { label: 'Environment', value: selected.environment },
              { label: 'Cluster group', value: selected.clusterGroup },
              { label: 'Cluster', value: selected.cluster },
              { label: 'Phase', value: selected.phase ?? '—' },
              { label: 'Workload type', value: selected.workloadType },
            ].map((row, i) => (
              <div key={row.label} style={{ paddingRight: i % 3 !== 2 ? 16 : 0, paddingLeft: i % 3 !== 0 ? 16 : 0, marginBottom: 10 }}>
                <DetailRow label={row.label} value={row.value} />
              </div>
            ))}
          </ColumnBox>

          <PodIssuesList pod={selected} alerts={selectedAlerts} />

          <PanelSectionHeading>Resource usage</PanelSectionHeading>
          <ColumnBox columns={2}>
            <div style={{ paddingRight: 16 }}>
              <PodResourceDetail label="CPU" used={selected.cpuUsed} requested={selected.cpuRequested} formatValue={(v) => `${v.toFixed(3)} cores`} />
            </div>
            <div style={{ paddingLeft: 16 }}>
              <PodResourceDetail label="Memory" used={selected.memUsedBytes} requested={selected.memRequested} formatValue={(v) => formatBytes(v)} />
            </div>
          </ColumnBox>

          <PodShareTable
            pods={allPods.filter((p) => p.node === selected.node && p.key !== selected.key)}
            title="Other pods on this node"
            onSelect={(p) => setSelectedKey(p.key)}
          />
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
        'No pods match the current filters.'
      ) : (
        <>
          No problematic pods match the current filters — nice.{' '}
          <button
            onClick={onShowAll}
            style={{ border: 'none', background: 'none', color: theme.colors.text.link, cursor: 'pointer', font: 'inherit', padding: 0, textDecoration: 'underline' }}
          >
            Show all
          </button>{' '}
          to see healthy pods too.
        </>
      )}
    </div>
  );
}

// Feeds the main table's merged CPU+Memory cell — same combined-column
// treatment as the Nodes/Fleet pages' "Resource Utilization" column, with
// "pct" defined as used/requested (not used/node-capacity, which a pod
// doesn't have) so a pod bursting past its own reservation (Scenario B —
// the same overage the node-level KubeNodeCPUOvercommitted/
// KubeNodeMemoryOvercommitted alerts watch for) shows up the same way a
// node's own over-85%-of-capacity row would: red, with the true percentage
// in the label even past 100%. Simulated pods have no per-pod request
// metric (see the PodItem doc comment above) — pct is left undefined
// there, rendering an honest "—" instead of fabricating a comparison.
function podUtilizationRows(pod: PodItem): ResourceUtilizationRow[] {
  const cpuPct = pod.cpuRequested !== undefined && pod.cpuRequested > 0 ? (pod.cpuUsed / pod.cpuRequested) * 100 : undefined;
  const memPct = pod.memRequested !== undefined && pod.memRequested > 0 ? (pod.memUsedBytes / pod.memRequested) * 100 : undefined;
  return [
    {
      label: 'CPU',
      pct: cpuPct,
      detail: pod.cpuRequested !== undefined ? `${pod.cpuUsed.toFixed(2)}/${pod.cpuRequested.toFixed(2)} cores` : `${pod.cpuUsed.toFixed(2)} cores`,
    },
    {
      label: 'Memory',
      pct: memPct,
      detail: pod.memRequested !== undefined ? `${formatBytes(pod.memUsedBytes)}/${formatBytes(pod.memRequested)}` : formatBytes(pod.memUsedBytes),
    },
  ];
}

// Side-panel version of the same used(/requested) pair — a labeled row
// instead of a bare stacked cell, matching the panel's DetailRow style.
function PodResourceDetail({ label, used, requested, formatValue }: { label: string; used: number; requested?: number; formatValue: (n: number) => string }) {
  const theme = useTheme2();
  const overRequest = requested !== undefined && requested > 0 && used > requested;
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
      <span style={{ fontSize: 11.5, color: theme.colors.text.secondary }}>{label}</span>
      <span style={{ fontFamily: fonts.mono, fontSize: 13, color: overRequest ? theme.colors.warning.text : theme.colors.text.primary }}>{formatValue(used)} used</span>
      <span style={{ fontFamily: fonts.mono, fontSize: 11, color: theme.colors.text.secondary }}>
        {requested !== undefined ? `${formatValue(requested)} requested` : 'no request data (simulated)'}
      </span>
    </div>
  );
}

// Same "real alerts only" pattern as the Nodes page's NodeIssuesList — for
// a real pod, this is a filtered slice of the same ALERTS{alertstate="firing"}
// query; for a simulated pod, an honest note that alerting never evaluates
// it, rather than a fabricated result.
function PodIssuesList({ pod, alerts }: { pod: PodItem; alerts: PodAlertItem[] }) {
  const theme = useTheme2();
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      <PanelSectionHeading>Needs attention</PanelSectionHeading>
      <div style={{ border: `1px solid ${theme.colors.border.weak}`, borderRadius: theme.shape.radius.default, padding: '12px 16px' }}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          {pod.isReal ? (
            alerts.length === 0 ? (
              <div style={{ display: 'flex', gap: 8, fontSize: 12.5, color: theme.colors.success.main }}>
                <span>✓</span>
                <span>No Grafana alerts firing for this pod.</span>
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
              * Grafana alerting rules only evaluate this cluster's real pods — not evaluated against the simulated fleet.
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
