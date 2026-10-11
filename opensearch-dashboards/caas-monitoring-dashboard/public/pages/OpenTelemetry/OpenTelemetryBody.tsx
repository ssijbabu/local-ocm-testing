import React, { useEffect, useMemo, useState } from 'react';
import { useTheme2 } from '../../shim/theme';
import { locationService } from '../../shim/location';
import { ShellLayout } from '../../components/ShellLayout';
import { Chip, Severity, SectionHead, StatRow, StatTile, fonts, formatBytes, PanelSectionHeading } from '../../components/kubefleetStyle';
import { SidePanel, HexGrid } from '../../components/HexGrid';
import { DataTable, Column } from '../../components/DataTable';
import { useAutoRefresh } from '../../utils/useAutoRefresh';
import { useApi } from '../../utils/useApi';
import { useShowAll } from '../../utils/globalControls';
import { Combobox } from '../../shim/Combobox';
import { TimeSeriesChart, ChartSeries } from '../../components/TimeSeriesChart';

// The OpenTelemetry pipeline on every cluster (server/otel.ts).
type Role = 'agent' | 'cluster' | 'gateway';
type Counts = { metrics: number; logs: number; traces: number };

export interface OtelComponent {
  name: string;
  kind: 'receiver' | 'exporter';
  ok: Counts;
  refused: Counts;
  failed: Counts;
}

export interface OtelCollector {
  key: string;
  cluster: string;
  role: Role;
  pod: string;
  node: string;
  phase: string;
  running: boolean;
  restarts: number;
  cpuUsed: number;
  memUsed: number;
  reporting: boolean;
  uptimeSeconds?: number;
  rssBytes?: number;
  queueFill?: number;
  accepted: number;
  refused: number;
  receiverFailed: number;
  sent: number;
  sendFailed: number;
  components: OtelComponent[];
}

export interface OpenTelemetryBodyProps {
  clusters: Array<{ name: string; environment: string; clusterGroup: string }>;
  collectors: OtelCollector[];
  agents: Array<{ cluster: string; desired: number; ready: number }>;
  releases: Array<{ cluster: string; name: string; role: Role; status: string; revision: string; message: string }>;
  freshness: Array<{ cluster: string; signal: string; source: Role; lastSeen?: string }>;
  windowMinutes: number;
  loading: boolean;
  onRefresh: () => void;
}

const ROLE_LABEL: Record<Role, string> = { agent: 'Agent', cluster: 'Cluster collector', gateway: 'Gateway' };
// Data older than this is stale: everything is sent at least every 30s (objects every minute).
const FRESH_SECONDS = 120;
const STALE_SECONDS = 300;

type Tab = 'overview' | 'collectors' | 'fleet' | 'gateway';
const URL_KEYS = { tab: 'o_tab' } as const;

const dropped = (c: OtelCollector) => c.refused + c.receiverFailed + c.sendFailed;

// critical: not running, not reporting its own metrics, or failing to send. warning: refusing or
// failing incoming data, restarting, or an exporter queue more than half full.
function collectorTone(c: OtelCollector): Severity {
  if (!c.running || !c.reporting || c.sendFailed > 0) return 'critical';
  if (c.refused + c.receiverFailed > 0 || c.restarts > 0 || (c.queueFill ?? 0) > 0.5) return 'warning';
  return 'healthy';
}

function ageSeconds(iso?: string): number | undefined {
  const t = iso ? Date.parse(iso) : NaN;
  return isFinite(t) ? Math.max(0, (Date.now() - t) / 1000) : undefined;
}

function freshnessTone(iso?: string): Severity {
  const s = ageSeconds(iso);
  return s === undefined || s >= STALE_SECONDS ? 'critical' : s >= FRESH_SECONDS ? 'warning' : 'healthy';
}

function age(seconds?: number): string {
  if (seconds === undefined) return '—';
  if (seconds < 60) return `${Math.round(seconds)}s`;
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m`;
  if (seconds < 86400) return `${Math.floor(seconds / 3600)}h`;
  return `${Math.floor(seconds / 86400)}d`;
}

// Items per minute, compact: 950/min, 12.3k/min.
function perMinute(total: number, minutes: number): string {
  const n = total / minutes;
  return n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${(n / 1e3).toFixed(1)}k` : `${Math.round(n)}`;
}

const worst = (tones: Severity[]): Severity => (tones.includes('critical') ? 'critical' : tones.includes('warning') ? 'warning' : 'healthy');

