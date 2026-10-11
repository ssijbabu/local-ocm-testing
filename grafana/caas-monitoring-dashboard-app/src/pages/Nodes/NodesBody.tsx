import React, { useEffect, useMemo, useState } from 'react';
import { useTheme2, Combobox } from '@grafana/ui';
import type { ComboboxOption } from '@grafana/ui';
import { locationService } from '@grafana/runtime';
import { ShellLayout } from '../../components/ShellLayout';
import {
  Chip,
  ReqUsedBar,
  ResourceUtilizationCell,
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
} from '../../components/kubefleetStyle';
import { HexGrid, HexItem, SidePanel, DetailRow } from '../../components/HexGrid';

export interface NodeItem {
  key: string;
  name: string;
  status: Severity;
  role: string;
  k8sVersion: string;
  osImage: string;
  containerRuntimeVersion: string;
  cpuUsed: number;
  cpuTotal: number;
  cpuRequested: number;
  memUsed: number;
  memTotal: number;
  memRequested: number;
  diskUsed: number;
  diskTotal: number;
  diskRequested: number;
  environment: string;
  clusterGroup: string;
  cluster: string;
  isReal: boolean;
  // Real-only extra detail — undefined for simulated nodes.
  unschedulable?: boolean;
  pressureConditions?: string[];
}

// One column of the coverage table — either one of this cluster's 3 real
// DaemonSets, or one of the 16 fabricated tools simulated for the fake
// fleet (see K8s/simulated-fleet/generate.js). A column only has coverage
// data for nodes on its own side of that divide — a real DaemonSet was
// never deployed onto the simulated fleet's fake nodes, and vice versa —
// so `daemonsetCoverage` only has entries for real-column×real-node and
// simulated-column×simulated-node pairs; the other two combinations render
// as "not applicable" rather than a fabricated tick/cross.
export interface DaemonSetColumn {
  namespace: string;
  name: string;
  isReal: boolean;
}

// One pod running on one node — real pods come from this single-node
// cluster's actual kube-state-metrics/cadvisor data; simulated ones are
// fabricated per simulated node (see K8s/simulated-fleet/generate.js),
// generated so their usage sums roughly back to that node's own
// cpuUsed/memUsedBytes, with one pod on most nodes deliberately weighted
// to consume a disproportionate share — a stand-in "noisy neighbor" to
// demonstrate the flag, the same way the rest of the simulated fleet
// stands in for real variety this one local cluster can't produce.
export interface PodItem {
  node: string;
  name: string;
  namespace: string;
  cpuUsed: number;
  memUsedBytes: number;
  restarts: number;
  isReal: boolean;
}

// A real, currently-firing Prometheus/Grafana alert (the same 3 rules the
// Alerts page reads: KubeNodeNotReady, KubePodCrashLooping,
// KubeDeploymentReplicasMismatch) — none of these rules evaluate
// simulated_* metrics, so every firing instance is attributed to the one
// real node (see the comment on the `alerts` query in nodesScene.ts).
export interface NodeAlertItem {
  node: string;
  alertname: string;
  severity: 'critical' | 'warning';
  target?: string;
}

export interface NodesBodyProps {
  nodes: NodeItem[];
  daemonsetColumns: DaemonSetColumn[];
  daemonsetCoverage: Record<string, boolean>;
  pods: PodItem[];
  alerts: NodeAlertItem[];
  loading: boolean;
}

type GroupBy = 'none' | 'environment' | 'clusterGroup' | 'role' | 'status' | 'maintenance';
type SortBy = 'name' | 'status';

const GROUP_BY_OPTIONS: Array<ComboboxOption<GroupBy>> = [
  { label: 'No grouping', value: 'none' },
  { label: 'Environment', value: 'environment' },
  { label: 'Cluster group', value: 'clusterGroup' },
  { label: 'Role', value: 'role' },
  { label: 'Status', value: 'status' },
  { label: 'Maintenance', value: 'maintenance' },
];

const SORT_BY_OPTIONS: Array<ComboboxOption<SortBy>> = [
  { label: 'Name', value: 'name' },
  { label: 'Status', value: 'status' },
];

