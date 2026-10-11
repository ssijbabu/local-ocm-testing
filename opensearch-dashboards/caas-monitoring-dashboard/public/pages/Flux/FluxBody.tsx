import React, { useEffect, useMemo, useState } from 'react';
import { useTheme2 } from '../../shim/theme';
import { useFitHeight } from '../../utils/useFitHeight';
import { Combobox } from '../../shim/Combobox';
import { locationService } from '../../shim/location';
import { ShellLayout } from '../../components/ShellLayout';
import { Chip, Severity, SectionHead, StatRow, StatTile, fonts, gridColumns, PanelSectionHeading, ColumnBox } from '../../components/kubefleetStyle';
import { SidePanel, DetailRow } from '../../components/HexGrid';
import { useAutoRefresh } from '../../utils/useAutoRefresh';
import { useShowAll } from '../../utils/globalControls';

// One Flux object (server/flux.ts) — a HelmRelease, HelmRepository, HelmChart, GitRepository, ...
export interface FluxObject {
  key: string;
  resource: string;
  kind: string;
  cluster: string;
  environment: string;
  clusterGroup: string;
  namespace: string;
  name: string;
  status: 'Ready' | 'Failed' | 'Reconciling' | 'Suspended' | 'Unknown';
  message: string;
  revision: string;
  source: string;
  interval: string;
  suspended: boolean;
  lastTransition: string;
  created: string;
  conditions: Array<{ type: string; status: string; reason: string; message: string; lastTransitionTime: string }>;
}

export interface FluxType {
  resource: string;
  kind: string;
  label: string;
}

export interface FluxController {
  cluster: string;
  name: string;
  running: boolean;
  phase: string;
  restarts: number;
}

export interface FluxCluster {
  name: string;
  environment: string;
  clusterGroup: string;
}

export interface FluxBodyProps {
  types: FluxType[];
  clusters: FluxCluster[];
  controllers: FluxController[];
  objects: FluxObject[];
  loading: boolean;
  onRefresh: () => void;
}

const TONE: Record<FluxObject['status'], Severity> = {
  Ready: 'healthy',
  Failed: 'critical',
  Reconciling: 'warning',
  Suspended: 'warning',
  Unknown: 'warning',
};

const STATUS_RANK: Record<Severity, number> = { critical: 0, warning: 1, healthy: 2 };

// dot | Name | Namespace | Environment | Cluster | Status | Revision | Source | Message | Last change
const ROW_COLUMNS = gridColumns('20px 1.4fr 0.9fr 0.8fr 0.8fr 0.8fr 1.1fr 1.6fr 2fr 0.7fr');
const TABLE_MIN_WIDTH = 1400;

// Query-string keys (`f_...`), like the other pages' filter persistence.
const URL_KEYS = { type: 'f_type', search: 'f_q', cluster: 'f_cl', status: 'f_st' } as const;

function age(iso: string): string {
  const t = Date.parse(iso);
  if (!isFinite(t)) {
    return '—';
  }
  const s = Math.max(0, (Date.now() - t) / 1000);
  if (s < 60) return `${Math.round(s)}s`;
  if (s < 3600) return `${Math.floor(s / 60)}m`;
  if (s < 86400) return `${Math.floor(s / 3600)}h`;
  return `${Math.floor(s / 86400)}d`;
}

