import React from 'react';
import { useTheme2 } from '../../shim/theme';
import { ShellLayout } from '../../components/ShellLayout';
import { Severity, StatusDot, Chip, SimBadge, MeterBar, useSeverityColors, fonts, ALERT_DESCRIPTIONS } from '../../components/kubefleetStyle';
import { useAutoRefresh } from '../../utils/useAutoRefresh';
import { useShowAll } from '../../utils/globalControls';
import { prefixRoute, clustersUrlForSearch } from '../../utils/utils.routing';
import { ROUTES } from '../../constants';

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

// A currently-firing OpenSearch alert (one of the monitors in server/alerts.ts), attributed to the
// cluster its data came from.
export interface ClusterAlertItem {
  cluster: string;
  alertname: string;
  severity: 'critical' | 'warning';
}

export interface FleetBodyProps {
  clusters: ClusterRow[];
  alerts: ClusterAlertItem[];
  fleetNodesReady: number;
  fleetNodesTotal: number;
  fleetPodsRunning: number;
  fleetPodsTotal: number;
  criticalAlerts: number;
  warningAlerts: number;
  loading: boolean;
  onRefresh: () => void;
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

function HeroStatBlock({ label, value, hint, mono }: { label: string; value: React.ReactNode; hint?: string; mono?: boolean }) {
  const theme = useTheme2();
  return (
    <div
      style={{
        background: theme.colors.background.primary,
        padding: '18px 20px',
        display: 'flex',
        flexDirection: 'column',
        justifyContent: 'space-between',
        minWidth: 0,
      }}
    >
      <div style={{ fontSize: 10.5, letterSpacing: '.08em', textTransform: 'uppercase', color: theme.colors.text.secondary, fontWeight: 500 }}>
        {label}
      </div>
      <div
        style={{
          fontFamily: mono ? fonts.mono : fonts.sans,
          fontSize: mono ? 20 : 28,
          color: theme.colors.text.primary,
          lineHeight: 1.05,
          marginTop: 12,
          fontVariantNumeric: 'tabular-nums',
        }}
      >
        {value}
      </div>
      {hint && <div style={{ fontSize: 11.5, color: theme.colors.text.secondary, marginTop: 6 }}>{hint}</div>}
    </div>
  );
}

export function FleetBody(props: FleetBodyProps) {
  const theme = useTheme2();
  const sevColors = useSeverityColors();
  const { enabled: autoRefresh, setEnabled: setAutoRefresh } = useAutoRefresh(props.onRefresh);
  // The global Show all: a card for every cluster, or only those with alerts firing.
  const [showAll] = useShowAll();

  const sevCounts = React.useMemo(() => {
    const counts = { critical: 0, warning: 0, healthy: 0 };
    for (const c of props.clusters) {
      counts[severityForCluster(c)]++;
    }
    return counts;
  }, [props.clusters]);

  // A card per cluster with alerts firing — or, with Show all, per cluster (alerting ones first).
  const alertingClusters = React.useMemo(
    () =>
      props.clusters
        .filter((c) => showAll || props.alerts.some((a) => a.cluster === c.clusterName))
        .sort(
          (a, b) =>
            Number(props.alerts.some((x) => x.cluster === b.clusterName)) - Number(props.alerts.some((x) => x.cluster === a.clusterName)) ||
            a.clusterName.localeCompare(b.clusterName)
        ),
    [props.clusters, props.alerts, showAll]
  );

  const ts = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });

  const shellProps = { autoRefreshEnabled: autoRefresh, onAutoRefreshChange: setAutoRefresh };

  if (props.loading) {
    return (
      <ShellLayout {...shellProps}>
        <div style={{ padding: '20px 28px', color: theme.colors.text.secondary, fontSize: 13 }}>Loading fleet status…</div>
      </ShellLayout>
    );
  }

  return (
    <ShellLayout {...shellProps}>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 18, padding: '20px 28px 40px' }}>
        {/* ── Hero band ──────────────────────────────────────────────── */}
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))',
            gap: 1,
            background: theme.colors.border.weak,
            border: `1px solid ${theme.colors.border.weak}`,
            borderRadius: theme.shape.radius.default,
            overflow: 'hidden',
          }}
        >
          <div style={{ background: theme.colors.background.primary, padding: '18px 20px', gridColumn: 'span 2' }}>
            <div style={{ fontFamily: fonts.sans, fontSize: 38, lineHeight: 1, letterSpacing: '-.01em', color: theme.colors.text.primary }}>
              {props.clusters.length}
              <span style={{ fontSize: 16, color: theme.colors.text.secondary, marginLeft: 6 }}>/ {props.clusters.length} clusters</span>
            </div>
            <div style={{ display: 'flex', gap: 12, marginTop: 12, flexWrap: 'wrap' }}>
              {(['critical', 'warning', 'healthy'] as Severity[]).map((s) => (
                <div key={s} style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  <StatusDot severity={s} pulse={s === 'critical' && sevCounts[s] > 0} />
                  <span style={{ fontSize: 12, color: theme.colors.text.primary }}>
                    <b style={{ fontVariantNumeric: 'tabular-nums' }}>{sevCounts[s]}</b>
                    <span style={{ color: theme.colors.text.secondary, marginLeft: 4 }}>{sevColors[s].label.toLowerCase()}</span>
                  </span>
                </div>
              ))}
            </div>
          </div>
          <HeroStatBlock label="Nodes online" value={`${props.fleetNodesReady}/${props.fleetNodesTotal}`} hint="across fleet" />
          <HeroStatBlock label="Pods running" value={`${props.fleetPodsRunning}/${props.fleetPodsTotal}`} hint="across fleet" />
          <HeroStatBlock
            label="Alerts firing"
            value={props.criticalAlerts + props.warningAlerts}
            hint={`${props.criticalAlerts} critical · across fleet`}
          />
          <HeroStatBlock label="Last refresh" value={ts} hint={autoRefresh ? 'auto · 30s' : 'manual'} mono />
        </div>

        {/* ── Cluster cards — alerting clusters only ────────────────── */}
        <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between' }}>
          <span style={{ fontSize: 14, fontWeight: 600, color: theme.colors.text.primary }}>{showAll ? 'Clusters' : 'Clusters with alerts firing'}</span>
          <a
            href={prefixRoute(ROUTES.Clusters)}
            style={{ fontSize: 12.5, color: theme.colors.text.link, textDecoration: 'none', display: 'inline-flex', alignItems: 'center', gap: 6 }}
          >
            Filter &amp; browse all {props.clusters.length} →
          </a>
        </div>
        {alertingClusters.length === 0 ? (
          <div style={{ display: 'flex', gap: 8, fontSize: 13, color: theme.colors.success.main }}>
            <span>✓</span>
            <span>No OpenSearch alerts firing across the fleet.</span>
          </div>
        ) : (
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(340px, 1fr))', gap: 16 }}>
            {alertingClusters.map((c) => (
              <ClusterCard key={c.key} cluster={c} alerts={props.alerts.filter((a) => a.cluster === c.clusterName)} />
            ))}
          </div>
        )}
      </div>
    </ShellLayout>
  );
}