export function OpenTelemetryBody(props: OpenTelemetryBodyProps) {
  const theme = useTheme2();
  const initialParams = locationService.getSearchObject();
  const [tab, setTab] = useState<Tab>(() => (initialParams[URL_KEYS.tab] as Tab) ?? 'overview');
  const [clusterFilter, setClusterFilter] = useState<string | null>(null);
  const [selectedKey, setSelectedKey] = useState<string | undefined>(undefined);
  const { enabled: autoRefresh, setEnabled: setAutoRefresh } = useAutoRefresh(props.onRefresh);
  const shellProps = { autoRefreshEnabled: autoRefresh, onAutoRefreshChange: setAutoRefresh };

  useEffect(() => {
    locationService.partial({ [URL_KEYS.tab]: tab !== 'overview' ? tab : undefined }, true);
  }, [tab]);

  // The global Show all: off lists only unhealthy collectors (and clusters with a problem).
  const [showAll] = useShowAll();
  const collectors = useMemo(
    () =>
      props.collectors
        .filter((c) => (!clusterFilter || c.cluster === clusterFilter) && (showAll || collectorTone(c) !== 'healthy'))
        .slice()
        .sort((a, b) => ['critical', 'warning', 'healthy'].indexOf(collectorTone(a)) - ['critical', 'warning', 'healthy'].indexOf(collectorTone(b)) || a.key.localeCompare(b.key)),
    [props.collectors, clusterFilter, showAll]
  );
  const unhealthyCollectors = props.collectors.filter((c) => collectorTone(c) !== 'healthy').length;
  const selected = props.collectors.find((c) => c.key === selectedKey);

  if (props.loading) {
    return (
      <ShellLayout {...shellProps}>
        <div style={{ padding: '20px 28px', color: theme.colors.text.secondary, fontSize: 13 }}>Loading OpenTelemetry…</div>
      </ShellLayout>
    );
  }

  const w = props.windowMinutes || 15;
  const columns: Array<Column<OtelCollector>> = [
    { title: 'Collector', width: '0.9fr', text: (c) => ROLE_LABEL[c.role], render: (c) => ROLE_LABEL[c.role] },
    { title: 'Pod', width: '1.8fr', mono: true, text: (c) => c.pod, render: (c) => c.pod },
    { title: 'Cluster', width: '0.8fr', text: (c) => c.cluster, render: (c) => c.cluster },
    {
      title: 'Status',
      width: '0.8fr',
      render: (c) =>
        !c.running ? <Chip tone="critical">{c.phase}</Chip> : !c.reporting ? <Chip tone="critical">not reporting</Chip> : <Chip tone="healthy">Running</Chip>,
    },
    { title: 'Accepted / min', width: '0.8fr', mono: true, text: (c) => String(c.accepted), render: (c) => perMinute(c.accepted, w) },
    { title: 'Sent / min', width: '0.8fr', mono: true, text: (c) => String(c.sent), render: (c) => perMinute(c.sent, w) },
    {
      title: `Dropped (${w}m)`,
      width: '0.8fr',
      render: (c) => (dropped(c) > 0 ? <Chip tone={c.sendFailed > 0 ? 'critical' : 'warning'}>{Math.round(dropped(c))}</Chip> : <span style={{ color: theme.colors.text.disabled }}>0</span>),
    },
    {
      title: 'Queue',
      width: '0.6fr',
      mono: true,
      render: (c) => (c.queueFill === undefined ? '—' : <span style={{ color: c.queueFill > 0.5 ? theme.colors.warning.text : undefined }}>{Math.round(c.queueFill * 100)}%</span>),
    },
    { title: `Restarts (${w}m)`, width: '0.7fr', mono: true, render: (c) => <span style={{ color: c.restarts > 0 ? theme.colors.warning.text : undefined }}>{Math.round(c.restarts)}</span> },
    { title: 'Memory', width: '0.7fr', mono: true, text: (c) => String(c.rssBytes ?? c.memUsed), render: (c) => formatBytes(c.rssBytes ?? c.memUsed) },
    { title: 'Uptime', width: '0.6fr', mono: true, render: (c) => age(c.uptimeSeconds) },
  ];

  const tabButton = (id: Tab, label: string, extra?: React.ReactNode) => {
    const active = tab === id;
    return (
      <button
        key={id}
        onClick={() => {
          setTab(id);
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
        {label}
        {extra}
      </button>
    );
  };
  const card: React.CSSProperties = {
    background: theme.colors.background.primary,
    border: `1px solid ${theme.colors.border.weak}`,
    borderRadius: theme.shape.radius.default,
    padding: '16px 20px',
  };

  return (
    <ShellLayout {...shellProps}>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 12, padding: '20px 28px 40px' }}>
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          {tabButton('overview', 'Overview', unhealthyCollectors > 0 ? <Chip tone="critical">{unhealthyCollectors} unhealthy</Chip> : undefined)}
          {tabButton('collectors', 'Collectors', <span style={{ fontFamily: fonts.mono, fontSize: 11, color: theme.colors.text.secondary }}>{props.collectors.length}</span>)}
          {tabButton('fleet', 'Collector fleet')}
          {tabButton('gateway', 'Gateway performance')}
        </div>

        {tab === 'overview' && (
          <>
            <OtelKpis {...props} />
            <OtelOverview
              {...props}
              showAll={showAll}
              onOpen={(cluster) => {
                setClusterFilter(cluster);
                setTab('collectors');
              }}
            />
          </>
        )}

        {tab === 'fleet' && (
          <CollectorFleet
            refreshTick={props.collectors}
            onOpenCluster={(cluster) => {
              setClusterFilter(cluster);
              setTab('collectors');
            }}
            onSelectCollector={(key) => setSelectedKey(key)}
          />
        )}
        {tab === 'gateway' && <GatewayPerformance refreshTick={props.collectors} />}

        {tab === 'collectors' && (
          <div style={card}>
            <SectionHead
              title="Collectors"
              hint={`${collectors.length} collector pods${clusterFilter ? ` on ${clusterFilter}` : ''} · rates and drops over the last ${w} minutes · click a row for its receivers and exporters`}
              right={
                clusterFilter ? (
                  <span onClick={() => setClusterFilter(null)} style={{ fontSize: 12, color: theme.colors.primary.text, cursor: 'pointer' }}>
                    show all clusters
                  </span>
                ) : undefined
              }
            />
            <DataTable columns={columns} rows={collectors} rowKey={(c) => c.key} tone={collectorTone} onSelect={(c) => setSelectedKey(c.key)} minWidth={1300} empty={showAll ? 'No collectors found.' : 'Every collector is healthy — turn on Show all to list them.'} />
          </div>
        )}
      </div>

      {selected && (
        <SidePanel title={selected.pod} subtitle={`${ROLE_LABEL[selected.role]} · ${selected.cluster} · ${selected.node}`} onClose={() => setSelectedKey(undefined)}>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            <Chip tone={collectorTone(selected)}>{collectorTone(selected) === 'healthy' ? 'Healthy' : collectorTone(selected) === 'warning' ? 'Warning' : 'Critical'}</Chip>
            <Chip tone="neutral">uptime {age(selected.uptimeSeconds)}</Chip>
            {selected.rssBytes !== undefined && <Chip tone="neutral">{formatBytes(selected.rssBytes)} RSS</Chip>}
            {selected.queueFill !== undefined && <Chip tone={selected.queueFill > 0.5 ? 'warning' : 'neutral'}>queue {Math.round(selected.queueFill * 100)}%</Chip>}
          </div>
          <CollectorCharts collector={selected} refreshTick={props.collectors} />
          {(['receiver', 'exporter'] as const).map((kind) => (
            <React.Fragment key={kind}>
              <PanelSectionHeading>{kind === 'receiver' ? `Receivers (last ${w}m)` : `Exporters (last ${w}m)`}</PanelSectionHeading>
              <ComponentTable components={selected.components.filter((c) => c.kind === kind)} kind={kind} />
            </React.Fragment>
          ))}
          {!selected.reporting && (
            <div style={{ fontSize: 12, color: theme.colors.error.text }}>
              No self-metrics from this collector in the last 3 minutes: it is down, or cannot reach the gateway.
            </div>
          )}
        </SidePanel>
      )}
    </ShellLayout>
  );
}