export function FluxBody(props: FluxBodyProps) {
  const theme = useTheme2();
  const fit = useFitHeight();
  const initialParams = locationService.getSearchObject();
  // 'overview' (the cluster × type matrix) or a resource type.
  const [type, setType] = useState<string>(() => initialParams[URL_KEYS.type] ?? 'overview');
  const [search, setSearch] = useState(() => initialParams[URL_KEYS.search] ?? '');
  const [clusterFilter, setClusterFilter] = useState<string | null>(() => initialParams[URL_KEYS.cluster] ?? null);
  const [statusFilter, setStatusFilter] = useState<string | null>(() => initialParams[URL_KEYS.status] ?? null);
  const [selectedKey, setSelectedKey] = useState<string | undefined>(undefined);
  const { enabled: autoRefresh, setEnabled: setAutoRefresh } = useAutoRefresh(props.onRefresh);
  const shellProps = { autoRefreshEnabled: autoRefresh, onAutoRefreshChange: setAutoRefresh };
  // The global Show all: off lists only objects that are not Ready (and clusters with any).
  const [showAll] = useShowAll();

  useEffect(() => {
    locationService.partial(
      {
        [URL_KEYS.type]: type !== 'overview' ? type : undefined,
        [URL_KEYS.search]: search || undefined,
        [URL_KEYS.cluster]: clusterFilter || undefined,
        [URL_KEYS.status]: statusFilter || undefined,
      },
      true
    );
  }, [type, search, clusterFilter, statusFilter]);

  const ofType = useMemo(() => props.objects.filter((o) => o.resource === type), [props.objects, type]);
  const clusterOptions = useMemo(
    () => Array.from(new Set(props.objects.map((o) => o.cluster))).sort().map((c) => ({ label: c, value: c })),
    [props.objects]
  );
  const statusOptions = (['Ready', 'Failed', 'Reconciling', 'Suspended', 'Unknown'] as const).map((s) => ({ label: s, value: s }));

  const rows = useMemo(() => {
    const q = search.toLowerCase();
    return ofType
      .filter(
        (o) =>
          (!q || `${o.namespace}/${o.name} ${o.source} ${o.revision} ${o.message}`.toLowerCase().includes(q)) &&
          (!clusterFilter || o.cluster === clusterFilter) &&
          (!statusFilter || o.status === statusFilter) &&
          (showAll || o.status !== 'Ready')
      )
      .sort((a, b) => STATUS_RANK[TONE[a.status]] - STATUS_RANK[TONE[b.status]] || a.key.localeCompare(b.key));
  }, [ofType, search, clusterFilter, statusFilter, showAll]);

  const selected = props.objects.find((o) => o.key === selectedKey);

  if (props.loading) {
    return (
      <ShellLayout {...shellProps}>
        <div style={{ padding: '20px 28px', color: theme.colors.text.secondary, fontSize: 13 }}>Loading Flux objects…</div>
      </ShellLayout>
    );
  }

  const currentType = props.types.find((t) => t.resource === type);
  const inputStyle: React.CSSProperties = {
    background: theme.colors.background.primary,
    border: `1px solid ${theme.colors.border.medium}`,
    borderRadius: theme.shape.radius.sm,
    padding: '5px 9px',
    fontSize: 12.5,
    fontFamily: 'inherit',
    color: theme.colors.text.primary,
    height: 30,
    boxSizing: 'border-box',
    minWidth: 220,
  };

  return (
    <ShellLayout {...shellProps}>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 12, padding: '20px 28px 40px' }}>
        {/* ── Sub-tabs: one per Flux resource type, with counts ───────── */}
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          {(() => {
            const active = type === 'overview';
            const failed = props.objects.filter((o) => o.status === 'Failed').length;
            return (
              <button
                onClick={() => {
                  setType('overview');
                  setSelectedKey(undefined);
                }}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 6,
                  padding: '6px 12px',
                  fontSize: 12.5,
                  fontFamily: 'inherit',
                  cursor: 'pointer',
                  borderRadius: theme.shape.radius.default,
                  border: `1px solid ${active ? theme.colors.primary.main : theme.colors.border.medium}`,
                  background: active ? theme.colors.primary.transparent : theme.colors.background.primary,
                  color: active ? theme.colors.text.primary : theme.colors.text.secondary,
                  fontWeight: active ? 600 : 400,
                }}
              >
                Overview
                {failed > 0 && <Chip tone="critical">{failed} failed</Chip>}
              </button>
            );
          })()}
          {props.types.map((t) => {
            const all = props.objects.filter((o) => o.resource === t.resource);
            const failed = all.filter((o) => o.status === 'Failed').length;
            const active = t.resource === type;
            return (
              <button
                key={t.resource}
                onClick={() => {
                  setType(t.resource);
                  setSelectedKey(undefined);
                }}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 6,
                  padding: '6px 12px',
                  fontSize: 12.5,
                  fontFamily: 'inherit',
                  cursor: 'pointer',
                  borderRadius: theme.shape.radius.default,
                  border: `1px solid ${active ? theme.colors.primary.main : theme.colors.border.medium}`,
                  background: active ? theme.colors.primary.transparent : theme.colors.background.primary,
                  color: active ? theme.colors.text.primary : theme.colors.text.secondary,
                  fontWeight: active ? 600 : 400,
                }}
              >
                {t.label}
                <span style={{ fontFamily: fonts.mono, fontSize: 11, color: theme.colors.text.secondary }}>{all.length}</span>
                {failed > 0 && <Chip tone="critical">{failed} failed</Chip>}
              </button>
            );
          })}
        </div>

        {type === 'overview' && <FluxKpis {...props} />}

        {type === 'overview' && (
          <FluxOverview
            {...props}
            showAll={showAll}
            onOpen={(resource, cluster) => {
              setType(resource);
              setClusterFilter(cluster);
              setStatusFilter(null);
              setSearch('');
            }}
          />
        )}

        {type !== 'overview' && (
        <>
        {/* ── Filters ─────────────────────────────────────────────────── */}
        <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
          <span style={{ fontSize: 11.5, color: theme.colors.text.secondary }}>Filter by</span>
          <input placeholder={`Search ${currentType?.label ?? ''}…`} value={search} onChange={(e) => setSearch(e.target.value)} style={inputStyle} />
          <Combobox placeholder="Cluster" options={clusterOptions} value={clusterFilter} onChange={(opt) => setClusterFilter(opt?.value ?? null)} isClearable width={18} />
          <Combobox placeholder="Status" options={statusOptions} value={statusFilter} onChange={(opt) => setStatusFilter(opt?.value ?? null)} isClearable width={14} />
          <span style={{ fontSize: 12, color: theme.colors.text.secondary, marginLeft: 'auto' }}>
            showing <b>{rows.length}</b> of {ofType.length} {currentType?.label ?? ''}
          </span>
        </div>

        {/* ── Table ───────────────────────────────────────────────────── */}
        <div
          style={{
            background: theme.colors.background.primary,
            border: `1px solid ${theme.colors.border.weak}`,
            borderRadius: theme.shape.radius.default,
            padding: '16px 20px',
          }}
        >
          <SectionHead title={currentType?.label ?? type} hint={`${rows.length} matching the current filters`} />
          {ofType.length === 0 ? (
            <div style={{ padding: '24px 0', textAlign: 'center', fontSize: 13, color: theme.colors.text.secondary }}>
              No {currentType?.label ?? type} on any cluster.
            </div>
          ) : (
            <div ref={fit.ref} style={{ maxHeight: fit.maxHeight, overflowY: 'auto', overflowX: 'auto' }}>
              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: ROW_COLUMNS,
                  gap: 10,
                  minWidth: TABLE_MIN_WIDTH,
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
                <span>Cluster</span>
                <span>Status</span>
                <span>{type === 'helmreleases' ? 'Chart version' : 'Revision'}</span>
                <span>Source</span>
                <span>Message</span>
                <span>Last change</span>
              </div>
              {rows.length === 0 ? (
                <div style={{ padding: '16px 0', fontSize: 12.5, color: theme.colors.text.secondary }}>No objects match the current filters.</div>
              ) : (
                rows.map((o) => {
                  const tone = TONE[o.status];
                  const ellipsis: React.CSSProperties = { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' };
                  return (
                    <div
                      key={o.key}
                      onClick={() => setSelectedKey(o.key)}
                      style={{
                        display: 'grid',
                        gridTemplateColumns: ROW_COLUMNS,
                        gap: 10,
                        minWidth: TABLE_MIN_WIDTH,
                        padding: '8px 0',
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
                          background: tone === 'critical' ? theme.colors.error.main : tone === 'warning' ? theme.colors.warning.main : theme.colors.success.main,
                        }}
                      />
                      <span title={o.name} style={{ fontFamily: fonts.mono, color: theme.colors.text.primary, ...ellipsis }}>
                        {o.name}
                      </span>
                      <span title={o.namespace} style={{ color: theme.colors.text.secondary, ...ellipsis }}>
                        {o.namespace}
                      </span>
                      <span style={{ color: theme.colors.text.secondary }}>{o.environment}</span>
                      <span style={{ color: theme.colors.text.secondary, ...ellipsis }}>{o.cluster}</span>
                      <span>
                        <Chip tone={tone}>{o.status}</Chip>
                      </span>
                      <span title={o.revision} style={{ fontFamily: fonts.mono, color: theme.colors.text.primary, ...ellipsis }}>
                        {o.revision}
                      </span>
                      <span title={o.source} style={{ color: theme.colors.text.secondary, ...ellipsis }}>
                        {o.source}
                      </span>
                      <span title={o.message} style={{ color: tone === 'critical' ? theme.colors.error.text : theme.colors.text.secondary, ...ellipsis }}>
                        {o.message || '—'}
                      </span>
                      <span title={o.lastTransition} style={{ fontFamily: fonts.mono, color: theme.colors.text.secondary }}>
                        {age(o.lastTransition)}
                      </span>
                    </div>
                  );
                })
              )}
            </div>
          )}
        </div>
        </>
        )}
      </div>

      {selected && (
        <SidePanel
          title={`${selected.kind} ${selected.namespace}/${selected.name}`}
          subtitle={`${selected.cluster} · ${selected.environment} · ${selected.clusterGroup}`}
          onClose={() => setSelectedKey(undefined)}
        >
          <div style={{ display: 'flex', gap: 6 }}>
            <Chip tone={TONE[selected.status]}>{selected.status}</Chip>
            {selected.suspended && <Chip tone="warning">suspended</Chip>}
          </div>
          {selected.message && (
            <div style={{ fontSize: 12.5, color: TONE[selected.status] === 'critical' ? theme.colors.error.text : theme.colors.text.primary }}>{selected.message}</div>
          )}

          <PanelSectionHeading>Details</PanelSectionHeading>
          <ColumnBox columns={2}>
            {[
              { label: selected.kind === 'HelmRelease' ? 'Chart version' : 'Revision', value: selected.revision },
              { label: 'Interval', value: selected.interval },
              { label: 'Source', value: selected.source },
              { label: 'Created', value: selected.created ? `${age(selected.created)} ago` : '—' },
            ].map((row, i) => (
              <div key={row.label} style={{ paddingRight: i % 2 === 0 ? 16 : 0, paddingLeft: i % 2 === 1 ? 16 : 0, marginBottom: 10, minWidth: 0 }}>
                <DetailRow label={row.label} value={<span style={{ wordBreak: 'break-all' }}>{row.value}</span>} />
              </div>
            ))}
          </ColumnBox>

          <PanelSectionHeading>Conditions</PanelSectionHeading>
          <div style={{ border: `1px solid ${theme.colors.border.weak}`, borderRadius: theme.shape.radius.default, padding: '10px 16px' }}>
            {selected.conditions.length === 0 ? (
              <div style={{ fontSize: 12.5, color: theme.colors.text.secondary }}>No conditions reported.</div>
            ) : (
              selected.conditions.map((c) => (
                <div key={c.type} style={{ display: 'flex', flexDirection: 'column', gap: 3, padding: '7px 0', borderBottom: `1px solid ${theme.colors.border.weak}` }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12.5 }}>
                    <span style={{ fontFamily: fonts.mono, color: theme.colors.text.primary, minWidth: 150 }}>{c.type}</span>
                    <Chip tone={c.status === 'True' ? (c.type === 'Stalled' ? 'critical' : c.type === 'Reconciling' ? 'warning' : 'healthy') : c.status === 'False' ? 'critical' : 'neutral'}>
                      {c.status}
                    </Chip>
                    <span style={{ color: theme.colors.text.secondary }}>{c.reason}</span>
                    <span style={{ marginLeft: 'auto', fontFamily: fonts.mono, fontSize: 11, color: theme.colors.text.secondary }}>{age(c.lastTransitionTime)}</span>
                  </div>
                  {c.message && <div style={{ fontSize: 11.5, color: theme.colors.text.secondary }}>{c.message}</div>}
                </div>
              ))
            )}
          </div>
        </SidePanel>
      )}
    </ShellLayout>
  );
}