// One cluster's card with its alerts — none for a healthy cluster shown by Show all.
function ClusterCard({ cluster: c, alerts }: { cluster: ClusterRow; alerts: ClusterAlertItem[] }) {
  const theme = useTheme2();
  const sev = severityForCluster(c);
  const sevColors = useSeverityColors();
  const cpuPct = c.cpuTotalCores > 0 ? (c.cpuUsedCores / c.cpuTotalCores) * 100 : 0;
  const memPct = c.memTotalBytes > 0 ? (c.memUsedBytes / c.memTotalBytes) * 100 : 0;
  const nodesReadyPct = c.nodesTotal > 0 ? (c.nodesReady / c.nodesTotal) * 100 : 100;
  const podsRunningPct = c.podsTotal > 0 ? (c.podsRunning / c.podsTotal) * 100 : 100;
  const alertTone = alerts.some((a) => a.severity === 'critical') ? 'critical' : 'warning';

  return (
    <div
      style={{
        border: `1px solid ${theme.colors.border.weak}`,
        borderLeft: `3px solid ${sevColors[sev].dot}`,
        borderRadius: theme.shape.radius.default,
        background: theme.colors.background.primary,
        padding: '16px 18px',
        display: 'flex',
        flexDirection: 'column',
        gap: 12,
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
          <StatusDot severity={sev} pulse={sev === 'critical'} />
          <a
            href={clustersUrlForSearch(c.clusterName)}
            title={`Open ${c.clusterName} on the Clusters page`}
            style={{
              fontFamily: fonts.mono,
              fontSize: 14.5,
              fontWeight: 600,
              color: theme.colors.text.primary,
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
              textDecoration: 'none',
            }}
          >
            {c.clusterName}
          </a>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexShrink: 0 }}>
          {alerts.length === 0 ? (
            <Chip tone="healthy">no alerts</Chip>
          ) : (
            <Chip tone={alertTone}>
              {alerts.length} alert{alerts.length === 1 ? '' : 's'}
            </Chip>
          )}
          <span style={{ fontFamily: fonts.mono, fontSize: 11, color: theme.colors.text.secondary }}>{c.k8sVersion}</span>
        </div>
      </div>

      <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
        <Chip tone="neutral">{c.environment}</Chip>
        <Chip tone={c.deployment === 'Azure' ? 'accent' : 'neutral'}>{c.deployment}</Chip>
        <span style={{ fontSize: 11, color: theme.colors.text.secondary }}>{c.clusterGroup}</span>
        <span style={{ marginLeft: 'auto' }}>{c.isReal ? <Chip tone="accent">Real</Chip> : <SimBadge />}</span>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 10 }}>
        {[
          { label: 'CPU', big: `${cpuPct.toFixed(0)}%`, barPct: cpuPct },
          { label: 'Memory', big: `${memPct.toFixed(0)}%`, barPct: memPct },
          { label: 'Nodes', big: `${c.nodesReady}/${c.nodesTotal}`, barPct: nodesReadyPct },
          { label: 'Pods', big: `${c.podsRunning}/${c.podsTotal}`, barPct: podsRunningPct },
        ].map((s) => (
          <div key={s.label}>
            <div style={{ fontSize: 10, letterSpacing: '.06em', textTransform: 'uppercase', color: theme.colors.text.secondary }}>{s.label}</div>
            <div style={{ fontFamily: fonts.mono, fontSize: 16, fontWeight: 600, color: theme.colors.text.primary, marginTop: 2 }}>{s.big}</div>
            <div style={{ marginTop: 5 }}>
              <MeterBar value={s.barPct} />
            </div>
          </div>
        ))}
      </div>
      {c.podsPending > 0 && (
        <span style={{ fontSize: 11, color: theme.colors.warning.main, marginTop: -6 }}>{c.podsPending} pod{c.podsPending === 1 ? '' : 's'} pending</span>
      )}

      <div style={{ borderTop: `1px solid ${theme.colors.border.weak}`, paddingTop: 10 }}>
        <div style={{ fontSize: 11, fontWeight: 600, color: theme.colors.text.primary, marginBottom: 6 }}>OpenSearch alerts</div>
        {/* Capped and scrollable rather than left to grow with the alert
            count — a cluster with 6+ firing alerts was pushing the whole
            card (and the grid row it sits in) to an awkward height. ~25%
            shorter than this list's natural unclipped height. */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8, maxHeight: 260, overflowY: 'auto', paddingRight: 6 }}>
          {alerts.length === 0 && <span style={{ fontSize: 11.5, color: theme.colors.success.main }}>No alerts firing.</span>}
          {alerts.map((a, i) => (
            <div key={i} style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <Chip tone={a.severity}>{a.severity}</Chip>
                <span style={{ fontFamily: fonts.mono, fontSize: 11.5, color: theme.colors.text.primary }}>{a.alertname}</span>
              </div>
              {ALERT_DESCRIPTIONS[a.alertname] && (
                <span style={{ fontSize: 10.5, color: theme.colors.text.secondary }}>{ALERT_DESCRIPTIONS[a.alertname]}</span>
              )}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