// Per receiver / exporter: what it handled per signal over the window.
function ComponentTable({ components, kind }: { components: OtelComponent[]; kind: 'receiver' | 'exporter' }) {
  const theme = useTheme2();
  if (components.length === 0) {
    return <div style={{ fontSize: 12.5, color: theme.colors.text.secondary }}>None reported.</div>;
  }
  const signals: Array<keyof Counts> = ['metrics', 'logs', 'traces'];
  const cell = (n: number, tone?: Severity) => (
    <span style={{ fontFamily: fonts.mono, color: n > 0 && tone ? (tone === 'critical' ? theme.colors.error.text : theme.colors.warning.text) : n > 0 ? theme.colors.text.primary : theme.colors.text.disabled }}>
      {Math.round(n)}
    </span>
  );
  return (
    <div style={{ border: `1px solid ${theme.colors.border.weak}`, borderRadius: theme.shape.radius.default, padding: '6px 16px', fontSize: 12 }}>
      <div style={{ display: 'grid', gridTemplateColumns: '1.6fr 0.7fr 1fr 1fr', gap: 8, padding: '6px 0', color: theme.colors.text.secondary, fontSize: 10.5, textTransform: 'uppercase', letterSpacing: '.06em' }}>
        <span>{kind}</span>
        <span>signal</span>
        <span>{kind === 'receiver' ? 'accepted' : 'sent'}</span>
        <span>{kind === 'receiver' ? 'refused / failed' : 'failed'}</span>
      </div>
      {components.map((c) =>
        signals
          .filter((s) => c.ok[s] + c.refused[s] + c.failed[s] > 0)
          .map((s) => (
            <div key={`${c.name}/${s}`} style={{ display: 'grid', gridTemplateColumns: '1.6fr 0.7fr 1fr 1fr', gap: 8, padding: '6px 0', borderTop: `1px solid ${theme.colors.border.weak}` }}>
              <span style={{ fontFamily: fonts.mono, color: theme.colors.text.primary, overflow: 'hidden', textOverflow: 'ellipsis' }} title={c.name}>
                {c.name}
              </span>
              <span style={{ color: theme.colors.text.secondary }}>{s}</span>
              {cell(c.ok[s])}
              <span>
                {kind === 'receiver' ? (
                  <>
                    {cell(c.refused[s], 'warning')} / {cell(c.failed[s], 'warning')}
                  </>
                ) : (
                  cell(c.failed[s], 'critical')
                )}
              </span>
            </div>
          ))
      )}
    </div>
  );
}

