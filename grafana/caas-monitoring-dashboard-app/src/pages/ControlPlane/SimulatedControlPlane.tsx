import React from 'react';
import { useTheme2 } from '@grafana/ui';
import { Chip, MeterBar, SectionHead, SimBadge, SimFootnote, fonts } from '../../components/kubefleetStyle';

// etcd and scheduler metrics endpoints aren't scraped in this environment
// (checked live: etcd_disk_backend_commit_duration_seconds_bucket,
// etcd_mvcc_db_total_size_in_bytes, and scheduler_pending_pods all return 0
// series). Per explicit instruction, this section demonstrates what the
// dashboard would show if they were — plain constants, never routed
// through a query, and visibly tagged so nobody mistakes it for live data.
const SIMULATED_ETCD = {
  dbSizeBytes: 1.8 * 1024 * 1024 * 1024,
  dbSizeLimitBytes: 8 * 1024 * 1024 * 1024,
  commitLatencyMs: 12.4,
  leaderElections24h: 0,
};

const SIMULATED_SCHEDULER = {
  pendingPods: 0,
  queueDepth: 2,
  p99SchedulingLatencyMs: 8.1,
};

function StatCard({ label, value, hint }: { label: string; value: React.ReactNode; hint?: string }) {
  const theme = useTheme2();
  return (
    <div style={{ background: theme.colors.background.primary, padding: '14px 16px', minWidth: 0 }}>
      <div style={{ fontSize: 10.5, letterSpacing: '.08em', textTransform: 'uppercase', color: theme.colors.text.secondary, fontWeight: 500 }}>
        {label}
      </div>
      <div style={{ fontFamily: fonts.mono, fontSize: 20, color: theme.colors.text.primary, marginTop: 8 }}>{value}</div>
      {hint && <div style={{ fontSize: 11, color: theme.colors.text.secondary, marginTop: 4 }}>{hint}</div>}
    </div>
  );
}

export function SimulatedControlPlane() {
  const theme = useTheme2();
  const etcdPct = (SIMULATED_ETCD.dbSizeBytes / SIMULATED_ETCD.dbSizeLimitBytes) * 100;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10, padding: '20px 28px 40px' }}>
      <SectionHead title="etcd" right={<SimBadge />} hint="commit latency, DB size vs. the 8GB quota, leader elections" />
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))',
          gap: 1,
          background: theme.colors.border.weak,
          border: `1px solid ${theme.colors.border.weak}`,
          borderRadius: theme.shape.radius.default,
          overflow: 'hidden',
        }}
      >
        <StatCard label="DB commit latency (p99)" value={`${SIMULATED_ETCD.commitLatencyMs.toFixed(1)} ms`} />
        <div style={{ background: theme.colors.background.primary, padding: '14px 16px' }}>
          <div style={{ fontSize: 10.5, letterSpacing: '.08em', textTransform: 'uppercase', color: theme.colors.text.secondary, fontWeight: 500 }}>
            DB size
          </div>
          <div style={{ fontFamily: fonts.mono, fontSize: 20, color: theme.colors.text.primary, marginTop: 8 }}>
            {(SIMULATED_ETCD.dbSizeBytes / 1024 / 1024 / 1024).toFixed(1)} GiB / 8 GiB
          </div>
          <div style={{ marginTop: 8 }}>
            <MeterBar value={etcdPct} threshold={[70, 90]} />
          </div>
        </div>
        <StatCard label="Leader elections (24h)" value={SIMULATED_ETCD.leaderElections24h} hint="0 is healthy — churn signals instability" />
      </div>

      <div style={{ height: 8 }} />

      <SectionHead title="Scheduler" right={<SimBadge />} hint="pending pods, queue depth, scheduling latency" />
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))',
          gap: 1,
          background: theme.colors.border.weak,
          border: `1px solid ${theme.colors.border.weak}`,
          borderRadius: theme.shape.radius.default,
          overflow: 'hidden',
        }}
      >
        <StatCard
          label="Pending pods"
          value={
            <Chip tone={SIMULATED_SCHEDULER.pendingPods > 0 ? 'warning' : 'healthy'}>{SIMULATED_SCHEDULER.pendingPods}</Chip>
          }
        />
        <StatCard label="Queue depth" value={SIMULATED_SCHEDULER.queueDepth} />
        <StatCard label="Scheduling latency (p99)" value={`${SIMULATED_SCHEDULER.p99SchedulingLatencyMs.toFixed(1)} ms`} />
      </div>

      <SimFootnote />
    </div>
  );
}