// Clusters × Flux resource types: each cell is that cluster's status for that type — the worst
// object's status and how many are in it — plus the Flux controllers. A cell opens that type's tab,
// filtered to the cluster.
function FluxOverview(props: FluxBodyProps & { showAll: boolean; onOpen: (resource: string, cluster: string) => void }) {
  const theme = useTheme2();
  const allClusters = props.clusters.length > 0 ? props.clusters : Array.from(new Set(props.objects.map((o) => o.cluster))).sort().map((name) => ({ name, environment: '—', clusterGroup: '—' }));
  // Without Show all: only clusters with an object that is not Ready, or a controller down.
  const clusters = allClusters.filter(
    (c) => props.showAll || props.objects.some((o) => o.cluster === c.name && o.status !== 'Ready') || props.controllers.some((k) => k.cluster === c.name && !k.running)
  );
  const columns = `minmax(0, 1.2fr) minmax(0, 1.3fr) repeat(${props.types.length}, minmax(0, 1fr))`;
  const dot = (s: Severity) => (s === 'critical' ? theme.colors.error.main : s === 'warning' ? theme.colors.warning.main : theme.colors.success.main);
  const minWidth = 300 + props.types.length * 130;

  return (
    <div
      style={{
        background: theme.colors.background.primary,
        border: `1px solid ${theme.colors.border.weak}`,
        borderRadius: theme.shape.radius.default,
        padding: '16px 20px',
      }}
    >
      <SectionHead title="Overview" hint="Flux status per cluster and resource type · click a cell for its objects" />
      <div style={{ overflowX: 'auto' }}>
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: columns,
            gap: 10,
            minWidth,
            fontSize: 10.5,
            textTransform: 'uppercase',
            letterSpacing: '.06em',
            color: theme.colors.text.secondary,
            paddingBottom: 6,
            borderBottom: `1px solid ${theme.colors.border.weak}`,
          }}
        >
          <span>Cluster</span>
          <span>Controllers</span>
          {props.types.map((t) => (
            <span key={t.resource}>{t.label}</span>
          ))}
        </div>
        {clusters.length === 0 && (
          <div style={{ padding: '14px 0', fontSize: 13, color: theme.colors.success.main }}>
            ✓ Every Flux object is Ready on every cluster — turn on Show all to list them.
          </div>
        )}
        {clusters.map((c) => {
          const objects = props.objects.filter((o) => o.cluster === c.name);
          const controllers = props.controllers.filter((k) => k.cluster === c.name);
          const worst: Severity = objects.some((o) => TONE[o.status] === 'critical') || controllers.some((k) => !k.running)
            ? 'critical'
            : objects.some((o) => TONE[o.status] === 'warning')
              ? 'warning'
              : 'healthy';
          return (
            <div
              key={c.name}
              style={{
                display: 'grid',
                gridTemplateColumns: columns,
                gap: 10,
                minWidth,
                padding: '10px 0',
                alignItems: 'center',
                fontSize: 12,
                borderBottom: `1px solid ${theme.colors.border.weak}`,
              }}
            >
              <span style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
                <span style={{ width: 8, height: 8, borderRadius: '50%', background: dot(worst), flexShrink: 0 }} />
                <span style={{ display: 'flex', flexDirection: 'column', minWidth: 0 }}>
                  <span style={{ fontFamily: fonts.mono, color: theme.colors.text.primary }}>{c.name}</span>
                  <span style={{ fontSize: 11, color: theme.colors.text.secondary }}>
                    {c.environment} · {c.clusterGroup}
                  </span>
                </span>
              </span>
              <span style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
                {controllers.length === 0 ? (
                  <span style={{ color: theme.colors.text.disabled }}>—</span>
                ) : (
                  controllers.map((k) => (
                    <span key={k.name} title={`${k.name}: ${k.phase}${k.restarts > 0 ? `, ${Math.round(k.restarts)} restarts (15m)` : ''}`} style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                      <span style={{ width: 6, height: 6, borderRadius: '50%', background: k.running ? theme.colors.success.main : theme.colors.error.main }} />
                      <span style={{ fontFamily: fonts.mono, fontSize: 11.5, color: theme.colors.text.primary }}>{k.name}</span>
                    </span>
                  ))
                )}
              </span>
              {props.types.map((t) => {
                const ofType = objects.filter((o) => o.resource === t.resource);
                if (ofType.length === 0) {
                  return (
                    <span key={t.resource} style={{ color: theme.colors.text.disabled }}>
                      —
                    </span>
                  );
                }
                const failed = ofType.filter((o) => o.status === 'Failed').length;
                const suspended = ofType.filter((o) => o.status === 'Suspended').length;
                const reconciling = ofType.filter((o) => o.status === 'Reconciling' || o.status === 'Unknown').length;
                const ready = ofType.length - failed - suspended - reconciling;
                return (
                  <span
                    key={t.resource}
                    onClick={() => props.onOpen(t.resource, c.name)}
                    title={`${ready} Ready, ${failed} failed, ${reconciling} reconciling, ${suspended} suspended — open ${t.label} on ${c.name}`}
                    style={{ display: 'flex', gap: 4, flexWrap: 'wrap', cursor: 'pointer' }}
                  >
                    {failed > 0 && <Chip tone="critical">{failed} failed</Chip>}
                    {reconciling > 0 && <Chip tone="warning">{reconciling} reconciling</Chip>}
                    {suspended > 0 && <Chip tone="warning">{suspended} suspended</Chip>}
                    {ready > 0 && <Chip tone="healthy">{ready} Ready</Chip>}
                  </span>
                );
              })}
            </div>
          );
        })}
      </div>
    </div>
  );
}

