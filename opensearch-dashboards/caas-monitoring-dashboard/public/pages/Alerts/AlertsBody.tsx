import React from 'react';
import { useTheme2 } from '../../shim/theme';
import { ShellLayout } from '../../components/ShellLayout';
import { Severity, StatusDot, Chip, SectionHead, useSeverityColors, fonts } from '../../components/kubefleetStyle';
import { useAutoRefresh } from '../../utils/useAutoRefresh';
import { useShowAll } from '../../utils/globalControls';

// One active alert of an OpenSearch alert monitor (server/alerts.ts): the rule's name, severity
// and grouping keys as labels, and how long it has been active.
interface Row {
  labels: Record<string, string>;
  value: number | undefined;
  since: number | undefined;
}

export interface AlertsBodyProps {
  firing: Row[];
  loading: boolean;
  onRefresh: () => void;
}

function severityOf(labels: Record<string, string>): Severity {
  return labels.severity === 'critical' ? 'critical' : labels.severity === 'warning' ? 'warning' : 'healthy';
}

// Best identifying context a rule's own labels give us for a firing
// instance (varies per rule: pod-scoped, node-scoped, workload-scoped),
// prefixed with the cluster it fired in.
function subject(labels: Record<string, string>): string {
  const cluster = labels.cluster ? `${labels.cluster} · ` : '';
  if (labels.k8s_pod_name) {
    return `${cluster}${labels.k8s_namespace_name ?? ''}/${labels.k8s_pod_name}${labels.k8s_container_name ? ` · ${labels.k8s_container_name}` : ''}`;
  }
  if (labels.k8s_deployment_name) {
    return `${cluster}${labels.k8s_namespace_name ?? ''}/${labels.k8s_deployment_name}`;
  }
  if (labels.k8s_daemonset_name) {
    return `${cluster}${labels.k8s_namespace_name ?? ''}/${labels.k8s_daemonset_name}`;
  }
  if (labels.missing) {
    return `${cluster}missing: ${labels.missing}`;
  }
  if (labels.k8s_node_name) {
    const condition = labels.condition ? ` · ${labels.condition.replace('k8s.node.condition_', '')}` : '';
    return `${cluster}${labels.k8s_node_name}${condition}`;
  }
  return Object.entries(labels)
    .filter(([k]) => !['alertname', 'alertstate', 'severity'].includes(k))
    .map(([k, v]) => `${k}=${v}`)
    .join(' ');
}

function formatDuration(seconds: number | undefined): string {
  if (seconds === undefined || !isFinite(seconds) || seconds < 0) {
    return '—';
  }
  const m = Math.floor(seconds / 60);
  if (m < 60) {
    return `${m}m`;
  }
  const h = Math.floor(m / 60);
  return `${h}h ${m % 60}m`;
}

export function AlertsBody(props: AlertsBodyProps) {
  const theme = useTheme2();
  const sevColors = useSeverityColors();
  const { enabled: autoRefresh, setEnabled: setAutoRefresh } = useAutoRefresh(props.onRefresh);
  const shellProps = { autoRefreshEnabled: autoRefresh, onAutoRefreshChange: setAutoRefresh };
  // The global Show all applies here too, but every firing alert is a problem: on or off, all are listed.
  useShowAll();
  const counts = { critical: 0, warning: 0 };
  props.firing.forEach((r) => {
    const s = severityOf(r.labels);
    if (s === 'critical' || s === 'warning') {
      counts[s]++;
    }
  });
  if (props.loading) {
    return (
      <ShellLayout {...shellProps}>
        <div style={{ padding: '20px 28px', color: theme.colors.text.secondary, fontSize: 13 }}>Loading alerts…</div>
      </ShellLayout>
    );
  }

  const grouped = new Map<string, Row[]>();
  props.firing.forEach((r) => {
    const key = r.labels.alertname ?? 'unknown';
    if (!grouped.has(key)) {
      grouped.set(key, []);
    }
    grouped.get(key)!.push(r);
  });
  const groups = [...grouped.entries()].sort((a, b) => b[1].length - a[1].length);

  return (
    <ShellLayout {...shellProps}>
      <div style={{ padding: '20px 28px 60px', display: 'flex', flexDirection: 'column', gap: 18 }}>
        <SectionHead
          title="Alerts & incident queue"
          hint="grouped by rule"
          right={
            <div style={{ display: 'flex', gap: 6 }}>
              <Chip tone="neutral">All · {props.firing.length}</Chip>
              <Chip tone="critical">Critical · {counts.critical}</Chip>
              <Chip tone="warning">Warning · {counts.warning}</Chip>
            </div>
          }
        />

        {props.firing.length === 0 ? (
          <div
            style={{
              background: sevColors.healthy.bg,
              color: sevColors.healthy.fg,
              borderRadius: theme.shape.radius.default,
              padding: '14px 16px',
              fontSize: 13,
              display: 'flex',
              alignItems: 'center',
              gap: 8,
            }}
          >
            <StatusDot severity="healthy" />
            No alerts firing — fleet is healthy.
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            {groups.map(([rule, items]) => {
              const worst: Severity = items.some((i) => severityOf(i.labels) === 'critical') ? 'critical' : 'warning';
              return (
                <div
                  key={rule}
                  style={{
                    background: theme.colors.background.primary,
                    border: `1px solid ${theme.colors.border.weak}`,
                    borderRadius: theme.shape.radius.default,
                    overflow: 'hidden',
                  }}
                >
                  <div style={{ padding: '12px 16px', display: 'flex', alignItems: 'center', gap: 12 }}>
                    <StatusDot severity={worst} pulse={worst === 'critical'} />
                    <span style={{ fontFamily: fonts.mono, fontSize: 13, color: theme.colors.text.primary, fontWeight: 600 }}>{rule}</span>
                    <span style={{ marginLeft: 'auto' }}>
                      <Chip tone={worst}>{items.length} firing</Chip>
                    </span>
                  </div>
                  <div style={{ borderTop: `1px solid ${theme.colors.border.weak}` }}>
                    {items.map((r, i) => (
                      <div
                        key={i}
                        style={{
                          display: 'grid',
                          gridTemplateColumns: '16px 1fr 90px',
                          gap: 12,
                          padding: '10px 16px',
                          borderBottom: `1px solid ${theme.colors.border.weak}`,
                          alignItems: 'center',
                          fontSize: 12,
                        }}
                      >
                        <StatusDot severity={severityOf(r.labels)} />
                        <div style={{ color: theme.colors.text.primary }}>{subject(r.labels)}</div>
                        <div style={{ fontFamily: fonts.mono, fontSize: 11, color: theme.colors.text.secondary, textAlign: 'right' }}>
                          {formatDuration(r.since)}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </ShellLayout>
  );
}