// Fleet-wide: collectors, clusters whose data is arriving, the gateway, throughput, drops, queues.
function OtelKpis(props: OpenTelemetryBodyProps) {
  const w = props.windowMinutes || 15;
  const up = props.collectors.filter((c) => c.running && c.reporting);
  const notUp = props.collectors.filter((c) => !(c.running && c.reporting));
  const clusterNames = props.clusters.map((c) => c.name);
  const stale = clusterNames.filter((c) => props.freshness.some((f) => f.cluster === c && freshnessTone(f.lastSeen) !== 'healthy'));
  const gateways = props.collectors.filter((c) => c.role === 'gateway');
  const gatewayUp = gateways.filter((c) => c.running && c.reporting);
  const intoOpenSearch = gateways.reduce((n, c) => n + c.sent, 0);
  const totalDropped = props.collectors.reduce((n, c) => n + dropped(c), 0);
  const sendFailed = props.collectors.reduce((n, c) => n + c.sendFailed, 0);
  const fills = props.collectors.map((c) => c.queueFill).filter((f): f is number => f !== undefined);
  const maxFill = fills.length > 0 ? Math.max(...fills) : undefined;

  return (
    <StatRow minTileWidth={170}>
      <StatTile
        label="Collectors up"
        value={`${up.length}/${props.collectors.length}`}
        tone={notUp.length > 0 || props.collectors.length === 0 ? 'critical' : undefined}
        hint={notUp.length > 0 ? `down or silent: ${notUp.map((c) => `${c.cluster}/${ROLE_LABEL[c.role].toLowerCase()}`).join(', ')}` : 'running and reporting'}
      />
      <StatTile
        label="Clusters reporting"
        value={`${clusterNames.length - stale.length}/${clusterNames.length}`}
        tone={stale.length > 0 ? 'critical' : undefined}
        hint={stale.length > 0 ? `stale data: ${stale.join(', ')}` : `all data under ${FRESH_SECONDS / 60} minutes old`}
      />
      <StatTile
        label="Gateway"
        value={gateways.length === 0 ? '—' : gatewayUp.length === gateways.length ? 'Up' : 'Down'}
        tone={gateways.length === 0 || gatewayUp.length < gateways.length ? 'critical' : undefined}
        hint={gateways.length === 0 ? 'no gateway found' : `${gatewayUp.length}/${gateways.length} replicas · ${perMinute(intoOpenSearch, w)}/min into OpenSearch`}
      />
      <StatTile label="Into OpenSearch" value={`${perMinute(intoOpenSearch, w)}/min`} hint={`metric points, log records and spans · last ${w}m`} />
      <StatTile
        label={`Dropped (${w}m)`}
        value={Math.round(totalDropped)}
        tone={sendFailed > 0 ? 'critical' : totalDropped > 0 ? 'warning' : undefined}
        hint={totalDropped > 0 ? `${Math.round(sendFailed)} failed to send · ${Math.round(totalDropped - sendFailed)} refused/failed on receive` : 'nothing refused or lost'}
      />
      <StatTile
        label="Export queues"
        value={maxFill === undefined ? '—' : `${Math.round(maxFill * 100)}%`}
        tone={maxFill !== undefined && maxFill > 0.5 ? 'warning' : undefined}
        hint="fullest exporter queue"
      />
    </StatRow>
  );
}