const STATUS_RANK: Record<Severity, number> = { critical: 0, warning: 1, healthy: 2 };

function cpuPct(n: NodeItem) {
  return n.cpuTotal > 0 ? (n.cpuUsed / n.cpuTotal) * 100 : 0;
}
function memPct(n: NodeItem) {
  return n.memTotal > 0 ? (n.memUsed / n.memTotal) * 100 : 0;
}
function diskPct(n: NodeItem) {
  return n.diskTotal > 0 ? (n.diskUsed / n.diskTotal) * 100 : 0;
}

// dot | Name | Environment | Cluster group | Cluster | Role | Runtime |
// Kubelet version | Resource utilization (CPU/Mem/Disk combined, same
// pattern as the Fleet/Overview page's per-cluster cell) | Maintenance |
// Source — wider than the viewport once Runtime/Kubelet/the resource cell
// are added, so the table scrolls horizontally (minWidth on both header
// and rows) rather than cramming everything unreadably narrow.
const NODE_ROW_COLUMNS = '20px 1.2fr 0.85fr 0.85fr 0.85fr 0.7fr 1.1fr 0.8fr 2.6fr 0.8fr 0.7fr';
const NODE_TABLE_MIN_WIDTH = 1280;

// Query-string keys this page reads/writes for filter/group/sort/showAll
// persistence — prefixed (`n_...`) so they can't collide with Grafana's own
// reserved params (from/to/orgId/var-*/...) if this page's URL is ever
// shared or bookmarked alongside others.
const URL_KEYS = {
  search: 'n_q',
  environment: 'n_env',
  clusterGroup: 'n_cg',
  cluster: 'n_cl',
  groupBy: 'n_group',
  sortBy: 'n_sort',
  sortDesc: 'n_desc',
  showAll: 'n_all',
} as const;