// Fleet-wide current status, every cluster added up: the Flux controllers, and the objects by state.
// Reconciling includes objects with no Ready condition yet (Unknown). A cluster is healthy when its
// controllers run and every object is Ready (a suspended object is not managed, so not healthy).
function FluxKpis(props: FluxBodyProps) {
  const label = (resource: string, n: number) => {
    const t = props.types.find((x) => x.resource === resource);
    return n === 1 ? t?.kind ?? resource : t?.label ?? resource;
  };
  // "2 HelmReleases · 1 HelmChart" for the objects in a state.
  const byKind = (objs: FluxObject[]) => {
    const counts = new Map<string, number>();
    for (const o of objs) counts.set(o.resource, (counts.get(o.resource) ?? 0) + 1);
    return Array.from(counts.entries())
      .map(([r, n]) => `${n} ${label(r, n)}`)
      .join(' · ');
  };

  const controllersUp = props.controllers.filter((k) => k.running);
  const down = props.controllers.filter((k) => !k.running);
  const restarts = props.controllers.reduce((sum, k) => sum + (k.restarts ?? 0), 0);
  const total = props.objects.length;
  const ready = props.objects.filter((o) => o.status === 'Ready');
  const failed = props.objects.filter((o) => o.status === 'Failed');
  const reconciling = props.objects.filter((o) => o.status === 'Reconciling' || o.status === 'Unknown');
  const suspended = props.objects.filter((o) => o.status === 'Suspended');

  const clusterNames = props.clusters.length > 0 ? props.clusters.map((c) => c.name) : Array.from(new Set(props.objects.map((o) => o.cluster))).sort();
  const unhealthy = clusterNames.filter(
    (c) => props.controllers.some((k) => k.cluster === c && !k.running) || !props.controllers.some((k) => k.cluster === c) || props.objects.some((o) => o.cluster === c && o.status !== 'Ready')
  );
  const kinds = new Set(props.objects.map((o) => o.resource)).size;

  return (
    <StatRow minTileWidth={170}>
      <StatTile
        label="Controllers up"
        value={`${controllersUp.length}/${props.controllers.length}`}
        tone={down.length > 0 || props.controllers.length === 0 ? 'critical' : undefined}
        hint={down.length > 0 ? `down: ${down.map((k) => `${k.cluster}/${k.name}`).join(', ')}` : restarts > 0 ? `${Math.round(restarts)} restarts (15m)` : 'all running, no restarts (15m)'}
      />
      <StatTile
        label="Objects ready"
        value={total > 0 ? `${Math.round((ready.length / total) * 100)}%` : '—'}
        tone={total > 0 && ready.length < total ? 'warning' : undefined}
        hint={`${ready.length} of ${total} · ${kinds} kinds · ${clusterNames.length} clusters`}
      />
      <StatTile label="Failed" value={failed.length} tone={failed.length > 0 ? 'critical' : undefined} hint={byKind(failed) || 'none'} />
      <StatTile label="Reconciling" value={reconciling.length} tone={reconciling.length > 0 ? 'warning' : undefined} hint={byKind(reconciling) || 'none'} />
      <StatTile label="Suspended" value={suspended.length} tone={suspended.length > 0 ? 'warning' : undefined} hint={byKind(suspended) || 'none'} />
      <StatTile
        label="Healthy clusters"
        value={`${clusterNames.length - unhealthy.length}/${clusterNames.length}`}
        tone={unhealthy.length > 0 ? 'warning' : undefined}
        hint={unhealthy.length > 0 ? `not healthy: ${unhealthy.join(', ')}` : 'controllers up, every object Ready'}
      />
    </StatRow>
  );
}