// One row per cluster: its collectors, how fresh each kind of its data is, its throughput and the
// otel-* HelmReleases. A row opens the Collectors tab for that cluster.
function OtelOverview(props: OpenTelemetryBodyProps & { showAll: boolean; onOpen: (cluster: string) => void }) {
  const theme = useTheme2();
  const w = props.windowMinutes || 15;
  const signals = Array.from(new Set(props.freshness.map((f) => f.signal)));
  const columns = `minmax(0, 1.1fr) minmax(0, 1.4fr) repeat(${signals.length}, minmax(0, 0.8fr)) minmax(0, 0.8fr) minmax(0, 1.2fr)`;
  const minWidth = 1150;
  const dot = (s: Severity) => (s === 'critical' ? theme.colors.error.main : s === 'warning' ? theme.colors.warning.main : theme.colors.success.main);

  return (
    <div style={{ background: theme.colors.background.primary, border: `1px solid ${theme.colors.border.weak}`, borderRadius: theme.shape.radius.default, padding: '16px 20px' }}>
      <SectionHead title="Overview" hint="per cluster: collectors, age of the newest data in OpenSearch, throughput, HelmReleases · click a row for its collectors" />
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
          <span>Collectors</span>
          {signals.map((s) => (
            <span key={s}>{s}</span>
          ))}
          <span>Sent / min</span>
          <span>HelmReleases</span>
        </div>
        {props.clusters.map((cl) => {
          const collectors = props.collectors.filter((c) => c.cluster === cl.name);
          const agents = props.agents.find((a) => a.cluster === cl.name);
          const fresh = props.freshness.filter((f) => f.cluster === cl.name);
          const releases = props.releases.filter((r) => r.cluster === cl.name);
          const sent = collectors.filter((c) => c.role !== 'gateway').reduce((n, c) => n + c.sent, 0);
          const tone = worst([
            ...collectors.map(collectorTone),
            ...fresh.map((f) => freshnessTone(f.lastSeen)),
            ...releases.map((r) => (r.status === 'Failed' ? ('critical' as Severity) : r.status === 'Ready' ? ('healthy' as Severity) : ('warning' as Severity))),
            agents && agents.ready < agents.desired ? 'critical' : 'healthy',
          ]);
          const roleChip = (role: Role) => {
            const ofRole = collectors.filter((c) => c.role === role);
            if (ofRole.length === 0) return null;
            const t = worst(ofRole.map(collectorTone));
            const count = role === 'agent' && agents ? `${agents.ready}/${agents.desired}` : `${ofRole.filter((c) => c.running && c.reporting).length}/${ofRole.length}`;
          return (
              <span key={role} title={ofRole.map((c) => `${c.pod}: ${c.phase}${c.reporting ? '' : ', not reporting'}`).join('\n')} style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <span style={{ width: 6, height: 6, borderRadius: '50%', background: dot(t), flexShrink: 0 }} />
                <span style={{ fontSize: 12, color: theme.colors.text.primary }}>{ROLE_LABEL[role]}</span>
                <span style={{ fontFamily: fonts.mono, fontSize: 11.5, color: theme.colors.text.secondary }}>{count}</span>
              </span>
            );
          };
          // Without Show all: only clusters with a problem.
          if (!props.showAll && tone === 'healthy') {
            return null;
          }
          return (
            <div
              key={cl.name}
              onClick={() => props.onOpen(cl.name)}
              style={{
                display: 'grid',
                gridTemplateColumns: columns,
                gap: 10,
                minWidth,
                padding: '10px 0',
                alignItems: 'center',
                fontSize: 12,
                cursor: 'pointer',
                borderBottom: `1px solid ${theme.colors.border.weak}`,
              }}
            >
              <span style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
                <span style={{ width: 8, height: 8, borderRadius: '50%', background: dot(tone), flexShrink: 0 }} />
                <span style={{ display: 'flex', flexDirection: 'column', minWidth: 0 }}>
                  <span style={{ fontFamily: fonts.mono, color: theme.colors.text.primary }}>{cl.name}</span>
                  <span style={{ fontSize: 11, color: theme.colors.text.secondary }}>
                    {cl.environment} · {cl.clusterGroup}
                  </span>
                </span>
              </span>
              <span style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
                {(['agent', 'cluster', 'gateway'] as Role[]).map(roleChip)}
                {collectors.length === 0 && <span style={{ color: theme.colors.error.text }}>no collectors</span>}
              </span>
              {signals.map((s) => {
                const f = fresh.find((x) => x.signal === s);
                const t = freshnessTone(f?.lastSeen);
                return (
                  <span key={s} title={f?.lastSeen ? `newest: ${new Date(f.lastSeen).toLocaleString()}` : 'nothing in the last hour'}>
                    <Chip tone={t}>{f?.lastSeen ? `${age(ageSeconds(f.lastSeen))} ago` : 'none'}</Chip>
                  </span>
                );
              })}
              <span style={{ fontFamily: fonts.mono, color: theme.colors.text.primary }}>{perMinute(sent, w)}</span>
              <span style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
                {releases.length === 0 ? (
                  <span style={{ color: theme.colors.text.disabled }}>—</span>
                ) : (
                  releases.map((r) => (
                    <span key={r.name} title={`${r.name} ${r.revision}: ${r.message}`}>
                      <Chip tone={r.status === 'Ready' ? 'healthy' : r.status === 'Failed' ? 'critical' : 'warning'}>{r.name.replace(/^otel-/, '')}</Chip>
                    </span>
                  ))
                )}
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

// ── A collector's own metrics over time, in its side panel ───────────────────

interface CollectorPerformance {
  minutes: number;
  interval: number;
  received: ChartSeries[];
  sent: ChartSeries[];
  failed: ChartSeries[];
  queue: ChartSeries[];
  memory: ChartSeries[];
  cpu: ChartSeries[];
}

const RANGES = [
  { label: 'Last 15 minutes', value: 15 },
  { label: 'Last 1 hour', value: 60 },
  { label: 'Last 3 hours', value: 180 },
  { label: 'Last 6 hours', value: 360 },
  { label: 'Last 24 hours', value: 1440 },
];

// The lines summed point by point (they share their bucket timestamps).
function total(series: ChartSeries[]): Array<[number, number]> {
  const acc = new Map<number, number>();
  for (const s of series) for (const [t, v] of s.points) acc.set(t, (acc.get(t) ?? 0) + v);
  return Array.from(acc.entries()).sort((a, b) => a[0] - b[0]);
}
const last = (points: Array<[number, number]>) => (points.length > 0 ? points[points.length - 1][1] : undefined);
const mean = (points: Array<[number, number]>) => (points.length > 0 ? points.reduce((n, p) => n + p[1], 0) / points.length : undefined);
const area = (points: Array<[number, number]>) => points.reduce((n, p) => n + p[1], 0);
const rate = (v?: number) => (v === undefined ? '—' : v >= 1000 ? `${(v / 1000).toFixed(1)}k/s` : `${v.toFixed(v >= 10 ? 0 : 1)}/s`);

// `refreshTick`: the page's data, which changes on every refresh — refetch the charts with it.
function CollectorCharts({ collector, refreshTick }: { collector: OtelCollector; refreshTick: unknown }) {
  const theme = useTheme2();
  const [minutes, setMinutes] = useState(60);
  const { data, error, loading, refresh } = useApi<CollectorPerformance>('otel-collector', { minutes: String(minutes), cluster: collector.cluster, pod: collector.pod });
  useEffect(() => {
    refresh();
  }, [refreshTick, refresh]);

  const received = total(data?.received ?? []);
  const sent = total(data?.sent ?? []);
  const sendFailed = total((data?.failed ?? []).filter((s) => s.name.startsWith('send failed')));
  const success = area(sent) + area(sendFailed) > 0 ? (area(sent) / (area(sent) + area(sendFailed))) * 100 : undefined;
  const cpu = last(total(data?.cpu ?? []));
  const rss = last(total((data?.memory ?? []).filter((s) => s.name === 'RSS')));
  const peakQueue = Math.max(0, ...(data?.queue ?? []).flatMap((s) => s.points.map((p) => p[1])));
  const target = collector.role === 'gateway' ? 'OpenSearch' : 'the gateway';

  return (
    <>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        <PanelSectionHeading>Performance</PanelSectionHeading>
        <span style={{ marginLeft: 'auto' }}>
          <Combobox options={RANGES} value={minutes} onChange={(opt) => opt && setMinutes(opt.value)} width={16} />
        </span>
      </div>
      {error && <div style={{ fontSize: 12.5, color: theme.colors.error.text }}>Could not load the charts: {error}</div>}
      {loading && <div style={{ fontSize: 12.5, color: theme.colors.text.secondary }}>Loading charts…</div>}
      {data && (
        <>
          <StatRow minTileWidth={110}>
            <StatTile label="In" value={rate(last(received))} hint={`avg ${rate(mean(received))}`} />
            <StatTile label="Out" value={rate(last(sent))} hint={`avg ${rate(mean(sent))}`} />
            <StatTile
              label="Send success"
              value={success === undefined ? '—' : `${success >= 99.95 ? '100' : success.toFixed(1)}%`}
              tone={success !== undefined && success < 99.95 ? (success < 99 ? 'critical' : 'warning') : undefined}
              hint={`to ${target}`}
            />
            <StatTile label="CPU" value={cpu === undefined ? '—' : `${Math.round(cpu * 1000)}m`} hint="millicores" />
            <StatTile label="Memory" value={rss === undefined ? '—' : `${Math.round(rss)}Mi`} hint="RSS" />
            <StatTile label="Peak queue" value={Math.round(peakQueue)} tone={peakQueue > 0 ? 'warning' : undefined} hint="items" />
          </StatRow>
          <TimeSeriesChart title={`Throughput: received vs sent to ${target}`} series={[...data.received, ...data.sent]} unit="items/s" height={180} />
          <TimeSeriesChart title="Failures: send failed, receive refused" series={data.failed} unit="items/s" height={160} />
          <TimeSeriesChart title="Exporter queue size" series={data.queue} unit="items" height={160} />
          <TimeSeriesChart title="Memory" series={data.memory} unit="MiB" height={160} />
          <TimeSeriesChart title="CPU" series={data.cpu} unit="cores" height={160} />
          <div style={{ fontSize: 11, color: theme.colors.text.secondary }}>points every {data.interval}s, from the collector&apos;s own metrics (otelcol_*)</div>
        </>
      )}
    </>
  );
}

// ── Gateway performance: the hub gateway over time (its own metrics, every replica summed) ──

interface GatewayData {
  minutes: number;
  interval: number;
  replicas: number;
  incomingByCluster: ChartSeries[];
  received: ChartSeries[];
  exported: ChartSeries[];
  failed: ChartSeries[];
  queue: ChartSeries[];
  memory: ChartSeries[];
  cpu: ChartSeries[];
}

function GatewayPerformance({ refreshTick }: { refreshTick: unknown }) {
  const theme = useTheme2();
  const [minutes, setMinutes] = useState(60);
  const { data, error, loading, refresh } = useApi<GatewayData>('otel-gateway', { minutes: String(minutes) });
  useEffect(() => {
    refresh();
  }, [refreshTick, refresh]);

  const card: React.CSSProperties = {
    background: theme.colors.background.primary,
    border: `1px solid ${theme.colors.border.weak}`,
    borderRadius: theme.shape.radius.default,
    padding: '16px 20px',
  };
  const grid: React.CSSProperties = { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(520px, 1fr))', gap: 18 };

  const received = total(data?.received ?? []);
  const exported = total(data?.exported ?? []);
  const exportFailed = total((data?.failed ?? []).filter((s) => s.name.startsWith('export failed')));
  const success = area(exported) + area(exportFailed) > 0 ? (area(exported) / (area(exported) + area(exportFailed))) * 100 : undefined;
  const cpu = last(total(data?.cpu ?? []));
  const rss = last(total((data?.memory ?? []).filter((s) => s.name === 'RSS')));
  const peakQueue = Math.max(0, ...(data?.queue ?? []).flatMap((s) => s.points.map((p) => p[1])));
  const peakIn = Math.max(0, ...received.map((p) => p[1]));
  const rangeLabel = RANGES.find((r) => r.value === minutes)?.label.toLowerCase() ?? `last ${minutes} minutes`;

  return (
    <>
      <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
        <span style={{ fontSize: 11.5, color: theme.colors.text.secondary }}>Time range</span>
        <Combobox options={RANGES} value={minutes} onChange={(opt) => opt && setMinutes(opt.value)} width={18} />
        <span style={{ fontSize: 12, color: theme.colors.text.secondary, marginLeft: 'auto' }}>
          {data ? `otel-gateway on the hub · ${data.replicas} replica${data.replicas === 1 ? '' : 's'} · points every ${data.interval}s` : ''}
        </span>
      </div>
      {error && <div style={{ ...card, color: theme.colors.error.text, fontSize: 12.5 }}>Could not load the gateway charts: {error}</div>}
      {loading && <div style={{ ...card, color: theme.colors.text.secondary, fontSize: 13 }}>Loading gateway charts…</div>}
      {data && (
        <>
          <StatRow minTileWidth={160}>
            <StatTile label="In" value={rate(last(received))} hint={`now · avg ${rate(mean(received))} · peak ${rate(peakIn)}`} />
            <StatTile label="Into OpenSearch" value={rate(last(exported))} hint={`now · avg ${rate(mean(exported))}`} />
            <StatTile
              label="Export success"
              value={success === undefined ? '—' : `${success >= 99.95 ? '100' : success.toFixed(1)}%`}
              tone={success !== undefined && success < 99.95 ? (success < 99 ? 'critical' : 'warning') : undefined}
              hint={`gateway → OpenSearch · ${rangeLabel}`}
            />
            <StatTile label="CPU" value={cpu === undefined ? '—' : `${Math.round(cpu * 1000)}m`} hint="millicores, now" />
            <StatTile label="Memory" value={rss === undefined ? '—' : `${Math.round(rss)} MiB`} hint="resident (RSS), now" />
            <StatTile label="Peak queue" value={Math.round(peakQueue)} tone={peakQueue > 0 ? 'warning' : undefined} hint={`items waiting to export · ${rangeLabel}`} />
          </StatRow>

          <div style={card}>
            <SectionHead title="Traffic" hint="what reaches the gateway, from which cluster, and what it writes to OpenSearch" />
            <div style={grid}>
              <TimeSeriesChart title="Incoming by cluster (sent by its collectors)" series={data.incomingByCluster} unit="items/s" />
              <TimeSeriesChart title="Received vs into OpenSearch, per signal" series={[...data.received, ...data.exported]} unit="items/s" />
              <TimeSeriesChart title="Failures: export failed, receive refused" series={data.failed} unit="items/s" />
              <TimeSeriesChart title="Exporter queue size" series={data.queue} unit="items" />
            </div>
          </div>

          <div style={card}>
            <SectionHead title="Resources" hint="the gateway process, every replica summed" />
            <div style={grid}>
              <TimeSeriesChart title="Memory" series={data.memory} unit="MiB" />
              <TimeSeriesChart title="CPU" series={data.cpu} unit="cores" />
            </div>
          </div>
        </>
      )}
    </>
  );
}

// ── Collector fleet: every agent and cluster collector, summarised (server/otel.ts) ──────────

type FleetHealth = 'critical' | 'warning' | 'healthy';
interface FleetTopRow {
  key: string;
  cluster: string;
  role: Role;
  pod: string;
  health: FleetHealth;
  value: number;
}
type FleetKpi = 'dropRatio' | 'queueFill' | 'memPressure' | 'cpu' | 'staleSeconds' | 'restarts';
interface FleetData {
  minutes: number;
  interval: number;
  windowMinutes: number;
  options: { environments: string[]; groups: string[]; roles: string[] };
  summary: { collectors: number; healthy: number; warning: number; critical: number; dropping: number; staleClusters: number; clusters: number; worstQueueFill: number; worstMemPressure: number };
  trends: Record<'dropRatio' | 'queueFill' | 'memPressure' | 'cpu', ChartSeries[]>;
  throughput: ChartSeries[];
  top: Record<FleetKpi, FleetTopRow[]>;
  clusters: Array<{ name: string; environment: string; clusterGroup: string; health: FleetHealth; collectors: number; unhealthy: number }>;
}

const TOP_LISTS: Array<{ kpi: FleetKpi; title: string; format: (v: number) => string; bad: (v: number) => boolean }> = [
  { kpi: 'dropRatio', title: 'Drop ratio', format: (v) => `${v.toFixed(v > 0 && v < 1 ? 2 : 1)}%`, bad: (v) => v > 0 },
  { kpi: 'queueFill', title: 'Queue fill', format: (v) => `${v.toFixed(0)}%`, bad: (v) => v > 50 },
  { kpi: 'memPressure', title: 'Memory ÷ limit', format: (v) => `${v.toFixed(0)}%`, bad: (v) => v > 80 },
  { kpi: 'cpu', title: 'CPU', format: (v) => `${v.toFixed(0)}m`, bad: () => false },
  { kpi: 'staleSeconds', title: 'Data age', format: (v) => (isFinite(v) ? `${age(v)}` : 'none'), bad: (v) => v >= FRESH_SECONDS },
  { kpi: 'restarts', title: 'Restarts', format: (v) => `${Math.round(v)}`, bad: (v) => v > 0 },
];

function CollectorFleet({ refreshTick, onOpenCluster, onSelectCollector }: { refreshTick: unknown; onOpenCluster: (cluster: string) => void; onSelectCollector: (key: string) => void }) {
  const theme = useTheme2();
  const [minutes, setMinutes] = useState(60);
  const [environment, setEnvironment] = useState<string | null>(null);
  const [group, setGroup] = useState<string | null>(null);
  const [role, setRole] = useState<string | null>(null);
  const query: Record<string, string> = { minutes: String(minutes) };
  if (environment) query.environment = environment;
  if (group) query.group = group;
  if (role) query.role = role;
  const { data, error, loading, refresh } = useApi<FleetData>('otel-fleet', query);
  useEffect(() => {
    refresh();
  }, [refreshTick, refresh]);

  const card: React.CSSProperties = {
    background: theme.colors.background.primary,
    border: `1px solid ${theme.colors.border.weak}`,
    borderRadius: theme.shape.radius.default,
    padding: '16px 20px',
  };
  const grid: React.CSSProperties = { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(520px, 1fr))', gap: 18 };
  const dot = (h: FleetHealth) => (h === 'critical' ? theme.colors.error.main : h === 'warning' ? theme.colors.warning.main : theme.colors.success.main);
  const sum = data?.summary;

  return (
    <>
      <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
        <span style={{ fontSize: 11.5, color: theme.colors.text.secondary }}>Time range</span>
        <Combobox options={RANGES} value={minutes} onChange={(opt) => opt && setMinutes(opt.value)} width={18} />
        <span style={{ fontSize: 11.5, color: theme.colors.text.secondary, marginLeft: 8 }}>Filter by</span>
        <Combobox placeholder="Environment" options={(data?.options.environments ?? []).map((v) => ({ label: v, value: v }))} value={environment} onChange={(opt) => setEnvironment(opt?.value ?? null)} isClearable width={16} />
        <Combobox placeholder="Cluster group" options={(data?.options.groups ?? []).map((v) => ({ label: v, value: v }))} value={group} onChange={(opt) => setGroup(opt?.value ?? null)} isClearable width={16} />
        <Combobox placeholder="Collector role" options={(data?.options.roles ?? []).map((v) => ({ label: v, value: v }))} value={role} onChange={(opt) => setRole(opt?.value ?? null)} isClearable width={16} />
        <span style={{ fontSize: 12, color: theme.colors.text.secondary, marginLeft: 'auto' }}>
          {data ? `agents and cluster collectors · trends every ${data.interval}s · current values over the last ${data.windowMinutes}m` : ''}
        </span>
      </div>
      {error && <div style={{ ...card, color: theme.colors.error.text, fontSize: 12.5 }}>Could not load the collector fleet: {error}</div>}
      {loading && <div style={{ ...card, color: theme.colors.text.secondary, fontSize: 13 }}>Loading the collector fleet…</div>}
      {data && sum && (
        <>
          <StatRow minTileWidth={160}>
            <StatTile
              label="Collectors healthy"
              value={`${sum.healthy}/${sum.collectors}`}
              tone={sum.critical > 0 ? 'critical' : sum.warning > 0 ? 'warning' : undefined}
              hint={`${sum.critical} critical · ${sum.warning} warning`}
            />
            <StatTile label="Dropping data" value={sum.dropping} tone={sum.dropping > 0 ? 'critical' : undefined} hint="collectors refusing or failing to send" />
            <StatTile label="Stale clusters" value={`${sum.staleClusters}/${sum.clusters}`} tone={sum.staleClusters > 0 ? 'critical' : undefined} hint={`data older than ${FRESH_SECONDS / 60} minutes`} />
            <StatTile label="Worst queue fill" value={`${Math.round(sum.worstQueueFill)}%`} tone={sum.worstQueueFill > 50 ? 'warning' : undefined} hint="fullest exporter queue" />
            <StatTile label="Worst memory" value={`${Math.round(sum.worstMemPressure)}%`} tone={sum.worstMemPressure > 80 ? 'warning' : undefined} hint="RSS ÷ memory limit" />
          </StatRow>

          <div style={card}>
            <SectionHead title="Fleet trends" hint="p50 / p95 / max across collectors — three lines however many there are; max apart from p95 means a few outliers, p95 rising means the fleet" />
            <div style={grid}>
              <TimeSeriesChart title="Drop ratio (refused, failed, not sent ÷ accepted)" series={data.trends.dropRatio} unit="%" />
              <TimeSeriesChart title="Exporter queue fill" series={data.trends.queueFill} unit="%" />
              <TimeSeriesChart title="Memory ÷ limit" series={data.trends.memPressure} unit="%" />
              <TimeSeriesChart title="CPU (millicores)" series={data.trends.cpu} unit="m" />
              <TimeSeriesChart title="Throughput by role (summed)" series={data.throughput} unit="items/s" />
            </div>
          </div>

          <div style={card}>
            <SectionHead title="Clusters" hint="one hexagon per cluster, coloured by its worst collector · click for its collectors" />
            {data.clusters.length === 0 ? (
              <div style={{ fontSize: 12.5, color: theme.colors.text.secondary }}>No clusters match the filters.</div>
            ) : (
              <HexGrid
                items={data.clusters.map((c) => ({
                  id: c.name,
                  label: `Cluster: ${c.name}\nEnvironment: ${c.environment} · ${c.clusterGroup}\nCollectors: ${c.collectors} (${c.unhealthy} unhealthy)`,
                  tone: c.health,
                }))}
                onSelect={onOpenCluster}
              />
            )}
          </div>

          <div style={card}>
            <SectionHead title="Worst collectors" hint="the 10 highest per KPI · click for the collector's own charts" />
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(340px, 1fr))', gap: 14 }}>
              {TOP_LISTS.map(({ kpi, title, format, bad }) => (
                <div key={kpi} style={{ border: `1px solid ${theme.colors.border.weak}`, borderRadius: theme.shape.radius.default, padding: '10px 14px' }}>
                  <div style={{ fontSize: 12.5, fontWeight: 600, color: theme.colors.text.primary, marginBottom: 6 }}>{title}</div>
                  {data.top[kpi].length === 0 ? (
                    <div style={{ fontSize: 12, color: theme.colors.text.secondary }}>No data.</div>
                  ) : (
                    data.top[kpi].map((r) => (
                      <div
                        key={r.key}
                        onClick={() => onSelectCollector(r.key)}
                        title={r.pod}
                        style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '5px 0', fontSize: 12, cursor: 'pointer', borderTop: `1px solid ${theme.colors.border.weak}` }}
                      >
                        <span style={{ width: 7, height: 7, borderRadius: '50%', background: dot(r.health), flexShrink: 0 }} />
                        <span style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', color: theme.colors.text.primary }}>
                          {r.cluster} · {ROLE_LABEL[r.role].toLowerCase()}
                        </span>
                        <span style={{ fontFamily: fonts.mono, color: bad(r.value) ? theme.colors.error.text : theme.colors.text.secondary }}>{format(r.value)}</span>
                      </div>
                    ))
                  )}
                </div>
              ))}
            </div>
          </div>
        </>
      )}
    </>
  );
}
