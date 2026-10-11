import React, { useMemo, useState } from 'react';
import { useTheme2 } from '../../shim/theme';
import { Combobox } from '../../shim/Combobox';
import { ShellLayout } from '../../components/ShellLayout';
import { SectionHead, fonts, gridColumns } from '../../components/kubefleetStyle';
import { TimeSeriesChart, ChartSeries } from '../../components/TimeSeriesChart';
import { useAutoRefresh } from '../../utils/useAutoRefresh';
import { useShowAll } from '../../utils/globalControls';
import { SimulatedControlPlane } from './SimulatedControlPlane';

// Per-second rate of apiserver_request_total for one cluster/verb/code series (the cluster
// collector sums the API server's per-resource series down to verb + code).
export interface RequestSeries {
  cluster: string;
  verb: string;
  code: string;
  points: Array<[number, number]>;
}

export interface WorkqueueRow {
  cluster: string;
  name: string;
  depth: number;
}

export interface ControlPlaneBodyProps {
  minutes: number;
  requests: RequestSeries[];
  workqueue: WorkqueueRow[];
  loading: boolean;
  onRefresh: () => void;
  onMinutesChange: (minutes: number) => void;
}

const RANGES = [
  { label: 'Last 15 minutes', value: 15 },
  { label: 'Last 1 hour', value: 60 },
  { label: 'Last 3 hours', value: 180 },
  { label: 'Last 6 hours', value: 360 },
  { label: 'Last 24 hours', value: 1440 },
];

const ALL = '__all__';
const WORKQUEUE_COLUMNS = gridColumns('1fr 1.6fr 80px');

// Sums series that share a name, point by point (every series has the same interval buckets).
function sumBy(series: RequestSeries[], name: (s: RequestSeries) => string): ChartSeries[] {
  const byName = new Map<string, Map<number, number>>();
  for (const s of series) {
    const n = name(s);
    const acc = byName.get(n) ?? new Map<number, number>();
    for (const [t, v] of s.points) {
      acc.set(t, (acc.get(t) ?? 0) + v);
    }
    byName.set(n, acc);
  }
  return Array.from(byName.entries()).map(([n, acc]) => ({
    name: n,
    points: Array.from(acc.entries()).sort((a, b) => a[0] - b[0]),
  }));
}

export function ControlPlaneBody(props: ControlPlaneBodyProps) {
  const theme = useTheme2();
  const { enabled: autoRefresh, setEnabled: setAutoRefresh } = useAutoRefresh(props.onRefresh);
  const shellProps = { autoRefreshEnabled: autoRefresh, onAutoRefreshChange: setAutoRefresh };
  // The global Show all: off lists only work queues with a backlog (the charts are unaffected).
  const [showAll] = useShowAll();
  const [cluster, setCluster] = useState<string>(ALL);

  const clusters = useMemo(() => Array.from(new Set(props.requests.map((s) => s.cluster))).sort(), [props.requests]);
  const selected = useMemo(() => props.requests.filter((s) => cluster === ALL || s.cluster === cluster), [props.requests, cluster]);
  const byVerb = useMemo(() => sumBy(selected, (s) => s.verb), [selected]);
  const errors = useMemo(() => sumBy(selected.filter((s) => ['429', '503', '504'].includes(s.code)), (s) => `HTTP ${s.code}`), [selected]);
  const byCluster = useMemo(() => sumBy(selected, (s) => s.cluster), [selected]);
  const workqueue = useMemo(
    () =>
      props.workqueue
        .filter((w) => (cluster === ALL || w.cluster === cluster) && (showAll || w.depth > 0))
        .sort((a, b) => b.depth - a.depth)
        .slice(0, 10),
    [props.workqueue, cluster, showAll]
  );

  if (props.loading) {
    return (
      <ShellLayout {...shellProps}>
        <div style={{ padding: '20px 28px', color: theme.colors.text.secondary, fontSize: 13 }}>Loading control plane…</div>
      </ShellLayout>
    );
  }

  const row: React.CSSProperties = { display: 'flex', gap: 16, flexWrap: 'wrap' };

  return (
    <ShellLayout {...shellProps}>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 16, padding: '20px 28px 40px' }}>
        <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
          <span style={{ fontSize: 11.5, color: theme.colors.text.secondary }}>Cluster</span>
          <Combobox
            options={[{ label: 'All clusters', value: ALL }, ...clusters.map((c) => ({ label: c, value: c }))]}
            value={cluster}
            onChange={(opt) => setCluster(opt.value)}
            width={20}
          />
          <span style={{ fontSize: 11.5, color: theme.colors.text.secondary, marginLeft: 8 }}>Time range</span>
          <Combobox options={RANGES} value={props.minutes} onChange={(opt) => props.onMinutesChange(opt.value)} width={18} />
        </div>

        <div style={row}>
          <TimeSeriesChart title="API server request rate by verb" series={byVerb} unit="req/s" />
          <TimeSeriesChart title="API server error rate (429/503/504)" series={errors} unit="req/s" />
        </div>
        <div style={row}>
          <TimeSeriesChart title="API server request rate by cluster" series={byCluster} unit="req/s" />
          <div
            style={{
              flex: 1,
              minWidth: 0,
              background: theme.colors.background.primary,
              border: `1px solid ${theme.colors.border.weak}`,
              borderRadius: theme.shape.radius.default,
              padding: '14px 16px',
            }}
          >
            <SectionHead title="API server internal workqueue depth" hint="top 10" />
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: WORKQUEUE_COLUMNS,
                fontSize: 10.5,
                textTransform: 'uppercase',
                letterSpacing: '.06em',
                color: theme.colors.text.secondary,
                paddingBottom: 6,
                borderBottom: `1px solid ${theme.colors.border.weak}`,
              }}
            >
              <span>Cluster</span>
              <span>Workqueue</span>
              <span style={{ textAlign: 'right' }}>Depth</span>
            </div>
            {workqueue.length === 0 ? (
              <div style={{ padding: '10px 0', fontSize: 12.5, color: showAll ? theme.colors.text.secondary : theme.colors.success.main }}>{showAll ? 'No workqueue data.' : '✓ No work queue has a backlog — turn on Show all to list them.'}</div>
            ) : (
              workqueue.map((w) => (
                <div
                  key={`${w.cluster}/${w.name}`}
                  style={{
                    display: 'grid',
                    gridTemplateColumns: WORKQUEUE_COLUMNS,
                    padding: '6px 0',
                    fontSize: 12,
                    borderBottom: `1px solid ${theme.colors.border.weak}`,
                  }}
                >
                  <span style={{ color: theme.colors.text.secondary }}>{w.cluster}</span>
                  <span style={{ fontFamily: fonts.mono, color: theme.colors.text.primary, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={w.name}>
                    {w.name}
                  </span>
                  <span style={{ fontFamily: fonts.mono, textAlign: 'right', color: w.depth > 0 ? theme.colors.warning.text : theme.colors.text.primary }}>{w.depth}</span>
                </div>
              ))
            )}
          </div>
        </div>

        <SimulatedControlPlane />
      </div>
    </ShellLayout>
  );
}