export function NodesBody(props: NodesBodyProps) {
  const theme = useTheme2();
  // Read once for the initial render — these are lazy useState initializers,
  // so this only ever runs on mount, not on every render.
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
  const [groupBy, setGroupBy] = useState<GroupBy>(() =>
    typeof initialParams[URL_KEYS.groupBy] === 'string' ? (initialParams[URL_KEYS.groupBy] as GroupBy) : 'environment'
  );
  const [sortBy, setSortBy] = useState<SortBy>(() =>
    typeof initialParams[URL_KEYS.sortBy] === 'string' ? (initialParams[URL_KEYS.sortBy] as SortBy) : 'status'
  );
  const [sortDesc, setSortDesc] = useState(() => initialParams[URL_KEYS.sortDesc] === '1');
  const [selectedKey, setSelectedKey] = useState<string | undefined>(undefined);
  // Defaults to problem-only: a healthy fleet shouldn't need scanning past
  // 130 green hexagons to find the 3 that aren't. "Show all" opts back in.
  const [showAll, setShowAll] = useState(() => initialParams[URL_KEYS.showAll] === '1');
  const shellProps = { rightControl: { label: 'Show all', checked: showAll, onChange: setShowAll } };

  // Keep the URL in sync with every filter/group/sort/showAll change (not
  // just on unmount) so a mid-session refresh — not just a bookmark —
  // restores exactly what was on screen. `replace: true` so toggling a
  // filter doesn't spam the browser back button with one history entry per
  // keystroke. Values matching the default are omitted entirely rather
  // than written as their literal default, keeping the URL clean when
  // nothing's actually been changed from the defaults.
  useEffect(() => {
    locationService.partial(
      {
        [URL_KEYS.search]: search || undefined,
        [URL_KEYS.environment]: environmentFilter || undefined,
        [URL_KEYS.clusterGroup]: clusterGroupFilter.length > 0 ? clusterGroupFilter.join(',') : undefined,
        [URL_KEYS.cluster]: clusterFilter || undefined,
        [URL_KEYS.groupBy]: groupBy !== 'environment' ? groupBy : undefined,
        [URL_KEYS.sortBy]: sortBy !== 'status' ? sortBy : undefined,
        [URL_KEYS.sortDesc]: sortDesc ? '1' : undefined,
        [URL_KEYS.showAll]: showAll ? '1' : undefined,
      },
      true
    );
  }, [search, environmentFilter, clusterGroupFilter, clusterFilter, groupBy, sortBy, sortDesc, showAll]);

  // props.nodes already carries both the real node(s) from this cluster and
  // the 50-cluster simulated fleet merged together — nodesScene.ts queries
  // both from Prometheus (the simulated_* metrics are a real scrape target,
  // see K8s/simulated-fleet/) and joins them the same way. Every simulated
  // row carries isReal: false and gets a SimBadge wherever it's displayed
  // individually.
  const allNodes = props.nodes;

  // Hierarchical, but not strictly cascading — each filter narrows the
  // others' option lists, but any one of them can be picked directly
  // without first setting the ones "above" it.
  const environmentOptions = useMemo(
    () => Array.from(new Set(allNodes.map((n) => n.environment))).sort().map((e) => ({ label: e, value: e })),
    [allNodes]
  );
  const clusterGroupOptions = useMemo(() => {
    const scoped = environmentFilter ? allNodes.filter((n) => n.environment === environmentFilter) : allNodes;
    return Array.from(new Set(scoped.map((n) => n.clusterGroup))).sort().map((g) => ({ label: g, value: g }));
  }, [allNodes, environmentFilter]);
  const clusterOptions = useMemo(() => {
    let scoped = environmentFilter ? allNodes.filter((n) => n.environment === environmentFilter) : allNodes;
    if (clusterGroupFilter.length > 0) {
      scoped = scoped.filter((n) => clusterGroupFilter.includes(n.clusterGroup));
    }
    const byCluster = new Map<string, NodeItem>();
    for (const n of scoped) {
      if (!byCluster.has(n.cluster)) {
        byCluster.set(n.cluster, n);
      }
    }
    return Array.from(byCluster.values())
      .sort((a, b) => a.cluster.localeCompare(b.cluster))
      .map((n) => ({ label: n.cluster, value: n.cluster, group: `${n.environment} / ${n.clusterGroup}` }));
  }, [allNodes, environmentFilter, clusterGroupFilter]);

  const filtered = useMemo(
    () =>
      allNodes.filter(
        (n) =>
          (showAll || n.status !== 'healthy') &&
          n.name.toLowerCase().includes(search.toLowerCase()) &&
          (!environmentFilter || n.environment === environmentFilter) &&
          (clusterGroupFilter.length === 0 || clusterGroupFilter.includes(n.clusterGroup)) &&
          (!clusterFilter || n.cluster === clusterFilter)
      ),
    [allNodes, showAll, search, environmentFilter, clusterGroupFilter, clusterFilter]
  );

  const sorted = useMemo(() => {
    const withDir = (cmp: number) => (sortDesc ? -cmp : cmp);
    return [...filtered].sort((a, b) => {
      switch (sortBy) {
        case 'status':
          return withDir(STATUS_RANK[a.status] - STATUS_RANK[b.status]);
        default:
          return withDir(a.name.localeCompare(b.name));
      }
    });
  }, [filtered, sortBy, sortDesc]);

  const groups = useMemo(() => {
    if (groupBy === 'none') {
      return [{ key: 'all', label: null as string | null, items: sorted }];
    }
    const map = new Map<string, NodeItem[]>();
    for (const n of sorted) {
      const key = groupBy === 'status' ? n.status : groupBy === 'maintenance' ? (n.unschedulable ? 'Cordoned' : 'Schedulable') : (n[groupBy] as string);
      const list = map.get(key) ?? [];
      list.push(n);
      map.set(key, list);
    }
    return Array.from(map.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([key, items]) => ({ key, label: key, items }));
  }, [sorted, groupBy]);

  const selected = allNodes.find((n) => n.key === selectedKey);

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
        <div style={{ padding: '20px 28px', color: theme.colors.text.secondary, fontSize: 13 }}>Loading nodes…</div>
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
              placeholder="Search nodes…"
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
            <MultiSelectFilter
              placeholder="Cluster group"
              options={clusterGroupOptions}
              value={clusterGroupFilter}
              onChange={setClusterGroupFilter}
              width={180}
            />
          </div>
          <div style={{ flexShrink: 0 }}>
            <Combobox
              placeholder="Cluster"
              options={clusterOptions}
              value={clusterFilter}
              onChange={(opt) => setClusterFilter(opt?.value ?? null)}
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
            showing <b>{filtered.length}</b> of {allNodes.length} nodes
          </span>
        </div>

        {/* ── Hex grid, one fixed-height column per group ───────────────
            Groups sit side by side (not stacked as full-width sections) —
            each group's own card is a column, and the hex row inside it
            shrinks to fit that column's (narrower) width. */}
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
              {g.label !== null && <SectionHead title={g.label} hint={`${g.items.length} node${g.items.length === 1 ? '' : 's'}`} />}
              <HexGrid
                items={g.items.map(
                  (n): HexItem => ({
                    id: n.key,
                    label:
                      `Node: ${n.name}\n` +
                      `Environment: ${n.environment}\n` +
                      `Cluster group: ${n.clusterGroup}\n` +
                      `Cluster: ${n.cluster}\n` +
                      `Status: ${n.status}${n.isReal ? ' (real)' : ' (simulated)'}` +
                      (n.unschedulable ? '\nCordoned (in maintenance)' : ''),
                    tone: n.status,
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

        {/* ── Node list ──────────────────────────────────────────────── */}
        <div
          style={{
            background: theme.colors.background.primary,
            border: `1px solid ${theme.colors.border.weak}`,
            borderRadius: theme.shape.radius.default,
            padding: '16px 20px',
          }}
        >
          <SectionHead title="Nodes" hint={`${sorted.length} matching the current filters`} />
          {sorted.length === 0 ? (
            <EmptyState showAll={showAll} onShowAll={() => setShowAll(true)} />
          ) : (
          <div style={{ maxHeight: 480, overflowY: 'auto', overflowX: 'auto' }}>
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: NODE_ROW_COLUMNS,
                gap: 10,
                minWidth: NODE_TABLE_MIN_WIDTH,
                fontSize: 10.5,
                textTransform: 'uppercase',
                letterSpacing: '.06em',
                color: theme.colors.text.secondary,
                paddingBottom: 6,
                borderBottom: `1px solid ${theme.colors.border.weak}`,
                position: 'sticky',
                top: 0,
                // Without an explicit z-index, this sticky header and a
                // scrolled-under row's positioned children (ReqUsedBar's
                // request-marker tick is `position: absolute`) sit at the
                // same implicit stacking level — later-in-DOM elements
                // (every row comes after the header) win ties at that
                // level and painted on TOP of the header once scrolled
                // underneath it, instead of being hidden behind it.
                zIndex: 1,
                background: theme.colors.background.primary,
              }}
            >
              <span />
              <span>Name</span>
              <span>Environment</span>
              <span>Cluster group</span>
              <span>Cluster</span>
              <span>Role</span>
              <span>Runtime</span>
              <span>Kubelet version</span>
              <span>Resource Utilization</span>
              <span>Maintenance</span>
              <span>Source</span>
            </div>
            {sorted.map((n) => (
              <div
                key={n.key}
                onClick={() => setSelectedKey(n.key)}
                style={{
                  display: 'grid',
                  gridTemplateColumns: NODE_ROW_COLUMNS,
                  gap: 10,
                  minWidth: NODE_TABLE_MIN_WIDTH,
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
                    background:
                      n.status === 'critical' ? theme.colors.error.main : n.status === 'warning' ? theme.colors.warning.main : theme.colors.success.main,
                  }}
                />
                <span style={{ fontFamily: fonts.mono, color: theme.colors.text.primary }}>{n.name}</span>
                <span style={{ color: theme.colors.text.secondary }}>{n.environment}</span>
                <span style={{ color: theme.colors.text.secondary }}>{n.clusterGroup}</span>
                <span style={{ color: theme.colors.text.secondary }}>{n.cluster}</span>
                <span style={{ color: theme.colors.text.secondary }}>{n.role}</span>
                <span
                  title={n.containerRuntimeVersion}
                  style={{ fontFamily: fonts.mono, color: theme.colors.text.primary, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}
                >
                  {n.containerRuntimeVersion}
                </span>
                <span style={{ fontFamily: fonts.mono, color: theme.colors.text.primary }}>{n.k8sVersion}</span>
                <ResourceUtilizationCell
                  rows={[
                    {
                      label: 'CPU',
                      pct: cpuPct(n),
                      detail: `${n.cpuUsed.toFixed(2)}/${n.cpuTotal.toFixed(0)} cores`,
                      reqPct: n.cpuTotal > 0 ? Math.min(100, (n.cpuRequested / n.cpuTotal) * 100) : 0,
                    },
                    {
                      label: 'Memory',
                      pct: memPct(n),
                      detail: `${formatBytes(n.memUsed)}/${formatBytes(n.memTotal)}`,
                      reqPct: n.memTotal > 0 ? Math.min(100, (n.memRequested / n.memTotal) * 100) : 0,
                    },
                    {
                      label: 'Disk',
                      pct: diskPct(n),
                      detail: `${formatBytes(n.diskUsed)}/${formatBytes(n.diskTotal)}`,
                      reqPct: n.diskTotal > 0 ? Math.min(100, (n.diskRequested / n.diskTotal) * 100) : 0,
                    },
                  ]}
                />
                {n.unschedulable ? <Chip tone="warning">Cordoned</Chip> : <span style={{ color: theme.colors.text.disabled }}>—</span>}
                {n.isReal ? <Chip tone="accent">Real</Chip> : <SimBadge />}
              </div>
            ))}
          </div>
          )}
        </div>

        <DaemonSetCoverageTable columns={props.daemonsetColumns} coverage={props.daemonsetCoverage} nodes={sorted} onSelect={setSelectedKey} />

        <SimFootnote />
      </div>

      {selected && (
        <SidePanel
          title={selected.name}
          subtitle={`${selected.cluster} · ${selected.environment} · k8s ${selected.k8sVersion}`}
          onClose={() => setSelectedKey(undefined)}
        >
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            <Chip tone={selected.status}>{selected.status}</Chip>
            {selected.isReal ? <Chip tone="accent">Real</Chip> : <SimBadge />}
            {selected.unschedulable && <Chip tone="warning">Cordoned</Chip>}
            {(selected.pressureConditions ?? []).map((c) => (
              <Chip key={c} tone="warning">
                {c}
              </Chip>
            ))}
          </div>
          <PanelSectionHeading>Cluster info</PanelSectionHeading>
          <ColumnBox columns={3}>
            {[
              { label: 'Environment', value: selected.environment },
              { label: 'Cluster group', value: selected.clusterGroup },
              { label: 'Cluster', value: selected.cluster },
              { label: 'Role', value: selected.role },
              { label: 'Kubelet version', value: selected.k8sVersion },
              { label: 'Container runtime', value: selected.containerRuntimeVersion },
              { label: 'OS image', value: selected.osImage },
            ].map((row, i) => (
              <div key={row.label} style={{ paddingRight: i % 3 !== 2 ? 16 : 0, paddingLeft: i % 3 !== 0 ? 16 : 0, marginBottom: 10 }}>
                <DetailRow label={row.label} value={row.value} />
              </div>
            ))}
          </ColumnBox>

          <NodeIssuesList node={selected} alerts={props.alerts.filter((a) => a.node === selected.key)} />

          <PanelSectionHeading>Resource usage</PanelSectionHeading>
          <ColumnBox columns={3}>
            <div style={{ paddingRight: 16 }}>
              <ReqUsedBar
                fullWidth
                label="CPU"
                used={selected.cpuUsed}
                requested={selected.cpuRequested}
                total={selected.cpuTotal}
                formatValue={(v) => `${v.toFixed(2)} cores`}
              />
            </div>
            <div style={{ paddingLeft: 16, paddingRight: 16 }}>
              <ReqUsedBar
                fullWidth
                label="Memory"
                used={selected.memUsed}
                requested={selected.memRequested}
                total={selected.memTotal}
                formatValue={(v) => formatBytes(v)}
              />
            </div>
            <div style={{ paddingLeft: 16 }}>
              <ReqUsedBar
                fullWidth
                label="Disk"
                used={selected.diskUsed}
                requested={selected.diskRequested}
                total={selected.diskTotal}
                formatValue={(v) => formatBytes(v)}
              />
            </div>
          </ColumnBox>

          <PodShareTable pods={props.pods.filter((p) => p.node === selected.key)} title="Pods on this node" />

          <NodeDaemonSetChecklist node={selected} columns={props.daemonsetColumns} coverage={props.daemonsetCoverage} />
        </SidePanel>
      )}
    </ShellLayout>
  );
}

function EmptyState({ showAll, onShowAll }: { showAll: boolean; onShowAll: () => void }) {
  const theme = useTheme2();
  return (
    <div
      style={{
        padding: '32px 20px',
        textAlign: 'center',
        color: theme.colors.text.secondary,
        fontSize: 13,
        border: `1px dashed ${theme.colors.border.medium}`,
        borderRadius: theme.shape.radius.default,
      }}
    >
      {showAll ? (
        'No nodes match the current filters.'
      ) : (
        <>
          No problematic nodes match the current filters — nice.{' '}
          <button
            onClick={onShowAll}
            style={{
              border: 'none',
              background: 'none',
              color: theme.colors.text.link,
              cursor: 'pointer',
              font: 'inherit',
              padding: 0,
              textDecoration: 'underline',
            }}
          >
            Show all
          </button>{' '}
          to see healthy nodes too.
        </>
      )}
    </div>
  );
}

// Same coverage data as the fleet-wide DaemonSetCoverageTable below, scoped
// down to just the columns applicable to this one node (real DaemonSets for
// a real node, simulated tools for a simulated one) — the "per node" half
// of the coverage picture, for whichever node is currently open.
function NodeDaemonSetChecklist({
  node,
  columns,
  coverage,
}: {
  node: NodeItem;
  columns: DaemonSetColumn[];
  coverage: Record<string, boolean>;
}) {
  const theme = useTheme2();
  const applicable = columns.filter((c) => c.isReal === node.isReal);
  if (applicable.length === 0) {
    return null;
  }
  // Same declutter as the fleet-wide table below — this list's job is to
  // name the exceptions, not restate every scheduled DaemonSet as "fine."
  const missing = applicable.filter((c) => coverage[`${node.key}|${c.namespace}/${c.name}`] === false);
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      <PanelSectionHeading>DaemonSet coverage</PanelSectionHeading>
      <div
        style={{
          display: 'flex',
          flexDirection: 'column',
          gap: 2,
          border: `1px solid ${theme.colors.border.weak}`,
          borderRadius: theme.shape.radius.default,
          padding: '10px 16px',
        }}
      >
        {missing.length === 0 ? (
          <div style={{ display: 'flex', gap: 8, fontSize: 12.5, color: theme.colors.success.main }}>
            <span>✓</span>
            <span>All {applicable.length} DaemonSets scheduled on this node.</span>
          </div>
        ) : (
          missing.map((c) => (
            <div key={`${c.namespace}/${c.name}`} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 12 }}>
              <span title={`${c.namespace}/${c.name}`} style={{ fontFamily: fonts.mono, color: theme.colors.text.primary }}>
                {c.name}
                {!c.isReal && '*'}
              </span>
              <span style={{ color: theme.colors.error.main, fontWeight: 700, whiteSpace: 'nowrap' }}>✕ Missing</span>
            </div>
          ))
        )}
      </div>
    </div>
  );
}

// Pulls together every signal already computed elsewhere on this node
// (status, cordon, pressure conditions, request-vs-used on all three
// resources, missing DaemonSets) into one plain-language triage list —
// the answer to "what specifically is wrong with this node," instead of
// making someone read four separate widgets and do that math themselves.
function NodeIssuesList({ node, alerts }: { node: NodeItem; alerts: NodeAlertItem[] }) {
  const theme = useTheme2();

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      <PanelSectionHeading>Needs attention</PanelSectionHeading>
      <div style={{ border: `1px solid ${theme.colors.border.weak}`, borderRadius: theme.shape.radius.default, padding: '12px 16px' }}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          {node.isReal ? (
            alerts.length === 0 ? (
              <div style={{ display: 'flex', gap: 8, fontSize: 12.5, color: theme.colors.success.main }}>
                <span>✓</span>
                <span>No Grafana alerts firing for this node.</span>
              </div>
            ) : (
              alerts.map((a, i) => (
                <div key={i} style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12.5, color: theme.colors.text.primary }}>
                    <Chip tone={a.severity}>{a.severity}</Chip>
                    <span style={{ fontFamily: fonts.mono }}>{a.alertname}</span>
                    {a.target && <span style={{ color: theme.colors.text.secondary }}>— {a.target}</span>}
                  </div>
                  {ALERT_DESCRIPTIONS[a.alertname] && (
                    <span style={{ fontSize: 11, color: theme.colors.text.secondary, paddingLeft: 2 }}>{ALERT_DESCRIPTIONS[a.alertname]}</span>
                  )}
                </div>
              ))
            )
          ) : (
            <div style={{ fontSize: 11.5, color: theme.colors.text.secondary }}>
              * Grafana alerting rules only evaluate this cluster's real metrics — not evaluated against the simulated fleet.
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

// Shares `sorted` (search/environment/cluster-group/cluster/status-filtered
// and sorted) with the hex grid and "All nodes" table above, so it reflects
// the same view instead of always dumping the full 130-node fleet.
function DaemonSetCoverageTable({
  columns,
  coverage,
  nodes,
  onSelect,
}: {
  columns: DaemonSetColumn[];
  coverage: Record<string, boolean>;
  nodes: NodeItem[];
  onSelect: (key: string) => void;
}) {
  const theme = useTheme2();
  if (columns.length === 0 || nodes.length === 0) {
    return null;
  }
  // Past 5 columns a horizontal DaemonSet name no longer fits without
  // forcing the table absurdly wide — angle the header text instead.
  const angled = columns.length > 5;
  const realCount = columns.filter((c) => c.isReal).length;

  return (
    <div
      style={{
        background: theme.colors.background.primary,
        border: `1px solid ${theme.colors.border.weak}`,
        borderRadius: theme.shape.radius.default,
        padding: '16px 20px',
      }}
    >
      <SectionHead
        title="DaemonSet coverage"
        hint={`${realCount} real + ${columns.length - realCount} simulated tools × ${nodes.length} nodes`}
      />
      <div style={{ display: 'flex', gap: 14, alignItems: 'center', marginBottom: 8 }}>
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: 11, color: theme.colors.text.secondary }}>
          <span style={{ width: 14, height: 3, borderRadius: 2, background: theme.colors.info.main, display: 'inline-block' }} />
          Real DaemonSet
        </span>
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: 11, color: theme.colors.text.secondary }}>
          <span
            style={{
              width: 14,
              height: 0,
              borderTop: `3px dashed ${theme.colors.text.secondary}`,
              display: 'inline-block',
            }}
          />
          Simulated tool
        </span>
      </div>
      <div style={{ overflow: 'auto', maxHeight: 480 }}>
        <table style={{ borderCollapse: 'collapse', fontSize: 12, width: '100%', tableLayout: 'fixed' }}>
          <colgroup>
            <col style={{ width: 170 }} />
            {columns.map((c) => (
              <col key={`${c.namespace}/${c.name}`} style={{ width: angled ? 38 : 110 }} />
            ))}
          </colgroup>
          <thead>
            <tr>
              <th
                style={{
                  position: 'sticky',
                  top: 0,
                  left: 0,
                  zIndex: 2,
                  background: theme.colors.background.primary,
                  textAlign: 'left',
                  padding: '0 10px 8px 0',
                  fontSize: 10.5,
                  textTransform: 'uppercase',
                  letterSpacing: '.06em',
                  color: theme.colors.text.secondary,
                  borderBottom: `1px solid ${theme.colors.border.weak}`,
                  verticalAlign: 'bottom',
                }}
              >
                Node
              </th>
              {columns.map((c) => (
                <th
                  key={`${c.namespace}/${c.name}`}
                  title={`${c.namespace}/${c.name}`}
                  style={{
                    position: 'sticky',
                    top: 0,
                    background: theme.colors.background.primary,
                    textAlign: 'center',
                    padding: angled ? '8px 2px 6px' : '0 6px 8px',
                    fontSize: 10.5,
                    fontFamily: fonts.mono,
                    color: theme.colors.text.secondary,
                    borderLeft: `1px solid ${theme.colors.border.weak}`,
                    borderBottom: `1px solid ${theme.colors.border.weak}`,
                    borderTop: c.isReal ? `3px solid ${theme.colors.info.main}` : `3px dashed ${theme.colors.text.secondary}`,
                    height: angled ? 88 : undefined,
                    verticalAlign: 'bottom',
                  }}
                >
                  {angled ? (
                    // alignItems is 'center', not 'flex-end': rotate(-90deg) pivots
                    // around transformOrigin regardless of alignment, so anchoring
                    // the pre-rotation (short, horizontal) text to the bottom of
                    // this box put that pivot near the box's bottom edge — the
                    // rotated (now tall) text then swung symmetrically around that
                    // low pivot and overflowed past the box into the row below.
                    // Centering the pivot vertically keeps the rotated text's
                    // extent within [0, height] on both sides.
                    <div style={{ position: 'relative', height: 72, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                      <span
                        style={{
                          display: 'inline-block',
                          maxWidth: 72,
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                          whiteSpace: 'nowrap',
                          transform: 'rotate(-90deg)',
                          transformOrigin: 'center',
                        }}
                      >
                        {c.name}
                        {!c.isReal && '*'}
                      </span>
                    </div>
                  ) : (
                    <span style={{ whiteSpace: 'nowrap' }}>
                      {c.name}
                      {!c.isReal && '*'}
                    </span>
                  )}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {nodes.map((n, i) => (
              <tr key={n.key} style={{ background: i % 2 === 1 ? theme.colors.background.secondary : 'transparent' }}>
                <td
                  onClick={() => onSelect(n.key)}
                  title="Open node detail"
                  style={{
                    position: 'sticky',
                    left: 0,
                    background: i % 2 === 1 ? theme.colors.background.secondary : theme.colors.background.primary,
                    padding: '8px 10px 8px 0',
                    fontFamily: fonts.mono,
                    color: theme.colors.text.primary,
                    borderBottom: `1px solid ${theme.colors.border.weak}`,
                    whiteSpace: 'nowrap',
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    cursor: 'pointer',
                  }}
                >
                  {n.name}
                </td>
                {columns.map((c) => {
                  const applicable = c.isReal === n.isReal;
                  const covered = coverage[`${n.key}|${c.namespace}/${c.name}`];
                  // Scheduled cells render blank on purpose — this table's
                  // job is to surface the exceptions (a missing DaemonSet
                  // pod), not restate "yes, covered" 19 times a row for
                  // every node that's simply fine.
                  return (
                    <td
                      key={`${c.namespace}/${c.name}`}
                      style={{
                        textAlign: 'center',
                        padding: '8px 6px',
                        borderLeft: `1px solid ${theme.colors.border.weak}`,
                        borderBottom: `1px solid ${theme.colors.border.weak}`,
                        color: !applicable ? theme.colors.text.disabled : theme.colors.error.main,
                        fontWeight: applicable && !covered ? 700 : 400,
                      }}
                    >
                      {!applicable ? '—' : covered ? '' : '✕'}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div style={{ fontSize: 10.5, color: theme.colors.text.secondary, marginTop: 8, display: 'flex', flexDirection: 'column', gap: 2 }}>
        <span>* Simulated DaemonSet tool — fabricated for the simulated fleet, not deployed in this real cluster.</span>
        <span>— Not applicable — a real DaemonSet was never deployed onto the simulated fleet's fake nodes, and vice versa.</span>
      </div>
    </div>
  );
}
